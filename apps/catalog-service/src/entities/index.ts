import { AffiliateClickEntity } from './affiliate-click.entity';
import { DiscoveryCollectionItemEntity } from './discovery-collection-item.entity';
import { DiscoveryCollectionEntity } from './discovery-collection.entity';
import { GiftMeaningEntity } from './gift-meaning.entity';
import { ProductMeaningEntity } from './product-meaning.entity';
import { ProductTagEntity } from './product-tag.entity';
import { ProductEntity } from './product.entity';
import { TagEntity } from './tag.entity';

export {
  AffiliateClickEntity,
  DiscoveryCollectionEntity,
  DiscoveryCollectionItemEntity,
  GiftMeaningEntity,
  ProductEntity,
  ProductMeaningEntity,
  ProductTagEntity,
  TagEntity,
};

export const CATALOG_ENTITIES = [
  TagEntity,
  GiftMeaningEntity,
  ProductEntity,
  ProductTagEntity,
  ProductMeaningEntity,
  AffiliateClickEntity,
  DiscoveryCollectionEntity,
  DiscoveryCollectionItemEntity,
] as const;
