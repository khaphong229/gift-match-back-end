import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { computeNextSubscriptionCycleEnd } from '../../common/utils/date.util';
import {
  CheckoutPaymentMethod,
  SupportedPaymentProvider,
} from './payment-provider.adapter';

export const SUBSCRIPTION_TIERS = ['FREE', 'PLUS', 'PRO'] as const;
export type SubscriptionTier = (typeof SUBSCRIPTION_TIERS)[number];

/**
 * Gói trả phí chuẩn hóa duy nhất cho luồng tạo/cập nhật mới của Admin:
 * chỉ có hạng `PRO` với 2 chu kỳ Gói Tháng (`MONTHLY` / 30 ngày) & Gói Năm (`YEARLY` / 365 ngày).
 * (`PLUS` chỉ giữ trong `SUBSCRIPTION_TIERS` để đọc snapshot giao dịch lịch sử.)
 */
export const ADMIN_ALLOWED_PAID_TIERS = ['PRO'] as const;
export type AdminAllowedPaidTier = (typeof ADMIN_ALLOWED_PAID_TIERS)[number];

export const ADMIN_ALLOWED_PAID_CYCLE_DAYS = [30, 365] as const;

export const KNOWN_PLAN_CODES = [
  'FREE',
  'PRO_MONTHLY',
  'PRO_YEARLY',
  'PLUS_MONTHLY',
] as const;
export type KnownPlanCode = (typeof KNOWN_PLAN_CODES)[number];

export interface SubscriptionPlanFeatures {
  maxRecipients: number;
  dailyFreeSpins: number;
  bonusCoins: number;
  [key: string]: unknown;
}

export interface SubscriptionPlanCatalogItem {
  id: number;
  code: string;
  tier: SubscriptionTier;
  name: string;
  description: string | null;
  price: number;
  vatRate?: number;
  currency: 'VND';
  billingCycleDays: number;
  features: SubscriptionPlanFeatures;
  version?: number;
}

/**
 * Tỷ lệ thuế GTGT (VAT) mặc định khi mua mới / thanh toán gói dịch vụ (10% = 0.1).
 * Có thể cấu hình qua biến môi trường `BILLING_SUBSCRIPTION_VAT_RATE` (giá trị trong [0, 1]).
 */
export const DEFAULT_SUBSCRIPTION_VAT_RATE = 0.1;

export interface SubscriptionCheckoutPricingBreakdown {
  originalAmount: number;
  discountAmount: number;
  subtotalAmount: number;
  vatRate: number;
  vatAmount: number;
  finalAmount: number;
}

/**
 * Chuẩn hóa tỷ lệ thuế VAT từ biến môi trường (0..1); mặc định 10% (`0.1`).
 */
export function resolveSubscriptionVatRate(
  rawValue?: string | number | null,
): number {
  if (rawValue === undefined || rawValue === null) {
    return DEFAULT_SUBSCRIPTION_VAT_RATE;
  }
  const normalized =
    typeof rawValue === 'number' ? String(rawValue) : rawValue.trim();
  if (normalized.length === 0) {
    return DEFAULT_SUBSCRIPTION_VAT_RATE;
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    return DEFAULT_SUBSCRIPTION_VAT_RATE;
  }
  return parsed;
}

/**
 * Tính bảng kê giá mua gói gồm giá gốc, giảm giá voucher, tạm tính trước thuế,
 * thuế VAT (mặc định 10% trên giá sau giảm) và tổng tiền cần thanh toán (`finalAmount`).
 */
export function calculateSubscriptionCheckoutPricing(params: {
  originalAmount: number;
  discountAmount?: number;
  vatRate?: number;
}): SubscriptionCheckoutPricingBreakdown {
  const originalAmount = Math.max(0, Math.round(params.originalAmount));
  const discountAmount = Math.min(
    originalAmount,
    Math.max(0, Math.round(params.discountAmount ?? 0)),
  );
  const subtotalAmount = Math.max(0, originalAmount - discountAmount);
  const vatRate =
    typeof params.vatRate === 'number' &&
    Number.isFinite(params.vatRate) &&
    params.vatRate >= 0 &&
    params.vatRate <= 1
      ? params.vatRate
      : DEFAULT_SUBSCRIPTION_VAT_RATE;
  const vatAmount = Math.round(subtotalAmount * vatRate);
  const finalAmount = subtotalAmount + vatAmount;
  return {
    originalAmount,
    discountAmount,
    subtotalAmount,
    vatRate,
    vatAmount,
    finalAmount,
  };
}

