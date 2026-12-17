import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type {
  BroadcastCampaign,
  NotificationRecord,
  PushSubscriptionRecord,
  ReminderEventRecord,
  UserNotificationSettingValues,
} from './reminder.controller';

export interface LoadedReminderState {
  events: ReminderEventRecord[];
  pushSubscriptions: PushSubscriptionRecord[];
  notificationLogs: NotificationRecord[];
  userSettings: Map<number, UserNotificationSettingValues>;
  maxEventId: number;
  maxLogId: number;
}

interface RawEventRow {
  id: number;
  user_id: number;
  recipient_id: number;
  recipient_name_snapshot: string;
  recipient_relationship: string | null;
  title: string;
  event_type: string;
  calendar_type: string;
  event_day: number;
  event_month: number;
  event_year: number | null;
  is_leap_lunar_month: boolean;
  repeat_yearly: boolean;
  next_occurrence_solar: string | Date;
  remind_days_before: number[] | null;
  remind_time: string | null;
  notify_channels: string[] | null;
  is_active: boolean;
  notes: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface RawPushRow {
  id: number;
  user_id: number;
  endpoint: string;
  p256dh_key: string;
  auth_key: string;
  user_agent: string | null;
  is_active: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

interface RawLogRow {
  id: string | number;
  user_id: number;
  target_email: string | null;
  event_id: number | null;
  campaign: string | null;
  holiday_key: string | null;
  occurrence_date: string | Date | null;
  days_before: number | null;
  channel: string;
  category: string | null;
  title: string;
  body: string;
  action_url: string | null;
  action_label: string | null;
  icon_type: string | null;
  is_mandatory: boolean | null;
  suggested_products: unknown;
  send_status: string;
  retry_count: number | null;
  last_error: string | null;
  fallback_reason: string | null;
  is_read: boolean;
  sent_at: Date | string | null;
  read_at: Date | string | null;
  created_at: Date | string;
}

interface RawSettingRow {
  user_id: number;
  account_security: boolean;
  critical_transactions: boolean;
  remind_event_7_days: boolean;
  remind_event_3_days: boolean;
  remind_event_1_day: boolean;
  remind_event_same_day: boolean;
  gift_recommendations: boolean;
  price_drop_alerts: boolean;
  promotions_and_vouchers: boolean;
  daily_checkin_reminder: boolean;
  daily_checkin_remind_time: string;
  lucky_spin_reminder: boolean;
  remind_special_holidays: boolean;
  special_holiday_remind_time: string;
  special_holiday_days_before: number;
  channel_web_push: boolean;
  channel_email: boolean;
  channel_in_app: boolean;
}

function toIsoString(val: Date | string | null | undefined): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  return val;
}

function toDateOnly(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

function normalizeTime(val: string | null | undefined): string {
  if (!val) return '08:00';
  return String(val).slice(0, 5);
}

function normalizeCategory(
  val: string | null | undefined,
): 'REMINDER' | 'COIN' | 'SYSTEM' {
  if (val === 'COIN' || val === 'SYSTEM') return val;
  return 'REMINDER';
}

function normalizeIconType(
  val: string | null | undefined,
):
  | 'GIGI_REMINDER'
  | 'GIGI_COIN'
  | 'GIGI_HAPPY'
  | 'GIGI_THINKING'
  | 'GIGI_EMPTY' {
  if (
    val === 'GIGI_COIN' ||
    val === 'GIGI_HAPPY' ||
    val === 'GIGI_THINKING' ||
    val === 'GIGI_EMPTY'
  ) {
    return val;
  }
  return 'GIGI_REMINDER';
}

function normalizeSendStatus(
  val: string | null | undefined,
): 'PENDING' | 'SENT' | 'SENT_WITH_FALLBACK' | 'FAILED' {
  if (
    val === 'SENT' ||
    val === 'SENT_WITH_FALLBACK' ||
    val === 'FAILED' ||
    val === 'PENDING'
  ) {
    return val;
  }
  return 'SENT';
}

function normalizeCampaign(
  val: string | null | undefined,
): BroadcastCampaign | null {
  if (val === 'DAILY_CHECKIN' || val === 'NATIONAL_HOLIDAY') {
    return val;
  }
  return null;
}

function normalizeSuggestedProducts(
  val: unknown,
): Array<{ id: number; name: string; price: number }> {
  if (!Array.isArray(val)) return [];
  return val
    .filter(
      (item): item is { id: number; name: string; price: number } =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as Record<string, unknown>).id === 'number' &&
        typeof (item as Record<string, unknown>).name === 'string' &&
        typeof (item as Record<string, unknown>).price === 'number',
    )
    .map((item) => ({ id: item.id, name: item.name, price: item.price }));
}

@Injectable()
export class ReminderPersistenceService implements OnModuleDestroy {
  private readonly logger = new Logger(ReminderPersistenceService.name);
  private readonly dataSource: DataSource;
  private ready = false;

