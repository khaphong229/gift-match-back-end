import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  BILLING_OWNERSHIP_KEY,
  BILLING_ROLES_KEY,
  OwnershipOptions,
} from '../decorators/auth-metadata.decorator';
import { BillingRequest, BillingRole } from './billing-request.type';
import { authError } from './guard.util';

/**
 * RBAC: vai trò lấy từ claim JWT đã verify (KHÔNG từ header `x-user-role`).
 */
@Injectable()
export class BillingRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<
      BillingRole[] | undefined
    >(BILLING_ROLES_KEY, [context.getHandler(), context.getClass()]);
    if (!required || required.length === 0) {
      return true;
    }
    const principal = context
      .switchToHttp()
      .getRequest<BillingRequest>().billingPrincipal;
    if (!principal || principal.kind !== 'USER') {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'MISSING_JWT',
        'Yêu cầu đăng nhập.',
      );
    }
    if (!required.every((role) => principal.roles.includes(role))) {
      throw authError(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN_ROLE',
        'Tài khoản không có quyền thực hiện thao tác này.',
      );
    }
    return true;
  }
}

function readField(container: unknown, field: string): unknown {
  if (typeof container !== 'object' || container === null) {
    return undefined;
  }
  return (container as Record<string, unknown>)[field];
}

function parseUserId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Ownership: userId legacy trong body/query/params (nếu còn) phải khớp userId của JWT.
 * ADMIN chỉ được thao tác user khác khi endpoint bật `allowAdmin` (dùng cho endpoint đọc).
 * Gán `request.billingEffectiveUserId` cho handler.
 */
@Injectable()
export class BillingOwnershipGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<BillingRequest>();
    const principal = request.billingPrincipal;
    if (!principal || principal.kind !== 'USER') {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'MISSING_JWT',
        'Yêu cầu đăng nhập.',
      );
    }
    const options = this.reflector.getAllAndOverride<
      OwnershipOptions | undefined
    >(BILLING_OWNERSHIP_KEY, [context.getHandler(), context.getClass()]);
    request.billingEffectiveUserId = principal.userId;
    if (!options) {
      return true;
    }

    const containers: Record<'body' | 'query' | 'params', unknown> = {
      body: request.body as unknown,
      query: request.query as unknown,
      params: request.params as unknown,
    };
    const requested = new Set<number>();
    for (const source of options.sources) {
      const raw = readField(containers[source.in], source.field);
      if (raw === undefined || raw === null || raw === '') {
        continue;
      }
      const parsed = parseUserId(raw);
      if (parsed === null) {
        throw authError(
          HttpStatus.BAD_REQUEST,
          'INVALID_USER_ID',
          'userId không hợp lệ.',
        );
      }
      requested.add(parsed);
    }
    if (requested.size > 1) {
      throw authError(
        HttpStatus.BAD_REQUEST,
        'CONFLICTING_USER_ID',
        'userId khai báo ở nhiều vị trí không thống nhất.',
      );
    }
    const [target] = [...requested];
    if (target === undefined || target === principal.userId) {
      return true;
    }
    if (options.allowAdmin && principal.roles.includes('ADMIN')) {
      request.billingEffectiveUserId = target;
      return true;
    }
    throw authError(
      HttpStatus.FORBIDDEN,
      'FORBIDDEN_CROSS_USER_ACCESS',
      'Không được truy cập dữ liệu của người dùng khác.',
    );
  }
}
