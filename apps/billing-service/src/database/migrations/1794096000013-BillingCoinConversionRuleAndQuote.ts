import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M014 — Bảng quy tắc tỷ giá quy đổi Coin sang VNĐ (`coin_conversion_rule`) có phiên bản (`version`, `effective_at`)
 * và bảng báo giá quy đổi (`coin_conversion_quote`) lưu snapshot bất biến:
 * 1. `coin_conversion_rule`: lưu tử số/mẫu số số nguyên (`vnd_unit` / `coin_unit`), chế độ làm tròn (`FLOOR`),
 *    hạn mức tối thiểu/tối đa (`min_coin_amount`, `max_coin_amount`), biểu phí (`fee_type`, `flat_fee_vnd`, `fee_bps`),
 *    thời hạn báo giá (`quote_ttl_seconds`), và chính sách nguồn Coin được phép rút (`withdrawable_policy_enabled = FALSE`
 *    mặc định fail-closed, không tự cho phép rút Coin từ `VIDEO_REWARD` / `LUCKY_SPIN`).
 * 2. `coin_conversion_quote`: lưu báo giá theo chủ sở hữu (`user_id` scalar), `coin_amount`, `gross_vnd`, `fee_vnd`,
 *    `net_vnd`, `rate_version`, `rule_effective_at`, `expires_at`, và `rule_snapshot` bất biến. Báo giá KHÔNG tự khóa Coin.
 */
