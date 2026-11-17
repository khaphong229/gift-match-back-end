import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { ExecutionContext } from '@nestjs/common';
import { BillingConfig } from '../../../src/config/billing-config.type';
import { buildAppConfig } from '../../../src/config/app.config';
import { buildDatabaseConfig } from '../../../src/config/database.config';
import { buildSecurityConfig } from '../../../src/config/security.config';
import { buildTingeeConfig } from '../../../src/config/tingee.config';
import {
  OwnershipPolicy,
  RequireRoles,
  ServiceAuthPolicy,
  WebhookProviderPolicy,
} from '../../../src/common/decorators/auth-metadata.decorator';
import type { BillingRequest } from '../../../src/common/guards/billing-request.type';
import {
  BillingJwtAuthGuard,
  toUserPrincipal,
} from '../../../src/common/guards/jwt-auth.guard';
import {
  BillingOwnershipGuard,
  BillingRolesGuard,
} from '../../../src/common/guards/roles-ownership.guard';
import { BillingServiceAuthGuard } from '../../../src/common/guards/service-auth.guard';
import { WebhookSignatureGuard } from '../../../src/common/guards/webhook-signature.guard';
import {
  computeTingeeSignature,
  formatTingeeRequestTimestamp,
} from '../../../src/modules/tingee/tingee-signer';

const JWT_SECRET = 'unit-test-only-jwt-secret-0123456789abcdef';
const OTHER_SECRET = 'unit-test-only-refresh-secret-0123456789ab';
const MATCHING_TOKEN = 'unit-test-only-matching-token-0123456789ab';
const USER_SVC_TOKEN = 'unit-test-only-user-svc-token-0123456789ab';
const TINGEE_CLIENT_ID = 'unit-test-only-tingee-client-01';
const TINGEE_SECRET = 'unit-test-only-tingee-secret-0123456789ab';

function makeConfig(
  extra: Record<string, string> = {},
): ConfigService<BillingConfig, true> {
  const env: Record<string, string> = {
    NODE_ENV: 'test',
    DATABASE_PASSWORD: 'unit-test-only-db-password',
    AUTH_JWT_SECRET: JWT_SECRET,
    BILLING_INTERNAL_SERVICE_TOKENS: `matching-service:${MATCHING_TOKEN},user-service:${USER_SVC_TOKEN}`,
    TINGEE_WEBHOOK_CLIENT_ID: TINGEE_CLIENT_ID,
    TINGEE_WEBHOOK_SECRET_TOKEN: TINGEE_SECRET,
    ...extra,
  };
  return new ConfigService<BillingConfig, true>({
    app: buildAppConfig(env),
    database: buildDatabaseConfig(env),
    security: buildSecurityConfig(env),
    tingee: buildTingeeConfig(env),
  });
}

class TestHandlers {
  @OwnershipPolicy({
    sources: [{ in: 'body', field: 'userId' }],
    allowAdmin: false,
  })
  write(): void {}

  @OwnershipPolicy({
    sources: [{ in: 'query', field: 'userId' }],
    allowAdmin: true,
  })
  read(): void {}

  @RequireRoles('ADMIN')
  admin(): void {}

  @ServiceAuthPolicy({ services: ['matching-service'], allowLegacyLocal: true })
  deduct(): void {}

  @ServiceAuthPolicy({
    services: ['matching-service'],
    allowLegacyLocal: false,
  })
  strictService(): void {}

  @WebhookProviderPolicy('AUTO')
  webhook(): void {}
}

function contextFor(
  request: Partial<BillingRequest>,
  handler: () => void = TestHandlers.prototype.write,
): ExecutionContext {
  const req = {
    headers: {},
    body: {},
    query: {},
    params: {},
    method: 'POST',
    path: '/test',
    socket: { remoteAddress: '10.0.0.5' },
    ...request,
  };
  return {
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
    getHandler: () => handler,
    getClass: () => TestHandlers,
  } as unknown as ExecutionContext;
}

function expectHttpError(
  action: () => unknown,
  status: HttpStatus,
  errorCode: string,
): void {
  try {
    action();
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(HttpException);
    const http = error as HttpException;
    expect(http.getStatus()).toBe(status);
    expect(http.getResponse()).toMatchObject({ errorCode });
    return;
  }
  throw new Error(`Expected ${status} ${errorCode}`);
}

const jwt = new JwtService({});
function signUser(
  payload: Record<string, unknown>,
  secret = JWT_SECRET,
  expiresIn: number = 900,
): string {
  return jwt.sign(payload, { secret, expiresIn, algorithm: 'HS256' });
}
const USER_7 = { id: 7, role: { id: 2 }, sessionId: 11 };
const ADMIN_1 = { id: 1, role: { id: 1 }, sessionId: 12 };

