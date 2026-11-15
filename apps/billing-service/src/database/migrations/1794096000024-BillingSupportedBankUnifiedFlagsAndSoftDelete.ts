import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertNoViolations, assertSafeToRollback } from '../migration-helpers';

/**
 * M025 — Hợp nhất quản trị ngân hàng rút tiền và gia hạn tự động (`supported_bank`):
 * 1. Bổ sung 2 cờ độc lập `supports_withdrawal` (mặc định `true`) và `supports_auto_renew` (mặc định `false`),
 *    cùng cột xoá mềm `deleted_at` (`TIMESTAMPTZ`) để bảo toàn đối soát lịch sử khi ngân hàng từng phát sinh giao dịch.
 * 2. Tự động bật `supports_auto_renew = true` cho các ngân hàng đã đạt chuẩn chứng nhận Direct Debit hiện hữu.
 * 3. Điều chỉnh ràng buộc `chk_supported_bank_enabled_requires_certified_support` và `chk_supported_bank_no_va_inference`
 *    để chỉ bắt buộc chứng nhận Direct Debit khi `enabled = true AND supports_auto_renew = true AND deleted_at IS NULL`,
 *    cho phép kích hoạt ngân hàng chỉ phục vụ rút tiền (`supports_withdrawal = true`, `supports_auto_renew = false`).
 */
export class BillingSupportedBankUnifiedFlagsAndSoftDelete1794096000024 implements MigrationInterface {
  name = 'BillingSupportedBankUnifiedFlagsAndSoftDelete1794096000024';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE supported_bank
        ADD COLUMN IF NOT EXISTS supports_withdrawal BOOLEAN NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS supports_auto_renew BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ
    `);

    await queryRunner.query(`
      UPDATE supported_bank
         SET supports_auto_renew = true
       WHERE provider_supported = true
         AND verified_at IS NOT NULL
         AND source IN (
           'TINGEE_DIRECT_DEBIT_CERTIFIED',
           'MERCHANT_WHITELIST_CERTIFIED',
           'TEST_ONLY'
         )
    `);

    await assertNoViolations(
      queryRunner,
      `SELECT count(*) AS count
         FROM supported_bank
        WHERE deleted_at IS NOT NULL
          AND enabled = true`,
      'supported_bank có bản ghi đã deleted_at nhưng vẫn enabled=true',
    );

    await queryRunner.query(`
      ALTER TABLE supported_bank
        DROP CONSTRAINT IF EXISTS chk_supported_bank_enabled_requires_certified_support,
        DROP CONSTRAINT IF EXISTS chk_supported_bank_no_va_inference,
        DROP CONSTRAINT IF EXISTS chk_supported_bank_soft_delete_disables_bank
    `);

    await queryRunner.query(`
      ALTER TABLE supported_bank
        ADD CONSTRAINT chk_supported_bank_enabled_requires_certified_support
          CHECK (
            enabled = false
            OR supports_auto_renew = false
            OR deleted_at IS NOT NULL
            OR (
              provider_supported = true
              AND verified_at IS NOT NULL
              AND source IN (
                'TINGEE_DIRECT_DEBIT_CERTIFIED',
                'MERCHANT_WHITELIST_CERTIFIED',
                'TEST_ONLY'
              )
            )
          ),
        ADD CONSTRAINT chk_supported_bank_no_va_inference
          CHECK (
            source <> 'TINGEE_GET_BANKS_VA_UNVERIFIED'
            OR (
              provider_supported = false
              AND (enabled = false OR supports_auto_renew = false)
            )
          ),
        ADD CONSTRAINT chk_supported_bank_soft_delete_disables_bank
          CHECK (deleted_at IS NULL OR enabled = false)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_supported_bank_withdrawal_active
        ON supported_bank (display_order ASC, bank_bin ASC)
        WHERE enabled = true AND supports_withdrawal = true AND deleted_at IS NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_supported_bank_auto_renew_active
        ON supported_bank (display_order ASC, bank_bin ASC)
        WHERE enabled = true AND supports_auto_renew = true AND deleted_at IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM supported_bank
        WHERE deleted_at IS NOT NULL
           OR supports_withdrawal = false
           OR (
             enabled = true
             AND (
               provider_supported = false
               OR verified_at IS NULL
               OR source NOT IN (
                 'TINGEE_DIRECT_DEBIT_CERTIFIED',
                 'MERCHANT_WHITELIST_CERTIFIED',
                 'TEST_ONLY'
               )
             )
           )`,
      'supported_bank đang có cấu hình rút tiền độc lập hoặc bản ghi xoá mềm không tương thích rollback',
    );

    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_supported_bank_auto_renew_active',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_supported_bank_withdrawal_active',
    );

    await queryRunner.query(`
      ALTER TABLE supported_bank
        DROP CONSTRAINT IF EXISTS chk_supported_bank_soft_delete_disables_bank,
        DROP CONSTRAINT IF EXISTS chk_supported_bank_enabled_requires_certified_support,
        DROP CONSTRAINT IF EXISTS chk_supported_bank_no_va_inference
    `);

    await queryRunner.query(`
      ALTER TABLE supported_bank
        ADD CONSTRAINT chk_supported_bank_enabled_requires_certified_support
          CHECK (
            enabled = false
            OR (
              provider_supported = true
              AND verified_at IS NOT NULL
              AND source IN (
                'TINGEE_DIRECT_DEBIT_CERTIFIED',
                'MERCHANT_WHITELIST_CERTIFIED',
                'TEST_ONLY'
              )
            )
          ),
        ADD CONSTRAINT chk_supported_bank_no_va_inference
          CHECK (
            source <> 'TINGEE_GET_BANKS_VA_UNVERIFIED'
            OR (provider_supported = false AND enabled = false)
          ),
        DROP COLUMN IF EXISTS deleted_at,
        DROP COLUMN IF EXISTS supports_auto_renew,
        DROP COLUMN IF EXISTS supports_withdrawal
    `);
  }
}
