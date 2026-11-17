import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertNoViolations, assertSafeToRollback } from '../migration-helpers';

/**
 * M027 — Mở rộng kho video nhận thưởng (`reward_video`) và khóa nhận thưởng 1 lần trọn đời (`reward_video_session`):
 * 1. Bổ sung `reward_coin` (`INT`, `NULL` hoặc `> 0`), `cloudinary_public_id` (`VARCHAR(255)`), và `deleted_at` (`TIMESTAMPTZ`)
 *    trên bảng `reward_video`.
 * 2. Bổ sung partial unique index `uq_reward_video_session_once_per_user_video` trên `reward_video_session (user_id, video_id)
 *    WHERE is_rewarded = TRUE` để đảm bảo mỗi người dùng chỉ nhận thưởng tối đa 1 lần duy nhất trọn đời cho mỗi video.
 */
export class BillingRewardVideoPerVideoCoinAndLifetimeUnique1794096000026 implements MigrationInterface {
  name = 'BillingRewardVideoPerVideoCoinAndLifetimeUnique1794096000026';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE reward_video
        ADD COLUMN IF NOT EXISTS reward_coin INT,
        ADD COLUMN IF NOT EXISTS cloudinary_public_id VARCHAR(255),
        ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ
    `);

    await assertNoViolations(
      queryRunner,
      `SELECT count(*) AS count
         FROM reward_video
        WHERE reward_coin IS NOT NULL
          AND reward_coin <= 0`,
      'reward_video.reward_coin phải lớn hơn 0 khi được cấu hình',
    );

    await queryRunner.query(
      'ALTER TABLE reward_video DROP CONSTRAINT IF EXISTS chk_reward_video_reward_coin_positive',
    );
    await queryRunner.query(`
      ALTER TABLE reward_video
        ADD CONSTRAINT chk_reward_video_reward_coin_positive
          CHECK (reward_coin IS NULL OR reward_coin > 0)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_reward_video_active_feed
        ON reward_video (status, display_order ASC, created_at DESC)
        WHERE deleted_at IS NULL
    `);

    await assertNoViolations(
      queryRunner,
      `SELECT count(*) AS count
         FROM (
           SELECT user_id, video_id
             FROM reward_video_session
            WHERE is_rewarded = TRUE
            GROUP BY user_id, video_id
           HAVING count(*) > 1
         ) duplicate_rewarded_video_sessions`,
      'reward_video_session đang có nhiều hơn 1 phiên đã nhận thưởng cho cùng (user_id, video_id)',
    );

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_reward_video_session_once_per_user_video
        ON reward_video_session (user_id, video_id)
        WHERE is_rewarded = TRUE
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM reward_video
        WHERE reward_coin IS NOT NULL
           OR cloudinary_public_id IS NOT NULL
           OR deleted_at IS NOT NULL`,
      'reward_video đã có dữ liệu reward_coin, cloudinary_public_id hoặc bản ghi xoá mềm',
    );

    await queryRunner.query(
      'DROP INDEX IF EXISTS uq_reward_video_session_once_per_user_video',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_reward_video_active_feed',
    );
    await queryRunner.query(
      'ALTER TABLE reward_video DROP CONSTRAINT IF EXISTS chk_reward_video_reward_coin_positive',
    );
    await queryRunner.query(`
      ALTER TABLE reward_video
        DROP COLUMN IF EXISTS deleted_at,
        DROP COLUMN IF EXISTS cloudinary_public_id,
        DROP COLUMN IF EXISTS reward_coin
    `);
  }
}
