import { randomBytes, randomUUID } from 'node:crypto';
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
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { getServiceUrl, ResilientHttpService } from '@app/common';
import { redactAdminSensitiveData } from '../../common/utils/admin-redaction.util';
import { computeNextSubscriptionCycleEnd } from '../../common/utils/date.util';
import {
  decryptMandateSecret,
  encryptMandateSecret,
  isEncryptedMandateSecret,
  maskBankAccount,
  maskPhoneNumber,
  normalizeVietnamPhoneNumber,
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
import { constantTimeEqualString } from '../../common/guards/guard.util';
import { sha256Hex } from '../../common/guards/webhook-verifiers';
import { BillingConfig } from '../../config/billing-config.type';
import {
  TingeeCertifiedDirectDebitBankFeedItem,
  TingeeDirectDebitAdapter,
} from '../payments/adapters/tingee-direct-debit.adapter';
import {
  CoinLedgerService,
  pgErrorCode,
  REASON_SUBSCRIPTION_BONUS,
} from '../wallet/coin-ledger.service';
import {
  CheckoutOrderDetailResponseDto,
  CheckoutPaymentLinkDto,
  CheckoutReconciliationInfoDto,
  CheckoutSubscriptionDto,
  CheckoutSubscriptionResponseDto,
  DirectDebitAttemptDto,
  GetCheckoutOrderQueryDto,
} from './dto/checkout-subscription.dto';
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
  DirectDebitExistingMandatePolicy,
  DirectDebitSupportedBankItemDto,
  DirectDebitSupportedBanksResponseDto,
  evaluateSupportedBankEligibility,
  isCertifiedDirectDebitSource,
  isForbiddenBankingVaSourceOrEndpoint,
  isSupportedBankDbSource,
  isValidBankLogoUrl,
  normalizeBankBinString,
  normalizeManualAdminBankSourceAlias,
  SupportedBankEligibilityOptions,
  SupportedBankSource,
} from './dto/direct-debit-bank.dto';
import {
  AdminBankItemDto,
  AdminBankListResponseDto,
  AdminBulkUpsertBanksDto,
  AdminBulkUpsertBanksResponseDto,
  AdminCreateBankDto,
  AdminCreateDirectDebitBankDto,
  AdminDeleteBankResponseDto,
  AdminDirectDebitBankAuditEntryDto,
  AdminDirectDebitBankItemDto,
  AdminDirectDebitBankListResponseDto,
  AdminDirectDebitSyncMode,
  AdminListBanksQueryDto,
  AdminListDirectDebitBanksQueryDto,
  AdminSyncDirectDebitBanksDto,
  AdminSyncDirectDebitBanksResponseDto,
  AdminUpdateBankDto,
  AdminUpdateDirectDebitBankDto,
} from './dto/admin-direct-debit-bank.dto';
import {
  AuthorizeDirectDebitMandateDto,
  AuthorizeDirectDebitMandateResponseDto,
  DirectDebitActivationSource,
  DirectDebitChargeConfirmationState,
  DirectDebitMandateStatus,
  DirectDebitMandateStatusResponseDto,
  GetDirectDebitMandateStatusQueryDto,
  TingeeDirectDebitWebhookDto,
  UnlinkDirectDebitMandateDto,
  UnlinkDirectDebitMandateResponseDto,
} from './dto/direct-debit-mandate.dto';
import {
  SubscriptionRenewalItemResultDto,
  SubscriptionRenewalOutcome,
  TriggerSubscriptionRenewalDto,
  TriggerSubscriptionRenewalResponseDto,
} from './dto/subscription-renewal.dto';
import {
  CancelSubscriptionDto,
  CancelSubscriptionResponseDto,
  ChangeSubscriptionPlanDto,
  ChangeSubscriptionPlanResponseDto,
  StartSubscriptionTrialDto,
  SubscriptionPlanChangeQuoteDto,
  SubscriptionTrialResponseDto,
  UpdateSubscriptionAutoRenewDto,
  UpdateSubscriptionAutoRenewResponseDto,
  UpdateSubscriptionPaymentMethodDto,
  UpdateSubscriptionPaymentMethodResponseDto,
} from './dto/subscription-self-service.dto';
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
  AdminBillingCycle,
  AdminCreateSubscriptionPlanDto,
  AdminListSubscriptionPlansQueryDto,
  AdminSubscriptionPlanAuditEntryDto,
  AdminSubscriptionPlanItemDto,
  AdminSubscriptionPlanListResponseDto,
  AdminUpdateSubscriptionPlanDto,
} from './dto/admin-subscription-plan.dto';
import {
  BillingPaymentProviderAdapter,
  CheckoutPaymentMethod,
  normalizePaymentMethod,
  normalizePaymentProvider,
  normalizeStoredPaymentProvider,
  ProviderVerificationStatus,
  SupportedPaymentProvider,
} from './payment-provider.adapter';
import { TingeeWebhookRouter } from './tingee-webhook.router';
import {
  buildPlanEntitlementSnapshot,
  computeCheckoutFingerprint,
  DEFAULT_TIER_FEATURES,
  extractMaskedMandate,
  extractMaskedPaymentMethod,
  mapPlanCodeToTier,
  mapPlanFeaturesToCamelCase,
  mapPlanFeaturesToSnakeCaseDb,
  maskSensitiveIdentifier,
  PLAN_CODE_TO_TIER_MAP,
  SubscriptionEntitlementSnapshot,
  SubscriptionPlanCatalogItem,
  SubscriptionTier,
} from './subscription-entitlement.policy';
import {
  DirectDebitMandateRecord,
  DirectDebitMandateRow,
  PaymentTransactionJoinedRow,
  PlanRow,
  SubscriptionRenewalAttemptRow,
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
  private readonly ledgerService: CoinLedgerService;
  private readonly webhookRouter = new TingeeWebhookRouter();
  private readonly subscriptionRenewalLocks = new Map<number, Promise<void>>();
  private readonly adminBankSyncIdempotencyCache = new Map<
    string,
    {
      fingerprint: string;
      response: AdminSyncDirectDebitBanksResponseDto;
    }
  >();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly resilientHttp: ResilientHttpService,
    @Optional()
    paymentProviderAdapter?: BillingPaymentProviderAdapter,
    @Optional()
    private readonly configService?: ConfigService<BillingConfig, true>,
    @Optional()
    private readonly tingeeDirectDebitAdapter?: TingeeDirectDebitAdapter,
    @Optional()
    coinLedger?: CoinLedgerService,
  ) {
    this.providerAdapter =
      paymentProviderAdapter ??
      new BillingPaymentProviderAdapter(resilientHttp, configService);
    this.ledgerService = coinLedger ?? new CoinLedgerService();

    // Đăng ký đúng 1 handler cho mỗi loại sự kiện webhook Tingee ('register' | 'transaction')
    this.webhookRouter.registerHandler('register', (payload, webhookCtx) =>
      this.processTingeeRegisterWebhookPayload(payload, webhookCtx),
    );
    this.webhookRouter.registerHandler('transaction', (payload, webhookCtx) =>
      this.processTingeeTransactionWebhookPayload(
        payload as unknown as TingeeGatewayWebhookDto,
        webhookCtx,
      ),
    );
  }

  getWebhookRouter(): TingeeWebhookRouter {
    return this.webhookRouter;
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

  private async verifyActiveMandateForOwner(
    manager: EntityManager,
    userId: number,
    provider: SupportedPaymentProvider,
    requestedMandateId?: string,
  ): Promise<
    DirectDebitMandateRecord & {
      subscriptionId?: string | null;
      decryptedTokenRef?: string | null;
    }
  > {
    const trimmedId = requestedMandateId?.trim();
    const userDbMandates =
      await this.subscriptionRepository.findUserDirectDebitMandates(
        manager,
        userId,
      );

    if (trimmedId) {
      const dbRow =
        userDbMandates.find((m) => m.id === trimmedId) ??
        (await this.subscriptionRepository.findDirectDebitMandateById(
          manager,
          trimmedId,
        ));

      if (dbRow) {
        if (Number(dbRow.user_id) !== userId) {
          throw new ForbiddenException({
            errorCode: 'FORBIDDEN_MANDATE_OWNER',
            message:
              'Mandate không thuộc quyền sở hữu của chủ tài khoản hiện tại.',
          });
        }
        if (dbRow.status !== 'ACTIVE') {
          throw new BadRequestException({
            errorCode: 'INACTIVE_MANDATE',
            message: `Mandate '${trimmedId}' đang ở trạng thái '${dbRow.status}', bắt buộc phải là ACTIVE.`,
          });
        }
        await this.assertSupportedDirectDebitBank(
          String(dbRow.bank_bin),
          manager,
        );
        const decryptedTokenRef =
          dbRow.encrypted_token_ref &&
          isEncryptedMandateSecret(dbRow.encrypted_token_ref)
            ? decryptMandateSecret(
                dbRow.encrypted_token_ref,
                this.resolveMandateEncryptionKey(),
              )
            : null;
        return {
          mandateId: dbRow.id,
          userId,
          provider: 'TINGEE',
          status: 'ACTIVE',
          authorizedAt: toIsoOrNull(dbRow.activated_at ?? dbRow.created_at),
          bankBin: String(dbRow.bank_bin),
          bankCode: dbRow.bank_code,
          accountNumber: dbRow.masked_account ?? null,
          accountHolder: dbRow.account_holder_name ?? null,
          subscriptionId: dbRow.subscription_id ?? null,
          decryptedTokenRef,
        };
      }
    } else {
      const activeDbRow = userDbMandates.find((m) => m.status === 'ACTIVE');
      if (activeDbRow) {
        await this.assertSupportedDirectDebitBank(
          String(activeDbRow.bank_bin),
          manager,
        );
        const decryptedTokenRef =
          activeDbRow.encrypted_token_ref &&
          isEncryptedMandateSecret(activeDbRow.encrypted_token_ref)
            ? decryptMandateSecret(
                activeDbRow.encrypted_token_ref,
                this.resolveMandateEncryptionKey(),
              )
            : null;
        return {
          mandateId: activeDbRow.id,
          userId,
          provider: 'TINGEE',
          status: 'ACTIVE',
          authorizedAt: toIsoOrNull(
            activeDbRow.activated_at ?? activeDbRow.created_at,
          ),
          bankBin: String(activeDbRow.bank_bin),
          bankCode: activeDbRow.bank_code,
          accountNumber: activeDbRow.masked_account ?? null,
          accountHolder: activeDbRow.account_holder_name ?? null,
          subscriptionId: activeDbRow.subscription_id ?? null,
          decryptedTokenRef,
        };
      }
    }

    const allMandates =
      await this.subscriptionRepository.findAllMandates(manager);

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
        : `https://uat-qr.tingee.vn/vietqr/${tx.order_code}.png?amount=${Number(tx.amount)}`;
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
      userId: Number(tx.user_id),
      planCode: tx.plan_code.trim().toUpperCase(),
      amount: Number(tx.amount),
      currency: 'VND',
      provider: tx.provider,
      paymentMethod,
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
    options?: {
      forExistingActiveMandateRenewal?: boolean;
    },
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

    const eligibilityOptions = this.resolveSupportedBankEligibilityOptions();
    const check = evaluateSupportedBankEligibility(row, eligibilityOptions);
    if (!check.eligible) {
      const existingMandatePolicy = this.normalizeExistingMandatePolicy(
        row.existing_mandate_policy,
      );
      const inMerchantWhitelist =
        !Array.isArray(eligibilityOptions.merchantWhitelistBins) ||
        eligibilityOptions.merchantWhitelistBins.length === 0 ||
        eligibilityOptions.merchantWhitelistBins.includes(normalizedBin);

      if (
        options?.forExistingActiveMandateRenewal === true &&
        check.reasonCode === 'ADMIN_DISABLED' &&
        existingMandatePolicy === 'ALLOW_EXISTING_ACTIVE_MANDATES' &&
        inMerchantWhitelist
      ) {
        return this.mapSupportedBankRowToDto(row);
      }

      throw new BadRequestException({
        errorCode: 'UNSUPPORTED_DIRECT_DEBIT_BANK',
        reasonCode: check.reasonCode,
        bankBin: normalizedBin,
        message: `Ngân hàng có BIN '${normalizedBin}' không đủ điều kiện Direct Debit (${check.reasonCode}).`,
      });
    }

    return this.mapSupportedBankRowToDto(row);
  }

  private resolveMandateEncryptionKey(): string {
    const envKey = process.env.BILLING_MANDATE_ENCRYPTION_KEY?.trim();
    if (envKey && envKey.length >= 16) {
      return envKey;
    }
    const secCfg = this.configService?.get('security', { infer: true });
    if (secCfg?.jwtSecret && secCfg.jwtSecret.trim().length >= 16) {
      return secCfg.jwtSecret.trim();
    }
    const tingeeCfg = this.configService?.get('tingee', { infer: true });
    const revealedTingeeSecret = tingeeCfg?.secretToken?.reveal()?.trim();
    if (revealedTingeeSecret && revealedTingeeSecret.length >= 16) {
      return revealedTingeeSecret;
    }
    const appCfg = this.configService?.get('app', { infer: true });
    const isProduction =
      appCfg?.isProduction ?? process.env.NODE_ENV === 'production';
    if (isProduction) {
      throw new ServiceUnavailableException({
        errorCode: 'MANDATE_ENCRYPTION_KEY_NOT_CONFIGURED',
        message:
          'Chưa cấu hình khóa mã hoá at-rest BILLING_MANDATE_ENCRYPTION_KEY trên môi trường Production.',
      });
    }
    return 'billing-mandate-local-test-fallback-key-2026';
  }

  private mapMandateRowToAuthorizeResponse(
    row: DirectDebitMandateRow,
    replayed: boolean,
  ): AuthorizeDirectDebitMandateResponseDto {
    return {
      mandateId: row.id,
      provider: 'TINGEE',
      providerRequestId: row.provider_request_id,
      status: row.status,
      bankBin: String(row.bank_bin),
      bankCode: row.bank_code,
      bankName: row.bank_name,
      maskedPhone: row.masked_phone,
      maskedAccount: row.masked_account ?? null,
      authorizationUrl: row.authorization_url ?? null,
      requiresAccountConfirmationPerCharge: Boolean(
        row.requires_account_confirmation_per_charge,
      ),
      chargeConfirmationState: row.charge_confirmation_state,
      requiresReconciliation: Boolean(row.requires_reconciliation),
      createdAt: toIsoOrNull(row.created_at) ?? new Date().toISOString(),
      expiresAt: toIsoOrNull(row.expires_at),
      replayed,
    };
  }

  private mapMandateRowToStatusResponse(
    row: DirectDebitMandateRow | null,
  ): DirectDebitMandateStatusResponseDto {
    if (!row) {
      return {
        hasMandate: false,
        mandateId: null,
        provider: null,
        providerRequestId: null,
        status: 'NONE',
        activationSource: null,
        bankBin: null,
        bankCode: null,
        bankName: null,
        maskedPhone: null,
        maskedAccount: null,
        authorizationUrl: null,
        requiresAccountConfirmationPerCharge: true,
        chargeConfirmationState: 'NOT_APPLICABLE',
        requiresReconciliation: false,
        lastReconciliationError: null,
        activatedAt: null,
        revokedAt: null,
        expiresAt: null,
        updatedAt: null,
      };
    }

    return {
      hasMandate: true,
      mandateId: row.id,
      provider: 'TINGEE',
      providerRequestId: row.provider_request_id,
      status: row.status,
      activationSource: row.activation_source ?? null,
      bankBin: String(row.bank_bin),
      bankCode: row.bank_code,
      bankName: row.bank_name,
      maskedPhone: row.masked_phone,
      maskedAccount: row.masked_account ?? null,
      authorizationUrl: row.authorization_url ?? null,
      requiresAccountConfirmationPerCharge: Boolean(
        row.requires_account_confirmation_per_charge,
      ),
      chargeConfirmationState: row.charge_confirmation_state,
      requiresReconciliation: Boolean(row.requires_reconciliation),
      lastReconciliationError: row.last_reconciliation_error ?? null,
      activatedAt: toIsoOrNull(row.activated_at),
      revokedAt: toIsoOrNull(row.revoked_at),
      expiresAt: toIsoOrNull(row.expires_at),
      updatedAt: toIsoOrNull(row.updated_at),
    };
  }

  /**
   * `POST /api/v1/subscriptions/direct-debit/authorize`:
   * - Xác thực chủ sở hữu từ JWT (`userId`).
   * - Kiểm tra `bankBin` thuộc danh sách `supported_bank` được chứng nhận Direct Debit (bảo toàn số `0` đầu).
   * - Kiểm tra `phone` hợp lệ và mã hoá `AES-256-GCM` (`enc:v1:...`), chỉ trả về `maskedPhone`.
   * - Kiểm tra `returnUrl` thuộc `BILLING_RETURN_URL_ALLOWED_HOSTS`.
   * - Tạo `providerRequestId`, gọi Tingee `registerDirectDebit`, lưu mandate ở trạng thái `PENDING`, trả `authorizationUrl`.
   * - Tuyệt đối KHÔNG trả `tokenRef`, `subscriptionId` hay số điện thoại/tài khoản thô cho FE.
   */
  async authorizeDirectDebitMandate(
    userId: number,
    dto: AuthorizeDirectDebitMandateDto,
    idempotencyKeyHeader?: string,
  ): Promise<AuthorizeDirectDebitMandateResponseDto> {
    const bankInfo = await this.assertSupportedDirectDebitBank(dto.bankBin);

    const normalizedPhone = normalizeVietnamPhoneNumber(dto.phone);
    if (!normalizedPhone) {
      throw new BadRequestException({
        errorCode: 'INVALID_PHONE_NUMBER',
        message:
          'Số điện thoại đăng ký Direct Debit không hợp lệ (bắt buộc 10 chữ số chuẩn nhà mạng Việt Nam).',
      });
    }

    const validatedReturnUrl = validateReturnUrl(
      dto.returnUrl,
      this.buildReturnUrlPolicy(),
    );
    if (!validatedReturnUrl) {
      throw new BadRequestException({
        errorCode: 'INVALID_RETURN_URL',
        message: 'returnUrl bắt buộc là URL hợp lệ trong danh sách cho phép.',
      });
    }

    const idempotencyKey = this.resolveIdempotencyKey(
      dto.idempotencyKey,
      idempotencyKeyHeader,
    );
    const requestFingerprint = sha256Hex(
      `${userId}:${bankInfo.bankBin}:${normalizedPhone}:${validatedReturnUrl}`,
    );

    const existingUserMandates =
      await this.subscriptionRepository.findUserDirectDebitMandates(
        this.dataSource.manager,
        userId,
      );

    if (idempotencyKey) {
      const matchedByIdempotency = existingUserMandates.find(
        (m) =>
          m.audit_metadata &&
          typeof m.audit_metadata === 'object' &&
          m.audit_metadata.idempotencyKey === idempotencyKey,
      );
      if (matchedByIdempotency) {
        const prevFp =
          typeof matchedByIdempotency.audit_metadata?.requestFingerprint ===
          'string'
            ? matchedByIdempotency.audit_metadata.requestFingerprint
            : null;
        if (prevFp && prevFp !== requestFingerprint) {
          throw new ConflictException({
            errorCode: 'IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
            message:
              'Idempotency-Key đã được sử dụng với tham số khởi tạo mandate khác.',
          });
        }
        return this.mapMandateRowToAuthorizeResponse(
          matchedByIdempotency,
          true,
        );
      }
    }

    const existingActiveSameBank = existingUserMandates.find(
      (m) =>
        m.status === 'ACTIVE' &&
        String(m.bank_bin) === String(bankInfo.bankBin),
    );
    if (existingActiveSameBank) {
      throw new ConflictException({
        errorCode: 'MANDATE_ALREADY_ACTIVE',
        message: `Tài khoản đã có uỷ quyền Direct Debit đang ACTIVE tại ngân hàng ${bankInfo.bankCode} (${bankInfo.bankBin}).`,
      });
    }

    const now = new Date();
    const providerRequestId = randomUUID();
    const expiresAt = new Date(now.getTime() + 30 * 60 * 1000);
    const accountHolderName =
      typeof dto.accountHolderName === 'string' &&
      dto.accountHolderName.trim().length > 0
        ? dto.accountHolderName.trim()
        : null;

    let subscriptionId: string | null = null;
    let authorizationUrl: string | null = null;

    if (this.tingeeDirectDebitAdapter?.isConfigured) {
      const providerReturnUrl =
        this.resolveProviderHttpsReturnUrl(validatedReturnUrl);
      const registerRes = await this.tingeeDirectDebitAdapter.registerMandate({
        requestId: providerRequestId,
        bankBin: bankInfo.bankBin,
        phone: normalizedPhone,
        accountName: accountHolderName ?? undefined,
        returnUrl: providerReturnUrl,
      });
      subscriptionId = registerRes.subscriptionId ?? null;
      authorizationUrl = registerRes.redirectUrl ?? null;
    } else {
      const appCfg = this.configService?.get('app', { infer: true });
      const isProduction =
        appCfg?.isProduction ?? process.env.NODE_ENV === 'production';
      if (isProduction) {
        throw new ServiceUnavailableException({
          errorCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
          message:
            'Cổng thanh toán TINGEE Direct Debit chưa được cấu hình đầy đủ trên môi trường Production.',
        });
      }
      authorizationUrl = `https://uat-open-api.tingee.vn/direct-debit/authorize/${providerRequestId}`;
    }

    const encryptionKey = this.resolveMandateEncryptionKey();
    const encryptedPhone = encryptMandateSecret(normalizedPhone, encryptionKey);
    const maskedPhone = maskPhoneNumber(normalizedPhone);

    const inserted = await this.inTransaction(async (manager) => {
      return await this.subscriptionRepository.insertDirectDebitMandate(
        manager,
        {
          userId,
          provider: 'TINGEE',
          providerRequestId,
          subscriptionId,
          encryptedTokenRef: null,
          encryptedPhone,
          maskedPhone,
          bankBin: bankInfo.bankBin,
          bankCode: bankInfo.bankCode,
          bankName: bankInfo.bankName,
          maskedAccount: null,
          accountHolderName,
          returnUrl: validatedReturnUrl,
          authorizationUrl,
          status: 'PENDING',
          activationSource: null,
          requiresAccountConfirmationPerCharge: true,
          chargeConfirmationState: 'AWAITING_ACCOUNT_CONFIRMATION',
          requiresReconciliation: false,
          expiresAt,
          auditMetadata: {
            idempotencyKey: idempotencyKey ?? null,
            requestFingerprint,
            initiatedByUserId: userId,
            initiatedAt: now.toISOString(),
          },
          createdAt: now,
        },
      );
    });

    return this.mapMandateRowToAuthorizeResponse(inserted, false);
  }

  /**
   * `GET /api/v1/subscriptions/direct-debit/status`:
   * - Chỉ chủ sở hữu (`userId` từ JWT) được đọc trạng thái mandate của mình (`403 FORBIDDEN_MANDATE_OWNER` nếu truy cập mandate của user khác).
   * - CẤM kích hoạt (`ACTIVE`) từ query params trên URL redirect của trình duyệt (`status`, `code`, `tokenRef`, `subscriptionId`).
   * - Nếu `refreshFromProvider = 'true'` và mandate có `subscriptionId` hợp lệ, truy vấn chính thức `get-subscription-status` của Tingee:
   *   chỉ kích hoạt nếu provider xác nhận `status === 'ACTIVE'` và mandate đã có `encrypted_token_ref` hợp lệ; hoặc hoàn tất đối soát `UNLINK_UNKNOWN -> REVOKED`.
   * - Tuyệt đối không trả `tokenRef`, `subscriptionId`, số điện thoại thô hay số tài khoản đầy đủ.
   */
  async getDirectDebitMandateStatus(
    userId: number,
    query?: GetDirectDebitMandateStatusQueryDto,
  ): Promise<DirectDebitMandateStatusResponseDto> {
    const manager = this.dataSource.manager;
    const requestedMandateId = query?.mandateId?.trim();
    const requestedProviderReqId = query?.providerRequestId?.trim();

    let target: DirectDebitMandateRow | null = null;

    if (requestedMandateId) {
      target = await this.subscriptionRepository.findDirectDebitMandateById(
        manager,
        requestedMandateId,
      );
      if (!target) {
        const legacyMandates =
          await this.subscriptionRepository.findAllMandates(manager);
        const legacyFound = legacyMandates.find(
          (m) => m.mandateId === requestedMandateId,
        );
        if (legacyFound) {
          if (legacyFound.userId !== userId) {
            throw new ForbiddenException({
              errorCode: 'FORBIDDEN_MANDATE_OWNER',
              message:
                'Mandate không thuộc quyền sở hữu của chủ tài khoản hiện tại.',
            });
          }
          return {
            hasMandate: true,
            mandateId: legacyFound.mandateId,
            provider: 'TINGEE',
            providerRequestId: null,
            status:
              (legacyFound.status as DirectDebitMandateStatus) || 'ACTIVE',
            activationSource: 'SIGNED_REGISTER_WEBHOOK',
            bankBin: legacyFound.bankBin ?? null,
            bankCode: legacyFound.bankCode ?? null,
            bankName: legacyFound.bankCode ?? null,
            maskedPhone: '******',
            maskedAccount: maskBankAccount(legacyFound.accountNumber),
            authorizationUrl: null,
            requiresAccountConfirmationPerCharge: true,
            chargeConfirmationState: 'AWAITING_ACCOUNT_CONFIRMATION',
            requiresReconciliation: false,
            lastReconciliationError: null,
            activatedAt: legacyFound.authorizedAt ?? null,
            revokedAt: null,
            expiresAt: null,
            updatedAt: legacyFound.authorizedAt ?? null,
          };
        }
        throw new NotFoundException({
          errorCode: 'MANDATE_NOT_FOUND',
          message: `Không tìm thấy mandate '${requestedMandateId}'.`,
        });
      }
      if (Number(target.user_id) !== userId) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_MANDATE_OWNER',
          message:
            'Mandate không thuộc quyền sở hữu của chủ tài khoản hiện tại.',
        });
      }
    } else if (requestedProviderReqId) {
      target =
        await this.subscriptionRepository.findDirectDebitMandateByProviderRequestId(
          manager,
          'TINGEE',
          requestedProviderReqId,
        );
      if (!target) {
        throw new NotFoundException({
          errorCode: 'MANDATE_NOT_FOUND',
          message: `Không tìm thấy mandate với providerRequestId '${requestedProviderReqId}'.`,
        });
      }
      if (Number(target.user_id) !== userId) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_MANDATE_OWNER',
          message:
            'Mandate không thuộc quyền sở hữu của chủ tài khoản hiện tại.',
        });
      }
    } else {
      const userMandates =
        await this.subscriptionRepository.findUserDirectDebitMandates(
          manager,
          userId,
        );
      target = userMandates[0] ?? null;
    }

    if (!target) {
      return this.mapMandateRowToStatusResponse(null);
    }

    // Mọi query param từ redirect trình duyệt (`status`, `code`, `tokenRef`, `subscriptionId`) bị bỏ qua hoàn toàn!
    const hasUntrustedRedirectAttempt = Boolean(
      query?.status || query?.code || query?.tokenRef || query?.subscriptionId,
    );
    if (hasUntrustedRedirectAttempt) {
      this.logger.warn(
        `Ignored untrusted browser redirect params on GET /direct-debit/status for mandateId=${target.id}`,
      );
    }

    const shouldRefreshFromProvider =
      query?.refreshFromProvider?.trim().toLowerCase() === 'true';

    if (
      shouldRefreshFromProvider &&
      this.tingeeDirectDebitAdapter?.isConfigured &&
      target.subscription_id &&
      (target.status === 'PENDING' || target.status === 'UNLINK_UNKNOWN')
    ) {
      try {
        let decryptedToken: string | undefined;
        if (
          target.encrypted_token_ref &&
          isEncryptedMandateSecret(target.encrypted_token_ref)
        ) {
          decryptedToken = decryptMandateSecret(
            target.encrypted_token_ref,
            this.resolveMandateEncryptionKey(),
          );
        }
        const statusRes =
          await this.tingeeDirectDebitAdapter.getSubscriptionStatus({
            requestId: randomUUID(),
            subscriptionId: target.subscription_id,
            tokenRef: decryptedToken,
          });

        const now = new Date();
        if (
          target.status === 'PENDING' &&
          statusRes.status === 'ACTIVE' &&
          target.encrypted_token_ref &&
          isEncryptedMandateSecret(target.encrypted_token_ref)
        ) {
          const nextActivationSource: DirectDebitActivationSource =
            target.activation_source === 'SIGNED_REGISTER_WEBHOOK'
              ? 'SIGNED_WEBHOOK_AND_STATUS_API'
              : 'PROVIDER_STATUS_API';
          const updated = await this.inTransaction(
            async (txManager) =>
              await this.subscriptionRepository.updateDirectDebitMandate(
                txManager,
                target!.id,
                {
                  status: 'ACTIVE',
                  activationSource: nextActivationSource,
                  activatedAt: target!.activated_at
                    ? new Date(target!.activated_at)
                    : now,
                  requiresReconciliation: false,
                  lastReconciliationError: null,
                  updatedAt: now,
                },
              ),
          );
          if (updated) {
            target = updated;
          }
        } else if (
          target.status === 'UNLINK_UNKNOWN' &&
          statusRes.status === 'INACTIVE'
        ) {
          const updated = await this.inTransaction(
            async (txManager) =>
              await this.subscriptionRepository.updateDirectDebitMandate(
                txManager,
                target!.id,
                {
                  status: 'REVOKED',
                  revokedAt: now,
                  requiresReconciliation: false,
                  lastReconciliationError: null,
                  chargeConfirmationState: 'NOT_APPLICABLE',
                  updatedAt: now,
                },
              ),
          );
          if (updated) {
            target = updated;
          }
        }
      } catch (error: unknown) {
        this.logger.warn(
          `Provider getSubscriptionStatus refresh failed for mandateId=${target.id}: ${error instanceof Error ? error.message : 'UNKNOWN'}`,
        );
      }
    }

    return this.mapMandateRowToStatusResponse(target);
  }

  /**
   * `POST /api/v1/subscriptions/direct-debit/unlink`:
   * - Chỉ chủ sở hữu (`userId` từ JWT) được phép huỷ liên kết (`403 FORBIDDEN_MANDATE_OWNER` nếu khác chủ).
   * - Gọi `delete-subscription` của Tingee (nếu mandate có `subscription_id`).
   * - Nếu gọi provider bị timeout / lỗi mạng / 5xx không rõ kết quả:
   *   chuyển mandate sang `UNLINK_UNKNOWN` (`requiresReconciliation = true`), tắt `auto_renew = false` ngay lập tức để ngăn thu tiền kỳ tiếp theo,
   *   và ghi sự kiện đối soát.
   * - Khi xác nhận thành công: chuyển sang `REVOKED`.
   * - BẤT BIẾN: TUYỆT ĐỐI KHÔNG XOÁ hay thu hồi thời hạn gói thuê bao đã thanh toán (`user_subscription.status = 'ACTIVE'`, `expires_at` giữ nguyên).
   */
  async unlinkDirectDebitMandate(
    userId: number,
    dto?: UnlinkDirectDebitMandateDto,
  ): Promise<UnlinkDirectDebitMandateResponseDto> {
    const manager = this.dataSource.manager;
    const requestedMandateId = dto?.mandateId?.trim();
    const reason =
      dto?.reason && dto.reason.trim().length > 0
        ? dto.reason.trim()
        : 'USER_REQUESTED_UNLINK';

    let target: DirectDebitMandateRow | null = null;
    if (requestedMandateId) {
      target = await this.subscriptionRepository.findDirectDebitMandateById(
        manager,
        requestedMandateId,
      );
      if (!target) {
        throw new NotFoundException({
          errorCode: 'MANDATE_NOT_FOUND',
          message: `Không tìm thấy mandate '${requestedMandateId}'.`,
        });
      }
      if (Number(target.user_id) !== userId) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_MANDATE_OWNER',
          message:
            'Mandate không thuộc quyền sở hữu của chủ tài khoản hiện tại.',
        });
      }
    } else {
      const userMandates =
        await this.subscriptionRepository.findUserDirectDebitMandates(
          manager,
          userId,
        );
      target =
        userMandates.find(
          (m) =>
            m.status === 'ACTIVE' ||
            m.status === 'UNLINK_UNKNOWN' ||
            m.status === 'PENDING',
        ) ??
        userMandates[0] ??
        null;
      if (!target) {
        throw new NotFoundException({
          errorCode: 'MANDATE_NOT_FOUND',
          message: 'Không tìm thấy mandate Direct Debit nào của tài khoản.',
        });
      }
    }

    const now = new Date();
    if (target.status === 'REVOKED') {
      const subState = await this.inTransaction(
        async (txManager) =>
          await this.subscriptionRepository.disableUserSubscriptionAutoRenewForMandate(
            txManager,
            userId,
            target.id,
            'REVOKED',
            reason,
            now,
          ),
      );
      return {
        mandateId: target.id,
        status: 'REVOKED',
        requiresReconciliation: false,
        revokedAt: toIsoOrNull(target.revoked_at) ?? now.toISOString(),
        autoRenewDisabled: subState.autoRenewDisabled,
        paidSubscriptionPreserved: true,
        subscriptionExpiresAt: subState.subscriptionExpiresAt,
        message:
          'Mandate Direct Debit đã ở trạng thái REVOKED. Gói thuê bao đã thanh toán vẫn giữ nguyên hiệu lực.',
      };
    }

    let providerOutcome: 'CONFIRMED_REVOKED' | 'UNCERTAIN_TIMEOUT' =
      'CONFIRMED_REVOKED';
    let reconciliationErrorCode: string | null = null;

    if (this.tingeeDirectDebitAdapter?.isConfigured && target.subscription_id) {
      let decryptedToken: string | undefined;
      if (
        target.encrypted_token_ref &&
        isEncryptedMandateSecret(target.encrypted_token_ref)
      ) {
        decryptedToken = decryptMandateSecret(
          target.encrypted_token_ref,
          this.resolveMandateEncryptionKey(),
        );
      }

      try {
        const providerReturnUrl = target.return_url
          ? this.resolveProviderHttpsReturnUrl(target.return_url)
          : undefined;
        const delRes = await this.tingeeDirectDebitAdapter.cancelMandate({
          requestId: randomUUID(),
          subscriptionId: target.subscription_id,
          tokenRef: decryptedToken,
          returnUrl: providerReturnUrl,
        });
        if (!delRes.deleted) {
          providerOutcome = 'UNCERTAIN_TIMEOUT';
          reconciliationErrorCode = `PROVIDER_DELETE_NOT_CONFIRMED_${delRes.rawCode}`;
        }
      } catch (error: unknown) {
        providerOutcome = 'UNCERTAIN_TIMEOUT';
        if (error instanceof HttpException) {
          const resp = error.getResponse();
          const code =
            typeof resp === 'object' && resp !== null && 'errorCode' in resp
              ? String((resp as { errorCode: unknown }).errorCode)
              : `HTTP_${error.getStatus()}`;
          reconciliationErrorCode = code;
        } else {
          reconciliationErrorCode = 'PROVIDER_UNLINK_NETWORK_OR_TIMEOUT';
        }
      }
    }

    const nextStatus: 'REVOKED' | 'UNLINK_UNKNOWN' =
      providerOutcome === 'CONFIRMED_REVOKED' ? 'REVOKED' : 'UNLINK_UNKNOWN';
    const requiresReconciliation = nextStatus === 'UNLINK_UNKNOWN';

    const result = await this.inTransaction(async (txManager) => {
      const updatedMandate =
        await this.subscriptionRepository.updateDirectDebitMandate(
          txManager,
          target.id,
          {
            status: nextStatus,
            revokedAt: nextStatus === 'REVOKED' ? now : null,
            revokeReason: reason,
            requiresReconciliation,
            lastReconciliationError: reconciliationErrorCode,
            chargeConfirmationState: 'NOT_APPLICABLE',
            auditMetadata: {
              unlinkRequestedAt: now.toISOString(),
              unlinkReason: reason,
              unlinkOutcome: nextStatus,
              reconciliationErrorCode,
            },
            updatedAt: now,
          },
        );

      const subUpdate =
        await this.subscriptionRepository.disableUserSubscriptionAutoRenewForMandate(
          txManager,
          userId,
          target.id,
          nextStatus,
          reason,
          now,
        );

      if (requiresReconciliation) {
        await this.subscriptionRepository.insertOutboxEvent(txManager, {
          aggregateType: 'direct_debit_mandate',
          aggregateId: target.id,
          eventType: 'DIRECT_DEBIT_UNLINK_RECONCILIATION_REQUIRED',
          destination: 'tingee-direct-debit',
          dedupeKey: `dd-unlink-reconcile:${target.id}`,
          status: 'PENDING',
          lastError: reconciliationErrorCode,
          payload: {
            mandateId: target.id,
            userId,
            provider: target.provider,
            providerRequestId: target.provider_request_id,
            status: 'UNLINK_UNKNOWN',
            reason,
          },
          createdAt: now,
        });
      }

      return {
        updatedMandate: updatedMandate ?? target,
        subUpdate,
      };
    });

    return {
      mandateId: result.updatedMandate.id,
      status: nextStatus,
      requiresReconciliation,
      revokedAt:
        nextStatus === 'REVOKED'
          ? (toIsoOrNull(result.updatedMandate.revoked_at) ?? now.toISOString())
          : null,
      autoRenewDisabled: result.subUpdate.autoRenewDisabled,
      paidSubscriptionPreserved: true,
      subscriptionExpiresAt: result.subUpdate.subscriptionExpiresAt,
      message:
        nextStatus === 'REVOKED'
          ? 'Đã huỷ liên kết thu hộ tự động Direct Debit. Gói thuê bao đã thanh toán vẫn giữ nguyên hiệu lực đến hết kỳ.'
          : 'Yêu cầu huỷ liên kết đang chờ đối soát với cổng thanh toán (UNLINK_UNKNOWN) do phản hồi quá thời gian. Đã tắt tự động gia hạn và bảo toàn nguyên vẹn thời hạn gói đã thanh toán.',
    };
  }

  /**
   * `POST /api/v1/payments/tingee/direct-debit-webhook`:
   * Phân luồng sự kiện `type = 'register' | 'transaction'` qua `TingeeWebhookRouter`
   * (đảm bảo chỉ có duy nhất 1 handler được đăng ký cho mỗi loại sự kiện, không xử lý trùng lặp).
   */
  async handleTingeeDirectDebitWebhook(
    body: TingeeDirectDebitWebhookDto,
    webhookCtx?: VerifiedWebhookContext,
  ): Promise<TingeeGatewayWebhookResponseDto> {
    const rawPayload: Record<string, unknown> = { ...body };
    return await this.webhookRouter.dispatch(
      rawPayload,
      webhookCtx,
      'register',
    );
  }

  private async processTingeeRegisterWebhookPayload(
    payload: Record<string, unknown>,
    webhookCtx?: VerifiedWebhookContext,
  ): Promise<TingeeGatewayWebhookResponseDto> {
    const nestedData =
      typeof payload.data === 'object' &&
      payload.data !== null &&
      !Array.isArray(payload.data)
        ? (payload.data as Record<string, unknown>)
        : undefined;
    const nestedPayload =
      typeof payload.payload === 'object' &&
      payload.payload !== null &&
      !Array.isArray(payload.payload)
        ? (payload.payload as Record<string, unknown>)
        : undefined;
    const nested = nestedPayload ?? nestedData;
    const nestedCustomer =
      nested &&
      typeof nested.customer === 'object' &&
      nested.customer !== null &&
      !Array.isArray(nested.customer)
        ? (nested.customer as Record<string, unknown>)
        : typeof payload.customer === 'object' &&
            payload.customer !== null &&
            !Array.isArray(payload.customer)
          ? (payload.customer as Record<string, unknown>)
          : undefined;

    const expectedClientId =
      this.configService?.get('tingee', { infer: true })?.clientId?.trim() ??
      this.configService
        ?.get('security', { infer: true })
        ?.webhook.tingeeWebhookClientId?.trim() ??
      '';
    const incomingMerchantRaw =
      payload.clientId ??
      payload.merchantId ??
      nested?.clientId ??
      nested?.merchantId ??
      webhookCtx?.merchantId ??
      '';
    const incomingMerchant =
      typeof incomingMerchantRaw === 'string' ? incomingMerchantRaw.trim() : '';

    if (
      incomingMerchant.length > 0 &&
      expectedClientId.length > 0 &&
      !constantTimeEqualString(incomingMerchant, expectedClientId)
    ) {
      throw new BadRequestException({
        errorCode: 'WEBHOOK_MERCHANT_MISMATCH',
        message:
          'clientId/merchantId trong webhook Direct Debit không khớp với cấu hình merchant.',
      });
    }

    const readStr = (...keys: string[]): string | null => {
      for (const key of keys) {
        const topVal = payload[key];
        if (typeof topVal === 'string' && topVal.trim().length > 0) {
          return topVal.trim();
        }
        const nestedVal = nested?.[key];
        if (typeof nestedVal === 'string' && nestedVal.trim().length > 0) {
          return nestedVal.trim();
        }
      }
      return null;
    };

    const providerRequestId = readStr(
      'providerRequestId',
      'requestId',
      'request_id',
    );
    const subscriptionId = readStr('subscriptionId', 'subscription_id');
    const tokenRef = readStr('tokenRef', 'token_ref', 'token');
    const code = readStr('code') ?? '00';
    const rawStatus =
      readStr('status', 'subscriptionStatus') ??
      (code === '00' ? 'ACTIVE' : 'FAILED');
    const normalizedStatus = rawStatus.toUpperCase();
    const rawMaskedAccount = readStr(
      'maskedAccount',
      'accountNumber',
      'account_number',
    );
    const customerName =
      typeof nestedCustomer?.name === 'string' &&
      nestedCustomer.name.trim().length > 0
        ? nestedCustomer.name.trim()
        : null;
    const accountHolderName =
      readStr('accountHolderName', 'accountHolder', 'account_holder_name') ??
      customerName;

    if (!providerRequestId && !subscriptionId) {
      throw new BadRequestException({
        errorCode: 'MANDATE_IDENTIFIER_REQUIRED',
        message:
          'Webhook register Direct Debit bắt buộc có requestId/providerRequestId hoặc subscriptionId.',
      });
    }

    const payloadHash =
      webhookCtx?.payloadHash ??
      sha256Hex(webhookCtx?.rawBodyText ?? JSON.stringify(payload));
    const inboxSource = 'TINGEE_DIRECT_DEBIT_REGISTER';
    const subHash = subscriptionId
      ? sha256Hex(subscriptionId).slice(0, 16)
      : 'nosub';
    const inboxMessageId = `dd-reg:${providerRequestId ?? 'noreq'}:${subHash}:${normalizedStatus}`;

    const isSuccessCallback =
      code === '00' &&
      (normalizedStatus === 'ACTIVE' ||
        normalizedStatus === 'SUCCESS' ||
        normalizedStatus === 'AUTHORIZED');

    if (isSuccessCallback && !tokenRef) {
      throw new BadRequestException({
        errorCode: 'MANDATE_TOKEN_REF_REQUIRED',
        message:
          'Webhook register Direct Debit thành công bắt buộc có tokenRef để lưu trữ mã hoá.',
      });
    }

    // Nếu adapter được cấu hình và có subscriptionId, đối chiếu thêm `get-subscription-status` từ provider
    let verifiedByStatusApi = false;
    if (
      isSuccessCallback &&
      this.tingeeDirectDebitAdapter?.isConfigured &&
      subscriptionId
    ) {
      const statusCheck =
        await this.tingeeDirectDebitAdapter.getSubscriptionStatus({
          requestId: randomUUID(),
          subscriptionId,
          tokenRef: tokenRef ?? undefined,
        });
      if (statusCheck.status !== 'ACTIVE') {
        throw new BadRequestException({
          errorCode: 'MANDATE_PROVIDER_STATUS_NOT_ACTIVE',
          message: `Provider get-subscription-status trả về '${statusCheck.status}', từ chối kích hoạt mandate.`,
        });
      }
      verifiedByStatusApi = true;
    }

    const encryptionKey = this.resolveMandateEncryptionKey();
    const encryptedTokenRef = tokenRef
      ? encryptMandateSecret(tokenRef, encryptionKey)
      : null;

    // Tuyệt đối không lưu plaintext tokenRef, subscriptionId hay accountNumber đầy đủ vào inbox_message.payload
    const maskedAccForInbox = maskBankAccount(rawMaskedAccount);
    const sanitizedPayloadForInbox: Record<string, unknown> = {
      ...payload,
      tokenRef: tokenRef ? '[REDACTED_ENCRYPTED_AT_REST]' : undefined,
      subscriptionId: subscriptionId
        ? maskSensitiveIdentifier(subscriptionId)
        : undefined,
      accountNumber: maskedAccForInbox ?? undefined,
      maskedAccount: maskedAccForInbox ?? undefined,
    };
    if (nestedData) {
      sanitizedPayloadForInbox.data = {
        ...nestedData,
        tokenRef: tokenRef ? '[REDACTED_ENCRYPTED_AT_REST]' : undefined,
        subscriptionId: subscriptionId
          ? maskSensitiveIdentifier(subscriptionId)
          : undefined,
        accountNumber: maskedAccForInbox ?? undefined,
        maskedAccount: maskedAccForInbox ?? undefined,
      };
    }
    if (nestedPayload) {
      sanitizedPayloadForInbox.payload = {
        ...nestedPayload,
        tokenRef: tokenRef ? '[REDACTED_ENCRYPTED_AT_REST]' : undefined,
        subscriptionId: subscriptionId
          ? maskSensitiveIdentifier(subscriptionId)
          : undefined,
        accountNumber: maskedAccForInbox ?? undefined,
        maskedAccount: maskedAccForInbox ?? undefined,
      };
    }

    const requiresConfirmationRaw =
      payload.requiresAccountConfirmationPerCharge ??
      nested?.requiresAccountConfirmationPerCharge;
    const requiresConfirmation =
      typeof requiresConfirmationRaw === 'boolean'
        ? requiresConfirmationRaw
        : true;

    const now = new Date();

    const outcome = await this.inTransaction(async (manager) => {
      const existingInbox = await this.subscriptionRepository.findInboxMessage(
        manager,
        inboxSource,
        inboxMessageId,
      );

      let mandate = providerRequestId
        ? await this.subscriptionRepository.findDirectDebitMandateByProviderRequestId(
            manager,
            'TINGEE',
            providerRequestId,
          )
        : null;
      if (!mandate && subscriptionId) {
        mandate =
          await this.subscriptionRepository.findDirectDebitMandateBySubscriptionId(
            manager,
            'TINGEE',
            subscriptionId,
          );
      }

      if (!mandate) {
        throw new BadRequestException({
          errorCode: 'MANDATE_REQUEST_NOT_FOUND',
          message:
            'Không tìm thấy bản ghi khởi tạo mandate tương ứng với callback.',
        });
      }

      if (
        existingInbox &&
        (existingInbox.status === 'PROCESSED' ||
          existingInbox.status === 'IGNORED')
      ) {
        return {
          kind: 'IDEMPOTENT_REPLAY' as const,
          mandate,
        };
      }

      if (mandate.status === 'ACTIVE' && isSuccessCallback) {
        await this.subscriptionRepository.upsertInboxMessage(manager, {
          source: inboxSource,
          messageId: inboxMessageId,
          messageType: 'TINGEE_DD_REGISTER_DUPLICATE',
          payloadHash,
          payload: sanitizedPayloadForInbox,
          signatureVerified: true,
          status: 'PROCESSED',
          receivedAt: now,
          processedAt: now,
        });
        return {
          kind: 'IDEMPOTENT_REPLAY' as const,
          mandate,
        };
      }

      if (mandate.status === 'REVOKED') {
        await this.subscriptionRepository.upsertInboxMessage(manager, {
          source: inboxSource,
          messageId: inboxMessageId,
          messageType: 'TINGEE_DD_REGISTER_LATE_AFTER_REVOKED',
          payloadHash,
          payload: sanitizedPayloadForInbox,
          signatureVerified: true,
          status: 'IGNORED',
          receivedAt: now,
          processedAt: now,
        });
        return {
          kind: 'LATE_AFTER_REVOKED' as const,
          mandate,
        };
      }

      if (!isSuccessCallback) {
        const terminalStatus: DirectDebitMandateStatus =
          normalizedStatus === 'EXPIRED' ? 'EXPIRED' : 'FAILED';
        const updatedFailed =
          await this.subscriptionRepository.updateDirectDebitMandate(
            manager,
            mandate.id,
            {
              subscriptionId: subscriptionId ?? mandate.subscription_id,
              status: terminalStatus,
              chargeConfirmationState: 'NOT_APPLICABLE',
              updatedAt: now,
            },
          );
        await this.subscriptionRepository.upsertInboxMessage(manager, {
          source: inboxSource,
          messageId: inboxMessageId,
          messageType: `TINGEE_DD_REGISTER_${terminalStatus}`,
          payloadHash,
          payload: sanitizedPayloadForInbox,
          signatureVerified: true,
          status: 'PROCESSED',
          receivedAt: now,
          processedAt: now,
        });
        return {
          kind: 'TERMINAL_FAILED' as const,
          mandate: updatedFailed ?? mandate,
        };
      }

      const activationSource: DirectDebitActivationSource = verifiedByStatusApi
        ? 'SIGNED_WEBHOOK_AND_STATUS_API'
        : 'SIGNED_REGISTER_WEBHOOK';
      const chargeConfirmationState: DirectDebitChargeConfirmationState =
        requiresConfirmation
          ? 'AWAITING_ACCOUNT_CONFIRMATION'
          : 'PROVIDER_MANAGED';

      const updatedActive =
        await this.subscriptionRepository.updateDirectDebitMandate(
          manager,
          mandate.id,
          {
            subscriptionId: subscriptionId ?? mandate.subscription_id,
            encryptedTokenRef,
            maskedAccount:
              maskBankAccount(rawMaskedAccount) ?? mandate.masked_account,
            accountHolderName: accountHolderName ?? mandate.account_holder_name,
            status: 'ACTIVE',
            activationSource,
            requiresAccountConfirmationPerCharge: requiresConfirmation,
            chargeConfirmationState,
            requiresReconciliation: false,
            lastReconciliationError: null,
            activatedAt: now,
            updatedAt: now,
          },
        );

      await this.subscriptionRepository.upsertInboxMessage(manager, {
        source: inboxSource,
        messageId: inboxMessageId,
        messageType: 'TINGEE_DD_REGISTER_ACTIVE',
        payloadHash,
        payload: sanitizedPayloadForInbox,
        signatureVerified: true,
        status: 'PROCESSED',
        receivedAt: now,
        processedAt: now,
      });

      return {
        kind: 'ACTIVATED' as const,
        mandate: updatedActive ?? mandate,
      };
    });

    if (outcome.kind === 'IDEMPOTENT_REPLAY') {
      return {
        code: '02',
        message: 'Already processed',
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        orderCode: outcome.mandate.provider_request_id,
        providerTxId: outcome.mandate.id,
        subscriptionStatus: outcome.mandate.status,
        idempotentReplay: true,
        reconciliationRequired: false,
        outboxEventId: null,
      };
    }

    if (outcome.kind === 'LATE_AFTER_REVOKED') {
      return {
        code: '02',
        message: 'Late register callback ignored because mandate is REVOKED',
        status: 'IGNORED_LATE_CALLBACK',
        orderCode: outcome.mandate.provider_request_id,
        providerTxId: outcome.mandate.id,
        subscriptionStatus: outcome.mandate.status,
        idempotentReplay: true,
        reconciliationRequired: true,
        outboxEventId: null,
      };
    }

    if (outcome.kind === 'TERMINAL_FAILED') {
      return {
        code: '00',
        message: 'Terminal mandate status recorded',
        status: 'TERMINAL_STATUS_RECORDED',
        orderCode: outcome.mandate.provider_request_id,
        providerTxId: outcome.mandate.id,
        subscriptionStatus: outcome.mandate.status,
        idempotentReplay: false,
        reconciliationRequired: false,
        outboxEventId: null,
      };
    }

    return {
      code: '00',
      message: 'Success',
      status: 'PROCESSED',
      orderCode: outcome.mandate.provider_request_id,
      providerTxId: outcome.mandate.id,
      subscriptionStatus: outcome.mandate.status,
      idempotentReplay: false,
      reconciliationRequired: false,
      outboxEventId: null,
    };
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

    let immediateDirectDebitCharge: {
      orderCode: string;
      providerTxId: string;
      amount: number;
      attemptId: string;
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

      const orderCode = generateSubscriptionOrderCode();
      const tingeeCfg = this.configService?.get('tingee', { infer: true });
      const transferContent = buildSubscriptionTransferContent({
        prefix: tingeeCfg?.vietQr.transferContentPrefix,
        planCode: plan.code,
        planName: plan.name,
        orderCode,
      });
      const expiresAt = new Date(now.getTime() + CHECKOUT_EXPIRATION_MS);
      const expiresAtIso = expiresAt.toISOString();

      let qrCodeUrl = `https://uat-qr.tingee.vn/vietqr/${orderCode}.png?amount=${plan.price}&content=${encodeURIComponent(transferContent)}`;
      let qrCode: string | null = null;
      let qrCodeImage: string | null = null;
      let qrAccount: string | null = null;
      let bankName: string | null = null;
      let referenceLabelCode: string | null = null;
      let checkoutUrl: string | null = qrCodeUrl;
      let paymentLink: CheckoutPaymentLinkDto | null = null;
      let directDebitAttempt: DirectDebitAttemptDto | null = null;
      let maskedMandate: MaskedMandateDto | null = null;
      let resolvedMandateId: string | null = null;

      if (paymentMethod === 'DIRECT_DEBIT') {
        const activeMandate = await this.verifyActiveMandateForOwner(
          manager,
          userId,
          provider,
          dto.mandateId,
        );
        resolvedMandateId = activeMandate.mandateId;
        const attempt = await this.providerAdapter.createDirectDebitAttempt({
          orderCode,
          userId,
          planCode: plan.code,
          amount: plan.price,
          currency: 'VND',
          provider,
          mandateId: activeMandate.mandateId,
          autoRenewConsent,
          subscriptionId: activeMandate.subscriptionId ?? null,
          tokenRef: activeMandate.decryptedTokenRef ?? null,
          bankBin: activeMandate.bankBin ?? null,
          bankCode: activeMandate.bankCode ?? null,
          description: transferContent,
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
          status: attempt.status,
          autoRenew: autoRenewConsent,
          mode: attempt.mode,
        };
        checkoutUrl = null;
        if (attempt.status === 'SUCCEEDED' && attempt.providerTxId) {
          immediateDirectDebitCharge = {
            orderCode,
            providerTxId: attempt.providerTxId,
            amount: plan.price,
            attemptId: attempt.providerAttemptId,
          };
        }
      } else {
        const link = await this.providerAdapter.createPaymentLink({
          orderCode,
          userId,
          planCode: plan.code,
          planName: plan.name,
          transferContent,
          amount: plan.price,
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
        bankName = link.bankName ?? null;
        referenceLabelCode = link.referenceLabelCode ?? null;
        checkoutUrl = link.checkoutUrl;
        paymentLink = {
          provider: link.provider,
          providerOrderRef: link.providerOrderRef,
          checkoutUrl: link.checkoutUrl,
          qrCodeUrl: link.qrCodeUrl,
          qrCode,
          qrCodeImage,
          qrAccount,
          bankName,
          referenceLabelCode,
          transferContent: link.transferContent ?? transferContent,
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
            qrCode,
            qrCodeImage,
            qrAccount,
            bankName,
            referenceLabelCode,
            transferContent,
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
            mandateId: resolvedMandateId,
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
          status: 'PENDING' as LegacyTransactionStatus,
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
        currency: 'VND' as const,
        provider,
        paymentMethod,
        status: 'PENDING' as LegacyTransactionStatus,
        qrCodeUrl,
        qrCode,
        qrCodeImage,
        qrAccount,
        bankName,
        transferContent,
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

    if (immediateDirectDebitCharge !== null) {
      const chargeInfo = immediateDirectDebitCharge as {
        orderCode: string;
        providerTxId: string;
        amount: number;
        attemptId: string;
      };
      const pendingTx =
        await this.subscriptionRepository.findPaymentByOrderCode(
          this.dataSource.manager,
          chargeInfo.orderCode,
        );
      if (pendingTx) {
        const activation = await this.activateVerifiedPayment(pendingTx, {
          providerTxId: chargeInfo.providerTxId,
          amountPaid: chargeInfo.amount,
          rawPayload: {
            source: 'TINGEE_DIRECT_DEBIT_INITIAL_CHARGE',
            attemptId: chargeInfo.attemptId,
            providerTxId: chargeInfo.providerTxId,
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
        : `https://uat-qr.tingee.vn/vietqr/${tx.order_code}.png?amount=${Number(tx.amount)}`;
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
    const initialCycle = computeNextSubscriptionCycleEnd(now, billingCycleDays);
    const expiresAt = initialCycle.nextDate;

    const paymentData =
      typeof tx.payment_data === 'object' && tx.payment_data !== null
        ? tx.payment_data
        : {};
    const autoRenew =
      paymentData.paymentMethod === 'DIRECT_DEBIT'
        ? Boolean(paymentData.autoRenewConsent === true)
        : true;
    const storedMandateId =
      typeof paymentData.mandateId === 'string' &&
      paymentData.mandateId.trim().length > 0
        ? paymentData.mandateId.trim()
        : null;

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
            billingAnchorDay: initialCycle.anchorDayOfMonth,
            mandateId: storedMandateId,
            startedAt: now,
            expiresAt,
            rawWebhookPayload: params.rawPayload,
            entitlementSnapshot,
          },
        );
      activatedSubId = subscriptionId;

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
    const rawPayload: Record<string, unknown> = { ...body };
    return await this.webhookRouter.dispatch(
      rawPayload,
      webhookCtx,
      'transaction',
    );
  }

  private async processTingeeTransactionWebhookPayload(
    body: TingeeGatewayWebhookDto,
    webhookCtx?: VerifiedWebhookContext,
  ): Promise<TingeeGatewayWebhookResponseDto> {
    const nested: Record<string, unknown> =
      typeof body.data === 'object' &&
      body.data !== null &&
      !Array.isArray(body.data)
        ? body.data
        : {};

    const expectedClientId =
      this.configService?.get('tingee', { infer: true })?.clientId?.trim() ??
      this.configService
        ?.get('security', { infer: true })
        ?.webhook.tingeeWebhookClientId?.trim() ??
      '';
    const incomingMerchant = (
      body.clientId ??
      body.merchantId ??
      (typeof nested.clientId === 'string' ? nested.clientId : undefined) ??
      (typeof nested.merchantId === 'string' ? nested.merchantId : undefined) ??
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

    const rawCurrency =
      body.currency ??
      (typeof nested.currency === 'string' ? nested.currency : undefined);
    if (
      rawCurrency !== undefined &&
      rawCurrency.trim().toUpperCase() !== 'VND'
    ) {
      throw new BadRequestException({
        errorCode: 'WEBHOOK_CURRENCY_MISMATCH',
        message: `Đơn vị tiền tệ '${rawCurrency}' không hợp lệ (chỉ hỗ trợ VND).`,
      });
    }

    const rawTransferContent =
      typeof body.content === 'string'
        ? body.content
        : typeof nested.content === 'string'
          ? nested.content
          : null;

    const orderCode = (
      body.orderCode ??
      body.orderId ??
      (typeof nested.orderCode === 'string' ? nested.orderCode : undefined) ??
      (typeof nested.orderId === 'string' ? nested.orderId : undefined) ??
      extractSubscriptionOrderCodeFromContent(rawTransferContent) ??
      ''
    ).trim();
    if (!orderCode) {
      throw new BadRequestException({
        errorCode: 'ORDER_CODE_REQUIRED',
        message:
          'Webhook bắt buộc phải có orderCode, orderId hoặc mã đối soát GM... trong nội dung chuyển khoản (content).',
      });
    }

    const rawPaymentStatus =
      body.paymentStatus ??
      body.transactionStatus ??
      body.status ??
      (typeof nested.paymentStatus === 'string'
        ? nested.paymentStatus
        : undefined) ??
      (typeof nested.transactionStatus === 'string'
        ? nested.transactionStatus
        : undefined) ??
      (typeof nested.status === 'string' ? nested.status : undefined);
    const rawCode =
      body.code ?? (typeof nested.code === 'string' ? nested.code : undefined);

    const paymentStatus = this.normalizeWebhookPaymentStatus(
      rawPaymentStatus,
      rawCode,
    );
    const rawProviderTxId = (
      body.providerTxId ??
      body.transactionId ??
      body.transactionCode ??
      body.reference ??
      (typeof nested.providerTxId === 'string'
        ? nested.providerTxId
        : undefined) ??
      (typeof nested.transactionId === 'string'
        ? nested.transactionId
        : undefined) ??
      (typeof nested.transactionCode === 'string'
        ? nested.transactionCode
        : undefined) ??
      (typeof nested.reference === 'string' ? nested.reference : undefined) ??
      ''
    ).trim();
    const providerTxId =
      rawProviderTxId.length > 0
        ? rawProviderTxId
        : webhookCtx?.provider === 'LEGACY_MOCK'
          ? `MOCK-TX-${orderCode}`
          : null;

    if (paymentStatus === 'SUCCESS' && !providerTxId) {
      throw new BadRequestException({
        errorCode: 'WEBHOOK_PROVIDER_TX_ID_REQUIRED',
        message:
          'Webhook SUCCESS bắt buộc phải có providerTxId, transactionId, transactionCode hoặc reference.',
      });
    }

    const rawAmountCandidate =
      body.amountPaid ??
      body.paidAmount ??
      body.transferAmount ??
      body.amount ??
      nested.amountPaid ??
      nested.paidAmount ??
      nested.transferAmount ??
      nested.amount;
    const rawAmount =
      rawAmountCandidate !== undefined && rawAmountCandidate !== null
        ? rawAmountCandidate
        : webhookCtx?.provider === 'LEGACY_MOCK'
          ? undefined
          : undefined;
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
            actualAmount: effectiveNumericAmount,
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
      userId: Number(preCheck.tx.user_id),
      providerTxId,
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

    const expectedAmount = Number(tx.amount);
    const verifyRes = await this.providerAdapter.verifyOrderStatus({
      orderCode: tx.order_code,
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

  private async withSubscriptionRenewalMutex<T>(
    subscriptionId: number,
    fn: () => Promise<T>,
  ): Promise<T> {
    const existing =
      this.subscriptionRenewalLocks.get(subscriptionId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const nextChain = existing.then(() => gate);
    this.subscriptionRenewalLocks.set(subscriptionId, nextChain);

    await existing;
    try {
      return await fn();
    } finally {
      release();
      if (this.subscriptionRenewalLocks.get(subscriptionId) === nextChain) {
        this.subscriptionRenewalLocks.delete(subscriptionId);
      }
    }
  }

  /**
   * Giải quyết độ dài chu kỳ gia hạn:
   * - Mặc định trên Production: sử dụng đúng `billing_cycle_days` của gói.
   * - Nếu cấu hình `BILLING_TEST_RENEWAL_HOURS`:
   *   + CẤM tuyệt đối trên Production (`NODE_ENV === 'production'` hoặc `tingee.environment === 'production'`) -> ném `403 PRODUCTION_TEST_RENEWAL_HOURS_FORBIDDEN`.
   *   + Bắt buộc có cờ explicit `BILLING_ALLOW_UAT_SHORT_RENEWAL=true` và giá trị trong khoảng `24..48` giờ.
   */
  resolveRenewalCycleDuration(planCycleDays: number): {
    durationMs: number;
    cycleDays: number;
    testRenewalHoursApplied: number | null;
  } {
    const rawTestHours = process.env.BILLING_TEST_RENEWAL_HOURS?.trim();
    if (rawTestHours && rawTestHours.length > 0) {
      const appCfg = this.configService?.get('app', { infer: true });
      const tingeeCfg = this.configService?.get('tingee', { infer: true });
      const isProduction =
        (appCfg?.isProduction ?? process.env.NODE_ENV === 'production') ||
        tingeeCfg?.environment === 'production' ||
        process.env.TINGEE_ENV?.trim().toLowerCase() === 'production';

      if (isProduction) {
        throw new ForbiddenException({
          errorCode: 'PRODUCTION_TEST_RENEWAL_HOURS_FORBIDDEN',
          message:
            'CẤM sử dụng BILLING_TEST_RENEWAL_HOURS trên môi trường Production để tránh rút ngắn chu kỳ thu phí thật.',
        });
      }

      const allowUatShortRenewal =
        process.env.BILLING_ALLOW_UAT_SHORT_RENEWAL?.trim().toLowerCase() ===
        'true';
      if (!allowUatShortRenewal) {
        throw new ForbiddenException({
          errorCode: 'UAT_SHORT_RENEWAL_NOT_ENABLED',
          message:
            'BILLING_TEST_RENEWAL_HOURS chỉ được phép trong môi trường UAT/test khi bật tường minh BILLING_ALLOW_UAT_SHORT_RENEWAL=true.',
        });
      }

      const parsedHours = Number(rawTestHours);
      if (
        !Number.isInteger(parsedHours) ||
        parsedHours < 24 ||
        parsedHours > 48
      ) {
        throw new BadRequestException({
          errorCode: 'INVALID_TEST_RENEWAL_HOURS',
          message:
            'BILLING_TEST_RENEWAL_HOURS bắt buộc là số nguyên trong khoảng 24..48 giờ.',
        });
      }

      return {
        durationMs: parsedHours * 60 * 60 * 1000,
        cycleDays: Math.max(1, Math.round(parsedHours / 24)),
        testRenewalHoursApplied: parsedHours,
      };
    }

    const safeDays =
      Number.isFinite(planCycleDays) && planCycleDays > 0
        ? Math.floor(planCycleDays)
        : 30;
    return {
      durationMs: safeDays * 24 * 60 * 60 * 1000,
      cycleDays: safeDays,
      testRenewalHoursApplied: null,
    };
  }

  /**
   * `POST /api/v1/internal/subscriptions/renew`:
   * Thực thi chu kỳ gia hạn tự động (auto-renew scheduler) đa tiến trình an toàn:
   * 1. Khoá bản ghi `user_subscription` (`FOR UPDATE`) + `subscription_renewal_attempt` unique/partial-unique index + lease.
   * 2. Chỉ gia hạn khi `auto_renew = true`, không bị hủy, đến hạn (`now >= next_billing_at`), mandate `ACTIVE`, ngân hàng chứng nhận đang bật, có consent hợp lệ (nếu trial hoặc tăng giá).
   * 3. Nếu lần thu trước của kỳ đang ở trạng thái `UNCERTAIN_PENDING_RECONCILE`, BẮT BUỘC truy vấn `getTransactionStatus` trước khi quyết định retry; tuyệt đối không trừ tiền trùng.
   * 4. Retry tối đa 3 lần cho lỗi mạng/timeout/503 có backoff; lỗi 4xx từ provider là `FAILED_TERMINAL` (không retry).
   * 5. Khi `SUCCESS`: cộng dồn `expires_at` và `next_billing_at`, tạo `payment_transaction` (`RENEWAL`), ghi `outbox_event` và đồng bộ `SVC-1` qua `ResilientHttpService`.
   */
  async runAutoRenewCycle(
    dto?: TriggerSubscriptionRenewalDto,
  ): Promise<TriggerSubscriptionRenewalResponseDto> {
    // Kiểm tra sớm guard BILLING_TEST_RENEWAL_HOURS (fail-closed nếu cấu hình sai trên Production)
    const defaultCycleCheck = this.resolveRenewalCycleDuration(30);

    const now = dto?.nowIso ? new Date(dto.nowIso) : new Date();
    if (Number.isNaN(now.getTime())) {
      throw new BadRequestException({
        errorCode: 'INVALID_RENEWAL_TIMESTAMP',
        message: 'Tham số nowIso không hợp lệ.',
      });
    }

    const workerId =
      dto?.workerId?.trim() && dto.workerId.trim().length > 0
        ? dto.workerId.trim()
        : `billing-renew-worker-${process.pid}`;
    const limit = Math.min(Math.max(Number(dto?.limit ?? 50), 1), 200);

    const manager = this.dataSource.manager;
    const allSubs =
      await this.subscriptionRepository.findAllUserSubscriptionsForReconciliation(
        manager,
      );

    const candidates = allSubs
      .filter((s) => {
        if (
          dto?.subscriptionId !== undefined &&
          Number(s.id) !== Number(dto.subscriptionId)
        ) {
          return false;
        }
        if (
          dto?.userId !== undefined &&
          Number(s.user_id) !== Number(dto.userId)
        ) {
          return false;
        }
        if (dto?.subscriptionId !== undefined || dto?.userId !== undefined) {
          return true;
        }
        // Khi quét tự động toàn cục: chọn các gói trả phí (plan_code != FREE) đang có lịch gia hạn đến hạn hoặc đang cần đối soát/retry
        if (s.plan_code.trim().toUpperCase() === 'FREE') {
          return false;
        }
        const dueDate = s.next_billing_at ?? s.expires_at;
        if (!dueDate) {
          return false;
        }
        return new Date(dueDate).getTime() <= now.getTime();
      })
      .slice(0, limit);

    const items: SubscriptionRenewalItemResultDto[] = [];
    for (const candidate of candidates) {
      const itemResult = await this.withSubscriptionRenewalMutex(
        Number(candidate.id),
        () =>
          this.processSingleSubscriptionRenewal(
            Number(candidate.id),
            now,
            workerId,
          ),
      );
      items.push(itemResult);
    }

    let renewedCount = 0;
    let reconciledSuccessCount = 0;
    let uncertainCount = 0;
    let failedRetryableCount = 0;
    let failedTerminalCount = 0;
    let skippedCount = 0;

    for (const item of items) {
      switch (item.outcome) {
        case 'RENEWED_SUCCESS':
          renewedCount += 1;
          break;
        case 'RECONCILED_SUCCESS':
          reconciledSuccessCount += 1;
          break;
        case 'UNCERTAIN_PENDING_RECONCILE':
          uncertainCount += 1;
          break;
        case 'FAILED_RETRYABLE':
          failedRetryableCount += 1;
          break;
        case 'FAILED_TERMINAL':
          failedTerminalCount += 1;
          break;
        default:
          skippedCount += 1;
          break;
      }
    }

    return {
      executedAt: now.toISOString(),
      workerId,
      testRenewalHoursApplied: defaultCycleCheck.testRenewalHoursApplied,
      scannedCount: items.length,
      renewedCount,
      reconciledSuccessCount,
      uncertainCount,
      failedRetryableCount,
      failedTerminalCount,
      skippedCount,
      items,
    };
  }

  private async processSingleSubscriptionRenewal(
    subscriptionId: number,
    now: Date,
    workerId: string,
  ): Promise<SubscriptionRenewalItemResultDto> {
    const MAX_RENEWAL_ATTEMPTS = 3;
    const LEASE_DURATION_MS = 2 * 60 * 1000;
    const GRACE_PERIOD_MS = 3 * 24 * 60 * 60 * 1000;

    type Phase1Decision =
      | {
          kind: 'SKIP';
          result: SubscriptionRenewalItemResultDto;
        }
      | {
          kind: 'RECONCILE_UNCERTAIN';
          sub: UserSubscriptionJoinedRow;
          mandate: DirectDebitMandateRow;
          uncertainAttempt: SubscriptionRenewalAttemptRow;
          billingPeriodKey: string;
          amount: number;
        }
      | {
          kind: 'CHARGE_ATTEMPT';
          sub: UserSubscriptionJoinedRow;
          mandate: DirectDebitMandateRow;
          attemptRow: SubscriptionRenewalAttemptRow;
          billingPeriodKey: string;
          amount: number;
        };

    let phase1: Phase1Decision;
    try {
      phase1 = await this.inTransaction(
        async (manager): Promise<Phase1Decision> => {
          const sub =
            await this.subscriptionRepository.lockSubscriptionForRenewal(
              manager,
              subscriptionId,
            );
          if (!sub) {
            return {
              kind: 'SKIP',
              result: {
                subscriptionId,
                userId: 0,
                planCode: 'UNKNOWN',
                billingPeriodKey: 'NONE',
                attempt: 0,
                outcome: 'SKIPPED_CANCELED_OR_INACTIVE',
                status: 'FAILED_TERMINAL',
                providerRequestId: null,
                providerTxId: null,
                paymentTransactionId: null,
                newExpiresAt: null,
                nextBillingAt: null,
                nextRetryAt: null,
                tierSyncStatus: 'NOT_APPLICABLE',
                reasonCode: 'SUBSCRIPTION_NOT_FOUND',
              },
            };
          }

          const userId = Number(sub.user_id);
          const planCode = sub.plan_code.trim().toUpperCase();
          const subStatus = sub.status.trim().toUpperCase();
          const dueDate = sub.next_billing_at ?? sub.expires_at;
          const dueIso = dueDate
            ? new Date(dueDate).toISOString()
            : 'UNSCHEDULED';
          const billingPeriodKey = `sub:${sub.id}:due:${dueIso}`;

          // 1. Kiểm tra nếu worker khác vừa xử lý xong kỳ gia hạn đến hạn ở thời điểm <= now
          const allSubAttempts =
            await this.subscriptionRepository.findAllRenewalAttemptsForSubscription(
              manager,
              Number(sub.id),
            );

          if (dueDate && new Date(dueDate).getTime() > now.getTime()) {
            const recentlySucceededOrLocked = allSubAttempts.find((a) => {
              const matchDue = a.billing_period_key.split(':due:')[1];
              const matchDueMs = matchDue ? new Date(matchDue).getTime() : NaN;
              const wasDueAtOrBeforeNow =
                !Number.isNaN(matchDueMs) && matchDueMs <= now.getTime();
              if (!wasDueAtOrBeforeNow) {
                return false;
              }
              if (a.status === 'SUCCEEDED') {
                return true;
              }
              if (
                a.status === 'IN_PROGRESS' &&
                a.lease_until &&
                new Date(a.lease_until).getTime() > now.getTime()
              ) {
                return true;
              }
              return false;
            });

            if (recentlySucceededOrLocked) {
              return {
                kind: 'SKIP',
                result: {
                  subscriptionId: Number(sub.id),
                  userId,
                  planCode,
                  billingPeriodKey:
                    recentlySucceededOrLocked.billing_period_key,
                  attempt: Number(recentlySucceededOrLocked.attempt),
                  outcome: 'SKIPPED_LOCKED_OR_ALREADY_PROCESSED',
                  status: recentlySucceededOrLocked.status,
                  providerRequestId:
                    recentlySucceededOrLocked.provider_request_id,
                  providerTxId: recentlySucceededOrLocked.provider_tx_id,
                  paymentTransactionId:
                    recentlySucceededOrLocked.payment_transaction_id,
                  newExpiresAt: toIsoOrNull(sub.expires_at),
                  nextBillingAt: toIsoOrNull(sub.next_billing_at),
                  nextRetryAt: null,
                  tierSyncStatus: 'NOT_APPLICABLE',
                  reasonCode: 'ALREADY_RENEWED_BY_CONCURRENT_WORKER',
                },
              };
            }
          }

          // 2. Kiểm tra trạng thái huỷ / không hoạt động
          if (
            planCode === 'FREE' ||
            subStatus === 'CANCELLED' ||
            subStatus === 'EXPIRED' ||
            (subStatus !== 'ACTIVE' &&
              subStatus !== 'PAID_PENDING_SYNC' &&
              subStatus !== 'PAST_DUE') ||
            (sub.cancelled_at !== null && sub.cancelled_at !== undefined)
          ) {
            return {
              kind: 'SKIP',
              result: {
                subscriptionId: Number(sub.id),
                userId,
                planCode,
                billingPeriodKey,
                attempt: 0,
                outcome: 'SKIPPED_CANCELED_OR_INACTIVE',
                status: 'FAILED_TERMINAL',
                providerRequestId: null,
                providerTxId: null,
                paymentTransactionId: null,
                newExpiresAt: toIsoOrNull(sub.expires_at),
                nextBillingAt: toIsoOrNull(sub.next_billing_at),
                nextRetryAt: null,
                tierSyncStatus: 'NOT_APPLICABLE',
                reasonCode: 'SUBSCRIPTION_CANCELED_OR_INACTIVE',
              },
            };
          }

          // 3. Kiểm tra cờ auto_renew
          if (!sub.auto_renew) {
            return {
              kind: 'SKIP',
              result: {
                subscriptionId: Number(sub.id),
                userId,
                planCode,
                billingPeriodKey,
                attempt: 0,
                outcome: 'SKIPPED_AUTO_RENEW_DISABLED',
                status: 'FAILED_TERMINAL',
                providerRequestId: null,
                providerTxId: null,
                paymentTransactionId: null,
                newExpiresAt: toIsoOrNull(sub.expires_at),
                nextBillingAt: toIsoOrNull(sub.next_billing_at),
                nextRetryAt: null,
                tierSyncStatus: 'NOT_APPLICABLE',
                reasonCode: 'AUTO_RENEW_FALSE',
              },
            };
          }

          const renewalMeta =
            sub.renewal_metadata && typeof sub.renewal_metadata === 'object'
              ? sub.renewal_metadata
              : {};

          // 4. Kiểm tra gói dùng thử (trial) bắt buộc có consent tường minh trước khi chuyển sang thu tiền tự động
          if (
            renewalMeta.isTrial === true &&
            renewalMeta.trialAutoRenewConsent !== true
          ) {
            return {
              kind: 'SKIP',
              result: {
                subscriptionId: Number(sub.id),
                userId,
                planCode,
                billingPeriodKey,
                attempt: 0,
                outcome: 'SKIPPED_TRIAL_WITHOUT_CONSENT',
                status: 'FAILED_TERMINAL',
                providerRequestId: null,
                providerTxId: null,
                paymentTransactionId: null,
                newExpiresAt: toIsoOrNull(sub.expires_at),
                nextBillingAt: toIsoOrNull(sub.next_billing_at),
                nextRetryAt: null,
                tierSyncStatus: 'NOT_APPLICABLE',
                reasonCode: 'TRIAL_AUTO_RENEW_CONSENT_MISSING',
              },
            };
          }

          // 5. Kiểm tra thay đổi giá gói vượt mức user đã đồng ý (price snapshot / consentedAmount)
          const currentPlanPrice = Math.round(Number(sub.plan_price));
          const entitlementSnap =
            renewalMeta.entitlementSnapshot &&
            typeof renewalMeta.entitlementSnapshot === 'object'
              ? (renewalMeta.entitlementSnapshot as Record<string, unknown>)
              : null;
          const snapPrice =
            typeof renewalMeta.consentedAmount === 'number'
              ? Number(renewalMeta.consentedAmount)
              : typeof renewalMeta.priceSnapshot === 'number'
                ? Number(renewalMeta.priceSnapshot)
                : entitlementSnap && typeof entitlementSnap.price === 'number'
                  ? Number(entitlementSnap.price)
                  : currentPlanPrice;

          const reconsentedAmount =
            typeof renewalMeta.reconsentedAmount === 'number'
              ? Number(renewalMeta.reconsentedAmount)
              : null;
          const hasValidPriceReconsent =
            renewalMeta.priceIncreaseReconsented === true &&
            (reconsentedAmount === null ||
              reconsentedAmount >= currentPlanPrice);

          if (currentPlanPrice > snapPrice && !hasValidPriceReconsent) {
            return {
              kind: 'SKIP',
              result: {
                subscriptionId: Number(sub.id),
                userId,
                planCode,
                billingPeriodKey,
                attempt: 0,
                outcome: 'SKIPPED_PRICE_INCREASE_RECONSENT_REQUIRED',
                status: 'FAILED_TERMINAL',
                providerRequestId: null,
                providerTxId: null,
                paymentTransactionId: null,
                newExpiresAt: toIsoOrNull(sub.expires_at),
                nextBillingAt: toIsoOrNull(sub.next_billing_at),
                nextRetryAt: null,
                tierSyncStatus: 'NOT_APPLICABLE',
                reasonCode: `PLAN_PRICE_INCREASED_FROM_${snapPrice}_TO_${currentPlanPrice}_WITHOUT_RECONSENT`,
              },
            };
          }

          // 6. Kiểm tra hạn thu phí (`now >= next_billing_at`)
          if (!dueDate || new Date(dueDate).getTime() > now.getTime()) {
            return {
              kind: 'SKIP',
              result: {
                subscriptionId: Number(sub.id),
                userId,
                planCode,
                billingPeriodKey,
                attempt: 0,
                outcome: 'SKIPPED_NOT_DUE',
                status: 'IN_PROGRESS',
                providerRequestId: null,
                providerTxId: null,
                paymentTransactionId: null,
                newExpiresAt: toIsoOrNull(sub.expires_at),
                nextBillingAt: toIsoOrNull(sub.next_billing_at),
                nextRetryAt: null,
                tierSyncStatus: 'NOT_APPLICABLE',
                reasonCode: 'NOT_YET_DUE',
              },
            };
          }

          // 7. Kiểm tra mandate Direct Debit của user (bắt buộc ACTIVE, có encrypted_token_ref + subscription_id, ngân hàng đang được bật)
          const userMandates =
            await this.subscriptionRepository.findUserDirectDebitMandates(
              manager,
              userId,
            );
          const preferredMandateId =
            typeof renewalMeta.mandateId === 'string' &&
            renewalMeta.mandateId.trim().length > 0
              ? renewalMeta.mandateId.trim()
              : null;
          const candidateMandate = preferredMandateId
            ? (userMandates.find((m) => m.id === preferredMandateId) ??
              userMandates.find((m) => m.status === 'ACTIVE') ??
              userMandates[0] ??
              null)
            : (userMandates.find((m) => m.status === 'ACTIVE') ??
              userMandates[0] ??
              null);

          if (
            !candidateMandate ||
            candidateMandate.status !== 'ACTIVE' ||
            !candidateMandate.subscription_id ||
            !candidateMandate.encrypted_token_ref ||
            !isEncryptedMandateSecret(candidateMandate.encrypted_token_ref)
          ) {
            return {
              kind: 'SKIP',
              result: {
                subscriptionId: Number(sub.id),
                userId,
                planCode,
                billingPeriodKey,
                attempt: 0,
                outcome: 'SKIPPED_MANDATE_NOT_ACTIVE',
                status: 'FAILED_TERMINAL',
                providerRequestId: null,
                providerTxId: null,
                paymentTransactionId: null,
                newExpiresAt: toIsoOrNull(sub.expires_at),
                nextBillingAt: toIsoOrNull(sub.next_billing_at),
                nextRetryAt: null,
                tierSyncStatus: 'NOT_APPLICABLE',
                reasonCode: candidateMandate
                  ? `MANDATE_STATUS_${candidateMandate.status}`
                  : 'MANDATE_MISSING',
              },
            };
          }

          try {
            await this.assertSupportedDirectDebitBank(
              String(candidateMandate.bank_bin),
              manager,
              { forExistingActiveMandateRenewal: true },
            );
          } catch {
            return {
              kind: 'SKIP',
              result: {
                subscriptionId: Number(sub.id),
                userId,
                planCode,
                billingPeriodKey,
                attempt: 0,
                outcome: 'SKIPPED_MANDATE_NOT_ACTIVE',
                status: 'FAILED_TERMINAL',
                providerRequestId: null,
                providerTxId: null,
                paymentTransactionId: null,
                newExpiresAt: toIsoOrNull(sub.expires_at),
                nextBillingAt: toIsoOrNull(sub.next_billing_at),
                nextRetryAt: null,
                tierSyncStatus: 'NOT_APPLICABLE',
                reasonCode: 'MANDATE_BANK_DISABLED_OR_UNCERTIFIED',
              },
            };
          }

          // 8. Kiểm tra lịch sử các attempt của kỳ `billingPeriodKey`
          const periodAttempts =
            await this.subscriptionRepository.findRenewalAttemptsByPeriod(
              manager,
              Number(sub.id),
              billingPeriodKey,
            );

          const succeededAttempt = periodAttempts.find(
            (a) => a.status === 'SUCCEEDED',
          );
          if (succeededAttempt) {
            return {
              kind: 'SKIP',
              result: {
                subscriptionId: Number(sub.id),
                userId,
                planCode,
                billingPeriodKey,
                attempt: Number(succeededAttempt.attempt),
                outcome: 'SKIPPED_LOCKED_OR_ALREADY_PROCESSED',
                status: 'SUCCEEDED',
                providerRequestId: succeededAttempt.provider_request_id,
                providerTxId: succeededAttempt.provider_tx_id,
                paymentTransactionId: succeededAttempt.payment_transaction_id,
                newExpiresAt: toIsoOrNull(sub.expires_at),
                nextBillingAt: toIsoOrNull(sub.next_billing_at),
                nextRetryAt: null,
                tierSyncStatus: 'NOT_APPLICABLE',
                reasonCode: 'PERIOD_ALREADY_SUCCEEDED',
              },
            };
          }

          const uncertainAttempt = periodAttempts.find(
            (a) => a.status === 'UNCERTAIN_PENDING_RECONCILE',
          );
          if (uncertainAttempt) {
            return {
              kind: 'RECONCILE_UNCERTAIN',
              sub,
              mandate: candidateMandate,
              uncertainAttempt,
              billingPeriodKey,
              amount: currentPlanPrice,
            };
          }

          const inProgressAttempt = periodAttempts.find(
            (a) =>
              a.status === 'IN_PROGRESS' &&
              a.lease_until !== null &&
              new Date(a.lease_until).getTime() > now.getTime(),
          );
          if (inProgressAttempt) {
            return {
              kind: 'SKIP',
              result: {
                subscriptionId: Number(sub.id),
                userId,
                planCode,
                billingPeriodKey,
                attempt: Number(inProgressAttempt.attempt),
                outcome: 'SKIPPED_LOCKED_OR_ALREADY_PROCESSED',
                status: 'IN_PROGRESS',
                providerRequestId: inProgressAttempt.provider_request_id,
                providerTxId: inProgressAttempt.provider_tx_id,
                paymentTransactionId: null,
                newExpiresAt: toIsoOrNull(sub.expires_at),
                nextBillingAt: toIsoOrNull(sub.next_billing_at),
                nextRetryAt: null,
                tierSyncStatus: 'NOT_APPLICABLE',
                reasonCode: 'IN_PROGRESS_LEASE_ACTIVE',
              },
            };
          }

          const terminalFailedAttempt = periodAttempts.find(
            (a) => a.status === 'FAILED_TERMINAL',
          );
          if (terminalFailedAttempt) {
            return {
              kind: 'SKIP',
              result: {
                subscriptionId: Number(sub.id),
                userId,
                planCode,
                billingPeriodKey,
                attempt: Number(terminalFailedAttempt.attempt),
                outcome: 'SKIPPED_MAX_ATTEMPTS_EXHAUSTED',
                status: 'FAILED_TERMINAL',
                providerRequestId: terminalFailedAttempt.provider_request_id,
                providerTxId: terminalFailedAttempt.provider_tx_id,
                paymentTransactionId: null,
                newExpiresAt: toIsoOrNull(sub.expires_at),
                nextBillingAt: toIsoOrNull(sub.next_billing_at),
                nextRetryAt: null,
                tierSyncStatus: 'NOT_APPLICABLE',
                reasonCode:
                  terminalFailedAttempt.failure_code ??
                  'TERMINAL_FAILURE_NO_RETRY',
              },
            };
          }

          if (periodAttempts.length >= MAX_RENEWAL_ATTEMPTS) {
            const lastAtt = periodAttempts[periodAttempts.length - 1];
            return {
              kind: 'SKIP',
              result: {
                subscriptionId: Number(sub.id),
                userId,
                planCode,
                billingPeriodKey,
                attempt: Number(lastAtt.attempt),
                outcome: 'SKIPPED_MAX_ATTEMPTS_EXHAUSTED',
                status: lastAtt.status,
                providerRequestId: lastAtt.provider_request_id,
                providerTxId: lastAtt.provider_tx_id,
                paymentTransactionId: null,
                newExpiresAt: toIsoOrNull(sub.expires_at),
                nextBillingAt: toIsoOrNull(sub.next_billing_at),
                nextRetryAt: null,
                tierSyncStatus: 'NOT_APPLICABLE',
                reasonCode: 'MAX_RENEWAL_ATTEMPTS_REACHED',
              },
            };
          }

          const latestAttempt =
            periodAttempts.length > 0
              ? periodAttempts[periodAttempts.length - 1]
              : null;
          if (
            latestAttempt &&
            latestAttempt.status === 'FAILED_RETRYABLE' &&
            latestAttempt.next_retry_at &&
            new Date(latestAttempt.next_retry_at).getTime() > now.getTime()
          ) {
            return {
              kind: 'SKIP',
              result: {
                subscriptionId: Number(sub.id),
                userId,
                planCode,
                billingPeriodKey,
                attempt: Number(latestAttempt.attempt),
                outcome: 'SKIPPED_BACKOFF_NOT_ELAPSED',
                status: 'FAILED_RETRYABLE',
                providerRequestId: latestAttempt.provider_request_id,
                providerTxId: latestAttempt.provider_tx_id,
                paymentTransactionId: null,
                newExpiresAt: toIsoOrNull(sub.expires_at),
                nextBillingAt: toIsoOrNull(sub.next_billing_at),
                nextRetryAt: toIsoOrNull(latestAttempt.next_retry_at),
                tierSyncStatus: 'NOT_APPLICABLE',
                reasonCode: 'RETRY_BACKOFF_PENDING',
              },
            };
          }

          const nextAttemptNumber = Number(latestAttempt?.attempt ?? 0) + 1;
          const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '');
          const randHex = randomBytes(3).toString('hex').toUpperCase();
          const providerRequestId = `GMREN-${sub.id}-A${nextAttemptNumber}-${dateStamp}-${randHex}`;
          const cycleInfo = this.resolveRenewalCycleDuration(
            Number(sub.plan_billing_cycle_days) || 30,
          );
          const periodStartAt = dueDate ? new Date(dueDate) : now;
          const existingAnchorDay =
            typeof renewalMeta.billingAnchorDay === 'number'
              ? renewalMeta.billingAnchorDay
              : undefined;
          const periodEndAt =
            cycleInfo.testRenewalHoursApplied !== null
              ? new Date(periodStartAt.getTime() + cycleInfo.durationMs)
              : computeNextSubscriptionCycleEnd(
                  periodStartAt,
                  cycleInfo.cycleDays,
                  { anchorDayOfMonth: existingAnchorDay },
                ).nextDate;

          const insertedAttempt =
            await this.subscriptionRepository.insertRenewalAttempt(manager, {
              subscriptionId: Number(sub.id),
              userId,
              planId: Number(sub.plan_id),
              mandateId: candidateMandate.id,
              billingPeriodKey,
              attempt: nextAttemptNumber,
              provider: 'TINGEE',
              providerRequestId,
              amount: currentPlanPrice,
              currency: 'VND',
              priceSnapshot: {
                planCode,
                price: currentPlanPrice,
                consentedPrice: snapPrice,
                workerId,
                bankBin: String(candidateMandate.bank_bin),
                bankCode: candidateMandate.bank_code,
              },
              status: 'IN_PROGRESS',
              workerId,
              leaseUntil: new Date(now.getTime() + LEASE_DURATION_MS),
              periodStartAt,
              periodEndAt,
              createdAt: now,
            });

          return {
            kind: 'CHARGE_ATTEMPT',
            sub,
            mandate: candidateMandate,
            attemptRow: insertedAttempt,
            billingPeriodKey,
            amount: currentPlanPrice,
          };
        },
      );
    } catch (error: unknown) {
      // Nếu đụng unique constraint `uq_sub_renewal_one_active_in_progress_per_period` hoặc `uq_sub_renewal_one_success_per_period` do worker đồng thời
      if (pgErrorCode(error) === '23505') {
        return {
          subscriptionId,
          userId: 0,
          planCode: 'CONCURRENT',
          billingPeriodKey: `sub:${subscriptionId}`,
          attempt: 1,
          outcome: 'SKIPPED_LOCKED_OR_ALREADY_PROCESSED',
          status: 'IN_PROGRESS',
          providerRequestId: null,
          providerTxId: null,
          paymentTransactionId: null,
          newExpiresAt: null,
          nextBillingAt: null,
          nextRetryAt: null,
          tierSyncStatus: 'NOT_APPLICABLE',
          reasonCode: 'CONCURRENT_WORKER_UNIQUE_LOCK',
        };
      }
      throw error;
    }

    if (phase1.kind === 'SKIP') {
      return phase1.result;
    }

    if (phase1.kind === 'RECONCILE_UNCERTAIN') {
      return await this.reconcileUncertainRenewalAttempt({
        sub: phase1.sub,
        mandate: phase1.mandate,
        uncertainAttempt: phase1.uncertainAttempt,
        billingPeriodKey: phase1.billingPeriodKey,
        amount: phase1.amount,
        now,
        maxAttempts: MAX_RENEWAL_ATTEMPTS,
        gracePeriodMs: GRACE_PERIOD_MS,
      });
    }

    // phase1.kind === 'CHARGE_ATTEMPT': thực thi thu tiền Direct Debit 1 lần duy nhất cho attempt này
    const { sub, mandate, attemptRow, billingPeriodKey, amount } = phase1;
    const userId = Number(sub.user_id);
    const planCode = sub.plan_code.trim().toUpperCase();
    const attemptNum = Number(attemptRow.attempt);

    const decryptedTokenRef = decryptMandateSecret(
      mandate.encrypted_token_ref!,
      this.resolveMandateEncryptionKey(),
    );

    type ChargeExecutionOutcome =
      | {
          kind: 'SUCCESS';
          providerTxId: string;
          rawCode: string;
        }
      | {
          kind: 'UNCERTAIN';
          errorCode: string;
          errorMessage: string;
          providerTxId: string | null;
        }
      | {
          kind: 'FAILED_TERMINAL';
          errorCode: string;
          errorMessage: string;
        }
      | {
          kind: 'FAILED_RETRYABLE';
          errorCode: string;
          errorMessage: string;
        };

    let chargeOutcome: ChargeExecutionOutcome;

    if (!this.tingeeDirectDebitAdapter?.isConfigured) {
      chargeOutcome = {
        kind: 'SUCCESS',
        providerTxId: `TINGEE-REN-SIM-${attemptRow.provider_request_id}`,
        rawCode: '00',
      };
    } else {
      try {
        const renewalTransferContent = buildSubscriptionTransferContent({
          prefix: this.configService?.get('tingee', { infer: true })?.vietQr
            .transferContentPrefix,
          planCode,
          planName: sub.plan_name,
          orderCode: attemptRow.provider_request_id,
        });
        const safeRes = await this.tingeeDirectDebitAdapter.chargeSafely({
          requestId: attemptRow.provider_request_id,
          subscriptionId: mandate.subscription_id!,
          tokenRef: decryptedTokenRef,
          amount,
          description: renewalTransferContent,
          partnerCode: String(mandate.bank_bin),
          serviceProviderName: mandate.bank_code,
        });

        const txStatus = safeRes.transaction?.status ?? 'UNKNOWN';
        const txAmount = safeRes.transaction?.amount;
        const amountMatches =
          txAmount === null ||
          txAmount === undefined ||
          Number(txAmount) === amount;

        if (
          txStatus === 'SUCCESS' &&
          !safeRes.requiresReconciliation &&
          amountMatches
        ) {
          chargeOutcome = {
            kind: 'SUCCESS',
            providerTxId:
              safeRes.transaction?.transactionId ??
              `TINGEE-REN-${attemptRow.provider_request_id}`,
            rawCode: safeRes.transaction?.rawCode ?? '00',
          };
        } else if (txStatus === 'FAILED' && !safeRes.requiresReconciliation) {
          chargeOutcome = {
            kind: 'FAILED_TERMINAL',
            errorCode: `PROVIDER_DECLINED_${safeRes.transaction?.rawCode ?? 'FAILED'}`,
            errorMessage:
              'Ngân hàng/Tingee từ chối giao dịch trích nợ tự động.',
          };
        } else {
          chargeOutcome = {
            kind: 'UNCERTAIN',
            errorCode: 'CHARGE_UNCERTAIN_PENDING_RECONCILE',
            errorMessage:
              'Kết quả trích nợ chưa xác định rõ (timeout/lost response); bắt buộc đối soát get-transaction-status trước khi retry.',
            providerTxId: safeRes.transaction?.transactionId ?? null,
          };
        }
      } catch (error: unknown) {
        const httpStatus =
          error instanceof HttpException ? error.getStatus() : null;
        const respObj =
          error instanceof HttpException
            ? (error.getResponse() as Record<string, unknown>)
            : null;
        const errCode =
          respObj && typeof respObj.errorCode === 'string'
            ? respObj.errorCode
            : error instanceof Error
              ? error.name
              : 'CHARGE_ERROR';
        const errMsg =
          error instanceof Error
            ? error.message
            : 'Lỗi khi gọi cổng Direct Debit Tingee';

        if (
          httpStatus === 504 ||
          errCode === 'PAYMENT_PROVIDER_TIMEOUT' ||
          errMsg.toLowerCase().includes('timeout')
        ) {
          chargeOutcome = {
            kind: 'UNCERTAIN',
            errorCode: 'PAYMENT_PROVIDER_TIMEOUT',
            errorMessage: errMsg,
            providerTxId: null,
          };
        } else if (
          errCode === 'PAYMENT_PROVIDER_REJECTED' ||
          (httpStatus !== null && httpStatus >= 400 && httpStatus < 500)
        ) {
          // 4xx / từ chối nghiệp vụ: KHÔNG retry
          const providerCode =
            respObj && typeof respObj.providerCode === 'string'
              ? respObj.providerCode
              : null;
          chargeOutcome = {
            kind: 'FAILED_TERMINAL',
            errorCode: providerCode
              ? `PAYMENT_PROVIDER_REJECTED_${providerCode}`
              : 'PAYMENT_PROVIDER_REJECTED',
            errorMessage: errMsg,
          };
        } else {
          // 503 / lỗi kết nối tạm thời mà lệnh chưa gửi thành công
          chargeOutcome = {
            kind: 'FAILED_RETRYABLE',
            errorCode: errCode || 'PAYMENT_PROVIDER_UNAVAILABLE',
            errorMessage: errMsg,
          };
        }
      }
    }

    if (chargeOutcome.kind === 'SUCCESS') {
      return await this.finalizeRenewalSuccess({
        sub,
        mandate,
        attemptRow,
        billingPeriodKey,
        amount,
        providerTxId: chargeOutcome.providerTxId,
        now,
        outcome: 'RENEWED_SUCCESS',
      });
    }

    if (chargeOutcome.kind === 'UNCERTAIN') {
      await this.inTransaction(async (manager) => {
        await this.subscriptionRepository.updateRenewalAttempt(
          manager,
          attemptRow.id,
          {
            status: 'UNCERTAIN_PENDING_RECONCILE',
            providerTxId: chargeOutcome.providerTxId,
            failureCode: chargeOutcome.errorCode,
            failureMessage: chargeOutcome.errorMessage,
            leaseUntil: null,
            updatedAt: now,
          },
        );
      });

      return {
        subscriptionId: Number(sub.id),
        userId,
        planCode,
        billingPeriodKey,
        attempt: attemptNum,
        outcome: 'UNCERTAIN_PENDING_RECONCILE',
        status: 'UNCERTAIN_PENDING_RECONCILE',
        providerRequestId: attemptRow.provider_request_id,
        providerTxId: chargeOutcome.providerTxId,
        paymentTransactionId: null,
        newExpiresAt: toIsoOrNull(sub.expires_at),
        nextBillingAt: toIsoOrNull(sub.next_billing_at),
        nextRetryAt: null,
        tierSyncStatus: 'NOT_APPLICABLE',
        reasonCode: chargeOutcome.errorCode,
      };
    }

    const isExhausted =
      chargeOutcome.kind === 'FAILED_TERMINAL' ||
      attemptNum >= MAX_RENEWAL_ATTEMPTS;
    const finalAttemptStatus = isExhausted
      ? 'FAILED_TERMINAL'
      : 'FAILED_RETRYABLE';
    const finalOutcome: SubscriptionRenewalOutcome = isExhausted
      ? 'FAILED_TERMINAL'
      : 'FAILED_RETRYABLE';
    const nextRetryAt = isExhausted
      ? null
      : new Date(now.getTime() + attemptNum * 15 * 60 * 1000);
    const graceUntil = new Date(now.getTime() + GRACE_PERIOD_MS);
    const existingRenewalMeta =
      sub.renewal_metadata && typeof sub.renewal_metadata === 'object'
        ? sub.renewal_metadata
        : {};

    await this.inTransaction(async (manager) => {
      await this.subscriptionRepository.updateRenewalAttempt(
        manager,
        attemptRow.id,
        {
          status: finalAttemptStatus,
          failureCode: chargeOutcome.errorCode,
          failureMessage: chargeOutcome.errorMessage,
          nextRetryAt,
          leaseUntil: null,
          completedAt: now,
          updatedAt: now,
        },
      );

      await this.subscriptionRepository.updateSubscriptionAfterRenewal(
        manager,
        Number(sub.id),
        {
          status: 'PAST_DUE',
          expiresAt: new Date(sub.expires_at ?? now),
          nextBillingAt: new Date(sub.next_billing_at ?? sub.expires_at ?? now),
          renewalMetadata: {
            ...existingRenewalMeta,
            lastRenewalAttempt: attemptNum,
            lastRenewalStatus: finalAttemptStatus,
            lastRenewalErrorCode: chargeOutcome.errorCode,
            lastRenewalFailedAt: now.toISOString(),
            graceUntil: graceUntil.toISOString(),
            nextRetryAt: nextRetryAt ? nextRetryAt.toISOString() : null,
          },
          updatedAt: now,
        },
      );
    });

    return {
      subscriptionId: Number(sub.id),
      userId,
      planCode,
      billingPeriodKey,
      attempt: attemptNum,
      outcome: finalOutcome,
      status: finalAttemptStatus,
      providerRequestId: attemptRow.provider_request_id,
      providerTxId: null,
      paymentTransactionId: null,
      newExpiresAt: toIsoOrNull(sub.expires_at),
      nextBillingAt: toIsoOrNull(sub.next_billing_at),
      nextRetryAt: nextRetryAt ? nextRetryAt.toISOString() : null,
      tierSyncStatus: 'NOT_APPLICABLE',
      reasonCode: chargeOutcome.errorCode,
    };
  }

  /**
   * Đối soát giao dịch trích nợ ở trạng thái `UNCERTAIN_PENDING_RECONCILE` bằng `get-transaction-status`
   * TRƯỚC KHI quyết định hoàn tất hay cho phép retry. Tuyệt đối không gọi `chargeSafely` lần 2 khi chưa đối soát!
   */
  private async reconcileUncertainRenewalAttempt(params: {
    sub: UserSubscriptionJoinedRow;
    mandate: DirectDebitMandateRow;
    uncertainAttempt: SubscriptionRenewalAttemptRow;
    billingPeriodKey: string;
    amount: number;
    now: Date;
    maxAttempts: number;
    gracePeriodMs: number;
  }): Promise<SubscriptionRenewalItemResultDto> {
    const {
      sub,
      mandate,
      uncertainAttempt,
      billingPeriodKey,
      amount,
      now,
      maxAttempts,
      gracePeriodMs,
    } = params;
    const userId = Number(sub.user_id);
    const planCode = sub.plan_code.trim().toUpperCase();
    const attemptNum = Number(uncertainAttempt.attempt);

    if (!this.tingeeDirectDebitAdapter?.isConfigured) {
      return {
        subscriptionId: Number(sub.id),
        userId,
        planCode,
        billingPeriodKey,
        attempt: attemptNum,
        outcome: 'UNCERTAIN_PENDING_RECONCILE',
        status: 'UNCERTAIN_PENDING_RECONCILE',
        providerRequestId: uncertainAttempt.provider_request_id,
        providerTxId: uncertainAttempt.provider_tx_id,
        paymentTransactionId: null,
        newExpiresAt: toIsoOrNull(sub.expires_at),
        nextBillingAt: toIsoOrNull(sub.next_billing_at),
        nextRetryAt: null,
        tierSyncStatus: 'NOT_APPLICABLE',
        reasonCode: 'PROVIDER_ADAPTER_NOT_CONFIGURED_FOR_RECONCILE',
      };
    }

    const decryptedTokenRef = decryptMandateSecret(
      mandate.encrypted_token_ref!,
      this.resolveMandateEncryptionKey(),
    );

    try {
      const txStatusRes =
        await this.tingeeDirectDebitAdapter.getTransactionStatus({
          requestId: uncertainAttempt.provider_request_id,
          subscriptionId: mandate.subscription_id ?? undefined,
          tokenRef: decryptedTokenRef,
          transactionId: uncertainAttempt.provider_tx_id ?? undefined,
        });

      if (txStatusRes.status === 'SUCCESS') {
        const resolvedTxId =
          txStatusRes.transactionId ??
          uncertainAttempt.provider_tx_id ??
          `TINGEE-RECON-${uncertainAttempt.provider_request_id}`;

        return await this.finalizeRenewalSuccess({
          sub,
          mandate,
          attemptRow: uncertainAttempt,
          billingPeriodKey,
          amount,
          providerTxId: resolvedTxId,
          now,
          outcome: 'RECONCILED_SUCCESS',
        });
      }

      if (txStatusRes.status === 'FAILED') {
        const isExhausted = attemptNum >= maxAttempts;
        const nextStatus = isExhausted ? 'FAILED_TERMINAL' : 'FAILED_RETRYABLE';
        const nextOutcome: SubscriptionRenewalOutcome = isExhausted
          ? 'FAILED_TERMINAL'
          : 'FAILED_RETRYABLE';
        // Khi đã xác nhận giao dịch trước KHÔNG trừ tiền (FAILED), cho phép retry ở lượt kế tiếp nếu chưa vượt maxAttempts
        const nextRetryAt = isExhausted ? null : now;
        const graceUntil = new Date(now.getTime() + gracePeriodMs);
        const existingRenewalMeta =
          sub.renewal_metadata && typeof sub.renewal_metadata === 'object'
            ? sub.renewal_metadata
            : {};

        await this.inTransaction(async (manager) => {
          await this.subscriptionRepository.updateRenewalAttempt(
            manager,
            uncertainAttempt.id,
            {
              status: nextStatus,
              failureCode: `RECONCILED_NOT_CHARGED_${txStatusRes.rawCode || 'FAILED'}`,
              failureMessage:
                'Đối soát get-transaction-status xác nhận giao dịch trích nợ trước đó FAILED (chưa trừ tiền).',
              nextRetryAt,
              leaseUntil: null,
              completedAt: now,
              updatedAt: now,
            },
          );

          await this.subscriptionRepository.updateSubscriptionAfterRenewal(
            manager,
            Number(sub.id),
            {
              status: 'PAST_DUE',
              expiresAt: new Date(sub.expires_at ?? now),
              nextBillingAt: new Date(
                sub.next_billing_at ?? sub.expires_at ?? now,
              ),
              renewalMetadata: {
                ...existingRenewalMeta,
                lastRenewalAttempt: attemptNum,
                lastRenewalStatus: nextStatus,
                lastRenewalReconciledAt: now.toISOString(),
                graceUntil: graceUntil.toISOString(),
                nextRetryAt: nextRetryAt ? nextRetryAt.toISOString() : null,
              },
              updatedAt: now,
            },
          );
        });

        return {
          subscriptionId: Number(sub.id),
          userId,
          planCode,
          billingPeriodKey,
          attempt: attemptNum,
          outcome: nextOutcome,
          status: nextStatus,
          providerRequestId: uncertainAttempt.provider_request_id,
          providerTxId: uncertainAttempt.provider_tx_id,
          paymentTransactionId: null,
          newExpiresAt: toIsoOrNull(sub.expires_at),
          nextBillingAt: toIsoOrNull(sub.next_billing_at),
          nextRetryAt: nextRetryAt ? nextRetryAt.toISOString() : null,
          tierSyncStatus: 'NOT_APPLICABLE',
          reasonCode: `RECONCILED_NOT_CHARGED_${txStatusRes.rawCode || 'FAILED'}`,
        };
      }

      // Vẫn đang PENDING / UNKNOWN tại provider -> giữ nguyên UNCERTAIN_PENDING_RECONCILE, tuyệt đối không charge lại
      return {
        subscriptionId: Number(sub.id),
        userId,
        planCode,
        billingPeriodKey,
        attempt: attemptNum,
        outcome: 'UNCERTAIN_PENDING_RECONCILE',
        status: 'UNCERTAIN_PENDING_RECONCILE',
        providerRequestId: uncertainAttempt.provider_request_id,
        providerTxId:
          txStatusRes.transactionId ?? uncertainAttempt.provider_tx_id,
        paymentTransactionId: null,
        newExpiresAt: toIsoOrNull(sub.expires_at),
        nextBillingAt: toIsoOrNull(sub.next_billing_at),
        nextRetryAt: null,
        tierSyncStatus: 'NOT_APPLICABLE',
        reasonCode: 'RECONCILE_STILL_PENDING',
      };
    } catch {
      return {
        subscriptionId: Number(sub.id),
        userId,
        planCode,
        billingPeriodKey,
        attempt: attemptNum,
        outcome: 'UNCERTAIN_PENDING_RECONCILE',
        status: 'UNCERTAIN_PENDING_RECONCILE',
        providerRequestId: uncertainAttempt.provider_request_id,
        providerTxId: uncertainAttempt.provider_tx_id,
        paymentTransactionId: null,
        newExpiresAt: toIsoOrNull(sub.expires_at),
        nextBillingAt: toIsoOrNull(sub.next_billing_at),
        nextRetryAt: null,
        tierSyncStatus: 'NOT_APPLICABLE',
        reasonCode: 'RECONCILE_QUERY_FAILED',
      };
    }
  }

  private async finalizeRenewalSuccess(params: {
    sub: UserSubscriptionJoinedRow;
    mandate: DirectDebitMandateRow;
    attemptRow: SubscriptionRenewalAttemptRow;
    billingPeriodKey: string;
    amount: number;
    providerTxId: string;
    now: Date;
    outcome: 'RENEWED_SUCCESS' | 'RECONCILED_SUCCESS';
  }): Promise<SubscriptionRenewalItemResultDto> {
    const {
      sub,
      mandate,
      attemptRow,
      billingPeriodKey,
      amount,
      providerTxId,
      now,
      outcome,
    } = params;
    const userId = Number(sub.user_id);
    const planCode = sub.plan_code.trim().toUpperCase();
    const attemptNum = Number(attemptRow.attempt);
    const tier = mapPlanCodeToTier(planCode);
    const features = mapPlanFeaturesToCamelCase(sub.plan_features, tier);
    const cycleInfo = this.resolveRenewalCycleDuration(
      Number(sub.plan_billing_cycle_days) || 30,
    );

    const existingRenewalMeta =
      sub.renewal_metadata && typeof sub.renewal_metadata === 'object'
        ? sub.renewal_metadata
        : {};
    const existingAnchorDay =
      typeof existingRenewalMeta.billingAnchorDay === 'number'
        ? existingRenewalMeta.billingAnchorDay
        : undefined;

    const prevExpiresMs = sub.expires_at
      ? new Date(sub.expires_at).getTime()
      : now.getTime();
    const anchorMs = Math.max(now.getTime(), prevExpiresMs);
    const anchorDate = new Date(anchorMs);
    const nextCalendarCycle =
      cycleInfo.testRenewalHoursApplied === null
        ? computeNextSubscriptionCycleEnd(anchorDate, cycleInfo.cycleDays, {
            anchorDayOfMonth: existingAnchorDay,
          })
        : null;
    const newExpiresAt = nextCalendarCycle
      ? nextCalendarCycle.nextDate
      : new Date(anchorMs + cycleInfo.durationMs);
    const resolvedAnchorDay =
      nextCalendarCycle?.anchorDayOfMonth ?? existingAnchorDay ?? null;
    const nextBillingAt = new Date(newExpiresAt.getTime());

    // 1. Đồng bộ tier sang SVC-1 qua ResilientHttpService; nếu lỗi -> PAID_PENDING_SYNC + outbox FAILED (KHÔNG rollback giao dịch đã trừ tiền)
    const syncRes = await this.syncUserTierToSvc1(
      userId,
      tier,
      features.maxRecipients,
    );
    const paymentStatus: 'PAID' | 'PAID_PENDING_SYNC' = syncRes.ok
      ? 'PAID'
      : 'PAID_PENDING_SYNC';
    const subStatus: 'ACTIVE' | 'PAID_PENDING_SYNC' = syncRes.ok
      ? 'ACTIVE'
      : 'PAID_PENDING_SYNC';
    const tierSyncStatus: 'SYNCED' | 'PENDING_SYNC' = syncRes.ok
      ? 'SYNCED'
      : 'PENDING_SYNC';

    const orderCode = attemptRow.provider_request_id;
    const planCatalogItem: SubscriptionPlanCatalogItem = {
      id: Number(sub.plan_id),
      code: planCode,
      tier,
      name: sub.plan_name,
      description: null,
      price: amount,
      currency: 'VND',
      billingCycleDays: cycleInfo.cycleDays,
      features,
      version: 1,
    };
    const entitlementSnapshot = buildPlanEntitlementSnapshot(
      planCatalogItem,
      now,
      planCatalogItem.version,
    );

    let paymentTransactionId = '';

    await this.inTransaction(async (manager) => {
      paymentTransactionId =
        await this.subscriptionRepository.insertCompletedRenewalPaymentTransaction(
          manager,
          {
            userId,
            subscriptionId: Number(sub.id),
            plan: planCatalogItem,
            orderCode,
            amount,
            provider: 'TINGEE',
            providerTxId,
            status: paymentStatus,
            paymentData: {
              paymentMethod: 'DIRECT_DEBIT',
              transactionType: 'RENEWAL',
              billingPeriodKey,
              attempt: attemptNum,
              mandateId: mandate.id,
              bankBin: String(mandate.bank_bin),
              bankCode: mandate.bank_code,
              maskedAccount: mandate.masked_account ?? null,
              tierSyncStatus,
            },
            paidAt: now,
          },
        );

      await this.subscriptionRepository.updateRenewalAttempt(
        manager,
        attemptRow.id,
        {
          status: 'SUCCEEDED',
          providerTxId,
          paymentTransactionId,
          failureCode: null,
          failureMessage: null,
          nextRetryAt: null,
          leaseUntil: null,
          completedAt: now,
          updatedAt: now,
        },
      );

      await this.creditSubscriptionPlanBonusInTx(manager, {
        userId,
        bonusCoins: features.bonusCoins,
        tier,
        planCode,
        orderCode,
      });

      await this.subscriptionRepository.updateSubscriptionAfterRenewal(
        manager,
        Number(sub.id),
        {
          status: subStatus,
          expiresAt: newExpiresAt,
          nextBillingAt,
          renewalMetadata: {
            ...existingRenewalMeta,
            ...(typeof resolvedAnchorDay === 'number'
              ? { billingAnchorDay: resolvedAnchorDay }
              : {}),
            entitlementSnapshot,
            lastRenewedAt: now.toISOString(),
            lastRenewalPeriodKey: billingPeriodKey,
            lastRenewalAttempt: attemptNum,
            lastRenewalPaymentId: paymentTransactionId,
            lastRenewalProviderTxId: providerTxId,
            tierSyncStatus,
            graceUntil: null,
            nextRetryAt: null,
          },
          updatedAt: now,
        },
      );

      await this.subscriptionRepository.insertOutboxEvent(manager, {
        aggregateType: 'USER_SUBSCRIPTION',
        aggregateId: String(sub.id),
        eventType: 'SVC1_SUBSCRIPTION_TIER_SYNC',
        destination: 'user-service',
        dedupeKey: `svc1-tier-sync:${orderCode}`,
        status: syncRes.ok ? 'PUBLISHED' : 'FAILED',
        lastError: syncRes.ok ? null : syncRes.errorMessage,
        publishedAt: syncRes.ok ? now : null,
        createdAt: now,
        payload: {
          orderCode,
          paymentId: paymentTransactionId,
          subscriptionId: Number(sub.id),
          userId,
          tier,
          maxRecipientsQuota: features.maxRecipients,
          providerTxId,
          amountPaid: amount,
          source: 'AUTO_RENEWAL',
        },
      });
    });

    await this.notifySvc4OnRenewalIfConfigured({
      userId,
      subscriptionId: Number(sub.id),
      planCode,
      tier,
      expiresAt: newExpiresAt.toISOString(),
      orderCode,
    });

    return {
      subscriptionId: Number(sub.id),
      userId,
      planCode,
      billingPeriodKey,
      attempt: attemptNum,
      outcome,
      status: 'SUCCEEDED',
      providerRequestId: attemptRow.provider_request_id,
      providerTxId,
      paymentTransactionId,
      newExpiresAt: newExpiresAt.toISOString(),
      nextBillingAt: nextBillingAt.toISOString(),
      nextRetryAt: null,
      tierSyncStatus,
      reasonCode: null,
    };
  }

  /**
   * Tuỳ chọn thông báo sang `SVC-4` (`reminder-service`) qua `ResilientHttpService` nếu bật `BILLING_ENABLE_SVC4_RENEWAL_NOTIFY=true`.
   * Hiện tại `SVC-4` chưa có internal receiver cho sự kiện gia hạn; lỗi gọi (nếu bật) không bao giờ làm hỏng giao dịch gia hạn đã thu tiền.
   */
  private async notifySvc4OnRenewalIfConfigured(payload: {
    userId: number;
    subscriptionId: number;
    planCode: string;
    tier: SubscriptionTier;
    expiresAt: string;
    orderCode: string;
  }): Promise<void> {
    if (
      process.env.BILLING_ENABLE_SVC4_RENEWAL_NOTIFY?.trim().toLowerCase() !==
      'true'
    ) {
      return;
    }
    const reminderServiceUrl = getServiceUrl('reminder-service');
    try {
      await this.resilientHttp.request({
        serviceName: 'reminder-service',
        url: `${reminderServiceUrl}/api/v1/internal/notifications/subscription-renewed`,
        method: 'POST',
        body: payload,
        timeoutMs: 1500,
        maxRetries: 1,
      });
    } catch (error: unknown) {
      const msg =
        error instanceof Error ? error.message : 'SVC-4 notification failed';
      this.logger.warn(
        `Optional SVC-4 renewal notify failed for subscriptionId=${payload.subscriptionId}: ${msg}`,
      );
    }
  }

  // ===========================================================================
  // PROMPT 19: SUBSCRIPTION SELF-SERVICE
  // - POST /api/v1/subscriptions/trial
  // - POST /api/v1/subscriptions/change-plan
  // - POST /api/v1/subscriptions/cancel
  // - PATCH /api/v1/subscriptions/auto-renew
  // - PATCH /api/v1/subscriptions/payment-method
  // ===========================================================================

  private assertValidPositiveUserId(userId: number): void {
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_USER_ID',
        message: 'userId không hợp lệ.',
      });
    }
  }

  private buildMaskedMandateDtoFromRow(
    mandate: DirectDebitMandateRow,
  ): MaskedMandateDto {
    return {
      mandateIdMasked: maskSensitiveIdentifier(mandate.id) ?? '********',
      provider: String(mandate.provider ?? 'TINGEE').toUpperCase(),
      status: String(mandate.status).toUpperCase(),
      authorizedAt: toIsoOrNull(mandate.activated_at ?? mandate.created_at),
    };
  }

  private async resolveActiveOwnedDirectDebitMandate(
    manager: EntityManager,
    userId: number,
    requestedMandateId?: string | null,
    errorCodeIfMissing: string = 'ACTIVE_DIRECT_DEBIT_MANDATE_REQUIRED',
  ): Promise<DirectDebitMandateRow> {
    const trimmedMandateId = requestedMandateId?.trim() || null;
    if (trimmedMandateId) {
      const byId = await this.subscriptionRepository.findDirectDebitMandateById(
        manager,
        trimmedMandateId,
      );
      if (byId && Number(byId.user_id) !== userId) {
        throw new ForbiddenException({
          statusCode: 403,
          errorCode: 'FORBIDDEN_MANDATE_OWNER',
          message:
            'Bạn không có quyền sử dụng mandate Direct Debit của tài khoản khác.',
        });
      }
      if (
        !byId ||
        byId.status !== 'ACTIVE' ||
        !byId.subscription_id ||
        !byId.encrypted_token_ref ||
        !isEncryptedMandateSecret(byId.encrypted_token_ref)
      ) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: errorCodeIfMissing,
          message:
            'Mandate Direct Debit được chỉ định không tồn tại hoặc chưa ở trạng thái ACTIVE hợp lệ.',
        });
      }
      await this.assertSupportedDirectDebitBank(String(byId.bank_bin));
      return byId;
    }

    const userMandates =
      await this.subscriptionRepository.findUserDirectDebitMandates(
        manager,
        userId,
      );
    const activeMandate =
      userMandates.find(
        (m) =>
          m.status === 'ACTIVE' &&
          Boolean(m.subscription_id) &&
          Boolean(m.encrypted_token_ref) &&
          isEncryptedMandateSecret(String(m.encrypted_token_ref)),
      ) ?? null;

    if (!activeMandate) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: errorCodeIfMissing,
        message:
          'Không tìm thấy mandate Direct Debit ở trạng thái ACTIVE của tài khoản này.',
      });
    }

    await this.assertSupportedDirectDebitBank(String(activeMandate.bank_bin));
    return activeMandate;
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
    const autoRenewAfterTrial = Boolean(dto.autoRenewAfterTrial);
    const trialAutoRenewConsent = Boolean(dto.trialAutoRenewConsent);

    if (autoRenewAfterTrial && !trialAutoRenewConsent) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'TRIAL_AUTO_RENEW_REQUIRES_CONSENT_AND_MANDATE',
        message:
          'Bật tự động gia hạn sau thời gian dùng thử bắt buộc phải có trialAutoRenewConsent=true và mandate Direct Debit đang ACTIVE.',
      });
    }

    const now = new Date();
    const preflight = await this.inTransaction(
      async (
        manager,
      ): Promise<
        | { kind: 'REPLAY'; response: SubscriptionTrialResponseDto }
        | {
            kind: 'PROCEED';
            plan: SubscriptionPlanCatalogItem;
            mandate: DirectDebitMandateRow | null;
          }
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
                autoRenew: Boolean(replayRow.auto_renew),
                trialAutoRenewConsent: Boolean(
                  replayMeta.trialAutoRenewConsent,
                ),
                nextBillingAt: toIsoOrNull(replayRow.next_billing_at),
                paymentMethod: replayRow.auto_renew ? 'DIRECT_DEBIT' : 'NONE',
                mandate: null,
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

        let mandate: DirectDebitMandateRow | null = null;
        if (autoRenewAfterTrial) {
          mandate = await this.resolveActiveOwnedDirectDebitMandate(
            manager,
            userId,
            dto.mandateId ?? null,
            'TRIAL_AUTO_RENEW_REQUIRES_CONSENT_AND_MANDATE',
          );
        }

        return {
          kind: 'PROCEED',
          plan,
          mandate,
        };
      },
    );

    if (preflight.kind === 'REPLAY') {
      return preflight.response;
    }

    const { plan, mandate } = preflight;
    const expiresAt = new Date(now.getTime() + trialDays * 86_400_000);
    const nextBillingAt = autoRenewAfterTrial ? expiresAt : null;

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
      trialAutoRenewConsent: autoRenewAfterTrial && trialAutoRenewConsent,
      autoRenewConsent: autoRenewAfterTrial && trialAutoRenewConsent,
      trialIdempotencyKey: idempotencyKey,
      nextPaymentMethod: autoRenewAfterTrial ? 'DIRECT_DEBIT' : 'NONE',
      mandateId: mandate ? mandate.id : null,
      consentedAmount: plan.price,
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
          autoRenew: autoRenewAfterTrial,
          nextBillingAt,
          preferredProvider: 'TINGEE',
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
      autoRenew: autoRenewAfterTrial,
      trialAutoRenewConsent: autoRenewAfterTrial && trialAutoRenewConsent,
      nextBillingAt: nextBillingAt ? nextBillingAt.toISOString() : null,
      paymentMethod: autoRenewAfterTrial ? 'DIRECT_DEBIT' : 'NONE',
      mandate: mandate ? this.buildMaskedMandateDtoFromRow(mandate) : null,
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
          autoRenewConsent: Boolean(dto.autoRenewConsent),
          quoteSnapshot: quote,
        },
      };

      if (dto.autoRenewConsent === true && targetPrice > currentPrice) {
        updatedMeta.priceIncreaseReconsented = true;
        updatedMeta.reconsentedAmount = targetPrice;
      }

      await this.subscriptionRepository.updateSubscriptionSelfService(manager, {
        subscriptionId: Number(activeSub.id),
        userId,
        status: String(activeSub.status),
        autoRenew: Boolean(activeSub.auto_renew),
        nextBillingAt: activeSub.next_billing_at
          ? new Date(activeSub.next_billing_at)
          : null,
        preferredProvider: activeSub.preferred_provider ?? 'TINGEE',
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
          mandateUnlinked: false,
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
        preferredProvider: activeSub.preferred_provider ?? 'TINGEE',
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
        mandateUnlinked: false,
        entitlement,
        idempotentReplay: false,
      };
    });
  }

  /**
   * `PATCH /api/v1/subscriptions/auto-renew`
   * Bật/tắt tự động gia hạn:
   * - Chỉ cho phép bật `autoRenew = true` khi phương thức thanh toán là `DIRECT_DEBIT` có mandate `ACTIVE` của chính user và có `autoRenewConsent = true`.
   * - Gói dùng `BANK_TRANSFER` không bao giờ bật được `autoRenew = true`.
   * - Tắt `autoRenew = false` không làm mất quyền lợi hiện tại và KHÔNG tự động unlink mandate.
   */
  async updateAutoRenew(
    userId: number,
    dto: UpdateSubscriptionAutoRenewDto,
  ): Promise<UpdateSubscriptionAutoRenewResponseDto> {
    this.assertValidPositiveUserId(userId);
    const now = new Date();
    const targetAutoRenew = Boolean(dto.autoRenew);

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
          message:
            'Không tìm thấy gói dịch vụ đang hiệu lực để cập nhật cấu hình tự động gia hạn.',
        });
      }

      const planCode = activeSub.plan_code.trim().toUpperCase();
      const tier = mapPlanCodeToTier(planCode);
      const expiresAtIso = toIsoOrNull(activeSub.expires_at);
      const existingMeta =
        activeSub.renewal_metadata &&
        typeof activeSub.renewal_metadata === 'object'
          ? { ...activeSub.renewal_metadata }
          : {};

      const configuredMethodRaw = String(
        existingMeta.nextPaymentMethod ?? existingMeta.paymentMethod ?? '',
      )
        .trim()
        .toUpperCase();

      if (!targetAutoRenew) {
        const effectiveMethod: 'BANK_TRANSFER' | 'DIRECT_DEBIT' =
          configuredMethodRaw === 'DIRECT_DEBIT'
            ? 'DIRECT_DEBIT'
            : 'BANK_TRANSFER';

        if (!activeSub.auto_renew && activeSub.next_billing_at === null) {
          return {
            userId,
            subscriptionId: Number(activeSub.id),
            planCode,
            tier,
            status: String(activeSub.status),
            autoRenew: false,
            autoRenewConsent: Boolean(existingMeta.autoRenewConsent),
            paymentMethod: effectiveMethod,
            nextBillingAt: null,
            expiresAt: expiresAtIso,
            mandate: null,
            mandateUnlinked: false,
            idempotentReplay: true,
          };
        }

        const updatedMeta: Record<string, unknown> = {
          ...existingMeta,
          autoRenewToggledAt: now.toISOString(),
        };

        await this.subscriptionRepository.updateSubscriptionSelfService(
          manager,
          {
            subscriptionId: Number(activeSub.id),
            userId,
            status: String(activeSub.status),
            autoRenew: false,
            nextBillingAt: null,
            preferredProvider: activeSub.preferred_provider ?? 'TINGEE',
            cancelledAt: activeSub.cancelled_at
              ? new Date(activeSub.cancelled_at)
              : null,
            renewalMetadata: updatedMeta,
            updatedAt: now,
          },
        );

        return {
          userId,
          subscriptionId: Number(activeSub.id),
          planCode,
          tier,
          status: String(activeSub.status),
          autoRenew: false,
          autoRenewConsent: Boolean(existingMeta.autoRenewConsent),
          paymentMethod: effectiveMethod,
          nextBillingAt: null,
          expiresAt: expiresAtIso,
          mandate: null,
          mandateUnlinked: false,
          idempotentReplay: false,
        };
      }

      // Luồng bật `autoRenew = true`:
      if (configuredMethodRaw === 'BANK_TRANSFER' && !dto.mandateId) {
        const userMandates =
          await this.subscriptionRepository.findUserDirectDebitMandates(
            manager,
            userId,
          );
        const hasAnyActiveMandate = userMandates.some(
          (m) => m.status === 'ACTIVE',
        );
        if (!hasAnyActiveMandate) {
          throw new BadRequestException({
            statusCode: 400,
            errorCode: 'ACTIVE_DIRECT_DEBIT_MANDATE_REQUIRED',
            message:
              'Không thể bật tự động gia hạn (auto-renew) khi chưa có mandate Direct Debit ở trạng thái ACTIVE. Phương thức BANK_TRANSFER không hỗ trợ tự động thu phí.',
          });
        }
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'BANK_TRANSFER_CANNOT_AUTO_RENEW',
          message:
            'Phương thức thanh toán kỳ tới đang là BANK_TRANSFER nên không thể bật auto-renew. Vui lòng chuyển phương thức thanh toán sang DIRECT_DEBIT trước.',
        });
      }

      const preferredMandateId =
        dto.mandateId?.trim() ||
        (typeof existingMeta.mandateId === 'string' &&
        existingMeta.mandateId.trim().length > 0
          ? existingMeta.mandateId.trim()
          : null);

      const activeMandate = await this.resolveActiveOwnedDirectDebitMandate(
        manager,
        userId,
        preferredMandateId,
        'ACTIVE_DIRECT_DEBIT_MANDATE_REQUIRED',
      );

      const hasConsent =
        dto.autoRenewConsent === true ||
        (dto.autoRenewConsent === undefined &&
          (existingMeta.autoRenewConsent === true ||
            existingMeta.trialAutoRenewConsent === true));

      if (!hasConsent) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'AUTO_RENEW_CONSENT_REQUIRED',
          message:
            'Bật tự động gia hạn (auto-renew) bắt buộc phải có autoRenewConsent=true.',
        });
      }

      const nextBillingDate = activeSub.expires_at
        ? new Date(activeSub.expires_at)
        : null;
      const maskedMandate = this.buildMaskedMandateDtoFromRow(activeMandate);

      if (
        activeSub.auto_renew &&
        activeSub.cancelled_at === null &&
        existingMeta.mandateId === activeMandate.id &&
        existingMeta.nextPaymentMethod === 'DIRECT_DEBIT'
      ) {
        return {
          userId,
          subscriptionId: Number(activeSub.id),
          planCode,
          tier,
          status: String(activeSub.status),
          autoRenew: true,
          autoRenewConsent: true,
          paymentMethod: 'DIRECT_DEBIT',
          nextBillingAt: toIsoOrNull(nextBillingDate),
          expiresAt: expiresAtIso,
          mandate: maskedMandate,
          mandateUnlinked: false,
          idempotentReplay: true,
        };
      }

      const currentPrice = Math.round(Number(activeSub.plan_price));
      const updatedMeta: Record<string, unknown> = {
        ...existingMeta,
        nextPaymentMethod: 'DIRECT_DEBIT',
        mandateId: activeMandate.id,
        autoRenewConsent: true,
        consentedAmount: currentPrice,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
        autoRenewToggledAt: now.toISOString(),
      };

      await this.subscriptionRepository.updateSubscriptionSelfService(manager, {
        subscriptionId: Number(activeSub.id),
        userId,
        status: String(activeSub.status),
        autoRenew: true,
        nextBillingAt: nextBillingDate,
        preferredProvider: 'TINGEE',
        cancelledAt: null,
        renewalMetadata: updatedMeta,
        updatedAt: now,
      });

      return {
        userId,
        subscriptionId: Number(activeSub.id),
        planCode,
        tier,
        status: String(activeSub.status),
        autoRenew: true,
        autoRenewConsent: true,
        paymentMethod: 'DIRECT_DEBIT',
        nextBillingAt: toIsoOrNull(nextBillingDate),
        expiresAt: expiresAtIso,
        mandate: maskedMandate,
        mandateUnlinked: false,
        idempotentReplay: false,
      };
    });
  }

  /**
   * `PATCH /api/v1/subscriptions/payment-method`
   * Đổi phương thức thanh toán kỳ tới:
   * - Chỉ chấp nhận `BANK_TRANSFER` hoặc `DIRECT_DEBIT` (`400 UNSUPPORTED_PAYMENT_METHOD` nếu khác).
   * - Chọn `BANK_TRANSFER`: luôn buộc `auto_renew = false`, `next_billing_at = null`, KHÔNG tự động unlink mandate.
   * - Chọn `DIRECT_DEBIT`: bắt buộc có `direct_debit_mandate` trạng thái `ACTIVE` thuộc chính `userId`.
   */
  async updatePaymentMethod(
    userId: number,
    dto: UpdateSubscriptionPaymentMethodDto,
  ): Promise<UpdateSubscriptionPaymentMethodResponseDto> {
    this.assertValidPositiveUserId(userId);
    const normalizedMethod = String(dto.paymentMethod ?? '')
      .trim()
      .toUpperCase();

    if (
      normalizedMethod !== 'BANK_TRANSFER' &&
      normalizedMethod !== 'DIRECT_DEBIT'
    ) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'UNSUPPORTED_PAYMENT_METHOD',
        message: `Phương thức thanh toán '${dto.paymentMethod}' không được hỗ trợ. Chỉ chấp nhận BANK_TRANSFER hoặc DIRECT_DEBIT.`,
      });
    }

    if (normalizedMethod === 'BANK_TRANSFER' && dto.autoRenew === true) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'BANK_TRANSFER_CANNOT_AUTO_RENEW',
        message:
          'Phương thức BANK_TRANSFER không hỗ trợ tự động gia hạn (auto-renew=true).',
      });
    }

    const now = new Date();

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
          message:
            'Không tìm thấy gói dịch vụ đang hiệu lực để cập nhật phương thức thanh toán.',
        });
      }

      const planCode = activeSub.plan_code.trim().toUpperCase();
      const tier = mapPlanCodeToTier(planCode);
      const expiresAtIso = toIsoOrNull(activeSub.expires_at);
      const existingMeta =
        activeSub.renewal_metadata &&
        typeof activeSub.renewal_metadata === 'object'
          ? { ...activeSub.renewal_metadata }
          : {};

      if (normalizedMethod === 'BANK_TRANSFER') {
        if (
          existingMeta.nextPaymentMethod === 'BANK_TRANSFER' &&
          !activeSub.auto_renew &&
          activeSub.next_billing_at === null
        ) {
          return {
            userId,
            subscriptionId: Number(activeSub.id),
            planCode,
            tier,
            paymentMethod: 'BANK_TRANSFER',
            preferredProvider: activeSub.preferred_provider ?? 'TINGEE',
            autoRenew: false,
            nextBillingAt: null,
            expiresAt: expiresAtIso,
            mandate: null,
            mandateUnlinked: false,
            idempotentReplay: true,
          };
        }

        const updatedMeta: Record<string, unknown> = {
          ...existingMeta,
          nextPaymentMethod: 'BANK_TRANSFER',
          paymentMethodUpdatedAt: now.toISOString(),
        };

        await this.subscriptionRepository.updateSubscriptionSelfService(
          manager,
          {
            subscriptionId: Number(activeSub.id),
            userId,
            status: String(activeSub.status),
            autoRenew: false,
            nextBillingAt: null,
            preferredProvider: activeSub.preferred_provider ?? 'TINGEE',
            cancelledAt: activeSub.cancelled_at
              ? new Date(activeSub.cancelled_at)
              : null,
            renewalMetadata: updatedMeta,
            updatedAt: now,
          },
        );

        return {
          userId,
          subscriptionId: Number(activeSub.id),
          planCode,
          tier,
          paymentMethod: 'BANK_TRANSFER',
          preferredProvider: activeSub.preferred_provider ?? 'TINGEE',
          autoRenew: false,
          nextBillingAt: null,
          expiresAt: expiresAtIso,
          mandate: null,
          mandateUnlinked: false,
          idempotentReplay: false,
        };
      }

      // normalizedMethod === 'DIRECT_DEBIT'
      const activeMandate = await this.resolveActiveOwnedDirectDebitMandate(
        manager,
        userId,
        dto.mandateId ?? null,
        'ACTIVE_DIRECT_DEBIT_MANDATE_REQUIRED',
      );
      const maskedMandate = this.buildMaskedMandateDtoFromRow(activeMandate);

      const nextAutoRenew =
        dto.autoRenew !== undefined
          ? Boolean(dto.autoRenew)
          : Boolean(activeSub.auto_renew);

      if (nextAutoRenew) {
        const hasConsent =
          dto.autoRenewConsent === true ||
          existingMeta.autoRenewConsent === true ||
          existingMeta.trialAutoRenewConsent === true;
        if (!hasConsent) {
          throw new BadRequestException({
            statusCode: 400,
            errorCode: 'AUTO_RENEW_CONSENT_REQUIRED',
            message:
              'Bật tự động gia hạn với DIRECT_DEBIT bắt buộc phải có autoRenewConsent=true.',
          });
        }
      }

      const nextBillingDate =
        nextAutoRenew && activeSub.expires_at
          ? new Date(activeSub.expires_at)
          : null;

      if (
        existingMeta.nextPaymentMethod === 'DIRECT_DEBIT' &&
        existingMeta.mandateId === activeMandate.id &&
        Boolean(activeSub.auto_renew) === nextAutoRenew
      ) {
        return {
          userId,
          subscriptionId: Number(activeSub.id),
          planCode,
          tier,
          paymentMethod: 'DIRECT_DEBIT',
          preferredProvider: 'TINGEE',
          autoRenew: nextAutoRenew,
          nextBillingAt: toIsoOrNull(nextBillingDate),
          expiresAt: expiresAtIso,
          mandate: maskedMandate,
          mandateUnlinked: false,
          idempotentReplay: true,
        };
      }

      const updatedMeta: Record<string, unknown> = {
        ...existingMeta,
        nextPaymentMethod: 'DIRECT_DEBIT',
        mandateId: activeMandate.id,
        autoRenewConsent: nextAutoRenew
          ? true
          : Boolean(existingMeta.autoRenewConsent),
        consentedAmount: Math.round(Number(activeSub.plan_price)),
        paymentMethodUpdatedAt: now.toISOString(),
      };

      await this.subscriptionRepository.updateSubscriptionSelfService(manager, {
        subscriptionId: Number(activeSub.id),
        userId,
        status: String(activeSub.status),
        autoRenew: nextAutoRenew,
        nextBillingAt: nextBillingDate,
        preferredProvider: 'TINGEE',
        cancelledAt: nextAutoRenew
          ? null
          : activeSub.cancelled_at
            ? new Date(activeSub.cancelled_at)
            : null,
        renewalMetadata: updatedMeta,
        updatedAt: now,
      });

      return {
        userId,
        subscriptionId: Number(activeSub.id),
        planCode,
        tier,
        paymentMethod: 'DIRECT_DEBIT',
        preferredProvider: 'TINGEE',
        autoRenew: nextAutoRenew,
        nextBillingAt: toIsoOrNull(nextBillingDate),
        expiresAt: expiresAtIso,
        mandate: maskedMandate,
        mandateUnlinked: false,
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
      const paymentMethod: 'BANK_TRANSFER' | 'DIRECT_DEBIT' =
        paymentData.paymentMethod === 'DIRECT_DEBIT' ||
        String(row.transaction_type).toUpperCase() === 'RENEWAL'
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
        provider: String(row.provider ?? 'TINGEE').toUpperCase(),
        providerTxId: row.provider_tx_id ?? null,
        amount: Math.round(Number(row.amount)),
        amountPaid: Math.round(Number(row.amount_paid)),
        currency: 'VND',
        status,
        isVerifiedPaid,
        tierSyncStatus,
        planSnapshot: snapshot,
        mandate: this.extractSafeMaskedMandateFromPaymentData(
          paymentData,
          String(row.provider ?? 'TINGEE'),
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
    const paymentMethod: 'BANK_TRANSFER' | 'DIRECT_DEBIT' =
      paymentData.paymentMethod === 'DIRECT_DEBIT' ||
      String(tx.transaction_type).toUpperCase() === 'RENEWAL'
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
      provider: String(tx.provider ?? 'TINGEE').toUpperCase(),
      providerTxId: tx.provider_tx_id ?? null,
      maskedBankCode: rawBankCode,
      maskedAccount: rawAccount,
      status:
        normalizedStatus === 'PAID_PENDING_SYNC' ? 'PAID_PENDING_SYNC' : 'PAID',
      amount: Math.round(Number(tx.amount)),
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
      paymentMethod: checkoutDetail.paymentMethod,
      provider: checkoutDetail.provider,
      providerTxId: null,
      amount: checkoutDetail.amount,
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
      paymentData.paymentMethod === 'DIRECT_DEBIT' ||
      String(tx.transaction_type).toUpperCase() === 'RENEWAL'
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

    const [allInbox, allOutbox, subRenewalAttempts] = await Promise.all([
      this.subscriptionRepository.findAllInboxMessages(manager),
      this.subscriptionRepository.findOutboxEvents(manager),
      tx.subscription_id !== null && tx.subscription_id !== undefined
        ? this.subscriptionRepository.findAllRenewalAttemptsForSubscription(
            manager,
            Number(tx.subscription_id),
          )
        : Promise.resolve([]),
    ]);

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
      userId: Number(tx.user_id),
      subscriptionId,
      transactionType: String(tx.transaction_type ?? 'INITIAL')
        .trim()
        .toUpperCase(),
      paymentMethod,
      provider: String(tx.provider ?? 'TINGEE').toUpperCase(),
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

  private normalizeExistingMandatePolicy(
    raw: unknown,
  ): DirectDebitExistingMandatePolicy {
    return raw === 'ALLOW_EXISTING_ACTIVE_MANDATES'
      ? 'ALLOW_EXISTING_ACTIVE_MANDATES'
      : 'PAUSE_RENEWAL_NOTIFY_USER';
  }

  private parseAndValidateAdminVerifiedAt(raw: unknown): Date | null {
    if (
      raw === null ||
      raw === undefined ||
      (typeof raw === 'string' && raw.trim() === '')
    ) {
      return null;
    }
    if (typeof raw !== 'string') {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_VERIFIED_AT',
        message: 'verifiedAt bắt buộc là chuỗi thời gian ISO-8601 hợp lệ.',
      });
    }
    const parsed = new Date(raw.trim());
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_VERIFIED_AT',
        message: 'verifiedAt bắt buộc là chuỗi thời gian ISO-8601 hợp lệ.',
      });
    }
    return parsed;
  }

  private assertNotBankingVaSource(
    source: unknown,
    sourceEndpoint?: unknown,
    channel?: unknown,
  ): void {
    const normalizedChannel =
      typeof channel === 'string' ? channel.trim().toUpperCase() : '';
    const isForbiddenChannel =
      normalizedChannel.length > 0 &&
      (normalizedChannel === 'VA' ||
        normalizedChannel === 'BANKING' ||
        normalizedChannel === 'BANKING_VA' ||
        normalizedChannel === 'VIRTUAL_ACCOUNT' ||
        normalizedChannel === 'VIETQR');

    if (
      isForbiddenBankingVaSourceOrEndpoint(source) ||
      isForbiddenBankingVaSourceOrEndpoint(sourceEndpoint) ||
      isForbiddenBankingVaSourceOrEndpoint(channel) ||
      isForbiddenChannel
    ) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        errorCode: 'BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT',
        message:
          'Cấm đồng nhất hoặc suy diễn danh sách ngân hàng GET /v1/get-banks (Banking/VA chung) thành hỗ trợ Direct Debit. Chỉ chấp nhận nguồn Direct Debit được Tingee chứng nhận riêng cho merchant.',
      });
    }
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
        message:
          'logoUrl bắt buộc là URL https:// hợp lệ, không chứa credentials và không trỏ địa chỉ nội bộ.',
      });
    }
    return String(logoUrl).trim();
  }

  private async buildActiveMandatesByBinMap(
    manager: EntityManager,
  ): Promise<Map<string, DirectDebitMandateRow[]>> {
    const allMandates =
      await this.subscriptionRepository.findAllDirectDebitMandates(manager);
    const byBin = new Map<string, DirectDebitMandateRow[]>();
    for (const mandate of allMandates) {
      if (String(mandate.status).toUpperCase() !== 'ACTIVE') {
        continue;
      }
      const bin = String(mandate.bank_bin);
      const list = byBin.get(bin);
      if (list) {
        list.push(mandate);
      } else {
        byBin.set(bin, [mandate]);
      }
    }
    return byBin;
  }

  private buildAdminBankStateSnapshot(params: {
    bankBin: string;
    bankCode: string;
    bankName: string;
    shortName: string | null;
    logoUrl: string | null;
    provider: string;
    providerSupported: boolean;
    verifiedAt: string | null;
    verifiedBy: string | null;
    source: string;
    enabled: boolean;
    displayOrder: number;
    note: string | null;
    existingMandatePolicy: DirectDebitExistingMandatePolicy;
    version: number;
  }): Record<string, unknown> {
    return {
      bankBin: params.bankBin,
      bankCode: params.bankCode,
      bankName: params.bankName,
      shortName: params.shortName,
      logoUrl: params.logoUrl,
      provider: params.provider,
      providerSupported: params.providerSupported,
      verifiedAt: params.verifiedAt,
      verifiedBy: params.verifiedBy,
      source: params.source,
      enabled: params.enabled,
      displayOrder: params.displayOrder,
      note: params.note,
      existingMandatePolicy: params.existingMandatePolicy,
      version: params.version,
    };
  }

  private parseAdminBankAuditTrail(
    raw: unknown,
  ): AdminDirectDebitBankAuditEntryDto[] {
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

    const entries: AdminDirectDebitBankAuditEntryDto[] = [];
    for (const entry of arr) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const rec = entry as Record<string, unknown>;
      const rawAction = String(rec.action ?? 'UPDATE');
      const action: AdminDirectDebitBankAuditEntryDto['action'] =
        rawAction === 'CREATE' ||
        rawAction === 'SYNC_IMPORT' ||
        rawAction === 'SYNC_UPDATE' ||
        rawAction === 'BULK_UPSERT' ||
        rawAction === 'SOFT_DELETE'
          ? rawAction
          : 'UPDATE';
      const impactRaw =
        rec.existingMandateImpact &&
        typeof rec.existingMandateImpact === 'object'
          ? (rec.existingMandateImpact as Record<string, unknown>)
          : null;
      entries.push({
        action,
        fromVersion:
          typeof rec.fromVersion === 'number' ? rec.fromVersion : null,
        toVersion:
          typeof rec.toVersion === 'number' ? Math.max(1, rec.toVersion) : 1,
        actorAdminId:
          typeof rec.actorAdminId === 'number' ? rec.actorAdminId : 0,
        changedAt:
          typeof rec.changedAt === 'string'
            ? rec.changedAt
            : new Date(0).toISOString(),
        changedFields: Array.isArray(rec.changedFields)
          ? rec.changedFields.map((f) => String(f))
          : [],
        note: typeof rec.note === 'string' ? rec.note : null,
        before:
          rec.before && typeof rec.before === 'object'
            ? (rec.before as Record<string, unknown>)
            : null,
        after:
          rec.after && typeof rec.after === 'object'
            ? (rec.after as Record<string, unknown>)
            : {},
        existingMandateImpact: impactRaw
          ? {
              activeMandateCount: Number(impactRaw.activeMandateCount ?? 0),
              existingMandatePolicy: this.normalizeExistingMandatePolicy(
                impactRaw.existingMandatePolicy,
              ),
              notificationQueuedCount: Number(
                impactRaw.notificationQueuedCount ?? 0,
              ),
            }
          : null,
      });
    }
    return entries;
  }

  private mapSupportedBankRowToAdminItemDto(
    row: SupportedBankRow,
    activeMandatesByBin: ReadonlyMap<string, DirectDebitMandateRow[]>,
    notificationQueuedCount = 0,
  ): AdminDirectDebitBankItemDto {
    const options = this.resolveSupportedBankEligibilityOptions();
    const check = evaluateSupportedBankEligibility(row, options);
    const bankBin = String(row.bank_bin);
    const normalizedSource = (
      typeof row.source === 'string' && row.source.trim().length > 0
        ? row.source.trim().toUpperCase()
        : 'MANUAL_DRAFT'
    ) as SupportedBankSource;
    const nowIso = new Date().toISOString();
    const activeMandates = activeMandatesByBin.get(bankBin) ?? [];
    const auditMetadata =
      row.audit_metadata && typeof row.audit_metadata === 'object'
        ? { ...row.audit_metadata }
        : {};
    const auditTrail = this.parseAdminBankAuditTrail(row.audit_trail);

    const supportsWithdrawal =
      typeof row.supports_withdrawal === 'boolean'
        ? row.supports_withdrawal
        : true;
    const supportsAutoRenew =
      typeof row.supports_auto_renew === 'boolean'
        ? row.supports_auto_renew
        : Boolean(row.provider_supported && row.verified_at);

    return {
      id: Number(row.id),
      bankBin,
      bankCode: row.bank_code.trim(),
      bankName: row.bank_name.trim(),
      shortName: row.short_name ? row.short_name.trim() : null,
      logoUrl: row.logo_url ? row.logo_url.trim() : null,
      provider: (row.provider || 'TINGEE').trim().toUpperCase(),
      providerSupported: Boolean(row.provider_supported),
      verifiedAt: toIsoOrNull(row.verified_at),
      verifiedBy: row.verified_by ?? null,
      source: normalizedSource,
      enabled: Boolean(row.enabled),
      supportsWithdrawal,
      supportsAutoRenew,
      displayOrder: Number(row.display_order ?? 100),
      note: row.note ?? null,
      existingMandatePolicy: this.normalizeExistingMandatePolicy(
        row.existing_mandate_policy,
      ),
      eligibleForNewLink: check.eligible,
      eligibilityReasonCode: check.reasonCode,
      isTestFixture: normalizedSource === 'TEST_ONLY',
      activeMandateCount: activeMandates.length,
      notificationQueuedCount,
      version: Math.max(1, Number(row.version ?? 1)),
      createdBy: row.created_by ?? null,
      updatedBy: row.updated_by ?? null,
      createdAt: toIsoOrNull(row.created_at) ?? nowIso,
      updatedAt: toIsoOrNull(row.updated_at) ?? nowIso,
      auditMetadata,
      auditTrail,
    };
  }

  private async queueDisabledBankUserNotices(
    manager: EntityManager,
    params: {
      bankId: number;
      bankBin: string;
      bankCode: string;
      bankName: string;
      version: number;
      existingMandatePolicy: DirectDebitExistingMandatePolicy;
      activeMandates: DirectDebitMandateRow[];
      note: string | null;
      now: Date;
    },
  ): Promise<number> {
    if (
      params.existingMandatePolicy !== 'PAUSE_RENEWAL_NOTIFY_USER' ||
      params.activeMandates.length === 0
    ) {
      return 0;
    }

    let queued = 0;
    for (const mandate of params.activeMandates) {
      await this.subscriptionRepository.insertOutboxEvent(manager, {
        aggregateType: 'DIRECT_DEBIT_MANDATE',
        aggregateId: mandate.id,
        eventType: 'DIRECT_DEBIT_BANK_DISABLED_USER_NOTICE',
        destination: 'reminder-service',
        dedupeKey: `dd-bank-disabled-notice:${params.bankBin}:v${params.version}:mandate:${mandate.id}`,
        status: 'PENDING',
        createdAt: params.now,
        payload: {
          userId: Number(mandate.user_id),
          mandateId: mandate.id,
          bankId: params.bankId,
          bankBin: params.bankBin,
          bankCode: params.bankCode,
          bankName: params.bankName,
          existingMandatePolicy: params.existingMandatePolicy,
          mandatePreservedStatus: mandate.status,
          actionRequired: 'CHOOSE_ALTERNATIVE_PAYMENT_METHOD_OR_BANK',
          adminNote: params.note,
          notifiedAt: params.now.toISOString(),
        },
      });
      queued += 1;
    }
    return queued;
  }

  /**
   * `GET /api/v1/admin/direct-debit/banks` (RBAC Admin):
   * - Xem toàn bộ cấu hình `supported_bank` gồm `providerSupported`, `verifiedAt`, `source`,
   *   `enabled`, `displayOrder`, `note`, `existingMandatePolicy`, `activeMandateCount`, `version`, `auditTrail`.
   * - Giữ nguyên `bankBin` dạng chuỗi có chữ số `0` ở đầu.
   */
  async listAdminDirectDebitBanks(
    query: AdminListDirectDebitBanksQueryDto = {},
  ): Promise<AdminDirectDebitBankListResponseDto> {
    const options = this.resolveSupportedBankEligibilityOptions();
    const tingeeCfg = this.configService?.get('tingee', { infer: true });
    const environment: 'uat' | 'production' =
      tingeeCfg?.environment ?? (options.isProduction ? 'production' : 'uat');

    const [allRows, activeMandatesByBin] = await Promise.all([
      this.subscriptionRepository.findAllSupportedBanks(
        this.dataSource.manager,
      ),
      this.buildActiveMandatesByBinMap(this.dataSource.manager),
    ]);

    const mappedAll = allRows
      .map((row) =>
        this.mapSupportedBankRowToAdminItemDto(row, activeMandatesByBin),
      )
      .sort(
        (a, b) =>
          a.displayOrder - b.displayOrder || a.bankBin.localeCompare(b.bankBin),
      );

    const normalizedSourceFilter =
      typeof query.source === 'string' && query.source.trim().length > 0
        ? query.source.trim().toUpperCase()
        : null;
    const normalizedSearch =
      typeof query.search === 'string' && query.search.trim().length > 0
        ? query.search.trim().toLowerCase()
        : null;

    const filtered = mappedAll.filter((item) => {
      if (query.enabled !== undefined && item.enabled !== query.enabled) {
        return false;
      }
      if (
        query.providerSupported !== undefined &&
        item.providerSupported !== query.providerSupported
      ) {
        return false;
      }
      if (
        normalizedSourceFilter !== null &&
        item.source !== normalizedSourceFilter
      ) {
        return false;
      }
      if (normalizedSearch !== null) {
        const matched =
          item.bankBin.toLowerCase().includes(normalizedSearch) ||
          item.bankCode.toLowerCase().includes(normalizedSearch) ||
          item.bankName.toLowerCase().includes(normalizedSearch) ||
          (item.shortName ?? '').toLowerCase().includes(normalizedSearch) ||
          (item.note ?? '').toLowerCase().includes(normalizedSearch);
        if (!matched) {
          return false;
        }
      }
      return true;
    });

    const eligibleProductionCount = mappedAll.filter(
      (b) => b.eligibleForNewLink && !b.isTestFixture,
    ).length;
    const eligibleTotalCount = mappedAll.filter(
      (b) => b.eligibleForNewLink,
    ).length;

    let providerBlocker: string | null = null;
    if (eligibleTotalCount === 0) {
      providerBlocker =
        'BLOCKED_MISSING_TINGEE_DIRECT_DEBIT_WHITELIST: Chưa có ngân hàng Direct Debit nào được chứng nhận và bật cho phép liên kết mới.';
    } else if (eligibleProductionCount === 0) {
      providerBlocker =
        'BLOCKED_MISSING_TINGEE_DIRECT_DEBIT_WHITELIST: Chỉ đang có dữ liệu TEST_ONLY phục vụ kiểm thử; chưa có whitelist ngân hàng Direct Debit thật cho Production.';
    }

    return {
      items: filtered,
      total: filtered.length,
      enabledCount: filtered.filter((b) => b.enabled).length,
      providerSupportedCount: filtered.filter((b) => b.providerSupported)
        .length,
      eligibleForNewLinkCount: filtered.filter((b) => b.eligibleForNewLink)
        .length,
      environment,
      whitelistReady: eligibleProductionCount > 0,
      providerBlocker,
    };
  }

  /**
   * `POST /api/v1/admin/direct-debit/banks` (RBAC Admin):
   * - Chỉ cho phép thêm ngân hàng khi có bằng chứng đối tác hỗ trợ Direct Debit thật
   *   (`providerSupported = true`, `verifiedAt` hợp lệ, `source` chứng nhận Direct Debit).
   * - CẤM đồng nhất hoặc suy diễn từ `GET /v1/get-banks` Banking/VA (`422 BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT`).
   * - Giữ nguyên `bankBin` dạng chuỗi có số `0` đầu; từ chối kiểu `number` (`400 INVALID_BANK_BIN`).
   */
  async createAdminDirectDebitBank(
    adminId: number,
    dto: AdminCreateDirectDebitBankDto,
    idempotencyKeyHeader?: string,
  ): Promise<AdminDirectDebitBankItemDto> {
    this.assertValidPositiveUserId(adminId);

    const normalizedBin = normalizeBankBinString(dto.bankBin);
    if (!normalizedBin) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_BANK_BIN',
        message:
          'bankBin bắt buộc là chuỗi 6..12 chữ số (giữ nguyên chữ số 0 ở đầu, không chấp nhận kiểu number).',
      });
    }

    this.assertNotBankingVaSource(dto.source, dto.sourceEndpoint);

    const options = this.resolveSupportedBankEligibilityOptions();
    const normalizedSource = dto.source.trim().toUpperCase();
    const verifiedAtDate = this.parseAndValidateAdminVerifiedAt(dto.verifiedAt);
    const enabled = dto.enabled ?? false;

    if (
      dto.providerSupported !== true ||
      !verifiedAtDate ||
      !isCertifiedDirectDebitSource(normalizedSource, options.isProduction)
    ) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        errorCode: enabled
          ? 'UNSUPPORTED_BANK_CANNOT_BE_ENABLED'
          : 'DIRECT_DEBIT_SUPPORT_PROOF_REQUIRED',
        bankBin: normalizedBin,
        message: enabled
          ? 'Không được phép bật ngân hàng chưa có bằng chứng hỗ trợ Direct Debit hợp lệ (providerSupported=true, verifiedAt hợp lệ và nguồn chứng nhận Direct Debit).'
          : 'Chỉ được phép thêm ngân hàng vào danh sách Direct Debit khi có bằng chứng hỗ trợ Direct Debit hợp lệ (providerSupported=true, verifiedAt hợp lệ và nguồn chứng nhận Direct Debit).',
      });
    }

    if (
      enabled &&
      Array.isArray(options.merchantWhitelistBins) &&
      options.merchantWhitelistBins.length > 0 &&
      !options.merchantWhitelistBins.includes(normalizedBin)
    ) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        errorCode: 'UNSUPPORTED_BANK_CANNOT_BE_ENABLED',
        reasonCode: 'NOT_IN_MERCHANT_WHITELIST',
        bankBin: normalizedBin,
        message: `Ngân hàng có BIN '${normalizedBin}' không nằm trong danh sách merchant whitelist Direct Debit nên không thể bật.`,
      });
    }

    const bankCode = dto.bankCode.trim().toUpperCase();
    const bankName = dto.bankName.trim();
    if (!bankCode || !bankName) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_SUPPORTED_BANK_IDENTITY',
        message: 'bankCode và bankName không được để trống.',
      });
    }

    const shortName =
      typeof dto.shortName === 'string' && dto.shortName.trim().length > 0
        ? dto.shortName.trim()
        : null;
    const logoUrl = this.validateAndNormalizeBankLogoUrlOrThrow(dto.logoUrl);
    const provider = (dto.provider ?? 'TINGEE').trim().toUpperCase();
    if (provider !== 'TINGEE') {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'UNSUPPORTED_DIRECT_DEBIT_PROVIDER',
        message: 'Hiện tại chỉ hỗ trợ đối tác Direct Debit TINGEE.',
      });
    }

    const displayOrder = dto.displayOrder ?? 100;
    const note =
      typeof dto.note === 'string' && dto.note.trim().length > 0
        ? dto.note.trim()
        : null;
    const existingMandatePolicy = this.normalizeExistingMandatePolicy(
      dto.existingMandatePolicy,
    );
    const verifiedBy =
      typeof dto.verifiedBy === 'string' && dto.verifiedBy.trim().length > 0
        ? dto.verifiedBy.trim()
        : `admin:${adminId}`;
    const certificationReference =
      typeof dto.certificationReference === 'string' &&
      dto.certificationReference.trim().length > 0
        ? dto.certificationReference.trim()
        : null;

    const idempotencyKey = this.resolveIdempotencyKey(
      dto.idempotencyKey,
      idempotencyKeyHeader,
    );
    const requestFingerprint = sha256Hex(
      JSON.stringify({
        bankBin: normalizedBin,
        bankCode,
        bankName,
        shortName,
        logoUrl,
        provider,
        verifiedAt: verifiedAtDate.toISOString(),
        source: normalizedSource,
        enabled,
        displayOrder,
        note,
        existingMandatePolicy,
      }),
    );

    return this.dataSource.transaction(async (manager) => {
      const now = new Date();
      const activeMandatesByBin =
        await this.buildActiveMandatesByBinMap(manager);

      if (idempotencyKey) {
        const allBanks =
          await this.subscriptionRepository.findAllSupportedBanks(manager);
        const matchedByKey = allBanks.find(
          (row) =>
            row.audit_metadata &&
            typeof row.audit_metadata === 'object' &&
            row.audit_metadata.createIdempotencyKey === idempotencyKey,
        );
        if (matchedByKey) {
          const prevFp =
            typeof matchedByKey.audit_metadata?.createFingerprint === 'string'
              ? matchedByKey.audit_metadata.createFingerprint
              : null;
          if (prevFp !== requestFingerprint) {
            throw new ConflictException({
              statusCode: 409,
              errorCode: 'IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
              message:
                'Idempotency-Key đã được sử dụng với thông tin ngân hàng Direct Debit khác.',
            });
          }
          return this.mapSupportedBankRowToAdminItemDto(
            matchedByKey,
            activeMandatesByBin,
          );
        }
      }

      const existingByBin =
        await this.subscriptionRepository.findSupportedBankByBin(
          manager,
          normalizedBin,
        );
      if (existingByBin) {
        throw new ConflictException({
          statusCode: 409,
          errorCode: 'DUPLICATE_SUPPORTED_BANK_BIN',
          bankBin: normalizedBin,
          existingBankId: Number(existingByBin.id),
          message: `Ngân hàng có BIN '${normalizedBin}' đã tồn tại trong danh sách Direct Debit (id=${existingByBin.id}).`,
        });
      }

      const actorRef = `admin:${adminId}`;
      const afterSnapshot = this.buildAdminBankStateSnapshot({
        bankBin: normalizedBin,
        bankCode,
        bankName,
        shortName,
        logoUrl,
        provider,
        providerSupported: true,
        verifiedAt: verifiedAtDate.toISOString(),
        verifiedBy,
        source: normalizedSource,
        enabled,
        displayOrder,
        note,
        existingMandatePolicy,
        version: 1,
      });

      const auditEntry: AdminDirectDebitBankAuditEntryDto = {
        action: 'CREATE',
        fromVersion: null,
        toVersion: 1,
        actorAdminId: adminId,
        changedAt: now.toISOString(),
        changedFields: [
          'bankBin',
          'bankCode',
          'bankName',
          'providerSupported',
          'verifiedAt',
          'source',
          'enabled',
          'displayOrder',
          'existingMandatePolicy',
        ],
        note,
        before: null,
        after: afterSnapshot,
        existingMandateImpact: null,
      };

      const auditMetadata: Record<string, unknown> = {
        createdByAdminId: adminId,
        certificationReference,
        ...(idempotencyKey
          ? {
              createIdempotencyKey: idempotencyKey,
              createFingerprint: requestFingerprint,
            }
          : {}),
      };

      let createdRow: SupportedBankRow;
      try {
        createdRow = await this.subscriptionRepository.insertAdminSupportedBank(
          manager,
          {
            bankBin: normalizedBin,
            bankCode,
            bankName,
            shortName,
            logoUrl,
            provider,
            providerSupported: true,
            verifiedAt: verifiedAtDate,
            source: normalizedSource,
            enabled,
            displayOrder,
            note,
            existingMandatePolicy,
            auditMetadata,
            auditTrail: [auditEntry],
            verifiedBy,
            createdBy: actorRef,
            updatedBy: actorRef,
            now,
          },
        );
      } catch (error: unknown) {
        if (pgErrorCode(error) === '23505') {
          throw new ConflictException({
            statusCode: 409,
            errorCode: 'DUPLICATE_SUPPORTED_BANK_BIN',
            bankBin: normalizedBin,
            message: `Ngân hàng có BIN '${normalizedBin}' đã tồn tại trong danh sách Direct Debit.`,
          });
        }
        throw error;
      }

      await this.subscriptionRepository.insertBillingAuditLog(manager, {
        actorType: 'ADMIN',
        actorId: String(adminId),
        action: 'SUPPORTED_BANK_CREATED',
        entityType: 'SUPPORTED_BANK',
        entityId: String(createdRow.id),
        beforeData: null,
        afterData: afterSnapshot,
        metadata: {
          bankBin: normalizedBin,
          source: normalizedSource,
          enabled,
          certificationReference,
        },
        now,
      });

      return this.mapSupportedBankRowToAdminItemDto(
        createdRow,
        activeMandatesByBin,
      );
    });
  }

  /**
   * `PATCH /api/v1/admin/direct-debit/banks/:id` (RBAC Admin):
   * - Yêu cầu `expectedVersion` (optimistic locking -> `409 SUPPORTED_BANK_VERSION_CONFLICT` khi stale/đồng thời).
   * - Điều chỉnh thứ tự hiển thị (`displayOrder`), ghi chú (`note`), bật/tắt (`enabled`), chính sách xử lý mandate hiện hữu (`existingMandatePolicy`).
   * - Chặn bật ngân hàng chưa có chứng nhận Direct Debit (`422 UNSUPPORTED_BANK_CANNOT_BE_ENABLED`) hoặc nguồn Banking/VA (`422 BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT`).
   * - Khi tắt ngân hàng (`enabled = false`): chặn liên kết mới ngay lập tức, KHÔNG tự xoá hay tự revoke mandate hiện hữu hoặc giao dịch lịch sử,
   *   và áp dụng chính sách rõ ràng (`PAUSE_RENEWAL_NOTIFY_USER` kèm outbox thông báo user hoặc `ALLOW_EXISTING_ACTIVE_MANDATES`).
   */
  async updateAdminDirectDebitBank(
    adminId: number,
    idParam: string,
    dto: AdminUpdateDirectDebitBankDto,
  ): Promise<AdminDirectDebitBankItemDto> {
    this.assertValidPositiveUserId(adminId);

    const trimmedId = String(idParam ?? '').trim();
    if (!/^[1-9][0-9]*$/.test(trimmedId)) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_SUPPORTED_BANK_ID',
        message: 'id ngân hàng bắt buộc là số nguyên dương hợp lệ.',
      });
    }
    const bankId = Number(trimmedId);

    const expectedVersion = dto.expectedVersion ?? dto.version;
    if (
      expectedVersion === undefined ||
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 1
    ) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'EXPECTED_VERSION_REQUIRED',
        message:
          'Bắt buộc truyền expectedVersion (số nguyên >= 1) để bảo vệ khoá lạc quan khi cập nhật ngân hàng Direct Debit.',
      });
    }

    const hasMutableField =
      dto.bankBin !== undefined ||
      dto.bankCode !== undefined ||
      dto.bankName !== undefined ||
      dto.shortName !== undefined ||
      dto.logoUrl !== undefined ||
      dto.providerSupported !== undefined ||
      dto.verifiedAt !== undefined ||
      dto.verifiedBy !== undefined ||
      dto.source !== undefined ||
      dto.enabled !== undefined ||
      dto.displayOrder !== undefined ||
      dto.note !== undefined ||
      dto.existingMandatePolicy !== undefined ||
      dto.certificationReference !== undefined;

    if (!hasMutableField) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'NO_UPDATE_FIELDS_PROVIDED',
        message: 'Cần truyền ít nhất một trường cấu hình cần cập nhật.',
      });
    }

    if (dto.source !== undefined) {
      this.assertNotBankingVaSource(dto.source);
    }

    return this.dataSource.transaction(async (manager) => {
      const existing = await this.subscriptionRepository.findSupportedBankById(
        manager,
        bankId,
      );
      if (!existing) {
        throw new NotFoundException({
          statusCode: 404,
          errorCode: 'SUPPORTED_BANK_NOT_FOUND',
          bankId,
          message: `Không tìm thấy cấu hình ngân hàng Direct Debit có id=${bankId}.`,
        });
      }

      const currentBankBin = String(existing.bank_bin);
      if (dto.bankBin !== undefined) {
        if (
          typeof dto.bankBin !== 'string' ||
          dto.bankBin.trim() !== currentBankBin
        ) {
          throw new BadRequestException({
            statusCode: 400,
            errorCode: 'BANK_BIN_IMMUTABLE',
            bankBin: currentBankBin,
            message:
              'Không được phép thay đổi mã bankBin của bản ghi ngân hàng đã tạo.',
          });
        }
      }

      const currentVersion = Math.max(1, Number(existing.version ?? 1));
      if (currentVersion !== expectedVersion) {
        throw new ConflictException({
          statusCode: 409,
          errorCode: 'SUPPORTED_BANK_VERSION_CONFLICT',
          bankId,
          currentVersion,
          expectedVersion,
          message:
            'Xung đột phiên bản (optimistic locking) khi cập nhật cấu hình ngân hàng Direct Debit.',
        });
      }

      const options = this.resolveSupportedBankEligibilityOptions();
      const now = new Date();
      const activeMandatesByBin =
        await this.buildActiveMandatesByBinMap(manager);
      const currentItem = this.mapSupportedBankRowToAdminItemDto(
        existing,
        activeMandatesByBin,
      );

      const targetBankCode =
        dto.bankCode !== undefined
          ? dto.bankCode.trim().toUpperCase()
          : currentItem.bankCode;
      const targetBankName =
        dto.bankName !== undefined ? dto.bankName.trim() : currentItem.bankName;
      if (!targetBankCode || !targetBankName) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'INVALID_SUPPORTED_BANK_IDENTITY',
          message: 'bankCode và bankName không được để trống.',
        });
      }

      const targetShortName =
        dto.shortName !== undefined
          ? dto.shortName && dto.shortName.trim().length > 0
            ? dto.shortName.trim()
            : null
          : currentItem.shortName;

      const targetLogoUrl =
        dto.logoUrl !== undefined
          ? this.validateAndNormalizeBankLogoUrlOrThrow(dto.logoUrl)
          : currentItem.logoUrl;

      const targetProviderSupported =
        dto.providerSupported !== undefined
          ? dto.providerSupported
          : currentItem.providerSupported;

      const targetVerifiedAtDate =
        dto.verifiedAt !== undefined
          ? this.parseAndValidateAdminVerifiedAt(dto.verifiedAt)
          : existing.verified_at
            ? new Date(existing.verified_at)
            : null;

      const targetVerifiedBy =
        dto.verifiedBy !== undefined
          ? dto.verifiedBy && dto.verifiedBy.trim().length > 0
            ? dto.verifiedBy.trim()
            : null
          : currentItem.verifiedBy;

      const targetSource =
        dto.source !== undefined
          ? normalizeManualAdminBankSourceAlias(dto.source).normalized
          : currentItem.source;

      const targetEnabled =
        dto.enabled !== undefined
          ? dto.enabled
          : targetProviderSupported === false
            ? false
            : currentItem.enabled;

      const targetDisplayOrder =
        dto.displayOrder !== undefined
          ? dto.displayOrder
          : currentItem.displayOrder;

      const targetNote =
        dto.note !== undefined
          ? dto.note && dto.note.trim().length > 0
            ? dto.note.trim()
            : null
          : currentItem.note;

      let targetExistingMandatePolicy: DirectDebitExistingMandatePolicy =
        dto.existingMandatePolicy !== undefined
          ? this.normalizeExistingMandatePolicy(dto.existingMandatePolicy)
          : currentItem.existingMandatePolicy;

      if (isForbiddenBankingVaSourceOrEndpoint(targetSource)) {
        if (dto.source !== undefined || targetEnabled) {
          throw new UnprocessableEntityException({
            statusCode: 422,
            errorCode: 'BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT',
            bankBin: currentBankBin,
            message:
              'Cấm sử dụng hoặc bật ngân hàng có nguồn từ GET /v1/get-banks (Banking/VA chung) cho Direct Debit.',
          });
        }
      }

      if (targetEnabled) {
        if (
          !targetProviderSupported ||
          !targetVerifiedAtDate ||
          !isCertifiedDirectDebitSource(targetSource, options.isProduction)
        ) {
          throw new UnprocessableEntityException({
            statusCode: 422,
            errorCode: 'UNSUPPORTED_BANK_CANNOT_BE_ENABLED',
            bankBin: currentBankBin,
            message:
              'Không được phép bật ngân hàng chưa có bằng chứng hỗ trợ Direct Debit hợp lệ (providerSupported=true, verifiedAt hợp lệ và nguồn chứng nhận Direct Debit).',
          });
        }

        if (
          Array.isArray(options.merchantWhitelistBins) &&
          options.merchantWhitelistBins.length > 0 &&
          !options.merchantWhitelistBins.includes(currentBankBin)
        ) {
          throw new UnprocessableEntityException({
            statusCode: 422,
            errorCode: 'UNSUPPORTED_BANK_CANNOT_BE_ENABLED',
            reasonCode: 'NOT_IN_MERCHANT_WHITELIST',
            bankBin: currentBankBin,
            message: `Ngân hàng có BIN '${currentBankBin}' không nằm trong merchant whitelist Direct Debit nên không thể bật.`,
          });
        }
      } else if (
        (dto.providerSupported === true || targetProviderSupported === true) &&
        (!targetVerifiedAtDate ||
          !isCertifiedDirectDebitSource(targetSource, options.isProduction))
      ) {
        throw new UnprocessableEntityException({
          statusCode: 422,
          errorCode: 'DIRECT_DEBIT_SUPPORT_PROOF_REQUIRED',
          bankBin: currentBankBin,
          message:
            'Khi đánh dấu providerSupported=true bắt buộc có verifiedAt hợp lệ và nguồn chứng nhận Direct Debit.',
        });
      }

      if (!isSupportedBankDbSource(targetSource)) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'INVALID_SUPPORTED_BANK_SOURCE',
          bankBin: currentBankBin,
          source: targetSource,
          message:
            'Giá trị source của ngân hàng không hợp lệ (chỉ chấp nhận TINGEE_DIRECT_DEBIT_CERTIFIED, MERCHANT_WHITELIST_CERTIFIED, TEST_ONLY, MANUAL_DRAFT hoặc MANUAL_ADMIN_ENTRY).',
        });
      }

      if (targetExistingMandatePolicy === 'ALLOW_EXISTING_ACTIVE_MANDATES') {
        if (!targetProviderSupported || !targetVerifiedAtDate) {
          if (dto.existingMandatePolicy === 'ALLOW_EXISTING_ACTIVE_MANDATES') {
            throw new UnprocessableEntityException({
              statusCode: 422,
              errorCode:
                'EXISTING_MANDATE_GRANDFATHER_REQUIRES_PROVIDER_SUPPORT',
              bankBin: currentBankBin,
              message:
                'Chỉ được phép duy trì gia hạn tự động cho mandate hiện hữu (ALLOW_EXISTING_ACTIVE_MANDATES) khi đối tác vẫn hỗ trợ kỹ thuật Direct Debit (providerSupported=true và verifiedAt hợp lệ).',
            });
          }
          targetExistingMandatePolicy = 'PAUSE_RENEWAL_NOTIFY_USER';
        }
      }

      const beforeSnapshot = this.buildAdminBankStateSnapshot({
        bankBin: currentItem.bankBin,
        bankCode: currentItem.bankCode,
        bankName: currentItem.bankName,
        shortName: currentItem.shortName,
        logoUrl: currentItem.logoUrl,
        provider: currentItem.provider,
        providerSupported: currentItem.providerSupported,
        verifiedAt: currentItem.verifiedAt,
        verifiedBy: currentItem.verifiedBy,
        source: currentItem.source,
        enabled: currentItem.enabled,
        displayOrder: currentItem.displayOrder,
        note: currentItem.note,
        existingMandatePolicy: currentItem.existingMandatePolicy,
        version: currentVersion,
      });

      const nextVersion = currentVersion + 1;
      const targetVerifiedAtIso = targetVerifiedAtDate
        ? targetVerifiedAtDate.toISOString()
        : null;
      const afterSnapshot = this.buildAdminBankStateSnapshot({
        bankBin: currentBankBin,
        bankCode: targetBankCode,
        bankName: targetBankName,
        shortName: targetShortName,
        logoUrl: targetLogoUrl,
        provider: currentItem.provider,
        providerSupported: targetProviderSupported,
        verifiedAt: targetVerifiedAtIso,
        verifiedBy: targetVerifiedBy,
        source: targetSource,
        enabled: targetEnabled,
        displayOrder: targetDisplayOrder,
        note: targetNote,
        existingMandatePolicy: targetExistingMandatePolicy,
        version: nextVersion,
      });

      const changedFields: string[] = [];
      if (targetBankCode !== currentItem.bankCode)
        changedFields.push('bankCode');
      if (targetBankName !== currentItem.bankName)
        changedFields.push('bankName');
      if (targetShortName !== currentItem.shortName)
        changedFields.push('shortName');
      if (targetLogoUrl !== currentItem.logoUrl) changedFields.push('logoUrl');
      if (targetProviderSupported !== currentItem.providerSupported)
        changedFields.push('providerSupported');
      if (targetVerifiedAtIso !== currentItem.verifiedAt)
        changedFields.push('verifiedAt');
      if (targetVerifiedBy !== currentItem.verifiedBy)
        changedFields.push('verifiedBy');
      if (targetSource !== currentItem.source) changedFields.push('source');
      if (targetEnabled !== currentItem.enabled) changedFields.push('enabled');
      if (targetDisplayOrder !== currentItem.displayOrder)
        changedFields.push('displayOrder');
      if (targetNote !== currentItem.note) changedFields.push('note');
      if (targetExistingMandatePolicy !== currentItem.existingMandatePolicy) {
        changedFields.push('existingMandatePolicy');
      }
      if (dto.certificationReference !== undefined) {
        changedFields.push('certificationReference');
      }

      const activeMandates = activeMandatesByBin.get(currentBankBin) ?? [];
      const shouldQueueDisabledNotices =
        !targetEnabled &&
        targetExistingMandatePolicy === 'PAUSE_RENEWAL_NOTIFY_USER' &&
        (currentItem.enabled ||
          currentItem.existingMandatePolicy !== 'PAUSE_RENEWAL_NOTIFY_USER');

      const notificationQueuedCount = shouldQueueDisabledNotices
        ? await this.queueDisabledBankUserNotices(manager, {
            bankId,
            bankBin: currentBankBin,
            bankCode: targetBankCode,
            bankName: targetBankName,
            version: nextVersion,
            existingMandatePolicy: targetExistingMandatePolicy,
            activeMandates,
            note: targetNote,
            now,
          })
        : 0;

      const auditEntry: AdminDirectDebitBankAuditEntryDto = {
        action: 'UPDATE',
        fromVersion: currentVersion,
        toVersion: nextVersion,
        actorAdminId: adminId,
        changedAt: now.toISOString(),
        changedFields,
        note: targetNote,
        before: beforeSnapshot,
        after: afterSnapshot,
        existingMandateImpact: !targetEnabled
          ? {
              activeMandateCount: activeMandates.length,
              existingMandatePolicy: targetExistingMandatePolicy,
              notificationQueuedCount,
            }
          : null,
      };

      const nextAuditMetadata: Record<string, unknown> = {
        ...currentItem.auditMetadata,
        lastUpdatedByAdminId: adminId,
        ...(dto.certificationReference !== undefined
          ? {
              certificationReference:
                dto.certificationReference &&
                dto.certificationReference.trim().length > 0
                  ? dto.certificationReference.trim()
                  : null,
            }
          : {}),
      };

      const updatedRow =
        await this.subscriptionRepository.updateAdminSupportedBankWithVersion(
          manager,
          {
            id: bankId,
            expectedVersion,
            bankCode: targetBankCode,
            bankName: targetBankName,
            shortName: targetShortName,
            logoUrl: targetLogoUrl,
            provider: currentItem.provider,
            providerSupported: targetProviderSupported,
            verifiedAt: targetVerifiedAtDate,
            source: targetSource,
            enabled: targetEnabled,
            displayOrder: targetDisplayOrder,
            note: targetNote,
            existingMandatePolicy: targetExistingMandatePolicy,
            auditMetadata: nextAuditMetadata,
            auditTrail: [...currentItem.auditTrail, auditEntry],
            verifiedBy: targetVerifiedBy,
            updatedBy: `admin:${adminId}`,
            now,
          },
        );

      if (!updatedRow) {
        throw new ConflictException({
          statusCode: 409,
          errorCode: 'SUPPORTED_BANK_VERSION_CONFLICT',
          bankId,
          expectedVersion,
          message:
            'Xung đột phiên bản (optimistic locking) khi cập nhật cấu hình ngân hàng Direct Debit đồng thời.',
        });
      }

      await this.subscriptionRepository.insertBillingAuditLog(manager, {
        actorType: 'ADMIN',
        actorId: String(adminId),
        action:
          currentItem.enabled && !targetEnabled
            ? 'SUPPORTED_BANK_DISABLED'
            : !currentItem.enabled && targetEnabled
              ? 'SUPPORTED_BANK_ENABLED'
              : 'SUPPORTED_BANK_UPDATED',
        entityType: 'SUPPORTED_BANK',
        entityId: String(bankId),
        beforeData: beforeSnapshot,
        afterData: afterSnapshot,
        metadata: {
          bankBin: currentBankBin,
          fromVersion: currentVersion,
          toVersion: nextVersion,
          changedFields,
          existingMandatePolicy: targetExistingMandatePolicy,
          activeMandateCount: activeMandates.length,
          notificationQueuedCount,
        },
        now,
      });

      return this.mapSupportedBankRowToAdminItemDto(
        updatedRow,
        activeMandatesByBin,
        notificationQueuedCount,
      );
    });
  }

  /**
   * `POST /api/v1/admin/direct-debit/banks/sync` (RBAC Admin):
   * - Đồng bộ có kiểm soát từ whitelist kiểm chứng (`CERTIFIED_WHITELIST_IMPORT`) hoặc nguồn Direct Debit riêng của Tingee (`TINGEE_PROVIDER_SYNC`).
   * - TUYỆT ĐỐI KHÔNG gọi và KHÔNG chấp nhận dữ liệu từ `GET /v1/get-banks` Banking/VA (`422 BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT`).
   * - KHÔNG bao giờ tự động bật toàn bộ ngân hàng (`autoEnabledAny: false`; ngân hàng mới nhập luôn `enabled = false`).
   * - Giữ đầy đủ audit trail và bảo toàn `bankBin` dạng chuỗi có số `0` ở đầu.
   */
  async syncAdminDirectDebitBanks(
    adminId: number,
    dto: AdminSyncDirectDebitBanksDto,
    idempotencyKeyHeader?: string,
  ): Promise<AdminSyncDirectDebitBanksResponseDto> {
    this.assertValidPositiveUserId(adminId);

    if (
      dto.autoEnableAll === true ||
      dto.enableAll === true ||
      dto.autoEnable === true ||
      dto.autoEnableAll === 'true' ||
      dto.enableAll === 'true' ||
      dto.autoEnable === 'true'
    ) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'SYNC_AUTO_ENABLE_ALL_FORBIDDEN',
        message:
          'Cấm tự động bật toàn bộ ngân hàng trong quá trình đồng bộ (autoEnableAll). Ngân hàng mới đồng bộ luôn ở trạng thái enabled=false để Admin rà soát và bật từng ngân hàng.',
      });
    }

    this.assertNotBankingVaSource(dto.source, dto.sourceEndpoint, dto.channel);

    const rawMode = (dto.mode ?? 'CERTIFIED_WHITELIST_IMPORT')
      .trim()
      .toUpperCase();
    if (isForbiddenBankingVaSourceOrEndpoint(rawMode)) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        errorCode: 'BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT',
        message:
          'Cấm sử dụng chế độ đồng bộ từ GET /v1/get-banks (Banking/VA chung) cho Direct Debit.',
      });
    }
    if (
      rawMode !== 'CERTIFIED_WHITELIST_IMPORT' &&
      rawMode !== 'TINGEE_PROVIDER_SYNC'
    ) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_DIRECT_DEBIT_SYNC_MODE',
        message:
          'mode đồng bộ chỉ chấp nhận CERTIFIED_WHITELIST_IMPORT hoặc TINGEE_PROVIDER_SYNC.',
      });
    }
    const mode: AdminDirectDebitSyncMode = rawMode;

    interface RawSyncCandidate {
      bankBin: unknown;
      bankCode: string;
      bankName: string;
      shortName?: string | null;
      logoUrl?: string | null;
      providerSupported?: boolean;
      verifiedAt?: string | null;
      source?: string;
      sourceEndpoint?: string;
      channel?: string;
      displayOrder?: number;
      note?: string | null;
      enabled?: unknown;
      certificationReference?: string | null;
    }

    let rawCandidates: RawSyncCandidate[];
    if (mode === 'TINGEE_PROVIDER_SYNC') {
      if (!this.tingeeDirectDebitAdapter) {
        throw new ServiceUnavailableException({
          statusCode: 503,
          errorCode: 'TINGEE_DIRECT_DEBIT_SYNC_SOURCE_UNAVAILABLE',
          message:
            'Adapter Tingee Direct Debit chưa khả dụng để đồng bộ tự động.',
        });
      }
      const feedItems: TingeeCertifiedDirectDebitBankFeedItem[] =
        await this.tingeeDirectDebitAdapter.fetchCertifiedDirectDebitBanks();
      if (!Array.isArray(feedItems) || feedItems.length === 0) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'EMPTY_SYNC_WHITELIST',
          message:
            'Nguồn đồng bộ Direct Debit của đối tác không trả về ngân hàng nào.',
        });
      }
      rawCandidates = feedItems.map((f) => ({
        bankBin: f.bankBin,
        bankCode: f.bankCode,
        bankName: f.bankName,
        shortName: f.shortName,
        logoUrl: f.logoUrl,
        providerSupported: f.providerSupported,
        verifiedAt: f.verifiedAt,
        source: f.source,
        sourceEndpoint: f.sourceEndpoint,
        channel: f.channel,
        certificationReference: f.certificationReference,
      }));
    } else {
      if (!Array.isArray(dto.banks) || dto.banks.length === 0) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'EMPTY_SYNC_WHITELIST',
          message:
            'Danh sách banks cần đồng bộ không được để trống ở chế độ CERTIFIED_WHITELIST_IMPORT.',
        });
      }
      rawCandidates = dto.banks.map((b) => ({
        bankBin: b.bankBin,
        bankCode: b.bankCode,
        bankName: b.bankName,
        shortName: b.shortName,
        logoUrl: b.logoUrl,
        providerSupported: b.providerSupported,
        verifiedAt: b.verifiedAt,
        source: b.source,
        displayOrder: b.displayOrder,
        note: b.note,
        enabled: b.enabled,
      }));
    }

    const options = this.resolveSupportedBankEligibilityOptions();
    const defaultBatchSource = (
      dto.source ??
      (mode === 'TINGEE_PROVIDER_SYNC'
        ? 'TINGEE_DIRECT_DEBIT_CERTIFIED'
        : 'MERCHANT_WHITELIST_CERTIFIED')
    )
      .trim()
      .toUpperCase();

    this.assertNotBankingVaSource(defaultBatchSource);
    if (
      !isCertifiedDirectDebitSource(defaultBatchSource, options.isProduction)
    ) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        errorCode: 'UNSUPPORTED_BANK_SYNC_SOURCE',
        message: `Nguồn đồng bộ '${defaultBatchSource}' không được phép sử dụng cho Direct Debit trong môi trường hiện tại.`,
      });
    }

    interface ValidatedSyncItem {
      bankBin: string;
      bankCode: string;
      bankName: string;
      shortName: string | null;
      logoUrl: string | null;
      providerSupported: boolean;
      verifiedAt: Date | null;
      source: SupportedBankSource;
      displayOrder: number | undefined;
      note: string | null;
      certificationReference: string | null;
    }

    const seenBins = new Set<string>();
    const validatedItems: ValidatedSyncItem[] = [];

    for (const candidate of rawCandidates) {
      if (candidate.enabled === true || candidate.enabled === 'true') {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'SYNC_AUTO_ENABLE_FORBIDDEN',
          message:
            'Payload đồng bộ không được phép truyền enabled=true; ngân hàng mới luôn khởi tạo enabled=false để Admin bật thủ công.',
        });
      }

      const normalizedBin = normalizeBankBinString(candidate.bankBin);
      if (!normalizedBin) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'INVALID_BANK_BIN',
          message:
            'Mọi bankBin trong danh sách đồng bộ bắt buộc là chuỗi 6..12 chữ số (giữ nguyên chữ số 0 ở đầu, không chấp nhận kiểu number).',
        });
      }
      if (seenBins.has(normalizedBin)) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'DUPLICATE_BANK_BIN_IN_SYNC_PAYLOAD',
          bankBin: normalizedBin,
          message: `Trùng lặp bankBin '${normalizedBin}' ngay trong cùng một payload đồng bộ.`,
        });
      }
      seenBins.add(normalizedBin);

      this.assertNotBankingVaSource(
        candidate.source,
        candidate.sourceEndpoint,
        candidate.channel,
      );

      const itemSourceRaw = (candidate.source ?? defaultBatchSource)
        .trim()
        .toUpperCase();
      if (!isCertifiedDirectDebitSource(itemSourceRaw, options.isProduction)) {
        throw new UnprocessableEntityException({
          statusCode: 422,
          errorCode: 'UNSUPPORTED_BANK_SYNC_SOURCE',
          bankBin: normalizedBin,
          message: `Ngân hàng '${normalizedBin}' có nguồn '${itemSourceRaw}' không hợp lệ cho Direct Debit.`,
        });
      }

      const providerSupported = candidate.providerSupported ?? true;
      const verifiedAtDate = this.parseAndValidateAdminVerifiedAt(
        candidate.verifiedAt ?? dto.verifiedAt,
      );
      if (providerSupported && !verifiedAtDate) {
        throw new UnprocessableEntityException({
          statusCode: 422,
          errorCode: 'DIRECT_DEBIT_SUPPORT_PROOF_REQUIRED',
          bankBin: normalizedBin,
          message: `Ngân hàng '${normalizedBin}' có providerSupported=true nhưng thiếu mốc verifiedAt xác nhận từ đối tác.`,
        });
      }

      const bankCode = candidate.bankCode.trim().toUpperCase();
      const bankName = candidate.bankName.trim();
      if (!bankCode || !bankName) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'INVALID_SUPPORTED_BANK_IDENTITY',
          bankBin: normalizedBin,
          message: 'bankCode và bankName không được để trống.',
        });
      }

      const logoUrl = this.validateAndNormalizeBankLogoUrlOrThrow(
        candidate.logoUrl,
      );
      const shortName =
        typeof candidate.shortName === 'string' &&
        candidate.shortName.trim().length > 0
          ? candidate.shortName.trim()
          : null;
      const itemNote =
        typeof candidate.note === 'string' && candidate.note.trim().length > 0
          ? candidate.note.trim()
          : typeof dto.note === 'string' && dto.note.trim().length > 0
            ? dto.note.trim()
            : null;
      const certRef =
        typeof candidate.certificationReference === 'string' &&
        candidate.certificationReference.trim().length > 0
          ? candidate.certificationReference.trim()
          : typeof dto.certificationReference === 'string' &&
              dto.certificationReference.trim().length > 0
            ? dto.certificationReference.trim()
            : null;

      validatedItems.push({
        bankBin: normalizedBin,
        bankCode,
        bankName,
        shortName,
        logoUrl,
        providerSupported,
        verifiedAt: providerSupported ? verifiedAtDate : null,
        source: itemSourceRaw as SupportedBankSource,
        displayOrder: candidate.displayOrder,
        note: itemNote,
        certificationReference: certRef,
      });
    }

    const idempotencyKey = this.resolveIdempotencyKey(
      dto.idempotencyKey,
      idempotencyKeyHeader,
    );
    const syncFingerprint = sha256Hex(
      JSON.stringify({
        mode,
        source: defaultBatchSource,
        items: validatedItems.map((i) => ({
          bankBin: i.bankBin,
          bankCode: i.bankCode,
          bankName: i.bankName,
          shortName: i.shortName,
          logoUrl: i.logoUrl,
          providerSupported: i.providerSupported,
          verifiedAt: i.verifiedAt ? i.verifiedAt.toISOString() : null,
          source: i.source,
          displayOrder: i.displayOrder ?? null,
          note: i.note,
        })),
      }),
    );

    if (idempotencyKey) {
      const cached = this.adminBankSyncIdempotencyCache.get(idempotencyKey);
      if (cached) {
        if (cached.fingerprint !== syncFingerprint) {
          throw new ConflictException({
            statusCode: 409,
            errorCode: 'IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
            message:
              'Idempotency-Key đã được sử dụng cho một đợt đồng bộ ngân hàng Direct Debit khác.',
          });
        }
        return {
          ...cached.response,
          idempotentReplay: true,
        };
      }
    }

    const verifiedBy =
      typeof dto.verifiedBy === 'string' && dto.verifiedBy.trim().length > 0
        ? dto.verifiedBy.trim()
        : `admin:${adminId}`;
    const actorRef = `admin:${adminId}`;

    const response = await this.dataSource.transaction(async (manager) => {
      const now = new Date();
      const activeMandatesByBin =
        await this.buildActiveMandatesByBinMap(manager);

      let importedCount = 0;
      let updatedCount = 0;
      let unchangedCount = 0;
      let decertifiedDisabledCount = 0;
      const resultItems: AdminDirectDebitBankItemDto[] = [];

      for (const item of validatedItems) {
        const existing =
          await this.subscriptionRepository.findSupportedBankByBin(
            manager,
            item.bankBin,
          );

        if (!existing) {
          if (!item.providerSupported || !item.verifiedAt) {
            throw new UnprocessableEntityException({
              statusCode: 422,
              errorCode: 'DIRECT_DEBIT_SUPPORT_PROOF_REQUIRED',
              bankBin: item.bankBin,
              message: `Không được phép thêm mới ngân hàng '${item.bankBin}' chưa có chứng nhận hỗ trợ Direct Debit (providerSupported=false).`,
            });
          }

          const displayOrder = item.displayOrder ?? 100;
          const afterSnapshot = this.buildAdminBankStateSnapshot({
            bankBin: item.bankBin,
            bankCode: item.bankCode,
            bankName: item.bankName,
            shortName: item.shortName,
            logoUrl: item.logoUrl,
            provider: 'TINGEE',
            providerSupported: true,
            verifiedAt: item.verifiedAt.toISOString(),
            verifiedBy,
            source: item.source,
            enabled: false,
            displayOrder,
            note: item.note,
            existingMandatePolicy: 'PAUSE_RENEWAL_NOTIFY_USER',
            version: 1,
          });

          const auditEntry: AdminDirectDebitBankAuditEntryDto = {
            action: 'SYNC_IMPORT',
            fromVersion: null,
            toVersion: 1,
            actorAdminId: adminId,
            changedAt: now.toISOString(),
            changedFields: [
              'bankBin',
              'bankCode',
              'bankName',
              'providerSupported',
              'verifiedAt',
              'source',
              'enabled',
            ],
            note: item.note,
            before: null,
            after: afterSnapshot,
            existingMandateImpact: null,
          };

          const createdRow =
            await this.subscriptionRepository.insertAdminSupportedBank(
              manager,
              {
                bankBin: item.bankBin,
                bankCode: item.bankCode,
                bankName: item.bankName,
                shortName: item.shortName,
                logoUrl: item.logoUrl,
                provider: 'TINGEE',
                providerSupported: true,
                verifiedAt: item.verifiedAt,
                source: item.source,
                enabled: false,
                displayOrder,
                note: item.note,
                existingMandatePolicy: 'PAUSE_RENEWAL_NOTIFY_USER',
                auditMetadata: {
                  syncedByAdminId: adminId,
                  syncMode: mode,
                  certificationReference: item.certificationReference,
                  ...(idempotencyKey
                    ? {
                        lastSyncIdempotencyKey: idempotencyKey,
                        lastSyncFingerprint: syncFingerprint,
                      }
                    : {}),
                },
                auditTrail: [auditEntry],
                verifiedBy,
                createdBy: actorRef,
                updatedBy: actorRef,
                now,
              },
            );

          await this.subscriptionRepository.insertBillingAuditLog(manager, {
            actorType: 'ADMIN',
            actorId: String(adminId),
            action: 'SUPPORTED_BANK_SYNC_IMPORTED',
            entityType: 'SUPPORTED_BANK',
            entityId: String(createdRow.id),
            beforeData: null,
            afterData: afterSnapshot,
            metadata: {
              mode,
              bankBin: item.bankBin,
              source: item.source,
              enabled: false,
              certificationReference: item.certificationReference,
            },
            now,
          });

          importedCount += 1;
          resultItems.push(
            this.mapSupportedBankRowToAdminItemDto(
              createdRow,
              activeMandatesByBin,
            ),
          );
          continue;
        }

        const currentItem = this.mapSupportedBankRowToAdminItemDto(
          existing,
          activeMandatesByBin,
        );
        const currentVersion = currentItem.version;
        const targetShortName =
          item.shortName !== null ? item.shortName : currentItem.shortName;
        const targetLogoUrl =
          item.logoUrl !== null ? item.logoUrl : currentItem.logoUrl;
        const targetDisplayOrder =
          item.displayOrder !== undefined
            ? item.displayOrder
            : currentItem.displayOrder;
        const targetNote = item.note !== null ? item.note : currentItem.note;
        const targetVerifiedAtIso = item.verifiedAt
          ? item.verifiedAt.toISOString()
          : null;

        // Sync KHÔNG bao giờ tự động bật ngân hàng đang tắt; nếu provider ngừng hỗ trợ thì tự động tắt liên kết mới
        const targetEnabled = item.providerSupported
          ? currentItem.enabled
          : false;
        const targetExistingMandatePolicy: DirectDebitExistingMandatePolicy =
          item.providerSupported
            ? currentItem.existingMandatePolicy
            : 'PAUSE_RENEWAL_NOTIFY_USER';

        const changedFields: string[] = [];
        if (item.bankCode !== currentItem.bankCode)
          changedFields.push('bankCode');
        if (item.bankName !== currentItem.bankName)
          changedFields.push('bankName');
        if (targetShortName !== currentItem.shortName)
          changedFields.push('shortName');
        if (targetLogoUrl !== currentItem.logoUrl)
          changedFields.push('logoUrl');
        if (item.providerSupported !== currentItem.providerSupported)
          changedFields.push('providerSupported');
        if (targetVerifiedAtIso !== currentItem.verifiedAt)
          changedFields.push('verifiedAt');
        if (item.source !== currentItem.source) changedFields.push('source');
        if (targetEnabled !== currentItem.enabled)
          changedFields.push('enabled');
        if (targetDisplayOrder !== currentItem.displayOrder)
          changedFields.push('displayOrder');
        if (targetNote !== currentItem.note) changedFields.push('note');
        if (targetExistingMandatePolicy !== currentItem.existingMandatePolicy) {
          changedFields.push('existingMandatePolicy');
        }

        if (changedFields.length === 0) {
          unchangedCount += 1;
          resultItems.push(currentItem);
          continue;
        }

        const beforeSnapshot = this.buildAdminBankStateSnapshot({
          bankBin: currentItem.bankBin,
          bankCode: currentItem.bankCode,
          bankName: currentItem.bankName,
          shortName: currentItem.shortName,
          logoUrl: currentItem.logoUrl,
          provider: currentItem.provider,
          providerSupported: currentItem.providerSupported,
          verifiedAt: currentItem.verifiedAt,
          verifiedBy: currentItem.verifiedBy,
          source: currentItem.source,
          enabled: currentItem.enabled,
          displayOrder: currentItem.displayOrder,
          note: currentItem.note,
          existingMandatePolicy: currentItem.existingMandatePolicy,
          version: currentVersion,
        });

        const nextVersion = currentVersion + 1;
        const afterSnapshot = this.buildAdminBankStateSnapshot({
          bankBin: item.bankBin,
          bankCode: item.bankCode,
          bankName: item.bankName,
          shortName: targetShortName,
          logoUrl: targetLogoUrl,
          provider: currentItem.provider,
          providerSupported: item.providerSupported,
          verifiedAt: targetVerifiedAtIso,
          verifiedBy,
          source: item.source,
          enabled: targetEnabled,
          displayOrder: targetDisplayOrder,
          note: targetNote,
          existingMandatePolicy: targetExistingMandatePolicy,
          version: nextVersion,
        });

        const activeMandates = activeMandatesByBin.get(item.bankBin) ?? [];
        const wasDecertifiedDisable = currentItem.enabled && !targetEnabled;
        if (wasDecertifiedDisable) {
          decertifiedDisabledCount += 1;
        }

        const notificationQueuedCount = wasDecertifiedDisable
          ? await this.queueDisabledBankUserNotices(manager, {
              bankId: currentItem.id,
              bankBin: item.bankBin,
              bankCode: item.bankCode,
              bankName: item.bankName,
              version: nextVersion,
              existingMandatePolicy: targetExistingMandatePolicy,
              activeMandates,
              note: targetNote,
              now,
            })
          : 0;

        const auditEntry: AdminDirectDebitBankAuditEntryDto = {
          action: 'SYNC_UPDATE',
          fromVersion: currentVersion,
          toVersion: nextVersion,
          actorAdminId: adminId,
          changedAt: now.toISOString(),
          changedFields,
          note: targetNote,
          before: beforeSnapshot,
          after: afterSnapshot,
          existingMandateImpact: wasDecertifiedDisable
            ? {
                activeMandateCount: activeMandates.length,
                existingMandatePolicy: targetExistingMandatePolicy,
                notificationQueuedCount,
              }
            : null,
        };

        const updatedRow =
          await this.subscriptionRepository.updateAdminSupportedBankWithVersion(
            manager,
            {
              id: currentItem.id,
              expectedVersion: currentVersion,
              bankCode: item.bankCode,
              bankName: item.bankName,
              shortName: targetShortName,
              logoUrl: targetLogoUrl,
              provider: currentItem.provider,
              providerSupported: item.providerSupported,
              verifiedAt: item.verifiedAt,
              source: item.source,
              enabled: targetEnabled,
              displayOrder: targetDisplayOrder,
              note: targetNote,
              existingMandatePolicy: targetExistingMandatePolicy,
              auditMetadata: {
                ...currentItem.auditMetadata,
                lastSyncedByAdminId: adminId,
                lastSyncMode: mode,
                ...(item.certificationReference
                  ? { certificationReference: item.certificationReference }
                  : {}),
                ...(idempotencyKey
                  ? {
                      lastSyncIdempotencyKey: idempotencyKey,
                      lastSyncFingerprint: syncFingerprint,
                    }
                  : {}),
              },
              auditTrail: [...currentItem.auditTrail, auditEntry],
              verifiedBy,
              updatedBy: actorRef,
              now,
            },
          );

        if (!updatedRow) {
          throw new ConflictException({
            statusCode: 409,
            errorCode: 'SUPPORTED_BANK_VERSION_CONFLICT',
            bankId: currentItem.id,
            expectedVersion: currentVersion,
            message:
              'Xung đột phiên bản (optimistic locking) khi đồng bộ cấu hình ngân hàng Direct Debit.',
          });
        }

        await this.subscriptionRepository.insertBillingAuditLog(manager, {
          actorType: 'ADMIN',
          actorId: String(adminId),
          action: wasDecertifiedDisable
            ? 'SUPPORTED_BANK_SYNC_DECERTIFIED_DISABLED'
            : 'SUPPORTED_BANK_SYNC_UPDATED',
          entityType: 'SUPPORTED_BANK',
          entityId: String(currentItem.id),
          beforeData: beforeSnapshot,
          afterData: afterSnapshot,
          metadata: {
            mode,
            bankBin: item.bankBin,
            fromVersion: currentVersion,
            toVersion: nextVersion,
            changedFields,
            notificationQueuedCount,
          },
          now,
        });

        updatedCount += 1;
        resultItems.push(
          this.mapSupportedBankRowToAdminItemDto(
            updatedRow,
            activeMandatesByBin,
            notificationQueuedCount,
          ),
        );
      }

      return {
        mode,
        source: defaultBatchSource as SupportedBankSource,
        importedCount,
        updatedCount,
        unchangedCount,
        decertifiedDisabledCount,
        autoEnabledAny: false as const,
        idempotentReplay: false,
        syncedAt: now.toISOString(),
        items: resultItems,
      };
    });

    if (idempotencyKey) {
      this.adminBankSyncIdempotencyCache.set(idempotencyKey, {
        fingerprint: syncFingerprint,
        response,
      });
    }

    return response;
  }

  // ===========================================================================
  // UNIFIED ADMIN BANKS (`/api/v1/admin/banks` — Rút tiền + Tự động gia hạn)
  // ===========================================================================

  private mapSupportedBankRowToUnifiedAdminBankDto(
    row: SupportedBankRow,
    activeMandatesByBin: ReadonlyMap<string, DirectDebitMandateRow[]>,
    notificationQueuedCount = 0,
  ): AdminBankItemDto {
    const base = this.mapSupportedBankRowToAdminItemDto(
      row,
      activeMandatesByBin,
      notificationQueuedCount,
    );
    const supportsWithdrawal =
      typeof row.supports_withdrawal === 'boolean'
        ? row.supports_withdrawal
        : true;
    const supportsAutoRenew =
      typeof row.supports_auto_renew === 'boolean'
        ? row.supports_auto_renew
        : Boolean(row.provider_supported && row.verified_at);
    return {
      ...base,
      supportsWithdrawal,
      supportsAutoRenew,
      deletedAt: toIsoOrNull(row.deleted_at ?? null),
    };
  }

  private assertUnifiedBankAutoRenewProofIfRequired(params: {
    bankBin: string;
    enabled: boolean;
    supportsAutoRenew: boolean;
    providerSupported: boolean;
    verifiedAtDate: Date | null;
    source: string;
    isProduction: boolean;
    merchantWhitelistBins?: readonly string[] | null;
  }): void {
    if (!params.enabled || !params.supportsAutoRenew) {
      return;
    }

    this.assertNotBankingVaSource(params.source);

    if (
      !params.providerSupported ||
      !params.verifiedAtDate ||
      !isCertifiedDirectDebitSource(params.source, params.isProduction)
    ) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        errorCode: 'UNSUPPORTED_BANK_CANNOT_BE_ENABLED',
        bankBin: params.bankBin,
        message:
          'Ngân hàng bật tự động gia hạn (enabled=true & supportsAutoRenew=true) bắt buộc có bằng chứng chứng nhận Direct Debit hợp lệ (providerSupported=true, verifiedAt hợp lệ và nguồn chứng nhận Direct Debit). Ngân hàng chỉ dùng cho rút tiền (supportsAutoRenew=false) có thể bật ngay không cần chứng nhận Direct Debit.',
      });
    }

    if (
      Array.isArray(params.merchantWhitelistBins) &&
      params.merchantWhitelistBins.length > 0 &&
      !params.merchantWhitelistBins.includes(params.bankBin)
    ) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        errorCode: 'UNSUPPORTED_BANK_CANNOT_BE_ENABLED',
        reasonCode: 'NOT_IN_MERCHANT_WHITELIST',
        bankBin: params.bankBin,
        message: `Ngân hàng có BIN '${params.bankBin}' không nằm trong danh sách merchant whitelist Direct Debit nên không thể bật supportsAutoRenew.`,
      });
    }
  }

  private validateAndNormalizeUnifiedBankWriteState(params: {
    bankBin: string;
    enabled: boolean;
    supportsAutoRenew: boolean;
    providerSupported: boolean;
    verifiedAtDate: Date | null;
    rawSource: string | undefined;
    fallbackSource: SupportedBankSource;
    explicitExistingMandatePolicy: DirectDebitExistingMandatePolicy | undefined;
    resolvedExistingMandatePolicy: DirectDebitExistingMandatePolicy;
    isProduction: boolean;
    merchantWhitelistBins?: readonly string[] | null;
  }): {
    source: SupportedBankSource;
    rawSourceAlias: string | null;
    existingMandatePolicy: DirectDebitExistingMandatePolicy;
  } {
    const candidateSource =
      typeof params.rawSource === 'string' && params.rawSource.trim().length > 0
        ? params.rawSource.trim().toUpperCase()
        : params.fallbackSource;
    const { normalized: aliasedSource, rawSourceAlias } =
      normalizeManualAdminBankSourceAlias(candidateSource);

    this.assertUnifiedBankAutoRenewProofIfRequired({
      bankBin: params.bankBin,
      enabled: params.enabled,
      supportsAutoRenew: params.supportsAutoRenew,
      providerSupported: params.providerSupported,
      verifiedAtDate: params.verifiedAtDate,
      source: aliasedSource,
      isProduction: params.isProduction,
      merchantWhitelistBins: params.merchantWhitelistBins,
    });

    let finalSource: SupportedBankSource;
    if (isForbiddenBankingVaSourceOrEndpoint(aliasedSource)) {
      if (params.providerSupported) {
        throw new UnprocessableEntityException({
          statusCode: 422,
          errorCode: 'BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT',
          bankBin: params.bankBin,
          message:
            'Cấm đánh dấu providerSupported=true đối với nguồn dữ liệu GET /v1/get-banks (Banking/VA chung).',
        });
      }
      finalSource = 'TINGEE_GET_BANKS_VA_UNVERIFIED';
    } else if (isSupportedBankDbSource(aliasedSource)) {
      if (aliasedSource === 'TEST_ONLY' && params.isProduction) {
        throw new UnprocessableEntityException({
          statusCode: 422,
          errorCode: 'TEST_SOURCE_FORBIDDEN_IN_PRODUCTION',
          bankBin: params.bankBin,
          message:
            'Nguồn dữ liệu TEST_ONLY bị cấm tuyệt đối trên môi trường Production.',
        });
      }
      finalSource = aliasedSource;
    } else {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_SUPPORTED_BANK_SOURCE',
        bankBin: params.bankBin,
        source: candidateSource,
        message:
          'Giá trị source của ngân hàng không hợp lệ (chỉ chấp nhận MANUAL_DRAFT, MANUAL_ADMIN_ENTRY, TINGEE_DIRECT_DEBIT_CERTIFIED, MERCHANT_WHITELIST_CERTIFIED hoặc TEST_ONLY ở non-production).',
      });
    }

    if (
      params.providerSupported &&
      (!params.verifiedAtDate ||
        !isCertifiedDirectDebitSource(finalSource, params.isProduction))
    ) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        errorCode: 'DIRECT_DEBIT_SUPPORT_PROOF_REQUIRED',
        bankBin: params.bankBin,
        message:
          'Khi đánh dấu providerSupported=true bắt buộc có verifiedAt hợp lệ và nguồn chứng nhận Direct Debit.',
      });
    }

    let existingMandatePolicy = params.resolvedExistingMandatePolicy;
    if (existingMandatePolicy === 'ALLOW_EXISTING_ACTIVE_MANDATES') {
      if (!params.providerSupported || !params.verifiedAtDate) {
        if (
          params.explicitExistingMandatePolicy ===
          'ALLOW_EXISTING_ACTIVE_MANDATES'
        ) {
          throw new UnprocessableEntityException({
            statusCode: 422,
            errorCode: 'EXISTING_MANDATE_GRANDFATHER_REQUIRES_PROVIDER_SUPPORT',
            bankBin: params.bankBin,
            message:
              'Chỉ được phép cấu hình ALLOW_EXISTING_ACTIVE_MANDATES khi đối tác có chứng nhận hỗ trợ Direct Debit (providerSupported=true và verifiedAt hợp lệ).',
          });
        }
        existingMandatePolicy = 'PAUSE_RENEWAL_NOTIFY_USER';
      }
    }

    return {
      source: finalSource,
      rawSourceAlias,
      existingMandatePolicy,
    };
  }

  async listAdminBanks(
    query: AdminListBanksQueryDto = {},
  ): Promise<AdminBankListResponseDto> {
    const includeDeleted = Boolean(query.includeDeleted);
    const [allRows, activeMandatesByBin] = await Promise.all([
      this.subscriptionRepository.findAllSupportedBanks(
        this.dataSource.manager,
        { includeDeleted },
      ),
      this.buildActiveMandatesByBinMap(this.dataSource.manager),
    ]);

    const mappedAll = allRows
      .map((row) =>
        this.mapSupportedBankRowToUnifiedAdminBankDto(row, activeMandatesByBin),
      )
      .sort(
        (a, b) =>
          a.displayOrder - b.displayOrder || a.bankBin.localeCompare(b.bankBin),
      );

    const normalizedSearch =
      typeof query.search === 'string' && query.search.trim().length > 0
        ? query.search.trim().toLowerCase()
        : null;

    const filtered = mappedAll.filter((item) => {
      if (query.enabled !== undefined && item.enabled !== query.enabled) {
        return false;
      }
      if (
        query.supportsWithdrawal !== undefined &&
        item.supportsWithdrawal !== query.supportsWithdrawal
      ) {
        return false;
      }
      if (
        query.supportsAutoRenew !== undefined &&
        item.supportsAutoRenew !== query.supportsAutoRenew
      ) {
        return false;
      }
      if (normalizedSearch !== null) {
        const matched =
          item.bankBin.toLowerCase().includes(normalizedSearch) ||
          item.bankCode.toLowerCase().includes(normalizedSearch) ||
          item.bankName.toLowerCase().includes(normalizedSearch) ||
          (item.shortName ?? '').toLowerCase().includes(normalizedSearch) ||
          (item.note ?? '').toLowerCase().includes(normalizedSearch);
        if (!matched) {
          return false;
        }
      }
      return true;
    });

    return {
      items: filtered,
      total: filtered.length,
      enabledCount: filtered.filter((b) => b.enabled && b.deletedAt === null)
        .length,
      withdrawalEnabledCount: filtered.filter(
        (b) => b.enabled && b.supportsWithdrawal && b.deletedAt === null,
      ).length,
      autoRenewEnabledCount: filtered.filter(
        (b) => b.enabled && b.supportsAutoRenew && b.deletedAt === null,
      ).length,
    };
  }

  async createAdminBank(
    adminId: number,
    dto: AdminCreateBankDto,
  ): Promise<AdminBankItemDto> {
    this.assertValidPositiveUserId(adminId);

    const normalizedBin = normalizeBankBinString(dto.bankBin);
    if (!normalizedBin) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_BANK_BIN',
        message:
          'bankBin bắt buộc là chuỗi 6..12 chữ số (giữ nguyên chữ số 0 ở đầu, không chấp nhận kiểu number).',
      });
    }

    const bankCode = dto.bankCode.trim().toUpperCase();
    const bankName = dto.bankName.trim();
    if (!bankCode || !bankName) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_SUPPORTED_BANK_IDENTITY',
        message: 'bankCode và bankName không được để trống.',
      });
    }

    const shortName =
      typeof dto.shortName === 'string' && dto.shortName.trim().length > 0
        ? dto.shortName.trim()
        : null;
    const logoUrl = this.validateAndNormalizeBankLogoUrlOrThrow(dto.logoUrl);
    const provider = (dto.provider ?? 'TINGEE').trim().toUpperCase();
    const supportsWithdrawal = dto.supportsWithdrawal ?? true;
    const supportsAutoRenew = dto.supportsAutoRenew ?? false;
    const enabled = dto.enabled ?? (supportsAutoRenew ? false : true);
    const verifiedAtDate = this.parseAndValidateAdminVerifiedAt(dto.verifiedAt);
    const providerSupported =
      dto.providerSupported ?? Boolean(supportsAutoRenew && verifiedAtDate);
    const displayOrder = dto.displayOrder ?? 100;
    const note =
      typeof dto.note === 'string' && dto.note.trim().length > 0
        ? dto.note.trim()
        : null;
    const resolvedExistingMandatePolicy = this.normalizeExistingMandatePolicy(
      dto.existingMandatePolicy,
    );
    const verifiedBy =
      typeof dto.verifiedBy === 'string' && dto.verifiedBy.trim().length > 0
        ? dto.verifiedBy.trim()
        : providerSupported
          ? `admin:${adminId}`
          : null;

    const options = this.resolveSupportedBankEligibilityOptions();
    const { source, rawSourceAlias, existingMandatePolicy } =
      this.validateAndNormalizeUnifiedBankWriteState({
        bankBin: normalizedBin,
        enabled,
        supportsAutoRenew,
        providerSupported,
        verifiedAtDate,
        rawSource: dto.source,
        fallbackSource:
          supportsAutoRenew && providerSupported
            ? 'TINGEE_DIRECT_DEBIT_CERTIFIED'
            : 'MANUAL_DRAFT',
        explicitExistingMandatePolicy: dto.existingMandatePolicy,
        resolvedExistingMandatePolicy,
        isProduction: options.isProduction,
        merchantWhitelistBins: options.merchantWhitelistBins,
      });

    return this.dataSource.transaction(async (manager) => {
      const now = new Date();
      const activeMandatesByBin =
        await this.buildActiveMandatesByBinMap(manager);
      const existingByBin =
        await this.subscriptionRepository.findSupportedBankByBin(
          manager,
          normalizedBin,
          { includeDeleted: true },
        );

      const actorRef = `admin:${adminId}`;
      if (existingByBin) {
        if (
          existingByBin.deleted_at === null ||
          existingByBin.deleted_at === undefined
        ) {
          throw new ConflictException({
            statusCode: 409,
            errorCode: 'DUPLICATE_SUPPORTED_BANK_BIN',
            bankBin: normalizedBin,
            existingBankId: Number(existingByBin.id),
            message: `Ngân hàng có BIN '${normalizedBin}' đã tồn tại (id=${existingByBin.id}).`,
          });
        }

        const currentVersion = Math.max(1, Number(existingByBin.version ?? 1));
        const nextVersion = currentVersion + 1;
        const afterSnapshot = {
          ...this.buildAdminBankStateSnapshot({
            bankBin: normalizedBin,
            bankCode,
            bankName,
            shortName,
            logoUrl,
            provider,
            providerSupported,
            verifiedAt: verifiedAtDate ? verifiedAtDate.toISOString() : null,
            verifiedBy,
            source,
            enabled,
            displayOrder,
            note,
            existingMandatePolicy,
            version: nextVersion,
          }),
          supportsWithdrawal,
          supportsAutoRenew,
          deletedAt: null,
        };
        const existingTrail = this.parseAdminBankAuditTrail(
          existingByBin.audit_trail,
        );
        const restoredRow =
          await this.subscriptionRepository.updateAdminSupportedBankWithVersion(
            manager,
            {
              id: Number(existingByBin.id),
              expectedVersion: currentVersion,
              bankCode,
              bankName,
              shortName,
              logoUrl,
              provider,
              providerSupported,
              verifiedAt: verifiedAtDate,
              source,
              enabled,
              supportsWithdrawal,
              supportsAutoRenew,
              deletedAt: null,
              displayOrder,
              note,
              existingMandatePolicy,
              auditMetadata: {
                ...(existingByBin.audit_metadata ?? {}),
                restoredByAdminId: adminId,
                restoredAt: now.toISOString(),
                ...(rawSourceAlias ? { rawSourceAlias } : {}),
              },
              auditTrail: [
                ...existingTrail,
                {
                  action: 'CREATE',
                  fromVersion: currentVersion,
                  toVersion: nextVersion,
                  actorAdminId: adminId,
                  changedAt: now.toISOString(),
                  changedFields: [
                    'deletedAt',
                    'enabled',
                    'supportsWithdrawal',
                    'supportsAutoRenew',
                  ],
                  note,
                  before: null,
                  after: afterSnapshot,
                  existingMandateImpact: null,
                },
              ],
              verifiedBy,
              updatedBy: actorRef,
              now,
            },
          );
        if (!restoredRow) {
          throw new ConflictException({
            statusCode: 409,
            errorCode: 'SUPPORTED_BANK_VERSION_CONFLICT',
            bankId: Number(existingByBin.id),
            message: 'Xung đột phiên bản khi khôi phục ngân hàng đã xoá mềm.',
          });
        }

        await this.subscriptionRepository.insertBillingAuditLog(manager, {
          actorType: 'ADMIN',
          actorId: String(adminId),
          action: 'SUPPORTED_BANK_RESTORED',
          entityType: 'SUPPORTED_BANK',
          entityId: String(restoredRow.id),
          beforeData: null,
          afterData: afterSnapshot,
          metadata: {
            bankBin: normalizedBin,
            enabled,
            supportsWithdrawal,
            supportsAutoRenew,
          },
          now,
        });

        return this.mapSupportedBankRowToUnifiedAdminBankDto(
          restoredRow,
          activeMandatesByBin,
        );
      }

      const afterSnapshot = {
        ...this.buildAdminBankStateSnapshot({
          bankBin: normalizedBin,
          bankCode,
          bankName,
          shortName,
          logoUrl,
          provider,
          providerSupported,
          verifiedAt: verifiedAtDate ? verifiedAtDate.toISOString() : null,
          verifiedBy,
          source,
          enabled,
          displayOrder,
          note,
          existingMandatePolicy,
          version: 1,
        }),
        supportsWithdrawal,
        supportsAutoRenew,
      };

      const auditEntry: AdminDirectDebitBankAuditEntryDto = {
        action: 'CREATE',
        fromVersion: null,
        toVersion: 1,
        actorAdminId: adminId,
        changedAt: now.toISOString(),
        changedFields: [
          'bankBin',
          'bankCode',
          'bankName',
          'enabled',
          'supportsWithdrawal',
          'supportsAutoRenew',
          'displayOrder',
        ],
        note,
        before: null,
        after: afterSnapshot,
        existingMandateImpact: null,
      };

      const createdRow =
        await this.subscriptionRepository.insertAdminSupportedBank(manager, {
          bankBin: normalizedBin,
          bankCode,
          bankName,
          shortName,
          logoUrl,
          provider,
          providerSupported,
          verifiedAt: verifiedAtDate,
          source,
          enabled,
          supportsWithdrawal,
          supportsAutoRenew,
          displayOrder,
          note,
          existingMandatePolicy,
          auditMetadata: {
            createdByAdminId: adminId,
            ...(rawSourceAlias ? { rawSourceAlias } : {}),
          },
          auditTrail: [auditEntry],
          verifiedBy,
          createdBy: actorRef,
          updatedBy: actorRef,
          now,
        });

      await this.subscriptionRepository.insertBillingAuditLog(manager, {
        actorType: 'ADMIN',
        actorId: String(adminId),
        action: 'SUPPORTED_BANK_CREATED',
        entityType: 'SUPPORTED_BANK',
        entityId: String(createdRow.id),
        beforeData: null,
        afterData: afterSnapshot,
        metadata: {
          bankBin: normalizedBin,
          enabled,
          supportsWithdrawal,
          supportsAutoRenew,
        },
        now,
      });

      return this.mapSupportedBankRowToUnifiedAdminBankDto(
        createdRow,
        activeMandatesByBin,
      );
    });
  }

  async updateAdminBank(
    adminId: number,
    idParam: string,
    dto: AdminUpdateBankDto,
  ): Promise<AdminBankItemDto> {
    this.assertValidPositiveUserId(adminId);

    const trimmedId = String(idParam ?? '').trim();
    if (!/^[1-9][0-9]*$/.test(trimmedId)) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_SUPPORTED_BANK_ID',
        message: 'id ngân hàng bắt buộc là số nguyên dương hợp lệ.',
      });
    }
    const bankId = Number(trimmedId);

    const hasMutableField =
      dto.bankBin !== undefined ||
      dto.bankCode !== undefined ||
      dto.bankName !== undefined ||
      dto.shortName !== undefined ||
      dto.logoUrl !== undefined ||
      dto.supportsWithdrawal !== undefined ||
      dto.supportsAutoRenew !== undefined ||
      dto.enabled !== undefined ||
      dto.providerSupported !== undefined ||
      dto.verifiedAt !== undefined ||
      dto.verifiedBy !== undefined ||
      dto.source !== undefined ||
      dto.displayOrder !== undefined ||
      dto.note !== undefined ||
      dto.existingMandatePolicy !== undefined;

    if (!hasMutableField) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'NO_UPDATE_FIELDS_PROVIDED',
        message: 'Cần truyền ít nhất một trường cấu hình cần cập nhật.',
      });
    }

    return this.dataSource.transaction(async (manager) => {
      const existing = await this.subscriptionRepository.findSupportedBankById(
        manager,
        bankId,
      );
      if (!existing) {
        throw new NotFoundException({
          statusCode: 404,
          errorCode: 'SUPPORTED_BANK_NOT_FOUND',
          bankId,
          message: `Không tìm thấy ngân hàng hỗ trợ với id=${bankId}.`,
        });
      }

      const currentBankBin = String(existing.bank_bin);
      if (dto.bankBin !== undefined) {
        if (
          typeof dto.bankBin !== 'string' ||
          dto.bankBin.trim() !== currentBankBin
        ) {
          throw new BadRequestException({
            statusCode: 400,
            errorCode: 'BANK_BIN_IMMUTABLE',
            bankBin: currentBankBin,
            message:
              'Không được phép thay đổi mã bankBin của bản ghi ngân hàng đã tạo.',
          });
        }
      }

      const currentVersion = Math.max(1, Number(existing.version ?? 1));
      const explicitExpectedVersion = dto.expectedVersion ?? dto.version;
      if (
        explicitExpectedVersion !== undefined &&
        explicitExpectedVersion !== currentVersion
      ) {
        throw new ConflictException({
          statusCode: 409,
          errorCode: 'SUPPORTED_BANK_VERSION_CONFLICT',
          bankId,
          currentVersion,
          expectedVersion: explicitExpectedVersion,
          message:
            'Xung đột phiên bản (optimistic locking) khi cập nhật cấu hình ngân hàng.',
        });
      }
      const expectedVersion = explicitExpectedVersion ?? currentVersion;

      const options = this.resolveSupportedBankEligibilityOptions();
      const now = new Date();
      const activeMandatesByBin =
        await this.buildActiveMandatesByBinMap(manager);
      const currentItem = this.mapSupportedBankRowToUnifiedAdminBankDto(
        existing,
        activeMandatesByBin,
      );

      const targetBankCode =
        dto.bankCode !== undefined
          ? dto.bankCode.trim().toUpperCase()
          : currentItem.bankCode;
      const targetBankName =
        dto.bankName !== undefined ? dto.bankName.trim() : currentItem.bankName;
      if (!targetBankCode || !targetBankName) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'INVALID_SUPPORTED_BANK_IDENTITY',
          message: 'bankCode và bankName không được để trống.',
        });
      }

      const targetShortName =
        dto.shortName !== undefined
          ? dto.shortName && dto.shortName.trim().length > 0
            ? dto.shortName.trim()
            : null
          : currentItem.shortName;
      const targetLogoUrl =
        dto.logoUrl !== undefined
          ? this.validateAndNormalizeBankLogoUrlOrThrow(dto.logoUrl)
          : currentItem.logoUrl;
      const targetSupportsWithdrawal =
        dto.supportsWithdrawal !== undefined
          ? dto.supportsWithdrawal
          : currentItem.supportsWithdrawal;
      const targetSupportsAutoRenew =
        dto.supportsAutoRenew !== undefined
          ? dto.supportsAutoRenew
          : currentItem.supportsAutoRenew;
      const targetProviderSupported =
        dto.providerSupported !== undefined
          ? dto.providerSupported
          : currentItem.providerSupported;
      const targetVerifiedAtDate =
        dto.verifiedAt !== undefined
          ? this.parseAndValidateAdminVerifiedAt(dto.verifiedAt)
          : existing.verified_at
            ? new Date(existing.verified_at)
            : null;
      const targetVerifiedBy =
        dto.verifiedBy !== undefined
          ? dto.verifiedBy && dto.verifiedBy.trim().length > 0
            ? dto.verifiedBy.trim()
            : null
          : currentItem.verifiedBy;
      const targetEnabled =
        dto.enabled !== undefined ? dto.enabled : currentItem.enabled;
      const targetDisplayOrder =
        dto.displayOrder !== undefined
          ? dto.displayOrder
          : currentItem.displayOrder;
      const targetNote =
        dto.note !== undefined
          ? dto.note && dto.note.trim().length > 0
            ? dto.note.trim()
            : null
          : currentItem.note;
      const resolvedExistingMandatePolicy =
        dto.existingMandatePolicy !== undefined
          ? this.normalizeExistingMandatePolicy(dto.existingMandatePolicy)
          : currentItem.existingMandatePolicy;

      const {
        source: targetSource,
        rawSourceAlias,
        existingMandatePolicy: targetExistingMandatePolicy,
      } = this.validateAndNormalizeUnifiedBankWriteState({
        bankBin: currentBankBin,
        enabled: targetEnabled,
        supportsAutoRenew: targetSupportsAutoRenew,
        providerSupported: targetProviderSupported,
        verifiedAtDate: targetVerifiedAtDate,
        rawSource: dto.source,
        fallbackSource: currentItem.source,
        explicitExistingMandatePolicy: dto.existingMandatePolicy,
        resolvedExistingMandatePolicy,
        isProduction: options.isProduction,
        merchantWhitelistBins: options.merchantWhitelistBins,
      });

      const beforeSnapshot = {
        ...this.buildAdminBankStateSnapshot({
          bankBin: currentItem.bankBin,
          bankCode: currentItem.bankCode,
          bankName: currentItem.bankName,
          shortName: currentItem.shortName,
          logoUrl: currentItem.logoUrl,
          provider: currentItem.provider,
          providerSupported: currentItem.providerSupported,
          verifiedAt: currentItem.verifiedAt,
          verifiedBy: currentItem.verifiedBy,
          source: currentItem.source,
          enabled: currentItem.enabled,
          displayOrder: currentItem.displayOrder,
          note: currentItem.note,
          existingMandatePolicy: currentItem.existingMandatePolicy,
          version: currentVersion,
        }),
        supportsWithdrawal: currentItem.supportsWithdrawal,
        supportsAutoRenew: currentItem.supportsAutoRenew,
      };

      const nextVersion = currentVersion + 1;
      const targetVerifiedAtIso = targetVerifiedAtDate
        ? targetVerifiedAtDate.toISOString()
        : null;
      const afterSnapshot = {
        ...this.buildAdminBankStateSnapshot({
          bankBin: currentBankBin,
          bankCode: targetBankCode,
          bankName: targetBankName,
          shortName: targetShortName,
          logoUrl: targetLogoUrl,
          provider: currentItem.provider,
          providerSupported: targetProviderSupported,
          verifiedAt: targetVerifiedAtIso,
          verifiedBy: targetVerifiedBy,
          source: targetSource,
          enabled: targetEnabled,
          displayOrder: targetDisplayOrder,
          note: targetNote,
          existingMandatePolicy: targetExistingMandatePolicy,
          version: nextVersion,
        }),
        supportsWithdrawal: targetSupportsWithdrawal,
        supportsAutoRenew: targetSupportsAutoRenew,
      };

      const changedFields: string[] = [];
      if (targetBankCode !== currentItem.bankCode)
        changedFields.push('bankCode');
      if (targetBankName !== currentItem.bankName)
        changedFields.push('bankName');
      if (targetShortName !== currentItem.shortName)
        changedFields.push('shortName');
      if (targetLogoUrl !== currentItem.logoUrl) changedFields.push('logoUrl');
      if (targetSupportsWithdrawal !== currentItem.supportsWithdrawal) {
        changedFields.push('supportsWithdrawal');
      }
      if (targetSupportsAutoRenew !== currentItem.supportsAutoRenew) {
        changedFields.push('supportsAutoRenew');
      }
      if (targetEnabled !== currentItem.enabled) changedFields.push('enabled');
      if (targetDisplayOrder !== currentItem.displayOrder) {
        changedFields.push('displayOrder');
      }
      if (targetNote !== currentItem.note) changedFields.push('note');

      const activeMandates = activeMandatesByBin.get(currentBankBin) ?? [];
      const wasAutoRenewActive =
        currentItem.enabled && currentItem.supportsAutoRenew;
      const isAutoRenewActive = targetEnabled && targetSupportsAutoRenew;
      const notificationQueuedCount =
        wasAutoRenewActive &&
        !isAutoRenewActive &&
        targetExistingMandatePolicy === 'PAUSE_RENEWAL_NOTIFY_USER'
          ? await this.queueDisabledBankUserNotices(manager, {
              bankId,
              bankBin: currentBankBin,
              bankCode: targetBankCode,
              bankName: targetBankName,
              version: nextVersion,
              existingMandatePolicy: targetExistingMandatePolicy,
              activeMandates,
              note: targetNote,
              now,
            })
          : 0;

      const auditEntry: AdminDirectDebitBankAuditEntryDto = {
        action: 'UPDATE',
        fromVersion: currentVersion,
        toVersion: nextVersion,
        actorAdminId: adminId,
        changedAt: now.toISOString(),
        changedFields,
        note: targetNote,
        before: beforeSnapshot,
        after: afterSnapshot,
        existingMandateImpact: !isAutoRenewActive
          ? {
              activeMandateCount: activeMandates.length,
              existingMandatePolicy: targetExistingMandatePolicy,
              notificationQueuedCount,
            }
          : null,
      };

      const updatedRow =
        await this.subscriptionRepository.updateAdminSupportedBankWithVersion(
          manager,
          {
            id: bankId,
            expectedVersion,
            bankCode: targetBankCode,
            bankName: targetBankName,
            shortName: targetShortName,
            logoUrl: targetLogoUrl,
            provider: currentItem.provider,
            providerSupported: targetProviderSupported,
            verifiedAt: targetVerifiedAtDate,
            source: targetSource,
            enabled: targetEnabled,
            supportsWithdrawal: targetSupportsWithdrawal,
            supportsAutoRenew: targetSupportsAutoRenew,
            deletedAt: null,
            displayOrder: targetDisplayOrder,
            note: targetNote,
            existingMandatePolicy: targetExistingMandatePolicy,
            auditMetadata: {
              ...currentItem.auditMetadata,
              lastUpdatedByAdminId: adminId,
              ...(rawSourceAlias ? { rawSourceAlias } : {}),
            },
            auditTrail: [...currentItem.auditTrail, auditEntry],
            verifiedBy: targetVerifiedBy,
            updatedBy: `admin:${adminId}`,
            now,
          },
        );

      if (!updatedRow) {
        throw new ConflictException({
          statusCode: 409,
          errorCode: 'SUPPORTED_BANK_VERSION_CONFLICT',
          bankId,
          expectedVersion,
          message:
            'Xung đột phiên bản (optimistic locking) khi cập nhật cấu hình ngân hàng đồng thời.',
        });
      }

      await this.subscriptionRepository.insertBillingAuditLog(manager, {
        actorType: 'ADMIN',
        actorId: String(adminId),
        action: 'SUPPORTED_BANK_UPDATED',
        entityType: 'SUPPORTED_BANK',
        entityId: String(bankId),
        beforeData: beforeSnapshot,
        afterData: afterSnapshot,
        metadata: {
          bankBin: currentBankBin,
          fromVersion: currentVersion,
          toVersion: nextVersion,
          changedFields,
          notificationQueuedCount,
        },
        now,
      });

      return this.mapSupportedBankRowToUnifiedAdminBankDto(
        updatedRow,
        activeMandatesByBin,
        notificationQueuedCount,
      );
    });
  }

  async bulkUpsertAdminBanks(
    adminId: number,
    dto: AdminBulkUpsertBanksDto,
  ): Promise<AdminBulkUpsertBanksResponseDto> {
    this.assertValidPositiveUserId(adminId);

    if (!Array.isArray(dto.banks) || dto.banks.length === 0) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'EMPTY_BULK_BANKS_PAYLOAD',
        message: 'Danh sách banks cần nhập hàng loạt không được để trống.',
      });
    }

    const options = this.resolveSupportedBankEligibilityOptions();
    const seenBins = new Set<string>();

    interface ValidatedBulkBank {
      bankBin: string;
      bankCode: string;
      bankName: string;
      shortName: string | null;
      logoUrl: string | null;
      provider: string;
      supportsWithdrawal: boolean;
      supportsAutoRenew: boolean;
      enabled: boolean;
      providerSupported: boolean;
      verifiedAtDate: Date | null;
      verifiedBy: string | null;
      source: SupportedBankSource;
      rawSourceAlias: string | null;
      displayOrder: number | undefined;
      note: string | null;
      existingMandatePolicy: DirectDebitExistingMandatePolicy;
    }

    const validated: ValidatedBulkBank[] = [];
    for (const raw of dto.banks) {
      const normalizedBin = normalizeBankBinString(raw.bankBin);
      if (!normalizedBin) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'INVALID_BANK_BIN',
          message:
            'Mọi bankBin trong danh sách hàng loạt bắt buộc là chuỗi 6..12 chữ số (giữ nguyên chữ số 0 đầu, không chấp nhận kiểu number).',
        });
      }
      if (seenBins.has(normalizedBin)) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'DUPLICATE_BANK_BIN_IN_BULK_PAYLOAD',
          bankBin: normalizedBin,
          message: `Trùng lặp bankBin '${normalizedBin}' trong cùng một payload bulk.`,
        });
      }
      seenBins.add(normalizedBin);

      const bankCode = raw.bankCode.trim().toUpperCase();
      const bankName = raw.bankName.trim();
      if (!bankCode || !bankName) {
        throw new BadRequestException({
          statusCode: 400,
          errorCode: 'INVALID_SUPPORTED_BANK_IDENTITY',
          bankBin: normalizedBin,
          message: 'bankCode và bankName không được để trống.',
        });
      }

      const shortName =
        typeof raw.shortName === 'string' && raw.shortName.trim().length > 0
          ? raw.shortName.trim()
          : null;
      const logoUrl = this.validateAndNormalizeBankLogoUrlOrThrow(raw.logoUrl);
      const provider = (raw.provider ?? 'TINGEE').trim().toUpperCase();
      const supportsWithdrawal = raw.supportsWithdrawal ?? true;
      const supportsAutoRenew = raw.supportsAutoRenew ?? false;
      const enabled = raw.enabled ?? (supportsAutoRenew ? false : true);
      const verifiedAtDate = this.parseAndValidateAdminVerifiedAt(
        raw.verifiedAt,
      );
      const providerSupported =
        raw.providerSupported ?? Boolean(supportsAutoRenew && verifiedAtDate);
      const verifiedBy =
        typeof raw.verifiedBy === 'string' && raw.verifiedBy.trim().length > 0
          ? raw.verifiedBy.trim()
          : providerSupported
            ? `admin:${adminId}`
            : null;
      const note =
        typeof raw.note === 'string' && raw.note.trim().length > 0
          ? raw.note.trim()
          : null;
      const resolvedExistingMandatePolicy = this.normalizeExistingMandatePolicy(
        raw.existingMandatePolicy,
      );

      const { source, rawSourceAlias, existingMandatePolicy } =
        this.validateAndNormalizeUnifiedBankWriteState({
          bankBin: normalizedBin,
          enabled,
          supportsAutoRenew,
          providerSupported,
          verifiedAtDate,
          rawSource: raw.source,
          fallbackSource:
            supportsAutoRenew && providerSupported
              ? 'TINGEE_DIRECT_DEBIT_CERTIFIED'
              : 'MANUAL_DRAFT',
          explicitExistingMandatePolicy: raw.existingMandatePolicy,
          resolvedExistingMandatePolicy,
          isProduction: options.isProduction,
          merchantWhitelistBins: options.merchantWhitelistBins,
        });

      validated.push({
        bankBin: normalizedBin,
        bankCode,
        bankName,
        shortName,
        logoUrl,
        provider,
        supportsWithdrawal,
        supportsAutoRenew,
        enabled,
        providerSupported,
        verifiedAtDate,
        verifiedBy,
        source,
        rawSourceAlias,
        displayOrder: raw.displayOrder,
        note,
        existingMandatePolicy,
      });
    }

    return this.dataSource.transaction(async (manager) => {
      const now = new Date();
      const actorRef = `admin:${adminId}`;
      const activeMandatesByBin =
        await this.buildActiveMandatesByBinMap(manager);
      let createdCount = 0;
      let updatedCount = 0;
      const items: AdminBankItemDto[] = [];

      for (const item of validated) {
        const existing =
          await this.subscriptionRepository.findSupportedBankByBin(
            manager,
            item.bankBin,
            { includeDeleted: true },
          );

        if (!existing) {
          const displayOrder = item.displayOrder ?? 100;
          const afterSnapshot = {
            ...this.buildAdminBankStateSnapshot({
              bankBin: item.bankBin,
              bankCode: item.bankCode,
              bankName: item.bankName,
              shortName: item.shortName,
              logoUrl: item.logoUrl,
              provider: item.provider,
              providerSupported: item.providerSupported,
              verifiedAt: item.verifiedAtDate
                ? item.verifiedAtDate.toISOString()
                : null,
              verifiedBy: item.verifiedBy,
              source: item.source,
              enabled: item.enabled,
              displayOrder,
              note: item.note,
              existingMandatePolicy: item.existingMandatePolicy,
              version: 1,
            }),
            supportsWithdrawal: item.supportsWithdrawal,
            supportsAutoRenew: item.supportsAutoRenew,
          };

          const createdRow =
            await this.subscriptionRepository.insertAdminSupportedBank(
              manager,
              {
                bankBin: item.bankBin,
                bankCode: item.bankCode,
                bankName: item.bankName,
                shortName: item.shortName,
                logoUrl: item.logoUrl,
                provider: item.provider,
                providerSupported: item.providerSupported,
                verifiedAt: item.verifiedAtDate,
                source: item.source,
                enabled: item.enabled,
                supportsWithdrawal: item.supportsWithdrawal,
                supportsAutoRenew: item.supportsAutoRenew,
                displayOrder,
                note: item.note,
                existingMandatePolicy: item.existingMandatePolicy,
                auditMetadata: {
                  bulkCreatedByAdminId: adminId,
                  ...(item.rawSourceAlias
                    ? { rawSourceAlias: item.rawSourceAlias }
                    : {}),
                },
                auditTrail: [
                  {
                    action: 'BULK_UPSERT',
                    fromVersion: null,
                    toVersion: 1,
                    actorAdminId: adminId,
                    changedAt: now.toISOString(),
                    changedFields: [
                      'bankBin',
                      'bankCode',
                      'bankName',
                      'enabled',
                      'supportsWithdrawal',
                      'supportsAutoRenew',
                    ],
                    note: item.note,
                    before: null,
                    after: afterSnapshot,
                    existingMandateImpact: null,
                  },
                ],
                verifiedBy: item.verifiedBy,
                createdBy: actorRef,
                updatedBy: actorRef,
                now,
              },
            );

          await this.subscriptionRepository.insertBillingAuditLog(manager, {
            actorType: 'ADMIN',
            actorId: String(adminId),
            action: 'SUPPORTED_BANK_BULK_CREATED',
            entityType: 'SUPPORTED_BANK',
            entityId: String(createdRow.id),
            beforeData: null,
            afterData: afterSnapshot,
            metadata: {
              bankBin: item.bankBin,
              enabled: item.enabled,
              supportsWithdrawal: item.supportsWithdrawal,
              supportsAutoRenew: item.supportsAutoRenew,
            },
            now,
          });

          createdCount += 1;
          items.push(
            this.mapSupportedBankRowToUnifiedAdminBankDto(
              createdRow,
              activeMandatesByBin,
            ),
          );
          continue;
        }

        const currentItem = this.mapSupportedBankRowToUnifiedAdminBankDto(
          existing,
          activeMandatesByBin,
        );
        const currentVersion = currentItem.version;
        const nextVersion = currentVersion + 1;
        const displayOrder = item.displayOrder ?? currentItem.displayOrder;
        const afterSnapshot = {
          ...this.buildAdminBankStateSnapshot({
            bankBin: item.bankBin,
            bankCode: item.bankCode,
            bankName: item.bankName,
            shortName: item.shortName ?? currentItem.shortName,
            logoUrl: item.logoUrl ?? currentItem.logoUrl,
            provider: item.provider,
            providerSupported: item.providerSupported,
            verifiedAt: item.verifiedAtDate
              ? item.verifiedAtDate.toISOString()
              : currentItem.verifiedAt,
            verifiedBy: item.verifiedBy ?? currentItem.verifiedBy,
            source: item.source,
            enabled: item.enabled,
            displayOrder,
            note: item.note ?? currentItem.note,
            existingMandatePolicy: item.existingMandatePolicy,
            version: nextVersion,
          }),
          supportsWithdrawal: item.supportsWithdrawal,
          supportsAutoRenew: item.supportsAutoRenew,
          deletedAt: null,
        };

        const updatedRow =
          await this.subscriptionRepository.updateAdminSupportedBankWithVersion(
            manager,
            {
              id: currentItem.id,
              expectedVersion: currentVersion,
              bankCode: item.bankCode,
              bankName: item.bankName,
              shortName: item.shortName ?? currentItem.shortName,
              logoUrl: item.logoUrl ?? currentItem.logoUrl,
              provider: item.provider,
              providerSupported: item.providerSupported,
              verifiedAt:
                item.verifiedAtDate ??
                (existing.verified_at ? new Date(existing.verified_at) : null),
              source: item.source,
              enabled: item.enabled,
              supportsWithdrawal: item.supportsWithdrawal,
              supportsAutoRenew: item.supportsAutoRenew,
              deletedAt: null,
              displayOrder,
              note: item.note ?? currentItem.note,
              existingMandatePolicy: item.existingMandatePolicy,
              auditMetadata: {
                ...currentItem.auditMetadata,
                bulkUpdatedByAdminId: adminId,
                ...(item.rawSourceAlias
                  ? { rawSourceAlias: item.rawSourceAlias }
                  : {}),
              },
              auditTrail: [
                ...currentItem.auditTrail,
                {
                  action: 'BULK_UPSERT',
                  fromVersion: currentVersion,
                  toVersion: nextVersion,
                  actorAdminId: adminId,
                  changedAt: now.toISOString(),
                  changedFields: [
                    'bankCode',
                    'bankName',
                    'enabled',
                    'supportsWithdrawal',
                    'supportsAutoRenew',
                  ],
                  note: item.note ?? currentItem.note,
                  before: null,
                  after: afterSnapshot,
                  existingMandateImpact: null,
                },
              ],
              verifiedBy: item.verifiedBy ?? currentItem.verifiedBy,
              updatedBy: actorRef,
              now,
            },
          );

        if (!updatedRow) {
          throw new ConflictException({
            statusCode: 409,
            errorCode: 'SUPPORTED_BANK_VERSION_CONFLICT',
            bankId: currentItem.id,
            expectedVersion: currentVersion,
            message:
              'Xung đột phiên bản khi cập nhật hàng loạt cấu hình ngân hàng.',
          });
        }

        await this.subscriptionRepository.insertBillingAuditLog(manager, {
          actorType: 'ADMIN',
          actorId: String(adminId),
          action: 'SUPPORTED_BANK_BULK_UPDATED',
          entityType: 'SUPPORTED_BANK',
          entityId: String(currentItem.id),
          beforeData: null,
          afterData: afterSnapshot,
          metadata: {
            bankBin: item.bankBin,
            enabled: item.enabled,
            supportsWithdrawal: item.supportsWithdrawal,
            supportsAutoRenew: item.supportsAutoRenew,
          },
          now,
        });

        updatedCount += 1;
        items.push(
          this.mapSupportedBankRowToUnifiedAdminBankDto(
            updatedRow,
            activeMandatesByBin,
          ),
        );
      }

      return {
        totalProcessed: items.length,
        createdCount,
        updatedCount,
        items,
      };
    });
  }

  async deleteAdminBank(
    adminId: number,
    idParam: string,
  ): Promise<AdminDeleteBankResponseDto> {
    this.assertValidPositiveUserId(adminId);

    const trimmedId = String(idParam ?? '').trim();
    if (!/^[1-9][0-9]*$/.test(trimmedId)) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'INVALID_SUPPORTED_BANK_ID',
        message: 'id ngân hàng bắt buộc là số nguyên dương hợp lệ.',
      });
    }
    const bankId = Number(trimmedId);

    return this.dataSource.transaction(async (manager) => {
      const existing = await this.subscriptionRepository.findSupportedBankById(
        manager,
        bankId,
      );
      if (!existing) {
        throw new NotFoundException({
          statusCode: 404,
          errorCode: 'SUPPORTED_BANK_NOT_FOUND',
          bankId,
          message: `Không tìm thấy ngân hàng hỗ trợ với id=${bankId}.`,
        });
      }

      const now = new Date();
      const bankBin = String(existing.bank_bin);
      const bankCode = existing.bank_code.trim().toUpperCase();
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

      const activeMandatesByBin =
        await this.buildActiveMandatesByBinMap(manager);
      const currentItem = this.mapSupportedBankRowToUnifiedAdminBankDto(
        existing,
        activeMandatesByBin,
      );

      if (hasReferences) {
        const currentVersion = currentItem.version;
        const nextVersion = currentVersion + 1;
        const afterSnapshot = {
          bankBin,
          bankCode,
          enabled: false,
          supportsWithdrawal: currentItem.supportsWithdrawal,
          supportsAutoRenew: currentItem.supportsAutoRenew,
          deletedAt: now.toISOString(),
          version: nextVersion,
        };
        const softDeleted =
          await this.subscriptionRepository.updateAdminSupportedBankWithVersion(
            manager,
            {
              id: bankId,
              expectedVersion: currentVersion,
              bankCode: currentItem.bankCode,
              bankName: currentItem.bankName,
              shortName: currentItem.shortName,
              logoUrl: currentItem.logoUrl,
              provider: currentItem.provider,
              providerSupported: currentItem.providerSupported,
              verifiedAt: existing.verified_at
                ? new Date(existing.verified_at)
                : null,
              source: currentItem.source,
              enabled: false,
              supportsWithdrawal: currentItem.supportsWithdrawal,
              supportsAutoRenew: currentItem.supportsAutoRenew,
              deletedAt: now,
              displayOrder: currentItem.displayOrder,
              note: currentItem.note,
              existingMandatePolicy: currentItem.existingMandatePolicy,
              auditMetadata: {
                ...currentItem.auditMetadata,
                softDeletedByAdminId: adminId,
                softDeletedAt: now.toISOString(),
                referencesAtDelete: refs,
              },
              auditTrail: [
                ...currentItem.auditTrail,
                {
                  action: 'SOFT_DELETE',
                  fromVersion: currentVersion,
                  toVersion: nextVersion,
                  actorAdminId: adminId,
                  changedAt: now.toISOString(),
                  changedFields: ['enabled', 'deletedAt'],
                  note: 'Soft-delete do có dữ liệu đối soát/mandate/rút tiền liên kết',
                  before: null,
                  after: afterSnapshot,
                  existingMandateImpact: null,
                },
              ],
              verifiedBy: currentItem.verifiedBy,
              updatedBy: `admin:${adminId}`,
              now,
            },
          );

        if (!softDeleted) {
          throw new ConflictException({
            statusCode: 409,
            errorCode: 'SUPPORTED_BANK_VERSION_CONFLICT',
            bankId,
            message: 'Xung đột phiên bản khi xoá mềm ngân hàng hỗ trợ.',
          });
        }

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
          afterData: afterSnapshot,
          metadata: { ...refs },
          now,
        });

        return {
          id: bankId,
          bankBin,
          bankCode,
          deletionMode: 'SOFT_DELETED',
          linkedMandateCount: refs.linkedMandateCount,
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
        linkedMandateCount: 0,
        linkedUserBankAccountCount: 0,
        linkedWithdrawalCount: 0,
        deletedAt: null,
      };
    });
  }
}
