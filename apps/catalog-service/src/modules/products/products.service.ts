import { setTimeout as delay } from 'node:timers/promises';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, In, Repository } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import {
  buildUniqueProductSlug,
  escapeLikePattern,
  parseCsvFilterParam,
} from '../../common/utils/catalog-text.util';
import {
  expandCatalogTagSlugs,
  normalizeCatalogAffiliateUrl,
} from '../../common/utils/catalog-url.util';
import {
  assertHttpsUrl,
  assertPublicHttpsFeedUrl,
  CATALOG_ADMIN_MAX_LIST_LIMIT,
  CATALOG_MAX_LIST_LIMIT,
  CATALOG_MAX_PRICE_VND,
  getPgConstraintCode,
  isValidPgInt4Id,
  parseProductPriceOrThrow,
} from '../../common/utils/catalog-validation.util';
import {
  MAX_CSV_IMPORT_ROWS,
  parseCsvRecords,
  sanitizeCsvText,
} from '../../common/utils/csv-parser.util';
import {
  AffiliateClickEntity,
  GiftMeaningEntity,
  ProductEntity,
  ProductMeaningEntity,
  ProductTagEntity,
  TagEntity,
} from '../../entities';
import { ProductStatus } from '../../entities/product.entity';
import {
  AFFILIATE_MERCHANT_VALUES,
  AdminListProductsQueryDto,
  AffiliateClickClientContext,
  AffiliateMerchantSource,
  AffiliatePartnerItemDto,
  AffiliateProviderSummary,
  CandidateProductsDto,
  CatalogProductItem,
  CreateProductDto,
  ImportProductsCsvDto,
  ListProductsQueryDto,
  RecordAffiliateClickDto,
  SyncAffiliateFeedDto,
  UpdateProductDto,
} from './dto/products.dto';
import {
  AFFILIATE_PROVIDER_META,
  BUILTIN_AFFILIATE_PARTNER_FEEDS,
} from './affiliate-partner-feed.data';
import { toCatalogProductItem } from './products.mapper';

interface ProductWriteRepositories {
  products: Repository<ProductEntity>;
  tags: Repository<TagEntity>;
  meanings: Repository<GiftMeaningEntity>;
  productTags: Repository<ProductTagEntity>;
  productMeanings: Repository<ProductMeaningEntity>;
}

