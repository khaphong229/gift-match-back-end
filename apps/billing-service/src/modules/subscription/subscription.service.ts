import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { getServiceUrl, ResilientHttpService } from '@app/common';
import { CheckoutSubscriptionDto } from './dto/checkout-subscription.dto';
import { LegacyPaymentWebhookDto } from './dto/legacy-payment-webhook.dto';
import {
  PendingPaymentSummaryDto,
  SubscriptionMeResponseDto,
  SubscriptionMeStatus,
  TierSyncStatus,
} from './dto/subscription.dto';
import {
  buildPlanEntitlementSnapshot,
  DEFAULT_TIER_FEATURES,
  extractMaskedMandate,
  extractMaskedPaymentMethod,
  mapPlanCodeToTier,
  mapPlanFeaturesToCamelCase,
  SubscriptionPlanCatalogItem,
  SubscriptionTier,
} from './subscription-entitlement.policy';
import {
  PaymentTransactionJoinedRow,
  SubscriptionRepository,
  toIsoOrNull,
  UserSubscriptionJoinedRow,
} from './subscription.repository';

export type SubscriptionPlanView = SubscriptionPlanCatalogItem;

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

export interface ExternalUserTierReference {
  userId: number;
  source: 'USER_DB_SEED' | 'SVC1_CRM_MEMORY';
  tier: SubscriptionTier;
  maxRecipientsQuota: number;
}

export interface SubscriptionReconciliationDiscrepancy {
  userId: number;
  externalSource: 'USER_DB_SEED' | 'SVC1_CRM_MEMORY';
  externalTier: SubscriptionTier;
  externalQuota: number;
  billingEffectiveTier: SubscriptionTier;
  billingEffectivePlanCode: string;
  billingEffectiveQuota: number;
  billingSubscriptionStatus: SubscriptionMeStatus;
  issueCode:
    | 'SEED_MISMATCH_NO_BILLING_SUBSCRIPTION'
    | 'TIER_MISMATCH'
    | 'QUOTA_MISMATCH'
    | 'PENDING_SVC1_TIER_SYNC';
  recommendation: string;
}

export interface SubscriptionReconciliationReport {
  generatedAt: string;
  mutatedDatabase: false;
  checkedUsersCount: number;
  discrepancies: SubscriptionReconciliationDiscrepancy[];
}

/**
 * Snapshot tham chiếu từ `docker/postgres/init-multi-db.sql` (dòng 152-156)
 * và `apps/user-service/src/modules/crm/crm.controller.ts` (dòng 115-121)
 * để phục vụ đối soát lệch seed (Requirement 5 — chỉ đọc, không tự sửa DB).
 */
export const DEFAULT_EXTERNAL_SEED_REFERENCES: readonly ExternalUserTierReference[] =
  Object.freeze([
    {
      userId: 1,
      source: 'USER_DB_SEED',
      tier: 'FREE',
      maxRecipientsQuota: 3,
    },
    {
      userId: 2,
      source: 'USER_DB_SEED',
      tier: 'PRO',
      maxRecipientsQuota: 100,
    },
    {
      userId: 2,
      source: 'SVC1_CRM_MEMORY',
      tier: 'PLUS',
      maxRecipientsQuota: 50,
    },
  ]);

function isSubscriptionRowCurrentlyActive(
  row: UserSubscriptionJoinedRow,
  now: Date,
): boolean {
  const normalizedStatus = row.status.trim().toUpperCase();
  if (
    normalizedStatus !== 'ACTIVE' &&
    normalizedStatus !== 'PAID_PENDING_SYNC'
  ) {
    return false;
  }
  if (row.plan_code.trim().toUpperCase() === 'FREE') {
    return false;
  }
  if (row.expires_at === null || row.expires_at === undefined) {
    return true;
  }
  const expiresMs = new Date(row.expires_at).getTime();
  return !Number.isNaN(expiresMs) && expiresMs > now.getTime();
}

