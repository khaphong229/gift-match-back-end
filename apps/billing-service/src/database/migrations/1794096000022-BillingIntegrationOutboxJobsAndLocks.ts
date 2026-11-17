import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertNoViolations, assertSafeToRollback } from '../migration-helpers';

/**
 * M023 — Hoàn thiện Durable Inbox/Outbox, Persistent Failed-Event Queue và Distributed Job Locks (Prompt 38):
 * 1. Mở rộng `inbox_message`: `event_fingerprint` (partial UNIQUE), `next_retry_at`, `max_attempts`,
 *    `locked_by`, `locked_until`, `request_id`, `updated_at` và mở rộng trạng thái hỗ trợ `'PROCESSING'`.
 * 2. Mở rộng `outbox_event`: `next_retry_at`, `max_attempts`, `locked_by`, `last_status_code`,
 *    `failure_category`, `request_id` và chỉ mục quét worker theo `next_retry_at` / `available_at`.
 * 3. Tạo bảng `billing_failed_event_queue` (hàng đợi lưu trữ bền vững các sự kiện lỗi vĩnh viễn 4xx / poison / hết lượt retry;
 *    không mạo nhận là RabbitMQ DLQ khi broker consumer chưa được provision).
 * 4. Tạo bảng `billing_job_lock` (khóa phân tán có lease + `fence_token`) và `billing_job_execution_log` (nhật ký chạy job).
 * Tuyệt đối chỉ thao tác trên `billing_db`, không đụng 9 bảng gốc theo hướng phá hủy, không backfill dữ liệu nghiệp vụ.
 */
export class BillingIntegrationOutboxJobsAndLocks1794096000022 implements MigrationInterface {
  name = 'BillingIntegrationOutboxJobsAndLocks1794096000022';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Mở rộng inbox_message
    await queryRunner.query(`
      ALTER TABLE inbox_message
        ADD COLUMN IF NOT EXISTS event_fingerprint VARCHAR(64),
        ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS max_attempts INT NOT NULL DEFAULT 5,
        ADD COLUMN IF NOT EXISTS locked_by VARCHAR(80),
        ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS request_id VARCHAR(128),
        ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    `);

    await assertNoViolations(
      queryRunner,
      `SELECT count(*) AS count FROM inbox_message
        WHERE status NOT IN ('RECEIVED', 'PROCESSING', 'PROCESSED', 'IGNORED', 'FAILED', 'DEAD')
           OR max_attempts < 1`,
      'inbox_message.status_or_max_attempts',
    );

    await queryRunner.query(
      'ALTER TABLE inbox_message DROP CONSTRAINT IF EXISTS chk_inbox_message_status',
    );
    await queryRunner.query(`
      ALTER TABLE inbox_message
        ADD CONSTRAINT chk_inbox_message_status
          CHECK (status IN ('RECEIVED', 'PROCESSING', 'PROCESSED', 'IGNORED', 'FAILED', 'DEAD'))
    `);
    await queryRunner.query(
      'ALTER TABLE inbox_message DROP CONSTRAINT IF EXISTS chk_inbox_message_max_attempts',
    );
    await queryRunner.query(`
      ALTER TABLE inbox_message
        ADD CONSTRAINT chk_inbox_message_max_attempts
          CHECK (max_attempts >= 1 AND max_attempts <= 20)
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_inbox_message_event_fingerprint
        ON inbox_message (event_fingerprint)
        WHERE event_fingerprint IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_inbox_message_retry_schedule
        ON inbox_message (next_retry_at, id)
        WHERE status IN ('RECEIVED', 'FAILED')
    `);

    // 2. Mở rộng outbox_event
    await queryRunner.query(`
      ALTER TABLE outbox_event
        ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS max_attempts INT NOT NULL DEFAULT 5,
        ADD COLUMN IF NOT EXISTS locked_by VARCHAR(80),
        ADD COLUMN IF NOT EXISTS last_status_code INT,
        ADD COLUMN IF NOT EXISTS failure_category VARCHAR(40),
        ADD COLUMN IF NOT EXISTS request_id VARCHAR(128)
    `);

    await assertNoViolations(
      queryRunner,
      'SELECT count(*) AS count FROM outbox_event WHERE max_attempts < 1',
      'outbox_event.max_attempts',
    );

    await queryRunner.query(
      'ALTER TABLE outbox_event DROP CONSTRAINT IF EXISTS chk_outbox_event_max_attempts',
    );
    await queryRunner.query(`
      ALTER TABLE outbox_event
        ADD CONSTRAINT chk_outbox_event_max_attempts
          CHECK (max_attempts >= 1 AND max_attempts <= 20)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_outbox_event_next_retry_dispatch
        ON outbox_event (COALESCE(next_retry_at, available_at), created_at)
        WHERE status IN ('PENDING', 'FAILED')
    `);

