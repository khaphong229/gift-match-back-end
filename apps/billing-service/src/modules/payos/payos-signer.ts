import { createHmac, timingSafeEqual } from 'node:crypto';

const HEX_64_RE = /^[a-f0-9]{64}$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Sắp xếp khóa đệ quy theo thứ tự alphabet để đồng nhất với `@payos/node`.
 */
export function sortObjDataByKey(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(input).sort()) {
    const val = input[key];
    if (Array.isArray(val)) {
      sorted[key] = val.map((item) =>
        isPlainObject(item) ? sortObjDataByKey(item) : item,
      );
    } else if (isPlainObject(val)) {
      sorted[key] = sortObjDataByKey(val);
    } else {
      sorted[key] = val;
    }
  }
  return sorted;
}

/**
 * Chuẩn hóa object thành chuỗi `key=value&...` theo chuẩn payOS v2 Webhook / Payment-Request.
 */
export function convertObjToQueryStr(data: Record<string, unknown>): string {
  const sorted = sortObjDataByKey(data);
  return Object.keys(sorted)
    .map((key) => {
      let value = sorted[key];
      if (
        value === null ||
        value === undefined ||
        value === 'null' ||
        value === 'undefined'
      ) {
        value = '';
      } else if (Array.isArray(value)) {
        value = JSON.stringify(
          value.map((item) =>
            isPlainObject(item) ? sortObjDataByKey(item) : item,
          ),
        );
      } else if (isPlainObject(value)) {
        value = JSON.stringify(sortObjDataByKey(value));
      }
      return `${key}=${String(value)}`;
    })
    .join('&');
}

/**
 * Chuẩn hóa object thành query string đã `encodeURIComponent` theo chuẩn `payos.crypto.createSignature` (Payout API v1).
 */
export function convertObjToEncodedQueryStr(
  data: Record<string, unknown>,
): string {
  const sorted = sortObjDataByKey(data);
  return Object.keys(sorted)
    .filter((key) => sorted[key] !== undefined)
    .map((key) => {
      const raw = sorted[key];
      let serialized: string;
      if (raw === null || raw === undefined) {
        serialized = '';
      } else if (Array.isArray(raw) || isPlainObject(raw)) {
        serialized = JSON.stringify(raw);
      } else {
        serialized = String(raw);
      }
      return `${encodeURIComponent(key)}=${encodeURIComponent(serialized)}`;
    })
    .join('&');
}

/**
 * Tạo chữ ký HMAC-SHA256 cho API `POST /v2/payment-requests` của payOS.
 * Định dạng bắt buộc: `amount=$amount&cancelUrl=$cancelUrl&description=$description&orderCode=$orderCode&returnUrl=$returnUrl`.
 */
export function computePayosPaymentRequestSignature(
  checksumKey: string,
  params: {
    amount: number;
    cancelUrl: string;
    description: string;
    orderCode: number;
    returnUrl: string;
  },
): string {
  const payload =
    `amount=${params.amount}` +
    `&cancelUrl=${params.cancelUrl}` +
    `&description=${params.description}` +
    `&orderCode=${params.orderCode}` +
    `&returnUrl=${params.returnUrl}`;
  return createHmac('sha256', checksumKey).update(payload).digest('hex');
}

/**
 * Tạo chữ ký HMAC-SHA256 cho payload `data` của Webhook payOS v2.
 */
export function computePayosWebhookSignature(
  checksumKey: string,
  data: Record<string, unknown>,
): string {
  const queryStr = convertObjToQueryStr(data);
  return createHmac('sha256', checksumKey).update(queryStr).digest('hex');
}

/**
 * Tạo chữ ký HMAC-SHA256 cho header `x-signature` của payOS Payout API v1 (`POST /v1/payouts`).
 */
export function computePayosPayoutSignature(
  checksumKey: string,
  payload: Record<string, unknown>,
): string {
  const encodedQueryStr = convertObjToEncodedQueryStr(payload);
  return createHmac('sha256', checksumKey)
    .update(encodedQueryStr)
    .digest('hex');
}

export function constantTimeCompareHexSignature(
  expectedHex: string,
  providedHex: string,
): boolean {
  const normalizedProvided = providedHex.trim().toLowerCase();
  const normalizedExpected = expectedHex.trim().toLowerCase();
  if (
    !HEX_64_RE.test(normalizedProvided) ||
    !HEX_64_RE.test(normalizedExpected)
  ) {
    return false;
  }
  const expectedBuf = Buffer.from(normalizedExpected, 'hex');
  const providedBuf = Buffer.from(normalizedProvided, 'hex');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Xác minh chữ ký Webhook thanh toán payOS v2 bằng so sánh constant-time.
 */
export function verifyPayosWebhookSignature(
  checksumKey: string,
  data: Record<string, unknown>,
  providedSignature: string,
): boolean {
  const expected = computePayosWebhookSignature(checksumKey, data);
  return constantTimeCompareHexSignature(expected, providedSignature);
}

/**
 * Xác minh chữ ký Webhook chi hộ payOS (hỗ trợ cả chuẩn `data` object và chuẩn `x-signature` encoded).
 */
export function verifyPayosPayoutWebhookSignature(
  checksumKey: string,
  dataOrBody: Record<string, unknown>,
  providedSignature: string,
): boolean {
  const expectedPlain = computePayosWebhookSignature(checksumKey, dataOrBody);
  if (constantTimeCompareHexSignature(expectedPlain, providedSignature)) {
    return true;
  }
  const expectedEncoded = computePayosPayoutSignature(checksumKey, dataOrBody);
  return constantTimeCompareHexSignature(expectedEncoded, providedSignature);
}
