import { createHash } from 'node:crypto';
import { TingeeSecret } from '../../config/tingee-config.type';
import {
  computeTingeeUrlValidationToken,
  formatTingeeRequestTimestamp,
  verifyTingeeSignature,
} from '../../modules/tingee/tingee-signer';
import {
  TINGEE_WEBHOOK_TYPE_URL_VALIDATION,
  TingeeUrlValidationResponse,
} from '../../modules/tingee/tingee.types';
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

/** Giới hạn kích thước body tối đa cho request `url-validation` theo tài liệu Tingee (16 KB). */
export const TINGEE_URL_VALIDATION_MAX_BODY_BYTES = 16 * 1024;
export const TINGEE_PLAIN_TOKEN_MAX_LENGTH = 512;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

export interface TingeeUrlValidationHeaders {
  webhookType?: string;
  queryPlainToken?: string;
}

export interface TingeeUrlValidationVerifyConfig {
  secretToken: TingeeSecret | string | null;
  verifyClientId?: string | null;
}

export type TingeeUrlValidationCheckResult =
  | { isUrlValidation: false }
  | {
      isUrlValidation: true;
      ok: true;
      response: TingeeUrlValidationResponse;
    }
  | {
      isUrlValidation: true;
      ok: false;
      reason: WebhookVerifyFailure;
    };

function hasUsableSecret(
  secret: TingeeSecret | string | null | undefined,
): secret is TingeeSecret | string {
  if (!secret) {
    return false;
  }
  if (typeof secret === 'string') {
    return secret.trim().length > 0;
  }
  return secret.length > 0;
}

/**
 * Xác thực challenge URL webhook Tingee (`webhook-type: url-validation` / `event: "url-validation"`):
 * - Tính `encryptedToken = HMAC-SHA256(secretToken, plainToken)` dạng hex thường.
 * - Fail-closed nếu chưa cấu hình Webhook Secret Token hoặc `plainToken` thiếu/sai định dạng.
 * - Chỉ nhận diện đúng challenge `url-validation`; mọi webhook giao dịch tiếp tục đi qua `verifyTingeeWebhook` (`HMAC-SHA512`).
 */
export function verifyTingeeUrlValidation(
  headers: TingeeUrlValidationHeaders,
  rawBodyText: string | null,
  body: unknown,
  config: TingeeUrlValidationVerifyConfig | null | undefined,
): TingeeUrlValidationCheckResult {
  const rawWebhookType = headers.webhookType?.trim();
  const normalizedWebhookType = rawWebhookType?.toLowerCase();
  const hasUrlValidationHeader =
    normalizedWebhookType === TINGEE_WEBHOOK_TYPE_URL_VALIDATION;

  let payload: Record<string, unknown> | null = null;
  const bodyRecord = asRecord(body);

  if (rawBodyText !== null && rawBodyText.trim() !== '') {
    let parsedRaw: unknown = null;
    try {
      parsedRaw = JSON.parse(rawBodyText);
    } catch {
      return hasUrlValidationHeader
        ? {
            isUrlValidation: true,
            ok: false,
            reason: 'WEBHOOK_PAYLOAD_INVALID',
          }
        : { isUrlValidation: false };
    }
    payload = asRecord(parsedRaw);
    if (!payload) {
      return hasUrlValidationHeader
        ? {
            isUrlValidation: true,
            ok: false,
            reason: 'WEBHOOK_PAYLOAD_INVALID',
          }
        : { isUrlValidation: false };
    }
  } else {
    payload = bodyRecord;
  }

  const rawEvent = payload?.event;
  const hasUrlValidationEvent =
    typeof rawEvent === 'string' &&
    rawEvent.trim() === TINGEE_WEBHOOK_TYPE_URL_VALIDATION;

  if (!hasUrlValidationHeader && !hasUrlValidationEvent) {
    return { isUrlValidation: false };
  }

  if (
    rawWebhookType !== undefined &&
    rawWebhookType !== '' &&
    !hasUrlValidationHeader
  ) {
    return {
      isUrlValidation: true,
      ok: false,
      reason: 'WEBHOOK_PAYLOAD_INVALID',
    };
  }

  if (
    payload !== null &&
    payload.event !== undefined &&
    payload.event !== TINGEE_WEBHOOK_TYPE_URL_VALIDATION
  ) {
    return {
      isUrlValidation: true,
      ok: false,
      reason: 'WEBHOOK_PAYLOAD_INVALID',
    };
  }

  if (
    payload !== null &&
    bodyRecord !== null &&
    Object.keys(bodyRecord).length > 0 &&
    JSON.stringify(bodyRecord) !== JSON.stringify(payload)
  ) {
    return {
      isUrlValidation: true,
      ok: false,
      reason: 'WEBHOOK_PAYLOAD_INVALID',
    };
  }

  const candidatePlainToken =
    payload?.plainToken !== undefined
      ? payload.plainToken
      : hasUrlValidationHeader
        ? headers.queryPlainToken
        : undefined;

  if (
    typeof candidatePlainToken !== 'string' ||
    candidatePlainToken.length === 0 ||
    candidatePlainToken.length > TINGEE_PLAIN_TOKEN_MAX_LENGTH ||
    candidatePlainToken.trim() !== candidatePlainToken ||
    CONTROL_CHAR_PATTERN.test(candidatePlainToken)
  ) {
    return {
      isUrlValidation: true,
      ok: false,
      reason: 'WEBHOOK_PAYLOAD_INVALID',
    };
  }

  if (!config || !hasUsableSecret(config.secretToken)) {
    return {
      isUrlValidation: true,
      ok: false,
      reason: 'WEBHOOK_PROVIDER_NOT_CONFIGURED',
    };
  }

  const expectedVerifyClientId = config.verifyClientId?.trim() || null;
  const payloadClientId = readOptionalString(payload, 'clientId');
  if (
    expectedVerifyClientId !== null &&
    payloadClientId !== null &&
    !constantTimeEqualString(payloadClientId, expectedVerifyClientId)
  ) {
    return {
      isUrlValidation: true,
      ok: false,
      reason: 'WEBHOOK_MERCHANT_MISMATCH',
    };
  }

  const encryptedToken = computeTingeeUrlValidationToken(
    config.secretToken,
    candidatePlainToken,
  );

  return {
    isUrlValidation: true,
    ok: true,
    response: {
      plainToken: candidatePlainToken,
      encryptedToken,
    },
  };
}
