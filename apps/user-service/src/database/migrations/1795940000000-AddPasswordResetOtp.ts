import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPasswordResetOtp1795940000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user"
        ADD COLUMN IF NOT EXISTS reset_otp_digest VARCHAR(64),
        ADD COLUMN IF NOT EXISTS reset_otp_expires_at TIMESTAMPTZ
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user"
        DROP COLUMN IF EXISTS reset_otp_digest,
        DROP COLUMN IF EXISTS reset_otp_expires_at
    `);
  }
}
