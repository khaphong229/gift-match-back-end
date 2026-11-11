import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertNoViolations, assertSafeToRollback } from '../migration-helpers';

/**
 * M020 — Quản trị cấu hình Coin, tỷ giá quy đổi và rút tiền có phiên bản dành cho Admin (Prompt 35):
 * 1. `coin_settings`: lưu lịch sử phiên bản cấu hình kiếm Coin hợp nhất (Check-in/Streak, Referral, Lucky Spin)
 *    kèm `version` tăng dần, `effective_at`, `updated_by_admin_id`, `change_reason`, `audit_metadata`.
 *    Mặc định Referral & Paid Spin ở trạng thái fail-closed (`referral_enabled = FALSE`, `lucky_spin_paid_enabled = FALSE`).
 * 2. `withdrawal_settings`: lưu lịch sử phiên bản cấu hình rút tiền (`min_coin_amount`, `max_coin_amount`,
 *    `daily_max_coin`, `daily_max_count`, `cooldown_seconds`, `auto_reject_enabled`, `pending_auto_reject_after_hours`,
 *    `withdrawable_policy_enabled = FALSE` fail-closed, `allowed_withdrawable_sources = '[]'`).
 * 3. Mở rộng `coin_conversion_rule`: hỗ trợ nhiều phiên bản quy tắc tỷ giá `ACTIVE` theo khoảng hiệu lực không chồng lấn
 *    `[effective_at, expires_at)` và chế độ làm tròn số nguyên tường minh (`FLOOR`, `HALF_UP`, `CEIL`).
 * 4. Tuyệt đối KHÔNG cập nhật ngược `coin_conversion_quote`, `coin_withdrawal_request`, `reward_video_session`,
 *    `referral_reward_record` hay `payment_transaction` lịch sử.
 */
