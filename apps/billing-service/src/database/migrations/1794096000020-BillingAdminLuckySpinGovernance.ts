import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertNoViolations, assertSafeToRollback } from '../migration-helpers';

/**
 * M021 — Quản trị Vòng quay may mắn có phiên bản dành cho Admin (Prompt 36):
 * 1. Mở rộng `lucky_spin_config`: bổ sung `name` (đồng bộ với `title`), `daily_free_spins` (`0..100`),
 *    `effective_at` (`TIMESTAMPTZ`), `created_by_admin_id`, `updated_by_admin_id`, `published_by_admin_id`,
 *    `change_reason`, `audit_trail` (`JSONB`), seed an toàn phiên bản `version = 1` (`PUBLISHED`) nếu chưa tồn tại,
 *    và partial UNIQUE `uq_lucky_spin_config_single_draft` đảm bảo tại một thời điểm chỉ có tối đa 1 bản nháp `DRAFT`.
 * 2. Mở rộng `lucky_spin_reward`: bổ sung `name` (đồng bộ với `label`), `voucher_id` (`UUID` tham chiếu nội bộ `voucher(id)`),
 *    các ràng buộc `CHECK` bảo vệ `probability_weight > 0`, `reward_type IN ('COIN', 'VOUCHER', 'EXTRA_SPIN', 'NONE', 'EMPTY')`,
 *    `COIN -> coin_amount > 0`, `EXTRA_SPIN -> extra_spins > 0`, `VOUCHER -> voucher_id / voucher_campaign_code`,
 *    `NONE/EMPTY -> coin_amount = 0`.
 * 3. Mở rộng chỉ mục thống kê `idx_lucky_spin_log_stats_date_version` trên `lucky_spin_log` phục vụ phân trang và tổng hợp báo cáo Admin.
 */
export class BillingAdminLuckySpinGovernance1794096000020 implements MigrationInterface {
  name = 'BillingAdminLuckySpinGovernance1794096000020';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await assertNoViolations(
      queryRunner,
      `SELECT count(*) AS count
         FROM (
           SELECT 1
             FROM lucky_spin_config
            WHERE status = 'DRAFT'
            OFFSET 1
         ) extra_drafts`,
      'lucky_spin_config đang có nhiều hơn 1 bản nháp DRAFT trước khi nâng cấp M021',
    );

    await assertNoViolations(
      queryRunner,
      `SELECT count(*) AS count
         FROM lucky_spin_reward
        WHERE probability_weight <= 0
           OR reward_type NOT IN ('COIN', 'VOUCHER', 'EXTRA_SPIN', 'NONE', 'EMPTY')
           OR (reward_type = 'COIN' AND (coin_amount <= 0 OR extra_spins <> 0))
           OR (reward_type = 'EXTRA_SPIN' AND (extra_spins <= 0 OR coin_amount <> 0))
           OR (reward_type IN ('NONE', 'EMPTY') AND (coin_amount <> 0 OR extra_spins <> 0))`,
      'lucky_spin_reward có dữ liệu trọng số hoặc loại phần thưởng không hợp lệ trước khi nâng cấp M021',
    );

    await queryRunner.query(`
      ALTER TABLE lucky_spin_config
        ADD COLUMN IF NOT EXISTS name VARCHAR(150) NOT NULL DEFAULT 'Vòng Quay May Mắn GiftMatch',
        ADD COLUMN IF NOT EXISTS daily_free_spins INT NOT NULL DEFAULT 1,
        ADD COLUMN IF NOT EXISTS effective_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        ADD COLUMN IF NOT EXISTS created_by_admin_id INT,
        ADD COLUMN IF NOT EXISTS updated_by_admin_id INT,
        ADD COLUMN IF NOT EXISTS published_by_admin_id INT,
        ADD COLUMN IF NOT EXISTS change_reason VARCHAR(500),
        ADD COLUMN IF NOT EXISTS audit_trail JSONB NOT NULL DEFAULT '[]'::jsonb
    `);

    await queryRunner.query(`
      UPDATE lucky_spin_config
         SET name = title
       WHERE title IS NOT NULL
         AND length(btrim(title)) > 0
    `);

    await queryRunner.query(`
      INSERT INTO lucky_spin_config (
        version,
        title,
        name,
        status,
        daily_free_spins,
        free_spin_enabled,
        paid_spin_enabled,
        paid_spin_cost_coin,
        daily_paid_spin_limit,
        expose_weights_publicly,
        slots_snapshot,
        effective_at,
        published_at
      )
      VALUES (
        1,
        'Vòng quay may mắn GiftMatch v1',
        'Vòng quay may mắn GiftMatch v1',
        'PUBLISHED',
        1,
        TRUE,
        FALSE,
        20,
        10,
        FALSE,
        '[]'::jsonb,
        '2026-04-20T00:00:00.000Z'::timestamptz,
        '2026-04-20T00:00:00.000Z'::timestamptz
      )
      ON CONFLICT (version) DO NOTHING
    `);

