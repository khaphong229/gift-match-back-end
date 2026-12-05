import type { AddressInfo } from 'node:net';
import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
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
  TEST_PAYOS_API_KEY,
  TEST_PAYOS_CHECKSUM_KEY,
  TEST_PAYOS_CLIENT_ID,
  USER_7,
} from '../../billing-service/test/billing-test-app';
import { WalletModule } from '../../billing-service/src/modules/wallet/wallet.module';
import { GatewayModule } from './gateway.module';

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
});
