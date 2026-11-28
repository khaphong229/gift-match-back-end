import { PayosError } from '../../payos/payos.errors';

export type MappedPayosErrorCategory =
  | 'NOT_CONFIGURED'
  | 'TRANSIENT_UNKNOWN_OUTCOME'
  | 'DETERMINISTIC_REJECTED'
  | 'INVALID_PROVIDER_RESPONSE';

export interface MappedPayosError {
  errorCode: string;
  category: MappedPayosErrorCategory;
  httpStatus: number;
  retryable: boolean;
  outcomeUnknown: boolean;
  providerCode: string | null;
  providerMessage: string | null;
}

/**
 * Chuẩn hóa lỗi payOS sang mã lỗi nội bộ GiftMatch an toàn (không lộ secret).
 */
export function mapPayosError(error: unknown): MappedPayosError {
  if (!(error instanceof PayosError)) {
    return {
      errorCode: 'PAYOS_UPSTREAM_ERROR',
      category: 'TRANSIENT_UNKNOWN_OUTCOME',
      httpStatus: 502,
      retryable: true,
      outcomeUnknown: true,
      providerCode: null,
      providerMessage:
        error instanceof Error ? error.message.slice(0, 180) : null,
    };
  }

  switch (error.kind) {
    case 'NOT_CONFIGURED':
    case 'UNSAFE_URL':
      return {
        errorCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
        category: 'NOT_CONFIGURED',
        httpStatus: 503,
        retryable: false,
        outcomeUnknown: false,
        providerCode: error.providerCode,
        providerMessage: error.providerMessage,
      };
    case 'TIMEOUT':
      return {
        errorCode: 'PAYOS_TIMEOUT',
        category: 'TRANSIENT_UNKNOWN_OUTCOME',
        httpStatus: 504,
        retryable: true,
        outcomeUnknown: true,
        providerCode: error.providerCode,
        providerMessage: error.providerMessage,
      };
    case 'NETWORK':
    case 'HTTP_5XX':
      return {
        errorCode: 'PAYOS_UNAVAILABLE',
        category: 'TRANSIENT_UNKNOWN_OUTCOME',
        httpStatus: 502,
        retryable: true,
        outcomeUnknown: true,
        providerCode: error.providerCode,
        providerMessage: error.providerMessage,
      };
    case 'INVALID_RESPONSE':
      return {
        errorCode: 'PAYOS_INVALID_RESPONSE',
        category: 'INVALID_PROVIDER_RESPONSE',
        httpStatus: 502,
        retryable: false,
        outcomeUnknown: true,
        providerCode: error.providerCode,
        providerMessage: error.providerMessage,
      };
    case 'HTTP_4XX':
    case 'BUSINESS':
    default:
      return {
        errorCode: 'PAYOS_REJECTED',
        category: 'DETERMINISTIC_REJECTED',
        httpStatus: 422,
        retryable: false,
        outcomeUnknown: false,
        providerCode: error.providerCode,
        providerMessage: error.providerMessage,
      };
  }
}
