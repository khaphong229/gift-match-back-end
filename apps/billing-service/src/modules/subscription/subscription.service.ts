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
import { VerifiedWebhookContext } from '../../common/guards/billing-request.type';
import { constantTimeEqualString } from '../../common/guards/guard.util';
import { sha256Hex } from '../../common/guards/webhook-verifiers';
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
  TingeeGatewayPaymentStatus,
  TingeeGatewayWebhookDto,
  TingeeGatewayWebhookResponseDto,
} from './dto/tingee-gateway-webhook.dto';
import {
  DirectDebitSupportedBankItemDto,
  DirectDebitSupportedBanksResponseDto,
  evaluateSupportedBankEligibility,
  normalizeBankBinString,
  SupportedBankEligibilityOptions,
  SupportedBankSource,
} from './dto/direct-debit-bank.dto';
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
  SupportedBankRow,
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
      if (found.bankBin !== undefined && found.bankBin !== null) {
        await this.assertSupportedDirectDebitBank(found.bankBin, manager);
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
    if (activeMandate.bankBin !== undefined && activeMandate.bankBin !== null) {
      await this.assertSupportedDirectDebitBank(activeMandate.bankBin, manager);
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

  private resolveSupportedBankEligibilityOptions(): SupportedBankEligibilityOptions {
    const appCfg = this.configService?.get('app', { infer: true });
    const isProduction =
      appCfg?.isProduction ?? process.env.NODE_ENV === 'production';
    const rawWhitelist = process.env.TINGEE_DIRECT_DEBIT_WHITELIST_BINS;
    let merchantWhitelistBins: string[] | null = null;
    if (typeof rawWhitelist === 'string' && rawWhitelist.trim().length > 0) {
      merchantWhitelistBins = rawWhitelist
        .split(',')
        .map((bin) => normalizeBankBinString(bin))
        .filter((bin): bin is string => bin !== null);
    }
    return {
      isProduction,
      merchantWhitelistBins,
    };
  }

  private mapSupportedBankRowToDto(
    row: SupportedBankRow,
  ): DirectDebitSupportedBankItemDto {
    const normalizedSource = row.source
      .trim()
      .toUpperCase() as SupportedBankSource;
    const nowIso = new Date().toISOString();
    return {
      bankBin: String(row.bank_bin),
      bankCode: row.bank_code.trim(),
      bankName: row.bank_name.trim(),
      shortName: row.short_name ? row.short_name.trim() : null,
      logoUrl: row.logo_url ? row.logo_url.trim() : null,
      provider: (row.provider || 'TINGEE').trim().toUpperCase(),
      providerSupported: true,
      verifiedAt: toIsoOrNull(row.verified_at) ?? nowIso,
      source: normalizedSource,
      enabled: true,
      displayOrder: Number(row.display_order),
      version: Math.max(1, Number(row.version ?? 1)),
      isTestFixture: normalizedSource === 'TEST_ONLY',
      audit: {
        verifiedBy: row.verified_by ?? null,
        updatedBy: row.updated_by ?? null,
        updatedAt: toIsoOrNull(row.updated_at) ?? nowIso,
      },
    };
  }

  /**
   * `GET /api/v1/subscriptions/direct-debit/banks`:
   * - Chỉ trả các ngân hàng trong bảng `supported_bank` được Tingee chứng nhận hỗ trợ Direct Debit cho merchant
   *   (`provider_supported = true`, `verified_at IS NOT NULL`, `source` hợp lệ) VÀ được admin bật (`enabled = true`).
   * - CẤM suy diễn hỗ trợ Direct Debit từ API `GET /v1/get-banks` (danh sách ngân hàng Banking/VA chung).
   * - Giữ nguyên `bankBin` dạng chuỗi có chữ số `0` ở đầu (ví dụ `'01201001'`), không ép kiểu số nguyên.
   * - Ở Production tuyệt đối loại bỏ các dòng `source = 'TEST_ONLY'`.
   * - Nếu chưa có whitelist ngân hàng Direct Debit thật cho merchant, trả danh sách rỗng `banks: []` kèm `providerBlocker` rõ ràng.
   */
  async getDirectDebitSupportedBanks(): Promise<DirectDebitSupportedBanksResponseDto> {
    const options = this.resolveSupportedBankEligibilityOptions();
    const tingeeCfg = this.configService?.get('tingee', { infer: true });
    const environment: 'uat' | 'production' =
      tingeeCfg?.environment ?? (options.isProduction ? 'production' : 'uat');

    const allRows = await this.subscriptionRepository.findAllSupportedBanks(
      this.dataSource.manager,
    );

    const eligibleBanks = allRows
      .filter((row) => evaluateSupportedBankEligibility(row, options).eligible)
      .map((row) => this.mapSupportedBankRowToDto(row))
      .sort(
        (a, b) =>
          a.displayOrder - b.displayOrder || a.bankBin.localeCompare(b.bankBin),
      );

    const hasCertifiedProductionBank = eligibleBanks.some(
      (b) => !b.isTestFixture,
    );
    const whitelistReady = hasCertifiedProductionBank;

    let providerBlocker: string | null = null;
    if (eligibleBanks.length === 0) {
      providerBlocker =
        'BLOCKED_MISSING_TINGEE_DIRECT_DEBIT_WHITELIST: Chưa có danh sách ngân hàng Direct Debit được Tingee chứng nhận cho merchant. Hệ thống không suy diễn từ GET /v1/get-banks và không tạo dữ liệu giả Production.';
    } else if (!hasCertifiedProductionBank) {
      providerBlocker =
        'BLOCKED_MISSING_TINGEE_DIRECT_DEBIT_WHITELIST: Chỉ đang có dữ liệu TEST_ONLY phục vụ kiểm thử; chưa có whitelist ngân hàng Direct Debit thật từ Tingee cho Production.';
    }

    return {
      banks: eligibleBanks,
      total: eligibleBanks.length,
      provider: 'TINGEE',
      environment,
      whitelistReady,
      providerBlocker,
    };
  }

  /**
   * Kiểm tra fail-closed một `bankBin` có đủ điều kiện Direct Debit cho merchant hay không.
   * - Từ chối nếu `bankBin` không phải chuỗi chữ số hợp lệ (hoặc bị ép kiểu mất số 0 đầu).
   * - Từ chối với `400 UNSUPPORTED_DIRECT_DEBIT_BANK` nếu ngân hàng không tồn tại, bị admin tắt (`enabled = false`),
   *   chưa được Tingee chứng nhận (`provider_supported = false` / `verified_at = null`), suy từ `/v1/get-banks`,
   *   hoặc là `TEST_ONLY` trong môi trường Production.
   */
  async assertSupportedDirectDebitBank(
    bankBinInput: unknown,
    manager?: EntityManager,
  ): Promise<DirectDebitSupportedBankItemDto> {
    const normalizedBin = normalizeBankBinString(bankBinInput);
    if (!normalizedBin) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_BIN',
        message:
          'bankBin bắt buộc là chuỗi chữ số hợp lệ (6..12 chữ số, giữ nguyên chữ số 0 ở đầu).',
      });
    }

    const em = manager ?? this.dataSource.manager;
    const row = await this.subscriptionRepository.findSupportedBankByBin(
      em,
      normalizedBin,
    );
    if (!row) {
      throw new BadRequestException({
        errorCode: 'UNSUPPORTED_DIRECT_DEBIT_BANK',
        reasonCode: 'UNKNOWN_BANK_BIN',
        bankBin: normalizedBin,
        message: `Ngân hàng có BIN '${normalizedBin}' chưa nằm trong danh sách Direct Debit được chứng nhận cho merchant.`,
      });
    }

    const options = this.resolveSupportedBankEligibilityOptions();
    const check = evaluateSupportedBankEligibility(row, options);
    if (!check.eligible) {
      throw new BadRequestException({
        errorCode: 'UNSUPPORTED_DIRECT_DEBIT_BANK',
        reasonCode: check.reasonCode,
        bankBin: normalizedBin,
        message: `Ngân hàng có BIN '${normalizedBin}' không đủ điều kiện Direct Debit (${check.reasonCode}).`,
      });
    }

    return this.mapSupportedBankRowToDto(row);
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

  private normalizeWebhookPaymentStatus(
    rawStatus: string | undefined,
    rawCode: string | undefined,
  ): TingeeGatewayPaymentStatus {
    if (rawStatus !== undefined && rawStatus.trim().length > 0) {
      const s = rawStatus.trim().toUpperCase();
      let normalized: TingeeGatewayPaymentStatus;
      if (s === 'SUCCESS' || s === 'PAID' || s === 'COMPLETED' || s === '00') {
        normalized = 'SUCCESS';
      } else if (s === 'EXPIRED' || s === 'TIMEOUT') {
        normalized = 'EXPIRED';
      } else if (s === 'CANCELLED' || s === 'CANCELED') {
        normalized = 'CANCELLED';
      } else if (s === 'FAILED' || s === 'ERROR' || s === 'DECLINED') {
        normalized = 'FAILED';
      } else if (s === 'PENDING' || s === 'PROCESSING') {
        normalized = 'PENDING';
      } else {
        throw new BadRequestException({
          errorCode: 'WEBHOOK_INVALID_PAYMENT_STATUS',
          message: `Trạng thái thanh toán webhook '${rawStatus}' không hợp lệ.`,
        });
      }

      if (
        rawCode !== undefined &&
        rawCode.trim().length > 0 &&
        normalized === 'SUCCESS' &&
        rawCode.trim() !== '00'
      ) {
        throw new BadRequestException({
          errorCode: 'WEBHOOK_STATUS_CODE_CONFLICT',
          message: `Mã code '${rawCode}' mâu thuẫn với trạng thái '${rawStatus}'.`,
        });
      }
      return normalized;
    }

    if (rawCode !== undefined && rawCode.trim().length > 0) {
      if (rawCode.trim() === '00') {
        return 'SUCCESS';
      }
      throw new BadRequestException({
        errorCode: 'WEBHOOK_INVALID_PAYMENT_STATUS',
        message: `Mã code webhook '${rawCode}' không xác định được trạng thái thanh toán.`,
      });
    }

    return 'SUCCESS';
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
        expiresAt: new Date(
          baseTime.getTime() + cycleDays * 24 * 60 * 60 * 1000,
        ),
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

      const subscriptionId =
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
      activatedSubId = subscriptionId;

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
      expiresAt,
      subscriptionId: activatedSubId,
      outboxEventId,
    };
  }

  /**
   * `POST /api/v1/payments/tingee/gateway-webhook`:
   * 1. Chữ ký HMAC-SHA512 trên rawBody + timestamp đã được xác minh tại `WebhookSignatureGuard` (`@SignedWebhook('TINGEE')`).
   * 2. Kiểm tra merchant (`clientId`/`merchantId` constant-time), `currency = VND`, `orderCode`, `providerTxId`, `amountPaid === tx.amount`, `paymentStatus`.
   * 3. Ghi Inbox unique (`source`, `message_id`), khoá dòng `payment_transaction` (`FOR UPDATE`), xử lý `SUCCESS` đúng 1 lần, kích hoạt `user_subscription` 1 lần, ghi `outbox_event` (`dedupe_key` unique).
   * 4. Nếu callback `EXPIRED`/`CANCELLED`/`FAILED` đến trễ sau `SUCCESS` (`PAID`/`PAID_PENDING_SYNC`): KHÔNG thu hồi gói của user, lưu conflict vào `payment_data.reconciliationConflicts` để đối soát.
   * 5. Nếu đồng bộ `SVC-1` thất bại: lưu `PAID_PENDING_SYNC` + `outbox_event` `FAILED` để retry an toàn, KHÔNG rollback tiền đã nhận.
   */
  async handleTingeeGatewayWebhook(
    body: TingeeGatewayWebhookDto,
    webhookCtx?: VerifiedWebhookContext,
  ): Promise<TingeeGatewayWebhookResponseDto> {
    const expectedClientId =
      this.configService?.get('tingee', { infer: true })?.clientId?.trim() ??
      '';
    const incomingMerchant = (
      body.clientId ??
      body.merchantId ??
      webhookCtx?.merchantId ??
      ''
    ).trim();

    if (
      incomingMerchant.length > 0 &&
      expectedClientId.length > 0 &&
      !constantTimeEqualString(incomingMerchant, expectedClientId)
    ) {
      throw new BadRequestException({
        errorCode: 'WEBHOOK_MERCHANT_MISMATCH',
        message:
          'clientId/merchantId trong webhook không khớp với cấu hình merchant.',
      });
    }

    if (
      body.currency !== undefined &&
      body.currency.trim().toUpperCase() !== 'VND'
    ) {
      throw new BadRequestException({
        errorCode: 'WEBHOOK_CURRENCY_MISMATCH',
        message: `Đơn vị tiền tệ '${body.currency}' không hợp lệ (chỉ hỗ trợ VND).`,
      });
    }

    const orderCode = (body.orderCode ?? body.orderId ?? '').trim();
    if (!orderCode) {
      throw new BadRequestException({
        errorCode: 'ORDER_CODE_REQUIRED',
        message: 'Webhook bắt buộc phải có orderCode hoặc orderId.',
      });
    }

    const paymentStatus = this.normalizeWebhookPaymentStatus(
      body.paymentStatus ?? body.status,
      body.code,
    );
    const providerTxId =
      (body.providerTxId ?? body.transactionId ?? '').trim() || null;

    if (paymentStatus === 'SUCCESS' && !providerTxId) {
      throw new BadRequestException({
        errorCode: 'WEBHOOK_PROVIDER_TX_ID_REQUIRED',
        message:
          'Webhook SUCCESS bắt buộc phải có providerTxId hoặc transactionId.',
      });
    }

    const rawAmount = body.amountPaid ?? body.amount;
    const hasAmount = rawAmount !== undefined && rawAmount !== null;
    const numericAmount = hasAmount ? Number(rawAmount) : null;

    const rawPayload: Record<string, unknown> = { ...body };
    const payloadHash =
      webhookCtx?.payloadHash ??
      sha256Hex(webhookCtx?.rawBodyText ?? JSON.stringify(body));
    const inboxSource = 'TINGEE_GATEWAY';
    const inboxMessageId =
      body.eventId && body.eventId.trim().length > 0
        ? body.eventId.trim()
        : providerTxId
          ? `${orderCode}:${paymentStatus}:${providerTxId}`
          : `${orderCode}:${paymentStatus}:${payloadHash.slice(0, 32)}`;

    type PreCheckResult =
      | { kind: 'NOT_FOUND' }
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
        const tx =
          await this.subscriptionRepository.findPaymentByOrderCodeForUpdate(
            manager,
            orderCode,
          );
        if (!tx) {
          return { kind: 'NOT_FOUND' };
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
              messageType: `TINGEE_${paymentStatus}`,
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
        const isAmountInvalid =
          (paymentStatus === 'SUCCESS' &&
            (numericAmount === null ||
              !Number.isFinite(numericAmount) ||
              numericAmount !== expectedAmount)) ||
          (numericAmount !== null &&
            (!Number.isFinite(numericAmount) ||
              numericAmount !== expectedAmount));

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
              receivedAmount: numericAmount,
              source: inboxSource,
            },
          );
          await this.subscriptionRepository.upsertInboxMessage(manager, {
            source: inboxSource,
            messageId: inboxMessageId,
            messageType: `TINGEE_${paymentStatus}`,
            payloadHash,
            payload: rawPayload,
            signatureVerified: true,
            status: 'FAILED',
            lastError: 'WEBHOOK_AMOUNT_MISMATCH',
          });
          return {
            kind: 'AMOUNT_MISMATCH',
            expectedAmount,
            actualAmount: numericAmount,
          };
        }

        const currentStatus = tx.status.trim().toUpperCase();

        // Đã PAID hoặc PAID_PENDING_SYNC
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
                messageType: 'TINGEE_SUCCESS',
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
              messageType: 'TINGEE_SUCCESS',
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

          // Callback EXPIRED / CANCELLED / FAILED / PENDING đến trễ sau khi đơn đã SUCCESS -> KHÔNG đảo ngược quyền!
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
            messageType: `TINGEE_${paymentStatus}`,
            payloadHash,
            payload: rawPayload,
            signatureVerified: true,
            status: 'IGNORED',
            lastError: `LATE_${paymentStatus}_CALLBACK_AFTER_${currentStatus}`,
          });
          return {
            kind: 'LATE_CALLBACK_IGNORED',
            tx,
          };
        }

        // Đơn chưa PAID và nhận trạng thái kết thúc EXPIRED / CANCELLED / FAILED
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
              messageType: `TINGEE_${paymentStatus}`,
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

          if (currentStatus === paymentStatus) {
            await this.subscriptionRepository.upsertInboxMessage(manager, {
              source: inboxSource,
              messageId: inboxMessageId,
              messageType: `TINGEE_${paymentStatus}`,
              payloadHash,
              payload: rawPayload,
              signatureVerified: true,
              status: 'PROCESSED',
            });
            return {
              kind: 'IDEMPOTENT_TERMINAL',
              tx,
              terminalStatus: currentStatus,
              reconciliationRequired: false,
            };
          }

          await this.subscriptionRepository.recordPaymentReconciliationConflict(
            manager,
            tx.id,
            {
              detectedAt: new Date().toISOString(),
              reason: `CONFLICTING_TERMINAL_STATUS_${paymentStatus}_AFTER_${currentStatus}`,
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
            messageType: `TINGEE_${paymentStatus}`,
            payloadHash,
            payload: rawPayload,
            signatureVerified: true,
            status: 'IGNORED',
            lastError: 'CONFLICTING_TERMINAL_STATUS',
          });
          return {
            kind: 'IDEMPOTENT_TERMINAL',
            tx,
            terminalStatus: currentStatus,
            reconciliationRequired: true,
          };
        }

        if (paymentStatus === 'PENDING') {
          await this.subscriptionRepository.upsertInboxMessage(manager, {
            source: inboxSource,
            messageId: inboxMessageId,
            messageType: 'TINGEE_PENDING',
            payloadHash,
            payload: rawPayload,
            signatureVerified: true,
            status: 'IGNORED',
          });
          return { kind: 'PENDING_ACK', tx };
        }

        // paymentStatus === 'SUCCESS'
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

    if (preCheck.kind === 'NOT_FOUND') {
      throw new BadRequestException({
        errorCode: 'ORDER_CODE_NOT_FOUND',
        message: `Không tìm thấy giao dịch với mã đơn '${orderCode}'.`,
      });
    }

    if (preCheck.kind === 'DUPLICATE_PROVIDER_TX_ID') {
      throw new ConflictException({
        errorCode: 'DUPLICATE_PROVIDER_TX_ID',
        message: `Mã giao dịch provider '${providerTxId}' đã được sử dụng cho đơn hàng '${preCheck.claimedByOrderCode}'.`,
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
        message: 'Already processed',
        status:
          preCheck.inboxStatus === 'IGNORED' &&
          (st === 'PAID' || st === 'PAID_PENDING_SYNC') &&
          paymentStatus !== 'SUCCESS'
            ? 'IGNORED_LATE_CALLBACK'
            : 'ALREADY_PROCESSED_IDEMPOTENT',
        orderCode: preCheck.tx.order_code,
        providerTxId: preCheck.tx.provider_tx_id ?? providerTxId,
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
        message: 'Already processed',
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        orderCode: preCheck.tx.order_code,
        providerTxId: preCheck.tx.provider_tx_id ?? providerTxId,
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
        message: 'Late callback ignored; paid entitlement preserved',
        status: 'IGNORED_LATE_CALLBACK',
        orderCode: preCheck.tx.order_code,
        providerTxId: preCheck.tx.provider_tx_id ?? providerTxId,
        subscriptionStatus: st,
        idempotentReplay: true,
        reconciliationRequired: true,
        outboxEventId: null,
      };
    }

    if (preCheck.kind === 'TERMINAL_RECORDED') {
      return {
        code: '00',
        message: 'Terminal status recorded',
        status: 'TERMINAL_STATUS_RECORDED',
        orderCode: preCheck.tx.order_code,
        providerTxId,
        subscriptionStatus: preCheck.terminalStatus,
        idempotentReplay: false,
        reconciliationRequired: false,
        outboxEventId: null,
      };
    }

    if (preCheck.kind === 'IDEMPOTENT_TERMINAL') {
      return {
        code: '02',
        message: 'Already processed',
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        orderCode: preCheck.tx.order_code,
        providerTxId: preCheck.tx.provider_tx_id ?? providerTxId,
        subscriptionStatus: preCheck.terminalStatus,
        idempotentReplay: true,
        reconciliationRequired: preCheck.reconciliationRequired,
        outboxEventId: null,
      };
    }

    if (preCheck.kind === 'PENDING_ACK') {
      return {
        code: '00',
        message: 'Pending status acknowledged',
        status: 'PENDING_ACKNOWLEDGED',
        orderCode: preCheck.tx.order_code,
        providerTxId,
        subscriptionStatus: 'PENDING',
        idempotentReplay: false,
        reconciliationRequired: false,
        outboxEventId: null,
      };
    }

    // READY_TO_ACTIVATE: kích hoạt gói + ghi Inbox + ghi Outbox + đồng bộ SVC-1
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
        message: 'Already processed',
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        orderCode: preCheck.tx.order_code,
        providerTxId: preCheck.tx.provider_tx_id ?? providerTxId,
        subscriptionStatus: activation.paymentStatus,
        idempotentReplay: true,
        reconciliationRequired: false,
        outboxEventId: activation.outboxEventId,
      };
    }

    return {
      code: '00',
      message: 'Success',
      status: 'PROCESSED',
      orderCode: preCheck.tx.order_code,
      providerTxId,
      subscriptionStatus: activation.paymentStatus,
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

  async handleLegacyWebhook(
    body: LegacyPaymentWebhookDto,
    webhookCtx?: VerifiedWebhookContext,
  ): Promise<LegacyWebhookResult> {
    const manager = this.dataSource.manager;
    const resolvedProviderTxId =
      (body.providerTxId ?? body.transactionId ?? '').trim() || undefined;
    const resolvedOrderCode = (body.orderCode ?? body.orderId ?? '').trim();

    if (resolvedProviderTxId) {
      const existingByProviderTx =
        await this.subscriptionRepository.findPaymentByProviderTxId(
          manager,
          resolvedProviderTxId,
        );
      if (existingByProviderTx) {
        if (
          resolvedOrderCode &&
          existingByProviderTx.order_code !== resolvedOrderCode
        ) {
          throw new ConflictException({
            errorCode: 'DUPLICATE_PROVIDER_TX_ID',
            message: `Mã giao dịch provider '${resolvedProviderTxId}' đã thuộc về đơn hàng khác.`,
          });
        }
        if (
          existingByProviderTx.status === 'PAID' ||
          existingByProviderTx.status === 'PAID_PENDING_SYNC'
        ) {
          return {
            status: 'ALREADY_PROCESSED_IDEMPOTENT',
            providerTxId: resolvedProviderTxId,
          };
        }
      }
    }

    const tx = resolvedOrderCode
      ? await this.subscriptionRepository.findPaymentByOrderCode(
          manager,
          resolvedOrderCode,
        )
      : null;
    if (!tx) {
      throw new BadRequestException({
        errorCode: 'ORDER_CODE_NOT_FOUND',
        message: `Không tìm thấy giao dịch với nội dung chuyển khoản '${body.orderCode}'`,
      });
    }

    const rawAmount = body.amountPaid ?? body.amount;
    if (
      rawAmount !== undefined &&
      rawAmount !== null &&
      Number(rawAmount) !== Number(tx.amount)
    ) {
      await this.subscriptionRepository.recordPaymentReconciliationConflict(
        manager,
        tx.id,
        {
          detectedAt: new Date().toISOString(),
          reason: `LEGACY_WEBHOOK_AMOUNT_MISMATCH: expected=${Number(tx.amount)}, actual=${Number(rawAmount)}`,
          orderCode: tx.order_code,
          existingStatus: tx.status,
          incomingStatus: body.status ?? 'SUCCESS',
          existingProviderTxId: tx.provider_tx_id,
          incomingProviderTxId: resolvedProviderTxId ?? null,
          expectedAmount: Number(tx.amount),
          receivedAmount: Number(rawAmount),
          source: webhookCtx?.provider ?? 'LEGACY_WEBHOOK',
        },
      );
      throw new BadRequestException({
        errorCode: 'WEBHOOK_AMOUNT_MISMATCH',
        message: `Số tiền thanh toán (${Number(rawAmount)}) không khớp với giá trị đơn hàng (${Number(tx.amount)} VND).`,
      });
    }

    const incomingStatus = body.status
      ? this.normalizeWebhookPaymentStatus(body.status, undefined)
      : 'SUCCESS';

    if (tx.status === 'PAID' || tx.status === 'PAID_PENDING_SYNC') {
      if (incomingStatus !== 'SUCCESS') {
        await this.subscriptionRepository.recordPaymentReconciliationConflict(
          manager,
          tx.id,
          {
            detectedAt: new Date().toISOString(),
            reason: `LATE_${incomingStatus}_AFTER_${tx.status}`,
            orderCode: tx.order_code,
            existingStatus: tx.status,
            incomingStatus,
            existingProviderTxId: tx.provider_tx_id,
            incomingProviderTxId: resolvedProviderTxId ?? null,
            expectedAmount: Number(tx.amount),
            receivedAmount:
              rawAmount !== undefined ? Number(rawAmount) : Number(tx.amount),
            source: webhookCtx?.provider ?? 'LEGACY_WEBHOOK',
          },
        );
      }
      return {
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        providerTxId: resolvedProviderTxId ?? tx.provider_tx_id ?? undefined,
      };
    }

    if (
      incomingStatus === 'EXPIRED' ||
      incomingStatus === 'CANCELLED' ||
      incomingStatus === 'FAILED'
    ) {
      await this.subscriptionRepository.updatePaymentTerminalStatus(
        manager,
        tx.id,
        incomingStatus,
      );
      return {
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        providerTxId: resolvedProviderTxId ?? tx.provider_tx_id ?? undefined,
      };
    }

    const inboxSource = webhookCtx?.provider ?? 'LEGACY_WEBHOOK';
    const inboxMessageId =
      body.eventId ??
      webhookCtx?.eventId ??
      (resolvedProviderTxId
        ? `${tx.order_code}:SUCCESS:${resolvedProviderTxId}`
        : undefined);

    const activation = await this.activateVerifiedPayment(tx, {
      providerTxId: resolvedProviderTxId ?? null,
      amountPaid: Number(rawAmount ?? tx.amount),
      rawPayload: { ...body },
      inboxSource,
      inboxMessageId,
      payloadHash: webhookCtx?.payloadHash,
    });

    if (activation.alreadyProcessed) {
      return {
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        providerTxId: resolvedProviderTxId ?? tx.provider_tx_id ?? undefined,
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
