import {
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ResilientHttpService } from './resilient-http.service';
import { getServiceUrl } from './service-registry.constant';
import {
  DOWNSTREAM_ERROR_PASSTHROUGH_HEADER,
  isPassthroughHttpException,
  throwBusinessRuleError,
} from './business-exception.helper';

describe('ResilientHttpService & Shared Contracts', () => {
  jest.setTimeout(30000);

  let service: ResilientHttpService;
  const originalFetch = global.fetch;

  beforeEach(() => {
    service = new ResilientHttpService();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('should resolve default service URLs from SERVICE_REGISTRY', () => {
    expect(getServiceUrl('user-service')).toContain('3001');
    expect(getServiceUrl('catalog-service')).toContain('3002');
    expect(getServiceUrl('matching-service')).toContain('3003');
    expect(getServiceUrl('reminder-service')).toContain('3004');
    expect(getServiceUrl('billing-service')).toContain('3005');
  });

  it('should throw standardized 4xx HttpException via throwBusinessRuleError', () => {
    expect(() =>
      throwBusinessRuleError(
        HttpStatus.CONFLICT,
        'DUPLICATE_SKU',
        'Mã SKU đã tồn tại',
      ),
    ).toThrow(HttpException);
  });

  it('should not retry on 4xx business logic error and keep circuit CLOSED', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 409,
      text: () =>
        Promise.resolve(
          JSON.stringify({
            errorCode: 'DUPLICATE_SKU',
            message: 'Mã SKU đã tồn tại',
          }),
        ),
    });
    global.fetch = mockFetch as unknown as typeof global.fetch;

    await expect(
      service.request({
        serviceName: 'catalog-service',
        url: 'http://localhost:3002/api/v1/products',
        method: 'POST',
        maxRetries: 2,
      }),
    ).rejects.toThrow(HttpException);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(service.getCircuitStatus('catalog-service').state).toBe('CLOSED');
  });

  it('should retry on 5xx error and open circuit breaker after threshold failures', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      text: () => Promise.resolve(JSON.stringify({ message: 'Down' })),
    });
    global.fetch = mockFetch as unknown as typeof global.fetch;

    for (let i = 0; i < 3; i++) {
      await expect(
        service.request({
          serviceName: 'catalog-service',
          url: 'http://localhost:3002/api/v1/products',
          maxRetries: 1,
          retryDelayMs: 5,
        }),
      ).rejects.toThrow(ServiceUnavailableException);
    }

    expect(service.getCircuitStatus('catalog-service').state).toBe('OPEN');

    const callsBefore = mockFetch.mock.calls.length;
    await expect(
      service.request({
        serviceName: 'catalog-service',
        url: 'http://localhost:3002/api/v1/products',
      }),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(mockFetch.mock.calls.length).toBe(callsBefore);
  });

  it('should return downstream HTTP status code such as 201 Created inside ResilientCallResult', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      text: () => Promise.resolve(JSON.stringify({ id: 105 })),
    });
    global.fetch = mockFetch as unknown as typeof global.fetch;

    const result = await service.request<{ id: number }>({
      serviceName: 'catalog-service',
      url: 'http://localhost:3002/api/v1/admin/products',
      method: 'POST',
      maxRetries: 0,
    });

    expect(result.status).toBe(201);
    expect(result.data).toEqual({ id: 105 });
  });

  it('should execute exactly 1 attempt without retry when maxRetries is 0 and downstream returns 503', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      text: () => Promise.resolve(JSON.stringify({ message: 'Outage' })),
    });
    global.fetch = mockFetch as unknown as typeof global.fetch;

    await expect(
      service.request({
        serviceName: 'catalog-service',
        url: 'http://localhost:3002/api/v1/admin/products',
        method: 'POST',
        maxRetries: 0,
      }),
    ).rejects.toThrow(ServiceUnavailableException);

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('should forward exact rawBody bytes without JSON re-serialization when rawBody is provided', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: () => Promise.resolve(JSON.stringify({ code: '00' })),
    });
    global.fetch = mockFetch as unknown as typeof global.fetch;

    const exactPayload = '{ "code": "00",  "orderCode": "ORD-99" }';
    await service.request({
      serviceName: 'billing-service',
      url: 'http://localhost:3005/api/v1/payments/tingee/gateway-webhook',
      method: 'POST',
      rawBody: Buffer.from(exactPayload, 'utf8'),
      maxRetries: 0,
    });

    const sentBody = mockFetch.mock.calls[0][1].body as Buffer;
    expect(Buffer.isBuffer(sentBody)).toBe(true);
    expect(sentBody.toString('utf8')).toBe(exactPayload);
  });

  it('should preserve binary Buffer rawBody and multipart content-type without UTF-8 corruption', async () => {
    const binaryPayload = Buffer.from([0x00, 0xff, 0x89, 0x50, 0x4e, 0x47]);
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      text: () => Promise.resolve(JSON.stringify({ uploaded: true })),
    });
    global.fetch = mockFetch as unknown as typeof global.fetch;

    const res = await service.request<{ uploaded: boolean }>({
      serviceName: 'billing-service',
      url: 'http://localhost:3005/api/v1/admin/reward-videos/upload',
      method: 'POST',
      rawBody: binaryPayload,
      headers: {
        'content-type': 'multipart/form-data; boundary=----TestBoundary123',
      },
      maxRetries: 0,
    });

    expect(res.data.uploaded).toBe(true);
    const [, fetchInit] = mockFetch.mock.calls[0] as [
      string,
      { headers: Record<string, string>; body: Uint8Array },
    ];
    expect(fetchInit.headers['content-type']).toBe(
      'multipart/form-data; boundary=----TestBoundary123',
    );
    expect(Buffer.from(fetchInit.body).equals(binaryPayload)).toBe(true);
  });

  it('should pass through 5xx external dependency error without retrying or tripping circuit breaker when passthrough header is present', async () => {
    const providerPayload = {
      success: false,
      statusCode: 503,
      error: {
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message:
          'Tính năng tra cứu tài khoản trên tài khoản merchant Tingee hiện chưa được kích hoạt.',
      },
      path: '/api/v1/wallet/bank-accounts/test/verify',
    };
    const mockFetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Headers({
        [DOWNSTREAM_ERROR_PASSTHROUGH_HEADER]: 'true',
      }),
      text: () => Promise.resolve(JSON.stringify(providerPayload)),
    });
    global.fetch = mockFetch as unknown as typeof global.fetch;

    let caught: unknown;
    try {
      await service.request({
        serviceName: 'billing-service',
        url: 'http://localhost:3005/api/v1/wallet/bank-accounts/test/verify',
        method: 'POST',
        maxRetries: 2,
        retryDelayMs: 5,
      });
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpException);
    expect(isPassthroughHttpException(caught)).toBe(true);
    const httpErr = caught as HttpException;
    expect(httpErr.getStatus()).toBe(503);
    expect(httpErr.getResponse()).toEqual(providerPayload);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(service.getCircuitStatus('billing-service')).toMatchObject({
      state: 'CLOSED',
      failureCount: 0,
    });
  });

  it('should preserve downstream 5xx errorCode and message instead of reporting connection failure', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      text: () =>
        Promise.resolve(
          JSON.stringify({
            errorCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
            message: 'Cổng thanh toán PAYOS chưa được cấu hình đầy đủ.',
          }),
        ),
    });
    global.fetch = mockFetch as unknown as typeof global.fetch;

    let caught: unknown;
    try {
      await service.request({
        serviceName: 'billing-service',
        url: 'http://localhost:3005/api/v1/subscriptions/checkout',
        method: 'POST',
        maxRetries: 0,
      });
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ServiceUnavailableException);
    const body = (
      caught as ServiceUnavailableException
    ).getResponse() as Record<string, unknown>;
    expect(body.errorCode).toBe('PAYMENT_PROVIDER_NOT_CONFIGURED');
    expect(body.message).toBe(
      'Cổng thanh toán PAYOS chưa được cấu hình đầy đủ.',
    );
    expect(body.downstreamStatus).toBe(503);
  });
});
