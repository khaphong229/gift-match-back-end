import { applyDecorators, UseGuards, UseInterceptors } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiHeader,
  ApiPayloadTooLargeResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { BillingJwtAuthGuard } from '../guards/jwt-auth.guard';
import {
  BillingOwnershipGuard,
  BillingRolesGuard,
} from '../guards/roles-ownership.guard';
import {
  BillingServiceAuthGuard,
  SERVICE_NAME_HEADER,
  SERVICE_TOKEN_HEADER,
} from '../guards/service-auth.guard';
import { WebhookSignatureGuard } from '../guards/webhook-signature.guard';
import { BillingAuditRequestContextInterceptor } from '../utils/audit-request-context.util';
import {
  OwnershipPolicy,
  OwnershipSource,
  RequireRoles,
  ServiceAuthPolicy,
  WebhookProviderPolicy,
  WebhookProviderSelector,
} from './auth-metadata.decorator';

export interface UserAuthOptions {
  /** Vị trí userId legacy cần khớp JWT. */
  ownership?: readonly OwnershipSource[];
  /** ADMIN được xem dữ liệu user khác (chỉ endpoint đọc). */
  allowAdmin?: boolean;
}

/** Endpoint USER: Bearer JWT + ownership (userId lấy từ JWT). */
export function UserAuth(options: UserAuthOptions = {}) {
  return applyDecorators(
    OwnershipPolicy({
      sources: options.ownership ?? [],
      allowAdmin: options.allowAdmin ?? false,
    }),
    UseGuards(BillingJwtAuthGuard, BillingRolesGuard, BillingOwnershipGuard),
    UseInterceptors(BillingAuditRequestContextInterceptor),
    ApiBearerAuth(),
    ApiUnauthorizedResponse({
      description: 'Thiếu/sai JWT (MISSING_JWT, INVALID_JWT, JWT_EXPIRED)',
    }),
    ApiForbiddenResponse({
      description: 'Truy cập dữ liệu người khác hoặc header định danh giả mạo',
    }),
  );
}

/** Endpoint ADMIN: vai trò từ claim JWT đã verify. */
export function AdminAuth() {
  return applyDecorators(RequireRoles('ADMIN'), UserAuth({ allowAdmin: true }));
}

/** Endpoint SERVICE (service-to-service). */
export function ServiceAuth(
  services: readonly string[],
  options: { allowLegacyLocal?: boolean } = {},
) {
  return applyDecorators(
    ServiceAuthPolicy({
      services,
      allowLegacyLocal: options.allowLegacyLocal ?? false,
    }),
    UseGuards(BillingServiceAuthGuard),
    UseInterceptors(BillingAuditRequestContextInterceptor),
    ApiHeader({
      name: SERVICE_NAME_HEADER,
      required: true,
      description: `Service gọi: ${services.join(', ')}`,
    }),
    ApiHeader({
      name: SERVICE_TOKEN_HEADER,
      required: true,
      description: 'Token nội bộ của service',
    }),
    ApiUnauthorizedResponse({ description: 'Thiếu/sai xác thực service' }),
    ApiForbiddenResponse({
      description: 'Service không được phép gọi endpoint này',
    }),
  );
}

/** Webhook payOS: xác minh chữ ký HMAC-SHA256 riêng bằng checksumKey, không dùng JWT. */
export function SignedWebhook(provider: WebhookProviderSelector = 'PAYOS') {
  return applyDecorators(
    WebhookProviderPolicy(provider),
    UseGuards(WebhookSignatureGuard),
    UseInterceptors(BillingAuditRequestContextInterceptor),
    ApiHeader({
      name: 'x-signature',
      required: false,
      description:
        'Chữ ký HMAC-SHA256 (tùy chọn trên header; webhook thanh toán payOS v2 truyền trong trường body.signature)',
    }),
    ApiUnauthorizedResponse({
      description:
        'Webhook thiếu chữ ký, chữ ký HMAC-SHA256 không hợp lệ hoặc chưa cấu hình PAYOS_CHECKSUM_KEY',
    }),
    ApiPayloadTooLargeResponse({ description: 'Payload vượt giới hạn' }),
  );
}
