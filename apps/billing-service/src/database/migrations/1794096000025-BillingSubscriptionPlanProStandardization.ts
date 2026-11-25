import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M026 — Chuẩn hóa danh mục gói trả phí về hạng `PRO` duy nhất (`PRO_MONTHLY` 30 ngày & `PRO_YEARLY` 365 ngày):
 * 1. Giữ nguyên gói mặc định `FREE` (`tier = 'FREE'`, `is_active = true`).
 * 2. Ngừng kích hoạt an toàn (`is_active = false`) gói `PLUS_MONTHLY` / hạng `PLUS` cũ mà không xoá dòng hay đụng vào
 *    `payment_transaction.plan_snapshot`, đảm bảo toàn bộ khóa ngoại và snapshot giao dịch lịch sử nguyên vẹn.
 * 3. Đảm bảo tồn tại đúng 2 gói trả phí đang hoạt động: `PRO_MONTHLY` (`tier = 'PRO'`, 30 ngày) và `PRO_YEARLY` (`tier = 'PRO'`, 365 ngày).
 */
export class BillingSubscriptionPlanProStandardization1794096000025 implements MigrationInterface {
  name = 'BillingSubscriptionPlanProStandardization1794096000025';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE subscription_plan
         SET tier = 'FREE',
             updated_at = now()
       WHERE code = 'FREE'
         AND (tier IS NULL OR tier <> 'FREE')
    `);

    await queryRunner.query(`
      UPDATE subscription_plan
         SET tier = COALESCE(tier, 'PLUS'),
             is_active = false,
             updated_at = now()
       WHERE (code = 'PLUS_MONTHLY' OR tier = 'PLUS')
         AND is_active = true
    `);

    await queryRunner.query(`
      UPDATE subscription_plan
         SET tier = 'PRO',
             billing_cycle_days = 365,
             is_active = true,
             updated_at = now()
       WHERE code = 'PRO_YEARLY'
         AND deleted_at IS NULL
         AND NOT EXISTS (
           SELECT 1
             FROM subscription_plan other
            WHERE other.id <> subscription_plan.id
              AND other.tier = 'PRO'
              AND other.billing_cycle_days = 365
              AND other.is_active = true
              AND other.deleted_at IS NULL
         )
    `);

    await queryRunner.query(`
      UPDATE subscription_plan
         SET tier = 'PRO',
             billing_cycle_days = 30,
             is_active = true,
             deleted_at = NULL,
             updated_at = now()
       WHERE code = 'PRO_MONTHLY'
         AND NOT EXISTS (
           SELECT 1
             FROM subscription_plan other
            WHERE other.id <> subscription_plan.id
              AND other.tier = 'PRO'
              AND other.billing_cycle_days = 30
              AND other.is_active = true
              AND other.deleted_at IS NULL
         )
    `);

    await queryRunner.query(`
      INSERT INTO subscription_plan (
        code,
        tier,
        name,
        description,
        price,
        billing_cycle_days,
        trial_days,
        features,
        is_active,
        effective_at,
        version
      )
      SELECT
        'PRO_MONTHLY',
        'PRO',
        'Gói GiftMatch Pro (Tháng)',
        'Mở khóa toàn bộ quyền lợi GiftMatch Pro theo chu kỳ 30 ngày',
        COALESCE(
          (SELECT price FROM subscription_plan WHERE code = 'PLUS_MONTHLY' LIMIT 1),
          49000
        ),
        30,
        0,
        COALESCE(
          (SELECT features FROM subscription_plan WHERE code = 'PLUS_MONTHLY' LIMIT 1),
          '{"max_recipients": 50, "daily_free_spins": 3, "bonus_coins": 200}'::jsonb
        ),
        true,
        now(),
        1
      WHERE NOT EXISTS (
        SELECT 1 FROM subscription_plan WHERE code = 'PRO_MONTHLY'
      )
      AND NOT EXISTS (
        SELECT 1
          FROM subscription_plan
         WHERE tier = 'PRO'
           AND billing_cycle_days = 30
           AND is_active = true
           AND deleted_at IS NULL
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM subscription_plan sp
        WHERE sp.code = 'PRO_MONTHLY'
          AND (
            EXISTS (SELECT 1 FROM user_subscription us WHERE us.plan_id = sp.id)
            OR EXISTS (SELECT 1 FROM payment_transaction pt WHERE pt.plan_id = sp.id)
          )`,
      'subscription_plan PRO_MONTHLY đã phát sinh đăng ký hoặc giao dịch thanh toán lịch sử',
    );

    await queryRunner.query(`
      UPDATE subscription_plan
         SET is_active = false,
             deleted_at = COALESCE(deleted_at, now()),
             updated_at = now()
       WHERE code = 'PRO_MONTHLY'
    `);

    await queryRunner.query(`
      UPDATE subscription_plan
         SET is_active = true,
             updated_at = now()
       WHERE code = 'PLUS_MONTHLY'
         AND deleted_at IS NULL
         AND NOT EXISTS (
           SELECT 1
             FROM subscription_plan other
            WHERE other.id <> subscription_plan.id
              AND other.tier = subscription_plan.tier
              AND other.billing_cycle_days = subscription_plan.billing_cycle_days
              AND other.is_active = true
              AND other.deleted_at IS NULL
         )
    `);
  }
}
