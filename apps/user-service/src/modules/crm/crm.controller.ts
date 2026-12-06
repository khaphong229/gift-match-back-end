import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Optional,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional } from 'class-validator';
import { ResilientHttpService } from '@app/common';
import { resolveBillingInternalServiceToken } from '../../utils/billing-internal-token.util';
import { MailService } from '../mail/mail.service';
import { UsersService } from '../users/users.service';

export class AddWishlistItemDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  userId: number;

  @ApiProperty({ example: 101 })
  @IsInt()
  productId: number;

  @ApiProperty({ example: 1, required: false })
  @IsOptional()
  @IsInt()
  recipientId?: number;
}

@ApiTags('Wishlists (M08) & Internal Sync')
@Controller({ version: '1' })
export class CrmController {
  private defaultFreeMaxRecipientsQuota = 3;

  private readonly wishlists: Array<{
    id: number;
    userId: number;
    recipientId?: number;
    productId: number;
    productNameSnapshot: string;
    savedPrice: number;
    createdAt: string;
  }> = [
    {
      id: 1,
      userId: 1,
      recipientId: 1,
      productId: 101,
      productNameSnapshot: 'Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo Thượng Hạng',
      savedPrice: 650000,
      createdAt: new Date().toISOString(),
    },
  ];

  private readonly logger = new Logger(CrmController.name);

  constructor(
    private readonly resilientHttp: ResilientHttpService,
    @Optional() private readonly usersService?: UsersService,
    @Optional() private readonly mailService?: MailService,
  ) {}

  @Get('internal/users/:userId/referral-status')
  @ApiOperation({
    summary:
      'API nội bộ để SVC-5 (Billing Service) xác minh tài khoản người dùng đã kích hoạt hợp lệ cho luồng thưởng giới thiệu',
  })
  async getInternalUserReferralStatus(@Param('userId') userId: string) {
    const uid = Number(userId);
    if (!Number.isInteger(uid) || uid <= 0 || !this.usersService) {
      return {
        userId: Number.isFinite(uid) ? uid : 0,
        exists: false,
        isActive: false,
        referredByCode: null,
      };
    }

    const user = await this.usersService.findById(uid);
    if (!user) {
      return {
        userId: uid,
        exists: false,
        isActive: false,
        referredByCode: null,
      };
    }

    return {
      userId: user.id,
      exists: true,
      isActive: Number(user.status?.id) === 1,
      referredByCode: user.referredByCode ?? null,
    };
  }

