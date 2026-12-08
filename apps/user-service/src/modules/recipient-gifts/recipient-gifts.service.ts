import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, FindOptionsWhere, Repository } from 'typeorm';
import { isUniqueViolation } from '../../utils/is-unique-violation';
import {
  CatalogProductsClient,
  placeholderProductSnapshot,
} from '../catalog-products/catalog-products.client';
import { RecipientEntity } from '../recipients/entities/recipient.entity';
import {
  ListRecipientGiftsQueryDto,
  MarkRecipientGiftGiftedDto,
  SaveRecipientGiftDto,
  UpdateRecipientGiftDto,
} from './dto/recipient-gift-request.dto';
import {
  DeleteRecipientGiftResponseDto,
  RecipientGiftResponseDto,
  RecipientGiftSavedStatusResponseDto,
} from './dto/recipient-gift-response.dto';
import { RecipientGiftEntity } from './entities/recipient-gift.entity';

const GIFT_TIME_ZONE = 'Asia/Ho_Chi_Minh';

/** Ngày hôm nay theo giờ Việt Nam, dạng `YYYY-MM-DD`. */
export function todayInVietnam(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: GIFT_TIME_ZONE }).format(
    now,
  );
}

/** `YYYY-MM-DD` có thật trên lịch (loại các ngày như 2026-02-31). */
export function isCalendarDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/** Chuỗi rỗng nghĩa là xóa giá trị; `undefined` nghĩa là giữ nguyên. */
function blankToNull(value: string | undefined): string | null | undefined {
  return value === '' ? null : value;
}

export function toRecipientGiftResponse(
  gift: RecipientGiftEntity,
): RecipientGiftResponseDto {
  return {
    id: gift.id,
    recipientId: gift.recipientId,
    status: gift.status,
    source: gift.source,
    productId: gift.productId,
    productName: gift.productNameSnapshot,
    thumbnailUrl: gift.productThumbnailSnapshot,
    affiliateUrl: gift.affiliateUrlSnapshot,
    merchantSource: gift.merchantSourceSnapshot,
    price: gift.price,
    occasion: gift.occasion,
    matchingSessionId: gift.matchingSessionId,
    matchScore: gift.matchScore,
    matchReasons: gift.matchReasons ?? [],
    giftedDate: gift.giftedDate,
    notes: gift.notes,
    createdAt: gift.createdAt.toISOString(),
    updatedAt: gift.updatedAt.toISOString(),
  };
}

/**
 * Quà theo người nhận: lưu món định tặng (SAVED) và lịch sử đã tặng (GIFTED).
 * Mọi thao tác đều kiểm tra người nhận thuộc tài khoản đang đăng nhập;
 * người nhận của người khác được coi như không tồn tại (404).
 */
@Injectable()
export class RecipientGiftsService {
  constructor(
    @InjectRepository(RecipientGiftEntity)
    private readonly giftRepository: Repository<RecipientGiftEntity>,
    @InjectRepository(RecipientEntity)
    private readonly recipientRepository: Repository<RecipientEntity>,
    private readonly catalogProducts: CatalogProductsClient,
  ) {}

  async list(
    ownerId: number,
    recipientId: number,
    query: ListRecipientGiftsQueryDto,
  ): Promise<RecipientGiftResponseDto[]> {
    await this.assertRecipientOwned(ownerId, recipientId);

    const where: FindOptionsWhere<RecipientGiftEntity> = { recipientId };
    if (query.status) {
      where.status = query.status;
    }
    if (query.occasion) {
      where.occasion = query.occasion;
    }
    if (query.year) {
      where.giftedDate = Between(`${query.year}-01-01`, `${query.year}-12-31`);
    }

    const gifts = await this.giftRepository.find({
      where,
      order: {
        giftedDate: { direction: 'DESC', nulls: 'LAST' },
        createdAt: 'DESC',
        id: 'DESC',
      },
    });
    return gifts.map(toRecipientGiftResponse);
  }

