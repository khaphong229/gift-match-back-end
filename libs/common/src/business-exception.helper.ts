import { HttpException, HttpStatus } from '@nestjs/common';

export interface BusinessRuleErrorPayload {
  errorCode: string;
  message: string;
  details?: Record<string, unknown>;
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
