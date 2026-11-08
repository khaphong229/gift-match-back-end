import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsOptional, IsString, Min } from 'class-validator';
import { ResilientHttpService } from '@app/common';
import {
  ServiceAuth,
  SignedWebhook,
  UserAuth,
} from './common/decorators/auth.decorators';
import { EffectiveUserId } from './common/decorators/principal.decorator';

export class CheckoutSubscriptionDto {
  @ApiPropertyOptional({
    example: 1,
    description:
      'Chỉ để tương thích ngược: nếu gửi thì PHẢI trùng userId trong JWT (403 nếu khác).',
  })
  @IsOptional()
  @IsInt()
  userId?: number;

  @ApiProperty({
    example: 'PLUS_MONTHLY',
    description: 'PLUS_MONTHLY | PRO_YEARLY',
  })
  @IsString()
  @IsNotEmpty()
  planCode: string;

  @ApiProperty({ example: 'SEPAY', description: 'SEPAY | PAYOS' })
  @IsString()
  @IsNotEmpty()
  provider: string;
}

export class WalletDeductDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  userId: number;

  @ApiProperty({ example: 10 })
  @IsInt()
  @Min(1)
  amount: number;

  @ApiProperty({ example: 'MATCHING_DEDUCT' })
  @IsString()
  @IsNotEmpty()
  reasonCode: string;

  @ApiProperty({ example: 'ms-12345' })
  @IsString()
  @IsNotEmpty()
  refId: string;

  @ApiProperty({ example: 'idem-key-001' })
  @IsString()
  @IsNotEmpty()
  idempotencyKey: string;
}

@ApiTags('Subscriptions, VietQR & Gift Coin Wallet (M09 & M10)')
@Controller({ version: '1' })
export class BillingController {
  private readonly plans = [
    {
      id: 1,
      code: 'FREE',
      name: 'Gói Miễn Phí',
      price: 0,
      billingCycleDays: 30,
      features: { maxRecipients: 3, dailyFreeSpins: 1, bonusCoins: 0 },
    },
    {
      id: 2,
      code: 'PLUS_MONTHLY',
      name: 'Gói GiftMatch Plus (Tháng)',
      price: 49000,
      billingCycleDays: 30,
      features: { maxRecipients: 50, dailyFreeSpins: 3, bonusCoins: 200 },
    },
    {
      id: 3,
      code: 'PRO_YEARLY',
      name: 'Gói GiftMatch VIP Pro (Năm)',
      price: 399000,
      billingCycleDays: 365,
      features: { maxRecipients: 100, dailyFreeSpins: 5, bonusCoins: 1000 },
    },
  ];

  private readonly activeSubscriptions = new Map<
    number,
    { planCode: string; status: string; expiresAt: string }
  >();

  private readonly transactions: Array<{
    orderCode: string;
    userId: number;
    planCode: string;
    amount: number;
    provider: string;
    status: 'PENDING' | 'PAID' | 'PAID_PENDING_SYNC';
    qrCodeUrl: string;
    createdAt: string;
  }> = [];

  private readonly wallets = new Map<
    number,
    {
      coinBalance: number;
      currentStreak: number;
      lastCheckinDate: string | null;
    }
  >([
    [1, { coinBalance: 120, currentStreak: 2, lastCheckinDate: null }],
    [2, { coinBalance: 300, currentStreak: 5, lastCheckinDate: null }],
  ]);

  private readonly coinLedgers: Array<{
    id: number;
    userId: number;
    amount: number;
    balanceAfter: number;
    reasonCode: string;
    refId: string;
    idempotencyKey: string;
    createdAt: string;
  }> = [];

  private readonly processedIdempotencyKeys = new Set<string>();
  private readonly deadLetterQueue: Array<{
    idempotencyKey: string;
    payload: unknown;
    reason: string;
    failedAt: string;
  }> = [];

  constructor(private readonly resilientHttp: ResilientHttpService) {}

