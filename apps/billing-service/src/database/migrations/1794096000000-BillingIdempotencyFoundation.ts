import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M001 — Nền tảng Idempotency (dùng chung cho checkout, ví, webhook nội bộ).
 * Lưu fingerprint SHA-256 (hex) của request để phát hiện "cùng key nhưng khác payload".
 * Chỉ tạo bảng MỚI; không chạm 9 bảng gốc.
 */
export class BillingIdempotencyFoundation1794096000000 implements MigrationInterface {
  name = 'BillingIdempotencyFoundation1794096000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE idempotency_record (
        id BIGSERIAL PRIMARY KEY,
        scope VARCHAR(64) NOT NULL,
        idempotency_key VARCHAR(128) NOT NULL,
        owner_user_id INT,
        request_fingerprint CHAR(64) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'IN_PROGRESS',
        response_status SMALLINT,
        response_body JSONB,
        resource_type VARCHAR(40),
        resource_id VARCHAR(64),
        locked_until TIMESTAMPTZ,
        expires_at TIMESTAMPTZ,
        version INT NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT uq_idempotency_record_scope_key UNIQUE (scope, idempotency_key),
        CONSTRAINT chk_idempotency_record_status
          CHECK (status IN ('IN_PROGRESS', 'COMPLETED', 'FAILED')),
        CONSTRAINT chk_idempotency_record_fingerprint
          CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
        CONSTRAINT chk_idempotency_record_key_not_blank
          CHECK (length(btrim(idempotency_key)) > 0 AND length(btrim(scope)) > 0),
        CONSTRAINT chk_idempotency_record_completed_response
          CHECK (status <> 'COMPLETED' OR response_status IS NOT NULL),
        CONSTRAINT chk_idempotency_record_version CHECK (version >= 1)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX idx_idempotency_record_owner_created
        ON idempotency_record (owner_user_id, created_at DESC)
        WHERE owner_user_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX idx_idempotency_record_status_expires
        ON idempotency_record (status, expires_at)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM idempotency_record',
      'idempotency_record',
    );
    await queryRunner.query('DROP TABLE idempotency_record');
  }
}
