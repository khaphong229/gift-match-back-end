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
import { LEGACY_ENGLISH_TO_VIETNAMESE_RELATIONSHIP_SLUG } from '../../common/utils/catalog-url.util';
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
        if (process.env.NODE_ENV !== 'test') {
          await this.normalizeExistingCatalogData();
        }
        return;
      }
      await this.seedCatalogIdempotently();
      if (process.env.NODE_ENV !== 'test') {
        await this.normalizeExistingCatalogData();
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(
        `Bỏ qua auto-seed catalog_db khi khởi động (cần chạy migration nếu chưa có bảng): ${reason}`,
      );
    }
  }

  /**
   * Chuẩn hóa dữ liệu catalog sẵn có một cách idempotent khi khởi động:
   * - Đảm bảo đủ 6 nhóm Độ tuổi (`AGE_GROUP`)
   * - Hợp nhất category cũ `RECIPIENT` -> `RELATIONSHIP`
   * - Đồng bộ liên kết `product_tag` từ slug tiếng Anh cũ sang slug tiếng Việt
   * - Backfill tag độ tuổi cho các sản phẩm chưa gắn `AGE_GROUP`
   * - Chuyển URL ảnh Shopee CDN cũ `cf.shopee.vn/file/` sang `down-vn.img.susercontent.com/file/`
   */
  async normalizeExistingCatalogData(): Promise<void> {
    if (!this.dataSource?.isInitialized) {
      return;
    }
    try {
      await this.dataSource.query(
        "SELECT setval(pg_get_serial_sequence('tag', 'id'), COALESCE((SELECT MAX(id) FROM tag), 1), (SELECT COUNT(*) > 0 FROM tag))",
      );

      const canonicalAgeTags = [
        { name: 'Dưới 18 tuổi', slug: 'under_18', category: 'AGE_GROUP' },
        { name: '18-25 tuổi', slug: '18_25', category: 'AGE_GROUP' },
        { name: '26-35 tuổi', slug: '26_35', category: 'AGE_GROUP' },
        { name: '36-45 tuổi', slug: '36_45', category: 'AGE_GROUP' },
        { name: '46-60 tuổi', slug: '46_60', category: 'AGE_GROUP' },
        { name: 'Trên 60 tuổi', slug: 'over_60', category: 'AGE_GROUP' },
      ];
      await this.tagRepo
        .createQueryBuilder()
        .insert()
        .into(TagEntity)
        .values(canonicalAgeTags.map((t) => ({ ...t, isActive: true })))
        .orIgnore()
        .execute();

      await this.dataSource.query(
        `UPDATE tag SET category = 'RELATIONSHIP' WHERE UPPER(category) = 'RECIPIENT'`,
      );

      for (const [legacyEnSlug, viSlug] of Object.entries(
        LEGACY_ENGLISH_TO_VIETNAMESE_RELATIONSHIP_SLUG,
      )) {
        await this.dataSource.query(
          `INSERT INTO product_tag (product_id, tag_id)
           SELECT pt.product_id, vi.id
           FROM product_tag pt
           INNER JOIN tag en ON en.id = pt.tag_id AND en.slug = $1
           INNER JOIN tag vi ON vi.slug = $2 AND vi.is_active = true
           ON CONFLICT DO NOTHING`,
          [legacyEnSlug, viSlug],
        );
      }

      // Backfill nhóm Độ tuổi cho sản phẩm chưa có bất kỳ tag AGE_GROUP nào
      const ageRulePairs: Array<[string[], string[]]> = [
        [
          ['me', 'mother', 'bo', 'father'],
          ['46_60', 'over_60'],
        ],
        [
          ['sep', 'boss', 'thay-co', 'teacher'],
          ['36_45', '46_60'],
        ],
        [
          ['dong-nghiep', 'colleague'],
          ['26_35', '36_45'],
        ],
        [
          ['nguoi-yeu', 'partner', 'ban-be', 'friend'],
          ['18_25', '26_35'],
        ],
        [
          ['do-choi', 'gau-bong', 'sach', 'phu-kien'],
          ['under_18', '18_25'],
        ],
      ];
      for (const [sourceSlugs, targetAgeSlugs] of ageRulePairs) {
        await this.dataSource.query(
          `INSERT INTO product_tag (product_id, tag_id)
           SELECT DISTINCT pt.product_id, age_t.id
           FROM product_tag pt
           INNER JOIN tag src_t ON src_t.id = pt.tag_id AND src_t.slug = ANY($1)
           INNER JOIN tag age_t ON age_t.slug = ANY($2) AND age_t.category = 'AGE_GROUP'
           ON CONFLICT DO NOTHING`,
          [sourceSlugs, targetAgeSlugs],
        );
      }

      // Sản phẩm vẫn chưa có AGE_GROUP nào -> gán mặc định 18_25 & 26_35 để bộ lọc độ tuổi không bỏ sót
      await this.dataSource.query(
        `INSERT INTO product_tag (product_id, tag_id)
         SELECT p.id, age_t.id
         FROM product p
         CROSS JOIN tag age_t
         WHERE p.status = 'ACTIVE'
           AND age_t.category = 'AGE_GROUP'
           AND age_t.slug IN ('18_25', '26_35')
           AND NOT EXISTS (
             SELECT 1
             FROM product_tag pt_existing
             INNER JOIN tag t_existing ON t_existing.id = pt_existing.tag_id
             WHERE pt_existing.product_id = p.id
               AND t_existing.category = 'AGE_GROUP'
           )
         ON CONFLICT DO NOTHING`,
      );

      await this.dataSource.query(
        `UPDATE product
         SET thumbnail_url = REGEXP_REPLACE(thumbnail_url, '^https?://cf\\.shopee\\.vn/file/', 'https://down-vn.img.susercontent.com/file/', 'i')
         WHERE thumbnail_url ~* '^https?://cf\\.shopee\\.vn/file/'`,
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(
        `Bỏ qua bước chuẩn hóa dữ liệu catalog khi khởi động: ${reason}`,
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