  async save(
    ownerId: number,
    recipientId: number,
    dto: SaveRecipientGiftDto,
  ): Promise<RecipientGiftResponseDto> {
    await this.assertRecipientOwned(ownerId, recipientId);

    const isAlreadySaved = await this.giftRepository.exists({
      where: { recipientId, productId: dto.productId, status: 'SAVED' },
    });
    if (isAlreadySaved) {
      throw this.alreadySaved();
    }

    const lookup = await this.catalogProducts.lookup(dto.productId, 'add');
    if (lookup.kind === 'not_found') {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${dto.productId}.`,
      });
    }
    // catalog-service tắt: vẫn cho lưu với tên/giá tạm.
    const product =
      lookup.kind === 'found'
        ? lookup.product
        : placeholderProductSnapshot(dto.productId);

    try {
      const saved = await this.giftRepository.save(
        this.giftRepository.create({
          recipientId,
          status: 'SAVED',
          source:
            dto.source ?? (dto.matchingSessionId ? 'MATCHING' : 'CATALOG'),
          productId: dto.productId,
          productNameSnapshot: product.name,
          productThumbnailSnapshot: product.thumbnailUrl,
          affiliateUrlSnapshot: product.affiliateUrl,
          merchantSourceSnapshot: product.merchantSource,
          price: product.price,
          occasion: dto.occasion || null,
          matchingSessionId: dto.matchingSessionId ?? null,
          matchScore: dto.matchScore ?? null,
          matchReasons: dto.matchReasons ?? [],
          giftedDate: null,
          notes: null,
        }),
      );
      return toRecipientGiftResponse(saved);
    } catch (error: unknown) {
      // Hai request lưu cùng sản phẩm chạy song song: unique index chặn request thứ hai.
      if (isUniqueViolation(error)) {
        throw this.alreadySaved();
      }
      throw error;
    }
  }

  async markGifted(
    ownerId: number,
    recipientId: number,
    giftId: number,
    dto: MarkRecipientGiftGiftedDto,
  ): Promise<RecipientGiftResponseDto> {
    const gift = await this.findOwnedGiftOrFail(ownerId, recipientId, giftId);
    if (gift.status === 'GIFTED') {
      throw new ConflictException({
        errorCode: 'RECIPIENT_GIFT_ALREADY_GIFTED',
        message: 'Món quà này đã được đánh dấu đã tặng.',
      });
    }
    this.assertValidGiftedDate(dto.giftedDate);

    gift.status = 'GIFTED';
    gift.giftedDate = dto.giftedDate;
    gift.price = dto.price ?? gift.price;
    gift.occasion = dto.occasion || gift.occasion;
    gift.notes = dto.notes || gift.notes;
    return toRecipientGiftResponse(await this.giftRepository.save(gift));
  }

  async update(
    ownerId: number,
    recipientId: number,
    giftId: number,
    dto: UpdateRecipientGiftDto,
  ): Promise<RecipientGiftResponseDto> {
    const gift = await this.findOwnedGiftOrFail(ownerId, recipientId, giftId);
    if (dto.giftedDate !== undefined) {
      if (gift.status !== 'GIFTED') {
        throw new BadRequestException({
          errorCode: 'RECIPIENT_GIFT_NOT_GIFTED',
          message: 'Chỉ sửa được ngày tặng của món đã tặng.',
        });
      }
      this.assertValidGiftedDate(dto.giftedDate);
      gift.giftedDate = dto.giftedDate;
    }
    gift.price = dto.price ?? gift.price;
    const occasion = blankToNull(dto.occasion);
    if (occasion !== undefined) {
      gift.occasion = occasion;
    }
    const notes = blankToNull(dto.notes);
    if (notes !== undefined) {
      gift.notes = notes;
    }
    return toRecipientGiftResponse(await this.giftRepository.save(gift));
  }

  /** Bỏ lưu món SAVED, hoặc xóa dòng GIFTED khi người dùng đánh dấu nhầm. */
  async remove(
    ownerId: number,
    recipientId: number,
    giftId: number,
  ): Promise<DeleteRecipientGiftResponseDto> {
    const gift = await this.findOwnedGiftOrFail(ownerId, recipientId, giftId);
    await this.giftRepository.delete({ id: gift.id });
    return { deleted: true, id: gift.id };
  }

  /** Món này đang được lưu cho ai, và đã từng tặng ai (ngày gần nhất), trong các người nhận của tôi. */
  async getSavedStatus(
    ownerId: number,
    productId: number,
  ): Promise<RecipientGiftSavedStatusResponseDto> {
    const gifts = await this.giftRepository
      .createQueryBuilder('gift')
      .innerJoin('gift.recipient', 'recipient')
      .where('recipient.userId = :ownerId', { ownerId })
      .andWhere('recipient.deletedAt IS NULL')
      .andWhere('gift.productId = :productId', { productId })
      .getMany();

    const savedGiftIdByRecipient: Record<string, number> = {};
    const lastGiftedDateByRecipient: Record<string, string> = {};
    for (const gift of gifts) {
      const key = String(gift.recipientId);
      if (gift.status === 'SAVED') {
        savedGiftIdByRecipient[key] = gift.id;
        continue;
      }
      const current = lastGiftedDateByRecipient[key];
      if (gift.giftedDate && (!current || gift.giftedDate > current)) {
        lastGiftedDateByRecipient[key] = gift.giftedDate;
      }
    }
    return { productId, savedGiftIdByRecipient, lastGiftedDateByRecipient };
  }

  private async assertRecipientOwned(
    ownerId: number,
    recipientId: number,
  ): Promise<void> {
    const exists = await this.recipientRepository.exists({
      where: { id: recipientId, userId: ownerId },
    });
    if (!exists) {
      throw new NotFoundException({
        errorCode: 'RECIPIENT_NOT_FOUND',
        message: `Không tìm thấy hồ sơ người nhận #${recipientId}`,
      });
    }
  }

  private async findOwnedGiftOrFail(
    ownerId: number,
    recipientId: number,
    giftId: number,
  ): Promise<RecipientGiftEntity> {
    await this.assertRecipientOwned(ownerId, recipientId);
    const gift = await this.giftRepository.findOne({
      where: { id: giftId, recipientId },
    });
    if (!gift) {
      throw new NotFoundException({
        errorCode: 'RECIPIENT_GIFT_NOT_FOUND',
        message: `Không tìm thấy món quà #${giftId}.`,
      });
    }
    return gift;
  }

  private assertValidGiftedDate(giftedDate: string): void {
    if (!isCalendarDate(giftedDate) || giftedDate > todayInVietnam()) {
      throw new BadRequestException({
        errorCode: 'INVALID_GIFTED_DATE',
        message: 'Ngày tặng không hợp lệ hoặc nằm trong tương lai.',
      });
    }
  }

  private alreadySaved(): ConflictException {
    return new ConflictException({
      errorCode: 'RECIPIENT_GIFT_ALREADY_SAVED',
      message: 'Món quà này đã có trong danh sách lưu của người nhận.',
    });
  }
}