/**
 * Trích xuất bảng kê giá & thuế VAT từ `payment_transaction.payment_data`.
 * Với bản ghi lịch sử chưa lưu `vatAmount`/`vatRate`, giữ nguyên `vatRate = 0, vatAmount = 0`
 * để bảo toàn chính xác số liệu quá khứ.
 */
export function extractCheckoutPricingFromPaymentData(params: {
  paymentData: Record<string, unknown>;
  amount: number;
  fallbackOriginalAmount: number;
}): SubscriptionCheckoutPricingBreakdown {
  const { paymentData, amount, fallbackOriginalAmount } = params;
  const normalizedAmount = Math.max(0, Math.round(amount));
  const originalAmount =
    typeof paymentData.originalAmount === 'number' &&
    Number.isFinite(paymentData.originalAmount)
      ? Math.max(0, Math.round(paymentData.originalAmount))
      : Math.max(0, Math.round(fallbackOriginalAmount));
  const hasStoredVatAmount =
    typeof paymentData.vatAmount === 'number' &&
    Number.isFinite(paymentData.vatAmount);
  const vatAmount = hasStoredVatAmount
    ? Math.max(0, Math.round(paymentData.vatAmount as number))
    : 0;
  const vatRate =
    typeof paymentData.vatRate === 'number' &&
    Number.isFinite(paymentData.vatRate) &&
    paymentData.vatRate >= 0 &&
    paymentData.vatRate <= 1
      ? paymentData.vatRate
      : 0;
  const discountAmount =
    typeof paymentData.discountAmount === 'number' &&
    Number.isFinite(paymentData.discountAmount)
      ? Math.max(0, Math.round(paymentData.discountAmount))
      : Math.max(0, originalAmount - Math.max(0, normalizedAmount - vatAmount));
  const subtotalAmount =
    typeof paymentData.subtotalAmount === 'number' &&
    Number.isFinite(paymentData.subtotalAmount)
      ? Math.max(0, Math.round(paymentData.subtotalAmount))
      : Math.max(0, originalAmount - discountAmount);
  return {
    originalAmount,
    discountAmount,
    subtotalAmount,
    vatRate,
    vatAmount,
    finalAmount: normalizedAmount,
  };
}

export interface SubscriptionSnapshotPeriod {
  billingCycleDays: number;
  estimatedStartAt: string;
  estimatedExpiresAt: string;
}

export interface SubscriptionEntitlementSnapshot {
  planId: number;
  planCode: string;
  planName: string;
  tier: SubscriptionTier;
  price: number;
  amount: number;
  currency: 'VND';
  billingCycleDays: number;
  version: number;
  period: SubscriptionSnapshotPeriod;
  maxRecipients: number;
  dailyFreeSpins: number;
  bonusCoins: number;
  features: SubscriptionPlanFeatures;
  capturedAt: string;
}

export interface MaskedPaymentMethodView {
  provider: string;
  type: string;
  bankCode: string | null;
  maskedAccount: string | null;
  accountHolder: string | null;
}

export interface MaskedMandateView {
  mandateIdMasked: string;
  provider: string;
  status: string;
  authorizedAt: string | null;
}

/**
 * Bảng ánh xạ chính tắc giữa mã gói (`subscription_plan.code` trong `billing_db`)
 * và cấp tài khoản (`subscription_tier` tại `SVC-1 user-service`).
 */
export const PLAN_CODE_TO_TIER_MAP: Readonly<Record<string, SubscriptionTier>> =
  Object.freeze({
    FREE: 'FREE',
    PRO_MONTHLY: 'PRO',
    PRO_YEARLY: 'PRO',
    PLUS_MONTHLY: 'PLUS',
  });

