import { inspect } from 'node:util';

/**
 * Bọc giá trị bí mật của payOS để không bao giờ lộ ra `JSON.stringify`, `console.log` hay stack trace.
 */
export class PayosSecret {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  reveal(): string {
    return this.#value;
  }

  get length(): number {
    return this.#value.length;
  }

  toString(): string {
    return '[REDACTED]';
  }

  toJSON(): string {
    return '[REDACTED]';
  }

  [inspect.custom](): string {
    return '[REDACTED]';
  }
}

export interface PayosConfig {
  /** Base URL API payOS (mặc định https://api-merchant.payos.vn). */
  baseUrl: string;
  /** Danh sách hostname HTTPS được phép (chống SSRF). */
  allowedHosts: readonly string[];
  /** Client ID kênh thanh toán (pay-in QR) của payOS. */
  clientId: string | null;
  /** API Key kênh thanh toán (pay-in QR) của payOS. */
  apiKey: PayosSecret | null;
  /** Checksum Key kênh thanh toán (ký tạo đơn & xác minh webhook thanh toán payOS). */
  checksumKey: PayosSecret | null;
  /** Đã cấu hình đầy đủ kênh thanh toán payOS hay chưa. */
  configured: boolean;
  /** Bật/tắt tích hợp chi hộ tự động (payout) qua payOS. */
  payoutEnabled: boolean;
  /** Tự động gọi chi hộ payOS ngay khi Admin duyệt đơn rút tiền. */
  payoutAutoOnApprove: boolean;
  /** Client ID kênh chi hộ (ưu tiên PAYOS_PAYOUT_CLIENT_ID, fallback PAYOS_CLIENT_ID). */
  payoutClientId: string | null;
  /** API Key kênh chi hộ (ưu tiên PAYOS_PAYOUT_API_KEY, fallback PAYOS_API_KEY). */
  payoutApiKey: PayosSecret | null;
  /** Checksum Key kênh chi hộ (ưu tiên PAYOS_PAYOUT_CHECKSUM_KEY, fallback PAYOS_CHECKSUM_KEY). */
  payoutChecksumKey: PayosSecret | null;
  /** Đã cấu hình đầy đủ kênh chi hộ payOS hay chưa. */
  payoutConfigured: boolean;
  /** Danh mục chi hộ gửi lên payOS Payout API v1 (mặc định ['withdrawal']). */
  payoutCategory: readonly string[];
  /** Tiền tố nội dung chuyển khoản chuẩn trên QR / lệnh chi hộ. */
  transferContentPrefix: string;
  /** URL mặc định khi khách hàng hoàn tất thanh toán trên trang checkout payOS. */
  defaultReturnUrl: string;
  /** URL mặc định khi khách hàng hủy trên trang checkout payOS. */
  defaultCancelUrl: string;
  /** Timeout mỗi HTTP request tới payOS (ms). */
  timeoutMs: number;
  /** Số lần retry tối đa cho các request đọc/đối soát an toàn (5xx/timeout/network). */
  maxRetries: number;
  /** Độ trễ cơ bản giữa các lần retry (ms). */
  retryBaseDelayMs: number;
}