    // 3. Bảng persistent failed-event queue (lưu trữ sự kiện lỗi vĩnh viễn / hết lượt retry)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS billing_failed_event_queue (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        queue_channel VARCHAR(32) NOT NULL,
        source_or_destination VARCHAR(64) NOT NULL,
        event_type VARCHAR(80) NOT NULL,
        dedupe_key VARCHAR(160) NOT NULL,
        origin_record_id VARCHAR(64),
        payload_redacted JSONB NOT NULL DEFAULT '{}'::jsonb,
        error_code VARCHAR(80) NOT NULL,
        error_message VARCHAR(500),
        http_status INT,
        attempts INT NOT NULL DEFAULT 1,
        failure_category VARCHAR(40) NOT NULL,
        resolution_status VARCHAR(24) NOT NULL DEFAULT 'QUARANTINED',
        request_id VARCHAR(128),
        quarantined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        resolved_at TIMESTAMPTZ,
        resolved_by VARCHAR(64),
        resolution_note VARCHAR(500),
        CONSTRAINT uq_billing_failed_event_queue_dedupe UNIQUE (dedupe_key),
        CONSTRAINT chk_billing_failed_event_channel
          CHECK (queue_channel IN ('INBOX', 'OUTBOX', 'EVENT_CONSUMER')),
        CONSTRAINT chk_billing_failed_event_category
          CHECK (failure_category IN ('NON_RETRYABLE_4XX', 'MAX_RETRIES_EXCEEDED', 'POISON_MESSAGE', 'CONTRACT_NOT_SUPPORTED')),
        CONSTRAINT chk_billing_failed_event_resolution
          CHECK (resolution_status IN ('QUARANTINED', 'REQUEUED', 'RESOLVED_IGNORED')),
        CONSTRAINT chk_billing_failed_event_attempts
          CHECK (attempts >= 1)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_billing_failed_event_status_quarantined
        ON billing_failed_event_queue (resolution_status, quarantined_at DESC)
    `);

    // 4. Bảng distributed job lock và job execution log
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS billing_job_lock (
        job_name VARCHAR(80) PRIMARY KEY,
        owner_worker_id VARCHAR(120) NOT NULL,
        fence_token BIGINT NOT NULL DEFAULT 1,
        acquired_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        locked_until TIMESTAMPTZ NOT NULL,
        heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_completed_at TIMESTAMPTZ,
        last_status VARCHAR(24),
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_billing_job_lock_fence CHECK (fence_token >= 1)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS billing_job_execution_log (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        job_name VARCHAR(80) NOT NULL,
        worker_id VARCHAR(120) NOT NULL,
        fence_token BIGINT,
        status VARCHAR(24) NOT NULL,
        request_id VARCHAR(128),
        started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        finished_at TIMESTAMPTZ,
        duration_ms INT,
        summary JSONB NOT NULL DEFAULT '{}'::jsonb,
        error_message VARCHAR(1000),
        CONSTRAINT chk_billing_job_exec_status
          CHECK (
            status IN (
              'RUNNING',
              'COMPLETED',
              'FAILED',
              'SKIPPED_LOCK_HELD',
              'STARTED',
              'SUCCEEDED',
              'SKIPPED_LOCKED',
              'SKIPPED_SHUTDOWN'
            )
          )
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_billing_job_exec_job_started
        ON billing_job_execution_log (job_name, started_at DESC, id DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM billing_failed_event_queue',
      'billing_failed_event_queue',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM billing_job_execution_log',
      'billing_job_execution_log',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM billing_job_lock',
      'billing_job_lock',
    );
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count FROM inbox_message
        WHERE event_fingerprint IS NOT NULL
           OR next_retry_at IS NOT NULL
           OR status = 'PROCESSING'`,
      'inbox_message.m023_columns',
    );
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count FROM outbox_event
        WHERE next_retry_at IS NOT NULL
           OR failure_category IS NOT NULL
           OR last_status_code IS NOT NULL`,
      'outbox_event.m023_columns',
    );

    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_billing_job_exec_job_started',
    );
    await queryRunner.query('DROP TABLE IF EXISTS billing_job_execution_log');
    await queryRunner.query('DROP TABLE IF EXISTS billing_job_lock');

    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_billing_failed_event_status_quarantined',
    );
    await queryRunner.query('DROP TABLE IF EXISTS billing_failed_event_queue');

    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_outbox_event_next_retry_dispatch',
    );
    await queryRunner.query(
      'ALTER TABLE outbox_event DROP CONSTRAINT IF EXISTS chk_outbox_event_max_attempts',
    );
    await queryRunner.query(`
      ALTER TABLE outbox_event
        DROP COLUMN IF EXISTS request_id,
        DROP COLUMN IF EXISTS failure_category,
        DROP COLUMN IF EXISTS last_status_code,
        DROP COLUMN IF EXISTS locked_by,
        DROP COLUMN IF EXISTS max_attempts,
        DROP COLUMN IF EXISTS next_retry_at
    `);

    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_inbox_message_retry_schedule',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS uq_inbox_message_event_fingerprint',
    );
    await queryRunner.query(
      'ALTER TABLE inbox_message DROP CONSTRAINT IF EXISTS chk_inbox_message_max_attempts',
    );
    await queryRunner.query(
      'ALTER TABLE inbox_message DROP CONSTRAINT IF EXISTS chk_inbox_message_status',
    );
    await queryRunner.query(`
      ALTER TABLE inbox_message
        ADD CONSTRAINT chk_inbox_message_status
          CHECK (status IN ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED', 'DEAD'))
    `);
    await queryRunner.query(`
      ALTER TABLE inbox_message
        DROP COLUMN IF EXISTS updated_at,
        DROP COLUMN IF EXISTS request_id,
        DROP COLUMN IF EXISTS locked_until,
        DROP COLUMN IF EXISTS locked_by,
        DROP COLUMN IF EXISTS max_attempts,
        DROP COLUMN IF EXISTS next_retry_at,
        DROP COLUMN IF EXISTS event_fingerprint
    `);
  }
}
