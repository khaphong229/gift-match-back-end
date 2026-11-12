import { TingeeSecret } from './tingee-config.type';

export interface ServiceTokenConfig {
  /** Tên service gọi vào Billing (vd. `matching-service`). */
  serviceName: string;
  /** SHA-256 của token nội bộ (không giữ token thô trong bộ nhớ cấu hình). */
  tokenDigest: Buffer;
}

export interface WebhookSecurityConfig {
  /** Giới hạn kích thước body webhook (byte). */
  maxBodyBytes: number;
  /** Cửa sổ thời gian chấp nhận webhook theo timestamp provider Tingee (giây). */
  maxAgeSeconds: number;
  /** Độ lệch đồng hồ tối đa cho timestamp tương lai (giây). */
  maxFutureSkewSeconds: number;
  /** Client ID kỳ vọng cho chữ ký webhook Tingee (ưu tiên `TINGEE_WEBHOOK_CLIENT_ID`, fallback `TINGEE_CLIENT_ID`). */
  tingeeWebhookClientId: string | null;
  /** Secret xác minh chữ ký HMAC-SHA512 cho webhook Tingee (ưu tiên `TINGEE_WEBHOOK_SECRET_TOKEN`, fallback `TINGEE_SECRET_TOKEN`). */
  tingeeWebhookSecretToken: TingeeSecret | null;
  /**
   * Cờ cô lập mock webhook local/test (CHỈ ngoài production, CHỈ loopback).
   * Production bật cờ -> không khởi động (fail closed).
   */
  allowLegacyMockWebhook?: boolean;
}

export interface SecurityConfig {
  /**
   * Secret xác minh JWT do user-service phát hành (AUTH_JWT_SECRET, HS256).
   * null (chỉ ngoài production) = chưa cấu hình -> mọi endpoint JWT bị từ chối (fail closed).
   */
  jwtSecret: string | null;
  /** true nếu secret là placeholder/yếu (chỉ cho phép ngoài production). */
  jwtSecretIsWeak: boolean;
  /** Token nội bộ cho từng service gọi vào Billing (BILLING_INTERNAL_SERVICE_TOKENS). */
  serviceTokens: readonly ServiceTokenConfig[];
  /**
   * Cờ tương thích LOCAL: cho phép SVC-1/SVC-3 cũ (chưa gửi token) gọi endpoint SERVICE
   * CHỈ từ loopback, CHỈ ngoài production. Production bật cờ -> không khởi động.
   */
  allowLegacyUnauthenticatedServiceCalls: boolean;
  webhook: WebhookSecurityConfig;
  /** Host được phép cho returnUrl/cancelUrl (chống open redirect/SSRF). */
  returnUrlAllowedHosts: readonly string[];
}
