import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BillingHealthController } from '../src/billing-health.controller';
import { BillingAuthModule } from '../src/common/auth/billing-auth.module';
import {
  addZonedCalendarMonths,
  computeNextSubscriptionCycleEnd,
  toCalendarDate,
} from '../src/common/utils/date.util';
import {
  buildPayoutTransferContent,
  buildSubscriptionTransferContent,
  extractPayoutReferenceFromContent,
  extractSubscriptionOrderCodeFromContent,
  generatePayoutReferenceCode,
  generateSubscriptionOrderCode,
} from '../src/common/utils/transfer-content.util';
import { AdminReportingModule } from '../src/modules/admin-reporting/admin-billing-reporting.module';
import { IntegrationModule } from '../src/modules/integration/integration.module';
import { JobsModule } from '../src/modules/jobs/jobs.module';
import { TingeeDirectDebitAdapter } from '../src/modules/payments/adapters/tingee-direct-debit.adapter';
import { SubscriptionModule } from '../src/modules/subscription/subscription.module';
import {
  TINGEE_CLIENT,
  TingeeClient,
} from '../src/modules/tingee/tingee.client';
import {
  computeTingeeSignature,
  formatTingeeRequestTimestamp,
} from '../src/modules/tingee/tingee-signer';
import { WalletModule } from '../src/modules/wallet/wallet.module';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  REMINDER_SERVICE_HEADERS,
  SimSupportedBankRow,
  USER_7,
} from './billing-test-app';

jest.setTimeout(120000);

const TEST_TINGEE_CLIENT_ID = 'billing-test-only-tingee-auto-client-01';
const TEST_TINGEE_SECRET = 'billing-test-only-tingee-auto-secret-01234567';
const TEST_AES_HEX_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_BANK_ENC_KEY =
  'billing-test-only-bank-aes-256-gcm-passphrase-2026!!';
const TEST_MERCHANT_QR_ACCOUNT = '888866669999';
const TEST_PAYOUT_SOURCE_ACCOUNT = '999988887777';

const USER_11 = { id: 11, role: { id: 2 }, sessionId: 11 };
const USER_12 = { id: 12, role: { id: 2 }, sessionId: 12 };

function signRawTingee(
  rawBody: string,
  secret: string = TEST_TINGEE_SECRET,
  at: Date = new Date(),
): { timestamp: string; signature: string } {
  const timestamp = formatTingeeRequestTimestamp(at);
  const signature = computeTingeeSignature(secret, timestamp, rawBody);
  return { timestamp, signature };
}

function buildAdminSupportedBanks(): SimSupportedBankRow[] {
  const verifiedAt = new Date('2026-11-01T00:00:00.000Z');
  return [
    {
      id: 1,
      bank_bin: '970436',
      bank_code: 'VCB',
      bank_name: 'Ngân hàng TMCP Ngoại thương Việt Nam',
      short_name: 'Vietcombank',
      logo_url: 'https://cdn.giftmatch.vn/banks/vcb.png',
      provider: 'TINGEE',
      provider_supported: true,
      verified_at: verifiedAt,
      source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
      enabled: true,
      display_order: 1,
      version: 1,
      audit_metadata: {},
      verified_by: 'billing-test-admin',
      created_by: 'billing-test-admin',
      updated_by: 'billing-test-admin',
      created_at: verifiedAt,
      updated_at: verifiedAt,
    },
    {
      id: 2,
      bank_bin: '970422',
      bank_code: 'MB',
      bank_name: 'Ngân hàng TMCP Quân đội',
      short_name: 'MBBank',
      logo_url: 'https://cdn.giftmatch.vn/banks/mb.png',
      provider: 'TINGEE',
      provider_supported: true,
      verified_at: verifiedAt,
      source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
      enabled: false, // Đang tạm tắt bởi Admin -> khách hàng không được thêm mới
      display_order: 2,
      version: 1,
      audit_metadata: {},
      verified_by: 'billing-test-admin',
      created_by: 'billing-test-admin',
      updated_by: 'billing-test-admin',
      created_at: verifiedAt,
      updated_at: verifiedAt,
    },
  ];
}

