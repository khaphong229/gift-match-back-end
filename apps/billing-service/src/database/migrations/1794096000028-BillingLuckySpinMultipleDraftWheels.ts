import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M029 — Cho phép quản trị nhiều Vòng quay may mắn song song:
 * gỡ partial UNIQUE `uq_lucky_spin_config_single_draft` để Admin có thể chuẩn bị tối đa N bản nháp `DRAFT`
 * (giới hạn nghiệp vụ được kiểm soát ở tầng service), trong khi `PUBLISHED` vẫn luôn duy nhất 1 phiên bản.
 */
export class BillingLuckySpinMultipleDraftWheels1794096000028 implements MigrationInterface {
  name = 'BillingLuckySpinMultipleDraftWheels1794096000028';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_lucky_spin_config_single_draft`,
    );
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_lucky_spin_config_draft_version
        ON lucky_spin_config (version DESC)
        WHERE status = 'DRAFT'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM (
           SELECT 1
             FROM lucky_spin_config
            WHERE status = 'DRAFT'
            OFFSET 1
         ) extra_drafts`,
      'lucky_spin_config đang có nhiều hơn 1 bản nháp DRAFT (nhiều vòng quay song song)',
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_lucky_spin_config_draft_version`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_lucky_spin_config_single_draft
        ON lucky_spin_config ((status))
        WHERE status = 'DRAFT'
    `);
  }
}
