import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { UserWalletEntity } from './user-wallet.entity';

/**
 * Bảng `daily_checkin` (billing_db). UNIQUE(user_id, checkin_date) chống điểm danh 2 lần/ngày ở tầng DB.
 */
@Entity({ name: 'daily_checkin' })
@Unique('uq_daily_checkin_user_date', ['userId', 'checkinDate'])
export class DailyCheckinEntity {
  @PrimaryGeneratedColumn('increment', {
    type: 'integer',
    primaryKeyConstraintName: 'daily_checkin_pkey',
  })
  id: number;

  @Column({ name: 'user_id', type: 'integer' })
  userId: number;

  @ManyToOne(() => UserWalletEntity, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'userId',
    foreignKeyConstraintName: 'daily_checkin_user_id_fkey',
  })
  wallet?: UserWalletEntity;

  /** Ngày lịch `YYYY-MM-DD`. */
  @Column({ name: 'checkin_date', type: 'date' })
  checkinDate: string;

  @Column({ name: 'streak_day', type: 'smallint' })
  streakDay: number;

  @Column({ name: 'coins_earned', type: 'integer' })
  coinsEarned: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
