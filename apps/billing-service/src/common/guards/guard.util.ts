import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * So sánh hằng thời gian: băm SHA-256 cả hai phía rồi timingSafeEqual (độ dài luôn bằng nhau,
 * không lộ độ dài/thời gian so khớp).
 */
export function constantTimeEqualString(a: string, b: string): boolean {
  const left = createHash('sha256').update(a, 'utf8').digest();
  const right = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(left, right);
}

/** So sánh hằng thời gian giữa digest của `value` và digest đã lưu. */
export function constantTimeEqualDigest(
  value: string,
  digest: Buffer,
): boolean {
  const candidate = createHash('sha256').update(value, 'utf8').digest();
  if (candidate.length !== digest.length) {
    return false;
  }
  return timingSafeEqual(candidate, digest);
}

/** Lỗi auth chuẩn `{ errorCode, message }` (không chứa token/secret). */
export function authError(
  status:
    | HttpStatus.BAD_REQUEST
    | HttpStatus.UNAUTHORIZED
    | HttpStatus.FORBIDDEN
    | HttpStatus.PAYLOAD_TOO_LARGE,
  errorCode: string,
  message: string,
): HttpException {
  return new HttpException({ errorCode, message }, status);
}

export function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const value = headers[name.toLowerCase()];
  if (Array.isArray(value)) {
    return value.length === 1 ? value[0] : undefined;
  }
  return value;
}

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isLoopbackAddress(address: string | undefined): boolean {
  return address !== undefined && LOOPBACK_ADDRESSES.has(address);
}
