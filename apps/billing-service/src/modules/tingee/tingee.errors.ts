import { maskSensitiveText } from '../../common/utils/log-mask.util';
import { TingeeEndpointName } from './tingee.types';

/**
 * Phân loại lỗi provider:
 * - NETWORK / TIMEOUT / HTTP_5XX: có thể retry (bounded) với endpoint an toàn.
 * - HTTP_4XX / BUSINESS (HTTP 200 nhưng code != "00"): KHÔNG retry.
 * - INVALID_RESPONSE: body không đúng schema ⇒ không retry, coi kết quả là chưa rõ.
 * - NOT_CONFIGURED / UNSAFE_URL: lỗi cấu hình, fail closed.
 */
export type TingeeErrorKind =
  | 'NETWORK'
  | 'TIMEOUT'
  | 'HTTP_5XX'
  | 'HTTP_4XX'
  | 'BUSINESS'
  | 'INVALID_RESPONSE'
  | 'NOT_CONFIGURED'
  | 'UNSAFE_URL';

const RETRYABLE_KINDS: ReadonlySet<TingeeErrorKind> = new Set([
  'NETWORK',
  'TIMEOUT',
  'HTTP_5XX',
]);

/** Các lỗi mà provider CÓ THỂ đã xử lý request (không biết đã trừ tiền hay chưa). */
const OUTCOME_UNKNOWN_KINDS: ReadonlySet<TingeeErrorKind> = new Set([
  'NETWORK',
  'TIMEOUT',
  'HTTP_5XX',
  'INVALID_RESPONSE',
]);

const MAX_PROVIDER_MESSAGE_LENGTH = 200;

export function sanitizeProviderMessage(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return null;
  }
  return maskSensitiveText(raw.trim()).slice(0, MAX_PROVIDER_MESSAGE_LENGTH);
}

export interface TingeeErrorDetails {
  kind: TingeeErrorKind;
  endpoint: TingeeEndpointName | null;
  httpStatus?: number | null;
  providerCode?: string | null;
  providerMessage?: string | null;
  attempts?: number;
}

/**
 * Lỗi Tingee: message/metadata KHÔNG chứa secret, chữ ký, client id, tokenRef hay header.
 */
export class TingeeError extends Error {
  readonly kind: TingeeErrorKind;
  readonly endpoint: TingeeEndpointName | null;
  readonly httpStatus: number | null;
  readonly providerCode: string | null;
  readonly providerMessage: string | null;
  readonly attempts: number;

  constructor(details: TingeeErrorDetails) {
    const providerMessage = sanitizeProviderMessage(details.providerMessage);
    super(
      `Tingee ${details.endpoint ?? 'client'} lỗi ${details.kind}` +
        (details.httpStatus ? ` (HTTP ${details.httpStatus})` : '') +
        (details.providerCode ? ` code=${details.providerCode}` : ''),
    );
    this.name = 'TingeeError';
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

  withAttempts(attempts: number): TingeeError {
    return new TingeeError({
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

/** Lỗi tầng transport (trước khi có HTTP response). */
export class TingeeTransportError extends Error {
  constructor(readonly kind: 'NETWORK' | 'TIMEOUT') {
    super(`Tingee transport ${kind}`);
    this.name = 'TingeeTransportError';
  }
}
