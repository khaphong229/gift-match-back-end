import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Wishlist (M08) là danh sách món chính người dùng muốn được tặng, không gắn với người nhận:
 * - Tạo `wishlist_item` / `wishlist_share` nếu database chưa có (DDL khớp `init-multi-db.sql`).
 * - Bỏ cột `recipient_id` và ràng buộc cũ `UNIQUE (user_id, product_id, recipient_id)`,
 *   vì Postgres coi các `NULL` là khác nhau nên ràng buộc cũ không chặn được sản phẩm trùng.
 * - Gộp dòng trùng (giữ dòng cũ nhất) rồi thêm `UNIQUE (user_id, product_id)`.
 */
export class RefactorWishlistTables1795920000000 implements MigrationInterface {
  name = 'RefactorWishlistTables1795920000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "wishlist_item" (
        "id" SERIAL PRIMARY KEY,
        "user_id" INT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
        "product_id" INT NOT NULL,
        "product_name_snapshot" VARCHAR(200) NOT NULL,
        "product_thumbnail_snapshot" VARCHAR(500),
        "affiliate_url_snapshot" TEXT,
        "merchant_source_snapshot" VARCHAR(50) DEFAULT 'SHOPEE',
        "saved_price" NUMERIC(12,0) NOT NULL DEFAULT 0,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `ALTER TABLE "wishlist_item" DROP CONSTRAINT IF EXISTS "uq_wishlist_user_product_recipient"`,
    );
    await queryRunner.query(`
      DELETE FROM "wishlist_item" AS newer
      USING "wishlist_item" AS older
      WHERE newer."user_id" = older."user_id"
        AND newer."product_id" = older."product_id"
        AND newer."id" > older."id"
    `);
    await queryRunner.query(
      `ALTER TABLE "wishlist_item" DROP COLUMN IF EXISTS "recipient_id"`,
    );
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'uq_wishlist_item_user_product'
        ) THEN
          ALTER TABLE "wishlist_item"
            ADD CONSTRAINT "uq_wishlist_item_user_product" UNIQUE ("user_id", "product_id");
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "wishlist_share" (
        "id" SERIAL PRIMARY KEY,
        "user_id" INT NOT NULL UNIQUE REFERENCES "user"("id") ON DELETE CASCADE,
        "share_token" VARCHAR(64) NOT NULL UNIQUE,
        "public_title" VARCHAR(150),
        "view_count" INT NOT NULL DEFAULT 0,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "wishlist_item" DROP CONSTRAINT IF EXISTS "uq_wishlist_item_user_product"`,
    );
    await queryRunner.query(
      `ALTER TABLE "wishlist_item" ADD COLUMN IF NOT EXISTS "recipient_id" INT REFERENCES "recipient"("id") ON DELETE SET NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "wishlist_item" ADD CONSTRAINT "uq_wishlist_user_product_recipient" UNIQUE ("user_id", "product_id", "recipient_id")`,
    );
  }
}
