import { createHmac } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import { buildSecurityConfig } from '../../../src/config/security.config';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { SubscriptionRepository } from '../../../src/modules/subscription/subscription.repository';
import {
  computeTingeeSignature,
  computeTingeeUrlValidationToken,
  formatTingeeRequestTimestamp,
} from '../../../src/modules/tingee/tingee-signer';
import {
  TINGEE_CLIENT,
  TingeeClient,
} from '../../../src/modules/tingee/tingee.client';
import {
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  USER_7,
} from '../../billing-test-app';

const TEST_TINGEE_CLIENT_ID = 'tingee-test-merchant-client-01';
const TEST_TINGEE_SECRET = 'tingee-test-only-webhook-secret-key-0123456789';
const TEST_TINGEE_VERIFY_CLIENT_ID = '63b7eefd1bd3f003a2c3950857d2fd90';
const TEST_TINGEE_VERIFY_SECRET =
  'tingee-test-only-url-verify-secret-9876543210';

describe('Tingee Webhook URL Validation (HMAC-SHA256) & Coexistence with Signed POST Webhooks (HMAC-SHA512)', () => {
  jest.setTimeout(120000);

  let app: INestApplication;
  let dataSource: DataSource;
  let subscriptionRepo: SubscriptionRepository;
  let svc1Calls: Array<{ url: string; method?: string; body?: unknown }> = [];

  async function setupApp(
    extraEnv: Record<string, string> = {},
  ): Promise<void> {
    if (app) {
      await app.close();
    }
    svc1Calls = [];

    dataSource = createInMemoryWalletDataSource(
      undefined,
      [],
      [],
      DEFAULT_SIM_PLANS,
      [],
      [],
    );

    const testApp = await createBillingTestApp({
      imports: [BillingAuthModule, SubscriptionModule],
      dataSource,
      env: {
        BILLING_RETURN_URL_ALLOWED_HOSTS: 'app.giftmatch.vn,localhost:3000',
        TINGEE_ENV: 'uat',
        TINGEE_BASE_URL: 'https://uat-open-api.tingee.vn',
        TINGEE_CLIENT_ID: TEST_TINGEE_CLIENT_ID,
        TINGEE_SECRET_TOKEN: TEST_TINGEE_SECRET,
        TINGEE_WEBHOOK_SECRET_TOKEN: TEST_TINGEE_SECRET,
        ...extraEnv,
      },
    });

    app = testApp.app;
    subscriptionRepo = app.get(SubscriptionRepository);
    const tingeeClient = app.get<TingeeClient>(TINGEE_CLIENT);

    jest.spyOn(tingeeClient, 'createPaymentLink').mockImplementation((req) =>
      Promise.resolve({
        checkoutUrl: `https://uat-pay.tingee.vn/checkout/${req.orderId}?amount=${req.amount}`,
        qrCodeUrl: `https://uat-pay.tingee.vn/qr/${req.orderId}.png?amount=${req.amount}`,
        providerRef: req.orderId,
        rawCode: '00',
      }),
    );

    jest.spyOn(testApp.http, 'request').mockImplementation((reqOpts) => {
      if (reqOpts.serviceName === 'user-service') {
        svc1Calls.push({
          url: reqOpts.url,
          method: reqOpts.method,
          body: reqOpts.body,
        });
        return Promise.resolve({
          data: { ok: true },
          telemetry: {
            serviceName: 'user-service',
            attempts: 1,
            durationMs: 1,
            circuitState: 'CLOSED',
          },
        });
      }
      return Promise.reject(
        new Error(`Unexpected HTTP call to ${reqOpts.serviceName}`),
      );
    });
  }

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('should return HTTP 200 with HMAC-SHA256 encryptedToken for valid Tingee url-validation challenge on /api/v1/payments/webhook', async () => {
    await setupApp();
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    const plainToken =
      '9f2c4e1a7b3d5f60c8e2a4b6d8f0e1c3a5b7d9f1e3c5a7b9d1f3e5c7a9b1d3f5';
    const expectedEncryptedToken = createHmac('sha256', TEST_TINGEE_SECRET)
      .update(plainToken, 'utf8')
      .digest('hex');

    expect(
      computeTingeeUrlValidationToken(TEST_TINGEE_SECRET, plainToken),
    ).toBe(expectedEncryptedToken);

    const res = await request(server)
      .post('/api/v1/payments/webhook')
      .set('content-type', 'application/json')
      .set('webhook-type', 'url-validation')
      .set('x-request-id', '550e8400-e29b-41d4-a716-446655440000')
      .set('x-request-timestamp', formatTingeeRequestTimestamp(new Date()))
      .send({
        event: 'url-validation',
        plainToken,
        timestamp: 1793246260789,
        clientId: TEST_TINGEE_VERIFY_CLIENT_ID,
      });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      plainToken,
      encryptedToken: expectedEncryptedToken,
    });
    expect(res.headers['content-type']).toContain('application/json');
    expect(JSON.stringify(res.body)).not.toContain(TEST_TINGEE_SECRET);

    // SDK-style challenge without webhook-type header (event === 'url-validation')
    const sdkStyleRes = await request(server)
      .post('/api/v1/payments/webhook')
      .set('content-type', 'application/json')
      .send({
        event: 'url-validation',
        plainToken: 'sdk-challenge-token-01',
        timestamp: 1730000000000,
      });

    expect(sdkStyleRes.status).toBe(200);
    expect(sdkStyleRes.body).toEqual({
      plainToken: 'sdk-challenge-token-01',
      encryptedToken: createHmac('sha256', TEST_TINGEE_SECRET)
        .update('sdk-challenge-token-01', 'utf8')
        .digest('hex'),
    });
  });

  it('should prioritize TINGEE_WEBHOOK_VERIFY_SECRET_TOKEN for url-validation while keeping TINGEE_WEBHOOK_SECRET_TOKEN for HMAC-SHA512 transaction webhooks', async () => {
    await setupApp({
      TINGEE_WEBHOOK_VERIFY_CLIENT_ID: TEST_TINGEE_VERIFY_CLIENT_ID,
      TINGEE_WEBHOOK_VERIFY_SECRET_TOKEN: TEST_TINGEE_VERIFY_SECRET,
    });
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    const plainToken = 'separate-verify-credential-token-2026';
    const okRes = await request(server)
      .post('/api/v1/payments/webhook')
      .set('webhook-type', 'url-validation')
      .send({
        event: 'url-validation',
        plainToken,
        timestamp: Date.now(),
        clientId: TEST_TINGEE_VERIFY_CLIENT_ID,
      });

    expect(okRes.status).toBe(200);
    expect(okRes.body).toEqual({
      plainToken,
      encryptedToken: createHmac('sha256', TEST_TINGEE_VERIFY_SECRET)
        .update(plainToken, 'utf8')
        .digest('hex'),
    });

    // Wrong clientId when TINGEE_WEBHOOK_VERIFY_CLIENT_ID is explicitly configured -> 400 WEBHOOK_MERCHANT_MISMATCH
    const wrongMerchantRes = await request(server)
      .post('/api/v1/payments/webhook')
      .set('webhook-type', 'url-validation')
      .send({
        event: 'url-validation',
        plainToken,
        clientId: 'wrong-verify-client-id',
      });

    expect(wrongMerchantRes.status).toBe(400);
    expect(wrongMerchantRes.body.errorCode).toBe('WEBHOOK_MERCHANT_MISMATCH');

    // Also works on dedicated gateway & direct-debit webhook endpoints
    for (const path of [
      '/api/v1/payments/tingee/gateway-webhook',
      '/api/v1/payments/tingee/direct-debit-webhook',
    ]) {
      const endpointRes = await request(server)
        .post(path)
        .set('webhook-type', 'url-validation')
        .send({
          event: 'url-validation',
          plainToken,
          clientId: TEST_TINGEE_VERIFY_CLIENT_ID,
        });
      expect(endpointRes.status).toBe(200);
      expect(endpointRes.body.encryptedToken).toBe(
        createHmac('sha256', TEST_TINGEE_VERIFY_SECRET)
          .update(plainToken, 'utf8')
          .digest('hex'),
      );
    }
  });

  it('should reject malformed, oversized, JWT-bearing, or unconfigured url-validation requests and redact secrets in config', async () => {
    const secCfg = buildSecurityConfig({
      NODE_ENV: 'development',
      AUTH_JWT_SECRET: 'test-jwt-secret-at-least-32-chars-long-ok',
      TINGEE_WEBHOOK_SECRET_TOKEN: TEST_TINGEE_SECRET,
      TINGEE_WEBHOOK_VERIFY_SECRET_TOKEN: TEST_TINGEE_VERIFY_SECRET,
    });
    expect(JSON.stringify(secCfg)).not.toContain(TEST_TINGEE_SECRET);
    expect(JSON.stringify(secCfg)).not.toContain(TEST_TINGEE_VERIFY_SECRET);
    expect(String(secCfg.webhook.tingeeWebhookVerifySecretToken)).toBe(
      '[REDACTED]',
    );

    await setupApp();
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    // 1. Missing plainToken -> 400 WEBHOOK_PAYLOAD_INVALID
    const missingToken = await request(server)
      .post('/api/v1/payments/webhook')
      .set('webhook-type', 'url-validation')
      .send({ event: 'url-validation' });
    expect(missingToken.status).toBe(400);
    expect(missingToken.body.errorCode).toBe('WEBHOOK_PAYLOAD_INVALID');

    // 2. Empty / whitespace plainToken -> 400 WEBHOOK_PAYLOAD_INVALID
    const emptyToken = await request(server)
      .post('/api/v1/payments/webhook')
      .set('webhook-type', 'url-validation')
      .send({ event: 'url-validation', plainToken: '   ' });
    expect(emptyToken.status).toBe(400);
    expect(emptyToken.body.errorCode).toBe('WEBHOOK_PAYLOAD_INVALID');

    // 3. Conflicting webhook-type header vs event -> 400 WEBHOOK_PAYLOAD_INVALID
    const conflictingHeader = await request(server)
      .post('/api/v1/payments/webhook')
      .set('webhook-type', 'payment-callback')
      .send({ event: 'url-validation', plainToken: 'valid-token-123' });
    expect(conflictingHeader.status).toBe(400);
    expect(conflictingHeader.body.errorCode).toBe('WEBHOOK_PAYLOAD_INVALID');

    // 4. Oversized > 16 KB body -> 413 WEBHOOK_PAYLOAD_TOO_LARGE
    const oversized = await request(server)
      .post('/api/v1/payments/webhook')
      .set('webhook-type', 'url-validation')
      .send({
        event: 'url-validation',
        plainToken: 'valid-token-123',
        padding: 'x'.repeat(17 * 1024),
      });
    expect(oversized.status).toBe(413);
    expect(oversized.body.errorCode).toBe('WEBHOOK_PAYLOAD_TOO_LARGE');

    // 5. Bearer JWT forbidden -> 401
    const withJwt = await request(server)
      .post('/api/v1/payments/webhook')
      .set('authorization', bearer(USER_7))
      .set('webhook-type', 'url-validation')
      .send({ event: 'url-validation', plainToken: 'valid-token-123' });
    expect(withJwt.status).toBe(401);

    // 6. Unconfigured webhook secret -> fail closed 401 WEBHOOK_PROVIDER_NOT_CONFIGURED
    await setupApp({
      TINGEE_CLIENT_ID: '',
      TINGEE_SECRET_TOKEN: '',
      TINGEE_WEBHOOK_CLIENT_ID: '',
      TINGEE_WEBHOOK_SECRET_TOKEN: '',
    });
    const unconfiguredServer = app.getHttpServer() as Parameters<
      typeof request
    >[0];
    const unconfiguredRes = await request(unconfiguredServer)
      .post('/api/v1/payments/webhook')
      .set('webhook-type', 'url-validation')
      .send({ event: 'url-validation', plainToken: 'valid-token-123' });
    expect(unconfiguredRes.status).toBe(401);
    expect(unconfiguredRes.body.errorCode).toBe(
      'WEBHOOK_PROVIDER_NOT_CONFIGURED',
    );
  });

  it('should never execute payment activation on url-validation smuggling and should preserve HMAC-SHA512 POST webhook processing', async () => {
    await setupApp();
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    const checkoutRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);

    const orderCode = (checkoutRes.body as { orderCode: string }).orderCode;

    // 1. Attempt to smuggle transaction fields inside an unsigned url-validation payload
    const smuggledRes = await request(server)
      .post('/api/v1/payments/webhook')
      .set('webhook-type', 'url-validation')
      .send({
        event: 'url-validation',
        plainToken: 'smuggle-attempt-token',
        orderCode,
        amountPaid: 49000,
        providerTxId: 'FAKE-TX-SMUGGLE',
        paymentStatus: 'SUCCESS',
        code: '00',
      });

    expect(smuggledRes.status).toBe(200);
    expect(smuggledRes.body).toEqual({
      plainToken: 'smuggle-attempt-token',
      encryptedToken: createHmac('sha256', TEST_TINGEE_SECRET)
        .update('smuggle-attempt-token', 'utf8')
        .digest('hex'),
    });

    // Order MUST still be PENDING and SVC-1 MUST NOT have been called
    const txAfterSmuggle = await subscriptionRepo.findPaymentByOrderCode(
      dataSource.manager,
      orderCode,
    );
    expect(txAfterSmuggle?.status).toBe('PENDING');
    expect(svc1Calls).toHaveLength(0);

    // 2. Normal transaction webhook without HMAC-SHA512 signature MUST still fail with 401
    const unsignedPayment = await request(server)
      .post('/api/v1/payments/webhook')
      .send({
        orderCode,
        amountPaid: 49000,
        providerTxId: 'FAKE-TX-UNSIGNED',
        paymentStatus: 'SUCCESS',
        code: '00',
      });
    expect(unsignedPayment.status).toBe(401);
    expect(unsignedPayment.body.errorCode).toBe('WEBHOOK_SIGNATURE_MISSING');

    // 3. Valid HMAC-SHA512 signed POST webhook activates subscription as normal
    const rawBody = JSON.stringify({
      clientId: TEST_TINGEE_CLIENT_ID,
      orderCode,
      amountPaid: 49000,
      providerTxId: 'TG-REAL-SIGNED-TX-01',
      currency: 'VND',
      paymentStatus: 'SUCCESS',
      code: '00',
    });
    const timestamp = formatTingeeRequestTimestamp(new Date());
    const signature = computeTingeeSignature(
      TEST_TINGEE_SECRET,
      timestamp,
      rawBody,
    );

    const signedPayment = await request(server)
      .post('/api/v1/payments/webhook')
      .set('content-type', 'application/json')
      .set('x-request-id', 'evt-real-signed-01')
      .set('x-request-timestamp', timestamp)
      .set('x-signature', signature)
      .send(rawBody);

    expect(signedPayment.status).toBe(200);
    expect(signedPayment.body).toMatchObject({
      code: '00',
      status: 'PROCESSED',
      orderCode,
      subscriptionStatus: 'PAID',
    });
    expect(svc1Calls).toHaveLength(1);
  });
});
