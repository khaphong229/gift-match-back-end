import { ConflictException, NotFoundException } from '@nestjs/common';
import { QueryFailedError, Repository } from 'typeorm';
import { CatalogProductsClient } from '../catalog-products/catalog-products.client';
import { RecipientEntity } from '../recipients/entities/recipient.entity';
import { RecipientGiftEntity } from './entities/recipient-gift.entity';
import {
  RecipientGiftsService,
  isCalendarDate,
  todayInVietnam,
} from './recipient-gifts.service';

function buildGift(
  overrides: Partial<RecipientGiftEntity> = {},
): RecipientGiftEntity {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return Object.assign(new RecipientGiftEntity(), {
    id: 7,
    recipientId: 1,
    status: 'SAVED',
    source: 'CATALOG',
    productId: 101,
    productNameSnapshot: 'Bộ quà Trà',
    productThumbnailSnapshot: null,
    affiliateUrlSnapshot: null,
    merchantSourceSnapshot: 'SHOPEE',
    price: 650000,
    occasion: 'Sinh nhật',
    matchingSessionId: null,
    matchScore: null,
    matchReasons: [],
    giftedDate: null,
    notes: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

describe('RecipientGiftsService', () => {
  let giftRepository: {
    exists: jest.Mock;
    findOne: jest.Mock;
    save: jest.Mock;
    create: jest.Mock;
    delete: jest.Mock;
  };
  let recipientRepository: { exists: jest.Mock };
  let catalogProducts: { lookup: jest.Mock };
  let service: RecipientGiftsService;

  beforeEach(() => {
    giftRepository = {
      exists: jest.fn().mockResolvedValue(false),
      findOne: jest.fn(),
      save: jest.fn((gift: RecipientGiftEntity) => Promise.resolve(gift)),
      create: jest.fn((values: Partial<RecipientGiftEntity>) =>
        buildGift({ id: 8, ...values }),
      ),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    recipientRepository = { exists: jest.fn().mockResolvedValue(true) };
    catalogProducts = {
      lookup: jest.fn().mockResolvedValue({
        kind: 'found',
        product: {
          name: 'Bộ quà Trà',
          price: 650000,
          thumbnailUrl: 'https://img/101.jpg',
          affiliateUrl: 'https://shopee.vn/101',
          merchantSource: 'SHOPEE',
        },
      }),
    };
    service = new RecipientGiftsService(
      giftRepository as unknown as Repository<RecipientGiftEntity>,
      recipientRepository as unknown as Repository<RecipientEntity>,
      catalogProducts as unknown as CatalogProductsClient,
    );
  });

  describe('save', () => {
    it('should save the product with a catalog snapshot', async () => {
      const result = await service.save(5, 1, {
        productId: 101,
        occasion: 'Sinh nhật',
      });

      expect(result).toMatchObject({
        status: 'SAVED',
        source: 'CATALOG',
        productName: 'Bộ quà Trà',
        thumbnailUrl: 'https://img/101.jpg',
        price: 650000,
        occasion: 'Sinh nhật',
      });
    });

    it('should mark the source as MATCHING when a matching session is given', async () => {
      const result = await service.save(5, 1, {
        productId: 101,
        matchingSessionId: '7b1f0c0e-2f5a-4a51-9a35-2b3c4d5e6f70',
      });

      expect(result.source).toBe('MATCHING');
    });

    it('should reject a product already saved for the recipient', async () => {
      giftRepository.exists.mockResolvedValue(true);

      await expect(service.save(5, 1, { productId: 101 })).rejects.toThrow(
        ConflictException,
      );
    });

    it('should map a concurrent unique violation to RECIPIENT_GIFT_ALREADY_SAVED', async () => {
      giftRepository.save.mockRejectedValue(
        new QueryFailedError('INSERT', [], { code: '23505' } as never),
      );

      await expect(
        service.save(5, 1, { productId: 101 }),
      ).rejects.toMatchObject({
        response: { errorCode: 'RECIPIENT_GIFT_ALREADY_SAVED' },
      });
    });

    it('should save with a placeholder when catalog is unavailable', async () => {
      catalogProducts.lookup.mockResolvedValue({ kind: 'unavailable' });

      const result = await service.save(5, 1, { productId: 101 });

      expect(result).toMatchObject({ productName: 'Sản phẩm #101', price: 0 });
    });

    it('should reject a product missing from catalog', async () => {
      catalogProducts.lookup.mockResolvedValue({ kind: 'not_found' });

      await expect(
        service.save(5, 1, { productId: 999 }),
      ).rejects.toMatchObject({ response: { errorCode: 'PRODUCT_NOT_FOUND' } });
    });

    it("should return 404 for another user's recipient", async () => {
      recipientRepository.exists.mockResolvedValue(false);

      await expect(service.save(6, 1, { productId: 101 })).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('markGifted', () => {
    it('should move a saved gift to gifted with the paid price', async () => {
      giftRepository.findOne.mockResolvedValue(buildGift());

      const result = await service.markGifted(5, 1, 7, {
        giftedDate: '2026-11-20',
        price: 600000,
        notes: 'Mẹ rất thích',
      });

      expect(result).toMatchObject({
        status: 'GIFTED',
        giftedDate: '2026-11-20',
        price: 600000,
        occasion: 'Sinh nhật',
        notes: 'Mẹ rất thích',
      });
    });

    it('should reject a gift that is already gifted', async () => {
      giftRepository.findOne.mockResolvedValue(
        buildGift({ status: 'GIFTED', giftedDate: '2026-11-20' }),
      );

      await expect(
        service.markGifted(5, 1, 7, { giftedDate: '2026-11-21' }),
      ).rejects.toMatchObject({
        response: { errorCode: 'RECIPIENT_GIFT_ALREADY_GIFTED' },
      });
    });

    it('should reject a gifted date in the future', async () => {
      giftRepository.findOne.mockResolvedValue(buildGift());

      await expect(
        service.markGifted(5, 1, 7, { giftedDate: '2999-01-01' }),
      ).rejects.toMatchObject({
        response: { errorCode: 'INVALID_GIFTED_DATE' },
      });
    });

    it('should return 404 for a gift of another recipient', async () => {
      giftRepository.findOne.mockResolvedValue(null);

      await expect(
        service.markGifted(5, 1, 99, { giftedDate: '2026-11-20' }),
      ).rejects.toMatchObject({
        response: { errorCode: 'RECIPIENT_GIFT_NOT_FOUND' },
      });
    });
  });

  describe('update', () => {
    it('should clear occasion and notes when given empty strings', async () => {
      giftRepository.findOne.mockResolvedValue(
        buildGift({ notes: 'cũ', occasion: 'Tết' }),
      );

      const result = await service.update(5, 1, 7, {
        occasion: '',
        notes: '',
      });

      expect(result).toMatchObject({ occasion: null, notes: null });
    });

    it('should reject changing the gifted date of a saved gift', async () => {
      giftRepository.findOne.mockResolvedValue(buildGift());

      await expect(
        service.update(5, 1, 7, { giftedDate: '2026-11-20' }),
      ).rejects.toMatchObject({
        response: { errorCode: 'RECIPIENT_GIFT_NOT_GIFTED' },
      });
    });
  });

  describe('remove', () => {
    it('should delete an owned gift', async () => {
      giftRepository.findOne.mockResolvedValue(buildGift());

      await expect(service.remove(5, 1, 7)).resolves.toEqual({
        deleted: true,
        id: 7,
      });
      expect(giftRepository.delete).toHaveBeenCalledWith({ id: 7 });
    });
  });
});

describe('gift date helpers', () => {
  it('should accept a real calendar date', () => {
    expect(isCalendarDate('2024-02-29')).toBe(true);
  });

  it('should reject an impossible calendar date', () => {
    expect(isCalendarDate('2026-02-31')).toBe(false);
  });

  it('should use the Vietnam date near midnight UTC', () => {
    expect(todayInVietnam(new Date('2026-12-07T18:30:00.000Z'))).toBe(
      '2026-12-08',
    );
  });
});
