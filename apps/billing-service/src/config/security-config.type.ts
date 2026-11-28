import { PayosSecret } from './payos-config.type';

export interface ServiceTokenConfig {
  /** Tên service gọi vào Billing (vd. `matching-service`). */
  serviceName: string;
  /** SHA-256 của token nội bộ (không giữ token thô trong bộ nhớ cấu hình). */
  tokenDigest: Buffer;
}

export interface WebhookSecurityConfig {
  /** Giới hạn kích thước body webhook (byte). */
  maxBodyBytes: number;
  /** Cửa sổ thời gian tối đa của giao dịch webhook (giây, phục vụ kiểm tra chống replay nếu có). */
  maxAgeSeconds: number;
  /** Độ lệch đồng hồ tối đa cho timestamp tương lai (giây). */
  maxFutureSkewSeconds: number;
  /** Checksum Key xác minh chữ ký HMAC-SHA256 cho Webhook thanh toán payOS (`PAYOS_CHECKSUM_KEY`). */
  payosChecksumKey: PayosSecret | null;
  /** Checksum Key xác minh chữ ký HMAC-SHA256 cho Webhook chi hộ payOS (`PAYOS_PAYOUT_CHECKSUM_KEY`, fallback `PAYOS_CHECKSUM_KEY`). */
  payosPayoutChecksumKey: PayosSecret | null;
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