describe('BillingJwtAuthGuard', () => {
  const guard = new BillingJwtAuthGuard(jwt, makeConfig());

  it('should deny missing JWT', () => {
    expectHttpError(
      () => guard.canActivate(contextFor({})),
      HttpStatus.UNAUTHORIZED,
      'MISSING_JWT',
    );
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor({ headers: { authorization: 'Basic abc' } }),
        ),
      HttpStatus.UNAUTHORIZED,
      'MISSING_JWT',
    );
  });

  it('should deny invalid JWT signed with another secret (e.g. refresh secret)', () => {
    const token = signUser(USER_7, OTHER_SECRET);
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor({ headers: { authorization: `Bearer ${token}` } }),
        ),
      HttpStatus.UNAUTHORIZED,
      'INVALID_JWT',
    );
  });

  it('should deny expired JWT', () => {
    const token = signUser(USER_7, JWT_SECRET, -60);
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor({ headers: { authorization: `Bearer ${token}` } }),
        ),
      HttpStatus.UNAUTHORIZED,
      'JWT_EXPIRED',
    );
  });

  it('should deny alg=none and tampered tokens', () => {
    const header = Buffer.from(
      JSON.stringify({ alg: 'none', typ: 'JWT' }),
    ).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({ ...ADMIN_1, exp: Math.floor(Date.now() / 1000) + 600 }),
    ).toString('base64url');
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor({
            headers: { authorization: `Bearer ${header}.${body}.fake` },
          }),
        ),
      HttpStatus.UNAUTHORIZED,
      'INVALID_JWT',
    );
    const [h, , s] = signUser(USER_7).split('.');
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor({
            headers: { authorization: `Bearer ${h}.${body}.${s}` },
          }),
        ),
      HttpStatus.UNAUTHORIZED,
      'INVALID_JWT',
    );
  });

  it('should deny tokens missing required claims (refresh-like payload, no role, no exp)', () => {
    const refreshLike = signUser({ sessionId: 3, hash: 'x' });
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor({ headers: { authorization: `Bearer ${refreshLike}` } }),
        ),
      HttpStatus.UNAUTHORIZED,
      'INVALID_JWT_CLAIMS',
    );
    const noRole = signUser({ id: 7 });
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor({ headers: { authorization: `Bearer ${noRole}` } }),
        ),
      HttpStatus.UNAUTHORIZED,
      'INVALID_JWT_CLAIMS',
    );
    const noExp = jwt.sign(USER_7, { secret: JWT_SECRET, algorithm: 'HS256' });
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor({ headers: { authorization: `Bearer ${noExp}` } }),
        ),
      HttpStatus.UNAUTHORIZED,
      'INVALID_JWT_CLAIMS',
    );
  });

  it('should accept a valid user-service JWT and take userId only from the token', () => {
    const ctx = contextFor({
      headers: { authorization: `Bearer ${signUser(USER_7)}` },
      body: { userId: 999 },
    });
    expect(guard.canActivate(ctx)).toBe(true);
    const req = ctx.switchToHttp().getRequest<BillingRequest>();
    expect(req.billingPrincipal).toMatchObject({
      kind: 'USER',
      userId: 7,
      roles: ['USER'],
    });
  });

  it('should deny spoofed x-user-id header that differs from the JWT', () => {
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor({
            headers: {
              authorization: `Bearer ${signUser(USER_7)}`,
              'x-user-id': '1',
            },
          }),
        ),
      HttpStatus.FORBIDDEN,
      'SPOOFED_IDENTITY_HEADER',
    );
    expect(
      guard.canActivate(
        contextFor({
          headers: {
            authorization: `Bearer ${signUser(USER_7)}`,
            'x-user-id': '7',
          },
        }),
      ),
    ).toBe(true);
  });

  it('should fail closed when AUTH_JWT_SECRET is not configured', () => {
    const unconfigured = new BillingJwtAuthGuard(
      jwt,
      makeConfig({ AUTH_JWT_SECRET: '' }),
    );
    expectHttpError(
      () =>
        unconfigured.canActivate(
          contextFor({
            headers: { authorization: `Bearer ${signUser(USER_7)}` },
          }),
        ),
      HttpStatus.UNAUTHORIZED,
      'JWT_NOT_CONFIGURED',
    );
  });

  it('should map role ids from verified claims only', () => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    expect(toUserPrincipal({ id: 1, role: { id: 1 }, exp })?.roles).toEqual([
      'ADMIN',
      'USER',
    ]);
    expect(toUserPrincipal({ id: 2, role: { id: 2 }, exp })?.roles).toEqual([
      'USER',
    ]);
    expect(toUserPrincipal({ id: 3, role: { id: 99 }, exp })).toBeNull();
    expect(toUserPrincipal({ id: '3', role: { id: 2 }, exp })).toBeNull();
  });
});

