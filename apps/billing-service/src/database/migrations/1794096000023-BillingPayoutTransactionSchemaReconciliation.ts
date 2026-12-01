import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertNoViolations, assertSafeToRollback } from '../migration-helpers';

/**
 * M024 — Đối soát và đồng bộ schema cho giao dịch chi hộ (`coin_payout_transaction`),
 * sổ cái ví (`coin_ledger.metadata`) và bảng thực thi job nền (`billing_job_lock` / `billing_job_execution_log`):
 * 1. Bổ sung đầy đủ các cột chi hộ tự động trên `coin_payout_transaction` bị thiếu trên các môi trường
 *    đã chạy M016 trước khi bảng được mở rộng (`beneficiary_snapshot`, `provider_payload`, `error_code`,
 *    `error_message`, `idempotency_key`, `initiated_at`, `completed_at`), đồng bộ dữ liệu lịch sử không phá hủy
 *    từ `recipient_snapshot` / `failure_code` / `failure_message`, và bổ sung partial UNIQUE index
 *    `uq_coin_payout_transaction_idempotency_key` + chỉ mục quét đối soát `idx_coin_payout_transaction_reconcile_pending`.
 * 2. Bổ sung cột `metadata JSONB` (nullable) trên `coin_ledger` để phục vụ ghi sổ cái âm khi quyết toán rút tiền (`PAID`).
 * 3. Đồng bộ an toàn `billing_job_lock.updated_at` và `billing_job_execution_log` (`error_message VARCHAR(1000)`,
 *    `chk_billing_job_exec_status`) cho mọi môi trường đã migrate phiên bản M023 sớm.
 * 4. Mở rộng an toàn ràng buộc `chk_billing_audit_log_actor_type` (cho phép `'SYSTEM_JOB'` và `'WEBHOOK'`) cùng độ rộng
 *    cột định danh trên `billing_audit_log` để job đối soát chi hộ (`PAYOUT_RECONCILIATION`) và webhook rút tiền ghi
 *    nhật ký kiểm toán bất biến thành công mà không vi phạm CHECK constraint.
 */
export class BillingPayoutTransactionSchemaReconciliation1794096000023 implements MigrationInterface {
  name = 'BillingPayoutTransactionSchemaReconciliation1794096000023';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Bổ sung an toàn các cột thiếu trên coin_payout_transaction (giữ nguyên toàn bộ dữ liệu hiện có)
    await queryRunner.query(`
      ALTER TABLE coin_payout_transaction
        ADD COLUMN IF NOT EXISTS beneficiary_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS provider_payload JSONB,
        ADD COLUMN IF NOT EXISTS error_code VARCHAR(80),
        ADD COLUMN IF NOT EXISTS error_message VARCHAR(500),
        ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(160),
        ADD COLUMN IF NOT EXISTS initiated_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ
    `);

    // Đồng bộ không phá hủy dữ liệu từ các cột M016 ban đầu (nếu DB đã có lịch sử chi trả trước M024)
    await queryRunner.query(`
      UPDATE coin_payout_transaction
         SET beneficiary_snapshot = CASE
               WHEN beneficiary_snapshot = '{}'::jsonb
                AND recipient_snapshot IS NOT NULL
                AND recipient_snapshot <> '{}'::jsonb
               THEN recipient_snapshot
               ELSE beneficiary_snapshot
             END,
             error_code = COALESCE(error_code, failure_code),
             error_message = COALESCE(error_message, failure_message),
             initiated_at = COALESCE(initiated_at, created_at),
             completed_at = CASE
               WHEN completed_at IS NULL
                AND status IN ('SUCCEEDED', 'FAILED')
               THEN updated_at
               ELSE completed_at
             END
       WHERE (
               beneficiary_snapshot = '{}'::jsonb
               AND recipient_snapshot IS NOT NULL
               AND recipient_snapshot <> '{}'::jsonb
             )
          OR (error_code IS NULL AND failure_code IS NOT NULL)
          OR (error_message IS NULL AND failure_message IS NOT NULL)
          OR initiated_at IS NULL
          OR (completed_at IS NULL AND status IN ('SUCCEEDED', 'FAILED'))
    `);

