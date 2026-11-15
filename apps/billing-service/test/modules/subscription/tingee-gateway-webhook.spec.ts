import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import { BillingConfigValidationError } from '../../../src/common/utils/env.util';
import { buildSecurityConfig } from '../../../src/config/security.config';
import {
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  SimPaymentTransactionRow,
  SimPlanRow,
  SimUserSubscriptionRow,
  USER_7,
} from '../../billing-test-app';
import {
  computeTingeeSignature,
  formatTingeeRequestTimestamp,
} from '../../../src/modules/tingee/tingee-signer';
import {
  TINGEE_CLIENT,
  TingeeClient,
} from '../../../src/modules/tingee/tingee.client';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { SubscriptionRepository } from '../../../src/modules/subscription/subscription.repository';
import { SubscriptionService } from '../../../src/modules/subscription/subscription.service';

const USER_2 = { id: 2, role: { id: 2 }, sessionId: 32 };

const TEST_TINGEE_CLIENT_ID = 'tingee-test-merchant-client-01';
const TEST_TINGEE_SECRET = 'tingee-test-only-webhook-secret-key-0123456789';

function signRawTingeeWebhook(
  rawBody: string,
  secretToken: string = TEST_TINGEE_SECRET,
  date: Date = new Date(),
): { timestamp: string; signature: string } {
  const timestamp = formatTingeeRequestTimestamp(date);
  const signature = computeTingeeSignature(secretToken, timestamp, rawBody);
  return { timestamp, signature };
}

