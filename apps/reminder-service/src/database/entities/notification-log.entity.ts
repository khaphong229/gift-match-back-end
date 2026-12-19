import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import type { SuggestedProduct } from '../../common/types/reminder.types';
import { bigintToNumber } from './column-transformers';

/** Tiến độ nhắc tại thời điểm ghi log (chỉ để hiển thị trên Admin) */
export interface NotificationProgressSnapshot {
  eventDate?: string | null;
  remindMilestones?: string | null;
  remindersRemaining?: number | null;
  totalReminders?: number | null;
  nextReminderAt?: string | null;
}

/**
 * Bảng `notification_log` (reminder_db) — mỗi dòng là 1 lượt gửi qua 1 kênh (IN_APP / EMAIL / WEB_PUSH),
 * hoặc 1 lượt "đang chờ gửi" (PENDING). `event_id` là FK nội bộ cùng DB tới recipient_event
 * (ON DELETE SET NULL để giữ lịch sử khi xóa sự kiện).
 */
@Entity('notification_log')
@Index('idx_notification_user_channel', ['userId', 'channel'])
@Index('idx_notification_event_status', ['eventId', 'sendStatus'])
@Index('idx_notification_campaign_date', ['campaign', 'occurrenceDate'])
export class NotificationLogEntity {
  @PrimaryColumn({ type: 'bigint', transformer: bigintToNumber })
  id: number;

  @Column({ name: 'user_id', type: 'int' })
  userId: number;

  @Column({ name: 'event_id', type: 'int', nullable: true })
  eventId: number | null;

  @Column({
    name: 'target_email',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  targetEmail: string | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  campaign: string | null;

  @Column({ name: 'broadcast_id', type: 'varchar', length: 60, nullable: true })
  broadcastId: string | null;

  @Column({ name: 'holiday_key', type: 'varchar', length: 40, nullable: true })
  holidayKey: string | null;

  @Column({ name: 'occurrence_date', type: 'date', nullable: true })
  occurrenceDate: string | null;

  @Column({ name: 'days_before', type: 'smallint', nullable: true })
  daysBefore: number | null;

  @Column({ type: 'varchar', length: 20 })
  channel: string;

  @Column({ type: 'varchar', length: 20 })
  category: string;

  @Column({ name: 'icon_type', type: 'varchar', length: 30 })
  iconType: string;

  @Column({ type: 'text' })
  title: string;

  @Column({ type: 'text' })
  body: string;

  @Column({ name: 'action_url', type: 'text', nullable: true })
  actionUrl: string | null;

  @Column({ name: 'action_label', type: 'varchar', length: 60, nullable: true })
  actionLabel: string | null;

  @Column({ name: 'is_mandatory', type: 'boolean', default: false })
  isMandatory: boolean;

  @Column({ name: 'suggested_products', type: 'jsonb', nullable: true })
  suggestedProducts: SuggestedProduct[] | null;

  @Column({ name: 'send_status', type: 'varchar', length: 20 })
  sendStatus: string;

  @Column({ name: 'retry_count', type: 'int', default: 0 })
  retryCount: number;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @Column({ name: 'fallback_reason', type: 'text', nullable: true })
  fallbackReason: string | null;

  @Column({ name: 'event_title', type: 'text', nullable: true })
  eventTitle: string | null;

  @Column({ name: 'recipient_name', type: 'text', nullable: true })
  recipientName: string | null;

  @Column({ name: 'user_note', type: 'text', nullable: true })
  userNote: string | null;

  @Column({ type: 'jsonb', nullable: true })
  progress: NotificationProgressSnapshot | null;

  @Column({ name: 'is_read', type: 'boolean', default: false })
  isRead: boolean;

  @Column({ name: 'scheduled_at', type: 'timestamptz', nullable: true })
  scheduledAt: Date | null;

  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true })
  sentAt: Date | null;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt: Date | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
