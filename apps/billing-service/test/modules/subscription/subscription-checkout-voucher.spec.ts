import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import {
  PAYOS_CLIENT,
  PayosClient,
} from '../../../src/modules/payos/payos.client';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  signPayosPaymentWebhookRequest,
  TEST_PAYOS_API_KEY,
  TEST_PAYOS_CHECKSUM_KEY,
  TEST_PAYOS_CLIENT_ID,
  USER_7,
} from '../../billing-test-app';

const USER_8 = { id: 8, role: { id: 2 }, sessionId: 88 };

describe('Subscription Checkout Voucher Preview & Discount Application', () => {
  jest.setTimeout(120000);
  let app: INestApplication;
  let dataSource: DataSource;

  async function setupApp(): Promise<void> {
    if (app) {
      await app.close();
    }
    dataSource = createInMemoryWalletDataSource(
      [
        {
          user_id: USER_7.id,
          coin_balance: 5000,
          locked_coin: 0,
          current_streak: 1,
          last_checkin_date: null,
        },
        {
          user_id: USER_8.id,
          coin_balance: 5000,
          locked_coin: 0,
          current_streak: 1,
          last_checkin_date: null,
        },
      ],
      [],
      [],
      DEFAULT_SIM_PLANS,
      [],
      [],
    );
    const testApp = await createBillingTestApp({
      imports: [BillingAuthModule, WalletModule, SubscriptionModule],
      dataSource,
      env: {
        BILLING_RETURN_URL_ALLOWED_HOSTS: 'app.giftmatch.vn,localhost:3000',
        PAYOS_CLIENT_ID: TEST_PAYOS_CLIENT_ID,
        PAYOS_API_KEY: TEST_PAYOS_API_KEY,
        PAYOS_CHECKSUM_KEY: TEST_PAYOS_CHECKSUM_KEY,
      },
    });
    app = testApp.app;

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

    jest.spyOn(testApp.http, 'request').mockResolvedValue({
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

  async function createAndRedeemSingleCodeVoucher(params: {
    user: { id: number; role: { id: number }; sessionId: number };
    singleCode: string;
    title: string;
    benefit: Record<string, unknown>;
    conditions?: Record<string, unknown>;
    status?: 'DRAFT' | 'ACTIVE';
    redeem?: boolean;
  }): Promise<{ voucherId: string }> {
    const server = app.getHttpServer();
    const validFrom = new Date(Date.now() - 3600_000).toISOString();
    const validUntil = new Date(Date.now() + 7 * 86_400_000).toISOString();

    const createRes = await request(server)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'GMV',
        title: params.title,
        sourceType: 'INTERNAL',
        codeMode: 'SINGLE_CODE',
        singleCode: params.singleCode,
        costCoin: 100,
        quantity: 20,
        maxPerUser: 5,
        validFrom,
        validUntil,
        benefit: params.benefit,
        conditions: params.conditions ?? {},
        status: params.status ?? 'ACTIVE',
      })
      .expect(200);

    const voucherId = String(createRes.body.id);

    if (params.redeem !== false && (params.status ?? 'ACTIVE') === 'ACTIVE') {
      await request(server)
        .post(`/api/v1/vouchers/${voucherId}/redeem`)
        .set('Authorization', bearer(params.user))
        .send({})
        .expect(200);
    }

    return { voucherId };
  }

  it('should preview and apply an owned SINGLE_CODE PERCENT voucher with maxDiscountVnd, charge discounted amount, and mark voucher redeemed upon verified webhook', async () => {
    const server = app.getHttpServer();
    await createAndRedeemSingleCodeVoucher({
      user: USER_7,
      singleCode: 'GMV-2026-CHAOMUNG',
      title: 'Chào mừng 2026',
      benefit: {
        discountType: 'PERCENT',
        discountValue: 20,
        maxDiscountVnd: 5000,
      },
    });

    const previewRes = await request(server)
      .post('/api/v1/subscriptions/checkout/voucher-preview')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        couponCode: 'gmv-2026-chaomung',
      })
      .expect(200);

    expect(previewRes.body).toMatchObject({
      valid: true,
      planCode: 'PLUS_MONTHLY',
      originalAmount: 49000,
      discountAmount: 5000,
      subtotalAmount: 44000,
      vatRate: 0.1,
      vatAmount: 4400,
      finalAmount: 48400,
      currency: 'VND',
      isFreeAfterDiscount: false,
      voucher: {
        code: 'GMV-2026-CHAOMUNG',
        title: 'Chào mừng 2026',
        discountType: 'PERCENT',
        discountValue: 20,
        maxDiscountVnd: 5000,
      },
    });

    const checkoutRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'chk-voucher-u7-01')
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
        couponCode: 'GMV-2026-CHAOMUNG',
      })
      .expect(201);

    expect(checkoutRes.body).toMatchObject({
      planCode: 'PLUS_MONTHLY',
      amount: 48400,
      originalAmount: 49000,
      discountAmount: 5000,
      subtotalAmount: 44000,
      vatRate: 0.1,
      vatAmount: 4400,
      status: 'PENDING',
      paymentLink: {
        qrCodeUrl: expect.stringContaining('amount=48400'),
      },
      appliedVoucher: {
        code: 'GMV-2026-CHAOMUNG',
        discountAmount: 5000,
        subtotalAmount: 44000,
        vatRate: 0.1,
        vatAmount: 4400,
        finalAmount: 48400,
      },
    });

    // Trùng Idempotency-Key nhưng bỏ mã giảm giá -> 409 IDEMPOTENCY_KEY_REUSED
    const conflictRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'chk-voucher-u7-01')
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(409);
    expect(conflictRes.body.errorCode).toBe('IDEMPOTENCY_KEY_REUSED');

    const orderCode = String(checkoutRes.body.orderCode);
    const payosOrderCode = Number(checkoutRes.body.payosOrderCode);
    const webhookSigned = signPayosPaymentWebhookRequest({
      orderCode: payosOrderCode,
      amount: 48400,
      description: `GIFTMATCH ${orderCode}`,
      reference: 'PAYOS-VOUCHER-44000-01',
      transactionDateTime: '2026-11-27 10:00:00',
      currency: 'VND',
      code: '00',
      desc: 'success',
    });

    await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(webhookSigned.headers)
      .send(webhookSigned.rawBody)
      .expect(200);

    // Sau khi thanh toán thành công, voucher không được phép áp dụng lại (409 VOUCHER_ALREADY_USED)
    const reuseRes = await request(server)
      .post('/api/v1/subscriptions/checkout/voucher-preview')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PRO_YEARLY',
        couponCode: 'GMV-2026-CHAOMUNG',
      })
      .expect(409);
    expect(reuseRes.body.errorCode).toBe('VOUCHER_ALREADY_USED');

    // Kho voucher của user cập nhật sang REDEEMED
    const myVouchersRes = await request(server)
      .get('/api/v1/vouchers/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(myVouchersRes.body.items[0]).toMatchObject({
      status: 'REDEEMED',
      orderOrUsageRef: orderCode,
    });
  });

  it('should immediately activate subscription with 0 VND when applying an owned 100% discount voucher', async () => {
    const server = app.getHttpServer();
    await createAndRedeemSingleCodeVoucher({
      user: USER_7,
      singleCode: 'GMV-2026-FREE100',
      title: 'Miễn phí 100%',
      benefit: {
        discountType: 'PERCENT',
        discountValue: 100,
        maxDiscountVnd: null,
      },
    });

    const previewRes = await request(server)
      .post('/api/v1/subscriptions/checkout/voucher-preview')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        voucherCode: 'GMV-2026-FREE100',
      })
      .expect(200);

    expect(previewRes.body).toMatchObject({
      valid: true,
      originalAmount: 49000,
      discountAmount: 49000,
      finalAmount: 0,
      isFreeAfterDiscount: true,
    });

    const checkoutRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'chk-free-voucher-u7-01')
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
        couponCode: 'GMV-2026-FREE100',
      })
      .expect(201);

    expect(checkoutRes.body).toMatchObject({
      amount: 0,
      originalAmount: 49000,
      discountAmount: 49000,
      status: 'PAID',
      paymentLink: null,
      autoRenew: false,
    });

    const orderDetailRes = await request(server)
      .get(`/api/v1/subscriptions/checkout/${checkoutRes.body.orderId}`)
      .set('Authorization', bearer(USER_7))
      .expect(200);

    expect(orderDetailRes.body).toMatchObject({
      status: 'PAID',
      isVerifiedPaid: true,
      subscriptionActivated: true,
      amount: 0,
      amountPaid: 0,
      originalAmount: 49000,
      discountAmount: 49000,
    });

    const meRes = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(meRes.body).toMatchObject({
      planCode: 'PLUS_MONTHLY',
      status: 'ACTIVE',
      autoRenew: false,
    });
  });

  it('should reject DRAFT, unowned ACTIVE, non-existent, minOrderVnd unmet, and GIFT_ITEM vouchers with meaningful 4xx errorCodes', async () => {
    const server = app.getHttpServer();

    // 1. Voucher DRAFT (giống GMV-2026-CHAOMUNG2 chưa kích hoạt) -> 400 VOUCHER_NOT_ACTIVE
    await createAndRedeemSingleCodeVoucher({
      user: USER_7,
      singleCode: 'GMV-2026-CHAOMUNG2',
      title: 'Helo Draft',
      benefit: { discountType: 'PERCENT', discountValue: 100 },
      status: 'DRAFT',
      redeem: false,
    });

    const draftRes = await request(server)
      .post('/api/v1/subscriptions/checkout/voucher-preview')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        couponCode: 'GMV-2026-CHAOMUNG2',
      })
      .expect(400);
    expect(draftRes.body.errorCode).toBe('VOUCHER_NOT_ACTIVE');

    // 2. Voucher ACTIVE nhưng user chưa đổi bằng xu (USER_8 đổi, USER_7 nhập thử) -> 400 VOUCHER_NOT_OWNED
    await createAndRedeemSingleCodeVoucher({
      user: USER_8,
      singleCode: 'GMV-ACTIVE-UNOWNED',
      title: 'Active Chưa Đổi',
      benefit: { discountType: 'FIXED_VND', discountValue: 10000 },
      status: 'ACTIVE',
      redeem: true,
    });

    const unownedRes = await request(server)
      .post('/api/v1/subscriptions/checkout/voucher-preview')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        couponCode: 'GMV-ACTIVE-UNOWNED',
      })
      .expect(400);
    expect(unownedRes.body.errorCode).toBe('VOUCHER_NOT_OWNED');

    // 3. Mã không tồn tại -> 404 VOUCHER_NOT_FOUND
    const notFoundRes = await request(server)
      .post('/api/v1/subscriptions/checkout/voucher-preview')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        couponCode: 'GMV-UNKNOWN-9999',
      })
      .expect(404);
    expect(notFoundRes.body.errorCode).toBe('VOUCHER_NOT_FOUND');

    // 4. Không đạt đơn tối thiểu minOrderVnd -> 400 VOUCHER_MIN_ORDER_NOT_MET
    await createAndRedeemSingleCodeVoucher({
      user: USER_7,
      singleCode: 'GMV-MIN-200K',
      title: 'Giảm 50K đơn từ 200K',
      benefit: { discountType: 'FIXED_VND', discountValue: 50000 },
      conditions: { minOrderVnd: 200000 },
    });

    const minOrderRes = await request(server)
      .post('/api/v1/subscriptions/checkout/voucher-preview')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        couponCode: 'GMV-MIN-200K',
      })
      .expect(400);
    expect(minOrderRes.body.errorCode).toBe('VOUCHER_MIN_ORDER_NOT_MET');

    // Nhưng với gói PRO_YEARLY (399.000đ >= 200.000đ) thì hợp lệ!
    const yearlyMinOkRes = await request(server)
      .post('/api/v1/subscriptions/checkout/voucher-preview')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PRO_YEARLY',
        couponCode: 'GMV-MIN-200K',
      })
      .expect(200);
    expect(yearlyMinOkRes.body).toMatchObject({
      originalAmount: 399000,
      discountAmount: 50000,
      subtotalAmount: 349000,
      vatRate: 0.1,
      vatAmount: 34900,
      finalAmount: 383900,
    });

    // 5. Voucher GIFT_ITEM -> 400 VOUCHER_NOT_APPLICABLE_FOR_SUBSCRIPTION
    await createAndRedeemSingleCodeVoucher({
      user: USER_7,
      singleCode: 'GMV-GIFT-BOX1',
      title: 'Tặng hộp quà',
      benefit: { discountType: 'GIFT_ITEM', giftItemName: 'Hộp quà' },
    });

    const giftItemRes = await request(server)
      .post('/api/v1/subscriptions/checkout/voucher-preview')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        couponCode: 'GMV-GIFT-BOX1',
      })
      .expect(400);
    expect(giftItemRes.body.errorCode).toBe(
      'VOUCHER_NOT_APPLICABLE_FOR_SUBSCRIPTION',
    );
  });

  it('should support MULTI_CODE vouchers owned by the user via code_fingerprint', async () => {
    const server = app.getHttpServer();
    const validFrom = new Date(Date.now() - 3600_000).toISOString();
    const validUntil = new Date(Date.now() + 7 * 86_400_000).toISOString();

    const createRes = await request(server)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'GMV',
        title: 'Multi Code 15K',
        sourceType: 'INTERNAL',
        codeMode: 'MULTI_CODE',
        costCoin: 100,
        quantity: 2,
        maxPerUser: 1,
        validFrom,
        validUntil,
        benefit: { discountType: 'FIXED_VND', discountValue: 15000 },
        status: 'ACTIVE',
      })
      .expect(200);

    const voucherId = String(createRes.body.id);
    await request(server)
      .post(`/api/v1/admin/vouchers/${voucherId}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codes: ['GMV-MULTI-7X8Y', 'GMV-MULTI-9Z2K'],
      })
      .expect(200);

    const redeemRes = await request(server)
      .post(`/api/v1/vouchers/${voucherId}/redeem`)
      .set('Authorization', bearer(USER_7))
      .send({})
      .expect(200);

    const userVoucherId = String(redeemRes.body.userVoucherId);
    const revealRes = await request(server)
      .get(`/api/v1/vouchers/${userVoucherId}?revealCode=true`)
      .set('Authorization', bearer(USER_7))
      .expect(200);

    const ownedCode = String(revealRes.body.code);
    const unownedCode =
      ownedCode === 'GMV-MULTI-7X8Y' ? 'GMV-MULTI-9Z2K' : 'GMV-MULTI-7X8Y';

    const previewRes = await request(server)
      .post('/api/v1/subscriptions/checkout/voucher-preview')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        couponCode: ownedCode,
      })
      .expect(200);

    expect(previewRes.body).toMatchObject({
      valid: true,
      originalAmount: 49000,
      discountAmount: 15000,
      subtotalAmount: 34000,
      vatRate: 0.1,
      vatAmount: 3400,
      finalAmount: 37400,
    });

    // Mã chưa được đổi cho user (còn AVAILABLE trong kho) -> 400 VOUCHER_NOT_OWNED
    const unredeemedPoolRes = await request(server)
      .post('/api/v1/subscriptions/checkout/voucher-preview')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        couponCode: unownedCode,
      })
      .expect(400);
    expect(unredeemedPoolRes.body.errorCode).toBe('VOUCHER_NOT_OWNED');
  });
});
