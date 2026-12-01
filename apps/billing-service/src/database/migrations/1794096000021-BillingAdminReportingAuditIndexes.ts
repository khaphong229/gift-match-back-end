import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * M022 — Chỉ mục phục vụ báo cáo tổng hợp Admin Dashboard, danh sách vận hành & lịch sử Audit (Prompt 37):
 * - Chỉ bổ sung các index không phá hủy (IF NOT EXISTS) trên các bảng nội bộ của `billing_db`:
 *   + `billing_audit_log`: lọc theo `action`, `request_id`, và phân trang theo `created_at DESC, id DESC`.
 *   + `payment_transaction`: tổng hợp doanh thu và phân trang theo `status, created_at DESC`, `paid_at DESC`.
 *   + `user_subscription`: lọc và phân trang danh sách gói đăng ký theo `status, created_at DESC`.
 *   + `referral_reward_record`: lọc và phân trang lịch sử giới thiệu theo `status, created_at DESC`.
 *   + `coin_ledger`: lọc sổ cái read-only của Admin theo `reason_code, created_at DESC` và `created_at DESC, id DESC`.
 */
export class BillingAdminReportingAuditIndexes1794096000021 implements MigrationInterface {
  name = 'BillingAdminReportingAuditIndexes1794096000021';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_billing_audit_log_created_id
        ON billing_audit_log (created_at DESC, id DESC)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_billing_audit_log_action_created
        ON billing_audit_log (action, created_at DESC)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_billing_audit_log_request_id
        ON billing_audit_log (request_id)
        WHERE request_id IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_payment_tx_admin_status_created
        ON payment_transaction (status, created_at DESC)
        WHERE deleted_at IS NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_payment_tx_admin_paid_at
        ON payment_transaction (paid_at DESC)
        WHERE paid_at IS NOT NULL AND deleted_at IS NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_user_sub_admin_status_created
        ON user_subscription (status, created_at DESC)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_referral_record_admin_status_created
        ON referral_reward_record (status, created_at DESC)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_coin_ledger_admin_created_id
        ON coin_ledger (created_at DESC, id DESC)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_coin_ledger_admin_reason_created
        ON coin_ledger (reason_code, created_at DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_coin_ledger_admin_reason_created',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_coin_ledger_admin_created_id',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_referral_record_admin_status_created',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_user_sub_admin_status_created',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_payment_tx_admin_paid_at',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_payment_tx_admin_status_created',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_billing_audit_log_request_id',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_billing_audit_log_action_created',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_billing_audit_log_created_id',
    );
  }
}
