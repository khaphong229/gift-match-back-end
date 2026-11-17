import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M017 — Hệ thống Voucher, Kho mã Voucher (`voucher_code`), Voucher của người dùng (`user_voucher`)
 * và Lịch sử đổi/sử dụng Voucher (`voucher_redemption`):
 * 1. `voucher`: Lưu cấu hình chương trình voucher (`title`, `cost_coin > 0`, `max_per_user >= 1`, `valid_from < valid_until`,
 *    `benefit_snapshot` JSONB, `conditions` JSONB, `source_type` INTERNAL/THIRD_PARTY kèm `partner_license_ref` bắt buộc cho bên thứ ba,
 *    tồn kho `total_quantity >= 0`, `available_quantity >= 0`, `issued_count >= 0`, `redeemed_count >= 0`,
 *    `audit_trail` JSONB lưu lịch sử trước/sau mọi thao tác của Admin, `version >= 1`).
 * 2. `voucher_code`: Lưu từng mã voucher thực tế đã mã hóa `AES-256-GCM` (`code_encrypted` định dạng `enc:v1:...`),
 *    `code_fingerprint` (`HMAC-SHA256` UNIQUE toàn cục chống import trùng mã), và `masked_code` (`********ABCD`) để hiển thị an toàn.
 * 3. `user_voucher` & `voucher_redemption`: Lưu `user_id` scalar (không FK chéo sang service khác),
 *    snapshot quyền lợi/điều kiện bất biến (`committed_benefit`, `committed_conditions`, `benefit_snapshot`, `conditions_snapshot`)
 *    tại thời điểm cấp phát để đảm bảo thay đổi cấu hình về sau không làm biến đổi quyền lợi đã cam kết.
 */
