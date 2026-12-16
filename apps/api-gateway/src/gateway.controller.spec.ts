import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  INestApplication,
  InternalServerErrorException,
  UnauthorizedException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Request, Response } from 'express';
import request from 'supertest';
import { ResilientHttpService } from '@app/common';
import { BillingAuthModule } from '../../billing-service/src/common/auth/billing-auth.module';
import {
  PAYOS_CLIENT,
  PayosClient,
} from '../../billing-service/src/modules/payos/payos.client';
import { computePayosWebhookSignature } from '../../billing-service/src/modules/payos/payos-signer';
import { SubscriptionModule } from '../../billing-service/src/modules/subscription/subscription.module';
import {
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  TEST_JWT_SECRET,
  TEST_PAYOS_API_KEY,
  TEST_PAYOS_CHECKSUM_KEY,
  TEST_PAYOS_CLIENT_ID,
  USER_7,
} from '../../billing-service/test/billing-test-app';
import { WalletModule } from '../../billing-service/src/modules/wallet/wallet.module';
import { GatewayController } from './gateway.controller';
import { GatewayModule } from './gateway.module';

function createMockResponse() {
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    ended: false,
    setHeader: jest.fn((key: string, val: string) => {
      headers[key] = val;
    }),
    status: jest.fn().mockImplementation((code: number) => {
      res.statusCode = code;
      return res;
    }),
    json: jest.fn().mockImplementation((payload: unknown) => {
      res.body = payload;
      return res;
    }),
    end: jest.fn().mockImplementation(() => {
      res.ended = true;
      return res;
    }),
    headers,
  };
  return res;
}

async function expectGatewayHttpError(
  promise: Promise<unknown>,
  expectedClass: new (...args: never[]) => HttpException,
  expectedStatus: number,
  expectedErrorCode: string,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(expectedClass);
  const httpErr = caught as HttpException;
  expect(httpErr.getStatus()).toBe(expectedStatus);
  expect(httpErr.getResponse()).toMatchObject({
    errorCode: expectedErrorCode,
  });
}

