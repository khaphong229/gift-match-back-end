import type { Request } from 'express';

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

export type WebhookProvider = 'SEPAY' | 'PAYOS';

export interface VerifiedWebhookContext {
  provider: WebhookProvider;
  /** Định danh sự kiện của provider (dùng cho dedupe/inbox ở bước xử lý thanh toán). */
  eventId: string | null;
  providerTimestamp: Date;
  verifiedAt: Date;
}

export type BillingRequest = Request & {
  billingPrincipal?: BillingPrincipal;
  /** userId hiệu lực sau khi kiểm tra ownership (mặc định = principal.userId). */
  billingEffectiveUserId?: number;
  billingWebhook?: VerifiedWebhookContext;
};