describe('BillingRolesGuard & BillingOwnershipGuard', () => {
  const jwtGuard = new BillingJwtAuthGuard(jwt, makeConfig());
  const roles = new BillingRolesGuard(new Reflector());
  const ownership = new BillingOwnershipGuard(new Reflector());

  function authenticated(
    payload: Record<string, unknown>,
    request: Partial<BillingRequest>,
    handler: () => void,
  ): ExecutionContext {
    const ctx = contextFor(
      {
        ...request,
        headers: {
          authorization: `Bearer ${signUser(payload)}`,
          ...(request.headers ?? {}),
        },
      },
      handler,
    );
    jwtGuard.canActivate(ctx);
    return ctx;
  }

  it('should deny spoofed admin (x-user-role header) without admin claim', () => {
    const ctx = authenticated(
      USER_7,
      { headers: { 'x-user-role': JSON.stringify({ id: 1 }) } },
      TestHandlers.prototype.admin,
    );
    expectHttpError(
      () => roles.canActivate(ctx),
      HttpStatus.FORBIDDEN,
      'FORBIDDEN_ROLE',
    );
  });

  it('should allow ADMIN from verified claims', () => {
    const ctx = authenticated(ADMIN_1, {}, TestHandlers.prototype.admin);
    expect(roles.canActivate(ctx)).toBe(true);
  });

  it('should deny cross-user access on write endpoints, even for ADMIN', () => {
    const userCtx = authenticated(
      USER_7,
      { body: { userId: 2 } },
      TestHandlers.prototype.write,
    );
    expectHttpError(
      () => ownership.canActivate(userCtx),
      HttpStatus.FORBIDDEN,
      'FORBIDDEN_CROSS_USER_ACCESS',
    );
    const adminCtx = authenticated(
      ADMIN_1,
      { body: { userId: 2 } },
      TestHandlers.prototype.write,
    );
    expectHttpError(
      () => ownership.canActivate(adminCtx),
      HttpStatus.FORBIDDEN,
      'FORBIDDEN_CROSS_USER_ACCESS',
    );
  });

  it('should allow ADMIN to read another user only where allowAdmin is set', () => {
    const userCtx = authenticated(
      USER_7,
      { query: { userId: '2' } },
      TestHandlers.prototype.read,
    );
    expectHttpError(
      () => ownership.canActivate(userCtx),
      HttpStatus.FORBIDDEN,
      'FORBIDDEN_CROSS_USER_ACCESS',
    );
    const adminCtx = authenticated(
      ADMIN_1,
      { query: { userId: '2' } },
      TestHandlers.prototype.read,
    );
    expect(ownership.canActivate(adminCtx)).toBe(true);
    expect(
      adminCtx.switchToHttp().getRequest<BillingRequest>()
        .billingEffectiveUserId,
    ).toBe(2);
  });

  it('should default to the JWT user and reject malformed userId', () => {
    const ctx = authenticated(USER_7, {}, TestHandlers.prototype.write);
    expect(ownership.canActivate(ctx)).toBe(true);
    expect(
      ctx.switchToHttp().getRequest<BillingRequest>().billingEffectiveUserId,
    ).toBe(7);
    const bad = authenticated(
      USER_7,
      { body: { userId: '7; DROP' } },
      TestHandlers.prototype.write,
    );
    expectHttpError(
      () => ownership.canActivate(bad),
      HttpStatus.BAD_REQUEST,
      'INVALID_USER_ID',
    );
  });
});

