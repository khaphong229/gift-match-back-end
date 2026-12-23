-- =============================================================================
-- GIFTMATCH MVP — KHỞI TẠO 5 DATABASES ĐỘC LẬP (DATABASE-PER-SERVICE)
-- Tổng cộng: 34 bảng (30 bảng thực thể chính + 4 bảng nối N-N) kèm dữ liệu mẫu
-- Chạy tự động khi khởi tạo container postgres hoặc chạy lại bất cứ lúc nào:
-- docker exec -i giftmatch-postgres psql -U postgres < docker/postgres/init-multi-db.sql
-- =============================================================================

SELECT 'CREATE DATABASE user_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'user_db')\gexec
SELECT 'CREATE DATABASE catalog_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'catalog_db')\gexec
SELECT 'CREATE DATABASE matching_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'matching_db')\gexec
SELECT 'CREATE DATABASE reminder_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'reminder_db')\gexec
SELECT 'CREATE DATABASE billing_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'billing_db')\gexec

-- =============================================================================
-- 1. DATABASE: user_db — SVC-1: USER & CRM SERVICE (Phụ trách: Tú — 11 bảng)
-- =============================================================================
\connect user_db
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS "role" (
  id INT PRIMARY KEY,
  name VARCHAR(50) NOT NULL
);

CREATE TABLE IF NOT EXISTS "status" (
  id INT PRIMARY KEY,
  name VARCHAR(50) NOT NULL
);

CREATE TABLE IF NOT EXISTS "file" (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  path VARCHAR(500) NOT NULL
);

