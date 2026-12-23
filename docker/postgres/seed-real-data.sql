-- =============================================================================
-- GIFTMATCH — REAL DATA RECONCILIATION & CLEANUP (5 DATABASES)
-- Chạy sau init-multi-db.sql, migrations, seed-catalog-450.sql và seed-crawled-multiplatform.sql
-- Đảm bảo 100% dữ liệu thật, không còn sản phẩm/link giả GM-* hay ảnh Unsplash.
-- =============================================================================

-- =============================================================================
-- 1. CATALOG_DB — Dọn 5 sản phẩm fake GM-*, đồng bộ Tag Slug & Build Discovery thật
-- =============================================================================
\connect catalog_db
BEGIN;

-- Xóa triệt để toàn bộ sản phẩm giả (Unsplash / link giftmatch-*)
DELETE FROM product
WHERE sku IN ('GM-TEA-101', 'GM-SILK-102', 'GM-CANDLE-103', 'GM-PEN-104', 'GM-SACHET-105')
   OR sku LIKE 'GM-API-%'
   OR affiliate_url LIKE '%giftmatch-%'
   OR thumbnail_url LIKE '%images.unsplash.com%';

-- Bổ sung đầy đủ Tag dịp lễ & mối quan hệ chuẩn để đồng bộ giữa Web, Catalog và AI Matching
INSERT INTO tag (name, slug, category, is_active) VALUES
  ('Mẹ', 'me', 'RELATIONSHIP', TRUE),
  ('Bố', 'bo', 'RELATIONSHIP', TRUE),
  ('Người yêu / Bạn đời', 'nguoi-yeu', 'RELATIONSHIP', TRUE),
  ('Bạn bè', 'ban-be', 'RELATIONSHIP', TRUE),
  ('Đồng nghiệp', 'dong-nghiep', 'RELATIONSHIP', TRUE),
  ('Sếp / Cấp trên', 'sep', 'RELATIONSHIP', TRUE),
  ('Đối tác kinh doanh', 'doi-tac', 'RELATIONSHIP', TRUE),
  ('Trẻ em / Bé yêu', 'tre-em', 'RELATIONSHIP', TRUE),
  ('Thầy cô', 'thay-co', 'RELATIONSHIP', TRUE),
  ('Mẹ (EN)', 'mother', 'RELATIONSHIP', TRUE),
  ('Bố (EN)', 'father', 'RELATIONSHIP', TRUE),
  ('Người yêu (EN)', 'partner', 'RELATIONSHIP', TRUE),
  ('Bạn bè (EN)', 'friend', 'RELATIONSHIP', TRUE),
  ('Sếp (EN)', 'boss', 'RELATIONSHIP', TRUE),
  ('Đồng nghiệp (EN)', 'colleague', 'RELATIONSHIP', TRUE),
  ('Thầy cô (EN)', 'teacher', 'RELATIONSHIP', TRUE),
  ('Lễ Tình nhân 14/2', 'valentine', 'OCCASION', TRUE),
  ('Nhà giáo Việt Nam 20/11', '20-11', 'OCCASION', TRUE),
  ('Sinh nhật', 'sinh-nhat', 'OCCASION', TRUE),
  ('Tết Nguyên Đán', 'tet', 'OCCASION', TRUE),
  ('Giáng sinh Noel', 'giang-sinh', 'OCCASION', TRUE),
  ('Quốc tế Phụ nữ 8/3', '8-3', 'OCCASION', TRUE),
  ('Phụ nữ Việt Nam 20/10', '20-10', 'OCCASION', TRUE),
  ('Kỷ niệm', 'ky-niem', 'OCCASION', TRUE),
  ('Tân gia', 'tan-gia', 'OCCASION', TRUE),
  ('Lễ tốt nghiệp', 'tot-nghiep', 'OCCASION', TRUE),
  ('Mừng đám cưới', 'dam-cuoi', 'OCCASION', TRUE),
  ('Tết Trung thu', 'trung-thu', 'OCCASION', TRUE),
  ('Thăm hỏi sức khỏe', 'tham-om', 'OCCASION', TRUE),
  ('Mừng thăng chức', 'thang-chuc', 'OCCASION', TRUE),
  ('Dưới 18 tuổi', 'under_18', 'AGE_GROUP', TRUE),
  ('18-25 tuổi', '18_25', 'AGE_GROUP', TRUE),
  ('26-35 tuổi', '26_35', 'AGE_GROUP', TRUE),
  ('36-45 tuổi', '36_45', 'AGE_GROUP', TRUE),
  ('46-60 tuổi', '46_60', 'AGE_GROUP', TRUE),
  ('Trên 60 tuổi', 'over_60', 'AGE_GROUP', TRUE),
  ('Sách & Văn phòng phẩm', 'sach-van-phong-pham', 'INTEREST', TRUE),
  ('Công nghệ & Phụ kiện số', 'cong-nghe', 'INTEREST', TRUE),
  ('Nước hoa chính hãng', 'nuoc-hoa', 'INTEREST', TRUE),
  ('Socola & Bánh ngọt', 'socola-banh-ngot', 'INTEREST', TRUE),
  ('Giỏ quà & Trái cây', 'gio-qua-trai-cay', 'INTEREST', TRUE),
  ('Đặc sản vùng miền', 'dac-san-vung-mien', 'INTEREST', TRUE),
  ('Đồ chơi & Boardgame', 'do-choi-boardgame', 'INTEREST', TRUE),
  ('Đồng hồ & Mắt kính', 'dong-ho', 'INTEREST', TRUE),
  ('Thể thao & Du lịch', 'the-thao-du-lich', 'INTEREST', TRUE),
  ('Cây cảnh & Decor', 'cay-canh-decor', 'INTEREST', TRUE),
  ('Hà Nội', 'ha-noi', 'LOCATION', TRUE),
  ('TP. Hồ Chí Minh', 'tp-hcm', 'LOCATION', TRUE),
  ('Đà Nẵng', 'da-nang', 'LOCATION', TRUE),
  ('Đà Lạt · Lâm Đồng', 'da-lat', 'LOCATION', TRUE),
  ('Cố đô Huế', 'hue', 'LOCATION', TRUE),
  ('Hội An · Quảng Nam', 'hoi-an', 'LOCATION', TRUE),
  ('Hải Phòng · Quảng Ninh', 'hai-phong', 'LOCATION', TRUE),
  ('Cần Thơ · Miền Tây', 'can-tho', 'LOCATION', TRUE),
  ('Nha Trang · Khánh Hòa', 'nha-trang', 'LOCATION', TRUE),
  ('Tây Bắc · Hà Giang', 'tay-bac', 'LOCATION', TRUE),
  ('Tây Nguyên · Đắk Lắk', 'tay-nguyen', 'LOCATION', TRUE),
  ('Phú Quốc · Kiên Giang', 'phu-quoc', 'LOCATION', TRUE)
ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category, is_active = TRUE;

