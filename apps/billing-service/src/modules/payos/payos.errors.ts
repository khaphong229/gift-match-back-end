import { maskSensitiveText } from '../../common/utils/log-mask.util';
import { PayosEndpointName } from './payos.types';

/**
 * Phân loại lỗi gọi payOS API:
 * - NETWORK / TIMEOUT / HTTP_5XX: có thể retry có giới hạn cho request đọc/đối soát an toàn.
 * - HTTP_4XX / BUSINESS (HTTP 200 nhưng code !== "00"): KHÔNG retry.
 * - INVALID_RESPONSE: payload không đúng schema -> coi kết quả chưa rõ.
 * - NOT_CONFIGURED / UNSAFE_URL: fail closed.
 */
export type PayosErrorKind =
  | 'NETWORK'
  | 'TIMEOUT'
  | 'HTTP_5XX'
  | 'HTTP_4XX'
  | 'BUSINESS'
  | 'INVALID_RESPONSE'
  | 'NOT_CONFIGURED'
  | 'UNSAFE_URL';

const RETRYABLE_KINDS: ReadonlySet<PayosErrorKind> = new Set([
  'NETWORK',
  'TIMEOUT',
  'HTTP_5XX',
]);

/** Các loại lỗi mà payOS có thể đã tiếp nhận/xử lý lệnh (không được tự ý hoàn tiền khi chưa đối soát). */
const OUTCOME_UNKNOWN_KINDS: ReadonlySet<PayosErrorKind> = new Set([
  'NETWORK',
  'TIMEOUT',
  'HTTP_5XX',
  'INVALID_RESPONSE',
]);

const MAX_PROVIDER_MESSAGE_LENGTH = 200;

export function sanitizePayosMessage(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return null;
  }
  return maskSensitiveText(raw.trim()).slice(0, MAX_PROVIDER_MESSAGE_LENGTH);
}

export interface PayosErrorDetails {
  kind: PayosErrorKind;
  endpoint: PayosEndpointName | null;
  httpStatus?: number | null;
  providerCode?: string | null;
  providerMessage?: string | null;
  attempts?: number;
}

export class PayosError extends Error {
  readonly kind: PayosErrorKind;
  readonly endpoint: PayosEndpointName | null;
  readonly httpStatus: number | null;
  readonly providerCode: string | null;
  readonly providerMessage: string | null;
  readonly attempts: number;

  constructor(details: PayosErrorDetails) {
    const providerMessage = sanitizePayosMessage(details.providerMessage);
    super(
      `payOS ${details.endpoint ?? 'client'} lỗi ${details.kind}` +
        (details.httpStatus ? ` (HTTP ${details.httpStatus})` : '') +
        (details.providerCode ? ` code=${details.providerCode}` : ''),
    );
    this.name = 'PayosError';
    this.kind = details.kind;
    this.endpoint = details.endpoint;
    this.httpStatus = details.httpStatus ?? null;
    this.providerCode = details.providerCode ?? null;
    this.providerMessage = providerMessage;
    this.attempts = details.attempts ?? 1;
  }

  get retryable(): boolean {
    return RETRYABLE_KINDS.has(this.kind);
  }

  get outcomeUnknown(): boolean {
    return OUTCOME_UNKNOWN_KINDS.has(this.kind);
  }

  withAttempts(attempts: number): PayosError {
    return new PayosError({
      kind: this.kind,
      endpoint: this.endpoint,
      httpStatus: this.httpStatus,
      providerCode: this.providerCode,
      providerMessage: this.providerMessage,
      attempts,
    });
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      kind: this.kind,
      endpoint: this.endpoint,
      httpStatus: this.httpStatus,
      providerCode: this.providerCode,
      providerMessage: this.providerMessage,
      attempts: this.attempts,
      retryable: this.retryable,
      outcomeUnknown: this.outcomeUnknown,
    };
  }
}

export class PayosTransportError extends Error {
  constructor(readonly kind: 'NETWORK' | 'TIMEOUT') {
    super(`payOS transport ${kind}`);
    this.name = 'PayosTransportError';
  }
}
