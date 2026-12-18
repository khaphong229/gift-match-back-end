import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Gộp `recipient_gift_history` (đã tặng) và `recipient_saved_product` (đã lưu để tặng)
 * thành một bảng `recipient_gift` có cột `status` (SAVED → GIFTED, một chiều):
 * - Tạo bảng (DDL khớp `init-multi-db.sql`), ràng buộc CHECK và index.
 * - Chuyển dữ liệu cũ sang: lịch sử thành GIFTED, món đã lưu thành SAVED.
 *   Dòng lịch sử không có `product_id` (quà nhập tay kiểu cũ) không còn được hỗ trợ nên bị bỏ qua.
 * - Xóa hai bảng cũ.
 */
export class CreateRecipientGiftTable1795930000000 implements MigrationInterface {
  name = 'CreateRecipientGiftTable1795930000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "recipient_gift" (
        "id" SERIAL PRIMARY KEY,
        "recipient_id" INT NOT NULL REFERENCES "recipient"("id") ON DELETE CASCADE,
        "status" VARCHAR(10) NOT NULL DEFAULT 'SAVED',
        "source" VARCHAR(10) NOT NULL DEFAULT 'CATALOG',
        "product_id" INT NOT NULL,
        "product_name_snapshot" VARCHAR(200) NOT NULL,
        "product_thumbnail_snapshot" VARCHAR(500),
        "affiliate_url_snapshot" TEXT,
        "merchant_source_snapshot" VARCHAR(50),
        "price" NUMERIC(12,0) NOT NULL,
        "occasion" VARCHAR(50),
        "matching_session_id" UUID,
        "match_score" NUMERIC(4,1),
        "match_reasons" JSONB NOT NULL DEFAULT '[]'::jsonb,
        "gifted_date" DATE,
        "notes" TEXT,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "chk_recipient_gift_status" CHECK ("status" IN ('SAVED', 'GIFTED')),
        CONSTRAINT "chk_recipient_gift_source" CHECK ("source" IN ('CATALOG', 'MATCHING')),
        CONSTRAINT "chk_recipient_gift_gifted_date" CHECK ("status" = 'SAVED' OR "gifted_date" IS NOT NULL),
        CONSTRAINT "chk_recipient_gift_price" CHECK ("price" >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_recipient_gift_saved_product"
        ON "recipient_gift" ("recipient_id", "product_id")
        WHERE "status" = 'SAVED'
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_recipient_gift_recipient_status_date"
        ON "recipient_gift" ("recipient_id", "status", "gifted_date" DESC)
    `);

    if (await queryRunner.hasTable('recipient_gift_history')) {
      await queryRunner.query(`
        INSERT INTO "recipient_gift" (
          "recipient_id", "status", "source", "product_id", "product_name_snapshot",
          "price", "occasion", "gifted_date", "notes", "created_at", "updated_at"
        )
        SELECT
          "recipient_id", 'GIFTED', 'CATALOG', "product_id", "gift_name",
          COALESCE("price", 0), "occasion", COALESCE("gifted_date", "created_at"::date),
          "notes", "created_at", "created_at"
        FROM "recipient_gift_history"
        WHERE "product_id" IS NOT NULL
      `);
      await queryRunner.query(`DROP TABLE "recipient_gift_history"`);
    }

    if (await queryRunner.hasTable('recipient_saved_product')) {
      await queryRunner.query(`
        INSERT INTO "recipient_gift" (
          "recipient_id", "status", "source", "product_id", "product_name_snapshot",
          "price", "matching_session_id", "match_score", "match_reasons",
          "created_at", "updated_at"
        )
        SELECT
          "recipient_id", 'SAVED',
          CASE WHEN "matching_session_id" IS NULL THEN 'CATALOG' ELSE 'MATCHING' END,
          "product_id", "product_name_snapshot", "price_snapshot", "matching_session_id",
          "match_score", COALESCE("match_reasons", '[]'::jsonb), "created_at", "created_at"
        FROM "recipient_saved_product"
        ON CONFLICT DO NOTHING
      `);
      await queryRunner.query(`DROP TABLE "recipient_saved_product"`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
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
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "recipient_saved_product" (
        "id" SERIAL PRIMARY KEY,
        "recipient_id" INT NOT NULL REFERENCES "recipient"("id") ON DELETE CASCADE,
        "product_id" INT NOT NULL,
        "matching_session_id" UUID,
        "product_name_snapshot" VARCHAR(200) NOT NULL,
        "price_snapshot" NUMERIC(12,0) NOT NULL,
        "match_score" NUMERIC(4,1),
        "match_reasons" JSONB DEFAULT '[]'::jsonb,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "uq_recipient_saved_product" UNIQUE ("recipient_id", "product_id")
      )
    `);

    if (await queryRunner.hasTable('recipient_gift')) {
      await queryRunner.query(`
        INSERT INTO "recipient_gift_history" (
          "recipient_id", "product_id", "gift_name", "occasion", "gifted_date", "price", "notes", "created_at"
        )
        SELECT
          "recipient_id", "product_id", "product_name_snapshot", "occasion", "gifted_date",
          "price", "notes", "created_at"
        FROM "recipient_gift"
        WHERE "status" = 'GIFTED'
      `);
      await queryRunner.query(`
        INSERT INTO "recipient_saved_product" (
          "recipient_id", "product_id", "matching_session_id", "product_name_snapshot",
          "price_snapshot", "match_score", "match_reasons", "created_at"
        )
        SELECT
          "recipient_id", "product_id", "matching_session_id", "product_name_snapshot",
          "price", "match_score", "match_reasons", "created_at"
        FROM "recipient_gift"
        WHERE "status" = 'SAVED'
        ON CONFLICT DO NOTHING
      `);
      await queryRunner.query(`DROP TABLE "recipient_gift"`);
    }
  }
}