-- Tự động làm giàu tag Khu vực (LOCATION) & Ngành hàng mở rộng cho các sản phẩm có sẵn (kể cả 450 SP Shopee)
WITH keyword_tag_rules(pattern, tag_slug) AS (
  VALUES
    ('%hà nội%', 'ha-noi'),
    ('%bát tràng%', 'ha-noi'),
    ('%đà lạt%', 'da-lat'),
    ('%bảo lộc%', 'da-lat'),
    ('%đà nẵng%', 'da-nang'),
    ('%huế%', 'hue'),
    ('%hội an%', 'hoi-an'),
    ('%hải phòng%', 'hai-phong'),
    ('%cần thơ%', 'can-tho'),
    ('%bến tre%', 'can-tho'),
    ('%sóc trăng%', 'can-tho'),
    ('%miền tây%', 'can-tho'),
    ('%nha trang%', 'nha-trang'),
    ('%khánh hòa%', 'nha-trang'),
    ('%tây bắc%', 'tay-bac'),
    ('%hà giang%', 'tay-bac'),
    ('%thái nguyên%', 'tay-bac'),
    ('%tây nguyên%', 'tay-nguyen'),
    ('%đắk lắk%', 'tay-nguyen'),
    ('%buôn ma thuột%', 'tay-nguyen'),
    ('%phú quốc%', 'phu-quoc'),
    ('%tai nghe%', 'cong-nghe'),
    ('%loa bluetooth%', 'cong-nghe'),
    ('%bàn phím%', 'cong-nghe'),
    ('%sạc dự phòng%', 'cong-nghe'),
    ('%socola%', 'socola-banh-ngot'),
    ('%chocolate%', 'socola-banh-ngot'),
    ('%nước hoa%', 'nuoc-hoa'),
    ('%đồng hồ%', 'dong-ho'),
    ('%sổ tay%', 'sach-van-phong-pham'),
    ('%lego%', 'do-choi-boardgame'),
    ('%gấu bông%', 'do-choi-boardgame'),
    ('%mô hình%', 'do-choi-boardgame')
)
INSERT INTO product_tag (product_id, tag_id)
SELECT p.id, t.id
FROM product p
JOIN keyword_tag_rules r
  ON LOWER(COALESCE(p.name, '') || ' ' || COALESCE(p.description, '')) LIKE r.pattern
JOIN tag t ON t.slug = r.tag_slug
WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL
ON CONFLICT DO NOTHING;