/**
 * Hạn mức mặc định theo tier khi JSONB `features` thiếu trường (khớp seed `init-multi-db.sql`).
 */
export const DEFAULT_TIER_FEATURES: Readonly<
  Record<
    SubscriptionTier,
    { maxRecipients: number; dailyFreeSpins: number; bonusCoins: number }
  >
> = Object.freeze({
  FREE: { maxRecipients: 3, dailyFreeSpins: 1, bonusCoins: 0 },
  PLUS: { maxRecipients: 50, dailyFreeSpins: 3, bonusCoins: 200 },
  PRO: { maxRecipients: 100, dailyFreeSpins: 5, bonusCoins: 1000 },
});

export const DEFAULT_FREE_PLAN_CATALOG_ITEM: SubscriptionPlanCatalogItem =
  Object.freeze({
    id: 1,
    code: 'FREE',
    tier: 'FREE',
    name: 'Gói Miễn Phí',
    description: 'Tối đa 3 hồ sơ người nhận quà',
    price: 0,
    currency: 'VND',
    billingCycleDays: 30,
    features: {
      maxRecipients: 3,
      dailyFreeSpins: 1,
      bonusCoins: 0,
    },
  });

/**
 * Đối chiếu mã gói (`FREE`, `PLUS_MONTHLY`, `PRO_YEARLY`) sang cấp `SVC-1` (`FREE`, `PLUS`, `PRO`).
 */
export function mapPlanCodeToTier(
  planCode: string,
  explicitTier?: string | null,
): SubscriptionTier {
  const normalized = planCode.trim().toUpperCase();
  const direct = PLAN_CODE_TO_TIER_MAP[normalized];
  if (direct) {
    return direct;
  }
  if (typeof explicitTier === 'string' && explicitTier.trim().length > 0) {
    const upperTier = explicitTier.trim().toUpperCase();
    if (upperTier === 'FREE' || upperTier === 'PLUS' || upperTier === 'PRO') {
      return upperTier;
    }
  }
  if (normalized === 'FREE' || normalized.startsWith('FREE_')) {
    return 'FREE';
  }
  if (normalized === 'PLUS' || normalized.startsWith('PLUS_')) {
    return 'PLUS';
  }
  if (normalized === 'PRO' || normalized.startsWith('PRO_')) {
    return 'PRO';
  }
  throw new BadRequestException({
    errorCode: 'INVALID_SUBSCRIPTION_PLAN',
    message: `Không xác định được cấp dịch vụ (tier) cho mã gói '${planCode}'.`,
  });
}

/**
 * Chuyển chuỗi `snake_case` sang `camelCase` (ví dụ: `max_recipients` -> `maxRecipients`).
 */
export function snakeToCamelCase(key: string): string {
  return key.replace(/_+([a-zA-Z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

function toNonNegativeInt(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num < 0) {
    return fallback;
  }
  return Math.trunc(num);
}

/**
 * Chuẩn hoá JSONB `features` từ DB (`snake_case`) sang `camelCase` cho API response & snapshot.
 * Hỗ trợ đệ quy cho object lồng nhau và bảo toàn mọi khoá mở rộng trong JSONB.
 */
export function mapJsonKeysToCamelCase(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => mapJsonKeysToCamelCase(item));
  }
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [rawKey, rawVal] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const camelKey = snakeToCamelCase(rawKey);
      out[camelKey] = mapJsonKeysToCamelCase(rawVal);
    }
    return out;
  }
  return value;
}

