import { inspect } from 'node:util';

export type TingeeEnvironment = 'uat' | 'production';
export type TingeeApiVersion = 'v1';

const SECRET_STORE = new WeakMap<TingeeSecret, string>();

/**
 * Bao bọc secret của Tingee: giá trị thật KHÔNG nằm trên property enumerable,
 * `JSON.stringify`, `String()` và `util.inspect` đều trả `[REDACTED]`.
 * Chỉ signer gọi `reveal()` ngay tại thời điểm tính HMAC.
 */
export class TingeeSecret {
  constructor(value: string) {
    SECRET_STORE.set(this, value);
  }

  reveal(): string {
    const value = SECRET_STORE.get(this);
    if (value === undefined) {
      throw new Error('Tingee secret is not available');
    }
    return value;
  }

  get length(): number {
    return SECRET_STORE.get(this)?.length ?? 0;
  }

  toJSON(): string {
    return '[REDACTED]';
  }

  toString(): string {
    return '[REDACTED]';
  }

  [inspect.custom](): string {
    return 'TingeeSecret([REDACTED])';
  }
}

export interface TingeeVietQrConfig {
  /** `true` khi đủ credentials Tingee + thông tin tài khoản/ngân hàng nhận VietQR. */
  enabled: boolean;
  /** Mã/tên ngân hàng nhận tiền trên Tingee (ví dụ: `MB`, `VCB`, `BIDV`). */
  bankName: string | null;
  /** Mã BIN ngân hàng nhận tiền (6..12 chữ số, tùy chọn). */
  bankBin: string | null;
  /** Số tài khoản / VA thụ hưởng đã liên kết Tingee để sinh Dynamic VietQR. */
  accountNumber: string | null;
  /** Tiền tố cố định cho nội dung chuyển khoản chuẩn NAPAS 247 (mặc định `GIFTMATCH`). */
  transferContentPrefix: string;
}

export interface TingeePayoutConfig {
  /** `true` khi bật chi hộ tự động qua Tingee Direct Link và đủ thông tin tài khoản nguồn. */
  enabled: boolean;
  /** Mã BIN ngân hàng tài khoản trích nợ chi hộ của merchant. */
  bankBin: string | null;
  /** Số tài khoản trích nợ chi hộ của merchant (bọc `TingeeSecret` để không lộ qua log/JSON). */
  debitAccountNumber: TingeeSecret | null;
  /** Bản che của tài khoản nguồn chi hộ (`****1234`) phục vụ kiểm tra vận hành an toàn. */
  maskedDebitAccount: string | null;
  /** Tự động gọi chi hộ Tingee ngay khi Admin `approve` yêu cầu rút Coin (mặc định `true`). */
  autoDispatchOnApprove: boolean;
}

/**
 * Cấu hình typed cho Tingee Open API (namespace `tingee`).
 * - `configured=false` khi thiếu client id/secret ⇒ mọi lời gọi provider fail closed.
 */
export interface TingeeConfig {
  configured: boolean;
  environment: TingeeEnvironment;
  apiVersion: TingeeApiVersion;
  baseUrl: string;
  allowedHosts: readonly string[];
  clientId: string | null;
  secretToken: TingeeSecret | null;
  timeoutMs: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  vietQr: TingeeVietQrConfig;
  payout: TingeePayoutConfig;
}