-- Liên kết chéo Tag tiếng Việt <-> tiếng Anh & tự động suy luận AGE_GROUP cho toàn bộ sản phẩm thật (kể cả 450 SP Shopee)
WITH tag_pairs(src_slug, dst_slug) AS (
  VALUES
    ('me', 'mother'), ('mother', 'me'),
    ('bo', 'father'), ('father', 'bo'),
    ('nguoi-yeu', 'partner'), ('partner', 'nguoi-yeu'),
    ('ban-be', 'friend'), ('friend', 'ban-be'),
    ('sep', 'boss'), ('boss', 'sep'),
    ('dong-nghiep', 'colleague'), ('colleague', 'dong-nghiep'),
    ('thay-co', 'teacher'), ('teacher', 'thay-co'),
    ('nguoi-yeu', 'valentine'),
    ('ky-niem', 'valentine'),
    ('but-ky', '20-11'),
    ('tra-thao-moc', '20-11'),
    ('khan-lua', '20-11'),
    ('tre-em', 'under_18'),
    ('me-va-be', 'under_18'),
    ('nguoi-yeu', '18_25'),
    ('nguoi-yeu', '26_35'),
    ('ban-be', '18_25'),
    ('ban-be', '26_35'),
    ('dong-nghiep', '26_35'),
    ('dong-nghiep', '36_45'),
    ('sep', '36_45'),
    ('sep', '46_60'),
    ('doi-tac', '36_45'),
    ('doi-tac', '46_60'),
    ('thay-co', '36_45'),
    ('thay-co', '46_60'),
    ('me', '46_60'),
    ('me', 'over_60'),
    ('bo', '46_60'),
    ('bo', 'over_60')
)
INSERT INTO product_tag (product_id, tag_id)
SELECT pt.product_id, dst.id
FROM product_tag pt
JOIN tag src ON src.id = pt.tag_id
JOIN tag_pairs tp ON tp.src_slug = src.slug
JOIN tag dst ON dst.slug = tp.dst_slug
ON CONFLICT DO NOTHING;

-- Đảm bảo 100% sản phẩm ACTIVE có đủ cả 5 nhóm Tag (INTEREST, RELATIONSHIP, OCCASION, AGE_GROUP, LOCATION) & gift_meaning
INSERT INTO product_tag (product_id, tag_id)
SELECT p.id, t.id
FROM product p
JOIN tag t ON t.slug IN ('18_25', '26_35')
WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM product_tag pt JOIN tag tg ON tg.id = pt.tag_id
    WHERE pt.product_id = p.id AND tg.category = 'AGE_GROUP'
  )
ON CONFLICT DO NOTHING;

INSERT INTO product_tag (product_id, tag_id)
SELECT p.id, t.id
FROM product p
JOIN tag t ON t.slug IN ('tp-hcm', 'ha-noi')
WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM product_tag pt JOIN tag tg ON tg.id = pt.tag_id
    WHERE pt.product_id = p.id AND tg.category = 'LOCATION'
  )
ON CONFLICT DO NOTHING;

INSERT INTO product_tag (product_id, tag_id)
SELECT p.id, t.id
FROM product p
JOIN tag t ON t.slug = 'phu-kien'
WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM product_tag pt JOIN tag tg ON tg.id = pt.tag_id
    WHERE pt.product_id = p.id AND tg.category = 'INTEREST'
  )
ON CONFLICT DO NOTHING;

INSERT INTO product_tag (product_id, tag_id)
SELECT p.id, t.id
FROM product p
JOIN tag t ON t.slug IN ('ban-be', 'friend')
WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM product_tag pt JOIN tag tg ON tg.id = pt.tag_id
    WHERE pt.product_id = p.id AND tg.category = 'RELATIONSHIP'
  )
ON CONFLICT DO NOTHING;

INSERT INTO product_tag (product_id, tag_id)
SELECT p.id, t.id
FROM product p
JOIN tag t ON t.slug = 'sinh-nhat'
WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM product_tag pt JOIN tag tg ON tg.id = pt.tag_id
    WHERE pt.product_id = p.id AND tg.category = 'OCCASION'
  )
ON CONFLICT DO NOTHING;

INSERT INTO product_meaning (product_id, meaning_id)
SELECT p.id, m.id
FROM product p
JOIN gift_meaning m ON m.slug = 'yeu-thuong'
WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM product_meaning pm WHERE pm.product_id = p.id
  )
ON CONFLICT DO NOTHING;

-- Làm mới toàn bộ 5 bộ sưu tập Discovery trang chủ với sản phẩm 100% tiếng Việt, ưu tiên nhiều ảnh & đa sàn
DELETE FROM discovery_collection_item;

-- 1. TODAYS_MEANING (Ý nghĩa Biết ơn & Trân quý)
INSERT INTO discovery_collection_item (collection_id, product_id, sort_order)
SELECT dc.id, ranked.id, ranked.rn
FROM discovery_collection dc
JOIN (
  SELECT id, ROW_NUMBER() OVER (ORDER BY bucket_rank ASC, merchant_order ASC) AS rn
  FROM (
    SELECT p.id,
           ROW_NUMBER() OVER (
             PARTITION BY p.merchant_source
             ORDER BY (jsonb_array_length(COALESCE(p.images, '[]'::jsonb)) > 1) DESC, p.rating DESC, p.review_count DESC, p.id DESC
           ) AS bucket_rank,
           CASE p.merchant_source WHEN 'WEBSITE' THEN 1 WHEN 'TIKTOK' THEN 2 WHEN 'LAZADA' THEN 3 WHEN 'SHOPEE' THEN 4 WHEN 'TIKI' THEN 5 ELSE 6 END AS merchant_order
    FROM product p
    JOIN product_meaning pm ON pm.product_id = p.id
    JOIN gift_meaning gm ON gm.id = pm.meaning_id AND gm.slug = 'biet-on'
    WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL
  ) per_merchant
  WHERE bucket_rank <= 6
  LIMIT 12
) ranked ON TRUE
WHERE dc.section_type = 'TODAYS_MEANING'
ON CONFLICT DO NOTHING;