function isPendingTransactionUnexpired(
  tx: PaymentTransactionJoinedRow,
  now: Date,
): boolean {
  if (tx.status.trim().toUpperCase() !== 'PENDING') {
    return false;
  }
  if (tx.expires_at === null || tx.expires_at === undefined) {
    return true;
  }
  const expiresMs = new Date(tx.expires_at).getTime();
  return !Number.isNaN(expiresMs) && expiresMs > now.getTime();
}

/**
 * M09 — Quản lý danh mục gói Subscription (`GET /plans`), trạng thái gói & snapshot quyền lợi của tôi (`GET /me`),
 * checkout VietQR, webhook kích hoạt và báo cáo đối soát (reconciliation) giữa `billing_db` và `user_db`/`SVC-1`.
 */
@Injectable()
export class SubscriptionService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly resilientHttp: ResilientHttpService,
  ) {}

  /**
   * `GET /api/v1/subscriptions/plans`:
   * - Chỉ trả các gói `is_active = true` (và `deleted_at IS NULL`) từ DB.
   * - Chuyển `features` JSONB từ `snake_case` sang `camelCase`.
   * - Giá (`price`), thời hạn (`billingCycleDays`), hạn mức (`features`) đọc trực tiếp từ `subscription_plan`.
   */
  async getPlans(): Promise<SubscriptionPlanView[]> {
    return this.subscriptionRepository.findActivePlans(this.dataSource.manager);
  }

  /**
   * `GET /api/v1/subscriptions/me`:
   * - Quyền User bắt buộc lấy từ JWT (`userId`).
   * - Nếu người dùng chưa từng có gói trả phí: trả gói `FREE` mặc định từ DB, KHÔNG tự tạo dòng `user_subscription`.
   * - Phân biệt rõ active entitlement (`ACTIVE` / `PAID_PENDING_SYNC`) với giao dịch đang chờ thanh toán (`PENDING_PAYMENT`).
   * - Che (mask) thông tin nhạy cảm trong `paymentMethod` và `mandate` trước khi trả về.
   */
  async getMySubscription(
    userId: number,
    now: Date = new Date(),
  ): Promise<SubscriptionMeResponseDto> {
    const manager = this.dataSource.manager;
    const [freePlan, userSubs, userPayments] = await Promise.all([
      this.subscriptionRepository.findFreePlanOrDefault(manager),
      this.subscriptionRepository.findUserSubscriptions(manager, userId),
      this.subscriptionRepository.findUserPaymentTransactions(manager, userId),
    ]);

    const activePaidSubs = userSubs
      .filter((row) => isSubscriptionRowCurrentlyActive(row, now))
      .sort(
        (a, b) =>
          Number(b.plan_price) - Number(a.plan_price) ||
          Number(b.id) - Number(a.id),
      );
    const activeSub = activePaidSubs[0] ?? null;

    const latestPendingTx =
      userPayments.find((tx) => isPendingTransactionUnexpired(tx, now)) ?? null;
    const pendingPayment: PendingPaymentSummaryDto | null = latestPendingTx
      ? {
          orderCode: latestPendingTx.order_code,
          planCode: latestPendingTx.plan_code.trim().toUpperCase(),
          tier: mapPlanCodeToTier(latestPendingTx.plan_code),
          amount: Number(latestPendingTx.amount),
          provider: latestPendingTx.provider,
          status: 'PENDING',
          createdAt:
            toIsoOrNull(latestPendingTx.created_at) ?? now.toISOString(),
          expiresAt: toIsoOrNull(latestPendingTx.expires_at),
        }
      : null;

    if (activeSub) {
      const planCode = activeSub.plan_code.trim().toUpperCase();
      const tier = mapPlanCodeToTier(planCode);
      const renewalMeta =
        typeof activeSub.renewal_metadata === 'object' &&
        activeSub.renewal_metadata !== null
          ? activeSub.renewal_metadata
          : null;

      // Tìm giao dịch thanh toán gắn với subscription đang active để đọc trạng thái sync và plan_snapshot
      const linkedPaidTx =
        userPayments.find(
          (tx) =>
            Number(tx.subscription_id) === Number(activeSub.id) &&
            (tx.status === 'PAID' || tx.status === 'PAID_PENDING_SYNC'),
        ) ?? null;

      const rawSnapshot =
        (linkedPaidTx?.plan_snapshot &&
        typeof linkedPaidTx.plan_snapshot === 'object'
          ? linkedPaidTx.plan_snapshot
          : null) ??
        (renewalMeta &&
        typeof renewalMeta.entitlementSnapshot === 'object' &&
        renewalMeta.entitlementSnapshot !== null
          ? (renewalMeta.entitlementSnapshot as Record<string, unknown>)
          : null);

      const snapshotFeatures =
        rawSnapshot &&
        typeof rawSnapshot.features === 'object' &&
        rawSnapshot.features !== null
          ? mapPlanFeaturesToCamelCase(
              rawSnapshot.features as Record<string, unknown>,
              tier,
            )
          : mapPlanFeaturesToCamelCase(activeSub.plan_features, tier);

      const entitlementSource: 'PAYMENT_SNAPSHOT' | 'SUBSCRIPTION_DB' =
        rawSnapshot ? 'PAYMENT_SNAPSHOT' : 'SUBSCRIPTION_DB';

      const isPendingSync =
        activeSub.status.trim().toUpperCase() === 'PAID_PENDING_SYNC' ||
        renewalMeta?.syncStatus === 'PENDING_SYNC' ||
        linkedPaidTx?.status === 'PAID_PENDING_SYNC';

      const status: SubscriptionMeStatus = isPendingSync
        ? 'PAID_PENDING_SYNC'
        : 'ACTIVE';
      const syncStatus: TierSyncStatus = isPendingSync
        ? 'PENDING_SYNC'
        : 'SYNCED';

      const startedAt = toIsoOrNull(activeSub.started_at);
      const expiresAt = toIsoOrNull(activeSub.expires_at);
      const cancelledAt = toIsoOrNull(activeSub.cancelled_at);
      const autoRenew = Boolean(activeSub.auto_renew) && cancelledAt === null;
      const nextBillingAt = autoRenew
        ? toIsoOrNull(activeSub.next_billing_at ?? activeSub.expires_at)
        : null;
      const billingCycleDays = Number(activeSub.plan_billing_cycle_days);

      return {
        userId,
        subscriptionId: Number(activeSub.id),
        planCode,
        planName: activeSub.plan_name,
        tier,
        status,
        isDefaultFree: false,
        hasActiveEntitlement: true,
        isPaidEntitlement: true,
        syncStatus,
        period: {
          startedAt,
          expiresAt,
          billingCycleDays,
        },
        startedAt,
        expiresAt,
        nextBillingAt,
        cancelledAt,
        autoRenew,
        preferredProvider: activeSub.preferred_provider ?? null,
        paymentMethod: extractMaskedPaymentMethod(
          activeSub.preferred_provider,
          renewalMeta,
        ),
        mandate: extractMaskedMandate(
          activeSub.preferred_provider,
          renewalMeta,
        ),
        entitlement: {
          tier,
          planCode,
          planName: activeSub.plan_name,
          maxRecipients: snapshotFeatures.maxRecipients,
          dailyFreeSpins: snapshotFeatures.dailyFreeSpins,
          bonusCoins: snapshotFeatures.bonusCoins,
          features: snapshotFeatures,
          isActive: true,
          isPaid: true,
          source: entitlementSource,
        },
        pendingPayment,
      };
    }

    // Không có subscription trả phí đang hiệu lực: quyền lợi hiện hành luôn là gói FREE mặc định
    const latestHistoricalSub = userSubs[0] ?? null;
    let fallbackStatus: SubscriptionMeStatus = 'FREE';
    let isDefaultFree = true;
    let historicalStartedAt: string | null = null;
    let historicalExpiresAt: string | null = null;
    let historicalCancelledAt: string | null = null;

    if (pendingPayment !== null) {
      fallbackStatus = 'PENDING_PAYMENT';
      isDefaultFree = latestHistoricalSub === null;
    } else if (latestHistoricalSub) {
      const histStatus = latestHistoricalSub.status.trim().toUpperCase();
      historicalStartedAt = toIsoOrNull(latestHistoricalSub.started_at);
      historicalExpiresAt = toIsoOrNull(latestHistoricalSub.expires_at);
      historicalCancelledAt = toIsoOrNull(latestHistoricalSub.cancelled_at);
      if (histStatus === 'PENDING') {
        fallbackStatus = 'PENDING_PAYMENT';
      } else if (histStatus === 'CANCELLED' || historicalCancelledAt !== null) {
        fallbackStatus = 'CANCELLED';
        isDefaultFree = false;
      } else if (
        histStatus === 'EXPIRED' ||
        (historicalExpiresAt !== null &&
          new Date(historicalExpiresAt).getTime() <= now.getTime())
      ) {
        fallbackStatus = 'EXPIRED';
        isDefaultFree = false;
      }
    }

    return {
      userId,
      subscriptionId: null,
      planCode: freePlan.code,
      planName: freePlan.name,
      tier: 'FREE',
      status: fallbackStatus,
      isDefaultFree,
      hasActiveEntitlement: true,
      isPaidEntitlement: false,
      syncStatus: 'NOT_APPLICABLE',
      period: {
        startedAt: historicalStartedAt,
        expiresAt: historicalExpiresAt,
        billingCycleDays: freePlan.billingCycleDays,
      },
      startedAt: historicalStartedAt,
      expiresAt: historicalExpiresAt,
      nextBillingAt: null,
      cancelledAt: historicalCancelledAt,
      autoRenew: false,
      preferredProvider: null,
      paymentMethod: null,
      mandate: null,
      entitlement: {
        tier: 'FREE',
        planCode: freePlan.code,
        planName: freePlan.name,
        maxRecipients: freePlan.features.maxRecipients,
        dailyFreeSpins: freePlan.features.dailyFreeSpins,
        bonusCoins: freePlan.features.bonusCoins,
        features: freePlan.features,
        isActive: true,
        isPaid: false,
        source: 'DEFAULT_FREE',
      },
      pendingPayment,
    };
  }

  async checkout(
    userId: number,
    dto: CheckoutSubscriptionDto,
  ): Promise<LegacyCheckoutTransaction> {
    const manager = this.dataSource.manager;
    const plan = await this.subscriptionRepository.findActivePlanByCode(
      manager,
      dto.planCode,
    );
    if (!plan || plan.code === 'FREE') {
      throw new BadRequestException({
        errorCode: 'INVALID_SUBSCRIPTION_PLAN',
        message: 'Mã gói dịch vụ cần thanh toán không hợp lệ.',
      });
    }

    const now = new Date();
    const userSubs = await this.subscriptionRepository.findUserSubscriptions(
      manager,
      userId,
    );
    const activeSamePlan = userSubs.find(
      (sub) =>
        isSubscriptionRowCurrentlyActive(sub, now) &&
        sub.plan_code.trim().toUpperCase() === plan.code,
    );
    if (activeSamePlan) {
      const expiresIso =
        toIsoOrNull(activeSamePlan.expires_at) ?? now.toISOString();
      throw new ConflictException({
        errorCode: 'PLAN_ALREADY_ACTIVE',
        message: `Tài khoản đang kích hoạt sẵn gói ${plan.code} (hết hạn: ${expiresIso}).`,
      });
    }

    const orderCode = `GM${userId}${Date.now().toString().slice(-6)}`;
    const qrCodeUrl = `https://img.vietqr.io/image/MB-0987654321-compact2.png?amount=${plan.price}&addInfo=${orderCode}`;
    await this.subscriptionRepository.createPendingPaymentTransaction(manager, {
      userId,
      plan,
      orderCode,
      provider: dto.provider,
      qrCodeUrl,
      createdAt: now,
    });

    return {
      orderCode,
      userId,
      planCode: plan.code,
      amount: plan.price,
      provider: dto.provider,
      status: 'PENDING',
      qrCodeUrl,
      createdAt: now.toISOString(),
    };
  }

  async handleLegacyWebhook(
    body: LegacyPaymentWebhookDto,
  ): Promise<LegacyWebhookResult> {
    const manager = this.dataSource.manager;
    if (body.providerTxId) {
      const existingByProviderTx =
        await this.subscriptionRepository.findPaymentByProviderTxId(
          manager,
          body.providerTxId,
        );
      if (
        existingByProviderTx &&
        (existingByProviderTx.status === 'PAID' ||
          existingByProviderTx.status === 'PAID_PENDING_SYNC')
      ) {
        return {
          status: 'ALREADY_PROCESSED_IDEMPOTENT',
          providerTxId: body.providerTxId,
        };
      }
    }

    const tx = body.orderCode
      ? await this.subscriptionRepository.findPaymentByOrderCode(
          manager,
          body.orderCode,
        )
      : null;
    if (!tx) {
      throw new BadRequestException({
        errorCode: 'ORDER_CODE_NOT_FOUND',
        message: `Không tìm thấy giao dịch với nội dung chuyển khoản '${body.orderCode}'`,
      });
    }

    if (
      body.providerTxId &&
      tx.provider_tx_id === body.providerTxId &&
      (tx.status === 'PAID' || tx.status === 'PAID_PENDING_SYNC')
    ) {
      return {
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        providerTxId: body.providerTxId,
      };
    }

    const planCode = tx.plan_code.trim().toUpperCase();
    const tier = mapPlanCodeToTier(planCode);
    const features = mapPlanFeaturesToCamelCase(tx.plan_features, tier);
    const billingCycleDays = Number(tx.plan_billing_cycle_days) || 30;
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + billingCycleDays * 24 * 60 * 60 * 1000,
    );

    const planCatalogItem: SubscriptionPlanCatalogItem = {
      id: Number(tx.plan_id),
      code: planCode,
      tier,
      name: tx.plan_name,
      description: null,
      price: Number(tx.plan_price),
      currency: 'VND',
      billingCycleDays,
      features,
    };
    const entitlementSnapshot = buildPlanEntitlementSnapshot(
      planCatalogItem,
      now,
    );

    // Đồng bộ cấp tài khoản (tier: FREE | PLUS | PRO) và maxRecipientsQuota sang SVC-1 (user-service)
    const userServiceUrl = getServiceUrl('user-service');
    let paymentStatus: 'PAID' | 'PAID_PENDING_SYNC' = 'PAID';
    let syncStatus: 'SYNCED' | 'PENDING_SYNC' = 'SYNCED';
    try {
      await this.resilientHttp.request({
        serviceName: 'user-service',
        url: `${userServiceUrl}/api/v1/internal/users/${Number(tx.user_id)}/subscription-tier`,
        method: 'PATCH',
        body: {
          tier,
          maxRecipientsQuota: features.maxRecipients,
        },
        timeoutMs: 1500,
        maxRetries: 2,
      });
    } catch {
      paymentStatus = 'PAID_PENDING_SYNC';
      syncStatus = 'PENDING_SYNC';
    }

    await this.subscriptionRepository.recordWebhookSubscriptionActivation(
      manager,
      {
        paymentId: tx.id,
        userId: Number(tx.user_id),
        planId: Number(tx.plan_id),
        provider: tx.provider,
        providerTxId: body.providerTxId ?? null,
        amountPaid: Number(body.amountPaid ?? tx.amount),
        paymentStatus,
        syncStatus,
        startedAt: now,
        expiresAt,
        rawWebhookPayload: { ...body },
        entitlementSnapshot,
      },
    );

    return {
      orderCode: tx.order_code,
      userId: Number(tx.user_id),
      subscriptionStatus: paymentStatus,
      expiresAt: expiresAt.toISOString(),
    };
  }

  /**
   * Xuất báo cáo đối soát (reconciliation) READ-ONLY giữa `billing_db` và `user_db` / `SVC-1`.
   * Không sửa dữ liệu seed lệch (`user.id = 2` đang là `PRO/100` ở `user_db`, `PLUS/50` ở `crm.controller.ts`,
   * nhưng `FREE/3` ở `billing_db` do chưa có dòng `user_subscription`).
   */
  async generateSeedReconciliationReport(
    externalRefs: readonly ExternalUserTierReference[] = DEFAULT_EXTERNAL_SEED_REFERENCES,
    now: Date = new Date(),
  ): Promise<SubscriptionReconciliationReport> {
    const manager = this.dataSource.manager;
    const allSubs =
      await this.subscriptionRepository.findAllUserSubscriptionsForReconciliation(
        manager,
      );

    const candidateUserIds = new Set<number>();
    for (const ref of externalRefs) {
      candidateUserIds.add(ref.userId);
    }
    for (const sub of allSubs) {
      candidateUserIds.add(Number(sub.user_id));
    }

    const meByUser = new Map<number, SubscriptionMeResponseDto>();
    for (const uid of candidateUserIds) {
      meByUser.set(uid, await this.getMySubscription(uid, now));
    }

    const discrepancies: SubscriptionReconciliationDiscrepancy[] = [];

    for (const ref of externalRefs) {
      const billingView = meByUser.get(ref.userId);
      if (!billingView) {
        continue;
      }
      if (
        billingView.tier !== ref.tier ||
        billingView.entitlement.maxRecipients !== ref.maxRecipientsQuota
      ) {
        const issueCode =
          billingView.isDefaultFree && ref.tier !== 'FREE'
            ? 'SEED_MISMATCH_NO_BILLING_SUBSCRIPTION'
            : billingView.tier !== ref.tier
              ? 'TIER_MISMATCH'
              : 'QUOTA_MISMATCH';

        discrepancies.push({
          userId: ref.userId,
          externalSource: ref.source,
          externalTier: ref.tier,
          externalQuota: ref.maxRecipientsQuota,
          billingEffectiveTier: billingView.tier,
          billingEffectivePlanCode: billingView.planCode,
          billingEffectiveQuota: billingView.entitlement.maxRecipients,
          billingSubscriptionStatus: billingView.status,
          issueCode,
          recommendation:
            issueCode === 'SEED_MISMATCH_NO_BILLING_SUBSCRIPTION'
              ? `User #${ref.userId} được seed tier='${ref.tier}' (quota=${ref.maxRecipientsQuota}) tại ${ref.source} nhưng không có bản ghi user_subscription ACTIVE trong billing_db (hiện tính là FREE/3). Không tự backfill; cần nhóm thống nhất hạ user_db về FREE hoặc tạo migration/seed đồng bộ có phê duyệt.`
              : `Cần đồng bộ lại tier/quota giữa billing_db (${billingView.tier}/${billingView.entitlement.maxRecipients}) và ${ref.source} (${ref.tier}/${ref.maxRecipientsQuota}).`,
        });
      }
    }

    // Kiểm tra các gói đang ở trạng thái PAID_PENDING_SYNC trong billing_db nhưng chưa đồng bộ sang SVC-1
    for (const [uid, billingView] of meByUser.entries()) {
      if (billingView.status === 'PAID_PENDING_SYNC') {
        const hasExternalMatch = externalRefs.some(
          (r) =>
            r.userId === uid &&
            r.tier === billingView.tier &&
            r.maxRecipientsQuota === billingView.entitlement.maxRecipients,
        );
        if (!hasExternalMatch) {
          discrepancies.push({
            userId: uid,
            externalSource: 'SVC1_CRM_MEMORY',
            externalTier: 'FREE',
            externalQuota: DEFAULT_TIER_FEATURES.FREE.maxRecipients,
            billingEffectiveTier: billingView.tier,
            billingEffectivePlanCode: billingView.planCode,
            billingEffectiveQuota: billingView.entitlement.maxRecipients,
            billingSubscriptionStatus: 'PAID_PENDING_SYNC',
            issueCode: 'PENDING_SVC1_TIER_SYNC',
            recommendation: `User #${uid} đã thanh toán gói ${billingView.planCode} (${billingView.tier}) nhưng lệnh PATCH đồng bộ sang SVC-1 đang chờ retry (PAID_PENDING_SYNC).`,
          });
        }
      }
    }

    return {
      generatedAt: now.toISOString(),
      mutatedDatabase: false,
      checkedUsersCount: candidateUserIds.size,
      discrepancies,
    };
  }
}