  @Patch('internal/users/:userId/subscription-tier')
  @ApiOperation({
    summary:
      'API nội bộ để SVC-5 (Billing Service) đồng bộ hạn mức hồ sơ khi thanh toán gói VIP hoặc cập nhật gói FREE mặc định',
  })
  async syncSubscriptionTier(
    @Param('userId') userId: string,
    @Body()
    body: {
      tier: 'FREE' | 'PLUS' | 'PRO';
      maxRecipientsQuota: number;
      isDefaultFreePlan?: boolean;
    },
  ) {
    const uid = Number(userId);
    if (
      (uid === 0 || body.isDefaultFreePlan === true) &&
      body.tier === 'FREE' &&
      typeof body.maxRecipientsQuota === 'number' &&
      Number.isInteger(body.maxRecipientsQuota) &&
      body.maxRecipientsQuota >= 1
    ) {
      this.defaultFreeMaxRecipientsQuota = body.maxRecipientsQuota;
      if (this.usersService) {
        // user_db là nguồn hạn mức duy nhất khi tạo hồ sơ người nhận: lỗi ghi DB phải trả 5xx
        // để SVC-5 giữ trạng thái PENDING_SYNC và tự retry, thay vì báo đồng bộ thành công.
        try {
          await this.usersService.updateDefaultFreeQuota(
            body.maxRecipientsQuota,
          );
        } catch (err: unknown) {
          this.logger.error(
            `Không thể cập nhật max_recipients_quota mặc định trong user_db: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          throw err;
        }
      }
      return {
        userId: 0,
        tier: 'FREE' as const,
        maxRecipientsQuota: this.defaultFreeMaxRecipientsQuota,
        isDefaultFreePlan: true,
        syncedAt: new Date().toISOString(),
      };
    }

    const fallbackQuota =
      body.tier === 'FREE' ? this.defaultFreeMaxRecipientsQuota : 50;
    const updated = {
      tier: body.tier ?? 'PLUS',
      maxRecipientsQuota: body.maxRecipientsQuota ?? fallbackQuota,
    };
    if (this.usersService && Number.isInteger(uid) && uid > 0) {
      try {
        await this.usersService.updateSubscriptionTier(
          uid,
          updated.tier,
          updated.maxRecipientsQuota,
        );
      } catch (err: unknown) {
        this.logger.error(
          `Không thể đồng bộ subscription_tier vào user_db cho userId=${uid}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        throw err;
      }
    }
    return { userId: uid, ...updated, syncedAt: new Date().toISOString() };
  }

  @Post('internal/users/:userId/subscription-renewal-reminder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'API nội bộ để SVC-5 (Billing Service) gửi email nhắc gia hạn gói thành viên trước 3 ngày hết hạn',
  })
  async sendSubscriptionRenewalReminder(
    @Param('userId') userId: string,
    @Body()
    body: {
      planCode: string;
      planName: string;
      expiresAt: string;
      daysRemaining?: number;
      renewUrl?: string;
    },
  ) {
    const uid = Number(userId);
    if (!Number.isInteger(uid) || uid <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    if (!this.usersService || !this.mailService) {
      return {
        sent: false,
        userId: uid,
        reason: 'MAIL_OR_USER_SERVICE_NOT_AVAILABLE',
      };
    }

    const user = await this.usersService.findById(uid);
    if (!user || !user.email) {
      return {
        sent: false,
        userId: uid,
        reason: 'USER_EMAIL_NOT_FOUND',
      };
    }

    const expiresDate = new Date(body.expiresAt);
    const expiresAtFormatted = Number.isNaN(expiresDate.getTime())
      ? body.expiresAt
      : new Intl.DateTimeFormat('vi-VN', {
          dateStyle: 'short',
          timeStyle: 'short',
          timeZone: 'Asia/Ho_Chi_Minh',
        }).format(expiresDate);

    const daysRemaining =
      typeof body.daysRemaining === 'number' && body.daysRemaining > 0
        ? Math.ceil(body.daysRemaining)
        : 3;

    const recipientName =
      user.fullName?.trim() ||
      [user.firstName, user.lastName].filter(Boolean).join(' ').trim() ||
      'bạn';

    await this.mailService.sendSubscriptionRenewalReminder({
      to: user.email,
      data: {
        recipientName,
        planCode: body.planCode,
        planName: body.planName,
        expiresAtFormatted,
        daysRemaining,
        renewUrl: body.renewUrl,
      },
    });

    this.logger.log(
      `Đã gửi email nhắc gia hạn gói ${body.planCode} (hết hạn ${expiresAtFormatted}) cho userId=${uid}`,
    );

    const [localPart, domainPart] = user.email.split('@');
    const maskedEmail =
      localPart && domainPart
        ? `${localPart.slice(0, 2)}***@${domainPart}`
        : '***';

    return {
      sent: true,
      userId: uid,
      emailMasked: maskedEmail,
      planCode: body.planCode,
      expiresAt: body.expiresAt,
      sentAt: new Date().toISOString(),
    };
  }

  @Get('wishlists')
  @ApiOperation({
    summary:
      'M08: Xem danh sách Wishlist (gọi sang SVC-2 lấy giá mới nhất, có Fallback khi SVC-2 tắt)',
  })
  async listWishlist(@Query('userId') userId?: string) {
    const uid = userId ? Number(userId) : 1;
    const items = this.wishlists.filter((w) => w.userId === uid);
    const catalogUrl =
      process.env.CATALOG_SERVICE_URL ?? 'http://localhost:3002';

    const enriched = await Promise.all(
      items.map(async (item) => {
        try {
          const res = await this.resilientHttp.request<{
            price: number;
            status: string;
          }>({
            serviceName: 'catalog-service',
            url: `${catalogUrl}/api/v1/products/${item.productId}`,
            method: 'GET',
            timeoutMs: 1500,
            maxRetries: 1,
          });
          return {
            ...item,
            currentPrice: res.data.price,
            priceDrop: Math.max(0, item.savedPrice - res.data.price),
            catalogStatus: res.data.status,
            source: 'LIVE_CATALOG',
          };
        } catch {
          return {
            ...item,
            currentPrice: item.savedPrice,
            priceDrop: 0,
            catalogStatus: 'FALLBACK_SNAPSHOT',
            source: 'SNAPSHOT_FALLBACK',
          };
        }
      }),
    );

    return { userId: uid, items: enriched };
  }

  @Post('wishlists')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'M08: Thêm sản phẩm vào Wishlist' })
  async addWishlistItem(@Body() dto: AddWishlistItemDto) {
    const duplicate = this.wishlists.find(
      (w) => w.userId === dto.userId && w.productId === dto.productId,
    );
    if (duplicate) {
      throw new BadRequestException({
        errorCode: 'WISHLIST_ITEM_ALREADY_EXISTS',
        message: 'Sản phẩm này đã có trong Wishlist của bạn.',
      });
    }

    const catalogUrl =
      process.env.CATALOG_SERVICE_URL ?? 'http://localhost:3002';
    let productName = `Sản phẩm #${dto.productId}`;
    let price = 500000;

    try {
      const res = await this.resilientHttp.request<{
        name: string;
        price: number;
      }>({
        serviceName: 'catalog-service',
        url: `${catalogUrl}/api/v1/products/${dto.productId}`,
        method: 'GET',
        timeoutMs: 1500,
        maxRetries: 1,
      });
      productName = res.data.name;
      price = res.data.price;
    } catch {
      // Fallback nếu SVC-2 không phản hồi
    }

    const item = {
      id: this.wishlists.length + 1,
      userId: dto.userId,
      recipientId: dto.recipientId,
      productId: dto.productId,
      productNameSnapshot: productName,
      savedPrice: price,
      createdAt: new Date().toISOString(),
    };
    this.wishlists.push(item);
    return item;
  }
}
