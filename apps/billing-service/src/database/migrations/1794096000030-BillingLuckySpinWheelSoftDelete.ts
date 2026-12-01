import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M031 — Cho phép Admin xóa bất kỳ Vòng quay may mắn nào (cả `DRAFT` lẫn `PUBLISHED` / `ARCHIVED`):
 * bổ sung `deleted_at TIMESTAMPTZ` trên `lucky_spin_config` để xóa mềm an toàn các vòng quay đã phát hành
 * hoặc đã phát sinh lịch sử `lucky_spin_log` mà không vi phạm khóa ngoại `lucky_spin_log.reward_id`
 * hay làm mất nhật ký kiểm toán.
 */
export class BillingLuckySpinWheelSoftDelete1794096000030 implements MigrationInterface {
  name = 'BillingLuckySpinWheelSoftDelete1794096000030';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE lucky_spin_config
        ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_lucky_spin_config_active_version
        ON lucky_spin_config (version DESC)
        WHERE deleted_at IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count
         FROM lucky_spin_config
        WHERE deleted_at IS NOT NULL`,
      'lucky_spin_config đang có vòng quay đã xóa mềm (deleted_at IS NOT NULL)',
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_lucky_spin_config_active_version`,
    );
    await queryRunner.query(`
      ALTER TABLE lucky_spin_config
        DROP COLUMN IF EXISTS deleted_at
    `);
  }
}