export class BillingVoucherAndRedemption1794096000016 implements MigrationInterface {
  name = 'BillingVoucherAndRedemption1794096000016';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS voucher (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        code_prefix VARCHAR(40) NOT NULL,
        title VARCHAR(180) NOT NULL,
        description TEXT,
        partner_name VARCHAR(120),
        source_type VARCHAR(32) NOT NULL DEFAULT 'INTERNAL',
        partner_license_ref VARCHAR(160),
        cost_coin INT NOT NULL,
        benefit_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        conditions JSONB NOT NULL DEFAULT '{}'::jsonb,
        total_quantity INT NOT NULL DEFAULT 0,
        available_quantity INT NOT NULL DEFAULT 0,
        issued_count INT NOT NULL DEFAULT 0,
        redeemed_count INT NOT NULL DEFAULT 0,
        max_per_user INT NOT NULL DEFAULT 1,
        valid_from TIMESTAMPTZ NOT NULL,
        valid_until TIMESTAMPTZ NOT NULL,
        status VARCHAR(24) NOT NULL DEFAULT 'DRAFT',
        created_by_admin_id INT,
        updated_by_admin_id INT,
        idempotency_key VARCHAR(160),
        audit_trail JSONB NOT NULL DEFAULT '[]'::jsonb,
        version INT NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_voucher_code_prefix_nonempty
          CHECK (length(btrim(code_prefix)) >= 2),
        CONSTRAINT chk_voucher_title_nonempty
          CHECK (length(btrim(title)) >= 3),
        CONSTRAINT chk_voucher_source_type
          CHECK (source_type IN ('INTERNAL', 'THIRD_PARTY')),
        CONSTRAINT chk_voucher_third_party_license
          CHECK (
            source_type <> 'THIRD_PARTY'
            OR (
              partner_name IS NOT NULL
              AND length(btrim(partner_name)) >= 2
              AND partner_license_ref IS NOT NULL
              AND length(btrim(partner_license_ref)) >= 4
            )
          ),
        CONSTRAINT chk_voucher_cost_coin_positive
          CHECK (cost_coin > 0),
        CONSTRAINT chk_voucher_quantities_non_negative
          CHECK (
            total_quantity >= 0
            AND available_quantity >= 0
            AND issued_count >= 0
            AND redeemed_count >= 0
            AND redeemed_count <= issued_count
            AND available_quantity + issued_count <= total_quantity
          ),
        CONSTRAINT chk_voucher_max_per_user
          CHECK (max_per_user >= 1 AND max_per_user <= 100),
        CONSTRAINT chk_voucher_validity_window
          CHECK (valid_until > valid_from),
        CONSTRAINT chk_voucher_status
          CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'EXPIRED', 'DISABLED')),
        CONSTRAINT chk_voucher_version_positive
          CHECK (version >= 1)
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_voucher_admin_idempotency
        ON voucher (idempotency_key)
        WHERE idempotency_key IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_voucher_status_validity
        ON voucher (status, valid_from, valid_until, created_at DESC)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS voucher_code (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        voucher_id UUID NOT NULL REFERENCES voucher(id) ON DELETE RESTRICT,
        code_fingerprint VARCHAR(64) NOT NULL,
        code_encrypted TEXT NOT NULL,
        masked_code VARCHAR(40) NOT NULL,
        code_last4 VARCHAR(4) NOT NULL,
        source_batch_ref VARCHAR(120),
        status VARCHAR(24) NOT NULL DEFAULT 'AVAILABLE',
        issued_to_user_id INT,
        issued_at TIMESTAMPTZ,
        redeemed_at TIMESTAMPTZ,
        imported_by_admin_id INT NOT NULL,
        version INT NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT uq_voucher_code_fingerprint
          UNIQUE (code_fingerprint),
        CONSTRAINT chk_voucher_code_fingerprint_hex
          CHECK (code_fingerprint ~ '^[0-9a-f]{64}$'),
        CONSTRAINT chk_voucher_code_encrypted_format
          CHECK (code_encrypted ~ '^enc:v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$'),
        CONSTRAINT chk_voucher_code_masked_format
          CHECK (masked_code ~ '^\\*{4,24}[A-Z0-9]{2,6}$'),
        CONSTRAINT chk_voucher_code_last4_nonempty
          CHECK (length(btrim(code_last4)) BETWEEN 2 AND 4),
        CONSTRAINT chk_voucher_code_status
          CHECK (status IN ('AVAILABLE', 'ISSUED', 'REDEEMED', 'EXPIRED', 'VOIDED')),
        CONSTRAINT chk_voucher_code_issued_user_positive
          CHECK (issued_to_user_id IS NULL OR issued_to_user_id > 0),
        CONSTRAINT chk_voucher_code_imported_by_positive
          CHECK (imported_by_admin_id > 0),
        CONSTRAINT chk_voucher_code_version_positive
          CHECK (version >= 1)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_voucher_code_voucher_status
        ON voucher_code (voucher_id, status, created_at ASC)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS user_voucher (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id INT NOT NULL,
        voucher_id UUID NOT NULL REFERENCES voucher(id) ON DELETE RESTRICT,
        voucher_code_id UUID NOT NULL REFERENCES voucher_code(id) ON DELETE RESTRICT,
        cost_coin_paid INT NOT NULL,
        debit_ledger_id BIGINT,
        masked_code VARCHAR(40) NOT NULL,
        committed_title VARCHAR(180) NOT NULL,
        committed_benefit JSONB NOT NULL DEFAULT '{}'::jsonb,
        committed_conditions JSONB NOT NULL DEFAULT '{}'::jsonb,
        valid_from TIMESTAMPTZ NOT NULL,
        valid_until TIMESTAMPTZ NOT NULL,
        status VARCHAR(24) NOT NULL DEFAULT 'ISSUED',
        issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        redeemed_at TIMESTAMPTZ,
        idempotency_key VARCHAR(160),
        version INT NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT uq_user_voucher_code
          UNIQUE (voucher_code_id),
        CONSTRAINT chk_user_voucher_user_positive
          CHECK (user_id > 0),
        CONSTRAINT chk_user_voucher_cost_non_negative
          CHECK (cost_coin_paid >= 0),
        CONSTRAINT chk_user_voucher_masked_format
          CHECK (masked_code ~ '^\\*{4,24}[A-Z0-9]{2,6}$'),
        CONSTRAINT chk_user_voucher_status
          CHECK (status IN ('ISSUED', 'REDEEMED', 'EXPIRED', 'REVOKED')),
        CONSTRAINT chk_user_voucher_version_positive
          CHECK (version >= 1)
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_user_voucher_user_idem
        ON user_voucher (user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_user_voucher_user_voucher
        ON user_voucher (user_id, voucher_id, created_at DESC)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS voucher_redemption (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_voucher_id UUID NOT NULL REFERENCES user_voucher(id) ON DELETE RESTRICT,
        voucher_id UUID NOT NULL REFERENCES voucher(id) ON DELETE RESTRICT,
        voucher_code_id UUID NOT NULL REFERENCES voucher_code(id) ON DELETE RESTRICT,
        user_id INT NOT NULL,
        cost_coin INT NOT NULL,
        debit_ledger_id BIGINT,
        masked_code VARCHAR(40) NOT NULL,
        voucher_title_snapshot VARCHAR(180) NOT NULL,
        benefit_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        conditions_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        status VARCHAR(24) NOT NULL DEFAULT 'ISSUED',
        channel VARCHAR(40) NOT NULL DEFAULT 'WALLET_EXCHANGE',
        order_or_usage_ref VARCHAR(160),
        redeemed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        used_at TIMESTAMPTZ,
        idempotency_key VARCHAR(160),
        audit_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        version INT NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT uq_voucher_redemption_user_voucher
          UNIQUE (user_voucher_id),
        CONSTRAINT uq_voucher_redemption_voucher_code
          UNIQUE (voucher_code_id),
        CONSTRAINT chk_voucher_redemption_user_positive
          CHECK (user_id > 0),
        CONSTRAINT chk_voucher_redemption_cost_non_negative
          CHECK (cost_coin >= 0),
        CONSTRAINT chk_voucher_redemption_masked_format
          CHECK (masked_code ~ '^\\*{4,24}[A-Z0-9]{2,6}$'),
        CONSTRAINT chk_voucher_redemption_status
          CHECK (status IN ('ISSUED', 'USED', 'EXPIRED', 'REVOKED')),
        CONSTRAINT chk_voucher_redemption_version_positive
          CHECK (version >= 1)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_voucher_redemption_admin_filter
        ON voucher_redemption (voucher_id, user_id, status, redeemed_at DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM voucher_redemption',
      'voucher_redemption',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM user_voucher',
      'user_voucher',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM voucher_code',
      'voucher_code',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM voucher',
      'voucher',
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_voucher_redemption_admin_filter`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS voucher_redemption`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_user_voucher_user_voucher`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS uq_user_voucher_user_idem`);
    await queryRunner.query(`DROP TABLE IF EXISTS user_voucher`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_voucher_code_voucher_status`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS voucher_code`);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_voucher_status_validity`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_voucher_admin_idempotency`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS voucher`);
  }
}
