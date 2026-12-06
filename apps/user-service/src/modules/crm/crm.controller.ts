import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  NotFoundException,
  Optional,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import {
  IsArray,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { ResilientHttpService } from '@app/common';
import { resolveBillingInternalServiceToken } from '../../utils/billing-internal-token.util';
import { MailService } from '../mail/mail.service';
import { UsersService } from '../users/users.service';

export class CreateRecipientDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  userId: number;

  @ApiProperty({ example: 'Mẹ' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'MOTHER' })
  @IsString()
  @IsNotEmpty()
  relationship: string;

  @ApiProperty({ example: 'FEMALE', required: false })
  @IsOptional()
  @IsString()
  gender?: string;

  @ApiProperty({ example: '1995-03-15', required: false })
  @IsOptional()
  @IsDateString()
  birthday?: string;

  @ApiProperty({ example: 'Thích đồ công nghệ', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiProperty({ example: '46_60', required: false })
  @IsOptional()
  @IsString()
  ageGroup?: string;

  @ApiProperty({
    example: ['tra-thao-moc', 'cham-soc-suc-khoe'],
    required: false,
  })
  @IsOptional()
  @IsArray()
  interestSlugs?: string[];

  @ApiProperty({ example: ['nuoc-hoa-nong'], required: false })
  @IsOptional()
  @IsArray()
  avoidSlugs?: string[];

  @ApiProperty({ example: 300000, required: false })
  @IsOptional()
  @IsNumber()
  @Min(0)
  budgetMin?: number;

  @ApiProperty({ example: 1500000, required: false })
  @IsOptional()
  @IsNumber()
  @Min(0)
  budgetMax?: number;
}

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

export interface RecipientRecord {
  id: number;
  userId: number;
  name: string;
  relationship: string;
  gender: string;
  birthday?: string;
  notes?: string;
  ageGroup: string;
  interestSlugs: string[];
  avoidSlugs: string[];
  budgetMin: number;
  budgetMax: number;
  completenessScore: number;
  isCompletionRewarded: boolean;
  giftedProductIds: number[];
  createdAt: string;
}

@ApiTags('Recipients & Wishlists (M02 & M08)')
@Controller({ version: '1' })
export class CrmController {
  private defaultFreeMaxRecipientsQuota = 3;
  private freePlanQuotaFetchedAt = 0;

  private readonly userTiers = new Map<
    number,
    { tier: 'FREE' | 'PLUS' | 'PRO'; maxRecipientsQuota: number }
  >([
    [1, { tier: 'FREE', maxRecipientsQuota: 3 }],
    [2, { tier: 'PLUS', maxRecipientsQuota: 50 }],
  ]);

  private readonly recipients: RecipientRecord[] = [
    {
      id: 1,
      userId: 1,
      name: 'Mẹ',
      relationship: 'MOTHER',
      gender: 'FEMALE',
      ageGroup: '46_60',
      interestSlugs: ['tra-thao-moc', 'cham-soc-suc-khoe', 'khan-lua'],
      avoidSlugs: ['nuoc-hoa-nong'],
      budgetMin: 300000,
      budgetMax: 1500000,
      completenessScore: 85,
      isCompletionRewarded: true,
      giftedProductIds: [],
      createdAt: new Date().toISOString(),
    },
    {
      id: 2,
      userId: 1,
      name: 'Bạn gái Linh',
      relationship: 'PARTNER',
      gender: 'FEMALE',
      ageGroup: '18_25',
      interestSlugs: ['my-pham', 'nen-thom', 'trang-suc'],
      avoidSlugs: ['do-dien-tu'],
      budgetMin: 400000,
      budgetMax: 2000000,
      completenessScore: 90,
      isCompletionRewarded: true,
      giftedProductIds: [],
      createdAt: new Date().toISOString(),
    },
  ];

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

  @Get('recipients')
  @ApiOperation({
    summary: 'M02: Danh sách hồ sơ người nhận quà của người dùng',
  })
  listRecipients(@Query('userId') userId?: string) {
    const uid = userId ? Number(userId) : 1;
    return this.recipients.filter((r) => r.userId === uid);
  }

  @Get('recipients/:id')
  @ApiOperation({
    summary: 'M02: Xem chi tiết hồ sơ người nhận (phục vụ cả SVC-3 và SVC-4)',
  })
  getRecipient(@Param('id') id: string) {
    const found = this.recipients.find((r) => r.id === Number(id));
    if (!found) {
      throw new NotFoundException({
        errorCode: 'RECIPIENT_NOT_FOUND',
        message: `Không tìm thấy hồ sơ người nhận #${id}`,
      });
    }
    return found;
  }

  @Post('recipients')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M02: Tạo hồ sơ người nhận quà (Quy tắc nghiệp vụ 4xx: Giới hạn hồ sơ động theo cấu hình gói FREE / PRO)',
  })
  async createRecipient(@Body() dto: CreateRecipientDto) {
    if (
      dto.budgetMin !== undefined &&
      dto.budgetMax !== undefined &&
      dto.budgetMin > dto.budgetMax
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_BUDGET_RANGE',
        message: 'Ngân sách tối thiểu không được lớn hơn ngân sách tối đa.',
      });
    }

    const tierInfo = await this.resolveEffectiveTierInfo(dto.userId);
    const currentCount = this.recipients.filter(
      (r) => r.userId === dto.userId,
    ).length;

    // Quy tắc nghiệp vụ bắt buộc trả lỗi 4xx có ý nghĩa
    if (currentCount >= tierInfo.maxRecipientsQuota) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_FREE_PLAN_LIMIT',
        message: `Tài khoản gói ${tierInfo.tier} chỉ được tạo tối đa ${tierInfo.maxRecipientsQuota} hồ sơ người nhận. Vui lòng nâng cấp gói PLUS hoặc PRO để tạo thêm.`,
        currentCount,
        maxAllowed: tierInfo.maxRecipientsQuota,
      });
    }

    const interestSlugs = dto.interestSlugs ?? [];
    const avoidSlugs = dto.avoidSlugs ?? [];
    const completenessScore = Math.min(
      100,
      40 +
        (dto.ageGroup ? 20 : 0) +
        (interestSlugs.length > 0 ? 25 : 0) +
        (dto.budgetMax ? 15 : 0),
    );

    const created: RecipientRecord = {
      id: this.recipients.length + 1,
      userId: dto.userId,
      name: dto.name,
      relationship: dto.relationship,
      gender: dto.gender ?? 'OTHER',
      birthday: dto.birthday,
      notes: dto.notes,
      ageGroup: dto.ageGroup ?? '26_35',
      interestSlugs,
      avoidSlugs,
      budgetMin: dto.budgetMin ?? 100000,
      budgetMax: dto.budgetMax ?? 1000000,
      completenessScore,
      isCompletionRewarded: false,
      giftedProductIds: [],
      createdAt: new Date().toISOString(),
    };
    this.recipients.push(created);

    // Nếu hồ sơ hoàn thiện >= 80%, gọi sang SVC-5 (billing-service) để thưởng +50 Coin
    let rewardSyncStatus = 'NOT_ELIGIBLE';
    if (completenessScore >= 80) {
      const billingUrl =
        process.env.BILLING_SERVICE_URL ?? 'http://localhost:3005';
      try {
        await this.resilientHttp.request({
          serviceName: 'billing-service',
          url: `${billingUrl}/api/v1/wallet/events/recipient-completed`,
          method: 'POST',
          body: {
            userId: dto.userId,
            recipientId: created.id,
            idempotencyKey: `recipient-complete-${dto.userId}-${created.id}`,
          },
          timeoutMs: 1500,
          maxRetries: 1,
        });
        created.isCompletionRewarded = true;
        rewardSyncStatus = 'REWARDED_50_COINS';
      } catch {
        rewardSyncStatus = 'PENDING_ASYNC_SYNC';
      }

      await this.notifyBillingReferralQualifiedAction(dto.userId, created.id);
    }

    return {
      ...created,
      rewardSyncStatus,
    };
  }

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

  private async notifyBillingReferralQualifiedAction(
    userId: number,
    recipientId: number,
  ): Promise<void> {
    const serviceToken = resolveBillingInternalServiceToken();
    if (!serviceToken) {
      return;
    }

    let referredByCode: string | undefined;
    if (this.usersService) {
      try {
        const user = await this.usersService.findById(userId);
        const cleaned = user?.referredByCode?.trim().toUpperCase();
        if (cleaned) {
          referredByCode = cleaned;
        }
      } catch {
        referredByCode = undefined;
      }
    }

    const billingUrl = (
      process.env.BILLING_SERVICE_URL ?? 'http://localhost:3005'
    ).replace(/\/+$/, '');
    try {
      await this.resilientHttp.request({
        serviceName: 'billing-service',
        url: `${billingUrl}/api/v1/internal/referrals/eligible-event`,
        method: 'POST',
        headers: {
          'x-internal-service-name': 'user-service',
          'x-internal-service-token': serviceToken,
        },
        body: {
          eventId: `recipient-qualified:${userId}:${recipientId}`,
          referredUserId: userId,
          ...(referredByCode ? { referralCode: referredByCode } : {}),
          stage: 'FIRST_QUALIFIED_ACTION',
          occurredAt: new Date().toISOString(),
        },
        timeoutMs: 2000,
        maxRetries: 0,
      });
    } catch {
      // Bỏ qua an toàn khi người dùng không có bản ghi áp mã giới thiệu (404) hoặc billing tạm bận
    }
  }

  @Put('recipients/:id')
  @ApiOperation({ summary: 'M02: Cập nhật hồ sơ người nhận quà' })
  updateRecipient(
    @Param('id') id: string,
    @Body() dto: Partial<CreateRecipientDto>,
  ) {
    const found = this.recipients.find((r) => r.id === Number(id));
    if (!found) {
      throw new NotFoundException({
        errorCode: 'RECIPIENT_NOT_FOUND',
        message: `Không tìm thấy hồ sơ người nhận #${id}`,
      });
    }
    Object.assign(found, dto);
    return found;
  }

  @Delete('recipients/:id')
  @ApiOperation({ summary: 'M02: Xóa hồ sơ người nhận quà' })
  deleteRecipient(@Param('id') id: string) {
    const idx = this.recipients.findIndex((r) => r.id === Number(id));
    if (idx === -1) {
      throw new NotFoundException({
        errorCode: 'RECIPIENT_NOT_FOUND',
        message: `Không tìm thấy hồ sơ người nhận #${id}`,
      });
    }
    const [removed] = this.recipients.splice(idx, 1);
    return { deleted: true, id: removed.id };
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
      this.freePlanQuotaFetchedAt = Date.now();
      for (const [key, entry] of this.userTiers.entries()) {
        if (entry.tier === 'FREE') {
          this.userTiers.set(key, {
            tier: 'FREE',
            maxRecipientsQuota: body.maxRecipientsQuota,
          });
        }
      }
      if (this.usersService) {
        try {
          await this.usersService.updateDefaultFreeQuota(
            body.maxRecipientsQuota,
          );
        } catch (err: unknown) {
          this.logger.warn(
            `Không thể cập nhật max_recipients_quota mặc định trong user_db: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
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
    this.userTiers.set(uid, updated);
    if (this.usersService && Number.isInteger(uid) && uid > 0) {
      try {
        await this.usersService.updateSubscriptionTier(
          uid,
          updated.tier,
          updated.maxRecipientsQuota,
        );
      } catch (err: unknown) {
        this.logger.warn(
          `Không thể đồng bộ subscription_tier vào user_db cho userId=${uid}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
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

  private async resolveEffectiveTierInfo(
    userId: number,
  ): Promise<{ tier: 'FREE' | 'PLUS' | 'PRO'; maxRecipientsQuota: number }> {
    const stored = this.userTiers.get(userId);
    if (stored && stored.tier !== 'FREE') {
      return stored;
    }

    const now = Date.now();
    if (now - this.freePlanQuotaFetchedAt > 3_000) {
      const billingUrl =
        process.env.BILLING_SERVICE_URL ?? 'http://localhost:3005';
      try {
        const res = await this.resilientHttp.request<unknown>({
          serviceName: 'billing-service',
          url: `${billingUrl}/api/v1/subscriptions/plans`,
          method: 'GET',
          timeoutMs: 1500,
          maxRetries: 1,
        });
        if (Array.isArray(res.data)) {
          const freePlan = res.data.find(
            (item): item is Record<string, unknown> =>
              typeof item === 'object' &&
              item !== null &&
              String((item as Record<string, unknown>).code ?? '')
                .trim()
                .toUpperCase() === 'FREE',
          );
          const features =
            freePlan &&
            typeof freePlan.features === 'object' &&
            freePlan.features !== null
              ? (freePlan.features as Record<string, unknown>)
              : null;
          const rawQuota = Number(
            features?.maxRecipients ?? features?.max_recipients,
          );
          if (Number.isInteger(rawQuota) && rawQuota >= 1) {
            this.defaultFreeMaxRecipientsQuota = rawQuota;
            if (stored?.tier === 'FREE') {
              this.userTiers.set(userId, {
                tier: 'FREE',
                maxRecipientsQuota: rawQuota,
              });
            }
          }
        }
        this.freePlanQuotaFetchedAt = now;
      } catch {
        // Fallback an toàn về hạn mức FREE đã lưu trên bộ nhớ đệm khi billing-service tạm ngưng
      }
    }

    return {
      tier: 'FREE',
      maxRecipientsQuota: this.defaultFreeMaxRecipientsQuota,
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
