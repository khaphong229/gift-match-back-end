import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M013 — Mô hình Mã giới thiệu (`referral_code_mapping`), cấu hình thưởng giới thiệu có phiên bản
 * (`referral_reward_config`) và bản ghi thưởng giới thiệu (`referral_reward_record`):
 * 1. `referral_reward_config`: lưu lịch sử các phiên bản cấu hình (`version` tăng dần, tối đa 1 bản ghi `ACTIVE`),
 *    mặc định `enabled = FALSE` (`POLICY_BLOCKED` fail-closed cho tới khi chính sách được duyệt).
 * 2. `referral_code_mapping`: ánh xạ `user_id` scalar sang `referral_code` UNIQUE an toàn.
 * 3. `referral_reward_record`: lưu trạng thái áp mã (`APPLIED`) và sự kiện đủ điều kiện từ SVC-1
 *    (`REGISTERED`, `FIRST_QUALIFIED_ACTION`), chặn tự giới thiệu (`referrer_user_id <> referred_user_id`),
 *    khóa `event_id` bất biến (`uq_referral_reward_event_id`) và UNIQUE(`referred_user_id`, `reward_stage`).
 */
export class BillingReferralAndRewardRecord1794096000012 implements MigrationInterface {
  name = 'BillingReferralAndRewardRecord1794096000012';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS referral_reward_config (
        id SERIAL PRIMARY KEY,
        version INT NOT NULL UNIQUE,
        status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
        enabled BOOLEAN NOT NULL DEFAULT FALSE,
        eligible_stage VARCHAR(40) NOT NULL DEFAULT 'FIRST_QUALIFIED_ACTION',
        referrer_reward_coin INT NOT NULL DEFAULT 50,
        referee_reward_coin INT NOT NULL DEFAULT 20,
        effective_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_by_admin_id INT,
        change_reason VARCHAR(255),
        audit_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_referral_reward_config_version CHECK (version >= 1),
        CONSTRAINT chk_referral_reward_config_status
          CHECK (status IN ('ACTIVE', 'ARCHIVED')),
        CONSTRAINT chk_referral_reward_config_stage
          CHECK (eligible_stage IN ('REGISTERED', 'FIRST_QUALIFIED_ACTION', 'BOTH')),
        CONSTRAINT chk_referral_reward_config_referrer_nonneg
          CHECK (referrer_reward_coin >= 0),
        CONSTRAINT chk_referral_reward_config_referee_nonneg
          CHECK (referee_reward_coin >= 0)
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_referral_reward_config_single_active
        ON referral_reward_config (status)
        WHERE status = 'ACTIVE'
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS referral_code_mapping (
        user_id INT PRIMARY KEY,
        referral_code VARCHAR(32) NOT NULL UNIQUE,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_referral_code_mapping_user_positive CHECK (user_id > 0),
        CONSTRAINT chk_referral_code_mapping_format
          CHECK (referral_code ~ '^[A-Z0-9_-]{6,32}$')
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS referral_reward_record (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        referrer_user_id INT NOT NULL,
        referred_user_id INT NOT NULL,
        referral_code VARCHAR(32) NOT NULL,
        reward_stage VARCHAR(40) NOT NULL,
        event_id VARCHAR(128),
        source_service VARCHAR(60) NOT NULL DEFAULT 'user-service',
        config_version INT NOT NULL DEFAULT 1,
        reward_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        status VARCHAR(30) NOT NULL DEFAULT 'PENDING_ELIGIBILITY',
        referrer_coins_rewarded INT NOT NULL DEFAULT 0,
        referee_coins_rewarded INT NOT NULL DEFAULT 0,
        referrer_ledger_id BIGINT,
        referee_ledger_id BIGINT,
        idempotency_key VARCHAR(160),
        qualified_at TIMESTAMPTZ,
        rewarded_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_referral_reward_referrer_positive
          CHECK (referrer_user_id > 0),
        CONSTRAINT chk_referral_reward_referred_positive
          CHECK (referred_user_id > 0),
        CONSTRAINT chk_referral_reward_no_self_referral
          CHECK (referrer_user_id <> referred_user_id),
        CONSTRAINT chk_referral_reward_stage
          CHECK (reward_stage IN ('APPLIED', 'REGISTERED', 'FIRST_QUALIFIED_ACTION')),
        CONSTRAINT chk_referral_reward_status
          CHECK (status IN ('PENDING_ELIGIBILITY', 'REWARDED', 'POLICY_BLOCKED', 'REJECTED')),
        CONSTRAINT chk_referral_reward_config_ver
          CHECK (config_version >= 1),
        CONSTRAINT chk_referral_reward_referrer_coins_nonneg
          CHECK (referrer_coins_rewarded >= 0),
        CONSTRAINT chk_referral_reward_referee_coins_nonneg
          CHECK (referee_coins_rewarded >= 0),
        CONSTRAINT uq_referral_reward_referred_stage
          UNIQUE (referred_user_id, reward_stage)
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_referral_reward_event_id
        ON referral_reward_record (event_id)
        WHERE event_id IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_referral_reward_referrer_created
        ON referral_reward_record (referrer_user_id, created_at DESC)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_referral_reward_referred
        ON referral_reward_record (referred_user_id)
    `);

    // Seed phiên bản cấu hình mặc định v1 ở trạng thái fail-closed (enabled = FALSE / POLICY_BLOCKED)
    await queryRunner.query(`
      INSERT INTO referral_reward_config (
        version,
        status,
        enabled,
        eligible_stage,
        referrer_reward_coin,
        referee_reward_coin,
        change_reason,
        audit_metadata
      )
      SELECT
        1,
        'ACTIVE',
        FALSE,
        'FIRST_QUALIFIED_ACTION',
        50,
        20,
        'Default v1 fail-closed referral reward settings (POLICY_BLOCKED until approved)',
        '{"source":"migration_seed","provisionalPolicy":true}'::jsonb
      WHERE NOT EXISTS (SELECT 1 FROM referral_reward_config WHERE version = 1)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM referral_reward_record',
      'referral_reward_record',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM referral_code_mapping',
      'referral_code_mapping',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM referral_reward_config WHERE version > 1 OR updated_by_admin_id IS NOT NULL',
      'referral_reward_config',
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_referral_reward_referred`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_referral_reward_referrer_created`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS uq_referral_reward_event_id`);
    await queryRunner.query(`DROP TABLE IF EXISTS referral_reward_record`);
    await queryRunner.query(`DROP TABLE IF EXISTS referral_code_mapping`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_referral_reward_config_single_active`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS referral_reward_config`);
  }
}
