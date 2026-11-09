export interface ServiceTokenConfig {
  /** Tên service gọi vào Billing (vd. `matching-service`). */
  serviceName: string;
  /** SHA-256 của token nội bộ (không giữ token thô trong bộ nhớ cấu hình). */
  tokenDigest: Buffer;
}

export interface WebhookSecurityConfig {
  /** SHA-256 của SePay webhook API key (header `Authorization: Apikey <key>`), null = chưa cấu hình -> từ chối. */
  sepayApiKeyDigest: Buffer | null;
  /** PayOS checksum key (HMAC-SHA256), null = chưa cấu hình -> từ chối. */
  payosChecksumKey: string | null;
  /** Giới hạn kích thước body webhook (byte). */
  maxBodyBytes: number;
  /** Cửa sổ thời gian chấp nhận webhook theo timestamp provider (giây) [ĐỀ XUẤT]. */
  maxAgeSeconds: number;
  /** Độ lệch đồng hồ tối đa cho timestamp tương lai (giây). */
  maxFutureSkewSeconds: number;
  /**
   * Cờ cô lập mock webhook legacy (CHỈ local/test, CHỈ loopback, CHỈ trên /api/v1/payments/webhook).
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
