import {
  GatewayTimeoutException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ResilientHttpService, ResilientRequestOptions } from '@app/common';
import { MatchingConfig } from '../../../config/matching-config.type';
import { GigiRerankerService } from '../services/gigi-reranker.service';
import { MatchingEngineService } from '../services/matching-engine.service';
import { MatchingSagaOrchestrator } from '../services/matching-saga.orchestrator';

describe('MatchingSagaOrchestrator (Internal Auth, Timeout & Compensation)', () => {
  let orchestrator: MatchingSagaOrchestrator;
  let resilientHttp: ResilientHttpService;
  let matchingEngine: MatchingEngineService;
  let configService: ConfigService<MatchingConfig, true>;

  beforeEach(() => {
    resilientHttp = new ResilientHttpService();
    matchingEngine = new MatchingEngineService();
    configService = {
      get: jest.fn().mockReturnValue({
        nodeEnv: 'test',
        isProduction: false,
        serviceName: 'matching-service',
        port: 3003,
        userServiceUrl: 'http://user-service:3001',
        catalogServiceUrl: 'http://catalog-service:3002',
        billingServiceUrl: 'http://billing-service:3005',
        billingInternalServiceToken: 'matching-internal-secret-token',
        httpTimeoutMs: 2000,
        httpMaxRetries: 2,
        geminiModel: 'gemini-flash-lite-latest',
        groqModel: 'qwen/qwen3.8-27b',
        aiPrimaryProvider: 'groq',
      }),
    } as unknown as ConfigService<MatchingConfig, true>;

    orchestrator = new MatchingSagaOrchestrator(
      resilientHttp,
      matchingEngine,
      configService,
    );
  });

  it('should send x-internal-service headers on deduct and refund and honor httpTimeoutMs for catalog calls', async () => {
    const capturedCalls: ResilientRequestOptions[] = [];
    jest.spyOn(resilientHttp, 'request').mockImplementation((opts) => {
      capturedCalls.push(opts);
      if (opts.url.endsWith('/api/v1/wallet/deduct')) {
        return Promise.resolve({
          data: { ledgerId: 42, balanceAfter: 90 },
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
            relationship: 'MOTHER',
            interestSlugs: ['tra-thao-moc'],
            avoidSlugs: [],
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
          new GatewayTimeoutException('Catalog slow service timeout'),
        );
      }
      if (opts.url.endsWith('/api/v1/wallet/refund')) {
        return Promise.resolve({
          data: { ledgerId: 43, balanceAfter: 100, compensated: true },
          telemetry: {
            serviceName: 'billing-service',
            attempts: 1,
            durationMs: 5,
            circuitState: 'CLOSED',
          },
        });
      }
      return Promise.reject(new Error(`Unexpected URL: ${opts.url}`));
    });

    await expect(
      orchestrator.execute(
        {
          userId: 1,
          recipientId: 1,
          relationship: 'MOTHER',
          budgetMin: 200000,
          budgetMax: 1000000,
          useCoinBoost: true,
        },
        'sess-auth-1',
      ),
    ).rejects.toThrow(ServiceUnavailableException);

    const deductCall = capturedCalls.find((c) =>
      c.url.endsWith('/api/v1/wallet/deduct'),
    );
    const catalogCall = capturedCalls.find((c) =>
      c.url.endsWith('/api/v1/internal/products/candidates'),
    );
    const refundCall = capturedCalls.find((c) =>
      c.url.endsWith('/api/v1/wallet/refund'),
    );

    expect(deductCall?.headers).toMatchObject({
      'x-internal-service-name': 'matching-service',
      'x-internal-service-token': 'matching-internal-secret-token',
    });
    expect(refundCall?.headers).toMatchObject({
      'x-internal-service-name': 'matching-service',
      'x-internal-service-token': 'matching-internal-secret-token',
    });
    expect(catalogCall?.timeoutMs).toBe(2000);
  });

  it('should report PENDING_COMPENSATION when wallet refund fails during Saga compensation', async () => {
    jest.spyOn(resilientHttp, 'request').mockImplementation((opts) => {
      if (opts.url.endsWith('/api/v1/wallet/deduct')) {
        return Promise.resolve({
          data: { ledgerId: 50, balanceAfter: 90 },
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
            relationship: 'MOTHER',
            interestSlugs: [],
            avoidSlugs: [],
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
        return Promise.reject(new ServiceUnavailableException('Catalog down'));
      }
      if (opts.url.endsWith('/api/v1/wallet/refund')) {
        return Promise.reject(
          new ServiceUnavailableException('Billing also down'),
        );
      }
      return Promise.reject(new Error(`Unexpected URL: ${opts.url}`));
    });

    let thrown: unknown;
    try {
      await orchestrator.execute(
        {
          userId: 1,
          recipientId: 1,
          relationship: 'MOTHER',
          budgetMin: 200000,
          budgetMax: 1000000,
          useCoinBoost: true,
        },
        'sess-pending-comp-1',
      );
    } catch (err: unknown) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(ServiceUnavailableException);
    const response = (thrown as ServiceUnavailableException).getResponse() as {
      errorCode: string;
      sessionStatus: string;
      compensationStatus: string;
    };
    expect(response.errorCode).toBe('MATCHING_SAGA_PENDING_COMPENSATION');
    expect(response.sessionStatus).toBe('PENDING_COMPENSATION');
    expect(response.compensationStatus).toBe('PENDING_COMPENSATION_RETRY');
  });

  it('should skip LLM reranking and cap to 5 recommendations when useCoinBoost is false', async () => {
    const rerankerMock = {
      rerankAndExplain: jest
        .fn()
        .mockImplementation((items: unknown[]) => Promise.resolve(items)),
    } as unknown as GigiRerankerService;

    const orchWithReranker = new MatchingSagaOrchestrator(
      resilientHttp,
      matchingEngine,
      configService,
      undefined,
      rerankerMock,
    );

    const requestSpy = jest
      .spyOn(resilientHttp, 'request')
      .mockImplementation((opts) => {
        if (opts.url.endsWith('/api/v1/internal/products/candidates')) {
          return Promise.resolve({
            data: { items: [] },
            telemetry: {
              serviceName: 'catalog-service',
              attempts: 1,
              durationMs: 5,
              circuitState: 'CLOSED',
            },
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${opts.url}`));
      });

    const result = await orchWithReranker.execute(
      {
        userId: 1,
        relationship: 'MOTHER',
        budgetMin: 200000,
        budgetMax: 1000000,
        useCoinBoost: false,
      },
      'sess-free-1',
    );

    expect(
      requestSpy.mock.calls.some(([opts]) =>
        opts.url.endsWith('/api/v1/wallet/deduct'),
      ),
    ).toBe(false);
    expect(rerankerMock.rerankAndExplain).toHaveBeenCalledWith(
      expect.any(Array),
      expect.any(Object),
      { enableLlm: false, maxResults: 5 },
    );
    expect(result.telemetry?.matchingMode).toBe('FREE_RULE_BASED');
  });

  it('should enable LLM reranking and allow up to 10 recommendations when useCoinBoost is true', async () => {
    const rerankerMock = {
      rerankAndExplain: jest
        .fn()
        .mockImplementation((items: unknown[]) => Promise.resolve(items)),
    } as unknown as GigiRerankerService;

    const orchWithReranker = new MatchingSagaOrchestrator(
      resilientHttp,
      matchingEngine,
      configService,
      undefined,
      rerankerMock,
    );

    const requestSpy = jest
      .spyOn(resilientHttp, 'request')
      .mockImplementation((opts) => {
        if (opts.url.endsWith('/api/v1/wallet/deduct')) {
          return Promise.resolve({
            data: { ledgerId: 77, balanceAfter: 90 },
            telemetry: {
              serviceName: 'billing-service',
              attempts: 1,
              durationMs: 5,
              circuitState: 'CLOSED',
            },
          });
        }
        if (opts.url.endsWith('/api/v1/internal/products/candidates')) {
          return Promise.resolve({
            data: { items: [] },
            telemetry: {
              serviceName: 'catalog-service',
              attempts: 1,
              durationMs: 5,
              circuitState: 'CLOSED',
            },
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${opts.url}`));
      });

    const result = await orchWithReranker.execute(
      {
        userId: 1,
        relationship: 'MOTHER',
        budgetMin: 200000,
        budgetMax: 1000000,
        useCoinBoost: true,
      },
      'sess-boost-1',
    );

    expect(
      requestSpy.mock.calls.some(([opts]) =>
        opts.url.endsWith('/api/v1/wallet/deduct'),
      ),
    ).toBe(true);
    expect(rerankerMock.rerankAndExplain).toHaveBeenCalledWith(
      expect.any(Array),
      expect.any(Object),
      { enableLlm: true, maxResults: 10 },
    );
    expect(result.telemetry?.matchingMode).toBe('COIN_BOOST_DEEP_AI');
  });
});
