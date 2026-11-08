import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ResilientHttpService } from '@app/common';
import { BillingController } from './billing.controller';
import { BillingConfig } from './config/billing-config.type';
import { buildAppConfig } from './config/app.config';
import { buildDatabaseConfig } from './config/database.config';
import { buildSecurityConfig } from './config/security.config';
import { computePayosSignature } from './common/guards/webhook-verifiers';

const JWT_SECRET = 'e2e-test-only-jwt-secret-0123456789abcdef';
const MATCHING_TOKEN = 'e2e-test-only-matching-token-0123456789ab';
const USER_SVC_TOKEN = 'e2e-test-only-user-svc-token-0123456789ab';
const PAYOS_KEY = 'e2e-test-only-payos-checksum-0123456789';

async function createApp(
  extraEnv: Record<string, string> = {},
): Promise<INestApplication> {
  const env: Record<string, string> = {
    NODE_ENV: 'test',
    DATABASE_PASSWORD: 'e2e-test-only-db-password',
    AUTH_JWT_SECRET: JWT_SECRET,
    BILLING_INTERNAL_SERVICE_TOKENS: `matching-service:${MATCHING_TOKEN},user-service:${USER_SVC_TOKEN}`,
    PAYOS_CHECKSUM_KEY: PAYOS_KEY,
    ...extraEnv,
  };
  const config = new ConfigService<BillingConfig, true>({
    app: buildAppConfig(env),
    database: buildDatabaseConfig(env),
    security: buildSecurityConfig(env),
  });
  const moduleRef = await Test.createTestingModule({
    imports: [JwtModule.register({})],
    controllers: [BillingController],
    providers: [
      ResilientHttpService,
      { provide: ConfigService, useValue: config },
    ],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api', { exclude: ['/', '/health'] });
  app.enableVersioning({ type: VersioningType.URI });
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  await app.init();
  return app;
}

const jwt = new JwtService({});
const bearer = (payload: Record<string, unknown>, secret = JWT_SECRET) =>
  `Bearer ${jwt.sign(payload, { secret, expiresIn: 900, algorithm: 'HS256' })}`;
const USER_7 = { id: 7, role: { id: 2 }, sessionId: 1 };
const ADMIN_1 = { id: 1, role: { id: 1 }, sessionId: 2 };
const matchingHeaders = {
  'x-internal-service-name': 'matching-service',
  'x-internal-service-token': MATCHING_TOKEN,
};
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
      .send({ userId: 2, planCode: 'PLUS_MONTHLY', provider: 'SEPAY' });
    expect(crossCheckout.status).toBe(403);
  });

  it('should allow ADMIN (verified claim) to read another wallet', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/wallet?userId=2')
      .set('authorization', bearer(ADMIN_1));
    expect(res.status).toBe(200);
    expect(res.body.userId).toBe(2);
  });

  it('should keep backward compatible checkout/checkin contracts for the JWT owner', async () => {
    const checkout = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/checkout')
      .set('authorization', bearer(USER_7))
      .send({ planCode: 'PLUS_MONTHLY', provider: 'SEPAY' });
    expect(checkout.status).toBe(201);
    expect(checkout.body).toMatchObject({
      userId: 7,
      planCode: 'PLUS_MONTHLY',
      status: 'PENDING',
    });

    const legacyBody = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/checkout')
      .set('authorization', bearer(USER_7))
      .send({ userId: 7, planCode: 'PRO_YEARLY', provider: 'PAYOS' });
    expect(legacyBody.status).toBe(201);

    const checkin = await request(app.getHttpServer())
      .post('/api/v1/wallet/checkin')
      .set('authorization', bearer(USER_7))
      .send({ userId: 7 });
    expect(checkin.status).toBe(200);
    expect(checkin.body.userId).toBe(7);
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
      .set(matchingHeaders)
      .send({ userId: 2, recipientId: 9, idempotencyKey: 'rc-1' });
    expect(wrongService.status).toBe(403);
    expect(wrongService.body.errorCode).toBe('SERVICE_NOT_ALLOWED');
  });

  it('should keep the SVC-3 deduct/refund contract for an authenticated service', async () => {
    const deduct = await request(app.getHttpServer())
      .post('/api/v1/wallet/deduct')
      .set(matchingHeaders)
      .send(deductBody);
    expect(deduct.status).toBe(200);
    expect(typeof deduct.body.ledgerId).toBe('number');
    expect(deduct.body.idempotentReplay).toBe(false);

    const replay = await request(app.getHttpServer())
      .post('/api/v1/wallet/deduct')
      .set(matchingHeaders)
      .send(deductBody);
    expect(replay.body.idempotentReplay).toBe(true);

    const recipient = await request(app.getHttpServer())
      .post('/api/v1/wallet/events/recipient-completed')
      .set({
        'x-internal-service-name': 'user-service',
        'x-internal-service-token': USER_SVC_TOKEN,
      })
      .send({ userId: 2, recipientId: 9, idempotencyKey: 'rc-ok-1' });
    expect(recipient.status).toBe(200);
    expect(recipient.body.status).toBe('REWARDED_50_COINS');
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

    const vnNow = new Date(Date.now() + 7 * 3600 * 1000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
    const data = {
      orderCode: 1,
      amount: 49000,
      reference: 'FT1',
      transactionDateTime: vnNow,
    };
    const signed = await request(app.getHttpServer())
      .post('/api/v1/payments/webhook')
      .send({
        code: '00',
        success: true,
        data,
        signature: computePayosSignature(data, PAYOS_KEY),
      });
    // Qua được trust boundary; mapping payload PayOS -> đơn hàng thuộc prompt thanh toán.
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