export function mapPlanFeaturesToCamelCase(
  rawFeatures: Record<string, unknown> | null | undefined,
  tier: SubscriptionTier = 'FREE',
): SubscriptionPlanFeatures {
  const defaults = DEFAULT_TIER_FEATURES[tier];
  const converted =
    typeof rawFeatures === 'object' && rawFeatures !== null
      ? (mapJsonKeysToCamelCase(rawFeatures) as Record<string, unknown>)
      : {};

  const maxRecipients = toNonNegativeInt(
    converted.maxRecipients,
    defaults.maxRecipients,
  );
  const dailyFreeSpins = toNonNegativeInt(
    converted.dailyFreeSpins,
    defaults.dailyFreeSpins,
  );
  const bonusCoins = toNonNegativeInt(
    converted.bonusCoins,
    defaults.bonusCoins,
  );

  return {
    ...converted,
    maxRecipients,
    dailyFreeSpins,
    bonusCoins,
  };
}

/**
 * Chuyển đổi object quyền lợi chuẩn (`SubscriptionPlanFeatures`) về định dạng JSONB `snake_case`
 * nhất quán với DDL `subscription_plan.features` (`max_recipients`, `daily_free_spins`, `bonus_coins`),
 * đồng thời giữ lại mọi khoá mở rộng khác.
 */
export function mapPlanFeaturesToSnakeCaseDb(
  features: SubscriptionPlanFeatures,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(features)) {
    if (
      key === 'maxRecipients' ||
      key === 'max_recipients' ||
      key === 'dailyFreeSpins' ||
      key === 'daily_free_spins' ||
      key === 'bonusCoins' ||
      key === 'bonus_coins'
    ) {
      continue;
    }
    out[key] = val;
  }
  out.max_recipients = features.maxRecipients;
  out.daily_free_spins = features.dailyFreeSpins;
  out.bonus_coins = features.bonusCoins;
  return out;
}

/**
 * Đóng gói snapshot quyền lợi (entitlement snapshot) tại thời điểm mua/kích hoạt gói
 * để lưu vào `payment_transaction.plan_snapshot` hoặc trả ra ở `GET /api/v1/subscriptions/me`.
 */
export function buildPlanEntitlementSnapshot(
  plan: SubscriptionPlanCatalogItem,
  capturedAt: Date = new Date(),
  planVersion?: number,
): SubscriptionEntitlementSnapshot {
  const version = Math.max(1, Math.trunc(planVersion ?? plan.version ?? 1));
  const estimatedStartAt = capturedAt.toISOString();
  const estimatedExpiresAt = computeNextSubscriptionCycleEnd(
    capturedAt,
    plan.billingCycleDays,
  ).nextDate.toISOString();

  return {
    planId: plan.id,
    planCode: plan.code,
    planName: plan.name,
    tier: plan.tier,
    price: plan.price,
    amount: plan.price,
    currency: 'VND',
    billingCycleDays: plan.billingCycleDays,
    version,
    period: {
      billingCycleDays: plan.billingCycleDays,
      estimatedStartAt,
      estimatedExpiresAt,
    },
    maxRecipients: plan.features.maxRecipients,
    dailyFreeSpins: plan.features.dailyFreeSpins,
    bonusCoins: plan.features.bonusCoins,
    features: { ...plan.features },
    capturedAt: estimatedStartAt,
  };
}

/**
 * Tính SHA-256 fingerprint (64 ký tự hex viết thường) cho yêu cầu checkout
 * để phát hiện tái sử dụng cùng Idempotency-Key với tham số khác.
 */
