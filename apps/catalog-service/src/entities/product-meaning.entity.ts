import { Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { GiftMeaningEntity } from './gift-meaning.entity';
import { ProductEntity } from './product.entity';

@Entity({ name: 'product_meaning' })
export class ProductMeaningEntity {
  @PrimaryColumn({ name: 'product_id', type: 'int' })
  productId: number;

  @PrimaryColumn({ name: 'meaning_id', type: 'int' })
  meaningId: number;

  @ManyToOne(() => ProductEntity, (product) => product.productMeanings, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'product_id' })
  product: ProductEntity;

  @ManyToOne(() => GiftMeaningEntity, (meaning) => meaning.productMeanings, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'meaning_id' })
  meaning: GiftMeaningEntity;
}
