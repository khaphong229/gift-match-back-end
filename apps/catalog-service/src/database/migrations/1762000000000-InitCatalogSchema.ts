import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitCatalogSchema1762000000000 implements MigrationInterface {
  name = 'InitCatalogSchema1762000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS tag (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        slug VARCHAR(120) NOT NULL UNIQUE,
        category VARCHAR(30) NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_tag_category_active ON tag(category, is_active);

      CREATE TABLE IF NOT EXISTS gift_meaning (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        slug VARCHAR(120) NOT NULL UNIQUE,
        description TEXT NOT NULL,
        default_quote VARCHAR(300),
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS product (
        id SERIAL PRIMARY KEY,
        sku VARCHAR(64) NOT NULL UNIQUE,
        name VARCHAR(200) NOT NULL,
        slug VARCHAR(220) NOT NULL UNIQUE,
        description TEXT,
        price NUMERIC(12,0) NOT NULL CHECK (price > 0),
        original_price NUMERIC(12,0),
        thumbnail_url VARCHAR(500) NOT NULL,
        images JSONB DEFAULT '[]'::jsonb,
        affiliate_url TEXT NOT NULL,
        merchant_source VARCHAR(50) NOT NULL DEFAULT 'SHOPEE',
        external_item_id VARCHAR(100),
        custom_meaning_text VARCHAR(300),
        rating NUMERIC(3,2) NOT NULL DEFAULT 5.00,
        review_count INT NOT NULL DEFAULT 0,
        click_count INT NOT NULL DEFAULT 0,
        status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS idx_product_status_price ON product(status, price);
      CREATE INDEX IF NOT EXISTS idx_product_status_clicks ON product(status, click_count);

      CREATE TABLE IF NOT EXISTS product_tag (
        product_id INT NOT NULL REFERENCES product(id) ON DELETE CASCADE,
        tag_id INT NOT NULL REFERENCES tag(id) ON DELETE CASCADE,
        PRIMARY KEY (product_id, tag_id)
      );

      CREATE TABLE IF NOT EXISTS product_meaning (
        product_id INT NOT NULL REFERENCES product(id) ON DELETE CASCADE,
        meaning_id INT NOT NULL REFERENCES gift_meaning(id) ON DELETE CASCADE,
        PRIMARY KEY (product_id, meaning_id)
      );

      CREATE TABLE IF NOT EXISTS affiliate_click (
        id BIGSERIAL PRIMARY KEY,
        product_id INT NOT NULL REFERENCES product(id) ON DELETE CASCADE,
        user_id INT,
        recipient_id INT,
        source_screen VARCHAR(40) NOT NULL,
        ip_address VARCHAR(45),
        user_agent TEXT,
        clicked_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS discovery_collection (
        id SERIAL PRIMARY KEY,
        section_type VARCHAR(40) NOT NULL,
        title VARCHAR(150) NOT NULL,
        subtitle VARCHAR(300),
        meaning_id INT REFERENCES gift_meaning(id) ON DELETE SET NULL,
        max_price_filter NUMERIC(12,0),
        display_date DATE,
        sort_order INT NOT NULL DEFAULT 0,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS discovery_collection_item (
        collection_id INT NOT NULL REFERENCES discovery_collection(id) ON DELETE CASCADE,
        product_id INT NOT NULL REFERENCES product(id) ON DELETE CASCADE,
        sort_order INT NOT NULL DEFAULT 0,
        PRIMARY KEY (collection_id, product_id)
      );
    `);

    await queryRunner.query(`
      INSERT INTO tag (id, name, slug, category) VALUES
        (1, 'Trà thảo mộc', 'tra-thao-moc', 'INTEREST'),
        (2, 'Chăm sóc sức khỏe', 'cham-soc-suc-khoe', 'INTEREST'),
        (3, 'Khăn lụa', 'khan-lua', 'INTEREST'),
        (4, 'Nến thơm', 'nen-thom', 'INTEREST'),
        (5, 'Mỹ phẩm', 'my-pham', 'INTEREST'),
        (6, 'Sinh nhật', 'sinh-nhat', 'OCCASION'),
        (7, 'Thời trang', 'thoi-trang', 'INTEREST'),
        (8, 'Bút ký', 'but-ky', 'INTEREST'),
        (9, 'Đồ công sở', 'do-cong-so', 'INTEREST'),
        (10, 'Mẹ', 'mother', 'RELATIONSHIP'),
        (11, 'Bố', 'father', 'RELATIONSHIP'),
        (12, 'Người yêu / Vợ chồng', 'partner', 'RELATIONSHIP'),
        (13, 'Bạn bè', 'friend', 'RELATIONSHIP'),
        (14, 'Sếp / Cấp trên', 'boss', 'RELATIONSHIP'),
        (15, 'Đồng nghiệp', 'colleague', 'RELATIONSHIP'),
        (16, 'Thầy cô', 'teacher', 'RELATIONSHIP'),
        (17, '18-25 tuổi', '18_25', 'AGE_GROUP'),
        (18, '26-35 tuổi', '26_35', 'AGE_GROUP'),
        (19, '36-45 tuổi', '36_45', 'AGE_GROUP'),
        (20, '46-60 tuổi', '46_60', 'AGE_GROUP')
      ON CONFLICT DO NOTHING;
      SELECT setval(pg_get_serial_sequence('tag', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM tag), 1), 20));

      INSERT INTO gift_meaning (id, name, slug, description, default_quote) VALUES
        (1, 'Sức khỏe & Bình an', 'suc-khoe', 'Chúc người nhận luôn dồi dào sức khỏe và an yên mỗi ngày.', 'Món quà gửi gắm lời chúc sức khỏe bền lâu.'),
        (2, 'Biết ơn & Trân quý', 'biet-on', 'Thể hiện tấm lòng hiếu thảo và biết ơn sâu sắc.', 'Cảm ơn vì đã luôn đồng hành và yêu thương.'),
        (3, 'Yêu thương & Lãng mạn', 'yeu-thuong', 'Dành tặng nửa kia sự ấm áp và ngọt ngào.', 'Mỗi khoảnh khắc bên nhau đều đáng trân trọng.'),
        (4, 'Bình an & Thư thái', 'binh-an', 'Mang đến sự tĩnh tại, nhẹ nhàng và cân bằng cảm xúc.', 'Chúc bạn luôn giữ được sự bình yên trong tâm hồn.'),
        (5, 'Thăng tiến & Thành công', 'thang-tien', 'Lời chúc công việc thuận lợi, sự nghiệp vững vàng phát triển.', 'Chúc mỗi bước tiến sắp tới đều rực rỡ thành công.')
      ON CONFLICT DO NOTHING;
      SELECT setval(pg_get_serial_sequence('gift_meaning', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM gift_meaning), 1), 5));

      INSERT INTO product (id, sku, name, slug, description, price, original_price, thumbnail_url, images, affiliate_url, merchant_source, custom_meaning_text, rating, review_count, click_count, status)
      VALUES
        (101, 'GM-TEA-101', 'Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo Thượng Hạng', 'bo-qua-tra-thao-moc-101', 'Hộp quà trà thảo mộc cao cấp kết hợp đông trùng hạ thảo sấy thăng hoa và kỷ tử đỏ, phù hợp biếu tặng cha mẹ và người lớn tuổi.', 650000, 820000, 'https://images.unsplash.com/photo-1544787219-7f47ccb76574', '["https://images.unsplash.com/photo-1544787219-7f47ccb76574"]'::jsonb, 'https://shopee.vn/giftmatch-tea-101', 'SHOPEE', 'Gửi gắm lời chúc sức khỏe bền lâu và sự thư thái mỗi ngày.', 4.90, 128, 142, 'ACTIVE'),
        (102, 'GM-SILK-102', 'Khăn Lụa Tơ Tằm Bảo Lộc Thêu Tay Hoa Sen', 'khan-lua-to-tam-102', 'Khăn lụa tơ tằm Bảo Lộc mềm mịn thêu tay họa tiết hoa sen thanh nhã, đựng trong hộp quà mỹ nghệ sang trọng.', 890000, 990000, 'https://images.unsplash.com/photo-1584917865442-de89df76afd3', '["https://images.unsplash.com/photo-1584917865442-de89df76afd3"]'::jsonb, 'https://shopee.vn/giftmatch-silk-102', 'SHOPEE', 'Biểu tượng của sự trân quý, thanh lịch và lòng biết ơn sâu sắc.', 4.85, 94, 98, 'ACTIVE'),
        (103, 'GM-CANDLE-103', 'Set Nến Thơm Tinh Dầu Thiên Nhiên & Hoa Khô Thư Giãn', 'set-nen-thom-103', 'Sáp đậu nành thiên nhiên pha tinh dầu oải hương và gỗ tuyết tùng kèm bó hoa khô trang trí, giúp thư giãn sâu.', 450000, 550000, 'https://images.unsplash.com/photo-1603006905003-be475563bc59', '["https://images.unsplash.com/photo-1603006905003-be475563bc59"]'::jsonb, 'https://tiktok.com/@giftmatch/candle-103', 'TIKTOK', 'Thắp lên không gian ấm áp, lãng mạn và xua tan mệt mỏi.', 4.95, 210, 215, 'ACTIVE'),
        (104, 'GM-PEN-104', 'Bút Ký Kim Loại Khắc Tên Kèm Hộp Gỗ Sang Trọng', 'but-ky-kim-loai-104', 'Bút ký doanh nhân thân kim loại phủ sơn tĩnh điện kèm hộp gỗ tự nhiên, thích hợp tặng sếp, đồng nghiệp hoặc đối tác.', 750000, 750000, 'https://images.unsplash.com/photo-1585336261026-6a966a2626b5', '["https://images.unsplash.com/photo-1585336261026-6a966a2626b5"]'::jsonb, 'https://lazada.vn/giftmatch-pen-104', 'LAZADA', 'Chúc sự nghiệp hanh thông, thăng tiến và ghi dấu những quyết định thành công.', 4.80, 65, 76, 'ACTIVE'),
        (105, 'GM-SACHET-105', 'Túi Thơm Thảo Mộc Oải Hương Tinh Tế', 'tui-thom-thao-moc-105', 'Túi thơm vải lanh tự nhiên chứa hoa oải hương và vỏ quế khô dịu nhẹ, món quà nhỏ tinh tế dưới 100k.', 89000, 120000, 'https://images.unsplash.com/photo-1549465220-1a8b9238cd48', '["https://images.unsplash.com/photo-1549465220-1a8b9238cd48"]'::jsonb, 'https://shopee.vn/giftmatch-sachet-105', 'SHOPEE', 'Món quà nhỏ mang hương thơm dịu nhẹ và cảm giác bình an mỗi ngày.', 4.75, 52, 64, 'ACTIVE')
      ON CONFLICT DO NOTHING;

      SELECT setval(pg_get_serial_sequence('product', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM product), 1), 105));

      INSERT INTO product_tag (product_id, tag_id)
      SELECT p.id, t.id
      FROM (VALUES
        ('GM-TEA-101', 'tra-thao-moc'),
        ('GM-TEA-101', 'cham-soc-suc-khoe'),
        ('GM-TEA-101', 'mother'),
        ('GM-TEA-101', 'father'),
        ('GM-TEA-101', '46_60'),
        ('GM-TEA-101', 'sinh-nhat'),
        ('GM-SILK-102', 'khan-lua'),
        ('GM-SILK-102', 'thoi-trang'),
        ('GM-SILK-102', 'mother'),
        ('GM-SILK-102', 'teacher'),
        ('GM-SILK-102', '46_60'),
        ('GM-CANDLE-103', 'nen-thom'),
        ('GM-CANDLE-103', 'my-pham'),
        ('GM-CANDLE-103', 'partner'),
        ('GM-CANDLE-103', 'friend'),
        ('GM-CANDLE-103', '18_25'),
        ('GM-CANDLE-103', '26_35'),
        ('GM-PEN-104', 'but-ky'),
        ('GM-PEN-104', 'do-cong-so'),
        ('GM-PEN-104', 'boss'),
        ('GM-PEN-104', 'colleague'),
        ('GM-PEN-104', '26_35'),
        ('GM-PEN-104', '36_45'),
        ('GM-SACHET-105', 'tra-thao-moc'),
        ('GM-SACHET-105', 'nen-thom'),
        ('GM-SACHET-105', 'friend'),
        ('GM-SACHET-105', 'colleague'),
        ('GM-SACHET-105', '18_25'),
        ('GM-SACHET-105', '26_35')
      ) AS map(sku, slug)
      JOIN product p ON p.sku = map.sku
      JOIN tag t ON t.slug = map.slug
      ON CONFLICT DO NOTHING;

      INSERT INTO product_meaning (product_id, meaning_id)
      SELECT p.id, gm.id
      FROM (VALUES
        ('GM-TEA-101', 'suc-khoe'),
        ('GM-TEA-101', 'biet-on'),
        ('GM-TEA-101', 'binh-an'),
        ('GM-SILK-102', 'biet-on'),
        ('GM-SILK-102', 'yeu-thuong'),
        ('GM-CANDLE-103', 'yeu-thuong'),
        ('GM-CANDLE-103', 'binh-an'),
        ('GM-PEN-104', 'thang-tien'),
        ('GM-PEN-104', 'biet-on'),
        ('GM-SACHET-105', 'binh-an'),
        ('GM-SACHET-105', 'yeu-thuong')
      ) AS map(sku, slug)
      JOIN product p ON p.sku = map.sku
      JOIN gift_meaning gm ON gm.slug = map.slug
      ON CONFLICT DO NOTHING;

      SELECT setval(pg_get_serial_sequence('discovery_collection', 'id'), COALESCE((SELECT MAX(id) FROM discovery_collection), 1), (SELECT COUNT(*) > 0 FROM discovery_collection));
      INSERT INTO discovery_collection (section_type, title, subtitle, meaning_id, max_price_filter, sort_order, is_active)
      SELECT v.section_type, v.title, v.subtitle, gm.id, v.max_price_filter, v.sort_order, true
      FROM (VALUES
        ('TODAYS_MEANING', 'Ý nghĩa hôm nay: Biết ơn & Trân quý', 'Những món quà gửi gắm tấm lòng hiếu thảo và trân trọng.', 'biet-on', NULL::NUMERIC(12,0), 1),
        ('FEATURED_DEALS', 'Ưu đãi nổi bật hôm nay', 'Tổng hợp các set quà có mức giá ưu đãi tốt nhất.', NULL, NULL::NUMERIC(12,0), 2),
        ('UNDER_100K', 'Dưới 100k tinh tế', 'Quà tặng nhẹ nhàng, ý nghĩa mà tối ưu ngân sách.', NULL, 100000::NUMERIC(12,0), 3),
        ('UNDER_500K', 'Gợi ý dưới 500k', 'Cân bằng hoàn hảo giữa thẩm mỹ và chi phí.', NULL, 500000::NUMERIC(12,0), 4),
        ('TRENDING', 'Xu hướng quà tặng được quan tâm', 'Xếp hạng theo lượt quan tâm thực tế từ cộng đồng.', NULL, NULL::NUMERIC(12,0), 5)
      ) AS v(section_type, title, subtitle, meaning_slug, max_price_filter, sort_order)
      LEFT JOIN gift_meaning gm ON gm.slug = v.meaning_slug
      WHERE NOT EXISTS (
        SELECT 1 FROM discovery_collection dc WHERE dc.section_type = v.section_type
      );

      INSERT INTO discovery_collection_item (collection_id, product_id, sort_order)
      SELECT dc.id, p.id, v.sort_order
      FROM (VALUES
        ('TODAYS_MEANING', 'GM-TEA-101', 1),
        ('TODAYS_MEANING', 'GM-SILK-102', 2),
        ('TODAYS_MEANING', 'GM-PEN-104', 3),
        ('FEATURED_DEALS', 'GM-TEA-101', 1),
        ('FEATURED_DEALS', 'GM-SILK-102', 2),
        ('FEATURED_DEALS', 'GM-CANDLE-103', 3),
        ('FEATURED_DEALS', 'GM-SACHET-105', 4),
        ('UNDER_100K', 'GM-SACHET-105', 1),
        ('UNDER_500K', 'GM-CANDLE-103', 1),
        ('UNDER_500K', 'GM-SACHET-105', 2),
        ('TRENDING', 'GM-CANDLE-103', 1),
        ('TRENDING', 'GM-TEA-101', 2),
        ('TRENDING', 'GM-SILK-102', 3),
        ('TRENDING', 'GM-PEN-104', 4)
      ) AS v(section_type, sku, sort_order)
      JOIN discovery_collection dc ON dc.section_type = v.section_type
      JOIN product p ON p.sku = v.sku
      ON CONFLICT DO NOTHING;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (
      process.env.NODE_ENV === 'production' &&
      process.env.CATALOG_ALLOW_MIGRATION_DOWN !== 'true'
    ) {
      throw new Error(
        'Chặn rollback DROP TABLE catalog_db trên môi trường production (đặt CATALOG_ALLOW_MIGRATION_DOWN=true nếu chủ đích).',
      );
    }

    await queryRunner.query(`
      DROP TABLE IF EXISTS discovery_collection_item;
      DROP TABLE IF EXISTS discovery_collection;
      DROP TABLE IF EXISTS affiliate_click;
      DROP TABLE IF EXISTS product_meaning;
      DROP TABLE IF EXISTS product_tag;
      DROP TABLE IF EXISTS product;
      DROP TABLE IF EXISTS gift_meaning;
      DROP TABLE IF EXISTS tag;
    `);
  }
}
