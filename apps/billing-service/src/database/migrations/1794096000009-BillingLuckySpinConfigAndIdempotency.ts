import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M010 — Cấu hình Vòng quay may mắn versioned (`lucky_spin_config`) và mở rộng `lucky_spin_reward` / `lucky_spin_log`:
 * - Bảng `lucky_spin_config` lưu các phiên bản cấu hình vòng quay (`version` bất biến khi `PUBLISHED`,
 *   cờ `free_spin_enabled`, `paid_spin_enabled`, `paid_spin_cost_coin`, `daily_paid_spin_limit`,
 *   `expose_weights_publicly`, `slots_snapshot`).
 * - Mở rộng `lucky_spin_reward` (chỉ ADD COLUMN IF NOT EXISTS): `config_version`, `extra_spins`,
 *   `voucher_campaign_code`, `slot_metadata`.
 * - Mở rộng `lucky_spin_log` (chỉ ADD COLUMN IF NOT EXISTS): `spin_mode`, `config_version`,
 *   `paid_cost_coin`, `reward_type`, `extra_spins_won`, `idempotency_key`, `request_fingerprint`,
 *   `debit_ledger_id`, `reward_ledger_id`, `reward_snapshot`.
 * - Partial UNIQUE index `uq_lucky_spin_log_user_idempotency` chống quay trùng / trừ lượt trùng khi retry mạng.
 */
export class BillingLuckySpinConfigAndIdempotency1794096000009 implements MigrationInterface {
  name = 'BillingLuckySpinConfigAndIdempotency1794096000009';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS lucky_spin_config (
        id                       SERIAL         PRIMARY KEY,
        version                  INT            NOT NULL UNIQUE,
        title                    VARCHAR(150)   NOT NULL DEFAULT 'Vòng Quay May Mắn GiftMatch',
        status                   VARCHAR(20)    NOT NULL DEFAULT 'DRAFT',
        free_spin_enabled        BOOLEAN        NOT NULL DEFAULT true,
        paid_spin_enabled        BOOLEAN        NOT NULL DEFAULT false,
        paid_spin_cost_coin      INT            NOT NULL DEFAULT 20,
        daily_paid_spin_limit    INT            NOT NULL DEFAULT 10,
        expose_weights_publicly  BOOLEAN        NOT NULL DEFAULT false,
        slots_snapshot           JSONB          NOT NULL DEFAULT '[]'::jsonb,
        published_at             TIMESTAMPTZ,
        published_by             VARCHAR(80),
        created_at               TIMESTAMPTZ    NOT NULL DEFAULT now(),
        updated_at               TIMESTAMPTZ    NOT NULL DEFAULT now(),
        CONSTRAINT chk_lucky_spin_config_version_positive
          CHECK (version >= 1),
        CONSTRAINT chk_lucky_spin_config_status
          CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
        CONSTRAINT chk_lucky_spin_config_paid_cost_positive
          CHECK (paid_spin_cost_coin > 0),
        CONSTRAINT chk_lucky_spin_config_daily_paid_limit
          CHECK (daily_paid_spin_limit >= 0)
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_lucky_spin_config_single_published
        ON lucky_spin_config ((status))
        WHERE status = 'PUBLISHED'
    `);

    await queryRunner.query(`
      ALTER TABLE lucky_spin_reward
        ADD COLUMN IF NOT EXISTS config_version INT NOT NULL DEFAULT 1,
        ADD COLUMN IF NOT EXISTS extra_spins INT NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS voucher_campaign_code VARCHAR(80),
        ADD COLUMN IF NOT EXISTS slot_metadata JSONB NOT NULL DEFAULT '{}'::jsonb
    `);

    await queryRunner.query(`
      ALTER TABLE lucky_spin_log
        ADD COLUMN IF NOT EXISTS spin_mode VARCHAR(16) NOT NULL DEFAULT 'FREE',
        ADD COLUMN IF NOT EXISTS config_version INT NOT NULL DEFAULT 1,
        ADD COLUMN IF NOT EXISTS paid_cost_coin INT NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS reward_type VARCHAR(20) NOT NULL DEFAULT 'COIN',
        ADD COLUMN IF NOT EXISTS extra_spins_won INT NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128),
        ADD COLUMN IF NOT EXISTS request_fingerprint CHAR(64),
        ADD COLUMN IF NOT EXISTS debit_ledger_id BIGINT,
        ADD COLUMN IF NOT EXISTS reward_ledger_id BIGINT,
        ADD COLUMN IF NOT EXISTS reward_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_lucky_spin_log_user_idempotency
        ON lucky_spin_log (user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_lucky_spin_log_user_date_mode
        ON lucky_spin_log (user_id, spin_date DESC, spin_mode)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM lucky_spin_config',
      'lucky_spin_config',
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_lucky_spin_log_user_date_mode`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_lucky_spin_log_user_idempotency`,
    );
    await queryRunner.query(`
      ALTER TABLE lucky_spin_log
        DROP COLUMN IF EXISTS reward_snapshot,
        DROP COLUMN IF EXISTS reward_ledger_id,
        DROP COLUMN IF EXISTS debit_ledger_id,
        DROP COLUMN IF EXISTS request_fingerprint,
        DROP COLUMN IF EXISTS idempotency_key,
        DROP COLUMN IF EXISTS extra_spins_won,
        DROP COLUMN IF EXISTS reward_type,
        DROP COLUMN IF EXISTS paid_cost_coin,
        DROP COLUMN IF EXISTS config_version,
        DROP COLUMN IF EXISTS spin_mode
    `);
    await queryRunner.query(`
      ALTER TABLE lucky_spin_reward
        DROP COLUMN IF EXISTS slot_metadata,
        DROP COLUMN IF EXISTS voucher_campaign_code,
        DROP COLUMN IF EXISTS extra_spins,
        DROP COLUMN IF EXISTS config_version
    `);
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_lucky_spin_config_single_published`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS lucky_spin_config`);
  }
}