  @Get('subscriptions/plans')
  @ApiOperation({
    summary:
      'M09: Danh sách các gói dịch vụ Subscription (Free, Plus, VIP Pro)',
  })
  getPlans() {
    return this.plans;
  }

  @Post('subscriptions/checkout')
  @HttpCode(HttpStatus.CREATED)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }] })
  @ApiOperation({
    summary:
      'M09: Tạo lệnh thanh toán gói VIP qua VietQR (yêu cầu JWT; userId lấy từ JWT; chống đăng ký trùng gói đang kích hoạt)',
  })
  checkoutSubscription(
    @Body() dto: CheckoutSubscriptionDto,
    @EffectiveUserId() userId: number,
  ) {
    const plan = this.plans.find((p) => p.code === dto.planCode);
    if (!plan || plan.code === 'FREE') {
      throw new BadRequestException({
        errorCode: 'INVALID_SUBSCRIPTION_PLAN',
        message: 'Mã gói dịch vụ cần thanh toán không hợp lệ.',
      });
    }

    const currentSub = this.activeSubscriptions.get(userId);
    if (
      currentSub &&
      currentSub.planCode === dto.planCode &&
      currentSub.status === 'ACTIVE'
    ) {
      throw new ConflictException({
        errorCode: 'PLAN_ALREADY_ACTIVE',
        message: `Tài khoản đang kích hoạt sẵn gói ${dto.planCode} (hết hạn: ${currentSub.expiresAt}).`,
      });
    }

    const orderCode = `GM${userId}${Date.now().toString().slice(-6)}`;
    const tx = {
      orderCode,
      userId,
      planCode: plan.code,
      amount: plan.price,
      provider: dto.provider,
      status: 'PENDING' as const,
      qrCodeUrl: `https://img.vietqr.io/image/MB-0987654321-compact2.png?amount=${plan.price}&addInfo=${orderCode}`,
      createdAt: new Date().toISOString(),
    };
    this.transactions.push(tx);
    return tx;
  }

  @Post('payments/webhook')
  @HttpCode(HttpStatus.OK)
  @SignedWebhook('AUTO')
  @ApiOperation({
    summary:
      'M09: Webhook SePay/PayOS (chỉ chấp nhận callback có chữ ký/khoá provider hợp lệ, không dùng JWT) -> kích hoạt gói & đồng bộ sang SVC-1',
  })
  async handlePaymentWebhook(
    @Body()
    body: {
      orderCode: string;
      amountPaid: number;
      providerTxId: string;
    },
  ) {
    if (this.processedIdempotencyKeys.has(body.providerTxId)) {
      return {
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        providerTxId: body.providerTxId,
      };
    }

    const tx = this.transactions.find((t) => t.orderCode === body.orderCode);
    if (!tx) {
      throw new BadRequestException({
        errorCode: 'ORDER_CODE_NOT_FOUND',
        message: `Không tìm thấy giao dịch với nội dung chuyển khoản '${body.orderCode}'`,
      });
    }

    this.processedIdempotencyKeys.add(body.providerTxId);
    tx.status = 'PAID';

    const expiresAt = new Date(
      Date.now() + 30 * 24 * 60 * 60 * 1000,
    ).toISOString();
    this.activeSubscriptions.set(tx.userId, {
      planCode: tx.planCode,
      status: 'ACTIVE',
      expiresAt,
    });

    // Luồng nhiều bước: gọi sang SVC-1 (User Service) nâng hạn mức hồ sơ người nhận lên 50
    const userServiceUrl =
      process.env.USER_SERVICE_URL ?? 'http://localhost:3001';
    try {
      await this.resilientHttp.request({
        serviceName: 'user-service',
        url: `${userServiceUrl}/api/v1/internal/users/${tx.userId}/subscription-tier`,
        method: 'PATCH',
        body: { tier: 'PLUS', maxRecipientsQuota: 50 },
        timeoutMs: 1500,
        maxRetries: 2,
      });
    } catch {
      tx.status = 'PAID_PENDING_SYNC';
    }

    return {
      orderCode: tx.orderCode,
      userId: tx.userId,
      subscriptionStatus: tx.status,
      expiresAt,
    };
  }

  @Get('wallet')
  @UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: true })
  @ApiQuery({
    name: 'userId',
    required: false,
    description:
      'Tương thích ngược: bỏ trống = ví của chính mình (từ JWT); user khác chỉ ADMIN được xem.',
  })
  @ApiOperation({
    summary:
      'M10: Xem số dư Gift Coin, chuỗi điểm danh Streak & lịch sử biến động (yêu cầu JWT, chỉ ví của chính mình)',
  })
  getWallet(@EffectiveUserId() uid: number) {
    const wallet = this.getOrCreateWallet(uid);
    const ledgers = this.coinLedgers.filter((l) => l.userId === uid);
    return {
      userId: uid,
      ...wallet,
      ledgers,
      deadLetterQueueCount: this.deadLetterQueue.length,
    };
  }

  @Post('wallet/checkin')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }] })
  @ApiOperation({
    summary:
      'M10: Điểm danh hằng ngày nhận Coin (yêu cầu JWT; chống điểm danh 2 lần trong cùng 1 ngày 409)',
  })
  dailyCheckin(@EffectiveUserId() userId: number) {
    const wallet = this.getOrCreateWallet(userId);
    const today = new Date().toISOString().slice(0, 10);

    // Quy tắc nghiệp vụ trả lỗi 4xx có ý nghĩa (Yêu cầu #3)
    if (wallet.lastCheckinDate === today) {
      throw new ConflictException({
        errorCode: 'ALREADY_CHECKED_IN_TODAY',
        message: `Bạn đã điểm danh ngày hôm nay (${today}) rồi. Hãy quay lại vào ngày mai để duy trì chuỗi Streak!`,
        currentStreak: wallet.currentStreak,
        coinBalance: wallet.coinBalance,
      });
    }

    wallet.currentStreak += 1;
    wallet.lastCheckinDate = today;
    const earned = wallet.currentStreak >= 7 ? 30 : 10;
    wallet.coinBalance += earned;

    const ledger = {
      id: this.coinLedgers.length + 1,
      userId,
      amount: earned,
      balanceAfter: wallet.coinBalance,
      reasonCode: 'DAILY_CHECKIN',
      refId: today,
      idempotencyKey: `checkin-${userId}-${today}`,
      createdAt: new Date().toISOString(),
    };
    this.coinLedgers.push(ledger);
    return {
      userId,
      coinsEarned: earned,
      currentStreak: wallet.currentStreak,
      coinBalance: wallet.coinBalance,
      ledger,
    };
  }

  @Post('wallet/deduct')
  @HttpCode(HttpStatus.OK)
  @ServiceAuth(['matching-service'], { allowLegacyLocal: true })
  @ApiOperation({
    summary:
      'M10 [SERVICE]: Trừ Coin có kiểm tra số dư >= amount (400) & chống trừ trùng bằng Idempotency-Key (Saga SVC-3, chỉ service nội bộ)',
  })
  deductCoins(@Body() dto: WalletDeductDto) {
    const existing = this.coinLedgers.find(
      (l) => l.idempotencyKey === dto.idempotencyKey,
    );
    if (existing) {
      return {
        ledgerId: existing.id,
        balanceAfter: existing.balanceAfter,
        idempotentReplay: true,
      };
    }

    const wallet = this.getOrCreateWallet(dto.userId);
    if (wallet.coinBalance < dto.amount) {
      throw new BadRequestException({
        errorCode: 'INSUFFICIENT_COIN_BALANCE',
        message: `Số dư Gift Coin không đủ (Hiện có: ${wallet.coinBalance}, Cần: ${dto.amount}).`,
        coinBalance: wallet.coinBalance,
        requiredAmount: dto.amount,
      });
    }

    wallet.coinBalance -= dto.amount;
    const ledger = {
      id: this.coinLedgers.length + 1,
      userId: dto.userId,
      amount: -dto.amount,
      balanceAfter: wallet.coinBalance,
      reasonCode: dto.reasonCode,
      refId: dto.refId,
      idempotencyKey: dto.idempotencyKey,
      createdAt: new Date().toISOString(),
    };
    this.coinLedgers.push(ledger);

    return {
      ledgerId: ledger.id,
      balanceAfter: wallet.coinBalance,
      idempotentReplay: false,
    };
  }

  @Post('wallet/refund')
  @HttpCode(HttpStatus.OK)
  @ServiceAuth(['matching-service'], { allowLegacyLocal: true })
  @ApiOperation({
    summary:
      'M10 [SERVICE]: Hoàn trả Coin (Compensating Transaction khi Saga tại SVC-3 lỗi ở bước sau, chỉ service nội bộ)',
  })
  refundCoins(
    @Body()
    body: {
      userId: number;
      amount: number;
      refId: string;
      idempotencyKey: string;
    },
  ) {
    const existing = this.coinLedgers.find(
      (l) => l.idempotencyKey === body.idempotencyKey,
    );
    if (existing) {
      return {
        ledgerId: existing.id,
        balanceAfter: existing.balanceAfter,
        idempotentReplay: true,
      };
    }

    const wallet = this.getOrCreateWallet(body.userId);
    wallet.coinBalance += body.amount;

    const ledger = {
      id: this.coinLedgers.length + 1,
      userId: body.userId,
      amount: body.amount,
      balanceAfter: wallet.coinBalance,
      reasonCode: 'MATCHING_REFUND',
      refId: body.refId,
      idempotencyKey: body.idempotencyKey,
      createdAt: new Date().toISOString(),
    };
    this.coinLedgers.push(ledger);

    return {
      ledgerId: ledger.id,
      balanceAfter: wallet.coinBalance,
      compensated: true,
    };
  }

  @Post('wallet/events/recipient-completed')
  @HttpCode(HttpStatus.OK)
  @ServiceAuth(['user-service'], { allowLegacyLocal: true })
  @ApiOperation({
    summary:
      'M10 [SERVICE]: Consumer Idempotent nhận sự kiện hoàn thiện hồ sơ người nhận từ SVC-1 (+50 Coin, hỗ trợ DLQ, chỉ service nội bộ)',
  })
  handleRecipientCompletedEvent(
    @Body()
    body: {
      userId: number;
      recipientId: number;
      idempotencyKey: string;
      simulatePoisonMessage?: boolean;
    },
  ) {
    if (body.simulatePoisonMessage) {
      this.deadLetterQueue.push({
        idempotencyKey: body.idempotencyKey,
        payload: body,
        reason: 'POISON_MESSAGE_ROUTED_TO_DLQ',
        failedAt: new Date().toISOString(),
      });
      return {
        status: 'ROUTED_TO_DLQ',
        dlqSize: this.deadLetterQueue.length,
      };
    }

    const existing = this.coinLedgers.find(
      (l) => l.idempotencyKey === body.idempotencyKey,
    );
    if (existing) {
      return {
        status: 'IGNORED_DUPLICATE_IDEMPOTENT',
        ledgerId: existing.id,
        balanceAfter: existing.balanceAfter,
      };
    }

    const wallet = this.getOrCreateWallet(body.userId);
    wallet.coinBalance += 50;

    const ledger = {
      id: this.coinLedgers.length + 1,
      userId: body.userId,
      amount: 50,
      balanceAfter: wallet.coinBalance,
      reasonCode: 'RECIPIENT_COMPLETE',
      refId: String(body.recipientId),
      idempotencyKey: body.idempotencyKey,
      createdAt: new Date().toISOString(),
    };
    this.coinLedgers.push(ledger);

    return {
      status: 'REWARDED_50_COINS',
      ledgerId: ledger.id,
      balanceAfter: wallet.coinBalance,
    };
  }

  private getOrCreateWallet(userId: number) {
    let wallet = this.wallets.get(userId);
    if (!wallet) {
      wallet = { coinBalance: 100, currentStreak: 0, lastCheckinDate: null };
      this.wallets.set(userId, wallet);
    }
    return wallet;
  }
}
