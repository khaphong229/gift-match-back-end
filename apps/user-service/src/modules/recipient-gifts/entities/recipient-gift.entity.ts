import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { numericColumnTransformer } from '../../../utils/transformers/numeric-column.transformer';
import { RecipientEntity } from '../../recipients/entities/recipient.entity';

export const RECIPIENT_GIFT_STATUSES = ['SAVED', 'GIFTED'] as const;
export type RecipientGiftStatus = (typeof RECIPIENT_GIFT_STATUSES)[number];

export const RECIPIENT_GIFT_SOURCES = ['CATALOG', 'MATCHING'] as const;
export type RecipientGiftSource = (typeof RECIPIENT_GIFT_SOURCES)[number];

/**
 * Quà theo người nhận — bảng `user_db.recipient_gift`, gộp "quà đã lưu để tặng" (`SAVED`)
 * và "lịch sử đã tặng" (`GIFTED`). Bấm "đã tặng" chỉ chuyển trạng thái SAVED → GIFTED (một chiều);
 * muốn tặng lại thì tạo dòng SAVED mới.
 * `product_id` là Logical ID trỏ sang `catalog_db.product` (không có khóa ngoại chéo service);
 * các cột `*_snapshot` giữ thông tin lúc lưu để lịch sử không đổi khi catalog thay đổi.
 * Mỗi người nhận chỉ có tối đa một dòng SAVED cho cùng sản phẩm (unique index một phần trong migration).
 */
@Entity({ name: 'recipient_gift' })
@Check('chk_recipient_gift_status', `"status" IN ('SAVED', 'GIFTED')`)
@Check('chk_recipient_gift_source', `"source" IN ('CATALOG', 'MATCHING')`)
@Check(
  'chk_recipient_gift_gifted_date',
  `"status" = 'SAVED' OR "gifted_date" IS NOT NULL`,
)
@Check('chk_recipient_gift_price', `"price" >= 0`)
@Index('uq_recipient_gift_saved_product', ['recipientId', 'productId'], {
  unique: true,
  where: `"status" = 'SAVED'`,
})
@Index('idx_recipient_gift_recipient_status_date', [
  'recipientId',
  'status',
  'giftedDate',
])
export class RecipientGiftEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'recipient_id', type: 'int' })
  recipientId: number;

  @Column({ type: 'varchar', length: 10, default: 'SAVED' })
  status: RecipientGiftStatus;

  @Column({ type: 'varchar', length: 10, default: 'CATALOG' })
  source: RecipientGiftSource;

  @Column({ name: 'product_id', type: 'int' })
  productId: number;

  @Column({ name: 'product_name_snapshot', type: 'varchar', length: 200 })
  productNameSnapshot: string;

  @Column({
    name: 'product_thumbnail_snapshot',
    type: 'varchar',
    length: 500,
    nullable: true,
  })
  productThumbnailSnapshot: string | null;

  @Column({ name: 'affiliate_url_snapshot', type: 'text', nullable: true })
  affiliateUrlSnapshot: string | null;

  @Column({
    name: 'merchant_source_snapshot',
    type: 'varchar',
    length: 50,
    nullable: true,
  })
  merchantSourceSnapshot: string | null;

  /** Giá lúc lưu; khi đánh dấu đã tặng thì là giá thực trả. */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 0,
    transformer: numericColumnTransformer,
  })
  price: number;

  @Column({ type: 'varchar', length: 50, nullable: true })
  occasion: string | null;

  @Column({ name: 'matching_session_id', type: 'uuid', nullable: true })
  matchingSessionId: string | null;

  @Column({
    name: 'match_score',
    type: 'numeric',
    precision: 4,
    scale: 1,
    nullable: true,
    transformer: numericColumnTransformer,
  })
  matchScore: number | null;

  @Column({ name: 'match_reasons', type: 'jsonb', default: () => "'[]'" })
  matchReasons: string[];

  @Column({ name: 'gifted_date', type: 'date', nullable: true })
  giftedDate: string | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @ManyToOne(() => RecipientEntity, (recipient) => recipient.gifts, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'recipient_id' })
  recipient?: RecipientEntity;
}
