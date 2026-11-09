import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { getServiceUrl, ResilientHttpService } from '@app/common';
import {
  ReturnUrlPolicy,
  validateReturnUrl,
} from '../../common/utils/return-url.util';
import { BillingConfig } from '../../config/billing-config.type';
import { pgErrorCode } from '../wallet/coin-ledger.service';
import {
  CheckoutOrderDetailResponseDto,
  CheckoutPaymentLinkDto,
  CheckoutReconciliationInfoDto,
  CheckoutSubscriptionDto,
  CheckoutSubscriptionResponseDto,
  DirectDebitAttemptDto,
  GetCheckoutOrderQueryDto,
} from './dto/checkout-subscription.dto';
import { LegacyPaymentWebhookDto } from './dto/legacy-payment-webhook.dto';
import {
  MaskedMandateDto,
  PendingPaymentSummaryDto,
  SubscriptionMeResponseDto,
  SubscriptionMeStatus,
  TierSyncStatus,
} from './dto/subscription.dto';
import {
  BillingPaymentProviderAdapter,
  CheckoutPaymentMethod,
  normalizePaymentMethod,
  normalizePaymentProvider,
  SupportedPaymentProvider,
} from './payment-provider.adapter';
import {
  buildPlanEntitlementSnapshot,
  computeCheckoutFingerprint,
  DEFAULT_TIER_FEATURES,
  extractMaskedMandate,
  extractMaskedPaymentMethod,
  mapPlanCodeToTier,
  mapPlanFeaturesToCamelCase,
  maskSensitiveIdentifier,
  SubscriptionEntitlementSnapshot,
  SubscriptionPlanCatalogItem,
  SubscriptionTier,
} from './subscription-entitlement.policy';
import {
  DirectDebitMandateRecord,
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

export type CheckoutResult =
  | LegacyCheckoutTransaction
  | CheckoutSubscriptionResponseDto;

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

const CHECKOUT_EXPIRATION_MS = 15 * 60 * 1000;
const RETRYABLE_PG_CODES = new Set(['40001', '40P01']);
const MAX_TRANSACTION_ATTEMPTS = 3;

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

function isPaidTransactionCycleActive(
  tx: PaymentTransactionJoinedRow,
  now: Date,
): boolean {
  const st = tx.status.trim().toUpperCase();
  if (st !== 'PAID' && st !== 'PAID_PENDING_SYNC') {
    return false;
  }
  const baseDate = tx.paid_at ?? tx.created_at;
  const startMs = new Date(baseDate).getTime();
  if (Number.isNaN(startMs)) {
    return true;
  }
  const cycleDays = Number(tx.plan_billing_cycle_days) || 30;
  const expiresMs = startMs + cycleDays * 24 * 60 * 60 * 1000;
  return expiresMs > now.getTime();
}

function extractSnapshotFromRow(
  tx: PaymentTransactionJoinedRow,
): SubscriptionEntitlementSnapshot {
  const rawSnap =
    (tx.plan_snapshot && typeof tx.plan_snapshot === 'object'
      ? tx.plan_snapshot
      : null) ??
    (tx.payment_data &&
    typeof tx.payment_data.planSnapshot === 'object' &&
    tx.payment_data.planSnapshot !== null
      ? (tx.payment_data.planSnapshot as Record<string, unknown>)
      : null);

  const planCode = tx.plan_code.trim().toUpperCase();
  const tier = mapPlanCodeToTier(planCode);
  const price = Number(tx.amount ?? tx.plan_price);
  const billingCycleDays = Number(tx.plan_billing_cycle_days) || 30;
  const version = Math.max(
    1,
    Number(
      (rawSnap && typeof rawSnap.version === 'number'
        ? rawSnap.version
        : tx.version) ?? 1,
    ),
  );
  const createdAt =
    tx.created_at instanceof Date ? tx.created_at : new Date(tx.created_at);

  const fallbackPlan: SubscriptionPlanCatalogItem = {
    id: Number(tx.plan_id),
    code: planCode,
    tier,
    name: tx.plan_name,
    description: null,
    price,
    currency: 'VND',
    billingCycleDays,
    features: mapPlanFeaturesToCamelCase(tx.plan_features, tier),
    version,
  };

  const baseSnapshot = buildPlanEntitlementSnapshot(
    fallbackPlan,
    Number.isNaN(createdAt.getTime()) ? new Date() : createdAt,
    version,
  );

  if (!rawSnap) {
    return baseSnapshot;
  }

  const snapFeatures =
    typeof rawSnap.features === 'object' && rawSnap.features !== null
      ? mapPlanFeaturesToCamelCase(
          rawSnap.features as Record<string, unknown>,
          tier,
        )
      : baseSnapshot.features;

  const snapPrice =
    typeof rawSnap.price === 'number' && Number.isFinite(rawSnap.price)
      ? rawSnap.price
      : baseSnapshot.price;
  const snapAmount =
    typeof rawSnap.amount === 'number' && Number.isFinite(rawSnap.amount)
      ? rawSnap.amount
      : snapPrice;
  const snapCycle =
    typeof rawSnap.billingCycleDays === 'number' && rawSnap.billingCycleDays > 0
      ? rawSnap.billingCycleDays
      : baseSnapshot.billingCycleDays;

  const rawPeriod =
    typeof rawSnap.period === 'object' && rawSnap.period !== null
      ? (rawSnap.period as Record<string, unknown>)
      : null;

  return {
    planId:
      typeof rawSnap.planId === 'number' ? rawSnap.planId : baseSnapshot.planId,
    planCode:
      typeof rawSnap.planCode === 'string'
        ? rawSnap.planCode
        : baseSnapshot.planCode,
    planName:
      typeof rawSnap.planName === 'string'
        ? rawSnap.planName
        : baseSnapshot.planName,
    tier,
    price: snapPrice,
    amount: snapAmount,
    currency: 'VND',
    billingCycleDays: snapCycle,
    version,
    period: {
      billingCycleDays:
        rawPeriod && typeof rawPeriod.billingCycleDays === 'number'
          ? rawPeriod.billingCycleDays
          : snapCycle,
      estimatedStartAt:
        rawPeriod && typeof rawPeriod.estimatedStartAt === 'string'
          ? rawPeriod.estimatedStartAt
          : baseSnapshot.period.estimatedStartAt,
      estimatedExpiresAt:
        rawPeriod && typeof rawPeriod.estimatedExpiresAt === 'string'
          ? rawPeriod.estimatedExpiresAt
          : baseSnapshot.period.estimatedExpiresAt,
    },
    maxRecipients: snapFeatures.maxRecipients,
    dailyFreeSpins: snapFeatures.dailyFreeSpins,
    bonusCoins: snapFeatures.bonusCoins,
    features: snapFeatures,
    capturedAt:
      typeof rawSnap.capturedAt === 'string'
        ? rawSnap.capturedAt
        : baseSnapshot.capturedAt,
  };
}

/**
 * M09 — Quản lý danh mục gói Subscription (`GET /plans`), trạng thái gói & snapshot quyền lợi của tôi (`GET /me`),
 * checkout 2 phương thức duy nhất (`BANK_TRANSFER` / `DIRECT_DEBIT`), chi tiết lệnh thanh toán (`GET /checkout/:orderId`),
 * webhook kích hoạt và báo cáo đối soát (reconciliation) giữa `billing_db` và `user_db`/`SVC-1`.
 */
@Injectable()
export class SubscriptionService {
  private readonly logger = new Logger(SubscriptionService.name);
  private readonly providerAdapter: BillingPaymentProviderAdapter;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly resilientHttp: ResilientHttpService,
    @Optional()
    paymentProviderAdapter?: BillingPaymentProviderAdapter,
    @Optional()
    private readonly configService?: ConfigService<BillingConfig, true>,
  ) {
    this.providerAdapter =
      paymentProviderAdapter ??
      new BillingPaymentProviderAdapter(resilientHttp, configService);
  }

  private async inTransaction<T>(
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.dataSource.transaction('READ COMMITTED', work);
      } catch (error: unknown) {
        const code = pgErrorCode(error);
        if (
          code !== undefined &&
          RETRYABLE_PG_CODES.has(code) &&
          attempt < MAX_TRANSACTION_ATTEMPTS
        ) {
          this.logger.warn(
            `Retry transaction subscription (lần ${attempt}) do lỗi Postgres ${code}`,
          );
          continue;
        }
        throw error;
      }
    }
  }

  private buildReturnUrlPolicy(): ReturnUrlPolicy {
    const secCfg = this.configService?.get('security', { infer: true });
    const appCfg = this.configService?.get('app', { infer: true });
    const isProduction =
      appCfg?.isProduction ?? process.env.NODE_ENV === 'production';
    return {
      allowedHosts: secCfg?.returnUrlAllowedHosts ?? [],
      allowHttpLocalhost: !isProduction,
    };
  }

  private resolveIdempotencyKey(
    bodyKey: string | undefined,
    headerKey: string | undefined,
  ): string | null {
    const b = bodyKey !== undefined ? bodyKey.trim() : undefined;
    const h = headerKey !== undefined ? headerKey.trim() : undefined;

    if (bodyKey !== undefined && b === '') {
      throw new BadRequestException({
        errorCode: 'INVALID_IDEMPOTENCY_KEY',
        message: 'idempotencyKey không được để rỗng.',
      });
    }
    if (b && h && b !== h) {
      throw new BadRequestException({
        errorCode: 'CONFLICTING_IDEMPOTENCY_KEY',
        message: 'Idempotency-Key ở header và body không khớp nhau.',
      });
    }
    const resolved = h && h.length > 0 ? h : b && b.length > 0 ? b : null;
    if (resolved && resolved.length > 128) {
      throw new BadRequestException({
        errorCode: 'INVALID_IDEMPOTENCY_KEY',
        message: 'Idempotency-Key không được vượt quá 128 ký tự.',
      });
    }
    return resolved;
  }

  private async verifyActiveMandateForOwner(
    manager: EntityManager,
    userId: number,
    provider: SupportedPaymentProvider,
    requestedMandateId?: string,
  ): Promise<DirectDebitMandateRecord> {
    const allMandates =
      await this.subscriptionRepository.findAllMandates(manager);
    const trimmedId = requestedMandateId?.trim();

    if (trimmedId) {
      const found = allMandates.find((m) => m.mandateId === trimmedId);
      if (!found) {
        throw new BadRequestException({
          errorCode: 'INACTIVE_MANDATE',
          message: `Mandate '${trimmedId}' không tồn tại hoặc chưa ở trạng thái ACTIVE.`,
        });
      }
      if (found.userId !== userId) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_MANDATE_OWNER',
          message:
            'Mandate không thuộc quyền sở hữu của chủ tài khoản hiện tại.',
        });
      }
      if (found.status !== 'ACTIVE') {
        throw new BadRequestException({
          errorCode: 'INACTIVE_MANDATE',
          message: `Mandate '${trimmedId}' đang ở trạng thái '${found.status}', bắt buộc phải là ACTIVE.`,
        });
      }
      if (found.provider && found.provider !== provider) {
        throw new BadRequestException({
          errorCode: 'MANDATE_PROVIDER_MISMATCH',
          message: `Mandate '${trimmedId}' thuộc provider '${found.provider}', không khớp với '${provider}'.`,
        });
      }
      return found;
    }

    const ownerMandates = allMandates.filter((m) => m.userId === userId);
    const activeMandate = ownerMandates.find(
      (m) => m.status === 'ACTIVE' && (!m.provider || m.provider === provider),
    );
    if (!activeMandate) {
      throw new BadRequestException({
        errorCode: 'INACTIVE_MANDATE',
        message:
          'Phương thức DIRECT_DEBIT yêu cầu uỷ nhiệm thu (mandate) đang ACTIVE của chính chủ tài khoản.',
      });
    }
    return activeMandate;
  }

  private buildCheckoutResponseFromRow(
    tx: PaymentTransactionJoinedRow,
    requestFingerprint: string,
    idempotentReplay: boolean,
  ): CheckoutSubscriptionResponseDto {
    const paymentData =
      typeof tx.payment_data === 'object' && tx.payment_data !== null
        ? tx.payment_data
        : {};
    const snapshot = extractSnapshotFromRow(tx);
    const paymentMethod: CheckoutPaymentMethod =
      paymentData.paymentMethod === 'DIRECT_DEBIT'
        ? 'DIRECT_DEBIT'
        : 'BANK_TRANSFER';
    const autoRenewConsent = Boolean(paymentData.autoRenewConsent === true);
    const qrCodeUrl =
      typeof paymentData.qrCodeUrl === 'string' &&
      paymentData.qrCodeUrl.length > 0
        ? paymentData.qrCodeUrl
        : `https://img.vietqr.io/image/MB-0987654321-compact2.png?amount=${Number(tx.amount)}&addInfo=${tx.order_code}`;
    const checkoutUrl =
      typeof paymentData.checkoutUrl === 'string'
        ? paymentData.checkoutUrl
        : qrCodeUrl;
    const createdAtIso = toIsoOrNull(tx.created_at) ?? new Date().toISOString();
    const expiresAtIso =
      toIsoOrNull(tx.expires_at) ??
      (typeof paymentData.expiresAt === 'string'
        ? paymentData.expiresAt
        : null);
    const normStatus = tx.status.trim().toUpperCase();
    const status: LegacyTransactionStatus =
      normStatus === 'PAID'
        ? 'PAID'
        : normStatus === 'PAID_PENDING_SYNC'
          ? 'PAID_PENDING_SYNC'
          : 'PENDING';

    return {
      orderId: tx.id,
      orderCode: tx.order_code,
      userId: Number(tx.user_id),
      planCode: tx.plan_code.trim().toUpperCase(),
      amount: Number(tx.amount),
      currency: 'VND',
      provider: tx.provider,
      paymentMethod,
      status,
      qrCodeUrl,
      checkoutUrl,
      createdAt: createdAtIso,
      expiresAt: expiresAtIso,
      idempotencyKey:
        tx.idempotency_key ??
        (typeof paymentData.idempotencyKey === 'string'
          ? paymentData.idempotencyKey
          : null),
      requestFingerprint:
        tx.request_fingerprint ??
        (typeof paymentData.requestFingerprint === 'string'
          ? paymentData.requestFingerprint
          : requestFingerprint),
      idempotentReplay,
      autoRenew: autoRenewConsent,
      autoRenewConsent,
      returnUrl:
        typeof paymentData.returnUrl === 'string'
          ? paymentData.returnUrl
          : null,
      cancelUrl:
        typeof paymentData.cancelUrl === 'string'
          ? paymentData.cancelUrl
          : null,
      planSnapshot: snapshot,
      paymentLink:
        typeof paymentData.paymentLink === 'object' &&
        paymentData.paymentLink !== null
          ? (paymentData.paymentLink as CheckoutPaymentLinkDto)
          : null,
      directDebitAttempt:
        typeof paymentData.directDebitAttempt === 'object' &&
        paymentData.directDebitAttempt !== null
          ? (paymentData.directDebitAttempt as DirectDebitAttemptDto)
          : null,
      mandate:
        typeof paymentData.mandate === 'object' && paymentData.mandate !== null
          ? (paymentData.mandate as MaskedMandateDto)
          : null,
    };
  }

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

  /**
   * `POST /api/v1/subscriptions/checkout`:
   * - Chỉ chấp nhận 2 phương thức thanh toán: `BANK_TRANSFER` hoặc `DIRECT_DEBIT`.
   * - Lấy `plan` & `price` trực tiếp từ `subscription_plan` trong DB (không tin giá từ client),
   *   chụp snapshot `amount`, `plan`, `period`, `version`.
   * - Hỗ trợ `Idempotency-Key` + `requestFingerprint` SHA-256: replay trả lại đúng đơn đã tạo,
   *   nếu trùng key nhưng khác payload thì trả `409 IDEMPOTENCY_KEY_REUSED`.
   * - `BANK_TRANSFER`: tạo đơn `PENDING` và gọi provider adapter tạo payment-link / mã VietQR.
   * - `DIRECT_DEBIT`: bắt buộc mandate `ACTIVE` thuộc đúng `userId`, tạo lệnh thu kỳ đầu (`attemptNumber = 1`)
   *   ở trạng thái `PENDING`, không tự bật `autoRenew` khi chưa có `autoRenewConsent: true`.
   * - Giữ nguyên response shape 8 trường cho các lời gọi legacy thuần.
   */
  async checkout(
    userId: number,
    dto: CheckoutSubscriptionDto,
    idempotencyKeyHeader?: string,
  ): Promise<CheckoutResult> {
    const hasExtendedFields =
      dto.paymentMethod !== undefined ||
      dto.method !== undefined ||
      dto.idempotencyKey !== undefined ||
      (idempotencyKeyHeader !== undefined &&
        idempotencyKeyHeader.trim().length > 0) ||
      dto.mandateId !== undefined ||
      dto.autoRenewConsent !== undefined ||
      dto.returnUrl !== undefined ||
      dto.cancelUrl !== undefined;

    if (
      dto.paymentMethod !== undefined &&
      dto.method !== undefined &&
      dto.paymentMethod.trim().toUpperCase() !== dto.method.trim().toUpperCase()
    ) {
      throw new BadRequestException({
        errorCode: 'CONFLICTING_PAYMENT_METHOD',
        message: 'paymentMethod và method không khớp nhau.',
      });
    }

    const paymentMethod = normalizePaymentMethod(
      dto.paymentMethod ?? dto.method,
    );
    const provider = normalizePaymentProvider(dto.provider);

    if (paymentMethod === 'BANK_TRANSFER' && dto.mandateId !== undefined) {
      throw new BadRequestException({
        errorCode: 'MANDATE_NOT_APPLICABLE_FOR_BANK_TRANSFER',
        message: 'Không truyền mandateId khi thanh toán bằng BANK_TRANSFER.',
      });
    }

    const returnUrlPolicy = this.buildReturnUrlPolicy();
    const validatedReturnUrl =
      dto.returnUrl !== undefined
        ? validateReturnUrl(dto.returnUrl, returnUrlPolicy)
        : null;
    const validatedCancelUrl =
      dto.cancelUrl !== undefined
        ? validateReturnUrl(dto.cancelUrl, returnUrlPolicy)
        : null;

    const idempotencyKey = this.resolveIdempotencyKey(
      dto.idempotencyKey,
      idempotencyKeyHeader,
    );
    // DIRECT_DEBIT không mặc định auto-renew nếu chưa có consent tường minh
    const autoRenewConsent =
      paymentMethod === 'DIRECT_DEBIT'
        ? Boolean(dto.autoRenewConsent === true)
        : false;

    const requestFingerprint = computeCheckoutFingerprint({
      userId,
      planCode: dto.planCode,
      paymentMethod,
      provider,
      mandateId: dto.mandateId ?? null,
      autoRenewConsent,
      returnUrl: validatedReturnUrl,
      cancelUrl: validatedCancelUrl,
    });

    return this.inTransaction(async (manager) => {
      if (idempotencyKey) {
        const existingTx =
          await this.subscriptionRepository.findPaymentByIdempotencyKey(
            manager,
            userId,
            idempotencyKey,
          );
        if (existingTx) {
          const existingFp =
            existingTx.request_fingerprint ??
            (typeof existingTx.payment_data === 'object' &&
            existingTx.payment_data !== null &&
            typeof existingTx.payment_data.requestFingerprint === 'string'
              ? existingTx.payment_data.requestFingerprint
              : null);
          if (existingFp && existingFp !== requestFingerprint) {
            throw new ConflictException({
              errorCode: 'IDEMPOTENCY_KEY_REUSED',
              message:
                'Idempotency-Key đã được sử dụng cho một yêu cầu checkout có tham số khác.',
            });
          }
          return this.buildCheckoutResponseFromRow(
            existingTx,
            requestFingerprint,
            true,
          );
        }
      }

      const foundPlan =
        await this.subscriptionRepository.findActivePlanWithVersionByCode(
          manager,
          dto.planCode,
        );
      if (!foundPlan || foundPlan.plan.code === 'FREE') {
        throw new BadRequestException({
          errorCode: 'INVALID_SUBSCRIPTION_PLAN',
          message: 'Mã gói dịch vụ cần thanh toán không hợp lệ.',
        });
      }
      const { plan, version: planVersion } = foundPlan;

      const now = new Date();
      const [userSubs, userPayments] = await Promise.all([
        this.subscriptionRepository.findUserSubscriptions(manager, userId),
        this.subscriptionRepository.findUserPaymentTransactions(
          manager,
          userId,
        ),
      ]);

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

      const paidSamePlanTx = userPayments.find(
        (tx) =>
          tx.plan_code.trim().toUpperCase() === plan.code &&
          isPaidTransactionCycleActive(tx, now),
      );
      if (paidSamePlanTx) {
        throw new ConflictException({
          errorCode: 'PLAN_ALREADY_ACTIVE',
          message: `Đơn hàng ${paidSamePlanTx.order_code} cho gói ${plan.code} đã được thanh toán và đang trong chu kỳ hiệu lực.`,
        });
      }

      const orderCode = `GM${userId}${Date.now().toString().slice(-6)}`;
      const expiresAt = new Date(now.getTime() + CHECKOUT_EXPIRATION_MS);
      const expiresAtIso = expiresAt.toISOString();

      let qrCodeUrl = `https://img.vietqr.io/image/MB-0987654321-compact2.png?amount=${plan.price}&addInfo=${orderCode}`;
      let checkoutUrl: string | null = qrCodeUrl;
      let paymentLink: CheckoutPaymentLinkDto | null = null;
      let directDebitAttempt: DirectDebitAttemptDto | null = null;
      let maskedMandate: MaskedMandateDto | null = null;

      if (paymentMethod === 'DIRECT_DEBIT') {
        const activeMandate = await this.verifyActiveMandateForOwner(
          manager,
          userId,
          provider,
          dto.mandateId,
        );
        const attempt = await this.providerAdapter.createDirectDebitAttempt({
          orderCode,
          userId,
          planCode: plan.code,
          amount: plan.price,
          currency: 'VND',
          provider,
          mandateId: activeMandate.mandateId,
          autoRenewConsent,
        });
        const mandateIdMasked =
          maskSensitiveIdentifier(activeMandate.mandateId) ?? '****';
        maskedMandate = {
          mandateIdMasked,
          provider: activeMandate.provider,
          status: 'ACTIVE',
          authorizedAt: activeMandate.authorizedAt,
        };
        directDebitAttempt = {
          attemptId: attempt.providerAttemptId,
          mandateIdMasked,
          attemptNumber: 1,
          status: 'PENDING',
          autoRenew: autoRenewConsent,
          mode: attempt.mode,
        };
        checkoutUrl = null;
      } else {
        const link = await this.providerAdapter.createPaymentLink({
          orderCode,
          userId,
          planCode: plan.code,
          amount: plan.price,
          currency: 'VND',
          provider,
          returnUrl: validatedReturnUrl,
          cancelUrl: validatedCancelUrl,
          expiresAt: expiresAtIso,
        });
        qrCodeUrl = link.qrCodeUrl;
        checkoutUrl = link.checkoutUrl;
        paymentLink = {
          provider: link.provider,
          providerOrderRef: link.providerOrderRef,
          checkoutUrl: link.checkoutUrl,
          qrCodeUrl: link.qrCodeUrl,
          expiresAt: link.expiresAt,
          mode: link.mode,
        };
      }

      const { id: orderId, snapshot } =
        await this.subscriptionRepository.createPendingPaymentTransaction(
          manager,
          {
            userId,
            plan,
            planVersion,
            orderCode,
            provider,
            paymentMethod,
            qrCodeUrl,
            checkoutUrl,
            returnUrl: validatedReturnUrl,
            cancelUrl: validatedCancelUrl,
            autoRenewConsent,
            idempotencyKey,
            requestFingerprint,
            expiresAt,
            paymentLink,
            directDebitAttempt,
            mandate: maskedMandate,
            createdAt: now,
          },
        );

      if (!hasExtendedFields) {
        return {
          orderCode,
          userId,
          planCode: plan.code,
          amount: plan.price,
          provider,
          status: 'PENDING',
          qrCodeUrl,
          createdAt: now.toISOString(),
        };
      }

      return {
        orderId,
        orderCode,
        userId,
        planCode: plan.code,
        amount: plan.price,
        currency: 'VND',
        provider,
        paymentMethod,
        status: 'PENDING',
        qrCodeUrl,
        checkoutUrl,
        createdAt: now.toISOString(),
        expiresAt: expiresAtIso,
        idempotencyKey,
        requestFingerprint,
        idempotentReplay: false,
        autoRenew: autoRenewConsent,
        autoRenewConsent,
        returnUrl: validatedReturnUrl,
        cancelUrl: validatedCancelUrl,
        planSnapshot: snapshot,
        paymentLink,
        directDebitAttempt,
        mandate: maskedMandate,
      };
    });
  }

  /**
   * `GET /api/v1/subscriptions/checkout/:orderId`:
   * - Chỉ chủ đơn hàng (`userId` từ JWT) được phép truy cập (chống IDOR, kể cả ADMIN).
   * - Trạng thái thanh toán luôn đọc từ DB đã xác minh; tuyệt đối không tin query/redirect từ FE.
   * - Nếu đơn đang `PENDING` và bật đối soát (`reconcile !== false`), hỏi provider an toàn:
   *   chỉ khi provider xác nhận `verified: true` & `status === 'SUCCESS'` & `amountPaid >= amount` mới kích hoạt gói.
   * - Nếu truyền `returnUrl`, kiểm tra allowlist host (`validateReturnUrl`).
   */
  async getCheckoutOrder(
    userId: number,
    orderId: string,
    query: GetCheckoutOrderQueryDto = {},
  ): Promise<CheckoutOrderDetailResponseDto> {
    const trimmedOrderId = orderId.trim();
    if (!trimmedOrderId || trimmedOrderId.length > 128) {
      throw new BadRequestException({
        errorCode: 'INVALID_ORDER_ID',
        message: 'Mã đơn thanh toán không hợp lệ.',
      });
    }

    const validatedQueryReturnUrl =
      query.returnUrl !== undefined
        ? validateReturnUrl(query.returnUrl, this.buildReturnUrlPolicy())
        : null;

    let tx = await this.subscriptionRepository.findPaymentByOrderIdOrCode(
      this.dataSource.manager,
      trimmedOrderId,
    );
    if (!tx) {
      throw new NotFoundException({
        errorCode: 'CHECKOUT_ORDER_NOT_FOUND',
        message: `Không tìm thấy đơn thanh toán '${trimmedOrderId}'.`,
      });
    }

    if (Number(tx.user_id) !== userId) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_CROSS_USER_ACCESS',
        message: 'Không được truy cập đơn thanh toán của người dùng khác.',
      });
    }

    let reconciliation: CheckoutReconciliationInfoDto = {
      checked: false,
      providerStatus: 'SKIPPED',
      verified: false,
    };

    const currentStatus = tx.status.trim().toUpperCase();
    if (currentStatus === 'PENDING' && query.reconcile !== false) {
      const provider = normalizePaymentProvider(tx.provider);
      const rawPaymentData =
        typeof tx.payment_data === 'object' && tx.payment_data !== null
          ? tx.payment_data
          : {};
      const rawLink =
        typeof rawPaymentData.paymentLink === 'object' &&
        rawPaymentData.paymentLink !== null
          ? (rawPaymentData.paymentLink as Record<string, unknown>)
          : null;
      const providerOrderRef =
        rawLink && typeof rawLink.providerOrderRef === 'string'
          ? rawLink.providerOrderRef
          : null;

      const verifyRes = await this.providerAdapter.verifyOrderStatus({
        orderCode: tx.order_code,
        provider,
        expectedAmount: Number(tx.amount),
        providerOrderRef,
      });

      reconciliation = {
        checked: true,
        providerStatus: verifyRes.status,
        verified: verifyRes.verified,
      };

      if (
        verifyRes.verified &&
        verifyRes.status === 'SUCCESS' &&
        verifyRes.providerTxId &&
        verifyRes.amountPaid !== null &&
        verifyRes.amountPaid >= Number(tx.amount)
      ) {
        await this.activateVerifiedPayment(tx, {
          providerTxId: verifyRes.providerTxId,
          amountPaid: verifyRes.amountPaid,
          rawPayload: verifyRes.rawResponse ?? {
            reconciledVia: 'PROVIDER_VERIFY',
            providerTxId: verifyRes.providerTxId,
            amountPaid: verifyRes.amountPaid,
            paidAt: verifyRes.paidAt,
          },
        });
        const reloaded =
          await this.subscriptionRepository.findPaymentByOrderIdOrCode(
            this.dataSource.manager,
            trimmedOrderId,
          );
        if (reloaded) {
          tx = reloaded;
        }
      } else if (
        verifyRes.verified &&
        (verifyRes.status === 'FAILED' || verifyRes.status === 'EXPIRED')
      ) {
        await this.subscriptionRepository.updatePaymentTerminalStatus(
          this.dataSource.manager,
          tx.id,
          verifyRes.status,
        );
        const reloaded =
          await this.subscriptionRepository.findPaymentByOrderIdOrCode(
            this.dataSource.manager,
            trimmedOrderId,
          );
        if (reloaded) {
          tx = reloaded;
        }
      }
    } else if (
      currentStatus === 'PAID' ||
      currentStatus === 'PAID_PENDING_SYNC'
    ) {
      reconciliation = {
        checked: false,
        providerStatus: 'SUCCESS',
        verified: true,
      };
    }

    const paymentData =
      typeof tx.payment_data === 'object' && tx.payment_data !== null
        ? tx.payment_data
        : {};
    const snapshot = extractSnapshotFromRow(tx);
    const paymentMethod: CheckoutPaymentMethod =
      paymentData.paymentMethod === 'DIRECT_DEBIT'
        ? 'DIRECT_DEBIT'
        : 'BANK_TRANSFER';
    const autoRenewConsent = Boolean(paymentData.autoRenewConsent === true);
    const finalStatus = tx.status.trim().toUpperCase();
    const isVerifiedPaid =
      finalStatus === 'PAID' || finalStatus === 'PAID_PENDING_SYNC';
    const subscriptionId =
      tx.subscription_id !== null && tx.subscription_id !== undefined
        ? Number(tx.subscription_id)
        : null;
    const qrCodeUrl =
      typeof paymentData.qrCodeUrl === 'string' &&
      paymentData.qrCodeUrl.length > 0
        ? paymentData.qrCodeUrl
        : `https://img.vietqr.io/image/MB-0987654321-compact2.png?amount=${Number(tx.amount)}&addInfo=${tx.order_code}`;
    const checkoutUrl =
      typeof paymentData.checkoutUrl === 'string'
        ? paymentData.checkoutUrl
        : qrCodeUrl;
    const storedReturnUrl =
      typeof paymentData.returnUrl === 'string' ? paymentData.returnUrl : null;

    return {
      orderId: tx.id,
      orderCode: tx.order_code,
      userId: Number(tx.user_id),
      subscriptionId,
      planId: Number(tx.plan_id),
      planCode: snapshot.planCode,
      planName: snapshot.planName,
      tier: snapshot.tier,
      paymentMethod,
      provider: tx.provider,
      transactionType: tx.transaction_type,
      amount: Number(tx.amount),
      amountPaid: Number(tx.amount_paid),
      currency: 'VND',
      status: finalStatus,
      isVerifiedPaid,
      subscriptionActivated: isVerifiedPaid && subscriptionId !== null,
      autoRenew: autoRenewConsent,
      autoRenewConsent,
      qrCodeUrl,
      checkoutUrl,
      returnUrl: validatedQueryReturnUrl ?? storedReturnUrl,
      cancelUrl:
        typeof paymentData.cancelUrl === 'string'
          ? paymentData.cancelUrl
          : null,
      idempotencyKey:
        tx.idempotency_key ??
        (typeof paymentData.idempotencyKey === 'string'
          ? paymentData.idempotencyKey
          : null),
      requestFingerprint:
        tx.request_fingerprint ??
        (typeof paymentData.requestFingerprint === 'string'
          ? paymentData.requestFingerprint
          : null),
      planSnapshot: snapshot,
      paymentLink:
        typeof paymentData.paymentLink === 'object' &&
        paymentData.paymentLink !== null
          ? (paymentData.paymentLink as CheckoutPaymentLinkDto)
          : null,
      directDebitAttempt:
        typeof paymentData.directDebitAttempt === 'object' &&
        paymentData.directDebitAttempt !== null
          ? (paymentData.directDebitAttempt as DirectDebitAttemptDto)
          : null,
      mandate:
        typeof paymentData.mandate === 'object' && paymentData.mandate !== null
          ? (paymentData.mandate as MaskedMandateDto)
          : null,
      reconciliation,
      createdAt: toIsoOrNull(tx.created_at) ?? new Date().toISOString(),
      expiresAt:
        toIsoOrNull(tx.expires_at) ??
        (typeof paymentData.expiresAt === 'string'
          ? paymentData.expiresAt
          : null),
      paidAt: toIsoOrNull(tx.paid_at),
    };
  }

  private async activateVerifiedPayment(
    tx: PaymentTransactionJoinedRow,
    params: {
      providerTxId: string | null;
      amountPaid: number;
      rawPayload: Record<string, unknown>;
    },
  ): Promise<{
    alreadyProcessed: boolean;
    paymentStatus: 'PAID' | 'PAID_PENDING_SYNC';
    expiresAt: Date;
  }> {
    const existingStatus = tx.status.trim().toUpperCase();
    if (existingStatus === 'PAID' || existingStatus === 'PAID_PENDING_SYNC') {
      const cycleDays = Number(tx.plan_billing_cycle_days) || 30;
      const baseTime = tx.paid_at ? new Date(tx.paid_at) : new Date();
      return {
        alreadyProcessed: true,
        paymentStatus:
          existingStatus === 'PAID_PENDING_SYNC' ? 'PAID_PENDING_SYNC' : 'PAID',
        expiresAt: new Date(
          baseTime.getTime() + cycleDays * 24 * 60 * 60 * 1000,
        ),
      };
    }

    const entitlementSnapshot = extractSnapshotFromRow(tx);
    const tier = entitlementSnapshot.tier;
    const features = entitlementSnapshot.features;
    const billingCycleDays = entitlementSnapshot.billingCycleDays || 30;
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + billingCycleDays * 24 * 60 * 60 * 1000,
    );

    const paymentData =
      typeof tx.payment_data === 'object' && tx.payment_data !== null
        ? tx.payment_data
        : {};
    const autoRenew =
      paymentData.paymentMethod === 'DIRECT_DEBIT'
        ? Boolean(paymentData.autoRenewConsent === true)
        : true;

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

    await this.inTransaction(async (manager) => {
      const freshTx = await this.subscriptionRepository.findPaymentByOrderCode(
        manager,
        tx.order_code,
      );
      if (
        freshTx &&
        (freshTx.status === 'PAID' || freshTx.status === 'PAID_PENDING_SYNC')
      ) {
        return;
      }
      await this.subscriptionRepository.recordWebhookSubscriptionActivation(
        manager,
        {
          paymentId: tx.id,
          userId: Number(tx.user_id),
          planId: Number(tx.plan_id),
          provider: tx.provider,
          providerTxId: params.providerTxId,
          amountPaid: params.amountPaid,
          paymentStatus,
          syncStatus,
          autoRenew,
          startedAt: now,
          expiresAt,
          rawWebhookPayload: params.rawPayload,
          entitlementSnapshot,
        },
      );
    });

    return {
      alreadyProcessed: false,
      paymentStatus,
      expiresAt,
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

    if (tx.status === 'PAID' || tx.status === 'PAID_PENDING_SYNC') {
      return {
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        providerTxId: body.providerTxId ?? tx.provider_tx_id ?? undefined,
      };
    }

    const activation = await this.activateVerifiedPayment(tx, {
      providerTxId: body.providerTxId ?? null,
      amountPaid: Number(body.amountPaid ?? tx.amount),
      rawPayload: { ...body },
    });

    if (activation.alreadyProcessed) {
      return {
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        providerTxId: body.providerTxId ?? tx.provider_tx_id ?? undefined,
      };
    }

    return {
      orderCode: tx.order_code,
      userId: Number(tx.user_id),
      subscriptionStatus: activation.paymentStatus,
      expiresAt: activation.expiresAt.toISOString(),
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
