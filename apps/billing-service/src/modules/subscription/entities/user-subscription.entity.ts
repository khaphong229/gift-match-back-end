import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { JsonObject, SubscriptionPlanEntity } from './subscription-plan.entity';

/**
 * Bảng `user_subscription` (billing_db).
 * `user_id` là tham chiếu logic tới user-service (KHÔNG có FK chéo DB).
 * DDL không có CHECK cho `status`/`preferred_provider` và không có index phụ.
 */
@Entity({ name: 'user_subscription' })
export class UserSubscriptionEntity {
  @PrimaryGeneratedColumn('increment', {
    type: 'integer',
    primaryKeyConstraintName: 'user_subscription_pkey',
  })
  id: number;

  /** External reference: user-service `user.id`. */
  @Column({ name: 'user_id', type: 'integer' })
  userId: number;

  @Column({ name: 'plan_id', type: 'integer' })
  planId: number;

  @ManyToOne(() => SubscriptionPlanEntity, { nullable: false })
  @JoinColumn({
    name: 'plan_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'user_subscription_plan_id_fkey',
  })
  plan?: SubscriptionPlanEntity;

  @Column({ name: 'status', type: 'varchar', length: 20, default: 'PENDING' })
  status: string;

  @Column({ name: 'started_at', type: 'timestamptz', nullable: true })
  startedAt: Date | null;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ name: 'auto_renew', type: 'boolean', default: true })
  autoRenew: boolean;

  @Column({ name: 'next_billing_at', type: 'timestamptz', nullable: true })
  nextBillingAt: Date | null;

  @Column({
    name: 'preferred_provider',
    type: 'varchar',
    length: 30,
    default: 'TINGEE',
  })
  preferredProvider: string;

  /** DDL: `DEFAULT '{}'::jsonb`, cho phép NULL. */
  @Column({
    name: 'renewal_metadata',
    type: 'jsonb',
    nullable: true,
    default: {},
  })
  renewalMetadata: JsonObject | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
