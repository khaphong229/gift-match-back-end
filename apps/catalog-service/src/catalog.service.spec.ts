import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { CatalogController } from './catalog.controller';
import {
  buildUniqueProductSlug,
  CatalogService,
  escapeLikePattern,
} from './catalog.service';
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

interface MockQueryBuilder {
  leftJoinAndSelect: jest.Mock<MockQueryBuilder, unknown[]>;
  where: jest.Mock<MockQueryBuilder, [string, Record<string, unknown>?]>;
  andWhere: jest.Mock<MockQueryBuilder, [unknown, Record<string, unknown>?]>;
  orderBy: jest.Mock<MockQueryBuilder, [string, string?]>;
  addOrderBy: jest.Mock<MockQueryBuilder, [string, string?]>;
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
      increment: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<ProductEntity>>;
    tagRepo = {
      find: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<TagEntity>>;
    meaningRepo = {
      find: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<GiftMeaningEntity>>;
    productTagRepo = {
      save: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<ProductTagEntity>>;
    productMeaningRepo = {
      save: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<ProductMeaningEntity>>;
    affiliateClickRepo = {
      save: jest.fn(),
    } as unknown as jest.Mocked<Repository<AffiliateClickEntity>>;
    discoveryCollectionRepo = {
      find: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<DiscoveryCollectionEntity>>;
    discoveryCollectionItemRepo = {
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<DiscoveryCollectionItemEntity>>;

    dataSource = {
      isInitialized: false,
      transaction: jest.fn(),
      query: jest.fn().mockResolvedValue([]),
    };

    service = new CatalogService(
      productRepo,
      tagRepo,
      meaningRepo,
      productTagRepo,
      productMeaningRepo,
      affiliateClickRepo,
      discoveryCollectionRepo,
      discoveryCollectionItemRepo,
      dataSource as unknown as DataSource,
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

  it('should ignore spoofed body userId and extract verified x-user-id, x-forwarded-for, and user-agent in CatalogController', async () => {
    const controller = new CatalogController(service);
    const spy = jest.spyOn(service, 'recordAffiliateClick').mockResolvedValue({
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

  it('should filter avoidSlugs (case/whitespace normalized) and throw 503 on simulateFail in getCandidateProducts', async () => {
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
    const qb = createQueryBuilderMock([p1, p2]);
    productRepo.createQueryBuilder.mockReturnValue(qb as never);

    const res = await service.getCandidateProducts({
      budgetMax: 700000,
      avoidSlugs: [' TRA-THAO-MOC '],
    });
    expect(res.totalCandidates).toBe(1);
    expect(res.items[0].sku).toBe('GM-CANDLE-103');
  });
});
