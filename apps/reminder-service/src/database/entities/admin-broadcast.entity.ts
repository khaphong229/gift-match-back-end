import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Bảng `admin_broadcast` (reminder_db) — thông báo hàng loạt Admin lên lịch */
@Entity('admin_broadcast')
export class AdminBroadcastEntity {
  @PrimaryColumn({ type: 'varchar', length: 60 })
  id: string;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'text' })
  body: string;

  @Column({ name: 'remind_date', type: 'date' })
  date: string;

  @Column({ name: 'remind_time', type: 'varchar', length: 5 })
  remindTime: string;

  @Column({ name: 'scheduled_at', type: 'timestamptz' })
  scheduledAt: Date;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