export class BillingAdminCoinAndWithdrawalSettings1794096000019 implements MigrationInterface {
  name = 'BillingAdminCoinAndWithdrawalSettings1794096000019';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await assertNoViolations(
      queryRunner,
      `SELECT count(*) AS count
         FROM coin_conversion_rule
        WHERE rounding_mode NOT IN ('FLOOR', 'HALF_UP', 'CEIL')
           OR status NOT IN ('ACTIVE', 'SCHEDULED', 'ARCHIVED', 'DISABLED')`,
      'coin_conversion_rule có rounding_mode hoặc status không hợp lệ trước khi nâng cấp M020',
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS coin_settings (
        id SERIAL PRIMARY KEY,
        version INT NOT NULL UNIQUE,
        status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
        checkin_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        checkin_base_coins INT NOT NULL DEFAULT 10,
        checkin_milestone_streak_days INT NOT NULL DEFAULT 7,
        checkin_milestone_coins INT NOT NULL DEFAULT 30,
        checkin_schedule_days INT NOT NULL DEFAULT 7,
        referral_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        referral_eligible_stage VARCHAR(40) NOT NULL DEFAULT 'FIRST_QUALIFIED_ACTION',
        referral_referrer_reward_coin INT NOT NULL DEFAULT 50,
        referral_referee_reward_coin INT NOT NULL DEFAULT 20,
        lucky_spin_free_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        lucky_spin_paid_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        lucky_spin_paid_cost_coin INT NOT NULL DEFAULT 20,
        lucky_spin_daily_paid_limit INT NOT NULL DEFAULT 10,
        effective_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_by_admin_id INT,
        change_reason VARCHAR(500),
        audit_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_coin_settings_version CHECK (version >= 1),
        CONSTRAINT chk_coin_settings_status
          CHECK (status IN ('ACTIVE', 'SCHEDULED', 'ARCHIVED')),
        CONSTRAINT chk_coin_settings_checkin_base
          CHECK (checkin_base_coins > 0 AND checkin_base_coins <= 10000),
        CONSTRAINT chk_coin_settings_checkin_milestone_days
          CHECK (checkin_milestone_streak_days >= 2 AND checkin_milestone_streak_days <= 365),
        CONSTRAINT chk_coin_settings_checkin_milestone_coins
          CHECK (checkin_milestone_coins >= checkin_base_coins AND checkin_milestone_coins <= 50000),
        CONSTRAINT chk_coin_settings_checkin_schedule_days
          CHECK (checkin_schedule_days >= 1 AND checkin_schedule_days <= 31),
        CONSTRAINT chk_coin_settings_referral_stage
          CHECK (referral_eligible_stage IN ('REGISTERED', 'FIRST_QUALIFIED_ACTION', 'BOTH')),
        CONSTRAINT chk_coin_settings_referral_coins
          CHECK (
            referral_referrer_reward_coin >= 0
            AND referral_referrer_reward_coin <= 50000
            AND referral_referee_reward_coin >= 0
            AND referral_referee_reward_coin <= 50000
          ),
        CONSTRAINT chk_coin_settings_spin_bounds
          CHECK (
            lucky_spin_paid_cost_coin > 0
            AND lucky_spin_paid_cost_coin <= 50000
            AND lucky_spin_daily_paid_limit >= 0
            AND lucky_spin_daily_paid_limit <= 1000
          ),
        CONSTRAINT chk_coin_settings_admin_id
          CHECK (updated_by_admin_id IS NULL OR updated_by_admin_id > 0)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_coin_settings_effective_version
        ON coin_settings (effective_at DESC, version DESC)
    `);

    await queryRunner.query(`
      INSERT INTO coin_settings (
        version,
        status,
        checkin_enabled,
        checkin_base_coins,
        checkin_milestone_streak_days,
        checkin_milestone_coins,
        checkin_schedule_days,
        referral_enabled,
        referral_eligible_stage,
        referral_referrer_reward_coin,
        referral_referee_reward_coin,
        lucky_spin_free_enabled,
        lucky_spin_paid_enabled,
        lucky_spin_paid_cost_coin,
        lucky_spin_daily_paid_limit,
        change_reason,
        audit_metadata
      )
      SELECT
        1,
        'ACTIVE',
        TRUE,
        10,
        7,
        30,
        7,
        FALSE,
        'FIRST_QUALIFIED_ACTION',
        50,
        20,
        TRUE,
        FALSE,
        20,
        10,
        'Default v1 coin settings (legacy check-in preserved, referral & paid spin fail-closed)',
        '{"source":"migration_seed","provisionalPolicy":true}'::jsonb
      WHERE NOT EXISTS (SELECT 1 FROM coin_settings WHERE version = 1)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS withdrawal_settings (
        id SERIAL PRIMARY KEY,
        version INT NOT NULL UNIQUE,
        status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        withdrawable_policy_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        allowed_withdrawable_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
        min_coin_amount BIGINT NOT NULL DEFAULT 50,
        max_coin_amount BIGINT NOT NULL DEFAULT 10000,
        daily_max_coin BIGINT NOT NULL DEFAULT 50000,
        daily_max_count INT NOT NULL DEFAULT 10,
        cooldown_seconds INT NOT NULL DEFAULT 0,
        auto_reject_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        pending_auto_reject_after_hours INT,
        effective_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_by_admin_id INT,
        change_reason VARCHAR(500),
        audit_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_withdrawal_settings_version CHECK (version >= 1),
        CONSTRAINT chk_withdrawal_settings_status
          CHECK (status IN ('ACTIVE', 'SCHEDULED', 'ARCHIVED')),
        CONSTRAINT chk_withdrawal_settings_min_max_coin
          CHECK (
            min_coin_amount > 0
            AND max_coin_amount >= min_coin_amount
            AND max_coin_amount <= 1000000000
          ),
        CONSTRAINT chk_withdrawal_settings_daily_bounds
          CHECK (
            daily_max_coin >= max_coin_amount
            AND daily_max_coin <= 10000000000
            AND daily_max_count >= 1
            AND daily_max_count <= 1000
          ),
        CONSTRAINT chk_withdrawal_settings_cooldown
          CHECK (cooldown_seconds >= 0 AND cooldown_seconds <= 604800),
        CONSTRAINT chk_withdrawal_settings_auto_reject_hours
          CHECK (
            pending_auto_reject_after_hours IS NULL
            OR (pending_auto_reject_after_hours >= 1 AND pending_auto_reject_after_hours <= 720)
          ),
        CONSTRAINT chk_withdrawal_settings_auto_reject_consistency
          CHECK (
            auto_reject_enabled = FALSE
            OR pending_auto_reject_after_hours IS NOT NULL
          ),
        CONSTRAINT chk_withdrawal_settings_admin_id
          CHECK (updated_by_admin_id IS NULL OR updated_by_admin_id > 0)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_withdrawal_settings_effective_version
        ON withdrawal_settings (effective_at DESC, version DESC)
    `);

    await queryRunner.query(`
      INSERT INTO withdrawal_settings (
        version,
        status,
        enabled,
        withdrawable_policy_enabled,
        allowed_withdrawable_sources,
        min_coin_amount,
        max_coin_amount,
        daily_max_coin,
        daily_max_count,
        cooldown_seconds,
        auto_reject_enabled,
        pending_auto_reject_after_hours,
        change_reason,
        audit_metadata
      )
      SELECT
        1,
        'ACTIVE',
        TRUE,
        FALSE,
        '[]'::jsonb,
        50,
        10000,
        50000,
        10,
        0,
        FALSE,
        NULL,
        'Default v1 fail-closed withdrawal settings (withdrawable_policy_enabled=false until approved)',
        '{"source":"migration_seed","provisionalPolicy":true}'::jsonb
      WHERE NOT EXISTS (SELECT 1 FROM withdrawal_settings WHERE version = 1)
    `);

    await queryRunner.query(
      'DROP INDEX IF EXISTS uq_coin_conversion_rule_single_active',
    );

    await queryRunner.query(`
      ALTER TABLE coin_conversion_rule
        DROP CONSTRAINT IF EXISTS chk_coin_conversion_rule_rounding_mode,
        DROP CONSTRAINT IF EXISTS chk_coin_conversion_rule_status,
        ADD CONSTRAINT chk_coin_conversion_rule_rounding_mode
          CHECK (rounding_mode IN ('FLOOR', 'HALF_UP', 'CEIL')),
        ADD CONSTRAINT chk_coin_conversion_rule_status
          CHECK (status IN ('ACTIVE', 'SCHEDULED', 'ARCHIVED', 'DISABLED'))
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_coin_conversion_rule_active_window
        ON coin_conversion_rule (status, effective_at DESC, expires_at)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM coin_conversion_rule
        WHERE rounding_mode <> 'FLOOR'
           OR status = 'SCHEDULED'`,
      'coin_conversion_rule đã có bản ghi sử dụng rounding_mode mới hoặc status SCHEDULED',
    );
    await assertSafeToRollback(
      queryRunner,
      `SELECT GREATEST(count(*) - 1, 0) AS count
         FROM coin_conversion_rule
        WHERE status = 'ACTIVE'`,
      'coin_conversion_rule đang có nhiều hơn 1 bản ghi ACTIVE theo khung giờ hiệu lực',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM withdrawal_settings WHERE updated_by_admin_id IS NOT NULL OR version > 1',
      'withdrawal_settings',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM coin_settings WHERE updated_by_admin_id IS NOT NULL OR version > 1',
      'coin_settings',
    );

    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_coin_conversion_rule_active_window',
    );

    await queryRunner.query(`
      ALTER TABLE coin_conversion_rule
        DROP CONSTRAINT IF EXISTS chk_coin_conversion_rule_rounding_mode,
        DROP CONSTRAINT IF EXISTS chk_coin_conversion_rule_status,
        ADD CONSTRAINT chk_coin_conversion_rule_rounding_mode
          CHECK (rounding_mode IN ('FLOOR')),
        ADD CONSTRAINT chk_coin_conversion_rule_status
          CHECK (status IN ('ACTIVE', 'ARCHIVED', 'DISABLED'))
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_coin_conversion_rule_single_active
        ON coin_conversion_rule (status)
        WHERE status = 'ACTIVE'
    `);

    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_withdrawal_settings_effective_version',
    );
    await queryRunner.query('DROP TABLE IF EXISTS withdrawal_settings');

    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_coin_settings_effective_version',
    );
    await queryRunner.query('DROP TABLE IF EXISTS coin_settings');
  }
}
