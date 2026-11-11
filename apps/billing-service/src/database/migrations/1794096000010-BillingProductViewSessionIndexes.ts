import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * M010 — Ràng buộc & Index cho phiên xem sản phẩm nhận thưởng (`product_view_session`):
 * 1. Partial unique index `uq_product_view_session_rewarded_once_per_day` đảm bảo mỗi cặp
 *    `(user_id, product_id, view_date)` chỉ được nhận thưởng (`is_rewarded = TRUE`) tối đa 1 lần/ngày
 *    ngay ở tầng PostgreSQL (chống race condition khi gọi song song).
 * 2. Index tra cứu hạn mức ngày `(user_id, view_date, is_rewarded)` và phiên xem theo sản phẩm.
 * Tuyệt đối không DROP/TRUNCATE/DELETE trên bảng gốc `product_view_session`.
 */
export class BillingProductViewSessionIndexes1794096000010 implements MigrationInterface {
  name = 'BillingProductViewSessionIndexes1794096000010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_product_view_session_rewarded_once_per_day
        ON product_view_session (user_id, product_id, view_date)
        WHERE is_rewarded = TRUE
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_product_view_session_user_date_rewarded
        ON product_view_session (user_id, view_date, is_rewarded)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_product_view_session_user_product_date
        ON product_view_session (user_id, product_id, view_date)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_product_view_session_user_product_date',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS idx_product_view_session_user_date_rewarded',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS uq_product_view_session_rewarded_once_per_day',
    );
  }
}
