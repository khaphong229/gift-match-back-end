import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { getServiceUrl, ResilientHttpService } from '@app/common';
import { redactAdminSensitiveData } from '../../common/utils/admin-redaction.util';
import { resolveAdminUsersViaHttp } from '../../common/utils/user-profile-enrichment.util';
import { computeNextSubscriptionCycleEnd } from '../../common/utils/date.util';
import {
  maskBankAccount,
  maskPhoneNumber,
} from '../../common/utils/mandate-crypto.util';
import {
  ReturnUrlPolicy,
  validateReturnUrl,
} from '../../common/utils/return-url.util';
import {
  buildSubscriptionTransferContent,
  extractSubscriptionOrderCodeFromContent,
  generateSubscriptionOrderCode,
} from '../../common/utils/transfer-content.util';
import { VerifiedWebhookContext } from '../../common/guards/billing-request.type';
import { sha256Hex } from '../../common/guards/webhook-verifiers';
import { BillingConfig } from '../../config/billing-config.type';
import {
  CloudinaryVideoService,
  UploadedMultipartVideoFile,
} from '../wallet/cloudinary/cloudinary-video.service';
import {
  CoinLedgerService,
  pgErrorCode,
  REASON_SUBSCRIPTION_BONUS,
} from '../wallet/coin-ledger.service';
import {
  AdminBankAuditEntryDto,
  AdminBankItemDto,
  AdminBankListResponseDto,
  AdminBulkUpsertBanksDto,
  AdminBulkUpsertBanksResponseDto,
  AdminCreateBankDto,
  AdminDeleteBankResponseDto,
  AdminListBanksQueryDto,
  AdminUpdateBankDto,
  isSupportedBankDbSource,
  isValidBankLogoUrl,
  normalizeBankBinString,
  SupportedBankSource,
  UploadAdminBankLogoResponseDto,
} from './dto/admin-bank.dto';
import {
  AdminBillingCycle,
  AdminCreateSubscriptionPlanDto,
  AdminListSubscriptionPlansQueryDto,
  AdminSubscriptionPlanAuditEntryDto,
  AdminSubscriptionPlanItemDto,
  AdminSubscriptionPlanListResponseDto,
  AdminUpdateSubscriptionPlanDto,
} from './dto/admin-subscription-plan.dto';
import {
  CheckoutOrderDetailResponseDto,
  CheckoutPaymentLinkDto,
  CheckoutReconciliationInfoDto,
  CheckoutSubscriptionDto,
  CheckoutSubscriptionResponseDto,
  GetCheckoutOrderQueryDto,
  PreviewCheckoutVoucherDto,
  PreviewCheckoutVoucherResponseDto,
} from './dto/checkout-subscription.dto';
import {
  AdminOutboxEventSummaryDto,
  AdminPaymentDetailResponseDto,
  AdminRenewalAttemptSummaryDto,
  AdminSignedCallbackSummaryDto,
  GetPaymentHistoryQueryDto,
  PaymentHistoryItemDto,
  PaymentHistoryResponseDto,
  PaymentReceiptResponseDto,
  PaymentStatusQueryDto,
  PaymentStatusResponseDto,
} from './dto/payment-history-receipt.dto';
import {
  PayosPaymentWebhookDto,
  PayosPaymentWebhookResponseDto,
} from './dto/payos-webhook.dto';
import {
  SubscriptionExpiryDowngradeCycleResponseDto,
  SubscriptionExpiryDowngradeItemDto,
  SubscriptionLifecycleCycleResponseDto,
  SubscriptionRenewalReminderCycleResponseDto,
  SubscriptionRenewalReminderItemDto,
  TriggerSubscriptionLifecycleDto,
} from './dto/subscription-lifecycle.dto';
import {
  CancelSubscriptionDto,
  CancelSubscriptionResponseDto,
  ChangeSubscriptionPlanDto,
  ChangeSubscriptionPlanResponseDto,
  StartSubscriptionTrialDto,
  SubscriptionPlanChangeQuoteDto,
  SubscriptionTrialResponseDto,
} from './dto/subscription-self-service.dto';
import {
  MaskedMandateDto,
  PendingPaymentSummaryDto,
  SubscriptionMeResponseDto,
  SubscriptionMeStatus,
  TierSyncStatus,
} from './dto/subscription.dto';
import {
  BillingPaymentProviderAdapter,
  generatePayosNumericOrderCode,
  normalizePaymentMethod,
  normalizePaymentProvider,
  normalizeStoredPaymentProvider,
  ProviderVerificationStatus,
} from './payment-provider.adapter';
import {
  buildPlanEntitlementSnapshot,
  calculateSubscriptionCheckoutPricing,
  computeCheckoutFingerprint,
  DEFAULT_TIER_FEATURES,
  extractCheckoutPricingFromPaymentData,
  extractMaskedPaymentMethod,
  mapPlanCodeToTier,
  mapPlanFeaturesToCamelCase,
  mapPlanFeaturesToSnakeCaseDb,
  maskSensitiveIdentifier,
  PLAN_CODE_TO_TIER_MAP,
  resolveSubscriptionVatRate,
  SubscriptionEntitlementSnapshot,
  SubscriptionPlanCatalogItem,
  SubscriptionTier,
} from './subscription-entitlement.policy';
import {
  PaymentTransactionJoinedRow,
  PlanRow,
  SubscriptionRepository,
  SupportedBankRow,
  toIsoOrNull,
  UserSubscriptionJoinedRow,
} from './subscription.repository';
import {
  calculateVoucherDiscountForPlan,
  CheckoutAppliedVoucherSnapshot,
  computeVoucherCodeHmacFingerprint,
  extractAppliedVoucherFromPaymentData,
  matchesOwnedVoucherCode,
  normalizeOptionalCheckoutVoucherCode,
  resolveCheckoutVoucherEncryptionKey,
} from './voucher-discount.policy';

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
const DEFAULT_RENEWAL_REMINDER_DAYS_BEFORE = 3;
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
 * M09 — Quản lý danh mục gói Subscription (`GET /plans`), trạng thái gói & quyền lợi (`GET /me`),
 * thanh toán & gia hạn chủ động bằng mã QR payOS (`POST /checkout`), webhook payOS (`POST /payments/payos/webhook`),
 * gửi email nhắc gia hạn trước 3 ngày và tự động hạ gói về FREE khi hết hạn.
 */
