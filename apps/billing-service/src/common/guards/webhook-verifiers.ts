import { createHash, createHmac } from 'node:crypto';
import { TingeeSecret } from '../../config/tingee-config.type';
import {
  formatTingeeRequestTimestamp,
  verifyTingeeSignature,
} from '../../modules/tingee/tingee-signer';
import { constantTimeEqualDigest, constantTimeEqualString } from './guard.util';

/**
 * Bộ xác minh chữ ký webhook theo từng provider. KHÔNG dùng JWT.
 * Định dạng dựa trên tài liệu công khai của provider; cần xác nhận lại bằng sandbox/UAT (credential chưa có).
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

/**
 * SePay: header `Authorization: Apikey <API_KEY>` (kiểu chứng thực API Key của SePay webhook).
 * Lưu ý: API key không ký nội dung body => chống replay dựa vào cửa sổ thời gian + dedupe theo `id` giao dịch.
 */
export function verifySepayWebhook(
  authorizationHeader: string | undefined,
  body: unknown,
  apiKeyDigest: Buffer | null,
  rawBodyText?: string | null,
): WebhookVerifyResult {
  if (!apiKeyDigest) {
    return { ok: false, reason: 'WEBHOOK_PROVIDER_NOT_CONFIGURED' };
  }
  const match = authorizationHeader
    ? /^Apikey (\S+)$/.exec(authorizationHeader.trim())
    : null;
  if (!match) {
    return { ok: false, reason: 'WEBHOOK_SIGNATURE_MISSING' };
  }
  if (!constantTimeEqualDigest(match[1], apiKeyDigest)) {
    return { ok: false, reason: 'WEBHOOK_SIGNATURE_INVALID' };
  }
  const payload = asRecord(body);
  if (!payload) {
    return { ok: false, reason: 'WEBHOOK_PAYLOAD_INVALID' };
  }
  const timestamp = parseVietnamDateTime(payload.transactionDate);
  if (!timestamp) {
    return { ok: false, reason: 'WEBHOOK_TIMESTAMP_MISSING' };
  }
  const id = payload.id;
  const serialized = rawBodyText ?? JSON.stringify(payload);
  return {
    ok: true,
    eventId:
      typeof id === 'number' || typeof id === 'string' ? String(id) : null,
    providerTimestamp: timestamp,
    rawBodyText: serialized,
    payloadHash: sha256Hex(serialized),
  };
}

function sortObjectByKey(value: unknown): unknown {
  const record = asRecord(value);
  if (!record) {
    return value;
  }
  return Object.keys(record)
    .sort()
    .reduce<Record<string, unknown>>((acc, key) => {
      acc[key] = record[key];
      return acc;
    }, {});
}

/**
 * Chuỗi ký PayOS: các khoá của `data` sắp xếp theo alphabet, nối `key=value` bằng `&`;
 * null/undefined/"null"/"undefined" => chuỗi rỗng; mảng => JSON của các phần tử đã sắp xếp khoá.
 */
export function buildPayosSignaturePayload(
  data: Record<string, unknown>,
): string {
  return Object.keys(data)
    .sort()
    .filter((key) => data[key] !== undefined)
    .map((key) => {
      let value: unknown = data[key];
      if (Array.isArray(value)) {
        value = JSON.stringify(value.map((item) => sortObjectByKey(item)));
      }
      if (
        value === null ||
        value === undefined ||
        value === 'undefined' ||
        value === 'null'
      ) {
        value = '';
      }
      return `${key}=${String(value)}`;
    })
    .join('&');
}

export function computePayosSignature(
  data: Record<string, unknown>,
  checksumKey: string,
): string {
  return createHmac('sha256', checksumKey)
    .update(buildPayosSignaturePayload(data), 'utf8')
    .digest('hex');
}

/** PayOS: body `{ code, desc, success, data, signature }`, signature = HMAC-SHA256(checksumKey, data). */
export function verifyPayosWebhook(
  body: unknown,
  checksumKey: string | null,
  rawBodyText?: string | null,
): WebhookVerifyResult {
  if (!checksumKey) {
    return { ok: false, reason: 'WEBHOOK_PROVIDER_NOT_CONFIGURED' };
  }
  const payload = asRecord(body);
  const data = payload ? asRecord(payload.data) : null;
  const signature = payload?.signature;
  if (
    !payload ||
    !data ||
    typeof signature !== 'string' ||
    signature.length === 0
  ) {
    return { ok: false, reason: 'WEBHOOK_SIGNATURE_MISSING' };
  }
  const expected = computePayosSignature(data, checksumKey);
  if (!constantTimeEqualString(signature.toLowerCase(), expected)) {
    return { ok: false, reason: 'WEBHOOK_SIGNATURE_INVALID' };
  }
  const timestamp = parseVietnamDateTime(data.transactionDateTime);
  if (!timestamp) {
    return { ok: false, reason: 'WEBHOOK_TIMESTAMP_MISSING' };
  }
  const orderCode = data.orderCode;
  const reference = data.reference;
  const eventId =
    (typeof orderCode === 'number' || typeof orderCode === 'string') &&
    typeof reference === 'string'
      ? `${String(orderCode)}:${reference}`
      : null;
  const serialized = rawBodyText ?? JSON.stringify(payload);
  return {
    ok: true,
    eventId,
    providerTimestamp: timestamp,
    rawBodyText: serialized,
    payloadHash: sha256Hex(serialized),
  };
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
 * Tingee Gateway Webhook:
 * - Đọc trực tiếp `rawBodyText` để tính `HMAC-SHA512(secretToken, "${timestamp}:${rawBodyText}")`.
 * - So sánh chữ ký và `clientId`/`merchantId` bằng thuật toán constant-time.
 * - Kiểm tra `x-request-timestamp` định dạng `yyyyMMddHHmmssSSS` (UTC+7).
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

  const eventId =
    readOptionalString(payload, 'eventId', 'requestId', 'webhookId') ??
    readOptionalString(nestedData, 'eventId', 'requestId', 'webhookId');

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
