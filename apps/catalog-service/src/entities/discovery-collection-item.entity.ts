import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { DiscoveryCollectionEntity } from './discovery-collection.entity';
import { ProductEntity } from './product.entity';

@Entity({ name: 'discovery_collection_item' })
export class DiscoveryCollectionItemEntity {
  @PrimaryColumn({ name: 'collection_id', type: 'int' })
  collectionId: number;

  @PrimaryColumn({ name: 'product_id', type: 'int' })
  productId: number;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  @ManyToOne(
    () => DiscoveryCollectionEntity,
    (collection) => collection.items,
    {
      onDelete: 'CASCADE',
    },
  )
  @JoinColumn({ name: 'collection_id' })
  collection: DiscoveryCollectionEntity;

  @ManyToOne(
    () => ProductEntity,
    (product) => product.discoveryCollectionItems,
    {
      onDelete: 'CASCADE',
    },
  )
  @JoinColumn({ name: 'product_id' })
  product: ProductEntity;
}
