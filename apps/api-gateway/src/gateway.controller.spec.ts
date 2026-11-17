import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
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
import { GatewayModule } from './gateway.module';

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

    // Pretty-printed JSON with spaces/newlines: HMAC-SHA512 only succeeds if Gateway forwards exact rawBody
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

    // Even when Billing has BILLING_ALLOW_LEGACY_MOCK_WEBHOOK=true locally, external callers via Gateway MUST NOT bypass signature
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