-- 2. FEATURED_DEALS (Ưu đãi giảm giá tốt nhất)
INSERT INTO discovery_collection_item (collection_id, product_id, sort_order)
SELECT dc.id, ranked.id, ranked.rn
FROM discovery_collection dc
JOIN (
  SELECT p.id,
         ROW_NUMBER() OVER (
           ORDER BY (jsonb_array_length(COALESCE(p.images, '[]'::jsonb)) > 1) DESC, COALESCE(p.original_price - p.price, 0) DESC, p.rating DESC, p.click_count DESC
         ) AS rn
  FROM product p
  WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL
  LIMIT 12
) ranked ON TRUE
WHERE dc.section_type = 'FEATURED_DEALS'
ON CONFLICT DO NOTHING;

-- 3. UNDER_100K (Dưới 100.000đ tinh tế)
INSERT INTO discovery_collection_item (collection_id, product_id, sort_order)
SELECT dc.id, ranked.id, ranked.rn
FROM discovery_collection dc
JOIN (
  SELECT p.id,
         ROW_NUMBER() OVER (
           ORDER BY (jsonb_array_length(COALESCE(p.images, '[]'::jsonb)) > 1) DESC, p.rating DESC, p.review_count DESC, p.price ASC
         ) AS rn
  FROM product p
  WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL AND p.price <= 100000
  LIMIT 12
) ranked ON TRUE
WHERE dc.section_type = 'UNDER_100K'
ON CONFLICT DO NOTHING;

-- 4. UNDER_500K (Gợi ý dưới 500.000đ)
INSERT INTO discovery_collection_item (collection_id, product_id, sort_order)
SELECT dc.id, ranked.id, ranked.rn
FROM discovery_collection dc
JOIN (
  SELECT p.id,
         ROW_NUMBER() OVER (
           ORDER BY (jsonb_array_length(COALESCE(p.images, '[]'::jsonb)) > 1) DESC, p.rating DESC, p.review_count DESC, p.click_count DESC
         ) AS rn
  FROM product p
  WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL AND p.price > 100000 AND p.price <= 500000
  LIMIT 12
) ranked ON TRUE
WHERE dc.section_type = 'UNDER_500K'
ON CONFLICT DO NOTHING;

-- 5. TRENDING (Xu hướng đa sàn nổi bật)
INSERT INTO discovery_collection_item (collection_id, product_id, sort_order)
SELECT dc.id, ranked.id, ranked.rn
FROM discovery_collection dc
JOIN (
  SELECT id, ROW_NUMBER() OVER (ORDER BY bucket_rank ASC, merchant_order ASC) AS rn
  FROM (
    SELECT p.id,
           ROW_NUMBER() OVER (
             PARTITION BY p.merchant_source
             ORDER BY (jsonb_array_length(COALESCE(p.images, '[]'::jsonb)) > 1) DESC, p.click_count DESC, p.review_count DESC, p.rating DESC
           ) AS bucket_rank,
           CASE p.merchant_source WHEN 'WEBSITE' THEN 1 WHEN 'TIKTOK' THEN 2 WHEN 'LAZADA' THEN 3 WHEN 'SHOPEE' THEN 4 WHEN 'TIKI' THEN 5 ELSE 6 END AS merchant_order
    FROM product p
    WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL
  ) per_merchant
  WHERE bucket_rank <= 6
  LIMIT 12
) ranked ON TRUE
WHERE dc.section_type = 'TRENDING'
ON CONFLICT DO NOTHING;

SELECT setval(pg_get_serial_sequence('tag', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM tag), 1), 1));
SELECT setval(pg_get_serial_sequence('gift_meaning', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM gift_meaning), 1), 1));
SELECT setval(pg_get_serial_sequence('product', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM product), 1), 1));
SELECT setval(pg_get_serial_sequence('discovery_collection', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM discovery_collection), 1), 1));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gm_dev') THEN
    GRANT USAGE ON SCHEMA public TO gm_dev;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO gm_dev;
    GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO gm_dev;
  END IF;
END $$;

COMMIT;

-- =============================================================================
-- 2. USER_DB — Đồng bộ schema Wishlist (PR #37) & dọn Wishlist trỏ vào link giả GM-TEA-101
-- =============================================================================
\connect user_db

-- Cập nhật riêng để không giữ khóa bảng user trong lúc dọn wishlist.
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS reset_otp_digest VARCHAR(64),
  ADD COLUMN IF NOT EXISTS reset_otp_expires_at TIMESTAMPTZ;

BEGIN;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner
    WHERE c.relname = 'wishlist_item' AND r.rolname = current_user
  ) THEN
    ALTER TABLE wishlist_item DROP CONSTRAINT IF EXISTS uq_wishlist_user_product_recipient;
    DELETE FROM wishlist_item AS newer
    USING wishlist_item AS older
    WHERE newer.user_id = older.user_id
      AND newer.product_id = older.product_id
      AND newer.id > older.id;
    ALTER TABLE wishlist_item DROP COLUMN IF EXISTS recipient_id;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'uq_wishlist_item_user_product'
    ) THEN
      ALTER TABLE wishlist_item
        ADD CONSTRAINT uq_wishlist_item_user_product UNIQUE (user_id, product_id);
    END IF;
  END IF;
