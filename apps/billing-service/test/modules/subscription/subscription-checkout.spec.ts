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
  signPayosPaymentWebhookRequest,
  SimPaymentTransactionRow,
  SimPlanRow,
  SimUserSubscriptionRow,
  TEST_PAYOS_API_KEY,
  TEST_PAYOS_CHECKSUM_KEY,
  TEST_PAYOS_CLIENT_ID,
  USER_7,
} from '../../billing-test-app';
import {
  PAYOS_CLIENT,
  PayosClient,
} from '../../../src/modules/payos/payos.client';
import { BillingPaymentProviderAdapter } from '../../../src/modules/subscription/payment-provider.adapter';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { SubscriptionRepository } from '../../../src/modules/subscription/subscription.repository';

const USER_1 = { id: 1, role: { id: 2 }, sessionId: 21 };
const USER_2 = { id: 2, role: { id: 2 }, sessionId: 22 };

describe('Subscription Checkout & Order Verification (M09 payOS QR)', () => {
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
    unconfiguredPayos?: boolean;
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
    const payosEnv = options?.unconfiguredPayos
      ? {
          PAYOS_CLIENT_ID: '',
          PAYOS_API_KEY: '',
          PAYOS_CHECKSUM_KEY: '',
        }
      : {
          PAYOS_CLIENT_ID: TEST_PAYOS_CLIENT_ID,
          PAYOS_API_KEY: TEST_PAYOS_API_KEY,
          PAYOS_CHECKSUM_KEY: TEST_PAYOS_CHECKSUM_KEY,
        };
    const testApp = await createBillingTestApp({
      imports: [BillingAuthModule, SubscriptionModule],
      dataSource,
      env: {
        BILLING_RETURN_URL_ALLOWED_HOSTS: 'app.giftmatch.vn,localhost:3000',
        ...payosEnv,
        ...(options?.env ?? {}),
      },
    });
    app = testApp.app;
    subscriptionRepo = app.get(SubscriptionRepository);
    providerAdapter = app.get(BillingPaymentProviderAdapter);

    if (!options?.unconfiguredPayos) {
      const payosClient = app.get<PayosClient>(PAYOS_CLIENT);
      jest
        .spyOn(payosClient, 'createPaymentRequest')
        .mockImplementation((req) =>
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
    }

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

  it('should accept only BANK_TRANSFER via PAYOS and reject DIRECT_DEBIT, legacy providers, and other methods with 400', async () => {
    const server = app.getHttpServer();

    // 1. Phương thức duy nhất hỗ trợ: BANK_TRANSFER qua PAYOS -> 201 Created, trạng thái PENDING, có paymentLink & qrCodeUrl & payosOrderCode
    const bankTransferRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);

    expect(bankTransferRes.body).toMatchObject({
      userId: 7,
      planCode: 'PLUS_MONTHLY',
      originalAmount: 49000,
      discountAmount: 0,
      subtotalAmount: 49000,
      vatRate: 0.1,
      vatAmount: 4900,
      amount: 53900,
      currency: 'VND',
      provider: 'PAYOS',
      paymentMethod: 'BANK_TRANSFER',
      status: 'PENDING',
      autoRenew: false,
      payosOrderCode: expect.any(Number),
      paymentLink: {
        provider: 'PAYOS',
        qrCodeUrl: expect.stringContaining('amount=53900'),
        checkoutUrl: expect.stringContaining('https://pay.payos.vn/web/'),
      },
    });

    // 2. Từ chối DIRECT_DEBIT và mọi phương thức khác với 400 UNSUPPORTED_PAYMENT_METHOD
    for (const invalidMethod of [
      'DIRECT_DEBIT',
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
          provider: 'PAYOS',
          paymentMethod: invalidMethod,
        })
        .expect(400);

      expect(rejected.body.errorCode).toBe('UNSUPPORTED_PAYMENT_METHOD');
    }

    // 3. Từ chối provider cũ TINGEE và các provider không hỗ trợ với 400 UNSUPPORTED_PAYMENT_PROVIDER
    for (const invalidProvider of ['TINGEE', 'STRIPE', 'SEPAY']) {
      const badProvider = await request(server)
        .post('/api/v1/subscriptions/checkout')
        .set('Authorization', bearer(USER_7))
        .send({
          planCode: 'PLUS_MONTHLY',
          provider: invalidProvider,
          paymentMethod: 'BANK_TRANSFER',
        })
        .expect(400);
      expect(badProvider.body.errorCode).toBe('UNSUPPORTED_PAYMENT_PROVIDER');
    }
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
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
        amount: 1000,
        price: 1000,
      })
      .expect(201);

    expect(res.body.originalAmount).toBe(69000);
    expect(res.body.subtotalAmount).toBe(69000);
    expect(res.body.vatRate).toBe(0.1);
    expect(res.body.vatAmount).toBe(6900);
    expect(res.body.amount).toBe(75900);
    expect(res.body.qrCodeUrl).toContain('amount=75900');
    expect(res.body.planSnapshot).toMatchObject({
      planId: 2,
      planCode: 'PLUS_MONTHLY',
      planName: 'Gói Plus Giá Mới Từ DB',
      tier: 'PLUS',
      price: 69000,
      amount: 75900,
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

    expect(detail.body.originalAmount).toBe(69000);
    expect(detail.body.vatRate).toBe(0.1);
    expect(detail.body.vatAmount).toBe(6900);
    expect(detail.body.amount).toBe(75900);
    expect(detail.body.planSnapshot.amount).toBe(75900);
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
        provider: 'PAYOS',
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
        provider: 'PAYOS',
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
        provider: 'PAYOS',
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
        provider: 'PAYOS',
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
        provider: 'PAYOS',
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
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);

    const orderCode = created.body.orderCode as string;
    const payosOrderCode = Number(created.body.payosOrderCode);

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

    // 2. Provider trả về status='SUCCESS' nhưng verified=false -> KHÔNG kích hoạt
    providerAdapter.setMockOrderVerification(orderCode, {
      provider: 'PAYOS',
      orderCode,
      status: 'SUCCESS',
      verified: false,
      providerTxId: 'UNVERIFIED-TX-1',
      amountPaid: 53900,
      paidAt: new Date().toISOString(),
    });

    const unverifiedCheck = await request(server)
      .get(`/api/v1/subscriptions/checkout/${orderCode}`)
      .set('Authorization', bearer(USER_2))
      .expect(200);

    expect(unverifiedCheck.body.status).toBe('PENDING');
    expect(unverifiedCheck.body.isVerifiedPaid).toBe(false);
    expect(unverifiedCheck.body.subscriptionActivated).toBe(false);

    // 3. Provider xác nhận verified=true, status='SUCCESS', amountPaid=53900 (49.000 + 10% VAT) -> đối soát kích hoạt gói an toàn
    providerAdapter.setMockOrderVerification(orderCode, {
      provider: 'PAYOS',
      orderCode,
      status: 'SUCCESS',
      verified: true,
      providerTxId: 'VERIFIED-PAYOS-TX-202',
      amountPaid: 53900,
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

    // 4. Nếu sau đó webhook payOS đến trễ cho cùng orderCode -> không kích hoạt trùng lặp (paid order không nhân đôi)
    const signedLate = signPayosPaymentWebhookRequest({
      orderCode: payosOrderCode,
      amount: 53900,
      description: `GIFTMATCH ${orderCode}`,
      reference: 'VERIFIED-PAYOS-TX-202',
      transactionDateTime: '2026-11-27 10:30:00',
      currency: 'VND',
      code: '00',
      desc: 'success',
    });
    const lateWebhook = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(signedLate.headers)
      .send(signedLate.rawBody)
      .expect(200);

    expect(lateWebhook.body).toMatchObject({
      code: '02',
      success: true,
      idempotentReplay: true,
    });

    const user2Subs = await subscriptionRepo.findUserSubscriptions(
      dataSource.manager,
      2,
    );
    expect(user2Subs).toHaveLength(1);
  });

  it('should fail closed in production when payOS credentials are missing', async () => {
    await setupApp({
      unconfiguredPayos: true,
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
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(503);

    expect(res.body.errorCode).toBe('PAYMENT_PROVIDER_NOT_CONFIGURED');
  });

  it('should generate VietQR QuickLink fallback in production when PAYOS_VIETQR_FALLBACK_ENABLED=true and real receiver account is configured', async () => {
    const prevFallback = process.env.PAYOS_VIETQR_FALLBACK_ENABLED;
    const prevAccount = process.env.VIETQR_RECEIVER_ACCOUNT_NUMBER;
    process.env.PAYOS_VIETQR_FALLBACK_ENABLED = 'true';
    process.env.VIETQR_RECEIVER_ACCOUNT_NUMBER = '19036889900888';
    try {
      await setupApp({
        unconfiguredPayos: true,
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
          provider: 'PAYOS',
          paymentMethod: 'BANK_TRANSFER',
        })
        .expect(201);

      expect(String(res.body.qrCodeImage ?? res.body.qrCodeUrl)).toContain(
        'https://img.vietqr.io/image/',
      );
      expect(res.body.qrCode).toBeTruthy();
    } finally {
      if (prevFallback === undefined) {
        delete process.env.PAYOS_VIETQR_FALLBACK_ENABLED;
      } else {
        process.env.PAYOS_VIETQR_FALLBACK_ENABLED = prevFallback;
      }
      if (prevAccount === undefined) {
        delete process.env.VIETQR_RECEIVER_ACCOUNT_NUMBER;
      } else {
        process.env.VIETQR_RECEIVER_ACCOUNT_NUMBER = prevAccount;
      }
    }
  });

  it('should reject pre-VAT underpayment webhook (49000 instead of 53900 with 10% VAT)', async () => {
    const server = app.getHttpServer();
    const created = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);

    expect(created.body).toMatchObject({
      originalAmount: 49000,
      discountAmount: 0,
      subtotalAmount: 49000,
      vatRate: 0.1,
      vatAmount: 4900,
      amount: 53900,
    });

    const signedPreVatOnly = signPayosPaymentWebhookRequest({
      orderCode: Number(created.body.payosOrderCode),
      amount: 49000,
      description: `GIFTMATCH ${String(created.body.orderCode)}`,
      reference: 'FT-PRE-VAT-UNDERPAID-01',
      transactionDateTime: '2026-11-28 10:00:00',
      currency: 'VND',
      code: '00',
      desc: 'success',
    });

    const webhookRes = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(signedPreVatOnly.headers)
      .send(signedPreVatOnly.rawBody);

    expect([200, 400]).toContain(webhookRes.status);
    if (webhookRes.status === 400) {
      expect(webhookRes.body.errorCode).toBe('WEBHOOK_AMOUNT_MISMATCH');
    } else {
      expect(webhookRes.body.status).toBe('AMOUNT_MISMATCH');
    }
  });
});
