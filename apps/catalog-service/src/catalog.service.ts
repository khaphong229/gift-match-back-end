import { setTimeout as delay } from 'node:timers/promises';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import {
  Brackets,
  DataSource,
  In,
  QueryFailedError,
  Repository,
} from 'typeorm';
import {
  AdminListProductsQueryDto,
  CandidateProductsDto,
  CATALOG_MAX_LIST_LIMIT,
  CATALOG_MAX_PRICE_VND,
  CatalogMeaningSummary,
  CatalogProductItem,
  CatalogTagSummary,
  CreateGiftMeaningDto,
  CreateProductDto,
  CreateTagDto,
  ImportProductsCsvDto,
  ListProductsQueryDto,
  PG_INT4_MAX,
  RecordAffiliateClickDto,
  UpdateGiftMeaningDto,
  UpdateProductDto,
  UpdateTagDto,
} from './dto/catalog.dto';
import {
  AffiliateClickEntity,
  DiscoveryCollectionEntity,
  DiscoveryCollectionItemEntity,
  GiftMeaningEntity,
  ProductEntity,
  ProductMeaningEntity,
  ProductTagEntity,
  TagEntity,
} from './entities';
import { ProductStatus } from './entities/product.entity';
import {
  SEED_DISCOVERY_COLLECTIONS,
  SEED_MEANINGS,
  SEED_PRODUCTS,
  SEED_TAGS,
} from './seed/catalog-seed.data';

export interface AffiliateClickClientContext {
  userId: number | null;
  ipAddress: string | null;
  userAgent: string | null;
}

export type CandidateProductsInput = CandidateProductsDto;

export const MAX_CSV_IMPORT_ROWS = 200;

export function sanitizeCsvText(raw: string): string {
  return raw
    .split('\n')
    .map((line) => line.trim().replace(/^[=+\-@\t\r]+/, ''))
    .join('\n')
    .trim();
}

export function parseCsvRecords(
  csvContent: string,
  maxRows = MAX_CSV_IMPORT_ROWS + 1,
): string[][] {
  const normalized = csvContent
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let justClosedQuote = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"' && normalized[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
        justClosedQuote = true;
      } else {
        cell += ch;
      }
      continue;
    }

    if (justClosedQuote) {
      if (ch === ',') {
        row.push(cell.trim());
        cell = '';
        justClosedQuote = false;
      } else if (ch === '\n') {
        row.push(cell.trim());
        if (row.some((col) => col.length > 0)) {
          rows.push(row);
          if (rows.length > maxRows) {
            return rows;
          }
        }
        row = [];
        cell = '';
        justClosedQuote = false;
      } else if (ch === ' ' || ch === '\t') {
        continue;
      } else {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_CSV_FORMAT',
          message:
            'Nội dung CSV có ký tự không hợp lệ ngay sau dấu ngoặc kép đóng.',
        });
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((col) => col.length > 0)) {
        rows.push(row);
        if (rows.length > maxRows) {
          return rows;
        }
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (inQuotes) {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_CSV_FORMAT',
      message: 'Nội dung CSV có dấu ngoặc kép chưa được đóng đúng định dạng.',
    });
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((col) => col.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

export function parseProductPriceOrThrow(
  rawPrice: number | string,
  errorMessage: string,
): number {
  const numericPrice = Number(rawPrice);
  if (
    !Number.isInteger(numericPrice) ||
    numericPrice <= 0 ||
    numericPrice > CATALOG_MAX_PRICE_VND
  ) {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_PRODUCT_PRICE',
      message: errorMessage,
    });
  }
  return numericPrice;
}

export function buildUniqueProductSlug(name: string, sku: string): string {
  const skuSuffix = sku.trim().toLowerCase().slice(0, 64);
  const maxBaseLength = Math.max(16, 220 - skuSuffix.length - 1);
  const rawBase = slugifyCatalogText(name)
    .slice(0, maxBaseLength)
    .replace(/-+$/g, '');
  const base = rawBase.length > 0 ? rawBase : 'san-pham';
  return `${base}-${skuSuffix}`.slice(0, 220);
}

function getPgConstraintCode(error: unknown): string | undefined {
  if (error instanceof QueryFailedError) {
    const driverErr = error.driverError as { code?: unknown } | undefined;
    return driverErr?.code !== undefined ? String(driverErr.code) : undefined;
  }
  return undefined;
}

export function isValidPgInt4Id(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= PG_INT4_MAX
  );
}

export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

export function parseCsvFilterParam(raw?: string): string[] {
  if (!raw) {
    return [];
  }
  const unique = new Set<string>();
  for (const part of raw.split(',')) {
    const normalized = part.trim().toLowerCase();
    if (normalized.length > 0) {
      unique.add(normalized);
    }
  }
  return [...unique];
}

export function slugifyCatalogText(input: string): string {
  const ascii = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
  const slug = ascii.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug : 'san-pham';
}

export function assertHttpsUrl(
  url: string | undefined | null,
  fieldLabel: string,
): string {
  const trimmed = url?.trim() ?? '';
  if (!trimmed.startsWith('https://')) {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_PRODUCT_URL',
      message: `${fieldLabel} phải sử dụng giao thức https:// hợp lệ.`,
    });
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname) {
      throw new Error('Invalid host');
    }
    return trimmed;
  } catch {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_PRODUCT_URL',
      message: `${fieldLabel} phải là đường dẫn https:// đúng định dạng.`,
    });
  }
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
    }));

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

  const normalizedImages =
    Array.isArray(entity.images) && entity.images.length > 0
      ? entity.images
      : [entity.thumbnailUrl];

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
    thumbnailUrl: entity.thumbnailUrl,
    images: normalizedImages,
    affiliateUrl: entity.affiliateUrl,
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

