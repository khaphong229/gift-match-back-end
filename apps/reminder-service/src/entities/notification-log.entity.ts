import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('notification_log')
export class NotificationLog {
  @PrimaryGeneratedColumn('increment', { type: 'bigint' })
  id: number;

  @Column({ name: 'user_id', type: 'int' })
  @Index('idx_notification_user_id')
  userId: number;

  @Column({
    name: 'target_email',
    type: 'varchar',
    length: 150,
    nullable: true,
  })
  targetEmail?: string | null;

  @Column({ name: 'event_id', type: 'int', nullable: true })
  eventId?: number | null;

  /** Thông báo hàng loạt: 'DAILY_CHECKIN' | 'NATIONAL_HOLIDAY'; null với nhắc sự kiện cá nhân */
  @Column({ type: 'varchar', length: 30, nullable: true })
  @Index('idx_notification_campaign')
  campaign?: string | null;

  /** Mã ngày lễ cả nước (VD: NHA_GIAO_VIET_NAM) khi log là nhắc ngày lễ, null với nhắc sự kiện cá nhân */
  @Column({ name: 'holiday_key', type: 'varchar', length: 40, nullable: true })
  holidayKey?: string | null;

  @Column({ name: 'occurrence_date', type: 'date', nullable: true })
  occurrenceDate?: string | null;

  @Column({ name: 'days_before', type: 'smallint', nullable: true })
  daysBefore?: number | null;

  @Column({ type: 'varchar', length: 20 })
  channel: string; // 'WEB_PUSH' | 'EMAIL' | 'IN_APP'

  @Column({ type: 'varchar', length: 30, default: 'REMINDER' })
  category: string;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'text' })
  body: string;

  @Column({ name: 'action_url', type: 'varchar', length: 300, nullable: true })
  actionUrl?: string | null;

  @Column({
    name: 'action_label',
    type: 'varchar',
    length: 60,
    default: 'Xem ngay',
  })
  actionLabel?: string | null;

  @Column({
    name: 'icon_type',
    type: 'varchar',
    length: 40,
    default: 'GIGI_REMINDER',
  })
  iconType: string;

  @Column({ name: 'is_mandatory', type: 'boolean', default: false })
  isMandatory: boolean;

  @Column({
    name: 'suggested_products',
    type: 'jsonb',
    default: () => "'[]'::jsonb",
  })
  suggestedProducts: unknown[];

  @Column({
    name: 'send_status',
    type: 'varchar',
    length: 20,
    default: 'PENDING',
  })
  sendStatus: string; // 'PENDING' | 'SENT' | 'SENT_WITH_FALLBACK' | 'FAILED'

  @Column({ name: 'retry_count', type: 'int', default: 0 })
  retryCount: number;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError?: string | null;

  @Column({
    name: 'fallback_reason',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  fallbackReason?: string | null;

  @Column({ name: 'is_read', type: 'boolean', default: false })
  isRead: boolean;

  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true })
  sentAt?: Date | null;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt?: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
