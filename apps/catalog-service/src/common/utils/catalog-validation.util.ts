import { UnprocessableEntityException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

export const PG_INT4_MAX = 2147483647;
export const CATALOG_MAX_PRICE_VND = 999_999_999_999;
export const CATALOG_MAX_LIST_LIMIT = 100;
export const CATALOG_ADMIN_MAX_LIST_LIMIT = 2000;
export const CATALOG_MAX_CSV_BYTES = 512_000;

export function trimIfString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export function emptyToUndefined({ value }: { value: unknown }): unknown {
  return value === '' || value === null ? undefined : value;
}

export function toOptionalNumber({ value }: { value: unknown }): unknown {
  if (value === '' || value === null || value === undefined) {
    return undefined;
  }
  if (typeof value === 'boolean') {
    return Number.NaN;
  }
  return Number(value);
}

export function toNullableNumber({ value }: { value: unknown }): unknown {
  if (value === null) {
    return null;
  }
  if (value === undefined) {
    return undefined;
  }
  if (
    typeof value === 'boolean' ||
    (typeof value === 'string' && value.trim() === '')
  ) {
    return Number.NaN;
  }
  return Number(value);
}

export function sanitizeStrictIntArray({ value }: { value: unknown }): unknown {
  if (!Array.isArray(value)) {
    return value;
  }
  return value.map((item) => {
    if (
      typeof item === 'boolean' ||
      item === null ||
      (typeof item === 'string' && item.trim() === '')
    ) {
      return Number.NaN;
    }
    return Number(item);
  });
}

export function isValidPgInt4Id(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= PG_INT4_MAX
  );
}

export function parseProductPriceOrThrow(
  rawPrice: number | string,
  errorMessage: string,
): number {
  const numericPrice = Number(rawPrice);
  if (
    !Number.isInteger(numericPrice) ||
    numericPrice <= 0 ||
    numericPrice > CATALOG_MAX_PRICE_VND
  ) {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_PRODUCT_PRICE',
      message: errorMessage,
    });
  }
  return numericPrice;
}

export function assertHttpsUrl(
  url: string | undefined | null,
  fieldLabel: string,
): string {
  const trimmed = url?.trim() ?? '';
  if (!trimmed.startsWith('https://')) {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_PRODUCT_URL',
      message: `${fieldLabel} phải sử dụng giao thức https:// hợp lệ.`,
    });
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname) {
      throw new Error('Invalid host');
    }
    return trimmed;
  } catch {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_PRODUCT_URL',
      message: `${fieldLabel} phải là đường dẫn https:// đúng định dạng.`,
    });
  }
}

export function assertPublicHttpsFeedUrl(
  url: string | undefined | null,
  fieldLabel: string,
): string {
  const trimmed = url?.trim() ?? '';
  if (!trimmed.startsWith('https://')) {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_AFFILIATE_FEED_URL',
      message: `${fieldLabel} phải sử dụng giao thức https:// công khai hợp lệ.`,
    });
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_AFFILIATE_FEED_URL',
      message: `${fieldLabel} không đúng định dạng URL https://.`,
    });
  }

  const host = parsed.hostname.toLowerCase();
  const isBlockedHost =
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.includes(':') ||
    /^127\./.test(host) ||
    /^0\./.test(host) ||
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);

  if (parsed.protocol !== 'https:' || isBlockedHost) {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_AFFILIATE_FEED_URL',
      message: `${fieldLabel} không được phép trỏ tới địa chỉ nội bộ hoặc localhost.`,
    });
  }

  return trimmed;
}

export function getPgConstraintCode(error: unknown): string | undefined {
  if (error instanceof QueryFailedError) {
    const driverErr = error.driverError as { code?: unknown } | undefined;
    return driverErr?.code !== undefined ? String(driverErr.code) : undefined;
  }
  return undefined;
}

export function parseGatewayUserId(
  headerValue?: string | string[],
): number | null {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return isValidPgInt4Id(parsed) ? parsed : null;
}

export function parseClientIp(
  forwardedFor: string | string[] | undefined,
  fallbackIp: string | undefined,
): string | null {
  const rawForwarded = Array.isArray(forwardedFor)
    ? forwardedFor[0]
    : forwardedFor;
  const candidate = rawForwarded?.split(',')[0]?.trim() || fallbackIp?.trim();
  return candidate ? candidate.slice(0, 45) : null;
}

export function parseUserAgent(headerValue?: string | string[]): string | null {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}
