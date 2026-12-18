import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import {
  getPgConstraintCode,
  isValidPgInt4Id,
} from '../../common/utils/catalog-validation.util';
import {
  AffiliateClickEntity,
  DiscoveryCollectionEntity,
  DiscoveryCollectionItemEntity,
  GiftMeaningEntity,
  ProductEntity,
} from '../../entities';
import { CatalogProductItem } from '../products/dto/products.dto';
import { toCatalogProductItem } from '../products/products.mapper';
import { ProductsService } from '../products/products.service';
import {
  AffiliateDailyClickStat,
  AffiliateMerchantStat,
  AffiliateProductTrackingStat,
  AffiliateSourceScreenStat,
  AffiliateStatsPeriod,
  AffiliateStatsResponse,
  CreateDiscoveryCollectionDto,
  DiscoveryCollectionSummary,
  DiscoveryHomeResponse,
  UpdateDiscoveryCollectionDto,
} from './dto/discovery.dto';

interface DiscoveryWriteRepositories {
  products: Repository<ProductEntity>;
  meanings: Repository<GiftMeaningEntity>;
  discoveryCollections: Repository<DiscoveryCollectionEntity>;
  discoveryCollectionItems: Repository<DiscoveryCollectionItemEntity>;
}

@Injectable()
export class DiscoveryService {
  constructor(
    @InjectRepository(DiscoveryCollectionEntity)
    private readonly discoveryCollectionRepo: Repository<DiscoveryCollectionEntity>,
    @InjectRepository(DiscoveryCollectionItemEntity)
    private readonly discoveryCollectionItemRepo: Repository<DiscoveryCollectionItemEntity>,
    @InjectRepository(GiftMeaningEntity)
    private readonly meaningRepo: Repository<GiftMeaningEntity>,
    @InjectRepository(ProductEntity)
    private readonly productRepo: Repository<ProductEntity>,
    @InjectRepository(AffiliateClickEntity)
    private readonly affiliateClickRepo: Repository<AffiliateClickEntity>,
    private readonly productsService: ProductsService,
    @Optional()
    @InjectDataSource()
    private readonly dataSource?: DataSource,
  ) {}

  private async runWriteTransaction<T>(
    work: (repos: DiscoveryWriteRepositories) => Promise<T>,
  ): Promise<T> {
    if (this.dataSource?.isInitialized) {
      return this.dataSource.transaction((manager) =>
        work({
          products: manager.getRepository(ProductEntity),
          meanings: manager.getRepository(GiftMeaningEntity),
          discoveryCollections: manager.getRepository(
            DiscoveryCollectionEntity,
          ),
          discoveryCollectionItems: manager.getRepository(
            DiscoveryCollectionItemEntity,
          ),
        }),
      );
    }

    return work({
      products: this.productRepo,
      meanings: this.meaningRepo,
      discoveryCollections: this.discoveryCollectionRepo,
      discoveryCollectionItems: this.discoveryCollectionItemRepo,
    });
  }