export function computeCheckoutFingerprint(params: {
  userId: number;
  planCode: string;
  paymentMethod: CheckoutPaymentMethod;
  provider: SupportedPaymentProvider;
  returnUrl: string | null;
  cancelUrl: string | null;
  voucherCode?: string | null;
  isRenewal?: boolean;
}): string {
  const normalizedVoucherCode =
    typeof params.voucherCode === 'string' &&
    params.voucherCode.trim().length > 0
      ? params.voucherCode.trim().toUpperCase()
      : null;

  const canonical = JSON.stringify({
    userId: params.userId,
    planCode: params.planCode.trim().toUpperCase(),
    paymentMethod: params.paymentMethod,
    provider: params.provider,
    returnUrl: params.returnUrl ?? null,
    cancelUrl: params.cancelUrl ?? null,
    ...(params.isRenewal ? { isRenewal: true } : {}),
    ...(normalizedVoucherCode ? { voucherCode: normalizedVoucherCode } : {}),
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Che (mask) số tài khoản / số thẻ / mã uỷ nhiệm thanh toán (mandate):
 * chỉ giữ tối đa 4 ký tự cuối, phần đầu thay bằng `*`, tuyệt đối không lộ chuỗi gốc.
 */
export function maskSensitiveIdentifier(
  raw: string | null | undefined,
): string | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length <= 4) {
    return '****';
  }
  const visibleSuffix = trimmed.slice(-4);
  const maskedPrefix = '*'.repeat(
    Math.min(Math.max(trimmed.length - 4, 4), 12),
  );
  return `${maskedPrefix}${visibleSuffix}`;
}

function readStringField(
  obj: Record<string, unknown> | null | undefined,
  keys: string[],
): string | null {
  if (!obj) {
    return null;
  }
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

/**
 * Trích xuất thông tin phương thức thanh toán đã che (masked) từ `preferred_provider` và `renewal_metadata`.
 * Không bao giờ trả raw token/secret/số tài khoản đầy đủ.
 */
export function extractMaskedPaymentMethod(
  preferredProvider: string | null | undefined,
  renewalMetadata: Record<string, unknown> | null | undefined,
): MaskedPaymentMethodView | null {
  const provider =
    readStringField(renewalMetadata, ['provider', 'preferredProvider']) ??
    (preferredProvider?.trim() || null);
  if (!provider) {
    return null;
  }

  const rawPaymentMethod =
    typeof renewalMetadata?.paymentMethod === 'object' &&
    renewalMetadata.paymentMethod !== null
      ? (renewalMetadata.paymentMethod as Record<string, unknown>)
      : renewalMetadata;

  const rawAccount = readStringField(rawPaymentMethod, [
    'accountNumber',
    'account_number',
    'cardNumber',
    'card_number',
    'maskedAccount',
    'masked_account',
    'phoneNumber',
    'phone_number',
  ]);
  const bankCode = readStringField(rawPaymentMethod, [
    'bankCode',
    'bank_code',
    'bankName',
    'bank_name',
  ]);
  const accountHolder = readStringField(rawPaymentMethod, [
    'accountHolder',
    'account_holder',
    'holderName',
    'holder_name',
  ]);
  const methodType =
    readStringField(rawPaymentMethod, ['type', 'methodType', 'method_type']) ??
    'BANK_TRANSFER_QR';

  return {
    provider,
    type: methodType,
    bankCode,
    maskedAccount: maskSensitiveIdentifier(rawAccount),
    accountHolder,
  };
}

/**
 * Trích xuất thông tin uỷ nhiệm thu / авто-debit mandate đã che (masked) từ `renewal_metadata`.
 * Loại bỏ hoàn toàn `mandateToken` / `secret` nguyên bản.
 */
export function extractMaskedMandate(
  preferredProvider: string | null | undefined,
  renewalMetadata: Record<string, unknown> | null | undefined,
): MaskedMandateView | null {
  if (!renewalMetadata) {
    return null;
  }
  const rawMandate =
    typeof renewalMetadata.mandate === 'object' &&
    renewalMetadata.mandate !== null
      ? (renewalMetadata.mandate as Record<string, unknown>)
      : renewalMetadata;

  const rawMandateId = readStringField(rawMandate, [
    'mandateId',
    'mandate_id',
    'mandateRef',
    'mandate_ref',
    'mandateToken',
    'mandate_token',
  ]);
  if (!rawMandateId) {
    return null;
  }

  const provider =
    readStringField(rawMandate, ['provider']) ??
    preferredProvider?.trim() ??
    'TINGEE';
  const status =
    readStringField(rawMandate, [
      'status',
      'mandateStatus',
      'mandate_status',
    ]) ?? 'ACTIVE';
  const authorizedAt = readStringField(rawMandate, [
    'authorizedAt',
    'authorized_at',
    'createdAt',
    'created_at',
  ]);

  return {
    mandateIdMasked: maskSensitiveIdentifier(rawMandateId) ?? '****',
    provider,
    status,
    authorizedAt,
  };
}
