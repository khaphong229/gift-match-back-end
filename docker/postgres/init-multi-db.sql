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
  ADD COLUMN IF NOT EXISTS otp_failed_attempts INT NOT NULL DEFAULT 0;
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS otp_locked_until TIMESTAMPTZ;
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS password_reset_request_count INT NOT NULL DEFAULT 0;
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS password_reset_window_started_at TIMESTAMPTZ;
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS password_reset_last_sent_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_user_full_name ON "user"(full_name);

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

CREATE TABLE IF NOT EXISTS recipient_gift_history (
  id SERIAL PRIMARY KEY,
  recipient_id INT NOT NULL REFERENCES recipient(id) ON DELETE CASCADE,
  product_id INT,
  gift_name VARCHAR(200) NOT NULL,
  occasion VARCHAR(50),
  gifted_date DATE,
  price NUMERIC(12,0),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gift_history_recipient_product ON recipient_gift_history(recipient_id, product_id);

CREATE TABLE IF NOT EXISTS recipient_saved_product (
  id SERIAL PRIMARY KEY,
  recipient_id INT NOT NULL REFERENCES recipient(id) ON DELETE CASCADE,
  product_id INT NOT NULL,
  matching_session_id UUID,
  product_name_snapshot VARCHAR(200) NOT NULL,
  price_snapshot NUMERIC(12,0) NOT NULL,
  match_score NUMERIC(4,1),
  match_reasons JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_recipient_saved_product UNIQUE (recipient_id, product_id)
);

CREATE TABLE IF NOT EXISTS wishlist_item (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  recipient_id INT REFERENCES recipient(id) ON DELETE SET NULL,
  product_id INT NOT NULL,
  product_name_snapshot VARCHAR(200) NOT NULL,
  product_thumbnail_snapshot VARCHAR(500),
  affiliate_url_snapshot TEXT,
  merchant_source_snapshot VARCHAR(50) DEFAULT 'SHOPEE',
  saved_price NUMERIC(12,0) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_wishlist_user_product_recipient UNIQUE (user_id, product_id, recipient_id)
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

INSERT INTO wishlist_item (id, user_id, recipient_id, product_id, product_name_snapshot, saved_price, affiliate_url_snapshot, merchant_source_snapshot)
VALUES
  (1, 1, 1, 101, 'Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo Thượng Hạng', 650000, 'https://shopee.vn/giftmatch-tea-101', 'SHOPEE')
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

-- Seed dữ liệu mẫu cho catalog_db
INSERT INTO tag (id, name, slug, category) VALUES
  (1, 'Trà thảo mộc', 'tra-thao-moc', 'INTEREST'),
  (2, 'Chăm sóc sức khỏe', 'cham-soc-suc-khoe', 'INTEREST'),
  (3, 'Khăn lụa', 'khan-lua', 'INTEREST'),
  (4, 'Nến thơm', 'nen-thom', 'INTEREST'),
  (5, 'Mỹ phẩm', 'my-pham', 'INTEREST'),
  (6, 'Sinh nhật', 'sinh-nhat', 'OCCASION')
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('tag', 'id'), GREATEST((SELECT MAX(id) FROM tag), 6));

INSERT INTO gift_meaning (id, name, slug, description, default_quote) VALUES
  (1, 'Sức khỏe & Bình an', 'suc-khoe', 'Chúc người nhận luôn dồi dào sức khỏe và an yên mỗi ngày.', 'Món quà gửi gắm lời chúc sức khỏe bền lâu.'),
  (2, 'Biết ơn & Trân quý', 'biet-on', 'Thể hiện tấm lòng hiếu thảo và biết ơn sâu sắc.', 'Cảm ơn vì đã luôn đồng hành và yêu thương.'),
  (3, 'Yêu thương & Lãng mạn', 'yeu-thuong', 'Dành tặng nửa kia sự ấm áp và ngọt ngào.', 'Mỗi khoảnh khắc bên nhau đều đáng trân trọng.')
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('gift_meaning', 'id'), GREATEST((SELECT MAX(id) FROM gift_meaning), 3));

INSERT INTO product (id, sku, name, slug, price, original_price, thumbnail_url, affiliate_url, merchant_source, custom_meaning_text, rating, review_count, click_count, status)
VALUES
  (101, 'GM-TEA-101', 'Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo Thượng Hạng', 'bo-qua-tra-thao-moc-101', 650000, 820000, 'https://images.unsplash.com/photo-1544787219-7f47ccb76574', 'https://shopee.vn/giftmatch-tea-101', 'SHOPEE', 'Gửi gắm lời chúc sức khỏe bền lâu và sự thư thái mỗi ngày.', 4.90, 128, 142, 'ACTIVE'),
  (102, 'GM-SILK-102', 'Khăn Lụa Tơ Tằm Bảo Lộc Thêu Tay Hoa Sen', 'khan-lua-to-tam-102', 890000, 990000, 'https://images.unsplash.com/photo-1584917865442-de89df76afd3', 'https://shopee.vn/giftmatch-silk-102', 'SHOPEE', 'Biểu tượng của sự trân quý, thanh lịch và lòng biết ơn sâu sắc.', 4.85, 94, 98, 'ACTIVE'),
  (103, 'GM-CANDLE-103', 'Set Nến Thơm Tinh Dầu Thiên Nhiên & Hoa Khô Thư Giãn', 'set-nen-thom-103', 450000, 550000, 'https://images.unsplash.com/photo-1603006905003-be475563bc59', 'https://tiktok.com/@giftmatch/candle-103', 'TIKTOK', 'Thắp lên không gian ấm áp, lãng mạn và xua tan mệt mỏi.', 4.95, 210, 215, 'ACTIVE')
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('product', 'id'), GREATEST((SELECT MAX(id) FROM product), 103));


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
-- 4. DATABASE: reminder_db — SVC-4: REMINDER SERVICE (Phụ trách: Hòa — 3 bảng)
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
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_recipient_event_duplicate UNIQUE (user_id, recipient_id, event_type, event_day, event_month)
);
ALTER TABLE recipient_event
  ADD COLUMN IF NOT EXISTS recipient_relationship VARCHAR(100);
CREATE INDEX IF NOT EXISTS idx_event_active_next_solar ON recipient_event(is_active, next_occurrence_solar);

CREATE TABLE IF NOT EXISTS push_subscription (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh_key TEXT NOT NULL,
  auth_key TEXT NOT NULL,
  user_agent VARCHAR(255),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notification_log (
  id BIGSERIAL PRIMARY KEY,
  user_id INT NOT NULL,
  event_id INT REFERENCES recipient_event(id) ON DELETE SET NULL,
  occurrence_date DATE,
  days_before SMALLINT,
  channel VARCHAR(20) NOT NULL,
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  suggested_products JSONB DEFAULT '[]'::jsonb,
  send_status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  is_read BOOLEAN NOT NULL DEFAULT false,
  sent_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_notification_event_reminder UNIQUE (event_id, occurrence_date, days_before, channel)
);

-- Seed dữ liệu mẫu cho reminder_db
INSERT INTO recipient_event (id, user_id, recipient_id, recipient_name_snapshot, title, event_type, calendar_type, event_day, event_month, next_occurrence_solar)
VALUES
  (1, 1, 1, 'Mẹ', 'Sinh nhật Mẹ (Âm lịch)', 'BIRTHDAY', 'LUNAR', 15, 10, '2026-11-24')
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('recipient_event', 'id'), GREATEST((SELECT MAX(id) FROM recipient_event), 1));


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
