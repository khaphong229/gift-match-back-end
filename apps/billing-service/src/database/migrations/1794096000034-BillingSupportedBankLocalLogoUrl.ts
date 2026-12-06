import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M035 — Cho phép URL ảnh logo ngân hàng local fallback (`/api/v1/videos/media/bank_logo_*`)
 * trên bảng `supported_bank` khi môi trường dev/local chưa cấu hình Cloudinary,
 * đồng thời giữ nguyên kiểm tra `^https://` cho mọi URL CDN ngoài.
 */
export class BillingSupportedBankLocalLogoUrl1794096000034 implements MigrationInterface {
  name = 'BillingSupportedBankLocalLogoUrl1794096000034';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE supported_bank DROP CONSTRAINT IF EXISTS chk_supported_bank_logo_https',
    );
    await queryRunner.query(`
      ALTER TABLE supported_bank
        ADD CONSTRAINT chk_supported_bank_logo_https
          CHECK (
            logo_url IS NULL
            OR logo_url ~ '^https://'
            OR logo_url ~ '^https?://(localhost|127\\.0\\.0\\.1)(:[0-9]+)?/api/v1/videos/media/bank_logo_[A-Za-z0-9_-]+\\.(jpg|jpeg|png|webp|svg)$'
            OR logo_url ~ '^/api/v1/videos/media/bank_logo_[A-Za-z0-9_-]+\\.(jpg|jpeg|png|webp|svg)$'
          )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM supported_bank
        WHERE logo_url IS NOT NULL AND logo_url !~ '^https://'`,
      'supported_bank đang chứa logo_url local fallback không bắt đầu bằng https://',
    );

    await queryRunner.query(
      'ALTER TABLE supported_bank DROP CONSTRAINT IF EXISTS chk_supported_bank_logo_https',
    );
    await queryRunner.query(`
      ALTER TABLE supported_bank
        ADD CONSTRAINT chk_supported_bank_logo_https
          CHECK (logo_url IS NULL OR logo_url ~ '^https://')
    `);
  }
}
