import { randomBytes } from 'node:crypto';
import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { ResilientHttpService, getServiceUrl } from '@app/common';
import { AllConfigType } from '../../config/config.type';
import { UserEntity } from '../users/entities/user.entity';
import { EnableWishlistShareDto } from './dto/wishlist-request.dto';
import {
  DeleteWishlistItemResponseDto,
  MyWishlistResponseDto,
  PublicWishlistResponseDto,
  WishlistItemResponseDto,
  WishlistPriceSource,
  WishlistShareStatusDto,
} from './dto/wishlist-response.dto';
import { WishlistItemEntity } from './entities/wishlist-item.entity';
import { WishlistShareEntity } from './entities/wishlist-share.entity';

/** Thông tin sản phẩm cần chụp lại khi lưu và khi hiển thị wishlist. */
interface CatalogProductSnapshot {
  name: string;
  price: number;
  thumbnailUrl: string | null;
  affiliateUrl: string | null;
  merchantSource: string | null;
}

type CatalogLookupResult =
  | { kind: 'found'; product: CatalogProductSnapshot }
  | { kind: 'not_found' }
  | { kind: 'unavailable' };

/**
 * Gateway chờ user-service tối đa 3 giây, nên tổng thời gian gọi catalog phải nằm dưới mức đó:
 * - Khi thêm món: 1 giây x 2 lần thử (cần dữ liệu thật để chụp lại tên/giá).
 * - Khi hiển thị: 0,8 giây, không thử lại; quá giờ thì dùng ngay dữ liệu đã lưu.
 */
const CATALOG_CALL_POLICY = {
  add: { timeoutMs: 1000, maxRetries: 1 },
  display: { timeoutMs: 800, maxRetries: 0 },
} as const;

type CatalogCallMode = keyof typeof CATALOG_CALL_POLICY;
/** 24 byte ngẫu nhiên mã hóa base64url thành 32 ký tự, vừa cột `share_token` (64). */
const SHARE_TOKEN_BYTES = 24;
const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const PG_UNIQUE_VIOLATION = '23505';
const DEFAULT_OWNER_NAME = 'Người dùng GiftMatch';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** catalog-service có thể trả thẳng sản phẩm hoặc bọc trong `{ success, data }`. */
function parseCatalogProduct(body: unknown): CatalogProductSnapshot | null {
  const payload =
    isRecord(body) && body.success === true && isRecord(body.data)
      ? body.data
      : body;
  if (!isRecord(payload)) {
    return null;
  }
  const name = optionalString(payload.name);
  const price = Number(payload.price);
  if (!name || !Number.isFinite(price) || price < 0) {
    return null;
  }
  return {
    name: name.slice(0, 200),
    price: Math.round(price),
    thumbnailUrl: optionalString(payload.thumbnailUrl)?.slice(0, 500) ?? null,
    affiliateUrl: optionalString(payload.affiliateUrl),
    merchantSource:
      optionalString(payload.merchantSource)?.slice(0, 50) ?? null,
  };
}

/** Tên tạm khi lưu lúc catalog-service tắt; gặp tên này thì bản chụp cần được làm mới. */
function placeholderProductName(productId: number): string {
  return `Sản phẩm #${productId}`;
}

function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError: unknown = error.driverError;
  return isRecord(driverError) && driverError.code === PG_UNIQUE_VIOLATION;
}

@Injectable()
export class WishlistsService {
  private readonly logger = new Logger(WishlistsService.name);

