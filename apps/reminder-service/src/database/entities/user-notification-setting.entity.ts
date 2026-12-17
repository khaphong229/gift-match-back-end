import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Bảng `user_notification_setting` (reminder_db) — 1 dòng / người dùng */
@Entity('user_notification_setting')
export class UserNotificationSettingEntity {
  @PrimaryColumn({ name: 'user_id', type: 'int' })
  userId: number;

  @Column({ name: 'account_security', type: 'boolean', default: true })
  accountSecurity: boolean;

  @Column({ name: 'critical_transactions', type: 'boolean', default: true })
  criticalTransactions: boolean;

  @Column({ name: 'remind_event_7_days', type: 'boolean', default: true })
  remindEvent7Days: boolean;

  @Column({ name: 'remind_event_3_days', type: 'boolean', default: true })
  remindEvent3Days: boolean;

  @Column({ name: 'remind_event_1_day', type: 'boolean', default: true })
  remindEvent1Day: boolean;

  @Column({ name: 'remind_event_same_day', type: 'boolean', default: true })
  remindEventSameDay: boolean;

  @Column({ name: 'gift_recommendations', type: 'boolean', default: true })
  giftRecommendations: boolean;

  @Column({ name: 'price_drop_alerts', type: 'boolean', default: true })
  priceDropAlerts: boolean;

  @Column({ name: 'promotions_and_vouchers', type: 'boolean', default: false })
  promotionsAndVouchers: boolean;

  @Column({ name: 'daily_checkin_reminder', type: 'boolean', default: true })
  dailyCheckinReminder: boolean;

  @Column({ name: 'daily_checkin_remind_time', type: 'varchar', length: 5 })
  dailyCheckinRemindTime: string;

  @Column({ name: 'lucky_spin_reminder', type: 'boolean', default: true })
  luckySpinReminder: boolean;

  @Column({ name: 'remind_special_holidays', type: 'boolean', default: true })
  remindSpecialHolidays: boolean;

  @Column({ name: 'special_holiday_remind_time', type: 'varchar', length: 5 })
  specialHolidayRemindTime: string;

  @Column({ name: 'special_holiday_days_before', type: 'smallint' })
  specialHolidayDaysBefore: number;

  @Column({ name: 'channel_web_push', type: 'boolean', default: true })
  channelWebPush: boolean;

  @Column({ name: 'channel_email', type: 'boolean', default: true })
  channelEmail: boolean;

  @Column({ name: 'channel_in_app', type: 'boolean', default: true })
  channelInApp: boolean;

  /** Lần đổi giờ nhắc điểm danh gần nhất — mốc trước đó không gửi bù */
  @Column({ name: 'checkin_changed_at', type: 'timestamptz', nullable: true })
  checkinChangedAt: Date | null;

  /** Lần đổi lịch nhắc ngày lễ gần nhất — mốc trước đó không gửi bù */
  @Column({ name: 'holiday_changed_at', type: 'timestamptz', nullable: true })
  holidayChangedAt: Date | null;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