CREATE TABLE IF NOT EXISTS "user" (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) UNIQUE,
  password VARCHAR(255),
  provider VARCHAR(30) NOT NULL DEFAULT 'email',
  social_id VARCHAR(255),
  first_name VARCHAR(100),
  last_name VARCHAR(100),
  full_name VARCHAR(200),
  photo_id UUID UNIQUE REFERENCES "file"(id),
  role_id INT REFERENCES "role"(id),
  status_id INT REFERENCES "status"(id),
  phone VARCHAR(20),
  birth_date DATE,
  gender VARCHAR(20),
  is_onboarded BOOLEAN NOT NULL DEFAULT false,
  subscription_tier VARCHAR(30) NOT NULL DEFAULT 'FREE',
  max_recipients_quota INT NOT NULL DEFAULT 3,
  otp_code VARCHAR(10),
  otp_expires_at TIMESTAMPTZ,
  referred_by_code VARCHAR(32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS full_name VARCHAR(200);
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS referred_by_code VARCHAR(32);
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS reset_otp_digest VARCHAR(64),
  ADD COLUMN IF NOT EXISTS reset_otp_expires_at TIMESTAMPTZ;
-- Bộ đếm chống spam OTP / mail đặt lại mật khẩu đã chuyển sang bảng auth_rate_limit:
-- dọn các cột cũ nếu DB từng chạy bản trước.
ALTER TABLE "user"
  DROP COLUMN IF EXISTS otp_failed_attempts,
  DROP COLUMN IF EXISTS otp_locked_until,
  DROP COLUMN IF EXISTS otp_resend_count,
  DROP COLUMN IF EXISTS otp_resend_window_started_at,
  DROP COLUMN IF EXISTS otp_last_sent_at,
  DROP COLUMN IF EXISTS password_reset_request_count,
  DROP COLUMN IF EXISTS password_reset_window_started_at,
  DROP COLUMN IF EXISTS password_reset_last_sent_at;
CREATE INDEX IF NOT EXISTS idx_user_full_name ON "user"(full_name);

-- Bộ đếm chống spam / brute-force cho thao tác xác thực, mỗi dòng là một cặp (thao tác, đối tượng)
CREATE TABLE IF NOT EXISTS auth_rate_limit (
  action VARCHAR(40) NOT NULL,
  subject_key VARCHAR(255) NOT NULL,
  count INT NOT NULL DEFAULT 0,
  window_started_at TIMESTAMPTZ,
  last_attempt_at TIMESTAMPTZ,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "PK_auth_rate_limit" PRIMARY KEY (action, subject_key)
);

CREATE TABLE IF NOT EXISTS "session" (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  hash VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS recipient (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  relationship VARCHAR(50) NOT NULL,
  gender VARCHAR(20),
  age_group VARCHAR(30),
  birth_date DATE,
  is_lunar_birth_date BOOLEAN NOT NULL DEFAULT false,
  favorite_brands TEXT[] DEFAULT '{}',
  sizes JSONB DEFAULT '{}'::jsonb,
  budget_min NUMERIC(12,0),
  budget_max NUMERIC(12,0),
  avoid_notes TEXT,
  personal_notes TEXT,
  completeness_score SMALLINT NOT NULL DEFAULT 20,
  is_completion_rewarded BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_recipient_user_id ON recipient(user_id);

CREATE TABLE IF NOT EXISTS recipient_tag (
  recipient_id INT NOT NULL REFERENCES recipient(id) ON DELETE CASCADE,
  tag_slug VARCHAR(120) NOT NULL,
  tag_label VARCHAR(100) NOT NULL,
  preference_type VARCHAR(20) NOT NULL CHECK (preference_type IN ('INTEREST', 'AVOID')),
  PRIMARY KEY (recipient_id, tag_slug, preference_type)
);

-- Quà theo người nhận: SAVED (đã lưu để tặng) -> GIFTED (đã tặng), một chiều.
CREATE TABLE IF NOT EXISTS recipient_gift (
  id SERIAL PRIMARY KEY,
  recipient_id INT NOT NULL REFERENCES recipient(id) ON DELETE CASCADE,
  status VARCHAR(10) NOT NULL DEFAULT 'SAVED',
  source VARCHAR(10) NOT NULL DEFAULT 'CATALOG',
  product_id INT NOT NULL,
  product_name_snapshot VARCHAR(200) NOT NULL,
  product_thumbnail_snapshot VARCHAR(500),
  affiliate_url_snapshot TEXT,
  merchant_source_snapshot VARCHAR(50),
  price NUMERIC(12,0) NOT NULL,
  occasion VARCHAR(50),
  matching_session_id UUID,
  match_score NUMERIC(4,1),
  match_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  gifted_date DATE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_recipient_gift_status CHECK (status IN ('SAVED', 'GIFTED')),
  CONSTRAINT chk_recipient_gift_source CHECK (source IN ('CATALOG', 'MATCHING')),
  CONSTRAINT chk_recipient_gift_gifted_date CHECK (status = 'SAVED' OR gifted_date IS NOT NULL),
  CONSTRAINT chk_recipient_gift_price CHECK (price >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_recipient_gift_saved_product ON recipient_gift(recipient_id, product_id) WHERE status = 'SAVED';
CREATE INDEX IF NOT EXISTS idx_recipient_gift_recipient_status_date ON recipient_gift(recipient_id, status, gifted_date DESC);

CREATE TABLE IF NOT EXISTS wishlist_item (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  product_id INT NOT NULL,
  product_name_snapshot VARCHAR(200) NOT NULL,
  product_thumbnail_snapshot VARCHAR(500),
  affiliate_url_snapshot TEXT,
  merchant_source_snapshot VARCHAR(50) DEFAULT 'SHOPEE',
  saved_price NUMERIC(12,0) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_wishlist_item_user_product UNIQUE (user_id, product_id)
);

CREATE TABLE IF NOT EXISTS wishlist_share (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL UNIQUE REFERENCES "user"(id) ON DELETE CASCADE,
  share_token VARCHAR(64) NOT NULL UNIQUE,
  public_title VARCHAR(150),
  view_count INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Seed dữ liệu mẫu cho user_db
INSERT INTO "role" (id, name) VALUES (1, 'Admin'), (2, 'User') ON CONFLICT (id) DO NOTHING;
INSERT INTO "status" (id, name) VALUES (1, 'Active'), (2, 'Inactive') ON CONFLICT (id) DO NOTHING;

INSERT INTO "user" (id, email, password, provider, first_name, last_name, full_name, role_id, status_id, is_onboarded, subscription_tier, max_recipients_quota)
VALUES
  (1, 'tu.user@giftmatch.vn', '$2b$10$kfdMCXhOFh560yv2jzyr.uJf0ogMJdDMrjuQ3XyWB3B7ZEP7FuD9K', 'email', 'Tú', 'Dương Văn', 'Dương Văn Tú', 2, 1, true, 'FREE', 3),
  (2, 'admin@giftmatch.vn', '$2b$10$kfdMCXhOFh560yv2jzyr.uJf0ogMJdDMrjuQ3XyWB3B7ZEP7FuD9K', 'email', 'Phong', 'Admin', 'Admin Phong', 1, 1, true, 'PRO', 100)
ON CONFLICT (id) DO UPDATE SET password = EXCLUDED.password;
SELECT setval(pg_get_serial_sequence('"user"', 'id'), GREATEST((SELECT MAX(id) FROM "user"), 2));

INSERT INTO recipient (id, user_id, name, relationship, gender, age_group, birth_date, is_lunar_birth_date, favorite_brands, sizes, budget_min, budget_max, avoid_notes, completeness_score, is_completion_rewarded)
VALUES
  (1, 1, 'Mẹ', 'MOTHER', 'FEMALE', '46_60', '1972-10-15', true, ARRAY['Bảo Lộc Silk', 'L''angfarm'], '{"shirt": "L", "shoe": "37"}'::jsonb, 300000, 1500000, 'Tránh nước hoa mùi nồng', 85, true),
  (2, 1, 'Bạn gái Linh', 'PARTNER', 'FEMALE', '18_25', '2002-05-20', false, ARRAY['Jo Malone', 'Laneige'], '{"shirt": "S", "shoe": "36", "ring": "11"}'::jsonb, 400000, 2000000, 'Không tặng đồ điện tử', 90, true)
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('recipient', 'id'), GREATEST((SELECT MAX(id) FROM recipient), 2));

INSERT INTO recipient_tag (recipient_id, tag_slug, tag_label, preference_type)
VALUES
  (1, 'tra-thao-moc', 'Trà thảo mộc', 'INTEREST'),
  (1, 'cham-soc-suc-khoe', 'Chăm sóc sức khỏe', 'INTEREST'),
  (1, 'nuoc-hoa-nong', 'Nước hoa mùi nồng', 'AVOID'),
  (2, 'nen-thom', 'Nến thơm thư giãn', 'INTEREST'),
  (2, 'my-pham', 'Mỹ phẩm chính hãng', 'INTEREST')
ON CONFLICT DO NOTHING;

INSERT INTO wishlist_item (id, user_id, product_id, product_name_snapshot, saved_price, affiliate_url_snapshot, merchant_source_snapshot)
VALUES
  (1, 1, 101, 'Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo Thượng Hạng', 650000, 'https://shopee.vn/giftmatch-tea-101', 'SHOPEE')
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('wishlist_item', 'id'), GREATEST((SELECT MAX(id) FROM wishlist_item), 1));


-- =============================================================================
-- 2. DATABASE: catalog_db — SVC-2: CATALOG & DISCOVERY SERVICE (Phụ trách: Phong — 8 bảng)
-- =============================================================================
\connect catalog_db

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
CREATE INDEX IF NOT EXISTS idx_affiliate_click_product_id ON affiliate_click(product_id);
CREATE INDEX IF NOT EXISTS idx_affiliate_click_clicked_at ON affiliate_click(clicked_at);
CREATE INDEX IF NOT EXISTS idx_affiliate_click_source_screen ON affiliate_click(source_screen);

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

-- Seed dữ liệu mẫu đầy đủ cho catalog_db (Phong — SVC-2, đủ cả 8 bảng & sản phẩm <= 100k)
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


-- =============================================================================
-- 3. DATABASE: matching_db — SVC-3: MATCHING SERVICE (Phụ trách: Minh — 3 bảng)
-- =============================================================================
\connect matching_db
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS matching_rule_config (
  id SERIAL PRIMARY KEY,
  rule_code VARCHAR(50) NOT NULL UNIQUE,
  rule_name VARCHAR(120) NOT NULL,
  tier_level SMALLINT NOT NULL DEFAULT 1,
  score_delta NUMERIC(4,2) NOT NULL,
  max_cap NUMERIC(4,2),
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matching_session (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id INT NOT NULL,
  recipient_id INT,
  recipient_name VARCHAR(120),
  notes TEXT,
  occasion_slug VARCHAR(80),
  relationship VARCHAR(50) NOT NULL,
  meaning_slugs TEXT[] DEFAULT '{}',
  budget_min NUMERIC(12,0),
  budget_max NUMERIC(12,0),
  status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
  wallet_tx_ref VARCHAR(128),
  error_reason VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_matching_session_user ON matching_session(user_id);

CREATE TABLE IF NOT EXISTS matching_recommendation (
  id SERIAL PRIMARY KEY,
  session_id UUID NOT NULL REFERENCES matching_session(id) ON DELETE CASCADE,
  product_id INT NOT NULL,
  product_name VARCHAR(200) NOT NULL,
  price NUMERIC(12,0) NOT NULL,
  thumbnail_url VARCHAR(500),
  affiliate_url TEXT,
  match_score NUMERIC(4,1) NOT NULL,
  tier_matched SMALLINT NOT NULL DEFAULT 1,
  score_breakdown JSONB DEFAULT '{}'::jsonb,
  match_reasons JSONB DEFAULT '[]'::jsonb,
  meaning_statement VARCHAR(300),
  is_saved_to_profile BOOLEAN NOT NULL DEFAULT false,
  rank_order SMALLINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_matching_rec_session_rank ON matching_recommendation(session_id, rank_order);

-- Seed dữ liệu mẫu cho matching_db
INSERT INTO matching_rule_config (rule_code, rule_name, tier_level, score_delta, max_cap) VALUES
  ('INTEREST_MATCH', 'Cộng điểm khớp Tag sở thích của người nhận (Tầng 1)', 1, 1.50, 3.00),
  ('MEANING_MATCH', 'Cộng điểm khớp thông điệp Ý nghĩa món quà (Tầng 2)', 2, 1.20, 1.20),
  ('BUDGET_FIT', 'Cộng điểm nằm trong khoảng ngân sách tối ưu (Tầng 2)', 2, 0.80, 0.80),
  ('RATING_BONUS', 'Cộng điểm sản phẩm có đánh giá >= 4.8 sao (Tầng 2)', 2, 0.50, 0.50),
  ('DUPLICATE_GIFT_PENALTY', 'Trừ điểm nếu món quà đã từng tặng trong lịch sử', 1, -2.50, -2.50)
ON CONFLICT (rule_code) DO NOTHING;


-- =============================================================================
-- 4. DATABASE: reminder_db — SVC-4: REMINDER SERVICE (Phụ trách: Hòa — 6 bảng)
-- Sinh tự động từ apps/reminder-service/src/database/reminder-schema.sql.ts
-- (reminder-service cũng tự chạy lại các lệnh này khi khởi động — idempotent).
-- Không seed ở đây: service tự ghi dữ liệu demo khi reminder_db còn trống.
-- =============================================================================
\connect reminder_db

CREATE TABLE IF NOT EXISTS recipient_event (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL,
  recipient_id INT NOT NULL,
  recipient_name_snapshot VARCHAR(100) NOT NULL,
  recipient_relationship VARCHAR(100),
  title VARCHAR(150) NOT NULL,
  event_type VARCHAR(40) NOT NULL,
  calendar_type VARCHAR(10) NOT NULL DEFAULT 'SOLAR',
  event_day SMALLINT NOT NULL,
  event_month SMALLINT NOT NULL,
  event_year SMALLINT,
  is_leap_lunar_month BOOLEAN NOT NULL DEFAULT false,
  repeat_yearly BOOLEAN NOT NULL DEFAULT true,
  next_occurrence_solar DATE NOT NULL,
  remind_days_before INT[] NOT NULL DEFAULT '{7,3,1}',
  remind_time TIME NOT NULL DEFAULT '08:00:00',
  notify_channels VARCHAR[] NOT NULL DEFAULT '{WEB_PUSH,EMAIL}',
  is_active BOOLEAN NOT NULL DEFAULT true,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE recipient_event ADD COLUMN IF NOT EXISTS recipient_relationship VARCHAR(100);
ALTER TABLE recipient_event ADD COLUMN IF NOT EXISTS user_email VARCHAR(150);
ALTER TABLE recipient_event ADD COLUMN IF NOT EXISTS schedule_changed_at TIMESTAMPTZ;
ALTER TABLE recipient_event ADD COLUMN IF NOT EXISTS gift_prepared BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE recipient_event DROP CONSTRAINT IF EXISTS uq_recipient_event_duplicate;
DROP INDEX IF EXISTS uq_recipient_event_duplicate;
CREATE UNIQUE INDEX IF NOT EXISTS uq_recipient_event_duplicate
   ON recipient_event (user_id, recipient_id, event_type, event_day, event_month, title)
   WHERE recipient_id > 0;
CREATE INDEX IF NOT EXISTS idx_event_active_next_solar ON recipient_event (is_active, next_occurrence_solar);
CREATE INDEX IF NOT EXISTS idx_event_user_id ON recipient_event (user_id);
CREATE INDEX IF NOT EXISTS idx_event_recipient_id ON recipient_event (recipient_id);
CREATE TABLE IF NOT EXISTS push_subscription (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh_key TEXT NOT NULL,
  auth_key TEXT NOT NULL,
  user_agent TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE push_subscription ADD COLUMN IF NOT EXISTS user_email VARCHAR(150);
ALTER TABLE push_subscription ADD COLUMN IF NOT EXISTS gone_at TIMESTAMPTZ;
ALTER TABLE push_subscription ALTER COLUMN user_agent TYPE TEXT;
CREATE INDEX IF NOT EXISTS idx_push_subscription_user ON push_subscription (user_id, is_active);
CREATE TABLE IF NOT EXISTS notification_log (
  id BIGSERIAL PRIMARY KEY,
  user_id INT NOT NULL,
  event_id INT REFERENCES recipient_event(id) ON DELETE SET NULL,
  occurrence_date DATE,
  days_before SMALLINT,
  channel VARCHAR(20) NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  suggested_products JSONB DEFAULT '[]'::jsonb,
  send_status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  is_read BOOLEAN NOT NULL DEFAULT false,
  sent_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE notification_log ALTER COLUMN title TYPE TEXT;
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS target_email VARCHAR(255);
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS campaign VARCHAR(30);
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS broadcast_id VARCHAR(60);
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS holiday_key VARCHAR(40);
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS category VARCHAR(20) NOT NULL DEFAULT 'REMINDER';
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS icon_type VARCHAR(30) NOT NULL DEFAULT 'GIGI_REMINDER';
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS action_url TEXT;
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS action_label VARCHAR(60);
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS is_mandatory BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS retry_count INT NOT NULL DEFAULT 0;
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS last_error TEXT;
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS fallback_reason TEXT;
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS event_title TEXT;
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS recipient_name TEXT;
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS user_note TEXT;
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS progress JSONB;
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;
ALTER TABLE notification_log ALTER COLUMN target_email TYPE VARCHAR(255);
ALTER TABLE notification_log ALTER COLUMN action_url TYPE TEXT;
ALTER TABLE notification_log ALTER COLUMN fallback_reason TYPE TEXT;
ALTER TABLE notification_log DROP CONSTRAINT IF EXISTS uq_notification_event_reminder;
CREATE INDEX IF NOT EXISTS idx_notification_user_channel ON notification_log (user_id, channel);
CREATE INDEX IF NOT EXISTS idx_notification_event_status ON notification_log (event_id, send_status);
CREATE INDEX IF NOT EXISTS idx_notification_campaign_date ON notification_log (campaign, occurrence_date);
CREATE TABLE IF NOT EXISTS user_notification_setting (
  user_id INT PRIMARY KEY,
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
  checkin_changed_at TIMESTAMPTZ,
  holiday_changed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE user_notification_setting ADD COLUMN IF NOT EXISTS checkin_changed_at TIMESTAMPTZ;
ALTER TABLE user_notification_setting ADD COLUMN IF NOT EXISTS holiday_changed_at TIMESTAMPTZ;
ALTER TABLE user_notification_setting ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE TABLE IF NOT EXISTS admin_broadcast (
  id VARCHAR(60) PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  remind_date DATE NOT NULL,
  remind_time VARCHAR(5) NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS notification_delivery_key (
  delivery_key TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);


-- =============================================================================
-- 5. DATABASE: billing_db — SVC-5: BILLING & COIN SERVICE (Phụ trách: Phúc — 9 bảng)
-- =============================================================================
\connect billing_db
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS subscription_plan (
  id SERIAL PRIMARY KEY,
  code VARCHAR(50) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  description TEXT,
  price NUMERIC(12,0) NOT NULL,
  billing_cycle_days INT NOT NULL,
  features JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_subscription (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL,
  plan_id INT NOT NULL REFERENCES subscription_plan(id),
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  started_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  auto_renew BOOLEAN NOT NULL DEFAULT true,
  next_billing_at TIMESTAMPTZ,
  preferred_provider VARCHAR(30) NOT NULL DEFAULT 'SEPAY',
  renewal_metadata JSONB DEFAULT '{}'::jsonb,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payment_transaction (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id INT NOT NULL,
  subscription_id INT REFERENCES user_subscription(id) ON DELETE SET NULL,
  plan_id INT NOT NULL REFERENCES subscription_plan(id),
  order_code VARCHAR(64) NOT NULL UNIQUE,
  transaction_type VARCHAR(20) NOT NULL DEFAULT 'INITIAL',
  amount NUMERIC(12,0) NOT NULL,
  amount_paid NUMERIC(12,0) NOT NULL DEFAULT 0,
  provider VARCHAR(30) NOT NULL,
  provider_tx_id VARCHAR(128) UNIQUE,
  payment_data JSONB DEFAULT '{}'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  paid_at TIMESTAMPTZ,
  raw_webhook_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_wallet (
  user_id INT PRIMARY KEY,
  coin_balance INT NOT NULL DEFAULT 0 CHECK (coin_balance >= 0),
  current_streak INT NOT NULL DEFAULT 0,
  last_checkin_date DATE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS coin_ledger (
  id BIGSERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES user_wallet(user_id) ON DELETE CASCADE,
  amount INT NOT NULL CHECK (amount <> 0),
  balance_after INT NOT NULL CHECK (balance_after >= 0),
  reason_code VARCHAR(40) NOT NULL,
  ref_type VARCHAR(40),
  ref_id VARCHAR(64),
  idempotency_key VARCHAR(128) NOT NULL UNIQUE,
  description VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS daily_checkin (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES user_wallet(user_id) ON DELETE CASCADE,
  checkin_date DATE NOT NULL,
  streak_day SMALLINT NOT NULL,
  coins_earned INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_daily_checkin_user_date UNIQUE (user_id, checkin_date)
);

CREATE TABLE IF NOT EXISTS product_view_session (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id INT NOT NULL REFERENCES user_wallet(user_id) ON DELETE CASCADE,
  product_id INT NOT NULL,
  view_date DATE NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  is_rewarded BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS lucky_spin_reward (
  id SERIAL PRIMARY KEY,
  label VARCHAR(100) NOT NULL,
  reward_type VARCHAR(20) NOT NULL DEFAULT 'COIN',
  coin_amount INT NOT NULL DEFAULT 0,
  probability_weight NUMERIC(5,2) NOT NULL,
  sort_order SMALLINT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lucky_spin_log (
  id BIGSERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES user_wallet(user_id) ON DELETE CASCADE,
  reward_id INT NOT NULL REFERENCES lucky_spin_reward(id),
  spin_date DATE NOT NULL,
  coins_won INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Seed dữ liệu mẫu cho billing_db
INSERT INTO subscription_plan (id, code, name, description, price, billing_cycle_days, features) VALUES
  (1, 'FREE', 'Gói Miễn Phí', 'Tối đa 3 hồ sơ người nhận quà', 0, 30, '{"max_recipients": 3, "daily_free_spins": 1, "bonus_coins": 0}'::jsonb),
  (2, 'PLUS_MONTHLY', 'Gói GiftMatch Plus (Tháng)', 'Mở khóa 50 hồ sơ người nhận & tặng 200 Coin', 49000, 30, '{"max_recipients": 50, "daily_free_spins": 3, "bonus_coins": 200}'::jsonb),
  (3, 'PRO_YEARLY', 'Gói GiftMatch VIP Pro (Năm)', 'Mở khóa 100 hồ sơ người nhận & tặng 1000 Coin', 399000, 365, '{"max_recipients": 100, "daily_free_spins": 5, "bonus_coins": 1000}'::jsonb)
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('subscription_plan', 'id'), GREATEST((SELECT MAX(id) FROM subscription_plan), 3));

INSERT INTO user_wallet (user_id, coin_balance, current_streak) VALUES
  (1, 120, 2),
  (2, 500, 5)
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO lucky_spin_reward (id, label, reward_type, coin_amount, probability_weight, sort_order) VALUES
  (1, '+10 Gift Coin', 'COIN', 10, 45.00, 1),
  (2, '+20 Gift Coin', 'COIN', 20, 25.00, 2),
  (3, '+50 Gift Coin', 'COIN', 50, 10.00, 3),
  (4, 'Chúc bạn may mắn lần sau', 'EMPTY', 0, 20.00, 4)
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('lucky_spin_reward', 'id'), GREATEST((SELECT MAX(id) FROM lucky_spin_reward), 4));
