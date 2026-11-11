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
}
