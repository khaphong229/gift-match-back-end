import { createHmac } from 'node:crypto';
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
import { SubscriptionModule } from '../../billing-service/src/modules/subscription/subscription.module';
import {
  computeTingeeSignature,
  formatTingeeRequestTimestamp,
} from '../../billing-service/src/modules/tingee/tingee-signer';
import {
  TINGEE_CLIENT,
  TingeeClient,
} from '../../billing-service/src/modules/tingee/tingee.client';
import {
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  USER_7,
} from '../../billing-service/test/billing-test-app';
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

const TEST_TINGEE_CLIENT_ID = 'tingee-gateway-e2e-client-01';
const TEST_TINGEE_SECRET = 'tingee-gateway-e2e-webhook-secret-0123456789';

describe('API Gateway -> Billing Service Tingee Webhook Routing & Verification', () => {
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
      imports: [BillingAuthModule, SubscriptionModule],
      dataSource,
      env: {
        BILLING_RETURN_URL_ALLOWED_HOSTS: 'app.giftmatch.vn,localhost:3000',
        BILLING_ALLOW_LEGACY_MOCK_WEBHOOK: 'true',
        TINGEE_ENV: 'uat',
        TINGEE_BASE_URL: 'https://uat-open-api.tingee.vn',
        TINGEE_CLIENT_ID: TEST_TINGEE_CLIENT_ID,
        TINGEE_SECRET_TOKEN: TEST_TINGEE_SECRET,
        TINGEE_WEBHOOK_SECRET_TOKEN: TEST_TINGEE_SECRET,
      },
    });
    billingApp = billingHarness.app;

    const tingeeClient = billingApp.get<TingeeClient>(TINGEE_CLIENT);
    jest.spyOn(tingeeClient, 'createPaymentLink').mockImplementation((req) =>
      Promise.resolve({
        checkoutUrl: `https://uat-pay.tingee.vn/checkout/${req.orderId}`,
        qrCodeUrl: `https://uat-pay.tingee.vn/qr/${req.orderId}.png`,
        providerRef: req.orderId,
        rawCode: '00',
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

    await billingApp.listen(0, '127.0.0.1');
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

  it('should forward Tingee url-validation challenge through API Gateway /api/v1/payments/webhook and return HTTP 200 with encryptedToken', async () => {
    const gatewayServer = gatewayApp.getHttpServer() as Parameters<
      typeof request
    >[0];
    const plainToken =
      '9f2c4e1a7b3d5f60c8e2a4b6d8f0e1c3a5b7d9f1e3c5a7b9d1f3e5c7a9b1d3f5';
    const expectedEncryptedToken = createHmac('sha256', TEST_TINGEE_SECRET)
      .update(plainToken, 'utf8')
      .digest('hex');

    const res = await request(gatewayServer)
      .post('/api/v1/payments/webhook')
      .set('content-type', 'application/json')
      .set('webhook-type', 'url-validation')
      .set('x-request-id', '550e8400-e29b-41d4-a716-446655440099')
      .set('x-request-timestamp', formatTingeeRequestTimestamp(new Date()))
      .send({
        event: 'url-validation',
        plainToken,
        timestamp: 1793246260789,
        clientId: '63b7eefd1bd3f003a2c3950857d2fd90',
      });

    expect(res.status).toBe(200);
    expect(res.headers['x-routed-service']).toBe('billing-service');
    expect(res.body).toEqual({
      plainToken,
      encryptedToken: expectedEncryptedToken,
    });
  });

  it('should preserve rawBody formatting and x-signature headers when forwarding signed HMAC-SHA512 POST webhooks through API Gateway', async () => {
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
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);

    const orderCode = (checkoutRes.body as { orderCode: string }).orderCode;

    const prettyRawBody = `{\n  "clientId": "${TEST_TINGEE_CLIENT_ID}",\n  "orderCode": "${orderCode}",\n  "amountPaid": 49000,\n  "providerTxId": "TG-GW-PRETTY-01",\n  "currency": "VND",\n  "paymentStatus": "SUCCESS",\n  "code": "00"\n}`;
    const timestamp = formatTingeeRequestTimestamp(new Date());
    const signature = computeTingeeSignature(
      TEST_TINGEE_SECRET,
      timestamp,
      prettyRawBody,
    );

    const webhookRes = await request(gatewayServer)
      .post('/api/v1/payments/webhook')
      .set('content-type', 'application/json')
      .set('x-request-id', 'evt-gw-pretty-01')
      .set('x-request-timestamp', timestamp)
      .set('x-client-id', TEST_TINGEE_CLIENT_ID)
      .set('x-signature', signature)
      .send(prettyRawBody);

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
      .post('/api/v1/payments/webhook')
      .set('x-legacy-mock-webhook', 'true')
      .send({
        orderCode: 'GM00000001',
        amountPaid: 49000,
        providerTxId: 'SPOOF-TX-1',
      });

    expect(spoofAttempt.status).toBe(401);
    expect(spoofAttempt.body.errorCode).toBe('WEBHOOK_SIGNATURE_MISSING');
  });
});
