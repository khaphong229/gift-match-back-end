import {
  Check,
  Column,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Bảng `user_wallet` (billing_db). PK = `user_id` (tham chiếu logic tới user-service, không FK chéo DB).
 * Ví mới theo DDL có `coin_balance = 0` (không phải 100 như mock in-memory cũ).
 */
@Entity({ name: 'user_wallet' })
@Check('user_wallet_coin_balance_check', '"coin_balance" >= 0')
export class UserWalletEntity {
  /** External reference: user-service `user.id`. */
  @PrimaryColumn({
    name: 'user_id',
    type: 'integer',
    primaryKeyConstraintName: 'user_wallet_pkey',
  })
  userId: number;

  @Column({ name: 'coin_balance', type: 'integer', default: 0 })
  coinBalance: number;

  @Column({ name: 'current_streak', type: 'integer', default: 0 })
  currentStreak: number;

  /** Ngày lịch `YYYY-MM-DD` (Asia/Ho_Chi_Minh ở tầng ứng dụng). */
  @Column({ name: 'last_checkin_date', type: 'date', nullable: true })
  lastCheckinDate: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
