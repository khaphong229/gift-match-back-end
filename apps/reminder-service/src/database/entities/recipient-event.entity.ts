import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import { timeToHHmm } from './column-transformers';

/**
 * Bảng `recipient_event` (reminder_db) — sự kiện tặng quà của người dùng.
 * `user_id`, `recipient_id` chỉ là ID logic trỏ sang user_db (SVC-1):
 * KHÔNG có khóa ngoại vật lý chéo database (Database-per-Service), tên người nhận lưu snapshot.
 */
@Entity('recipient_event')
@Index('idx_event_active_next_solar', ['isActive', 'nextOccurrenceSolar'])
export class RecipientEventEntity {
  /** Id do service cấp (ReminderStore.nextEventId) để bộ nhớ và DB luôn cùng id */
  @PrimaryColumn({ type: 'int' })
  id: number;

  /** Logical ID → user_db.user (SVC-1) */
  @Column({ name: 'user_id', type: 'int' })
  @Index('idx_event_user_id')
  userId: number;

  @Column({ name: 'user_email', type: 'varchar', length: 150, nullable: true })
  userEmail: string | null;

  /** Logical ID → user_db.recipient (SVC-1); 0 = người nhận mới chưa có hồ sơ */
  @Column({ name: 'recipient_id', type: 'int' })
  @Index('idx_event_recipient_id')
  recipientId: number;

  @Column({ name: 'recipient_name_snapshot', type: 'varchar', length: 100 })
  recipientNameSnapshot: string;

  @Column({
    name: 'recipient_relationship',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  recipientRelationship: string | null;

  @Column({ type: 'varchar', length: 150 })
  title: string;

  @Column({ name: 'event_type', type: 'varchar', length: 40 })
  eventType: string;

  @Column({ name: 'calendar_type', type: 'varchar', length: 10 })
  calendarType: string;

  @Column({ name: 'event_day', type: 'smallint' })
  eventDay: number;

  @Column({ name: 'event_month', type: 'smallint' })
  eventMonth: number;

  @Column({ name: 'event_year', type: 'smallint', nullable: true })
  eventYear: number | null;

  @Column({ name: 'is_leap_lunar_month', type: 'boolean', default: false })
  isLeapLunarMonth: boolean;

  @Column({ name: 'repeat_yearly', type: 'boolean', default: true })
  repeatYearly: boolean;

  @Column({ name: 'next_occurrence_solar', type: 'date' })
  nextOccurrenceSolar: string;

  @Column({ name: 'remind_days_before', type: 'int', array: true })
  remindDaysBefore: number[];

  @Column({ name: 'remind_time', type: 'time', transformer: timeToHHmm })
  remindTime: string;

  @Column({ name: 'notify_channels', type: 'varchar', array: true })
  notifyChannels: string[];

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @Column({ name: 'gift_prepared', type: 'boolean', default: false })
  giftPrepared: boolean;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ name: 'schedule_changed_at', type: 'timestamptz', nullable: true })
  scheduleChangedAt: Date | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
