import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M011 — Mô hình Video nhận thưởng (`reward_video`), cấu hình phần thưởng có phiên bản
 * (`video_reward_settings`) và phiên xem video (`reward_video_session`):
 * 1. `video_reward_settings`: lưu lịch sử các phiên bản cấu hình (`version` tăng dần, tối đa 1 bản ghi `ACTIVE`),
 *    mặc định `enabled = FALSE` (fail-closed cho tới khi chính sách được duyệt).
 * 2. `reward_video`: lưu metadata Shorts 9:16 (`title`, `description`, `video_url`, `thumbnail_url`,
 *    `duration_seconds > 0`, `aspect_ratio = '9:16'`, `display_order`, `status`, `version` optimistic lock).
 * 3. `reward_video_session`: lưu snapshot cấu hình & video tại thời điểm bắt đầu phiên để việc
 *    pause/unpublish hoặc nâng version cấu hình không phá vỡ phiên xem hợp lệ đang diễn ra.
 */
export class BillingRewardVideoAndSettings1794096000011 implements MigrationInterface {
  name = 'BillingRewardVideoAndSettings1794096000011';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS video_reward_settings (
        id SERIAL PRIMARY KEY,
        version INT NOT NULL UNIQUE,
        status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
        enabled BOOLEAN NOT NULL DEFAULT FALSE,
        coin_per_view INT NOT NULL,
        min_watch_seconds INT NOT NULL,
        max_coin_per_day INT NOT NULL,
        repeat_reward_allowed BOOLEAN NOT NULL DEFAULT FALSE,
        effective_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_by_admin_id INT,
        change_reason VARCHAR(255),
        audit_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_video_reward_settings_version CHECK (version >= 1),
        CONSTRAINT chk_video_reward_settings_status
          CHECK (status IN ('ACTIVE', 'ARCHIVED')),
        CONSTRAINT chk_video_reward_settings_coin_positive
          CHECK (coin_per_view > 0),
        CONSTRAINT chk_video_reward_settings_watch_positive
          CHECK (min_watch_seconds > 0),
        CONSTRAINT chk_video_reward_settings_daily_cap
          CHECK (max_coin_per_day >= coin_per_view)
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_video_reward_settings_single_active
        ON video_reward_settings (status)
        WHERE status = 'ACTIVE'
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS reward_video (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        title VARCHAR(200) NOT NULL,
        description TEXT,
        video_url VARCHAR(1024) NOT NULL,
        thumbnail_url VARCHAR(1024),
        duration_seconds INT NOT NULL,
        aspect_ratio VARCHAR(16) NOT NULL DEFAULT '9:16',
        display_order INT NOT NULL DEFAULT 0,
        status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
        version INT NOT NULL DEFAULT 1,
        created_by_admin_id INT,
        updated_by_admin_id INT,
        published_at TIMESTAMPTZ,
        paused_at TIMESTAMPTZ,
        unpublished_at TIMESTAMPTZ,
        audit_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_reward_video_title_not_blank
          CHECK (length(btrim(title)) > 0),
        CONSTRAINT chk_reward_video_url_https
          CHECK (video_url ~ '^https://'),
        CONSTRAINT chk_reward_video_thumbnail_https
          CHECK (thumbnail_url IS NULL OR thumbnail_url ~ '^https://'),
        CONSTRAINT chk_reward_video_duration_positive
          CHECK (duration_seconds > 0),
        CONSTRAINT chk_reward_video_aspect_ratio
          CHECK (aspect_ratio = '9:16'),
        CONSTRAINT chk_reward_video_status
          CHECK (status IN ('DRAFT', 'PUBLISHED', 'PAUSED', 'UNPUBLISHED', 'ARCHIVED')),
        CONSTRAINT chk_reward_video_version
          CHECK (version >= 1)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_reward_video_status_order
        ON reward_video (status, display_order ASC, created_at DESC)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS reward_video_session (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id INT NOT NULL REFERENCES user_wallet(user_id) ON DELETE CASCADE,
        video_id UUID NOT NULL REFERENCES reward_video(id) ON DELETE RESTRICT,
        watch_date DATE NOT NULL,
        settings_version INT NOT NULL,
        video_version INT NOT NULL DEFAULT 1,
        reward_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_heartbeat_at TIMESTAMPTZ,
        watched_seconds INT NOT NULL DEFAULT 0,
        completed_at TIMESTAMPTZ,
        status VARCHAR(20) NOT NULL DEFAULT 'STARTED',
        is_rewarded BOOLEAN NOT NULL DEFAULT FALSE,
        coins_rewarded INT NOT NULL DEFAULT 0,
        reward_ledger_id BIGINT,
        idempotency_key VARCHAR(160),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_reward_video_session_settings_ver CHECK (settings_version >= 1),
        CONSTRAINT chk_reward_video_session_video_ver CHECK (video_version >= 1),
        CONSTRAINT chk_reward_video_session_watched_nonneg CHECK (watched_seconds >= 0),
        CONSTRAINT chk_reward_video_session_coins_nonneg CHECK (coins_rewarded >= 0),
        CONSTRAINT chk_reward_video_session_status
          CHECK (status IN ('STARTED', 'COMPLETED', 'EXPIRED', 'CANCELLED'))
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_reward_video_session_user_date
        ON reward_video_session (user_id, watch_date, is_rewarded)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_reward_video_session_video_status
        ON reward_video_session (video_id, status)
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_reward_video_session_idempotency
        ON reward_video_session (user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM reward_video_session',
      'reward_video_session',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM reward_video',
      'reward_video',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM video_reward_settings',
      'video_reward_settings',
    );

    await queryRunner.query(
      'DROP INDEX IF EXISTS uq_reward_video_session_idempotency',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_reward_video_session_video_status',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_reward_video_session_user_date',
    );
    await queryRunner.query('DROP TABLE IF EXISTS reward_video_session');

    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_reward_video_status_order',
    );
    await queryRunner.query('DROP TABLE IF EXISTS reward_video');

    await queryRunner.query(
      'DROP INDEX IF EXISTS uq_video_reward_settings_single_active',
    );
    await queryRunner.query('DROP TABLE IF EXISTS video_reward_settings');
  }
}
