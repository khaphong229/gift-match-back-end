import { SetMetadata } from '@nestjs/common';
import type {
  BillingRole,
  WebhookProvider,
} from '../guards/billing-request.type';

export const BILLING_ROLES_KEY = 'billing:roles';
export const BILLING_OWNERSHIP_KEY = 'billing:ownership';
export const BILLING_SERVICE_AUTH_KEY = 'billing:service-auth';
export const BILLING_WEBHOOK_KEY = 'billing:webhook';

export interface OwnershipSource {
  in: 'body' | 'query' | 'params';
  field: string;
}

export interface OwnershipOptions {
  /** Vị trí userId legacy (chỉ để tương thích): nếu có thì PHẢI khớp userId trong JWT. */
  sources: readonly OwnershipSource[];
  /** ADMIN (claim đã verify) được thao tác userId khác — chỉ bật cho endpoint ĐỌC. */
  allowAdmin: boolean;
}

export interface ServiceAuthOptions {
  /** Service được phép gọi. */
  services: readonly string[];
  /** Cho phép cờ legacy LOCAL (loopback, ngoài production) khi caller cũ chưa gửi token. */
  allowLegacyLocal: boolean;
}

export type WebhookProviderSelector = WebhookProvider | 'AUTO';

export const RequireRoles = (...roles: BillingRole[]) =>
  SetMetadata(BILLING_ROLES_KEY, roles);

export const OwnershipPolicy = (options: OwnershipOptions) =>
  SetMetadata(BILLING_OWNERSHIP_KEY, options);

export const ServiceAuthPolicy = (options: ServiceAuthOptions) =>
  SetMetadata(BILLING_SERVICE_AUTH_KEY, options);

export const WebhookProviderPolicy = (provider: WebhookProviderSelector) =>
  SetMetadata(BILLING_WEBHOOK_KEY, provider);
