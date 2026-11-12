import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { BillingAuthModule } from '../src/common/auth/billing-auth.module';
import { SubscriptionModule } from '../src/modules/subscription/subscription.module';
import { WalletModule } from '../src/modules/wallet/wallet.module';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  MATCHING_SERVICE_HEADERS,
  signTingeeWebhookRequest,
  USER_7,
  USER_SERVICE_HEADERS,
} from './billing-test-app';

async function createApp(
  env: Record<string, string> = {},
): Promise<INestApplication> {
  const { app } = await createBillingTestApp({
    imports: [BillingAuthModule, SubscriptionModule, WalletModule],
    env,
  });
  return app;
}

const deductBody = {
  userId: 2,
  amount: 10,
  reasonCode: 'MATCHING_DEDUCT',
  refId: 'ms-1',
  idempotencyKey: 'saga-match-e2e-1',
};

describe('Billing HTTP auth boundary (e2e, real JWT)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('should keep public plan listing open', async () => {
    const res = await request(app.getHttpServer()).get(
      '/api/v1/subscriptions/plans',
    );
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(3);
  });

  it('should deny missing or invalid JWT on wallet', async () => {
    const missing = await request(app.getHttpServer()).get('/api/v1/wallet');
    expect(missing.status).toBe(401);
    expect(missing.body.errorCode).toBe('MISSING_JWT');

    const forged = await request(app.getHttpServer())
      .get('/api/v1/wallet')
      .set(
        'authorization',
        bearer(USER_7, 'attacker-secret-0123456789abcdef0123'),
      );
    expect(forged.status).toBe(401);
    expect(forged.body.errorCode).toBe('INVALID_JWT');
  });

  it('should return the caller wallet from JWT instead of defaulting to user 1', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/wallet')
      .set('authorization', bearer(USER_7));
    expect(res.status).toBe(200);
    expect(res.body.userId).toBe(7);
  });

  it('should deny cross-user access and spoofed identity headers', async () => {
    const cross = await request(app.getHttpServer())
      .get('/api/v1/wallet?userId=2')
      .set('authorization', bearer(USER_7));
    expect(cross.status).toBe(403);
    expect(cross.body.errorCode).toBe('FORBIDDEN_CROSS_USER_ACCESS');

    const spoofedId = await request(app.getHttpServer())
      .get('/api/v1/wallet')
      .set('authorization', bearer(USER_7))
      .set('x-user-id', '2');
    expect(spoofedId.status).toBe(403);
    expect(spoofedId.body.errorCode).toBe('SPOOFED_IDENTITY_HEADER');

    const spoofedAdmin = await request(app.getHttpServer())
      .get('/api/v1/wallet?userId=2')
      .set('authorization', bearer(USER_7))
      .set('x-user-role', JSON.stringify({ id: 1 }));
    expect(spoofedAdmin.status).toBe(403);

    const crossCheckout = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/checkout')
      .set('authorization', bearer(USER_7))
      .send({ userId: 2, planCode: 'PLUS_MONTHLY', provider: 'TINGEE' });
    expect(crossCheckout.status).toBe(403);
  });

  it('should allow ADMIN (verified claim) to read another wallet', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/wallet?userId=2')
      .set('authorization', bearer(ADMIN_1));
    expect(res.status).toBe(200);
    expect(res.body.userId).toBe(2);
  });

  it('should deny service endpoints unauthenticated or with a user JWT', async () => {
    const none = await request(app.getHttpServer())
      .post('/api/v1/wallet/deduct')
      .send(deductBody);
    expect(none.status).toBe(401);
    expect(none.body.errorCode).toBe('MISSING_SERVICE_CREDENTIALS');

    const userJwt = await request(app.getHttpServer())
      .post('/api/v1/wallet/refund')
      .set('authorization', bearer(ADMIN_1))
      .send({
        userId: 1,
        amount: 1000000,
        refId: 'x',
        idempotencyKey: 'mint-1',
      });
    expect(userJwt.status).toBe(401);

    const wrongService = await request(app.getHttpServer())
      .post('/api/v1/wallet/events/recipient-completed')
      .set(MATCHING_SERVICE_HEADERS)
      .send({ userId: 2, recipientId: 9, idempotencyKey: 'rc-1' });
    expect(wrongService.status).toBe(403);
    expect(wrongService.body.errorCode).toBe('SERVICE_NOT_ALLOWED');

    const rightService = await request(app.getHttpServer())
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({ userId: 2, recipientId: 9, idempotencyKey: 'rc-ok-1' });
    expect(rightService.status).toBe(200);
  });

  it('should deny unsigned webhook and accept only a verified provider signature', async () => {
    const unsigned = await request(app.getHttpServer())
      .post('/api/v1/payments/webhook')
      .send({
        orderCode: 'GM7000001',
        amountPaid: 49000,
        providerTxId: 'fake-1',
      });
    expect(unsigned.status).toBe(401);
    expect(unsigned.body.errorCode).toBe('WEBHOOK_SIGNATURE_MISSING');

    const jwtAsWebhook = await request(app.getHttpServer())
      .post('/api/v1/payments/webhook')
      .set('authorization', bearer(ADMIN_1))
      .send({
        orderCode: 'GM7000001',
        amountPaid: 49000,
        providerTxId: 'fake-2',
      });
    expect(jwtAsWebhook.status).toBe(401);

    const signedPayload = signTingeeWebhookRequest(
      {
        orderCode: 'GM7000001',
        amountPaid: 49000,
        providerTxId: 'FT1',
        currency: 'VND',
        paymentStatus: 'SUCCESS',
        code: '00',
      },
      { eventId: 'evt-auth-e2e-1' },
    );
    const signed = await request(app.getHttpServer())
      .post('/api/v1/payments/webhook')
      .set('content-type', 'application/json')
      .set(signedPayload.headers)
      .send(signedPayload.rawBody);
    // Qua được trust boundary HMAC-SHA512 của Tingee (đơn không tồn tại -> 400 ORDER_CODE_NOT_FOUND, không phải 401).
    expect(signed.status).not.toBe(401);
  });
});

describe('Billing legacy local service flag (e2e)', () => {
  it('should allow legacy unauthenticated deduct only from loopback when explicitly enabled', async () => {
    const app = await createApp({
      BILLING_ALLOW_LEGACY_UNAUTHENTICATED_SERVICE_CALLS: 'true',
    });
    try {
      const legacy = await request(app.getHttpServer())
        .post('/api/v1/wallet/deduct')
        .send(deductBody);
      expect(legacy.status).toBe(200);

      const withJwt = await request(app.getHttpServer())
        .post('/api/v1/wallet/deduct')
        .set('authorization', bearer(USER_7))
        .send({ ...deductBody, idempotencyKey: 'saga-match-e2e-2' });
      expect(withJwt.status).toBe(401);
    } finally {
      await app.close();
    }
  });
});
