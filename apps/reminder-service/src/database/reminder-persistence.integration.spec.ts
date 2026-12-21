import type { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { buildReminderDatabaseConfig } from '../config/reminder.config';
import type { ReminderConfig } from '../config/reminder-config.type';
import { ReminderStore } from '../core/reminder-store.service';
import {
  AdminBroadcastEntity,
  NotificationDeliveryKeyEntity,
  NotificationLogEntity,
  PushSubscriptionEntity,
  RecipientEventEntity,
  REMINDER_ENTITIES,
  UserNotificationSettingEntity,
} from './entities';
import { PostgresReminderPersistence } from './postgres-reminder-persistence.service';

/**
 * Integration test trên PostgreSQL thật với DATABASE TẠM (reminder_it_<timestamp>),
 * không chạm vào reminder_db. Chỉ chạy khi REMINDER_DB_INTEGRATION_TEST=true (CI bật sẵn).
 */
const runDbTest = process.env.REMINDER_DB_INTEGRATION_TEST === 'true';
const describeDb = runDbTest ? describe : describe.skip;

jest.setTimeout(60000);

const config = {
  get: () => ({ seedDemoData: true }),
} as unknown as ConfigService<ReminderConfig, true>;

describeDb('Reminder persistence on PostgreSQL (integration)', () => {
  const db = buildReminderDatabaseConfig(process.env);
  const testDbName = `reminder_it_${Date.now()}`;
  let adminDs: DataSource;
  let testDs: DataSource;

  const connect = (database: string) =>
    new DataSource({
      type: 'postgres',
      host: db.host,
      port: db.port,
      username: db.username,
      password: db.password,
      database,
      entities: REMINDER_ENTITIES,
      synchronize: false,
    });

  const persistenceFor = (store: ReminderStore) =>
    new PostgresReminderPersistence(
      store,
      config,
      testDs,
      testDs.getRepository(RecipientEventEntity),
      testDs.getRepository(NotificationLogEntity),
      testDs.getRepository(PushSubscriptionEntity),
      testDs.getRepository(UserNotificationSettingEntity),
      testDs.getRepository(AdminBroadcastEntity),
      testDs.getRepository(NotificationDeliveryKeyEntity),
    );

  beforeAll(async () => {
    adminDs = connect('postgres');
    await adminDs.initialize();
    await adminDs.query(`CREATE DATABASE "${testDbName}"`);
    testDs = connect(testDbName);
    await testDs.initialize();
  });

  afterAll(async () => {
    if (testDs?.isInitialized) await testDs.destroy();
    if (adminDs?.isInitialized) {
      await adminDs.query(
        `DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`,
      );
      await adminDs.destroy();
    }
  });

  it('should create schema idempotently and persist demo data on first boot', async () => {
    const store = new ReminderStore(config);
    const persistence = persistenceFor(store);
    await persistence.onModuleInit();
    // Chạy DDL lần 2 (giống khởi động lại service) không được lỗi
    await persistenceFor(new ReminderStore(config)).onModuleInit();

    expect(persistence.status().hydratedFrom).toBe('seed');
    expect(await testDs.getRepository(RecipientEventEntity).count()).toBe(
      store.events.length,
    );
    expect(await testDs.getRepository(NotificationLogEntity).count()).toBe(
      store.notificationLogs.length,
    );
  });

  it('should keep changes after a restart (update, delete, settings, idempotency keys)', async () => {
    const store = new ReminderStore(config);
    const persistence = persistenceFor(store);
    await persistence.onModuleInit();
    expect(persistence.status().hydratedFrom).toBe('database');

    store.events[0].title = 'Đổi tên sau khi khởi động lại';
    const removedId = store.events.splice(1, 1)[0].id;
    store.userSettings.set(77, {
      ...store.userSettings.get(1)!,
      dailyCheckinRemindTime: '22:30',
    });
    store.deliveredKeys.add('it:key:1');
    await persistence.flush('integration');
    expect(persistence.status().pendingFailures).toBe(0);

    const restarted = new ReminderStore(config);
    await persistenceFor(restarted).onModuleInit();
    expect(
      restarted.events.find((e) => e.id === store.events[0].id)?.title,
    ).toBe('Đổi tên sau khi khởi động lại');
    expect(restarted.events.some((e) => e.id === removedId)).toBe(false);
    expect(restarted.userSettings.get(77)?.dailyCheckinRemindTime).toBe(
      '22:30',
    );
    expect(restarted.deliveredKeys.has('it:key:1')).toBe(true);
    // Log đã gửi của sự kiện bị xóa vẫn còn (ON DELETE SET NULL)
    expect(
      restarted.notificationLogs.every((l) => l.eventId !== removedId),
    ).toBe(true);
  });

  it('should allow multiple event titles for one recipient and date', async () => {
    const repo = testDs.getRepository(RecipientEventEntity);
    const [first] = await repo.find({ order: { id: 'ASC' }, take: 1 });
    await expect(
      repo.insert({ ...first, id: 9001, title: 'Sự kiện thứ hai' }),
    ).resolves.toBeDefined();

    await repo.insert({
      ...first,
      id: 9002,
      recipientId: 0,
      title: 'Người nhận mới A',
    });
    await repo.insert({
      ...first,
      id: 9003,
      recipientId: 0,
      title: 'Người nhận mới B',
    });
    expect(await repo.countBy({ recipientId: 0 })).toBeGreaterThanOrEqual(2);
  });
});

/**
 * Schema reminder_db mà production đang có (tạo bởi init-multi-db.sql + seed-real-data.sql bản cũ):
 * user_notification_setting có id SERIAL, thiếu checkin_changed_at / holiday_changed_at,
 * notification_log còn VARCHAR ngắn và ràng buộc UNIQUE cũ.
 * Bản refactor đầu tiên sập ngay lúc khởi động trên schema này (SELECT cột không tồn tại).
 */
const LEGACY_PRODUCTION_SCHEMA = [
  `CREATE TABLE recipient_event (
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
  )`,
  `CREATE TABLE push_subscription (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh_key TEXT NOT NULL,
    auth_key TEXT NOT NULL,
    user_agent VARCHAR(255),
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE notification_log (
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
  )`,
  `ALTER TABLE notification_log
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
    ADD COLUMN IF NOT EXISTS fallback_reason VARCHAR(255)`,
  `CREATE TABLE user_notification_setting (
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
  )`,
  `CREATE TABLE reminder_processed_event (
    event_key VARCHAR(255) PRIMARY KEY,
    event_type VARCHAR(100) NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `INSERT INTO recipient_event (id, user_id, recipient_id, recipient_name_snapshot, title, event_type, calendar_type, event_day, event_month, next_occurrence_solar)
   VALUES (1, 1, 1, 'Mẹ', 'Sinh nhật Mẹ (Âm lịch)', 'BIRTHDAY', 'LUNAR', 15, 10, '2026-11-24')`,
  `INSERT INTO notification_log (id, user_id, event_id, occurrence_date, days_before, channel, title, body, send_status)
   VALUES (5, 1, 1, '2026-11-24', 3, 'EMAIL', 'Còn 3 ngày', 'Nội dung', 'FAILED')`,
  `INSERT INTO user_notification_setting (user_id, daily_checkin_remind_time, channel_email)
   VALUES (1, '20:15', false)`,
];

describeDb(
  'Reminder persistence on legacy production schema (integration)',
  () => {
    const db = buildReminderDatabaseConfig(process.env);
    const testDbName = `reminder_legacy_${Date.now()}`;
    let adminDs: DataSource;
    let testDs: DataSource;

    const connect = (database: string) =>
      new DataSource({
        type: 'postgres',
        host: db.host,
        port: db.port,
        username: db.username,
        password: db.password,
        database,
        entities: REMINDER_ENTITIES,
        synchronize: false,
      });

    const persistenceFor = (store: ReminderStore) =>
      new PostgresReminderPersistence(
        store,
        config,
        testDs,
        testDs.getRepository(RecipientEventEntity),
        testDs.getRepository(NotificationLogEntity),
        testDs.getRepository(PushSubscriptionEntity),
        testDs.getRepository(UserNotificationSettingEntity),
        testDs.getRepository(AdminBroadcastEntity),
        testDs.getRepository(NotificationDeliveryKeyEntity),
      );

    beforeAll(async () => {
      adminDs = connect('postgres');
      await adminDs.initialize();
      await adminDs.query(`CREATE DATABASE "${testDbName}"`);
      testDs = connect(testDbName);
      await testDs.initialize();
      for (const statement of LEGACY_PRODUCTION_SCHEMA) {
        await testDs.query(statement);
      }
    });

    afterAll(async () => {
      if (testDs?.isInitialized) await testDs.destroy();
      if (adminDs?.isInitialized) {
        await adminDs.query(
          `DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`,
        );
        await adminDs.destroy();
      }
    });

    it('should upgrade the legacy schema and load existing data on boot', async () => {
      const store = new ReminderStore(config);
      const persistence = persistenceFor(store);
      await persistence.onModuleInit();

      expect(persistence.status().hydratedFrom).toBe('database');
      expect(store.events.map((e) => e.id)).toEqual([1]);
      expect(store.notificationLogs.map((l) => l.id)).toEqual([5]);
      expect(store.userSettings.get(1)?.dailyCheckinRemindTime).toBe('20:15');
      expect(store.userSettings.get(1)?.channelEmail).toBe(false);
    });

    it('should write settings and long log fields back into the legacy tables', async () => {
      const store = new ReminderStore(config);
      const persistence = persistenceFor(store);
      await persistence.onModuleInit();

      store.userSettings.set(1, {
        ...store.userSettings.get(1)!,
        dailyCheckinRemindTime: '22:00',
      });
      store.userSettings.set(2, { ...store.userSettings.get(1)! });
      store.notificationLogs[0].fallbackReason = 'x'.repeat(400);
      await persistence.flush('legacy');
      expect(persistence.status().pendingFailures).toBe(0);

      const restarted = new ReminderStore(config);
      await persistenceFor(restarted).onModuleInit();
      expect(restarted.userSettings.get(1)?.dailyCheckinRemindTime).toBe(
        '22:00',
      );
      expect(restarted.userSettings.has(2)).toBe(true);
      expect(restarted.notificationLogs[0].fallbackReason).toHaveLength(400);
    });
  },
);
