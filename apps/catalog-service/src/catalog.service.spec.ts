import { createHmac } from 'node:crypto';
import {
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import {
  buildUniqueProductSlug,
  CatalogService,
  escapeLikePattern,
} from './catalog.service';
import { CatalogAdminGuard } from './common/catalog-admin.guard';
import {
  expandCatalogTagSlugs,
  normalizeCatalogAffiliateUrl,
  normalizeCatalogImageUrl,
} from './common/utils/catalog-url.util';
import { CatalogSeedService } from './database/seeds/catalog-seed.service';
import {
  CATALOG_MAX_PRICE_VND,
  PG_INT4_MAX,
  RecordAffiliateClickDto,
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
import { DiscoveryService } from './modules/discovery/discovery.service';
import { ProductsController } from './modules/products/products.controller';
import { ProductsService } from './modules/products/products.service';
import { TaxonomyService } from './modules/taxonomy/taxonomy.service';

interface MockQueryBuilder {
  leftJoinAndSelect: jest.Mock<MockQueryBuilder, unknown[]>;
  where: jest.Mock<MockQueryBuilder, [string, Record<string, unknown>?]>;
  andWhere: jest.Mock<MockQueryBuilder, [unknown, Record<string, unknown>?]>;
  orderBy: jest.Mock<MockQueryBuilder, [string, string?]>;
  addOrderBy: jest.Mock<MockQueryBuilder, [string, string?]>;
  skip: jest.Mock<MockQueryBuilder, [number]>;
  take: jest.Mock<MockQueryBuilder, [number]>;
  getMany: jest.Mock<Promise<unknown[]>, []>;
  insert: jest.Mock<MockQueryBuilder, []>;
  into: jest.Mock<MockQueryBuilder, unknown[]>;
  values: jest.Mock<MockQueryBuilder, [unknown[]]>;
  orIgnore: jest.Mock<MockQueryBuilder, []>;
  execute: jest.Mock<Promise<{ raw: unknown[] }>, []>;
  _calls: {
    where: Array<[string, Record<string, unknown>?]>;
    andWhere: Array<[unknown, Record<string, unknown>?]>;
    orderBy: Array<[string, string?]>;
    addOrderBy: Array<[string, string?]>;
    insertValues: unknown[];
  };
}

function createQueryBuilderMock(
  getManyResult: unknown[] = [],
): MockQueryBuilder {
  const calls: MockQueryBuilder['_calls'] = {
    where: [],
    andWhere: [],
    orderBy: [],
    addOrderBy: [],
    insertValues: [],
  };

  const qb: MockQueryBuilder = {
    leftJoinAndSelect: jest.fn(() => qb),
    where: jest.fn((cond: string, params?: Record<string, unknown>) => {
      calls.where.push([cond, params]);
      return qb;
    }),
    andWhere: jest.fn((cond: unknown, params?: Record<string, unknown>) => {
      calls.andWhere.push([cond, params]);
      return qb;
    }),
    orderBy: jest.fn((col: string, dir?: string) => {
      calls.orderBy.push([col, dir]);
      return qb;
    }),
    addOrderBy: jest.fn((col: string, dir?: string) => {
      calls.addOrderBy.push([col, dir]);
      return qb;
    }),
    skip: jest.fn(() => qb) as unknown as jest.Mock<MockQueryBuilder, [number]>,
    take: jest.fn(() => qb) as unknown as jest.Mock<MockQueryBuilder, [number]>,
    getMany: jest.fn().mockResolvedValue(getManyResult),
    insert: jest.fn(() => qb),
    into: jest.fn(() => qb),
    values: jest.fn((vals: unknown[]) => {
      calls.insertValues.push(...vals);
      return qb;
    }),
    orIgnore: jest.fn(() => qb),
    execute: jest.fn().mockResolvedValue({ raw: [] }),
    _calls: calls,
  };

  return qb;
}

function buildMockProductEntity(
  overrides: Partial<ProductEntity> = {},
): ProductEntity {
  const now = new Date('2026-11-16T00:00:00.000Z');
  return {
    id: 101,
    sku: 'GM-TEA-101',
    name: 'Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo Thượng Hạng',
    slug: 'bo-qua-tra-thao-moc-101',
    description: 'Mô tả trà thảo mộc',
    price: 650000,
    originalPrice: 820000,
    thumbnailUrl: 'https://images.unsplash.com/photo-1544787219-7f47ccb76574',
    images: ['https://images.unsplash.com/photo-1544787219-7f47ccb76574'],
    affiliateUrl: 'https://shopee.vn/giftmatch-tea-101',
    merchantSource: 'SHOPEE',
    externalItemId: null,
    customMeaningText: 'Chúc sức khỏe bền lâu',
    rating: 4.9,
    reviewCount: 128,
    clickCount: 142,
    status: 'ACTIVE',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    productTags: [
      {
        productId: 101,
        tagId: 1,
        tag: {
          id: 1,
          name: 'Trà thảo mộc',
          slug: 'tra-thao-moc',
          category: 'INTEREST',
          isActive: true,
          createdAt: now,
          updatedAt: now,
        } as TagEntity,
      } as ProductTagEntity,
    ],
    productMeanings: [
      {
        productId: 101,
        meaningId: 1,
        meaning: {
          id: 1,
          name: 'Sức khỏe & Bình an',
          slug: 'suc-khoe',
          description: 'Chúc sức khỏe',
          defaultQuote: 'An yên mỗi ngày',
          isActive: true,
          createdAt: now,
          updatedAt: now,
        } as GiftMeaningEntity,
      } as ProductMeaningEntity,
    ],
    ...overrides,
  };
}

describe('CatalogService (M03 Public Catalog, Idempotent Seed & Affiliate Click)', () => {
  let productsService: ProductsService;
  let service: CatalogService;
  let productRepo: jest.Mocked<Repository<ProductEntity>>;
  let tagRepo: jest.Mocked<Repository<TagEntity>>;
  let meaningRepo: jest.Mocked<Repository<GiftMeaningEntity>>;
  let productTagRepo: jest.Mocked<Repository<ProductTagEntity>>;
  let productMeaningRepo: jest.Mocked<Repository<ProductMeaningEntity>>;
  let affiliateClickRepo: jest.Mocked<Repository<AffiliateClickEntity>>;
  let discoveryCollectionRepo: jest.Mocked<
    Repository<DiscoveryCollectionEntity>
  >;
  let discoveryCollectionItemRepo: jest.Mocked<
    Repository<DiscoveryCollectionItemEntity>
  >;
  let dataSource: {
    isInitialized: boolean;
    transaction: jest.Mock;
    query: jest.Mock;
  };

  beforeEach(() => {
    productRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
      softDelete: jest.fn(),
      increment: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<ProductEntity>>;
    tagRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<TagEntity>>;
    meaningRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<GiftMeaningEntity>>;
    productTagRepo = {
      save: jest.fn(),
      delete: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<ProductTagEntity>>;
    productMeaningRepo = {
      save: jest.fn(),
      delete: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<ProductMeaningEntity>>;
    affiliateClickRepo = {
      save: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<AffiliateClickEntity>>;
    discoveryCollectionRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<DiscoveryCollectionEntity>>;
    discoveryCollectionItemRepo = {
      save: jest.fn(),
      delete: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<DiscoveryCollectionItemEntity>>;

    dataSource = {
      isInitialized: false,
      transaction: jest.fn(),
      query: jest.fn().mockResolvedValue([]),
    };

    const ds = dataSource as unknown as DataSource;
    productsService = new ProductsService(
      productRepo,
      tagRepo,
      meaningRepo,
      productTagRepo,
      productMeaningRepo,
      affiliateClickRepo,
      ds,
    );
    const taxonomyService = new TaxonomyService(tagRepo, meaningRepo);
    const discoveryService = new DiscoveryService(
      discoveryCollectionRepo,
      discoveryCollectionItemRepo,
      meaningRepo,
      productRepo,
      affiliateClickRepo,
      productsService,
      ds,
    );
    const seedService = new CatalogSeedService(
      productRepo,
      tagRepo,
      meaningRepo,
      productTagRepo,
      productMeaningRepo,
      discoveryCollectionRepo,
      discoveryCollectionItemRepo,
      ds,
    );
    service = new CatalogService(
      productsService,
      taxonomyService,
      discoveryService,
      seedService,
    );
  });

  it('should idempotently seed missing tags, meanings, <=100k product, and junction tables even when DB already has 3 initial products', async () => {
    const tagQb = createQueryBuilderMock();
    const meaningQb = createQueryBuilderMock();
    const productQb = createQueryBuilderMock();
    const ptQb = createQueryBuilderMock();
    const pmQb = createQueryBuilderMock();
    const dcQb = createQueryBuilderMock();
    const dciQb = createQueryBuilderMock();

    tagRepo.createQueryBuilder.mockReturnValue(tagQb as never);
    meaningRepo.createQueryBuilder.mockReturnValue(meaningQb as never);
    productRepo.createQueryBuilder.mockReturnValue(productQb as never);
    productTagRepo.createQueryBuilder.mockReturnValue(ptQb as never);
    productMeaningRepo.createQueryBuilder.mockReturnValue(pmQb as never);
    discoveryCollectionRepo.createQueryBuilder.mockReturnValue(dcQb as never);
    discoveryCollectionItemRepo.createQueryBuilder.mockReturnValue(
      dciQb as never,
    );

    tagRepo.find
      .mockResolvedValueOnce([
        { id: 1, slug: 'tra-thao-moc' } as TagEntity,
        { id: 2, slug: 'cham-soc-suc-khoe' } as TagEntity,
        { id: 3, slug: 'khan-lua' } as TagEntity,
        { id: 4, slug: 'nen-thom' } as TagEntity,
        { id: 5, slug: 'my-pham' } as TagEntity,
        { id: 6, slug: 'sinh-nhat' } as TagEntity,
      ])
      .mockResolvedValueOnce(
        Array.from({ length: 20 }, (_, i) => ({
          id: i + 1,
          slug: [
            'tra-thao-moc',
            'cham-soc-suc-khoe',
            'khan-lua',
            'nen-thom',
            'my-pham',
            'sinh-nhat',
            'thoi-trang',
            'but-ky',
            'do-cong-so',
            'mother',
            'father',
            'partner',
            'friend',
            'boss',
            'colleague',
            'teacher',
            '18_25',
            '26_35',
            '36_45',
            '46_60',
          ][i],
        })) as TagEntity[],
      );

    meaningRepo.find
      .mockResolvedValueOnce([
        { id: 1, slug: 'suc-khoe' } as GiftMeaningEntity,
        { id: 2, slug: 'biet-on' } as GiftMeaningEntity,
        { id: 3, slug: 'yeu-thuong' } as GiftMeaningEntity,
      ])
      .mockResolvedValueOnce([
        { id: 1, slug: 'suc-khoe' } as GiftMeaningEntity,
        { id: 2, slug: 'biet-on' } as GiftMeaningEntity,
        { id: 3, slug: 'yeu-thuong' } as GiftMeaningEntity,
        { id: 4, slug: 'binh-an' } as GiftMeaningEntity,
        { id: 5, slug: 'thang-tien' } as GiftMeaningEntity,
      ]);

    productRepo.find
      .mockResolvedValueOnce([
        { id: 101, sku: 'GM-TEA-101' } as ProductEntity,
        { id: 102, sku: 'GM-SILK-102' } as ProductEntity,
        { id: 103, sku: 'GM-CANDLE-103' } as ProductEntity,
      ])
      .mockResolvedValueOnce([
        { id: 101, sku: 'GM-TEA-101' } as ProductEntity,
        { id: 102, sku: 'GM-SILK-102' } as ProductEntity,
        { id: 103, sku: 'GM-CANDLE-103' } as ProductEntity,
        { id: 104, sku: 'GM-PEN-104' } as ProductEntity,
        { id: 105, sku: 'GM-SACHET-105' } as ProductEntity,
      ]);

    discoveryCollectionRepo.find
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 1, sectionType: 'TODAYS_MEANING' } as DiscoveryCollectionEntity,
        { id: 2, sectionType: 'FEATURED_DEALS' } as DiscoveryCollectionEntity,
        { id: 3, sectionType: 'UNDER_100K' } as DiscoveryCollectionEntity,
        { id: 4, sectionType: 'UNDER_500K' } as DiscoveryCollectionEntity,
        { id: 5, sectionType: 'TRENDING' } as DiscoveryCollectionEntity,
      ]);

    await service.seedCatalogIdempotently();

    expect(tagQb._calls.insertValues).toHaveLength(14);
    expect(meaningQb._calls.insertValues).toHaveLength(2);
    expect(productQb._calls.insertValues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sku: 'GM-PEN-104' }),
        expect.objectContaining({ sku: 'GM-SACHET-105', price: 89000 }),
      ]),
    );
    expect(ptQb._calls.insertValues.length).toBeGreaterThan(20);
    expect(pmQb._calls.insertValues.length).toBeGreaterThan(8);
    expect(dcQb._calls.insertValues).toHaveLength(5);
    expect(dciQb._calls.insertValues.length).toBeGreaterThan(10);
  });

  it('should filter ACTIVE products by price, tags, meanings, merchant, escaped LIKE search keyword, and sort options', async () => {
    const product = buildMockProductEntity();
    const qb = createQueryBuilderMock([product]);
    productRepo.createQueryBuilder.mockReturnValue(qb as never);

    expect(escapeLikePattern('100% thảo_mộc\\')).toBe('100\\% thảo\\_mộc\\\\');

    const results = await service.listProducts({
      minPrice: 100000,
      maxPrice: 700000,
      tag: 'tra-thao-moc,mother',
      meaning: 'suc-khoe',
      merchantSource: 'shopee',
      q: '100% Trà\\',
      sort: 'price_asc',
    });

    expect(results).toHaveLength(1);
    expect(results[0].sku).toBe('GM-TEA-101');
    expect(results[0].tagSlugs).toEqual(['tra-thao-moc']);
    expect(results[0].meaningSlugs).toEqual(['suc-khoe']);

    expect(qb._calls.where).toContainEqual([
      'product.status = :status',
      { status: 'ACTIVE' },
    ]);
    expect(qb._calls.andWhere).toContainEqual([
      'product.price >= :minPrice',
      { minPrice: 100000 },
    ]);
    expect(qb._calls.andWhere).toContainEqual([
      'product.price <= :maxPrice',
      { maxPrice: 700000 },
    ]);
    expect(qb._calls.andWhere).toContainEqual([
      'UPPER(product.merchant_source) = :merchant',
      { merchant: 'SHOPEE' },
    ]);
    expect(qb._calls.orderBy).toContainEqual(['product.price', 'ASC']);
  });

  it('should filter active products by location tag slug', async () => {
    const product = buildMockProductEntity();
    const qb = createQueryBuilderMock([product]);
    productRepo.createQueryBuilder.mockReturnValue(qb as never);

    const results = await service.listProducts({
      location: 'ha-noi,da-lat',
    });

    expect(results).toHaveLength(1);
    expect(qb._calls.andWhere).toContainEqual([
      expect.stringContaining('locationTagSlugs'),
      { locationTagSlugs: ['ha-noi', 'da-lat'] },
    ]);
  });

  it('should return active tags and gift meanings sorted properly from listTags and listMeanings', async () => {
    tagRepo.find.mockResolvedValueOnce([
      {
        id: 1,
        name: 'Trà thảo mộc',
        slug: 'tra-thao-moc',
        category: 'INTEREST',
        isActive: true,
      } as TagEntity,
    ]);
    meaningRepo.find.mockResolvedValueOnce([
      {
        id: 2,
        name: 'Biết ơn & Trân quý',
        slug: 'biet-on',
        description: 'Thể hiện tấm lòng hiếu thảo',
        defaultQuote: 'Cảm ơn vì tất cả',
        isActive: true,
      } as GiftMeaningEntity,
    ]);

    const tags = await service.listTags();
    const meanings = await service.listMeanings();

    expect(tags).toEqual([
      {
        id: 1,
        name: 'Trà thảo mộc',
        slug: 'tra-thao-moc',
        category: 'INTEREST',
        isActive: true,
      },
    ]);
    expect(meanings).toEqual([
      {
        id: 2,
        name: 'Biết ơn & Trân quý',
        slug: 'biet-on',
        description: 'Thể hiện tấm lòng hiếu thảo',
        defaultQuote: 'Cảm ơn vì tất cả',
        isActive: true,
      },
    ]);
  });

  it('should return OUT_OF_STOCK product on getProductById for SVC-1 Wishlist compatibility and throw 404 for HIDDEN, missing, or out-of-range INT4 IDs', async () => {
    productRepo.findOne.mockResolvedValueOnce(
      buildMockProductEntity({
        id: 102,
        status: 'OUT_OF_STOCK',
        price: 890000,
      }),
    );
    const outOfStock = await service.getProductById(102);
    expect(outOfStock.status).toBe('OUT_OF_STOCK');
    expect(outOfStock.price).toBe(890000);

    productRepo.findOne.mockResolvedValueOnce(
      buildMockProductEntity({ id: 109, status: 'HIDDEN' }),
    );
    await expect(service.getProductById(109)).rejects.toThrow(
      NotFoundException,
    );

    productRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.getProductById(999)).rejects.toThrow(
      NotFoundException,
    );

    // Chặn ID <= 0 hoặc vượt biên PostgreSQL INT4 trước khi chạm DB
    await expect(service.getProductById(0)).rejects.toThrow(NotFoundException);
    await expect(service.getProductById(-5)).rejects.toThrow(NotFoundException);
    await expect(service.getProductById(PG_INT4_MAX + 1)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('should record affiliate_click inside transaction with gateway x-user-id and atomic click_count increment', async () => {
    const product = buildMockProductEntity({ id: 101, clickCount: 142 });
    const savedClick = {
      id: 77,
      productId: 101,
      userId: 5,
      recipientId: 2,
      sourceScreen: 'PRODUCT_DETAIL',
      ipAddress: '203.0.113.10',
      userAgent: 'GiftMatchWeb/1.0',
      clickedAt: new Date('2026-11-16T12:00:00.000Z'),
    } as AffiliateClickEntity;

    const txManager = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === ProductEntity) {
          return { findOne: jest.fn().mockResolvedValue(product) };
        }
        if (entity === AffiliateClickEntity) {
          return {
            save: jest
              .fn()
              .mockImplementation((payload: Partial<AffiliateClickEntity>) => {
                expect(payload.userId).toBe(5);
                expect(payload.recipientId).toBe(2);
                expect(payload.ipAddress).toBe('203.0.113.10');
                expect(payload.userAgent).toBe('GiftMatchWeb/1.0');
                return Promise.resolve(savedClick);
              }),
          };
        }
        throw new Error('Unexpected entity');
      }),
      createQueryBuilder: jest.fn().mockReturnValue({
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        returning: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ raw: [{ click_count: 143 }] }),
      }),
    };

    dataSource.isInitialized = true;
    dataSource.transaction.mockImplementation(
      (cb: (manager: typeof txManager) => Promise<unknown>) => cb(txManager),
    );

    const response = await service.recordAffiliateClick(
      101,
      { recipientId: 2, sourceScreen: 'PRODUCT_DETAIL' },
      {
        userId: 5,
        ipAddress: '203.0.113.10',
        userAgent: 'GiftMatchWeb/1.0',
      },
    );

    expect(response).toEqual({
      productId: 101,
      sku: 'GM-TEA-101',
      clickCount: 143,
      redirectUrl: 'https://shopee.vn/giftmatch-tea-101',
      sourceScreen: 'PRODUCT_DETAIL',
      clickedAt: '2026-11-16T12:00:00.000Z',
    });
  });

  it('should throw 404 PRODUCT_NOT_FOUND when recording affiliate click for HIDDEN or out-of-range product ID', async () => {
    productRepo.findOne.mockResolvedValueOnce(
      buildMockProductEntity({ id: 101, status: 'HIDDEN' }),
    );

    await expect(
      service.recordAffiliateClick(
        101,
        { sourceScreen: 'DISCOVERY' },
        { userId: null, ipAddress: '127.0.0.1', userAgent: 'Jest' },
      ),
    ).rejects.toThrow(NotFoundException);

    await expect(
      service.recordAffiliateClick(
        PG_INT4_MAX + 10,
        { sourceScreen: 'DISCOVERY' },
        { userId: 1, ipAddress: '127.0.0.1', userAgent: 'Jest' },
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('should ignore spoofed body userId and extract verified x-user-id, x-forwarded-for, and user-agent in ProductsController', async () => {
    const controller = new ProductsController(productsService);
    const spy = jest
      .spyOn(productsService, 'recordAffiliateClick')
      .mockResolvedValue({
        productId: 101,
        sku: 'GM-TEA-101',
        clickCount: 143,
        redirectUrl: 'https://shopee.vn/giftmatch-tea-101',
        sourceScreen: 'PRODUCT_DETAIL',
        clickedAt: '2026-11-16T12:00:00.000Z',
      });

    const spoofedBody = {
      userId: 9999,
      recipientId: 2,
      sourceScreen: 'PRODUCT_DETAIL',
    } as unknown as RecordAffiliateClickDto;

    await controller.recordAffiliateClick(
      101,
      spoofedBody,
      '7',
      '203.0.113.55, 10.0.0.1',
      'Mozilla/5.0 GiftMatch',
      undefined,
    );

    expect(spy).toHaveBeenCalledWith(101, spoofedBody, {
      userId: 7,
      ipAddress: '203.0.113.55',
      userAgent: 'Mozilla/5.0 GiftMatch',
    });
  });

  it('should reject invalid price/URL on createProduct (422), handle concurrent 23505 SKU race (409), and cap slug length <= 220', async () => {
    const longSlug = buildUniqueProductSlug(
      'a '.repeat(140),
      'GM-VERY-LONG-SKU-1234567890',
    );
    expect(longSlug.length).toBeLessThanOrEqual(220);

    await expect(
      service.createProduct({
        sku: 'GM-DEC',
        name: 'SP thập phân',
        price: 100.5,
        affiliateUrl: 'https://shopee.vn/sp',
        customMeaningText: 'Ý nghĩa',
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    await expect(
      service.createProduct({
        sku: 'GM-OVERFLOW',
        name: 'SP vượt biên',
        price: CATALOG_MAX_PRICE_VND + 1,
        affiliateUrl: 'https://shopee.vn/sp',
        customMeaningText: 'Ý nghĩa',
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    await expect(
      service.createProduct({
        sku: 'GM-XSS',
        name: 'SP URL độc hại',
        price: 150000,
        affiliateUrl: 'javascript:alert(1)',
        customMeaningText: 'Ý nghĩa',
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    // Giả lập race condition 23505 khi 2 request tạo cùng SKU song song
    productRepo.findOne.mockResolvedValueOnce(null);
    productRepo.save.mockRejectedValueOnce(
      new QueryFailedError('INSERT INTO product ...', [], {
        code: '23505',
      } as unknown as Error),
    );

    await expect(
      service.createProduct({
        sku: 'GM-RACE-1',
        name: 'SP Race',
        price: 200000,
        affiliateUrl: 'https://shopee.vn/race',
        customMeaningText: 'Chúc bình an',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('should filter avoidSlugs (case/whitespace normalized), leave budgetMin unfiltered for SVC-3/4, avoid 100-item cap, and throw 503 on simulateFail in getCandidateProducts', async () => {
    await expect(
      service.getCandidateProducts({ simulateFail: true }),
    ).rejects.toThrow(ServiceUnavailableException);

    const p1 = buildMockProductEntity({ id: 101, sku: 'GM-TEA-101' });
    const p2 = buildMockProductEntity({
      id: 103,
      sku: 'GM-CANDLE-103',
      price: 450000,
      productTags: [
        {
          productId: 103,
          tagId: 4,
          tag: {
            id: 4,
            name: 'Nến thơm',
            slug: 'nen-thom',
            category: 'INTEREST',
            isActive: true,
          } as TagEntity,
        } as ProductTagEntity,
      ],
    });
    const extraBulk = Array.from({ length: 103 }, (_, idx) =>
      buildMockProductEntity({
        id: 500 + idx,
        sku: `GM-BULK-CAND-${idx}`,
        price: 120000 + idx * 1000,
        productTags: [],
      }),
    );
    const qb = createQueryBuilderMock([p1, p2, ...extraBulk]);
    productRepo.createQueryBuilder.mockReturnValue(qb as never);

    const res = await service.getCandidateProducts({
      budgetMin: 500000,
      budgetMax: 700000,
      avoidSlugs: [' TRA-THAO-MOC '],
    });
    expect(qb.take).not.toHaveBeenCalled();
    expect(
      qb._calls.andWhere.some(
        ([clause]) => typeof clause === 'string' && clause.includes('minPrice'),
      ),
    ).toBe(false);
    expect(res.totalCandidates).toBe(104);
    expect(res.items[0].sku).toBe('GM-CANDLE-103');
    expect(res.items[1].price).toBe(120000);
  });

  it('should support Admin listProducts, updateProduct (preserving secondary images & clickCount), status toggle, and softDelete setting status=HIDDEN', async () => {
    const existing = buildMockProductEntity({
      id: 101,
      status: 'ACTIVE',
      images: [
        'https://images.unsplash.com/photo-1544787219-7f47ccb76574',
        'https://images.unsplash.com/photo-secondary-2',
      ],
    });
    const adminQb = createQueryBuilderMock([existing]);
    productRepo.createQueryBuilder.mockReturnValueOnce(adminQb as never);
    const adminList = await service.listAdminProducts({
      status: 'ACTIVE',
      merchantSource: 'shopee',
      offset: 20,
    });
    expect(adminList).toHaveLength(1);
    expect(adminQb._calls.andWhere).toContainEqual([
      'product.status = :status',
      { status: 'ACTIVE' },
    ]);
    expect(adminQb._calls.andWhere).toContainEqual([
      'UPPER(product.merchant_source) = :merchant',
      { merchant: 'SHOPEE' },
    ]);
    expect(adminQb.skip).toHaveBeenCalledWith(20);
    expect(adminQb.take).toHaveBeenCalledWith(2000);

    productRepo.findOne
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...existing, price: 720000 });
    productRepo.update.mockResolvedValueOnce({} as never);
    const updatedProduct = await service.updateProduct(101, { price: 720000 });
    expect(updatedProduct.price).toBe(720000);
    expect(updatedProduct.images).toHaveLength(2);
    expect(productRepo.update).toHaveBeenCalledWith(
      { id: 101 },
      expect.not.objectContaining({ images: expect.anything() }),
    );

    productRepo.findOne
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...existing, status: 'OUT_OF_STOCK' });
    productRepo.update.mockResolvedValueOnce({} as never);

    const updatedStatus = await service.updateProductStatus(
      101,
      'OUT_OF_STOCK',
    );
    expect(updatedStatus.status).toBe('OUT_OF_STOCK');

    productRepo.findOne.mockResolvedValueOnce(existing);
    productRepo.update.mockResolvedValueOnce({} as never);
    productRepo.softDelete.mockResolvedValueOnce({} as never);

    const deleted = await service.softDeleteProduct(101);
    expect(deleted).toEqual({
      deleted: true,
      id: 101,
      sku: 'GM-TEA-101',
      status: 'HIDDEN',
    });
    expect(productRepo.update).toHaveBeenCalledWith(
      { id: 101 },
      { status: 'HIDDEN' },
    );
    expect(productRepo.softDelete).toHaveBeenCalledWith({ id: 101 });
  });

  it('should handle UTF-8 BOM, reject formula SKUs/unknown slugs, check soft-deleted SKUs, and execute dryRun & transactional CSV import', async () => {
    await expect(
      service.importProductsFromCsv({
        csvContent: 'sku,name\nGM-1,Test',
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    await expect(
      service.importProductsFromCsv({
        csvContent:
          'sku,name,price,affiliateUrl,customMeaningText\n=EVIL-1,Trà Sen,250000,https://shopee.vn/1,Chúc bình an',
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    const tooManyRows = [
      'sku,name,price,affiliateUrl,customMeaningText',
      ...Array.from(
        { length: 201 },
        (_, i) =>
          `GM-BULK-${i},SP ${i},150000,https://shopee.vn/${i},Chúc bình an`,
      ),
    ].join('\n');
    await expect(
      service.importProductsFromCsv({ csvContent: tooManyRows }),
    ).rejects.toThrow(UnprocessableEntityException);

    // Chặn trùng SKU với bản ghi đã xóa mềm (withDeleted: true)
    productRepo.find.mockResolvedValueOnce([
      buildMockProductEntity({ sku: 'GM-CSV-201', deletedAt: new Date() }),
    ]);
    await expect(
      service.importProductsFromCsv({
        csvContent:
          'sku,name,price,affiliateUrl,customMeaningText\nGM-CSV-201,Trà Sen,250000,https://shopee.vn/201,Chúc bình an',
      }),
    ).rejects.toThrow(ConflictException);

    // Chặn tagSlug không tồn tại ngay cả trong dryRun
    productRepo.find.mockResolvedValueOnce([]);
    tagRepo.find.mockResolvedValueOnce([]);
    await expect(
      service.importProductsFromCsv({
        csvContent:
          'sku,name,price,affiliateUrl,customMeaningText,tagSlugs\nGM-CSV-999,Trà Sen,250000,https://shopee.vn/999,Chúc bình an,non-existent-tag',
        dryRun: true,
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    // Kiểm tra UTF-8 BOM + dryRun: sanitize công thức '=cmd' và không ghi DB
    productRepo.find.mockResolvedValueOnce([]);
    tagRepo.find.mockResolvedValueOnce([
      { id: 1, slug: 'tra-thao-moc' } as TagEntity,
      { id: 10, slug: 'mother' } as TagEntity,
    ]);
    meaningRepo.find.mockResolvedValueOnce([
      { id: 1, slug: 'suc-khoe' } as GiftMeaningEntity,
    ]);
    const dryRes = await service.importProductsFromCsv({
      csvContent:
        '\uFEFFsku,name,price,originalPrice,thumbnailUrl,affiliateUrl,merchantSource,customMeaningText,tagSlugs,meaningSlugs\nGM-CSV-202,"=Hộp Quà Trà Sen",290000,350000,https://images.unsplash.com/photo-1544787219-7f47ccb76574,https://shopee.vn/202,SHOPEE,"+Chúc sức khỏe",tra-thao-moc|mother,suc-khoe',
      dryRun: true,
    });
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.valid).toBe(true);
    expect(dryRes).toMatchObject({ previewCount: 1 });
    expect(dryRes.items[0].name).toBe('Hộp Quà Trà Sen');
    expect(dryRes.items[0].customMeaningText).toBe('Chúc sức khỏe');
    expect(productRepo.save).not.toHaveBeenCalled();

    // Kiểm tra dryRun=false thực thi bên trong DataSource.transaction
    productRepo.find.mockResolvedValueOnce([]);
    tagRepo.find.mockResolvedValueOnce([
      { id: 1, slug: 'tra-thao-moc' } as TagEntity,
    ]);
    meaningRepo.find.mockResolvedValueOnce([
      { id: 1, slug: 'suc-khoe' } as GiftMeaningEntity,
    ]);
    const txSavedProduct = buildMockProductEntity({
      id: 205,
      sku: 'GM-CSV-205',
      name: 'Hộp Quà CSV Thật',
    });
    const txProductsRepo = {
      save: jest.fn().mockResolvedValue(txSavedProduct),
    };
    const txProductTagsRepo = { save: jest.fn().mockResolvedValue([]) };
    const txProductMeaningsRepo = { save: jest.fn().mockResolvedValue([]) };
    dataSource.isInitialized = true;
    dataSource.transaction.mockImplementationOnce(
      (
        cb: (m: { getRepository: (e: unknown) => unknown }) => Promise<unknown>,
      ) =>
        cb({
          getRepository: (e: unknown) => {
            if (e === ProductEntity) return txProductsRepo;
            if (e === ProductTagEntity) return txProductTagsRepo;
            if (e === ProductMeaningEntity) return txProductMeaningsRepo;
            return {};
          },
        }),
    );
    productRepo.find.mockResolvedValueOnce([txSavedProduct]);

    const commitRes = await service.importProductsFromCsv({
      csvContent:
        'sku,name,price,affiliateUrl,customMeaningText,tagSlugs,meaningSlugs\nGM-CSV-205,Hộp Quà CSV Thật,290000,https://shopee.vn/205,Chúc sức khỏe,tra-thao-moc,suc-khoe',
      dryRun: false,
    });
    expect(commitRes.dryRun).toBe(false);
    expect(commitRes).toMatchObject({ importedCount: 1 });
    expect(txProductsRepo.save).toHaveBeenCalledTimes(1);
    expect(txProductTagsRepo.save).toHaveBeenCalledWith([
      { productId: 205, tagId: 1 },
    ]);
  });

  it('should enforce Admin CRUD Tag & GiftMeaning uniqueness (409), 23505 handling, and missing checks (404)', async () => {
    tagRepo.find.mockResolvedValueOnce([
      {
        id: 1,
        name: 'Trà',
        slug: 'tra',
        category: 'INTEREST',
        isActive: true,
      } as TagEntity,
    ]);
    expect(await service.listAdminTags()).toHaveLength(1);

    tagRepo.findOne.mockResolvedValueOnce({
      id: 1,
      slug: 'tra-thao-moc',
    } as TagEntity);
    await expect(
      service.createTag({
        name: 'Trà thảo mộc',
        slug: 'tra-thao-moc',
        category: 'INTEREST',
      }),
    ).rejects.toThrow(ConflictException);

    tagRepo.findOne.mockResolvedValueOnce({
      id: 1,
      name: 'Trà',
      slug: 'tra',
      category: 'INTEREST',
      isActive: true,
    } as TagEntity);
    tagRepo.save.mockResolvedValueOnce({
      id: 1,
      name: 'Trà Mới',
      slug: 'tra',
      category: 'INTEREST',
      isActive: true,
    } as TagEntity);
    const updatedTag = await service.updateTag(1, { name: 'Trà Mới' });
    expect(updatedTag.name).toBe('Trà Mới');

    tagRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.deleteTag(999)).rejects.toThrow(NotFoundException);

    meaningRepo.find.mockResolvedValueOnce([
      {
        id: 2,
        name: 'Biết ơn',
        slug: 'biet-on',
        description: 'Mô tả',
        defaultQuote: null,
        isActive: true,
      } as GiftMeaningEntity,
    ]);
    expect(await service.listAdminMeanings()).toHaveLength(1);

    meaningRepo.findOne.mockResolvedValueOnce({
      id: 2,
      slug: 'biet-on',
    } as GiftMeaningEntity);
    await expect(
      service.createMeaning({
        name: 'Biết ơn',
        slug: 'biet-on',
        description: 'Mô tả',
      }),
    ).rejects.toThrow(ConflictException);

    meaningRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.updateMeaning(999, { name: 'Mới' })).rejects.toThrow(
      NotFoundException,
    );

    meaningRepo.findOne.mockResolvedValueOnce({
      id: 2,
      slug: 'biet-on',
    } as GiftMeaningEntity);
    meaningRepo.delete.mockResolvedValueOnce({} as never);
    expect(await service.deleteMeaning(2)).toEqual({ deleted: true, id: 2 });
  });

  it('should enforce HS256 Admin JWT in CatalogAdminGuard (dev fallback & production strength check)', () => {
    const prevSecret = process.env.AUTH_JWT_SECRET;
    const prevNodeEnv = process.env.NODE_ENV;
    const guard = new CatalogAdminGuard();
    const makeCtx = (authorization?: string) =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({
            headers: authorization ? { authorization } : {},
          }),
        }),
      }) as unknown as ExecutionContext;

    const signJwt = (payload: Record<string, unknown>, jwtSecret: string) => {
      const header = Buffer.from(
        JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
      ).toString('base64url');
      const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
      const sig = createHmac('sha256', jwtSecret)
        .update(`${header}.${body}`)
        .digest('base64url');
      return `${header}.${body}.${sig}`;
    };

    try {
      delete process.env.AUTH_JWT_SECRET;
      delete process.env.NODE_ENV;

      expect(() => guard.canActivate(makeCtx())).toThrow(UnauthorizedException);

      const userToken = signJwt(
        {
          id: 1,
          role: 'USER',
          exp: Math.floor(Date.now() / 1000) + 300,
        },
        'secret_jwt_giftmatch_mvp',
      );
      expect(() => guard.canActivate(makeCtx(`Bearer ${userToken}`))).toThrow(
        ForbiddenException,
      );

      const adminToken = signJwt(
        {
          id: 2,
          role: { id: 1, name: 'Admin' },
          exp: Math.floor(Date.now() / 1000) + 300,
        },
        'secret_jwt_giftmatch_mvp',
      );
      expect(guard.canActivate(makeCtx(`Bearer ${adminToken}`))).toBe(true);

      process.env.NODE_ENV = 'production';
      delete process.env.AUTH_JWT_SECRET;
      expect(() => guard.canActivate(makeCtx(`Bearer ${adminToken}`))).toThrow(
        InternalServerErrorException,
      );

      process.env.AUTH_JWT_SECRET = 'secret_jwt_giftmatch_mvp';
      expect(() => guard.canActivate(makeCtx(`Bearer ${adminToken}`))).toThrow(
        InternalServerErrorException,
      );

      const strongSecret = 'prod_strong_jwt_secret_at_least_32_chars_ok';
      process.env.AUTH_JWT_SECRET = strongSecret;
      const prodAdminToken = signJwt(
        {
          id: 2,
          role: 'ADMIN',
          exp: Math.floor(Date.now() / 1000) + 300,
        },
        strongSecret,
      );
      expect(guard.canActivate(makeCtx(`Bearer ${prodAdminToken}`))).toBe(true);
    } finally {
      if (prevSecret === undefined) {
        delete process.env.AUTH_JWT_SECRET;
      } else {
        process.env.AUTH_JWT_SECRET = prevSecret;
      }
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
    }
  });

  it('should build hybrid getDiscoveryHome with Admin title/subtitle precedence, displayDate scheduling, deactivated section handling, and >100 items', async () => {
    const sachet = buildMockProductEntity({
      id: 105,
      sku: 'GM-SACHET-105',
      price: 89000,
      originalPrice: 120000,
      clickCount: 64,
    });
    const tea = buildMockProductEntity({
      id: 101,
      sku: 'GM-TEA-101',
      price: 650000,
      originalPrice: 820000,
      clickCount: 142,
    });
    const candle = buildMockProductEntity({
      id: 103,
      sku: 'GM-CANDLE-103',
      price: 450000,
      originalPrice: 550000,
      clickCount: 215,
    });

    const listQb = createQueryBuilderMock([candle, tea, sachet]);
    productRepo.createQueryBuilder.mockReturnValueOnce(listQb as never);

    const bietOnMeaning = {
      id: 2,
      name: 'Biết ơn & Trân quý',
      slug: 'biet-on',
      description: 'Tấm lòng hiếu thảo và biết ơn sâu sắc.',
      defaultQuote: 'Cảm ơn vì đã luôn đồng hành.',
      isActive: true,
    } as GiftMeaningEntity;

    discoveryCollectionRepo.find.mockResolvedValueOnce([
      {
        id: 1,
        sectionType: 'TODAYS_MEANING',
        title: 'Ý nghĩa hôm nay: Biết ơn & Trân quý',
        subtitle: 'Quà gửi gắm lòng biết ơn.',
        meaningId: 2,
        meaning: bietOnMeaning,
        maxPriceFilter: null,
        displayDate: null,
        sortOrder: 1,
        isActive: true,
        items: [{ collectionId: 1, productId: 101, sortOrder: 1 }],
        createdAt: new Date('2026-11-18T00:00:00.000Z'),
        updatedAt: new Date('2026-11-18T00:00:00.000Z'),
      } as DiscoveryCollectionEntity,
      {
        id: 3,
        sectionType: 'UNDER_100K',
        title: 'Dưới 100k tinh tế',
        subtitle: null,
        meaningId: null,
        meaning: null,
        maxPriceFilter: 100000,
        displayDate: null,
        sortOrder: 3,
        isActive: true,
        items: [],
        createdAt: new Date('2026-11-18T00:00:00.000Z'),
        updatedAt: new Date('2026-11-18T00:00:00.000Z'),
      } as DiscoveryCollectionEntity,
    ]);

    const home = await service.getDiscoveryHome();

    expect(listQb.take).not.toHaveBeenCalled();
    expect(home.todaysMeaning.slug).toBe('biet-on');
    expect(home.todaysMeaning.title).toBe(
      'Ý nghĩa hôm nay: Biết ơn & Trân quý',
    );
    expect(home.todaysMeaning.description).toBe('Quà gửi gắm lòng biết ơn.');
    expect(home.todaysMeaning.quote).toBe('Cảm ơn vì đã luôn đồng hành.');
    expect(home.todaysMeaning.featuredProducts.map((p) => p.id)).toEqual([101]);
    expect(home.under100kCollection.map((p) => p.sku)).toEqual([
      'GM-SACHET-105',
    ]);
    expect(home.under500kCollection.map((p) => p.sku)).toEqual([
      'GM-CANDLE-103',
      'GM-SACHET-105',
    ]);
    expect(home.dailyGiftIdeas.length).toBeGreaterThanOrEqual(3);
    // Hybrid collection #3 không có item tường minh -> fallback lọc động <= 100k
    expect(home.collections).toHaveLength(2);
    expect(home.collections[1].items.map((p) => p.id)).toEqual([105]);

    // Kiểm tra displayDate scheduling: bỏ qua ngày tương lai, ưu tiên ngày quá khứ gần nhất hơn null,
    // fallback description từ meaning khi subtitle = null, và ẩn featuredDeals khi section bị tắt (isActive=false)
    const sucKhoeMeaning = {
      id: 1,
      name: 'Sức khỏe & Bình an',
      slug: 'suc-khoe',
      description: 'Chúc bình an từ GiftMeaning.',
      defaultQuote: 'Sức khỏe là vàng.',
      isActive: true,
    } as GiftMeaningEntity;
    const bulkProducts = [
      candle,
      tea,
      sachet,
      ...Array.from({ length: 105 }, (_, idx) =>
        buildMockProductEntity({
          id: 900 + idx,
          sku: `GM-HOME-${idx}`,
          price: 250000,
        }),
      ),
    ];
    const scheduledQb = createQueryBuilderMock(bulkProducts);
    productRepo.createQueryBuilder.mockReturnValueOnce(scheduledQb as never);

    discoveryCollectionRepo.find.mockResolvedValueOnce([
      {
        id: 11,
        sectionType: 'TODAYS_MEANING',
        title: 'Mặc định null',
        subtitle: null,
        meaningId: 2,
        meaning: bietOnMeaning,
        maxPriceFilter: null,
        displayDate: null,
        sortOrder: 1,
        isActive: true,
        items: [{ collectionId: 11, productId: 105, sortOrder: 1 }],
        createdAt: new Date('2026-11-18T00:00:00.000Z'),
        updatedAt: new Date('2026-11-18T00:00:00.000Z'),
      } as DiscoveryCollectionEntity,
      {
        id: 12,
        sectionType: 'TODAYS_MEANING',
        title: 'Chủ đề Quá Khứ Gần Nhất',
        subtitle: null,
        meaningId: 1,
        meaning: sucKhoeMeaning,
        maxPriceFilter: null,
        displayDate: '2020-05-01',
        sortOrder: 2,
        isActive: true,
        items: [{ collectionId: 12, productId: 1004, sortOrder: 1 }],
        createdAt: new Date('2026-11-18T00:00:00.000Z'),
        updatedAt: new Date('2026-11-18T00:00:00.000Z'),
      } as DiscoveryCollectionEntity,
      {
        id: 13,
        sectionType: 'TODAYS_MEANING',
        title: 'Chủ đề Tương Lai Chưa Tới',
        subtitle: 'Không được hiển thị hôm nay',
        meaningId: 2,
        meaning: bietOnMeaning,
        maxPriceFilter: null,
        displayDate: '2999-12-31',
        sortOrder: 0,
        isActive: true,
        items: [{ collectionId: 13, productId: 101, sortOrder: 1 }],
        createdAt: new Date('2026-11-18T00:00:00.000Z'),
        updatedAt: new Date('2026-11-18T00:00:00.000Z'),
      } as DiscoveryCollectionEntity,
      {
        id: 14,
        sectionType: 'FEATURED_DEALS',
        title: 'Deals đã tắt',
        subtitle: null,
        meaningId: null,
        meaning: null,
        maxPriceFilter: null,
        displayDate: null,
        sortOrder: 4,
        isActive: false,
        items: [],
        createdAt: new Date('2026-11-18T00:00:00.000Z'),
        updatedAt: new Date('2026-11-18T00:00:00.000Z'),
      } as DiscoveryCollectionEntity,
    ]);

    const scheduledHome = await service.getDiscoveryHome();
    expect(scheduledHome.todaysMeaning.title).toBe('Chủ đề Quá Khứ Gần Nhất');
    expect(scheduledHome.todaysMeaning.slug).toBe('suc-khoe');
    expect(scheduledHome.todaysMeaning.description).toBe(
      'Chúc bình an từ GiftMeaning.',
    );
    expect(
      scheduledHome.todaysMeaning.featuredProducts.map((p) => p.id),
    ).toEqual([1004]);
    expect(scheduledHome.featuredDeals).toEqual([]);
  });

  it('should reject invalid calendar dates (422), execute Admin Discovery Collection CRUD & listAdminDiscoveryCollections (>100 items), and handle atomic delete', async () => {
    await expect(
      service.createDiscoveryCollection({
        sectionType: 'CUSTOM',
        title: 'Sai ngày',
        displayDate: '2026-02-31',
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    const p101 = buildMockProductEntity({ id: 101 });
    const p105 = buildMockProductEntity({ id: 105 });
    productRepo.find
      .mockResolvedValueOnce([p101, p105])
      .mockResolvedValueOnce([p101, p105]);
    discoveryCollectionRepo.save.mockResolvedValueOnce({
      id: 10,
      sectionType: 'CUSTOM',
      title: 'Tâm giao',
      subtitle: null,
      meaningId: null,
      maxPriceFilter: null,
      displayDate: '2026-11-18',
      sortOrder: 6,
      isActive: true,
    } as DiscoveryCollectionEntity);
    discoveryCollectionItemRepo.save.mockResolvedValueOnce([] as never);

    discoveryCollectionRepo.findOne.mockResolvedValueOnce({
      id: 10,
      sectionType: 'CUSTOM',
      title: 'Tâm giao',
      subtitle: null,
      meaningId: null,
      meaning: null,
      maxPriceFilter: null,
      displayDate: '2026-11-18',
      sortOrder: 6,
      isActive: true,
      items: [
        { collectionId: 10, productId: 105, sortOrder: 1 },
        { collectionId: 10, productId: 101, sortOrder: 2 },
      ],
    } as DiscoveryCollectionEntity);

    const created = await service.createDiscoveryCollection({
      sectionType: 'custom',
      title: 'Tâm giao',
      displayDate: '2026-11-18',
      sortOrder: 6,
      productIds: [105, 101],
    });
    expect(created.sectionType).toBe('CUSTOM');
    expect(created.productIds).toEqual([105, 101]);

    // listAdminDiscoveryCollections hỗ trợ >100 sản phẩm tường minh qua loadExplicitProductMap
    const bulk105Ids = Array.from({ length: 105 }, (_, i) => 2000 + i);
    const bulk105Entities = bulk105Ids.map((id) =>
      buildMockProductEntity({ id, sku: `GM-LIST-${id}` }),
    );
    discoveryCollectionRepo.find.mockResolvedValueOnce([
      {
        id: 20,
        sectionType: 'CUSTOM',
        title: 'Collection 105 items',
        subtitle: null,
        meaningId: null,
        meaning: null,
        maxPriceFilter: null,
        displayDate: null,
        sortOrder: 1,
        isActive: true,
        items: bulk105Ids.map((pid, idx) => ({
          collectionId: 20,
          productId: pid,
          sortOrder: idx + 1,
        })),
        createdAt: new Date('2026-11-18T00:00:00.000Z'),
        updatedAt: new Date('2026-11-18T00:00:00.000Z'),
      } as DiscoveryCollectionEntity,
    ]);
    productRepo.find.mockResolvedValueOnce(bulk105Entities);
    const adminCols = await service.listAdminDiscoveryCollections();
    expect(adminCols).toHaveLength(1);
    expect(adminCols[0].items).toHaveLength(105);

    // updateDiscoveryCollection: từ chối null trên sectionType/title/productIds và thay thế productIds trong transaction
    await expect(
      service.updateDiscoveryCollection(10, {
        productIds: null as unknown as number[],
      }),
    ).rejects.toThrow(UnprocessableEntityException);
    await expect(
      service.updateDiscoveryCollection(10, {
        title: null as unknown as string,
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    const txColRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 10,
        sectionType: 'CUSTOM',
        title: 'Tâm giao',
        subtitle: null,
        meaningId: 2,
        maxPriceFilter: null,
        displayDate: '2026-11-18',
        sortOrder: 6,
        isActive: true,
      }),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const txColItemRepo = {
      delete: jest.fn().mockResolvedValue({ affected: 2 }),
      save: jest.fn().mockResolvedValue([]),
    };
    const txProdRepo = {
      find: jest.fn().mockResolvedValue([p101]),
    };
    dataSource.isInitialized = true;
    dataSource.transaction.mockImplementationOnce(
      (
        cb: (m: { getRepository: (e: unknown) => unknown }) => Promise<unknown>,
      ) =>
        cb({
          getRepository: (e: unknown) => {
            if (e === DiscoveryCollectionEntity) return txColRepo;
            if (e === DiscoveryCollectionItemEntity) return txColItemRepo;
            if (e === ProductEntity) return txProdRepo;
            return {};
          },
        }),
    );
    discoveryCollectionRepo.findOne.mockResolvedValueOnce({
      id: 10,
      sectionType: 'CUSTOM',
      title: 'Tâm giao cập nhật',
      subtitle: null,
      meaningId: null,
      meaning: null,
      maxPriceFilter: null,
      displayDate: null,
      sortOrder: 2,
      isActive: true,
      items: [{ collectionId: 10, productId: 101, sortOrder: 1 }],
    } as DiscoveryCollectionEntity);
    productRepo.find.mockResolvedValueOnce([p101]);

    const updatedCol = await service.updateDiscoveryCollection(10, {
      title: 'Tâm giao cập nhật',
      meaningId: null,
      displayDate: null,
      sortOrder: 2,
      productIds: [101],
    });
    dataSource.isInitialized = false;
    expect(txColRepo.update).toHaveBeenCalledWith(
      { id: 10 },
      expect.objectContaining({
        meaningId: null,
        displayDate: null,
        sortOrder: 2,
      }),
    );
    expect(txColItemRepo.delete).toHaveBeenCalledWith({ collectionId: 10 });
    expect(txColItemRepo.save).toHaveBeenCalledWith([
      { collectionId: 10, productId: 101, sortOrder: 1 },
    ]);
    expect(updatedCol.productIds).toEqual([101]);

    discoveryCollectionRepo.delete.mockResolvedValueOnce({
      affected: 0,
      raw: [],
    } as never);
    await expect(service.deleteDiscoveryCollection(999)).rejects.toThrow(
      NotFoundException,
    );

    discoveryCollectionRepo.delete.mockResolvedValueOnce({
      affected: 1,
      raw: [],
    } as never);
    expect(await service.deleteDiscoveryCollection(10)).toEqual({
      deleted: true,
      id: 10,
    });
  });

  it('should aggregate ADM04 affiliate stats across product and affiliate_click tables while excluding soft-deleted products', async () => {
    const createStatsQb = (rawOneVal: unknown, rawManyVal: unknown[] = []) => {
      const qb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue(rawOneVal),
        getRawMany: jest.fn().mockResolvedValue(rawManyVal),
        getCount: jest.fn().mockResolvedValue(Number(rawOneVal ?? 0)),
      };
      return qb;
    };

    const summaryQb = createStatsQb({
      totalProducts: '5',
      activeProducts: '4',
      totalClicks: '595',
    });
    const merchantQb = createStatsQb(null, [
      { merchantSource: 'SHOPEE', productCount: '3', totalClicks: '304' },
      { merchantSource: 'TIKTOK', productCount: '1', totalClicks: '215' },
      { merchantSource: 'LAZADA', productCount: '1', totalClicks: '76' },
    ]);
    productRepo.createQueryBuilder
      .mockReturnValueOnce(summaryQb as never)
      .mockReturnValueOnce(merchantQb as never);

    const click7dQb = createStatsQb(12);
    const screenQb = createStatsQb(null, [
      { sourceScreen: 'PRODUCT_DETAIL', totalClicks: '8' },
      { sourceScreen: 'DISCOVERY', totalClicks: '4' },
    ]);
    affiliateClickRepo.createQueryBuilder
      .mockReturnValueOnce(click7dQb as never)
      .mockReturnValueOnce(screenQb as never);

    productRepo.find.mockResolvedValueOnce([
      buildMockProductEntity({
        id: 103,
        sku: 'GM-CANDLE-103',
        clickCount: 215,
      }),
      buildMockProductEntity({ id: 101, sku: 'GM-TEA-101', clickCount: 142 }),
    ]);

    const stats = await service.getAffiliateStats();
    expect(click7dQb.innerJoin).toHaveBeenCalledWith(
      'click.product',
      'product',
    );
    expect(click7dQb.where).toHaveBeenCalledWith(
      "click.clickedAt >= NOW() - INTERVAL '7 days'",
    );
    expect(screenQb.innerJoin).toHaveBeenCalledWith('click.product', 'product');
    expect(screenQb.groupBy).toHaveBeenCalledWith('UPPER(click.sourceScreen)');
    expect(screenQb.orderBy).toHaveBeenCalledWith('COUNT(click.id)', 'DESC');
    expect(stats.totalProducts).toBe(5);
    expect(stats.activeProducts).toBe(4);
    expect(stats.totalClicks).toBe(595);
    expect(stats.clicksLast7Days).toBe(12);
    expect(stats.byMerchant).toEqual([
      { merchantSource: 'SHOPEE', productCount: 3, totalClicks: 304 },
      { merchantSource: 'TIKTOK', productCount: 1, totalClicks: 215 },
      { merchantSource: 'LAZADA', productCount: 1, totalClicks: 76 },
    ]);
    expect(stats.bySourceScreen).toEqual([
      { sourceScreen: 'PRODUCT_DETAIL', totalClicks: 8 },
      { sourceScreen: 'DISCOVERY', totalClicks: 4 },
    ]);
    expect(stats.topTrendingProducts.map((p) => p.sku)).toEqual([
      'GM-CANDLE-103',
      'GM-TEA-101',
    ]);
  });

  it('should normalize legacy Shopee/Lazada image and affiliate URLs while keeping custom URLs intact', () => {
    expect(
      normalizeCatalogImageUrl('https://cf.shopee.vn/file/vn-11134207-7r98o'),
    ).toBe('https://down-vn.img.susercontent.com/file/vn-11134207-7r98o');

    expect(
      normalizeCatalogAffiliateUrl(
        'https://shopee.vn/product/12345/67890',
        'Hộp Quà Trà Thảo Mộc',
      ),
    ).toBe('https://shopee.vn/hop-qua-tra-thao-moc-i.12345.67890');

    expect(
      normalizeCatalogAffiliateUrl(
        'https://www.lazada.vn/products/pdp-i987654321.html',
        'Nến Thơm Cao Cấp',
      ),
    ).toBe('https://www.lazada.vn/products/nen-thom-cao-cap-i987654321.html');

    expect(
      normalizeCatalogAffiliateUrl(
        'https://shopee.vn/giftmatch-tea-101',
        'Trà Thảo Mộc',
      ),
    ).toBe('https://shopee.vn/giftmatch-tea-101');

    expect(
      normalizeCatalogAffiliateUrl(
        'https://shop.tiktok.com/view/product/1730099135378262803',
        'Hộp Quà Tặng',
      ),
    ).toBe(
      'https://shop.tiktok.com/view/product/1730099135378262803?region=VN&locale=vi-VN',
    );

    expect(
      normalizeCatalogAffiliateUrl(
        'https://www.tiktok.com/view/product/1730099135378262803?source=tap',
        'Hộp Quà Tặng',
      ),
    ).toBe(
      'https://shop.tiktok.com/view/product/1730099135378262803?source=tap&region=VN&locale=vi-VN',
    );

    expect(expandCatalogTagSlugs(['me'])).toEqual(
      expect.arrayContaining(['me', 'mother']),
    );
  });

  it('should deduplicate legacy English relationship tags when Vietnamese tags exist and normalize RECIPIENT category', async () => {
    tagRepo.find.mockResolvedValueOnce([
      {
        id: 10,
        name: 'Mẹ',
        slug: 'mother',
        category: 'RELATIONSHIP',
        isActive: true,
      } as TagEntity,
      {
        id: 25,
        name: 'Mẹ',
        slug: 'me',
        category: 'RECIPIENT',
        isActive: true,
      } as TagEntity,
      {
        id: 26,
        name: '18-25 tuổi',
        slug: '18_25',
        category: 'AGE_GROUP',
        isActive: true,
      } as TagEntity,
    ]);

    const tags = await service.listTags();
    expect(tags.map((t) => ({ slug: t.slug, category: t.category }))).toEqual([
      { slug: 'me', category: 'RELATIONSHIP' },
      { slug: '18_25', category: 'AGE_GROUP' },
    ]);
  });
});
