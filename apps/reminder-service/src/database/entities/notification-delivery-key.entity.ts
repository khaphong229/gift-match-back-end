import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Bảng `notification_delivery_key` (reminder_db) — sổ idempotency.
 * Mỗi lượt gửi theo lịch có 1 khóa duy nhất, ví dụ `EVENT:12:2026-12-15:3:EMAIL`.
 * Khóa đã có → không gửi lại, kể cả khi service khởi động lại hay Admin xóa nhật ký.
 */
@Entity('notification_delivery_key')
export class NotificationDeliveryKeyEntity {
  @PrimaryColumn({ name: 'delivery_key', type: 'text' })
  key: string;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;
}
