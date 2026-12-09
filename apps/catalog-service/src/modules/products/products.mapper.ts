import {
  normalizeCatalogAffiliateUrl,
  normalizeCatalogImageUrl,
} from '../../common/utils/catalog-url.util';
import { GiftMeaningEntity, ProductEntity, TagEntity } from '../../entities';
import {
  CatalogMeaningSummary,
  CatalogTagSummary,
} from '../taxonomy/dto/taxonomy.dto';
import { CatalogProductItem } from './dto/products.dto';

const TAG_CATEGORY_SORT_PRIORITY: Record<string, number> = {
  INTEREST: 0,
  OCCASION: 1,
  RELATIONSHIP: 2,
  AGE_GROUP: 3,
  LOCATION: 4,
};

function getTagCategorySortRank(category?: string | null): number {
  if (!category) return 5;
  return TAG_CATEGORY_SORT_PRIORITY[category.toUpperCase()] ?? 5;
}

export function toCatalogProductItem(
  entity: ProductEntity,
  includeInactive = false,
): CatalogProductItem {
  const activeTags: CatalogTagSummary[] = (entity.productTags ?? [])
    .map((pt) => pt.tag)
    .filter((tag): tag is TagEntity =>
      Boolean(tag && (includeInactive || tag.isActive)),
    )
    .map((tag) => ({
      id: tag.id,
      name: tag.name,
      slug: tag.slug,
      category: tag.category,
      isActive: tag.isActive,
    }))
    .sort(
      (a, b) =>
        getTagCategorySortRank(a.category) - getTagCategorySortRank(b.category),
    );

  const activeMeanings: CatalogMeaningSummary[] = (entity.productMeanings ?? [])
    .map((pm) => pm.meaning)
    .filter((meaning): meaning is GiftMeaningEntity =>
      Boolean(meaning && (includeInactive || meaning.isActive)),
    )
    .map((meaning) => ({
      id: meaning.id,
      name: meaning.name,
      slug: meaning.slug,
      description: meaning.description,
      defaultQuote: meaning.defaultQuote,
      isActive: meaning.isActive,
    }));

  const normalizedThumbnailUrl = normalizeCatalogImageUrl(entity.thumbnailUrl);
  const rawImages =
    Array.isArray(entity.images) && entity.images.length > 0
      ? entity.images
      : [entity.thumbnailUrl];
  const normalizedImages = Array.from(
    new Set(
      rawImages
        .map((url) => normalizeCatalogImageUrl(url))
        .filter((url) => url.length > 0),
    ),
  );
  if (normalizedImages.length === 0 && normalizedThumbnailUrl) {
    normalizedImages.push(normalizedThumbnailUrl);
  }
  const normalizedAffiliateUrl = normalizeCatalogAffiliateUrl(
    entity.affiliateUrl,
    entity.name,
  );

  return {
    id: entity.id,
    sku: entity.sku,
    name: entity.name,
    slug: entity.slug,
    description: entity.description ?? null,
    price: Number(entity.price),
    originalPrice:
      entity.originalPrice !== null && entity.originalPrice !== undefined
        ? Number(entity.originalPrice)
        : null,
    thumbnailUrl: normalizedThumbnailUrl,
    images: normalizedImages,
    affiliateUrl: normalizedAffiliateUrl,
    merchantSource: entity.merchantSource,
    externalItemId: entity.externalItemId ?? null,
    customMeaningText: entity.customMeaningText ?? '',
    rating: Number(entity.rating),
    reviewCount: Number(entity.reviewCount),
    clickCount: Number(entity.clickCount),
    status: entity.status,
    tagSlugs: activeTags.map((t) => t.slug),
    meaningSlugs: activeMeanings.map((m) => m.slug),
    tags: activeTags,
    meanings: activeMeanings,
    createdAt: entity.createdAt?.toISOString?.(),
    updatedAt: entity.updatedAt?.toISOString?.(),
  };
}