export class BillingCoinConversionRuleAndQuote1794096000013 implements MigrationInterface {
  name = 'BillingCoinConversionRuleAndQuote1794096000013';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS coin_conversion_rule (
        id SERIAL PRIMARY KEY,
        version INT NOT NULL UNIQUE,
        status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        withdrawable_policy_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        allowed_withdrawable_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
        coin_unit BIGINT NOT NULL DEFAULT 1,
        vnd_unit BIGINT NOT NULL DEFAULT 1000,
        rounding_mode VARCHAR(16) NOT NULL DEFAULT 'FLOOR',
        min_coin_amount BIGINT NOT NULL DEFAULT 50,
        max_coin_amount BIGINT NOT NULL DEFAULT 10000,
        fee_type VARCHAR(24) NOT NULL DEFAULT 'FLAT',
        flat_fee_vnd BIGINT NOT NULL DEFAULT 0,
        fee_bps INT NOT NULL DEFAULT 0,
        min_net_vnd BIGINT NOT NULL DEFAULT 10000,
        quote_ttl_seconds INT NOT NULL DEFAULT 300,
        auto_reject_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        pending_auto_reject_after_hours INT,
        effective_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        expires_at TIMESTAMPTZ,
        updated_by_admin_id INT,
        change_reason VARCHAR(500),
        audit_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_coin_conversion_rule_version CHECK (version >= 1),
        CONSTRAINT chk_coin_conversion_rule_status
          CHECK (status IN ('ACTIVE', 'ARCHIVED', 'DISABLED')),
        CONSTRAINT chk_coin_conversion_rule_coin_unit_positive
          CHECK (coin_unit > 0),
        CONSTRAINT chk_coin_conversion_rule_vnd_unit_positive
          CHECK (vnd_unit > 0),
        CONSTRAINT chk_coin_conversion_rule_rounding_mode
          CHECK (rounding_mode IN ('FLOOR')),
        CONSTRAINT chk_coin_conversion_rule_min_max_coin
          CHECK (min_coin_amount > 0 AND max_coin_amount >= min_coin_amount),
        CONSTRAINT chk_coin_conversion_rule_fee_type
          CHECK (fee_type IN ('FLAT', 'BPS', 'FLAT_PLUS_BPS')),
        CONSTRAINT chk_coin_conversion_rule_flat_fee_nonneg
          CHECK (flat_fee_vnd >= 0),
        CONSTRAINT chk_coin_conversion_rule_fee_bps_range
          CHECK (fee_bps >= 0 AND fee_bps <= 10000),
        CONSTRAINT chk_coin_conversion_rule_min_net_nonneg
          CHECK (min_net_vnd >= 0),
        CONSTRAINT chk_coin_conversion_rule_ttl_range
          CHECK (quote_ttl_seconds >= 30 AND quote_ttl_seconds <= 86400),
        CONSTRAINT chk_coin_conversion_rule_auto_reject_hours
          CHECK (pending_auto_reject_after_hours IS NULL OR (pending_auto_reject_after_hours >= 1 AND pending_auto_reject_after_hours <= 720)),
        CONSTRAINT chk_coin_conversion_rule_expiry
          CHECK (expires_at IS NULL OR expires_at > effective_at)
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_coin_conversion_rule_single_active
        ON coin_conversion_rule (status)
        WHERE status = 'ACTIVE'
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS coin_conversion_quote (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id INT NOT NULL,
        rate_version INT NOT NULL,
        coin_amount BIGINT NOT NULL,
        coin_unit BIGINT NOT NULL,
        vnd_unit BIGINT NOT NULL,
        rounding_mode VARCHAR(16) NOT NULL DEFAULT 'FLOOR',
        gross_vnd BIGINT NOT NULL,
        fee_vnd BIGINT NOT NULL,
        net_vnd BIGINT NOT NULL,
        withdrawable_eligible BOOLEAN NOT NULL DEFAULT FALSE,
        withdrawable_coin_balance BIGINT NOT NULL DEFAULT 0,
        rule_effective_at TIMESTAMPTZ NOT NULL,
        rule_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
        idempotency_key VARCHAR(160),
        request_fingerprint VARCHAR(128),
        used_at TIMESTAMPTZ,
        used_by_withdrawal_id UUID,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_coin_conversion_quote_user_positive
          CHECK (user_id > 0),
        CONSTRAINT chk_coin_conversion_quote_rate_version
          CHECK (rate_version >= 1),
        CONSTRAINT chk_coin_conversion_quote_coin_positive
          CHECK (coin_amount > 0),
        CONSTRAINT chk_coin_conversion_quote_units_positive
          CHECK (coin_unit > 0 AND vnd_unit > 0),
        CONSTRAINT chk_coin_conversion_quote_rounding_mode
          CHECK (rounding_mode IN ('FLOOR')),
        CONSTRAINT chk_coin_conversion_quote_amounts_valid
          CHECK (gross_vnd >= 0 AND fee_vnd >= 0 AND net_vnd >= 0 AND gross_vnd - fee_vnd = net_vnd),
        CONSTRAINT chk_coin_conversion_quote_withdrawable_nonneg
          CHECK (withdrawable_coin_balance >= 0),
        CONSTRAINT chk_coin_conversion_quote_status
          CHECK (status IN ('ACTIVE', 'USED', 'EXPIRED', 'CANCELLED'))
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_coin_conversion_quote_user_idem
        ON coin_conversion_quote (user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_coin_conversion_quote_user_created
        ON coin_conversion_quote (user_id, created_at DESC)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_coin_conversion_quote_status_expires
        ON coin_conversion_quote (status, expires_at)
    `);

    // Seed phiên bản quy tắc v1 mặc định: cho phép tra cứu tỷ giá và tạo quote,
    // nhưng withdrawable_policy_enabled = FALSE (fail-closed cho rút tiền thật khi policy chưa chốt)
    await queryRunner.query(`
      INSERT INTO coin_conversion_rule (
        version,
        status,
        enabled,
        withdrawable_policy_enabled,
        allowed_withdrawable_sources,
        coin_unit,
        vnd_unit,
        rounding_mode,
        min_coin_amount,
        max_coin_amount,
        fee_type,
        flat_fee_vnd,
        fee_bps,
        min_net_vnd,
        quote_ttl_seconds,
        change_reason,
        audit_metadata
      )
      SELECT
        1,
        'ACTIVE',
        TRUE,
        FALSE,
        '[]'::jsonb,
        1,
        1000,
        'FLOOR',
        50,
        10000,
        'FLAT',
        0,
        0,
        10000,
        300,
        'Default v1 coin conversion rule (quote/read enabled, withdrawable_policy_enabled=false fail-closed)',
        '{"source":"migration_seed","provisionalPolicy":true}'::jsonb
      WHERE NOT EXISTS (SELECT 1 FROM coin_conversion_rule WHERE version = 1)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM coin_conversion_quote',
      'coin_conversion_quote',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM coin_conversion_rule WHERE version > 1 OR updated_by_admin_id IS NOT NULL',
      'coin_conversion_rule',
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_coin_conversion_quote_status_expires`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_coin_conversion_quote_user_created`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_coin_conversion_quote_user_idem`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS coin_conversion_quote`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_coin_conversion_rule_single_active`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS coin_conversion_rule`);
  }
}
