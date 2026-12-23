import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ResilientHttpService } from '@app/common';
import { MatchingController } from './matching.controller';
import { createInMemoryMatchingService } from './modules/matching/tests/in-memory-matching.helper';

describe('MatchingController (SVC-3 Saga & 4xx Business Rules)', () => {
  let controller: MatchingController;
  let resilientHttp: ResilientHttpService;

  beforeEach(() => {
    resilientHttp = new ResilientHttpService();
    controller = new MatchingController(
      createInMemoryMatchingService(resilientHttp),
    );
  });

  it('should reject invalid budget range with 400 BadRequestException (Business Rule 4xx)', async () => {
    await expect(
      controller.createMatchingSession({
        userId: 1,
        recipientId: 1,
        relationship: 'MOTHER',
        budgetMin: 500000,
        budgetMax: 200000,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should compensate (refund 10 Coins at SVC-5) when SVC-2 fails mid-Saga', async () => {
    const calledUrls: string[] = [];
    jest.spyOn(resilientHttp, 'request').mockImplementation((opts) => {
      calledUrls.push(`${opts.method} ${opts.url}`);
      if (opts.url.endsWith('/api/v1/wallet/deduct')) {
        return Promise.resolve({
          data: { ledgerId: 99, balanceAfter: 110 },
          telemetry: {
            serviceName: 'billing-service',
            attempts: 1,
            durationMs: 5,
            circuitState: 'CLOSED',
          },
        });
      }
      if (opts.url.includes('/api/v1/recipients/')) {
        return Promise.resolve({
          data: {
            id: 1,
            name: 'Mẹ',
            interestSlugs: ['tra-thao-moc'],
            avoidSlugs: [],
            giftedProductIds: [],
          },
          telemetry: {
            serviceName: 'user-service',
            attempts: 1,
            durationMs: 5,
            circuitState: 'CLOSED',
          },
        });
      }
      if (opts.url.endsWith('/api/v1/internal/products/candidates')) {
        return Promise.reject(
          new ServiceUnavailableException('SVC-2 Catalog Down'),
        );
      }
      if (opts.url.endsWith('/api/v1/wallet/refund')) {
        return Promise.resolve({
          data: { ledgerId: 100, balanceAfter: 120, compensated: true },
          telemetry: {
            serviceName: 'billing-service',
            attempts: 1,
            durationMs: 5,
            circuitState: 'CLOSED',
          },
        });
      }
      return Promise.reject(new Error('Unexpected URL'));
    });

    await expect(
      controller.createMatchingSession({
        userId: 1,
        recipientId: 1,
        relationship: 'MOTHER',
        budgetMin: 200000,
        budgetMax: 1000000,
        useCoinBoost: true,
      }),
    ).rejects.toThrow(ServiceUnavailableException);

    // Kiểm chứng luồng Saga đã gọi deduct rồi gọi refund khi bước sau lỗi
    expect(calledUrls.some((u) => u.endsWith('/api/v1/wallet/deduct'))).toBe(
      true,
    );
    expect(calledUrls.some((u) => u.endsWith('/api/v1/wallet/refund'))).toBe(
      true,
    );

    const sessions = await controller.listSessions('1');
    expect(sessions.items[0].status).toBe('FAILED_COMPENSATED');
  });

  it('should return server-driven matching options including presets and labels', () => {
    const opts = controller.getOptions();
    expect(opts.relationships.length).toBeGreaterThan(0);
    expect(opts.occasions.length).toBeGreaterThan(0);
    expect(opts.interests.length).toBeGreaterThan(0);
    expect(opts.meanings.length).toBeGreaterThan(0);
    expect(opts.genders).toEqual([
      { value: 'male', label: 'Nam' },
      { value: 'female', label: 'Nữ' },
    ]);
    expect(opts.budgetPresets.length).toBeGreaterThanOrEqual(4);
    expect(opts.starterPrompts.length).toBeGreaterThanOrEqual(3);
  });
});
