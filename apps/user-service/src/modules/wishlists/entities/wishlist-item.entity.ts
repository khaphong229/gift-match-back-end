import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { numericColumnTransformer } from '../../../utils/transformers/numeric-column.transformer';

/**
 * Một sản phẩm trong wishlist của người dùng (những món chính người dùng muốn được tặng).
 * `product_id` là Logical ID trỏ sang `catalog_db.product`, không có khóa ngoại chéo service;
 * các cột `*_snapshot` giữ thông tin lúc lưu để vẫn hiển thị được khi catalog-service tắt.
 */
@Entity({ name: 'wishlist_item' })
@Unique('uq_wishlist_item_user_product', ['userId', 'productId'])
export class WishlistItemEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'user_id', type: 'int' })
  userId: number;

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
    default: 'SHOPEE',
  })
  merchantSourceSnapshot: string | null;

  @Column({
    name: 'saved_price',
    type: 'numeric',
    precision: 12,
    scale: 0,
    default: 0,
    transformer: numericColumnTransformer,
  })
  savedPrice: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
