import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M033 — Chuyển giới hạn nhận xu xem video từ 1 lần trọn đời sang 1 lần / 1 tài khoản / 1 ngày (`watch_date`):
 * gỡ partial UNIQUE `uq_reward_video_session_once_per_user_video` và thay bằng
 * `uq_reward_video_session_once_per_user_video_day` trên `(user_id, video_id, watch_date) WHERE is_rewarded = TRUE`
 * để sang ngày mới (múi giờ `Asia/Ho_Chi_Minh`) người dùng có thể xem lại video và nhận xu.
 */
export class BillingRewardVideoOncePerDayPerUser1794096000032 implements MigrationInterface {
  name = 'BillingRewardVideoOncePerDayPerUser1794096000032';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_reward_video_session_once_per_user_video`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_reward_video_session_once_per_user_video_day
        ON reward_video_session (user_id, video_id, watch_date)
        WHERE is_rewarded = TRUE
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM (
           SELECT 1
             FROM reward_video_session
            WHERE is_rewarded = TRUE
            GROUP BY user_id, video_id
           HAVING count(*) > 1
         ) multi_day_video_rewards`,
      'reward_video_session đã có người dùng nhận xu cùng 1 video ở nhiều ngày khác nhau',
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_reward_video_session_once_per_user_video_day`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_reward_video_session_once_per_user_video
        ON reward_video_session (user_id, video_id)
        WHERE is_rewarded = TRUE
    `);
  }
}
