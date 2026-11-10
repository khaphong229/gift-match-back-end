import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M006 — Danh sách ngân hàng Direct Debit có chứng nhận (`supported_bank`):
 * - `bank_bin` bắt buộc là `VARCHAR(16)` UNIQUE để giữ nguyên chữ số `0` ở đầu (ví dụ `'01201001'`), tuyệt đối không ép kiểu số nguyên.
 * - Chỉ các ngân hàng được Tingee xác nhận hỗ trợ Direct Debit cho merchant (`provider_supported = true`, `verified_at IS NOT NULL`,
 *   `source` thuộc nguồn chứng nhận Direct Debit) VÀ được admin bật (`enabled = true`) mới được hiển thị trên
 *   `GET /api/v1/subscriptions/direct-debit/banks`.
 * - Cấm suy diễn hỗ trợ Direct Debit từ API `GET /v1/get-banks` (danh sách ngân hàng Banking/VA chung).
 * - Không seed dữ liệu giả Production; dữ liệu kiểm thử bắt buộc gắn `source = 'TEST_ONLY'`.
 */
export class BillingSupportedBank1794096000006 implements MigrationInterface {
  name = 'BillingSupportedBank1794096000006';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS supported_bank (
        id               SERIAL PRIMARY KEY,
        bank_bin         VARCHAR(16)  NOT NULL,
        bank_code        VARCHAR(40)  NOT NULL,
        bank_name        VARCHAR(150) NOT NULL,
        short_name       VARCHAR(80),
        logo_url         VARCHAR(500),
        provider         VARCHAR(30)  NOT NULL DEFAULT 'TINGEE',
        provider_supported BOOLEAN    NOT NULL DEFAULT false,
        verified_at      TIMESTAMPTZ,
        source           VARCHAR(60)  NOT NULL,
        enabled          BOOLEAN      NOT NULL DEFAULT false,
        display_order    INT          NOT NULL DEFAULT 100,
        version          INT          NOT NULL DEFAULT 1,
        audit_metadata   JSONB        NOT NULL DEFAULT '{}'::jsonb,
        verified_by      VARCHAR(64),
        created_by       VARCHAR(64),
        updated_by       VARCHAR(64),
        created_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
        updated_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
        CONSTRAINT uq_supported_bank_bin UNIQUE (bank_bin),
        CONSTRAINT chk_supported_bank_bin_digits CHECK (bank_bin ~ '^[0-9]{6,12}$'),
        CONSTRAINT chk_supported_bank_source CHECK (
          source IN (
            'TINGEE_DIRECT_DEBIT_CERTIFIED',
            'MERCHANT_WHITELIST_CERTIFIED',
            'TEST_ONLY',
            'TINGEE_GET_BANKS_VA_UNVERIFIED',
            'MANUAL_DRAFT'
          )
        ),
        CONSTRAINT chk_supported_bank_certified_requires_verified_at CHECK (
          provider_supported = false OR verified_at IS NOT NULL
        ),
        CONSTRAINT chk_supported_bank_no_va_inference CHECK (
          source <> 'TINGEE_GET_BANKS_VA_UNVERIFIED' OR (provider_supported = false AND enabled = false)
        ),
        CONSTRAINT chk_supported_bank_version CHECK (version >= 1),
        CONSTRAINT chk_supported_bank_logo_https CHECK (
          logo_url IS NULL OR logo_url ~ '^https://'
        )
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_supported_bank_active_order
        ON supported_bank (display_order ASC, bank_bin ASC)
        WHERE provider_supported = true AND enabled = true
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM supported_bank',
      'supported_bank',
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_supported_bank_active_order`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS supported_bank`);
  }
}
