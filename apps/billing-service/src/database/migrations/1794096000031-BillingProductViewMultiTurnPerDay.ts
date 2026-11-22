import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M032 — Hỗ trợ tối đa 5 lượt lướt quà nhận xu lũy tiến mỗi ngày (`product_view_session`):
 * gỡ partial UNIQUE `uq_product_view_session_rewarded_once_per_day` để người dùng có thể
 * tự do lướt qua lại giữa các món quà trong modal và hoàn tất đủ 5 lượt nhận xu/ngày
 * ngay cả khi danh mục quà ít hơn 5 sản phẩm (trần lượt/ngày được kiểm soát nguyên tử ở tầng service).
 */
export class BillingProductViewMultiTurnPerDay1794096000031 implements MigrationInterface {
  name = 'BillingProductViewMultiTurnPerDay1794096000031';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_product_view_session_rewarded_once_per_day`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM (
           SELECT 1
             FROM product_view_session
            WHERE is_rewarded = TRUE
            GROUP BY user_id, product_id, view_date
           HAVING count(*) > 1
         ) multi_turn_rows`,
      'product_view_session đã có nhiều hơn 1 phiên nhận thưởng cùng sản phẩm trong ngày',
    );

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_product_view_session_rewarded_once_per_day
        ON product_view_session (user_id, product_id, view_date)
        WHERE is_rewarded = TRUE
    `);
  }
}
