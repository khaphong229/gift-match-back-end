import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M028 — Cho phép URL media local fallback (`/api/v1/videos/media/rv_(vid|thumb)_*`) trên bảng `reward_video`
 * khi môi trường dev/local chưa cấu hình Cloudinary, đồng thời giữ nguyên kiểm tra `^https://` cho mọi URL CDN ngoài.
 */
export class BillingRewardVideoLocalMediaUrls1794096000027 implements MigrationInterface {
  name = 'BillingRewardVideoLocalMediaUrls1794096000027';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE reward_video DROP CONSTRAINT IF EXISTS chk_reward_video_url_https',
    );
    await queryRunner.query(`
      ALTER TABLE reward_video
        ADD CONSTRAINT chk_reward_video_url_https
          CHECK (
            video_url ~ '^https://'
            OR video_url ~ '^https?://(localhost|127\\.0\\.0\\.1)(:[0-9]+)?/api/v1/videos/media/rv_(vid|thumb)_[A-Za-z0-9_-]+\\.(mp4|webm|mov|jpg|jpeg|png|webp|svg)$'
            OR video_url ~ '^/api/v1/videos/media/rv_(vid|thumb)_[A-Za-z0-9_-]+\\.(mp4|webm|mov|jpg|jpeg|png|webp|svg)$'
          )
    `);

    await queryRunner.query(
      'ALTER TABLE reward_video DROP CONSTRAINT IF EXISTS chk_reward_video_thumbnail_https',
    );
    await queryRunner.query(`
      ALTER TABLE reward_video
        ADD CONSTRAINT chk_reward_video_thumbnail_https
          CHECK (
            thumbnail_url IS NULL
            OR thumbnail_url ~ '^https://'
            OR thumbnail_url ~ '^https?://(localhost|127\\.0\\.0\\.1)(:[0-9]+)?/api/v1/videos/media/rv_(vid|thumb)_[A-Za-z0-9_-]+\\.(mp4|webm|mov|jpg|jpeg|png|webp|svg)$'
            OR thumbnail_url ~ '^/api/v1/videos/media/rv_(vid|thumb)_[A-Za-z0-9_-]+\\.(mp4|webm|mov|jpg|jpeg|png|webp|svg)$'
          )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM reward_video
        WHERE video_url !~ '^https://'
           OR (thumbnail_url IS NOT NULL AND thumbnail_url !~ '^https://')`,
      'reward_video đang chứa URL local fallback không bắt đầu bằng https://',
    );

    await queryRunner.query(
      'ALTER TABLE reward_video DROP CONSTRAINT IF EXISTS chk_reward_video_url_https',
    );
    await queryRunner.query(`
      ALTER TABLE reward_video
        ADD CONSTRAINT chk_reward_video_url_https
          CHECK (video_url ~ '^https://')
    `);

    await queryRunner.query(
      'ALTER TABLE reward_video DROP CONSTRAINT IF EXISTS chk_reward_video_thumbnail_https',
    );
    await queryRunner.query(`
      ALTER TABLE reward_video
        ADD CONSTRAINT chk_reward_video_thumbnail_https
          CHECK (thumbnail_url IS NULL OR thumbnail_url ~ '^https://')
    `);
  }
}
