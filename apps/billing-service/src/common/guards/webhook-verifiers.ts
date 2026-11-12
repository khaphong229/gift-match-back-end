import { createHash } from 'node:crypto';
import { TingeeSecret } from '../../config/tingee-config.type';
import {
  formatTingeeRequestTimestamp,
  verifyTingeeSignature,
} from '../../modules/tingee/tingee-signer';
import { constantTimeEqualString } from './guard.util';

/**
 * Bộ xác minh chữ ký webhook chuẩn Tingee Open API (`HMAC-SHA512`). KHÔNG dùng JWT.
 */

export type WebhookVerifyFailure =
  | 'WEBHOOK_SIGNATURE_MISSING'
  | 'WEBHOOK_SIGNATURE_INVALID'
  | 'WEBHOOK_PROVIDER_NOT_CONFIGURED'
  | 'WEBHOOK_PAYLOAD_INVALID'
  | 'WEBHOOK_TIMESTAMP_MISSING'
  | 'WEBHOOK_TIMESTAMP_INVALID'
  | 'WEBHOOK_MERCHANT_MISMATCH';

export type WebhookVerifyResult =
  | {
      ok: true;
      eventId: string | null;
      providerTimestamp: Date;
      rawBodyText?: string;
      payloadHash?: string;
      merchantId?: string | null;
    }
  | { ok: false; reason: WebhookVerifyFailure };

const VN_DATETIME_PATTERN = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/;
const TINGEE_TIMESTAMP_PATTERN =
  /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{3})$/;

/** "YYYY-MM-DD HH:mm:ss" (giờ Việt Nam, UTC+7) -> Date UTC. */
export function parseVietnamDateTime(value: unknown): Date | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = VN_DATETIME_PATTERN.exec(value.trim());
  if (!match) {
    return null;
  }
  const date = new Date(`${match[1]}T${match[2]}+07:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * `yyyyMMddHHmmssSSS` (17 chữ số, giờ Việt Nam UTC+7) -> Date UTC.
 * Kiểm tra ngược bằng `formatTingeeRequestTimestamp` để chặn ngày không tồn tại (vd. 31/02).
 */
export function parseTingeeRequestTimestamp(value: unknown): Date | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  const match = TINGEE_TIMESTAMP_PATTERN.exec(trimmed);
  if (!match) {
    return null;
  }
  const iso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.${match[7]}+07:00`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return formatTingeeRequestTimestamp(date) === trimmed ? date : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export interface TingeeWebhookVerifyConfig {
  configured: boolean;
  clientId: string | null;
  secretToken: TingeeSecret | string | null;
}

export interface TingeeWebhookHeaders {
  signature?: string;
  timestamp?: string;
  clientId?: string;
  requestId?: string;
}

function readOptionalString(
  obj: Record<string, unknown> | null,
  ...keys: string[]
): string | null {
  if (!obj) {
    return null;
  }
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return null;
}

/**
 * Tingee Webhook (`HMAC-SHA512`):
 * - Đọc trực tiếp `rawBodyText` để tính `HMAC-SHA512(secretToken, "${timestamp}:${rawBodyText}")`.
 * - So sánh chữ ký và `clientId`/`merchantId` bằng thuật toán constant-time.
 * - Kiểm tra `x-request-timestamp` định dạng `yyyyMMddHHmmssSSS` (UTC+7).
 * - Trích xuất `eventId` ưu tiên từ header `x-request-id` (theo chuẩn IPN của Tingee),
 *   sau đó fallback về `eventId` / `requestId` / `webhookId` / `transactionCode` trong payload.
 */
export function verifyTingeeWebhook(
  headers: TingeeWebhookHeaders,
  rawBodyText: string | null,
  body: unknown,
  config: TingeeWebhookVerifyConfig | null | undefined,
): WebhookVerifyResult & { parsedBody?: Record<string, unknown> } {
  if (
    !config ||
    !config.configured ||
    !config.secretToken ||
    !config.clientId
  ) {
    return { ok: false, reason: 'WEBHOOK_PROVIDER_NOT_CONFIGURED' };
  }

  const signature = headers.signature?.trim();
  if (!signature) {
    return { ok: false, reason: 'WEBHOOK_SIGNATURE_MISSING' };
  }

  const timestampRaw = headers.timestamp?.trim();
  if (!timestampRaw) {
    return { ok: false, reason: 'WEBHOOK_TIMESTAMP_MISSING' };
  }

  const providerTimestamp = parseTingeeRequestTimestamp(timestampRaw);
  if (!providerTimestamp) {
    return { ok: false, reason: 'WEBHOOK_TIMESTAMP_INVALID' };
  }

  if (rawBodyText === null || rawBodyText.trim() === '') {
    return { ok: false, reason: 'WEBHOOK_PAYLOAD_INVALID' };
  }

  if (
    !verifyTingeeSignature(
      config.secretToken,
      timestampRaw,
      rawBodyText,
      signature,
    )
  ) {
    return { ok: false, reason: 'WEBHOOK_SIGNATURE_INVALID' };
  }

  let parsedRaw: unknown = null;
  try {
    parsedRaw = JSON.parse(rawBodyText);
  } catch {
    return { ok: false, reason: 'WEBHOOK_PAYLOAD_INVALID' };
  }

  const payload = asRecord(parsedRaw);
  if (!payload) {
    return { ok: false, reason: 'WEBHOOK_PAYLOAD_INVALID' };
  }

  const bodyRecord = asRecord(body);
  if (
    bodyRecord &&
    Object.keys(bodyRecord).length > 0 &&
    JSON.stringify(bodyRecord) !== JSON.stringify(payload)
  ) {
    return { ok: false, reason: 'WEBHOOK_SIGNATURE_INVALID' };
  }

  const nestedData = asRecord(payload.data);
  const headerClientId = headers.clientId?.trim();
  if (
    headerClientId !== undefined &&
    headerClientId !== '' &&
    !constantTimeEqualString(headerClientId, config.clientId)
  ) {
    return { ok: false, reason: 'WEBHOOK_MERCHANT_MISMATCH' };
  }

  const bodyMerchant =
    readOptionalString(payload, 'clientId', 'merchantId') ??
    readOptionalString(nestedData, 'clientId', 'merchantId');
  if (
    bodyMerchant !== null &&
    !constantTimeEqualString(bodyMerchant, config.clientId)
  ) {
    return { ok: false, reason: 'WEBHOOK_MERCHANT_MISMATCH' };
  }

  const headerRequestId = headers.requestId?.trim() || null;
  const eventId =
    headerRequestId ??
    readOptionalString(
      payload,
      'eventId',
      'requestId',
      'webhookId',
      'transactionCode',
    ) ??
    readOptionalString(
      nestedData,
      'eventId',
      'requestId',
      'webhookId',
      'transactionCode',
    );

  return {
    ok: true,
    eventId,
    providerTimestamp,
    rawBodyText,
    payloadHash: sha256Hex(rawBodyText),
    merchantId: config.clientId,
    parsedBody: payload,
  };
}
