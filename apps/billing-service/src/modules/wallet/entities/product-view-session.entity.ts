import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { UserWalletEntity } from './user-wallet.entity';

/**
 * Bảng `product_view_session` (billing_db).
 * `product_id` là tham chiếu logic tới catalog-service (không FK chéo DB).
 * DDL KHÔNG có unique giới hạn số lần thưởng/ngày — giới hạn phải xử lý ở tầng ứng dụng (policy chưa chốt).
 */
@Entity({ name: 'product_view_session' })
export class ProductViewSessionEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'product_view_session_pkey',
  })
  id: string;

  @Column({ name: 'user_id', type: 'integer' })
  userId: number;

  @ManyToOne(() => UserWalletEntity, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'userId',
    foreignKeyConstraintName: 'product_view_session_user_id_fkey',
  })
  wallet?: UserWalletEntity;

  /** External reference: catalog-service `product.id`. */
  @Column({ name: 'product_id', type: 'integer' })
  productId: number;

  /** Ngày lịch `YYYY-MM-DD`. */
  @Column({ name: 'view_date', type: 'date' })
  viewDate: string;

  @Column({ name: 'started_at', type: 'timestamptz', default: () => 'now()' })
  startedAt: Date;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @Column({ name: 'is_rewarded', type: 'boolean', default: false })
  isRewarded: boolean;
}
