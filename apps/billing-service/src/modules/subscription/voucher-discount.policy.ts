import { createHmac } from 'node:crypto';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  decryptMandateSecret,
  isEncryptedMandateSecret,
} from '../../common/utils/mandate-crypto.util';

export type CheckoutVoucherDiscountType = 'PERCENT' | 'FIXED_VND';

export interface CheckoutAppliedVoucherSnapshot {
  userVoucherId: string;
  voucherId: string;
  voucherCodeId: string;
  code: string;
  maskedCode: string;
  title: string;
  discountType: CheckoutVoucherDiscountType;
  discountValue: number;
  maxDiscountVnd: number | null;
  minOrderVnd: number | null;
  originalAmount: number;
  discountAmount: number;
  subtotalAmount?: number;
  vatRate?: number;
  vatAmount?: number;
  finalAmount: number;
  validUntil: string;
}

export interface VoucherDiscountCalculationResult {
  discountType: CheckoutVoucherDiscountType;
  discountValue: number;
  maxDiscountVnd: number | null;
  minOrderVnd: number | null;
  discountAmount: number;
  finalAmount: number;
}

const VALID_CHECKOUT_VOUCHER_CODE_PATTERN = /^[A-Z0-9_-]{2,64}$/;

const WEAK_KEY_PLACEHOLDERS = new Set([
  'secret',
  'changeme',
  'change_me',
  'placeholder',
  'default',
  'secret_jwt_giftmatch_mvp',
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOptionalFiniteNumber(
  record: Record<string, unknown>,
  key: string,
): number | null {
  const raw = record[key];
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const raw = record[key];
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Chuẩn hóa và kiểm tra định dạng mã giảm giá từ input của client (`couponCode` / `voucherCode`).
 * Trả về `null` nếu không truyền hoặc chuỗi rỗng.
 */
export function normalizeOptionalCheckoutVoucherCode(params: {
  couponCode?: string;
  voucherCode?: string;
}): string | null {
  const rawCoupon =
    typeof params.couponCode === 'string'
      ? params.couponCode.trim().toUpperCase()
      : '';
  const rawVoucher =
    typeof params.voucherCode === 'string'
      ? params.voucherCode.trim().toUpperCase()
      : '';

  if (
    rawCoupon.length > 0 &&
    rawVoucher.length > 0 &&
    rawCoupon !== rawVoucher
  ) {
    throw new BadRequestException({
      errorCode: 'CONFLICTING_VOUCHER_CODE',
      message: 'couponCode và voucherCode không khớp nhau.',
    });
  }

  const resolved = rawVoucher || rawCoupon;
  if (resolved.length === 0) {
    return null;
  }

  if (!VALID_CHECKOUT_VOUCHER_CODE_PATTERN.test(resolved)) {
    throw new BadRequestException({
      errorCode: 'INVALID_VOUCHER_CODE_FORMAT',
      message:
        'Mã giảm giá chỉ được chứa chữ cái, chữ số, dấu gạch ngang hoặc gạch dưới (2..64 ký tự).',
    });
  }

  return resolved;
}

/**
 * Giải quyết khóa mã hóa/HMAC của voucher nhất quán 100% với `WalletService.resolveVoucherCodeEncryptionKey`.
 */
export function resolveCheckoutVoucherEncryptionKey(
  isProduction: boolean,
): string {
  const primaryKey = (
    process.env.BILLING_VOUCHER_ENCRYPTION_KEY ??
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY ??
    process.env.BILLING_MANDATE_ENCRYPTION_KEY ??
    ''
  ).trim();

  if (
    primaryKey.length >= 32 &&
    !WEAK_KEY_PLACEHOLDERS.has(primaryKey.toLowerCase())
  ) {
    return primaryKey;
  }

  if (process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY_DISABLED === 'true') {
    throw new ServiceUnavailableException({
      errorCode: 'BANK_ENCRYPTION_KEY_NOT_CONFIGURED',
      message:
        'Khóa mã hóa voucher đang bị thiếu hoặc tắt; tạm ngưng kiểm tra mã giảm giá.',
    });
  }

  const fallbackBankKey = (
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY ??
    process.env.BILLING_MANDATE_ENCRYPTION_KEY ??
    ''
  ).trim();

  if (fallbackBankKey.length > 0) {
    if (
      fallbackBankKey.length < 32 ||
      WEAK_KEY_PLACEHOLDERS.has(fallbackBankKey.toLowerCase())
    ) {
      throw new ServiceUnavailableException({
        errorCode: 'BANK_ENCRYPTION_KEY_WEAK_OR_INVALID',
        message:
          'Khóa mã hóa voucher không đạt chuẩn bảo mật tối thiểu 32 ký tự.',
      });
    }
    return fallbackBankKey;
  }

  if (
    isProduction ||
    process.env.BILLING_REQUIRE_BANK_ENCRYPTION_KEY === 'true'
  ) {
    throw new ServiceUnavailableException({
      errorCode: 'BANK_ENCRYPTION_KEY_NOT_CONFIGURED',
      message:
        'Thiếu biến môi trường khóa mã hóa voucher trên môi trường Production.',
    });
  }

  return 'local-dev-only-bank-account-aes256gcm-key-do-not-use-in-prod-32b';
}

/**
 * Tính HMAC-SHA256 fingerprint của mã voucher nhất quán 100% với `WalletService.computeVoucherCodeFingerprint`.
 */
export function computeVoucherCodeHmacFingerprint(
  normalizedCode: string,
  encryptionKey: string,
): string {
  return createHmac('sha256', `billing-voucher-code-hmac:v1:${encryptionKey}`)
    .update(normalizedCode, 'utf8')
    .digest('hex');
}

/**
 * Trích xuất `singleCodeFingerprint` từ `voucher.conditions.__voucherCodePolicy`.
 */
export function extractSingleCodeFingerprint(
  rawConditions: unknown,
): string | null {
  if (!isPlainRecord(rawConditions)) {
    return null;
  }
  const rawPolicy = rawConditions.__voucherCodePolicy;
  if (!isPlainRecord(rawPolicy)) {
    return null;
  }
  const modeRaw = String(rawPolicy.codeMode ?? '')
    .trim()
    .toUpperCase();
  if (modeRaw !== 'SINGLE_CODE') {
    return null;
  }
  return readOptionalString(rawPolicy, 'singleCodeFingerprint');
}

/**
 * Kiểm tra an toàn xem một dòng `voucher_code` + `voucher` có khớp với mã plaintext người dùng nhập không.
 */
export function matchesOwnedVoucherCode(params: {
  normalizedCode: string;
  expectedFingerprint: string;
  encryptionKey: string;
  codeFingerprint: string;
  codeEncrypted: string;
  voucherConditions: unknown;
}): boolean {
  if (params.codeFingerprint === params.expectedFingerprint) {
    return true;
  }

  const singleCodeFp = extractSingleCodeFingerprint(params.voucherConditions);
  if (singleCodeFp !== null && singleCodeFp === params.expectedFingerprint) {
    return true;
  }

  if (
    typeof params.codeEncrypted === 'string' &&
    isEncryptedMandateSecret(params.codeEncrypted)
  ) {
    try {
      const plain = decryptMandateSecret(
        params.codeEncrypted,
        params.encryptionKey,
      )
        .trim()
        .toUpperCase();
      return plain === params.normalizedCode;
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Tính mức giảm giá (VND) và tổng thanh toán sau giảm từ `committed_benefit` & `committed_conditions` bất biến của voucher.
 */
export function calculateVoucherDiscountForPlan(params: {
  originalAmount: number;
  sourceType: string;
  committedBenefit: unknown;
  committedConditions: unknown;
}): VoucherDiscountCalculationResult {
  const originalAmount = Math.max(0, Math.round(params.originalAmount));
  const normalizedSource = params.sourceType.trim().toUpperCase();
  if (normalizedSource === 'THIRD_PARTY') {
    throw new BadRequestException({
      errorCode: 'VOUCHER_NOT_APPLICABLE_FOR_SUBSCRIPTION',
      message:
        'Voucher đối tác bên thứ ba không áp dụng cho thanh toán gói Premium GiftMatch.',
    });
  }

  const benefit = isPlainRecord(params.committedBenefit)
    ? params.committedBenefit
    : {};
  const conditions = isPlainRecord(params.committedConditions)
    ? params.committedConditions
    : {};

  const minOrderRaw =
    readOptionalFiniteNumber(conditions, 'minOrderVnd') ??
    readOptionalFiniteNumber(benefit, 'minOrderVnd');
  const minOrderVnd =
    minOrderRaw !== null && minOrderRaw > 0 ? Math.round(minOrderRaw) : null;

  if (minOrderVnd !== null && originalAmount < minOrderVnd) {
    throw new BadRequestException({
      errorCode: 'VOUCHER_MIN_ORDER_NOT_MET',
      message: `Đơn hàng cần tối thiểu ${minOrderVnd.toLocaleString('vi-VN')}đ để áp dụng mã giảm giá này.`,
      minOrderVnd,
      originalAmount,
    });
  }

  const rawDiscountType = (
    readOptionalString(benefit, 'discountType') ?? ''
  ).toUpperCase();

  if (rawDiscountType === 'GIFT_ITEM') {
    throw new BadRequestException({
      errorCode: 'VOUCHER_NOT_APPLICABLE_FOR_SUBSCRIPTION',
      message:
        'Voucher quà tặng hiện vật không áp dụng giảm giá trực tiếp cho gói Premium.',
    });
  }

  if (rawDiscountType === 'PERCENT') {
    const percentVal =
      readOptionalFiniteNumber(benefit, 'discountValue') ??
      readOptionalFiniteNumber(benefit, 'discountPercent');
    if (percentVal === null || percentVal <= 0 || percentVal > 100) {
      throw new BadRequestException({
        errorCode: 'VOUCHER_NOT_APPLICABLE_FOR_SUBSCRIPTION',
        message: 'Cấu hình tỷ lệ giảm giá của voucher không hợp lệ.',
      });
    }

    const maxDiscountRaw = readOptionalFiniteNumber(benefit, 'maxDiscountVnd');
    const maxDiscountVnd =
      maxDiscountRaw !== null && maxDiscountRaw > 0
        ? Math.round(maxDiscountRaw)
        : null;

    let discountAmount = Math.round((originalAmount * percentVal) / 100);
    if (maxDiscountVnd !== null) {
      discountAmount = Math.min(discountAmount, maxDiscountVnd);
    }
    discountAmount = Math.max(0, Math.min(originalAmount, discountAmount));

    if (discountAmount <= 0) {
      throw new BadRequestException({
        errorCode: 'VOUCHER_NOT_APPLICABLE_FOR_SUBSCRIPTION',
        message: 'Mã giảm giá không tạo ra mức giảm hợp lệ cho gói này.',
      });
    }

    return {
      discountType: 'PERCENT',
      discountValue: percentVal,
      maxDiscountVnd,
      minOrderVnd,
      discountAmount,
      finalAmount: Math.max(0, originalAmount - discountAmount),
    };
  }

  if (rawDiscountType === 'FIXED_VND') {
    const fixedVal =
      readOptionalFiniteNumber(benefit, 'discountValueVnd') ??
      readOptionalFiniteNumber(benefit, 'discountValue');
    if (fixedVal === null || fixedVal <= 0) {
      throw new BadRequestException({
        errorCode: 'VOUCHER_NOT_APPLICABLE_FOR_SUBSCRIPTION',
        message: 'Cấu hình số tiền giảm giá của voucher không hợp lệ.',
      });
    }

    const roundedFixed = Math.round(fixedVal);
    const discountAmount = Math.max(0, Math.min(originalAmount, roundedFixed));
    if (discountAmount <= 0) {
      throw new BadRequestException({
        errorCode: 'VOUCHER_NOT_APPLICABLE_FOR_SUBSCRIPTION',
        message: 'Mã giảm giá không tạo ra mức giảm hợp lệ cho gói này.',
      });
    }

    return {
      discountType: 'FIXED_VND',
      discountValue: roundedFixed,
      maxDiscountVnd: null,
      minOrderVnd,
      discountAmount,
      finalAmount: Math.max(0, originalAmount - discountAmount),
    };
  }

  throw new BadRequestException({
    errorCode: 'VOUCHER_NOT_APPLICABLE_FOR_SUBSCRIPTION',
    message:
      'Voucher này không hỗ trợ giảm giá trực tiếp cho gói Premium GiftMatch.',
  });
}

/**
 * Đọc lại snapshot voucher đã áp dụng từ `payment_transaction.payment_data` (nếu có).
 */
export function extractAppliedVoucherFromPaymentData(
  paymentData: Record<string, unknown>,
): CheckoutAppliedVoucherSnapshot | null {
  const raw = paymentData.appliedVoucher;
  if (!isPlainRecord(raw)) {
    return null;
  }

  const userVoucherId = readOptionalString(raw, 'userVoucherId');
  const voucherId = readOptionalString(raw, 'voucherId');
  const voucherCodeId = readOptionalString(raw, 'voucherCodeId');
  const code = readOptionalString(raw, 'code');
  const maskedCode = readOptionalString(raw, 'maskedCode');
  const title = readOptionalString(raw, 'title');
  const discountTypeRaw = readOptionalString(raw, 'discountType');
  const discountValue = readOptionalFiniteNumber(raw, 'discountValue');
  const originalAmount = readOptionalFiniteNumber(raw, 'originalAmount');
  const discountAmount = readOptionalFiniteNumber(raw, 'discountAmount');
  const finalAmount = readOptionalFiniteNumber(raw, 'finalAmount');
  const validUntil = readOptionalString(raw, 'validUntil');

  if (
    !userVoucherId ||
    !voucherId ||
    !voucherCodeId ||
    !code ||
    !maskedCode ||
    !title ||
    (discountTypeRaw !== 'PERCENT' && discountTypeRaw !== 'FIXED_VND') ||
    discountValue === null ||
    originalAmount === null ||
    discountAmount === null ||
    finalAmount === null ||
    !validUntil
  ) {
    return null;
  }

  const maxDiscountRaw = readOptionalFiniteNumber(raw, 'maxDiscountVnd');
  const minOrderRaw = readOptionalFiniteNumber(raw, 'minOrderVnd');
  const subtotalRaw = readOptionalFiniteNumber(raw, 'subtotalAmount');
  const vatRateRaw = readOptionalFiniteNumber(raw, 'vatRate');
  const vatAmountRaw = readOptionalFiniteNumber(raw, 'vatAmount');

  return {
    userVoucherId,
    voucherId,
    voucherCodeId,
    code,
    maskedCode,
    title,
    discountType: discountTypeRaw,
    discountValue,
    maxDiscountVnd: maxDiscountRaw !== null ? Math.round(maxDiscountRaw) : null,
    minOrderVnd: minOrderRaw !== null ? Math.round(minOrderRaw) : null,
    originalAmount: Math.round(originalAmount),
    discountAmount: Math.round(discountAmount),
    ...(subtotalRaw !== null
      ? { subtotalAmount: Math.max(0, Math.round(subtotalRaw)) }
      : {}),
    ...(vatRateRaw !== null && vatRateRaw >= 0 && vatRateRaw <= 1
      ? { vatRate: vatRateRaw }
      : {}),
    ...(vatAmountRaw !== null
      ? { vatAmount: Math.max(0, Math.round(vatAmountRaw)) }
      : {}),
    finalAmount: Math.round(finalAmount),
    validUntil,
  };
}
