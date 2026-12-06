import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Bảng hồ sơ người nhận quà (M02) trong `user_db`.
 * DDL trùng khớp `docker/postgres/init-multi-db.sql` và dùng `IF NOT EXISTS`
 * để chạy an toàn trên database đã được khởi tạo bằng script SQL.
 */
export class CreateRecipientTables1795870000000 implements MigrationInterface {
  name = 'CreateRecipientTables1795870000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "recipient" (
        "id" SERIAL PRIMARY KEY,
        "user_id" INT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
        "name" VARCHAR(100) NOT NULL,
        "relationship" VARCHAR(50) NOT NULL,
        "gender" VARCHAR(20),
        "age_group" VARCHAR(30),
        "birth_date" DATE,
        "is_lunar_birth_date" BOOLEAN NOT NULL DEFAULT false,
        "favorite_brands" TEXT[] DEFAULT '{}',
        "sizes" JSONB DEFAULT '{}'::jsonb,
        "budget_min" NUMERIC(12,0),
        "budget_max" NUMERIC(12,0),
        "avoid_notes" TEXT,
        "personal_notes" TEXT,
        "completeness_score" SMALLINT NOT NULL DEFAULT 20,
        "is_completion_rewarded" BOOLEAN NOT NULL DEFAULT false,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "deleted_at" TIMESTAMPTZ
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_recipient_user_id" ON "recipient"("user_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "recipient_tag" (
        "recipient_id" INT NOT NULL REFERENCES "recipient"("id") ON DELETE CASCADE,
        "tag_slug" VARCHAR(120) NOT NULL,
        "tag_label" VARCHAR(100) NOT NULL,
        "preference_type" VARCHAR(20) NOT NULL CHECK ("preference_type" IN ('INTEREST', 'AVOID')),
        PRIMARY KEY ("recipient_id", "tag_slug", "preference_type")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "recipient_gift_history" (
        "id" SERIAL PRIMARY KEY,
        "recipient_id" INT NOT NULL REFERENCES "recipient"("id") ON DELETE CASCADE,
        "product_id" INT,
        "gift_name" VARCHAR(200) NOT NULL,
        "occasion" VARCHAR(50),
        "gifted_date" DATE,
        "price" NUMERIC(12,0),
        "notes" TEXT,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_gift_history_recipient_product" ON "recipient_gift_history"("recipient_id", "product_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "recipient_gift_history"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "recipient_tag"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "recipient"`);
  }
}
