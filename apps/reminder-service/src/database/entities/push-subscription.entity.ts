import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/** Bảng `push_subscription` (reminder_db) — thiết bị trình duyệt đăng ký Web Push */
@Entity('push_subscription')
@Index('idx_push_subscription_user', ['userId', 'isActive'])
export class PushSubscriptionEntity {
  @PrimaryColumn({ type: 'int' })
  id: number;

  @Column({ name: 'user_id', type: 'int' })
  userId: number;

  @Column({ name: 'user_email', type: 'varchar', length: 150, nullable: true })
  userEmail: string | null;

  @Column({ type: 'text', unique: true })
  endpoint: string;

  @Column({ name: 'p256dh_key', type: 'text' })
  p256dhKey: string;

  @Column({ name: 'auth_key', type: 'text' })
  authKey: string;

  @Column({ name: 'user_agent', type: 'text', nullable: true })
  userAgent: string | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @Column({ name: 'gone_at', type: 'timestamptz', nullable: true })
  goneAt: Date | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
