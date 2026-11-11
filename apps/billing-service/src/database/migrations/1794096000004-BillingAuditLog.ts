import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M005 — Audit log bất biến (append-only) cho thao tác tiền/Coin/ADMIN.
 * Trigger chặn UPDATE/DELETE/TRUNCATE ở tầng DB.
 */
export class BillingAuditLog1794096000004 implements MigrationInterface {
  name = 'BillingAuditLog1794096000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE billing_audit_log (
        id BIGSERIAL PRIMARY KEY,
        actor_type VARCHAR(20) NOT NULL,
        actor_id VARCHAR(64),
        action VARCHAR(80) NOT NULL,
        entity_type VARCHAR(40) NOT NULL,
        entity_id VARCHAR(64),
        request_id VARCHAR(64),
        before_data JSONB,
        after_data JSONB,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_billing_audit_log_actor_type
          CHECK (actor_type IN ('USER', 'ADMIN', 'SERVICE', 'SYSTEM', 'PROVIDER'))
      )
    `);
    await queryRunner.query(
      'CREATE INDEX idx_billing_audit_log_entity ON billing_audit_log (entity_type, entity_id, created_at)',
    );
    await queryRunner.query(
      'CREATE INDEX idx_billing_audit_log_actor ON billing_audit_log (actor_type, actor_id, created_at)',
    );
    await queryRunner.query(`
      CREATE FUNCTION billing_audit_log_block_mutation() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'billing_audit_log là append-only (% bị chặn)', TG_OP
          USING ERRCODE = 'insufficient_privilege';
      END;
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_billing_audit_log_no_update_delete
        BEFORE UPDATE OR DELETE ON billing_audit_log
        FOR EACH ROW EXECUTE FUNCTION billing_audit_log_block_mutation()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_billing_audit_log_no_truncate
        BEFORE TRUNCATE ON billing_audit_log
        FOR EACH STATEMENT EXECUTE FUNCTION billing_audit_log_block_mutation()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM billing_audit_log',
      'billing_audit_log',
    );
    await queryRunner.query('DROP TABLE billing_audit_log');
    await queryRunner.query('DROP FUNCTION billing_audit_log_block_mutation()');
  }
}
