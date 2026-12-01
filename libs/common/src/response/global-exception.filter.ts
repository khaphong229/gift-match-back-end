import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ApiErrorDetail, ApiErrorResponse } from './api-response.interface';
import {
  DOWNSTREAM_ERROR_PASSTHROUGH_HEADER,
  isPassthroughHttpException,
} from '../business-exception.helper';

interface RequestLike {
  url?: string;
}

interface ResponseLike {
  status(code: number): this;
  json(body: unknown): void;
  setHeader?(name: string, value: string): void;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBypassedUrl(url?: string): boolean {
  if (!url) {
    return false;
  }
  const cleanUrl = url.split('?')[0].toLowerCase();
  return (
    cleanUrl === '/health' ||
    cleanUrl.startsWith('/health/') ||
    cleanUrl === '/docs' ||
    cleanUrl.startsWith('/docs/') ||
    cleanUrl === '/'
  );
}

function resolveHttpErrorCode(status: number): string {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return 'BAD_REQUEST';
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHORIZED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.NOT_FOUND:
      return 'NOT_FOUND';
    case HttpStatus.CONFLICT:
      return 'CONFLICT';
    case HttpStatus.UNPROCESSABLE_ENTITY:
      return 'UNPROCESSABLE_ENTITY';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'TOO_MANY_REQUESTS';
    case HttpStatus.BAD_GATEWAY:
      return 'BAD_GATEWAY';
    case HttpStatus.SERVICE_UNAVAILABLE:
      return 'SERVICE_UNAVAILABLE';
    case HttpStatus.GATEWAY_TIMEOUT:
      return 'GATEWAY_TIMEOUT';
    default:
      return 'INTERNAL_SERVER_ERROR';
  }
}

@Catch()
export class GlobalHttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalHttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<ResponseLike>();
    const request = ctx.getRequest<RequestLike>();
    const requestUrl = request?.url ?? '';

    if (
      exception instanceof HttpException &&
      isPassthroughHttpException(exception)
    ) {
      response.setHeader?.(DOWNSTREAM_ERROR_PASSTHROUGH_HEADER, 'true');
    }

    // Bỏ qua chuẩn hóa lỗi đối với các route đặc thù (/health, /docs)
    if (isBypassedUrl(requestUrl) && exception instanceof HttpException) {
      const status = exception.getStatus();
      response.status(status).json(exception.getResponse());
      return;
    }

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    let errorCode = resolveHttpErrorCode(status);
    let message = 'Đã có lỗi hệ thống xảy ra, vui lòng thử lại sau.';
    let details: Record<string, unknown> | string[] | undefined;

    if (exception instanceof HttpException) {
      const res = exception.getResponse();
      if (typeof res === 'string') {
        message = res;
      } else if (isObject(res)) {
        if (typeof res.errorCode === 'string' && res.errorCode.trim() !== '') {
          errorCode = res.errorCode.trim();
        }

        // Trường hợp class-validator ném danh sách lỗi validation dạng mảng
        if (Array.isArray(res.message)) {
          errorCode = 'VALIDATION_ERROR';
          message = 'Dữ liệu đầu vào không hợp lệ.';
          details = res.message as string[];
        } else if (typeof res.message === 'string') {
          message = res.message;
        }

        // Trường hợp ném errors dạng object { email: 'Email đã tồn tại', ... }
        if (isObject(res.errors)) {
          const firstError = Object.values(res.errors).find(
            (v) => typeof v === 'string' && v.trim().length > 0,
          ) as string | undefined;
          if (firstError) {
            message = firstError;
          }
          details = res.errors as Record<string, unknown>;
        } else if (isObject(res.details)) {
          details = res.details as Record<string, unknown>;
        }
      }
    } else {
      const errorStack =
        exception instanceof Error ? exception.stack : String(exception);
      this.logger.error(`Unhandled error tại ${requestUrl}: ${errorStack}`);
    }

    const errorDetail: ApiErrorDetail = {
      errorCode,
      message,
      ...(details !== undefined ? { details } : {}),
    };

    const errorResponse: ApiErrorResponse = {
      success: false,
      statusCode: status,
      error: errorDetail,
      path: requestUrl,
    };

    response.status(status).json(errorResponse);
  }
}
