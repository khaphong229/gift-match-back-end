import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

@Entity('recipient_event')
@Unique('uq_recipient_event_duplicate', [
  'userId',
  'recipientId',
  'eventType',
  'eventDay',
  'eventMonth',
])
export class RecipientEvent {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'user_id', type: 'int' })
  @Index('idx_event_user_id')
  userId: number;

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
  recipientRelationship?: string | null;

  @Column({ type: 'varchar', length: 150 })
  title: string;

  @Column({ name: 'event_type', type: 'varchar', length: 40 })
  eventType: string;

  @Column({
    name: 'calendar_type',
    type: 'varchar',
    length: 10,
    default: 'SOLAR',
  })
  calendarType: 'SOLAR' | 'LUNAR';

  @Column({ name: 'event_day', type: 'smallint' })
  eventDay: number;

  @Column({ name: 'event_month', type: 'smallint' })
  eventMonth: number;

  @Column({ name: 'event_year', type: 'smallint', nullable: true })
  eventYear?: number | null;

  @Column({
    name: 'is_leap_lunar_month',
    type: 'boolean',
    default: false,
  })
  isLeapLunarMonth: boolean;

  @Column({ name: 'repeat_yearly', type: 'boolean', default: true })
  repeatYearly: boolean;

  @Column({ name: 'next_occurrence_solar', type: 'date' })
  @Index('idx_event_active_next_solar')
  nextOccurrenceSolar: string;

  @Column({
    name: 'remind_days_before',
    type: 'int',
    array: true,
    default: [7, 3, 1],
  })
  remindDaysBefore: number[];

  @Column({ name: 'remind_time', type: 'time', default: '08:00:00' })
  remindTime: string;

  @Column({
    name: 'notify_channels',
    type: 'varchar',
    array: true,
    default: ['WEB_PUSH', 'EMAIL'],
  })
  notifyChannels: string[];

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @Column({ type: 'text', nullable: true })
  notes?: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
