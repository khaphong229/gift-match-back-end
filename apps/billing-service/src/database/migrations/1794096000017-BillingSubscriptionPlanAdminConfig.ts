import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertNoViolations, assertSafeToRollback } from '../migration-helpers';

/**
 * M018 — Quản trị danh mục gói Subscription (`subscription_plan`) dành cho Admin (Prompt 33):
 * 1. Bổ sung `tier` (`FREE` | `PLUS` | `PRO`), `trial_days` (`0..365`), `effective_at` (`TIMESTAMPTZ`),
 *    `created_by_admin_id`, `updated_by_admin_id`, `audit_trail` (`JSONB` lưu lịch sử phiên bản trước/sau để đối soát & rollback),
 *    và `updated_at`.
 * 2. Ràng buộc `price = trunc(price)` (số nguyên VND chính xác), `trial_days >= 0`, và partial unique index
 *    `uq_subscription_plan_active_tier_cycle` chống trùng danh tính gói đang `is_active = true`.
 * 3. Tuyệt đối KHÔNG sửa dữ liệu lịch sử trong `payment_transaction.plan_snapshot` hoặc `user_subscription.renewal_metadata`.
 */
export class BillingSubscriptionPlanAdminConfig1794096000017 implements MigrationInterface {
  name = 'BillingSubscriptionPlanAdminConfig1794096000017';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await assertNoViolations(
      queryRunner,
      'SELECT count(*) AS count FROM subscription_plan WHERE price <> trunc(price)',
      'subscription_plan có price không phải số nguyên VND',
    );

    await queryRunner.query(`
      ALTER TABLE subscription_plan
        ADD COLUMN IF NOT EXISTS tier VARCHAR(20),
        ADD COLUMN IF NOT EXISTS trial_days INT NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS effective_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        ADD COLUMN IF NOT EXISTS created_by_admin_id INT,
        ADD COLUMN IF NOT EXISTS updated_by_admin_id INT,
        ADD COLUMN IF NOT EXISTS audit_trail JSONB NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    `);

    await queryRunner.query(`
      ALTER TABLE subscription_plan
        ADD CONSTRAINT chk_subscription_plan_price_integer
          CHECK (price = trunc(price)),
        ADD CONSTRAINT chk_subscription_plan_tier
          CHECK (tier IS NULL OR tier IN ('FREE', 'PLUS', 'PRO')),
        ADD CONSTRAINT chk_subscription_plan_trial_days
          CHECK (trial_days >= 0 AND trial_days <= 365),
        ADD CONSTRAINT chk_subscription_plan_admin_ids
          CHECK (
            (created_by_admin_id IS NULL OR created_by_admin_id > 0)
            AND (updated_by_admin_id IS NULL OR updated_by_admin_id > 0)
          )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_subscription_plan_active_tier_cycle
        ON subscription_plan (tier, billing_cycle_days)
        WHERE is_active = true AND deleted_at IS NULL AND tier IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX idx_subscription_plan_active_effective
        ON subscription_plan (is_active, effective_at DESC, id ASC)
        WHERE deleted_at IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM subscription_plan
        WHERE trial_days <> 0
           OR created_by_admin_id IS NOT NULL
           OR updated_by_admin_id IS NOT NULL
           OR jsonb_array_length(audit_trail) > 0`,
      'subscription_plan đã có cấu hình quản trị hoặc lịch sử audit_trail',
    );

    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_subscription_plan_active_effective',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS uq_subscription_plan_active_tier_cycle',
    );

    await queryRunner.query(`
      ALTER TABLE subscription_plan
        DROP CONSTRAINT IF EXISTS chk_subscription_plan_admin_ids,
        DROP CONSTRAINT IF EXISTS chk_subscription_plan_trial_days,
        DROP CONSTRAINT IF EXISTS chk_subscription_plan_tier,
        DROP CONSTRAINT IF EXISTS chk_subscription_plan_price_integer,
        DROP COLUMN IF EXISTS audit_trail,
        DROP COLUMN IF EXISTS updated_by_admin_id,
        DROP COLUMN IF EXISTS created_by_admin_id,
        DROP COLUMN IF EXISTS effective_at,
        DROP COLUMN IF EXISTS trial_days,
        DROP COLUMN IF EXISTS tier
    `);
  }
}
