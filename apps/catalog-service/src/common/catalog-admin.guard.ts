import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';

const BEARER_PATTERN = /^Bearer\s+(\S+)$/i;
const DEV_FALLBACK_JWT_SECRET = 'giftmatch_dev_jwt_secret_key';

function isAdminRoleClaim(roleClaim: unknown): boolean {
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

function resolveJwtSecret(): string {
  const configured = process.env.AUTH_JWT_SECRET?.trim();
  if (configured && configured.length > 0) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new UnauthorizedException({
      errorCode: 'GATEWAY_JWT_MISCONFIGURED',
      message: 'AUTH_JWT_SECRET chưa được cấu hình trên môi trường production.',
    });
  }
  return DEV_FALLBACK_JWT_SECRET;
}

function verifyHs256Jwt(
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
  if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) {
    throw new Error('JWT expired');
  }
  return payload;
}

/**
 * Guard phòng vệ chiều sâu cho các route Admin/Mutation của SVC-2:
 * Ngay cả khi request đi thẳng vào port 3002 (bỏ qua API Gateway),
 * vẫn bắt buộc Bearer JWT HS256 hợp lệ mang quyền ADMIN.
 */
@Injectable()
export class CatalogAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const rawAuth = req.headers.authorization;
    const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;

    if (!authHeader?.trim()) {
      throw new UnauthorizedException({
        errorCode: 'GATEWAY_MISSING_JWT',
        message: 'Endpoint quản trị Catalog yêu cầu Bearer JWT Admin.',
      });
    }

    const match = BEARER_PATTERN.exec(authHeader.trim());
    if (!match) {
      throw new UnauthorizedException({
        errorCode: 'GATEWAY_INVALID_JWT',
        message: 'Bearer JWT không đúng định dạng.',
      });
    }

    let payload: Record<string, unknown>;
    try {
      payload = verifyHs256Jwt(match[1], resolveJwtSecret());
    } catch {
      throw new UnauthorizedException({
        errorCode: 'GATEWAY_INVALID_JWT',
        message: 'JWT Token không hợp lệ hoặc đã hết hạn.',
      });
    }

    if (!isAdminRoleClaim(payload.role)) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_ADMIN_ONLY',
        message: 'Chỉ tài khoản ADMIN mới được phép thao tác Catalog quản trị.',
      });
    }

    return true;
  }
}