END $$;

DELETE FROM wishlist_item
WHERE affiliate_url_snapshot LIKE '%giftmatch-%'
   OR product_name_snapshot = 'Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo Thượng Hạng'
   OR (product_id IN (574, 581, 583, 606, 620, 675, 704, 706) AND affiliate_url_snapshot LIKE '%lazada.vn%');

SELECT setval(pg_get_serial_sequence('"user"', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM "user"), 1), 1));
SELECT setval(pg_get_serial_sequence('recipient', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM recipient), 1), 1));
SELECT setval(pg_get_serial_sequence('wishlist_item', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM wishlist_item), 1), 1));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gm_dev') THEN
    GRANT USAGE ON SCHEMA public TO gm_dev;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO gm_dev;
    GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO gm_dev;
  END IF;
END $$;

COMMIT;

-- =============================================================================
-- 3. BILLING_DB — Ngân hàng VietQR thật 100% + Đối soát Coin Ledger khớp Ví
-- =============================================================================
\connect billing_db
BEGIN;

-- BEGIN_VIETQR_BANKS
-- 77 ngân hàng Việt Nam thật từ https://api.vietqr.io/v2/banks (2026-12-09T09:49:29.664Z)
DO $$
BEGIN
  IF to_regclass('public.supported_bank') IS NOT NULL THEN
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970436', 'VCB', 'Ngân hàng TMCP Ngoại Thương Việt Nam', 'Vietcombank', 'https://cdn.vietqr.io/img/VCB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 10) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970422', 'MB', 'Ngân hàng TMCP Quân đội', 'MBBank', 'https://cdn.vietqr.io/img/MB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 20) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970407', 'TCB', 'Ngân hàng TMCP Kỹ thương Việt Nam', 'Techcombank', 'https://cdn.vietqr.io/img/TCB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 30) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970418', 'BIDV', 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam', 'BIDV', 'https://cdn.vietqr.io/img/BIDV.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 40) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970415', 'ICB', 'Ngân hàng TMCP Công thương Việt Nam', 'VietinBank', 'https://cdn.vietqr.io/img/ICB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 50) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970416', 'ACB', 'Ngân hàng TMCP Á Châu', 'ACB', 'https://cdn.vietqr.io/img/ACB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 60) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970432', 'VPB', 'Ngân hàng TMCP Việt Nam Thịnh Vượng', 'VPBank', 'https://cdn.vietqr.io/img/VPB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 70) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970423', 'TPB', 'Ngân hàng TMCP Tiên Phong', 'TPBank', 'https://cdn.vietqr.io/img/TPB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 80) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970403', 'STB', 'Ngân hàng TMCP Sài Gòn Tài Lộc', 'Sacombank', 'https://cdn.vietqr.io/img/SACOMBANK.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 90) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970441', 'VIB', 'Ngân hàng TMCP Quốc tế Việt Nam', 'VIB', 'https://cdn.vietqr.io/img/VIB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 100) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970443', 'SHB', 'Ngân hàng TMCP Sài Gòn - Hà Nội', 'SHB', 'https://cdn.vietqr.io/img/SHB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 110) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970437', 'HDB', 'Ngân hàng TMCP Phát triển Thành phố Hồ Chí Minh', 'HDBank', 'https://cdn.vietqr.io/img/HDB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 120) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970448', 'OCB', 'Ngân hàng TMCP Phương Đông', 'OCB', 'https://cdn.vietqr.io/img/OCB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 130) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970426', 'MSB', 'Ngân hàng TMCP Hàng Hải', 'MSB', 'https://cdn.vietqr.io/img/MSB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 140) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970431', 'EIB', 'Ngân hàng TMCP Xuất Nhập khẩu Việt Nam', 'Eximbank', 'https://cdn.vietqr.io/img/EIB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 150) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970449', 'LPB', 'Ngân hàng TMCP Lộc Phát Việt Nam', 'LPBank', 'https://cdn.vietqr.io/img/LPBANK.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 160) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970429', 'SCB', 'Ngân hàng TMCP Sài Gòn', 'SCB', 'https://cdn.vietqr.io/img/SCB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 170) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970405', 'VBA', 'Ngân hàng Nông nghiệp và Phát triển Nông thôn Việt Nam', 'Agribank', 'https://cdn.vietqr.io/img/VBA.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 180) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970425', 'ABB', 'Ngân hàng TMCP An Bình', 'ABBANK', 'https://cdn.vietqr.io/img/ABB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970409', 'BAB', 'Ngân hàng TMCP Bắc Á', 'BacABank', 'https://cdn.vietqr.io/img/BAB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('971022', 'BAOKIM', 'Công ty Cổ phần Thương mại Điện tử Bảo Kim', 'BaoKim', 'https://cdn.vietqr.io/img/BAOKIM.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('555666', 'BIDC', 'Ngân hàng Đầu Tư Và Phát Triển Campuchia - Chi nhánh Hà Nội', 'BIDC', 'https://cdn.vietqr.io/img/BIDC.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('963666', 'BNP HCM', 'Ngân hàng BNP Paribas – Chi nhánh Thành phố Hồ Chí Minh', 'BNP HCM', 'https://cdn.vietqr.io/img/BNP.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('963668', 'BNP HN', 'Ngân hàng BNP Paribas – Chi nhánh Hà Nội', 'BNP HN', 'https://cdn.vietqr.io/img/BNP.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('963688', 'BOCHK', 'Ngân hàng Bank of China (Hong Kong) Limited – Chi nhánh Hồ Chí Minh', 'BOCHK', 'https://cdn.vietqr.io/img/BOCHK.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970465', 'BSP', 'Ngân hàng SinoPac - Chi nhánh Thành phố Hồ Chí Minh', 'BSP', 'https://cdn.vietqr.io/img/BSP.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970438', 'BVB', 'Ngân hàng TMCP Bảo Việt', 'BaoVietBank', 'https://cdn.vietqr.io/img/BVB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('546034', 'CAKE', 'TMCP Việt Nam Thịnh Vượng - Ngân hàng số CAKE by VPBank', 'CAKE', 'https://cdn.vietqr.io/img/CAKE.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970444', 'CBB', 'Ngân hàng Thương mại trách nhiệm hữu hạn một thành viên Ngoại thương Công nghệ số (Vietcombank Neo Limited)', 'CBBank', 'https://cdn.vietqr.io/img/VCBNeo.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('422589', 'CIMB', 'Ngân hàng TNHH MTV CIMB Việt Nam', 'CIMB', 'https://cdn.vietqr.io/img/CIMB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('533948', 'CITIBANK', 'Ngân hàng Citibank, N.A. - Chi nhánh Hà Nội', 'Citibank', 'https://cdn.vietqr.io/img/CITIBANK.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970446', 'COOPBANK', 'Ngân hàng Hợp tác xã Việt Nam', 'COOPBANK', 'https://cdn.vietqr.io/img/COOPBANK.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('168999', 'CUBHCM', 'Ngân hàng Cathay United Bank – Chi nhánh Hồ Chí Minh', 'CUBHCM', 'https://cdn.vietqr.io/img/CUB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('796500', 'DBS', 'DBS Bank Ltd - Chi nhánh Thành phố Hồ Chí Minh', 'DBSBank', 'https://cdn.vietqr.io/img/DBS.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('963686', 'ESUN', 'Ngân hàng Thương mại TNHH E.SUN – Chi nhánh Đồng Nai (ESUNBANK)', 'ESUN', 'https://cdn.vietqr.io/img/ESUN.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970408', 'GPB', 'Ngân hàng Thương mại TNHH MTV Dầu Khí Toàn Cầu', 'GPBank', 'https://cdn.vietqr.io/img/GPB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970442', 'HLBVN', 'Ngân hàng TNHH MTV Hong Leong Việt Nam', 'HongLeong', 'https://cdn.vietqr.io/img/HLBVN.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('458761', 'HSBC', 'Ngân hàng TNHH MTV HSBC (Việt Nam)', 'HSBC', 'https://cdn.vietqr.io/img/HSBC.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970456', 'IBK - HCM', 'Ngân hàng Công nghiệp Hàn Quốc - Chi nhánh TP. Hồ Chí Minh', 'IBKHCM', 'https://cdn.vietqr.io/img/IBK.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970455', 'IBK - HN', 'Ngân hàng Công nghiệp Hàn Quốc - Chi nhánh Hà Nội', 'IBKHN', 'https://cdn.vietqr.io/img/IBK.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('963669', 'ICBC', 'Ngân hàng Công thương Trung Quốc – Chi nhánh thành phố Hà Nội', 'ICBC', 'https://cdn.vietqr.io/img/ICBC.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970434', 'IVB', 'Ngân hàng TNHH Indovina', 'IndovinaBank', 'https://cdn.vietqr.io/img/IVB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('668888', 'KBANK', 'Ngân hàng Đại chúng TNHH Kasikornbank', 'KBank', 'https://cdn.vietqr.io/img/KBank.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970463', 'KBHCM', 'Ngân hàng Kookmin - Chi nhánh Thành phố Hồ Chí Minh', 'KookminHCM', 'https://cdn.vietqr.io/img/KB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970462', 'KBHN', 'Ngân hàng Kookmin - Chi nhánh Hà Nội', 'KookminHN', 'https://cdn.vietqr.io/img/KB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970466', 'KEBHANAHCM', 'Ngân hàng KEB Hana – Chi nhánh Thành phố Hồ Chí Minh', 'KEBHanaHCM', 'https://cdn.vietqr.io/img/KEBHANAHCM.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970467', 'KEBHANAHN', 'Ngân hàng KEB Hana – Chi nhánh Hà Nội', 'KEBHANAHN', 'https://cdn.vietqr.io/img/KEBHANAHN.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970452', 'KLB', 'Ngân hàng TMCP Kiên Long', 'KienLongBank', 'https://cdn.vietqr.io/img/KLB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('977777', 'MAFC', 'Công ty Tài chính TNHH MTV Mirae Asset (Việt Nam)', 'MAFC', 'https://cdn.vietqr.io/img/MAFC.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970414', 'MBV', 'Ngân hàng TNHH MTV Việt Nam Hiện Đại', 'MBV', 'https://cdn.vietqr.io/img/MBV.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('971025', 'MOMO', 'CTCP Dịch Vụ Di Động Trực Tuyến', 'MoMo', 'https://cdn.vietqr.io/img/momo.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('971032', 'MVAS', 'Trung tâm Dịch vụ số Mobifone – Chi nhánh Tổng Công ty viễn thông Mobifone', 'MVAS', 'https://cdn.vietqr.io/img/MVAS.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970428', 'NAB', 'Ngân hàng TMCP Nam Á', 'NamABank', 'https://cdn.vietqr.io/img/NAB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970419', 'NCB', 'Ngân hàng TMCP Quốc Dân', 'NCB', 'https://cdn.vietqr.io/img/NCB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('801011', 'NHB HN', 'Ngân hàng Nonghyup - Chi nhánh Hà Nội', 'Nonghyup', 'https://cdn.vietqr.io/img/NHB%20HN.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970439', 'PBVN', 'Ngân hàng TNHH MTV Public Việt Nam', 'PublicBank', 'https://cdn.vietqr.io/img/PBVN.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970430', 'PGB', 'Ngân hàng TMCP Thịnh vượng và Phát triển', 'PGBank', 'https://cdn.vietqr.io/img/PGB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970412', 'PVCB', 'Ngân hàng TMCP Đại Chúng Việt Nam', 'PVcomBank', 'https://cdn.vietqr.io/img/PVCB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('971133', 'PVDB', 'Ngân hàng số PVcomBank', 'PVcomBank Pay', 'https://cdn.vietqr.io/img/PVCB%20Pay.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970410', 'SCVN', 'Ngân hàng TNHH MTV Standard Chartered Bank Việt Nam', 'StandardChartered', 'https://cdn.vietqr.io/img/SCVN.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970440', 'SEAB', 'Ngân hàng TMCP Đông Nam Á', 'SeABank', 'https://cdn.vietqr.io/img/SEAB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970400', 'SGICB', 'Ngân hàng TMCP Sài Gòn Công Thương', 'SaigonBank', 'https://cdn.vietqr.io/img/SGICB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970424', 'SHBVN', 'Ngân hàng TNHH MTV Shinhan Việt Nam', 'ShinhanBank', 'https://cdn.vietqr.io/img/SHBVN.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('963388', 'TIMO', 'Ngân hàng số Timo by Ban Viet Bank (Timo by Ban Viet Bank)', 'Timo', 'https://cdn.vietqr.io/img/TIMO.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('963326', 'TNEX', 'TNEX by MSB', 'TNEX', 'https://cdn.vietqr.io/img/TNEX.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('546035', 'UBANK', 'TMCP Việt Nam Thịnh Vượng - Ngân hàng số Ubank by VPBank', 'Ubank', 'https://cdn.vietqr.io/img/Ubank.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970458', 'UOB', 'Ngân hàng United Overseas - Chi nhánh TP. Hồ Chí Minh', 'UnitedOverseas', 'https://cdn.vietqr.io/img/UOB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970427', 'VAB', 'Ngân hàng TMCP Việt Á', 'VietABank', 'https://cdn.vietqr.io/img/VAB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('999888', 'VBSP', 'Ngân hàng Chính sách Xã hội', 'VBSP', 'https://cdn.vietqr.io/img/VBSP.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970454', 'VCCB', 'Ngân hàng TMCP Bản Việt', 'VietCapitalBank', 'https://cdn.vietqr.io/img/VCCB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970433', 'VIETBANK', 'Ngân hàng TMCP Việt Nam Thương Tín', 'VietBank', 'https://cdn.vietqr.io/img/VIETBANK.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970406', 'VIKKI', 'Ngân hàng TNHH Một thành viên số Vikki', 'Vikki', 'https://cdn.vietqr.io/img/DOB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('971011', 'VNPTMONEY', 'Trung tâm dịch vụ tài chính số VNPT- Chi nhánh Tổng công ty truyền thông (VNPT Fintech)', 'VNPTMoney', 'https://cdn.vietqr.io/img/VNPTMONEY.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970421', 'VRB', 'Ngân hàng Liên doanh Việt - Nga', 'VRB', 'https://cdn.vietqr.io/img/VRB.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('971005', 'VTLMONEY', 'Tổng Công ty Dịch vụ số Viettel - Chi nhánh tập đoàn công nghiệp viễn thông Quân Đội', 'ViettelMoney', 'https://cdn.vietqr.io/img/VTLMONEY.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('970457', 'WVN', 'Ngân hàng TNHH MTV Woori Việt Nam', 'Woori', 'https://cdn.vietqr.io/img/WVN.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) VALUES ('971101', 'ZALOPAY', 'Ví điện tử ZaloPay', 'ZaloPay', 'https://cdn.vietqr.io/img/ZALOPAY.png', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, 500) ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();
  END IF;