describe('Signed Tingee Gateway Webhook, Inbox & Reconciliation (M09 Prompt 14)', () => {
  jest.setTimeout(120000);

  let app: INestApplication;
  let dataSource: DataSource;
  let subscriptionService: SubscriptionService;
  let subscriptionRepo: SubscriptionRepository;
  let tingeeClient: TingeeClient;
  let svc1Available = true;
  let svc1Calls: Array<{ url: string; method?: string; body?: unknown }> = [];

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
    svc1Available = !(options?.svc1Down ?? false);
    svc1Calls = [];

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
        TINGEE_ENVIRONMENT: 'uat',
        TINGEE_BASE_URL: 'https://uat-open-api.tingee.vn',
        TINGEE_CLIENT_ID: TEST_TINGEE_CLIENT_ID,
        TINGEE_SECRET_TOKEN: TEST_TINGEE_SECRET,
        TINGEE_WEBHOOK_SECRET_TOKEN: TEST_TINGEE_SECRET,
        ...(options?.env ?? {}),
      },
    });

    app = testApp.app;
    subscriptionService = app.get(SubscriptionService);
    subscriptionRepo = app.get(SubscriptionRepository);
    tingeeClient = app.get<TingeeClient>(TINGEE_CLIENT);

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
        if (!svc1Available) {
          return Promise.reject(new Error('SVC-1 user-service unavailable'));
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
      }
      return Promise.reject(
        new Error(`Unexpected HTTP call to ${reqOpts.serviceName}`),
      );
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

  it('should reject invalid/replayed signature (verify rawBody HMAC-SHA512 in constant time, reject expired/malformed timestamp, reject Bearer JWT, and isolate legacy mock to local/test only)', async () => {
    const server = app.getHttpServer();

    // Tạo đơn checkout PENDING hợp lệ cho User 7
    const checkoutRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);
    const orderCode = checkoutRes.body.orderCode as string;

    const validPayload = {
      clientId: TEST_TINGEE_CLIENT_ID,
      orderCode,
      providerTxId: 'TG-SIG-TEST-001',
      amountPaid: 49000,
      currency: 'VND',
      paymentStatus: 'SUCCESS',
      code: '00',
    };
    const rawJson = JSON.stringify(validPayload);

    // 1. Thiếu chữ ký -> 401 WEBHOOK_SIGNATURE_MISSING
    const noSigRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .send(rawJson)
      .expect(401);
    expect(noSigRes.body.errorCode).toBe('WEBHOOK_SIGNATURE_MISSING');

    // 2. Sai chữ ký (ký bằng secret giả mạo) -> 401 WEBHOOK_SIGNATURE_INVALID
    const wrongSecretSig = signRawTingeeWebhook(
      rawJson,
      'wrong-attacker-secret-token-9999999999',
    );
    const badSigRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', wrongSecretSig.timestamp)
      .set('x-signature', wrongSecretSig.signature)
      .send(rawJson)
      .expect(401);
    expect(badSigRes.body.errorCode).toBe('WEBHOOK_SIGNATURE_INVALID');

    // 3. Ký trên rawBody A nhưng gửi rawBody B đã bị sửa trên đường truyền -> 401 WEBHOOK_SIGNATURE_INVALID
    const validSigForOriginal = signRawTingeeWebhook(rawJson);
    const tamperedRawBody = JSON.stringify({
      ...validPayload,
      amountPaid: 1000,
    });
    const tamperedRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', validSigForOriginal.timestamp)
      .set('x-signature', validSigForOriginal.signature)
      .send(tamperedRawBody)
      .expect(401);
    expect(tamperedRes.body.errorCode).toBe('WEBHOOK_SIGNATURE_INVALID');

    // 4. Replay chữ ký với timestamp đã quá hạn (> 5 phút trước) -> 401 WEBHOOK_EXPIRED
    const expiredDate = new Date(Date.now() - 10 * 60 * 1000);
    const expiredSig = signRawTingeeWebhook(
      rawJson,
      TEST_TINGEE_SECRET,
      expiredDate,
    );
    const replayExpiredRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', expiredSig.timestamp)
      .set('x-signature', expiredSig.signature)
      .send(rawJson)
      .expect(401);
    expect(replayExpiredRes.body.errorCode).toBe('WEBHOOK_EXPIRED');

    // 5. Timestamp sai định dạng (không phải yyyyMMddHHmmssSSS) -> 401 WEBHOOK_TIMESTAMP_INVALID
    const badTsRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', '2026-11-09T10:00:00Z')
      .set('x-signature', validSigForOriginal.signature)
      .send(rawJson)
      .expect(401);
    expect(badTsRes.body.errorCode).toBe('WEBHOOK_TIMESTAMP_INVALID');

    // 6. Gửi kèm Authorization: Bearer JWT trên endpoint webhook -> 401 WEBHOOK_JWT_FORBIDDEN
    const jwtOnWebhookRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('Authorization', bearer(USER_7))
      .set('x-request-timestamp', validSigForOriginal.timestamp)
      .set('x-signature', validSigForOriginal.signature)
      .send(rawJson)
      .expect(401);
    expect(jwtOnWebhookRes.body.errorCode).toBe('WEBHOOK_JWT_FORBIDDEN');

    // 7. Sai clientId/merchantId -> 400 WEBHOOK_MERCHANT_MISMATCH
    const wrongMerchantBody = JSON.stringify({
      ...validPayload,
      clientId: 'other-merchant-id',
    });
    const wrongMerchantSig = signRawTingeeWebhook(wrongMerchantBody);
    const wrongMerchantRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', wrongMerchantSig.timestamp)
      .set('x-signature', wrongMerchantSig.signature)
      .send(wrongMerchantBody)
      .expect(400);
    expect(wrongMerchantRes.body.errorCode).toBe('WEBHOOK_MERCHANT_MISMATCH');

    // 8. Sai currency (USD thay vì VND) -> 400 WEBHOOK_CURRENCY_MISMATCH
    const wrongCurrencyBody = JSON.stringify({
      ...validPayload,
      currency: 'USD',
    });
    const wrongCurrencySig = signRawTingeeWebhook(wrongCurrencyBody);
    const wrongCurrencyRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', wrongCurrencySig.timestamp)
      .set('x-signature', wrongCurrencySig.signature)
      .send(wrongCurrencyBody)
      .expect(400);
    expect(wrongCurrencyRes.body.errorCode).toBe('WEBHOOK_CURRENCY_MISMATCH');

    // 9. Xác minh chữ ký trên rawBody có khoảng trắng/xuống dòng đặc biệt (chứng minh dùng rawBody thật, không dùng JSON.stringify lại)
    const prettyRawBody = `{\n  "paymentStatus" : "SUCCESS",\n  "code": "00",\n  "orderCode" : "${orderCode}",\n  "providerTxId": "TG-SIG-PRETTY-001",\n  "amountPaid" : 49000,\n  "currency": "VND",\n  "clientId": "${TEST_TINGEE_CLIENT_ID}"\n}`;
    const prettySig = signRawTingeeWebhook(prettyRawBody);
    const okRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', prettySig.timestamp)
      .set('x-signature', prettySig.signature)
      .send(prettyRawBody)
      .expect(200);
    expect(okRes.body).toMatchObject({
      code: '00',
      status: 'PROCESSED',
      orderCode,
      providerTxId: 'TG-SIG-PRETTY-001',
      subscriptionStatus: 'PAID',
      idempotentReplay: false,
    });

    // 10. Kiểm tra cô lập Legacy Mock: Production cấm bật BILLING_ALLOW_LEGACY_MOCK_WEBHOOK
    expect(() =>
      buildSecurityConfig({
        NODE_ENV: 'production',
        AUTH_JWT_SECRET: 'prod-only-strong-jwt-secret-0123456789abcdef',
        BILLING_ALLOW_LEGACY_MOCK_WEBHOOK: 'true',
      }),
    ).toThrow(BillingConfigValidationError);
  });

  it('should reject mismatched amount (reject underpaid or overpaid webhook callbacks, keep order PENDING, and record reconciliation conflict)', async () => {
    const server = app.getHttpServer();

    const checkoutRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);
    const orderCode = checkoutRes.body.orderCode as string;

    // 1. Gửi webhook có chữ ký hợp lệ nhưng amountPaid = 10000 (đơn 49000) -> 400 WEBHOOK_AMOUNT_MISMATCH
    const underpaidBody = JSON.stringify({
      clientId: TEST_TINGEE_CLIENT_ID,
      orderCode,
      providerTxId: 'TG-UNDERPAID-001',
      amountPaid: 10000,
      currency: 'VND',
      paymentStatus: 'SUCCESS',
      code: '00',
    });
    const underpaidSig = signRawTingeeWebhook(underpaidBody);

    const mismatchRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', underpaidSig.timestamp)
      .set('x-signature', underpaidSig.signature)
      .send(underpaidBody)
      .expect(400);

    expect(mismatchRes.body.errorCode).toBe('WEBHOOK_AMOUNT_MISMATCH');

    // 2. Gửi webhook dư tiền (amountPaid = 99000) -> 400 WEBHOOK_AMOUNT_MISMATCH
    const overpaidBody = JSON.stringify({
      clientId: TEST_TINGEE_CLIENT_ID,
      orderCode,
      providerTxId: 'TG-OVERPAID-001',
      amountPaid: 99000,
      currency: 'VND',
      paymentStatus: 'SUCCESS',
      code: '00',
    });
    const overpaidSig = signRawTingeeWebhook(overpaidBody);

    const overpaidRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', overpaidSig.timestamp)
      .set('x-signature', overpaidSig.signature)
      .send(overpaidBody)
      .expect(400);

    expect(overpaidRes.body.errorCode).toBe('WEBHOOK_AMOUNT_MISMATCH');

    // 3. Kiểm tra DB: đơn vẫn PENDING, KHÔNG có subscription nào được kích hoạt, và conflict đã được lưu để đối soát
    const txAfter = await subscriptionRepo.findPaymentByOrderCode(
      dataSource.manager,
      orderCode,
    );
    expect(txAfter?.status).toBe('PENDING');
    const conflicts = (
      txAfter?.payment_data as { reconciliationConflicts?: unknown[] }
    )?.reconciliationConflicts;
    expect(Array.isArray(conflicts)).toBe(true);
    expect(conflicts).toHaveLength(2);

    const subs = await subscriptionRepo.findUserSubscriptions(
      dataSource.manager,
      7,
    );
    expect(subs).toHaveLength(0);
    expect(svc1Calls).toHaveLength(0);
  });

  it('should handle duplicate/late webhook (process SUCCESS once, write Inbox & Outbox once, reject cross-order providerTxId reuse, and never downgrade entitlement on late EXPIRED/CANCELLED/FAILED callbacks)', async () => {
    const server = app.getHttpServer();

    const checkoutRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);
    const orderCode = checkoutRes.body.orderCode as string;

    const successPayload = {
      eventId: 'EVT-TG-SUCCESS-7001',
      clientId: TEST_TINGEE_CLIENT_ID,
      orderCode,
      providerTxId: 'TG-TX-UNIQUE-7001',
      amountPaid: 49000,
      currency: 'VND',
      paymentStatus: 'SUCCESS',
      code: '00',
    };
    const rawSuccess = JSON.stringify(successPayload);
    const sig1 = signRawTingeeWebhook(rawSuccess);

    // 1. Lần đầu nhận SUCCESS -> HTTP 200 code='00', kích hoạt gói 1 lần, ghi Inbox & Outbox
    const firstRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', sig1.timestamp)
      .set('x-signature', sig1.signature)
      .send(rawSuccess)
      .expect(200);

    expect(firstRes.body).toMatchObject({
      code: '00',
      status: 'PROCESSED',
      orderCode,
      providerTxId: 'TG-TX-UNIQUE-7001',
      subscriptionStatus: 'PAID',
      idempotentReplay: false,
      reconciliationRequired: false,
      outboxEventId: expect.any(String),
    });

    // 2. Gửi trùng lại cùng webhook SUCCESS -> HTTP 200 code='02' (ALREADY_PROCESSED_IDEMPOTENT), không nhân đôi subscription/outbox
    const sig2 = signRawTingeeWebhook(rawSuccess);
    const duplicateRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', sig2.timestamp)
      .set('x-signature', sig2.signature)
      .send(rawSuccess)
      .expect(200);

    expect(duplicateRes.body).toMatchObject({
      code: '02',
      status: 'ALREADY_PROCESSED_IDEMPOTENT',
      orderCode,
      providerTxId: 'TG-TX-UNIQUE-7001',
      subscriptionStatus: 'PAID',
      idempotentReplay: true,
    });

    const subsAfterDup = await subscriptionRepo.findUserSubscriptions(
      dataSource.manager,
      7,
    );
    expect(subsAfterDup).toHaveLength(1);
    expect(svc1Calls).toHaveLength(1);

    const outboxAfterDup = await subscriptionRepo.findOutboxEvents(
      dataSource.manager,
    );
    expect(outboxAfterDup).toHaveLength(1);
    expect(outboxAfterDup[0].dedupe_key).toBe(`svc1-tier-sync:${orderCode}`);
    expect(outboxAfterDup[0].status).toBe('PUBLISHED');

    // 3. Callback EXPIRED và CANCELLED đến trễ sau khi đơn đã SUCCESS -> KHÔNG thu hồi quyền, lưu conflict để reconcile
    for (const lateStatus of ['EXPIRED', 'CANCELLED', 'FAILED'] as const) {
      const lateBody = JSON.stringify({
        eventId: `EVT-TG-LATE-${lateStatus}-7001`,
        clientId: TEST_TINGEE_CLIENT_ID,
        orderCode,
        providerTxId: 'TG-TX-UNIQUE-7001',
        amountPaid: 49000,
        currency: 'VND',
        paymentStatus: lateStatus,
      });
      const lateSig = signRawTingeeWebhook(lateBody);

      const lateRes = await request(server)
        .post('/api/v1/payments/tingee/gateway-webhook')
        .set('Content-Type', 'application/json')
        .set('x-request-timestamp', lateSig.timestamp)
        .set('x-signature', lateSig.signature)
        .send(lateBody)
        .expect(200);

      expect(lateRes.body).toMatchObject({
        code: '02',
        status: 'IGNORED_LATE_CALLBACK',
        orderCode,
        subscriptionStatus: 'PAID',
        idempotentReplay: true,
        reconciliationRequired: true,
      });
    }

    // Kiểm tra quyền của User 7 trên GET /subscriptions/me vẫn ACTIVE, không bị hạ về FREE/EXPIRED
    const meRes = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(meRes.body).toMatchObject({
      userId: 7,
      planCode: 'PLUS_MONTHLY',
      tier: 'PLUS',
      status: 'ACTIVE',
      isDefaultFree: false,
    });

    // Kiểm tra trạng thái mâu thuẫn đã được ghi vào payment_data.reconciliationConflicts và inbox_message
    const txAfterLate = await subscriptionRepo.findPaymentByOrderCode(
      dataSource.manager,
      orderCode,
    );
    expect(txAfterLate?.status).toBe('PAID');
    const recordedConflicts = (
      txAfterLate?.payment_data as {
        reconciliationConflicts?: Array<{ incomingStatus: string }>;
      }
    )?.reconciliationConflicts;
    expect(recordedConflicts?.map((c) => c.incomingStatus)).toEqual([
      'EXPIRED',
      'CANCELLED',
      'FAILED',
    ]);

    const allInbox = await subscriptionRepo.findAllInboxMessages(
      dataSource.manager,
    );
    expect(allInbox.length).toBeGreaterThanOrEqual(4);

    // 4. Tạo đơn thứ 2 (của User 2) và cố dùng lại providerTxId 'TG-TX-UNIQUE-7001' -> 409 DUPLICATE_PROVIDER_TX_ID
    const user2Checkout = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_2))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);
    const user2OrderCode = user2Checkout.body.orderCode as string;

    const reusedTxBody = JSON.stringify({
      eventId: 'EVT-REUSED-TXID-999',
      clientId: TEST_TINGEE_CLIENT_ID,
      orderCode: user2OrderCode,
      providerTxId: 'TG-TX-UNIQUE-7001',
      amountPaid: 49000,
      currency: 'VND',
      paymentStatus: 'SUCCESS',
      code: '00',
    });
    const reusedSig = signRawTingeeWebhook(reusedTxBody);

    const conflictRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', reusedSig.timestamp)
      .set('x-signature', reusedSig.signature)
      .send(reusedTxBody)
      .expect(409);
    expect(conflictRes.body.errorCode).toBe('DUPLICATE_PROVIDER_TX_ID');
  });

  it('should reconcile lost event (reconcile lost webhook by querying Tingee provider status directly, never trust returnUrl, and persist PAID_PENDING_SYNC with safe retry when SVC-1 fails)', async () => {
    const server = app.getHttpServer();

    // Mock TingeeClient.createPaymentLink để tạo link qua adapter TINGEE
    jest.spyOn(tingeeClient, 'createPaymentLink').mockResolvedValue({
      checkoutUrl: 'https://uat-pay.tingee.vn/checkout/GM-TINGEE-1',
      qrCodeUrl: 'https://uat-pay.tingee.vn/qr/GM-TINGEE-1.png',
      providerRef: 'GM-TINGEE-1',
      rawCode: '00',
    });

    // Bước 1: User 7 tạo đơn thanh toán với provider TINGEE
    const checkoutRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
        returnUrl: 'https://app.giftmatch.vn/billing/result',
      })
      .expect(201);
    const orderCode = checkoutRes.body.orderCode as string;

    // Bước 2: Giả lập mất webhook; provider Tingee đang báo PENDING nhưng FE redirect kèm query giả mạo ?status=SUCCESS&paid=true
    const getTxSpy = jest
      .spyOn(tingeeClient, 'getTransactionStatus')
      .mockResolvedValueOnce({
        requestId: orderCode,
        transactionId: null,
        status: 'PENDING',
        providerStatus: 'PENDING',
        amount: 49000,
        rawCode: '00',
      });

    const spoofRedirectRes = await request(server)
      .get(
        `/api/v1/subscriptions/checkout/${orderCode}?returnUrl=${encodeURIComponent('https://app.giftmatch.vn/billing/result')}&status=SUCCESS&paid=true`,
      )
      .set('Authorization', bearer(USER_7))
      .expect(200);

    expect(spoofRedirectRes.body.status).toBe('PENDING');
    expect(spoofRedirectRes.body.isVerifiedPaid).toBe(false);
    expect(spoofRedirectRes.body.subscriptionActivated).toBe(false);

    // Bước 3: Provider Tingee đã thu tiền thành công (SUCCESS), nhưng SVC-1 tạm thời bị lỗi khi đối soát
    svc1Available = false;
    getTxSpy.mockResolvedValueOnce({
      requestId: orderCode,
      transactionId: 'TG-LOST-WEBHOOK-TX-888',
      status: 'SUCCESS',
      providerStatus: 'SUCCESS',
      amount: 49000,
      rawCode: '00',
    });

    const reconciledWhileSvc1Down =
      await subscriptionService.reconcileOrderWithProvider(orderCode);

    // Tiền đã nhận và gói đã kích hoạt với trạng thái PAID_PENDING_SYNC (KHÔNG bị rollback)
    expect(reconciledWhileSvc1Down.status).toBe('PAID_PENDING_SYNC');
    expect(reconciledWhileSvc1Down.isVerifiedPaid).toBe(true);
    expect(reconciledWhileSvc1Down.subscriptionActivated).toBe(true);
    expect(reconciledWhileSvc1Down.amountPaid).toBe(49000);
    expect(reconciledWhileSvc1Down.reconciliation).toEqual({
      checked: true,
      providerStatus: 'SUCCESS',
      verified: true,
    });

    // Outbox event đang ở trạng thái FAILED chờ retry
    const outboxBeforeRetry = await subscriptionRepo.findOutboxEvents(
      dataSource.manager,
    );
    expect(outboxBeforeRetry).toHaveLength(1);
    expect(outboxBeforeRetry[0].status).toBe('FAILED');

    // Bước 4: SVC-1 phục hồi -> chạy retryPendingTierSyncs() chuyển đơn sang PAID và outbox sang PUBLISHED
    svc1Available = true;
    const retryResult = await subscriptionService.retryPendingTierSyncs(7);
    expect(retryResult).toEqual({
      retriedCount: 1,
      syncedCount: 1,
      stillPendingCount: 0,
    });

    const orderAfterRetry = await request(server)
      .get(`/api/v1/subscriptions/checkout/${orderCode}`)
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(orderAfterRetry.body.status).toBe('PAID');

    const meAfterRetry = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(meAfterRetry.body.status).toBe('ACTIVE');
    expect(meAfterRetry.body.syncStatus).toBe('SYNCED');

    const outboxAfterRetry = await subscriptionRepo.findOutboxEvents(
      dataSource.manager,
    );
    expect(outboxAfterRetry[0].status).toBe('PUBLISHED');

    // Bước 5: Nếu webhook bị thất lạc trước đó bất ngờ đến muộn sau khi đã reconcile -> trả 200 code='02' idempotent
    const delayedWebhookBody = JSON.stringify({
      eventId: 'EVT-DELAYED-888',
      clientId: TEST_TINGEE_CLIENT_ID,
      orderCode,
      providerTxId: 'TG-LOST-WEBHOOK-TX-888',
      amountPaid: 49000,
      currency: 'VND',
      paymentStatus: 'SUCCESS',
      code: '00',
    });
    const delayedSig = signRawTingeeWebhook(delayedWebhookBody);
    const delayedRes = await request(server)
      .post('/api/v1/payments/tingee/gateway-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', delayedSig.timestamp)
      .set('x-signature', delayedSig.signature)
      .send(delayedWebhookBody)
      .expect(200);

    expect(delayedRes.body).toMatchObject({
      code: '02',
      status: 'ALREADY_PROCESSED_IDEMPOTENT',
      orderCode,
      providerTxId: 'TG-LOST-WEBHOOK-TX-888',
      subscriptionStatus: 'PAID',
      idempotentReplay: true,
    });
  });
});