@Injectable()
export class SubscriptionService {
  private readonly logger = new Logger(SubscriptionService.name);
  private readonly providerAdapter: BillingPaymentProviderAdapter;
  private readonly ledgerService: CoinLedgerService;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly resilientHttp: ResilientHttpService,
    @Optional()
    paymentProviderAdapter?: BillingPaymentProviderAdapter,
    @Optional()
    private readonly configService?: ConfigService<BillingConfig, true>,
    @Optional()
    coinLedger?: CoinLedgerService,
    @Optional()
    private readonly cloudinaryVideoService?: CloudinaryVideoService,
  ) {
    this.providerAdapter =
      paymentProviderAdapter ??
      new BillingPaymentProviderAdapter(configService);
    this.ledgerService = coinLedger ?? new CoinLedgerService();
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

  /**
   * Chuẩn hoá `returnUrl` trước khi gửi sang Tingee Open API:
   * WAF của Tingee chặn `http://` (HTTP 403 Forbidden), vì vậy ở môi trường dev local (`http://localhost:3000/...`)
   * hệ thống tự chuyển sang host HTTPS công khai đầu tiên trong `BILLING_RETURN_URL_ALLOWED_HOSTS` (giữ nguyên path & query).
   */
  private resolveProviderHttpsReturnUrl(validatedReturnUrl: string): string {
    try {
      const parsed = new URL(validatedReturnUrl);
      if (parsed.protocol === 'https:') {
        return parsed.toString();
      }
      if (parsed.protocol === 'http:') {
        const secCfg = this.configService?.get('security', { infer: true });
        const publicHttpsHost = (secCfg?.returnUrlAllowedHosts ?? []).find(
          (host) =>
            !host.startsWith('localhost') &&
            !host.startsWith('127.0.0.1') &&
            !host.startsWith('[::1]'),
        );
        if (publicHttpsHost) {
          return `https://${publicHttpsHost}${parsed.pathname}${parsed.search}`;
        }
        return `https://${parsed.host}${parsed.pathname}${parsed.search}`;
      }
    } catch {
      return validatedReturnUrl;
    }
    return validatedReturnUrl;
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

  private resolveCheckoutVatRate(): number {
    return resolveSubscriptionVatRate(
      process.env.BILLING_SUBSCRIPTION_VAT_RATE,
    );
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
    const appliedVoucher = extractAppliedVoucherFromPaymentData(paymentData);
    const amount = Number(tx.amount);
    const pricing = extractCheckoutPricingFromPaymentData({
      paymentData,
      amount,
      fallbackOriginalAmount: snapshot.price,
    });
    const rawPayosCode = tx.payos_order_code ?? paymentData.payosOrderCode;
    const payosOrderCode =
      rawPayosCode !== null &&
      rawPayosCode !== undefined &&
      Number.isSafeInteger(Number(rawPayosCode)) &&
      Number(rawPayosCode) > 0
        ? Number(rawPayosCode)
        : null;
    const qrCodeUrl =
      typeof paymentData.qrCodeUrl === 'string' &&
      paymentData.qrCodeUrl.length > 0
        ? paymentData.qrCodeUrl
        : '';
    const checkoutUrl =
      typeof paymentData.checkoutUrl === 'string' &&
      paymentData.checkoutUrl.length > 0
        ? paymentData.checkoutUrl
        : paymentData.checkoutUrl === null
          ? null
          : qrCodeUrl.startsWith('https://')
            ? qrCodeUrl
            : null;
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
      payosOrderCode,
      userId: Number(tx.user_id),
      planCode: tx.plan_code.trim().toUpperCase(),
      transactionType: String(tx.transaction_type ?? 'INITIAL')
        .trim()
        .toUpperCase(),
      amount,
      originalAmount: pricing.originalAmount,
      discountAmount: pricing.discountAmount,
      subtotalAmount: pricing.subtotalAmount,
      vatRate: pricing.vatRate,
      vatAmount: pricing.vatAmount,
      appliedVoucher,
      currency: 'VND',
      provider: tx.provider,
      paymentMethod: 'BANK_TRANSFER',
      status,
      qrCodeUrl,
      qrCode:
        typeof paymentData.qrCode === 'string' ? paymentData.qrCode : null,
      qrCodeImage:
        typeof paymentData.qrCodeImage === 'string'
          ? paymentData.qrCodeImage
          : null,
      qrAccount:
        typeof paymentData.qrAccount === 'string'
          ? paymentData.qrAccount
          : null,
      accountName:
        typeof paymentData.accountName === 'string'
          ? paymentData.accountName
          : null,
      bankName:
        typeof paymentData.bankName === 'string' ? paymentData.bankName : null,
      transferContent:
        typeof paymentData.transferContent === 'string'
          ? paymentData.transferContent
          : null,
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
      autoRenew: false,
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
      const renewalReminderSentAt =
        toIsoOrNull(activeSub.renewal_reminder_sent_at ?? null) ??
        (typeof renewalMeta?.lastRenewalReminderSentAt === 'string'
          ? renewalMeta.lastRenewalReminderSentAt
          : null);
      const daysUntilExpiry =
        expiresAt !== null
          ? Math.max(
              0,
              Math.ceil(
                (new Date(expiresAt).getTime() - now.getTime()) / 86_400_000,
              ),
            )
          : null;
      const snapshotPlanName =
        rawSnapshot &&
        typeof rawSnapshot.planName === 'string' &&
        rawSnapshot.planName.trim().length > 0
          ? rawSnapshot.planName.trim()
          : activeSub.plan_name;
      const billingCycleDays =
        rawSnapshot &&
        typeof rawSnapshot.billingCycleDays === 'number' &&
        rawSnapshot.billingCycleDays > 0
          ? rawSnapshot.billingCycleDays
          : Number(activeSub.plan_billing_cycle_days);

      return {
        userId,
        subscriptionId: Number(activeSub.id),
        planCode,
        planName: snapshotPlanName,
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
        nextBillingAt: null,
        cancelledAt,
        autoRenew: false,
        renewalMode: 'MANUAL_QR_EMAIL_REMINDER',
        renewalReminderDaysBefore: DEFAULT_RENEWAL_REMINDER_DAYS_BEFORE,
        renewalReminderSentAt,
        daysUntilExpiry,
        canRenew: false,
        lastExpiredPlanCode: null,
        preferredProvider: activeSub.preferred_provider ?? 'PAYOS',
        paymentMethod: extractMaskedPaymentMethod(
          activeSub.preferred_provider ?? 'PAYOS',
          renewalMeta,
        ),
        mandate: null,
        entitlement: {
          tier,
          planCode,
          planName: snapshotPlanName,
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
      } else if (histStatus === 'EXPIRED') {
        fallbackStatus = 'EXPIRED';
        isDefaultFree = false;
      } else if (histStatus === 'CANCELLED' || historicalCancelledAt !== null) {
        fallbackStatus = 'CANCELLED';
        isDefaultFree = false;
      } else if (
        historicalExpiresAt !== null &&
        new Date(historicalExpiresAt).getTime() <= now.getTime()
      ) {
        fallbackStatus = 'EXPIRED';
        isDefaultFree = false;
      }
    }

    const latestExpiredPaidSub =
      userSubs.find((sub) => {
        const code = String(sub.plan_code ?? '')
          .trim()
          .toUpperCase();
        if (!code || code === 'FREE') {
          return false;
        }
        const st = sub.status.trim().toUpperCase();
        const expIso = toIsoOrNull(sub.expires_at);
        return (
          st === 'EXPIRED' ||
          (expIso !== null && new Date(expIso).getTime() <= now.getTime())
        );
      }) ?? null;
    const lastExpiredPlanCode = latestExpiredPaidSub
      ? String(latestExpiredPaidSub.plan_code).trim().toUpperCase()
      : null;
    const canRenew =
      (fallbackStatus === 'EXPIRED' || fallbackStatus === 'CANCELLED') &&
      lastExpiredPlanCode !== null;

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
      renewalMode: 'MANUAL_QR_EMAIL_REMINDER',
      renewalReminderDaysBefore: DEFAULT_RENEWAL_REMINDER_DAYS_BEFORE,
      renewalReminderSentAt: null,
      daysUntilExpiry: null,
      canRenew,
      lastExpiredPlanCode,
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
   * Kiểm tra và tính toán mức giảm giá của voucher thuộc Kho voucher của `userId` cho luồng checkout Subscription.
   * Quy tắc bắt buộc: chỉ cho áp dụng voucher đã sở hữu trong `user_voucher` (đổi bằng Gift Coin hoặc trúng Vòng quay may mắn),
   * trạng thái `ISSUED`, trong thời hạn hiệu lực, nguồn `INTERNAL`, loại giảm giá tiền/phần trăm và đạt `minOrderVnd`.
   */
  private async resolveAndValidateOwnedVoucherForCheckout(
    manager: EntityManager,
    params: {
      userId: number;
      normalizedCode: string;
      originalAmount: number;
      now: Date;
      forUpdate: boolean;
    },
  ): Promise<CheckoutAppliedVoucherSnapshot> {
    const appCfg = this.configService?.get('app', { infer: true });
    const isProduction =
      appCfg?.isProduction ?? process.env.NODE_ENV === 'production';
    const encryptionKey = resolveCheckoutVoucherEncryptionKey(isProduction);
    const expectedFingerprint = computeVoucherCodeHmacFingerprint(
      params.normalizedCode,
      encryptionKey,
    );

    const ownedRows =
      await this.subscriptionRepository.findUserOwnedVouchersForCheckout(
        manager,
        params.userId,
        params.forUpdate,
      );

    const matchedOwned = ownedRows.filter((row) =>
      matchesOwnedVoucherCode({
        normalizedCode: params.normalizedCode,
        expectedFingerprint,
        encryptionKey,
        codeFingerprint: row.code_fingerprint,
        codeEncrypted: row.code_encrypted,
        voucherConditions: row.voucher_conditions,
      }),
    );

    if (matchedOwned.length === 0) {
      const existingCampaign =
        await this.subscriptionRepository.findVoucherCampaignOrCodeByFingerprint(
          manager,
          expectedFingerprint,
        );
      if (existingCampaign) {
        const campaignStatus = String(existingCampaign.voucher_status ?? '')
          .trim()
          .toUpperCase();
        if (campaignStatus !== 'ACTIVE') {
          throw new BadRequestException({
            errorCode: 'VOUCHER_NOT_ACTIVE',
            message:
              'Chương trình voucher này hiện chưa được kích hoạt hoặc đã tạm ngưng.',
            status: campaignStatus,
          });
        }
        const campaignValidUntil = new Date(
          existingCampaign.voucher_valid_until,
        );
        if (
          !Number.isNaN(campaignValidUntil.getTime()) &&
          params.now.getTime() >= campaignValidUntil.getTime()
        ) {
          throw new BadRequestException({
            errorCode: 'VOUCHER_EXPIRED',
            message: 'Chương trình voucher này đã hết hạn hiệu lực.',
            validUntil: campaignValidUntil.toISOString(),
          });
        }
        throw new BadRequestException({
          errorCode: 'VOUCHER_NOT_OWNED',
          message:
            'Bạn chưa sở hữu mã giảm giá này trong Kho voucher. Vui lòng đổi bằng Gift Coin hoặc nhận từ Vòng quay may mắn trước khi áp dụng.',
        });
      }

      throw new NotFoundException({
        errorCode: 'VOUCHER_NOT_FOUND',
        message: 'Mã giảm giá không tồn tại hoặc không hợp lệ.',
      });
    }

    const nowMs = params.now.getTime();
    const usableOwned = matchedOwned.find((row) => {
      const statusUpper = String(row.status ?? '')
        .trim()
        .toUpperCase();
      if (statusUpper !== 'ISSUED') {
        return false;
      }
      const validFromMs = new Date(row.valid_from).getTime();
      const validUntilMs = new Date(row.valid_until).getTime();
      return (
        !Number.isNaN(validFromMs) &&
        !Number.isNaN(validUntilMs) &&
        nowMs >= validFromMs &&
        nowMs < validUntilMs
      );
    });

    if (!usableOwned) {
      const notYetValid = matchedOwned.find((row) => {
        const statusUpper = String(row.status ?? '')
          .trim()
          .toUpperCase();
        const validFromMs = new Date(row.valid_from).getTime();
        return (
          statusUpper === 'ISSUED' &&
          !Number.isNaN(validFromMs) &&
          nowMs < validFromMs
        );
      });
      if (notYetValid) {
        const fromDate = new Date(notYetValid.valid_from);
        throw new BadRequestException({
          errorCode: 'VOUCHER_NOT_YET_VALID',
          message: 'Mã giảm giá chưa đến thời gian bắt đầu hiệu lực.',
          validFrom: fromDate.toISOString(),
        });
      }

      const expiredRow = matchedOwned.find((row) => {
        const statusUpper = String(row.status ?? '')
          .trim()
          .toUpperCase();
        const validUntilMs = new Date(row.valid_until).getTime();
        return (
          statusUpper === 'EXPIRED' ||
          (statusUpper === 'ISSUED' &&
            !Number.isNaN(validUntilMs) &&
            nowMs >= validUntilMs)
        );
      });
      if (expiredRow) {
        const untilDate = new Date(expiredRow.valid_until);
        throw new BadRequestException({
          errorCode: 'VOUCHER_EXPIRED',
          message: 'Mã giảm giá trong Kho voucher của bạn đã hết hạn sử dụng.',
          validUntil: untilDate.toISOString(),
        });
      }

      const alreadyUsed = matchedOwned.find(
        (row) =>
          String(row.status ?? '')
            .trim()
            .toUpperCase() === 'REDEEMED',
      );
      if (alreadyUsed) {
        throw new ConflictException({
          errorCode: 'VOUCHER_ALREADY_USED',
          message: 'Mã giảm giá này đã được sử dụng trước đó.',
        });
      }

      throw new BadRequestException({
        errorCode: 'VOUCHER_REVOKED',
        message: 'Mã giảm giá này đã bị thu hồi và không còn hiệu lực.',
      });
    }

    const discount = calculateVoucherDiscountForPlan({
      originalAmount: params.originalAmount,
      sourceType: usableOwned.voucher_source_type,
      committedBenefit: usableOwned.committed_benefit,
      committedConditions: usableOwned.committed_conditions,
    });

    const validUntilIso =
      toIsoOrNull(usableOwned.valid_until) ?? params.now.toISOString();

    return {
      userVoucherId: usableOwned.user_voucher_id,
      voucherId: usableOwned.voucher_id,
      voucherCodeId: usableOwned.voucher_code_id,
      code: params.normalizedCode,
      maskedCode: usableOwned.masked_code,
      title: usableOwned.committed_title,
      discountType: discount.discountType,
      discountValue: discount.discountValue,
      maxDiscountVnd: discount.maxDiscountVnd,
      minOrderVnd: discount.minOrderVnd,
      originalAmount: Math.round(params.originalAmount),
      discountAmount: discount.discountAmount,
      finalAmount: discount.finalAmount,
      validUntil: validUntilIso,
    };
  }

  /**
   * `POST /api/v1/subscriptions/checkout/voucher-preview`:
   * Kiểm tra quyền sở hữu voucher trong Kho voucher của người dùng, điều kiện áp dụng và trả về
   * giá gốc, số tiền giảm và tổng thanh toán dự kiến (chỉ đọc, chưa tiêu thụ voucher).
   */
  async previewCheckoutVoucher(
    userId: number,
    dto: PreviewCheckoutVoucherDto,
  ): Promise<PreviewCheckoutVoucherResponseDto> {
    this.assertValidPositiveUserId(userId);
    const normalizedVoucherCode = normalizeOptionalCheckoutVoucherCode({
      couponCode: dto.couponCode,
      voucherCode: dto.voucherCode,
    });
    if (!normalizedVoucherCode) {
      throw new BadRequestException({
        errorCode: 'VOUCHER_CODE_REQUIRED',
        message: 'Vui lòng nhập mã giảm giá cần áp dụng.',
      });
    }

    const foundPlan =
      await this.subscriptionRepository.findActivePlanWithVersionByCode(
        this.dataSource.manager,
        dto.planCode,
      );
    if (!foundPlan || foundPlan.plan.code === 'FREE') {
      throw new BadRequestException({
        errorCode: 'INVALID_SUBSCRIPTION_PLAN',
        message: 'Mã gói dịch vụ cần thanh toán không hợp lệ.',
      });
    }

    const vatRate = this.resolveCheckoutVatRate();
    const appliedVoucher = await this.resolveAndValidateOwnedVoucherForCheckout(
      this.dataSource.manager,
      {
        userId,
        normalizedCode: normalizedVoucherCode,
        originalAmount: foundPlan.plan.price,
        now: new Date(),
        forUpdate: false,
      },
    );
    const pricing = calculateSubscriptionCheckoutPricing({
      originalAmount: appliedVoucher.originalAmount,
      discountAmount: appliedVoucher.discountAmount,
      vatRate,
    });
    const enrichedVoucher: CheckoutAppliedVoucherSnapshot = {
      ...appliedVoucher,
      subtotalAmount: pricing.subtotalAmount,
      vatRate: pricing.vatRate,
      vatAmount: pricing.vatAmount,
      finalAmount: pricing.finalAmount,
    };

    return {
      valid: true,
      planCode: foundPlan.plan.code,
      planName: foundPlan.plan.name,
      originalAmount: pricing.originalAmount,
      discountAmount: pricing.discountAmount,
      subtotalAmount: pricing.subtotalAmount,
      vatRate: pricing.vatRate,
      vatAmount: pricing.vatAmount,
      finalAmount: pricing.finalAmount,
      currency: 'VND',
      isFreeAfterDiscount: pricing.finalAmount === 0,
      voucher: enrichedVoucher,
    };
  }

  /**
   * `POST /api/v1/subscriptions/checkout`:
   * - Chỉ chấp nhận 2 phương thức thanh toán: `BANK_TRANSFER` hoặc `DIRECT_DEBIT`.
   * - Lấy `plan` & `price` trực tiếp từ `subscription_plan` trong DB (không tin giá từ client),
   *   chụp snapshot `amount`, `plan`, `period`, `version`.
   * - Hỗ trợ mã giảm giá (`couponCode` / `voucherCode`) thuộc Kho voucher người dùng: tính chiết khấu
   *   phía server, truyền đúng số tiền sau giảm cho Tingee hoặc kích hoạt ngay nếu giảm 100% (`0đ`).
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
    const normalizedVoucherCode = normalizeOptionalCheckoutVoucherCode({
      couponCode: dto.couponCode,
      voucherCode: dto.voucherCode,
    });
    const isRenewalRequested = Boolean(dto.isRenewal === true);
    const hasExtendedFields =
      dto.paymentMethod !== undefined ||
      dto.method !== undefined ||
      dto.idempotencyKey !== undefined ||
      (idempotencyKeyHeader !== undefined &&
        idempotencyKeyHeader.trim().length > 0) ||
      dto.returnUrl !== undefined ||
      dto.cancelUrl !== undefined ||
      dto.isRenewal !== undefined ||
      normalizedVoucherCode !== null;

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

    const requestFingerprint = computeCheckoutFingerprint({
      userId,
      planCode: dto.planCode,
      paymentMethod,
      provider,
      returnUrl: validatedReturnUrl,
      cancelUrl: validatedCancelUrl,
      voucherCode: normalizedVoucherCode,
      isRenewal: isRenewalRequested,
    });

    let immediateFreeVoucherActivation: {
      orderCode: string;
      appliedVoucher: CheckoutAppliedVoucherSnapshot;
    } | null = null;

    const checkoutResponse = await this.inTransaction(async (manager) => {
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
          message: `Tài khoản đang kích hoạt sẵn gói ${plan.code} (hiệu lực đến: ${expiresIso}). Gói chưa hết hạn nên chưa thể gia hạn — bạn chỉ có thể gia hạn sau khi gói hết hạn.`,
        });
      }

      const hasExpiredSamePlan = userSubs.some(
        (sub) =>
          sub.plan_code.trim().toUpperCase() === plan.code &&
          !isSubscriptionRowCurrentlyActive(sub, now),
      );

      if (!hasExpiredSamePlan) {
        const paidSamePlanTx = userPayments.find(
          (tx) =>
            tx.plan_code.trim().toUpperCase() === plan.code &&
            isPaidTransactionCycleActive(tx, now),
        );
        if (paidSamePlanTx) {
          throw new ConflictException({
            errorCode: 'PLAN_ALREADY_ACTIVE',
            message: `Đơn hàng ${paidSamePlanTx.order_code} cho gói ${plan.code} đã được thanh toán và đang trong chu kỳ hiệu lực. Bạn chỉ có thể gia hạn sau khi gói hết hạn.`,
          });
        }
      }

      const transactionType: 'INITIAL' | 'RENEWAL' =
        isRenewalRequested || hasExpiredSamePlan ? 'RENEWAL' : 'INITIAL';

      const resolvedVoucher = normalizedVoucherCode
        ? await this.resolveAndValidateOwnedVoucherForCheckout(manager, {
            userId,
            normalizedCode: normalizedVoucherCode,
            originalAmount: plan.price,
            now,
            forUpdate: true,
          })
        : null;

      const vatRate = this.resolveCheckoutVatRate();
      const pricing = calculateSubscriptionCheckoutPricing({
        originalAmount: plan.price,
        discountAmount: resolvedVoucher ? resolvedVoucher.discountAmount : 0,
        vatRate,
      });
      const originalAmount = pricing.originalAmount;
      const discountAmount = pricing.discountAmount;
      const subtotalAmount = pricing.subtotalAmount;
      const vatAmount = pricing.vatAmount;
      const payableAmount = pricing.finalAmount;
      const appliedVoucher: CheckoutAppliedVoucherSnapshot | null =
        resolvedVoucher
          ? {
              ...resolvedVoucher,
              subtotalAmount,
              vatRate: pricing.vatRate,
              vatAmount,
              finalAmount: payableAmount,
            }
          : null;
      const isFreeVoucherCheckout =
        appliedVoucher !== null && payableAmount === 0;

      const orderCode = generateSubscriptionOrderCode();
      const payosOrderCode = isFreeVoucherCheckout
        ? null
        : generatePayosNumericOrderCode(now.getTime());
      const payosCfg = this.configService?.get('payos', { infer: true });
      const transferContent = buildSubscriptionTransferContent({
        prefix: payosCfg?.transferContentPrefix,
        planCode: plan.code,
        planName: plan.name,
        orderCode,
      });
      const expiresAt = new Date(now.getTime() + CHECKOUT_EXPIRATION_MS);
      const expiresAtIso = expiresAt.toISOString();

      let qrCodeUrl = '';
      let qrCode: string | null = null;
      let qrCodeImage: string | null = null;
      let qrAccount: string | null = null;
      let accountName: string | null = null;
      let bankName: string | null = null;
      let bankBin: string | null = null;
      let referenceLabelCode: string | null = null;
      let checkoutUrl: string | null = null;
      let paymentLink: CheckoutPaymentLinkDto | null = null;
      let resolvedTransferContent = transferContent;

      if (isFreeVoucherCheckout && appliedVoucher) {
        immediateFreeVoucherActivation = {
          orderCode,
          appliedVoucher,
        };
      } else {
        const link = await this.providerAdapter.createPaymentLink({
          orderCode,
          payosOrderCode: payosOrderCode!,
          userId,
          planCode: plan.code,
          planName: plan.name,
          transferContent,
          amount: payableAmount,
          currency: 'VND',
          provider,
          returnUrl: validatedReturnUrl,
          cancelUrl: validatedCancelUrl,
          expiresAt: expiresAtIso,
        });
        qrCodeUrl = link.qrCodeUrl;
        qrCode = link.qrCode ?? null;
        qrCodeImage = link.qrCodeImage ?? null;
        qrAccount = link.qrAccount ?? null;
        accountName = link.accountName ?? null;
        bankName = link.bankName ?? null;
        bankBin = link.bankBin ?? null;
        referenceLabelCode = link.referenceLabelCode ?? null;
        checkoutUrl = link.checkoutUrl;
        resolvedTransferContent = link.transferContent ?? transferContent;
        paymentLink = {
          provider: link.provider,
          payosOrderCode: link.payosOrderCode,
          providerOrderRef: link.providerOrderRef,
          checkoutUrl: link.checkoutUrl,
          qrCodeUrl: link.qrCodeUrl,
          qrCode,
          qrCodeImage,
          qrAccount,
          accountName,
          bankName,
          bankBin,
          referenceLabelCode,
          transferContent: resolvedTransferContent,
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
            amount: payableAmount,
            originalAmount,
            discountAmount,
            subtotalAmount,
            vatRate: pricing.vatRate,
            vatAmount,
            appliedVoucher,
            orderCode,
            payosOrderCode,
            transactionType,
            provider,
            paymentMethod,
            qrCodeUrl,
            qrCode,
            qrCodeImage,
            qrAccount,
            accountName,
            bankName,
            bankBin,
            referenceLabelCode,
            transferContent: resolvedTransferContent,
            checkoutUrl,
            returnUrl: validatedReturnUrl,
            cancelUrl: validatedCancelUrl,
            idempotencyKey,
            requestFingerprint,
            expiresAt,
            paymentLink,
            createdAt: now,
          },
        );

      if (!hasExtendedFields) {
        return {
          orderCode,
          payosOrderCode,
          userId,
          planCode: plan.code,
          amount: payableAmount,
          provider,
          status: 'PENDING' as LegacyTransactionStatus,
          qrCodeUrl,
          createdAt: now.toISOString(),
        };
      }

      return {
        orderId,
        orderCode,
        payosOrderCode,
        userId,
        planCode: plan.code,
        transactionType,
        amount: payableAmount,
        originalAmount,
        discountAmount,
        subtotalAmount,
        vatRate: pricing.vatRate,
        vatAmount,
        appliedVoucher,
        currency: 'VND' as const,
        provider,
        paymentMethod,
        status: 'PENDING' as LegacyTransactionStatus,
        qrCodeUrl,
        qrCode,
        qrCodeImage,
        qrAccount,
        accountName,
        bankName,
        transferContent: resolvedTransferContent,
        checkoutUrl,
        createdAt: now.toISOString(),
        expiresAt: expiresAtIso,
        idempotencyKey,
        requestFingerprint,
        idempotentReplay: false,
        autoRenew: false,
        returnUrl: validatedReturnUrl,
        cancelUrl: validatedCancelUrl,
        planSnapshot: snapshot,
        paymentLink,
      };
    });

    if (immediateFreeVoucherActivation !== null) {
      const freeInfo = immediateFreeVoucherActivation as {
        orderCode: string;
        appliedVoucher: CheckoutAppliedVoucherSnapshot;
      };
      const pendingTx =
        await this.subscriptionRepository.findPaymentByOrderCode(
          this.dataSource.manager,
          freeInfo.orderCode,
        );
      if (pendingTx) {
        const activation = await this.activateVerifiedPayment(pendingTx, {
          providerTxId: `VOUCHER-FREE-${freeInfo.orderCode}`,
          amountPaid: 0,
          rawPayload: {
            source: 'VOUCHER_FULL_DISCOUNT',
            orderCode: freeInfo.orderCode,
            userVoucherId: freeInfo.appliedVoucher.userVoucherId,
            voucherId: freeInfo.appliedVoucher.voucherId,
            originalAmount: freeInfo.appliedVoucher.originalAmount,
            discountAmount: freeInfo.appliedVoucher.discountAmount,
            finalAmount: 0,
          },
        });
        checkoutResponse.status = activation.paymentStatus;
      }
    }

    return checkoutResponse;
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
      const provider = normalizeStoredPaymentProvider(tx.provider);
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
      const rawPayosCode =
        tx.payos_order_code ??
        rawPaymentData.payosOrderCode ??
        rawLink?.payosOrderCode;
      const payosOrderCode =
        rawPayosCode !== null &&
        rawPayosCode !== undefined &&
        Number.isSafeInteger(Number(rawPayosCode)) &&
        Number(rawPayosCode) > 0
          ? Number(rawPayosCode)
          : null;

      const verifyRes = await this.providerAdapter.verifyOrderStatus({
        orderCode: tx.order_code,
        payosOrderCode,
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
    const paymentMethod =
      paymentData.paymentMethod === 'DIRECT_DEBIT'
        ? 'DIRECT_DEBIT'
        : 'BANK_TRANSFER';
    const finalStatus = tx.status.trim().toUpperCase();
    const isVerifiedPaid =
      finalStatus === 'PAID' || finalStatus === 'PAID_PENDING_SYNC';
    const subscriptionId =
      tx.subscription_id !== null && tx.subscription_id !== undefined
        ? Number(tx.subscription_id)
        : null;
    const appliedVoucher = extractAppliedVoucherFromPaymentData(paymentData);
    const amount = Number(tx.amount);
    const pricing = extractCheckoutPricingFromPaymentData({
      paymentData,
      amount,
      fallbackOriginalAmount: snapshot.price,
    });
    const rawPayosCode = tx.payos_order_code ?? paymentData.payosOrderCode;
    const payosOrderCode =
      rawPayosCode !== null &&
      rawPayosCode !== undefined &&
      Number.isSafeInteger(Number(rawPayosCode)) &&
      Number(rawPayosCode) > 0
        ? Number(rawPayosCode)
        : null;
    const qrCodeUrl =
      typeof paymentData.qrCodeUrl === 'string' &&
      paymentData.qrCodeUrl.length > 0
        ? paymentData.qrCodeUrl
        : '';
    const checkoutUrl =
      typeof paymentData.checkoutUrl === 'string' &&
      paymentData.checkoutUrl.length > 0
        ? paymentData.checkoutUrl
        : paymentData.checkoutUrl === null
          ? null
          : qrCodeUrl.startsWith('https://')
            ? qrCodeUrl
            : null;
    const transferContent =
      typeof paymentData.transferContent === 'string'
        ? paymentData.transferContent
        : null;
    const storedReturnUrl =
      typeof paymentData.returnUrl === 'string' ? paymentData.returnUrl : null;

    return {
      orderId: tx.id,
      orderCode: tx.order_code,
      payosOrderCode,
      userId: Number(tx.user_id),
      subscriptionId,
      planId: Number(tx.plan_id),
      planCode: snapshot.planCode,
      planName: snapshot.planName,
      tier: snapshot.tier,
      paymentMethod,
      provider: tx.provider,
      transactionType: tx.transaction_type,
      amount,
      originalAmount: pricing.originalAmount,
      discountAmount: pricing.discountAmount,
      subtotalAmount: pricing.subtotalAmount,
      vatRate: pricing.vatRate,
      vatAmount: pricing.vatAmount,
      appliedVoucher,
      amountPaid: Number(tx.amount_paid),
      currency: 'VND',
      status: finalStatus,
      isVerifiedPaid,
      subscriptionActivated: isVerifiedPaid && subscriptionId !== null,
      autoRenew: false,
      qrCodeUrl,
      qrCode:
        typeof paymentData.qrCode === 'string' ? paymentData.qrCode : null,
      qrCodeImage:
        typeof paymentData.qrCodeImage === 'string'
          ? paymentData.qrCodeImage
          : null,
      qrAccount:
        typeof paymentData.qrAccount === 'string'
          ? paymentData.qrAccount
          : null,
      accountName:
        typeof paymentData.accountName === 'string'
          ? paymentData.accountName
          : null,
      bankName:
        typeof paymentData.bankName === 'string' ? paymentData.bankName : null,
      transferContent,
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

  private async syncUserTierToSvc1(
    userId: number,
    tier: SubscriptionTier,
    maxRecipientsQuota: number,
  ): Promise<{ ok: true } | { ok: false; errorMessage: string }> {
    const userServiceUrl = getServiceUrl('user-service');
    try {
      await this.resilientHttp.request({
        serviceName: 'user-service',
        url: `${userServiceUrl}/api/v1/internal/users/${userId}/subscription-tier`,
        method: 'PATCH',
        body: {
          tier,
          maxRecipientsQuota,
        },
        timeoutMs: 1500,
        maxRetries: 2,
      });
      return { ok: true };
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'SVC-1 tier sync failed';
      return { ok: false, errorMessage };
    }
  }

  private async syncDefaultFreeQuotaToSvc1(
    maxRecipientsQuota: number,
  ): Promise<void> {
    const userServiceUrl = getServiceUrl('user-service');
    try {
      await this.resilientHttp.request({
        serviceName: 'user-service',
        url: `${userServiceUrl}/api/v1/internal/users/0/subscription-tier`,
        method: 'PATCH',
        body: {
          tier: 'FREE',
          maxRecipientsQuota,
          isDefaultFreePlan: true,
        },
        timeoutMs: 1500,
        maxRetries: 1,
      });
    } catch {
      // Best-effort push; SVC-1 cũng tự pull trực tiếp từ GET /api/v1/subscriptions/plans khi kiểm tra quota FREE.
    }
  }

  /**
   * Tự động cộng `bonusCoins` (`SUBSCRIPTION_BONUS`) ngay trong cùng transaction khi thanh toán gói `PRO`
   * qua VietQR / Direct Debit thành công (chống cộng trùng bằng `idempotencyKey = sub-bonus:<orderCode>`).
   */
  private async creditSubscriptionPlanBonusInTx(
    manager: EntityManager,
    params: {
      userId: number;
      bonusCoins: number;
      tier: SubscriptionTier;
      planCode: string;
      orderCode: string;
    },
  ): Promise<void> {
    if (
      params.tier !== 'PRO' ||
      !Number.isSafeInteger(params.bonusCoins) ||
      params.bonusCoins <= 0
    ) {
      return;
    }
    await this.ledgerService.applyCoinChange(manager, {
      userId: params.userId,
      amount: params.bonusCoins,
      reasonCode: REASON_SUBSCRIPTION_BONUS,
      refType: 'SUBSCRIPTION_PAYMENT',
      refId: params.orderCode.slice(0, 64),
      idempotencyKey: `sub-bonus:${params.orderCode}`.slice(0, 128),
      description: `Thưởng ${params.bonusCoins} Coin từ gói ${params.planCode} (${params.orderCode})`,
    });
  }

  private async activateVerifiedPayment(
    tx: PaymentTransactionJoinedRow,
    params: {
      providerTxId: string | null;
      amountPaid: number;
      rawPayload: Record<string, unknown>;
      inboxSource?: string;
      inboxMessageId?: string;
      payloadHash?: string;
    },
  ): Promise<{
    alreadyProcessed: boolean;
    paymentStatus: 'PAID' | 'PAID_PENDING_SYNC';
    expiresAt: Date;
    subscriptionId: number | null;
    outboxEventId: string | null;
  }> {
    const existingStatus = tx.status.trim().toUpperCase();
    if (existingStatus === 'PAID' || existingStatus === 'PAID_PENDING_SYNC') {
      const cycleDays = Number(tx.plan_billing_cycle_days) || 30;
      const baseTime = tx.paid_at ? new Date(tx.paid_at) : new Date();
      return {
        alreadyProcessed: true,
        paymentStatus:
          existingStatus === 'PAID_PENDING_SYNC' ? 'PAID_PENDING_SYNC' : 'PAID',
        expiresAt: computeNextSubscriptionCycleEnd(baseTime, cycleDays)
          .nextDate,
        subscriptionId:
          tx.subscription_id !== null && tx.subscription_id !== undefined
            ? Number(tx.subscription_id)
            : null,
        outboxEventId: null,
      };
    }

    const entitlementSnapshot = extractSnapshotFromRow(tx);
    const tier = entitlementSnapshot.tier;
    const features = entitlementSnapshot.features;
    const billingCycleDays = entitlementSnapshot.billingCycleDays || 30;
    const now = new Date();

    const paymentData =
      typeof tx.payment_data === 'object' && tx.payment_data !== null
        ? tx.payment_data
        : {};
    const appliedVoucher = extractAppliedVoucherFromPaymentData(paymentData);

    // 1. Gọi SVC-1 để đồng bộ tier; nếu SVC-1 lỗi vẫn lưu PAID_PENDING_SYNC + outbox_event và KHÔNG rollback tiền
    const syncRes = await this.syncUserTierToSvc1(
      Number(tx.user_id),
      tier,
      features.maxRecipients,
    );
    const paymentStatus: 'PAID' | 'PAID_PENDING_SYNC' = syncRes.ok
      ? 'PAID'
      : 'PAID_PENDING_SYNC';
    const syncStatus: 'SYNCED' | 'PENDING_SYNC' = syncRes.ok
      ? 'SYNCED'
      : 'PENDING_SYNC';

    let activatedSubId: number | null = null;
    let outboxEventId: string | null = null;
    let wasAlreadyProcessedInTx = false;
    let computedExpiresAt = computeNextSubscriptionCycleEnd(
      now,
      billingCycleDays,
    ).nextDate;

    await this.inTransaction(async (manager) => {
      const freshTx =
        await this.subscriptionRepository.findPaymentByOrderCodeForUpdate(
          manager,
          tx.order_code,
        );
      if (
        freshTx &&
        (freshTx.status === 'PAID' || freshTx.status === 'PAID_PENDING_SYNC')
      ) {
        wasAlreadyProcessedInTx = true;
        activatedSubId =
          freshTx.subscription_id !== null &&
          freshTx.subscription_id !== undefined
            ? Number(freshTx.subscription_id)
            : null;
        return;
      }

      if (params.providerTxId) {
        const existingByProviderTx =
          await this.subscriptionRepository.findPaymentByProviderTxId(
            manager,
            params.providerTxId,
          );
        if (existingByProviderTx && existingByProviderTx.id !== tx.id) {
          throw new ConflictException({
            errorCode: 'DUPLICATE_PROVIDER_TX_ID',
            message: `Mã giao dịch provider '${params.providerTxId}' đã được gắn với đơn hàng khác.`,
          });
        }
      }

      // Nếu người dùng đang có gói trả phí cùng hạng còn hạn (gia hạn chủ động qua QR), cộng nối tiếp thời hạn từ max(expires_at, now)
      const userSubs = await this.subscriptionRepository.findUserSubscriptions(
        manager,
        Number(tx.user_id),
      );
      const activeSubToExtend =
        userSubs.find(
          (sub) =>
            isSubscriptionRowCurrentlyActive(sub, now) &&
            (Number(sub.plan_id) === Number(tx.plan_id) ||
              String(tx.transaction_type).trim().toUpperCase() === 'RENEWAL'),
        ) ?? null;

      const extensionBaseDate =
        activeSubToExtend?.expires_at &&
        new Date(activeSubToExtend.expires_at).getTime() > now.getTime()
          ? new Date(activeSubToExtend.expires_at)
          : now;
      const cycleResult = computeNextSubscriptionCycleEnd(
        extensionBaseDate,
        billingCycleDays,
      );
      computedExpiresAt = cycleResult.nextDate;

      const subscriptionId =
        await this.subscriptionRepository.recordWebhookSubscriptionActivation(
          manager,
          {
            paymentId: tx.id,
            userId: Number(tx.user_id),
            planId: Number(tx.plan_id),
            existingSubscriptionId: activeSubToExtend
              ? Number(activeSubToExtend.id)
              : null,
            provider: tx.provider,
            providerTxId: params.providerTxId,
            amountPaid: params.amountPaid,
            paymentStatus,
            syncStatus,
            billingAnchorDay: cycleResult.anchorDayOfMonth,
            startedAt: now,
            expiresAt: computedExpiresAt,
            rawWebhookPayload: params.rawPayload,
            entitlementSnapshot,
          },
        );
      activatedSubId = subscriptionId;

      if (appliedVoucher) {
        await this.subscriptionRepository.markOwnedVoucherRedeemedForCheckout(
          manager,
          {
            userVoucherId: appliedVoucher.userVoucherId,
            voucherId: appliedVoucher.voucherId,
            voucherCodeId: appliedVoucher.voucherCodeId,
            orderCode: tx.order_code,
            now,
          },
        );
      }

      await this.creditSubscriptionPlanBonusInTx(manager, {
        userId: Number(tx.user_id),
        bonusCoins: features.bonusCoins,
        tier,
        planCode: entitlementSnapshot.planCode,
        orderCode: tx.order_code,
      });

      const dedupeKey = `svc1-tier-sync:${tx.order_code}`;
      const outbox = await this.subscriptionRepository.insertOutboxEvent(
        manager,
        {
          aggregateType: 'USER_SUBSCRIPTION',
          aggregateId: String(subscriptionId),
          eventType: 'SVC1_SUBSCRIPTION_TIER_SYNC',
          destination: 'user-service',
          dedupeKey,
          status: syncRes.ok ? 'PUBLISHED' : 'FAILED',
          lastError: syncRes.ok ? null : syncRes.errorMessage,
          publishedAt: syncRes.ok ? now : null,
          createdAt: now,
          payload: {
            orderCode: tx.order_code,
            paymentId: tx.id,
            subscriptionId,
            userId: Number(tx.user_id),
            tier,
            maxRecipientsQuota: features.maxRecipients,
            providerTxId: params.providerTxId,
            amountPaid: params.amountPaid,
          },
        },
      );
      outboxEventId = outbox.id;

      if (params.inboxSource && params.inboxMessageId) {
        await this.subscriptionRepository.upsertInboxMessage(manager, {
          source: params.inboxSource,
          messageId: params.inboxMessageId,
          messageType: 'PAYMENT_VERIFIED_SUCCESS',
          payloadHash:
            params.payloadHash ?? sha256Hex(JSON.stringify(params.rawPayload)),
          payload: params.rawPayload,
          signatureVerified: true,
          status: 'PROCESSED',
          receivedAt: now,
        });
      }
    });

    return {
      alreadyProcessed: wasAlreadyProcessedInTx,
      paymentStatus,
      expiresAt: computedExpiresAt,
      subscriptionId: activatedSubId,
      outboxEventId,
    };
  }

  /**
   * `POST /api/v1/payments/payos/webhook` & `POST /api/v1/payments/webhook`:
   * 1. Chữ ký HMAC-SHA256 của payOS đã được xác minh tại `WebhookSignatureGuard` (`@SignedWebhook('PAYOS')`).
   * 2. Hỗ trợ ping xác thực URL webhook của payOS (`orderCode === 123`) một cách an toàn.
   * 3. Đối chiếu đơn qua `payos_order_code` (số nguyên) hoặc `order_code` (`GM...`), kiểm tra `currency = VND`, khớp chính xác số tiền.
   * 4. Chống xử lý trùng lặp bằng `inbox_message` (`PAYOS_WEBHOOK`) + khóa dòng `FOR UPDATE` + kiểm tra trùng `provider_tx_id`.
   * 5. Kích hoạt mới hoặc cộng dồn chu kỳ gia hạn QR, thưởng bonus coin 1 lần, ghi Outbox & đồng bộ tier sang SVC-1.
   */
  async handlePayosPaymentWebhook(
    body: PayosPaymentWebhookDto,
    webhookCtx?: VerifiedWebhookContext,
  ): Promise<PayosPaymentWebhookResponseDto> {
    const nested: Record<string, unknown> =
      typeof body.data === 'object' &&
      body.data !== null &&
      !Array.isArray(body.data)
        ? body.data
        : {};

    const rawCurrency =
      typeof nested.currency === 'string' ? nested.currency : undefined;
    if (
      rawCurrency !== undefined &&
      rawCurrency.trim().toUpperCase() !== 'VND'
    ) {
      throw new BadRequestException({
        errorCode: 'WEBHOOK_CURRENCY_MISMATCH',
        message: `Đơn vị tiền tệ '${rawCurrency}' không hợp lệ (chỉ hỗ trợ VND).`,
      });
    }

    const rawPayosOrderCodeCandidate = nested.orderCode;
    const numericPayosOrderCode =
      rawPayosOrderCodeCandidate !== undefined &&
      rawPayosOrderCodeCandidate !== null &&
      Number.isSafeInteger(Number(rawPayosOrderCodeCandidate)) &&
      Number(rawPayosOrderCodeCandidate) > 0
        ? Number(rawPayosOrderCodeCandidate)
        : null;

    const descriptionText =
      typeof nested.description === 'string' ? nested.description : null;
    const stringOrderCodeCandidate = (
      (typeof body.orderCode === 'string' ? body.orderCode : '') ||
      extractSubscriptionOrderCodeFromContent(descriptionText) ||
      ''
    ).trim();

    if (numericPayosOrderCode === null && !stringOrderCodeCandidate) {
      throw new BadRequestException({
        errorCode: 'ORDER_CODE_REQUIRED',
        message:
          'Webhook payOS bắt buộc phải có data.orderCode (số nguyên) hoặc mã đơn GM... hợp lệ.',
      });
    }

    const envelopeCode =
      typeof body.code === 'string' ? body.code.trim() : undefined;
    const dataCode =
      typeof nested.code === 'string' ? nested.code.trim() : undefined;
    const rawExplicitStatus =
      typeof body.status === 'string'
        ? body.status.trim().toUpperCase()
        : typeof nested.status === 'string'
          ? nested.status.trim().toUpperCase()
          : undefined;

    let paymentStatus:
      | 'SUCCESS'
      | 'EXPIRED'
      | 'CANCELLED'
      | 'FAILED'
      | 'PENDING';
    if (rawExplicitStatus) {
      if (
        rawExplicitStatus === 'SUCCESS' ||
        rawExplicitStatus === 'PAID' ||
        rawExplicitStatus === 'COMPLETED'
      ) {
        paymentStatus = 'SUCCESS';
      } else if (rawExplicitStatus === 'EXPIRED') {
        paymentStatus = 'EXPIRED';
      } else if (
        rawExplicitStatus === 'CANCELLED' ||
        rawExplicitStatus === 'CANCELED'
      ) {
        paymentStatus = 'CANCELLED';
      } else if (rawExplicitStatus === 'FAILED') {
        paymentStatus = 'FAILED';
      } else if (
        rawExplicitStatus === 'PENDING' ||
        rawExplicitStatus === 'PROCESSING'
      ) {
        paymentStatus = 'PENDING';
      } else {
        throw new BadRequestException({
          errorCode: 'WEBHOOK_INVALID_PAYMENT_STATUS',
          message: `Trạng thái thanh toán webhook '${rawExplicitStatus}' không hợp lệ.`,
        });
      }
    } else if (
      body.success === false ||
      (envelopeCode && envelopeCode !== '00') ||
      (dataCode && dataCode !== '00')
    ) {
      paymentStatus = 'FAILED';
    } else {
      paymentStatus = 'SUCCESS';
    }

    const rawProviderTxId = (
      (typeof nested.reference === 'string' ? nested.reference : '') ||
      (typeof body.providerTxId === 'string' ? body.providerTxId : '') ||
      (typeof nested.paymentLinkId === 'string' ? nested.paymentLinkId : '')
    ).trim();
    const providerTxId =
      rawProviderTxId.length > 0
        ? rawProviderTxId
        : webhookCtx?.provider === 'LEGACY_MOCK'
          ? `MOCK-TX-${stringOrderCodeCandidate || String(numericPayosOrderCode)}`
          : null;

    const rawAmount =
      nested.amount !== undefined && nested.amount !== null
        ? nested.amount
        : body.amount;
    const numericAmount =
      rawAmount !== undefined && rawAmount !== null ? Number(rawAmount) : null;

    const rawPayload: Record<string, unknown> = { ...body };
    const payloadHash =
      webhookCtx?.payloadHash ??
      sha256Hex(webhookCtx?.rawBodyText ?? JSON.stringify(body));
    const inboxSource = 'PAYOS_WEBHOOK';
    const orderLookupLabel =
      stringOrderCodeCandidate || String(numericPayosOrderCode);
    const inboxMessageId = providerTxId
      ? `payos:${orderLookupLabel}:${paymentStatus}:${providerTxId}`
      : `payos:${orderLookupLabel}:${paymentStatus}:${payloadHash.slice(0, 32)}`;

    type PreCheckResult =
      | { kind: 'WEBHOOK_PING' }
      | { kind: 'NOT_FOUND' }
      | { kind: 'MISSING_TX_ID' }
      | {
          kind: 'IDEMPOTENT_INBOX';
          tx: PaymentTransactionJoinedRow;
          inboxStatus: string;
        }
      | {
          kind: 'DUPLICATE_PROVIDER_TX_ID';
          claimedByOrderCode: string;
        }
      | {
          kind: 'AMOUNT_MISMATCH';
          expectedAmount: number;
          actualAmount: number | null;
        }
      | {
          kind: 'ALREADY_PAID';
          tx: PaymentTransactionJoinedRow;
          reconciliationRequired: boolean;
        }
      | {
          kind: 'LATE_CALLBACK_IGNORED';
          tx: PaymentTransactionJoinedRow;
        }
      | {
          kind: 'TERMINAL_RECORDED';
          tx: PaymentTransactionJoinedRow;
          terminalStatus: 'EXPIRED' | 'CANCELLED' | 'FAILED';
        }
      | {
          kind: 'IDEMPOTENT_TERMINAL';
          tx: PaymentTransactionJoinedRow;
          terminalStatus: string;
          reconciliationRequired: boolean;
        }
      | {
          kind: 'PENDING_ACK';
          tx: PaymentTransactionJoinedRow;
        }
      | {
          kind: 'READY_TO_ACTIVATE';
          tx: PaymentTransactionJoinedRow;
          reconciliationRequired: boolean;
        };

    const preCheck: PreCheckResult = await this.inTransaction(
      async (manager): Promise<PreCheckResult> => {
        let tx: PaymentTransactionJoinedRow | null = null;
        if (numericPayosOrderCode !== null) {
          tx =
            await this.subscriptionRepository.findPaymentByPayosOrderCodeForUpdate(
              manager,
              numericPayosOrderCode,
            );
        }
        if (!tx && stringOrderCodeCandidate) {
          tx =
            await this.subscriptionRepository.findPaymentByOrderCodeForUpdate(
              manager,
              stringOrderCodeCandidate,
            );
        }

        if (!tx) {
          // payOS gửi request xác nhận webhook URL với orderCode=123 & chữ ký hợp lệ
          if (numericPayosOrderCode === 123) {
            return { kind: 'WEBHOOK_PING' };
          }
          return { kind: 'NOT_FOUND' };
        }

        if (paymentStatus === 'SUCCESS' && !providerTxId) {
          return { kind: 'MISSING_TX_ID' };
        }

        const existingInbox =
          await this.subscriptionRepository.findInboxMessage(
            manager,
            inboxSource,
            inboxMessageId,
          );
        if (
          existingInbox &&
          (existingInbox.status === 'PROCESSED' ||
            existingInbox.status === 'IGNORED')
        ) {
          return {
            kind: 'IDEMPOTENT_INBOX',
            tx,
            inboxStatus: existingInbox.status,
          };
        }

        if (providerTxId) {
          const existingByProviderTx =
            await this.subscriptionRepository.findPaymentByProviderTxId(
              manager,
              providerTxId,
            );
          if (existingByProviderTx && existingByProviderTx.id !== tx.id) {
            await this.subscriptionRepository.recordPaymentReconciliationConflict(
              manager,
              tx.id,
              {
                detectedAt: new Date().toISOString(),
                reason: `PROVIDER_TX_ID_CLAIMED_BY_ORDER_${existingByProviderTx.order_code}`,
                orderCode: tx.order_code,
                existingStatus: tx.status,
                incomingStatus: paymentStatus,
                existingProviderTxId: tx.provider_tx_id,
                incomingProviderTxId: providerTxId,
                expectedAmount: Number(tx.amount),
                receivedAmount: numericAmount,
                source: inboxSource,
              },
            );
            await this.subscriptionRepository.upsertInboxMessage(manager, {
              source: inboxSource,
              messageId: inboxMessageId,
              messageType: `PAYOS_${paymentStatus}`,
              payloadHash,
              payload: rawPayload,
              signatureVerified: true,
              status: 'FAILED',
              lastError: 'DUPLICATE_PROVIDER_TX_ID',
            });
            return {
              kind: 'DUPLICATE_PROVIDER_TX_ID',
              claimedByOrderCode: existingByProviderTx.order_code,
            };
          }
        }

        const expectedAmount = Number(tx.amount);
        const effectiveNumericAmount =
          numericAmount === null && webhookCtx?.provider === 'LEGACY_MOCK'
            ? expectedAmount
            : numericAmount;
        const isAmountInvalid =
          (paymentStatus === 'SUCCESS' &&
            (effectiveNumericAmount === null ||
              !Number.isFinite(effectiveNumericAmount) ||
              effectiveNumericAmount !== expectedAmount)) ||
          (effectiveNumericAmount !== null &&
            (!Number.isFinite(effectiveNumericAmount) ||
              effectiveNumericAmount !== expectedAmount));

        if (isAmountInvalid) {
          await this.subscriptionRepository.recordPaymentReconciliationConflict(
            manager,
            tx.id,
            {
              detectedAt: new Date().toISOString(),
              reason: `AMOUNT_MISMATCH: expected=${expectedAmount}, actual=${String(rawAmount)}`,
              orderCode: tx.order_code,
              existingStatus: tx.status,
              incomingStatus: paymentStatus,
              existingProviderTxId: tx.provider_tx_id,
              incomingProviderTxId: providerTxId,
              expectedAmount,
              receivedAmount: effectiveNumericAmount,
              source: inboxSource,
            },
          );
          await this.subscriptionRepository.upsertInboxMessage(manager, {
            source: inboxSource,
            messageId: inboxMessageId,
            messageType: `PAYOS_${paymentStatus}`,
            payloadHash,
            payload: rawPayload,
            signatureVerified: true,
            status: 'FAILED',
            lastError: 'WEBHOOK_AMOUNT_MISMATCH',
          });
          return {
            kind: 'AMOUNT_MISMATCH',
            expectedAmount,
            actualAmount: effectiveNumericAmount,
          };
        }

        const currentStatus = tx.status.trim().toUpperCase();

        if (currentStatus === 'PAID' || currentStatus === 'PAID_PENDING_SYNC') {
          if (paymentStatus === 'SUCCESS') {
            const isConflictingTxId = Boolean(
              tx.provider_tx_id &&
              providerTxId &&
              tx.provider_tx_id !== providerTxId,
            );
            if (isConflictingTxId) {
              await this.subscriptionRepository.recordPaymentReconciliationConflict(
                manager,
                tx.id,
                {
                  detectedAt: new Date().toISOString(),
                  reason: `SECOND_SUCCESS_DIFFERENT_PROVIDER_TX_ID: existing=${tx.provider_tx_id}, incoming=${providerTxId}`,
                  orderCode: tx.order_code,
                  existingStatus: currentStatus,
                  incomingStatus: 'SUCCESS',
                  existingProviderTxId: tx.provider_tx_id,
                  incomingProviderTxId: providerTxId,
                  expectedAmount,
                  receivedAmount: numericAmount,
                  source: inboxSource,
                },
              );
              await this.subscriptionRepository.upsertInboxMessage(manager, {
                source: inboxSource,
                messageId: inboxMessageId,
                messageType: 'PAYOS_SUCCESS',
                payloadHash,
                payload: rawPayload,
                signatureVerified: true,
                status: 'IGNORED',
                lastError: 'SECOND_SUCCESS_DIFFERENT_PROVIDER_TX_ID',
              });
              return {
                kind: 'ALREADY_PAID',
                tx,
                reconciliationRequired: true,
              };
            }

            await this.subscriptionRepository.upsertInboxMessage(manager, {
              source: inboxSource,
              messageId: inboxMessageId,
              messageType: 'PAYOS_SUCCESS',
              payloadHash,
              payload: rawPayload,
              signatureVerified: true,
              status: 'PROCESSED',
            });
            return {
              kind: 'ALREADY_PAID',
              tx,
              reconciliationRequired: false,
            };
          }

          await this.subscriptionRepository.recordPaymentReconciliationConflict(
            manager,
            tx.id,
            {
              detectedAt: new Date().toISOString(),
              reason: `LATE_${paymentStatus}_CALLBACK_AFTER_${currentStatus}`,
              orderCode: tx.order_code,
              existingStatus: currentStatus,
              incomingStatus: paymentStatus,
              existingProviderTxId: tx.provider_tx_id,
              incomingProviderTxId: providerTxId,
              expectedAmount,
              receivedAmount: numericAmount,
              source: inboxSource,
            },
          );
          await this.subscriptionRepository.upsertInboxMessage(manager, {
            source: inboxSource,
            messageId: inboxMessageId,
            messageType: `PAYOS_${paymentStatus}`,
            payloadHash,
            payload: rawPayload,
            signatureVerified: true,
            status: 'IGNORED',
            lastError: `LATE_${paymentStatus}_CALLBACK_AFTER_${currentStatus}`,
          });
          return { kind: 'LATE_CALLBACK_IGNORED', tx };
        }

        if (
          paymentStatus === 'EXPIRED' ||
          paymentStatus === 'CANCELLED' ||
          paymentStatus === 'FAILED'
        ) {
          if (currentStatus === 'PENDING') {
            await this.subscriptionRepository.updatePaymentTerminalStatus(
              manager,
              tx.id,
              paymentStatus,
            );
            await this.subscriptionRepository.upsertInboxMessage(manager, {
              source: inboxSource,
              messageId: inboxMessageId,
              messageType: `PAYOS_${paymentStatus}`,
              payloadHash,
              payload: rawPayload,
              signatureVerified: true,
              status: 'PROCESSED',
            });
            return {
              kind: 'TERMINAL_RECORDED',
              tx,
              terminalStatus: paymentStatus,
            };
          }

          return {
            kind: 'IDEMPOTENT_TERMINAL',
            tx,
            terminalStatus: currentStatus,
            reconciliationRequired: currentStatus !== paymentStatus,
          };
        }

        if (paymentStatus === 'PENDING') {
          await this.subscriptionRepository.upsertInboxMessage(manager, {
            source: inboxSource,
            messageId: inboxMessageId,
            messageType: 'PAYOS_PENDING',
            payloadHash,
            payload: rawPayload,
            signatureVerified: true,
            status: 'IGNORED',
          });
          return { kind: 'PENDING_ACK', tx };
        }

        const lateFromTerminal = currentStatus !== 'PENDING';
        if (lateFromTerminal) {
          await this.subscriptionRepository.recordPaymentReconciliationConflict(
            manager,
            tx.id,
            {
              detectedAt: new Date().toISOString(),
              reason: `LATE_SUCCESS_AFTER_${currentStatus}_ACTIVATED`,
              orderCode: tx.order_code,
              existingStatus: currentStatus,
              incomingStatus: 'SUCCESS',
              existingProviderTxId: tx.provider_tx_id,
              incomingProviderTxId: providerTxId,
              expectedAmount,
              receivedAmount: expectedAmount,
              source: inboxSource,
            },
          );
        }

        return {
          kind: 'READY_TO_ACTIVATE',
          tx,
          reconciliationRequired: lateFromTerminal,
        };
      },
    );

    if (preCheck.kind === 'WEBHOOK_PING') {
      return {
        code: '00',
        desc: 'success',
        message: 'payOS webhook verified',
        success: true,
        status: 'WEBHOOK_PING_ACKNOWLEDGED',
        orderCode: '123',
        payosOrderCode: 123,
        providerTxId: null,
        idempotentReplay: false,
      };
    }

    if (preCheck.kind === 'NOT_FOUND') {
      throw new BadRequestException({
        errorCode: 'ORDER_CODE_NOT_FOUND',
        message: `Không tìm thấy giao dịch với mã đơn '${orderLookupLabel}'.`,
      });
    }

    if (preCheck.kind === 'MISSING_TX_ID') {
      throw new BadRequestException({
        errorCode: 'WEBHOOK_PROVIDER_TX_ID_REQUIRED',
        message:
          'Webhook payOS SUCCESS bắt buộc phải có data.reference hoặc data.paymentLinkId.',
      });
    }

    if (preCheck.kind === 'DUPLICATE_PROVIDER_TX_ID') {
      throw new ConflictException({
        errorCode: 'DUPLICATE_PROVIDER_TX_ID',
        message: `Mã giao dịch payOS '${providerTxId}' đã được sử dụng cho đơn hàng '${preCheck.claimedByOrderCode}'.`,
      });
    }

    if (preCheck.kind === 'AMOUNT_MISMATCH') {
      throw new BadRequestException({
        errorCode: 'WEBHOOK_AMOUNT_MISMATCH',
        message: `Số tiền thanh toán (${String(preCheck.actualAmount)}) không khớp với giá trị đơn hàng (${preCheck.expectedAmount} VND).`,
      });
    }

    if (preCheck.kind === 'IDEMPOTENT_INBOX') {
      const st = preCheck.tx.status.trim().toUpperCase();
      return {
        code: '02',
        desc: 'Already processed',
        message: 'Already processed',
        success: true,
        status:
          preCheck.inboxStatus === 'IGNORED' &&
          (st === 'PAID' || st === 'PAID_PENDING_SYNC') &&
          paymentStatus !== 'SUCCESS'
            ? 'IGNORED_LATE_CALLBACK'
            : 'ALREADY_PROCESSED_IDEMPOTENT',
        orderCode: preCheck.tx.order_code,
        payosOrderCode: numericPayosOrderCode,
        providerTxId: preCheck.tx.provider_tx_id ?? providerTxId,
        paymentStatus: st,
        subscriptionStatus: st,
        idempotentReplay: true,
        reconciliationRequired: preCheck.inboxStatus === 'IGNORED',
        outboxEventId: null,
      };
    }

    if (preCheck.kind === 'ALREADY_PAID') {
      const st = preCheck.tx.status.trim().toUpperCase();
      return {
        code: '02',
        desc: 'Already processed',
        message: 'Already processed',
        success: true,
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        orderCode: preCheck.tx.order_code,
        payosOrderCode: numericPayosOrderCode,
        providerTxId: preCheck.tx.provider_tx_id ?? providerTxId,
        paymentStatus: st,
        subscriptionStatus: st,
        idempotentReplay: true,
        reconciliationRequired: preCheck.reconciliationRequired,
        outboxEventId: null,
      };
    }

    if (preCheck.kind === 'LATE_CALLBACK_IGNORED') {
      const st = preCheck.tx.status.trim().toUpperCase();
      return {
        code: '02',
        desc: 'Late callback ignored',
        message: 'Late callback ignored; paid entitlement preserved',
        success: true,
        status: 'IGNORED_LATE_CALLBACK',
        orderCode: preCheck.tx.order_code,
        payosOrderCode: numericPayosOrderCode,
        providerTxId: preCheck.tx.provider_tx_id ?? providerTxId,
        paymentStatus: st,
        subscriptionStatus: st,
        idempotentReplay: true,
        reconciliationRequired: true,
        outboxEventId: null,
      };
    }

    if (preCheck.kind === 'TERMINAL_RECORDED') {
      return {
        code: '00',
        desc: 'Terminal status recorded',
        message: 'Terminal status recorded',
        success: true,
        status: 'TERMINAL_STATUS_RECORDED',
        orderCode: preCheck.tx.order_code,
        payosOrderCode: numericPayosOrderCode,
        providerTxId,
        paymentStatus: preCheck.terminalStatus,
        subscriptionStatus: preCheck.terminalStatus,
        idempotentReplay: false,
        reconciliationRequired: false,
        outboxEventId: null,
      };
    }

    if (preCheck.kind === 'IDEMPOTENT_TERMINAL') {
      return {
        code: '02',
        desc: 'Already processed',
        message: 'Already processed',
        success: true,
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        orderCode: preCheck.tx.order_code,
        payosOrderCode: numericPayosOrderCode,
        providerTxId: preCheck.tx.provider_tx_id ?? providerTxId,
        paymentStatus: preCheck.terminalStatus,
        subscriptionStatus: preCheck.terminalStatus,
        idempotentReplay: true,
        reconciliationRequired: preCheck.reconciliationRequired,
        outboxEventId: null,
      };
    }

    if (preCheck.kind === 'PENDING_ACK') {
      return {
        code: '00',
        desc: 'Pending status acknowledged',
        message: 'Pending status acknowledged',
        success: true,
        status: 'PENDING_ACKNOWLEDGED',
        orderCode: preCheck.tx.order_code,
        payosOrderCode: numericPayosOrderCode,
        providerTxId,
        paymentStatus: 'PENDING',
        subscriptionStatus: 'PENDING',
        idempotentReplay: false,
        reconciliationRequired: false,
        outboxEventId: null,
      };
    }

    const activation = await this.activateVerifiedPayment(preCheck.tx, {
      providerTxId,
      amountPaid: Number(preCheck.tx.amount),
      rawPayload,
      inboxSource,
      inboxMessageId,
      payloadHash,
    });

    if (activation.alreadyProcessed) {
      return {
        code: '02',
        desc: 'Already processed',
        message: 'Already processed',
        success: true,
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        orderCode: preCheck.tx.order_code,
        payosOrderCode: numericPayosOrderCode,
        providerTxId: preCheck.tx.provider_tx_id ?? providerTxId,
        paymentStatus: activation.paymentStatus,
        subscriptionStatus: activation.paymentStatus,
        idempotentReplay: true,
        reconciliationRequired: false,
        outboxEventId: activation.outboxEventId,
      };
    }

    return {
      code: '00',
      desc: 'success',
      message: 'Success',
      success: true,
      status: 'PROCESSED',
      orderCode: preCheck.tx.order_code,
      payosOrderCode: numericPayosOrderCode,
      userId: Number(preCheck.tx.user_id),
      providerTxId,
      paymentStatus: activation.paymentStatus,
      subscriptionStatus: activation.paymentStatus,
      expiresAt: activation.expiresAt.toISOString(),
      idempotentReplay: false,
      reconciliationRequired: preCheck.reconciliationRequired,
      outboxEventId: activation.outboxEventId,
    };
  }

  /**
   * Retry an toàn cho các đơn ở trạng thái `PAID_PENDING_SYNC` (khi `SVC-1` phục hồi sau sự cố).
   * Không bao giờ rollback tiền đã nhận hoặc thu hồi subscription.
   */
  async retryPendingTierSyncs(userId?: number): Promise<{
    retriedCount: number;
    syncedCount: number;
    stillPendingCount: number;
  }> {
    const manager = this.dataSource.manager;
    const outboxEvents =
      await this.subscriptionRepository.findOutboxEvents(manager);
    const pendingOutbox = outboxEvents.filter(
      (evt) =>
        evt.event_type === 'SVC1_SUBSCRIPTION_TIER_SYNC' &&
        (evt.status === 'FAILED' || evt.status === 'PENDING') &&
        (userId === undefined || Number(evt.payload.userId) === userId),
    );

    let retriedCount = 0;
    let syncedCount = 0;
    let stillPendingCount = 0;

    for (const evt of pendingOutbox) {
      const targetUserId = Number(evt.payload.userId);
      const tier = (evt.payload.tier as SubscriptionTier) ?? 'PLUS';
      const maxRecipientsQuota = Number(evt.payload.maxRecipientsQuota ?? 50);
      const paymentId = String(evt.payload.paymentId ?? '');
      const subscriptionId = Number(evt.payload.subscriptionId ?? 0);
      const dedupeKey =
        evt.dedupe_key ?? `svc1-tier-sync:${String(evt.payload.orderCode)}`;

      retriedCount += 1;
      const syncRes = await this.syncUserTierToSvc1(
        targetUserId,
        tier,
        maxRecipientsQuota,
      );
      if (syncRes.ok) {
        if (paymentId) {
          await this.subscriptionRepository.markPaymentAndSubscriptionSynced(
            manager,
            paymentId,
            subscriptionId > 0 ? subscriptionId : null,
          );
        }
        await this.subscriptionRepository.updateOutboxEventStatus(
          manager,
          dedupeKey,
          {
            status: 'PUBLISHED',
            lastError: null,
          },
        );
        syncedCount += 1;
      } else {
        await this.subscriptionRepository.updateOutboxEventStatus(
          manager,
          dedupeKey,
          {
            status: 'FAILED',
            lastError: syncRes.errorMessage,
          },
        );
        stillPendingCount += 1;
      }
    }

    return {
      retriedCount,
      syncedCount,
      stillPendingCount,
    };
  }

  /**
   * Đối soát chủ động lệnh thanh toán bị mất webhook (lost webhook reconciliation):
   * Truy vấn trực tiếp trạng thái từ provider (`TingeeClient.getTransactionStatus` / `providerAdapter.verifyOrderStatus`),
   * tuyệt đối không dựa vào `returnUrl` của FE.
   */
  async reconcileOrderWithProvider(
    orderIdOrCode: string,
  ): Promise<CheckoutOrderDetailResponseDto> {
    const trimmed = orderIdOrCode.trim();
    const tx = await this.subscriptionRepository.findPaymentByOrderIdOrCode(
      this.dataSource.manager,
      trimmed,
    );
    if (!tx) {
      throw new NotFoundException({
        errorCode: 'CHECKOUT_ORDER_NOT_FOUND',
        message: `Không tìm thấy lệnh thanh toán '${trimmed}' để đối soát.`,
      });
    }
    return this.getCheckoutOrder(Number(tx.user_id), trimmed, {
      reconcile: true,
    });
  }

  /**
   * Đối soát an toàn một giao dịch `PENDING` từ background job (`PAYMENT_RECONCILIATION` / `STUCK_PENDING`):
   * - Không bao giờ ghi đè giao dịch đã ở trạng thái `PAID` / `PAID_PENDING_SYNC` / terminal.
   * - Nếu provider báo `SUCCESS` nhưng thiếu `providerTxId` hoặc lệch `amountPaid` so với `amount`: ghi conflict đối soát, KHÔNG tự động kích hoạt gói.
   * - Nếu provider báo `UNAVAILABLE` (timeout / 5xx / mất kết nối): giữ nguyên `PENDING` để job lần sau kiểm tra lại, tuyệt đối không đánh dấu `EXPIRED`.
   * - Nếu đơn đã quá `expires_at` và `allowExpirePastDeadline === true`: chỉ chuyển sang `EXPIRED` khi provider xác thực đơn vẫn ở trạng thái `PENDING` (`verified === true`).
   */
  async reconcileSinglePendingPayment(
    orderIdOrCode: string,
    options?: {
      sourceJob?: string;
      allowExpirePastDeadline?: boolean;
      now?: Date;
    },
  ): Promise<{
    orderId: string;
    orderCode: string;
    userId: number;
    previousStatus: string;
    finalStatus: string;
    providerStatus: ProviderVerificationStatus;
    verified: boolean;
    outcome:
      | 'ACTIVATED_PAID'
      | 'MARKED_TERMINAL_FROM_PROVIDER'
      | 'EXPIRED_PAST_DEADLINE'
      | 'KEPT_PENDING_PROVIDER_UNAVAILABLE'
      | 'KEPT_PENDING_NOT_DUE_OR_UNCONFIRMED'
      | 'CONFLICT_RECORDED'
      | 'SKIPPED_ALREADY_TERMINAL_OR_PAID';
    subscriptionId: number | null;
    conflictReason: string | null;
  }> {
    const trimmed = orderIdOrCode.trim();
    const now = options?.now ?? new Date();
    const sourceJob = options?.sourceJob ?? 'PAYMENT_RECONCILIATION_JOB';
    const manager = this.dataSource.manager;

    const tx = await this.subscriptionRepository.findPaymentByOrderIdOrCode(
      manager,
      trimmed,
    );
    if (!tx) {
      throw new NotFoundException({
        errorCode: 'CHECKOUT_ORDER_NOT_FOUND',
        message: `Không tìm thấy lệnh thanh toán '${trimmed}' để đối soát.`,
      });
    }

    const previousStatus = tx.status.trim().toUpperCase();
    const existingSubId =
      tx.subscription_id !== null && tx.subscription_id !== undefined
        ? Number(tx.subscription_id)
        : null;

    if (previousStatus !== 'PENDING') {
      return {
        orderId: tx.id,
        orderCode: tx.order_code,
        userId: Number(tx.user_id),
        previousStatus,
        finalStatus: previousStatus,
        providerStatus:
          previousStatus === 'PAID' || previousStatus === 'PAID_PENDING_SYNC'
            ? 'SUCCESS'
            : previousStatus === 'FAILED'
              ? 'FAILED'
              : 'EXPIRED',
        verified: true,
        outcome: 'SKIPPED_ALREADY_TERMINAL_OR_PAID',
        subscriptionId: existingSubId,
        conflictReason: null,
      };
    }

    const provider = normalizeStoredPaymentProvider(tx.provider);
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
    const rawPayosCode =
      tx.payos_order_code ??
      rawPaymentData.payosOrderCode ??
      rawLink?.payosOrderCode;
    const payosOrderCode =
      rawPayosCode !== null &&
      rawPayosCode !== undefined &&
      Number.isSafeInteger(Number(rawPayosCode)) &&
      Number(rawPayosCode) > 0
        ? Number(rawPayosCode)
        : null;

    const expectedAmount = Number(tx.amount);
    const verifyRes = await this.providerAdapter.verifyOrderStatus({
      orderCode: tx.order_code,
      payosOrderCode,
      provider,
      expectedAmount,
      providerOrderRef,
    });

    if (verifyRes.status === 'UNAVAILABLE') {
      return {
        orderId: tx.id,
        orderCode: tx.order_code,
        userId: Number(tx.user_id),
        previousStatus,
        finalStatus: previousStatus,
        providerStatus: 'UNAVAILABLE',
        verified: false,
        outcome: 'KEPT_PENDING_PROVIDER_UNAVAILABLE',
        subscriptionId: existingSubId,
        conflictReason: null,
      };
    }

    if (verifyRes.status === 'SUCCESS') {
      const hasValidTxId =
        typeof verifyRes.providerTxId === 'string' &&
        verifyRes.providerTxId.trim().length > 0;
      const hasExactAmount =
        verifyRes.amountPaid !== null &&
        Number.isFinite(verifyRes.amountPaid) &&
        verifyRes.amountPaid === expectedAmount;

      if (!verifyRes.verified || !hasValidTxId || !hasExactAmount) {
        const conflictReason = `RECONCILIATION_SUCCESS_VALIDATION_FAILED: verified=${String(verifyRes.verified)}, expectedAmount=${expectedAmount}, actualAmount=${String(verifyRes.amountPaid)}, providerTxId=${String(verifyRes.providerTxId)}`;
        await this.subscriptionRepository.recordPaymentReconciliationConflict(
          manager,
          tx.id,
          {
            detectedAt: now.toISOString(),
            reason: conflictReason,
            orderCode: tx.order_code,
            existingStatus: tx.status,
            incomingStatus: 'SUCCESS',
            existingProviderTxId: tx.provider_tx_id,
            incomingProviderTxId: verifyRes.providerTxId,
            expectedAmount,
            receivedAmount: verifyRes.amountPaid,
            source: sourceJob,
          },
        );
        return {
          orderId: tx.id,
          orderCode: tx.order_code,
          userId: Number(tx.user_id),
          previousStatus,
          finalStatus: 'PENDING',
          providerStatus: 'SUCCESS',
          verified: verifyRes.verified,
          outcome: 'CONFLICT_RECORDED',
          subscriptionId: existingSubId,
          conflictReason,
        };
      }

      const activation = await this.activateVerifiedPayment(tx, {
        providerTxId: verifyRes.providerTxId,
        amountPaid: verifyRes.amountPaid!,
        rawPayload: verifyRes.rawResponse ?? {
          reconciledVia: sourceJob,
          providerTxId: verifyRes.providerTxId,
          amountPaid: verifyRes.amountPaid,
          paidAt: verifyRes.paidAt,
        },
        inboxSource: sourceJob,
        inboxMessageId: `reconcile:${tx.order_code}:${verifyRes.providerTxId}`,
      });

      return {
        orderId: tx.id,
        orderCode: tx.order_code,
        userId: Number(tx.user_id),
        previousStatus,
        finalStatus: activation.paymentStatus,
        providerStatus: 'SUCCESS',
        verified: true,
        outcome: activation.alreadyProcessed
          ? 'SKIPPED_ALREADY_TERMINAL_OR_PAID'
          : 'ACTIVATED_PAID',
        subscriptionId: activation.subscriptionId,
        conflictReason: null,
      };
    }

    if (
      verifyRes.verified &&
      (verifyRes.status === 'FAILED' || verifyRes.status === 'EXPIRED')
    ) {
      await this.subscriptionRepository.updatePaymentTerminalStatus(
        manager,
        tx.id,
        verifyRes.status,
      );
      const reloaded =
        await this.subscriptionRepository.findPaymentByOrderIdOrCode(
          manager,
          tx.id,
        );
      const reloadedStatus = reloaded
        ? reloaded.status.trim().toUpperCase()
        : verifyRes.status;
      if (reloadedStatus === 'PAID' || reloadedStatus === 'PAID_PENDING_SYNC') {
        return {
          orderId: tx.id,
          orderCode: tx.order_code,
          userId: Number(tx.user_id),
          previousStatus,
          finalStatus: reloadedStatus,
          providerStatus: verifyRes.status,
          verified: true,
          outcome: 'SKIPPED_ALREADY_TERMINAL_OR_PAID',
          subscriptionId:
            reloaded?.subscription_id !== null &&
            reloaded?.subscription_id !== undefined
              ? Number(reloaded.subscription_id)
              : existingSubId,
          conflictReason: null,
        };
      }
      return {
        orderId: tx.id,
        orderCode: tx.order_code,
        userId: Number(tx.user_id),
        previousStatus,
        finalStatus: reloadedStatus,
        providerStatus: verifyRes.status,
        verified: true,
        outcome: 'MARKED_TERMINAL_FROM_PROVIDER',
        subscriptionId: existingSubId,
        conflictReason: null,
      };
    }

    const isPastDeadline =
      tx.expires_at !== null &&
      tx.expires_at !== undefined &&
      new Date(tx.expires_at).getTime() <= now.getTime();

    if (
      options?.allowExpirePastDeadline === true &&
      isPastDeadline &&
      verifyRes.status === 'PENDING' &&
      verifyRes.verified === true
    ) {
      await this.subscriptionRepository.updatePaymentTerminalStatus(
        manager,
        tx.id,
        'EXPIRED',
      );
      const reloaded =
        await this.subscriptionRepository.findPaymentByOrderIdOrCode(
          manager,
          tx.id,
        );
      const reloadedStatus = reloaded
        ? reloaded.status.trim().toUpperCase()
        : 'EXPIRED';
      if (reloadedStatus === 'PAID' || reloadedStatus === 'PAID_PENDING_SYNC') {
        return {
          orderId: tx.id,
          orderCode: tx.order_code,
          userId: Number(tx.user_id),
          previousStatus,
          finalStatus: reloadedStatus,
          providerStatus: 'PENDING',
          verified: true,
          outcome: 'SKIPPED_ALREADY_TERMINAL_OR_PAID',
          subscriptionId:
            reloaded?.subscription_id !== null &&
            reloaded?.subscription_id !== undefined
              ? Number(reloaded.subscription_id)
              : existingSubId,
          conflictReason: null,
        };
      }
      return {
        orderId: tx.id,
        orderCode: tx.order_code,
        userId: Number(tx.user_id),
        previousStatus,
        finalStatus: reloadedStatus,
        providerStatus: 'PENDING',
        verified: true,
        outcome: 'EXPIRED_PAST_DEADLINE',
        subscriptionId: existingSubId,
        conflictReason: null,
      };
    }

    return {
      orderId: tx.id,
      orderCode: tx.order_code,
      userId: Number(tx.user_id),
      previousStatus,
      finalStatus: 'PENDING',
      providerStatus: verifyRes.status,
      verified: verifyRes.verified,
      outcome: 'KEPT_PENDING_NOT_DUE_OR_UNCONFIRMED',
      subscriptionId: existingSubId,
      conflictReason: null,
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

  private assertValidPositiveUserId(userId: number): void {
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_USER_ID',
        message: 'userId bắt buộc là số nguyên dương.',
      });
    }
  }

  private resolveLifecycleNow(nowIso?: string): Date {
    const appCfg = this.configService?.get('app', { infer: true });
    const isProduction =
      appCfg?.isProduction ?? process.env.NODE_ENV === 'production';
    if (
      !isProduction &&
      typeof nowIso === 'string' &&
      nowIso.trim().length > 0
    ) {
      const parsed = new Date(nowIso.trim());
      if (!Number.isNaN(parsed.getTime())) {
        return parsed;
      }
    }
    return new Date();
  }

  private buildFrontendRenewalUrl(planCode: string): string {
    const frontendBase = (
      process.env.FRONTEND_DOMAIN?.trim() || 'http://localhost:3000'
    ).replace(/\/+$/, '');
    return `${frontendBase}/thanh-toan?planCode=${encodeURIComponent(planCode)}&renew=1`;
  }

  /**
   * Gửi email nhắc gia hạn trước khi gói trả phí hết hạn (mặc định 3 ngày).
   * - Idempotent theo đúng cặp `(subscriptionId, expiresAt)` thông qua `renewal_reminder_for_expires_at` và `renewal_metadata`.
   * - Người dùng chủ động quét mã QR payOS để gia hạn (không còn tự động trích nợ Direct Debit).
   */
  async runSubscriptionRenewalReminderCycle(
    dto: TriggerSubscriptionLifecycleDto = {},
  ): Promise<SubscriptionRenewalReminderCycleResponseDto> {
    const now = this.resolveLifecycleNow(dto.nowIso);
    const defaultDays = Number(
      process.env.BILLING_RENEWAL_REMINDER_DAYS_BEFORE ??
        DEFAULT_RENEWAL_REMINDER_DAYS_BEFORE,
    );
    const reminderDaysBefore = Math.min(
      30,
      Math.max(
        1,
        Math.trunc(
          dto.reminderDaysBefore ??
            (Number.isFinite(defaultDays) && defaultDays >= 1
              ? defaultDays
              : DEFAULT_RENEWAL_REMINDER_DAYS_BEFORE),
        ),
      ),
    );
    const limit = Math.min(500, Math.max(1, Math.trunc(dto.limit ?? 100)));
    const windowEnd = new Date(now.getTime() + reminderDaysBefore * 86_400_000);

    const candidates =
      await this.subscriptionRepository.findActivePaidSubscriptionsExpiringWithinWindow(
        this.dataSource.manager,
        {
          now,
          windowEnd,
          userId: dto.userId ?? null,
          subscriptionId: dto.subscriptionId ?? null,
          limit,
        },
      );

    const items: SubscriptionRenewalReminderItemDto[] = [];
    let sentCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    const userServiceUrl = getServiceUrl('user-service').replace(/\/+$/, '');

    for (const row of candidates) {
      const subscriptionId = Number(row.id);
      const userId = Number(row.user_id);
      const planCode = String(row.plan_code).trim().toUpperCase();
      const planName = String(row.plan_name ?? planCode).trim();
      const expiresDate = row.expires_at
        ? new Date(row.expires_at)
        : new Date(now.getTime() + 86_400_000);
      const expiresAtIso = expiresDate.toISOString();
      const daysRemaining = Math.max(
        1,
        Math.ceil((expiresDate.getTime() - now.getTime()) / 86_400_000),
      );

      const meta =
        row.renewal_metadata && typeof row.renewal_metadata === 'object'
          ? { ...row.renewal_metadata }
          : {};
      const sentForExpiresAtIso =
        toIsoOrNull(row.renewal_reminder_for_expires_at ?? null) ??
        (typeof meta.renewalReminderForExpiresAt === 'string'
          ? toIsoOrNull(meta.renewalReminderForExpiresAt)
          : null);

      if (sentForExpiresAtIso === expiresAtIso) {
        skippedCount += 1;
        items.push({
          subscriptionId,
          userId,
          planCode,
          expiresAt: expiresAtIso,
          daysRemaining,
          outcome: 'SKIPPED_ALREADY_SENT',
          reason: 'REMINDER_ALREADY_SENT_FOR_CURRENT_CYCLE',
        });
        continue;
      }

      try {
        const res = await this.resilientHttp.request<{
          sent?: boolean;
          reason?: string;
          emailMasked?: string;
        }>({
          serviceName: 'user-service',
          url: `${userServiceUrl}/api/v1/internal/users/${userId}/subscription-renewal-reminder`,
          method: 'POST',
          body: {
            planCode,
            planName,
            expiresAt: expiresAtIso,
            daysRemaining,
            renewUrl: this.buildFrontendRenewalUrl(planCode),
          },
          timeoutMs: 5000,
          maxRetries: 1,
        });

        const sent = res.data?.sent === true;
        if (!sent) {
          const reason =
            typeof res.data?.reason === 'string' &&
            res.data.reason.trim().length > 0
              ? res.data.reason.trim()
              : 'REMINDER_EMAIL_NOT_SENT';
          if (reason === 'USER_EMAIL_NOT_FOUND') {
            skippedCount += 1;
            items.push({
              subscriptionId,
              userId,
              planCode,
              expiresAt: expiresAtIso,
              daysRemaining,
              outcome: 'SKIPPED_NO_EMAIL',
              reason,
            });
          } else {
            failedCount += 1;
            items.push({
              subscriptionId,
              userId,
              planCode,
              expiresAt: expiresAtIso,
              daysRemaining,
              outcome: 'FAILED',
              reason,
            });
          }
          continue;
        }

        const updatedMeta: Record<string, unknown> = {
          ...meta,
          renewalMode: 'MANUAL_QR_EMAIL_REMINDER',
          renewalReminderSentAt: now.toISOString(),
          renewalReminderForExpiresAt: expiresAtIso,
          renewalReminderDaysRemaining: daysRemaining,
          renewalReminderEmailMasked: res.data?.emailMasked ?? null,
        };

        await this.inTransaction(async (manager) => {
          await this.subscriptionRepository.markSubscriptionRenewalReminderSent(
            manager,
            {
              subscriptionId,
              expiresAt: expiresDate,
              sentAt: now,
              renewalMetadata: updatedMeta,
            },
          );
          await this.subscriptionRepository.insertBillingAuditLog(manager, {
            actorType: 'SYSTEM',
            actorId: 'SYSTEM:SUBSCRIPTION_RENEWAL_REMINDER',
            action: 'SUBSCRIPTION_RENEWAL_REMINDER_SENT',
            entityType: 'USER_SUBSCRIPTION',
            entityId: String(subscriptionId),
            beforeData: null,
            afterData: {
              userId,
              planCode,
              expiresAt: expiresAtIso,
              daysRemaining,
              emailMasked: res.data?.emailMasked ?? null,
            },
            metadata: {
              reminderDaysBefore,
              expiresAt: expiresAtIso,
            },
            now,
          });
        });

        sentCount += 1;
        items.push({
          subscriptionId,
          userId,
          planCode,
          expiresAt: expiresAtIso,
          daysRemaining,
          outcome: 'SENT',
          reason: null,
        });
      } catch (error: unknown) {
        const message =
          error instanceof Error
            ? error.message
            : 'Failed to send reminder email';
        this.logger.warn(
          `Không thể gửi email nhắc gia hạn cho userId=${userId}, subscriptionId=${subscriptionId}: ${message}`,
        );
        failedCount += 1;
        items.push({
          subscriptionId,
          userId,
          planCode,
          expiresAt: expiresAtIso,
          daysRemaining,
          outcome: 'FAILED',
          reason: message,
        });
      }
    }

    return {
      executedAt: now.toISOString(),
      reminderDaysBefore,
      scannedCount: candidates.length,
      sentCount,
      skippedCount,
      failedCount,
      items,
    };
  }

  /**
   * Tự động chuyển người dùng về gói `FREE` khi gói trả phí đã quá hạn `expires_at <= now` mà chưa gia hạn.
   * - Đánh dấu `user_subscription.status = 'EXPIRED'` an toàn có điều kiện (idempotent).
   * - Đồng bộ hạ tier `FREE` và hạn mức mặc định của gói `FREE` sang `user-service` (SVC-1),
   *   kèm ghi nhận bền vững vào `outbox_event` để worker tự thử lại nếu SVC-1 tạm ngưng.
   */
  async runSubscriptionExpiryDowngradeCycle(
    dto: TriggerSubscriptionLifecycleDto = {},
  ): Promise<SubscriptionExpiryDowngradeCycleResponseDto> {
    const now = this.resolveLifecycleNow(dto.nowIso);
    const limit = Math.min(500, Math.max(1, Math.trunc(dto.limit ?? 100)));

    const [candidates, freePlan] = await Promise.all([
      this.subscriptionRepository.findExpiredActivePaidSubscriptions(
        this.dataSource.manager,
        {
          now,
          userId: dto.userId ?? null,
          subscriptionId: dto.subscriptionId ?? null,
          limit,
        },
      ),
      this.subscriptionRepository.findFreePlanOrDefault(
        this.dataSource.manager,
      ),
    ]);

    const items: SubscriptionExpiryDowngradeItemDto[] = [];
    let downgradedCount = 0;
    let pendingSyncCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    for (const row of candidates) {
      const subscriptionId = Number(row.id);
      const userId = Number(row.user_id);
      const previousPlanCode = String(row.plan_code).trim().toUpperCase();
      const expiredAtIso = toIsoOrNull(row.expires_at) ?? now.toISOString();

      try {
        const userSubs =
          await this.subscriptionRepository.findUserSubscriptions(
            this.dataSource.manager,
            userId,
          );
        const hasAnotherActivePaidSub = userSubs.some(
          (sub) =>
            Number(sub.id) !== subscriptionId &&
            isSubscriptionRowCurrentlyActive(sub, now),
        );

        const existingMeta =
          row.renewal_metadata && typeof row.renewal_metadata === 'object'
            ? { ...row.renewal_metadata }
            : {};

        const updatedMeta: Record<string, unknown> = {
          ...existingMeta,
          expiredProcessedAt: now.toISOString(),
          expiredDowngradedToFree: !hasAnotherActivePaidSub,
          previousPlanCode,
        };

        const outboxDedupeKey = `svc1-tier-downgrade:${subscriptionId}:${expiredAtIso}`;
        let markedExpired = false;
        await this.inTransaction(async (manager) => {
          markedExpired =
            await this.subscriptionRepository.markSubscriptionExpiredAndDowngraded(
              manager,
              {
                subscriptionId,
                now,
                renewalMetadata: updatedMeta,
              },
            );
          if (!markedExpired || hasAnotherActivePaidSub) {
            return;
          }

          await this.subscriptionRepository.insertOutboxEvent(manager, {
            aggregateType: 'USER_SUBSCRIPTION',
            aggregateId: String(subscriptionId),
            eventType: 'SVC1_SUBSCRIPTION_TIER_SYNC',
            destination: 'user-service',
            dedupeKey: outboxDedupeKey,
            status: 'PENDING',
            lastError: null,
            publishedAt: null,
            createdAt: now,
            payload: {
              subscriptionId,
              userId,
              tier: 'FREE',
              maxRecipientsQuota: freePlan.features.maxRecipients,
              previousPlanCode,
              expiredAt: expiredAtIso,
              source: 'SUBSCRIPTION_EXPIRY_DOWNGRADE',
            },
          });

          await this.subscriptionRepository.insertBillingAuditLog(manager, {
            actorType: 'SYSTEM',
            actorId: 'SYSTEM:SUBSCRIPTION_EXPIRY_DOWNGRADE',
            action: 'SUBSCRIPTION_EXPIRED_DOWNGRADED_TO_FREE',
            entityType: 'USER_SUBSCRIPTION',
            entityId: String(subscriptionId),
            beforeData: {
              userId,
              planCode: previousPlanCode,
              status: String(row.status),
              expiresAt: expiredAtIso,
            },
            afterData: {
              userId,
              tier: 'FREE',
              maxRecipientsQuota: freePlan.features.maxRecipients,
              status: 'EXPIRED',
              tierSyncStatus: 'PENDING_SYNC',
            },
            metadata: {
              previousPlanCode,
              expiredAt: expiredAtIso,
              outboxDedupeKey,
            },
            now,
          });
        });

        if (!markedExpired) {
          skippedCount += 1;
          items.push({
            subscriptionId,
            userId,
            previousPlanCode,
            newTier: 'FREE',
            expiredAt: expiredAtIso,
            outcome: 'SKIPPED_NOT_EXPIRED',
            tierSyncStatus: 'NOT_APPLICABLE',
            reason: 'SUBSCRIPTION_ALREADY_PROCESSED_OR_EXTENDED',
          });
          continue;
        }

        if (hasAnotherActivePaidSub) {
          downgradedCount += 1;
          items.push({
            subscriptionId,
            userId,
            previousPlanCode,
            newTier: 'FREE',
            expiredAt: expiredAtIso,
            outcome: 'DOWNGRADED_TO_FREE',
            tierSyncStatus: 'NOT_APPLICABLE',
            reason: 'ANOTHER_ACTIVE_PAID_SUBSCRIPTION_PRESENT',
          });
          continue;
        }

        const syncRes = await this.syncUserTierToSvc1(
          userId,
          'FREE',
          freePlan.features.maxRecipients,
        );
        const tierSyncStatus: 'SYNCED' | 'PENDING_SYNC' = syncRes.ok
          ? 'SYNCED'
          : 'PENDING_SYNC';

        await this.subscriptionRepository.updateOutboxEventStatus(
          this.dataSource.manager,
          outboxDedupeKey,
          {
            status: syncRes.ok ? 'PUBLISHED' : 'FAILED',
            lastError: syncRes.ok ? null : syncRes.errorMessage,
            publishedAt: syncRes.ok ? now : null,
            updatedAt: now,
          },
        );

        downgradedCount += 1;
        if (!syncRes.ok) {
          pendingSyncCount += 1;
        }
        items.push({
          subscriptionId,
          userId,
          previousPlanCode,
          newTier: 'FREE',
          expiredAt: expiredAtIso,
          outcome: 'DOWNGRADED_TO_FREE',
          tierSyncStatus,
          reason: syncRes.ok ? null : (syncRes.errorMessage ?? null),
        });
      } catch (error: unknown) {
        const message =
          error instanceof Error
            ? error.message
            : 'Failed to downgrade expired subscription';
        this.logger.error(
          `Lỗi hạ gói hết hạn cho userId=${userId}, subscriptionId=${subscriptionId}: ${message}`,
        );
        failedCount += 1;
        items.push({
          subscriptionId,
          userId,
          previousPlanCode,
          newTier: 'FREE',
          expiredAt: expiredAtIso,
          outcome: 'FAILED',
          tierSyncStatus: 'NOT_APPLICABLE',
          reason: message,
        });
      }
    }

    return {
      executedAt: now.toISOString(),
      scannedCount: candidates.length,
      downgradedCount,
      pendingSyncCount,
      skippedCount,
      failedCount,
      items,
    };
  }

  /**
   * Chạy trọn chu trình vòng đời gói dịch vụ:
   * 1) Hạ gói đã hết hạn về `FREE`.
   * 2) Gửi email nhắc gia hạn cho các gói sắp hết hạn trong 3 ngày tới.
   */
  async runSubscriptionLifecycleCycle(
    dto: TriggerSubscriptionLifecycleDto = {},
  ): Promise<SubscriptionLifecycleCycleResponseDto> {
    const now = this.resolveLifecycleNow(dto.nowIso);
    const expirations = await this.runSubscriptionExpiryDowngradeCycle(dto);
    const reminders = await this.runSubscriptionRenewalReminderCycle(dto);
    return {
      executedAt: now.toISOString(),
      reminders,
      expirations,
    };
  }

  /**
   * `POST /api/v1/subscriptions/trial`
   * Kích hoạt gói dùng thử theo cấu hình chính sách:
   * - Fail-closed (`403 TRIAL_POLICY_NOT_ENABLED`) nếu `BILLING_TRIAL_ENABLED !== 'true'`.
   * - Mỗi user chỉ được dùng thử tối đa 1 lần và không được có gói trả phí đang active hoặc lịch sử trả phí (`403 TRIAL_NOT_ELIGIBLE`).
   * - Mặc định `auto_renew = false`, `next_billing_at = null` (không tự động thu phí khi hết hạn trial nếu không có consent tường minh + mandate ACTIVE).
   * - Đồng bộ hạn mức sang `SVC-1` qua `ResilientHttpService` + `outbox_event`.
   */
  async startTrial(
    userId: number,
    dto: StartSubscriptionTrialDto = {},
    idempotencyKeyHeader?: string,
  ): Promise<SubscriptionTrialResponseDto> {
    this.assertValidPositiveUserId(userId);

    const trialEnabled =
      process.env.BILLING_TRIAL_ENABLED?.trim().toLowerCase() === 'true';
    if (!trialEnabled) {
      throw new ForbiddenException({
        statusCode: 403,
        errorCode: 'TRIAL_POLICY_NOT_ENABLED',
        message:
          'Chính sách gói dùng thử (trial) hiện không được kích hoạt trên hệ thống.',
      });
    }

    const rawDurationDays = Number(
      process.env.BILLING_TRIAL_DURATION_DAYS ?? 7,
    );
    const trialDays =
      Number.isFinite(rawDurationDays) && rawDurationDays >= 1
        ? Math.min(90, Math.trunc(rawDurationDays))
        : 7;

    const explicitTrialEnv = process.env.BILLING_TRIAL_PLAN_CODE?.trim();
    const configuredPlansRaw = explicitTrialEnv || 'PRO_MONTHLY,PLUS_MONTHLY';
    const allowedPlanCodes = configuredPlansRaw
      .split(',')
      .map((c) => c.trim().toUpperCase())
      .filter((c) => c.length > 0 && c !== 'FREE');
    const explicitDtoPlanCode = dto.planCode?.trim()
      ? dto.planCode.trim().toUpperCase()
      : null;
    const targetPlanCode = (
      explicitDtoPlanCode ||
      allowedPlanCodes[0] ||
      'PRO_MONTHLY'
    ).toUpperCase();

    if (
      allowedPlanCodes.length > 0 &&
      !allowedPlanCodes.includes(targetPlanCode)
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        errorCode: 'TRIAL_NOT_ELIGIBLE',
        reasonCode: 'PLAN_NOT_ELIGIBLE_FOR_TRIAL',
        message: `Gói '${targetPlanCode}' không nằm trong danh sách được phép dùng thử theo chính sách hiện hành.`,
      });
    }

    const idempotencyKey =
      (dto.idempotencyKey ?? idempotencyKeyHeader ?? '').trim() || null;

    const now = new Date();
    const preflight = await this.inTransaction(
      async (
        manager,
      ): Promise<
        | { kind: 'REPLAY'; response: SubscriptionTrialResponseDto }
        | { kind: 'PROCEED'; plan: SubscriptionPlanCatalogItem }
      > => {
        let plan = await this.subscriptionRepository.findActivePlanByCode(
          manager,
          targetPlanCode,
        );
        if (!plan && !explicitDtoPlanCode && !explicitTrialEnv) {
          plan = await this.subscriptionRepository.findActivePlanByCode(
            manager,
            'PLUS_MONTHLY',
          );
        }
        if (!plan || plan.code.toUpperCase() === 'FREE') {
          throw new BadRequestException({
            statusCode: 400,
            errorCode: 'INVALID_SUBSCRIPTION_PLAN',
            message: `Gói '${targetPlanCode}' không tồn tại hoặc không hỗ trợ kích hoạt dùng thử.`,
          });
        }

        const userSubs =
          await this.subscriptionRepository.findUserSubscriptions(
            manager,
            userId,
          );

        if (idempotencyKey) {
          const replayRow = userSubs.find((row) => {
            const meta =
              row.renewal_metadata && typeof row.renewal_metadata === 'object'
                ? row.renewal_metadata
                : null;
            return (
              meta?.isTrial === true &&
              meta?.trialIdempotencyKey === idempotencyKey
            );
          });
          if (replayRow) {
            const replayMeta =
              replayRow.renewal_metadata &&
              typeof replayRow.renewal_metadata === 'object'
                ? replayRow.renewal_metadata
                : {};
            const replayTier = mapPlanCodeToTier(replayRow.plan_code);
            const replayFeatures = mapPlanFeaturesToCamelCase(
              replayRow.plan_features,
              replayTier,
            );
            return {
              kind: 'REPLAY',
              response: {
                userId,
                subscriptionId: Number(replayRow.id),
                planCode: replayRow.plan_code.trim().toUpperCase(),
                tier: replayTier,
                status:
                  String(replayRow.status).toUpperCase() === 'PAID_PENDING_SYNC'
                    ? 'PAID_PENDING_SYNC'
                    : 'ACTIVE',
                isTrial: true,
                trialDays:
                  typeof replayMeta.trialDays === 'number'
                    ? Number(replayMeta.trialDays)
                    : trialDays,
                startedAt:
                  toIsoOrNull(replayRow.started_at) ?? now.toISOString(),
                expiresAt:
                  toIsoOrNull(replayRow.expires_at) ?? now.toISOString(),
                autoRenew: false,
                nextBillingAt: null,
                paymentMethod: 'NONE',
                entitlement: replayFeatures,
                tierSyncStatus:
                  replayMeta.syncStatus === 'PENDING_SYNC'
                    ? 'PENDING_SYNC'
                    : 'SYNCED',
                idempotentReplay: true,
              },
            };
          }
        }

        const hasUsedTrial = userSubs.some((row) => {
          const meta =
            row.renewal_metadata && typeof row.renewal_metadata === 'object'
              ? row.renewal_metadata
              : null;
          return meta?.isTrial === true;
        });
        if (hasUsedTrial) {
          throw new ForbiddenException({
            statusCode: 403,
            errorCode: 'TRIAL_NOT_ELIGIBLE',
            reasonCode: 'ALREADY_USED_TRIAL',
            message:
              'Tài khoản này đã sử dụng quyền dùng thử miễn phí trước đó (mỗi tài khoản chỉ được dùng thử 1 lần).',
          });
        }

        const activeSub = userSubs.find((row) =>
          isSubscriptionRowCurrentlyActive(row, now),
        );
        if (activeSub) {
          throw new ForbiddenException({
            statusCode: 403,
            errorCode: 'TRIAL_NOT_ELIGIBLE',
            reasonCode: 'ACTIVE_SUBSCRIPTION_EXISTS',
            message:
              'Tài khoản đang có gói dịch vụ còn hiệu lực, không đủ điều kiện đăng ký dùng thử.',
          });
        }

        const hasHistoricalPaidSub = userSubs.some(
          (row) => row.plan_code.trim().toUpperCase() !== 'FREE',
        );
        const userPayments =
          await this.subscriptionRepository.findUserPaymentTransactions(
            manager,
            userId,
          );
        const hasPaidTransaction = userPayments.some((pt) => {
          const st = String(pt.status).toUpperCase();
          return st === 'PAID' || st === 'PAID_PENDING_SYNC';
        });

        if (hasHistoricalPaidSub || hasPaidTransaction) {
          throw new ForbiddenException({
            statusCode: 403,
            errorCode: 'TRIAL_NOT_ELIGIBLE',
            reasonCode: 'HISTORICAL_PAID_SUBSCRIPTION_EXISTS',
            message:
              'Tài khoản đã từng sử dụng gói trả phí nên không thuộc đối tượng dùng thử miễn phí.',
          });
        }

        return { kind: 'PROCEED', plan };
      },
    );

    if (preflight.kind === 'REPLAY') {
      return preflight.response;
    }

    const { plan } = preflight;
    const expiresAt = new Date(now.getTime() + trialDays * 86_400_000);

    const syncRes = await this.syncUserTierToSvc1(
      userId,
      plan.tier,
      plan.features.maxRecipients,
    );
    const subStatus: 'ACTIVE' | 'PAID_PENDING_SYNC' = syncRes.ok
      ? 'ACTIVE'
      : 'PAID_PENDING_SYNC';
    const tierSyncStatus: TierSyncStatus = syncRes.ok
      ? 'SYNCED'
      : 'PENDING_SYNC';

    const entitlementSnapshot = buildPlanEntitlementSnapshot(
      plan,
      now,
      plan.version ?? 1,
    );
    const renewalMetadata: Record<string, unknown> = {
      isTrial: true,
      trialDays,
      trialStartedAt: now.toISOString(),
      trialExpiresAt: expiresAt.toISOString(),
      trialIdempotencyKey: idempotencyKey,
      renewalMode: 'MANUAL_QR_EMAIL_REMINDER',
      priceSnapshot: plan.price,
      syncStatus: tierSyncStatus,
      entitlementSnapshot,
    };

    let subscriptionId = 0;
    const dedupeKey = `svc1-tier-sync:trial:${userId}:${plan.code}:${now.toISOString().slice(0, 10)}`;

    await this.inTransaction(async (manager) => {
      subscriptionId =
        await this.subscriptionRepository.insertTrialSubscription(manager, {
          userId,
          planId: plan.id,
          status: subStatus,
          startedAt: now,
          expiresAt,
          autoRenew: false,
          nextBillingAt: null,
          preferredProvider: 'PAYOS',
          renewalMetadata,
        });

      await this.subscriptionRepository.insertOutboxEvent(manager, {
        aggregateType: 'USER_SUBSCRIPTION',
        aggregateId: String(subscriptionId),
        eventType: 'SVC1_SUBSCRIPTION_TIER_SYNC',
        destination: 'user-service',
        dedupeKey,
        status: syncRes.ok ? 'PUBLISHED' : 'FAILED',
        lastError: syncRes.ok ? null : syncRes.errorMessage,
        publishedAt: syncRes.ok ? now : null,
        createdAt: now,
        payload: {
          subscriptionId,
          userId,
          tier: plan.tier,
          maxRecipientsQuota: plan.features.maxRecipients,
          isTrial: true,
          trialDays,
          source: 'TRIAL_ACTIVATION',
        },
      });
    });

    return {
      userId,
      subscriptionId,
      planCode: plan.code,
      tier: plan.tier,
      status: subStatus,
      isTrial: true,
      trialDays,
      startedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      autoRenew: false,
      nextBillingAt: null,
      paymentMethod: 'NONE',
      entitlement: plan.features,
      tierSyncStatus,
      idempotentReplay: false,
    };
  }

  /**
   * `POST /api/v1/subscriptions/change-plan`
   * Báo giá (`QUOTE`) hoặc áp dụng/lên lịch (`APPLY`) nâng/hạ gói dịch vụ:
   * - Kiểm tra `targetPlanCode` tồn tại trong catalog (`400 INVALID_SUBSCRIPTION_PLAN`).
   * - Kiểm tra chủ sở hữu đang có gói trả phí active (`404 ACTIVE_SUBSCRIPTION_NOT_FOUND`).
   * - Nếu trùng gói đang active -> `409 PLAN_ALREADY_ACTIVE`.
   * - Tính quote & snapshot rõ ràng; nếu `IMMEDIATE` trên luồng nâng cấp có phát sinh chênh lệch giá mà chưa cấu hình `BILLING_CHANGE_PLAN_PRORATION_POLICY` thì fail-closed `422 CHANGE_PLAN_POLICY_NOT_CONFIGURED` (không tự đoán phí).
   * - Khi `NEXT_BILLING_CYCLE`, lưu `pendingPlanChange` vào `renewal_metadata` và bảo toàn quyền lợi gói hiện tại đến hết `expires_at`.
   */
  async changePlan(
    userId: number,
    dto: ChangeSubscriptionPlanDto,
    idempotencyKeyHeader?: string,
  ): Promise<ChangeSubscriptionPlanResponseDto> {
    this.assertValidPositiveUserId(userId);
    const targetPlanCode = String(dto.targetPlanCode ?? '')
      .trim()
      .toUpperCase();
    if (!targetPlanCode || targetPlanCode === 'FREE') {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_SUBSCRIPTION_PLAN',
        message: `Gói đích '${targetPlanCode || 'EMPTY'}' không hợp lệ. Để ngừng gia hạn về gói FREE vui lòng dùng POST /api/v1/subscriptions/cancel.`,
      });
    }

    const mode: 'QUOTE' | 'APPLY' = dto.mode === 'QUOTE' ? 'QUOTE' : 'APPLY';
    const idempotencyKey =
      (dto.idempotencyKey ?? idempotencyKeyHeader ?? '').trim() || null;
    const now = new Date();

    return this.inTransaction(async (manager) => {
      const targetPlan = await this.subscriptionRepository.findActivePlanByCode(
        manager,
        targetPlanCode,
      );
      if (!targetPlan || targetPlan.code.toUpperCase() === 'FREE') {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'INVALID_SUBSCRIPTION_PLAN',
          message: `Gói '${targetPlanCode}' không tồn tại hoặc đã ngừng cung cấp.`,
        });
      }

      const userSubs = await this.subscriptionRepository.findUserSubscriptions(
        manager,
        userId,
      );
      const activeSub =
        userSubs.find((row) => isSubscriptionRowCurrentlyActive(row, now)) ??
        null;

      if (!activeSub) {
        throw new NotFoundException({
          statusCode: 404,
          errorCode: 'ACTIVE_SUBSCRIPTION_NOT_FOUND',
          message:
            'Không tìm thấy gói dịch vụ đang hiệu lực để thực hiện đổi gói.',
        });
      }

      const currentPlanCode = activeSub.plan_code.trim().toUpperCase();
      if (currentPlanCode === targetPlan.code.toUpperCase()) {
        throw new ConflictException({
          statusCode: 409,
          errorCode: 'PLAN_ALREADY_ACTIVE',
          message: `Gói '${targetPlan.code}' đang là gói hiệu lực hiện tại của bạn.`,
        });
      }

      const currentTier = mapPlanCodeToTier(currentPlanCode);
      const currentEntitlement = mapPlanFeaturesToCamelCase(
        activeSub.plan_features,
        currentTier,
      );
      const currentPrice = Math.round(Number(activeSub.plan_price));
      const targetPrice = Math.round(Number(targetPlan.price));
      const priceDelta = targetPrice - currentPrice;

      const tierRank: Record<SubscriptionTier, number> = {
        FREE: 0,
        PLUS: 1,
        PRO: 2,
      };
      const changeDirection: 'UPGRADE' | 'DOWNGRADE' =
        tierRank[targetPlan.tier] > tierRank[currentTier] ||
        (tierRank[targetPlan.tier] === tierRank[currentTier] &&
          targetPrice > currentPrice)
          ? 'UPGRADE'
          : 'DOWNGRADE';

      const effectiveMode: 'IMMEDIATE' | 'NEXT_BILLING_CYCLE' =
        dto.effectiveMode ??
        (changeDirection === 'UPGRADE' ? 'IMMEDIATE' : 'NEXT_BILLING_CYCLE');

      const expiresAtIso = toIsoOrNull(activeSub.expires_at);
      const expiresAtMs = activeSub.expires_at
        ? new Date(activeSub.expires_at).getTime()
        : now.getTime();
      const remainingDays = Math.max(
        0,
        Math.ceil((expiresAtMs - now.getTime()) / 86_400_000),
      );

      const prorationPolicyRaw =
        process.env.BILLING_CHANGE_PLAN_PRORATION_POLICY?.trim().toUpperCase() ||
        '';
      const prorationPolicyConfigured =
        prorationPolicyRaw === 'FULL_DIFFERENCE' ||
        prorationPolicyRaw === 'PRORATED_DAILY' ||
        prorationPolicyRaw === 'WAIVE_PRORATION';
      const requiresProrationCharge =
        effectiveMode === 'IMMEDIATE' &&
        targetPrice > currentPrice &&
        remainingDays > 0;

      const effectiveAt =
        effectiveMode === 'IMMEDIATE'
          ? now.toISOString()
          : (expiresAtIso ?? now.toISOString());

      const quote: SubscriptionPlanChangeQuoteDto = {
        currentPlanCode,
        currentTier,
        targetPlanCode: targetPlan.code,
        targetTier: targetPlan.tier,
        changeDirection,
        currentPrice,
        targetPrice,
        priceDelta,
        currency: 'VND',
        remainingDays,
        effectiveMode,
        effectiveAt,
        requiresProrationCharge,
        prorationPolicyConfigured,
        currentEntitlement,
        targetEntitlement: targetPlan.features,
      };

      if (mode === 'QUOTE') {
        return {
          userId,
          subscriptionId: Number(activeSub.id),
          status: 'QUOTE_ONLY',
          quote,
          currentExpiresAt: expiresAtIso,
          entitlementPreservedUntil: expiresAtIso,
          idempotentReplay: false,
        };
      }

      if (
        effectiveMode === 'IMMEDIATE' &&
        (!prorationPolicyConfigured || requiresProrationCharge)
      ) {
        throw new HttpException(
          {
            statusCode: 422,
            errorCode: 'CHANGE_PLAN_POLICY_NOT_CONFIGURED',
            message:
              'Chính sách tính phí chênh lệch/proration khi đổi gói tức thời (IMMEDIATE) chưa được cấu hình. Vui lòng chọn effectiveMode=NEXT_BILLING_CYCLE hoặc dùng mode=QUOTE để xem báo giá.',
            quote,
          },
          422,
        );
      }

      const existingMeta =
        activeSub.renewal_metadata &&
        typeof activeSub.renewal_metadata === 'object'
          ? { ...activeSub.renewal_metadata }
          : {};
      const existingPending =
        existingMeta.pendingPlanChange &&
        typeof existingMeta.pendingPlanChange === 'object'
          ? (existingMeta.pendingPlanChange as Record<string, unknown>)
          : null;

      if (
        existingPending &&
        String(existingPending.targetPlanCode ?? '').toUpperCase() ===
          targetPlan.code.toUpperCase() &&
        String(existingPending.effectiveMode ?? '') === effectiveMode &&
        (!idempotencyKey ||
          existingPending.idempotencyKey === idempotencyKey ||
          existingPending.idempotencyKey === null)
      ) {
        return {
          userId,
          subscriptionId: Number(activeSub.id),
          status: 'SCHEDULED_AT_PERIOD_END',
          quote,
          currentExpiresAt: expiresAtIso,
          entitlementPreservedUntil: expiresAtIso,
          idempotentReplay: true,
        };
      }

      const updatedMeta: Record<string, unknown> = {
        ...existingMeta,
        pendingPlanChange: {
          targetPlanId: targetPlan.id,
          targetPlanCode: targetPlan.code,
          targetTier: targetPlan.tier,
          targetPrice,
          changeDirection,
          effectiveMode,
          effectiveAt,
          scheduledAt: now.toISOString(),
          idempotencyKey,
          quoteSnapshot: quote,
        },
      };

      await this.subscriptionRepository.updateSubscriptionSelfService(manager, {
        subscriptionId: Number(activeSub.id),
        userId,
        status: String(activeSub.status),
        autoRenew: false,
        nextBillingAt: null,
        preferredProvider: activeSub.preferred_provider ?? 'PAYOS',
        cancelledAt: activeSub.cancelled_at
          ? new Date(activeSub.cancelled_at)
          : null,
        renewalMetadata: updatedMeta,
        updatedAt: now,
      });

      return {
        userId,
        subscriptionId: Number(activeSub.id),
        status: 'SCHEDULED_AT_PERIOD_END',
        quote,
        currentExpiresAt: expiresAtIso,
        entitlementPreservedUntil: expiresAtIso,
        idempotentReplay: false,
      };
    });
  }

  /**
   * `POST /api/v1/subscriptions/cancel`
   * Huỷ gia hạn cuối kỳ (`cancelAtPeriodEnd = true`):
   * - Giữ nguyên quyền lợi gói đã thanh toán cho đến hết `expires_at` (`status` vẫn là `ACTIVE` / `PAID_PENDING_SYNC`, `expires_at` giữ nguyên).
   * - Đặt `auto_renew = false`, `next_billing_at = null`, `cancelled_at = now`.
   * - TUYỆT ĐỐI KHÔNG tự động unlink hoặc thu hồi `direct_debit_mandate`.
   */
  async cancelSubscription(
    userId: number,
    dto: CancelSubscriptionDto = {},
  ): Promise<CancelSubscriptionResponseDto> {
    this.assertValidPositiveUserId(userId);
    const now = new Date();
    const cancelAtPeriodEnd = dto.cancelAtPeriodEnd !== false;

    if (!cancelAtPeriodEnd) {
      throw new HttpException(
        {
          statusCode: 422,
          errorCode: 'IMMEDIATE_CANCEL_REFUND_POLICY_NOT_CONFIGURED',
          message:
            'Chính sách huỷ gói cắt quyền lợi ngay lập tức (cancelAtPeriodEnd=false) không được phép để bảo vệ quyền lợi kỳ đã thanh toán của người dùng.',
        },
        422,
      );
    }

    return this.inTransaction(async (manager) => {
      const userSubs = await this.subscriptionRepository.findUserSubscriptions(
        manager,
        userId,
      );
      const activeSub =
        userSubs.find((row) => isSubscriptionRowCurrentlyActive(row, now)) ??
        null;

      if (!activeSub) {
        throw new NotFoundException({
          statusCode: 404,
          errorCode: 'ACTIVE_SUBSCRIPTION_NOT_FOUND',
          message: 'Không tìm thấy gói dịch vụ đang hiệu lực để thực hiện huỷ.',
        });
      }

      const planCode = activeSub.plan_code.trim().toUpperCase();
      const tier = mapPlanCodeToTier(planCode);
      const entitlement = mapPlanFeaturesToCamelCase(
        activeSub.plan_features,
        tier,
      );
      const expiresAtIso = toIsoOrNull(activeSub.expires_at);
      const existingMeta =
        activeSub.renewal_metadata &&
        typeof activeSub.renewal_metadata === 'object'
          ? { ...activeSub.renewal_metadata }
          : {};

      if (activeSub.cancelled_at !== null && !activeSub.auto_renew) {
        const existingCancelledIso =
          toIsoOrNull(activeSub.cancelled_at) ?? now.toISOString();
        return {
          userId,
          subscriptionId: Number(activeSub.id),
          planCode,
          tier,
          status: String(activeSub.status),
          cancelAtPeriodEnd: true,
          cancelledAt: existingCancelledIso,
          expiresAt: expiresAtIso,
          entitlementPreservedUntil: expiresAtIso,
          hasActiveEntitlement: true,
          autoRenew: false,
          nextBillingAt: null,
          entitlement,
          idempotentReplay: true,
        };
      }

      const updatedMeta: Record<string, unknown> = {
        ...existingMeta,
        cancelAtPeriodEnd: true,
        cancelledAt: now.toISOString(),
        cancelReason: dto.reason?.trim() || null,
      };

      await this.subscriptionRepository.updateSubscriptionSelfService(manager, {
        subscriptionId: Number(activeSub.id),
        userId,
        status: String(activeSub.status),
        autoRenew: false,
        nextBillingAt: null,
        preferredProvider: activeSub.preferred_provider ?? 'PAYOS',
        cancelledAt: now,
        renewalMetadata: updatedMeta,
        updatedAt: now,
      });

      return {
        userId,
        subscriptionId: Number(activeSub.id),
        planCode,
        tier,
        status: String(activeSub.status),
        cancelAtPeriodEnd: true,
        cancelledAt: now.toISOString(),
        expiresAt: expiresAtIso,
        entitlementPreservedUntil: expiresAtIso,
        hasActiveEntitlement: true,
        autoRenew: false,
        nextBillingAt: null,
        entitlement,
        idempotentReplay: false,
      };
    });
  }

  // ===========================================================================
  // PROMPT 20: PAYMENT HISTORY, RECEIPT, STATUS, ADMIN PAYMENT DETAILS
  // - GET /api/v1/payments/history
  // - GET /api/v1/payments/:paymentId/receipt
  // - GET /api/v1/payments/:paymentId/status
  // - GET /api/v1/admin/payments/:paymentId
  // ===========================================================================

  private parseFilterDateOrThrow(
    raw: string | undefined,
    endOfDayIfDateOnly: boolean,
  ): Date | null {
    if (!raw || raw.trim().length === 0) {
      return null;
    }
    const trimmed = raw.trim();
    const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
    const normalizedIso = isDateOnly
      ? `${trimmed}${endOfDayIfDateOnly ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`
      : trimmed;
    const parsed = new Date(normalizedIso);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_DATE_FILTER',
        message: `Giá trị lọc ngày '${raw}' không hợp lệ (cần định dạng ISO 8601 hoặc YYYY-MM-DD).`,
      });
    }
    return parsed;
  }

  private extractSafeMaskedMandateFromPaymentData(
    paymentData: Record<string, unknown>,
    defaultProvider: string,
  ): MaskedMandateDto | null {
    if (
      paymentData.mandate &&
      typeof paymentData.mandate === 'object' &&
      paymentData.mandate !== null
    ) {
      const m = paymentData.mandate as Record<string, unknown>;
      const rawId =
        typeof m.mandateIdMasked === 'string'
          ? m.mandateIdMasked
          : typeof m.mandateId === 'string'
            ? (maskSensitiveIdentifier(m.mandateId) ?? '********')
            : '********';
      return {
        mandateIdMasked: rawId,
        provider:
          typeof m.provider === 'string'
            ? m.provider.toUpperCase()
            : defaultProvider.toUpperCase(),
        status:
          typeof m.status === 'string' ? m.status.toUpperCase() : 'ACTIVE',
        authorizedAt:
          typeof m.authorizedAt === 'string' ? m.authorizedAt : null,
      };
    }

    if (
      typeof paymentData.mandateId === 'string' &&
      paymentData.mandateId.trim().length > 0
    ) {
      return {
        mandateIdMasked:
          maskSensitiveIdentifier(paymentData.mandateId.trim()) ?? '********',
        provider: defaultProvider.toUpperCase(),
        status: 'ACTIVE',
        authorizedAt: null,
      };
    }

    return null;
  }

  private maskObjectForAudit(
    input: Record<string, unknown>,
  ): Record<string, unknown> {
    const SENSITIVE_KEY_PATTERN =
      /token|secret|password|signature|authorization|encrypted|raw_webhook/i;
    const ACCOUNT_KEY_PATTERN = /accountnumber|bankaccount|vaaccountnumber/i;
    const PHONE_KEY_PATTERN = /phone|mobile/i;

    const sanitizeValue = (key: string, val: unknown): unknown => {
      if (val === null || val === undefined) {
        return val;
      }
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        return typeof val === 'string'
          ? (maskSensitiveIdentifier(val) ?? '***REDACTED***')
          : '***REDACTED***';
      }
      if (ACCOUNT_KEY_PATTERN.test(key) && typeof val === 'string') {
        return maskBankAccount(val);
      }
      if (PHONE_KEY_PATTERN.test(key) && typeof val === 'string') {
        return maskPhoneNumber(val);
      }
      if (Array.isArray(val)) {
        return val.map((item) =>
          typeof item === 'object' && item !== null
            ? this.maskObjectForAudit(item as Record<string, unknown>)
            : item,
        );
      }
      if (typeof val === 'object') {
        return this.maskObjectForAudit(val as Record<string, unknown>);
      }
      return val;
    };

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) {
      out[k] = sanitizeValue(k, v);
    }
    return out;
  }

  /**
   * `GET /api/v1/payments/history`
   * Lịch sử giao dịch thanh toán của chủ tài khoản:
   * - Owner-only từ JWT (`userId`).
   * - Bao gồm cả `BANK_TRANSFER` và `DIRECT_DEBIT` (`INITIAL` & `RENEWAL`).
   * - Hỗ trợ phân trang (`page`, `limit`), lọc (`status`, `paymentMethod`, `transactionType`, `fromDate`, `toDate`) và sort whitelist (`createdAt`, `paidAt`, `amount`).
   * - Phản ánh `planSnapshot` bất biến tại thời điểm giao dịch, không leak provider secret.
   */
  async getPaymentHistory(
    userId: number,
    query: GetPaymentHistoryQueryDto = {},
  ): Promise<PaymentHistoryResponseDto> {
    this.assertValidPositiveUserId(userId);

    const fromDate = this.parseFilterDateOrThrow(query.fromDate, false);
    const toDate = this.parseFilterDateOrThrow(query.toDate, true);
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_DATE_RANGE',
        message: 'fromDate không được lớn hơn toDate.',
      });
    }

    const page = Math.max(1, Math.trunc(Number(query.page ?? 1)));
    const limit = Math.min(
      100,
      Math.max(1, Math.trunc(Number(query.limit ?? 20))),
    );
    const sortBy: 'createdAt' | 'paidAt' | 'amount' =
      query.sortBy === 'paidAt' || query.sortBy === 'amount'
        ? query.sortBy
        : 'createdAt';
    const sortOrder: 'ASC' | 'DESC' =
      query.sortOrder === 'ASC' ? 'ASC' : 'DESC';

    const statusFilter = query.status
      ? query.status.trim().toUpperCase()
      : null;
    const methodFilter = query.paymentMethod
      ? query.paymentMethod.trim().toUpperCase()
      : null;
    const typeFilter = query.transactionType
      ? query.transactionType.trim().toUpperCase()
      : null;

    const rows =
      await this.subscriptionRepository.findAllUserPaymentTransactions(
        this.dataSource.manager,
        userId,
      );

    const mappedItems: PaymentHistoryItemDto[] = rows.map((row) => {
      const paymentData =
        row.payment_data && typeof row.payment_data === 'object'
          ? row.payment_data
          : {};
      const snapshot = extractSnapshotFromRow(row);
      const pricing = extractCheckoutPricingFromPaymentData({
        paymentData,
        amount: Number(row.amount),
        fallbackOriginalAmount: snapshot.price,
      });
      const paymentMethod: 'BANK_TRANSFER' | 'DIRECT_DEBIT' =
        paymentData.paymentMethod === 'DIRECT_DEBIT'
          ? 'DIRECT_DEBIT'
          : 'BANK_TRANSFER';
      const status = String(row.status).trim().toUpperCase();
      const isVerifiedPaid =
        status === 'PAID' || status === 'PAID_PENDING_SYNC';
      const tierSyncStatus: TierSyncStatus =
        status === 'PAID_PENDING_SYNC'
          ? 'PENDING_SYNC'
          : status === 'PAID'
            ? 'SYNCED'
            : 'NOT_APPLICABLE';

      return {
        paymentId: row.id,
        orderCode: row.order_code,
        userId: Number(row.user_id),
        subscriptionId:
          row.subscription_id !== null && row.subscription_id !== undefined
            ? Number(row.subscription_id)
            : null,
        planId: Number(row.plan_id),
        planCode: snapshot.planCode,
        planName: snapshot.planName,
        tier: snapshot.tier,
        transactionType: String(row.transaction_type ?? 'INITIAL')
          .trim()
          .toUpperCase(),
        paymentMethod,
        provider: normalizeStoredPaymentProvider(row.provider),
        providerTxId: row.provider_tx_id ?? null,
        amount: Math.round(Number(row.amount)),
        originalAmount: pricing.originalAmount,
        discountAmount: pricing.discountAmount,
        subtotalAmount: pricing.subtotalAmount,
        vatRate: pricing.vatRate,
        vatAmount: pricing.vatAmount,
        amountPaid: Math.round(Number(row.amount_paid)),
        currency: 'VND',
        status,
        isVerifiedPaid,
        tierSyncStatus,
        planSnapshot: snapshot,
        mandate: this.extractSafeMaskedMandateFromPaymentData(
          paymentData,
          normalizeStoredPaymentProvider(row.provider),
        ),
        createdAt: toIsoOrNull(row.created_at) ?? new Date().toISOString(),
        paidAt: toIsoOrNull(row.paid_at),
        expiresAt:
          toIsoOrNull(row.expires_at) ??
          (typeof paymentData.expiresAt === 'string'
            ? paymentData.expiresAt
            : null),
      };
    });

    const filtered = mappedItems.filter((item) => {
      if (statusFilter && item.status !== statusFilter) {
        return false;
      }
      if (methodFilter && item.paymentMethod !== methodFilter) {
        return false;
      }
      if (typeFilter && item.transactionType !== typeFilter) {
        return false;
      }
      if (fromDate) {
        const createdMs = new Date(item.createdAt).getTime();
        if (createdMs < fromDate.getTime()) {
          return false;
        }
      }
      if (toDate) {
        const createdMs = new Date(item.createdAt).getTime();
        if (createdMs > toDate.getTime()) {
          return false;
        }
      }
      return true;
    });

    const dir = sortOrder === 'ASC' ? 1 : -1;
    filtered.sort((a, b) => {
      if (sortBy === 'amount') {
        const diff = (a.amount - b.amount) * dir;
        if (diff !== 0) {
          return diff;
        }
      } else if (sortBy === 'paidAt') {
        const aMs = a.paidAt ? new Date(a.paidAt).getTime() : 0;
        const bMs = b.paidAt ? new Date(b.paidAt).getTime() : 0;
        const diff = (aMs - bMs) * dir;
        if (diff !== 0) {
          return diff;
        }
      } else {
        const aMs = new Date(a.createdAt).getTime();
        const bMs = new Date(b.createdAt).getTime();
        const diff = (aMs - bMs) * dir;
        if (diff !== 0) {
          return diff;
        }
      }
      return a.paymentId.localeCompare(b.paymentId) * dir;
    });

    const total = filtered.length;
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    const offset = (page - 1) * limit;
    const items = filtered.slice(offset, offset + limit);

    return {
      userId,
      page,
      limit,
      total,
      totalPages,
      sortBy,
      sortOrder,
      items,
    };
  }

  /**
   * `GET /api/v1/payments/:paymentId/receipt`
   * Xuất biên nhận xác nhận thanh toán nội bộ GiftMatch cho giao dịch đã xác minh (`PAID` / `PAID_PENDING_SYNC`):
   * - Chỉ chủ sở hữu giao dịch được phép truy cập (`403 FORBIDDEN_PAYMENT_OWNER` nếu khác chủ).
   * - Không tự nhận là hóa đơn điện tử hợp pháp (`isLegalElectronicInvoice: false`, kèm `legalDisclaimer`).
   * - Luôn hiển thị `planSnapshot` bất biến tại thời điểm thanh toán, không bị ảnh hưởng khi Admin đổi giá catalog.
   */
  async getPaymentReceipt(
    userId: number,
    paymentIdOrOrderCode: string,
  ): Promise<PaymentReceiptResponseDto> {
    this.assertValidPositiveUserId(userId);
    const trimmed = String(paymentIdOrOrderCode ?? '').trim();
    if (!trimmed) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_PAYMENT_ID',
        message: 'Mã giao dịch thanh toán (paymentId) không được để trống.',
      });
    }

    const tx = await this.subscriptionRepository.findPaymentByOrderIdOrCode(
      this.dataSource.manager,
      trimmed,
    );
    if (!tx) {
      throw new NotFoundException({
        statusCode: 404,
        errorCode: 'PAYMENT_NOT_FOUND',
        message: `Không tìm thấy giao dịch thanh toán '${trimmed}'.`,
      });
    }

    if (Number(tx.user_id) !== userId) {
      throw new ForbiddenException({
        statusCode: 403,
        errorCode: 'FORBIDDEN_PAYMENT_OWNER',
        message:
          'Bạn không có quyền truy cập biên nhận thanh toán của người dùng khác.',
      });
    }

    const normalizedStatus = String(tx.status).trim().toUpperCase();
    if (
      normalizedStatus !== 'PAID' &&
      normalizedStatus !== 'PAID_PENDING_SYNC'
    ) {
      throw new ConflictException({
        statusCode: 409,
        errorCode: 'PAYMENT_NOT_PAID_FOR_RECEIPT',
        message: `Giao dịch '${tx.order_code}' đang ở trạng thái '${normalizedStatus}', chưa được xác nhận thanh toán thành công nên chưa thể xuất biên nhận.`,
      });
    }

    const paymentData =
      tx.payment_data && typeof tx.payment_data === 'object'
        ? tx.payment_data
        : {};
    const snapshot = extractSnapshotFromRow(tx);
    const pricing = extractCheckoutPricingFromPaymentData({
      paymentData,
      amount: Number(tx.amount),
      fallbackOriginalAmount: snapshot.price,
    });
    const paymentMethod: 'BANK_TRANSFER' | 'DIRECT_DEBIT' =
      paymentData.paymentMethod === 'DIRECT_DEBIT'
        ? 'DIRECT_DEBIT'
        : 'BANK_TRANSFER';

    const rawBankCode =
      typeof paymentData.bankCode === 'string' ? paymentData.bankCode : null;
    const rawAccount =
      typeof paymentData.maskedAccount === 'string'
        ? paymentData.maskedAccount
        : typeof paymentData.accountNumber === 'string'
          ? maskBankAccount(paymentData.accountNumber)
          : null;
    const paidAtIso =
      toIsoOrNull(tx.paid_at) ??
      toIsoOrNull(tx.created_at) ??
      new Date().toISOString();

    return {
      receiptNumber: `GMRCPT-${tx.order_code}`,
      documentType: 'PAYMENT_CONFIRMATION_RECEIPT',
      isLegalElectronicInvoice: false,
      legalDisclaimer:
        'Biên nhận xác nhận thanh toán dịch vụ nội bộ trên hệ thống GiftMatch, KHÔNG phải hóa đơn điện tử GTGT hợp pháp theo quy định thuế.',
      issuer: {
        name: 'GiftMatch Platform',
        service: 'SVC-5 Billing Service',
      },
      paymentId: tx.id,
      orderCode: tx.order_code,
      userId: Number(tx.user_id),
      subscriptionId:
        tx.subscription_id !== null && tx.subscription_id !== undefined
          ? Number(tx.subscription_id)
          : null,
      transactionType: String(tx.transaction_type ?? 'INITIAL')
        .trim()
        .toUpperCase(),
      paymentMethod,
      provider: normalizeStoredPaymentProvider(tx.provider),
      providerTxId: tx.provider_tx_id ?? null,
      maskedBankCode: rawBankCode,
      maskedAccount: rawAccount,
      status:
        normalizedStatus === 'PAID_PENDING_SYNC' ? 'PAID_PENDING_SYNC' : 'PAID',
      amount: Math.round(Number(tx.amount)),
      originalAmount: pricing.originalAmount,
      discountAmount: pricing.discountAmount,
      subtotalAmount: pricing.subtotalAmount,
      vatRate: pricing.vatRate,
      vatAmount: pricing.vatAmount,
      amountPaid: Math.round(Number(tx.amount_paid)),
      currency: 'VND',
      paidAt: paidAtIso,
      issuedAt: paidAtIso,
      planSnapshot: {
        planId: snapshot.planId,
        planCode: snapshot.planCode,
        planName: snapshot.planName,
        tier: snapshot.tier,
        price: snapshot.price,
        billingCycleDays: snapshot.billingCycleDays,
        version: snapshot.version,
        features: snapshot.features,
      },
    };
  }

  /**
   * `GET /api/v1/payments/:paymentId/status`
   * Kiểm tra trạng thái giao dịch thanh toán của chủ tài khoản:
   * - Chỉ dựa trên trạng thái DB đã xác minh + đối soát provider an toàn (`reconcile`).
   * - `returnUrl` hoặc query trình duyệt không bao giờ cấp quyền `PAID` (`returnUrlGrantsEntitlement: false`).
   */
  async getPaymentStatus(
    userId: number,
    paymentIdOrOrderCode: string,
    query: PaymentStatusQueryDto = {},
  ): Promise<PaymentStatusResponseDto> {
    const checkoutDetail = await this.getCheckoutOrder(
      userId,
      paymentIdOrOrderCode,
      {
        userId: query.userId,
        reconcile: query.reconcile,
        returnUrl: query.returnUrl,
      },
    );

    const status = checkoutDetail.status;
    const tierSyncStatus: TierSyncStatus =
      status === 'PAID_PENDING_SYNC'
        ? 'PENDING_SYNC'
        : status === 'PAID'
          ? 'SYNCED'
          : 'NOT_APPLICABLE';

    return {
      paymentId: checkoutDetail.orderId,
      orderCode: checkoutDetail.orderCode,
      userId: checkoutDetail.userId,
      subscriptionId: checkoutDetail.subscriptionId,
      planCode: checkoutDetail.planSnapshot.planCode,
      planName: checkoutDetail.planSnapshot.planName,
      tier: checkoutDetail.planSnapshot.tier,
      transactionType: checkoutDetail.transactionType,
      paymentMethod:
        checkoutDetail.paymentMethod === 'DIRECT_DEBIT'
          ? 'DIRECT_DEBIT'
          : 'BANK_TRANSFER',
      provider: checkoutDetail.provider,
      providerTxId: null,
      amount: checkoutDetail.amount,
      originalAmount: checkoutDetail.originalAmount,
      discountAmount: checkoutDetail.discountAmount,
      subtotalAmount: checkoutDetail.subtotalAmount,
      vatRate: checkoutDetail.vatRate,
      vatAmount: checkoutDetail.vatAmount,
      amountPaid: checkoutDetail.amountPaid,
      currency: 'VND',
      status,
      isVerifiedPaid: checkoutDetail.isVerifiedPaid,
      entitlementGranted: checkoutDetail.subscriptionActivated,
      returnUrlGrantsEntitlement: false,
      tierSyncStatus,
      reconciliation: checkoutDetail.reconciliation,
      planSnapshot: checkoutDetail.planSnapshot,
      createdAt: checkoutDetail.createdAt,
      paidAt: checkoutDetail.paidAt,
      expiresAt: checkoutDetail.expiresAt,
    };
  }

  /**
   * `GET /api/v1/admin/payments/:paymentId`
   * Tra cứu chi tiết vận hành/đối soát dành riêng cho `ADMIN` (RBAC):
   * - Hiển thị `planSnapshot` bất biến kèm so sánh với giá catalog hiện hành (`liveCatalogPlan`).
   * - Hiển thị danh sách callback đã xác minh chữ ký (`signedCallbacks` từ `inbox_message`), lịch sử retry (`renewalAttempts`), trạng thái đồng bộ `SVC-1` (`outbox_event`), và `reconciliationConflicts`.
   * - Toàn bộ thông tin nhạy cảm (`tokenRef`, `signature`, số tài khoản, số điện thoại) đều được che (`auditMetadataMasked`).
   */
  async getAdminPaymentDetail(
    paymentIdOrOrderCode: string,
    authorizationHeader?: string,
  ): Promise<AdminPaymentDetailResponseDto> {
    const trimmed = String(paymentIdOrOrderCode ?? '').trim();
    if (!trimmed) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_PAYMENT_ID',
        message: 'paymentId không được để trống.',
      });
    }

    const manager = this.dataSource.manager;
    const tx = await this.subscriptionRepository.findPaymentByOrderIdOrCode(
      manager,
      trimmed,
    );
    if (!tx) {
      throw new NotFoundException({
        statusCode: 404,
        errorCode: 'PAYMENT_NOT_FOUND',
        message: `Không tìm thấy giao dịch thanh toán '${trimmed}'.`,
      });
    }

    const paymentData =
      tx.payment_data && typeof tx.payment_data === 'object'
        ? tx.payment_data
        : {};
    const snapshot = extractSnapshotFromRow(tx);
    const paymentMethod: 'BANK_TRANSFER' | 'DIRECT_DEBIT' =
      paymentData.paymentMethod === 'DIRECT_DEBIT'
        ? 'DIRECT_DEBIT'
        : 'BANK_TRANSFER';
    const status = String(tx.status).trim().toUpperCase();
    const isVerifiedPaid = status === 'PAID' || status === 'PAID_PENDING_SYNC';
    const tierSyncStatus: TierSyncStatus =
      status === 'PAID_PENDING_SYNC'
        ? 'PENDING_SYNC'
        : status === 'PAID'
          ? 'SYNCED'
          : 'NOT_APPLICABLE';

    const currentCatalogPrice = Math.round(Number(tx.plan_price));
    const snapshotPrice = Math.round(Number(snapshot.price));

    const userId = Number(tx.user_id);
    const [allInbox, allOutbox, subRenewalAttempts, userMap] =
      await Promise.all([
        this.subscriptionRepository.findAllInboxMessages(manager),
        this.subscriptionRepository.findOutboxEvents(manager),
        tx.subscription_id !== null && tx.subscription_id !== undefined
          ? this.subscriptionRepository.findAllRenewalAttemptsForSubscription(
              manager,
              Number(tx.subscription_id),
            )
          : Promise.resolve([]),
        resolveAdminUsersViaHttp(
          this.resilientHttp,
          [userId],
          authorizationHeader,
          this.logger,
          'AdminPaymentDetail',
        ),
      ]);
    const user = userMap.get(userId) ?? null;

    const relatedInbox = allInbox.filter((msg) => {
      if (msg.message_id.includes(tx.order_code)) {
        return true;
      }
      if (tx.provider_tx_id && msg.message_id.includes(tx.provider_tx_id)) {
        return true;
      }
      const p = msg.payload ?? {};
      return (
        p.orderCode === tx.order_code ||
        p.requestId === tx.order_code ||
        (tx.provider_tx_id !== null && p.transactionId === tx.provider_tx_id)
      );
    });

    const signedCallbacks: AdminSignedCallbackSummaryDto[] = relatedInbox.map(
      (msg) => ({
        id: Number(msg.id),
        source: msg.source,
        messageId: msg.message_id,
        messageType: msg.message_type,
        signatureVerified: Boolean(msg.signature_verified),
        status: msg.status,
        attempts: Number(msg.attempts),
        lastError: msg.last_error,
        receivedAt: toIsoOrNull(msg.received_at) ?? new Date().toISOString(),
        processedAt: toIsoOrNull(msg.processed_at),
        maskedPayload: this.maskObjectForAudit(msg.payload ?? {}),
      }),
    );

    const relatedOutbox = allOutbox.filter((ev) => {
      if (ev.aggregate_id === tx.id) {
        return true;
      }
      if (ev.dedupe_key === `svc1-tier-sync:${tx.order_code}`) {
        return true;
      }
      const p = ev.payload ?? {};
      return p.orderCode === tx.order_code || p.paymentId === tx.id;
    });

    const outboxEvents: AdminOutboxEventSummaryDto[] = relatedOutbox.map(
      (ev) => ({
        id: ev.id,
        eventType: ev.event_type,
        destination: ev.destination,
        dedupeKey: ev.dedupe_key,
        status: ev.status,
        attempts: Number(ev.attempts),
        lastError: ev.last_error,
        nextRetryAt: toIsoOrNull(ev.available_at),
        publishedAt: toIsoOrNull(ev.published_at),
        createdAt: toIsoOrNull(ev.created_at) ?? new Date().toISOString(),
      }),
    );

    const renewalAttempts: AdminRenewalAttemptSummaryDto[] = subRenewalAttempts
      .filter(
        (att) =>
          att.payment_transaction_id === tx.id ||
          att.provider_request_id === tx.order_code ||
          Number(att.subscription_id) === Number(tx.subscription_id),
      )
      .map((att) => ({
        id: att.id,
        billingPeriodKey: att.billing_period_key,
        attempt: Number(att.attempt),
        providerRequestId: att.provider_request_id,
        providerTxId: att.provider_tx_id,
        amount: Math.round(Number(att.amount)),
        status: att.status,
        failureCode: att.failure_code,
        failureMessage: att.failure_message,
        nextRetryAt: toIsoOrNull(att.next_retry_at),
        completedAt: toIsoOrNull(att.completed_at),
      }));

    const reconciliationConflicts = Array.isArray(
      paymentData.reconciliationConflicts,
    )
      ? (paymentData.reconciliationConflicts as unknown[])
      : [];

    const subscriptionId =
      tx.subscription_id !== null && tx.subscription_id !== undefined
        ? Number(tx.subscription_id)
        : null;

    return {
      paymentId: tx.id,
      orderCode: tx.order_code,
      userId,
      user,
      userFullName: user?.fullName ?? null,
      userEmail: user?.email ?? null,
      subscriptionId,
      transactionType: String(tx.transaction_type ?? 'INITIAL')
        .trim()
        .toUpperCase(),
      paymentMethod,
      provider: normalizeStoredPaymentProvider(tx.provider),
      providerTxId: tx.provider_tx_id ?? null,
      status,
      isVerifiedPaid,
      amount: Math.round(Number(tx.amount)),
      amountPaid: Math.round(Number(tx.amount_paid)),
      currency: 'VND',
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
      liveCatalogPlan: {
        planId: Number(tx.plan_id),
        planCode: tx.plan_code.trim().toUpperCase(),
        planName: tx.plan_name,
        currentCatalogPrice,
        snapshotPrice,
        priceChangedSinceSnapshot: currentCatalogPrice !== snapshotPrice,
      },
      svc1Sync: {
        tierSyncStatus,
        outboxEvents,
      },
      signedCallbacks,
      renewalAttempts,
      reconciliationConflicts: redactAdminSensitiveData(
        reconciliationConflicts,
      ),
      auditMetadataMasked: redactAdminSensitiveData(
        this.maskObjectForAudit(paymentData),
      ),
      createdAt: toIsoOrNull(tx.created_at) ?? new Date().toISOString(),
      paidAt: toIsoOrNull(tx.paid_at),
      expiresAt:
        toIsoOrNull(tx.expires_at) ??
        (typeof paymentData.expiresAt === 'string'
          ? paymentData.expiresAt
          : null),
      sourceOfTruth: 'billing_db.payment_transaction',
    };
  }

  // ===========================================================================
  // PROMPT 33: ADMIN SUBSCRIPTION PLANS CRUD, PRICING / VERSION / EFFECTIVEAT
  // - GET /api/v1/admin/subscription-plans
  // - POST /api/v1/admin/subscription-plans
  // - PATCH /api/v1/admin/subscription-plans/:id
  // ===========================================================================

  private validateAdminPlanCode(rawCode: unknown): string {
    const code =
      typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
    if (!/^[A-Z][A-Z0-9_]{1,49}$/.test(code)) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_SUBSCRIPTION_PLAN_CODE',
        message:
          'code phải là chuỗi UPPER_SNAKE_CASE từ 2 đến 50 ký tự (chữ cái in hoa, chữ số và dấu gạch dưới).',
      });
    }
    return code;
  }

  private resolveAndValidateAdminPlanTier(
    code: string,
    requestedTier?: string | null,
    existingTier?: string | null,
  ): SubscriptionTier {
    const canonicalTier = PLAN_CODE_TO_TIER_MAP[code];
    const normalizedRequested =
      typeof requestedTier === 'string' && requestedTier.trim().length > 0
        ? requestedTier.trim().toUpperCase()
        : null;

    if (canonicalTier) {
      if (normalizedRequested && normalizedRequested !== canonicalTier) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'INVALID_PLAN_TIER_MAPPING',
          message: `Mã gói chuẩn '${code}' bắt buộc giữ nguyên ánh xạ tier '${canonicalTier}' để tương thích với SVC-1 (không được đổi thành '${normalizedRequested}').`,
        });
      }
      return canonicalTier;
    }

    let prefixTier: SubscriptionTier | null = null;
    if (code === 'FREE' || code.startsWith('FREE_')) {
      prefixTier = 'FREE';
    } else if (code === 'PLUS' || code.startsWith('PLUS_')) {
      prefixTier = 'PLUS';
    } else if (code === 'PRO' || code.startsWith('PRO_')) {
      prefixTier = 'PRO';
    }

    if (
      prefixTier &&
      normalizedRequested &&
      normalizedRequested !== prefixTier
    ) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_PLAN_TIER_MAPPING',
        message: `Mã gói '${code}' có tiền tố cấp '${prefixTier}', không khớp với tier '${normalizedRequested}'.`,
      });
    }

    const candidate =
      normalizedRequested ??
      (typeof existingTier === 'string' && existingTier.trim().length > 0
        ? existingTier.trim().toUpperCase()
        : null) ??
      prefixTier;

    if (candidate !== 'FREE' && candidate !== 'PLUS' && candidate !== 'PRO') {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_SUBSCRIPTION_PLAN_TIER',
        message:
          'tier bắt buộc là một trong các giá trị: FREE, PLUS, PRO để ánh xạ sang SVC-1.',
      });
    }

    return candidate;
  }

  private resolveAndValidateAdminPlanPriceVnd(params: {
    tier: SubscriptionTier;
    priceVnd?: number;
    price?: number;
    fallbackPrice?: number;
  }): number {
    if (
      params.priceVnd !== undefined &&
      params.price !== undefined &&
      params.priceVnd !== params.price
    ) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'CONFLICTING_PLAN_PRICE',
        message: 'priceVnd và price không khớp nhau.',
      });
    }

    const rawPrice =
      params.priceVnd ??
      params.price ??
      params.fallbackPrice ??
      (params.tier === 'FREE' ? 0 : undefined);

    if (
      rawPrice === undefined ||
      typeof rawPrice !== 'number' ||
      !Number.isInteger(rawPrice) ||
      rawPrice < 0 ||
      rawPrice > 100_000_000
    ) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_PLAN_PRICE_VND',
        message:
          'Giá gói (priceVnd / price) bắt buộc là số nguyên VND chính xác trong khoảng 0..100,000,000.',
      });
    }

    if (params.tier === 'FREE' && rawPrice !== 0) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'FREE_PLAN_PRICE_MUST_BE_ZERO',
        message: 'Gói thuộc cấp FREE bắt buộc có priceVnd = 0.',
      });
    }

    if (params.tier !== 'FREE' && rawPrice <= 0) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'PAID_PLAN_PRICE_MUST_BE_POSITIVE',
        message: `Gói trả phí thuộc cấp '${params.tier}' bắt buộc có priceVnd > 0 (số nguyên VND).`,
      });
    }

    return rawPrice;
  }

  private resolveAndValidateAdminPlanPeriodDays(params: {
    tier?: SubscriptionTier;
    billingCycle?: AdminBillingCycle | null;
    billingCycleDays?: number;
    periodDays?: number;
    period?: number;
    fallbackDays?: number;
  }): number {
    let cycleMappedDays: number | undefined;
    if (params.billingCycle !== undefined && params.billingCycle !== null) {
      const normalizedCycle = String(params.billingCycle).trim().toUpperCase();
      if (normalizedCycle === 'MONTHLY') {
        cycleMappedDays = 30;
      } else if (normalizedCycle === 'YEARLY') {
        cycleMappedDays = 365;
      } else {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'INVALID_PRO_BILLING_CYCLE',
          message:
            'billingCycle chỉ chấp nhận MONTHLY (30 ngày) hoặc YEARLY (365 ngày).',
        });
      }
    }

    const numericProvided = [
      params.billingCycleDays,
      params.periodDays,
      params.period,
    ].filter((v): v is number => v !== undefined);

    if (numericProvided.length > 1 && new Set(numericProvided).size > 1) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'CONFLICTING_PLAN_PERIOD',
        message:
          'Các trường billingCycle / billingCycleDays / periodDays / period không khớp nhau.',
      });
    }

    // Với gói FREE cho phép nhập chu kỳ ngày tuỳ chỉnh (1..3650); nếu form FE gửi kèm billingCycle cũ thì ưu tiên số ngày tường minh.
    if (
      params.tier !== 'FREE' &&
      cycleMappedDays !== undefined &&
      numericProvided.length > 0 &&
      numericProvided[0] !== cycleMappedDays
    ) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'CONFLICTING_PLAN_PERIOD',
        message:
          'Các trường billingCycle / billingCycleDays / periodDays / period không khớp nhau.',
      });
    }

    const resolved =
      (params.tier === 'FREE' && numericProvided.length > 0
        ? numericProvided[0]
        : (cycleMappedDays ?? numericProvided[0])) ?? params.fallbackDays;
    if (
      resolved === undefined ||
      typeof resolved !== 'number' ||
      !Number.isInteger(resolved) ||
      resolved < 1 ||
      resolved > 3650
    ) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_PLAN_PERIOD',
        message:
          'Chu kỳ gói (billingCycleDays / period) bắt buộc là số nguyên dương trong khoảng 1..3650 ngày.',
      });
    }

    return resolved;
  }

  /**
   * Chuẩn hoá gói trả phí Admin: chỉ có hạng `PRO` với 2 chu kỳ Gói Tháng (`MONTHLY` / 30 ngày) & Gói Năm (`YEARLY` / 365 ngày),
   * KHÔNG chia Plus hay Pro. Cho phép tắt (`isActive = false`) bản ghi `PLUS` lịch sử khi cập nhật.
   */
  private assertAdminPaidPlanProMonthlyOrYearly(params: {
    tier: SubscriptionTier;
    billingCycleDays: number;
    isActive: boolean;
    isCreate: boolean;
  }): void {
    if (params.tier === 'FREE') {
      return;
    }
    if (!params.isCreate && !params.isActive) {
      return;
    }
    if (params.tier !== 'PRO') {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'ONLY_PRO_PAID_TIER_ALLOWED',
        message:
          "Gói trả phí chỉ sử dụng hạng 'PRO' duy nhất (Gói Tháng 30 ngày & Gói Năm 365 ngày); không cho phép tạo hoặc bật gói 'PLUS'.",
      });
    }
    if (params.billingCycleDays !== 30 && params.billingCycleDays !== 365) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_PRO_BILLING_CYCLE',
        message:
          'Gói trả phí PRO chỉ hỗ trợ Gói Tháng (MONTHLY / 30 ngày) hoặc Gói Năm (YEARLY / 365 ngày).',
      });
    }
  }

  private resolveAndValidateAdminPlanTrialDays(params: {
    tier: SubscriptionTier;
    trialDays?: number;
    fallbackTrialDays?: number;
  }): number {
    const resolved = params.trialDays ?? params.fallbackTrialDays ?? 0;
    if (
      typeof resolved !== 'number' ||
      !Number.isInteger(resolved) ||
      resolved < 0 ||
      resolved > 365
    ) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_TRIAL_DAYS',
        message: 'trialDays bắt buộc là số nguyên trong khoảng 0..365 ngày.',
      });
    }
    if (params.tier === 'FREE' && resolved !== 0) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'FREE_PLAN_TRIAL_NOT_APPLICABLE',
        message: 'Gói FREE không áp dụng trialDays > 0.',
      });
    }
    return resolved;
  }

  private resolveAndValidateAdminPlanBenefits(params: {
    tier: SubscriptionTier;
    benefits?: Record<string, unknown>;
    features?: Record<string, unknown>;
    fallbackFeatures?: Record<string, unknown> | null;
  }): {
    maxRecipients: number;
    dailyFreeSpins: number;
    bonusCoins: number;
    [key: string]: unknown;
  } {
    if (params.benefits !== undefined && params.features !== undefined) {
      const bStr = JSON.stringify(
        mapPlanFeaturesToCamelCase(params.benefits, params.tier),
      );
      const fStr = JSON.stringify(
        mapPlanFeaturesToCamelCase(params.features, params.tier),
      );
      if (bStr !== fStr) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'CONFLICTING_PLAN_BENEFITS',
          message:
            'benefits và features truyền đồng thời nhưng không khớp nhau.',
        });
      }
    }

    const rawSource =
      params.benefits ?? params.features ?? params.fallbackFeatures ?? null;
    if (rawSource !== null && typeof rawSource === 'object') {
      const rawObj = rawSource;
      const checkKeys: Array<{
        keys: string[];
        min: number;
        max: number;
        label: string;
      }> = [
        {
          keys: ['maxRecipients', 'max_recipients'],
          min: 1,
          max: 10000,
          label: 'maxRecipients',
        },
        {
          keys: ['dailyFreeSpins', 'daily_free_spins'],
          min: 0,
          max: 1000,
          label: 'dailyFreeSpins',
        },
        {
          keys: ['bonusCoins', 'bonus_coins'],
          min: 0,
          max: 1_000_000,
          label: 'bonusCoins',
        },
      ];
      for (const spec of checkKeys) {
        for (const k of spec.keys) {
          if (k in rawObj && rawObj[k] !== undefined) {
            const val = rawObj[k];
            if (
              typeof val !== 'number' ||
              !Number.isInteger(val) ||
              val < spec.min ||
              val > spec.max
            ) {
              throw new BadRequestException({
                statusCode: 400,
                errorCode: 'INVALID_PLAN_BENEFITS',
                message: `Quyền lợi '${spec.label}' bắt buộc là số nguyên trong khoảng ${spec.min}..${spec.max}.`,
              });
            }
          }
        }
      }
    }

    return mapPlanFeaturesToCamelCase(rawSource, params.tier);
  }

  private resolveAndValidateEffectiveAt(
    rawEffectiveAt: string | undefined,
    fallbackDate: Date,
  ): Date {
    if (rawEffectiveAt === undefined || rawEffectiveAt.trim().length === 0) {
      return fallbackDate;
    }
    const parsed = new Date(rawEffectiveAt.trim());
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_EFFECTIVE_AT',
        message: 'effectiveAt phải là chuỗi thời gian ISO 8601 hợp lệ.',
      });
    }
    return parsed;
  }

  private parsePlanAuditTrail(
    rawTrail: unknown[] | null | undefined,
  ): AdminSubscriptionPlanAuditEntryDto[] {
    if (!Array.isArray(rawTrail)) {
      return [];
    }
    const entries: AdminSubscriptionPlanAuditEntryDto[] = [];
    for (const item of rawTrail) {
      if (typeof item === 'object' && item !== null) {
        const obj = item as Record<string, unknown>;
        const actionRaw = String(obj.action ?? 'UPDATE').toUpperCase();
        const action: 'CREATE' | 'UPDATE' | 'ROLLBACK' =
          actionRaw === 'CREATE'
            ? 'CREATE'
            : actionRaw === 'ROLLBACK'
              ? 'ROLLBACK'
              : 'UPDATE';
        entries.push({
          action,
          fromVersion:
            typeof obj.fromVersion === 'number' ? obj.fromVersion : null,
          toVersion: typeof obj.toVersion === 'number' ? obj.toVersion : 1,
          actorAdminId:
            typeof obj.actorAdminId === 'number' ? obj.actorAdminId : 0,
          at: typeof obj.at === 'string' ? obj.at : new Date().toISOString(),
          effectiveAt:
            typeof obj.effectiveAt === 'string'
              ? obj.effectiveAt
              : new Date().toISOString(),
          reason: typeof obj.reason === 'string' ? obj.reason : null,
          changedFields: Array.isArray(obj.changedFields)
            ? obj.changedFields.map((f) => String(f))
            : [],
          before:
            typeof obj.before === 'object' && obj.before !== null
              ? (obj.before as Record<string, unknown>)
              : null,
          after:
            typeof obj.after === 'object' && obj.after !== null
              ? (obj.after as Record<string, unknown>)
              : {},
          autoRenewConsentPolicy:
            typeof obj.autoRenewConsentPolicy === 'string'
              ? obj.autoRenewConsentPolicy
              : 'PRESERVE_EXISTING_SNAPSHOT_AND_REQUIRE_RECONSENT_ON_PRICE_INCREASE',
        });
      }
    }
    return entries;
  }

  private buildAdminPlanStateSnapshot(params: {
    code: string;
    tier: SubscriptionTier;
    name: string;
    description: string | null;
    priceVnd: number;
    billingCycleDays: number;
    trialDays: number;
    benefits: Record<string, unknown>;
    isActive: boolean;
    effectiveAt: string;
    version: number;
  }): Record<string, unknown> {
    return {
      code: params.code,
      tier: params.tier,
      name: params.name,
      description: params.description,
      priceVnd: params.priceVnd,
      price: params.priceVnd,
      billingCycleDays: params.billingCycleDays,
      trialDays: params.trialDays,
      benefits: { ...params.benefits },
      features: { ...params.benefits },
      isActive: params.isActive,
      effectiveAt: params.effectiveAt,
      version: params.version,
    };
  }

  private mapPlanRowToAdminItemDto(row: PlanRow): AdminSubscriptionPlanItemDto {
    const code = row.code.trim().toUpperCase();
    const tier = mapPlanCodeToTier(code, row.tier ?? null);
    const priceVnd = Math.round(Number(row.price));
    const billingCycleDays = Math.max(
      1,
      Math.round(Number(row.billing_cycle_days)),
    );
    const trialDays = Math.max(0, Math.round(Number(row.trial_days ?? 0)));
    const features = mapPlanFeaturesToCamelCase(row.features, tier);
    const version = Math.max(1, Math.round(Number(row.version ?? 1)));
    const nowIso = new Date().toISOString();
    const createdAtIso = toIsoOrNull(row.created_at) ?? nowIso;
    const updatedAtIso =
      toIsoOrNull(row.updated_at ?? row.created_at) ?? createdAtIso;
    const effectiveAtIso =
      toIsoOrNull(row.effective_at ?? row.updated_at ?? row.created_at) ??
      createdAtIso;
    const auditTrail = this.parsePlanAuditTrail(row.audit_trail);

    return {
      id: Number(row.id),
      code,
      tier,
      name: row.name,
      description: row.description ?? null,
      price: priceVnd,
      priceVnd,
      currency: 'VND',
      billingCycle:
        billingCycleDays === 30
          ? 'MONTHLY'
          : billingCycleDays === 365
            ? 'YEARLY'
            : null,
      billingCycleDays,
      periodDays: billingCycleDays,
      trialDays,
      benefits: { ...features },
      features: { ...features },
      isActive: Boolean(row.is_active),
      effectiveAt: effectiveAtIso,
      version,
      svc1TierMapping: {
        planCode: code,
        svc1Tier: tier,
        maxRecipientsQuota: features.maxRecipients,
        canonicalSeedCode: code in PLAN_CODE_TO_TIER_MAP,
      },
      autoRenewPriceProtection: {
        historicalSnapshotsImmutable: true,
        requiresUserConsentOnPriceIncrease: true,
      },
      createdByAdminId:
        row.created_by_admin_id !== null &&
        row.created_by_admin_id !== undefined
          ? Number(row.created_by_admin_id)
          : null,
      updatedByAdminId:
        row.updated_by_admin_id !== null &&
        row.updated_by_admin_id !== undefined
          ? Number(row.updated_by_admin_id)
          : null,
      auditTrail,
      createdAt: createdAtIso,
      updatedAt: updatedAtIso,
    };
  }

  /**
   * `GET /api/v1/admin/subscription-plans`
   * Danh sách toàn bộ các gói dịch vụ Subscription phục vụ quản trị viên (`ADMIN`),
   * bao gồm cả gói đang tắt (`isActive=false`), kèm `version`, `effectiveAt`, `trialDays`, `auditTrail` và ánh xạ `SVC-1`.
   */
  async listAdminSubscriptionPlans(
    query: AdminListSubscriptionPlansQueryDto = {},
  ): Promise<AdminSubscriptionPlanListResponseDto> {
    const allRows = await this.subscriptionRepository.findAllAdminPlans(
      this.dataSource.manager,
    );
    const mapped = allRows.map((row) => this.mapPlanRowToAdminItemDto(row));

    const includeInactive = query.includeInactive ?? true;
    const searchNorm = query.search ? query.search.trim().toUpperCase() : null;

    const filtered = mapped.filter((item) => {
      if (query.isActive !== undefined && item.isActive !== query.isActive) {
        return false;
      }
      if (query.isActive === undefined && !includeInactive && !item.isActive) {
        return false;
      }
      if (query.tier && item.tier !== query.tier) {
        return false;
      }
      if (searchNorm) {
        const hitCode = item.code.toUpperCase().includes(searchNorm);
        const hitName = item.name.toUpperCase().includes(searchNorm);
        if (!hitCode && !hitName) {
          return false;
        }
      }
      return true;
    });

    const activeCount = filtered.filter((item) => item.isActive).length;
    const inactiveCount = filtered.length - activeCount;

    return {
      items: filtered,
      total: filtered.length,
      activeCount,
      inactiveCount,
    };
  }

  /**
   * `POST /api/v1/admin/subscription-plans`
   * Tạo gói dịch vụ Subscription mới bởi Admin:
   * - Kiểm tra `code`, `tier` (`FREE`/`PLUS`/`PRO`), `billingCycleDays` (`period` > 0), `priceVnd` (số nguyên VND), `benefits` (`maxRecipients`, `dailyFreeSpins`, `bonusCoins`), `trialDays`, `effectiveAt`.
   * - Chống trùng mã gói (`409 DUPLICATE_SUBSCRIPTION_PLAN_CODE`) và chống trùng danh tính gói đang active cùng `(tier, billingCycleDays)` (`409 DUPLICATE_ACTIVE_PLAN_IDENTITY`).
   * - Lưu `version = 1` và ghi đầy đủ `auditTrail` + `billing_audit_log`.
   */
  async createAdminSubscriptionPlan(
    adminId: number,
    dto: AdminCreateSubscriptionPlanDto,
    idempotencyKeyHeader?: string,
  ): Promise<AdminSubscriptionPlanItemDto> {
    this.assertValidPositiveUserId(adminId);
    const resolvedIdempotencyKey = this.resolveIdempotencyKey(
      dto.idempotencyKey,
      idempotencyKeyHeader,
    );

    const code = this.validateAdminPlanCode(dto.code);
    const tier = this.resolveAndValidateAdminPlanTier(code, dto.tier, null);
    const name = typeof dto.name === 'string' ? dto.name.trim() : '';
    if (name.length < 3 || name.length > 100) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_SUBSCRIPTION_PLAN_NAME',
        message: 'Tên gói (name) phải từ 3 đến 100 ký tự.',
      });
    }
    const description =
      typeof dto.description === 'string' && dto.description.trim().length > 0
        ? dto.description.trim()
        : null;

    const priceVnd = this.resolveAndValidateAdminPlanPriceVnd({
      tier,
      priceVnd: dto.priceVnd,
      price: dto.price,
    });
    const billingCycleDays = this.resolveAndValidateAdminPlanPeriodDays({
      tier,
      billingCycle: dto.billingCycle,
      billingCycleDays: dto.billingCycleDays,
      periodDays: dto.periodDays,
      period: dto.period,
    });
    const isActive = dto.isActive ?? true;
    this.assertAdminPaidPlanProMonthlyOrYearly({
      tier,
      billingCycleDays,
      isActive,
      isCreate: true,
    });
    const trialDays = this.resolveAndValidateAdminPlanTrialDays({
      tier,
      trialDays: dto.trialDays,
    });
    const benefits = this.resolveAndValidateAdminPlanBenefits({
      tier,
      benefits: dto.benefits,
      features: dto.features,
    });
    const now = new Date();
    const effectiveAtDate = this.resolveAndValidateEffectiveAt(
      dto.effectiveAt,
      now,
    );
    const effectiveAtIso = effectiveAtDate.toISOString();
    const reason =
      typeof dto.reason === 'string' && dto.reason.trim().length > 0
        ? dto.reason.trim()
        : null;

    return this.inTransaction(async (manager) => {
      const existingPlans =
        await this.subscriptionRepository.findAllAdminPlans(manager);

      const sameCodePlan = existingPlans.find(
        (p) => p.code.trim().toUpperCase() === code,
      );
      if (sameCodePlan) {
        const mappedExisting = this.mapPlanRowToAdminItemDto(sameCodePlan);
        const firstAudit = mappedExisting.auditTrail[0];
        if (
          resolvedIdempotencyKey &&
          firstAudit &&
          firstAudit.after.idempotencyKey === resolvedIdempotencyKey &&
          mappedExisting.tier === tier &&
          mappedExisting.priceVnd === priceVnd &&
          mappedExisting.billingCycleDays === billingCycleDays
        ) {
          return mappedExisting;
        }
        throw new ConflictException({
          statusCode: 409,
          errorCode: 'DUPLICATE_SUBSCRIPTION_PLAN_CODE',
          message: `Mã gói dịch vụ '${code}' đã tồn tại (planId=${sameCodePlan.id}).`,
        });
      }

      if (isActive) {
        const duplicateActiveIdentity = existingPlans.find((p) => {
          if (!p.is_active) {
            return false;
          }
          const pTier = mapPlanCodeToTier(p.code, p.tier ?? null);
          const pCycle = Math.round(Number(p.billing_cycle_days));
          const sameTierAndCycle =
            pTier === tier && pCycle === billingCycleDays;
          const sameNormalizedName =
            p.name.trim().toLowerCase() === name.toLowerCase();
          return sameTierAndCycle || sameNormalizedName;
        });

        if (duplicateActiveIdentity) {
          throw new ConflictException({
            statusCode: 409,
            errorCode: 'DUPLICATE_ACTIVE_PLAN_IDENTITY',
            conflictingPlanId: Number(duplicateActiveIdentity.id),
            conflictingPlanCode: duplicateActiveIdentity.code,
            message: `Đã có gói đang active trùng danh tính (tier='${tier}', billingCycleDays=${billingCycleDays} hoặc trùng tên với '${duplicateActiveIdentity.code}').`,
          });
        }
      }

      const afterSnapshot = {
        ...this.buildAdminPlanStateSnapshot({
          code,
          tier,
          name,
          description,
          priceVnd,
          billingCycleDays,
          trialDays,
          benefits,
          isActive,
          effectiveAt: effectiveAtIso,
          version: 1,
        }),
        ...(resolvedIdempotencyKey
          ? { idempotencyKey: resolvedIdempotencyKey }
          : {}),
      };

      const auditEntry: AdminSubscriptionPlanAuditEntryDto = {
        action: 'CREATE',
        fromVersion: null,
        toVersion: 1,
        actorAdminId: adminId,
        at: now.toISOString(),
        effectiveAt: effectiveAtIso,
        reason,
        changedFields: [
          'code',
          'tier',
          'name',
          'description',
          'priceVnd',
          'billingCycleDays',
          'trialDays',
          'benefits',
          'isActive',
          'effectiveAt',
        ],
        before: null,
        after: afterSnapshot,
        autoRenewConsentPolicy:
          'PRESERVE_EXISTING_SNAPSHOT_AND_REQUIRE_RECONSENT_ON_PRICE_INCREASE',
      };

      let inserted: PlanRow;
      try {
        inserted =
          await this.subscriptionRepository.insertAdminSubscriptionPlan(
            manager,
            {
              code,
              tier,
              name,
              description,
              priceVnd,
              billingCycleDays,
              trialDays,
              features: mapPlanFeaturesToSnakeCaseDb(benefits),
              isActive,
              effectiveAt: effectiveAtDate,
              createdByAdminId: adminId,
              auditTrail: [auditEntry],
              now,
            },
          );
      } catch (error: unknown) {
        if (pgErrorCode(error) === '23505') {
          throw new ConflictException({
            statusCode: 409,
            errorCode: 'DUPLICATE_ACTIVE_PLAN_IDENTITY',
            message:
              'Mã gói hoặc danh tính gói active (tier + billingCycleDays) bị trùng.',
          });
        }
        throw error;
      }

      await this.subscriptionRepository.insertBillingAuditLog(manager, {
        actorType: 'ADMIN',
        actorId: String(adminId),
        action: 'SUBSCRIPTION_PLAN_CREATED',
        entityType: 'SUBSCRIPTION_PLAN',
        entityId: String(inserted.id),
        beforeData: null,
        afterData: afterSnapshot,
        metadata: {
          version: 1,
          effectiveAt: effectiveAtIso,
          reason,
        },
        now,
      });

      return this.mapPlanRowToAdminItemDto(inserted);
    });
  }

  /**
   * `PATCH /api/v1/admin/subscription-plans/:id`
   * Cập nhật cấu hình gói dịch vụ Subscription hoặc rollback về phiên bản lịch sử:
   * - Bắt buộc kiểm tra khóa lạc quan (`expectedVersion` / `version`); nếu lệch hoặc đụng độ đồng thời trả `409 SUBSCRIPTION_PLAN_VERSION_CONFLICT`.
   * - Giữ nguyên ánh xạ `SVC-1` cho `FREE`, `PLUS_MONTHLY`, `PRO_YEARLY`, không cho phép tắt gói `FREE` mặc định.
   * - Không bao giờ sửa `payment_transaction.plan_snapshot`, `payment_transaction.amount` hay `user_subscription.renewal_metadata` đã tạo.
   * - Khi tăng giá gói, các thuê bao `auto_renew` hiện hữu giữ nguyên bảo vệ consent (`SKIPPED_PRICE_INCREASE_RECONSENT_REQUIRED`), tuyệt đối không tự thu mức giá mới chưa được user đồng ý.
   * - Lưu đầy đủ `before`/`after` trong `auditTrail` và hỗ trợ `rollbackToVersion` an toàn.
   */
  async updateAdminSubscriptionPlan(
    adminId: number,
    planIdRaw: string | number,
    dto: AdminUpdateSubscriptionPlanDto,
  ): Promise<AdminSubscriptionPlanItemDto> {
    this.assertValidPositiveUserId(adminId);
    const planId = Number(planIdRaw);
    if (!Number.isInteger(planId) || planId < 1) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_SUBSCRIPTION_PLAN_ID',
        message: 'ID gói dịch vụ không hợp lệ.',
      });
    }

    if (
      dto.expectedVersion !== undefined &&
      dto.version !== undefined &&
      dto.expectedVersion !== dto.version
    ) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'CONFLICTING_EXPECTED_VERSION',
        message: 'expectedVersion và version không khớp nhau.',
      });
    }

    const expectedVersion = dto.expectedVersion ?? dto.version;
    if (
      expectedVersion === undefined ||
      typeof expectedVersion !== 'number' ||
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 1
    ) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'EXPECTED_VERSION_REQUIRED',
        message:
          'Bắt buộc truyền expectedVersion (số nguyên >= 1) để kiểm soát khóa lạc quan (optimistic locking).',
      });
    }

    return this.inTransaction(async (manager) => {
      const existingRow = await this.subscriptionRepository.findAdminPlanById(
        manager,
        planId,
      );
      if (!existingRow) {
        throw new NotFoundException({
          statusCode: 404,
          errorCode: 'SUBSCRIPTION_PLAN_NOT_FOUND',
          message: `Không tìm thấy gói dịch vụ Subscription với id=${planId}.`,
        });
      }

      const currentItem = this.mapPlanRowToAdminItemDto(existingRow);
      if (currentItem.version !== expectedVersion) {
        throw new ConflictException({
          statusCode: 409,
          errorCode: 'SUBSCRIPTION_PLAN_VERSION_CONFLICT',
          planId,
          expectedVersion,
          currentVersion: currentItem.version,
          message: `Phiên bản gói dịch vụ đã thay đổi (expectedVersion=${expectedVersion}, currentVersion=${currentItem.version}). Vui lòng tải lại trước khi cập nhật.`,
        });
      }

      const now = new Date();
      const beforeSnapshot = this.buildAdminPlanStateSnapshot({
        code: currentItem.code,
        tier: currentItem.tier,
        name: currentItem.name,
        description: currentItem.description,
        priceVnd: currentItem.priceVnd,
        billingCycleDays: currentItem.billingCycleDays,
        trialDays: currentItem.trialDays,
        benefits: currentItem.benefits,
        isActive: currentItem.isActive,
        effectiveAt: currentItem.effectiveAt,
        version: currentItem.version,
      });

      let targetTier: SubscriptionTier;
      let targetName: string;
      let targetDescription: string | null;
      let targetPriceVnd: number;
      let targetBillingCycleDays: number;
      let targetTrialDays: number;
      let targetBenefits: {
        maxRecipients: number;
        dailyFreeSpins: number;
        bonusCoins: number;
        [key: string]: unknown;
      };
      let targetIsActive: boolean;
      let targetEffectiveAtDate: Date;
      let auditAction: 'UPDATE' | 'ROLLBACK' = 'UPDATE';

      if (dto.rollbackToVersion !== undefined) {
        const targetVer = dto.rollbackToVersion;
        if (
          !Number.isInteger(targetVer) ||
          targetVer < 1 ||
          targetVer >= currentItem.version
        ) {
          throw new BadRequestException({
            statusCode: 400,
            errorCode: 'INVALID_ROLLBACK_VERSION',
            message: `rollbackToVersion (${targetVer}) phải nhỏ hơn version hiện tại (${currentItem.version}).`,
          });
        }

        const matchedSnapshot =
          currentItem.auditTrail.find((e) => e.toVersion === targetVer)
            ?.after ??
          currentItem.auditTrail.find((e) => e.fromVersion === targetVer)
            ?.before ??
          null;

        if (!matchedSnapshot) {
          throw new BadRequestException({
            statusCode: 400,
            errorCode: 'ROLLBACK_VERSION_SNAPSHOT_NOT_FOUND',
            message: `Không tìm thấy snapshot lịch sử cho version=${targetVer} trong auditTrail.`,
          });
        }

        auditAction = 'ROLLBACK';
        targetTier = this.resolveAndValidateAdminPlanTier(
          currentItem.code,
          typeof matchedSnapshot.tier === 'string'
            ? matchedSnapshot.tier
            : currentItem.tier,
          currentItem.tier,
        );
        targetName =
          typeof matchedSnapshot.name === 'string' &&
          matchedSnapshot.name.trim().length >= 3
            ? matchedSnapshot.name.trim()
            : currentItem.name;
        targetDescription =
          matchedSnapshot.description === null ||
          typeof matchedSnapshot.description === 'string'
            ? (matchedSnapshot.description as string | null)
            : currentItem.description;
        targetPriceVnd = this.resolveAndValidateAdminPlanPriceVnd({
          tier: targetTier,
          priceVnd:
            typeof matchedSnapshot.priceVnd === 'number'
              ? matchedSnapshot.priceVnd
              : typeof matchedSnapshot.price === 'number'
                ? matchedSnapshot.price
                : currentItem.priceVnd,
        });
        targetBillingCycleDays = this.resolveAndValidateAdminPlanPeriodDays({
          billingCycleDays:
            typeof matchedSnapshot.billingCycleDays === 'number'
              ? matchedSnapshot.billingCycleDays
              : currentItem.billingCycleDays,
        });
        targetTrialDays = this.resolveAndValidateAdminPlanTrialDays({
          tier: targetTier,
          trialDays:
            typeof matchedSnapshot.trialDays === 'number'
              ? matchedSnapshot.trialDays
              : currentItem.trialDays,
        });
        targetBenefits = this.resolveAndValidateAdminPlanBenefits({
          tier: targetTier,
          benefits:
            typeof matchedSnapshot.benefits === 'object' &&
            matchedSnapshot.benefits !== null
              ? (matchedSnapshot.benefits as Record<string, unknown>)
              : typeof matchedSnapshot.features === 'object' &&
                  matchedSnapshot.features !== null
                ? (matchedSnapshot.features as Record<string, unknown>)
                : currentItem.benefits,
        });
        targetIsActive =
          typeof matchedSnapshot.isActive === 'boolean'
            ? matchedSnapshot.isActive
            : currentItem.isActive;
        targetEffectiveAtDate = this.resolveAndValidateEffectiveAt(
          dto.effectiveAt,
          now,
        );
      } else {
        targetTier = this.resolveAndValidateAdminPlanTier(
          currentItem.code,
          dto.tier,
          currentItem.tier,
        );
        targetName =
          dto.name !== undefined ? dto.name.trim() : currentItem.name;
        if (targetName.length < 3 || targetName.length > 100) {
          throw new BadRequestException({
            statusCode: 400,
            errorCode: 'INVALID_SUBSCRIPTION_PLAN_NAME',
            message: 'Tên gói (name) phải từ 3 đến 100 ký tự.',
          });
        }
        targetDescription =
          dto.description !== undefined
            ? dto.description && dto.description.trim().length > 0
              ? dto.description.trim()
              : null
            : currentItem.description;
        targetPriceVnd = this.resolveAndValidateAdminPlanPriceVnd({
          tier: targetTier,
          priceVnd: dto.priceVnd,
          price: dto.price,
          fallbackPrice: currentItem.priceVnd,
        });
        targetBillingCycleDays = this.resolveAndValidateAdminPlanPeriodDays({
          tier: targetTier,
          billingCycle: dto.billingCycle,
          billingCycleDays: dto.billingCycleDays,
          periodDays: dto.periodDays,
          period: dto.period,
          fallbackDays: currentItem.billingCycleDays,
        });
        targetTrialDays = this.resolveAndValidateAdminPlanTrialDays({
          tier: targetTier,
          trialDays: dto.trialDays,
          fallbackTrialDays: currentItem.trialDays,
        });
        targetBenefits = this.resolveAndValidateAdminPlanBenefits({
          tier: targetTier,
          benefits: dto.benefits,
          features: dto.features,
          fallbackFeatures: currentItem.benefits,
        });
        targetIsActive =
          dto.isActive !== undefined ? dto.isActive : currentItem.isActive;
        targetEffectiveAtDate = this.resolveAndValidateEffectiveAt(
          dto.effectiveAt,
          now,
        );
      }

      this.assertAdminPaidPlanProMonthlyOrYearly({
        tier: targetTier,
        billingCycleDays: targetBillingCycleDays,
        isActive: targetIsActive,
        isCreate: false,
      });

      if (currentItem.code === 'FREE' && !targetIsActive) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'CANNOT_DEACTIVATE_DEFAULT_FREE_PLAN',
          message: 'Không được phép tắt gói FREE mặc định của hệ thống.',
        });
      }

      if (targetIsActive) {
        const allPlans =
          await this.subscriptionRepository.findAllAdminPlans(manager);
        const duplicateActiveIdentity = allPlans.find((other) => {
          if (Number(other.id) === planId || !other.is_active) {
            return false;
          }
          const otherTier = mapPlanCodeToTier(other.code, other.tier ?? null);
          const otherCycle = Math.round(Number(other.billing_cycle_days));
          const sameTierAndCycle =
            otherTier === targetTier && otherCycle === targetBillingCycleDays;
          const sameNormalizedName =
            other.name.trim().toLowerCase() === targetName.toLowerCase();
          return sameTierAndCycle || sameNormalizedName;
        });

        if (duplicateActiveIdentity) {
          throw new ConflictException({
            statusCode: 409,
            errorCode: 'DUPLICATE_ACTIVE_PLAN_IDENTITY',
            conflictingPlanId: Number(duplicateActiveIdentity.id),
            conflictingPlanCode: duplicateActiveIdentity.code,
            message: `Không thể cập nhật/kích hoạt gói vì trùng danh tính active với gói '${duplicateActiveIdentity.code}' (id=${duplicateActiveIdentity.id}).`,
          });
        }
      }

      const nextVersion = currentItem.version + 1;
      const targetEffectiveAtIso = targetEffectiveAtDate.toISOString();
      const afterSnapshot = this.buildAdminPlanStateSnapshot({
        code: currentItem.code,
        tier: targetTier,
        name: targetName,
        description: targetDescription,
        priceVnd: targetPriceVnd,
        billingCycleDays: targetBillingCycleDays,
        trialDays: targetTrialDays,
        benefits: targetBenefits,
        isActive: targetIsActive,
        effectiveAt: targetEffectiveAtIso,
        version: nextVersion,
      });

      const changedFields: string[] = [];
      if (targetTier !== currentItem.tier) changedFields.push('tier');
      if (targetName !== currentItem.name) changedFields.push('name');
      if (targetDescription !== currentItem.description)
        changedFields.push('description');
      if (targetPriceVnd !== currentItem.priceVnd)
        changedFields.push('priceVnd');
      if (targetBillingCycleDays !== currentItem.billingCycleDays)
        changedFields.push('billingCycleDays');
      if (targetTrialDays !== currentItem.trialDays)
        changedFields.push('trialDays');
      if (
        JSON.stringify(targetBenefits) !== JSON.stringify(currentItem.benefits)
      )
        changedFields.push('benefits');
      if (targetIsActive !== currentItem.isActive)
        changedFields.push('isActive');
      if (dto.effectiveAt !== undefined) changedFields.push('effectiveAt');
      if (auditAction === 'ROLLBACK') changedFields.push('rollbackToVersion');

      const reason =
        typeof dto.reason === 'string' && dto.reason.trim().length > 0
          ? dto.reason.trim()
          : auditAction === 'ROLLBACK'
            ? `Rollback to version ${dto.rollbackToVersion}`
            : null;

      const newAuditEntry: AdminSubscriptionPlanAuditEntryDto = {
        action: auditAction,
        fromVersion: currentItem.version,
        toVersion: nextVersion,
        actorAdminId: adminId,
        at: now.toISOString(),
        effectiveAt: targetEffectiveAtIso,
        reason,
        changedFields,
        before: beforeSnapshot,
        after: afterSnapshot,
        autoRenewConsentPolicy:
          'PRESERVE_EXISTING_SNAPSHOT_AND_REQUIRE_RECONSENT_ON_PRICE_INCREASE',
      };

      const nextAuditTrail = [...currentItem.auditTrail, newAuditEntry];

      let updatedRow: PlanRow | null;
      try {
        updatedRow =
          await this.subscriptionRepository.updateAdminSubscriptionPlanWithVersion(
            manager,
            {
              id: planId,
              expectedVersion,
              tier: targetTier,
              name: targetName,
              description: targetDescription,
              priceVnd: targetPriceVnd,
              billingCycleDays: targetBillingCycleDays,
              trialDays: targetTrialDays,
              features: mapPlanFeaturesToSnakeCaseDb(targetBenefits),
              isActive: targetIsActive,
              effectiveAt: targetEffectiveAtDate,
              updatedByAdminId: adminId,
              auditTrail: nextAuditTrail,
              now,
            },
          );
      } catch (error: unknown) {
        if (pgErrorCode(error) === '23505') {
          throw new ConflictException({
            statusCode: 409,
            errorCode: 'DUPLICATE_ACTIVE_PLAN_IDENTITY',
            message:
              'Danh tính gói active (tier + billingCycleDays) trùng với một gói đang hoạt động khác.',
          });
        }
        throw error;
      }

      if (!updatedRow) {
        throw new ConflictException({
          statusCode: 409,
          errorCode: 'SUBSCRIPTION_PLAN_VERSION_CONFLICT',
          planId,
          expectedVersion,
          message:
            'Xung đột phiên bản (optimistic locking) khi cập nhật gói dịch vụ đồng thời.',
        });
      }

      await this.subscriptionRepository.insertBillingAuditLog(manager, {
        actorType: 'ADMIN',
        actorId: String(adminId),
        action:
          auditAction === 'ROLLBACK'
            ? 'SUBSCRIPTION_PLAN_ROLLED_BACK'
            : 'SUBSCRIPTION_PLAN_UPDATED',
        entityType: 'SUBSCRIPTION_PLAN',
        entityId: String(planId),
        beforeData: beforeSnapshot,
        afterData: afterSnapshot,
        metadata: {
          fromVersion: currentItem.version,
          toVersion: nextVersion,
          changedFields,
          effectiveAt: targetEffectiveAtIso,
          reason,
        },
        now,
      });

      return this.mapPlanRowToAdminItemDto(updatedRow);
    }).then(async (updatedItem) => {
      if (updatedItem.code === 'FREE' || updatedItem.tier === 'FREE') {
        await this.syncDefaultFreeQuotaToSvc1(
          updatedItem.benefits.maxRecipients,
        );
      }
      return updatedItem;
    });
  }

  private validateAndNormalizeBankLogoUrlOrThrow(
    logoUrl: unknown,
  ): string | null {
    if (
      logoUrl === undefined ||
      logoUrl === null ||
      (typeof logoUrl === 'string' && logoUrl.trim() === '')
    ) {
      return null;
    }
    if (!isValidBankLogoUrl(logoUrl)) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_BANK_LOGO_URL',
        message: 'logoUrl bắt buộc là URL https:// hợp lệ.',
      });
    }
    return String(logoUrl).trim();
  }

  private parseAdminBankAuditTrail(raw: unknown): AdminBankAuditEntryDto[] {
    const arr =
      typeof raw === 'string'
        ? (() => {
            try {
              const parsed: unknown = JSON.parse(raw);
              return Array.isArray(parsed) ? parsed : [];
            } catch {
              return [];
            }
          })()
        : Array.isArray(raw)
          ? raw
          : [];

    const entries: AdminBankAuditEntryDto[] = [];
    for (const entry of arr) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const rec = entry as Record<string, unknown>;
      const rawAction = String(rec.action ?? 'UPDATED').toUpperCase();
      let action: AdminBankAuditEntryDto['action'] = 'UPDATED';
      if (rawAction === 'CREATED' || rawAction === 'CREATE') {
        action = 'CREATED';
      } else if (rawAction === 'ENABLED') {
        action = 'ENABLED';
      } else if (rawAction === 'DISABLED') {
        action = 'DISABLED';
      } else if (rawAction === 'DELETED' || rawAction === 'SOFT_DELETE') {
        action = 'DELETED';
      }
      entries.push({
        version:
          typeof rec.version === 'number'
            ? Math.max(1, rec.version)
            : typeof rec.toVersion === 'number'
              ? Math.max(1, rec.toVersion)
              : 1,
        action,
        actor:
          typeof rec.actor === 'string'
            ? rec.actor
            : typeof rec.actorAdminId === 'number'
              ? `admin:${rec.actorAdminId}`
              : 'admin:0',
        at:
          typeof rec.at === 'string'
            ? rec.at
            : typeof rec.changedAt === 'string'
              ? rec.changedAt
              : new Date(0).toISOString(),
        note: typeof rec.note === 'string' ? rec.note : null,
        before:
          rec.before && typeof rec.before === 'object'
            ? (rec.before as Record<string, unknown>)
            : null,
        after:
          rec.after && typeof rec.after === 'object'
            ? (rec.after as Record<string, unknown>)
            : null,
      });
    }
    return entries;
  }

  private mapSupportedBankRowToAdminBankDto(
    row: SupportedBankRow,
  ): AdminBankItemDto {
    const bankBin = String(row.bank_bin);
    const nowIso = new Date().toISOString();
    const rawSource =
      typeof row.source === 'string' && row.source.trim().length > 0
        ? row.source.trim().toUpperCase()
        : 'MANUAL_ADMIN_ENTRY';
    const source: SupportedBankSource = isSupportedBankDbSource(rawSource)
      ? rawSource
      : 'MANUAL_ADMIN_ENTRY';
    const auditMetadata =
      row.audit_metadata && typeof row.audit_metadata === 'object'
        ? { ...row.audit_metadata }
        : {};
    const auditTrail = this.parseAdminBankAuditTrail(row.audit_trail);

    return {
      id: Number(row.id),
      bankBin,
      bankCode: row.bank_code.trim(),
      bankName: row.bank_name.trim(),
      shortName: row.short_name ? row.short_name.trim() : null,
      logoUrl: row.logo_url ? row.logo_url.trim() : null,
      provider: (row.provider || 'VIETQR').trim().toUpperCase(),
      source,
      enabled: Boolean(row.enabled),
      supportsWithdrawal:
        typeof row.supports_withdrawal === 'boolean'
          ? row.supports_withdrawal
          : true,
      displayOrder: Number(row.display_order ?? 100),
      note: row.note ?? null,
      version: Math.max(1, Number(row.version ?? 1)),
      createdBy: row.created_by ?? null,
      updatedBy: row.updated_by ?? null,
      deletedAt: toIsoOrNull(row.deleted_at),
      createdAt: toIsoOrNull(row.created_at) ?? nowIso,
      updatedAt: toIsoOrNull(row.updated_at) ?? nowIso,
      auditMetadata,
      auditTrail,
    };
  }

  private resolveAndValidateAdminBankBin(rawBankBin: unknown): string {
    if (typeof rawBankBin !== 'string') {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_BANK_BIN',
        message:
          'bankBin bắt buộc là chuỗi 6..12 chữ số (giữ nguyên chữ số 0 ở đầu).',
      });
    }
    const normalized = normalizeBankBinString(rawBankBin);
    if (!normalized) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_BANK_BIN',
        message: 'bankBin bắt buộc chỉ gồm 6..12 chữ số (ví dụ "970436").',
      });
    }
    return normalized;
  }

  async listAdminBanks(
    query: AdminListBanksQueryDto = {},
  ): Promise<AdminBankListResponseDto> {
    const allRows = await this.subscriptionRepository.findAllSupportedBanks(
      this.dataSource.manager,
      { includeDeleted: Boolean(query.includeDeleted) },
    );

    const mapped = allRows
      .map((row) => this.mapSupportedBankRowToAdminBankDto(row))
      .sort(
        (a, b) =>
          a.displayOrder - b.displayOrder || a.bankBin.localeCompare(b.bankBin),
      );

    const normalizedSearch =
      typeof query.search === 'string' && query.search.trim().length > 0
        ? query.search.trim().toLowerCase()
        : null;

    const filtered = mapped.filter((item) => {
      if (query.enabled !== undefined && item.enabled !== query.enabled) {
        return false;
      }
      if (
        query.supportsWithdrawal !== undefined &&
        item.supportsWithdrawal !== query.supportsWithdrawal
      ) {
        return false;
      }
      if (normalizedSearch !== null) {
        const hit =
          item.bankBin.toLowerCase().includes(normalizedSearch) ||
          item.bankCode.toLowerCase().includes(normalizedSearch) ||
          item.bankName.toLowerCase().includes(normalizedSearch) ||
          (item.shortName ?? '').toLowerCase().includes(normalizedSearch) ||
          (item.note ?? '').toLowerCase().includes(normalizedSearch);
        if (!hit) {
          return false;
        }
      }
      return true;
    });

    return {
      items: filtered,
      total: filtered.length,
      enabledCount: filtered.filter((b) => b.enabled && !b.deletedAt).length,
      withdrawalEnabledCount: filtered.filter(
        (b) => b.enabled && b.supportsWithdrawal && !b.deletedAt,
      ).length,
    };
  }

  async uploadAdminBankLogo(
    adminId: number,
    file: UploadedMultipartVideoFile | undefined,
  ): Promise<UploadAdminBankLogoResponseDto> {
    this.assertValidPositiveUserId(adminId);
    if (!this.cloudinaryVideoService) {
      throw new ServiceUnavailableException({
        errorCode: 'CLOUDINARY_NOT_CONFIGURED',
        message: 'Dịch vụ lưu trữ ảnh logo ngân hàng chưa được khởi tạo.',
      });
    }
    return this.cloudinaryVideoService.uploadBankLogo(file);
  }

  async createAdminBank(
    adminId: number,
    dto: AdminCreateBankDto,
  ): Promise<AdminBankItemDto> {
    this.assertValidPositiveUserId(adminId);
    const bankBin = this.resolveAndValidateAdminBankBin(dto.bankBin);
    const bankCode = String(dto.bankCode ?? '')
      .trim()
      .toUpperCase();
    const bankName = String(dto.bankName ?? '').trim();
    if (!bankCode || !bankName) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_BANK_FIELDS',
        message: 'bankCode và bankName không được để trống.',
      });
    }

    const shortName =
      typeof dto.shortName === 'string' && dto.shortName.trim().length > 0
        ? dto.shortName.trim()
        : null;
    const logoUrl = this.validateAndNormalizeBankLogoUrlOrThrow(dto.logoUrl);
    const provider =
      typeof dto.provider === 'string' && dto.provider.trim().length > 0
        ? dto.provider.trim().toUpperCase().slice(0, 30)
        : 'VIETQR';
    const rawSource =
      typeof dto.source === 'string' && dto.source.trim().length > 0
        ? dto.source.trim().toUpperCase()
        : 'MANUAL_ADMIN_ENTRY';
    const source: SupportedBankSource = isSupportedBankDbSource(rawSource)
      ? rawSource
      : 'MANUAL_ADMIN_ENTRY';
    const enabled = dto.enabled ?? true;
    const supportsWithdrawal = dto.supportsWithdrawal ?? true;
    const displayOrder =
      typeof dto.displayOrder === 'number' && Number.isFinite(dto.displayOrder)
        ? Math.min(10000, Math.max(0, Math.trunc(dto.displayOrder)))
        : 100;
    const note =
      typeof dto.note === 'string' && dto.note.trim().length > 0
        ? dto.note.trim()
        : null;
    const now = new Date();
    const actor = `admin:${adminId}`;

    return this.inTransaction(async (manager) => {
      const existing = await this.subscriptionRepository.findSupportedBankByBin(
        manager,
        bankBin,
        { includeDeleted: true },
      );
      if (existing) {
        throw new ConflictException({
          statusCode: 409,
          errorCode: 'SUPPORTED_BANK_ALREADY_EXISTS',
          message: `Ngân hàng với bankBin '${bankBin}' đã tồn tại trong danh mục.`,
        });
      }

      const auditEntry: AdminBankAuditEntryDto = {
        version: 1,
        action: 'CREATED',
        actor,
        at: now.toISOString(),
        note,
        before: null,
        after: {
          bankBin,
          bankCode,
          bankName,
          shortName,
          logoUrl,
          provider,
          source,
          enabled,
          supportsWithdrawal,
          displayOrder,
        },
      };

      const inserted =
        await this.subscriptionRepository.insertAdminSupportedBank(manager, {
          bankBin,
          bankCode,
          bankName,
          shortName,
          logoUrl,
          provider,
          providerSupported: false,
          verifiedAt: null,
          source,
          enabled,
          supportsWithdrawal,
          supportsAutoRenew: false,
          displayOrder,
          note,
          existingMandatePolicy: 'PAUSE_RENEWAL_NOTIFY_USER',
          auditMetadata: { createdVia: 'ADMIN_BANKS_API' },
          auditTrail: [auditEntry],
          verifiedBy: null,
          createdBy: actor,
          updatedBy: actor,
          now,
        });

      await this.subscriptionRepository.insertBillingAuditLog(manager, {
        actorType: 'ADMIN',
        actorId: String(adminId),
        action: 'SUPPORTED_BANK_CREATED',
        entityType: 'SUPPORTED_BANK',
        entityId: String(inserted.id),
        beforeData: null,
        afterData: auditEntry.after ?? {},
        metadata: { bankBin },
        now,
      });

      return this.mapSupportedBankRowToAdminBankDto(inserted);
    });
  }

  async updateAdminBank(
    adminId: number,
    bankId: number,
    dto: AdminUpdateBankDto,
  ): Promise<AdminBankItemDto> {
    this.assertValidPositiveUserId(adminId);
    if (!Number.isSafeInteger(bankId) || bankId < 1) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_BANK_ID',
        message: 'bankId phải là số nguyên dương.',
      });
    }

    const now = new Date();
    const actor = `admin:${adminId}`;

    return this.inTransaction(async (manager) => {
      const existing = await this.subscriptionRepository.findSupportedBankById(
        manager,
        bankId,
        { includeDeleted: true },
      );
      if (!existing) {
        throw new NotFoundException({
          statusCode: 404,
          errorCode: 'SUPPORTED_BANK_NOT_FOUND',
          message: `Không tìm thấy ngân hàng #${bankId}.`,
        });
      }

      if (
        dto.bankBin !== undefined &&
        String(dto.bankBin).trim() !== String(existing.bank_bin)
      ) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'BANK_BIN_IMMUTABLE',
          message: 'Không được phép thay đổi bankBin của ngân hàng đã tạo.',
        });
      }

      const currentItem = this.mapSupportedBankRowToAdminBankDto(existing);
      const expectedVersion = dto.expectedVersion ?? dto.version;
      if (
        expectedVersion !== undefined &&
        expectedVersion !== currentItem.version
      ) {
        throw new ConflictException({
          statusCode: 409,
          errorCode: 'SUPPORTED_BANK_VERSION_CONFLICT',
          message: `Phiên bản ngân hàng không khớp (kỳ vọng ${expectedVersion}, hiện tại ${currentItem.version}).`,
        });
      }

      const nextBankCode =
        dto.bankCode !== undefined
          ? String(dto.bankCode).trim().toUpperCase()
          : currentItem.bankCode;
      const nextBankName =
        dto.bankName !== undefined
          ? String(dto.bankName).trim()
          : currentItem.bankName;
      if (!nextBankCode || !nextBankName) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'INVALID_BANK_FIELDS',
          message: 'bankCode và bankName không được để trống.',
        });
      }

      const nextShortName =
        dto.shortName !== undefined
          ? dto.shortName && dto.shortName.trim().length > 0
            ? dto.shortName.trim()
            : null
          : currentItem.shortName;
      const nextLogoUrl =
        dto.logoUrl !== undefined
          ? this.validateAndNormalizeBankLogoUrlOrThrow(dto.logoUrl)
          : currentItem.logoUrl;
      const nextProvider =
        dto.provider !== undefined && dto.provider.trim().length > 0
          ? dto.provider.trim().toUpperCase().slice(0, 30)
          : currentItem.provider;
      const nextSourceRaw =
        dto.source !== undefined && dto.source.trim().length > 0
          ? dto.source.trim().toUpperCase()
          : currentItem.source;
      const nextSource: SupportedBankSource = isSupportedBankDbSource(
        nextSourceRaw,
      )
        ? nextSourceRaw
        : isSupportedBankDbSource(currentItem.source)
          ? currentItem.source
          : 'MANUAL_ADMIN_ENTRY';
      const nextEnabled =
        dto.enabled !== undefined ? Boolean(dto.enabled) : currentItem.enabled;
      const nextSupportsWithdrawal =
        dto.supportsWithdrawal !== undefined
          ? Boolean(dto.supportsWithdrawal)
          : currentItem.supportsWithdrawal;
      const nextDisplayOrder =
        dto.displayOrder !== undefined
          ? Math.min(10000, Math.max(0, Math.trunc(dto.displayOrder)))
          : currentItem.displayOrder;
      const nextNote =
        dto.note !== undefined
          ? dto.note && dto.note.trim().length > 0
            ? dto.note.trim()
            : null
          : currentItem.note;

      let action: AdminBankAuditEntryDto['action'] = 'UPDATED';
      if (dto.enabled !== undefined && dto.enabled !== currentItem.enabled) {
        action = dto.enabled ? 'ENABLED' : 'DISABLED';
      }

      const nextVersion = currentItem.version + 1;
      const auditEntry: AdminBankAuditEntryDto = {
        version: nextVersion,
        action,
        actor,
        at: now.toISOString(),
        note: nextNote,
        before: {
          bankCode: currentItem.bankCode,
          bankName: currentItem.bankName,
          shortName: currentItem.shortName,
          logoUrl: currentItem.logoUrl,
          enabled: currentItem.enabled,
          supportsWithdrawal: currentItem.supportsWithdrawal,
          displayOrder: currentItem.displayOrder,
        },
        after: {
          bankCode: nextBankCode,
          bankName: nextBankName,
          shortName: nextShortName,
          logoUrl: nextLogoUrl,
          enabled: nextEnabled,
          supportsWithdrawal: nextSupportsWithdrawal,
          displayOrder: nextDisplayOrder,
        },
      };

      const nextTrail = [...currentItem.auditTrail, auditEntry];
      const updated =
        await this.subscriptionRepository.updateAdminSupportedBankWithVersion(
          manager,
          {
            id: bankId,
            expectedVersion: currentItem.version,
            bankCode: nextBankCode,
            bankName: nextBankName,
            shortName: nextShortName,
            logoUrl: nextLogoUrl,
            provider: nextProvider,
            providerSupported: false,
            verifiedAt: null,
            source: nextSource,
            enabled: nextEnabled,
            supportsWithdrawal: nextSupportsWithdrawal,
            supportsAutoRenew: false,
            deletedAt: nextEnabled
              ? null
              : existing.deleted_at
                ? new Date(existing.deleted_at)
                : null,
            displayOrder: nextDisplayOrder,
            note: nextNote,
            existingMandatePolicy: 'PAUSE_RENEWAL_NOTIFY_USER',
            auditMetadata: currentItem.auditMetadata,
            auditTrail: nextTrail,
            verifiedBy: null,
            updatedBy: actor,
            now,
          },
        );

      if (!updated) {
        throw new ConflictException({
          statusCode: 409,
          errorCode: 'SUPPORTED_BANK_VERSION_CONFLICT',
          message: 'Bản ghi ngân hàng vừa được cập nhật bởi phiên khác.',
        });
      }

      await this.subscriptionRepository.insertBillingAuditLog(manager, {
        actorType: 'ADMIN',
        actorId: String(adminId),
        action: 'SUPPORTED_BANK_UPDATED',
        entityType: 'SUPPORTED_BANK',
        entityId: String(bankId),
        beforeData: auditEntry.before ?? null,
        afterData: auditEntry.after ?? {},
        metadata: { bankBin: currentItem.bankBin },
        now,
      });

      return this.mapSupportedBankRowToAdminBankDto(updated);
    });
  }

  async bulkUpsertAdminBanks(
    adminId: number,
    dto: AdminBulkUpsertBanksDto,
  ): Promise<AdminBulkUpsertBanksResponseDto> {
    this.assertValidPositiveUserId(adminId);
    const items: AdminBankItemDto[] = [];
    let createdCount = 0;
    let updatedCount = 0;

    for (const bankDto of dto.banks) {
      const bankBin = this.resolveAndValidateAdminBankBin(bankDto.bankBin);
      const existing = await this.subscriptionRepository.findSupportedBankByBin(
        this.dataSource.manager,
        bankBin,
        { includeDeleted: true },
      );

      if (existing) {
        const updated = await this.updateAdminBank(
          adminId,
          Number(existing.id),
          {
            bankCode: bankDto.bankCode,
            bankName: bankDto.bankName,
            shortName: bankDto.shortName,
            logoUrl: bankDto.logoUrl,
            provider: bankDto.provider,
            source: bankDto.source,
            enabled: bankDto.enabled,
            supportsWithdrawal: bankDto.supportsWithdrawal,
            displayOrder: bankDto.displayOrder,
            note: bankDto.note,
          },
        );
        items.push(updated);
        updatedCount += 1;
      } else {
        const created = await this.createAdminBank(adminId, bankDto);
        items.push(created);
        createdCount += 1;
      }
    }

    return {
      totalProcessed: items.length,
      createdCount,
      updatedCount,
      items,
    };
  }

  async deleteAdminBank(
    adminId: number,
    bankId: number,
  ): Promise<AdminDeleteBankResponseDto> {
    this.assertValidPositiveUserId(adminId);
    if (!Number.isSafeInteger(bankId) || bankId < 1) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_BANK_ID',
        message: 'bankId phải là số nguyên dương.',
      });
    }

    const now = new Date();
    const actor = `admin:${adminId}`;

    return this.inTransaction(async (manager) => {
      const existing = await this.subscriptionRepository.findSupportedBankById(
        manager,
        bankId,
        { includeDeleted: true },
      );
      if (!existing) {
        throw new NotFoundException({
          statusCode: 404,
          errorCode: 'SUPPORTED_BANK_NOT_FOUND',
          message: `Không tìm thấy ngân hàng #${bankId}.`,
        });
      }

      const currentItem = this.mapSupportedBankRowToAdminBankDto(existing);
      const bankBin = currentItem.bankBin;
      const bankCode = currentItem.bankCode;
      const refs =
        await this.subscriptionRepository.countSupportedBankReferences(
          manager,
          bankBin,
          bankCode,
        );

      const hasReferences =
        refs.linkedMandateCount > 0 ||
        refs.linkedUserBankAccountCount > 0 ||
        refs.linkedWithdrawalCount > 0;

      if (hasReferences) {
        const nextTrail: AdminBankAuditEntryDto[] = [
          ...currentItem.auditTrail,
          {
            version: currentItem.version + 1,
            action: 'DELETED',
            actor,
            at: now.toISOString(),
            note: 'Soft-deleted due to linked bank accounts or historical transactions',
            before: {
              enabled: currentItem.enabled,
              deletedAt: currentItem.deletedAt,
            },
            after: { enabled: false, deletedAt: now.toISOString() },
          },
        ];

        await this.subscriptionRepository.updateAdminSupportedBankWithVersion(
          manager,
          {
            id: bankId,
            expectedVersion: currentItem.version,
            bankCode: currentItem.bankCode,
            bankName: currentItem.bankName,
            shortName: currentItem.shortName,
            logoUrl: currentItem.logoUrl,
            provider: currentItem.provider,
            providerSupported: false,
            verifiedAt: null,
            source: currentItem.source,
            enabled: false,
            supportsWithdrawal: false,
            supportsAutoRenew: false,
            deletedAt: now,
            displayOrder: currentItem.displayOrder,
            note: currentItem.note,
            existingMandatePolicy: 'PAUSE_RENEWAL_NOTIFY_USER',
            auditMetadata: currentItem.auditMetadata,
            auditTrail: nextTrail,
            verifiedBy: null,
            updatedBy: actor,
            now,
          },
        );

        await this.subscriptionRepository.insertBillingAuditLog(manager, {
          actorType: 'ADMIN',
          actorId: String(adminId),
          action: 'SUPPORTED_BANK_SOFT_DELETED',
          entityType: 'SUPPORTED_BANK',
          entityId: String(bankId),
          beforeData: {
            bankBin,
            bankCode,
            enabled: currentItem.enabled,
          },
          afterData: {
            enabled: false,
            deletedAt: now.toISOString(),
          },
          metadata: { ...refs },
          now,
        });

        return {
          id: bankId,
          bankBin,
          bankCode,
          deletionMode: 'SOFT_DELETED',
          linkedUserBankAccountCount: refs.linkedUserBankAccountCount,
          linkedWithdrawalCount: refs.linkedWithdrawalCount,
          deletedAt: now.toISOString(),
        };
      }

      await this.subscriptionRepository.hardDeleteSupportedBank(
        manager,
        bankId,
      );

      await this.subscriptionRepository.insertBillingAuditLog(manager, {
        actorType: 'ADMIN',
        actorId: String(adminId),
        action: 'SUPPORTED_BANK_HARD_DELETED',
        entityType: 'SUPPORTED_BANK',
        entityId: String(bankId),
        beforeData: {
          bankBin,
          bankCode,
          enabled: currentItem.enabled,
        },
        afterData: { deleted: true },
        metadata: { ...refs },
        now,
      });

      return {
        id: bankId,
        bankBin,
        bankCode,
        deletionMode: 'HARD_DELETED',
        linkedUserBankAccountCount: 0,
        linkedWithdrawalCount: 0,
        deletedAt: null,
      };
    });
  }
}