END $$;
-- END_VIETQR_BANKS

-- Đối soát số dư mở đầu cho các ví mẫu chưa có dòng coin_ledger tương ứng
INSERT INTO coin_ledger (user_id, amount, balance_after, reason_code, ref_type, ref_id, idempotency_key, description)
SELECT w.user_id,
       w.coin_balance,
       w.coin_balance,
       'WELCOME_BONUS',
       'SYSTEM_SEED',
       'seed-user-' || w.user_id::text,
       'seed-opening-balance-user-' || w.user_id::text,
       'Thưởng chào mừng thành viên GiftMatch'
FROM user_wallet w
WHERE w.coin_balance > 0
  AND NOT EXISTS (
    SELECT 1 FROM coin_ledger cl WHERE cl.user_id = w.user_id
  )
ON CONFLICT (idempotency_key) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gm_dev') THEN
    GRANT USAGE ON SCHEMA public TO gm_dev;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO gm_dev;
    GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO gm_dev;
  END IF;
END $$;

COMMIT;

-- =============================================================================
-- 4. REMINDER_DB — Chuẩn hóa đầy đủ bảng & cột lưu bền vững cho SVC-4
-- =============================================================================
\connect reminder_db
BEGIN;

ALTER TABLE notification_log
  ADD COLUMN IF NOT EXISTS target_email VARCHAR(150),
  ADD COLUMN IF NOT EXISTS campaign VARCHAR(30),
  ADD COLUMN IF NOT EXISTS holiday_key VARCHAR(40),
  ADD COLUMN IF NOT EXISTS category VARCHAR(30) NOT NULL DEFAULT 'REMINDER',
  ADD COLUMN IF NOT EXISTS action_url VARCHAR(300),
  ADD COLUMN IF NOT EXISTS action_label VARCHAR(60) DEFAULT 'Xem ngay',
  ADD COLUMN IF NOT EXISTS icon_type VARCHAR(40) NOT NULL DEFAULT 'GIGI_REMINDER',
  ADD COLUMN IF NOT EXISTS is_mandatory BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS retry_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error TEXT,
  ADD COLUMN IF NOT EXISTS fallback_reason VARCHAR(255);

