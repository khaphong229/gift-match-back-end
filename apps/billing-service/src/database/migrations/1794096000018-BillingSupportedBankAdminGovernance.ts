import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertNoViolations, assertSafeToRollback } from '../migration-helpers';

/**
 * M019 — Quản trị danh sách ngân hàng Direct Debit (`supported_bank`) dành cho Admin (Prompt 34):
 * 1. Bổ sung `note` (`VARCHAR(1000)`), `existing_mandate_policy` (`PAUSE_RENEWAL_NOTIFY_USER` | `ALLOW_EXISTING_ACTIVE_MANDATES`),
 *    và `audit_trail` (`JSONB` lưu lịch sử thay đổi trước/sau cho từng phiên bản).
 * 2. Ràng buộc cứng ở mức DB:
 *    - `enabled = true` bắt buộc `provider_supported = true`, `verified_at IS NOT NULL`, và `source` thuộc nguồn chứng nhận Direct Debit
 *      (tuyệt đối không cho bật ngân hàng từ `GET /v1/get-banks` Banking/VA hoặc bản nháp chưa chứng nhận).
 *    - `ALLOW_EXISTING_ACTIVE_MANDATES` chỉ hợp lệ khi `provider_supported = true` và `verified_at IS NOT NULL`.
 *    - `display_order` nằm trong khoảng `0..10000`.
 * 3. Tuyệt đối KHÔNG xoá hoặc tự động revoke bản ghi `direct_debit_mandate` hay giao dịch lịch sử khi tắt ngân hàng.
 */
export class BillingSupportedBankAdminGovernance1794096000018 implements MigrationInterface {
  name = 'BillingSupportedBankAdminGovernance1794096000018';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await assertNoViolations(
      queryRunner,
      `SELECT count(*) AS count
         FROM supported_bank
        WHERE enabled = true
          AND (
            provider_supported = false
            OR verified_at IS NULL
            OR source NOT IN (
              'TINGEE_DIRECT_DEBIT_CERTIFIED',
              'MERCHANT_WHITELIST_CERTIFIED',
              'TEST_ONLY'
            )
          )`,
      'supported_bank có bản ghi đang enabled=true nhưng chưa được chứng nhận Direct Debit hợp lệ',
    );

    await assertNoViolations(
      queryRunner,
      `SELECT count(*) AS count
         FROM supported_bank
        WHERE display_order < 0 OR display_order > 10000`,
      'supported_bank có display_order ngoài phạm vi 0..10000',
    );

    await queryRunner.query(`
      ALTER TABLE supported_bank
        ADD COLUMN note VARCHAR(1000),
        ADD COLUMN existing_mandate_policy VARCHAR(40) NOT NULL DEFAULT 'PAUSE_RENEWAL_NOTIFY_USER',
        ADD COLUMN audit_trail JSONB NOT NULL DEFAULT '[]'::jsonb
    `);

    await queryRunner.query(`
      ALTER TABLE supported_bank
        ADD CONSTRAINT chk_supported_bank_existing_mandate_policy
          CHECK (
            existing_mandate_policy IN (
              'PAUSE_RENEWAL_NOTIFY_USER',
              'ALLOW_EXISTING_ACTIVE_MANDATES'
            )
          ),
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
        ADD CONSTRAINT chk_supported_bank_grandfather_requires_support
          CHECK (
            existing_mandate_policy <> 'ALLOW_EXISTING_ACTIVE_MANDATES'
            OR (provider_supported = true AND verified_at IS NOT NULL)
          ),
        ADD CONSTRAINT chk_supported_bank_display_order
          CHECK (display_order >= 0 AND display_order <= 10000)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_supported_bank_admin_list
        ON supported_bank (display_order ASC, bank_bin ASC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM supported_bank
        WHERE note IS NOT NULL
           OR existing_mandate_policy <> 'PAUSE_RENEWAL_NOTIFY_USER'
           OR jsonb_array_length(audit_trail) > 0`,
      'supported_bank đã có ghi chú quản trị, chính sách existing_mandate_policy hoặc lịch sử audit_trail',
    );

    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_supported_bank_admin_list',
    );

    await queryRunner.query(`
      ALTER TABLE supported_bank
        DROP CONSTRAINT chk_supported_bank_display_order,
        DROP CONSTRAINT chk_supported_bank_grandfather_requires_support,
        DROP CONSTRAINT chk_supported_bank_enabled_requires_certified_support,
        DROP CONSTRAINT chk_supported_bank_existing_mandate_policy,
        DROP COLUMN audit_trail,
        DROP COLUMN existing_mandate_policy,
        DROP COLUMN note
    `);
  }
}
