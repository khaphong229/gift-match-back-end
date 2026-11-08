import {
  DynamicModule,
  INestApplication,
  Module,
  Type,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ResilientHttpService } from '@app/common';
import { BillingHttpModule } from '../src/common/http/billing-http.module';
import { BillingConfig } from '../src/config/billing-config.type';
import { buildAppConfig } from '../src/config/app.config';
import { buildDatabaseConfig } from '../src/config/database.config';
import { buildSecurityConfig } from '../src/config/security.config';

/** Giá trị CHỈ dùng cho test (không phải credential thật). */
export const TEST_JWT_SECRET = 'billing-test-only-jwt-secret-0123456789ab';
export const TEST_MATCHING_TOKEN =
  'billing-test-only-matching-token-0123456789';
export const TEST_USER_SVC_TOKEN =
  'billing-test-only-user-svc-token-0123456789';
export const TEST_SEPAY_KEY = 'billing-test-only-sepay-key-0123456789';
export const TEST_PAYOS_KEY = 'billing-test-only-payos-checksum-0123456789';

export const MATCHING_SERVICE_HEADERS = {
  'x-internal-service-name': 'matching-service',
  'x-internal-service-token': TEST_MATCHING_TOKEN,
};
export const USER_SERVICE_HEADERS = {
  'x-internal-service-name': 'user-service',
  'x-internal-service-token': TEST_USER_SVC_TOKEN,
};

export function buildTestConfig(
  extraEnv: Record<string, string> = {},
): ConfigService<BillingConfig, true> {
  const env: Record<string, string> = {
    NODE_ENV: 'test',
    DATABASE_PASSWORD: 'billing-test-only-db-password',
    AUTH_JWT_SECRET: TEST_JWT_SECRET,
    BILLING_INTERNAL_SERVICE_TOKENS: `matching-service:${TEST_MATCHING_TOKEN},user-service:${TEST_USER_SVC_TOKEN}`,
    SEPAY_WEBHOOK_API_KEY: TEST_SEPAY_KEY,
    PAYOS_CHECKSUM_KEY: TEST_PAYOS_KEY,
    ...extraEnv,
  };
  return new ConfigService<BillingConfig, true>({
    app: buildAppConfig(env),
    database: buildDatabaseConfig(env),
    security: buildSecurityConfig(env),
  });
}

@Module({})
class TestConfigModule {}

export interface BillingTestApp {
  app: INestApplication;
  http: ResilientHttpService;
}

/**
 * Dựng app Nest giống bootstrap thật (prefix `api`, URI versioning, ValidationPipe)
 * nhưng KHÔNG cần DB: chỉ nạp các feature module/controller được chỉ định.
 */
export async function createBillingTestApp(options: {
  imports?: Array<Type<unknown> | DynamicModule>;
  controllers?: Type<unknown>[];
  env?: Record<string, string>;
}): Promise<BillingTestApp> {
  const configModule: DynamicModule = {
    module: TestConfigModule,
    global: true,
    providers: [
      { provide: ConfigService, useValue: buildTestConfig(options.env) },
    ],
    exports: [ConfigService],
  };
  const moduleRef = await Test.createTestingModule({
    imports: [configModule, BillingHttpModule, ...(options.imports ?? [])],
    controllers: options.controllers ?? [],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api', { exclude: ['/', '/health'] });
  app.enableVersioning({ type: VersioningType.URI });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: false,
    }),
  );
  await app.init();
  return { app, http: app.get(ResilientHttpService) };
}

const jwt = new JwtService({});

export function bearer(
  payload: Record<string, unknown>,
  secret: string = TEST_JWT_SECRET,
): string {
  return `Bearer ${jwt.sign(payload, { secret, expiresIn: 900, algorithm: 'HS256' })}`;
}

export const USER_7 = { id: 7, role: { id: 2 }, sessionId: 1 };
export const ADMIN_1 = { id: 1, role: { id: 1 }, sessionId: 2 };

/** "YYYY-MM-DD HH:mm:ss" theo giờ Việt Nam (định dạng timestamp SePay/PayOS). */
export function vietnamNow(offsetSeconds = 0): string {
  return new Date(Date.now() + offsetSeconds * 1000 + 7 * 3600 * 1000)
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');
}
