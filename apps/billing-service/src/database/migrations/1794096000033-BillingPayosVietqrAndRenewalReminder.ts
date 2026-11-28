import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M034 — Chuyển đổi thanh toán QR & chi hộ sang payOS, danh bạ ngân hàng sang VietQR,
 * và bổ sung theo dõi nhắc email gia hạn trước 3 ngày / tự động hạ gói FREE khi hết hạn:
 * 1. `payment_transaction`: thêm `payos_order_code BIGINT` (unique partial index) để đối soát payOS v2
 *    song song với `order_code` (`GM...`), giữ nguyên toàn bộ giao dịch lịch sử Tingee/SePay.
 * 2. `user_subscription`: thêm `renewal_reminder_sent_at`, `renewal_reminder_for_expires_at`,
 *    index quét hết hạn & đặt mặc định `auto_renew = false`, `preferred_provider = 'PAYOS'`.
 * 3. `coin_payout_transaction`: đổi mặc định `provider = 'PAYOS'` (giữ nguyên toàn bộ lịch sử payout cũ).
 * 4. `supported_bank`: mở rộng nguồn `VIETQR_DIRECTORY`, `PAYOS_DIRECTORY`, `MANUAL_ADMIN_ENTRY`,
 *    đặt mặc định `provider = 'VIETQR'` và `supports_auto_renew = false`.
 * 5. Tuyệt đối KHÔNG xóa bảng lịch sử (`direct_debit_mandate`, `subscription_renewal_attempt`) hay dữ liệu cũ.
 */
export class BillingPayosVietqrAndRenewalReminder1794096000033 implements MigrationInterface {
  name = 'BillingPayosVietqrAndRenewalReminder1794096000033';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE payment_transaction
        ADD COLUMN IF NOT EXISTS payos_order_code BIGINT
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_transaction_payos_order_code
        ON payment_transaction (payos_order_code)
        WHERE payos_order_code IS NOT NULL
    `);

    await queryRunner.query(`
      ALTER TABLE user_subscription
        ADD COLUMN IF NOT EXISTS renewal_reminder_sent_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS renewal_reminder_for_expires_at TIMESTAMPTZ,
        ALTER COLUMN auto_renew SET DEFAULT false,
        ALTER COLUMN preferred_provider SET DEFAULT 'PAYOS'
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_user_subscription_expiry_lifecycle
        ON user_subscription (status, expires_at)
        WHERE expires_at IS NOT NULL
    `);

    await queryRunner.query(`
      ALTER TABLE coin_payout_transaction
        ALTER COLUMN provider SET DEFAULT 'PAYOS'
    `);

    await queryRunner.query(`
      ALTER TABLE supported_bank
        ALTER COLUMN provider SET DEFAULT 'VIETQR',
        ALTER COLUMN supports_auto_renew SET DEFAULT false
    `);

    await queryRunner.query(`
      ALTER TABLE supported_bank
        DROP CONSTRAINT IF EXISTS chk_supported_bank_source,
        DROP CONSTRAINT IF EXISTS chk_supported_bank_enabled_requires_certified_support
    `);

    await queryRunner.query(`
      ALTER TABLE supported_bank
        ADD CONSTRAINT chk_supported_bank_source CHECK (
          source IN (
            'VIETQR_DIRECTORY',
            'PAYOS_DIRECTORY',
            'MANUAL_ADMIN_ENTRY',
            'TINGEE_DIRECT_DEBIT_CERTIFIED',
            'MERCHANT_WHITELIST_CERTIFIED',
            'TEST_ONLY',
            'TINGEE_GET_BANKS_VA_UNVERIFIED',
            'MANUAL_DRAFT'
          )
        )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT (
         (SELECT count(*) FROM payment_transaction WHERE payos_order_code IS NOT NULL)
         + (SELECT count(*) FROM user_subscription WHERE renewal_reminder_sent_at IS NOT NULL)
         + (SELECT count(*) FROM supported_bank WHERE source IN ('VIETQR_DIRECTORY', 'PAYOS_DIRECTORY', 'MANUAL_ADMIN_ENTRY'))
       ) AS count`,
      'billing_db đã có dữ liệu payOS/VietQR/renewal reminder mới',
    );

    await queryRunner.query(`
      ALTER TABLE supported_bank
        DROP CONSTRAINT IF EXISTS chk_supported_bank_source
    `);

    await queryRunner.query(`
      ALTER TABLE supported_bank
        ADD CONSTRAINT chk_supported_bank_source CHECK (
          source IN (
            'TINGEE_DIRECT_DEBIT_CERTIFIED',
            'MERCHANT_WHITELIST_CERTIFIED',
            'TEST_ONLY',
            'TINGEE_GET_BANKS_VA_UNVERIFIED',
            'MANUAL_DRAFT'
          )
        ),
        ALTER COLUMN provider SET DEFAULT 'TINGEE'
    `);

    await queryRunner.query(`
      ALTER TABLE coin_payout_transaction
        ALTER COLUMN provider SET DEFAULT 'TINGEE'
    `);

    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_user_subscription_expiry_lifecycle',
    );

    await queryRunner.query(`
      ALTER TABLE user_subscription
        DROP COLUMN IF EXISTS renewal_reminder_for_expires_at,
        DROP COLUMN IF EXISTS renewal_reminder_sent_at,
        ALTER COLUMN auto_renew SET DEFAULT true,
        ALTER COLUMN preferred_provider SET DEFAULT 'SEPAY'
    `);

    await queryRunner.query(
      'DROP INDEX IF EXISTS uq_payment_transaction_payos_order_code',
    );

    await queryRunner.query(`
      ALTER TABLE payment_transaction
        DROP COLUMN IF EXISTS payos_order_code
    `);
  }
}
