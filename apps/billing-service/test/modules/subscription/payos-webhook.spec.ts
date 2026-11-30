import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import {
  PAYOS_CLIENT,
  PayosClient,
} from '../../../src/modules/payos/payos.client';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import {
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  signPayosPaymentWebhookRequest,
  SimUserSubscriptionRow,
  TEST_PAYOS_API_KEY,
  TEST_PAYOS_CHECKSUM_KEY,
  TEST_PAYOS_CLIENT_ID,
  USER_7,
} from '../../billing-test-app';

describe('payOS Payment Webhook & Manual QR Renewal', () => {
  let app: INestApplication;
  let dataSource: ReturnType<typeof createInMemoryWalletDataSource>;

  async function setupApp(
    subscriptions: SimUserSubscriptionRow[] = [],
  ): Promise<void> {
    if (app) {
      await app.close();
    }
    dataSource = createInMemoryWalletDataSource(
      undefined,
      [],
      [],
      DEFAULT_SIM_PLANS,
      subscriptions,
      [],
    );
    const harness = await createBillingTestApp({
      imports: [BillingAuthModule, WalletModule, SubscriptionModule],
      dataSource,
      env: {
        PAYOS_CLIENT_ID: TEST_PAYOS_CLIENT_ID,
        PAYOS_API_KEY: TEST_PAYOS_API_KEY,
        PAYOS_CHECKSUM_KEY: TEST_PAYOS_CHECKSUM_KEY,
      },
    });
    app = harness.app;

    const payosClient = app.get<PayosClient>(PAYOS_CLIENT);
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

    jest.spyOn(harness.http, 'request').mockResolvedValue({
      data: { ok: true },
      telemetry: {
        serviceName: 'user-service',
        attempts: 1,
        durationMs: 1,
        circuitState: 'CLOSED',
      },
    });
  }

  beforeEach(async () => {
    await setupApp();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('should accept signed payOS ping webhook (orderCode=123) with WEBHOOK_PING_ACKNOWLEDGED', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const signed = signPayosPaymentWebhookRequest({
      orderCode: 123,
      amount: 3000,
      description: 'VQRIO123',
      reference: 'PING-REF-1',
      transactionDateTime: '2026-11-27 10:00:00',
      currency: 'VND',
      code: '00',
      desc: 'success',
    });

    const res = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(signed.headers)
      .send(signed.rawBody)
      .expect(200);

    expect(res.body).toMatchObject({
      code: '00',
      status: 'WEBHOOK_PING_ACKNOWLEDGED',
    });
  });

  it('should verify signature, activate subscription once, and ignore duplicate replay idempotently', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const checkout = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);

    const { orderCode, payosOrderCode } = checkout.body as {
      orderCode: string;
      payosOrderCode: number;
    };

    const signed = signPayosPaymentWebhookRequest({
      orderCode: payosOrderCode,
      amount: 53900,
      description: `GIFTMATCH PLUS ${orderCode}`,
      accountNumber: '0000123456789',
      reference: 'FT-PAYOS-IDEM-001',
      transactionDateTime: '2026-11-27 10:30:00',
      currency: 'VND',
      paymentLinkId: `payos-link-${payosOrderCode}`,
      code: '00',
      desc: 'success',
    });

    // Reject invalid signature first
    await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set('Content-Type', 'application/json')
      .send({
        ...signed.body,
        signature: '0'.repeat(64),
      })
      .expect(401);

    // First valid delivery processes payment & grants bonus coins once
    const first = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(signed.headers)
      .send(signed.rawBody)
      .expect(200);
    expect(first.body).toMatchObject({
      code: '00',
      status: 'PROCESSED',
      orderCode,
      subscriptionStatus: 'PAID',
    });

    const meBeforeReplay = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(meBeforeReplay.body).toMatchObject({
      tier: 'PLUS',
      status: 'ACTIVE',
      autoRenew: false,
      entitlement: {
        tier: 'PLUS',
        bonusCoins: 200,
      },
    });
    const expiresBeforeReplay = String(meBeforeReplay.body.period.expiresAt);

    // Duplicate replay must not double-grant entitlement or extend subscription twice
    const replay = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(signed.headers)
      .send(signed.rawBody)
      .expect(200);
    expect(replay.body).toMatchObject({
      code: '02',
      status: 'ALREADY_PROCESSED_IDEMPOTENT',
      success: true,
      idempotentReplay: true,
    });
    const meAfterReplay = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(String(meAfterReplay.body.period.expiresAt)).toBe(
      expiresBeforeReplay,
    );
  });

  it('should reject underpaid payOS webhook without activating subscription', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const checkout = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);

    const { orderCode, payosOrderCode } = checkout.body as {
      orderCode: string;
      payosOrderCode: number;
    };

    const underpaid = signPayosPaymentWebhookRequest({
      orderCode: payosOrderCode,
      amount: 10000,
      description: `GIFTMATCH PLUS ${orderCode}`,
      reference: 'FT-UNDERPAID-01',
      transactionDateTime: '2026-11-27 10:35:00',
      currency: 'VND',
      code: '00',
      desc: 'success',
    });

    const res = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(underpaid.headers)
      .send(underpaid.rawBody);

    expect([200, 400]).toContain(res.status);
    if (res.status === 400) {
      expect((res.body as { errorCode?: string }).errorCode).toBe(
        'WEBHOOK_AMOUNT_MISMATCH',
      );
    } else {
      expect(res.body).toMatchObject({
        status: 'AMOUNT_MISMATCH',
      });
    }

    const subCountRows: Array<{ count: number }> =
      await dataSource.manager.query(
        'SELECT COUNT(*)::int AS count FROM user_subscription WHERE user_id = $1',
        [7],
      );
    expect(subCountRows[0]?.count ?? 0).toBe(0);
  });

  it('should reject renewal before expiry (409 PLAN_ALREADY_ACTIVE) and allow manual QR renewal after subscription has expired', async () => {
    const futureExpiry = new Date(Date.now() + 2 * 24 * 3600 * 1000);
    await setupApp([
      {
        id: 10,
        user_id: 7,
        plan_id: 2,
        status: 'ACTIVE',
        started_at: new Date(Date.now() - 28 * 24 * 3600 * 1000),
        expires_at: futureExpiry,
        auto_renew: false,
        next_billing_at: null,
        preferred_provider: 'PAYOS',
        renewal_metadata: {},
        cancelled_at: null,
        created_at: new Date(Date.now() - 28 * 24 * 3600 * 1000),
        updated_at: new Date(),
      },
    ]);
    let server = app.getHttpServer() as Parameters<typeof request>[0];

    const activeMe = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(activeMe.body).toMatchObject({
      status: 'ACTIVE',
      canRenew: false,
      lastExpiredPlanCode: null,
    });

    const blockedEarlyRenew = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
        isRenewal: true,
      })
      .expect(409);
    expect((blockedEarlyRenew.body as { errorCode?: string }).errorCode).toBe(
      'PLAN_ALREADY_ACTIVE',
    );

    // Sau khi gói đã hết hạn -> cho phép gia hạn qua QR payOS
    const pastExpiry = new Date(Date.now() - 3600 * 1000);
    await setupApp([
      {
        id: 11,
        user_id: 7,
        plan_id: 2,
        status: 'EXPIRED',
        started_at: new Date(Date.now() - 31 * 24 * 3600 * 1000),
        expires_at: pastExpiry,
        auto_renew: false,
        next_billing_at: null,
        preferred_provider: 'PAYOS',
        renewal_metadata: {},
        cancelled_at: null,
        created_at: new Date(Date.now() - 31 * 24 * 3600 * 1000),
        updated_at: new Date(),
      },
    ]);
    server = app.getHttpServer() as Parameters<typeof request>[0];

    const expiredMe = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(expiredMe.body).toMatchObject({
      status: 'EXPIRED',
      tier: 'FREE',
      canRenew: true,
      lastExpiredPlanCode: 'PLUS_MONTHLY',
    });

    const renewCheckout = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
        isRenewal: true,
      })
      .expect(201);

    const { orderCode, payosOrderCode } = renewCheckout.body as {
      orderCode: string;
      payosOrderCode: number;
    };

    const signed = signPayosPaymentWebhookRequest({
      orderCode: payosOrderCode,
      amount: 53900,
      description: `GIFTMATCH PLUS ${orderCode}`,
      reference: 'FT-PAYOS-RENEW-01',
      transactionDateTime: '2026-11-27 11:00:00',
      currency: 'VND',
      code: '00',
      desc: 'success',
    });

    const res = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(signed.headers)
      .send(signed.rawBody)
      .expect(200);

    expect(res.body).toMatchObject({
      code: '00',
      status: 'PROCESSED',
      subscriptionStatus: 'PAID',
    });

    const meRes = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);

    expect(meRes.body).toMatchObject({
      status: 'ACTIVE',
      tier: 'PLUS',
      canRenew: false,
    });
    const renewedExpiresAt = new Date(
      String((meRes.body as { expiresAt?: string }).expiresAt),
    );
    expect(renewedExpiresAt.getTime()).toBeGreaterThan(Date.now());
  });
});