    await queryRunner.query(`
      ALTER TABLE lucky_spin_config
        DROP CONSTRAINT IF EXISTS chk_lucky_spin_config_daily_free_spins,
        DROP CONSTRAINT IF EXISTS chk_lucky_spin_config_admin_ids,
        ADD CONSTRAINT chk_lucky_spin_config_daily_free_spins
          CHECK (daily_free_spins >= 0 AND daily_free_spins <= 100),
        ADD CONSTRAINT chk_lucky_spin_config_admin_ids
          CHECK (
            (created_by_admin_id IS NULL OR created_by_admin_id > 0)
            AND (updated_by_admin_id IS NULL OR updated_by_admin_id > 0)
            AND (published_by_admin_id IS NULL OR published_by_admin_id > 0)
          )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_lucky_spin_config_single_draft
        ON lucky_spin_config ((status))
        WHERE status = 'DRAFT'
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_lucky_spin_config_status_effective
        ON lucky_spin_config (status, effective_at DESC, version DESC)
    `);

    await queryRunner.query(`
      ALTER TABLE lucky_spin_reward
        ADD COLUMN IF NOT EXISTS name VARCHAR(100) NOT NULL DEFAULT 'Ô thưởng vòng quay',
        ADD COLUMN IF NOT EXISTS voucher_id UUID REFERENCES voucher(id) ON DELETE RESTRICT
    `);

    await queryRunner.query(`
      UPDATE lucky_spin_reward
         SET name = label
       WHERE label IS NOT NULL
         AND length(btrim(label)) > 0
    `);

    await assertNoViolations(
      queryRunner,
      `SELECT count(*) AS count
         FROM lucky_spin_reward
        WHERE reward_type = 'VOUCHER'
          AND (coin_amount <> 0 OR extra_spins <> 0)
           OR (
             reward_type = 'VOUCHER'
             AND voucher_id IS NULL
             AND (voucher_campaign_code IS NULL OR length(btrim(voucher_campaign_code)) = 0)
           )`,
      'lucky_spin_reward loại VOUCHER thiếu mã chiến dịch/ID voucher hoặc sai coin_amount/extra_spins',
    );

    await queryRunner.query(`
      ALTER TABLE lucky_spin_reward
        DROP CONSTRAINT IF EXISTS chk_lucky_spin_reward_weight_positive,
        DROP CONSTRAINT IF EXISTS chk_lucky_spin_reward_type_valid,
        DROP CONSTRAINT IF EXISTS chk_lucky_spin_reward_payload_valid,
        ADD CONSTRAINT chk_lucky_spin_reward_weight_positive
          CHECK (probability_weight > 0),
        ADD CONSTRAINT chk_lucky_spin_reward_type_valid
          CHECK (reward_type IN ('COIN', 'VOUCHER', 'EXTRA_SPIN', 'NONE', 'EMPTY')),
        ADD CONSTRAINT chk_lucky_spin_reward_payload_valid
          CHECK (
            (reward_type = 'COIN' AND coin_amount > 0 AND extra_spins = 0)
            OR (reward_type = 'EXTRA_SPIN' AND extra_spins > 0 AND coin_amount = 0)
            OR (
              reward_type = 'VOUCHER'
              AND coin_amount = 0
              AND extra_spins = 0
              AND (
                voucher_id IS NOT NULL
                OR (voucher_campaign_code IS NOT NULL AND length(btrim(voucher_campaign_code)) > 0)
              )
            )
            OR (reward_type IN ('NONE', 'EMPTY') AND coin_amount = 0 AND extra_spins = 0)
          )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_lucky_spin_reward_config_version_sort
        ON lucky_spin_reward (config_version, is_active, sort_order ASC, id ASC)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_lucky_spin_log_stats_date_version
        ON lucky_spin_log (spin_date DESC, config_version, spin_mode, reward_type)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM lucky_spin_config
        WHERE version > 1
           OR status = 'DRAFT'
           OR updated_by_admin_id IS NOT NULL
           OR published_by_admin_id IS NOT NULL`,
      'lucky_spin_config đã phát sinh bản nháp hoặc phiên bản quản trị mới sau M021',
    );

    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM lucky_spin_reward
        WHERE config_version > 1
           OR voucher_id IS NOT NULL`,
      'lucky_spin_reward đã phát sinh ô thưởng thuộc phiên bản mới hoặc gắn voucher_id sau M021',
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_lucky_spin_log_stats_date_version`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_lucky_spin_reward_config_version_sort`,
    );
    await queryRunner.query(`
      ALTER TABLE lucky_spin_reward
        DROP CONSTRAINT IF EXISTS chk_lucky_spin_reward_payload_valid,
        DROP CONSTRAINT IF EXISTS chk_lucky_spin_reward_type_valid,
        DROP CONSTRAINT IF EXISTS chk_lucky_spin_reward_weight_positive,
        DROP COLUMN IF EXISTS voucher_id,
        DROP COLUMN IF EXISTS name
    `);

    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_lucky_spin_config_status_effective`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_lucky_spin_config_single_draft`,
    );
    await queryRunner.query(`
      ALTER TABLE lucky_spin_config
        DROP CONSTRAINT IF EXISTS chk_lucky_spin_config_admin_ids,
        DROP CONSTRAINT IF EXISTS chk_lucky_spin_config_daily_free_spins,
        DROP COLUMN IF EXISTS audit_trail,
        DROP COLUMN IF EXISTS change_reason,
        DROP COLUMN IF EXISTS published_by_admin_id,
        DROP COLUMN IF EXISTS updated_by_admin_id,
        DROP COLUMN IF EXISTS created_by_admin_id,
        DROP COLUMN IF EXISTS effective_at,
        DROP COLUMN IF EXISTS daily_free_spins,
        DROP COLUMN IF EXISTS name
    `);
  }
}
