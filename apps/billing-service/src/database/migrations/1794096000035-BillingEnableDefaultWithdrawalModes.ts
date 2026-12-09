import { MigrationInterface, QueryRunner } from 'typeorm';

const DEFAULT_ENABLED_WITHDRAWABLE_SOURCES_JSON = JSON.stringify([
  'REFERRAL_REWARD',
  'REFERRAL_REWARD_REFERRER',
  'REFERRAL_REWARD_REFEREE',
  'RECIPIENT_COMPLETE',
  'WITHDRAWABLE_GRANT',
  'ADMIN_GRANT',
  'TOPUP',
  'CASHBACK',
  'VIDEO_REWARD',
  'VIDEO_VIEW_REWARD',
  'LUCKY_SPIN',
  'LUCKY_SPIN_REWARD',
  'DAILY_CHECKIN',
  'PRODUCT_VIEW',
  'PRODUCT_VIEW_REWARD',
]);

/**
 * M036 — Mặc định bật toàn bộ các chế độ quy đổi & rút xu trên cấu hình gốc v1 chưa qua Admin chỉnh sửa:
 * - `enabled = TRUE` (mở tính năng rút tiền từ xu)
 * - `auto_reject_enabled = TRUE` kèm `pending_auto_reject_after_hours = 72` (tự động từ chối đơn treo quá hạn)
 * - `withdrawable_policy_enabled = TRUE` kèm danh sách nguồn xu hợp lệ + nguồn khuyến mãi
 * - `audit_metadata.allowPromoCashout = true` (cho phép rút xu khuyến mãi: Điểm danh, Vòng quay, Xem video, Xem sản phẩm)
 * Không ghi đè nếu Admin đã lưu phiên bản cấu hình riêng (`version > 1` hoặc `updated_by_admin_id IS NOT NULL`).
 */
export class BillingEnableDefaultWithdrawalModes1794096000035 implements MigrationInterface {
  name = 'BillingEnableDefaultWithdrawalModes1794096000035';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE coin_conversion_rule
        ALTER COLUMN withdrawable_policy_enabled SET DEFAULT TRUE,
        ALTER COLUMN auto_reject_enabled SET DEFAULT TRUE,
        ALTER COLUMN pending_auto_reject_after_hours SET DEFAULT 72
    `);

    await queryRunner.query(`
      ALTER TABLE withdrawal_settings
        ALTER COLUMN withdrawable_policy_enabled SET DEFAULT TRUE,
        ALTER COLUMN auto_reject_enabled SET DEFAULT TRUE,
        ALTER COLUMN pending_auto_reject_after_hours SET DEFAULT 72
    `);

    await queryRunner.query(
      `
      UPDATE coin_conversion_rule
         SET enabled = TRUE,
             withdrawable_policy_enabled = TRUE,
             allowed_withdrawable_sources = $1::jsonb,
             auto_reject_enabled = TRUE,
             pending_auto_reject_after_hours = COALESCE(pending_auto_reject_after_hours, 72),
             audit_metadata = COALESCE(audit_metadata, '{}'::jsonb) || '{"allowPromoCashout":true}'::jsonb,
             updated_at = now()
       WHERE version = 1
         AND updated_by_admin_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM coin_conversion_rule WHERE version > 1)
      `,
      [DEFAULT_ENABLED_WITHDRAWABLE_SOURCES_JSON],
    );

    await queryRunner.query(
      `
      UPDATE withdrawal_settings
         SET enabled = TRUE,
             withdrawable_policy_enabled = TRUE,
             allowed_withdrawable_sources = $1::jsonb,
             auto_reject_enabled = TRUE,
             pending_auto_reject_after_hours = COALESCE(pending_auto_reject_after_hours, 72),
             audit_metadata = COALESCE(audit_metadata, '{}'::jsonb) || '{"allowPromoCashout":true}'::jsonb,
             updated_at = now()
       WHERE version = 1
         AND updated_by_admin_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM withdrawal_settings WHERE version > 1)
      `,
      [DEFAULT_ENABLED_WITHDRAWABLE_SOURCES_JSON],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE withdrawal_settings
         SET withdrawable_policy_enabled = FALSE,
             allowed_withdrawable_sources = '[]'::jsonb,
             auto_reject_enabled = FALSE,
             pending_auto_reject_after_hours = NULL,
             audit_metadata = COALESCE(audit_metadata, '{}'::jsonb) - 'allowPromoCashout',
             updated_at = now()
       WHERE version = 1
         AND updated_by_admin_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM withdrawal_settings WHERE version > 1)
    `);

    await queryRunner.query(`
      UPDATE coin_conversion_rule
         SET withdrawable_policy_enabled = FALSE,
             allowed_withdrawable_sources = '[]'::jsonb,
             auto_reject_enabled = FALSE,
             pending_auto_reject_after_hours = NULL,
             audit_metadata = COALESCE(audit_metadata, '{}'::jsonb) - 'allowPromoCashout',
             updated_at = now()
       WHERE version = 1
         AND updated_by_admin_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM coin_conversion_rule WHERE version > 1)
    `);

    await queryRunner.query(`
      ALTER TABLE withdrawal_settings
        ALTER COLUMN withdrawable_policy_enabled SET DEFAULT FALSE,
        ALTER COLUMN auto_reject_enabled SET DEFAULT FALSE,
        ALTER COLUMN pending_auto_reject_after_hours DROP DEFAULT
    `);

    await queryRunner.query(`
      ALTER TABLE coin_conversion_rule
        ALTER COLUMN withdrawable_policy_enabled SET DEFAULT FALSE,
        ALTER COLUMN auto_reject_enabled SET DEFAULT FALSE,
        ALTER COLUMN pending_auto_reject_after_hours DROP DEFAULT
    `);
  }
}
