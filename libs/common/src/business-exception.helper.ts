import { HttpException, HttpStatus } from '@nestjs/common';

export const DOWNSTREAM_ERROR_PASSTHROUGH_HEADER =
  'x-downstream-error-passthrough';

const PASSTHROUGH_HTTP_EXCEPTION_SYMBOL = Symbol.for(
  'giftmatch.http.downstreamPassthrough',
);

export interface BusinessRuleErrorPayload {
  errorCode: string;
  message: string;
  details?: Record<string, unknown>;
}

/**
 * Đánh dấu một `HttpException` (ví dụ `502`/`503`/`504` do nhà cung cấp bên thứ ba hoặc cấu hình)
 * là lỗi chủ đích từ microservice đang khỏe mạnh: `GlobalHttpExceptionFilter` sẽ gắn header
 * `x-downstream-error-passthrough: true` để `ResilientHttpService` chuyển nguyên vẹn mã lỗi
 * về cho client mà không retry trùng và không mở Circuit Breaker oan cho toàn bộ service.
 */
export function markPassthroughHttpException<T extends HttpException>(
  exception: T,
): T {
  Object.defineProperty(exception, PASSTHROUGH_HTTP_EXCEPTION_SYMBOL, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return exception;
}

export function isPassthroughHttpException(exception: unknown): boolean {
  if (!(exception instanceof HttpException)) {
    return false;
  }
  return Reflect.get(exception, PASSTHROUGH_HTTP_EXCEPTION_SYMBOL) === true;
}

export function throwBusinessRuleError(
  status:
    | HttpStatus.BAD_REQUEST
    | HttpStatus.FORBIDDEN
    | HttpStatus.NOT_FOUND
    | HttpStatus.CONFLICT
    | HttpStatus.UNPROCESSABLE_ENTITY
    | HttpStatus.TOO_MANY_REQUESTS,
  errorCode: string,
  message: string,
  details?: Record<string, unknown>,
): never {
  const payload: BusinessRuleErrorPayload = {
    errorCode,
    message,
    ...(details ? { details } : {}),
  };
  throw new HttpException(payload, status);
}
