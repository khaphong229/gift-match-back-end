import { createHmac, timingSafeEqual } from 'node:crypto';
import { TingeeSecret } from '../../config/tingee-config.type';
import {
  TINGEE_HEADER_CLIENT_ID,
  TINGEE_HEADER_SIGNATURE,
  TINGEE_HEADER_TIMESTAMP,
  TingeeChannel,
  TingeeHttpMethod,
} from './tingee.types';

/** Việt Nam dùng UTC+7 cố định (không DST). */
const UTC_PLUS_7_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * `x-request-timestamp` theo tài liệu Tingee: `yyyyMMddHHmmssSSS` ở UTC+7 (17 chữ số).
 * Không phụ thuộc timezone của máy chủ.
 */
export function formatTingeeRequestTimestamp(date: Date): string {
  const shifted = new Date(date.getTime() + UTC_PLUS_7_OFFSET_MS);
  const pad = (n: number, len = 2): string => String(n).padStart(len, '0');
  return (
    `${shifted.getUTCFullYear()}` +
    pad(shifted.getUTCMonth() + 1) +
    pad(shifted.getUTCDate()) +
    pad(shifted.getUTCHours()) +
    pad(shifted.getUTCMinutes()) +
    pad(shifted.getUTCSeconds()) +
    pad(shifted.getUTCMilliseconds(), 3)
  );
}

/**
 * Chuỗi ký theo chuẩn chính thức `@tingee/sdk-node`:
 * - Request có body (POST/PUT/DELETE): `${timestamp}:${minifiedBody}`.
 * - Request GET (không body): `${timestamp}:{}`.
 */
export function buildTingeeSigningPayload(
  timestamp: string,
  bodyText: string | null,
): string {
  return `${timestamp}:${bodyText ?? '{}'}`;
}

/** HMAC-SHA256 hex thường (dùng cho challenge xác thực URL webhook Tingee). */
export function hmacSha256Hex(key: string, data: string): string {
  return createHmac('sha256', key).update(data, 'utf8').digest('hex');
}

/**
 * Tính `encryptedToken = HMAC-SHA256(secretToken, plainToken)` (hex thường, 64 ký tự)
 * theo tài liệu chính thức Tingee (`Xác thực URL webhook`).
 */
export function computeTingeeUrlValidationToken(
  secret: TingeeSecret | string,
  plainToken: string,
): string {
  const key = typeof secret === 'string' ? secret : secret.reveal();
  return hmacSha256Hex(key, plainToken);
}

/** HMAC-SHA512 hex thường (primitive dùng chung, kiểm chứng bằng RFC 4231). */
export function hmacSha512Hex(key: string, data: string): string {
  return createHmac('sha512', key).update(data, 'utf8').digest('hex');
}

/** HMAC-SHA512 (hex thường) với khóa là secretToken. */
export function computeTingeeSignature(
  secret: TingeeSecret | string,
  timestamp: string,
  bodyText: string | null,
): string {
  const key = typeof secret === 'string' ? secret : secret.reveal();
  return hmacSha512Hex(key, buildTingeeSigningPayload(timestamp, bodyText));
}

/** So sánh chữ ký constant-time (dùng cho callback/kiểm thử). */
export function verifyTingeeSignature(
  secret: TingeeSecret | string,
  timestamp: string,
  bodyText: string | null,
  signature: string,
): boolean {
  if (!/^[0-9a-f]{128}$/i.test(signature)) {
    return false;
  }
  const expected = Buffer.from(
    computeTingeeSignature(secret, timestamp, bodyText),
    'hex',
  );
  const actual = Buffer.from(signature.toLowerCase(), 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * Serialize body thành JSON minified; bỏ key `undefined`. Chuỗi trả về CHÍNH LÀ
 * bytes gửi lên wire và bytes được ký ⇒ không bao giờ lệch chữ ký do serialize 2 lần.
 */
export function serializeTingeeBody(body: Record<string, unknown>): string {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return JSON.stringify(cleaned);
}

export interface TingeeSignedRequest {
  channel: TingeeChannel;
  method: TingeeHttpMethod;
  timestamp: string;
  /** null với GET (không body). */
  bodyText: string | null;
  headers: Record<string, string>;
}

interface SignInput {
  method: TingeeHttpMethod;
  body: Record<string, unknown> | null;
  now: Date;
}

abstract class TingeeBaseSigner {
  abstract readonly channel: TingeeChannel;

  constructor(
    private readonly clientId: string,
    private readonly secret: TingeeSecret,
  ) {}

  protected abstract serialize(input: SignInput): string | null;

  sign(input: SignInput): TingeeSignedRequest {
    const timestamp = formatTingeeRequestTimestamp(input.now);
    const bodyText = this.serialize(input);
    const headers: Record<string, string> = {
      Accept: 'application/json',
      [TINGEE_HEADER_CLIENT_ID]: this.clientId,
      [TINGEE_HEADER_TIMESTAMP]: timestamp,
      [TINGEE_HEADER_SIGNATURE]: computeTingeeSignature(
        this.secret,
        timestamp,
        bodyText,
      ),
    };
    if (bodyText !== null) {
      headers['Content-Type'] = 'application/json';
    }
    return {
      channel: this.channel,
      method: input.method,
      timestamp,
      bodyText,
      headers,
    };
  }
}

/**
 * Signer kênh Payment Gateway: chỉ POST có body JSON (create-link).
 */
export class TingeeGatewaySigner extends TingeeBaseSigner {
  readonly channel = 'GATEWAY' as const;

  protected serialize(input: SignInput): string | null {
    if (input.method !== 'POST' || input.body === null) {
      throw new Error('Tingee Gateway chỉ hỗ trợ POST có body JSON');
    }
    return serializeTingeeBody(input.body);
  }
}

/**
 * Signer kênh Direct Debit:
 * - POST/DELETE: ký `${timestamp}:${minifiedBody}`.
 * - GET: tham số nằm ở query string, ký `${timestamp}:` (không body).
 */
export class TingeeDirectDebitSigner extends TingeeBaseSigner {
  readonly channel = 'DIRECT_DEBIT' as const;

  protected serialize(input: SignInput): string | null {
    if (input.method === 'GET') {
      if (input.body !== null) {
        throw new Error('Tingee Direct Debit GET không được có body');
      }
      return null;
    }
    if (input.body === null) {
      throw new Error(`Tingee Direct Debit ${input.method} yêu cầu body JSON`);
    }
    return serializeTingeeBody(input.body);
  }
}
