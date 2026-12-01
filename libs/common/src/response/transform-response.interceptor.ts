import {
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import {
  ApiSuccessResponse,
  BYPASS_RESPONSE_TRANSFORM_KEY,
  PaginationMeta,
  RESPONSE_MESSAGE_KEY,
} from './api-response.interface';

interface ResponseLike {
  statusCode?: number;
}

interface RequestLike {
  url?: string;
}

interface MetaPayloadHolder {
  meta?: PaginationMeta;
  data?: unknown;
  items?: unknown;
  message?: string;
  success?: boolean;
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

@Injectable()
export class TransformResponseInterceptor<T> implements NestInterceptor<
  T,
  ApiSuccessResponse<unknown> | T
> {
  constructor(private readonly reflector: Reflector) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ApiSuccessResponse<unknown> | T> {
    const isBypassedByDecorator = Boolean(
      this.reflector.getAllAndOverride<boolean>(BYPASS_RESPONSE_TRANSFORM_KEY, [
        context.getHandler(),
        context.getClass(),
      ]),
    );

    const httpContext = context.switchToHttp();
    const req = httpContext.getRequest<RequestLike>();

    if (isBypassedByDecorator || isBypassedUrl(req?.url)) {
      return next.handle();
    }

    const res = httpContext.getResponse<ResponseLike>();
    const statusCode = res?.statusCode ?? HttpStatus.OK;

    const customMessage = this.reflector.getAllAndOverride<string>(
      RESPONSE_MESSAGE_KEY,
      [context.getHandler(), context.getClass()],
    );

    return next.handle().pipe(
      map((resData: unknown): ApiSuccessResponse<unknown> | T => {
        // Tránh wrap 2 lần nếu payload đã đúng chuẩn ApiSuccessResponse
        if (
          isObject(resData) &&
          resData.success === true &&
          'statusCode' in resData &&
          'data' in resData
        ) {
          return resData as unknown as ApiSuccessResponse<unknown>;
        }

        let finalData: unknown = resData;
        let finalMeta: PaginationMeta | undefined;
        let finalMessage = customMessage ?? 'Thành công';

        // Hỗ trợ trường hợp trả về { items: [...], meta: {...} } hoặc { data: [...], meta: {...} }
        if (isObject(resData)) {
          const holder = resData as MetaPayloadHolder;
          if (holder.meta && isObject(holder.meta)) {
            finalMeta = holder.meta;
            finalData =
              holder.data !== undefined
                ? holder.data
                : holder.items !== undefined
                  ? holder.items
                  : resData;
          }
          if (!customMessage && typeof holder.message === 'string') {
            finalMessage = holder.message;
          }
        }

        const responsePayload: ApiSuccessResponse<unknown> = {
          success: true,
          statusCode,
          message: finalMessage,
          data: finalData,
          ...(finalMeta ? { meta: finalMeta } : {}),
        };

        return responsePayload;
      }),
    );
  }
}
