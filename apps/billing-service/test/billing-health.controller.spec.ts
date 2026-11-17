import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import { BillingHealthController } from '../src/billing-health.controller';
import { BillingConfig } from '../src/config/billing-config.type';
import { buildAppConfig } from '../src/config/app.config';
import { buildDatabaseConfig } from '../src/config/database.config';
import { buildSecurityConfig } from '../src/config/security.config';

const TEST_PASSWORD = 'health-spec-fake-password';

interface FakeDataSource {
  isInitialized: boolean;
  query: jest.Mock<Promise<unknown>, [string]>;
}

function createController(
  fake: FakeDataSource,
  resilientHttp = new ResilientHttpService(),
  extraEnv: Record<string, string> = {},
) {
  const env = {
    NODE_ENV: 'test',
    DATABASE_PASSWORD: TEST_PASSWORD,
    ...extraEnv,
  };
  const configService = new ConfigService<BillingConfig, true>({
    app: buildAppConfig(env),
    database: buildDatabaseConfig(env),
    security: buildSecurityConfig(env),
  });
  const controller = new BillingHealthController(
    fake as unknown as DataSource,
    resilientHttp,
    configService,
  );
  return { controller, resilientHttp };
}

async function captureUnavailable(
  promise: Promise<unknown>,
): Promise<Record<string, unknown>> {
  try {
    await promise;
  } catch (error: unknown) {
    if (error instanceof ServiceUnavailableException) {
      return error.getResponse() as Record<string, unknown>;
    }
    throw error;
  }
  throw new Error('Expected ServiceUnavailableException');
}

describe('BillingHealthController', () => {
  it('should report ok when billing_db answers with the expected database name', async () => {
    const fake: FakeDataSource = {
      isInitialized: true,
      query: jest.fn().mockResolvedValue([{ name: 'billing_db' }]),
    };
    const { controller } = createController(fake);

    const result = await controller.health();

    expect(result.status).toBe('ok');
    expect(result.service).toBe('billing-service (SVC-5)');
    expect(result.owner).toBe('Phúc');
    expect(result.database).toBe('billing_db');
    expect(result.checks.database.status).toBe('up');
    expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp);
    expect(fake.query).toHaveBeenCalledWith(
      'SELECT current_database() AS name',
    );
  });

  it('should return 503 without leaking secrets when the DB query fails', async () => {
    const fake: FakeDataSource = {
      isInitialized: true,
      query: jest
        .fn()
        .mockRejectedValue(
          new Error(`password authentication failed: ${TEST_PASSWORD}`),
        ),
    };
    const { controller } = createController(fake);

    const response = await captureUnavailable(controller.health());

    expect(response.errorCode).toBe('BILLING_DATABASE_UNAVAILABLE');
    expect(response.status).toBe('error');
    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain(TEST_PASSWORD);
    expect(serialized).not.toContain('localhost');
    expect(serialized).toContain('DATABASE_QUERY_FAILED');
  });

  it('should report DATABASE_NOT_INITIALIZED when DataSource is not connected', async () => {
    const fake: FakeDataSource = { isInitialized: false, query: jest.fn() };
    const { controller } = createController(fake);

    const response = await captureUnavailable(controller.health());

    expect(JSON.stringify(response)).toContain('DATABASE_NOT_INITIALIZED');
    expect(fake.query).not.toHaveBeenCalled();
  });

  it('should flag DATABASE_NAME_MISMATCH when connected to another database', async () => {
    const fake: FakeDataSource = {
      isInitialized: true,
      query: jest.fn().mockResolvedValue([{ name: 'user_db' }]),
    };
    const { controller } = createController(fake);

    const response = await captureUnavailable(controller.health());

    expect(JSON.stringify(response)).toContain('DATABASE_NAME_MISMATCH');
  });

  it('should time out a hanging DB probe', async () => {
    const fake: FakeDataSource = {
      isInitialized: true,
      query: jest.fn((sql: string) => {
        void sql;
        return new Promise<unknown>(() => undefined);
      }),
    };
    const { controller } = createController(fake, undefined, {
      BILLING_HEALTH_DB_TIMEOUT_MS: '100',
    });

    const response = await captureUnavailable(controller.health());

    expect(JSON.stringify(response)).toContain('DATABASE_TIMEOUT');
  });

  it('should report degraded when a downstream circuit breaker is OPEN', async () => {
    const fake: FakeDataSource = {
      isInitialized: true,
      query: jest.fn().mockResolvedValue([{ name: 'billing_db' }]),
    };
    const resilientHttp = new ResilientHttpService();
    jest
      .spyOn(resilientHttp, 'getAllCircuitStatuses')
      .mockReturnValue([
        { serviceName: 'user-service', state: 'OPEN', failureCount: 3 },
      ]);
    const { controller } = createController(fake, resilientHttp);

    const result = await controller.health();

    expect(result.status).toBe('degraded');
    expect(result.circuitBreakers[0].state).toBe('OPEN');
  });
});
