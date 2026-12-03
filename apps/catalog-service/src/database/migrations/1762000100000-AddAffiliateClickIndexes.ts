import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAffiliateClickIndexes1762000100000 implements MigrationInterface {
  name = 'AddAffiliateClickIndexes1762000100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_affiliate_click_product_id ON affiliate_click(product_id);
      CREATE INDEX IF NOT EXISTS idx_affiliate_click_clicked_at ON affiliate_click(clicked_at);
      CREATE INDEX IF NOT EXISTS idx_affiliate_click_source_screen ON affiliate_click(source_screen);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS idx_affiliate_click_source_screen;
      DROP INDEX IF EXISTS idx_affiliate_click_clicked_at;
      DROP INDEX IF EXISTS idx_affiliate_click_product_id;
    `);
  }
}