describe('GatewayController (ADM01 Admin Guard, Routing & Headers)', () => {
  const secret = 'test-only-hs256-jwt-secret-key-with-36-chars';
  const originalEnv = { ...process.env };
  let controller: GatewayController;
  let resilientHttp: ResilientHttpService;
  let jwtService: JwtService;

  beforeEach(() => {
    delete process.env.GATEWAY_ENFORCE_JWT;
    delete process.env.GATEWAY_RATE_LIMIT_PER_MIN;
    process.env.AUTH_JWT_SECRET = secret;
    process.env.NODE_ENV = 'test';
    resilientHttp = new ResilientHttpService();
    jwtService = new JwtService({ secret });
    controller = new GatewayController(resilientHttp, jwtService);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('should reject missing Bearer JWT with 401 GATEWAY_MISSING_JWT on mapped, unmapped, and /api/v1/users admin routes', async () => {
    for (const url of [
      '/api/v1/admin/products',
      '/api/v1/admin/matching/rules',
      '/api/v1/admin/reminders',
      '/api/v1/admin/unmapped-endpoint',
      '/api/v1/users',
    ]) {
      const req = {
        ip: '10.0.0.1',
        method: 'GET',
        originalUrl: url,
        headers: {},
      } as unknown as Request;

      await expectGatewayHttpError(
        controller.proxyRequest(
          req,
          createMockResponse() as unknown as Response,
        ),
        UnauthorizedException,
        HttpStatus.UNAUTHORIZED,
        'GATEWAY_MISSING_JWT',
      );
    }
  });

  it('should reject malformed, non-HS256, or subject-less JWT with 401 GATEWAY_INVALID_JWT', async () => {
    const hs384Token = jwtService.sign(
      { id: 1, role: { id: 1 } },
      { secret, algorithm: 'HS384' },
    );
    const nullSubjectToken = jwtService.sign(
      { id: null, role: { id: 1 } },
      { secret, algorithm: 'HS256' },
    );

    for (const rawAuth of [
      'Bearer invalid.jwt.token',
      `Bearer ${hs384Token}`,
      `Bearer ${nullSubjectToken}`,
      'Basic dXNlcjpwYXNz',
    ]) {
      const req = {
        ip: '10.0.0.2',
        method: 'POST',
        originalUrl: '/api/v1/admin/products',
        headers: { authorization: rawAuth },
      } as unknown as Request;

      await expectGatewayHttpError(
        controller.proxyRequest(
          req,
          createMockResponse() as unknown as Response,
        ),
        UnauthorizedException,
        HttpStatus.UNAUTHORIZED,
        'GATEWAY_INVALID_JWT',
      );
    }
  });

  it('should reject non-admin role claims (including boolean/array id coercion attempts) with 403 FORBIDDEN_ADMIN_ONLY', async () => {
    const invalidAdminRoleClaims: unknown[] = [
      { id: 2, name: 'User' },
      { id: true },
      { id: [1] },
      'USER',
      null,
    ];

    for (const roleClaim of invalidAdminRoleClaims) {
      const token = jwtService.sign(
        { id: 10, role: roleClaim },
        { secret, algorithm: 'HS256' },
      );

      for (const url of [
        '/api/v1/admin/products',
        '/api/v1/admin/billing/dashboard',
        '/api/v1/admin/unmapped-endpoint',
        '/api/v1/users',
      ]) {
        const req = {
          ip: '10.0.0.3',
          method: 'GET',
          originalUrl: url,
          headers: { authorization: `Bearer ${token}` },
        } as unknown as Request;

        await expectGatewayHttpError(
          controller.proxyRequest(
            req,
            createMockResponse() as unknown as Response,
          ),
          ForbiddenException,
          HttpStatus.FORBIDDEN,
          'FORBIDDEN_ADMIN_ONLY',
        );
      }
    }
  });

  it('should reject encoded dot-segments, backslashes, and duplicate slashes (//) with 400 INVALID_REQUEST_PATH', async () => {
    const spy = jest.spyOn(resilientHttp, 'request');

    for (const traversalUrl of [
      '/api/v1/discovery/%2e%2e/products',
      '/api/v1/discovery/%2E%2E/admin/products',
      '/api/v1/discovery/../internal/products/candidates',
      '/api/v1/products%2f101',
      '/api/v1/products\\101',
      '/api/v1/auth//refresh',
      '//api/v1/products',
    ]) {
      const req = {
        ip: '10.0.0.9',
        method: 'POST',
        originalUrl: traversalUrl,
        headers: {},
      } as unknown as Request;

      await expectGatewayHttpError(
        controller.proxyRequest(
          req,
          createMockResponse() as unknown as Response,
        ),
        BadRequestException,
        HttpStatus.BAD_REQUEST,
        'INVALID_REQUEST_PATH',
      );
    }

    expect(spy).not.toHaveBeenCalled();
  });

  it('should reject non-admin mutations on /api/v1/products* including invalid id=0 and non-POST affiliate-click', async () => {
    const userToken = jwtService.sign(
      { id: 10, role: { id: 2 } },
      { secret, algorithm: 'HS256' },
    );

    await expectGatewayHttpError(
      controller.proxyRequest(
        {
          ip: '10.0.0.4',
          method: 'POST',
          originalUrl: '/api/v1/products',
          headers: {},
          body: { sku: 'TEST' },
        } as unknown as Request,
        createMockResponse() as unknown as Response,
      ),
      UnauthorizedException,
      HttpStatus.UNAUTHORIZED,
      'GATEWAY_MISSING_JWT',
    );

    for (const [method, url] of [
      ['POST', '/api/v1/products/import-csv'],
      ['PATCH', '/api/v1/products/101'],
      ['DELETE', '/api/v1/products/101'],
      ['DELETE', '/api/v1/products/101/affiliate-click'],
      ['POST', '/api/v1/products/0/affiliate-click'],
    ] as const) {
      await expectGatewayHttpError(
        controller.proxyRequest(
          {
            ip: '10.0.0.4',
            method,
            originalUrl: url,
            headers: { authorization: `Bearer ${userToken}` },
          } as unknown as Request,
          createMockResponse() as unknown as Response,
        ),
        ForbiddenException,
        HttpStatus.FORBIDDEN,
        'FORBIDDEN_ADMIN_ONLY',
      );
    }
  });

  it('should allow valid admin role variants, rewrite /api/v1/admin/users to /api/v1/users, strip spoofed headers, and preserve 201 status', async () => {
    const spy = jest.spyOn(resilientHttp, 'request').mockResolvedValue({
      status: HttpStatus.CREATED,
      data: { id: 105, sku: 'GM-NEW-105' },
      telemetry: {
        serviceName: 'catalog-service',
        attempts: 1,
        durationMs: 4,
        circuitState: 'CLOSED',
      },
    });

    for (const roleVariant of [
      { id: 1, name: 'Admin' },
      'ADMIN',
      ['USER', 'ADMIN'],
    ]) {
      spy.mockClear();
      const adminToken = jwtService.sign(
        { id: 1, role: roleVariant },
        { secret, algorithm: 'HS256' },
      );

      const req = {
        ip: '127.0.0.1',
        method: 'POST',
        originalUrl: '/api/v1/admin/products?dryRun=true',
        headers: {
          authorization: `bearer ${adminToken}`,
          'user-agent': 'GiftMatchAdminWeb/1.0',
          'x-forwarded-for': '203.0.113.10',
          'idempotency-key': 'idem-123',
          'x-user-id': '9999',
          'x-user-role': '{"id":99}',
          'x-internal-service-token': 'forged-service-token',
        },
        body: { sku: 'GM-NEW-105' },
      } as unknown as Request;
      const res = createMockResponse();

      await controller.proxyRequest(req, res as unknown as Response);

      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          serviceName: 'catalog-service',
          url: 'http://localhost:3002/api/v1/admin/products?dryRun=true',
          method: 'POST',
          maxRetries: 0,
          headers: {
            authorization: `bearer ${adminToken}`,
            'user-agent': 'GiftMatchAdminWeb/1.0',
            'x-forwarded-for': '203.0.113.10',
            'idempotency-key': 'idem-123',
            'x-request-id': expect.any(String) as string,
            'x-user-id': '1',
            'x-user-role': JSON.stringify(roleVariant),
          },
        }),
      );
      expect(res.status).toHaveBeenCalledWith(HttpStatus.CREATED);
      expect(res.body).toEqual({ id: 105, sku: 'GM-NEW-105' });
    }

    const adminToken = jwtService.sign(
      { id: 1, role: { id: 1 } },
      { secret, algorithm: 'HS256' },
    );
    spy.mockClear();
    await controller.proxyRequest(
      {
        ip: '127.0.0.1',
        method: 'GET',
        originalUrl: '/api/v1/admin/users/42?page=1',
        headers: { authorization: `Bearer ${adminToken}` },
      } as unknown as Request,
      createMockResponse() as unknown as Response,
    );
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'user-service',
        url: 'http://localhost:3001/api/v1/users/42?page=1',
        maxRetries: 2,
      }),
    );
  });

  it('should forward refresh token on trailing-slash POST /api/v1/auth/refresh/ and rawBody bytes on payment webhook', async () => {
    const refreshJwt = new JwtService({
      secret: 'separate-refresh-secret-for-user-service',
    }).sign({ sessionId: 42, hash: 'abc' });

    const spy = jest
      .spyOn(resilientHttp, 'request')
      .mockResolvedValueOnce({
        status: HttpStatus.OK,
        data: { token: 'new-access-token' },
        telemetry: {
          serviceName: 'user-service',
          attempts: 1,
          durationMs: 3,
          circuitState: 'CLOSED',
        },
      })
      .mockResolvedValueOnce({
        status: HttpStatus.OK,
        data: { code: '00' },
        telemetry: {
          serviceName: 'billing-service',
          attempts: 1,
          durationMs: 3,
          circuitState: 'CLOSED',
        },
      });

    await controller.proxyRequest(
      {
        ip: '198.51.100.5',
        method: 'POST',
        originalUrl: '/api/v1/auth/refresh/',
        headers: {
          authorization: `Bearer ${refreshJwt}`,
          'x-user-id': '999',
        },
      } as unknown as Request,
      createMockResponse() as unknown as Response,
    );

    expect(spy.mock.calls[0][0].url).toBe(
      'http://localhost:3001/api/v1/auth/refresh',
    );
    expect(spy.mock.calls[0][0].headers).toEqual({
      'x-forwarded-for': '198.51.100.5',
      'x-request-id': expect.any(String) as string,
      authorization: `Bearer ${refreshJwt}`,
    });

    const exactRawBuffer = Buffer.from(
      '{ "orderCode": "ORD-1",   "amount": 99000 }',
      'utf8',
    );
    await controller.proxyRequest(
      {
        ip: '198.51.100.6',
        method: 'POST',
        originalUrl: '/api/v1/payments/tingee/gateway-webhook',
        headers: {
          'webhook-type': 'payment-notify',
          'x-signature': 'hmac-sha512-sig',
          'x-request-timestamp': '1794840000',
          'x-client-id': 'tingee-client-1',
          'x-user-id': '999',
          'x-legacy-mock-webhook': 'true',
        },
        body: { orderCode: 'ORD-1', amount: 99000 },
        rawBody: exactRawBuffer,
      } as unknown as Request,
      createMockResponse() as unknown as Response,
    );

    expect(spy.mock.calls[1][0].rawBody).toBe(exactRawBuffer);
    expect(spy.mock.calls[1][0].body).toBeUndefined();
    expect(spy.mock.calls[1][0].headers).toEqual({
      'x-forwarded-for': '198.51.100.6',
      'x-request-id': expect.any(String) as string,
      'webhook-type': 'payment-notify',
      'x-signature': 'hmac-sha512-sig',
      'x-request-timestamp': '1794840000',
      'x-client-id': 'tingee-client-1',
    });
  });

  it('should use maxRetries=2 on GET /api/v1/products, allow public affiliate click POST, and end cleanly on 204 No Content', async () => {
    const spy = jest
      .spyOn(resilientHttp, 'request')
      .mockResolvedValueOnce({
        status: HttpStatus.OK,
        data: [],
        telemetry: {
          serviceName: 'catalog-service',
          attempts: 1,
          durationMs: 2,
          circuitState: 'CLOSED',
        },
      })
      .mockResolvedValueOnce({
        status: HttpStatus.OK,
        data: { productId: 101, clickCount: 143 },
        telemetry: {
          serviceName: 'catalog-service',
          attempts: 1,
          durationMs: 2,
          circuitState: 'CLOSED',
        },
      })
      .mockResolvedValueOnce({
        status: HttpStatus.NO_CONTENT,
        data: null,
        telemetry: {
          serviceName: 'user-service',
          attempts: 1,
          durationMs: 2,
          circuitState: 'CLOSED',
        },
      });

    await controller.proxyRequest(
      {
        ip: '198.51.100.20',
        method: 'GET',
        originalUrl: '/api/v1/products?maxPrice=500000',
        headers: {},
      } as unknown as Request,
      createMockResponse() as unknown as Response,
    );
    expect(spy.mock.calls[0][0].maxRetries).toBe(2);
    expect(spy.mock.calls[0][0].url).toBe(
      'http://localhost:3002/api/v1/products?maxPrice=500000',
    );

    await controller.proxyRequest(
      {
        ip: '198.51.100.22',
        method: 'POST',
        originalUrl: '/api/v1/products/101/affiliate-click/',
        headers: {
          'user-agent': 'GiftMatchBrowser/1.0',
          'x-user-id': '999',
        },
        body: { sourceScreen: 'PRODUCT_DETAIL' },
      } as unknown as Request,
      createMockResponse() as unknown as Response,
    );
    expect(spy.mock.calls[1][0].maxRetries).toBe(0);
    expect(spy.mock.calls[1][0].headers).toEqual({
      'user-agent': 'GiftMatchBrowser/1.0',
      'x-forwarded-for': '198.51.100.22',
      'x-request-id': expect.any(String) as string,
    });

    const noContentRes = createMockResponse();
    await controller.proxyRequest(
      {
        ip: '198.51.100.23',
        method: 'POST',
        originalUrl: '/api/v1/auth/logout',
        headers: {},
      } as unknown as Request,
      noContentRes as unknown as Response,
    );
    expect(noContentRes.status).toHaveBeenCalledWith(HttpStatus.NO_CONTENT);
    expect(noContentRes.end).toHaveBeenCalledTimes(1);
    expect(noContentRes.json).not.toHaveBeenCalled();
  });

  it('should allow more time for User Service auth requests without retrying non-idempotent POSTs', async () => {
    process.env.HTTP_TIMEOUT_MS = '3000';
    delete process.env.HTTP_AUTH_TIMEOUT_MS;
    const spy = jest.spyOn(resilientHttp, 'request').mockResolvedValueOnce({
      status: HttpStatus.OK,
      data: { token: 'access-token' },
      telemetry: {
        serviceName: 'user-service',
        attempts: 1,
        durationMs: 25,
        circuitState: 'CLOSED',
      },
    });

    await controller.proxyRequest(
      {
        ip: '198.51.100.24',
        method: 'POST',
        originalUrl: '/api/v1/auth/email/login',
        headers: {},
        body: { email: 'user@example.com', password: 'secret' },
      } as unknown as Request,
      createMockResponse() as unknown as Response,
    );

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'user-service',
        url: 'http://localhost:3001/api/v1/auth/email/login',
        timeoutMs: 15000,
        maxRetries: 0,
      }),
    );
  });

  it('should route admin notification-logs and broadcasts to reminder-service with extended timeout', async () => {
    process.env.HTTP_TIMEOUT_MS = '3000';
    delete process.env.HTTP_REMINDER_TIMEOUT_MS;
    const adminToken = jwtService.sign({
      id: 1,
      role: { id: 1, name: 'Admin' },
    });
    const spy = jest.spyOn(resilientHttp, 'request').mockResolvedValue({
      status: HttpStatus.OK,
      data: { items: [] },
      telemetry: {
        serviceName: 'reminder-service',
        attempts: 1,
        durationMs: 15,
        circuitState: 'CLOSED',
      },
    });

    await controller.proxyRequest(
      {
        ip: '198.51.100.25',
        method: 'GET',
        originalUrl: '/api/v1/admin/notification-logs?page=1&limit=10',
        headers: { authorization: `Bearer ${adminToken}` },
      } as unknown as Request,
      createMockResponse() as unknown as Response,
    );

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'reminder-service',
        url: 'http://localhost:3004/api/v1/admin/notification-logs?page=1&limit=10',
        timeoutMs: 15000,
        maxRetries: 2,
      }),
    );

    await controller.proxyRequest(
      {
        ip: '198.51.100.26',
        method: 'GET',
        originalUrl: '/api/v1/admin/broadcasts',
        headers: { authorization: `Bearer ${adminToken}` },
      } as unknown as Request,
      createMockResponse() as unknown as Response,
    );

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'reminder-service',
        url: 'http://localhost:3004/api/v1/admin/broadcasts',
        timeoutMs: 15000,
        maxRetries: 2,
      }),
    );
  });

  it('should fail closed with 500 GATEWAY_JWT_MISCONFIGURED in production when AUTH_JWT_SECRET is missing or weak', async () => {
    process.env.NODE_ENV = 'production';
    for (const badSecret of [
      '',
      'secret',
      'secret_jwt_giftmatch_mvp',
      'short',
    ]) {
      process.env.AUTH_JWT_SECRET = badSecret;

      await expectGatewayHttpError(
        controller.proxyRequest(
          {
            ip: '10.0.0.12',
            method: 'GET',
            originalUrl: '/api/v1/admin/products',
            headers: {},
          } as unknown as Request,
          createMockResponse() as unknown as Response,
        ),
        InternalServerErrorException,
        HttpStatus.INTERNAL_SERVER_ERROR,
        'GATEWAY_JWT_MISCONFIGURED',
      );
    }
  });

  it('should block external requests to /api/v1/internal/* with 404 GATEWAY_ROUTE_NOT_FOUND and enforce 429 GATEWAY_RATE_LIMIT_EXCEEDED', async () => {
    const internalRes = createMockResponse();
    await controller.proxyRequest(
      {
        ip: '10.0.0.8',
        method: 'POST',
        originalUrl: '/api/v1/internal/products/candidates',
        headers: {},
      } as unknown as Request,
      internalRes as unknown as Response,
    );
    expect(internalRes.status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(internalRes.body).toMatchObject({
      errorCode: 'GATEWAY_ROUTE_NOT_FOUND',
    });

    process.env.GATEWAY_RATE_LIMIT_PER_MIN = '2';
    jest.spyOn(resilientHttp, 'request').mockResolvedValue({
      status: HttpStatus.OK,
      data: [],
      telemetry: {
        serviceName: 'catalog-service',
        attempts: 1,
        durationMs: 1,
        circuitState: 'CLOSED',
      },
    });

    const makeReq = () =>
      ({
        ip: '192.0.2.50',
        method: 'GET',
        originalUrl: '/api/v1/products',
        headers: {},
      }) as unknown as Request;

    await controller.proxyRequest(
      makeReq(),
      createMockResponse() as unknown as Response,
    );
    await controller.proxyRequest(
      makeReq(),
      createMockResponse() as unknown as Response,
    );

    await expectGatewayHttpError(
      controller.proxyRequest(
        makeReq(),
        createMockResponse() as unknown as Response,
      ),
      HttpException,
      HttpStatus.TOO_MANY_REQUESTS,
      'GATEWAY_RATE_LIMIT_EXCEEDED',
    );
  });
});

