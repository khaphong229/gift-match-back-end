import { createHmac } from 'node:crypto';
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
  | 'WEBHOOK_TIMESTAMP_MISSING';

export type WebhookVerifyResult =
  | { ok: true; eventId: string | null; providerTimestamp: Date }
  | { ok: false; reason: WebhookVerifyFailure };

const VN_DATETIME_PATTERN = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/;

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

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * SePay: header `Authorization: Apikey <API_KEY>` (kiểu chứng thực API Key của SePay webhook).
 * Lưu ý: API key không ký nội dung body => chống replay dựa vào cửa sổ thời gian + dedupe theo `id` giao dịch.
 */
export function verifySepayWebhook(
  authorizationHeader: string | undefined,
  body: unknown,
  apiKeyDigest: Buffer | null,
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
  return {
    ok: true,
    eventId:
      typeof id === 'number' || typeof id === 'string' ? String(id) : null,
    providerTimestamp: timestamp,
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
  return { ok: true, eventId, providerTimestamp: timestamp };
}
