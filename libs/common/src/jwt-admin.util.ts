import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  ForbiddenException,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';

export const BEARER_HEADER_PATTERN = /^Bearer\s+(\S+)$/i;

export const WEAK_PRODUCTION_JWT_SECRETS = new Set([
  'secret',
  'secret_jwt_giftmatch_mvp',
  'giftmatch_dev_jwt_secret_key',
  'password',
  'admin',
  '123456',
  'changeme',
  'change_me',
]);

export const MIN_PRODUCTION_JWT_SECRET_LENGTH = 32;
export const DEV_FALLBACK_JWT_SECRET = 'secret_jwt_giftmatch_mvp';

/**
 * Thống nhất cách lấy JWT secret giữa API Gateway và các microservice.
 * Production bắt buộc secret >= 32 ký tự và không thuộc danh sách secret yếu.
 */
export function resolveAuthJwtSecret(): string {
  const configured = process.env.AUTH_JWT_SECRET?.trim();
  if (process.env.NODE_ENV === 'production') {
    if (
      !configured ||
      configured.length < MIN_PRODUCTION_JWT_SECRET_LENGTH ||
      WEAK_PRODUCTION_JWT_SECRETS.has(configured.toLowerCase())
    ) {
      throw new InternalServerErrorException({
        errorCode: 'GATEWAY_JWT_MISCONFIGURED',
        message:
          'Cấu hình AUTH_JWT_SECRET thiếu hoặc chưa đủ độ mạnh cho production.',
      });
    }
    return configured;
  }
  return configured || DEV_FALLBACK_JWT_SECRET;
}

export function extractVerifiedSubjectId(rawId: unknown): string | null {
  if (typeof rawId === 'number') {
    return Number.isInteger(rawId) && rawId > 0 ? String(rawId) : null;
  }
  if (typeof rawId === 'string') {
    const trimmed = rawId.trim();
    const lowered = trimmed.toLowerCase();
    if (
      trimmed.length > 0 &&
      lowered !== 'null' &&
      lowered !== 'undefined' &&
      lowered !== 'nan'
    ) {
      return trimmed;
    }
  }
  return null;
}

export function isAdminRoleClaim(roleClaim: unknown): boolean {
  if (roleClaim === 1 || roleClaim === '1') {
    return true;
  }
  if (typeof roleClaim === 'string') {
    return roleClaim.trim().toUpperCase() === 'ADMIN';
  }
  if (Array.isArray(roleClaim)) {
    return roleClaim.some((item) => isAdminRoleClaim(item));
  }
  if (typeof roleClaim === 'object' && roleClaim !== null) {
    const claim = roleClaim as Record<string, unknown>;
    if (claim.id !== undefined) {
      return claim.id === 1 || claim.id === '1';
    }
    if (typeof claim.name === 'string') {
      return claim.name.trim().toUpperCase() === 'ADMIN';
    }
  }
  return false;
}

export function verifyHs256JwtToken(
  token: string,
  secret: string,
): Record<string, unknown> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(
    Buffer.from(headerB64, 'base64url').toString('utf8'),
  ) as { alg?: unknown };
  if (header.alg !== 'HS256') {
    throw new Error('Unsupported JWT alg');
  }

  const expectedSig = createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  const actualSig = Buffer.from(signatureB64, 'base64url');
  if (
    expectedSig.length !== actualSig.length ||
    !timingSafeEqual(expectedSig, actualSig)
  ) {
    throw new Error('Invalid JWT signature');
  }

  const payload = JSON.parse(
    Buffer.from(payloadB64, 'base64url').toString('utf8'),
  ) as Record<string, unknown>;
  if (!extractVerifiedSubjectId(payload.id)) {
    throw new Error('Missing valid subject id');
  }
  if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) {
    throw new Error('JWT expired');
  }
  return payload;
}

export function assertAdminBearerRequest(
  rawAuthorization: string | string[] | undefined,
): Record<string, unknown> {
  const authHeader = Array.isArray(rawAuthorization)
    ? rawAuthorization[0]
    : rawAuthorization;

  if (!authHeader?.trim()) {
    resolveAuthJwtSecret();
    throw new UnauthorizedException({
      errorCode: 'GATEWAY_MISSING_JWT',
      message: 'Endpoint quản trị yêu cầu Bearer JWT Admin.',
    });
  }

  const match = BEARER_HEADER_PATTERN.exec(authHeader.trim());
  if (!match) {
    throw new UnauthorizedException({
      errorCode: 'GATEWAY_INVALID_JWT',
      message: 'Bearer JWT không đúng định dạng.',
    });
  }

  const secret = resolveAuthJwtSecret();
  let payload: Record<string, unknown>;
  try {
    payload = verifyHs256JwtToken(match[1], secret);
  } catch {
    throw new UnauthorizedException({
      errorCode: 'GATEWAY_INVALID_JWT',
      message: 'JWT Token không hợp lệ hoặc đã hết hạn.',
    });
  }

  if (!isAdminRoleClaim(payload.role)) {
    throw new ForbiddenException({
      errorCode: 'FORBIDDEN_ADMIN_ONLY',
      message: 'Chỉ tài khoản ADMIN mới được phép thực hiện thao tác này.',
    });
  }

  return payload;
}
