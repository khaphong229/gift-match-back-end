import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { numericColumnTransformer } from '../../../utils/transformers/numeric-column.transformer';
import { RecipientEntity } from './recipient.entity';

/**
 * Lịch sử quà đã tặng cho người nhận — bảng `user_db.recipient_gift_history`.
 * `product_id` là Logical ID trỏ sang `catalog_db.product` (không có khóa ngoại chéo service).
 */
@Entity({ name: 'recipient_gift_history' })
@Index('idx_gift_history_recipient_product', ['recipientId', 'productId'])
export class RecipientGiftHistoryEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'recipient_id', type: 'int' })
  recipientId: number;

  @Column({ name: 'product_id', type: 'int', nullable: true })
  productId: number | null;

  @Column({ name: 'gift_name', type: 'varchar', length: 200 })
  giftName: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  occasion: string | null;

  @Column({ name: 'gifted_date', type: 'date', nullable: true })
  giftedDate: string | null;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 0,
    nullable: true,
    transformer: numericColumnTransformer,
  })
  price: number | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => RecipientEntity, (recipient) => recipient.giftHistory, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'recipient_id' })
  recipient?: RecipientEntity;
}
