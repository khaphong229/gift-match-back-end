import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { ResilientHttpService } from './resilient-http.service';

describe('ResilientHttpService', () => {
  let service: ResilientHttpService;
  const originalFetch = global.fetch;

  beforeEach(() => {
    service = new ResilientHttpService();
  });

  afterEach(() => {
    global.fetch = originalFetch;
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
    // Cast jest mock to typeof global.fetch for test isolation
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
    // Cast jest mock to typeof global.fetch for test isolation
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
});