  private getVietnamTodayIsoDate(): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }

  private assertIsoDateOrThrow(raw: string): string {
    const trimmed = raw.trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (!match) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_DISPLAY_DATE',
        message: 'Ngày hiển thị (displayDate) phải có định dạng YYYY-MM-DD.',
      });
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (year < 1 || year > 9999) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_DISPLAY_DATE',
        message: `Năm trong displayDate '${trimmed}' không hợp lệ (1..9999).`,
      });
    }
    const check = new Date(Date.UTC(year, month - 1, day));
    check.setUTCFullYear(year);
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_DISPLAY_DATE',
        message: `Ngày hiển thị '${trimmed}' không tồn tại trên lịch.`,
      });
    }
    return trimmed;
  }

  private normalizeDisplayDateValue(raw: unknown): string | null {
    if (raw instanceof Date) {
      return Number.isNaN(raw.getTime())
        ? null
        : raw.toISOString().slice(0, 10);
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      return trimmed.length >= 10 ? trimmed.slice(0, 10) : null;
    }
    return null;
  }

  private async loadExplicitProductMap(
    collections: DiscoveryCollectionEntity[],
    isPublic: boolean,
  ): Promise<Map<number, CatalogProductItem>> {
    const ids = new Set<number>();
    for (const col of collections) {
      for (const item of col.items ?? []) {
        if (isValidPgInt4Id(item.productId)) {
          ids.add(item.productId);
        }
      }
    }
    const map = new Map<number, CatalogProductItem>();
    if (ids.size === 0) {
      return map;
    }

    const entities = await this.productRepo.find({
      where: isPublic
        ? { id: In([...ids]), status: 'ACTIVE' }
        : { id: In([...ids]) },
      relations: {
        productTags: { tag: true },
        productMeanings: { meaning: true },
      },
    });
    for (const entity of entities) {
      if (isPublic && entity.status !== 'ACTIVE') {
        continue;
      }
      map.set(entity.id, toCatalogProductItem(entity, !isPublic));
    }
    return map;
  }

  private resolveCollectionSummary(
    collection: DiscoveryCollectionEntity,
    productById: Map<number, CatalogProductItem>,
    fallbackPool: CatalogProductItem[],
  ): DiscoveryCollectionSummary {
    const sortedLinks = [...(collection.items ?? [])].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.productId - b.productId,
    );
    const explicitProductIds = sortedLinks.map((link) => link.productId);

    let resolvedItems: CatalogProductItem[];
    let resolvedProductIds: number[];

    if (explicitProductIds.length > 0) {
      resolvedItems = sortedLinks
        .map((link) => productById.get(link.productId))
        .filter((item): item is CatalogProductItem => Boolean(item));
      resolvedProductIds = resolvedItems.map((item) => item.id);
    } else {
      resolvedItems = fallbackPool.filter((product) => {
        if (
          collection.maxPriceFilter !== null &&
          collection.maxPriceFilter !== undefined &&
          product.price > Number(collection.maxPriceFilter)
        ) {
          return false;
        }
        if (
          collection.meaning?.slug &&
          !product.meaningSlugs.includes(collection.meaning.slug)
        ) {
          return false;
        }
        if (
          collection.sectionType === 'FEATURED_DEALS' &&
          !(
            product.originalPrice !== null &&
            product.originalPrice > product.price
          )
        ) {
          return false;
        }
        return true;
      });
      if (collection.sectionType === 'TRENDING') {
        resolvedItems = [...resolvedItems].sort(
          (a, b) => b.clickCount - a.clickCount || a.id - b.id,
        );
      }
      resolvedProductIds = resolvedItems.map((item) => item.id);
    }

    const meaningObj = collection.meaning ?? null;

    return {
      id: collection.id,
      sectionType: collection.sectionType,
      title: collection.title,
      subtitle: collection.subtitle ?? null,
      meaningId: collection.meaningId ?? null,
      meaningSlug: meaningObj?.slug ?? null,
      meaningName: meaningObj?.name ?? null,
      maxPriceFilter:
        collection.maxPriceFilter !== null &&
        collection.maxPriceFilter !== undefined
          ? Number(collection.maxPriceFilter)
          : null,
      displayDate: this.normalizeDisplayDateValue(collection.displayDate),
      sortOrder: Number(collection.sortOrder),
      isActive: Boolean(collection.isActive),
      productIds: resolvedProductIds,
      items: resolvedItems,
    };
  }

  private async getAdminDiscoveryCollectionById(
    id: number,
  ): Promise<DiscoveryCollectionSummary> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'COLLECTION_NOT_FOUND',
        message: `Không tìm thấy Discovery Collection #${id}`,
      });
    }
    const collection = await this.discoveryCollectionRepo.findOne({
      where: { id },
      relations: { meaning: true, items: true },
    });
    if (!collection) {
      throw new NotFoundException({
        errorCode: 'COLLECTION_NOT_FOUND',
        message: `Không tìm thấy Discovery Collection #${id}`,
      });
    }
    const hasExplicitItems = (collection.items?.length ?? 0) > 0;
    const [productById, fallbackPool] = await Promise.all([
      this.loadExplicitProductMap([collection], false),
      hasExplicitItems
        ? Promise.resolve<CatalogProductItem[]>([])
        : this.productsService.fetchActiveProducts({ sort: 'popular' }, false),
    ]);
    return this.resolveCollectionSummary(collection, productById, fallbackPool);
  }

  private async validateCollectionReferencesInTx(
    repos: Pick<DiscoveryWriteRepositories, 'meanings' | 'products'>,
    meaningId: number | null | undefined,
    productIds: number[] | undefined,
  ): Promise<number[] | undefined> {
    if (meaningId !== undefined && meaningId !== null) {
      if (!isValidPgInt4Id(meaningId)) {
        throw new NotFoundException({
          errorCode: 'MEANING_NOT_FOUND',
          message: `Không tìm thấy Ý nghĩa #${meaningId}`,
        });
      }
      const meaning = await repos.meanings.findOne({
        where: { id: meaningId },
      });
      if (!meaning) {
        throw new NotFoundException({
          errorCode: 'MEANING_NOT_FOUND',
          message: `Không tìm thấy Ý nghĩa #${meaningId}`,
        });
      }
    }

    if (productIds === undefined) {
      return undefined;
    }
    if (!Array.isArray(productIds)) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_PRODUCT_IDS',
        message: 'Danh sách productIds phải là mảng số nguyên hợp lệ.',
      });
    }

    const uniqueIds: number[] = [];
    const seen = new Set<number>();
    for (const pid of productIds) {
      if (!isValidPgInt4Id(pid)) {
        throw new NotFoundException({
          errorCode: 'PRODUCT_NOT_FOUND',
          message: `Không tìm thấy sản phẩm #${pid}`,
        });
      }
      if (!seen.has(pid)) {
        seen.add(pid);
        uniqueIds.push(pid);
      }
    }

    if (uniqueIds.length > 0) {
      const foundProducts = await repos.products.find({
        where: { id: In(uniqueIds) },
      });
      const foundIdSet = new Set(foundProducts.map((p) => p.id));
      for (const pid of uniqueIds) {
        if (!foundIdSet.has(pid)) {
          throw new NotFoundException({
            errorCode: 'PRODUCT_NOT_FOUND',
            message: `Không tìm thấy sản phẩm #${pid} để gán vào Collection`,
          });
        }
      }
    }

    return uniqueIds;
  }

  private selectTodaysMeaningCollection(
    collections: DiscoveryCollectionSummary[],
    todayStr: string,
  ): DiscoveryCollectionSummary | undefined {
    const eligible = collections.filter(
      (col) =>
        col.sectionType === 'TODAYS_MEANING' &&
        (col.displayDate === null || col.displayDate <= todayStr),
    );
    if (eligible.length === 0) {
      return undefined;
    }

    const exactToday = eligible.find((col) => col.displayDate === todayStr);
    if (exactToday) {
      return exactToday;
    }

    const datedPast = eligible
      .filter((col) => col.displayDate !== null)
      .sort((a, b) => {
        const dateCmp = (b.displayDate ?? '').localeCompare(
          a.displayDate ?? '',
        );
        return dateCmp !== 0 ? dateCmp : b.id - a.id;
      });
    if (datedPast.length > 0) {
      return datedPast[0];
    }

    return eligible[0];
  }

  async getDiscoveryHome(): Promise<DiscoveryHomeResponse> {
    const [active, rawCollections] = await Promise.all([
      this.productsService.fetchActiveProducts({ sort: 'popular' }, false),
      this.discoveryCollectionRepo.find({
        relations: { meaning: true, items: true },
        order: { sortOrder: 'ASC', id: 'ASC' },
      }),
    ]);

    const activeById = new Map(active.map((p) => [p.id, p]));
    const activeEntities = rawCollections.filter((col) => col.isActive);
    const collections = activeEntities.map((col) =>
      this.resolveCollectionSummary(col, activeById, active),
    );

    const todayStr = this.getVietnamTodayIsoDate();
    const todaysCol = this.selectTodaysMeaningCollection(collections, todayStr);
    const todaysColEntity = todaysCol
      ? activeEntities.find((c) => c.id === todaysCol.id)
      : undefined;

    let fallbackMeaning: GiftMeaningEntity | null = null;
    if (todaysColEntity?.meaning && todaysColEntity.meaning.isActive) {
      fallbackMeaning = todaysColEntity.meaning;
    } else if (!todaysCol || todaysColEntity?.meaningId) {
      const activeMeanings = await this.meaningRepo.find({
        where: { isActive: true },
        order: { id: 'ASC' },
      });
      fallbackMeaning =
        activeMeanings.find((m) => m.slug === 'biet-on') ??
        activeMeanings[0] ??
        null;
    }

    const hasValidLinkedMeaning = Boolean(
      todaysColEntity?.meaningId === null ||
      todaysColEntity?.meaningId === undefined ||
      todaysColEntity?.meaning?.isActive,
    );
    const meaningSlug =
      (hasValidLinkedMeaning ? todaysCol?.meaningSlug : null) ??
      fallbackMeaning?.slug ??
      'biet-on';

    const featuredProducts =
      hasValidLinkedMeaning && todaysCol && todaysCol.items.length > 0
        ? todaysCol.items
        : active
            .filter((p) => p.meaningSlugs.includes(meaningSlug))
            .slice(0, 4);

    const resolveSectionShortcut = (
      sectionType: string,
      dynamicFallback: () => CatalogProductItem[],
    ): CatalogProductItem[] => {
      const activeCol = collections.find((c) => c.sectionType === sectionType);
      if (activeCol) {
        return activeCol.items;
      }
      const hasDeactivatedRow = rawCollections.some(
        (c) => c.sectionType === sectionType && !c.isActive,
      );
      if (hasDeactivatedRow) {
        return [];
      }
      return dynamicFallback();
    };

    const featuredDeals = resolveSectionShortcut('FEATURED_DEALS', () =>
      active.filter(
        (p) => p.originalPrice !== null && p.originalPrice > p.price,
      ),
    );
    const trendingProducts = resolveSectionShortcut('TRENDING', () =>
      [...active].sort((a, b) => b.clickCount - a.clickCount || a.id - b.id),
    );
    const under100kCollection = resolveSectionShortcut('UNDER_100K', () =>
      active.filter((p) => p.price <= 100000),
    );
    const under500kCollection = resolveSectionShortcut('UNDER_500K', () =>
      active.filter((p) => p.price <= 500000),
    );

    const dailyIdeaMap = new Map<number, CatalogProductItem>();
    for (const item of featuredProducts) {
      if (dailyIdeaMap.size >= 6) break;
      dailyIdeaMap.set(item.id, item);
    }
    const coveredMeanings = new Set(
      [...dailyIdeaMap.values()].flatMap((p) => p.meaningSlugs),
    );
    for (const product of active) {
      if (dailyIdeaMap.size >= 6) break;
      if (dailyIdeaMap.has(product.id)) continue;
      if (product.meaningSlugs.some((slug) => !coveredMeanings.has(slug))) {
        dailyIdeaMap.set(product.id, product);
        product.meaningSlugs.forEach((slug) => coveredMeanings.add(slug));
      }
    }
    for (const product of active) {
      if (dailyIdeaMap.size >= 6) break;
      if (!dailyIdeaMap.has(product.id)) {
        dailyIdeaMap.set(product.id, product);
      }
    }

    return {
      todaysMeaning: {
        slug: meaningSlug,
        title:
          (todaysCol?.title?.trim() || undefined) ??
          fallbackMeaning?.name ??
          'Biết ơn & Trân quý',
        description:
          (todaysCol?.subtitle?.trim() || undefined) ??
          fallbackMeaning?.description ??
          'Thể hiện tấm lòng hiếu thảo và biết ơn sâu sắc.',
        quote:
          fallbackMeaning?.defaultQuote ??
          'Món quà ý nghĩa nhất không nằm ở giá trị vật chất, mà ở sự thấu hiểu người nhận.',
        featuredProducts,
      },
      featuredDeals,
      dailyGiftIdeas: [...dailyIdeaMap.values()],
      trendingProducts,
      under100kCollection,
      under500kCollection,
      collections,
    };
  }

  async listAdminDiscoveryCollections(): Promise<DiscoveryCollectionSummary[]> {
    const collections = await this.discoveryCollectionRepo.find({
      relations: { meaning: true, items: true },
      order: { sortOrder: 'ASC', id: 'ASC' },
    });
    const needsFallback = collections.some(
      (col) => (col.items?.length ?? 0) === 0,
    );
    const [explicitProductMap, fallbackPool] = await Promise.all([
      this.loadExplicitProductMap(collections, false),
      needsFallback
        ? this.productsService.fetchActiveProducts({ sort: 'popular' }, false)
        : Promise.resolve<CatalogProductItem[]>([]),
    ]);
    return collections.map((col) =>
      this.resolveCollectionSummary(col, explicitProductMap, fallbackPool),
    );
  }

  async createDiscoveryCollection(
    dto: CreateDiscoveryCollectionDto,
  ): Promise<DiscoveryCollectionSummary> {
    const normalizedSection = dto.sectionType?.trim().toUpperCase();
    const normalizedTitle = dto.title?.trim();
    if (!normalizedSection || !normalizedTitle) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_COLLECTION_PAYLOAD',
        message: 'sectionType và title không được để trống.',
      });
    }

    const displayDate =
      dto.displayDate !== undefined
        ? this.assertIsoDateOrThrow(dto.displayDate)
        : null;

    let createdId: number;
    try {
      const saved = await this.runWriteTransaction(async (repos) => {
        const uniqueProductIds = await this.validateCollectionReferencesInTx(
          repos,
          dto.meaningId ?? null,
          dto.productIds,
        );

        const created = await repos.discoveryCollections.save({
          sectionType: normalizedSection,
          title: normalizedTitle,
          subtitle: dto.subtitle?.trim() || null,
          meaningId: dto.meaningId ?? null,
          maxPriceFilter: dto.maxPriceFilter ?? null,
          displayDate,
          sortOrder: dto.sortOrder ?? 0,
          isActive: dto.isActive ?? true,
        });

        if (uniqueProductIds && uniqueProductIds.length > 0) {
          await repos.discoveryCollectionItems.save(
            uniqueProductIds.map((productId, idx) => ({
              collectionId: created.id,
              productId,
              sortOrder: idx + 1,
            })),
          );
        }

        return created;
      });
      createdId = saved.id;
    } catch (error) {
      const pgCode = getPgConstraintCode(error);
      if (pgCode === '23503') {
        throw new NotFoundException({
          errorCode: 'REFERENCE_NOT_FOUND',
          message:
            'Ý nghĩa hoặc sản phẩm gắn vào Collection không còn tồn tại.',
        });
      }
      if (pgCode === '23505') {
        throw new ConflictException({
          errorCode: 'COLLECTION_CONFLICT',
          message: 'Phát hiện xung đột đồng thời khi tạo Collection.',
        });
      }
      throw error;
    }

    return this.getAdminDiscoveryCollectionById(createdId);
  }

  async updateDiscoveryCollection(
    id: number,
    dto: UpdateDiscoveryCollectionDto,
  ): Promise<DiscoveryCollectionSummary> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'COLLECTION_NOT_FOUND',
        message: `Không tìm thấy Discovery Collection #${id}`,
      });
    }

    if (
      dto.sectionType === null ||
      dto.title === null ||
      dto.productIds === null
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_COLLECTION_PAYLOAD',
        message:
          'sectionType, title hoặc productIds không được truyền giá trị null.',
      });
    }

    const displayDate =
      dto.displayDate !== undefined
        ? dto.displayDate === null
          ? null
          : this.assertIsoDateOrThrow(dto.displayDate)
        : undefined;

    try {
      await this.runWriteTransaction(async (repos) => {
        const existing = await repos.discoveryCollections.findOne({
          where: { id },
          ...(this.dataSource?.isInitialized
            ? { lock: { mode: 'pessimistic_write' } }
            : {}),
        });
        if (!existing) {
          throw new NotFoundException({
            errorCode: 'COLLECTION_NOT_FOUND',
            message: `Không tìm thấy Discovery Collection #${id}`,
          });
        }

        const uniqueProductIds = await this.validateCollectionReferencesInTx(
          repos,
          dto.meaningId,
          dto.productIds,
        );

        const nextSectionType =
          dto.sectionType !== undefined
            ? dto.sectionType.trim().toUpperCase()
            : existing.sectionType;
        const nextTitle =
          dto.title !== undefined ? dto.title.trim() : existing.title;
        if (!nextSectionType || !nextTitle) {
          throw new UnprocessableEntityException({
            errorCode: 'INVALID_COLLECTION_PAYLOAD',
            message: 'sectionType và title không được để trống.',
          });
        }

        const patchPayload: Partial<DiscoveryCollectionEntity> = {
          sectionType: nextSectionType,
          title: nextTitle,
          subtitle:
            dto.subtitle !== undefined
              ? dto.subtitle?.trim() || null
              : existing.subtitle,
          meaningId:
            dto.meaningId !== undefined ? dto.meaningId : existing.meaningId,
          maxPriceFilter:
            dto.maxPriceFilter !== undefined
              ? dto.maxPriceFilter
              : existing.maxPriceFilter,
          displayDate:
            displayDate !== undefined ? displayDate : existing.displayDate,
          sortOrder:
            dto.sortOrder !== undefined ? dto.sortOrder : existing.sortOrder,
          isActive: dto.isActive ?? existing.isActive,
        };

        await repos.discoveryCollections.update({ id }, patchPayload);

        if (uniqueProductIds !== undefined) {
          await repos.discoveryCollectionItems.delete({ collectionId: id });
          if (uniqueProductIds.length > 0) {
            await repos.discoveryCollectionItems.save(
              uniqueProductIds.map((productId, idx) => ({
                collectionId: id,
                productId,
                sortOrder: idx + 1,
              })),
            );
          }
        }
      });
    } catch (error) {
      const pgCode = getPgConstraintCode(error);
      if (pgCode === '23503') {
        throw new NotFoundException({
          errorCode: 'REFERENCE_NOT_FOUND',
          message:
            'Ý nghĩa hoặc sản phẩm gắn vào Collection không còn tồn tại.',
        });
      }
      if (pgCode === '23505') {
        throw new ConflictException({
          errorCode: 'COLLECTION_CONFLICT',
          message:
            'Phát hiện cập nhật đồng thời trên cùng Discovery Collection.',
        });
      }
      throw error;
    }

    return this.getAdminDiscoveryCollectionById(id);
  }

  async deleteDiscoveryCollection(
    id: number,
  ): Promise<{ deleted: boolean; id: number }> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'COLLECTION_NOT_FOUND',
        message: `Không tìm thấy Discovery Collection #${id}`,
      });
    }
    const result = await this.discoveryCollectionRepo.delete({ id });
    if (!result.affected) {
      throw new NotFoundException({
        errorCode: 'COLLECTION_NOT_FOUND',
        message: `Không tìm thấy Discovery Collection #${id}`,
      });
    }
    return { deleted: true, id };
  }

  private buildPeriodDateRange(period: AffiliateStatsPeriod): {
    startIso: string;
    endIso: string;
    dates: string[];
  } {
    const endIso = this.getVietnamTodayIsoDate();
    const [yearStr, monthStr, dayStr] = endIso.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    const day = Number(dayStr);

    const endUtc = new Date(Date.UTC(year, month - 1, day));
    let startUtc: Date;
    if (period === 'month') {
      startUtc = new Date(Date.UTC(year, month - 1, 1));
    } else {
      const lookbackDays = period === '30d' ? 29 : 6;
      startUtc = new Date(endUtc.getTime() - lookbackDays * 86_400_000);
    }

    const dates: string[] = [];
    for (
      let cursor = startUtc.getTime();
      cursor <= endUtc.getTime();
      cursor += 86_400_000
    ) {
      dates.push(new Date(cursor).toISOString().slice(0, 10));
    }

    return {
      startIso: dates[0] ?? endIso,
      endIso,
      dates,
    };
  }

  async getAffiliateStats(
    rawPeriod?: AffiliateStatsPeriod,
  ): Promise<AffiliateStatsResponse> {
    const period: AffiliateStatsPeriod =
      rawPeriod === '30d' || rawPeriod === 'month' ? rawPeriod : '7d';
    const range = this.buildPeriodDateRange(period);

    const [
      summaryRaw,
      byMerchantRaw,
      clicksLast7Days,
      bySourceScreenRaw,
      topProductEntities,
    ] = await Promise.all([
      this.productRepo
        .createQueryBuilder('product')
        .select('COUNT(product.id)', 'totalProducts')
        .addSelect(
          "COALESCE(SUM(CASE WHEN product.status = 'ACTIVE' THEN 1 ELSE 0 END), 0)",
          'activeProducts',
        )
        .addSelect('COALESCE(SUM(product.clickCount), 0)', 'totalClicks')
        .getRawOne<{
          totalProducts?: string | number;
          activeProducts?: string | number;
          totalClicks?: string | number;
        }>(),
      this.productRepo
        .createQueryBuilder('product')
        .select('TRIM(UPPER(product.merchantSource))', 'merchantSource')
        .addSelect('COUNT(product.id)', 'productCount')
        .addSelect('COALESCE(SUM(product.clickCount), 0)', 'totalClicks')
        .groupBy('TRIM(UPPER(product.merchantSource))')
        .orderBy('COALESCE(SUM(product.clickCount), 0)', 'DESC')
        .addOrderBy('TRIM(UPPER(product.merchantSource))', 'ASC')
        .getRawMany<{
          merchantSource?: string;
          productCount?: string | number;
          totalClicks?: string | number;
        }>(),
      this.affiliateClickRepo
        .createQueryBuilder('click')
        .innerJoin('click.product', 'product')
        .where("click.clickedAt >= NOW() - INTERVAL '7 days'")
        .getCount(),
      this.affiliateClickRepo
        .createQueryBuilder('click')
        .innerJoin('click.product', 'product')
        .select('UPPER(click.sourceScreen)', 'sourceScreen')
        .addSelect('COUNT(click.id)', 'totalClicks')
        .groupBy('UPPER(click.sourceScreen)')
        .orderBy('COUNT(click.id)', 'DESC')
        .addOrderBy('UPPER(click.sourceScreen)', 'ASC')
        .getRawMany<{
          sourceScreen?: string;
          totalClicks?: string | number;
        }>(),
      this.productRepo.find({
        relations: {
          productTags: { tag: true },
          productMeanings: { meaning: true },
        },
        order: { clickCount: 'DESC', id: 'ASC' },
        take: 10,
      }),
    ]);

    const byMerchant: AffiliateMerchantStat[] = byMerchantRaw.map((row) => ({
      merchantSource: row.merchantSource || 'UNKNOWN',
      productCount: Number(row.productCount ?? 0),
      totalClicks: Number(row.totalClicks ?? 0),
    }));

    const bySourceScreen: AffiliateSourceScreenStat[] = bySourceScreenRaw.map(
      (row) => ({
        sourceScreen: row.sourceScreen || 'UNKNOWN',
        totalClicks: Number(row.totalClicks ?? 0),
      }),
    );

    const trackedClicksTotal = bySourceScreen.reduce(
      (sum, entry) => sum + entry.totalClicks,
      0,
    );

    let dailyClicks: AffiliateDailyClickStat[] = range.dates.map((date) => ({
      date,
      totalClicks: 0,
    }));
    let periodClicks = Number(clicksLast7Days ?? 0);

    const dailyQb = this.affiliateClickRepo.createQueryBuilder('click');
    if (dailyQb && typeof dailyQb.select === 'function') {
      const dailyRaw = await dailyQb
        .innerJoin('click.product', 'product')
        .select(
          "TO_CHAR(click.clicked_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD')",
          'clickDate',
        )
        .addSelect('COUNT(click.id)', 'totalClicks')
        .where(
          "(click.clicked_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date >= :startIso::date",
          { startIso: range.startIso },
        )
        .groupBy(
          "TO_CHAR(click.clicked_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD')",
        )
        .orderBy(
          "TO_CHAR(click.clicked_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD')",
          'ASC',
        )
        .getRawMany<{
          clickDate?: string;
          totalClicks?: string | number;
        }>();

      const dailyCountMap = new Map<string, number>();
      for (const row of dailyRaw) {
        if (row.clickDate) {
          dailyCountMap.set(row.clickDate, Number(row.totalClicks ?? 0));
        }
      }
      dailyClicks = range.dates.map((date) => ({
        date,
        totalClicks: dailyCountMap.get(date) ?? 0,
      }));
      periodClicks = dailyClicks.reduce(
        (sum, entry) => sum + entry.totalClicks,
        0,
      );
    }

    let topProductTracking: AffiliateProductTrackingStat[] = [];
    const topIds = topProductEntities.map((entity) => entity.id);
    if (topIds.length > 0) {
      const trackingQb = this.affiliateClickRepo.createQueryBuilder('click');
      if (trackingQb && typeof trackingQb.select === 'function') {
        const trackingRaw = await trackingQb
          .select('click.product_id', 'productId')
          .addSelect('COUNT(click.id)', 'trackedClicks')
          .addSelect(
            "COALESCE(SUM(CASE WHEN UPPER(click.source_screen) LIKE '%MATCH%' THEN 1 ELSE 0 END), 0)",
            'matchingClicks',
          )
          .where('click.product_id IN (:...topIds)', { topIds })
          .groupBy('click.product_id')
          .getRawMany<{
            productId?: string | number;
            trackedClicks?: string | number;
            matchingClicks?: string | number;
          }>();

        topProductTracking = trackingRaw.map((row) => ({
          productId: Number(row.productId ?? 0),
          trackedClicks: Number(row.trackedClicks ?? 0),
          matchingClicks: Number(row.matchingClicks ?? 0),
        }));
      }
    }

    return {
      totalProducts: Number(summaryRaw?.totalProducts ?? 0),
      activeProducts: Number(summaryRaw?.activeProducts ?? 0),
      totalClicks: Number(summaryRaw?.totalClicks ?? 0),
      clicksLast7Days: Number(clicksLast7Days ?? 0),
      period,
      periodClicks,
      trackedClicksTotal,
      byMerchant,
      bySourceScreen,
      dailyClicks,
      topProductTracking,
      topTrendingProducts: topProductEntities.map((entity) =>
        toCatalogProductItem(entity, true),
      ),
    };
  }
}