  constructor(
    @InjectRepository(WishlistItemEntity)
    private readonly itemRepository: Repository<WishlistItemEntity>,
    @InjectRepository(WishlistShareEntity)
    private readonly shareRepository: Repository<WishlistShareEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    private readonly resilientHttp: ResilientHttpService,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  async getMyWishlist(userId: number): Promise<MyWishlistResponseDto> {
    const [items, share] = await Promise.all([
      this.itemRepository.find({
        where: { userId },
        order: { createdAt: 'DESC', id: 'DESC' },
      }),
      this.shareRepository.findOne({ where: { userId } }),
    ]);

    return {
      items: await Promise.all(items.map((item) => this.toLiveItem(item))),
      share: this.toShareStatus(share),
    };
  }

  async addItem(
    userId: number,
    productId: number,
  ): Promise<WishlistItemResponseDto> {
    const exists = await this.itemRepository.exists({
      where: { userId, productId },
    });
    if (exists) {
      throw this.itemAlreadyExists();
    }

    const lookup = await this.lookupProduct(productId, 'add');
    if (lookup.kind === 'not_found') {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${productId}.`,
      });
    }

    // catalog-service tắt: vẫn cho lưu, tên/giá tạm sẽ được làm mới khi catalog hoạt động lại.
    const product: CatalogProductSnapshot =
      lookup.kind === 'found'
        ? lookup.product
        : {
            name: placeholderProductName(productId),
            price: 0,
            thumbnailUrl: null,
            affiliateUrl: null,
            merchantSource: null,
          };

    let saved: WishlistItemEntity;
    try {
      saved = await this.itemRepository.save(
        this.itemRepository.create({
          userId,
          productId,
          productNameSnapshot: product.name,
          productThumbnailSnapshot: product.thumbnailUrl,
          affiliateUrlSnapshot: product.affiliateUrl,
          merchantSourceSnapshot: product.merchantSource ?? 'SHOPEE',
          savedPrice: product.price,
        }),
      );
    } catch (error: unknown) {
      // Hai request thêm cùng sản phẩm chạy song song: ràng buộc UNIQUE chặn request thứ hai.
      if (isUniqueViolation(error)) {
        throw this.itemAlreadyExists();
      }
      throw error;
    }

    return this.toItemResponse(
      saved,
      lookup.kind === 'found' ? lookup.product : null,
    );
  }

  async removeItem(
    userId: number,
    productId: number,
  ): Promise<DeleteWishlistItemResponseDto> {
    const result = await this.itemRepository.delete({ userId, productId });
    if (!result.affected) {
      throw new NotFoundException({
        errorCode: 'WISHLIST_ITEM_NOT_FOUND',
        message: `Sản phẩm #${productId} không có trong wishlist của bạn.`,
      });
    }
    return { deleted: true, productId };
  }

  async getShareStatus(userId: number): Promise<WishlistShareStatusDto> {
    return this.toShareStatus(
      await this.shareRepository.findOne({ where: { userId } }),
    );
  }

  /**
   * Bật chia sẻ. Mỗi lần bật đều sinh token mới và đặt lại lượt xem,
   * nên link đã gửi trước đó (kể cả khi đang bật) không còn dùng được.
   */
  async enableShare(
    userId: number,
    dto: EnableWishlistShareDto,
  ): Promise<WishlistShareStatusDto> {
    const values: Partial<WishlistShareEntity> = {
      userId,
      shareToken: randomBytes(SHARE_TOKEN_BYTES).toString('base64url'),
      isActive: true,
      viewCount: 0,
    };
    if (dto.publicTitle !== undefined) {
      values.publicTitle = dto.publicTitle.trim() || null;
    }

    await this.shareRepository.upsert(values, {
      conflictPaths: ['userId'],
      skipUpdateIfNoValuesChanged: false,
    });
    return this.getShareStatus(userId);
  }

  async disableShare(userId: number): Promise<WishlistShareStatusDto> {
    await this.shareRepository.update({ userId }, { isActive: false });
    return this.getShareStatus(userId);
  }

  async getPublicWishlist(token: string): Promise<PublicWishlistResponseDto> {
    const share = SHARE_TOKEN_PATTERN.test(token)
      ? await this.shareRepository.findOne({
          where: { shareToken: token, isActive: true },
        })
      : null;
    if (!share) {
      throw new NotFoundException({
        errorCode: 'WISHLIST_NOT_SHARED',
        message: 'Wishlist này không tồn tại hoặc chủ sở hữu đã tắt chia sẻ.',
      });
    }

    const [owner, items] = await Promise.all([
      this.userRepository.findOne({
        where: { id: share.userId },
        select: { id: true, fullName: true, firstName: true, lastName: true },
        loadEagerRelations: false,
      }),
      this.itemRepository.find({
        where: { userId: share.userId },
        order: { createdAt: 'DESC', id: 'DESC' },
      }),
      this.shareRepository.increment({ id: share.id }, 'viewCount', 1),
    ]);

    const liveItems = await Promise.all(
      items.map((item) => this.toLiveItem(item)),
    );

    return {
      ownerName: this.resolveOwnerName(owner),
      publicTitle: share.publicTitle,
      items: liveItems.map((item) => ({
        productId: item.productId,
        productName: item.productName,
        thumbnailUrl: item.thumbnailUrl,
        affiliateUrl: item.affiliateUrl,
        merchantSource: item.merchantSource,
        currentPrice: item.currentPrice,
        priceSource: item.priceSource,
      })),
    };
  }

  private async lookupProduct(
    productId: number,
    mode: CatalogCallMode,
  ): Promise<CatalogLookupResult> {
    try {
      const response = await this.resilientHttp.request<unknown>({
        serviceName: 'catalog-service',
        url: `${getServiceUrl('catalog-service').replace(/\/+$/, '')}/api/v1/products/${productId}`,
        method: 'GET',
        ...CATALOG_CALL_POLICY[mode],
      });
      const product = parseCatalogProduct(response.data);
      return product ? { kind: 'found', product } : { kind: 'unavailable' };
    } catch (error: unknown) {
      if (
        error instanceof HttpException &&
        error.getStatus() === Number(HttpStatus.NOT_FOUND)
      ) {
        return { kind: 'not_found' };
      }
      this.logger.warn(
        `Không lấy được sản phẩm #${productId} từ catalog-service, dùng dữ liệu đã lưu: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return { kind: 'unavailable' };
    }
  }

  /** Hiển thị theo dữ liệu mới nhất của catalog; catalog tắt hoặc đã ẩn sản phẩm thì dùng bản chụp. */
  private async toLiveItem(
    item: WishlistItemEntity,
  ): Promise<WishlistItemResponseDto> {
    const lookup = await this.lookupProduct(item.productId, 'display');
    if (lookup.kind !== 'found') {
      return this.toItemResponse(item, null);
    }
    if (item.productNameSnapshot === placeholderProductName(item.productId)) {
      await this.backfillSnapshot(item, lookup.product);
    }
    return this.toItemResponse(item, lookup.product);
  }

  /** Món được lưu lúc catalog tắt: ghi lại tên, ảnh, link và giá thật làm giá lúc lưu. */
  private async backfillSnapshot(
    item: WishlistItemEntity,
    product: CatalogProductSnapshot,
  ): Promise<void> {
    item.productNameSnapshot = product.name;
    item.productThumbnailSnapshot = product.thumbnailUrl;
    item.affiliateUrlSnapshot = product.affiliateUrl;
    item.merchantSourceSnapshot = product.merchantSource ?? 'SHOPEE';
    item.savedPrice = product.price;
    try {
      await this.itemRepository.update(
        { id: item.id },
        {
          productNameSnapshot: item.productNameSnapshot,
          productThumbnailSnapshot: item.productThumbnailSnapshot,
          affiliateUrlSnapshot: item.affiliateUrlSnapshot,
          merchantSourceSnapshot: item.merchantSourceSnapshot,
          savedPrice: item.savedPrice,
        },
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Không cập nhật được bản chụp wishlist #${item.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private toItemResponse(
    item: WishlistItemEntity,
    live: CatalogProductSnapshot | null,
  ): WishlistItemResponseDto {
    const priceSource: WishlistPriceSource = live
      ? 'LIVE_CATALOG'
      : 'SNAPSHOT_FALLBACK';
    const currentPrice = live?.price ?? item.savedPrice;
    return {
      id: item.id,
      productId: item.productId,
      productName: live?.name ?? item.productNameSnapshot,
      thumbnailUrl: live?.thumbnailUrl ?? item.productThumbnailSnapshot,
      affiliateUrl: live?.affiliateUrl ?? item.affiliateUrlSnapshot,
      merchantSource: live?.merchantSource ?? item.merchantSourceSnapshot,
      savedPrice: item.savedPrice,
      currentPrice,
      priceDrop: Math.max(0, item.savedPrice - currentPrice),
      priceSource,
      createdAt: item.createdAt.toISOString(),
    };
  }

  private toShareStatus(
    share: WishlistShareEntity | null,
  ): WishlistShareStatusDto {
    const isActive = share?.isActive ?? false;
    const shareToken = isActive && share ? share.shareToken : null;
    return {
      isActive,
      shareToken,
      shareUrl: shareToken ? this.buildShareUrl(shareToken) : null,
      publicTitle: share?.publicTitle ?? null,
      viewCount: share?.viewCount ?? 0,
    };
  }

  private buildShareUrl(token: string): string {
    const frontendDomain = this.configService
      .get('app.frontendDomain', { infer: true })
      ?.replace(/\/+$/, '');
    return `${frontendDomain ?? ''}/w/${token}`;
  }

  private resolveOwnerName(owner: UserEntity | null): string {
    const fullName = owner?.fullName?.trim();
    if (fullName) {
      return fullName;
    }
    const joined = [owner?.firstName, owner?.lastName]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(' ');
    return joined || DEFAULT_OWNER_NAME;
  }

  private itemAlreadyExists(): ConflictException {
    return new ConflictException({
      errorCode: 'WISHLIST_ITEM_ALREADY_EXISTS',
      message: 'Sản phẩm này đã có trong wishlist của bạn.',
    });
  }
}
