import type { Request } from 'express';
import type { TingeeUrlValidationResponse } from '../../modules/tingee/tingee.types';

/** Vai trò suy ra từ claim `role.id` trong JWT do user-service ký (RoleEnum: admin=1, user=2). */
export type BillingRole = 'ADMIN' | 'USER';

export const USER_SERVICE_ROLE_IDS = {
  admin: 1,
  user: 2,
} as const;

export interface BillingUserPrincipal {
  kind: 'USER';
  /** Lấy DUY NHẤT từ JWT đã verify (không bao giờ từ body/query/header). */
  userId: number;
  roleId: number;
  roles: readonly BillingRole[];
  sessionId: string | number | null;
  /** Unix seconds. */
  tokenExpiresAt: number;
}

export interface BillingServicePrincipal {
  kind: 'SERVICE';
  serviceName: string;
  /** true = đi qua cờ legacy local (không có token). */
  legacy: boolean;
}

export type BillingPrincipal = BillingUserPrincipal | BillingServicePrincipal;

export type WebhookProvider = 'TINGEE' | 'LEGACY_MOCK';

export interface VerifiedWebhookContext {
  provider: WebhookProvider;
  /** Định danh sự kiện của provider (dùng cho dedupe/inbox ở bước xử lý thanh toán). */
  eventId: string | null;
  providerTimestamp: Date;
  verifiedAt: Date;
  /** Chuỗi raw body đã được xác minh chữ ký (dùng cho hash inbox & chống lệch parser). */
  rawBodyText?: string;
  /** SHA-256 hex (64 ký tự) của rawBodyText. */
  payloadHash?: string;
  /** Merchant / clientId đã xác minh (nếu có). */
  merchantId?: string | null;
}

export type BillingRequest = Request & {
  /** Raw bytes của HTTP body trước khi JSON.parse (dùng để verify HMAC trên raw body). */
  rawBody?: Buffer | string;
  billingPrincipal?: BillingPrincipal;
  /** userId hiệu lực sau khi kiểm tra ownership (mặc định = principal.userId). */
  billingEffectiveUserId?: number;
  billingWebhook?: VerifiedWebhookContext;
  /** Kết quả challenge xác thực URL webhook Tingee (`plainToken` + `encryptedToken` HMAC-SHA256). */
  billingWebhookUrlValidation?: TingeeUrlValidationResponse;
};
