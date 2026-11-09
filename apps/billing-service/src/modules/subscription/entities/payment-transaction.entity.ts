import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { vndAmountTransformer } from '../../../common/utils/numeric.transformer';
import { JsonObject, SubscriptionPlanEntity } from './subscription-plan.entity';
import { UserSubscriptionEntity } from './user-subscription.entity';

/**
 * Bảng `payment_transaction` (billing_db).
 * - `order_code` UNIQUE, `provider_tx_id` UNIQUE (cho phép nhiều NULL).
 * - `subscription_id` FK ON DELETE SET NULL; `plan_id` FK NO ACTION.
 * - `user_id` là tham chiếu logic tới user-service.
 */
@Entity({ name: 'payment_transaction' })
@Unique('payment_transaction_order_code_key', ['orderCode'])
@Unique('payment_transaction_provider_tx_id_key', ['providerTxId'])
export class PaymentTransactionEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'payment_transaction_pkey',
  })
  id: string;

  /** External reference: user-service `user.id`. */
  @Column({ name: 'user_id', type: 'integer' })
  userId: number;

  @Column({ name: 'subscription_id', type: 'integer', nullable: true })
  subscriptionId: number | null;

  @ManyToOne(() => UserSubscriptionEntity, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({
    name: 'subscription_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'payment_transaction_subscription_id_fkey',
  })
  subscription?: UserSubscriptionEntity | null;

  @Column({ name: 'plan_id', type: 'integer' })
  planId: number;

  @ManyToOne(() => SubscriptionPlanEntity, { nullable: false })
  @JoinColumn({
    name: 'plan_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'payment_transaction_plan_id_fkey',
  })
  plan?: SubscriptionPlanEntity;

  @Column({ name: 'order_code', type: 'varchar', length: 64 })
  orderCode: string;

  @Column({
    name: 'transaction_type',
    type: 'varchar',
    length: 20,
    default: 'INITIAL',
  })
  transactionType: string;

  /** NUMERIC(12,0) VND. */
  @Column({
    name: 'amount',
    type: 'numeric',
    precision: 12,
    scale: 0,
    transformer: vndAmountTransformer,
  })
  amount: number;

  /** NUMERIC(12,0) VND, mặc định 0. */
  @Column({
    name: 'amount_paid',
    type: 'numeric',
    precision: 12,
    scale: 0,
    default: 0,
    transformer: vndAmountTransformer,
  })
  amountPaid: number;

  @Column({ name: 'provider', type: 'varchar', length: 30 })
  provider: string;

  @Column({
    name: 'provider_tx_id',
    type: 'varchar',
    length: 128,
    nullable: true,
  })
  providerTxId: string | null;

  /** DDL: `DEFAULT '{}'::jsonb`, cho phép NULL. */
  @Column({
    name: 'payment_data',
    type: 'jsonb',
    nullable: true,
    default: {},
  })
  paymentData: JsonObject | null;

  @Column({ name: 'status', type: 'varchar', length: 20, default: 'PENDING' })
  status: string;

  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  @Column({ name: 'raw_webhook_payload', type: 'jsonb', nullable: true })
  rawWebhookPayload: JsonObject | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