describe('BillingServiceAuthGuard', () => {
  const guard = new BillingServiceAuthGuard(new Reflector(), makeConfig());

  it('should deny service endpoint unauthenticated', () => {
    expectHttpError(
      () => guard.canActivate(contextFor({}, TestHandlers.prototype.deduct)),
      HttpStatus.UNAUTHORIZED,
      'MISSING_SERVICE_CREDENTIALS',
    );
  });

  it('should deny a user JWT on service endpoints', () => {
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor(
            { headers: { authorization: `Bearer ${signUser(ADMIN_1)}` } },
            TestHandlers.prototype.deduct,
          ),
        ),
      HttpStatus.UNAUTHORIZED,
      'MISSING_SERVICE_CREDENTIALS',
    );
  });

  it('should deny wrong token and services not allowed for the route', () => {
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor(
            {
              headers: {
                'x-internal-service-name': 'matching-service',
                'x-internal-service-token': 'wrong',
              },
            },
            TestHandlers.prototype.deduct,
          ),
        ),
      HttpStatus.UNAUTHORIZED,
      'INVALID_SERVICE_CREDENTIALS',
    );
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor(
            {
              headers: {
                'x-internal-service-name': 'user-service',
                'x-internal-service-token': USER_SVC_TOKEN,
              },
            },
            TestHandlers.prototype.deduct,
          ),
        ),
      HttpStatus.FORBIDDEN,
      'SERVICE_NOT_ALLOWED',
    );
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor(
            {
              headers: {
                'x-internal-service-name': 'user-service',
                'x-internal-service-token': MATCHING_TOKEN,
              },
            },
            TestHandlers.prototype.deduct,
          ),
        ),
      HttpStatus.UNAUTHORIZED,
      'INVALID_SERVICE_CREDENTIALS',
    );
  });

  it('should accept the correct service token', () => {
    const ctx = contextFor(
      {
        headers: {
          'x-internal-service-name': 'matching-service',
          'x-internal-service-token': MATCHING_TOKEN,
        },
      },
      TestHandlers.prototype.deduct,
    );
    expect(guard.canActivate(ctx)).toBe(true);
    expect(
      ctx.switchToHttp().getRequest<BillingRequest>().billingPrincipal,
    ).toEqual({
      kind: 'SERVICE',
      serviceName: 'matching-service',
      legacy: false,
    });
  });

  it('should allow the legacy local flag only from loopback, only on allowed routes, without JWT', () => {
    const legacy = new BillingServiceAuthGuard(
      new Reflector(),
      makeConfig({
        BILLING_ALLOW_LEGACY_UNAUTHENTICATED_SERVICE_CALLS: 'true',
      }),
    );
    const loopback = {
      socket: { remoteAddress: '127.0.0.1' },
    } as Partial<BillingRequest>;
    expect(
      legacy.canActivate(contextFor(loopback, TestHandlers.prototype.deduct)),
    ).toBe(true);
    expectHttpError(
      () => legacy.canActivate(contextFor({}, TestHandlers.prototype.deduct)),
      HttpStatus.UNAUTHORIZED,
      'MISSING_SERVICE_CREDENTIALS',
    );
    expectHttpError(
      () =>
        legacy.canActivate(
          contextFor(loopback, TestHandlers.prototype.strictService),
        ),
      HttpStatus.UNAUTHORIZED,
      'MISSING_SERVICE_CREDENTIALS',
    );
    expectHttpError(
      () =>
        legacy.canActivate(
          contextFor(
            { ...loopback, headers: { authorization: 'Bearer x.y.z' } },
            TestHandlers.prototype.deduct,
          ),
        ),
      HttpStatus.UNAUTHORIZED,
      'MISSING_SERVICE_CREDENTIALS',
    );
  });

  it('should refuse to start production with the legacy flag (fail closed)', () => {
    expect(() =>
      buildSecurityConfig({
        NODE_ENV: 'production',
        AUTH_JWT_SECRET: JWT_SECRET,
        BILLING_ALLOW_LEGACY_UNAUTHENTICATED_SERVICE_CALLS: 'true',
      }),
    ).toThrow(/bị cấm ở production/);
  });
});

