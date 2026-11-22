import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { TingeeError } from '../../tingee/tingee.errors';

/**
 * Map lỗi Tingee sang HttpException an toàn (không lộ header/secret/chữ ký/tokenRef).
 */
export function toTingeeHttpException(error: unknown): unknown {
  if (!(error instanceof TingeeError)) {
    return error;
  }
  switch (error.kind) {
    case 'NOT_CONFIGURED':
    case 'UNSAFE_URL':
      return new ServiceUnavailableException({
        errorCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
        message: 'Cổng thanh toán Tingee chưa được cấu hình hợp lệ.',
      });
    case 'BUSINESS':
    case 'HTTP_4XX': {
      const detail =
        typeof error.providerMessage === 'string' &&
        error.providerMessage.trim().length > 0
          ? `: ${error.providerMessage.trim()}`
          : '.';
      return new BadGatewayException({
        errorCode: 'PAYMENT_PROVIDER_REJECTED',
        message: `Cổng thanh toán Tingee từ chối yêu cầu${detail}`,
        providerCode: error.providerCode,
      });
    }
    case 'TIMEOUT':
      return new GatewayTimeoutException({
        errorCode: 'PAYMENT_PROVIDER_TIMEOUT',
        message: 'Cổng thanh toán Tingee phản hồi quá thời gian.',
      });
    default:
      return new ServiceUnavailableException({
        errorCode: 'PAYMENT_PROVIDER_UNAVAILABLE',
        message: 'Cổng thanh toán Tingee tạm thời không khả dụng.',
      });
  }
}

export function rethrowAsHttp(error: unknown): never {
  const mapped = toTingeeHttpException(error);
  if (mapped instanceof HttpException || mapped instanceof Error) {
    throw mapped;
  }
  throw new ServiceUnavailableException({
    errorCode: 'PAYMENT_PROVIDER_UNAVAILABLE',
    message: 'Cổng thanh toán Tingee tạm thời không khả dụng.',
  });
}
