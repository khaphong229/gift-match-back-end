import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { BillingConfig } from '../../config/billing-config.type';
import {
  BillingRequest,
  BillingRole,
  BillingUserPrincipal,
  USER_SERVICE_ROLE_IDS,
} from './billing-request.type';
import { authError, readHeader } from './guard.util';

const BEARER_PATTERN =
  /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
const JWT_CLOCK_TOLERANCE_SECONDS = 5;

function rolesFor(roleId: number): BillingRole[] {
  if (roleId === USER_SERVICE_ROLE_IDS.admin) {
    return ['ADMIN', 'USER'];
  }
  if (roleId === USER_SERVICE_ROLE_IDS.user) {
    return ['USER'];
  }
  return [];
}

/**
 * Chuyển payload JWT (user-service: `{ id, role: { id }, sessionId, iat, exp }`) thành principal.
 * Trả null nếu claim thiếu/sai kiểu (refresh token, confirm-email token... đều bị loại).
 */
export function toUserPrincipal(payload: unknown): BillingUserPrincipal | null {
  if (typeof payload !== 'object' || payload === null) {
    return null;
  }
  const claims = payload as Record<string, unknown>;
  const id = claims.id;
  const exp = claims.exp;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
    return null;
  }
  if (typeof exp !== 'number' || !Number.isFinite(exp)) {
    return null;
  }
  const role = claims.role;
  let roleId: number | null = null;
  if (typeof role === 'object' && role !== null && 'id' in role) {
    const raw: unknown = (role as { id: unknown }).id;
    if (typeof raw === 'number' && Number.isSafeInteger(raw)) {
      roleId = raw;
    } else if (typeof raw === 'string' && /^\d{1,9}$/.test(raw)) {
      roleId = Number(raw);
    }
  }
  if (roleId === null) {
    return null;
  }
  const roles = rolesFor(roleId);
  if (roles.length === 0) {
    return null;
  }
  const sessionId = claims.sessionId;
  return {
    kind: 'USER',
    userId: id,
    roleId,
    roles,
    sessionId:
      typeof sessionId === 'number' || typeof sessionId === 'string'
        ? sessionId
        : null,
    tokenExpiresAt: exp,
  };
}

/**
 * Xác minh Bearer JWT bằng AUTH_JWT_SECRET (nguồn phát hành: user-service, HS256).
 * - Không tin `x-user-id` / `x-user-role`: nếu `x-user-id` khác userId trong JWT -> 403.
 * - Secret chưa cấu hình -> 401 (fail closed).
 */
@Injectable()
export class BillingJwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(BillingJwtAuthGuard.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<BillingConfig, true>,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<BillingRequest>();
    const secret = this.configService.get('security', {
      infer: true,
    }).jwtSecret;
    if (!secret) {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'JWT_NOT_CONFIGURED',
        'Billing chưa cấu hình xác minh JWT; yêu cầu bị từ chối.',
      );
    }

    const header = readHeader(request.headers, 'authorization');
    const match = header ? BEARER_PATTERN.exec(header.trim()) : null;
    if (!match) {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'MISSING_JWT',
        'Thiếu hoặc sai định dạng Bearer JWT.',
      );
    }

    let payload: unknown;
    try {
      payload = this.jwtService.verify<Record<string, unknown>>(match[1], {
        secret,
        algorithms: ['HS256'],
        clockTolerance: JWT_CLOCK_TOLERANCE_SECONDS,
      });
    } catch (error: unknown) {
      const expired =
        error instanceof Error && error.name === 'TokenExpiredError';
      this.logger.debug(`JWT bị từ chối: ${expired ? 'expired' : 'invalid'}`);
      throw authError(
        HttpStatus.UNAUTHORIZED,
        expired ? 'JWT_EXPIRED' : 'INVALID_JWT',
        expired ? 'JWT đã hết hạn.' : 'JWT không hợp lệ.',
      );
    }

    const principal = toUserPrincipal(payload);
    if (!principal) {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'INVALID_JWT_CLAIMS',
        'JWT thiếu claim bắt buộc (id, role, exp).',
      );
    }

    const forwardedUserId = readHeader(request.headers, 'x-user-id');
    if (
      forwardedUserId !== undefined &&
      forwardedUserId !== String(principal.userId)
    ) {
      this.logger.warn(
        'Phát hiện x-user-id không khớp JWT (SPOOFED_IDENTITY_HEADER).',
      );
      throw authError(
        HttpStatus.FORBIDDEN,
        'SPOOFED_IDENTITY_HEADER',
        'Header định danh không khớp với JWT.',
      );
    }

    request.billingPrincipal = principal;
    return true;
  }
}
