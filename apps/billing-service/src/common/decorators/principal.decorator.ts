import {
  createParamDecorator,
  ExecutionContext,
  InternalServerErrorException,
} from '@nestjs/common';
import type {
  BillingRequest,
  BillingServicePrincipal,
  BillingUserPrincipal,
  VerifiedWebhookContext,
} from '../guards/billing-request.type';

function requestOf(ctx: ExecutionContext): BillingRequest {
  return ctx.switchToHttp().getRequest<BillingRequest>();
}

/** Principal USER đã verify từ JWT (chỉ dùng sau BillingJwtAuthGuard). */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): BillingUserPrincipal => {
    const principal = requestOf(ctx).billingPrincipal;
    if (!principal || principal.kind !== 'USER') {
      throw new InternalServerErrorException({
        errorCode: 'AUTH_GUARD_MISSING',
        message: 'Endpoint thiếu guard JWT.',
      });
    }
    return principal;
  },
);

/** userId hiệu lực sau ownership check (mặc định = userId trong JWT). */
export const EffectiveUserId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): number => {
    const request = requestOf(ctx);
    const principal = request.billingPrincipal;
    if (!principal || principal.kind !== 'USER') {
      throw new InternalServerErrorException({
        errorCode: 'AUTH_GUARD_MISSING',
        message: 'Endpoint thiếu guard JWT.',
      });
    }
    return request.billingEffectiveUserId ?? principal.userId;
  },
);

/** Principal SERVICE đã xác thực (chỉ dùng sau BillingServiceAuthGuard). */
export const CurrentService = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): BillingServicePrincipal => {
    const principal = requestOf(ctx).billingPrincipal;
    if (!principal || principal.kind !== 'SERVICE') {
      throw new InternalServerErrorException({
        errorCode: 'AUTH_GUARD_MISSING',
        message: 'Endpoint thiếu guard SERVICE.',
      });
    }
    return principal;
  },
);

/** Ngữ cảnh webhook đã verify chữ ký (chỉ dùng sau WebhookSignatureGuard). */
export const VerifiedWebhook = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): VerifiedWebhookContext => {
    const webhook = requestOf(ctx).billingWebhook;
    if (!webhook) {
      throw new InternalServerErrorException({
        errorCode: 'AUTH_GUARD_MISSING',
        message: 'Endpoint thiếu guard chữ ký webhook.',
      });
    }
    return webhook;
  },
);
