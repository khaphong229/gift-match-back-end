import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import {
  DbNumericValue,
  integerNumericTransformer,
} from '../../../common/utils/numeric.transformer';
import { LuckySpinRewardEntity } from './lucky-spin-reward.entity';
import { UserWalletEntity } from './user-wallet.entity';

/**
 * Bảng `lucky_spin_log` (billing_db).
 * DDL KHÔNG có unique giới hạn lượt quay/ngày — giới hạn xử lý ở tầng ứng dụng (policy chưa chốt).
 */
@Entity({ name: 'lucky_spin_log' })
export class LuckySpinLogEntity {
  @PrimaryColumn({
    name: 'id',
    type: 'bigint',
    generated: 'increment',
    transformer: integerNumericTransformer,
    primaryKeyConstraintName: 'lucky_spin_log_pkey',
  })
  id: DbNumericValue;

  @Column({ name: 'user_id', type: 'integer' })
  userId: number;

  @ManyToOne(() => UserWalletEntity, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'userId',
    foreignKeyConstraintName: 'lucky_spin_log_user_id_fkey',
  })
  wallet?: UserWalletEntity;

  @Column({ name: 'reward_id', type: 'integer' })
  rewardId: number;

  @ManyToOne(() => LuckySpinRewardEntity, { nullable: false })
  @JoinColumn({
    name: 'reward_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'lucky_spin_log_reward_id_fkey',
  })
  reward?: LuckySpinRewardEntity;

  /** Ngày lịch `YYYY-MM-DD`. */
  @Column({ name: 'spin_date', type: 'date' })
  spinDate: string;

  @Column({ name: 'coins_won', type: 'integer', default: 0 })
  coinsWon: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
