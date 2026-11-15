import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  signTingeeWebhookRequest,
  SimPaymentTransactionRow,
  SimPlanRow,
  SimUserSubscriptionRow,
  USER_7,
} from '../../billing-test-app';
import { BillingPaymentProviderAdapter } from '../../../src/modules/subscription/payment-provider.adapter';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { SubscriptionRepository } from '../../../src/modules/subscription/subscription.repository';

const USER_1 = { id: 1, role: { id: 2 }, sessionId: 21 };
const USER_2 = { id: 2, role: { id: 2 }, sessionId: 22 };

describe('Subscription Checkout & Order Verification (M09 Prompt 12)', () => {
  jest.setTimeout(120000);
  let app: INestApplication;
  let dataSource: DataSource;
  let subscriptionRepo: SubscriptionRepository;
  let providerAdapter: BillingPaymentProviderAdapter;

  async function setupApp(options?: {
    plans?: SimPlanRow[];
    subscriptions?: SimUserSubscriptionRow[];
    payments?: SimPaymentTransactionRow[];
    env?: Record<string, string>;
    svc1Down?: boolean;
  }): Promise<void> {
    if (app) {
      await app.close();
    }
    dataSource = createInMemoryWalletDataSource(
      undefined,
      [],
      [],
      options?.plans ?? DEFAULT_SIM_PLANS,
      options?.subscriptions ?? [],
      options?.payments ?? [],
    );
    const testApp = await createBillingTestApp({
      imports: [BillingAuthModule, SubscriptionModule],
      dataSource,
      env: {
        BILLING_RETURN_URL_ALLOWED_HOSTS: 'app.giftmatch.vn,localhost:3000',
        ...(options?.env ?? {}),
      },
    });
    app = testApp.app;
    subscriptionRepo = app.get(SubscriptionRepository);
    providerAdapter = app.get(BillingPaymentProviderAdapter);

    jest.spyOn(testApp.http, 'request').mockImplementation(() => {
      if (options?.svc1Down) {
        return Promise.reject(new Error('SVC-1 unavailable'));
      }
      return Promise.resolve({
        data: { ok: true },
        telemetry: {
          serviceName: 'user-service',
          attempts: 1,
          durationMs: 1,
          circuitState: 'CLOSED',
        },
      });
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

  it('should allow exactly two methods (accept only BANK_TRANSFER and DIRECT_DEBIT; reject all other payment methods or unsupported providers with 400)', async () => {
    const server = app.getHttpServer();

    // Đăng ký mandate ACTIVE cho User 7 để kiểm thử DIRECT_DEBIT hợp lệ
    subscriptionRepo.registerMandateFixture({
      mandateId: 'MDT-ACTIVE-USER7-01',
      userId: 7,
      provider: 'TINGEE',
      status: 'ACTIVE',
      authorizedAt: '2026-11-01T00:00:00.000Z',
      bankCode: 'MB',
      accountNumber: '0987654321',
      accountHolder: 'NGUYEN VAN PHUC',
    });

    // 1. Phương thức 1: BANK_TRANSFER -> 201 Created, trạng thái PENDING, có paymentLink & qrCodeUrl
    const bankTransferRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);

    expect(bankTransferRes.body).toMatchObject({
      userId: 7,
      planCode: 'PLUS_MONTHLY',
      amount: 49000,
      currency: 'VND',
      provider: 'TINGEE',
      paymentMethod: 'BANK_TRANSFER',
      status: 'PENDING',
      autoRenew: false,
      autoRenewConsent: false,
      paymentLink: {
        provider: 'TINGEE',
        qrCodeUrl: expect.stringContaining('amount=49000'),
        checkoutUrl: expect.stringContaining('amount=49000'),
      },
      directDebitAttempt: null,
    });

    // 2. Phương thức 2: DIRECT_DEBIT (trên mandate ACTIVE của chính User 7, chưa có autoRenewConsent) -> 201 Created, PENDING, autoRenew=false
    const directDebitRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PRO_YEARLY',
        provider: 'TINGEE',
        paymentMethod: 'DIRECT_DEBIT',
        mandateId: 'MDT-ACTIVE-USER7-01',
      })
      .expect(201);

    expect(directDebitRes.body).toMatchObject({
      userId: 7,
      planCode: 'PRO_YEARLY',
      amount: 399000,
      currency: 'VND',
      provider: 'TINGEE',
      paymentMethod: 'DIRECT_DEBIT',
      status: 'PENDING',
      autoRenew: false,
      autoRenewConsent: false,
      paymentLink: null,
      directDebitAttempt: {
        attemptNumber: 1,
        status: 'PENDING',
        autoRenew: false,
        mandateIdMasked: expect.stringMatching(/^\*+7-01$/),
      },
      mandate: {
        provider: 'TINGEE',
        status: 'ACTIVE',
        mandateIdMasked: expect.stringMatching(/^\*+7-01$/),
      },
    });
    // Không bao giờ lộ raw mandateId
    expect(JSON.stringify(directDebitRes.body)).not.toContain(
      'MDT-ACTIVE-USER7-01',
    );

    // 3. Từ chối mọi phương thức thứ 3 (CREDIT_CARD, EWALLET, MOMO, CASH, COIN...) với 400 UNSUPPORTED_PAYMENT_METHOD
    for (const invalidMethod of [
      'CREDIT_CARD',
      'EWALLET',
      'MOMO',
      'CASH',
      'COIN',
      'CRYPTO',
    ]) {
      const rejected = await request(server)
        .post('/api/v1/subscriptions/checkout')
        .set('Authorization', bearer(USER_7))
        .send({
          planCode: 'PLUS_MONTHLY',
          provider: 'TINGEE',
          paymentMethod: invalidMethod,
        })
        .expect(400);

      expect(rejected.body.errorCode).toBe('UNSUPPORTED_PAYMENT_METHOD');
    }

    // 4. Từ chối provider không hỗ trợ với 400 UNSUPPORTED_PAYMENT_PROVIDER
    const badProvider = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'STRIPE',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(400);
    expect(badProvider.body.errorCode).toBe('UNSUPPORTED_PAYMENT_PROVIDER');
  });

  it('should reject inactive mandate (reject missing, INACTIVE/REVOKED/EXPIRED, or cross-user mandates on DIRECT_DEBIT; do not default auto-renew without explicit consent)', async () => {
    const expiredDate = new Date('2026-09-01T00:00:00.000Z');
    await setupApp({
      subscriptions: [
        {
          id: 101,
          user_id: 7,
          plan_id: 2,
          status: 'EXPIRED',
          started_at: new Date('2026-08-01T00:00:00.000Z'),
          expires_at: expiredDate,
          auto_renew: false,
          next_billing_at: null,
          preferred_provider: 'TINGEE',
          renewal_metadata: {
            mandate: {
              mandateId: 'MDT-REVOKED-7777',
              provider: 'TINGEE',
              status: 'REVOKED',
              authorizedAt: '2026-08-01T00:00:00.000Z',
            },
          },
          cancelled_at: null,
          created_at: expiredDate,
          updated_at: expiredDate,
        },
        {
          id: 102,
          user_id: 2,
          plan_id: 2,
          status: 'EXPIRED',
          started_at: new Date('2026-08-01T00:00:00.000Z'),
          expires_at: expiredDate,
          auto_renew: false,
          next_billing_at: null,
          preferred_provider: 'TINGEE',
          renewal_metadata: {
            mandate: {
              mandateId: 'MDT-OTHER-USER2-8888',
              provider: 'TINGEE',
              status: 'ACTIVE',
              authorizedAt: '2026-08-01T00:00:00.000Z',
            },
          },
          cancelled_at: null,
          created_at: expiredDate,
          updated_at: expiredDate,
        },
      ],
    });
    const server = app.getHttpServer();

    // 1. Mandate ở trạng thái REVOKED -> 400 INACTIVE_MANDATE
    const revokedRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'DIRECT_DEBIT',
        mandateId: 'MDT-REVOKED-7777',
      })
      .expect(400);
    expect(revokedRes.body.errorCode).toBe('INACTIVE_MANDATE');

    // 2. Không truyền mandateId khi user chỉ có mandate REVOKED -> 400 INACTIVE_MANDATE
    const noActiveRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'DIRECT_DEBIT',
      })
      .expect(400);
    expect(noActiveRes.body.errorCode).toBe('INACTIVE_MANDATE');

    // 3. Mandate không tồn tại -> 400 INACTIVE_MANDATE
    const unknownRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'DIRECT_DEBIT',
        mandateId: 'MDT-DOES-NOT-EXIST',
      })
      .expect(400);
    expect(unknownRes.body.errorCode).toBe('INACTIVE_MANDATE');

    // 4. Dùng mandate ACTIVE nhưng thuộc User 2 khi đang đăng nhập User 7 -> 403 FORBIDDEN_MANDATE_OWNER
    const crossOwnerRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'DIRECT_DEBIT',
        mandateId: 'MDT-OTHER-USER2-8888',
      })
      .expect(403);
    expect(crossOwnerRes.body.errorCode).toBe('FORBIDDEN_MANDATE_OWNER');

    // 5. Khi User 7 có mandate ACTIVE và truyền autoRenewConsent: true -> cho phép và ghi nhận autoRenew = true
    subscriptionRepo.registerMandateFixture({
      mandateId: 'MDT-ACTIVE-7999',
      userId: 7,
      provider: 'TINGEE',
      status: 'ACTIVE',
      authorizedAt: '2026-11-08T00:00:00.000Z',
    });

    const consentedRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'DIRECT_DEBIT',
        mandateId: 'MDT-ACTIVE-7999',
        autoRenewConsent: true,
      })
      .expect(201);

    expect(consentedRes.body.autoRenew).toBe(true);
    expect(consentedRes.body.autoRenewConsent).toBe(true);
    expect(consentedRes.body.directDebitAttempt.autoRenew).toBe(true);
  });

  it('should use DB price (ignore any client-sent amount/price and snapshot DB amount, plan, period, and version)', async () => {
    await setupApp({
      plans: [
        DEFAULT_SIM_PLANS[0],
        {
          id: 2,
          code: 'PLUS_MONTHLY',
          name: 'Gói Plus Giá Mới Từ DB',
          description: 'Giá DB cập nhật 69.000đ, chu kỳ 45 ngày, version 3',
          price: 69000,
          billing_cycle_days: 45,
          features: {
            max_recipients: 65,
            daily_free_spins: 4,
            bonus_coins: 300,
          },
          is_active: true,
          version: 3,
          deleted_at: null,
        },
        DEFAULT_SIM_PLANS[2],
      ],
    });
    const server = app.getHttpServer();

    // Client cố tình truyền amount=1000 và price=1000 để giả mạo giá rẻ
    const res = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
        amount: 1000,
        price: 1000,
      })
      .expect(201);

    expect(res.body.amount).toBe(69000);
    expect(res.body.qrCodeUrl).toContain('amount=69000');
    expect(res.body.planSnapshot).toMatchObject({
      planId: 2,
      planCode: 'PLUS_MONTHLY',
      planName: 'Gói Plus Giá Mới Từ DB',
      tier: 'PLUS',
      price: 69000,
      amount: 69000,
      currency: 'VND',
      billingCycleDays: 45,
      version: 3,
      period: {
        billingCycleDays: 45,
        estimatedStartAt: expect.any(String),
        estimatedExpiresAt: expect.any(String),
      },
      maxRecipients: 65,
      dailyFreeSpins: 4,
      bonusCoins: 300,
    });

    // Kiểm tra lại qua GET /api/v1/subscriptions/checkout/:orderId
    const detail = await request(server)
      .get(`/api/v1/subscriptions/checkout/${res.body.orderCode}`)
      .set('Authorization', bearer(USER_7))
      .expect(200);

    expect(detail.body.amount).toBe(69000);
    expect(detail.body.planSnapshot.amount).toBe(69000);
    expect(detail.body.planSnapshot.version).toBe(3);
    expect(detail.body.planSnapshot.period.billingCycleDays).toBe(45);
  });

  it('should replay checkout (return exact order on same Idempotency-Key + fingerprint, reject different payload with 409 IDEMPOTENCY_KEY_REUSED, and never duplicate orders)', async () => {
    const server = app.getHttpServer();
    const idemKey = 'idem-checkout-user7-plus-001';

    // Lần 1: tạo đơn mới
    const first = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', idemKey)
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
        returnUrl: 'https://app.giftmatch.vn/billing/return',
      })
      .expect(201);

    expect(first.body.idempotentReplay).toBe(false);
    expect(first.body.idempotencyKey).toBe(idemKey);
    expect(first.body.requestFingerprint).toMatch(/^[0-9a-f]{64}$/);

    // Lần 2: gửi lại đúng Idempotency-Key và cùng payload -> trả lại đúng orderCode/orderId, idempotentReplay=true
    const replay = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', idemKey)
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
        returnUrl: 'https://app.giftmatch.vn/billing/return',
      })
      .expect(201);

    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.orderId).toBe(first.body.orderId);
    expect(replay.body.orderCode).toBe(first.body.orderCode);
    expect(replay.body.requestFingerprint).toBe(first.body.requestFingerprint);

    // Đảm bảo chỉ có đúng 1 dòng payment_transaction được tạo cho user 7
    const userTxs = await subscriptionRepo.findUserPaymentTransactions(
      dataSource.manager,
      7,
    );
    expect(userTxs).toHaveLength(1);

    // Lần 3: gửi cùng Idempotency-Key nhưng đổi planCode sang PRO_YEARLY -> 409 IDEMPOTENCY_KEY_REUSED
    const mismatch = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', idemKey)
      .send({
        planCode: 'PRO_YEARLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
        returnUrl: 'https://app.giftmatch.vn/billing/return',
      })
      .expect(409);

    expect(mismatch.body.errorCode).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('should isolate GET /checkout/:orderId to the order owner and enforce returnUrl allowlist', async () => {
    const server = app.getHttpServer();

    // 1. returnUrl ngoài allowlist hoặc http không hợp lệ -> 400 INVALID_RETURN_URL
    const badReturnUrl = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
        returnUrl: 'https://evil-phishing.example.com/steal',
      })
      .expect(400);
    expect(badReturnUrl.body.errorCode).toBe('INVALID_RETURN_URL');

    // 2. Tạo đơn hợp lệ cho User 7 với returnUrl nằm trong allowlist
    const created = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
        returnUrl: 'https://app.giftmatch.vn/payment/callback',
      })
      .expect(201);

    const orderCode = created.body.orderCode as string;
    const orderId = created.body.orderId as string;

    // 3. Không có JWT -> 401 MISSING_JWT
    await request(server)
      .get(`/api/v1/subscriptions/checkout/${orderCode}`)
      .expect(401);

    // 4. User 1 cố xem đơn của User 7 -> 403 FORBIDDEN_CROSS_USER_ACCESS
    const otherUserRes = await request(server)
      .get(`/api/v1/subscriptions/checkout/${orderCode}`)
      .set('Authorization', bearer(USER_1))
      .expect(403);
    expect(otherUserRes.body.errorCode).toBe('FORBIDDEN_CROSS_USER_ACCESS');

    // 5. Kể cả ADMIN gọi GET /checkout/:orderId của User 7 cũng bị chặn 403 (chỉ owner)
    const adminRes = await request(server)
      .get(`/api/v1/subscriptions/checkout/${orderCode}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(403);
    expect(adminRes.body.errorCode).toBe('FORBIDDEN_CROSS_USER_ACCESS');

    // 6. Chủ đơn (User 7) truy vấn bằng cả orderCode hoặc UUID orderId đều thành công 200
    const ownerByCode = await request(server)
      .get(`/api/v1/subscriptions/checkout/${orderCode}`)
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(ownerByCode.body.orderCode).toBe(orderCode);
    expect(ownerByCode.body.orderId).toBe(orderId);
    expect(ownerByCode.body.returnUrl).toBe(
      'https://app.giftmatch.vn/payment/callback',
    );

    const ownerByUuid = await request(server)
      .get(`/api/v1/subscriptions/checkout/${orderId}`)
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(ownerByUuid.body.orderCode).toBe(orderCode);

    // 7. Truyền returnUrl giả mạo qua query của GET /checkout/:orderId -> 400 INVALID_RETURN_URL
    const badQueryReturnUrl = await request(server)
      .get(
        `/api/v1/subscriptions/checkout/${orderCode}?returnUrl=${encodeURIComponent('https://attacker.org/cb')}`,
      )
      .set('Authorization', bearer(USER_7))
      .expect(400);
    expect(badQueryReturnUrl.body.errorCode).toBe('INVALID_RETURN_URL');

    // 8. Mã đơn không tồn tại -> 404 CHECKOUT_ORDER_NOT_FOUND
    const notFound = await request(server)
      .get('/api/v1/subscriptions/checkout/GM9999999')
      .set('Authorization', bearer(USER_7))
      .expect(404);
    expect(notFound.body.errorCode).toBe('CHECKOUT_ORDER_NOT_FOUND');
  });

  it('should activate subscription only on verified SUCCESS and never trust FE redirect query params, link creation, or unverified provider responses', async () => {
    const server = app.getHttpServer();

    const created = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_2))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);

    const orderCode = created.body.orderCode as string;

    // 1. FE redirect cố tình truyền ?status=PAID&paid=true&code=00 trên GET /checkout/:orderId
    const feSpoofAttempt = await request(server)
      .get(
        `/api/v1/subscriptions/checkout/${orderCode}?status=PAID&paid=true&code=00&providerTxId=FAKE-TX`,
      )
      .set('Authorization', bearer(USER_2))
      .expect(200);

    expect(feSpoofAttempt.body.status).toBe('PENDING');
    expect(feSpoofAttempt.body.isVerifiedPaid).toBe(false);
    expect(feSpoofAttempt.body.subscriptionActivated).toBe(false);

    // 2. Provider trả về status='SUCCESS' nhưng verified=false (chưa xác minh chữ ký/số tiền) -> KHÔNG kích hoạt
    providerAdapter.setMockOrderVerification(orderCode, {
      provider: 'TINGEE',
      orderCode,
      status: 'SUCCESS',
      verified: false,
      providerTxId: 'UNVERIFIED-TX-1',
      amountPaid: 49000,
      paidAt: new Date().toISOString(),
    });

    const unverifiedCheck = await request(server)
      .get(`/api/v1/subscriptions/checkout/${orderCode}`)
      .set('Authorization', bearer(USER_2))
      .expect(200);

    expect(unverifiedCheck.body.status).toBe('PENDING');
    expect(unverifiedCheck.body.isVerifiedPaid).toBe(false);
    expect(unverifiedCheck.body.subscriptionActivated).toBe(false);

    // 3. Provider xác nhận verified=true, status='SUCCESS', amountPaid=49000 -> đối soát kích hoạt gói an toàn
    providerAdapter.setMockOrderVerification(orderCode, {
      provider: 'TINGEE',
      orderCode,
      status: 'SUCCESS',
      verified: true,
      providerTxId: 'VERIFIED-TINGEE-TX-202',
      amountPaid: 49000,
      paidAt: new Date().toISOString(),
    });

    const verifiedCheck = await request(server)
      .get(`/api/v1/subscriptions/checkout/${orderCode}`)
      .set('Authorization', bearer(USER_2))
      .expect(200);

    expect(verifiedCheck.body.status).toBe('PAID');
    expect(verifiedCheck.body.isVerifiedPaid).toBe(true);
    expect(verifiedCheck.body.subscriptionActivated).toBe(true);
    expect(verifiedCheck.body.subscriptionId).toEqual(expect.any(Number));
    expect(verifiedCheck.body.reconciliation).toEqual({
      checked: true,
      providerStatus: 'SUCCESS',
      verified: true,
    });

    // 4. Nếu sau đó webhook đến trễ cho cùng orderCode -> không kích hoạt trùng lặp (paid order không nhân đôi)
    const signedLate = signTingeeWebhookRequest(
      {
        orderCode,
        amountPaid: 49000,
        currency: 'VND',
        providerTxId: 'VERIFIED-TINGEE-TX-202',
        paymentStatus: 'SUCCESS',
        code: '00',
      },
      { eventId: 'evt-late-9500' },
    );
    const lateWebhook = await request(server)
      .post('/api/v1/payments/webhook')
      .set(signedLate.headers)
      .send(signedLate.rawBody)
      .expect(200);

    expect(lateWebhook.body).toMatchObject({
      code: '02',
      status: 'ALREADY_PROCESSED_IDEMPOTENT',
      providerTxId: 'VERIFIED-TINGEE-TX-202',
      idempotentReplay: true,
    });

    const user2Subs = await subscriptionRepo.findUserSubscriptions(
      dataSource.manager,
      2,
    );
    expect(user2Subs).toHaveLength(1);
  });

  it('should fail closed in production when payment provider credentials are missing', async () => {
    await setupApp({
      env: {
        NODE_ENV: 'production',
        BILLING_RETURN_URL_ALLOWED_HOSTS: 'app.giftmatch.vn',
      },
    });
    const server = app.getHttpServer();

    const res = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(503);

    expect(res.body.errorCode).toBe('PAYMENT_PROVIDER_NOT_CONFIGURED');
  });
});