describe('GatewayModule Real HTTP Pipeline (Express v5 + supertest)', () => {
  const secret = 'test-only-hs256-jwt-secret-key-with-36-chars';
  const originalEnv = { ...process.env };
  let app: INestApplication;
  let resilientHttp: ResilientHttpService;
  let jwtService: JwtService;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_JWT_SECRET = secret;

    const moduleRef = await Test.createTestingModule({
      imports: [GatewayModule],
    }).compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api', {
      exclude: ['/', '/health'],
    });
    app.enableVersioning({
      type: VersioningType.URI,
    });
    await app.init();

    resilientHttp = moduleRef.get(ResilientHttpService);
    jwtService = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    await app.close();
    process.env = { ...originalEnv };
  });

  it('should serve GET /api/v1/gateway/routes and serialize 401/403/400 exceptions cleanly over Express @Res()', async () => {
    const routesRes = await request(app.getHttpServer()).get(
      '/api/v1/gateway/routes',
    );
    expect(routesRes.status).toBe(200);
    expect(routesRes.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          prefix: '/api/v1/admin/users',
          rewritePrefix: '/api/v1/users',
          requiresAdmin: true,
        }),
      ]),
    );

    const missingJwtRes = await request(app.getHttpServer()).get(
      '/api/v1/admin/products',
    );
    expect(missingJwtRes.status).toBe(401);
    expect(missingJwtRes.body).toMatchObject({
      errorCode: 'GATEWAY_MISSING_JWT',
    });

    const userToken = jwtService.sign(
      { id: 15, role: { id: 2, name: 'User' } },
      { secret, algorithm: 'HS256' },
    );
    const forbiddenRes = await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${userToken}`);
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body).toMatchObject({
      errorCode: 'FORBIDDEN_ADMIN_ONLY',
    });

    const encodedSlashRes = await request(app.getHttpServer()).get(
      '/api/v1/products%2f101',
    );
    expect(encodedSlashRes.status).toBe(400);
    expect(encodedSlashRes.body).toMatchObject({
      errorCode: 'INVALID_REQUEST_PATH',
    });

    const server = app.getHttpServer() as http.Server;
    if (!server.listening) {
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
      );
    }
    const { port } = server.address() as AddressInfo;
    const rawWireTraversal = await new Promise<{
      status: number;
      body: Record<string, unknown>;
    }>((resolve, reject) => {
      const rawReq = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: '/api/v1/discovery/%2e%2e/products',
        },
        (rawRes) => {
          let chunks = '';
          rawRes.setEncoding('utf8');
          rawRes.on('data', (chunk: string) => {
            chunks += chunk;
          });
          rawRes.on('end', () => {
            resolve({
              status: rawRes.statusCode ?? 0,
              body: JSON.parse(chunks) as Record<string, unknown>,
            });
          });
        },
      );
      rawReq.on('error', reject);
      rawReq.end();
    });
    expect(rawWireTraversal.status).toBe(400);
    expect(rawWireTraversal.body).toMatchObject({
      errorCode: 'INVALID_REQUEST_PATH',
    });
  });

  it('should capture exact rawBody bytes over real HTTP on Tingee webhook and preserve 201 Created for Admin mutations', async () => {
    const spy = jest
      .spyOn(resilientHttp, 'request')
      .mockResolvedValueOnce({
        status: HttpStatus.OK,
        data: { code: '00' },
        telemetry: {
          serviceName: 'billing-service',
          attempts: 1,
          durationMs: 2,
          circuitState: 'CLOSED',
        },
      })
      .mockResolvedValueOnce({
        status: HttpStatus.CREATED,
        data: { id: 201, sku: 'GM-201' },
        telemetry: {
          serviceName: 'catalog-service',
          attempts: 1,
          durationMs: 3,
          circuitState: 'CLOSED',
        },
      });

    const rawWebhookPayload = '{ "code": "00",   "orderCode": "ORD-RAW-1" }';
    const webhookRes = await request(app.getHttpServer())
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-signature', 'sig-123')
      .set('x-request-timestamp', '1794840000')
      .send(rawWebhookPayload);

    expect(webhookRes.status).toBe(200);
    const forwardedRaw = spy.mock.calls[0][0].rawBody as Buffer;
    expect(Buffer.isBuffer(forwardedRaw)).toBe(true);
    expect(forwardedRaw.toString('utf8')).toBe(rawWebhookPayload);

    const adminToken = jwtService.sign(
      { id: 1, role: { id: 1, name: 'Admin' } },
      { secret, algorithm: 'HS256' },
    );
    const adminCreateRes = await request(app.getHttpServer())
      .post('/api/v1/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sku: 'GM-201', name: 'Set Quà Tết', price: 500000 });

    expect(adminCreateRes.status).toBe(201);
    expect(adminCreateRes.body).toEqual({ id: 201, sku: 'GM-201' });
    expect(adminCreateRes.headers['x-routed-service']).toBe('catalog-service');
  });
});

describe('API Gateway -> Billing Service payOS Webhook Routing & Verification', () => {
  jest.setTimeout(30000);

  let billingApp: INestApplication;
  let gatewayApp: INestApplication;
  const originalBillingUrl = process.env.BILLING_SERVICE_URL;

  beforeAll(async () => {
    const dataSource = createInMemoryWalletDataSource(
      undefined,
      [],
      [],
      DEFAULT_SIM_PLANS,
      [],
      [],
    );

    const billingHarness = await createBillingTestApp({
      imports: [BillingAuthModule, SubscriptionModule, WalletModule],
      dataSource,
      env: {
        BILLING_RETURN_URL_ALLOWED_HOSTS: 'app.giftmatch.vn,localhost:3000',
        BILLING_ALLOW_LEGACY_MOCK_WEBHOOK: 'true',
        PAYOS_CLIENT_ID: TEST_PAYOS_CLIENT_ID,
        PAYOS_API_KEY: TEST_PAYOS_API_KEY,
        PAYOS_CHECKSUM_KEY: TEST_PAYOS_CHECKSUM_KEY,
      },
    });
    billingApp = billingHarness.app;

    const payosClient = billingApp.get<PayosClient>(PAYOS_CLIENT);
    jest.spyOn(payosClient, 'createPaymentRequest').mockImplementation((req) =>
      Promise.resolve({
        bin: '970422',
        accountNumber: '0000123456789',
        accountName: 'GIFTMATCH PAYOS',
        amount: req.amount,
        description: req.description,
        orderCode: req.orderCode,
        currency: 'VND',
        paymentLinkId: `payos-link-${req.orderCode}`,
        status: 'PENDING',
        checkoutUrl: `https://pay.payos.vn/web/payos-link-${req.orderCode}`,
        qrCode: `000201010212${req.orderCode}`,
      }),
    );
    jest.spyOn(billingHarness.http, 'request').mockResolvedValue({
      data: { ok: true },
      telemetry: {
        serviceName: 'user-service',
        attempts: 1,
        durationMs: 1,
        circuitState: 'CLOSED',
      },
    });

    if (!billingApp.getHttpServer().listening) {
      await billingApp.listen(0, '127.0.0.1');
    }
    const billingAddr = billingApp.getHttpServer().address() as AddressInfo;
    process.env.BILLING_SERVICE_URL = `http://127.0.0.1:${billingAddr.port}`;

    const gwModuleRef = await Test.createTestingModule({
      imports: [GatewayModule],
    }).compile();

    gatewayApp = gwModuleRef.createNestApplication({ rawBody: true });
    gatewayApp.setGlobalPrefix('api', { exclude: ['/', '/health'] });
    gatewayApp.enableVersioning({ type: VersioningType.URI });
    gatewayApp.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: false,
      }),
    );
    await gatewayApp.init();
  });

  afterAll(async () => {
    if (originalBillingUrl === undefined) {
      delete process.env.BILLING_SERVICE_URL;
    } else {
      process.env.BILLING_SERVICE_URL = originalBillingUrl;
    }
    if (gatewayApp) {
      await gatewayApp.close();
    }
    if (billingApp) {
      await billingApp.close();
    }
  });

  it('should forward payOS webhook verification ping (orderCode=123) through API Gateway and return HTTP 200', async () => {
    const gatewayServer = gatewayApp.getHttpServer() as Parameters<
      typeof request
    >[0];
    const pingData = {
      orderCode: 123,
      amount: 3000,
      description: 'VQRIO123',
      accountNumber: '12345678',
      reference: 'TF230204212323',
      transactionDateTime: '2026-11-27 10:00:00',
      currency: 'VND',
      paymentLinkId: '124c33293c43417ab7879e14c8d9eb18',
      code: '00',
      desc: 'Thành công',
    };
    const signature = computePayosWebhookSignature(
      TEST_PAYOS_CHECKSUM_KEY,
      pingData,
    );

    const res = await request(gatewayServer)
      .post('/api/v1/payments/payos/webhook')
      .set('content-type', 'application/json')
      .send({
        code: '00',
        desc: 'success',
        success: true,
        data: pingData,
        signature,
      });

    expect(res.status).toBe(200);
    expect(res.headers['x-routed-service']).toBe('billing-service');
    expect(res.body).toMatchObject({
      code: '00',
      status: 'WEBHOOK_PING_ACKNOWLEDGED',
    });
  });

  it('should forward signed payOS payment webhook through API Gateway and activate subscription', async () => {
    const billingServer = billingApp.getHttpServer() as Parameters<
      typeof request
    >[0];
    const gatewayServer = gatewayApp.getHttpServer() as Parameters<
      typeof request
    >[0];

    const checkoutRes = await request(billingServer)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);

    const { orderCode, payosOrderCode, amount } = checkoutRes.body as {
      orderCode: string;
      payosOrderCode: number;
      amount: number;
    };
    expect(payosOrderCode).toBeGreaterThan(0);
    expect(amount).toBe(53900);

    const webhookData = {
      orderCode: payosOrderCode,
      amount,
      description: `GIFTMATCH ${orderCode}`,
      accountNumber: '0000123456789',
      reference: 'FT-PAYOS-GW-001',
      transactionDateTime: '2026-11-27 10:15:00',
      currency: 'VND',
      paymentLinkId: `payos-link-${payosOrderCode}`,
      code: '00',
      desc: 'success',
    };
    const signature = computePayosWebhookSignature(
      TEST_PAYOS_CHECKSUM_KEY,
      webhookData,
    );

    const webhookRes = await request(gatewayServer)
      .post('/api/v1/payments/payos/webhook')
      .set('content-type', 'application/json')
      .send({
        code: '00',
        desc: 'success',
        success: true,
        data: webhookData,
        signature,
      });

    expect(webhookRes.status).toBe(200);
    expect(webhookRes.body).toMatchObject({
      code: '00',
      status: 'PROCESSED',
      orderCode,
      subscriptionStatus: 'PAID',
    });
  });

  it('should strip spoofed x-legacy-mock-webhook headers at API Gateway and reject unsigned POST webhooks with 401', async () => {
    const gatewayServer = gatewayApp.getHttpServer() as Parameters<
      typeof request
    >[0];

    const spoofAttempt = await request(gatewayServer)
      .post('/api/v1/payments/payos/webhook')
      .set('x-legacy-mock-webhook', 'true')
      .send({
        code: '00',
        desc: 'success',
        data: {
          orderCode: 99999999,
          amount: 49000,
          reference: 'SPOOF-TX-1',
        },
      });

    expect(spoofAttempt.status).toBe(401);
    expect(spoofAttempt.body.errorCode).toBe('WEBHOOK_SIGNATURE_MISSING');
  });

  it('should forward Bearer Authorization to billing-service on /api/v1/wallet even when Gateway AUTH_JWT_SECRET differs and preserve INVALID_JWT instead of MISSING_JWT', async () => {
    const gatewayServer = gatewayApp.getHttpServer() as Parameters<
      typeof request
    >[0];
    const previousSecret = process.env.AUTH_JWT_SECRET;
    process.env.AUTH_JWT_SECRET =
      'different-gateway-secret-that-does-not-match-billing';

    try {
      // 1. Valid Billing JWT with lowercase "bearer" prefix still succeeds through Gateway
      const lowercaseBearer = bearer(USER_7).replace(/^Bearer /, 'bearer ');
      const okRes = await request(gatewayServer)
        .get('/api/v1/wallet')
        .set('Authorization', lowercaseBearer);
      expect(okRes.status).toBe(200);
      expect(okRes.body).toMatchObject({ userId: USER_7.id });

      // 2. Invalid JWT is forwarded so billing-service returns INVALID_JWT (NOT misleading MISSING_JWT)
      const invalidRes = await request(gatewayServer)
        .get('/api/v1/wallet')
        .set('Authorization', 'Bearer invalid.jwt.token');
      expect(invalidRes.status).toBe(401);
      expect(invalidRes.body.errorCode).toBe('INVALID_JWT');

      // 3. Enforced route (/api/v1/admin/*) still rejects mismatched JWT at Gateway
      const enforcedRes = await request(gatewayServer)
        .get('/api/v1/admin/coin-settings')
        .set('Authorization', bearer(USER_7));
      expect(enforcedRes.status).toBe(401);
      expect(enforcedRes.body.errorCode).toBe('GATEWAY_INVALID_JWT');
    } finally {
      if (previousSecret === undefined) {
        delete process.env.AUTH_JWT_SECRET;
      } else {
        process.env.AUTH_JWT_SECRET = previousSecret;
      }
    }
  });

  it('should enforce JWT on protected user routes when GATEWAY_ENFORCE_JWT=true while keeping public auth and catalog GET routes accessible', async () => {
    const gatewayServer = gatewayApp.getHttpServer() as Parameters<
      typeof request
    >[0];
    const previousEnforceJwt = process.env.GATEWAY_ENFORCE_JWT;
    const previousSecret = process.env.AUTH_JWT_SECRET;
    process.env.GATEWAY_ENFORCE_JWT = 'true';
    process.env.AUTH_JWT_SECRET = TEST_JWT_SECRET;

    try {
      const blockedWallet = await request(gatewayServer).get('/api/v1/wallet');
      expect(blockedWallet.status).toBe(401);
      expect(blockedWallet.body.errorCode).toBe('GATEWAY_MISSING_JWT');

      const blockedAuthMe = await request(gatewayServer).get('/api/v1/auth/me');
      expect(blockedAuthMe.status).toBe(401);
      expect(blockedAuthMe.body.errorCode).toBe('GATEWAY_MISSING_JWT');

      const publicPlans = await request(gatewayServer).get(
        '/api/v1/subscriptions/plans',
      );
      expect(publicPlans.status).toBe(200);

      const authedWallet = await request(gatewayServer)
        .get('/api/v1/wallet')
        .set('Authorization', bearer(USER_7));
      expect(authedWallet.status).toBe(200);
      expect(authedWallet.body).toMatchObject({ userId: USER_7.id });
    } finally {
      if (previousEnforceJwt === undefined) {
        delete process.env.GATEWAY_ENFORCE_JWT;
      } else {
        process.env.GATEWAY_ENFORCE_JWT = previousEnforceJwt;
      }
      if (previousSecret === undefined) {
        delete process.env.AUTH_JWT_SECRET;
      } else {
        process.env.AUTH_JWT_SECRET = previousSecret;
      }
    }
  });

  it('should generate and propagate x-request-id when absent and preserve incoming x-request-id', async () => {
    const gatewayServer = gatewayApp.getHttpServer() as Parameters<
      typeof request
    >[0];

    const autoRes = await request(gatewayServer).get(
      '/api/v1/subscriptions/plans',
    );
    expect(autoRes.status).toBe(200);
    expect(typeof autoRes.headers['x-request-id']).toBe('string');
    expect(autoRes.headers['x-request-id'].length).toBeGreaterThan(10);

    const customId = 'trace-giftmatch-2026-001';
    const preservedRes = await request(gatewayServer)
      .get('/api/v1/subscriptions/plans')
      .set('x-request-id', customId);
    expect(preservedRes.status).toBe(200);
    expect(preservedRes.headers['x-request-id']).toBe(customId);
  });
});
