import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import {
  DiscoveryCollectionEntity,
  DiscoveryCollectionItemEntity,
  GiftMeaningEntity,
  ProductEntity,
  ProductMeaningEntity,
  ProductTagEntity,
  TagEntity,
} from '../../entities';
import {
  SEED_DISCOVERY_COLLECTIONS,
  SEED_MEANINGS,
  SEED_PRODUCTS,
  SEED_TAGS,
} from '../../seed/catalog-seed.data';

@Injectable()
export class CatalogSeedService implements OnModuleInit {
  private readonly logger = new Logger(CatalogSeedService.name);

  constructor(
    @InjectRepository(ProductEntity)
    private readonly productRepo: Repository<ProductEntity>,
    @InjectRepository(TagEntity)
    private readonly tagRepo: Repository<TagEntity>,
    @InjectRepository(GiftMeaningEntity)
    private readonly meaningRepo: Repository<GiftMeaningEntity>,
    @InjectRepository(ProductTagEntity)
    private readonly productTagRepo: Repository<ProductTagEntity>,
    @InjectRepository(ProductMeaningEntity)
    private readonly productMeaningRepo: Repository<ProductMeaningEntity>,
    @InjectRepository(DiscoveryCollectionEntity)
    private readonly discoveryCollectionRepo: Repository<DiscoveryCollectionEntity>,
    @InjectRepository(DiscoveryCollectionItemEntity)
    private readonly discoveryCollectionItemRepo: Repository<DiscoveryCollectionItemEntity>,
    @Optional()
    @InjectDataSource()
    private readonly dataSource?: DataSource,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.dataSource?.isInitialized) {
      return;
    }
    try {
      const existingProductCount = await this.productRepo.count({
        withDeleted: true,
      });
      if (
        existingProductCount > 0 &&
        process.env.CATALOG_FORCE_AUTO_SEED !== 'true'
      ) {
        return;
      }
      await this.seedCatalogIdempotently();
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(
        `Bỏ qua auto-seed catalog_db khi khởi động (cần chạy migration nếu chưa có bảng): ${reason}`,
      );
    }
  }

  async seedCatalogIdempotently(): Promise<void> {
    if (this.dataSource?.isInitialized) {
      await this.dataSource.query(
        "SELECT setval(pg_get_serial_sequence('tag', 'id'), COALESCE((SELECT MAX(id) FROM tag), 1), (SELECT COUNT(*) > 0 FROM tag))",
      );
      await this.dataSource.query(
        "SELECT setval(pg_get_serial_sequence('gift_meaning', 'id'), COALESCE((SELECT MAX(id) FROM gift_meaning), 1), (SELECT COUNT(*) > 0 FROM gift_meaning))",
      );
      await this.dataSource.query(
        "SELECT setval(pg_get_serial_sequence('product', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM product), 1), 105))",
      );
      await this.dataSource.query(
        "SELECT setval(pg_get_serial_sequence('discovery_collection', 'id'), COALESCE((SELECT MAX(id) FROM discovery_collection), 1), (SELECT COUNT(*) > 0 FROM discovery_collection))",
      );
    }

    const existingTags = await this.tagRepo.find();
    const existingTagSlugs = new Set(existingTags.map((t) => t.slug));
    const missingTags = SEED_TAGS.filter((t) => !existingTagSlugs.has(t.slug));
    if (missingTags.length > 0) {
      await this.tagRepo
        .createQueryBuilder()
        .insert()
        .into(TagEntity)
        .values(
          missingTags.map((t) => ({
            name: t.name,
            slug: t.slug,
            category: t.category,
            isActive: true,
          })),
        )
        .orIgnore()
        .execute();
    }

    const existingMeanings = await this.meaningRepo.find();
    const existingMeaningSlugs = new Set(existingMeanings.map((m) => m.slug));
    const missingMeanings = SEED_MEANINGS.filter(
      (m) => !existingMeaningSlugs.has(m.slug),
    );
    if (missingMeanings.length > 0) {
      await this.meaningRepo
        .createQueryBuilder()
        .insert()
        .into(GiftMeaningEntity)
        .values(
          missingMeanings.map((m) => ({
            name: m.name,
            slug: m.slug,
            description: m.description,
            defaultQuote: m.defaultQuote,
            isActive: true,
          })),
        )
        .orIgnore()
        .execute();
    }

    const existingProducts = await this.productRepo.find({ withDeleted: true });
    const existingSkus = new Set(
      existingProducts.map((p) => p.sku.toUpperCase()),
    );
    const existingProductIds = new Set(existingProducts.map((p) => p.id));
    const missingProducts = SEED_PRODUCTS.filter(
      (p) => !existingSkus.has(p.sku.toUpperCase()),
    );
    if (missingProducts.length > 0) {
      await this.productRepo
        .createQueryBuilder()
        .insert()
        .into(ProductEntity)
        .values(
          missingProducts.map((p) => ({
            ...(existingProductIds.has(p.id) ? {} : { id: p.id }),
            sku: p.sku,
            name: p.name,
            slug: p.slug,
            description: p.description,
            price: p.price,
            originalPrice: p.originalPrice,
            thumbnailUrl: p.thumbnailUrl,
            images: p.images,
            affiliateUrl: p.affiliateUrl,
            merchantSource: p.merchantSource,
            customMeaningText: p.customMeaningText,
            rating: p.rating,
            reviewCount: p.reviewCount,
            clickCount: p.clickCount,
            status: p.status,
          })),
        )
        .orIgnore()
        .execute();
      if (this.dataSource) {
        await this.dataSource.query(
          "SELECT setval(pg_get_serial_sequence('product', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM product), 1), 105))",
        );
      }
    }

    const allTags = await this.tagRepo.find();
    const tagIdBySlug = new Map(allTags.map((t) => [t.slug, t.id]));
    const allMeanings = await this.meaningRepo.find();
    const meaningIdBySlug = new Map(allMeanings.map((m) => [m.slug, m.id]));
    const allProducts = await this.productRepo.find({ withDeleted: true });
    const productIdBySku = new Map(
      allProducts.map((p) => [p.sku.toUpperCase(), p.id]),
    );

    const productTagValues: Array<{ productId: number; tagId: number }> = [];
    const productMeaningValues: Array<{
      productId: number;
      meaningId: number;
    }> = [];

    for (const seedProduct of SEED_PRODUCTS) {
      const productId = productIdBySku.get(seedProduct.sku.toUpperCase());
      if (!productId) {
        continue;
      }
      for (const tagSlug of seedProduct.tagSlugs) {
        const tagId = tagIdBySlug.get(tagSlug);
        if (tagId) {
          productTagValues.push({ productId, tagId });
        }
      }
      for (const meaningSlug of seedProduct.meaningSlugs) {
        const meaningId = meaningIdBySlug.get(meaningSlug);
        if (meaningId) {
          productMeaningValues.push({ productId, meaningId });
        }
      }
    }

    if (productTagValues.length > 0) {
      await this.productTagRepo
        .createQueryBuilder()
        .insert()
        .into(ProductTagEntity)
        .values(productTagValues)
        .orIgnore()
        .execute();
    }

    if (productMeaningValues.length > 0) {
      await this.productMeaningRepo
        .createQueryBuilder()
        .insert()
        .into(ProductMeaningEntity)
        .values(productMeaningValues)
        .orIgnore()
        .execute();
    }

    const existingCollections = await this.discoveryCollectionRepo.find();
    const existingSectionTypes = new Set(
      existingCollections.map((c) => c.sectionType),
    );
    const missingCollections = SEED_DISCOVERY_COLLECTIONS.filter(
      (c) => !existingSectionTypes.has(c.sectionType),
    );
    if (missingCollections.length > 0) {
      await this.discoveryCollectionRepo
        .createQueryBuilder()
        .insert()
        .into(DiscoveryCollectionEntity)
        .values(
          missingCollections.map((c) => ({
            sectionType: c.sectionType,
            title: c.title,
            subtitle: c.subtitle,
            meaningId: c.meaningSlug
              ? (meaningIdBySlug.get(c.meaningSlug) ?? null)
              : null,
            maxPriceFilter: c.maxPriceFilter,
            sortOrder: c.sortOrder,
            isActive: true,
          })),
        )
        .orIgnore()
        .execute();
    }

    const allCollections = await this.discoveryCollectionRepo.find();
    const collectionIdBySection = new Map(
      allCollections.map((c) => [c.sectionType, c.id]),
    );
    const collectionItemValues: Array<{
      collectionId: number;
      productId: number;
      sortOrder: number;
    }> = [];

    for (const seedCol of SEED_DISCOVERY_COLLECTIONS) {
      const collectionId = collectionIdBySection.get(seedCol.sectionType);
      if (!collectionId) {
        continue;
      }
      seedCol.productSkus.forEach((sku, index) => {
        const productId = productIdBySku.get(sku.toUpperCase());
        if (productId) {
          collectionItemValues.push({
            collectionId,
            productId,
            sortOrder: index + 1,
          });
        }
      });
    }

    if (collectionItemValues.length > 0) {
      await this.discoveryCollectionItemRepo
        .createQueryBuilder()
        .insert()
        .into(DiscoveryCollectionItemEntity)
        .values(collectionItemValues)
        .orIgnore()
        .execute();
    }
  }
}
