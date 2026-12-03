import {
  Check,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  decimalNumericTransformer,
  integerNumericTransformer,
} from '../common/numeric.transformer';
import type { AffiliateClickEntity } from './affiliate-click.entity';
import type { DiscoveryCollectionItemEntity } from './discovery-collection-item.entity';
import type { ProductMeaningEntity } from './product-meaning.entity';
import type { ProductTagEntity } from './product-tag.entity';

export type ProductStatus = 'ACTIVE' | 'HIDDEN' | 'OUT_OF_STOCK';

@Entity({ name: 'product' })
@Check('chk_product_price_positive', 'price > 0')
@Index('idx_product_status_price', ['status', 'price'])
@Index('idx_product_status_clicks', ['status', 'clickCount'])
export class ProductEntity {
  @PrimaryGeneratedColumn({ type: 'int' })
  id: number;

  @Column({ type: 'varchar', length: 64, unique: true })
  sku: string;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'varchar', length: 220, unique: true })
  slug: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 0,
    transformer: integerNumericTransformer,
  })
  price: number;

  @Column({
    name: 'original_price',
    type: 'numeric',
    precision: 12,
    scale: 0,
    nullable: true,
    transformer: integerNumericTransformer,
  })
  originalPrice: number | null;

  @Column({ name: 'thumbnail_url', type: 'varchar', length: 500 })
  thumbnailUrl: string;

  @Column({
    type: 'jsonb',
    nullable: true,
    default: () => "'[]'::jsonb",
  })
  images: string[] | null;

  @Column({ name: 'affiliate_url', type: 'text' })
  affiliateUrl: string;

  @Column({
    name: 'merchant_source',
    type: 'varchar',
    length: 50,
    default: 'SHOPEE',
  })
  merchantSource: string;

  @Column({
    name: 'external_item_id',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  externalItemId: string | null;

  @Column({
    name: 'custom_meaning_text',
    type: 'varchar',
    length: 300,
    nullable: true,
  })
  customMeaningText: string | null;

  @Column({
    type: 'numeric',
    precision: 3,
    scale: 2,
    default: 5.0,
    transformer: decimalNumericTransformer,
  })
  rating: number;

  @Column({ name: 'review_count', type: 'int', default: 0 })
  reviewCount: number;

  @Column({ name: 'click_count', type: 'int', default: 0 })
  clickCount: number;

  @Column({ type: 'varchar', length: 20, default: 'ACTIVE' })
  status: ProductStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt: Date | null;

  @OneToMany(
    'ProductTagEntity',
    (productTag: ProductTagEntity) => productTag.product,
  )
  productTags?: ProductTagEntity[];

  @OneToMany(
    'ProductMeaningEntity',
    (productMeaning: ProductMeaningEntity) => productMeaning.product,
  )
  productMeanings?: ProductMeaningEntity[];

  @OneToMany(
    'AffiliateClickEntity',
    (affiliateClick: AffiliateClickEntity) => affiliateClick.product,
  )
  affiliateClicks?: AffiliateClickEntity[];

  @OneToMany(
    'DiscoveryCollectionItemEntity',
    (item: DiscoveryCollectionItemEntity) => item.product,
  )
  discoveryCollectionItems?: DiscoveryCollectionItemEntity[];
}
