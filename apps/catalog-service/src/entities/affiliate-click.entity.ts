import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { integerNumericTransformer } from '../common/numeric.transformer';
import { ProductEntity } from './product.entity';

@Entity({ name: 'affiliate_click' })
@Index('idx_affiliate_click_product_id', ['productId'])
@Index('idx_affiliate_click_clicked_at', ['clickedAt'])
@Index('idx_affiliate_click_source_screen', ['sourceScreen'])
export class AffiliateClickEntity {
  @PrimaryColumn({
    name: 'id',
    type: 'bigint',
    generated: 'increment',
    transformer: integerNumericTransformer,
  })
  id: number;

  @Column({ name: 'product_id', type: 'int' })
  productId: number;

  /** ID người dùng từ user_db — lưu tách biệt, không tạo FK xuyên Database. */
  @Column({ name: 'user_id', type: 'int', nullable: true })
  userId: number | null;

  /** ID hồ sơ người nhận từ user_db — lưu tách biệt, không tạo FK xuyên Database. */
  @Column({ name: 'recipient_id', type: 'int', nullable: true })
  recipientId: number | null;

  @Column({ name: 'source_screen', type: 'varchar', length: 40 })
  sourceScreen: string;

  @Column({ name: 'ip_address', type: 'varchar', length: 45, nullable: true })
  ipAddress: string | null;

  @Column({ name: 'user_agent', type: 'text', nullable: true })
  userAgent: string | null;

  @CreateDateColumn({ name: 'clicked_at', type: 'timestamptz' })
  clickedAt: Date;

  @ManyToOne(() => ProductEntity, (product) => product.affiliateClicks, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'product_id' })
  product: ProductEntity;
}
