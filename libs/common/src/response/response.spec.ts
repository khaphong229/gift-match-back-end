import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { of } from 'rxjs';
import {
  DOWNSTREAM_ERROR_PASSTHROUGH_HEADER,
  markPassthroughHttpException,
} from '../business-exception.helper';
import {
  BYPASS_RESPONSE_TRANSFORM_KEY,
  RESPONSE_MESSAGE_KEY,
} from './api-response.interface';
import { TransformResponseInterceptor } from './transform-response.interceptor';
import { GlobalHttpExceptionFilter } from './global-exception.filter';

describe('API Standard Response System (@app/common)', () => {
  let reflector: Reflector;
  let interceptor: TransformResponseInterceptor<unknown>;
  let filter: GlobalHttpExceptionFilter;

  beforeEach(() => {
    reflector = new Reflector();
    interceptor = new TransformResponseInterceptor(reflector);
    filter = new GlobalHttpExceptionFilter();
  });

  describe('TransformResponseInterceptor', () => {
    function createMockContext(
      url = '/api/v1/test',
      statusCode = HttpStatus.OK,
    ): ExecutionContext {
      const mockReq = { url };
      const mockRes = { statusCode };
      return {
        switchToHttp: () => ({
          getRequest: () => mockReq,
          getResponse: () => mockRes,
        }),
        getHandler: () => jest.fn(),
        getClass: () => jest.fn(),
      } as unknown as ExecutionContext;
    }

    function createMockCallHandler<T>(data: T): CallHandler<T> {
      return {
        handle: () => of(data),
      };
    }

    it('should wrap standard object payload into unified ApiSuccessResponse', (done) => {
      const context = createMockContext();
      const rawData = { id: 101, name: 'Gift Box' };
      const handler = createMockCallHandler(rawData);

      interceptor.intercept(context, handler).subscribe({
        next: (result) => {
          expect(result).toEqual({
            success: true,
            statusCode: 200,
            message: 'Thành công',
            data: rawData,
          });
          expect((result as Record<string, unknown>).timestamp).toBeUndefined();
          done();
        },
      });
    });

    it('should extract meta when payload contains items and meta', (done) => {
      const context = createMockContext();
      const paginatedData = {
        items: [{ id: 1 }, { id: 2 }],
        meta: {
          page: 1,
          limit: 10,
          totalItems: 2,
          totalPages: 1,
          hasNextPage: false,
          hasPrevPage: false,
        },
      };
      const handler = createMockCallHandler(paginatedData);

      interceptor.intercept(context, handler).subscribe({
        next: (result) => {
          expect(result).toMatchObject({
            success: true,
            statusCode: 200,
            data: paginatedData.items,
            meta: paginatedData.meta,
          });
          done();
        },
      });
    });

    it('should respect custom message provided by ResponseMessage decorator', (done) => {
      const context = createMockContext();
      const rawData = { createdId: 99 };
      const handler = createMockCallHandler(rawData);

      jest
        .spyOn(reflector, 'getAllAndOverride')
        .mockImplementation((key: string) => {
          if (key === RESPONSE_MESSAGE_KEY) {
            return 'Tạo dữ liệu thành công';
          }
          return undefined;
        });

      interceptor.intercept(context, handler).subscribe({
        next: (result) => {
          expect(result).toMatchObject({
            success: true,
            message: 'Tạo dữ liệu thành công',
            data: rawData,
          });
          done();
        },
      });
    });

    it('should bypass wrapping when endpoint has BypassResponseTransform decorator', (done) => {
      const context = createMockContext();
      const rawFileBuffer = Buffer.from('PDF_CONTENT');
      const handler = createMockCallHandler(rawFileBuffer);

      jest
        .spyOn(reflector, 'getAllAndOverride')
        .mockImplementation((key: string) => {
          if (key === BYPASS_RESPONSE_TRANSFORM_KEY) {
            return true;
          }
          return undefined;
        });

      interceptor.intercept(context, handler).subscribe({
        next: (result) => {
          expect(result).toBe(rawFileBuffer);
          done();
        },
      });
    });

    it('should bypass wrapping when request url is health endpoint', (done) => {
      const context = createMockContext('/health');
      const healthData = { status: 'ok', service: 'catalog-service' };
      const handler = createMockCallHandler(healthData);

      interceptor.intercept(context, handler).subscribe({
        next: (result) => {
          expect(result).toEqual(healthData);
          done();
        },
      });
    });

    it('should not wrap payload twice if it is already in ApiSuccessResponse format', (done) => {
      const context = createMockContext();
      const preWrapped = {
        success: true,
        statusCode: 200,
        message: 'Đã bọc trước',
        data: { id: 1 },
      };
      const handler = createMockCallHandler(preWrapped);

      interceptor.intercept(context, handler).subscribe({
        next: (result) => {
          expect(result).toEqual(preWrapped);
          done();
        },
      });
    });
  });

  describe('GlobalHttpExceptionFilter', () => {
    function createMockHost(
      url: string,
      captured: {
        statusCode?: number;
        body?: unknown;
        headers?: Record<string, string>;
      },
    ) {
      const mockReq = { url };
      const mockRes = {
        setHeader(name: string, value: string) {
          captured.headers ??= {};
          captured.headers[name.toLowerCase()] = value;
        },
        status(code: number) {
          captured.statusCode = code;
          return this;
        },
        json(body: unknown) {
          captured.body = body;
        },
      };

      return {
        switchToHttp: () => ({
          getRequest: () => mockReq,
          getResponse: () => mockRes,
        }),
      };
    }

    it('should catch standard HttpException and format into unified ApiErrorResponse', () => {
      const captured: { statusCode?: number; body?: unknown } = {};
      const host = createMockHost('/api/v1/items', captured);

      const exception = new HttpException(
        'Không tìm thấy bản ghi',
        HttpStatus.NOT_FOUND,
      );

      filter.catch(exception, host as never);

      expect(captured.statusCode).toBe(HttpStatus.NOT_FOUND);
      expect(captured.body).toMatchObject({
        success: false,
        statusCode: 404,
        error: {
          errorCode: 'NOT_FOUND',
          message: 'Không tìm thấy bản ghi',
        },
        path: '/api/v1/items',
      });
    });

    it('should extract errorCode and details from BusinessRuleErrorPayload', () => {
      const captured: { statusCode?: number; body?: unknown } = {};
      const host = createMockHost('/api/v1/products', captured);

      const exception = new HttpException(
        {
          errorCode: 'DUPLICATE_SKU',
          message: 'SKU đã tồn tại trên hệ thống',
          details: { field: 'sku', existingId: 101 },
        },
        HttpStatus.CONFLICT,
      );

      filter.catch(exception, host as never);

      expect(captured.statusCode).toBe(HttpStatus.CONFLICT);
      expect(captured.body).toMatchObject({
        success: false,
        statusCode: 409,
        error: {
          errorCode: 'DUPLICATE_SKU',
          message: 'SKU đã tồn tại trên hệ thống',
          details: { field: 'sku', existingId: 101 },
        },
        path: '/api/v1/products',
      });
    });

    it('should format validation errors into VALIDATION_ERROR with details', () => {
      const captured: { statusCode?: number; body?: unknown } = {};
      const host = createMockHost('/api/v1/users', captured);

      const exception = new HttpException(
        {
          statusCode: HttpStatus.BAD_REQUEST,
          message: ['email must be an email', 'name should not be empty'],
          error: 'Bad Request',
        },
        HttpStatus.BAD_REQUEST,
      );

      filter.catch(exception, host as never);

      expect(captured.statusCode).toBe(HttpStatus.BAD_REQUEST);
      expect(captured.body).toMatchObject({
        success: false,
        statusCode: 400,
        error: {
          errorCode: 'VALIDATION_ERROR',
          message: 'Dữ liệu đầu vào không hợp lệ.',
          details: ['email must be an email', 'name should not be empty'],
        },
      });
    });

    it('should mask unknown 500 error and return safe response', () => {
      const captured: { statusCode?: number; body?: unknown } = {};
      const host = createMockHost('/api/v1/crash', captured);

      const unknownError = new Error('Database connection failed unexpectedly');

      filter.catch(unknownError, host as never);

      expect(captured.statusCode).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(captured.body).toMatchObject({
        success: false,
        statusCode: 500,
        error: {
          errorCode: 'INTERNAL_SERVER_ERROR',
          message: 'Đã có lỗi hệ thống xảy ra, vui lòng thử lại sau.',
        },
      });
    });

    it('should bypass error formatting for health endpoint', () => {
      const captured: { statusCode?: number; body?: unknown } = {};
      const host = createMockHost('/health', captured);

      const healthError = new HttpException(
        { status: 'error', reason: 'db_timeout' },
        HttpStatus.SERVICE_UNAVAILABLE,
      );

      filter.catch(healthError, host as never);

      expect(captured.statusCode).toBe(HttpStatus.SERVICE_UNAVAILABLE);
      expect(captured.body).toEqual({
        status: 'error',
        reason: 'db_timeout',
      });
    });

    it('should set downstream passthrough header when HttpException is marked for passthrough', () => {
      const captured: {
        statusCode?: number;
        body?: unknown;
        headers?: Record<string, string>;
      } = {};
      const host = createMockHost(
        '/api/v1/wallet/bank-accounts/test/verify',
        captured,
      );

      const exception = markPassthroughHttpException(
        new ServiceUnavailableException({
          errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
          message: 'Cổng xác minh tạm dừng.',
        }),
      );

      filter.catch(exception, host as never);

      expect(captured.statusCode).toBe(HttpStatus.SERVICE_UNAVAILABLE);
      expect(captured.headers?.[DOWNSTREAM_ERROR_PASSTHROUGH_HEADER]).toBe(
        'true',
      );
      expect(captured.body).toMatchObject({
        success: false,
        statusCode: 503,
        error: {
          errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
          message: 'Cổng xác minh tạm dừng.',
        },
      });
    });
  });
});
