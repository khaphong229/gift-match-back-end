import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('user_notification_setting')
export class UserNotificationSetting {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'user_id', type: 'int', unique: true })
  userId: number;

  // Bắt buộc (Luôn true, không thể tắt để bảo vệ tài khoản)
  @Column({ name: 'account_security', type: 'boolean', default: true })
  accountSecurity: boolean;

  @Column({ name: 'critical_transactions', type: 'boolean', default: true })
  criticalTransactions: boolean;

  // Tùy chọn: Nhắc hẹn sự kiện
  @Column({ name: 'remind_event_7_days', type: 'boolean', default: true })
  remindEvent7Days: boolean;

  @Column({ name: 'remind_event_3_days', type: 'boolean', default: true })
  remindEvent3Days: boolean;

  @Column({ name: 'remind_event_1_day', type: 'boolean', default: true })
  remindEvent1Day: boolean;

  @Column({ name: 'remind_event_same_day', type: 'boolean', default: true })
  remindEventSameDay: boolean;

  // Tùy chọn: Gợi ý quà & Khuyến mãi
  @Column({ name: 'gift_recommendations', type: 'boolean', default: true })
  giftRecommendations: boolean;

  @Column({ name: 'price_drop_alerts', type: 'boolean', default: true })
  priceDropAlerts: boolean;

  @Column({ name: 'promotions_and_vouchers', type: 'boolean', default: false })
  promotionsAndVouchers: boolean;

  // Tùy chọn: Điểm danh & Gift Coin
  @Column({ name: 'daily_checkin_reminder', type: 'boolean', default: true })
  dailyCheckinReminder: boolean;

  @Column({
    name: 'daily_checkin_remind_time',
    type: 'varchar',
    length: 5,
    default: '21:00',
  })
  dailyCheckinRemindTime: string;

  @Column({ name: 'lucky_spin_reminder', type: 'boolean', default: true })
  luckySpinReminder: boolean;

  // Tùy chọn: Ngày lễ & sự kiện đặc biệt cả nước (20/11, 20/10, 8/3, Tết...)
  @Column({ name: 'remind_special_holidays', type: 'boolean', default: true })
  remindSpecialHolidays: boolean;

  @Column({
    name: 'special_holiday_remind_time',
    type: 'varchar',
    length: 5,
    default: '08:00',
  })
  specialHolidayRemindTime: string;

  @Column({ name: 'special_holiday_days_before', type: 'smallint', default: 3 })
  specialHolidayDaysBefore: number;

  // Kênh nhận thông báo
  @Column({ name: 'channel_web_push', type: 'boolean', default: true })
  channelWebPush: boolean;

  @Column({ name: 'channel_email', type: 'boolean', default: true })
  channelEmail: boolean;

  @Column({ name: 'channel_in_app', type: 'boolean', default: true })
  channelInApp: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
