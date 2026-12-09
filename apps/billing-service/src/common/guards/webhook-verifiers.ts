import { createHash } from 'node:crypto';
import { PayosSecret } from '../../config/payos-config.type';
import {
  verifyPayosPayoutWebhookSignature,
  verifyPayosWebhookSignature,
} from '../../modules/payos/payos-signer';

/**
 * Bộ xác minh chữ ký Webhook chuẩn payOS (`HMAC-SHA256`). KHÔNG dùng JWT.
 */

export type WebhookVerifyFailure =
  | 'WEBHOOK_SIGNATURE_MISSING'
  | 'WEBHOOK_SIGNATURE_INVALID'
  | 'WEBHOOK_PROVIDER_NOT_CONFIGURED'
  | 'WEBHOOK_PAYLOAD_INVALID'
  | 'WEBHOOK_TIMESTAMP_EXPIRED'
  | 'WEBHOOK_TIMESTAMP_FUTURE_SKEW';

export type WebhookVerifyResult =
  | {
      ok: true;
      eventId: string | null;
      providerTimestamp: Date;
      hasExplicitTimestamp: boolean;
      rawBodyText?: string;
      payloadHash?: string;
      parsedBody?: Record<string, unknown>;
    }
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

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function revealSecret(
  secret: PayosSecret | string | null | undefined,
): string | null {
  if (!secret) {
    return null;
  }
  const value = typeof secret === 'string' ? secret : secret.reveal();
  return value.trim().length > 0 ? value.trim() : null;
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

export interface PayosWebhookVerifyConfig {
  checksumKey: PayosSecret | string | null;
}

/**
 * Xác minh chữ ký Webhook thanh toán payOS v2 (`HMAC-SHA256` trên object `data` đã sort key).
 */
export function verifyPayosPaymentWebhook(
  rawBodyText: string | null,
  body: unknown,
  config: PayosWebhookVerifyConfig | null | undefined,
  headerSignature?: string,
): WebhookVerifyResult {
  const checksumKey = revealSecret(config?.checksumKey);
  if (!checksumKey) {
    return { ok: false, reason: 'WEBHOOK_PROVIDER_NOT_CONFIGURED' };
  }

  let payload: Record<string, unknown> | null = null;
  let effectiveRawBody: string;

  if (rawBodyText !== null && rawBodyText.trim() !== '') {
    try {
      payload = asRecord(JSON.parse(rawBodyText));
    } catch {
      return { ok: false, reason: 'WEBHOOK_PAYLOAD_INVALID' };
    }
    effectiveRawBody = rawBodyText;
  } else {
    payload = asRecord(body);
    effectiveRawBody = payload ? JSON.stringify(payload) : '';
  }

  if (!payload) {
    return { ok: false, reason: 'WEBHOOK_PAYLOAD_INVALID' };
  }

  const bodyRecord = asRecord(body);
  if (
    rawBodyText !== null &&
    rawBodyText.trim() !== '' &&
    bodyRecord &&
    Object.keys(bodyRecord).length > 0 &&
    JSON.stringify(bodyRecord) !== JSON.stringify(payload)
  ) {
    return { ok: false, reason: 'WEBHOOK_SIGNATURE_INVALID' };
  }

  const signature =
    readOptionalString(payload, 'signature') ?? headerSignature?.trim() ?? null;
  if (!signature) {
    return { ok: false, reason: 'WEBHOOK_SIGNATURE_MISSING' };
  }

  const data = asRecord(payload.data);
  if (!data) {
    return { ok: false, reason: 'WEBHOOK_PAYLOAD_INVALID' };
  }

  if (!verifyPayosWebhookSignature(checksumKey, data, signature)) {
    return { ok: false, reason: 'WEBHOOK_SIGNATURE_INVALID' };
  }

  const eventId =
    readOptionalString(data, 'reference', 'paymentLinkId', 'orderCode') ?? null;

  const parsedDate = parseVietnamDateTime(data.transactionDateTime);
  const providerTimestamp = parsedDate ?? new Date();

  return {
    ok: true,
    eventId,
    providerTimestamp,
    hasExplicitTimestamp: parsedDate !== null,
    rawBodyText: effectiveRawBody,
    payloadHash: sha256Hex(effectiveRawBody),
    parsedBody: payload,
  };
}

/**
 * Xác minh chữ ký Webhook chi hộ payOS (`HMAC-SHA256` bằng `PAYOS_PAYOUT_CHECKSUM_KEY` hoặc `PAYOS_CHECKSUM_KEY`).
 * Hỗ trợ chữ ký trong trường `signature` hoặc header `x-signature`.
 */
export function verifyPayosPayoutWebhook(
  rawBodyText: string | null,
  body: unknown,
  config: PayosWebhookVerifyConfig | null | undefined,
  headerSignature?: string,
): WebhookVerifyResult {
  const checksumKey = revealSecret(config?.checksumKey);
  if (!checksumKey) {
    return { ok: false, reason: 'WEBHOOK_PROVIDER_NOT_CONFIGURED' };
  }

  let payload: Record<string, unknown> | null = null;
  let effectiveRawBody: string;

  if (rawBodyText !== null && rawBodyText.trim() !== '') {
    try {
      payload = asRecord(JSON.parse(rawBodyText));
    } catch {
      return { ok: false, reason: 'WEBHOOK_PAYLOAD_INVALID' };
    }
    effectiveRawBody = rawBodyText;
  } else {
    payload = asRecord(body);
    effectiveRawBody = payload ? JSON.stringify(payload) : '';
  }

  if (!payload) {
    return { ok: false, reason: 'WEBHOOK_PAYLOAD_INVALID' };
  }

  const bodyRecord = asRecord(body);
  if (
    rawBodyText !== null &&
    rawBodyText.trim() !== '' &&
    bodyRecord &&
    Object.keys(bodyRecord).length > 0 &&
    JSON.stringify(bodyRecord) !== JSON.stringify(payload)
  ) {
    return { ok: false, reason: 'WEBHOOK_SIGNATURE_INVALID' };
  }

  const signature =
    readOptionalString(payload, 'signature') ?? headerSignature?.trim() ?? null;
  if (!signature) {
    return { ok: false, reason: 'WEBHOOK_SIGNATURE_MISSING' };
  }

  const nestedData = asRecord(payload.data);
  const signedTarget: Record<string, unknown> =
    nestedData ??
    (() => {
      const copy: Record<string, unknown> = { ...payload };
      delete copy.signature;
      return copy;
    })();

  if (
    !verifyPayosPayoutWebhookSignature(checksumKey, signedTarget, signature)
  ) {
    return { ok: false, reason: 'WEBHOOK_SIGNATURE_INVALID' };
  }

  const eventId =
    readOptionalString(nestedData, 'id', 'referenceId', 'reference') ??
    readOptionalString(payload, 'id', 'referenceId', 'reference') ??
    null;

  const explicitParsedDate =
    parseVietnamDateTime(nestedData?.transactionDatetime) ??
    parseVietnamDateTime(nestedData?.transactionDateTime) ??
    parseVietnamDateTime(payload.transactionDatetime) ??
    parseVietnamDateTime(payload.transactionDateTime);
  const parsedDate = explicitParsedDate ?? new Date();

  return {
    ok: true,
    eventId,
    providerTimestamp: parsedDate,
    hasExplicitTimestamp: explicitParsedDate !== null,
    rawBodyText: effectiveRawBody,
    payloadHash: sha256Hex(effectiveRawBody),
    parsedBody: payload,
  };
}
