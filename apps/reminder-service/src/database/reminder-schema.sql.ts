/**
 * DDL của reminder_db — idempotent (chạy lại nhiều lần không lỗi, không mất dữ liệu).
 *
 * - Chạy tự động lúc reminder-service khởi động (PostgresReminderPersistence.ensureSchema)
 *   → DB đã tạo từ phiên bản cũ của init-multi-db.sql cũng được nâng cấp, không cần chạy tay.
 * - Nội dung giống mục "4. DATABASE: reminder_db" trong docker/postgres/init-multi-db.sql.
 *
 * Lưu ý thiết kế:
 * - Không có khóa ngoại sang database khác (user_id, recipient_id là Logical ID của user_db).
 * - Khóa ngoại DUY NHẤT là nội bộ: notification_log.event_id → recipient_event.id (ON DELETE SET NULL).
 * - Id do service cấp (bộ nhớ và DB cùng id) nên cột SERIAL/BIGSERIAL chỉ còn giá trị mặc định.
 */
export const REMINDER_SCHEMA_STATEMENTS: string[] = [
  // ---------------------------------------------------------------- recipient_event
  `CREATE TABLE IF NOT EXISTS recipient_event (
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
  )`,
  `ALTER TABLE recipient_event ADD COLUMN IF NOT EXISTS recipient_relationship VARCHAR(100)`,
  `ALTER TABLE recipient_event ADD COLUMN IF NOT EXISTS user_email VARCHAR(150)`,
  `ALTER TABLE recipient_event ADD COLUMN IF NOT EXISTS schedule_changed_at TIMESTAMPTZ`,
  `ALTER TABLE recipient_event ADD COLUMN IF NOT EXISTS gift_prepared BOOLEAN NOT NULL DEFAULT false`,
  // Cho phép nhiều sự kiện cho cùng một người nhận trong cùng ngày.
  `ALTER TABLE recipient_event DROP CONSTRAINT IF EXISTS uq_recipient_event_duplicate`,
  `DROP INDEX IF EXISTS uq_recipient_event_duplicate`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_recipient_event_duplicate
     ON recipient_event (user_id, recipient_id, event_type, event_day, event_month, title)
     WHERE recipient_id > 0`,
  `CREATE INDEX IF NOT EXISTS idx_event_active_next_solar ON recipient_event (is_active, next_occurrence_solar)`,
  `CREATE INDEX IF NOT EXISTS idx_event_user_id ON recipient_event (user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_event_recipient_id ON recipient_event (recipient_id)`,

  // ---------------------------------------------------------------- push_subscription
  `CREATE TABLE IF NOT EXISTS push_subscription (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh_key TEXT NOT NULL,
    auth_key TEXT NOT NULL,
    user_agent TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE push_subscription ADD COLUMN IF NOT EXISTS user_email VARCHAR(150)`,
  `ALTER TABLE push_subscription ADD COLUMN IF NOT EXISTS gone_at TIMESTAMPTZ`,
  `ALTER TABLE push_subscription ALTER COLUMN user_agent TYPE TEXT`,
  `CREATE INDEX IF NOT EXISTS idx_push_subscription_user ON push_subscription (user_id, is_active)`,

  // ---------------------------------------------------------------- notification_log
  `CREATE TABLE IF NOT EXISTS notification_log (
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
  )`,
  `ALTER TABLE notification_log ALTER COLUMN title TYPE TEXT`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS target_email VARCHAR(255)`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS campaign VARCHAR(30)`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS broadcast_id VARCHAR(60)`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS holiday_key VARCHAR(40)`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS category VARCHAR(20) NOT NULL DEFAULT 'REMINDER'`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS icon_type VARCHAR(30) NOT NULL DEFAULT 'GIGI_REMINDER'`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS action_url TEXT`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS action_label VARCHAR(60)`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS is_mandatory BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS retry_count INT NOT NULL DEFAULT 0`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS last_error TEXT`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS fallback_reason TEXT`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS event_title TEXT`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS recipient_name TEXT`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS user_note TEXT`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS progress JSONB`,
  `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ`,
  // Bảng tạo từ bản cũ có cột VARCHAR ngắn → nới ra cho khớp entity (đổi sang kiểu rộng hơn, không mất dữ liệu)
  `ALTER TABLE notification_log ALTER COLUMN target_email TYPE VARCHAR(255)`,
  `ALTER TABLE notification_log ALTER COLUMN action_url TYPE TEXT`,
  `ALTER TABLE notification_log ALTER COLUMN fallback_reason TYPE TEXT`,
  // Bản cũ có UNIQUE (event_id, occurrence_date, days_before, channel) → chặn nhầm "gửi lại" / "nhắc thủ công".
  // Chống gửi trùng nay do bảng notification_delivery_key đảm nhận.
  `ALTER TABLE notification_log DROP CONSTRAINT IF EXISTS uq_notification_event_reminder`,
  `CREATE INDEX IF NOT EXISTS idx_notification_user_channel ON notification_log (user_id, channel)`,
  `CREATE INDEX IF NOT EXISTS idx_notification_event_status ON notification_log (event_id, send_status)`,
  `CREATE INDEX IF NOT EXISTS idx_notification_campaign_date ON notification_log (campaign, occurrence_date)`,

  // ---------------------------------------------------------------- user_notification_setting
  `CREATE TABLE IF NOT EXISTS user_notification_setting (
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
  )`,
  // Production tạo bảng này từ seed-real-data.sql bản cũ (id SERIAL + user_id UNIQUE, thiếu 2 cột mốc thay đổi).
  // Thiếu 2 cột này là nguyên nhân bản refactor đầu tiên sập lúc khởi động (SELECT cột không tồn tại).
  `ALTER TABLE user_notification_setting ADD COLUMN IF NOT EXISTS checkin_changed_at TIMESTAMPTZ`,
  `ALTER TABLE user_notification_setting ADD COLUMN IF NOT EXISTS holiday_changed_at TIMESTAMPTZ`,
  `ALTER TABLE user_notification_setting ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`,

  // ---------------------------------------------------------------- admin_broadcast
  `CREATE TABLE IF NOT EXISTS admin_broadcast (
    id VARCHAR(60) PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    body TEXT NOT NULL,
    remind_date DATE NOT NULL,
    remind_time VARCHAR(5) NOT NULL,
    scheduled_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,

  // ---------------------------------------------------------------- notification_delivery_key
  `CREATE TABLE IF NOT EXISTS notification_delivery_key (
    delivery_key TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
];