describe('WebhookSignatureGuard', () => {
  const guard = new WebhookSignatureGuard(new Reflector(), makeConfig());

  function tingeeSignedRequest(
    body: Record<string, unknown>,
    options?: {
      secret?: string;
      offsetSeconds?: number;
      eventId?: string;
      rawBodyOverride?: string;
    },
  ): Partial<BillingRequest> {
    const rawBody = JSON.stringify(body);
    const ts = formatTingeeRequestTimestamp(
      new Date(Date.now() + (options?.offsetSeconds ?? -2) * 1000),
    );
    const sig = computeTingeeSignature(
      options?.secret ?? TINGEE_SECRET,
      ts,
      rawBody,
    );
    const effectiveRaw = options?.rawBodyOverride ?? rawBody;
    return {
      headers: {
        'x-request-timestamp': ts,
        'x-signature': sig,
        ...(options?.eventId ? { 'x-request-id': options.eventId } : {}),
      },
      body: JSON.parse(effectiveRaw) as Record<string, unknown>,
      rawBody: Buffer.from(effectiveRaw, 'utf8'),
    };
  }

  const tingeePayload = () => ({
    clientId: TINGEE_CLIENT_ID,
    orderCode: 'GM7123AB',
    amountPaid: 49000,
    currency: 'VND',
    providerTxId: 'TG-FT123',
    paymentStatus: 'SUCCESS',
    code: '00',
  });

  it('should deny unsigned webhook', () => {
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor(
            { body: { orderCode: 'GM1', amountPaid: 1 } },
            TestHandlers.prototype.webhook,
          ),
        ),
      HttpStatus.UNAUTHORIZED,
      'WEBHOOK_SIGNATURE_MISSING',
    );
  });

  it('should deny a JWT used as webhook credential', () => {
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor(
            {
              headers: { authorization: `Bearer ${signUser(ADMIN_1)}` },
              body: {},
            },
            TestHandlers.prototype.webhook,
          ),
        ),
      HttpStatus.UNAUTHORIZED,
      'WEBHOOK_SIGNATURE_MISSING',
    );
  });

  it('should verify Tingee HMAC-SHA512 signature in constant time and reject wrong secrets', () => {
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor(
            tingeeSignedRequest(tingeePayload(), {
              secret: 'wrong-tingee-secret-0000000000000000',
            }),
            TestHandlers.prototype.webhook,
          ),
        ),
      HttpStatus.UNAUTHORIZED,
      'WEBHOOK_SIGNATURE_INVALID',
    );
    const ctx = contextFor(
      tingeeSignedRequest(tingeePayload(), { eventId: 'evt-555' }),
      TestHandlers.prototype.webhook,
    );
    expect(guard.canActivate(ctx)).toBe(true);
    expect(
      ctx.switchToHttp().getRequest<BillingRequest>().billingWebhook,
    ).toMatchObject({
      provider: 'TINGEE',
      eventId: 'evt-555',
      merchantId: TINGEE_CLIENT_ID,
    });
  });

  it('should reject tampered Tingee rawBody payloads and mismatched merchant clientId', () => {
    const tampered = tingeeSignedRequest(tingeePayload(), {
      rawBodyOverride: JSON.stringify({ ...tingeePayload(), amountPaid: 1 }),
    });
    expectHttpError(
      () =>
        guard.canActivate(contextFor(tampered, TestHandlers.prototype.webhook)),
      HttpStatus.UNAUTHORIZED,
      'WEBHOOK_SIGNATURE_INVALID',
    );

    const wrongMerchant = tingeeSignedRequest({
      ...tingeePayload(),
      clientId: 'other-merchant-client-99',
    });
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor(wrongMerchant, TestHandlers.prototype.webhook),
        ),
      HttpStatus.BAD_REQUEST,
      'WEBHOOK_MERCHANT_MISMATCH',
    );
  });

  it('should reject replayed/old and future-dated webhooks', () => {
    const old = tingeeSignedRequest(tingeePayload(), {
      offsetSeconds: -3 * 24 * 3600,
    });
    expectHttpError(
      () => guard.canActivate(contextFor(old, TestHandlers.prototype.webhook)),
      HttpStatus.UNAUTHORIZED,
      'WEBHOOK_EXPIRED',
    );
    const future = tingeeSignedRequest(tingeePayload(), {
      offsetSeconds: 3600,
    });
    expectHttpError(
      () =>
        guard.canActivate(contextFor(future, TestHandlers.prototype.webhook)),
      HttpStatus.UNAUTHORIZED,
      'WEBHOOK_TIMESTAMP_IN_FUTURE',
    );
  });

  it('should limit body size', () => {
    const req = tingeeSignedRequest(tingeePayload());
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor(
            {
              ...req,
              headers: {
                ...(req.headers ?? {}),
                'content-length': String(10 * 1024 * 1024),
              },
            },
            TestHandlers.prototype.webhook,
          ),
        ),
      HttpStatus.PAYLOAD_TOO_LARGE,
      'WEBHOOK_PAYLOAD_TOO_LARGE',
    );
  });

  it('should fail closed when provider credentials are not configured', () => {
    const unconfigured = new WebhookSignatureGuard(
      new Reflector(),
      makeConfig({
        TINGEE_WEBHOOK_CLIENT_ID: '',
        TINGEE_WEBHOOK_SECRET_TOKEN: '',
      }),
    );
    expectHttpError(
      () =>
        unconfigured.canActivate(
          contextFor(
            tingeeSignedRequest(tingeePayload()),
            TestHandlers.prototype.webhook,
          ),
        ),
      HttpStatus.UNAUTHORIZED,
      'WEBHOOK_PROVIDER_NOT_CONFIGURED',
    );
  });
});
