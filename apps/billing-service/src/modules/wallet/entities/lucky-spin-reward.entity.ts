import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  DbNumericValue,
  numericTransformer,
} from '../../../common/utils/numeric.transformer';

/**
 * Bảng `lucky_spin_reward` (billing_db) — cấu hình ô vòng quay.
 * `probability_weight` NUMERIC(5,2): giữ dạng string nếu có phần lẻ để không sai số float.
 * Seed: 4 ô trọng số 45/25/10/20.
 */
@Entity({ name: 'lucky_spin_reward' })
export class LuckySpinRewardEntity {
  @PrimaryGeneratedColumn('increment', {
    type: 'integer',
    primaryKeyConstraintName: 'lucky_spin_reward_pkey',
  })
  id: number;

  @Column({ name: 'label', type: 'varchar', length: 100 })
  label: string;

  @Column({ name: 'reward_type', type: 'varchar', length: 20, default: 'COIN' })
  rewardType: string;

  @Column({ name: 'coin_amount', type: 'integer', default: 0 })
  coinAmount: number;

  @Column({
    name: 'probability_weight',
    type: 'numeric',
    precision: 5,
    scale: 2,
    transformer: numericTransformer,
  })
  probabilityWeight: DbNumericValue;

  @Column({ name: 'sort_order', type: 'smallint', default: 0 })
  sortOrder: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
