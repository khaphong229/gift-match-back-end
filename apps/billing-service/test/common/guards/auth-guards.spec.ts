import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { ExecutionContext } from '@nestjs/common';
import { BillingConfig } from '../../../src/config/billing-config.type';
import { buildAppConfig } from '../../../src/config/app.config';
import { buildDatabaseConfig } from '../../../src/config/database.config';
import { buildPayosConfig } from '../../../src/config/payos.config';
import { buildSecurityConfig } from '../../../src/config/security.config';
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
  computePayosPayoutSignature,
  computePayosWebhookSignature,
} from '../../../src/modules/payos/payos-signer';

const JWT_SECRET = 'unit-test-only-jwt-secret-0123456789abcdef';
const OTHER_SECRET = 'unit-test-only-refresh-secret-0123456789ab';
const MATCHING_TOKEN = 'unit-test-only-matching-token-0123456789ab';
const USER_SVC_TOKEN = 'unit-test-only-user-svc-token-0123456789ab';
const PAYOS_CHECKSUM_KEY = 'unit-test-only-payos-checksum-0123456789ab';
const PAYOS_PAYOUT_CHECKSUM_KEY =
  'unit-test-only-payos-payout-checksum-0123456789ab';

function makeConfig(
  extra: Record<string, string> = {},
): ConfigService<BillingConfig, true> {
  const env: Record<string, string> = {
    NODE_ENV: 'test',
    DATABASE_PASSWORD: 'unit-test-only-db-password',
    AUTH_JWT_SECRET: JWT_SECRET,
    BILLING_INTERNAL_SERVICE_TOKENS: `matching-service:${MATCHING_TOKEN},user-service:${USER_SVC_TOKEN}`,
    PAYOS_CHECKSUM_KEY,
    PAYOS_PAYOUT_CHECKSUM_KEY,
    ...extra,
  };
  return new ConfigService<BillingConfig, true>({
    app: buildAppConfig(env),
    database: buildDatabaseConfig(env),
    security: buildSecurityConfig(env),
    payos: buildPayosConfig(env),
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

  @WebhookProviderPolicy('PAYOS')
  webhook(): void {}

  @WebhookProviderPolicy('PAYOS_PAYOUT')
  payoutWebhook(): void {}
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

  function payosPaymentSignedRequest(
    data: Record<string, unknown>,
    options?: {
      checksumKey?: string;
      rawBodyOverride?: string;
      headerOnly?: boolean;
    },
  ): Partial<BillingRequest> {
    const signature = computePayosWebhookSignature(
      options?.checksumKey ?? PAYOS_CHECKSUM_KEY,
      data,
    );
    const body = options?.headerOnly
      ? {
          code: '00',
          desc: 'success',
          success: true,
          data,
        }
      : {
          code: '00',
          desc: 'success',
          success: true,
          data,
          signature,
        };
    const rawBody = options?.rawBodyOverride ?? JSON.stringify(body);
    return {
      headers: {
        ...(options?.headerOnly ? { 'x-signature': signature } : {}),
      },
      body: JSON.parse(rawBody) as Record<string, unknown>,
      rawBody: Buffer.from(rawBody, 'utf8'),
    };
  }

  function payosPayoutSignedRequest(
    data: Record<string, unknown>,
    options?: {
      checksumKey?: string;
      asHeader?: boolean;
      rawBodyOverride?: string;
    },
  ): Partial<BillingRequest> {
    const signature = computePayosPayoutSignature(
      options?.checksumKey ?? PAYOS_PAYOUT_CHECKSUM_KEY,
      data,
    );
    const body = options?.asHeader
      ? {
          code: '00',
          desc: 'success',
          success: true,
          data,
        }
      : {
          code: '00',
          desc: 'success',
          success: true,
          data,
          signature,
        };
    const rawBody = options?.rawBodyOverride ?? JSON.stringify(body);
    return {
      headers: {
        ...(options?.asHeader ? { 'x-signature': signature } : {}),
      },
      body: JSON.parse(rawBody) as Record<string, unknown>,
      rawBody: Buffer.from(rawBody, 'utf8'),
    };
  }

  const payosPaymentData = () => ({
    orderCode: 712345678,
    amount: 49000,
    description: 'GM7123AB',
    accountNumber: '0123456789',
    reference: 'FT2611270001',
    transactionDateTime: '2026-11-27 12:00:00',
    currency: 'VND',
    paymentLinkId: 'plink-712345678',
    code: '00',
    desc: 'success',
  });

  const payosPayoutData = () => ({
    id: 'po_123456',
    referenceId: 'wd_ref_123456',
    approvalState: 'COMPLETED',
    transactions: [
      {
        id: 'potx_1',
        referenceId: 'wd_ref_123456_1',
        amount: 50000,
        state: 'SUCCEEDED',
      },
    ],
  });

  it('should deny unsigned webhook', () => {
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor(
            { body: { code: '00', data: { orderCode: 1, amount: 1 } } },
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
      'WEBHOOK_JWT_FORBIDDEN',
    );
  });

  it('should verify payOS HMAC-SHA256 payment webhook signature and reject wrong checksum keys', () => {
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor(
            payosPaymentSignedRequest(payosPaymentData(), {
              checksumKey: 'wrong-payos-checksum-key-0000000000',
            }),
            TestHandlers.prototype.webhook,
          ),
        ),
      HttpStatus.UNAUTHORIZED,
      'WEBHOOK_SIGNATURE_INVALID',
    );
    const ctx = contextFor(
      payosPaymentSignedRequest(payosPaymentData()),
      TestHandlers.prototype.webhook,
    );
    expect(guard.canActivate(ctx)).toBe(true);
    expect(
      ctx.switchToHttp().getRequest<BillingRequest>().billingWebhook,
    ).toMatchObject({
      provider: 'PAYOS',
      eventId: 'FT2611270001',
    });
  });

  it('should reject tampered payOS webhook data payloads', () => {
    const valid = payosPaymentSignedRequest(payosPaymentData());
    const tamperedBody = {
      ...(valid.body as Record<string, unknown>),
      data: { ...payosPaymentData(), amount: 1 },
    };
    const tamperedRaw = JSON.stringify(tamperedBody);
    expectHttpError(
      () =>
        guard.canActivate(
          contextFor(
            {
              headers: valid.headers,
              body: tamperedBody,
              rawBody: Buffer.from(tamperedRaw, 'utf8'),
            },
            TestHandlers.prototype.webhook,
          ),
        ),
      HttpStatus.UNAUTHORIZED,
      'WEBHOOK_SIGNATURE_INVALID',
    );
  });

  it('should verify payOS payout webhook signature in body and x-signature header', () => {
    const ctxBody = contextFor(
      payosPayoutSignedRequest(payosPayoutData()),
      TestHandlers.prototype.payoutWebhook,
    );
    expect(guard.canActivate(ctxBody)).toBe(true);
    expect(
      ctxBody.switchToHttp().getRequest<BillingRequest>().billingWebhook,
    ).toMatchObject({
      provider: 'PAYOS_PAYOUT',
    });

    const ctxHeader = contextFor(
      payosPayoutSignedRequest(payosPayoutData(), { asHeader: true }),
      TestHandlers.prototype.payoutWebhook,
    );
    expect(guard.canActivate(ctxHeader)).toBe(true);

    expectHttpError(
      () =>
        guard.canActivate(
          contextFor(
            payosPayoutSignedRequest(payosPayoutData(), {
              checksumKey: 'wrong-payout-checksum-key-000000000',
            }),
            TestHandlers.prototype.payoutWebhook,
          ),
        ),
      HttpStatus.UNAUTHORIZED,
      'WEBHOOK_SIGNATURE_INVALID',
    );
  });

  it('should limit body size', () => {
    const req = payosPaymentSignedRequest(payosPaymentData());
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

  it('should fail closed when payOS checksum key is not configured', () => {
    const unconfigured = new WebhookSignatureGuard(
      new Reflector(),
      makeConfig({
        PAYOS_CHECKSUM_KEY: '',
        PAYOS_PAYOUT_CHECKSUM_KEY: '',
      }),
    );
    expectHttpError(
      () =>
        unconfigured.canActivate(
          contextFor(
            payosPaymentSignedRequest(payosPaymentData()),
            TestHandlers.prototype.webhook,
          ),
        ),
      HttpStatus.UNAUTHORIZED,
      'WEBHOOK_PROVIDER_NOT_CONFIGURED',
    );
  });
});
