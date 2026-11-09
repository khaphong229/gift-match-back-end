import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * M006 — View đối soát READ-ONLY (không backfill, không tự cộng/trừ).
 * - v_billing_wallet_reconciliation: số dư ví vs tổng ledger, locked_coin vs reservation ACTIVE.
 *   Seed gốc có ví (user 1 = 120, user 2 = 500) KHÔNG có ledger => `unexplained_balance` > 0 được báo cáo,
 *   cần nhóm phê duyệt cách xử lý (không tự tạo ledger mở đầu).
 * - v_billing_payment_reconciliation: thanh toán lệch số tiền / đã trả nhưng chưa có subscription ACTIVE.
 *   Không tự kích hoạt PRO cho user 2 hay cộng thưởng recipient cũ.
 */
export class BillingReconciliationViews1794096000005 implements MigrationInterface {
  name = 'BillingReconciliationViews1794096000005';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE VIEW v_billing_wallet_reconciliation AS
      SELECT
        w.user_id,
        w.coin_balance,
        w.locked_coin,
        w.available_coin,
        COALESCE(l.ledger_sum, 0) AS ledger_sum,
        COALESCE(l.ledger_count, 0) AS ledger_count,
        l.last_balance_after,
        COALESCE(r.active_reserved, 0) AS active_reserved,
        w.coin_balance - COALESCE(l.ledger_sum, 0) AS unexplained_balance,
        w.locked_coin - COALESCE(r.active_reserved, 0) AS locked_mismatch,
        (l.last_balance_after IS NOT NULL AND l.last_balance_after <> w.coin_balance)
          AS last_balance_mismatch
      FROM user_wallet w
      LEFT JOIN (
        SELECT
          user_id,
          SUM(amount) AS ledger_sum,
          COUNT(*) AS ledger_count,
          (array_agg(balance_after ORDER BY id DESC))[1] AS last_balance_after
        FROM coin_ledger
        GROUP BY user_id
      ) l ON l.user_id = w.user_id
      LEFT JOIN (
        SELECT user_id, SUM(amount) AS active_reserved
        FROM coin_reservation
        WHERE status = 'ACTIVE'
        GROUP BY user_id
      ) r ON r.user_id = w.user_id
    `);
    await queryRunner.query(`
      CREATE VIEW v_billing_payment_reconciliation AS
      SELECT
        p.id AS payment_id,
        p.user_id,
        p.order_code,
        p.provider,
        p.status AS payment_status,
        p.amount,
        p.amount_paid,
        p.paid_at,
        p.subscription_id,
        s.status AS subscription_status,
        (p.amount_paid <> p.amount) AS amount_mismatch,
        (
          p.status IN ('PAID', 'PAID_PENDING_SYNC')
          AND (p.subscription_id IS NULL OR s.status IS DISTINCT FROM 'ACTIVE')
        ) AS paid_without_active_subscription
      FROM payment_transaction p
      LEFT JOIN user_subscription s ON s.id = p.subscription_id
      WHERE p.deleted_at IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // View không chứa dữ liệu => rollback an toàn.
    await queryRunner.query('DROP VIEW v_billing_payment_reconciliation');
    await queryRunner.query('DROP VIEW v_billing_wallet_reconciliation');
  }
}
