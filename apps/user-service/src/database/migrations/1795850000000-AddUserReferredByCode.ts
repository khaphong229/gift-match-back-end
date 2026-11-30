import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserReferredByCode1795850000000 implements MigrationInterface {
  name = 'AddUserReferredByCode1795850000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "referred_by_code" character varying(32)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user" DROP COLUMN IF EXISTS "referred_by_code"`,
    );
  }
}