describe('[TINGEE FULL AUTOMATION E2E] Dynamic VietQR, Calendar-Month Auto-Debit, Admin Bank Whitelist & Direct Link Auto-Payout', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let tingeeClient: TingeeClient;
  let ddAdapter: TingeeDirectDebitAdapter;

  beforeEach(async () => {
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_BANK_ENC_KEY;
    process.env.BILLING_VOUCHER_ENCRYPTION_KEY = TEST_BANK_ENC_KEY;

    dataSource = createInMemoryWalletDataSource(
      [
        {
          user_id: USER_7.id,
          coin_balance: 500,
          available_coin: 500,
          locked_coin: 0,
          current_streak: 1,
          last_checkin_date: null,
        },
        {
          user_id: USER_11.id,
          coin_balance: 500,
          available_coin: 500,
          locked_coin: 0,
          current_streak: 0,
          last_checkin_date: null,
        },
        {
          user_id: USER_12.id,
          coin_balance: 500,
          available_coin: 500,
          locked_coin: 0,
          current_streak: 0,
          last_checkin_date: null,
        },
      ],
      [
        {
          id: '9001',
          user_id: USER_7.id,
          amount: 500,
          balance_after: 500,
          reason_code: 'REFERRAL_REWARD_REFERRER',
          ref_type: 'REFERRAL_REWARD',
          ref_id: 'seed-auto-u7',
          idempotency_key: 'seed-auto-ledger-u7',
          description: 'Nguồn Coin đủ điều kiện rút tự động',
          created_at: new Date('2026-11-01T08:00:00.000Z'),
        },
        {
          id: '9002',
          user_id: USER_11.id,
          amount: 500,
          balance_after: 500,
          reason_code: 'REFERRAL_REWARD_REFERRER',
          ref_type: 'REFERRAL_REWARD',
          ref_id: 'seed-auto-u11',
          idempotency_key: 'seed-auto-ledger-u11',
          description: 'Nguồn Coin đủ điều kiện rút tự động U11',
          created_at: new Date('2026-11-01T08:00:00.000Z'),
        },
        {
          id: '9003',
          user_id: USER_12.id,
          amount: 500,
          balance_after: 500,
          reason_code: 'REFERRAL_REWARD_REFERRER',
          ref_type: 'REFERRAL_REWARD',
          ref_id: 'seed-auto-u12',
          idempotency_key: 'seed-auto-ledger-u12',
          description: 'Nguồn Coin đủ điều kiện rút tự động U12',
          created_at: new Date('2026-11-01T08:00:00.000Z'),
        },
      ],
      [],
      DEFAULT_SIM_PLANS,
      [],
      [],
      buildAdminSupportedBanks(),
      [],
    );

    const harness = await createBillingTestApp({
      imports: [
        BillingAuthModule,
        IntegrationModule,
        AdminReportingModule,
        SubscriptionModule,
        WalletModule,
        JobsModule,
      ],
      controllers: [BillingHealthController],
      dataSource,
      env: {
        BILLING_RETURN_URL_ALLOWED_HOSTS: 'app.giftmatch.vn,localhost:3000',
        BILLING_MANDATE_ENCRYPTION_KEY: TEST_AES_HEX_KEY,
        BILLING_VOUCHER_ENCRYPTION_KEY: TEST_BANK_ENC_KEY,
        BILLING_CONVERSION_ENABLED: 'true',
        BILLING_WITHDRAWABLE_POLICY_ENABLED: 'true',
        BILLING_WITHDRAWABLE_ALLOWED_SOURCES:
          'VIDEO_VIEW_REWARD,REFERRAL_REWARD_REFERRER',
        BILLING_CONVERSION_COIN_UNIT: '1',
        BILLING_CONVERSION_VND_UNIT: '1000',
        BILLING_CONVERSION_MIN_COIN: '50',
        BILLING_CONVERSION_MAX_COIN: '10000',
        BILLING_CONVERSION_MIN_NET_VND: '10000',
        BILLING_WITHDRAWAL_COOLDOWN_SECONDS: '0',
        TINGEE_ENV: 'uat',
        TINGEE_BASE_URL: 'https://uat-open-api.tingee.vn',
        TINGEE_CLIENT_ID: TEST_TINGEE_CLIENT_ID,
        TINGEE_SECRET_TOKEN: TEST_TINGEE_SECRET,
        TINGEE_WEBHOOK_CLIENT_ID: TEST_TINGEE_CLIENT_ID,
        TINGEE_WEBHOOK_SECRET_TOKEN: TEST_TINGEE_SECRET,
        TINGEE_VIETQR_ENABLED: 'true',
        TINGEE_VIETQR_BANK_NAME: 'VCB',
        TINGEE_VIETQR_BANK_BIN: '970436',
        TINGEE_VIETQR_ACCOUNT_NUMBER: TEST_MERCHANT_QR_ACCOUNT,
        TINGEE_TRANSFER_CONTENT_PREFIX: 'GIFTMATCH',
        TINGEE_PAYOUT_ENABLED: 'true',
        TINGEE_PAYOUT_AUTO_ON_APPROVE: 'true',
        TINGEE_PAYOUT_BANK_BIN: '970436',
        TINGEE_PAYOUT_DEBIT_ACCOUNT_NUMBER: TEST_PAYOUT_SOURCE_ACCOUNT,
      },
    });

    app = harness.app;
    tingeeClient = app.get<TingeeClient>(TINGEE_CLIENT);
    ddAdapter = app.get(TingeeDirectDebitAdapter);

    jest.spyOn(harness.http, 'request').mockResolvedValue({
      data: { ok: true },
      telemetry: {
        serviceName: 'user-service',
        attempts: 1,
        durationMs: 1,
        circuitState: 'CLOSED',
      },
    });
  });

  afterEach(async () => {
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY;
    delete process.env.BILLING_VOUCHER_ENCRYPTION_KEY;
    jest.restoreAllMocks();
    if (app) {
      await app.close();
    }
  });

  it('should compute calendar-month renewal cycles accurately for 30-day, 31-day, non-leap Feb (28d), leap Feb (29d), and anchor day 31 rollover', () => {
    // 1. Tháng 4 (30 ngày): 15/04/2026 -> 15/05/2026 = đúng 30 ngày
    const apr15 = new Date('2026-04-15T03:00:00.000Z'); // 10:00 Asia/Ho_Chi_Minh
    const may15 = computeNextSubscriptionCycleEnd(apr15, 30);
    expect(may15.effectiveDays).toBe(30);
    expect(may15.anchorDayOfMonth).toBe(15);
    expect(toCalendarDate(may15.nextDate)).toBe('2026-05-15');

    // 2. Tháng 5 (31 ngày): 15/05/2026 -> 15/06/2026 = đúng 31 ngày
    const jun15 = computeNextSubscriptionCycleEnd(may15.nextDate, 30, {
      anchorDayOfMonth: may15.anchorDayOfMonth,
    });
    expect(jun15.effectiveDays).toBe(31);
    expect(toCalendarDate(jun15.nextDate)).toBe('2026-06-15');

    // 3. Tháng 2 năm thường (2026 — 28 ngày): 10/02/2026 -> 10/03/2026 = đúng 28 ngày
    const feb10NonLeap = new Date('2026-02-10T03:00:00.000Z');
    const mar10NonLeap = computeNextSubscriptionCycleEnd(feb10NonLeap, 30);
    expect(mar10NonLeap.effectiveDays).toBe(28);
    expect(toCalendarDate(mar10NonLeap.nextDate)).toBe('2026-03-10');

    // 4. Tháng 2 năm nhuận (2028 — 29 ngày): 10/02/2028 -> 10/03/2028 = đúng 29 ngày
    const feb10Leap = new Date('2028-02-10T03:00:00.000Z');
    const mar10Leap = computeNextSubscriptionCycleEnd(feb10Leap, 30);
    expect(mar10Leap.effectiveDays).toBe(29);
    expect(toCalendarDate(mar10Leap.nextDate)).toBe('2028-03-10');

    // 5. Bảo toàn ngày neo 31 (anchorDayOfMonth = 31):
    // Đăng ký 31/01/2026 -> kỳ 2 thu 28/02/2026 (28 ngày) -> kỳ 3 khôi phục 31/03/2026 (31 ngày) -> kỳ 4 thu 30/04/2026 (30 ngày)
    const jan31 = new Date('2026-01-31T02:00:00.000Z'); // 09:00 UTC+7 ngày 31/01/2026
    const c1 = addZonedCalendarMonths(jan31, 1);
    expect(c1.anchorDayOfMonth).toBe(31);
    expect(c1.effectiveDays).toBe(28);
    expect(toCalendarDate(c1.nextDate)).toBe('2026-02-28');

    const c2 = addZonedCalendarMonths(c1.nextDate, 1, {
      anchorDayOfMonth: c1.anchorDayOfMonth,
    });
    expect(c2.anchorDayOfMonth).toBe(31);
    expect(c2.effectiveDays).toBe(31);
    expect(toCalendarDate(c2.nextDate)).toBe('2026-03-31');

    const c3 = addZonedCalendarMonths(c2.nextDate, 1, {
      anchorDayOfMonth: c2.anchorDayOfMonth,
    });
    expect(c3.anchorDayOfMonth).toBe(31);
    expect(c3.effectiveDays).toBe(30);
    expect(toCalendarDate(c3.nextDate)).toBe('2026-04-30');
  });

  it('should generate fixed-prefix plan transfer content GIFTMATCH <PLAN> GM... with Dynamic VietQR and settle webhook from transfer content even when spaces are stripped', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    // Kiểm tra đơn vị hàm sinh mã & nội dung cố định + tên gói + mã chữ-số
    const sampleOrder = generateSubscriptionOrderCode();
    expect(sampleOrder).toMatch(/^GM[2-9A-HJ-NP-Z]{8}$/);
    const sampleContent = buildSubscriptionTransferContent({
      prefix: 'GIFTMATCH',
      planName: 'Gói Plus Tháng',
      orderCode: sampleOrder,
    });
    expect(sampleContent).toBe(`GIFTMATCH PLUS THANG ${sampleOrder}`);
    expect(
      extractSubscriptionOrderCodeFromContent(
        `MBVCB.991122.${sampleContent.replace(/\s+/g, '')}.CT TU NGUYEN VAN A`,
      ),
    ).toBe(sampleOrder);

    const vietQrSpy = jest
      .spyOn(tingeeClient, 'generateVietQr')
      .mockImplementation((req) =>
        Promise.resolve({
          qrCode: `000201010212_DYNAMIC_VIETQR_${req.content}`,
          qrCodeImage: `https://uat-qr.tingee.vn/dynamic/${encodeURIComponent(req.content)}.png?amount=${req.amount}`,
          qrAccount: `VQR-${TEST_MERCHANT_QR_ACCOUNT}`,
          referenceLabelCode: sampleOrder,
          rawCode: '00',
        }),
      );
    jest.spyOn(tingeeClient, 'createPaymentLink').mockImplementation((req) =>
      Promise.resolve({
        checkoutUrl: `https://uat-checkout.tingee.vn/pay/${req.orderId}?amount=${req.amount}`,
        qrCodeUrl: null,
        providerRef: `TG-GW-${req.orderId}`,
        rawCode: '00',
      }),
    );

    // 1. Checkout gói PLUS_MONTHLY qua quét QR (BANK_TRANSFER)
    const checkoutRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);

    const orderCode = String(checkoutRes.body.orderCode);
    const transferContent = String(checkoutRes.body.transferContent);
    expect(orderCode).toMatch(/^GM[0-9A-Z]{7,10}$/);
    expect(checkoutRes.body.provider).toBe('TINGEE');
    expect(transferContent).toMatch(
      new RegExp(`^GIFTMATCH\\s+PLUS.*\\s+${orderCode}$`),
    );
    expect(checkoutRes.body.qrCode).toContain('000201010212_DYNAMIC_VIETQR_');
    expect(vietQrSpy).toHaveBeenCalledTimes(1);

    // 2. Ngân hàng gửi IPN VietQR qua Tingee KHÔNG có trường orderCode riêng, chỉ có nội dung chuyển khoản bị ngân hàng xóa hết khoảng trắng!
    const strippedBankContent = `FT26316998877 ${transferContent.replace(/\s+/g, '')} CHUYEN KHOAN`;
    const ipnRaw = JSON.stringify({
      clientId: TEST_TINGEE_CLIENT_ID,
      code: '00',
      transactionId: 'TG-VIETQR-IPN-001',
      amount: 49000,
      content: strippedBankContent,
      bank: 'VCB',
      accountNumber: TEST_MERCHANT_QR_ACCOUNT,
    });
    const signedIpn = signRawTingee(ipnRaw);

    const whRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', signedIpn.timestamp)
      .set('x-signature', signedIpn.signature)
      .send(ipnRaw)
      .expect(200);

    expect(whRes.body).toMatchObject({
      code: '00',
      status: 'PROCESSED',
      orderCode,
      subscriptionStatus: 'PAID',
      idempotentReplay: false,
    });

    const meRes = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(meRes.body).toMatchObject({
      userId: USER_7.id,
      planCode: 'PLUS_MONTHLY',
      tier: 'PLUS',
      status: 'ACTIVE',
    });
  });

  it('should auto-charge Direct Debit immediately on checkout when Tingee payment-bill succeeds and auto-charge recurring calendar-month renewals', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    jest.spyOn(ddAdapter, 'registerMandate').mockImplementation((req) =>
      Promise.resolve({
        subscriptionId: `tingee-sub-${req.requestId}`,
        confirmId: `tingee-cfm-${req.requestId}`,
        redirectUrl: `https://uat-open-api.tingee.vn/direct-debit/confirm/${req.requestId}`,
        rawCode: '00',
      }),
    );
    jest.spyOn(ddAdapter, 'getSubscriptionStatus').mockImplementation((q) =>
      Promise.resolve({
        subscriptionId: q.subscriptionId,
        status: 'ACTIVE',
        providerStatus: 'ACTIVE',
        rawCode: '00',
      }),
    );

    // 1. Khách hàng liên kết tài khoản ngân hàng Vietcombank (970436 — được Admin bật) để tự động trừ tiền hàng tháng
    const authMandate = await request(server)
      .post('/api/v1/subscriptions/direct-debit/authorize')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBin: '970436',
        phone: '0912345678',
        returnUrl: 'https://app.giftmatch.vn/billing/direct-debit/return',
        accountHolderName: 'NGUYEN VAN PHUC',
      })
      .expect(201);

    const mandateId = String(authMandate.body.mandateId);
    const providerRequestId = String(authMandate.body.providerRequestId);

    const regRaw = JSON.stringify({
      type: 'register',
      code: '00',
      requestId: providerRequestId,
      subscriptionId: `tingee-sub-${providerRequestId}`,
      tokenRef: 'synthetic-dd-encrypted-token-ref-u7',
      status: 'ACTIVE',
      bankBin: '970436',
      bankCode: 'VCB',
      maskedAccount: '****6789',
      accountHolderName: 'NGUYEN VAN PHUC',
      clientId: TEST_TINGEE_CLIENT_ID,
    });
    const signedReg = signRawTingee(regRaw);
    await request(server)
      .post('/api/v1/payments/tingee/direct-debit-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', signedReg.timestamp)
      .set('x-signature', signedReg.signature)
      .send(regRaw)
      .expect(200);

    // 2. Checkout kỳ đầu bằng DIRECT_DEBIT: Tingee payment-bill trả SUCCESS ngay lập tức -> kích hoạt gói ACTIVE ngay mà không cần thao tác thủ công!
    const initialChargeSpy = jest
      .spyOn(tingeeClient, 'chargePaymentBillSafely')
      .mockImplementation((req) =>
        Promise.resolve({
          outcome: 'ACCEPTED',
          requiresReconciliation: false,
          reconcileAttempted: false,
          transaction: {
            transactionId: `TG-DD-INIT-${req.requestId}`,
            requestId: req.requestId,
            status: 'SUCCESS',
            providerStatus: 'SUCCESS',
            amount: req.amount,
            rawCode: '00',
          },
        }),
      );

    const ddCheckout = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        paymentMethod: 'DIRECT_DEBIT',
        mandateId,
        autoRenewConsent: true,
      })
      .expect(201);

    expect(initialChargeSpy).toHaveBeenCalledTimes(1);
    expect(ddCheckout.body).toMatchObject({
      userId: USER_7.id,
      planCode: 'PLUS_MONTHLY',
      provider: 'TINGEE',
      paymentMethod: 'DIRECT_DEBIT',
      status: 'PAID',
      autoRenew: true,
    });

    const meActive = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(meActive.body.status).toBe('ACTIVE');
    const subscriptionId = Number(meActive.body.subscriptionId);
    const firstExpiresAt = new Date(String(meActive.body.period.expiresAt));

    // 3. Đặt mốc chu kỳ đầu vào ngày 31/01/2026 (09:00 UTC+7) -> hết hạn kỳ 1 là 28/02/2026 (28 ngày tháng 2)
    // Khi chạy auto-renew vào ngày 28/02/2026 -> kỳ tiếp theo tự động khôi phục ngày neo 31/03/2026 (31 ngày)!
    const jan31Start = new Date('2026-01-31T02:00:00.000Z');
    const feb28Due = new Date('2026-02-28T02:00:00.000Z');
    await dataSource.manager.query(
      `UPDATE user_subscription
          SET started_at = $2, expires_at = $3, next_billing_at = $3, renewal_metadata = $4::jsonb
        WHERE id = $1`,
      [
        subscriptionId,
        jan31Start,
        feb28Due,
        JSON.stringify({ billingAnchorDay: 31 }),
      ],
    );
    expect(firstExpiresAt.getTime()).toBeGreaterThan(0);

    const recurringSpy = jest
      .spyOn(ddAdapter, 'chargeSafely')
      .mockImplementation((req) =>
        Promise.resolve({
          outcome: 'ACCEPTED',
          requiresReconciliation: false,
          reconcileAttempted: false,
          transaction: {
            transactionId: `TG-DD-RENEW-${req.requestId}`,
            requestId: req.requestId,
            status: 'SUCCESS',
            providerStatus: 'SUCCESS',
            amount: req.amount,
            rawCode: '00',
          },
        }),
      );

    const renewRes = await request(server)
      .post('/api/v1/internal/subscriptions/renew')
      .set(REMINDER_SERVICE_HEADERS)
      .send({
        subscriptionId,
        nowIso: '2026-02-28T03:00:00.000Z',
        workerId: 'tingee-cal-month-worker-1',
      })
      .expect(200);

    expect(renewRes.body.items[0]?.outcome).toBe('RENEWED_SUCCESS');
    expect(recurringSpy).toHaveBeenCalledTimes(1);

    const meAfterFebRenew = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(
      toCalendarDate(new Date(meAfterFebRenew.body.period.expiresAt)),
    ).toBe('2026-03-31');
  });

  it('should enforce Admin supported_bank configuration when customers add bank accounts and list allowed banks via GET /api/v1/wallet/bank-accounts/supported-banks', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    // 1. API lấy danh sách ngân hàng được Admin cho phép thêm tài khoản chỉ trả về VCB (970436, enabled=true), ẩn MB (enabled=false)
    const allowedRes = await request(server)
      .get('/api/v1/wallet/bank-accounts/supported-banks')
      .set('Authorization', bearer(USER_7))
      .expect(200);

    expect(allowedRes.body.enforced).toBe(true);
    expect(allowedRes.body.total).toBe(1);
    expect(allowedRes.body.items).toHaveLength(1);
    expect(allowedRes.body.items[0]).toMatchObject({
      bankBin: '970436',
      bankCode: 'VCB',
      shortName: 'Vietcombank',
    });

    // 2. Khách hàng cố thêm ngân hàng MB (970422 — đã bị Admin tắt) -> 422 UNSUPPORTED_USER_BANK_BIN
    const disabledBankRes = await request(server)
      .post('/api/v1/wallet/bank-accounts')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBIN: '970422',
        bankName: 'MBBank',
        accountNumber: '0987654321999',
        accountName: 'NGUYEN VAN PHUC',
      })
      .expect(422);
    expect(disabledBankRes.body.errorCode).toBe('UNSUPPORTED_USER_BANK_BIN');

    // 3. Khách hàng cố thêm ngân hàng chưa hề có trong cấu hình Admin (970415 — VietinBank) -> 422 UNSUPPORTED_USER_BANK_BIN
    const unknownBankRes = await request(server)
      .post('/api/v1/wallet/bank-accounts')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBIN: '970415',
        bankName: 'VietinBank',
        accountNumber: '102000998877',
        accountName: 'NGUYEN VAN PHUC',
      })
      .expect(422);
    expect(unknownBankRes.body.errorCode).toBe('UNSUPPORTED_USER_BANK_BIN');

    // 4. Khách hàng thêm ngân hàng Vietcombank (970436 — được Admin cho phép) -> 200 thành công
    const validBankRes = await request(server)
      .post('/api/v1/wallet/bank-accounts')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBIN: '970436',
        bankName: 'VCB Tuy Chinh',
        accountNumber: '0071000998877',
        accountName: 'NGUYEN VAN PHUC',
      })
      .expect(200);
    expect(validBankRes.body.bankBIN).toBe('970436');
    expect(validBankRes.body.maskedAccount).toBe('****8877');
    expect(JSON.stringify(validBankRes.body)).not.toContain('0071000998877');
  });

  it('should automatically execute Tingee Direct Link bank transfer on withdrawal approve, hold uncertain timeout without duplicate retry, and settle via PAYOUT_RECONCILIATION inquiry and payout-webhook', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    await dataSource.manager.query(
      `UPDATE coin_conversion_rule
          SET withdrawable_policy_enabled = $1, allowed_withdrawable_sources = $2`,
      [true, JSON.stringify(['VIDEO_VIEW_REWARD', 'REFERRAL_REWARD_REFERRER'])],
    );

    const refSample = generatePayoutReferenceCode();
    expect(refSample).toMatch(/^WD[2-9A-HJ-NP-Z]{8}$/);
    const contentSample = buildPayoutTransferContent({
      prefix: 'GIFTMATCH',
      referenceCode: refSample,
    });
    expect(contentSample).toBe(`GIFTMATCH RUTCOIN ${refSample}`);
    expect(
      extractPayoutReferenceFromContent(contentSample.replace(/\s+/g, '')),
    ).toBe(refSample);

    // Helper tạo yêu cầu rút 100 Coin hợp lệ cho 1 user
    const createPendingWithdrawalForUser = async (user: {
      id: number;
      role: { id: number };
      sessionId: number;
    }): Promise<string> => {
      const bankRes = await request(server)
        .post('/api/v1/wallet/bank-accounts')
        .set('Authorization', bearer(user))
        .send({
          bankBIN: '970436',
          bankName: 'Vietcombank',
          accountNumber: `00710008800${user.id}`,
          accountName: `KHACH HANG ${user.id}`,
        })
        .expect(200);
      const quoteRes = await request(server)
        .post('/api/v1/wallet/conversion/quote')
        .set('Authorization', bearer(user))
        .send({ coinAmount: 100 })
        .expect(200);
      const wdRes = await request(server)
        .post('/api/v1/wallet/withdrawals')
        .set('Authorization', bearer(user))
        .send({
          quoteId: String(quoteRes.body.quoteId),
          bankAccountId: String(bankRes.body.id),
        })
        .expect(200);
      return String(wdRes.body.id);
    };

    // --- Kịch bản A (USER_7): Admin bấm approve -> Tingee Direct Link chuyển tiền thành công tức thì -> PAID tự động ---
    const wdSuccessId = await createPendingWithdrawalForUser(USER_7);
    const transferSpy = jest
      .spyOn(tingeeClient, 'transferSafely')
      .mockImplementationOnce((req) => {
        expect(req.content).toMatch(/^GIFTMATCH RUTCOIN WD[2-9A-HJ-NP-Z]{8}$/);
        return Promise.resolve({
          outcome: 'ACCEPTED',
          requiresReconciliation: false,
          reconcileAttempted: false,
          transfer: {
            requestId: req.requestId,
            transactionId: 'TG-DL-SUCCESS-001',
            status: 'SUCCEEDED',
            providerStatus: 'SUCCESS',
            amount: req.amount,
            rawCode: '00',
          },
        });
      });

    const approvePaidRes = await request(server)
      .post(`/api/v1/admin/withdrawals/${wdSuccessId}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        reason: 'Duyệt chi hộ tự động qua Tingee Direct Link',
        expectedVersion: 1,
      })
      .expect(200);

    expect(transferSpy).toHaveBeenCalledTimes(1);
    expect(approvePaidRes.body.status).toBe('PAID');
    expect(approvePaidRes.body.bankTransferReference).toBe('TG-DL-SUCCESS-001');
    expect(JSON.stringify(approvePaidRes.body)).not.toContain(
      TEST_PAYOUT_SOURCE_ACCOUNT,
    );

    const u7WalletAfterPaid = await request(server)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(u7WalletAfterPaid.body).toMatchObject({
      coinBalance: 400,
      availableCoin: 400,
      lockedCoin: 0,
    });

    // --- Kịch bản B (USER_11): Timeout/Uncertain khi gọi create-transfer -> giữ PROCESSING_PAYOUT (KHÔNG gọi chuyển tiền lần 2), sau đó PAYOUT_RECONCILIATION inquiry tất toán PAID ---
    const wdUncertainId = await createPendingWithdrawalForUser(USER_11);
    transferSpy.mockImplementationOnce((req) =>
      Promise.resolve({
        outcome: 'UNKNOWN',
        requiresReconciliation: true,
        reconcileAttempted: true,
        transfer: {
          requestId: req.requestId,
          transactionId: null,
          status: 'UNKNOWN',
          providerStatus: 'TIMEOUT',
          amount: req.amount,
          rawCode: '99',
        },
      }),
    );

    const approveHeldRes = await request(server)
      .post(`/api/v1/admin/withdrawals/${wdUncertainId}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        reason: 'Duyệt chi hộ gặp mạng chập chờn',
        expectedVersion: 1,
      })
      .expect(200);
    expect(approveHeldRes.body.status).toBe('PROCESSING_PAYOUT');
    expect(transferSpy).toHaveBeenCalledTimes(2);

    const inquirySpy = jest
      .spyOn(tingeeClient, 'directLinkTransactionInquiry')
      .mockImplementationOnce((req) =>
        Promise.resolve({
          requestId: req.originalRequestId,
          transactionId: 'TG-DL-INQUIRED-002',
          status: 'SUCCEEDED',
          providerStatus: 'SUCCESS',
          amount: 100000,
          rawCode: '00',
        }),
      );

    const payoutJobRes = await request(server)
      .post('/api/v1/admin/billing/jobs/run')
      .set('Authorization', bearer(ADMIN_1))
      .send({ jobName: 'PAYOUT_RECONCILIATION' })
      .expect(200);

    expect(payoutJobRes.body.executionStatus).toBe('COMPLETED');
    expect(payoutJobRes.body.summary.settledPaidCount).toBe(1);
    expect(inquirySpy).toHaveBeenCalledTimes(1);
    // Tuyệt đối không gọi thêm transferSafely lần nào nữa cho đơn đang PROCESSING_PAYOUT
    expect(transferSpy).toHaveBeenCalledTimes(2);

    const u11Check = await request(server)
      .get(`/api/v1/wallet/withdrawals/${wdUncertainId}`)
      .set('Authorization', bearer(USER_11))
      .expect(200);
    expect(u11Check.body.status).toBe('PAID');

    // --- Kịch bản C (USER_12): Trạng thái PROCESSING từ Tingee -> nhận Signed Payout Webhook hoàn tất PAID + idempotent khi gọi lặp ---
    const wdWebhookId = await createPendingWithdrawalForUser(USER_12);
    let capturedContent = '';
    transferSpy.mockImplementationOnce((req) => {
      capturedContent = req.content;
      return Promise.resolve({
        outcome: 'ACCEPTED',
        requiresReconciliation: true,
        reconcileAttempted: false,
        transfer: {
          requestId: req.requestId,
          transactionId: 'TG-DL-PROC-003',
          status: 'PROCESSING',
          providerStatus: 'PROCESSING',
          amount: req.amount,
          rawCode: '00',
        },
      });
    });

    const approveProcRes = await request(server)
      .post(`/api/v1/admin/withdrawals/${wdWebhookId}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Duyệt chi hộ chờ callback', expectedVersion: 1 })
      .expect(200);
    expect(approveProcRes.body.status).toBe('PROCESSING_PAYOUT');

    const payoutWhRaw = JSON.stringify({
      clientId: TEST_TINGEE_CLIENT_ID,
      code: '00',
      status: 'SUCCESS',
      transactionId: 'TG-DL-PROC-003',
      amount: 100000,
      content: capturedContent.replace(/\s+/g, ''), // Kể cả ngân hàng xóa dấu cách
    });
    const signedPayoutWh = signRawTingee(payoutWhRaw);

    const payoutWhRes1 = await request(server)
      .post('/api/v1/payments/tingee/payout-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', signedPayoutWh.timestamp)
      .set('x-signature', signedPayoutWh.signature)
      .send(payoutWhRaw)
      .expect(200);
    expect(payoutWhRes1.body).toMatchObject({
      code: '00',
      status: 'PROCESSED',
      withdrawalId: wdWebhookId,
      withdrawalStatus: 'PAID',
      idempotentReplay: false,
    });

    // Replay cùng payout webhook -> idempotentReplay: true, không trừ Coin lần 2
    const payoutWhRes2 = await request(server)
      .post('/api/v1/payments/tingee/payout-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', signedPayoutWh.timestamp)
      .set('x-signature', signedPayoutWh.signature)
      .send(payoutWhRaw)
      .expect(200);
    expect(payoutWhRes2.body.idempotentReplay).toBe(true);
  });

  it('should reject legacy SEPAY/PAYOS providers and Apikey webhooks fail-closed across checkout and webhook endpoints', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    for (const legacyProvider of ['SEPAY', 'PAYOS']) {
      const badCheckout = await request(server)
        .post('/api/v1/subscriptions/checkout')
        .set('Authorization', bearer(USER_7))
        .send({
          planCode: 'PLUS_MONTHLY',
          provider: legacyProvider,
        })
        .expect(400);
      expect(badCheckout.body.errorCode).toMatch(/^[A-Z0-9_]+$/);
    }

    const legacyApikeyWebhook = await request(server)
      .post('/api/v1/payments/webhook')
      .set('Authorization', 'Apikey legacy-sepay-key')
      .send({
        orderCode: 'GM12345678',
        amountPaid: 49000,
      })
      .expect(401);
    expect(legacyApikeyWebhook.body.errorCode).toBe(
      'WEBHOOK_SIGNATURE_MISSING',
    );
  });

  it('should succeed BANK_TRANSFER checkout with real Tingee VietQR even when payment-gateway create-link is disabled and reconcile via transaction paging', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    jest.spyOn(tingeeClient, 'generateVietQr').mockImplementation((req) =>
      Promise.resolve({
        qrCode: `000201010212_LIVE_VIETQR_${req.content}`,
        qrCodeImage:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        qrAccount: null,
        referenceLabelCode: null,
        rawCode: '00',
      }),
    );
    jest
      .spyOn(tingeeClient, 'createPaymentLink')
      .mockRejectedValue(
        new Error('Vui lòng cấu hình cổng thanh toán để sử dụng dịch vụ'),
      );

    const checkoutRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_11))
      .send({
        planCode: 'PLUS_MONTHLY',
        paymentMethod: 'BANK_TRANSFER',
        returnUrl: 'http://localhost:3000/thanh-toan?planCode=PLUS_MONTHLY',
      })
      .expect(201);

    const orderId = String(checkoutRes.body.orderId);
    const orderCode = String(checkoutRes.body.orderCode);
    const transferContent = String(checkoutRes.body.transferContent);
    expect(checkoutRes.body.qrCodeImage).toMatch(/^data:image\/png;base64,/);
    expect(checkoutRes.body.qrCodeUrl).toBe(checkoutRes.body.qrCodeImage);
    expect(checkoutRes.body.qrAccount).toBe(TEST_MERCHANT_QR_ACCOUNT);
    expect(checkoutRes.body.bankName).toBe('VCB');
    expect(checkoutRes.body.checkoutUrl).toBeNull();

    // Đối soát qua /v1/transaction/get-paging (khi chạy local không có webhook)
    jest.spyOn(tingeeClient, 'getTransactionPaging').mockResolvedValueOnce({
      totalCount: 1,
      items: [
        {
          transactionId: `TG-VQR-PAGING-${orderCode}`,
          code: `FT-${orderCode}`,
          amount: 49000,
          type: 'credit',
          content: transferContent.replace(/\s+/g, ''),
          currency: 'VND',
          accountNumber: TEST_MERCHANT_QR_ACCOUNT,
          vaAccountNumber: null,
          bankBin: '970436',
          transactionDate: '20261119150000',
        },
      ],
      rawCode: '00',
    });

    const detailRes = await request(server)
      .get(`/api/v1/subscriptions/checkout/${orderId}`)
      .query({ reconcile: 'true' })
      .set('Authorization', bearer(USER_11))
      .expect(200);

    expect(detailRes.body.status).toBe('PAID');
    expect(detailRes.body.isVerifiedPaid).toBe(true);
    expect(detailRes.body.qrAccount).toBe(TEST_MERCHANT_QR_ACCOUNT);
    expect(detailRes.body.bankName).toBe('VCB');
  });

  it('should send UUID requestId and HTTPS returnUrl to Tingee direct-debit/register and activate from nested payload register webhook', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    let capturedRegisterReq: Record<string, unknown> | null = null;
    jest.spyOn(ddAdapter, 'registerMandate').mockImplementation((req) => {
      capturedRegisterReq = { ...req };
      return Promise.resolve({
        subscriptionId: null,
        confirmId: null,
        redirectUrl: `https://direct-debit.tingee.vn/direct-debit?requestId=${req.requestId}&bankName=VCB`,
        rawCode: '00',
      });
    });
    jest.spyOn(ddAdapter, 'getSubscriptionStatus').mockImplementation((q) =>
      Promise.resolve({
        subscriptionId: q.subscriptionId,
        status: 'ACTIVE',
        providerStatus: 'active',
        rawCode: '00',
      }),
    );

    const authRes = await request(server)
      .post('/api/v1/subscriptions/direct-debit/authorize')
      .set('Authorization', bearer(USER_12))
      .send({
        bankBin: '970436',
        phone: '0912345678',
        accountHolderName: 'NGUYEN VAN TEST',
        returnUrl: 'http://localhost:3000/thanh-toan?planCode=PRO_MONTHLY',
      })
      .expect(201);

    const providerRequestId = String(authRes.body.providerRequestId);
    expect(providerRequestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(authRes.body.authorizationUrl).toContain(
      'https://direct-debit.tingee.vn/direct-debit?requestId=',
    );
    expect(capturedRegisterReq).toMatchObject({
      requestId: providerRequestId,
      bankBin: '970436',
      phone: '0912345678',
      accountName: 'NGUYEN VAN TEST',
      returnUrl: 'https://app.giftmatch.vn/thanh-toan?planCode=PRO_MONTHLY',
    });

    // Mô phỏng webhook thật từ Tingee có cấu trúc { type: "register", partnerCode: "one-pay", payload: { ... } }
    const nestedWebhookRaw = JSON.stringify({
      type: 'register',
      partnerCode: 'one-pay',
      payload: {
        requestId: providerRequestId,
        clientId: TEST_TINGEE_CLIENT_ID,
        subscriptionId: '550760e0-1cc2-44b9-85ba-eb318e228b4f',
        tokenRef: 'TKN-NESTED-REAL-001',
        bankBin: '970436',
        accountNumber: '0071000123456',
        customer: {
          name: 'NGUYEN VAN TEST',
          phone: '0912345678',
        },
        status: 'success',
      },
    });
    const signedNested = signRawTingee(nestedWebhookRaw);
    await request(server)
      .post('/api/v1/payments/tingee/direct-debit-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', signedNested.timestamp)
      .set('x-signature', signedNested.signature)
      .send(nestedWebhookRaw)
      .expect(200);

    const statusRes = await request(server)
      .get('/api/v1/subscriptions/direct-debit/status')
      .set('Authorization', bearer(USER_12))
      .expect(200);

    expect(statusRes.body).toMatchObject({
      hasMandate: true,
      status: 'ACTIVE',
      bankBin: '970436',
      maskedAccount: '****3456',
    });
  });
});
