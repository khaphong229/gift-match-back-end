import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M030 — Lưu tỉ lệ khung hình thực tế được tự nhận diện từ video gốc (vd. `9:16`, `3:4`, `1:1`)
 * thay vì cố định `9:16`. Service chỉ chấp nhận video dọc hoặc vuông (W <= H);
 * DB chỉ ràng buộc định dạng `W:H` với số nguyên dương.
 */
export class BillingRewardVideoDetectedAspectRatio1794096000029 implements MigrationInterface {
  name = 'BillingRewardVideoDetectedAspectRatio1794096000029';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE reward_video DROP CONSTRAINT IF EXISTS chk_reward_video_aspect_ratio',
    );
    await queryRunner.query(`
      ALTER TABLE reward_video
        ADD CONSTRAINT chk_reward_video_aspect_ratio
          CHECK (aspect_ratio ~ '^[1-9][0-9]{0,3}:[1-9][0-9]{0,3}$')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM reward_video
        WHERE aspect_ratio <> '9:16'`,
      'reward_video đang chứa video có tỉ lệ khung hình khác 9:16',
    );

    await queryRunner.query(
      'ALTER TABLE reward_video DROP CONSTRAINT IF EXISTS chk_reward_video_aspect_ratio',
    );
    await queryRunner.query(`
      ALTER TABLE reward_video
        ADD CONSTRAINT chk_reward_video_aspect_ratio
          CHECK (aspect_ratio = '9:16')
    `);
  }
}