CREATE INDEX IF NOT EXISTS idx_notification_user_id ON notification_log(user_id);
CREATE INDEX IF NOT EXISTS idx_notification_campaign ON notification_log(campaign);

CREATE TABLE IF NOT EXISTS user_notification_setting (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL UNIQUE,
  account_security BOOLEAN NOT NULL DEFAULT true,
  critical_transactions BOOLEAN NOT NULL DEFAULT true,
  remind_event_7_days BOOLEAN NOT NULL DEFAULT true,
  remind_event_3_days BOOLEAN NOT NULL DEFAULT true,
  remind_event_1_day BOOLEAN NOT NULL DEFAULT true,
  remind_event_same_day BOOLEAN NOT NULL DEFAULT true,
  gift_recommendations BOOLEAN NOT NULL DEFAULT true,
  price_drop_alerts BOOLEAN NOT NULL DEFAULT true,
  promotions_and_vouchers BOOLEAN NOT NULL DEFAULT false,
  daily_checkin_reminder BOOLEAN NOT NULL DEFAULT true,
  daily_checkin_remind_time VARCHAR(5) NOT NULL DEFAULT '21:00',
  lucky_spin_reminder BOOLEAN NOT NULL DEFAULT true,
  remind_special_holidays BOOLEAN NOT NULL DEFAULT true,
  special_holiday_remind_time VARCHAR(5) NOT NULL DEFAULT '08:00',
  special_holiday_days_before SMALLINT NOT NULL DEFAULT 3,
  channel_web_push BOOLEAN NOT NULL DEFAULT true,
  channel_email BOOLEAN NOT NULL DEFAULT true,
  channel_in_app BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gm_dev') THEN
    GRANT USAGE ON SCHEMA public TO gm_dev;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO gm_dev;
    GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO gm_dev;
  END IF;
END $$;

COMMIT;

-- =============================================================================
-- 5. MATCHING_DB — Đồng bộ quyền đọc/ghi cho tài khoản phát triển gm_dev (nếu tồn tại)
-- =============================================================================
\connect matching_db
BEGIN;

ALTER TABLE matching_session
  ADD COLUMN IF NOT EXISTS recipient_name VARCHAR(120),
  ADD COLUMN IF NOT EXISTS notes TEXT;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gm_dev') THEN
    GRANT USAGE ON SCHEMA public TO gm_dev;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO gm_dev;
    GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO gm_dev;
  END IF;
END $$;

COMMIT;