  constructor() {
    const sslEnabled = process.env.DATABASE_SSL_ENABLED === 'true';
    const rejectUnauthorized =
      process.env.DATABASE_REJECT_UNAUTHORIZED === 'true';
    this.dataSource = new DataSource({
      type: 'postgres',
      host: process.env.DATABASE_HOST ?? 'localhost',
      port: process.env.DATABASE_PORT
        ? parseInt(process.env.DATABASE_PORT, 10)
        : 5432,
      username: process.env.DATABASE_USERNAME ?? 'postgres',
      password: process.env.DATABASE_PASSWORD ?? 'secret',
      database: process.env.REMINDER_DATABASE_NAME ?? 'reminder_db',
      synchronize: false,
      connectTimeoutMS: 5000,
      ssl: sslEnabled ? { rejectUnauthorized } : false,
      extra: { max: 10 },
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.dataSource.isInitialized) {
      await this.dataSource.destroy();
    }
  }

  async initAndLoad(): Promise<LoadedReminderState | null> {
    try {
      if (!this.dataSource.isInitialized) {
        await this.dataSource.initialize();
      }
      try {
        await this.ensureSchema();
      } catch (schemaError) {
        this.logger.warn(
          `Bỏ qua bước tự tạo/cập nhật bảng reminder_db (tài khoản DB giới hạn quyền DDL): ${schemaError instanceof Error ? schemaError.message : String(schemaError)}`,
        );
      }
      const [eventsRows, pushRows, logsRows, settingsRows] = await Promise.all([
        this.dataSource.query<RawEventRow[]>(
          'SELECT * FROM recipient_event ORDER BY id ASC',
        ),
        this.dataSource.query<RawPushRow[]>(
          'SELECT * FROM push_subscription ORDER BY id ASC',
        ),
        this.dataSource.query<RawLogRow[]>(
          'SELECT * FROM notification_log ORDER BY id DESC LIMIT 2000',
        ),
        this.dataSource.query<RawSettingRow[]>(
          'SELECT * FROM user_notification_setting ORDER BY user_id ASC',
        ),
      ]);

      const events: ReminderEventRecord[] = eventsRows.map((row) => ({
        id: Number(row.id),
        userId: Number(row.user_id),
        recipientId: Number(row.recipient_id),
        recipientNameSnapshot: row.recipient_name_snapshot,
        recipientRelationship: row.recipient_relationship,
        title: row.title,
        eventType: row.event_type,
        calendarType: row.calendar_type === 'LUNAR' ? 'LUNAR' : 'SOLAR',
        eventDay: Number(row.event_day),
        eventMonth: Number(row.event_month),
        eventYear: row.event_year !== null ? Number(row.event_year) : null,
        isLeapLunarMonth: Boolean(row.is_leap_lunar_month),
        repeatYearly: Boolean(row.repeat_yearly),
        nextOccurrenceSolar:
          toDateOnly(row.next_occurrence_solar) ??
          new Date().toISOString().slice(0, 10),
        remindDaysBefore: Array.isArray(row.remind_days_before)
          ? row.remind_days_before.map(Number)
          : [7, 3, 1],
        remindTime: normalizeTime(row.remind_time),
        notifyChannels: Array.isArray(row.notify_channels)
          ? row.notify_channels.map(String)
          : ['WEB_PUSH', 'EMAIL'],
        isActive: Boolean(row.is_active),
        notes: row.notes,
        createdAt: toIsoString(row.created_at),
        updatedAt: toIsoString(row.updated_at),
      }));

      const pushSubscriptions: PushSubscriptionRecord[] = pushRows.map(
        (row) => ({
          id: Number(row.id),
          userId: Number(row.user_id),
          endpoint: row.endpoint,
          p256dhKey: row.p256dh_key,
          authKey: row.auth_key,
          userAgent: row.user_agent,
          isActive: Boolean(row.is_active),
          createdAt: toIsoString(row.created_at),
          updatedAt: toIsoString(row.updated_at),
        }),
      );

      const notificationLogs: NotificationRecord[] = logsRows.map((row) => ({
        id: Number(row.id),
        userId: Number(row.user_id),
        eventId: row.event_id !== null ? Number(row.event_id) : null,
        targetEmail: row.target_email,
        title: row.title,
        body: row.body,
        category: normalizeCategory(row.category),
        iconType: normalizeIconType(row.icon_type),
        actionUrl: row.action_url,
        actionLabel: row.action_label,
        isMandatory: Boolean(row.is_mandatory),
        suggestedProducts: normalizeSuggestedProducts(row.suggested_products),
        sendStatus: normalizeSendStatus(row.send_status),
        channel: row.channel,
        retryCount: Number(row.retry_count ?? 0),
        lastError: row.last_error,
        fallbackReason: row.fallback_reason,
        isRead: Boolean(row.is_read),
        readAt: row.read_at ? toIsoString(row.read_at) : null,
        campaign: normalizeCampaign(row.campaign),
        holidayKey: row.holiday_key,
        occurrenceDate: toDateOnly(row.occurrence_date),
        daysBefore: row.days_before !== null ? Number(row.days_before) : null,
        sentAt: row.sent_at ? toIsoString(row.sent_at) : null,
        createdAt: toIsoString(row.created_at),
      }));

      const userSettings = new Map<number, UserNotificationSettingValues>();
      for (const row of settingsRows) {
        userSettings.set(Number(row.user_id), {
          accountSecurity: true,
          criticalTransactions: true,
          remindEvent7Days: Boolean(row.remind_event_7_days),
          remindEvent3Days: Boolean(row.remind_event_3_days),
          remindEvent1Day: Boolean(row.remind_event_1_day),
          remindEventSameDay: Boolean(row.remind_event_same_day),
          giftRecommendations: Boolean(row.gift_recommendations),
          priceDropAlerts: Boolean(row.price_drop_alerts),
          promotionsAndVouchers: Boolean(row.promotions_and_vouchers),
          dailyCheckinReminder: Boolean(row.daily_checkin_reminder),
          dailyCheckinRemindTime: normalizeTime(row.daily_checkin_remind_time),
          luckySpinReminder: Boolean(row.lucky_spin_reminder),
          remindSpecialHolidays: Boolean(row.remind_special_holidays),
          specialHolidayRemindTime: normalizeTime(
            row.special_holiday_remind_time,
          ),
          specialHolidayDaysBefore: Number(row.special_holiday_days_before),
          channelWebPush: Boolean(row.channel_web_push),
          channelEmail: Boolean(row.channel_email),
          channelInApp: Boolean(row.channel_in_app),
        });
      }

      const maxEventId = events.reduce((max, e) => Math.max(max, e.id), 0);
      const maxLogId = notificationLogs.reduce(
        (max, l) => Math.max(max, l.id),
        0,
      );

      this.ready = true;
      this.logger.log(
        `Đã kết nối PostgreSQL reminder_db: ${events.length} sự kiện, ${pushSubscriptions.length} push subs, ${notificationLogs.length} logs, ${userSettings.size} cài đặt người dùng.`,
      );

      return {
        events,
        pushSubscriptions,
        notificationLogs,
        userSettings,
        maxEventId,
        maxLogId,
      };
    } catch (error: unknown) {
      this.logger.warn(
        `Không thể kết nối PostgreSQL reminder_db lúc khởi động (tạm dùng bộ nhớ): ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  private async ensureSchema(): Promise<void> {
    const schemaCheck = await this.dataSource.query<Array<{ ready: boolean }>>(
      `
      SELECT (
        to_regclass('public.recipient_event') IS NOT NULL
        AND to_regclass('public.push_subscription') IS NOT NULL
        AND to_regclass('public.notification_log') IS NOT NULL
        AND to_regclass('public.user_notification_setting') IS NOT NULL
        AND to_regclass('public.reminder_processed_event') IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'notification_log'
            AND column_name = 'fallback_reason'
        )
      ) AS ready
    `,
    );
    if (schemaCheck[0]?.ready) {
      return;
    }

    await this.dataSource.query(`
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
      ALTER TABLE recipient_event
        ADD COLUMN IF NOT EXISTS recipient_relationship VARCHAR(100);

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
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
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

      CREATE TABLE IF NOT EXISTS reminder_processed_event (
        event_key VARCHAR(255) PRIMARY KEY,
        event_type VARCHAR(100) NOT NULL,
        processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
  }

  async saveEvent(event: ReminderEventRecord): Promise<void> {
    if (!this.ready) return;
    try {
      await this.dataSource.query(
        `
        INSERT INTO recipient_event (
          id, user_id, recipient_id, recipient_name_snapshot, recipient_relationship,
          title, event_type, calendar_type, event_day, event_month, event_year,
          is_leap_lunar_month, repeat_yearly, next_occurrence_solar,
          remind_days_before, remind_time, notify_channels, is_active, notes,
          created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9, $10, $11,
          $12, $13, $14,
          $15, $16, $17, $18, $19,
          $20, $21
        )
        ON CONFLICT (id) DO UPDATE SET
          recipient_id = EXCLUDED.recipient_id,
          recipient_name_snapshot = EXCLUDED.recipient_name_snapshot,
          recipient_relationship = EXCLUDED.recipient_relationship,
          title = EXCLUDED.title,
          event_type = EXCLUDED.event_type,
          calendar_type = EXCLUDED.calendar_type,
          event_day = EXCLUDED.event_day,
          event_month = EXCLUDED.event_month,
          event_year = EXCLUDED.event_year,
          is_leap_lunar_month = EXCLUDED.is_leap_lunar_month,
          repeat_yearly = EXCLUDED.repeat_yearly,
          next_occurrence_solar = EXCLUDED.next_occurrence_solar,
          remind_days_before = EXCLUDED.remind_days_before,
          remind_time = EXCLUDED.remind_time,
          notify_channels = EXCLUDED.notify_channels,
          is_active = EXCLUDED.is_active,
          notes = EXCLUDED.notes,
          updated_at = EXCLUDED.updated_at
        `,
        [
          event.id,
          event.userId,
          event.recipientId,
          event.recipientNameSnapshot,
          event.recipientRelationship ?? null,
          event.title,
          event.eventType,
          event.calendarType,
          event.eventDay,
          event.eventMonth,
          event.eventYear ?? null,
          Boolean(event.isLeapLunarMonth),
          Boolean(event.repeatYearly),
          event.nextOccurrenceSolar,
          event.remindDaysBefore,
          event.remindTime,
          event.notifyChannels,
          Boolean(event.isActive),
          event.notes ?? null,
          event.createdAt,
          event.updatedAt,
        ],
      );
      await this.dataSource.query(
        `SELECT setval(pg_get_serial_sequence('recipient_event', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM recipient_event), 1), $1))`,
        [event.id],
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Lỗi lưu recipient_event #${event.id} vào reminder_db: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async deleteEvent(id: number): Promise<void> {
    if (!this.ready) return;
    try {
      await this.dataSource.query('DELETE FROM recipient_event WHERE id = $1', [
        id,
      ]);
    } catch (error: unknown) {
      this.logger.warn(
        `Lỗi xóa recipient_event #${id} trên reminder_db: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async savePushSubscription(sub: PushSubscriptionRecord): Promise<void> {
    if (!this.ready) return;
    try {
      await this.dataSource.query(
        `
        INSERT INTO push_subscription (
          user_id, endpoint, p256dh_key, auth_key, user_agent, is_active, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (endpoint) DO UPDATE SET
          user_id = EXCLUDED.user_id,
          p256dh_key = EXCLUDED.p256dh_key,
          auth_key = EXCLUDED.auth_key,
          user_agent = EXCLUDED.user_agent,
          is_active = EXCLUDED.is_active,
          updated_at = EXCLUDED.updated_at
        `,
        [
          sub.userId,
          sub.endpoint,
          sub.p256dhKey,
          sub.authKey,
          sub.userAgent ?? null,
          Boolean(sub.isActive),
          sub.createdAt,
          sub.updatedAt,
        ],
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Lỗi lưu push_subscription trên reminder_db: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async deactivatePushSubscription(endpoint: string): Promise<void> {
    if (!this.ready) return;
    try {
      await this.dataSource.query(
        'UPDATE push_subscription SET is_active = false, updated_at = now() WHERE endpoint = $1',
        [endpoint],
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Lỗi hủy push_subscription trên reminder_db: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async saveNotificationLog(log: NotificationRecord): Promise<void> {
    if (!this.ready || log.sendStatus === 'PENDING') return;
    try {
      await this.dataSource.query(
        `
        INSERT INTO notification_log (
          id, user_id, target_email, event_id, campaign, holiday_key,
          occurrence_date, days_before, channel, category, title, body,
          action_url, action_label, icon_type, is_mandatory,
          suggested_products, send_status, retry_count, last_error,
          fallback_reason, is_read, sent_at, read_at, created_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11, $12,
          $13, $14, $15, $16,
          $17::jsonb, $18, $19, $20,
          $21, $22, $23, $24, $25
        )
        ON CONFLICT (id) DO UPDATE SET
          send_status = EXCLUDED.send_status,
          retry_count = EXCLUDED.retry_count,
          last_error = EXCLUDED.last_error,
          fallback_reason = EXCLUDED.fallback_reason,
          is_read = EXCLUDED.is_read,
          sent_at = EXCLUDED.sent_at,
          read_at = EXCLUDED.read_at
        `,
        [
          log.id,
          log.userId,
          log.targetEmail ?? null,
          log.eventId ?? null,
          log.campaign ?? null,
          log.holidayKey ?? null,
          log.occurrenceDate ?? null,
          log.daysBefore ?? null,
          log.channel,
          log.category,
          log.title,
          log.body,
          log.actionUrl ?? null,
          log.actionLabel ?? 'Xem ngay',
          log.iconType,
          Boolean(log.isMandatory),
          JSON.stringify(log.suggestedProducts ?? []),
          log.sendStatus,
          Number(log.retryCount ?? 0),
          log.lastError ?? null,
          log.fallbackReason ?? null,
          Boolean(log.isRead),
          log.sentAt ?? null,
          log.readAt ?? null,
          log.createdAt,
        ],
      );
      await this.dataSource.query(
        `SELECT setval(pg_get_serial_sequence('notification_log', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM notification_log), 1), $1))`,
        [log.id],
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Lỗi lưu notification_log #${log.id} trên reminder_db: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async markLogRead(id: number, readAt: string): Promise<void> {
    if (!this.ready) return;
    try {
      await this.dataSource.query(
        'UPDATE notification_log SET is_read = true, read_at = $2 WHERE id = $1',
        [id, readAt],
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Lỗi cập nhật đã đọc notification_log #${id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async markAllUserLogsRead(userId: number, readAt: string): Promise<void> {
    if (!this.ready) return;
    try {
      await this.dataSource.query(
        'UPDATE notification_log SET is_read = true, read_at = $2 WHERE user_id = $1 AND is_read = false',
        [userId, readAt],
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Lỗi đánh dấu đọc tất cả thông báo user #${userId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async deleteNotificationLog(id: number): Promise<void> {
    if (!this.ready) return;
    try {
      await this.dataSource.query(
        'DELETE FROM notification_log WHERE id = $1',
        [id],
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Lỗi xóa notification_log #${id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async saveUserSettings(
    userId: number,
    settings: UserNotificationSettingValues,
  ): Promise<void> {
    if (!this.ready) return;
    try {
      await this.dataSource.query(
        `
        INSERT INTO user_notification_setting (
          user_id, account_security, critical_transactions,
          remind_event_7_days, remind_event_3_days, remind_event_1_day, remind_event_same_day,
          gift_recommendations, price_drop_alerts, promotions_and_vouchers,
          daily_checkin_reminder, daily_checkin_remind_time, lucky_spin_reminder,
          remind_special_holidays, special_holiday_remind_time, special_holiday_days_before,
          channel_web_push, channel_email, channel_in_app, updated_at
        ) VALUES (
          $1, true, true,
          $2, $3, $4, $5,
          $6, $7, $8,
          $9, $10, $11,
          $12, $13, $14,
          $15, $16, $17, now()
        )
        ON CONFLICT (user_id) DO UPDATE SET
          remind_event_7_days = EXCLUDED.remind_event_7_days,
          remind_event_3_days = EXCLUDED.remind_event_3_days,
          remind_event_1_day = EXCLUDED.remind_event_1_day,
          remind_event_same_day = EXCLUDED.remind_event_same_day,
          gift_recommendations = EXCLUDED.gift_recommendations,
          price_drop_alerts = EXCLUDED.price_drop_alerts,
          promotions_and_vouchers = EXCLUDED.promotions_and_vouchers,
          daily_checkin_reminder = EXCLUDED.daily_checkin_reminder,
          daily_checkin_remind_time = EXCLUDED.daily_checkin_remind_time,
          lucky_spin_reminder = EXCLUDED.lucky_spin_reminder,
          remind_special_holidays = EXCLUDED.remind_special_holidays,
          special_holiday_remind_time = EXCLUDED.special_holiday_remind_time,
          special_holiday_days_before = EXCLUDED.special_holiday_days_before,
          channel_web_push = EXCLUDED.channel_web_push,
          channel_email = EXCLUDED.channel_email,
          channel_in_app = EXCLUDED.channel_in_app,
          updated_at = now()
        `,
        [
          userId,
          settings.remindEvent7Days,
          settings.remindEvent3Days,
          settings.remindEvent1Day,
          settings.remindEventSameDay,
          settings.giftRecommendations,
          settings.priceDropAlerts,
          settings.promotionsAndVouchers,
          settings.dailyCheckinReminder,
          settings.dailyCheckinRemindTime,
          settings.luckySpinReminder,
          settings.remindSpecialHolidays,
          settings.specialHolidayRemindTime,
          settings.specialHolidayDaysBefore,
          settings.channelWebPush,
          settings.channelEmail,
          settings.channelInApp,
        ],
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Lỗi lưu user_notification_setting user #${userId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private readonly inMemoryProcessedEvents = new Set<string>();
  private inMemoryNotificationSeq = 10000;

  async claimProcessedEvent(
    eventKey: string,
    eventType: string,
  ): Promise<boolean> {
    if (!this.ready) {
      if (this.inMemoryProcessedEvents.has(eventKey)) {
        return false;
      }
      this.inMemoryProcessedEvents.add(eventKey);
      return true;
    }

    const rows: unknown = await this.dataSource.query(
      `
      INSERT INTO reminder_processed_event (event_key, event_type)
      VALUES ($1, $2)
      ON CONFLICT (event_key) DO NOTHING
      RETURNING event_key
      `,
      [eventKey, eventType],
    );
    return Array.isArray(rows) && rows.length > 0;
  }

  async releaseProcessedEvent(eventKey: string): Promise<void> {
    if (!this.ready) {
      this.inMemoryProcessedEvents.delete(eventKey);
      return;
    }
    try {
      await this.dataSource.query(
        'DELETE FROM reminder_processed_event WHERE event_key = $1',
        [eventKey],
      );
    } catch {
      // Best-effort cleanup
    }
  }

  async allocateNotificationLogId(): Promise<number> {
    if (!this.ready) {
      this.inMemoryNotificationSeq += 1;
      return this.inMemoryNotificationSeq;
    }
    try {
      const rows: unknown = await this.dataSource.query(
        'SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM notification_log',
      );
      if (
        Array.isArray(rows) &&
        rows.length > 0 &&
        typeof rows[0] === 'object' &&
        rows[0] !== null &&
        'next_id' in rows[0]
      ) {
        const parsed = Number((rows[0] as { next_id: unknown }).next_id);
        if (Number.isFinite(parsed) && parsed > 0) {
          return parsed;
        }
      }
    } catch {
      // Fallback to sequence counter
    }
    this.inMemoryNotificationSeq += 1;
    return this.inMemoryNotificationSeq;
  }
}