    await assertNoViolations(
      queryRunner,
      `SELECT count(*) AS count
         FROM (
           SELECT idempotency_key
             FROM coin_payout_transaction
            WHERE idempotency_key IS NOT NULL
            GROUP BY idempotency_key
           HAVING count(*) > 1
         ) duplicate_payout_idempotency`,
      'coin_payout_transaction.idempotency_key trùng lặp',
    );

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_coin_payout_transaction_idempotency_key
        ON coin_payout_transaction (idempotency_key)
        WHERE idempotency_key IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_coin_payout_transaction_reconcile_pending
        ON coin_payout_transaction (provider, status, created_at ASC, id ASC)
        WHERE status IN ('PROCESSING', 'UNCERTAIN_PENDING_RECONCILE')
    `);

    // 2. Bổ sung cột metadata (JSONB nullable) trên coin_ledger phục vụ quyết toán chi trả rút tiền (PAID)
    await queryRunner.query(`
      ALTER TABLE coin_ledger
        ADD COLUMN IF NOT EXISTS metadata JSONB
    `);

    // 3. Đồng bộ idempotent schema job lock & execution log cho các môi trường chạy M023 phiên bản đầu
    await queryRunner.query(`
      ALTER TABLE billing_job_lock
        ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    `);

    await queryRunner.query(`
      ALTER TABLE billing_job_execution_log
        ADD COLUMN IF NOT EXISTS error_message VARCHAR(1000)
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
            FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'billing_job_execution_log'
             AND column_name = 'error_message'
             AND character_maximum_length IS NOT NULL
             AND character_maximum_length < 1000
        ) THEN
          ALTER TABLE billing_job_execution_log
            ALTER COLUMN error_message TYPE VARCHAR(1000);
        END IF;
      END $$;
    `);

    await assertNoViolations(
      queryRunner,
      `SELECT count(*) AS count
         FROM billing_job_execution_log
        WHERE status NOT IN (
          'RUNNING',
          'COMPLETED',
          'FAILED',
          'SKIPPED_LOCK_HELD',
          'STARTED',
          'SUCCEEDED',
          'SKIPPED_LOCKED',
          'SKIPPED_SHUTDOWN'
        )`,
      'billing_job_execution_log.status không hợp lệ',
    );

    await queryRunner.query(
      'ALTER TABLE billing_job_execution_log DROP CONSTRAINT IF EXISTS chk_billing_job_exec_status',
    );
    await queryRunner.query(`
      ALTER TABLE billing_job_execution_log
        ADD CONSTRAINT chk_billing_job_exec_status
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
    `);

    // 4. Mở rộng độ rộng cột định danh và CHECK actor_type trên billing_audit_log cho SYSTEM_JOB / WEBHOOK
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'billing_audit_log'
             AND column_name = 'actor_type' AND character_maximum_length < 32
        ) THEN
          ALTER TABLE billing_audit_log ALTER COLUMN actor_type TYPE VARCHAR(32);
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'billing_audit_log'
             AND column_name = 'actor_id' AND character_maximum_length < 128
        ) THEN
          ALTER TABLE billing_audit_log ALTER COLUMN actor_id TYPE VARCHAR(128);
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'billing_audit_log'
             AND column_name = 'action' AND character_maximum_length < 120
        ) THEN
          ALTER TABLE billing_audit_log ALTER COLUMN action TYPE VARCHAR(120);
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'billing_audit_log'
             AND column_name = 'entity_type' AND character_maximum_length < 64
        ) THEN
          ALTER TABLE billing_audit_log ALTER COLUMN entity_type TYPE VARCHAR(64);
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'billing_audit_log'
             AND column_name = 'entity_id' AND character_maximum_length < 128
        ) THEN
          ALTER TABLE billing_audit_log ALTER COLUMN entity_id TYPE VARCHAR(128);
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'billing_audit_log'
             AND column_name = 'request_id' AND character_maximum_length < 128
        ) THEN
          ALTER TABLE billing_audit_log ALTER COLUMN request_id TYPE VARCHAR(128);
        END IF;
      END $$;
    `);

    await assertNoViolations(
      queryRunner,
      `SELECT count(*) AS count
         FROM billing_audit_log
        WHERE actor_type NOT IN (
          'USER',
          'ADMIN',
          'SERVICE',
          'SYSTEM',
          'SYSTEM_JOB',
          'PROVIDER',
          'WEBHOOK'
        )`,
      'billing_audit_log.actor_type không hợp lệ',
    );

    await queryRunner.query(
      'ALTER TABLE billing_audit_log DROP CONSTRAINT IF EXISTS chk_billing_audit_log_actor_type',
    );
    await queryRunner.query(`
      ALTER TABLE billing_audit_log
        ADD CONSTRAINT chk_billing_audit_log_actor_type
          CHECK (
            actor_type IN (
              'USER',
              'ADMIN',
              'SERVICE',
              'SYSTEM',
              'SYSTEM_JOB',
              'PROVIDER',
              'WEBHOOK'
            )
          )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM billing_audit_log
        WHERE actor_type IN ('SYSTEM_JOB', 'WEBHOOK')`,
      'billing_audit_log.actor_type_m024',
    );

    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM coin_payout_transaction
        WHERE beneficiary_snapshot <> '{}'::jsonb
           OR provider_payload IS NOT NULL
           OR error_code IS NOT NULL
           OR error_message IS NOT NULL
           OR idempotency_key IS NOT NULL
           OR initiated_at IS NOT NULL
           OR completed_at IS NOT NULL`,
      'coin_payout_transaction.m024_columns',
    );

    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM coin_ledger
        WHERE metadata IS NOT NULL`,
      'coin_ledger.metadata',
    );

    await queryRunner.query(
      'ALTER TABLE billing_audit_log DROP CONSTRAINT IF EXISTS chk_billing_audit_log_actor_type',
    );
    await queryRunner.query(`
      ALTER TABLE billing_audit_log
        ADD CONSTRAINT chk_billing_audit_log_actor_type
          CHECK (actor_type IN ('USER', 'ADMIN', 'SERVICE', 'SYSTEM', 'PROVIDER'))
    `);

    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_coin_payout_transaction_reconcile_pending',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS uq_coin_payout_transaction_idempotency_key',
    );

    await queryRunner.query(`
      ALTER TABLE coin_ledger
        DROP COLUMN IF EXISTS metadata
    `);

    await queryRunner.query(`
      ALTER TABLE coin_payout_transaction
        DROP COLUMN IF EXISTS completed_at,
        DROP COLUMN IF EXISTS initiated_at,
        DROP COLUMN IF EXISTS idempotency_key,
        DROP COLUMN IF EXISTS error_message,
        DROP COLUMN IF EXISTS error_code,
        DROP COLUMN IF EXISTS provider_payload,
        DROP COLUMN IF EXISTS beneficiary_snapshot
    `);
  }
}
