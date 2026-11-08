import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { vndAmountTransformer } from '../../../common/utils/numeric.transformer';

export type JsonObject = Record<string, unknown>;

/**
 * Bảng `subscription_plan` (billing_db) — DDL init-multi-db.sql.
 * Lưu ý seed: `features` dùng snake_case (`max_recipients`, `daily_free_spins`, `bonus_coins`).
 */
@Entity({ name: 'subscription_plan' })
@Unique('subscription_plan_code_key', ['code'])
export class SubscriptionPlanEntity {
  @PrimaryGeneratedColumn('increment', {
    type: 'integer',
    primaryKeyConstraintName: 'subscription_plan_pkey',
  })
  id: number;

  @Column({ name: 'code', type: 'varchar', length: 50 })
  code: string;

  @Column({ name: 'name', type: 'varchar', length: 100 })
  name: string;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  /** NUMERIC(12,0) VND — luôn là số nguyên an toàn. */
  @Column({
    name: 'price',
    type: 'numeric',
    precision: 12,
    scale: 0,
    transformer: vndAmountTransformer,
  })
  price: number;

  @Column({ name: 'billing_cycle_days', type: 'integer' })
  billingCycleDays: number;

  /** DDL: `DEFAULT '{}'::jsonb` (TypeORM chuẩn hoá thành `'{}'`, khớp schema thực tế). */
  @Column({
    name: 'features',
    type: 'jsonb',
    default: {},
  })
  features: JsonObject;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
