import { Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { ProductEntity } from './product.entity';
import { TagEntity } from './tag.entity';

@Entity({ name: 'product_tag' })
export class ProductTagEntity {
  @PrimaryColumn({ name: 'product_id', type: 'int' })
  productId: number;

  @PrimaryColumn({ name: 'tag_id', type: 'int' })
  tagId: number;

  @ManyToOne(() => ProductEntity, (product) => product.productTags, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'product_id' })
  product: ProductEntity;

  @ManyToOne(() => TagEntity, (tag) => tag.productTags, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'tag_id' })
  tag: TagEntity;
}
