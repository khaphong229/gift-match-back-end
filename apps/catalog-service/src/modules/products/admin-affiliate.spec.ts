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

  it('should list SHOPEE, TIKTOK, and LAZADA affiliate providers with product counts', async () => {
    const { service, productRepo } = createMocks();
    const qb = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([
        { merchant: 'SHOPEE', cnt: '150' },
        { merchant: 'TIKTOK', cnt: '80' },
      ]),
    };
    productRepo.createQueryBuilder.mockReturnValue(qb as never);

    const providers = await service.listAffiliateProviders();

    expect(providers).toHaveLength(3);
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
      sku: 'GM-API-SP-9001',
      externalItemId: 'SHOPEE-API-9001',
      merchantSource: 'SHOPEE',
      name: 'Old Name',
      slug: 'old-name-gm-api-sp-9001',
      price: 250_000,
      originalPrice: 300_000,
      thumbnailUrl: 'https://images.unsplash.com/photo-1544787219-7f47ccb76574',
      images: [],
      affiliateUrl: 'https://shopee.vn/old',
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
      { id: 1, slug: 'tra-thao-moc' } as TagEntity,
    ]);
    meaningRepo.find.mockResolvedValueOnce([
      { id: 2, slug: 'suc-khoe' } as GiftMeaningEntity,
    ]);
    productRepo.save
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...existing, id: 502, sku: 'GM-API-SP-9002' });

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
});
