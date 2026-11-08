import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { getServiceUrl, ResilientHttpService } from '@app/common';
import { CheckoutSubscriptionDto } from './dto/checkout-subscription.dto';
import { LegacyPaymentWebhookDto } from './dto/legacy-payment-webhook.dto';

export interface SubscriptionPlanView {
  id: number;
  code: string;
  name: string;
  price: number;
  billingCycleDays: number;
  features: {
    maxRecipients: number;
    dailyFreeSpins: number;
    bonusCoins: number;
  };
}

export type LegacyTransactionStatus = 'PENDING' | 'PAID' | 'PAID_PENDING_SYNC';

export interface LegacyCheckoutTransaction {
  orderCode: string;
  userId: number;
  planCode: string;
  amount: number;
  provider: string;
  status: LegacyTransactionStatus;
  qrCodeUrl: string;
  createdAt: string;
}

export type LegacyWebhookResult =
  | { status: 'ALREADY_PROCESSED_IDEMPOTENT'; providerTxId: string | undefined }
  | {
      orderCode: string;
      userId: number;
      subscriptionStatus: LegacyTransactionStatus;
      expiresAt: string;
    };

/**
 * M09 — Gói dịch vụ & thanh toán. Logic giữ NGUYÊN hành vi của billing.controller.ts cũ
 * (lưu trong bộ nhớ). Chuyển sang DB/provider thật thuộc các prompt kế tiếp.
 */
@Injectable()
export class SubscriptionService {
  private readonly plans: SubscriptionPlanView[] = [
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

  private readonly transactions: LegacyCheckoutTransaction[] = [];
  private readonly processedIdempotencyKeys = new Set<string | undefined>();

  constructor(private readonly resilientHttp: ResilientHttpService) {}

  getPlans(): SubscriptionPlanView[] {
    return this.plans;
  }

  checkout(
    userId: number,
    dto: CheckoutSubscriptionDto,
  ): LegacyCheckoutTransaction {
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
    const tx: LegacyCheckoutTransaction = {
      orderCode,
      userId,
      planCode: plan.code,
      amount: plan.price,
      provider: dto.provider,
      status: 'PENDING',
      qrCodeUrl: `https://img.vietqr.io/image/MB-0987654321-compact2.png?amount=${plan.price}&addInfo=${orderCode}`,
      createdAt: new Date().toISOString(),
    };
    this.transactions.push(tx);
    return tx;
  }

  async handleLegacyWebhook(
    body: LegacyPaymentWebhookDto,
  ): Promise<LegacyWebhookResult> {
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
    const userServiceUrl = getServiceUrl('user-service');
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
}