@Injectable()
export class CatalogService implements OnModuleInit {
  private readonly logger = new Logger(CatalogService.name);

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
    @InjectRepository(AffiliateClickEntity)
    private readonly affiliateClickRepo: Repository<AffiliateClickEntity>,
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
      await this.seedCatalogIdempotently();
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(
        `Bỏ qua auto-seed catalog_db khi khởi động (cần chạy migration nếu chưa có bảng): ${reason}`,
      );
    }
  }

  /**
   * Upsert seed idempotent cho từng bảng trong catalog_db.
   * Kể cả khi DB mới chỉ có 3 bản ghi từ SQL cũ, các bản ghi còn thiếu
   * (tag, meaning, sản phẩm <= 100k, bảng nối, discovery) vẫn được bổ sung đủ.
   */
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

  async listProducts(
    query: ListProductsQueryDto,
  ): Promise<CatalogProductItem[]> {
    const qb = this.productRepo
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.productTags', 'pt')
      .leftJoinAndSelect('pt.tag', 'tag')
      .leftJoinAndSelect('product.productMeanings', 'pm')
      .leftJoinAndSelect('pm.meaning', 'meaning')
      .where('product.status = :status', { status: 'ACTIVE' });

    if (query.minPrice !== undefined && !Number.isNaN(Number(query.minPrice))) {
      qb.andWhere('product.price >= :minPrice', {
        minPrice: Number(query.minPrice),
      });
    }

    if (query.maxPrice !== undefined && !Number.isNaN(Number(query.maxPrice))) {
      qb.andWhere('product.price <= :maxPrice', {
        maxPrice: Number(query.maxPrice),
      });
    }

    const merchant = query.merchantSource?.trim().toUpperCase();
    if (merchant) {
      qb.andWhere('UPPER(product.merchant_source) = :merchant', { merchant });
    }

    const tagSlugs = parseCsvFilterParam(query.tag);
    if (tagSlugs.length > 0) {
      qb.andWhere(
        `EXISTS (
          SELECT 1
          FROM product_tag pt_filter
          INNER JOIN tag t_filter ON t_filter.id = pt_filter.tag_id
          WHERE pt_filter.product_id = product.id
            AND t_filter.is_active = true
            AND t_filter.slug IN (:...tagSlugs)
        )`,
        { tagSlugs },
      );
    }

    const meaningSlugs = parseCsvFilterParam(query.meaning);
    if (meaningSlugs.length > 0) {
      qb.andWhere(
        `EXISTS (
          SELECT 1
          FROM product_meaning pm_filter
          INNER JOIN gift_meaning gm_filter ON gm_filter.id = pm_filter.meaning_id
          WHERE pm_filter.product_id = product.id
            AND gm_filter.is_active = true
            AND gm_filter.slug IN (:...meaningSlugs)
        )`,
        { meaningSlugs },
      );
    }

    const keyword = query.q?.trim();
    if (keyword) {
      const searchPattern = `%${escapeLikePattern(keyword)}%`;
      qb.andWhere(
        new Brackets((searchQb) => {
          searchQb
            .where("product.name ILIKE :searchPattern ESCAPE '\\'", {
              searchPattern,
            })
            .orWhere("product.sku ILIKE :searchPattern ESCAPE '\\'", {
              searchPattern,
            })
            .orWhere(
              "product.custom_meaning_text ILIKE :searchPattern ESCAPE '\\'",
              {
                searchPattern,
              },
            )
            .orWhere("product.description ILIKE :searchPattern ESCAPE '\\'", {
              searchPattern,
            })
            .orWhere(
              `EXISTS (
                SELECT 1
                FROM product_meaning pm_q
                INNER JOIN gift_meaning gm_q ON gm_q.id = pm_q.meaning_id
                WHERE pm_q.product_id = product.id
                  AND gm_q.is_active = true
                  AND (
                    gm_q.name ILIKE :searchPattern ESCAPE '\\'
                    OR gm_q.slug ILIKE :searchPattern ESCAPE '\\'
                  )
              )`,
              { searchPattern },
            );
        }),
      );
    }

    switch (query.sort) {
      case 'price_asc':
        qb.orderBy('product.price', 'ASC').addOrderBy('product.id', 'ASC');
        break;
      case 'price_desc':
        qb.orderBy('product.price', 'DESC').addOrderBy('product.id', 'ASC');
        break;
      case 'rating':
        qb.orderBy('product.rating', 'DESC')
          .addOrderBy('product.reviewCount', 'DESC')
          .addOrderBy('product.id', 'ASC');
        break;
      case 'newest':
        qb.orderBy('product.createdAt', 'DESC').addOrderBy(
          'product.id',
          'DESC',
        );
        break;
      case 'popular':
      default:
        qb.orderBy('product.clickCount', 'DESC')
          .addOrderBy('product.rating', 'DESC')
          .addOrderBy('product.id', 'ASC');
        break;
    }

    const requestedLimit = Number(query.limit);
    const effectiveLimit =
      Number.isInteger(requestedLimit) && requestedLimit >= 1
        ? Math.min(requestedLimit, CATALOG_MAX_LIST_LIMIT)
        : CATALOG_MAX_LIST_LIMIT;
    if (typeof qb.take === 'function') {
      qb.take(effectiveLimit);
    }

    const entities = await qb.getMany();
    return entities.map((entity) => toCatalogProductItem(entity));
  }

  async listTags(): Promise<CatalogTagSummary[]> {
    const tags = await this.tagRepo.find({
      where: { isActive: true },
      order: { category: 'ASC', id: 'ASC' },
    });
    return tags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      slug: tag.slug,
      category: tag.category,
      isActive: tag.isActive,
    }));
  }

  async listMeanings(): Promise<CatalogMeaningSummary[]> {
    const meanings = await this.meaningRepo.find({
      where: { isActive: true },
      order: { id: 'ASC' },
    });
    return meanings.map((meaning) => ({
      id: meaning.id,
      name: meaning.name,
      slug: meaning.slug,
      description: meaning.description,
      defaultQuote: meaning.defaultQuote,
      isActive: meaning.isActive,
    }));
  }

  /**
   * Trả về chi tiết sản phẩm cho ACTIVE & OUT_OF_STOCK (bảo toàn hợp đồng SVC-1 Wishlist).
   * Chỉ trả 404 khi không tồn tại, vượt biên INT4, đã soft-delete hoặc đang ở trạng thái HIDDEN.
   */
  async getProductById(id: number): Promise<CatalogProductItem> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${id}`,
      });
    }

    const entity = await this.productRepo.findOne({
      where: { id },
      relations: {
        productTags: { tag: true },
        productMeanings: { meaning: true },
      },
    });

    if (!entity || entity.status === 'HIDDEN') {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${id}`,
      });
    }

    return toCatalogProductItem(entity);
  }

  /**
   * Ghi nhận Affiliate click nguyên tử: lưu bảng affiliate_click + tăng click_count = click_count + 1.
   */
  async recordAffiliateClick(
    productId: number,
    dto: RecordAffiliateClickDto,
    context: AffiliateClickClientContext,
  ) {
    if (!isValidPgInt4Id(productId)) {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${productId}`,
      });
    }

    const sourceScreen =
      dto.sourceScreen?.trim().slice(0, 40) || 'PRODUCT_DETAIL';
    const recipientId = isValidPgInt4Id(dto.recipientId)
      ? dto.recipientId
      : null;
    const verifiedUserId = isValidPgInt4Id(context.userId)
      ? context.userId
      : null;

    const executeInTransaction = async (
      run: (manager: {
        findProduct: (id: number) => Promise<ProductEntity | null>;
        saveClick: (
          click: Partial<AffiliateClickEntity>,
        ) => Promise<AffiliateClickEntity>;
        incrementClickCount: (id: number, current: number) => Promise<number>;
      }) => Promise<{
        productId: number;
        sku: string;
        clickCount: number;
        redirectUrl: string;
        sourceScreen: string;
        clickedAt: string;
      }>,
    ) => {
      if (this.dataSource?.isInitialized) {
        return this.dataSource.transaction(async (manager) =>
          run({
            findProduct: (id) =>
              manager.getRepository(ProductEntity).findOne({ where: { id } }),
            saveClick: (click) =>
              manager.getRepository(AffiliateClickEntity).save(click),
            incrementClickCount: async (id, current) => {
              const updateRes = await manager
                .createQueryBuilder()
                .update(ProductEntity)
                .set({ clickCount: () => 'click_count + 1' })
                .where('id = :id', { id })
                .returning('click_count')
                .execute();
              const updatedRow = updateRes.raw?.[0] as
                | { click_count?: number | string }
                | undefined;
              return updatedRow?.click_count !== undefined
                ? Number(updatedRow.click_count)
                : current + 1;
            },
          }),
        );
      }

      return run({
        findProduct: (id) => this.productRepo.findOne({ where: { id } }),
        saveClick: (click) => this.affiliateClickRepo.save(click),
        incrementClickCount: async (id, current) => {
          await this.productRepo.increment({ id }, 'clickCount', 1);
          return current + 1;
        },
      });
    };

    return executeInTransaction(async (tx) => {
      const product = await tx.findProduct(productId);
      if (!product || product.status === 'HIDDEN') {
        throw new NotFoundException({
          errorCode: 'PRODUCT_NOT_FOUND',
          message: `Không tìm thấy sản phẩm #${productId}`,
        });
      }

      const savedClick = await tx.saveClick({
        productId: product.id,
        userId: verifiedUserId,
        recipientId,
        sourceScreen,
        ipAddress: context.ipAddress ? context.ipAddress.slice(0, 45) : null,
        userAgent: context.userAgent,
      });

      const nextClickCount = await tx.incrementClickCount(
        product.id,
        Number(product.clickCount),
      );

      return {
        productId: product.id,
        sku: product.sku,
        clickCount: nextClickCount,
        redirectUrl: product.affiliateUrl,
        sourceScreen,
        clickedAt:
          savedClick?.clickedAt instanceof Date
            ? savedClick.clickedAt.toISOString()
            : new Date().toISOString(),
      };
    });
  }

  /**
   * Tạo sản phẩm mới trong Transaction (sẽ được mở rộng thêm CSV/Admin ở Phase 4).
   */
  async createProduct(dto: CreateProductDto): Promise<CatalogProductItem> {
    const normalizedSku = dto.sku.trim().toUpperCase();
    const numericPrice = Number(dto.price);
    if (
      !Number.isInteger(numericPrice) ||
      numericPrice <= 0 ||
      numericPrice > CATALOG_MAX_PRICE_VND
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_PRODUCT_PRICE',
        message:
          'Giá bán sản phẩm phải là số nguyên dương (1..999.999.999.999 VND).',
      });
    }

    const numericOriginalPrice =
      dto.originalPrice !== undefined
        ? Number(dto.originalPrice)
        : numericPrice;
    if (
      !Number.isInteger(numericOriginalPrice) ||
      numericOriginalPrice <= 0 ||
      numericOriginalPrice > CATALOG_MAX_PRICE_VND
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_PRODUCT_PRICE',
        message: 'Giá gốc sản phẩm phải là số nguyên dương hợp lệ.',
      });
    }

    const meaningText = dto.customMeaningText?.trim() ?? '';
    if (!meaningText || meaningText.length > 300) {
      throw new UnprocessableEntityException({
        errorCode: 'MISSING_PRODUCT_MEANING',
        message: 'Thông điệp ý nghĩa món quà bắt buộc có (tối đa 300 ký tự).',
      });
    }

    const safeAffiliateUrl = assertHttpsUrl(
      dto.affiliateUrl,
      'Đường dẫn Affiliate',
    );
    const safeThumbnailUrl = assertHttpsUrl(
      dto.thumbnailUrl ??
        'https://images.unsplash.com/photo-1549465220-1a8b9238cd48',
      'Ảnh đại diện sản phẩm',
    );
    if (safeThumbnailUrl.length > 500) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_PRODUCT_URL',
        message: 'Ảnh đại diện sản phẩm không được vượt quá 500 ký tự.',
      });
    }

    const existing = await this.productRepo.findOne({
      where: { sku: normalizedSku },
      withDeleted: true,
    });
    if (existing) {
      throw new ConflictException({
        errorCode: 'DUPLICATE_SKU',
        message: `Mã SKU '${normalizedSku}' đã tồn tại trong Catalog (ID #${existing.id}).`,
      });
    }

    const tagSlugs = (dto.tagSlugs ?? [])
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const meaningSlugs = (
      dto.meaningSlugs?.length ? dto.meaningSlugs : ['yeu-thuong']
    )
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    const persist = async (repos: {
      products: Repository<ProductEntity>;
      tags: Repository<TagEntity>;
      meanings: Repository<GiftMeaningEntity>;
      productTags: Repository<ProductTagEntity>;
      productMeanings: Repository<ProductMeaningEntity>;
    }): Promise<ProductEntity> => {
      const saved = await repos.products.save({
        sku: normalizedSku,
        name: dto.name.trim(),
        slug: buildUniqueProductSlug(dto.name, normalizedSku),
        description: dto.description?.trim() ?? null,
        price: numericPrice,
        originalPrice: numericOriginalPrice,
        thumbnailUrl: safeThumbnailUrl,
        images: [safeThumbnailUrl],
        affiliateUrl: safeAffiliateUrl,
        merchantSource: dto.merchantSource?.trim().toUpperCase() || 'SHOPEE',
        customMeaningText: meaningText,
        rating: 5,
        reviewCount: 0,
        clickCount: 0,
        status: 'ACTIVE',
      });

      if (tagSlugs.length > 0) {
        const tags = await repos.tags.find({
          where: { slug: In(tagSlugs) },
        });
        if (tags.length > 0) {
          await repos.productTags.save(
            tags.map((tag) => ({ productId: saved.id, tagId: tag.id })),
          );
        }
      }

      if (meaningSlugs.length > 0) {
        const meanings = await repos.meanings.find({
          where: { slug: In(meaningSlugs) },
        });
        if (meanings.length > 0) {
          await repos.productMeanings.save(
            meanings.map((meaning) => ({
              productId: saved.id,
              meaningId: meaning.id,
            })),
          );
        }
      }

      return saved;
    };

    try {
      const saved = this.dataSource?.isInitialized
        ? await this.dataSource.transaction((manager) =>
            persist({
              products: manager.getRepository(ProductEntity),
              tags: manager.getRepository(TagEntity),
              meanings: manager.getRepository(GiftMeaningEntity),
              productTags: manager.getRepository(ProductTagEntity),
              productMeanings: manager.getRepository(ProductMeaningEntity),
            }),
          )
        : await persist({
            products: this.productRepo,
            tags: this.tagRepo,
            meanings: this.meaningRepo,
            productTags: this.productTagRepo,
            productMeanings: this.productMeaningRepo,
          });

      return this.getAdminProductById(saved.id);
    } catch (error) {
      if (getPgConstraintCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'DUPLICATE_SKU',
          message: `Mã SKU '${normalizedSku}' hoặc slug sản phẩm đã tồn tại trong Catalog.`,
        });
      }
      throw error;
    }
  }

  private async runCatalogWriteTransaction<T>(
    work: (repos: {
      products: Repository<ProductEntity>;
      tags: Repository<TagEntity>;
      meanings: Repository<GiftMeaningEntity>;
      productTags: Repository<ProductTagEntity>;
      productMeanings: Repository<ProductMeaningEntity>;
    }) => Promise<T>,
  ): Promise<T> {
    if (this.dataSource?.isInitialized) {
      return this.dataSource.transaction((manager) =>
        work({
          products: manager.getRepository(ProductEntity),
          tags: manager.getRepository(TagEntity),
          meanings: manager.getRepository(GiftMeaningEntity),
          productTags: manager.getRepository(ProductTagEntity),
          productMeanings: manager.getRepository(ProductMeaningEntity),
        }),
      );
    }

    return work({
      products: this.productRepo,
      tags: this.tagRepo,
      meanings: this.meaningRepo,
      productTags: this.productTagRepo,
      productMeanings: this.productMeaningRepo,
    });
  }

  private async syncProductLinks(
    repos: {
      tags: Repository<TagEntity>;
      meanings: Repository<GiftMeaningEntity>;
      productTags: Repository<ProductTagEntity>;
      productMeanings: Repository<ProductMeaningEntity>;
    },
    productId: number,
    tagSlugs?: string[],
    meaningSlugs?: string[],
    replaceExisting = false,
  ): Promise<void> {
    if (tagSlugs !== undefined) {
      if (replaceExisting) {
        await repos.productTags.delete({ productId });
      }
      const normalizedTags = tagSlugs
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (normalizedTags.length > 0) {
        const tags = await repos.tags.find({
          where: { slug: In(normalizedTags) },
        });
        if (tags.length > 0) {
          await repos.productTags.save(
            tags.map((tag) => ({ productId, tagId: tag.id })),
          );
        }
      }
    }

    if (meaningSlugs !== undefined) {
      if (replaceExisting) {
        await repos.productMeanings.delete({ productId });
      }
      const normalizedMeanings = meaningSlugs
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (normalizedMeanings.length > 0) {
        const meanings = await repos.meanings.find({
          where: { slug: In(normalizedMeanings) },
        });
        if (meanings.length > 0) {
          await repos.productMeanings.save(
            meanings.map((meaning) => ({ productId, meaningId: meaning.id })),
          );
        }
      }
    }
  }

  async getAdminProductById(id: number): Promise<CatalogProductItem> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${id}`,
      });
    }
    const entity = await this.productRepo.findOne({
      where: { id },
      relations: {
        productTags: { tag: true },
        productMeanings: { meaning: true },
      },
    });
    if (!entity) {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${id}`,
      });
    }
    return toCatalogProductItem(entity, true);
  }

  async listAdminProducts(
    query: AdminListProductsQueryDto = {},
  ): Promise<CatalogProductItem[]> {
    const qb = this.productRepo
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.productTags', 'pt')
      .leftJoinAndSelect('pt.tag', 'tag')
      .leftJoinAndSelect('product.productMeanings', 'pm')
      .leftJoinAndSelect('pm.meaning', 'meaning');

    if (query.status) {
      qb.andWhere('product.status = :status', { status: query.status });
    }

    const keyword = query.q?.trim();
    if (keyword) {
      const searchPattern = `%${escapeLikePattern(keyword)}%`;
      qb.andWhere(
        new Brackets((searchQb) => {
          searchQb
            .where("product.name ILIKE :searchPattern ESCAPE '\\'", {
              searchPattern,
            })
            .orWhere("product.sku ILIKE :searchPattern ESCAPE '\\'", {
              searchPattern,
            });
        }),
      );
    }

    qb.orderBy('product.id', 'DESC');
    const requestedLimit = Number(query.limit);
    const effectiveLimit =
      Number.isInteger(requestedLimit) && requestedLimit >= 1
        ? Math.min(requestedLimit, CATALOG_MAX_LIST_LIMIT)
        : CATALOG_MAX_LIST_LIMIT;
    if (typeof qb.take === 'function') {
      qb.take(effectiveLimit);
    }

    const entities = await qb.getMany();
    return entities.map((entity) => toCatalogProductItem(entity, true));
  }

  async updateProduct(
    id: number,
    dto: UpdateProductDto,
  ): Promise<CatalogProductItem> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${id}`,
      });
    }

    try {
      await this.runCatalogWriteTransaction(async (repos) => {
        const existing = await repos.products.findOne({ where: { id } });
        if (!existing) {
          throw new NotFoundException({
            errorCode: 'PRODUCT_NOT_FOUND',
            message: `Không tìm thấy sản phẩm #${id}`,
          });
        }

        const nextName =
          dto.name !== undefined ? dto.name.trim() : existing.name;
        if (!nextName) {
          throw new UnprocessableEntityException({
            errorCode: 'INVALID_PRODUCT_NAME',
            message: 'Tên sản phẩm không được để trống.',
          });
        }

        const nextPrice =
          dto.price !== undefined
            ? parseProductPriceOrThrow(
                dto.price,
                'Giá bán sản phẩm phải là số nguyên dương (1..999.999.999.999 VND).',
              )
            : Number(existing.price);

        const nextOriginalPrice =
          dto.originalPrice !== undefined
            ? parseProductPriceOrThrow(
                dto.originalPrice,
                'Giá gốc sản phẩm phải là số nguyên dương hợp lệ.',
              )
            : existing.originalPrice;

        const nextMeaning =
          dto.customMeaningText !== undefined
            ? dto.customMeaningText.trim()
            : (existing.customMeaningText ?? '');
        if (!nextMeaning || nextMeaning.length > 300) {
          throw new UnprocessableEntityException({
            errorCode: 'MISSING_PRODUCT_MEANING',
            message:
              'Thông điệp ý nghĩa món quà bắt buộc có (tối đa 300 ký tự).',
          });
        }

        const nextAffiliateUrl =
          dto.affiliateUrl !== undefined
            ? assertHttpsUrl(dto.affiliateUrl, 'Đường dẫn Affiliate')
            : existing.affiliateUrl;
        const nextThumbnailUrl =
          dto.thumbnailUrl !== undefined
            ? assertHttpsUrl(dto.thumbnailUrl, 'Ảnh đại diện sản phẩm')
            : existing.thumbnailUrl;
        if (nextThumbnailUrl.length > 500) {
          throw new UnprocessableEntityException({
            errorCode: 'INVALID_PRODUCT_URL',
            message: 'Ảnh đại diện sản phẩm không được vượt quá 500 ký tự.',
          });
        }

        const patchPayload: Partial<ProductEntity> = {
          name: nextName,
          slug:
            dto.name !== undefined
              ? buildUniqueProductSlug(nextName, existing.sku)
              : existing.slug,
          description:
            dto.description !== undefined
              ? dto.description.trim() || null
              : existing.description,
          price: nextPrice,
          originalPrice: nextOriginalPrice,
          thumbnailUrl: nextThumbnailUrl,
          affiliateUrl: nextAffiliateUrl,
          merchantSource:
            dto.merchantSource !== undefined
              ? dto.merchantSource.trim().toUpperCase() ||
                existing.merchantSource
              : existing.merchantSource,
          customMeaningText: nextMeaning,
          status: dto.status ?? existing.status,
        };

        if (dto.thumbnailUrl !== undefined) {
          const remaining = Array.isArray(existing.images)
            ? existing.images.filter(
                (img) =>
                  img !== existing.thumbnailUrl && img !== nextThumbnailUrl,
              )
            : [];
          patchPayload.images = [nextThumbnailUrl, ...remaining];
        }

        await repos.products.update({ id }, patchPayload);

        await this.syncProductLinks(
          repos,
          id,
          dto.tagSlugs,
          dto.meaningSlugs,
          true,
        );
      });
    } catch (error) {
      if (getPgConstraintCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'DUPLICATE_SKU',
          message: 'Slug sản phẩm sau khi cập nhật bị trùng trong Catalog.',
        });
      }
      throw error;
    }

    return this.getAdminProductById(id);
  }

  async updateProductStatus(
    id: number,
    status: ProductStatus,
  ): Promise<CatalogProductItem> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${id}`,
      });
    }

    const existing = await this.productRepo.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${id}`,
      });
    }

    await this.productRepo.update({ id }, { status });
    return this.getAdminProductById(id);
  }

  async softDeleteProduct(id: number): Promise<{
    deleted: boolean;
    id: number;
    sku: string;
    status: ProductStatus;
  }> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${id}`,
      });
    }

    const existing = await this.productRepo.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${id}`,
      });
    }

    await this.runCatalogWriteTransaction(async (repos) => {
      await repos.products.update({ id }, { status: 'HIDDEN' });
      await repos.products.softDelete({ id });
    });

    return {
      deleted: true,
      id: existing.id,
      sku: existing.sku,
      status: 'HIDDEN',
    };
  }

  async importProductsFromCsv(dto: ImportProductsCsvDto) {
    const records = parseCsvRecords(dto.csvContent);
    if (records.length < 2) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_CSV_FORMAT',
        message:
          'File CSV phải có dòng tiêu đề và ít nhất 1 dòng dữ liệu sản phẩm.',
      });
    }

    const dataRows = records.slice(1);
    if (dataRows.length > MAX_CSV_IMPORT_ROWS) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_CSV_FORMAT',
        message: `Mỗi lần import CSV chỉ cho phép tối đa ${MAX_CSV_IMPORT_ROWS} dòng dữ liệu.`,
      });
    }

    const headers = records[0].map((h) => h.trim().toLowerCase());
    const colIndex = new Map<string, number>();
    headers.forEach((header, idx) => colIndex.set(header, idx));

    const requiredColumns = [
      'sku',
      'name',
      'price',
      'affiliateurl',
      'custommeaningtext',
    ];
    for (const reqCol of requiredColumns) {
      if (!colIndex.has(reqCol)) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_CSV_FORMAT',
          message: `Thiếu cột bắt buộc '${reqCol}' trong tiêu đề CSV.`,
        });
      }
    }

    const readCell = (row: string[], key: string): string => {
      const idx = colIndex.get(key.toLowerCase());
      return idx !== undefined ? (row[idx] ?? '').trim() : '';
    };

    const parsedItems: Array<{
      sku: string;
      name: string;
      slug: string;
      price: number;
      originalPrice: number;
      thumbnailUrl: string;
      affiliateUrl: string;
      merchantSource: string;
      customMeaningText: string;
      tagSlugs: string[];
      meaningSlugs: string[];
    }> = [];
    const seenSkus = new Set<string>();
    const seenSlugs = new Set<string>();
    const explicitTagSlugs = new Set<string>();
    const explicitMeaningSlugs = new Set<string>();
    const allMeaningSlugs = new Set<string>();

    for (let i = 0; i < dataRows.length; i += 1) {
      const row = dataRows[i];
      const rowNumber = i + 2;
      const rawSku = readCell(row, 'sku');
      if (/^[=+\-@\t\r]/.test(rawSku)) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_CSV_FORMAT',
          message: `Dòng ${rowNumber}: mã SKU không được bắt đầu bằng ký tự công thức (=, +, -, @).`,
        });
      }
      const sku = rawSku.toUpperCase();
      const name = sanitizeCsvText(readCell(row, 'name'));
      const rawPrice = readCell(row, 'price');
      const rawOriginalPrice = readCell(row, 'originalPrice');
      const rawThumbnail = readCell(row, 'thumbnailUrl');
      const rawAffiliate = readCell(row, 'affiliateUrl');
      const merchantSource =
        sanitizeCsvText(readCell(row, 'merchantSource')).toUpperCase() ||
        'SHOPEE';
      const customMeaningText = sanitizeCsvText(
        readCell(row, 'customMeaningText'),
      );

      if (
        !sku ||
        sku.length > 64 ||
        !name ||
        name.length > 200 ||
        !rawPrice ||
        merchantSource.length > 50
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_CSV_FORMAT',
          message: `Dòng ${rowNumber}: thiếu hoặc sai độ dài sku/name/price/merchantSource.`,
        });
      }

      if (seenSkus.has(sku)) {
        throw new ConflictException({
          errorCode: 'DUPLICATE_SKU',
          message: `Dòng ${rowNumber}: mã SKU '${sku}' bị trùng lặp trong chính file CSV.`,
        });
      }
      seenSkus.add(sku);

      const slug = buildUniqueProductSlug(name, sku);
      if (seenSlugs.has(slug)) {
        throw new ConflictException({
          errorCode: 'DUPLICATE_SKU',
          message: `Dòng ${rowNumber}: slug '${slug}' bị trùng lặp trong chính file CSV.`,
        });
      }
      seenSlugs.add(slug);

      const price = parseProductPriceOrThrow(
        rawPrice,
        `Dòng ${rowNumber}: giá bán phải là số nguyên dương hợp lệ.`,
      );
      const originalPrice = rawOriginalPrice
        ? parseProductPriceOrThrow(
            rawOriginalPrice,
            `Dòng ${rowNumber}: giá gốc phải là số nguyên dương hợp lệ.`,
          )
        : price;

      if (!customMeaningText || customMeaningText.length > 300) {
        throw new UnprocessableEntityException({
          errorCode: 'MISSING_PRODUCT_MEANING',
          message: `Dòng ${rowNumber}: thông điệp ý nghĩa món quà bắt buộc có (tối đa 300 ký tự).`,
        });
      }

      const affiliateUrl = assertHttpsUrl(
        rawAffiliate,
        `Dòng ${rowNumber} affiliateUrl`,
      );
      const thumbnailUrl = assertHttpsUrl(
        rawThumbnail ||
          'https://images.unsplash.com/photo-1549465220-1a8b9238cd48',
        `Dòng ${rowNumber} thumbnailUrl`,
      );
      if (thumbnailUrl.length > 500) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_PRODUCT_URL',
          message: `Dòng ${rowNumber}: thumbnailUrl vượt quá 500 ký tự.`,
        });
      }

      const splitSlugs = (raw: string): string[] => [
        ...new Set(
          raw
            .split(/[|;,]/)
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean),
        ),
      ];

      const tagSlugs = splitSlugs(readCell(row, 'tagSlugs'));
      const rawMeanings = splitSlugs(readCell(row, 'meaningSlugs'));
      const meaningSlugs =
        rawMeanings.length > 0 ? rawMeanings : ['yeu-thuong'];

      tagSlugs.forEach((s) => explicitTagSlugs.add(s));
      rawMeanings.forEach((s) => explicitMeaningSlugs.add(s));
      meaningSlugs.forEach((s) => allMeaningSlugs.add(s));

      parsedItems.push({
        sku,
        name,
        slug,
        price,
        originalPrice,
        thumbnailUrl,
        affiliateUrl,
        merchantSource,
        customMeaningText,
        tagSlugs,
        meaningSlugs,
      });
    }

    const existingProducts = await this.productRepo.find({
      where: [{ sku: In([...seenSkus]) }, { slug: In([...seenSlugs]) }],
      withDeleted: true,
    });
    if (existingProducts.length > 0) {
      throw new ConflictException({
        errorCode: 'DUPLICATE_SKU',
        message: `Mã SKU '${existingProducts[0].sku}' hoặc slug đã tồn tại trong Catalog (kể cả sản phẩm đã xóa mềm).`,
      });
    }

    const tagIdBySlug = new Map<string, number>();
    if (explicitTagSlugs.size > 0) {
      const foundTags = await this.tagRepo.find({
        where: { slug: In([...explicitTagSlugs]) },
      });
      foundTags.forEach((t) => tagIdBySlug.set(t.slug, t.id));
      for (const reqTagSlug of explicitTagSlugs) {
        if (!tagIdBySlug.has(reqTagSlug)) {
          throw new UnprocessableEntityException({
            errorCode: 'INVALID_CSV_FORMAT',
            message: `Slug Tag '${reqTagSlug}' không tồn tại trong Catalog.`,
          });
        }
      }
    }

    const meaningIdBySlug = new Map<string, number>();
    if (allMeaningSlugs.size > 0) {
      const foundMeanings = await this.meaningRepo.find({
        where: { slug: In([...allMeaningSlugs]) },
      });
      foundMeanings.forEach((m) => meaningIdBySlug.set(m.slug, m.id));
      for (const reqMeaningSlug of explicitMeaningSlugs) {
        if (!meaningIdBySlug.has(reqMeaningSlug)) {
          throw new UnprocessableEntityException({
            errorCode: 'INVALID_CSV_FORMAT',
            message: `Slug Ý nghĩa '${reqMeaningSlug}' không tồn tại trong Catalog.`,
          });
        }
      }
    }

    if (dto.dryRun) {
      return {
        valid: true,
        dryRun: true,
        previewCount: parsedItems.length,
        items: parsedItems,
      };
    }

    try {
      const createdIds = await this.runCatalogWriteTransaction(
        async (repos) => {
          const ids: number[] = [];
          const tagLinks: Array<{ productId: number; tagId: number }> = [];
          const meaningLinks: Array<{ productId: number; meaningId: number }> =
            [];

          for (const item of parsedItems) {
            const saved = await repos.products.save({
              sku: item.sku,
              name: item.name,
              slug: item.slug,
              description: null,
              price: item.price,
              originalPrice: item.originalPrice,
              thumbnailUrl: item.thumbnailUrl,
              images: [item.thumbnailUrl],
              affiliateUrl: item.affiliateUrl,
              merchantSource: item.merchantSource,
              customMeaningText: item.customMeaningText,
              rating: 5,
              reviewCount: 0,
              clickCount: 0,
              status: 'ACTIVE',
            });
            ids.push(saved.id);
            for (const tagSlug of item.tagSlugs) {
              const tagId = tagIdBySlug.get(tagSlug);
              if (tagId) {
                tagLinks.push({ productId: saved.id, tagId });
              }
            }
            for (const meaningSlug of item.meaningSlugs) {
              const meaningId = meaningIdBySlug.get(meaningSlug);
              if (meaningId) {
                meaningLinks.push({ productId: saved.id, meaningId });
              }
            }
          }

          if (tagLinks.length > 0) {
            await repos.productTags.save(tagLinks);
          }
          if (meaningLinks.length > 0) {
            await repos.productMeanings.save(meaningLinks);
          }

          return ids;
        },
      );

      const hydrated = await this.productRepo.find({
        where: { id: In(createdIds) },
        relations: {
          productTags: { tag: true },
          productMeanings: { meaning: true },
        },
        order: { id: 'ASC' },
      });

      return {
        valid: true,
        dryRun: false,
        importedCount: hydrated.length,
        items: hydrated.map((entity) => toCatalogProductItem(entity, true)),
      };
    } catch (error) {
      if (getPgConstraintCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'DUPLICATE_SKU',
          message:
            'Phát hiện mã SKU hoặc slug trùng lặp khi lưu CSV vào Catalog.',
        });
      }
      throw error;
    }
  }

  async listAdminTags(): Promise<CatalogTagSummary[]> {
    const tags = await this.tagRepo.find({
      order: { category: 'ASC', id: 'ASC' },
    });
    return tags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      slug: tag.slug,
      category: tag.category,
      isActive: tag.isActive,
    }));
  }

  async createTag(dto: CreateTagDto): Promise<CatalogTagSummary> {
    const slug = slugifyCatalogText(dto.slug?.trim() || dto.name).slice(0, 120);
    const duplicate = await this.tagRepo.findOne({ where: { slug } });
    if (duplicate) {
      throw new ConflictException({
        errorCode: 'DUPLICATE_TAG_SLUG',
        message: `Slug Tag '${slug}' đã tồn tại.`,
      });
    }
    try {
      const saved = await this.tagRepo.save({
        name: dto.name.trim(),
        slug,
        category: dto.category.trim().toUpperCase(),
        isActive: dto.isActive ?? true,
      });
      return {
        id: saved.id,
        name: saved.name,
        slug: saved.slug,
        category: saved.category,
        isActive: saved.isActive,
      };
    } catch (error) {
      if (getPgConstraintCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'DUPLICATE_TAG_SLUG',
          message: `Slug Tag '${slug}' đã tồn tại.`,
        });
      }
      throw error;
    }
  }

  async updateTag(id: number, dto: UpdateTagDto): Promise<CatalogTagSummary> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'TAG_NOT_FOUND',
        message: `Không tìm thấy Tag #${id}`,
      });
    }
    const existing = await this.tagRepo.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'TAG_NOT_FOUND',
        message: `Không tìm thấy Tag #${id}`,
      });
    }
    const nextSlug =
      dto.slug !== undefined && dto.slug.trim().length > 0
        ? slugifyCatalogText(dto.slug).slice(0, 120)
        : existing.slug;
    if (nextSlug !== existing.slug) {
      const duplicate = await this.tagRepo.findOne({
        where: { slug: nextSlug },
      });
      if (duplicate) {
        throw new ConflictException({
          errorCode: 'DUPLICATE_TAG_SLUG',
          message: `Slug Tag '${nextSlug}' đã tồn tại.`,
        });
      }
    }

    try {
      const saved = await this.tagRepo.save({
        ...existing,
        name: dto.name !== undefined ? dto.name.trim() : existing.name,
        slug: nextSlug,
        category:
          dto.category !== undefined
            ? dto.category.trim().toUpperCase()
            : existing.category,
        isActive: dto.isActive ?? existing.isActive,
      });
      return {
        id: saved.id,
        name: saved.name,
        slug: saved.slug,
        category: saved.category,
        isActive: saved.isActive,
      };
    } catch (error) {
      if (getPgConstraintCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'DUPLICATE_TAG_SLUG',
          message: `Slug Tag '${nextSlug}' đã tồn tại.`,
        });
      }
      throw error;
    }
  }

  async deleteTag(id: number): Promise<{ deleted: boolean; id: number }> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'TAG_NOT_FOUND',
        message: `Không tìm thấy Tag #${id}`,
      });
    }
    const existing = await this.tagRepo.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'TAG_NOT_FOUND',
        message: `Không tìm thấy Tag #${id}`,
      });
    }
    await this.tagRepo.delete({ id });
    return { deleted: true, id };
  }

  async listAdminMeanings(): Promise<CatalogMeaningSummary[]> {
    const meanings = await this.meaningRepo.find({ order: { id: 'ASC' } });
    return meanings.map((meaning) => ({
      id: meaning.id,
      name: meaning.name,
      slug: meaning.slug,
      description: meaning.description,
      defaultQuote: meaning.defaultQuote,
      isActive: meaning.isActive,
    }));
  }

  async createMeaning(
    dto: CreateGiftMeaningDto,
  ): Promise<CatalogMeaningSummary> {
    const slug = slugifyCatalogText(dto.slug?.trim() || dto.name).slice(0, 120);
    const duplicate = await this.meaningRepo.findOne({ where: { slug } });
    if (duplicate) {
      throw new ConflictException({
        errorCode: 'DUPLICATE_MEANING_SLUG',
        message: `Slug Ý nghĩa '${slug}' đã tồn tại.`,
      });
    }
    try {
      const saved = await this.meaningRepo.save({
        name: dto.name.trim(),
        slug,
        description: dto.description.trim(),
        defaultQuote: dto.defaultQuote?.trim() ?? null,
        isActive: dto.isActive ?? true,
      });
      return {
        id: saved.id,
        name: saved.name,
        slug: saved.slug,
        description: saved.description,
        defaultQuote: saved.defaultQuote,
        isActive: saved.isActive,
      };
    } catch (error) {
      if (getPgConstraintCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'DUPLICATE_MEANING_SLUG',
          message: `Slug Ý nghĩa '${slug}' đã tồn tại.`,
        });
      }
      throw error;
    }
  }

  async updateMeaning(
    id: number,
    dto: UpdateGiftMeaningDto,
  ): Promise<CatalogMeaningSummary> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'MEANING_NOT_FOUND',
        message: `Không tìm thấy Ý nghĩa #${id}`,
      });
    }
    const existing = await this.meaningRepo.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'MEANING_NOT_FOUND',
        message: `Không tìm thấy Ý nghĩa #${id}`,
      });
    }
    const nextSlug =
      dto.slug !== undefined && dto.slug.trim().length > 0
        ? slugifyCatalogText(dto.slug).slice(0, 120)
        : existing.slug;
    if (nextSlug !== existing.slug) {
      const duplicate = await this.meaningRepo.findOne({
        where: { slug: nextSlug },
      });
      if (duplicate) {
        throw new ConflictException({
          errorCode: 'DUPLICATE_MEANING_SLUG',
          message: `Slug Ý nghĩa '${nextSlug}' đã tồn tại.`,
        });
      }
    }

    try {
      const saved = await this.meaningRepo.save({
        ...existing,
        name: dto.name !== undefined ? dto.name.trim() : existing.name,
        slug: nextSlug,
        description:
          dto.description !== undefined
            ? dto.description.trim()
            : existing.description,
        defaultQuote:
          dto.defaultQuote !== undefined
            ? dto.defaultQuote.trim() || null
            : existing.defaultQuote,
        isActive: dto.isActive ?? existing.isActive,
      });
      return {
        id: saved.id,
        name: saved.name,
        slug: saved.slug,
        description: saved.description,
        defaultQuote: saved.defaultQuote,
        isActive: saved.isActive,
      };
    } catch (error) {
      if (getPgConstraintCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'DUPLICATE_MEANING_SLUG',
          message: `Slug Ý nghĩa '${nextSlug}' đã tồn tại.`,
        });
      }
      throw error;
    }
  }

  async deleteMeaning(id: number): Promise<{ deleted: boolean; id: number }> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'MEANING_NOT_FOUND',
        message: `Không tìm thấy Ý nghĩa #${id}`,
      });
    }
    const existing = await this.meaningRepo.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'MEANING_NOT_FOUND',
        message: `Không tìm thấy Ý nghĩa #${id}`,
      });
    }
    await this.meaningRepo.delete({ id });
    return { deleted: true, id };
  }

  async getDiscoveryHome() {
    const active = await this.listProducts({ sort: 'popular' });
    return {
      todaysMeaning: {
        slug: 'biet-on',
        title: 'Biết ơn & Trân quý',
        quote:
          'Món quà ý nghĩa nhất không nằm ở giá trị vật chất, mà ở sự thấu hiểu người nhận.',
      },
      featuredDeals: active.filter(
        (p) => p.originalPrice !== null && p.originalPrice > p.price,
      ),
      trendingProducts: [...active].sort((a, b) => b.clickCount - a.clickCount),
      under100kCollection: active.filter((p) => p.price <= 100000),
      under500kCollection: active.filter((p) => p.price <= 500000),
    };
  }

  async getCandidateProducts(input?: CandidateProductsDto) {
    const body = input ?? {};
    const delayMs = Number(body.simulateDelayMs);
    if (Number.isFinite(delayMs) && delayMs > 0) {
      await delay(Math.min(delayMs, 10000));
    }
    if (body.simulateFail) {
      throw new ServiceUnavailableException({
        errorCode: 'SIMULATED_CATALOG_OUTAGE',
        message:
          'Giả lập lỗi sập hạ tầng tại SVC-2 (Catalog Service) để kiểm thử Saga & Circuit Breaker.',
      });
    }

    const active = await this.listProducts({
      maxPrice: body.budgetMax,
      sort: 'popular',
    });
    const avoid = new Set(
      (body.avoidSlugs ?? [])
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    );
    const candidates = active.filter(
      (p) => !p.tagSlugs.some((t) => avoid.has(t)),
    );

    return {
      totalCandidates: candidates.length,
      items: candidates,
    };
  }
}
