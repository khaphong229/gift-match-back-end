import { UnprocessableEntityException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import {
  AffiliateClickEntity,
  GiftMeaningEntity,
  ProductEntity,
  ProductMeaningEntity,
  ProductTagEntity,
  TagEntity,
} from '../../entities';
import { ProductsService } from './products.service';

describe('ProductsService — Affiliate API Sync (R044 / FN-M03-04)', () => {
  const createMocks = () => {
    const productRepo = {
      createQueryBuilder: jest.fn(),
      find: jest.fn(),
      save: jest.fn(),
    } as unknown as jest.Mocked<Repository<ProductEntity>>;
    const tagRepo = {
      find: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<Repository<TagEntity>>;
    const meaningRepo = {
      find: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<Repository<GiftMeaningEntity>>;
    const productTagRepo = {
      save: jest.fn(),
    } as unknown as jest.Mocked<Repository<ProductTagEntity>>;
    const productMeaningRepo = {
      save: jest.fn(),
    } as unknown as jest.Mocked<Repository<ProductMeaningEntity>>;
    const affiliateClickRepo =
      {} as unknown as Repository<AffiliateClickEntity>;
    const resilientHttp = {
      request: jest.fn(),
    } as unknown as jest.Mocked<ResilientHttpService>;

    const service = new ProductsService(
      productRepo,
      tagRepo,
      meaningRepo,
      productTagRepo,
      productMeaningRepo,
      affiliateClickRepo,
      undefined,
      resilientHttp,
    );

    return {
      service,
      productRepo,
      tagRepo,
      meaningRepo,
      resilientHttp,
    };
  };

  it('should list SHOPEE, TIKTOK, LAZADA, and TIKI affiliate providers with product counts', async () => {
    const { service, productRepo } = createMocks();
    const qb = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([
        { merchant: 'SHOPEE', cnt: '150' },
        { merchant: 'TIKTOK', cnt: '80' },
        { merchant: 'TIKI', cnt: '45' },
      ]),
    };
    productRepo.createQueryBuilder.mockReturnValue(qb as never);

    const providers = await service.listAffiliateProviders();

    expect(providers).toHaveLength(4);
    expect(providers[0]).toEqual(
      expect.objectContaining({
        merchantSource: 'SHOPEE',
        syncedProductsCount: 150,
      }),
    );
    expect(providers[2]).toEqual(
      expect.objectContaining({
        merchantSource: 'LAZADA',
        syncedProductsCount: 0,
      }),
    );
    expect(providers[3]).toEqual(
      expect.objectContaining({
        merchantSource: 'TIKI',
        syncedProductsCount: 45,
      }),
    );
  });

  it('should preview partner feed items in dryRun mode without writing to DB', async () => {
    const { service, productRepo } = createMocks();
    productRepo.find.mockResolvedValueOnce([]);

    const res = await service.syncAffiliateProducts({
      merchantSource: 'SHOPEE',
      dryRun: true,
    });

    expect(res.valid).toBe(true);
    expect(res.dryRun).toBe(true);
    expect(res.sourceMode).toBe('PARTNER_ADAPTER');
    expect(res.createdCount).toBe(2);
    expect(res.updatedCount).toBe(0);
    expect(productRepo.save).not.toHaveBeenCalled();
  });

  it('should reject localhost and private network affiliate feed URLs with 422 INVALID_AFFILIATE_FEED_URL', async () => {
    const { service } = createMocks();

    await expect(
      service.syncAffiliateProducts({
        merchantSource: 'SHOPEE',
        feedUrl: 'https://127.0.0.1/internal-feed.json',
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    await expect(
      service.syncAffiliateProducts({
        merchantSource: 'TIKTOK',
        feedUrl: 'http://partner.tiktok.com/feed.json',
      }),
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it('should upsert existing partner products and insert new ones when dryRun is false', async () => {
    const { service, productRepo, tagRepo, meaningRepo } = createMocks();
    const existing = {
      id: 501,
      sku: '41900708696',
      externalItemId: '41900708696',
      merchantSource: 'SHOPEE',
      name: 'Old Name',
      slug: 'old-name-41900708696',
      price: 99_000,
      originalPrice: 99_000,
      thumbnailUrl:
        'https://cf.shopee.vn/file/vn-11134207-7ra0g-m9phquc8xli2a7',
      images: [],
      affiliateUrl: 'https://shopee.vn/product/13560045/41900708696',
      customMeaningText: 'Old',
      rating: 4.8,
      reviewCount: 10,
      clickCount: 5,
      status: 'ACTIVE',
      deletedAt: null,
      productTags: [],
      productMeanings: [],
    } as unknown as ProductEntity;

    productRepo.find
      .mockResolvedValueOnce([existing])
      .mockResolvedValueOnce([existing]);
    tagRepo.find.mockResolvedValueOnce([
      { id: 1, slug: 'cham-soc-suc-khoe' } as TagEntity,
    ]);
    meaningRepo.find.mockResolvedValueOnce([
      { id: 2, slug: 'suc-khoe' } as GiftMeaningEntity,
    ]);
    productRepo.save
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...existing, id: 502, sku: '29002244380' });

    const res = await service.syncAffiliateProducts({
      merchantSource: 'SHOPEE',
      dryRun: false,
    });

    expect(res.valid).toBe(true);
    expect(res.dryRun).toBe(false);
    expect(res.createdCount).toBe(1);
    expect(res.updatedCount).toBe(1);
    expect(productRepo.save).toHaveBeenCalledTimes(2);
  });

  it('should preview built-in partner feeds for TIKTOK and TIKI in dryRun mode', async () => {
    const { service, productRepo } = createMocks();
    productRepo.find.mockResolvedValue([]);

    const tiktokRes = await service.syncAffiliateProducts({
      merchantSource: 'TIKTOK',
      dryRun: true,
    });
    const tikiRes = await service.syncAffiliateProducts({
      merchantSource: 'TIKI',
      dryRun: true,
    });

    expect(tiktokRes.valid).toBe(true);
    expect(tiktokRes.sourceMode).toBe('PARTNER_ADAPTER');
    expect(tiktokRes.createdCount).toBe(2);
    expect(tikiRes.valid).toBe(true);
    expect(tikiRes.sourceMode).toBe('PARTNER_ADAPTER');
    expect(tikiRes.createdCount).toBe(2);
  });
});
