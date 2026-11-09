import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M004 — Inbox (chống xử lý trùng sự kiện/webhook provider) & Outbox (gửi sự kiện tin cậy, vd. đồng bộ tier sang SVC-1).
 * - inbox_message: UNIQUE(source, message_id) = provider event uniqueness; lưu hash payload + cờ đã verify chữ ký.
 * - outbox_event: retry có kiểm soát (attempts/available_at/locked_until), dedupe_key UNIQUE.
 */
export class BillingInboxOutbox1794096000003 implements MigrationInterface {
  name = 'BillingInboxOutbox1794096000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE inbox_message (
        id BIGSERIAL PRIMARY KEY,
        source VARCHAR(40) NOT NULL,
        message_id VARCHAR(128) NOT NULL,
        message_type VARCHAR(80),
        payload_hash CHAR(64) NOT NULL,
        payload JSONB,
        signature_verified BOOLEAN NOT NULL DEFAULT false,
        status VARCHAR(20) NOT NULL DEFAULT 'RECEIVED',
        attempts INT NOT NULL DEFAULT 0,
        last_error VARCHAR(500),
        received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        processed_at TIMESTAMPTZ,
        CONSTRAINT uq_inbox_message_source_message UNIQUE (source, message_id),
        CONSTRAINT chk_inbox_message_status
          CHECK (status IN ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED', 'DEAD')),
        CONSTRAINT chk_inbox_message_payload_hash CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
        CONSTRAINT chk_inbox_message_attempts CHECK (attempts >= 0),
        CONSTRAINT chk_inbox_message_processed
          CHECK (status <> 'PROCESSED' OR processed_at IS NOT NULL)
      )
    `);
    await queryRunner.query(
      'CREATE INDEX idx_inbox_message_status_received ON inbox_message (status, received_at)',
    );

    await queryRunner.query(`
      CREATE TABLE outbox_event (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        aggregate_type VARCHAR(40) NOT NULL,
        aggregate_id VARCHAR(64) NOT NULL,
        event_type VARCHAR(80) NOT NULL,
        destination VARCHAR(40) NOT NULL,
        payload JSONB NOT NULL,
        headers JSONB NOT NULL DEFAULT '{}'::jsonb,
        dedupe_key VARCHAR(128),
        status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
        attempts INT NOT NULL DEFAULT 0,
        available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        locked_until TIMESTAMPTZ,
        last_error VARCHAR(500),
        published_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT uq_outbox_event_dedupe_key UNIQUE (dedupe_key),
        CONSTRAINT chk_outbox_event_status
          CHECK (status IN ('PENDING', 'PROCESSING', 'PUBLISHED', 'FAILED', 'DEAD')),
        CONSTRAINT chk_outbox_event_attempts CHECK (attempts >= 0),
        CONSTRAINT chk_outbox_event_published
          CHECK (status <> 'PUBLISHED' OR published_at IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX idx_outbox_event_dispatch
        ON outbox_event (available_at)
        WHERE status IN ('PENDING', 'FAILED')
    `);
    await queryRunner.query(
      'CREATE INDEX idx_outbox_event_aggregate ON outbox_event (aggregate_type, aggregate_id, created_at)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM outbox_event',
      'outbox_event',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM inbox_message',
      'inbox_message',
    );
    await queryRunner.query('DROP TABLE outbox_event');
    await queryRunner.query('DROP TABLE inbox_message');
  }
}