@Injectable()
export class ProductsService {
  private candidateProductsCache: {
    items: CatalogProductItem[];
    expiresAt: number;
  } | null = null;
  private candidateProductsInFlight: Promise<CatalogProductItem[]> | null =
    null;
  private readonly candidateCacheTtlMs = Math.max(
    0,
    Number(process.env.CATALOG_CANDIDATES_CACHE_TTL_MS ?? 60_000),
  );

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
    @Optional()
    @InjectDataSource()
    private readonly dataSource?: DataSource,
    @Optional()
    private readonly resilientHttp?: ResilientHttpService,
  ) {}

  async fetchActiveProducts(
    query: ListProductsQueryDto,
    applyLimit = true,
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

    const applyTagGroupFilter = (
      rawFilter: string | undefined,
      paramName: string,
      expandAliases = false,
    ): void => {
      const parsed = parseCsvFilterParam(rawFilter);
      if (parsed.length === 0) {
        return;
      }
      const slugs = expandAliases ? expandCatalogTagSlugs(parsed) : parsed;
      qb.andWhere(
        `EXISTS (
          SELECT 1
          FROM product_tag pt_${paramName}
          INNER JOIN tag t_${paramName} ON t_${paramName}.id = pt_${paramName}.tag_id
          WHERE pt_${paramName}.product_id = product.id
            AND t_${paramName}.is_active = true
            AND t_${paramName}.slug IN (:...${paramName})
        )`,
        { [paramName]: slugs },
      );
    };

    applyTagGroupFilter(query.tag, 'tagSlugs', true);
    applyTagGroupFilter(query.recipient, 'recipientTagSlugs', true);
    applyTagGroupFilter(query.ageGroup, 'ageGroupTagSlugs', false);
    applyTagGroupFilter(query.occasion, 'occasionTagSlugs', false);
    applyTagGroupFilter(query.productType, 'productTypeTagSlugs', false);
    applyTagGroupFilter(query.location, 'locationTagSlugs', false);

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
            )
            .orWhere(
              `EXISTS (
                SELECT 1
                FROM product_tag pt_q
                INNER JOIN tag t_q ON t_q.id = pt_q.tag_id
                WHERE pt_q.product_id = product.id
                  AND t_q.is_active = true
                  AND (
                    t_q.name ILIKE :searchPattern ESCAPE '\\'
                    OR t_q.slug ILIKE :searchPattern ESCAPE '\\'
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

    if (applyLimit) {
      const requestedLimit = Number(query.limit);
      const effectiveLimit =
        Number.isInteger(requestedLimit) && requestedLimit >= 1
          ? Math.min(requestedLimit, CATALOG_MAX_LIST_LIMIT)
          : CATALOG_MAX_LIST_LIMIT;
      if (typeof qb.take === 'function') {
        qb.take(effectiveLimit);
      }
    }

    const entities = await qb.getMany();
    return entities.map((entity) => toCatalogProductItem(entity));
  }

  async listProducts(
    query: ListProductsQueryDto,
  ): Promise<CatalogProductItem[]> {
    return this.fetchActiveProducts(query, true);
  }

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

    // Giữ truy cập cho cả ACTIVE và OUT_OF_STOCK để bảo toàn tích hợp Wishlist từ SVC-1
    if (!entity || entity.status === 'HIDDEN') {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${id}`,
      });
    }

    return toCatalogProductItem(entity);
  }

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

    const sourceScreen = (
      dto.sourceScreen?.trim().slice(0, 40) || 'PRODUCT_DETAIL'
    ).toUpperCase();
    const recipientId = isValidPgInt4Id(dto.recipientId)
      ? dto.recipientId
      : null;
    const verifiedUserId = isValidPgInt4Id(context.userId)
      ? context.userId
      : null;

    const executeInTransaction = async (
      run: (tx: {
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
        redirectUrl: normalizeCatalogAffiliateUrl(
          product.affiliateUrl,
          product.name,
        ),
        sourceScreen,
        clickedAt:
          savedClick?.clickedAt instanceof Date
            ? savedClick.clickedAt.toISOString()
            : new Date().toISOString(),
      };
    });
  }

  private async runWriteTransaction<T>(
    work: (repos: ProductWriteRepositories) => Promise<T>,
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
    repos: Pick<
      ProductWriteRepositories,
      'tags' | 'meanings' | 'productTags' | 'productMeanings'
    >,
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

    try {
      const saved = await this.runWriteTransaction(async (repos) => {
        const created = await repos.products.save({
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

        await this.syncProductLinks(
          repos,
          created.id,
          tagSlugs,
          meaningSlugs,
          false,
        );

        return created;
      });

      this.invalidateCandidateCache();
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

    const merchant = query.merchantSource?.trim().toUpperCase();
    if (merchant) {
      qb.andWhere('UPPER(product.merchant_source) = :merchant', { merchant });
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
    const requestedOffset = Number(query.offset);
    if (
      Number.isInteger(requestedOffset) &&
      requestedOffset > 0 &&
      typeof qb.skip === 'function'
    ) {
      qb.skip(requestedOffset);
    }
    const requestedLimit = Number(query.limit);
    const effectiveLimit =
      Number.isInteger(requestedLimit) && requestedLimit >= 1
        ? Math.min(requestedLimit, CATALOG_ADMIN_MAX_LIST_LIMIT)
        : CATALOG_ADMIN_MAX_LIST_LIMIT;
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
      await this.runWriteTransaction(async (repos) => {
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

    this.invalidateCandidateCache();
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
    this.invalidateCandidateCache();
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

    await this.runWriteTransaction(async (repos) => {
      await repos.products.update({ id }, { status: 'HIDDEN' });
      await repos.products.softDelete({ id });
    });
    this.invalidateCandidateCache();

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
      const createdIds = await this.runWriteTransaction(async (repos) => {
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
      });

      const hydrated = await this.productRepo.find({
        where: { id: In(createdIds) },
        relations: {
          productTags: { tag: true },
          productMeanings: { meaning: true },
        },
        order: { id: 'ASC' },
      });

      this.invalidateCandidateCache();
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

  private invalidateCandidateCache(): void {
    this.candidateProductsCache = null;
  }

  private async loadActiveCandidateProducts(): Promise<CatalogProductItem[]> {
    const qb = this.productRepo
      .createQueryBuilder('product')
      .where('product.status = :status', { status: 'ACTIVE' })
      .orderBy('product.clickCount', 'DESC')
      .addOrderBy('product.rating', 'DESC')
      .addOrderBy('product.id', 'ASC');

    const entities = await qb.getMany();
    if (entities.length > 0) {
      const tagQb = this.productTagRepo.createQueryBuilder('pt');
      const meaningQb = this.productMeaningRepo.createQueryBuilder('pm');
      if (tagQb && meaningQb) {
        const productIds = entities.map((entity) => entity.id);
        const [tagRows, meaningRows] = await Promise.all([
          tagQb
            .innerJoinAndSelect('pt.tag', 'tag')
            .where('pt.productId IN (:...productIds)', { productIds })
            .andWhere('tag.isActive = :isActive', { isActive: true })
            .getMany(),
          meaningQb
            .innerJoinAndSelect('pm.meaning', 'meaning')
            .where('pm.productId IN (:...productIds)', { productIds })
            .andWhere('meaning.isActive = :isActive', { isActive: true })
            .getMany(),
        ]);

        const tagsByProductId = new Map<number, ProductTagEntity[]>();
        for (const row of tagRows) {
          const list = tagsByProductId.get(row.productId);
          if (list) {
            list.push(row);
          } else {
            tagsByProductId.set(row.productId, [row]);
          }
        }

        const meaningsByProductId = new Map<number, ProductMeaningEntity[]>();
        for (const row of meaningRows) {
          const list = meaningsByProductId.get(row.productId);
          if (list) {
            list.push(row);
          } else {
            meaningsByProductId.set(row.productId, [row]);
          }
        }

        for (const entity of entities) {
          entity.productTags = tagsByProductId.get(entity.id) ?? [];
          entity.productMeanings = meaningsByProductId.get(entity.id) ?? [];
        }
      }
    }

    return entities.map((entity) => toCatalogProductItem(entity));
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
          'Giả lập lỗi sập hạ tầng tại Catalog Service để kiểm thử Saga và Circuit Breaker.',
      });
    }

    let active: CatalogProductItem[];
    if (
      this.candidateCacheTtlMs > 0 &&
      this.candidateProductsCache &&
      this.candidateProductsCache.expiresAt > Date.now()
    ) {
      active = this.candidateProductsCache.items;
    } else {
      this.candidateProductsInFlight ??= this.loadActiveCandidateProducts();
      try {
        active = await this.candidateProductsInFlight;
        if (this.candidateCacheTtlMs > 0) {
          this.candidateProductsCache = {
            items: active,
            expiresAt: Date.now() + this.candidateCacheTtlMs,
          };
        }
      } finally {
        this.candidateProductsInFlight = null;
      }
    }

    const maxPrice =
      body.budgetMax !== undefined && !Number.isNaN(Number(body.budgetMax))
        ? Number(body.budgetMax)
        : undefined;
    const avoid = new Set(
      (body.avoidSlugs ?? [])
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    );
    const normalizeText = (value: string): string =>
      value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
    const avoidKeywords = (body.avoidKeywords ?? [])
      .map((kw) => normalizeText(kw))
      .filter((kw) => kw.length >= 2);
    const candidates = active.filter((p) => {
      if (maxPrice !== undefined && p.price > maxPrice) {
        return false;
      }
      if (p.tagSlugs.some((t) => avoid.has(t))) {
        return false;
      }
      if (avoidKeywords.length > 0) {
        const searchable = normalizeText(`${p.name} ${p.description ?? ''}`);
        if (avoidKeywords.some((kw) => searchable.includes(kw))) {
          return false;
        }
      }
      return true;
    });

    return {
      totalCandidates: candidates.length,
      items: candidates,
    };
  }

  async listAffiliateProviders(): Promise<AffiliateProviderSummary[]> {
    const rawCounts = await this.productRepo
      .createQueryBuilder('product')
      .select('UPPER(product.merchant_source)', 'merchant')
      .addSelect('COUNT(product.id)', 'cnt')
      .where('product.deleted_at IS NULL')
      .groupBy('UPPER(product.merchant_source)')
      .getRawMany<{ merchant: string; cnt: string }>();

    const countMap = new Map<string, number>();
    for (const row of rawCounts) {
      countMap.set(row.merchant, Number(row.cnt) || 0);
    }

    return AFFILIATE_MERCHANT_VALUES.map((merchantSource) => {
      const meta = AFFILIATE_PROVIDER_META[merchantSource];
      const configuredUrl = process.env[meta.envKey]?.trim();
      const feedConfigured = Boolean(configuredUrl);
      return {
        merchantSource,
        displayName: meta.displayName,
        feedConfigured,
        mode: feedConfigured ? 'REMOTE_FEED' : 'PARTNER_ADAPTER',
        syncedProductsCount: countMap.get(merchantSource) ?? 0,
      };
    });
  }

  async syncAffiliateProducts(dto: SyncAffiliateFeedDto) {
    const merchantSource: AffiliateMerchantSource =
      dto.merchantSource ?? 'SHOPEE';
    const meta = AFFILIATE_PROVIDER_META[merchantSource];
    const configuredFeedUrl = process.env[meta.envKey]?.trim();
    const effectiveFeedUrl = dto.feedUrl?.trim() || configuredFeedUrl;

    let rawItems: AffiliatePartnerItemDto[];
    let sourceMode: 'INLINE_ITEMS' | 'REMOTE_FEED' | 'PARTNER_ADAPTER';

    if (Array.isArray(dto.items) && dto.items.length > 0) {
      rawItems = dto.items.slice(0, 100);
      sourceMode = 'INLINE_ITEMS';
    } else if (effectiveFeedUrl) {
      const safeUrl = assertPublicHttpsFeedUrl(effectiveFeedUrl, 'feedUrl');
      rawItems = await this.fetchRemoteAffiliateFeed(merchantSource, safeUrl);
      sourceMode = 'REMOTE_FEED';
    } else {
      rawItems = BUILTIN_AFFILIATE_PARTNER_FEEDS[merchantSource];
      sourceMode = 'PARTNER_ADAPTER';
    }

    if (rawItems.length === 0) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_AFFILIATE_FEED_PAYLOAD',
        message: 'Nguồn dữ liệu Affiliate không có sản phẩm hợp lệ để đồng bộ.',
      });
    }

    const normalizedItems = rawItems.map((item, idx) =>
      this.normalizeAffiliatePartnerItem(item, merchantSource, idx + 1),
    );

    const skus = normalizedItems.map((i) => i.sku);
    const externalIds = normalizedItems.map((i) => i.externalItemId);
    const existingList = await this.productRepo.find({
      where: [
        { sku: In(skus) },
        { merchantSource, externalItemId: In(externalIds) },
      ],
      withDeleted: true,
    });

    const byExternalId = new Map<string, ProductEntity>();
    const bySku = new Map<string, ProductEntity>();
    for (const prod of existingList) {
      if (prod.externalItemId) {
        byExternalId.set(prod.externalItemId, prod);
      }
      bySku.set(prod.sku.toUpperCase(), prod);
    }

    let createdCount = 0;
    let updatedCount = 0;
    for (const item of normalizedItems) {
      const matched =
        byExternalId.get(item.externalItemId) ?? bySku.get(item.sku);
      if (matched) {
        updatedCount += 1;
      } else {
        createdCount += 1;
      }
    }

    if (dto.dryRun) {
      return {
        valid: true,
        dryRun: true,
        merchantSource,
        sourceMode,
        createdCount,
        updatedCount,
        items: normalizedItems,
      };
    }

    const allTagSlugs = new Set<string>();
    const allMeaningSlugs = new Set<string>();
    for (const item of normalizedItems) {
      item.tagSlugs.forEach((slug) => allTagSlugs.add(slug));
      item.meaningSlugs.forEach((slug) => allMeaningSlugs.add(slug));
    }

    const tagIdBySlug = new Map<string, number>();
    if (allTagSlugs.size > 0) {
      const foundTags = await this.tagRepo.find({
        where: { slug: In([...allTagSlugs]) },
      });
      foundTags.forEach((tag) => tagIdBySlug.set(tag.slug, tag.id));
    }

    const meaningIdBySlug = new Map<string, number>();
    if (allMeaningSlugs.size > 0) {
      const foundMeanings = await this.meaningRepo.find({
        where: { slug: In([...allMeaningSlugs]) },
      });
      foundMeanings.forEach((m) => meaningIdBySlug.set(m.slug, m.id));
    }

    const syncedIds = await this.runWriteTransaction(async (repos) => {
      const ids: number[] = [];
      for (const item of normalizedItems) {
        const matched =
          byExternalId.get(item.externalItemId) ?? bySku.get(item.sku);
        if (matched) {
          matched.name = item.name;
          matched.price = item.price;
          matched.originalPrice = item.originalPrice;
          matched.thumbnailUrl = item.thumbnailUrl;
          matched.images = [item.thumbnailUrl];
          matched.affiliateUrl = item.affiliateUrl;
          matched.merchantSource = merchantSource;
          matched.externalItemId = item.externalItemId;
          matched.customMeaningText = item.customMeaningText;
          matched.status = 'ACTIVE';
          matched.deletedAt = null;
          const updated = await repos.products.save(matched);
          ids.push(updated.id);
        } else {
          const created = await repos.products.save({
            sku: item.sku,
            name: item.name,
            slug: item.slug,
            description: null,
            price: item.price,
            originalPrice: item.originalPrice,
            thumbnailUrl: item.thumbnailUrl,
            images: [item.thumbnailUrl],
            affiliateUrl: item.affiliateUrl,
            merchantSource,
            externalItemId: item.externalItemId,
            customMeaningText: item.customMeaningText,
            rating: 4.9,
            reviewCount: 0,
            clickCount: 0,
            status: 'ACTIVE',
          });
          ids.push(created.id);

          const tagLinks = item.tagSlugs
            .map((slug) => tagIdBySlug.get(slug))
            .filter((tagId): tagId is number => Boolean(tagId))
            .map((tagId) => ({ productId: created.id, tagId }));
          if (tagLinks.length > 0) {
            await repos.productTags.save(tagLinks);
          }

          const meaningLinks = item.meaningSlugs
            .map((slug) => meaningIdBySlug.get(slug))
            .filter((meaningId): meaningId is number => Boolean(meaningId))
            .map((meaningId) => ({ productId: created.id, meaningId }));
          if (meaningLinks.length > 0) {
            await repos.productMeanings.save(meaningLinks);
          }
        }
      }
      return ids;
    });

    const hydrated = await this.productRepo.find({
      where: { id: In(syncedIds) },
      relations: {
        productTags: { tag: true },
        productMeanings: { meaning: true },
      },
      order: { id: 'ASC' },
    });

    this.invalidateCandidateCache();
    return {
      valid: true,
      dryRun: false,
      merchantSource,
      sourceMode,
      createdCount,
      updatedCount,
      items: hydrated.map((entity) => toCatalogProductItem(entity, true)),
    };
  }

  private async fetchRemoteAffiliateFeed(
    merchantSource: AffiliateMerchantSource,
    feedUrl: string,
  ): Promise<AffiliatePartnerItemDto[]> {
    if (!this.resilientHttp) {
      throw new ServiceUnavailableException({
        errorCode: 'AFFILIATE_FEED_UNAVAILABLE',
        message: 'Dịch vụ HTTP đồng bộ Affiliate chưa sẵn sàng.',
      });
    }

    try {
      const response = await this.resilientHttp.request<unknown>({
        serviceName: `affiliate-${merchantSource.toLowerCase()}`,
        url: feedUrl,
        method: 'GET',
        timeoutMs: 5000,
        maxRetries: 1,
      });
      const payload = response.data;
      const list = Array.isArray(payload)
        ? payload
        : typeof payload === 'object' &&
            payload !== null &&
            Array.isArray((payload as { items?: unknown }).items)
          ? (payload as { items: unknown[] }).items
          : null;

      if (!list) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_AFFILIATE_FEED_PAYLOAD',
          message:
            'Dữ liệu JSON từ Affiliate API phải là mảng hoặc có trường items.',
        });
      }

      return list.slice(0, 100) as AffiliatePartnerItemDto[];
    } catch (error) {
      if (error instanceof UnprocessableEntityException) {
        throw error;
      }
      throw new ServiceUnavailableException({
        errorCode: 'AFFILIATE_FEED_UNAVAILABLE',
        message: `Không thể kết nối tới nguồn Affiliate API của ${merchantSource}.`,
      });
    }
  }

  private normalizeAffiliatePartnerItem(
    raw: AffiliatePartnerItemDto,
    merchantSource: AffiliateMerchantSource,
    index: number,
  ) {
    const externalItemId = String(raw?.externalItemId ?? '').trim();
    const sku = String(raw?.sku ?? '')
      .trim()
      .toUpperCase();
    const name = String(raw?.name ?? '').trim();
    const customMeaningText = String(raw?.customMeaningText ?? '').trim();

    if (
      !externalItemId ||
      !sku ||
      sku.length > 64 ||
      !name ||
      name.length > 200
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_AFFILIATE_FEED_PAYLOAD',
        message: `Mục Affiliate #${index}: thiếu hoặc sai định dạng externalItemId/sku/name.`,
      });
    }

    const price = parseProductPriceOrThrow(
      raw.price,
      `Mục Affiliate #${index}: giá bán phải là số nguyên dương hợp lệ.`,
    );
    const originalPrice =
      raw.originalPrice !== undefined && raw.originalPrice !== null
        ? parseProductPriceOrThrow(
            raw.originalPrice,
            `Mục Affiliate #${index}: giá gốc phải là số nguyên dương hợp lệ.`,
          )
        : price;

    if (!customMeaningText || customMeaningText.length > 300) {
      throw new UnprocessableEntityException({
        errorCode: 'MISSING_PRODUCT_MEANING',
        message: `Mục Affiliate #${index}: thông điệp ý nghĩa món quà bắt buộc có.`,
      });
    }

    const affiliateUrl = assertHttpsUrl(
      raw.affiliateUrl,
      `Mục Affiliate #${index} affiliateUrl`,
    );
    const thumbnailUrl = assertHttpsUrl(
      raw.thumbnailUrl ||
        'https://images.unsplash.com/photo-1549465220-1a8b9238cd48',
      `Mục Affiliate #${index} thumbnailUrl`,
    );

    return {
      externalItemId: externalItemId.slice(0, 120),
      sku,
      name,
      slug: buildUniqueProductSlug(name, sku),
      price,
      originalPrice,
      thumbnailUrl,
      affiliateUrl,
      merchantSource,
      customMeaningText,
      tagSlugs: Array.isArray(raw.tagSlugs)
        ? [
            ...new Set(
              raw.tagSlugs
                .map((s) => String(s).trim().toLowerCase())
                .filter(Boolean),
            ),
          ]
        : [],
      meaningSlugs:
        Array.isArray(raw.meaningSlugs) && raw.meaningSlugs.length > 0
          ? [
              ...new Set(
                raw.meaningSlugs
                  .map((s) => String(s).trim().toLowerCase())
                  .filter(Boolean),
              ),
            ]
          : ['yeu-thuong'],
    };
  }
}
