import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BillingHealthController } from '../src/billing-health.controller';
import { BillingAuthModule } from '../src/common/auth/billing-auth.module';
import { AdminReportingModule } from '../src/modules/admin-reporting/admin-billing-reporting.module';
import { IntegrationModule } from '../src/modules/integration/integration.module';
import { JobsModule } from '../src/modules/jobs/jobs.module';
import { PAYOS_CLIENT, PayosClient } from '../src/modules/payos/payos.client';
import { BillingPaymentProviderAdapter } from '../src/modules/subscription/payment-provider.adapter';
import { SubscriptionModule } from '../src/modules/subscription/subscription.module';
import { WalletModule } from '../src/modules/wallet/wallet.module';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  MATCHING_SERVICE_HEADERS,
  signPayosPaymentWebhookRequest,
  signPayosPayoutWebhookRequest,
  SimSupportedBankRow,
  TEST_PAYOS_API_KEY,
  TEST_PAYOS_CHECKSUM_KEY,
  TEST_PAYOS_CLIENT_ID,
  TEST_PAYOS_PAYOUT_API_KEY,
  TEST_PAYOS_PAYOUT_CHECKSUM_KEY,
  TEST_PAYOS_PAYOUT_CLIENT_ID,
  USER_7,
  USER_SERVICE_HEADERS,
} from './billing-test-app';

jest.setTimeout(180000);

const TEST_VOUCHER_KEY =
  'billing-test-only-voucher-aes-256-gcm-passphrase-2026!!';

const USER_8 = { id: 8, role: { id: 2 }, sessionId: 8 };
const USER_9 = { id: 9, role: { id: 2 }, sessionId: 9 };

function buildCertifiedBanks(): SimSupportedBankRow[] {
  const verifiedAt = new Date('2026-11-01T00:00:00.000Z');
  return [
    {
      id: 1,
      bank_bin: '970436',
      bank_code: 'VCB',
      bank_name: 'Ngân hàng TMCP Ngoại thương Việt Nam',
      short_name: 'Vietcombank',
      logo_url: 'https://cdn.giftmatch.vn/banks/vcb.png',
      provider: 'VIETQR',
      provider_supported: true,
      verified_at: verifiedAt,
      source: 'VIETQR_BANK_DIRECTORY',
      enabled: true,
      display_order: 1,
      version: 1,
      audit_metadata: {},
      verified_by: 'vietqr-directory',
      created_by: 'billing-test-admin',
      updated_by: 'billing-test-admin',
      created_at: verifiedAt,
      updated_at: verifiedAt,
    },
    {
      id: 2,
      bank_bin: '01201001',
      bank_code: 'ZPB_ZERO',
      bank_name: 'Ngân hàng Zero Leading BIN',
      short_name: 'ZeroBank',
      logo_url: 'https://cdn.giftmatch.vn/banks/zero.png',
      provider: 'VIETQR',
      provider_supported: true,
      verified_at: verifiedAt,
      source: 'VIETQR_BANK_DIRECTORY',
      enabled: true,
      display_order: 2,
      version: 1,
      audit_metadata: {},
      verified_by: 'vietqr-directory',
      created_by: 'billing-test-admin',
      updated_by: 'billing-test-admin',
      created_at: verifiedAt,
      updated_at: verifiedAt,
    },
    {
      id: 3,
      bank_bin: '970407',
      bank_code: 'TCB',
      bank_name: 'Ngân hàng TMCP Kỹ thương Việt Nam',
      short_name: 'Techcombank',
      logo_url: 'https://cdn.giftmatch.vn/banks/tcb.png',
      provider: 'VIETQR',
      provider_supported: true,
      verified_at: verifiedAt,
      source: 'VIETQR_BANK_DIRECTORY',
      enabled: true,
      display_order: 3,
      version: 1,
      audit_metadata: {},
      verified_by: 'vietqr-directory',
      created_by: 'billing-test-admin',
      updated_by: 'billing-test-admin',
      created_at: verifiedAt,
      updated_at: verifiedAt,
    },
  ];
}

function collectTypeScriptFiles(dir: string): string[] {
  const entries = readdirSync(dir);
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      files.push(...collectTypeScriptFiles(full));
    } else if (entry.endsWith('.ts')) {
      files.push(full);
    }
  }
  return files;
}

describe('[UNIT / IN-MEMORY HTTP E2E] Billing Full Flow (D2/D3/D4/D5 + Admin/Ops Addenda)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let paymentAdapter: BillingPaymentProviderAdapter;
  let svc1Available = true;
  let svc1SyncCalls: Array<{ url: string; method?: string; body?: unknown }> =
    [];

  async function bootApp(enableSwagger = false): Promise<void> {
    if (app) {
      await app.close();
    }
    const testApp = await createBillingTestApp({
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
      enableSwagger,
      env: {
        FRONTEND_DOMAIN: 'https://app.giftmatch.vn',
        BILLING_RETURN_URL_ALLOWED_HOSTS: 'app.giftmatch.vn,localhost:3000',
        BILLING_VOUCHER_ENCRYPTION_KEY: TEST_VOUCHER_KEY,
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
        PAYOS_CLIENT_ID: TEST_PAYOS_CLIENT_ID,
        PAYOS_API_KEY: TEST_PAYOS_API_KEY,
        PAYOS_CHECKSUM_KEY: TEST_PAYOS_CHECKSUM_KEY,
        PAYOS_PAYOUT_ENABLED: 'true',
        PAYOS_PAYOUT_CLIENT_ID: TEST_PAYOS_PAYOUT_CLIENT_ID,
        PAYOS_PAYOUT_API_KEY: TEST_PAYOS_PAYOUT_API_KEY,
        PAYOS_PAYOUT_CHECKSUM_KEY: TEST_PAYOS_PAYOUT_CHECKSUM_KEY,
        PAYOS_PAYOUT_AUTO_ON_APPROVE: 'true',
      },
    });

    app = testApp.app;
    paymentAdapter = app.get(BillingPaymentProviderAdapter);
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
        checkoutUrl: `https://pay.payos.vn/web/payos-link-${req.orderCode}?amount=${req.amount}`,
        qrCode: `000201010212${req.orderCode}`,
      }),
    );
    jest.spyOn(payosClient, 'createPayout').mockImplementation((req) =>
      Promise.resolve({
        id: `payos-payout-${req.referenceId}`,
        referenceId: req.referenceId,
        approvalState: 'COMPLETED',
        status: 'COMPLETED',
        transactions: [
          {
            id: `payos-tx-${req.referenceId}`,
            referenceId: req.referenceId,
            amount: req.amount,
            description: req.description,
            toBin: req.toBin,
            toAccountNumber: req.toAccountNumber,
            reference: `PAYOS-FT-${req.referenceId}`,
            state: 'SUCCEEDED',
          },
        ],
      }),
    );

    jest.spyOn(testApp.http, 'request').mockImplementation((opts) => {
      if (opts.serviceName === 'user-service') {
        svc1SyncCalls.push({
          url: opts.url,
          method: opts.method,
          body: opts.body,
        });
        if (!svc1Available) {
          return Promise.reject(new Error('SVC-1 unavailable'));
        }
        return Promise.resolve({
          data: { synced: true, sent: true },
          telemetry: {
            serviceName: 'user-service',
            attempts: 1,
            durationMs: 2,
            circuitState: 'CLOSED',
          },
        });
      }
      return Promise.resolve({
        data: { ok: true },
        telemetry: {
          serviceName: opts.serviceName,
          attempts: 1,
          durationMs: 1,
          circuitState: 'CLOSED',
        },
      });
    });
  }

  beforeEach(async () => {
    svc1Available = true;
    svc1SyncCalls = [];
    process.env.BILLING_TRIAL_ENABLED = 'true';
    process.env.BILLING_TRIAL_DURATION_DAYS = '7';
    process.env.BILLING_TRIAL_PLAN_CODE = 'PLUS_MONTHLY';
    process.env.BILLING_VOUCHER_ENCRYPTION_KEY = TEST_VOUCHER_KEY;
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_VOUCHER_KEY;
    delete process.env.BILLING_PAID_LUCKY_SPIN_ENABLED;
    delete process.env.BILLING_VIDEO_REWARD_REPEAT_ALLOWED;
    delete process.env.BILLING_SVC4_NOTIFICATION_CONTRACT_ENABLED;

    dataSource = createInMemoryWalletDataSource(
      [
        {
          user_id: USER_7.id,
          coin_balance: 400,
          available_coin: 400,
          locked_coin: 0,
          current_streak: 2,
          last_checkin_date: null,
        },
        {
          user_id: USER_8.id,
          coin_balance: 300,
          available_coin: 300,
          locked_coin: 0,
          current_streak: 0,
          last_checkin_date: null,
        },
        {
          user_id: USER_9.id,
          coin_balance: 200,
          available_coin: 200,
          locked_coin: 0,
          current_streak: 0,
          last_checkin_date: null,
        },
      ],
      [
        {
          id: '1001',
          user_id: USER_7.id,
          amount: 300,
          balance_after: 300,
          reason_code: 'REFERRAL_REWARD_REFERRER',
          ref_type: 'REFERRAL_REWARD',
          ref_id: 'seed-ref-u7',
          idempotency_key: 'seed-ledger-u7-1',
          description: 'Thưởng giới thiệu hợp lệ ban đầu',
          created_at: new Date('2026-11-01T08:00:00.000Z'),
        },
        {
          id: '1002',
          user_id: USER_7.id,
          amount: 100,
          balance_after: 400,
          reason_code: 'VIDEO_VIEW_REWARD',
          ref_type: 'VIDEO_VIEW_REWARD',
          ref_id: 'seed-vid-u7',
          idempotency_key: 'seed-ledger-u7-2',
          description: 'Thưởng xem video ban đầu',
          created_at: new Date('2026-11-01T09:00:00.000Z'),
        },
      ],
      [],
      DEFAULT_SIM_PLANS,
      [],
      [],
      buildCertifiedBanks(),
      [],
    );

    await bootApp(false);
  });

  afterEach(async () => {
    paymentAdapter?.clearMockOrderVerifications();
    delete process.env.BILLING_TRIAL_ENABLED;
    delete process.env.BILLING_TRIAL_DURATION_DAYS;
    delete process.env.BILLING_TRIAL_PLAN_CODE;
    delete process.env.BILLING_VOUCHER_ENCRYPTION_KEY;
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY;
    delete process.env.BILLING_PAID_LUCKY_SPIN_ENABLED;
    delete process.env.BILLING_VIDEO_REWARD_REPEAT_ALLOWED;
    delete process.env.BILLING_SVC4_NOTIFICATION_CONTRACT_ENABLED;
    jest.restoreAllMocks();
    if (app) {
      await app.close();
    }
  });

  it('should expose GET /health outside /api/v1, serve Swagger /docs and /docs/json with >=4 REST routes and Vietnamese summaries, and enforce GitGuardian-safe test fixtures', async () => {
    await bootApp(true);
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    // 1. GET /health nằm ngoài prefix /api/v1
    const healthRes = await request(server).get('/health').expect(200);
    expect(healthRes.body).toMatchObject({
      status: 'ok',
      service: 'billing-service (SVC-5)',
      owner: 'Phúc',
      database: 'billing_db',
      checks: {
        database: {
          status: 'up',
          name: 'billing_db',
        },
      },
    });
    await request(server).get('/api/v1/health').expect(404);

    // 2. Swagger UI (/docs) và OpenAPI JSON (/docs/json)
    const swaggerUiRes = await request(server).get('/docs').redirects(1);
    expect(swaggerUiRes.status).toBe(200);
    expect(swaggerUiRes.text).toContain('id="swagger-ui"');
    expect(swaggerUiRes.text).toContain('OpenAPI Docs');

    const openApiRes = await request(server).get('/docs/json').expect(200);
    const paths = openApiRes.body.paths as Record<
      string,
      Record<string, { summary?: string; tags?: string[] }>
    >;
    const operations = Object.entries(paths).flatMap(([routePath, item]) =>
      Object.entries(item)
        .filter(([m]) => ['get', 'post', 'put', 'patch', 'delete'].includes(m))
        .map(([method, op]) => ({ routePath, method, op })),
    );

    // Tối thiểu >= 4 REST endpoints; thực tế Billing có > 100 operations
    expect(operations.length).toBeGreaterThanOrEqual(100);
    for (const { routePath, op } of operations) {
      expect(op.tags && op.tags.length > 0).toBe(true);
      expect(typeof op.summary).toBe('string');
      if (routePath !== '/health') {
        expect(op.summary).toMatch(/^M(09|10)/);
      }
    }

    // 3. Quét tĩnh toàn bộ apps/billing-service/test/**/*.ts chống GitGuardian false-positive / hardcoded JWT
    const testDir = join(__dirname);
    const testFiles = collectTypeScriptFiles(testDir);
    expect(testFiles.length).toBeGreaterThanOrEqual(4);

    const hardcodedJwtHeaderPrefix = ['Bearer ', 'eyJ', 'hbGci'].join('');
    const liveStripeLikePrefix = ['sk', 'live', ''].join('_');
    const privateKeyMarker = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
    for (const file of testFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content.includes(hardcodedJwtHeaderPrefix)).toBe(false);
      expect(content.includes(liveStripeLikePrefix)).toBe(false);
      expect(content.includes(privateKeyMarker)).toBe(false);
    }
  });

  it('should enforce DTO validation, uppercase 4xx errorCode contract, JWT USER/ADMIN/SERVICE boundaries, spoofed identity rejection, and provider SIGNED webhook guards', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    // 1. DTO validation & business 4xx uppercase errorCode across 400 / 401 / 403 / 404 / 409 / 422
    const unauthWallet = await request(server)
      .get('/api/v1/wallet')
      .expect(401);
    expect(unauthWallet.body.errorCode).toMatch(/^[A-Z0-9_]+$/);
    expect(unauthWallet.body.errorCode).toBe('MISSING_JWT');

    const spoofedHeader = await request(server)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_7))
      .set('x-user-id', '2')
      .expect(403);
    expect(spoofedHeader.body.errorCode).toBe('SPOOFED_IDENTITY_HEADER');

    const spoofedRoleAdmin = await request(server)
      .get('/api/v1/admin/billing/dashboard')
      .set('Authorization', bearer(USER_7))
      .set('x-user-role', 'ADMIN')
      .expect(403);
    expect(spoofedRoleAdmin.body.errorCode).toBe('FORBIDDEN_ROLE');

    const invalidPlan400 = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({ planCode: 'NON_EXISTENT_PLAN', provider: 'PAYOS' })
      .expect(400);
    expect(invalidPlan400.body.errorCode).toBe('INVALID_SUBSCRIPTION_PLAN');

    const notFoundReceipt404 = await request(server)
      .get('/api/v1/payments/00000000-0000-4000-8000-000000009999/receipt')
      .set('Authorization', bearer(USER_7))
      .expect(404);
    expect(notFoundReceipt404.body.errorCode).toMatch(/^[A-Z0-9_]+$/);

    const selfReferral422 = await request(server)
      .get(`/api/v1/referrals/me?userId=${USER_7.id}`)
      .set('Authorization', bearer(USER_7))
      .expect(200);
    const refCode = String(selfReferral422.body.referralCode);

    const applySelfRes = await request(server)
      .post('/api/v1/referrals/apply')
      .set('Authorization', bearer(USER_7))
      .send({ userId: USER_7.id, referralCode: refCode })
      .expect(422);
    expect(applySelfRes.body.errorCode).toBe('SELF_REFERRAL_FORBIDDEN');

    // 2. SERVICE boundary: từ chối cả ADMIN JWT và sai tên service
    const adminCallsServiceEndpoint = await request(server)
      .post('/api/v1/wallet/deduct')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        userId: USER_7.id,
        amount: 10,
        reasonCode: 'MATCHING_DEDUCT',
        refId: 'sess-sec-1',
        idempotencyKey: 'idem-sec-1',
      })
      .expect(401);
    expect(adminCallsServiceEndpoint.body.errorCode).toBe(
      'MISSING_SERVICE_CREDENTIALS',
    );

    const wrongServiceEndpoint = await request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        userId: USER_7.id,
        recipientId: 55,
        idempotencyKey: 'idem-wrong-svc-55',
      })
      .expect(403);
    expect(wrongServiceEndpoint.body.errorCode).toBe('SERVICE_NOT_ALLOWED');

    // 3. DTO validation trên endpoint nội bộ SERVICE (số tiền <= 0 bị chặn 400)
    await request(server)
      .post('/api/v1/wallet/deduct')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        userId: USER_7.id,
        amount: -10,
        reasonCode: 'MATCHING_DEDUCT',
        refId: 'sess-neg',
        idempotencyKey: 'idem-neg',
      })
      .expect(400);

    // 4. Provider SIGNED webhook guards (payOS HMAC-SHA256 cho Payment & Payout)
    const missingSigWebhook = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .send({ code: '00', data: { orderCode: 123 } })
      .expect(401);
    expect(missingSigWebhook.body.errorCode).toBe('WEBHOOK_SIGNATURE_MISSING');

    const signedJwtProbe = signPayosPaymentWebhookRequest({
      orderCode: 123,
      amount: 3000,
      description: 'VQRIO123',
      code: '00',
      desc: 'success',
    });
    const jwtOnWebhook = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(signedJwtProbe.headers)
      .set('Authorization', bearer(USER_7))
      .send(signedJwtProbe.rawBody)
      .expect(401);
    expect(jwtOnWebhook.body.errorCode).toBe('WEBHOOK_JWT_FORBIDDEN');

    const badPayosRes = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set('Content-Type', 'application/json')
      .send({
        ...signedJwtProbe.body,
        signature: '0'.repeat(64),
      })
      .expect(401);
    expect(badPayosRes.body.errorCode).toBe('WEBHOOK_SIGNATURE_INVALID');

    const signedPayoutProbe = signPayosPayoutWebhookRequest({
      id: 'payout-sec-probe-1',
      referenceId: 'wd_sec_probe_1',
      status: 'COMPLETED',
    });
    const badPayoutSigRes = await request(server)
      .post('/api/v1/payments/payos/payout-webhook')
      .set('Content-Type', 'application/json')
      .send({
        ...signedPayoutProbe.body,
        signature: 'f'.repeat(64),
      })
      .expect(401);
    expect(badPayoutSigRes.body.errorCode).toBe('WEBHOOK_SIGNATURE_INVALID');
  });

  it('should complete payOS BANK_TRANSFER create-link -> signed webhook -> ACTIVE -> SVC-1 sync lifecycle and safely handle replay, lost, late, and invalid signature callbacks', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    // Bước 1: Tạo đơn BANK_TRANSFER qua payOS (PLUS_MONTHLY = 49,000 VND)
    const checkoutRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'e2e-bt-checkout-u7-1')
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);

    const orderCode = String(checkoutRes.body.orderCode);
    const payosOrderCode = Number(checkoutRes.body.payosOrderCode);
    expect(checkoutRes.body).toMatchObject({
      userId: USER_7.id,
      planCode: 'PLUS_MONTHLY',
      originalAmount: 49000,
      vatRate: 0.1,
      vatAmount: 4900,
      amount: 53900,
      status: 'PENDING',
      paymentMethod: 'BANK_TRANSFER',
      autoRenew: false,
    });
    expect(payosOrderCode).toBeGreaterThan(0);
    expect(String(checkoutRes.body.checkoutUrl)).toContain('amount=53900');

    // Bước 2: Chữ ký sai -> từ chối 401, đơn vẫn PENDING
    const signedValidWebhook = signPayosPaymentWebhookRequest({
      orderCode: payosOrderCode,
      amount: 53900,
      description: `GIFTMATCH PLUS ${orderCode}`,
      accountNumber: '0000123456789',
      reference: 'PAYOS-E2E-BT-001',
      transactionDateTime: '2026-11-27 10:30:00',
      currency: 'VND',
      paymentLinkId: `payos-link-${payosOrderCode}`,
      code: '00',
      desc: 'success',
    });

    const invalidSigRes = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set('Content-Type', 'application/json')
      .send({
        ...signedValidWebhook.body,
        signature: 'a'.repeat(64),
      })
      .expect(401);
    expect(invalidSigRes.body.errorCode).toBe('WEBHOOK_SIGNATURE_INVALID');

    // Bước 3: Signed payOS webhook hợp lệ -> kích hoạt gói ACTIVE + đồng bộ sang SVC-1
    const paidWebhookRes = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(signedValidWebhook.headers)
      .send(signedValidWebhook.rawBody)
      .expect(200);
    expect(paidWebhookRes.body.code).toBe('00');

    const meRes = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(meRes.body).toMatchObject({
      userId: USER_7.id,
      planCode: 'PLUS_MONTHLY',
      tier: 'PLUS',
      status: 'ACTIVE',
      autoRenew: false,
    });
    const firstExpiresAt = String(meRes.body.period.expiresAt);
    expect(svc1SyncCalls.length).toBeGreaterThanOrEqual(1);
    expect(svc1SyncCalls[0]).toMatchObject({
      method: 'PATCH',
      body: { tier: 'PLUS', maxRecipientsQuota: 50 },
    });

    // Kiểm tra payment history + receipt + status của chính chủ
    const historyRes = await request(server)
      .get('/api/v1/payments/history')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(historyRes.body.items.length).toBeGreaterThanOrEqual(1);
    const paymentRef = String(
      historyRes.body.items[0]?.paymentId ??
        historyRes.body.items[0]?.orderCode ??
        orderCode,
    );

    const receiptRes = await request(server)
      .get(`/api/v1/payments/${paymentRef}/receipt`)
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(receiptRes.body.isLegalElectronicInvoice).toBe(false);

    const payStatusRes = await request(server)
      .get(`/api/v1/payments/${paymentRef}/status`)
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(payStatusRes.body.status).toBe('PAID');

    // Bước 4: Replay cùng payOS webhook -> idempotent 200, không cộng dồn thêm hạn gói
    const replayRes = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(signedValidWebhook.headers)
      .send(signedValidWebhook.rawBody)
      .expect(200);
    expect(replayRes.body.idempotentReplay).toBe(true);

    const meAfterReplay = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(meAfterReplay.body.period.expiresAt).toBe(firstExpiresAt);

    // Bước 5: Kịch bản Lost Webhook trên USER_8 -> khôi phục bằng job PAYMENT_RECONCILIATION
    const lostCheckout = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_8))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);
    const lostOrderCode = String(lostCheckout.body.orderCode);

    paymentAdapter.setMockOrderVerification(lostOrderCode, {
      provider: 'PAYOS',
      orderCode: lostOrderCode,
      status: 'SUCCESS',
      verified: true,
      providerTxId: 'PAYOS-LOST-RECOVERED-88',
      amountPaid: 53900,
      paidAt: new Date().toISOString(),
    });

    const reconJobRes = await request(server)
      .post('/api/v1/admin/billing/jobs/run')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        jobName: 'PAYMENT_RECONCILIATION',
        minAgeSeconds: 0,
      })
      .expect(200);
    expect(reconJobRes.body.summary.activatedPaidCount).toBe(1);

    const u8Me = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_8))
      .expect(200);
    expect(u8Me.body.status).toBe('ACTIVE');

    // Bước 6: Kịch bản Late Webhook trên USER_9 (đơn hết hạn EXPIRED trước rồi mới nhận webhook tiền về thật)
    const lateCheckout = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_9))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);
    const lateOrderCode = String(lateCheckout.body.orderCode);
    const latePayosOrderCode = Number(lateCheckout.body.payosOrderCode);

    paymentAdapter.setMockOrderVerification(lateOrderCode, {
      provider: 'PAYOS',
      orderCode: lateOrderCode,
      status: 'PENDING',
      verified: true,
      providerTxId: null,
      amountPaid: null,
      paidAt: null,
    });

    await request(server)
      .post('/api/v1/admin/billing/jobs/run')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        jobName: 'STUCK_PENDING',
        nowIso: new Date(Date.now() + 45 * 60 * 1000).toISOString(),
      })
      .expect(200);

    const checkExpired = await request(server)
      .get(`/api/v1/subscriptions/checkout/${lateOrderCode}?reconcile=false`)
      .set('Authorization', bearer(USER_9))
      .expect(200);
    expect(checkExpired.body.status).toBe('EXPIRED');

    // Khi payOS gửi late webhook hợp lệ sau khi đơn đã EXPIRED: xử lý an toàn (200 kích hoạt hoặc 409 rõ ràng, không 500)
    const signedLatePayos = signPayosPaymentWebhookRequest({
      orderCode: latePayosOrderCode,
      amount: 53900,
      description: `GIFTMATCH PLUS ${lateOrderCode}`,
      accountNumber: '0000123456789',
      reference: 'PAYOS-LATE-99001',
      transactionDateTime: '2026-11-27 11:00:00',
      currency: 'VND',
      paymentLinkId: `payos-link-${latePayosOrderCode}`,
      code: '00',
      desc: 'success',
    });
    const latePayosRes = await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(signedLatePayos.headers)
      .send(signedLatePayos.rawBody);
    expect([200, 409]).toContain(latePayosRes.status);
  });

  it('should complete manual QR renewal with 3-day email reminder, cancel preserving entitlement, expiry auto-downgrade to FREE, trial activation, and reject removed direct-debit checkout', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    // 1. Tra cứu danh mục ngân hàng thống nhất & gói thành viên
    const adminBanksRes = await request(server)
      .get('/api/v1/admin/banks')
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    expect(adminBanksRes.body.items.length).toBeGreaterThanOrEqual(2);
    expect(
      adminBanksRes.body.items.some(
        (b: { bankBin: string }) => b.bankBin === '01201001',
      ),
    ).toBe(true);

    await request(server)
      .get('/api/v1/admin/subscription-plans')
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);

    // 2. Xác nhận luồng Direct Debit & Tingee cũ đã bị loại bỏ khỏi checkout
    await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'DIRECT_DEBIT',
      })
      .expect(400);

    // 3. User 7 mua gói PLUS_MONTHLY qua payOS QR -> webhook kích hoạt ACTIVE (autoRenew = false)
    const initCheckout = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);
    const initOrderCode = String(initCheckout.body.orderCode);
    const initPayosOrderCode = Number(initCheckout.body.payosOrderCode);
    expect(initCheckout.body.autoRenew).toBe(false);

    const signedInit = signPayosPaymentWebhookRequest({
      orderCode: initPayosOrderCode,
      amount: 53900,
      description: `GIFTMATCH PLUS ${initOrderCode}`,
      accountNumber: '0000123456789',
      reference: 'PAYOS-LIFECYCLE-INIT-01',
      transactionDateTime: '2026-11-27 10:00:00',
      currency: 'VND',
      paymentLinkId: `payos-link-${initPayosOrderCode}`,
      code: '00',
      desc: 'success',
    });
    await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(signedInit.headers)
      .send(signedInit.rawBody)
      .expect(200);

    const meInitial = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(meInitial.body).toMatchObject({
      tier: 'PLUS',
      status: 'ACTIVE',
      autoRenew: false,
      renewalMode: 'MANUAL_QR_EMAIL_REMINDER',
    });
    const firstExpiresAtMs = new Date(
      String(meInitial.body.period.expiresAt),
    ).getTime();

    // 4. Trước ngày hết hạn 2 ngày (trong cửa sổ 3 ngày) -> gửi email nhắc gia hạn đúng 1 lần
    const reminderNowIso = new Date(
      firstExpiresAtMs - 2 * 24 * 3600 * 1000,
    ).toISOString();
    const remRes1 = await request(server)
      .post('/api/v1/internal/subscriptions/renewal-reminders')
      .set(USER_SERVICE_HEADERS)
      .send({ reminderDaysBefore: 3, nowIso: reminderNowIso, limit: 50 })
      .expect(200);
    expect(remRes1.body.sentCount).toBe(1);

    const remRes2 = await request(server)
      .post('/api/v1/internal/subscriptions/renewal-reminders')
      .set(USER_SERVICE_HEADERS)
      .send({ reminderDaysBefore: 3, nowIso: reminderNowIso, limit: 50 })
      .expect(200);
    expect(remRes2.body.sentCount).toBe(0);
    expect(remRes2.body.skippedCount).toBeGreaterThanOrEqual(1);

    // 5. Khi gói chưa hết hạn -> không cho phép gia hạn (409 PLAN_ALREADY_ACTIVE) và canRenew = false
    expect(meInitial.body.canRenew).toBe(false);
    const earlyRenewRes = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
        isRenewal: true,
      })
      .expect(409);
    expect(earlyRenewRes.body.errorCode).toBe('PLAN_ALREADY_ACTIVE');

    // 6. Hủy gói cuối kỳ (POST /cancel) -> giữ quyền lợi tới hết hạn
    const cancelRes = await request(server)
      .post('/api/v1/subscriptions/cancel')
      .set('Authorization', bearer(USER_7))
      .send({ reason: 'E2E kiểm chứng hủy gói giữ quyền lợi cuối kỳ' })
      .expect(200);
    expect(cancelRes.body.autoRenew).toBe(false);

    // 7. Quá hạn mà không gia hạn thêm -> tự động hạ cấp về gói FREE, đồng bộ SVC-1 và bật canRenew = true
    svc1SyncCalls.length = 0;
    const expireNowIso = new Date(
      firstExpiresAtMs + 24 * 3600 * 1000,
    ).toISOString();
    const expireRes = await request(server)
      .post('/api/v1/internal/subscriptions/expire-downgrade')
      .set(USER_SERVICE_HEADERS)
      .send({ nowIso: expireNowIso, limit: 50 })
      .expect(200);
    expect(expireRes.body.downgradedCount).toBe(1);
    expect(svc1SyncCalls).toContainEqual(
      expect.objectContaining({
        method: 'PATCH',
        body: { tier: 'FREE', maxRecipientsQuota: 3 },
      }),
    );

    const meExpired = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(meExpired.body).toMatchObject({
      status: 'EXPIRED',
      tier: 'FREE',
      canRenew: true,
      lastExpiredPlanCode: 'PLUS_MONTHLY',
    });

    // 8. Sau khi gói đã hết hạn -> người dùng chủ động quét QR gia hạn (isRenewal: true) thành công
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
    const renewOrderCode = String(renewCheckout.body.orderCode);
    const renewPayosOrderCode = Number(renewCheckout.body.payosOrderCode);

    const signedRenew = signPayosPaymentWebhookRequest({
      orderCode: renewPayosOrderCode,
      amount: 53900,
      description: `GIFTMATCH RENEW ${renewOrderCode}`,
      accountNumber: '0000123456789',
      reference: 'PAYOS-LIFECYCLE-RENEW-02',
      transactionDateTime: '2026-11-27 12:00:00',
      currency: 'VND',
      paymentLinkId: `payos-link-${renewPayosOrderCode}`,
      code: '00',
      desc: 'success',
    });
    await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(signedRenew.headers)
      .send(signedRenew.rawBody)
      .expect(200);

    const meRenewed = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(meRenewed.body).toMatchObject({
      tier: 'PLUS',
      status: 'ACTIVE',
      canRenew: false,
    });

    // 9. Kiểm tra kích hoạt Trial trên tài khoản mới USER_9
    const trialRes = await request(server)
      .post('/api/v1/subscriptions/trial')
      .set('Authorization', bearer(USER_9))
      .send({ planCode: 'PLUS_MONTHLY' })
      .expect(201);
    expect(trialRes.body.status).toBe('ACTIVE');
  });

  it('should complete full Gift Coin D3/D4/D5 & Admin addendum flows: streak, deduct/refund, recipient, spin free/paid, product views, video repeat & daily cap, referral duplicate, conversion quote, withdrawal reserve->approve->start->paid & auto-reject, voucher oversell, and admin reporting', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    // 1. Check-in Streak + duplicate trong ngày
    const checkinStatusBefore = await request(server)
      .get('/api/v1/wallet/checkin/status')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(checkinStatusBefore.body.todayCheckedIn).toBe(false);

    const checkinRes = await request(server)
      .post('/api/v1/wallet/checkin')
      .set('Authorization', bearer(USER_7))
      .send({})
      .expect(200);
    expect(checkinRes.body.coinsEarned).toBeGreaterThan(0);

    const dupCheckinRes = await request(server)
      .post('/api/v1/wallet/checkin')
      .set('Authorization', bearer(USER_7))
      .send({})
      .expect(409);
    expect(dupCheckinRes.body.errorCode).toBe('ALREADY_CHECKED_IN_TODAY');

    // 2. SVC-1 Recipient Completed (+50 Coin) & SVC-3 Deduct (-10) -> Refund (+10)
    const recRes = await request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: USER_7.id,
        recipientId: 701,
        idempotencyKey: 'e2e-rec-701',
      })
      .expect(200);
    expect(recRes.body.status).toBe('REWARDED_50_COINS');

    const deductRes = await request(server)
      .post('/api/v1/wallet/deduct')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        userId: USER_7.id,
        amount: 10,
        reasonCode: 'MATCHING_DEDUCT',
        refId: 'e2e-match-701',
        idempotencyKey: 'e2e-saga-deduct-701',
      })
      .expect(200);
    expect(deductRes.body.idempotentReplay).toBe(false);

    const refundRes = await request(server)
      .post('/api/v1/wallet/refund')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        userId: USER_7.id,
        amount: 10,
        refId: 'e2e-match-701',
        idempotencyKey: 'e2e-saga-refund-701',
      })
      .expect(200);
    expect(refundRes.body.compensated).toBe(true);

    // 3. Lucky Spin: FREE spin -> hết hạn mức FREE -> bật PAID spin -> trừ Coin nguyên tử
    await request(server).get('/api/v1/wallet/lucky-spin/config').expect(200);
    await request(server).get('/api/v1/wallet/lucky-spin/rewards').expect(200);

    const freeSpin = await request(server)
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_7))
      .send({ userId: USER_7.id, mode: 'FREE' })
      .expect(200);
    expect(freeSpin.body.mode).toBe('FREE');

    const overFreeSpin = await request(server)
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_7))
      .send({ userId: USER_7.id, mode: 'FREE' })
      .expect(403);
    expect(overFreeSpin.body.errorCode).toBe('DAILY_FREE_SPIN_QUOTA_EXCEEDED');

    // Nghiêm cấm quay bằng xu kể cả khi cố tình bật cờ môi trường / DB
    process.env.BILLING_PAID_LUCKY_SPIN_ENABLED = 'true';
    await dataSource.manager.query(
      'UPDATE lucky_spin_config SET paid_spin_enabled = $1',
      [true],
    );

    const paidSpin = await request(server)
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'e2e-paid-spin-u7-1')
      .send({ userId: USER_7.id, mode: 'PAID' })
      .expect(403);
    expect(paidSpin.body.errorCode).toBe('PAID_SPIN_POLICY_NOT_ENABLED');

    await request(server)
      .get(`/api/v1/wallet/lucky-spin/history?userId=${USER_7.id}`)
      .set('Authorization', bearer(USER_7))
      .expect(200);

    await request(server)
      .get('/api/v1/admin/lucky-spin/statistics')
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);

    // 4. Product Views: 5 lượt lũy tiến mỗi ngày (30s..70s, +10..+50 xu) -> lượt 6 bị chặn 403 DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED
    const productViewTurns = [
      { productId: 301, minSeconds: 30, coin: 10 },
      { productId: 301, minSeconds: 40, coin: 20 },
      { productId: 302, minSeconds: 50, coin: 30 },
      { productId: 303, minSeconds: 60, coin: 40 },
      { productId: 303, minSeconds: 70, coin: 50 },
    ];
    for (let idx = 0; idx < productViewTurns.length; idx += 1) {
      const turn = productViewTurns[idx];
      const pvStart = await request(server)
        .post('/api/v1/wallet/product-views/start')
        .set('Authorization', bearer(USER_8))
        .send({ userId: USER_8.id, productId: turn.productId })
        .expect(200);
      expect(pvStart.body).toMatchObject({
        minDurationSeconds: turn.minSeconds,
        rewardCoin: turn.coin,
        dailyRewardCap: 5,
      });
      const pvSessionId = String(pvStart.body.sessionId);

      if (idx === 0) {
        const tooFast = await request(server)
          .post(`/api/v1/wallet/product-views/${pvSessionId}/complete`)
          .set('Authorization', bearer(USER_8))
          .send({ userId: USER_8.id })
          .expect(422);
        expect(tooFast.body.errorCode).toBe('VIEW_DURATION_TOO_SHORT');
      }

      await dataSource.manager.query(
        'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
        [new Date(Date.now() - (turn.minSeconds + 5) * 1000), pvSessionId],
      );

      const pvComplete = await request(server)
        .post(`/api/v1/wallet/product-views/${pvSessionId}/complete`)
        .set('Authorization', bearer(USER_8))
        .send({ userId: USER_8.id })
        .expect(200);
      expect(pvComplete.body.rewardCoin).toBe(turn.coin);
    }

    // Đã đạt trần 5 lượt lướt nhận xu/ngày -> lượt thứ 6 bị chặn 403 DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED
    const dupProdStart = await request(server)
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_8))
      .send({ userId: USER_8.id, productId: 304 })
      .expect(200);
    await dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
      [new Date(Date.now() - 80 * 1000), String(dupProdStart.body.sessionId)],
    );
    const overCapProd = await request(server)
      .post(
        `/api/v1/wallet/product-views/${String(dupProdStart.body.sessionId)}/complete`,
      )
      .set('Authorization', bearer(USER_8))
      .send({ userId: USER_8.id })
      .expect(403);
    expect(overCapProd.body.errorCode).toBe(
      'DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED',
    );

    // 5. Reward Videos: xem hợp lệ -> chặn repeat cùng video -> đạt trần ngày (daily cap)
    await request(server)
      .put('/api/v1/admin/video-reward-settings')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        enabled: true,
        coinPerView: 25,
        minWatchSeconds: 15,
        maxCoinPerDay: 50,
        maxViewsPerDay: 2,
        repeatRewardAllowed: false,
      })
      .expect(200);

    const videoIds: string[] = [];
    for (let idx = 1; idx <= 3; idx += 1) {
      const vidRes = await request(server)
        .post('/api/v1/admin/reward-videos')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          title: `Video E2E #${idx}`,
          description: 'Video thưởng dọc 9:16',
          videoUrl: `https://cdn.giftmatch.vn/videos/e2e-${idx}.mp4`,
          thumbnailUrl: `https://cdn.giftmatch.vn/thumbs/e2e-${idx}.jpg`,
          durationSeconds: 30,
          aspectRatio: '9:16',
          displayOrder: idx,
          status: 'PUBLISHED',
        })
        .expect(201);
      videoIds.push(String(vidRes.body.videoId));
    }

    const feedRes = await request(server)
      .get('/api/v1/videos/feed')
      .expect(200);
    expect(feedRes.body.items.length).toBe(3);

    const completeVideoWatch = async (videoId: string) => {
      const sRes = await request(server)
        .post(`/api/v1/videos/${videoId}/view-sessions`)
        .set('Authorization', bearer(USER_9))
        .send({ userId: USER_9.id })
        .expect(200);
      const sid = String(sRes.body.sessionId);
      await dataSource.manager.query(
        'UPDATE reward_video_session SET started_at = $1 WHERE id = $2',
        [new Date(Date.now() - 35 * 1000), sid],
      );
      for (const sec of [5, 10, 15, 20, 25, 30]) {
        await request(server)
          .post(`/api/v1/videos/view-sessions/${sid}/heartbeat`)
          .set('Authorization', bearer(USER_9))
          .send({
            userId: USER_9.id,
            watchedSecond: sec,
            playing: true,
            visible: true,
          })
          .expect(200);
      }
      return request(server)
        .post(`/api/v1/videos/view-sessions/${sid}/claim`)
        .set('Authorization', bearer(USER_9))
        .send({ userId: USER_9.id });
    };

    // Video 1 -> +25 Coin
    const claim1 = await completeVideoWatch(videoIds[0]);
    expect(claim1.status).toBe(200);
    expect(claim1.body.coinsEarned).toBe(25);

    // Xem lặp lại Video 1 -> 409 VIDEO_REPEAT_REWARD_NOT_ALLOWED
    const repeatVideo1 = await completeVideoWatch(videoIds[0]);
    expect(repeatVideo1.status).toBe(409);
    expect(repeatVideo1.body.errorCode).toBe('VIDEO_REPEAT_REWARD_NOT_ALLOWED');

    // Video 2 -> +25 Coin (đã dùng 2/2 lượt nhận xu miễn phí trong ngày)
    const claim2 = await completeVideoWatch(videoIds[1]);
    expect(claim2.status).toBe(200);
    expect(claim2.body.earnedToday).toBe(50);

    // Video 3 -> hết lượt nhận xu miễn phí (2 lượt/ngày) -> 403 DAILY_VIDEO_REWARD_QUOTA_EXCEEDED
    const claim3 = await completeVideoWatch(videoIds[2]);
    expect(claim3.status).toBe(403);
    expect(claim3.body.errorCode).toBe('DAILY_VIDEO_REWARD_QUOTA_EXCEEDED');

    await request(server)
      .get(`/api/v1/wallet/video-rewards/status?userId=${USER_9.id}`)
      .set('Authorization', bearer(USER_9))
      .expect(200);

    // 6. Referral: apply + eligible-event + duplicate event ignored
    const u7Ref = await request(server)
      .get(`/api/v1/referrals/me?userId=${USER_7.id}`)
      .set('Authorization', bearer(USER_7))
      .expect(200);
    const u7RefCode = String(u7Ref.body.referralCode);

    await request(server)
      .post('/api/v1/referrals/apply')
      .set('Authorization', bearer(USER_8))
      .send({ userId: USER_8.id, referralCode: u7RefCode })
      .expect(200);

    const refEvt1 = await request(server)
      .post('/api/v1/internal/referrals/eligible-event')
      .set(USER_SERVICE_HEADERS)
      .send({
        eventId: 'evt-e2e-ref-u8-1',
        referrerUserId: USER_7.id,
        referredUserId: USER_8.id,
        stage: 'FIRST_QUALIFIED_ACTION',
      })
      .expect(200);
    expect(refEvt1.body.idempotentReplay).toBe(false);

    const refEvtDup = await request(server)
      .post('/api/v1/internal/referrals/eligible-event')
      .set(USER_SERVICE_HEADERS)
      .send({
        eventId: 'evt-e2e-ref-u8-1',
        referrerUserId: USER_7.id,
        referredUserId: USER_8.id,
        stage: 'FIRST_QUALIFIED_ACTION',
      })
      .expect(200);
    expect(refEvtDup.body.idempotentReplay).toBe(true);

    // 7. Conversion Quote + Bank Account + Withdrawal Reserve -> Approve -> Start-Payout -> Mark-Paid + Auto-Reject
    await dataSource.manager.query(
      `UPDATE coin_conversion_rule
          SET withdrawable_policy_enabled = $1, allowed_withdrawable_sources = $2`,
      [true, JSON.stringify(['VIDEO_VIEW_REWARD', 'REFERRAL_REWARD_REFERRER'])],
    );
    await dataSource.manager.query(
      `UPDATE coin_conversion_rule
          SET auto_reject_enabled = $1, pending_auto_reject_after_hours = $2`,
      [true, 24],
    );

    const rateRes = await request(server)
      .get('/api/v1/wallet/conversion-rate')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(rateRes.body.withdrawablePolicyEnabled).toBe(true);

    const bankRes = await request(server)
      .post('/api/v1/wallet/bank-accounts')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBIN: '970407',
        bankName: 'Techcombank',
        accountNumber: '19036889900123',
        accountName: 'NGUYEN VAN PHUC',
      })
      .expect(200);
    const bankAccountId = String(bankRes.body.id);
    expect(bankRes.body.maskedAccount).toBe('****0123');

    const quote1 = await request(server)
      .post('/api/v1/wallet/conversion/quote')
      .set('Authorization', bearer(USER_7))
      .send({ coinAmount: 100 })
      .expect(200);
    expect(quote1.body.coinLocked).toBe(false);

    const withdraw1 = await request(server)
      .post('/api/v1/wallet/withdrawals')
      .set('Authorization', bearer(USER_7))
      .send({ quoteId: String(quote1.body.quoteId), bankAccountId })
      .expect(200);
    const withdrawalId1 = String(withdraw1.body.id);
    expect(withdraw1.body.status).toBe('PENDING');

    const approvedW1 = await request(server)
      .post(`/api/v1/admin/withdrawals/${withdrawalId1}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        reason: 'Duyệt chi trả E2E',
        expectedVersion: 1,
        skipAutoPayout: true,
      })
      .expect(200);
    expect(approvedW1.body.status).toBe('APPROVED');

    const startedW1 = await request(server)
      .post(`/api/v1/admin/withdrawals/${withdrawalId1}/start-payout`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        reason: 'Bắt đầu chuyển khoản thủ công E2E',
        expectedVersion: 2,
        manualFallback: true,
      })
      .expect(200);
    expect(startedW1.body.status).toBe('PROCESSING_PAYOUT');

    const paidW1 = await request(server)
      .post(`/api/v1/admin/withdrawals/${withdrawalId1}/mark-paid`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        bankTransferReference: 'TCB-E2E-UNC-20261111',
        paidAt: new Date().toISOString(),
        evidence: { receiptUrl: 'https://cdn.giftmatch.vn/unc/e2e-1.png' },
        reason: 'Đã tất toán thành công',
        expectedVersion: 3,
      })
      .expect(200);
    expect(paidW1.body.status).toBe('PAID');

    // Lệnh rút tiền thứ 2 quá hạn 30 giờ -> auto-reject hoàn mở khóa Coin
    const quote2 = await request(server)
      .post('/api/v1/wallet/conversion/quote')
      .set('Authorization', bearer(USER_7))
      .send({ coinAmount: 60 })
      .expect(200);
    const withdraw2 = await request(server)
      .post('/api/v1/wallet/withdrawals')
      .set('Authorization', bearer(USER_7))
      .send({ quoteId: String(quote2.body.quoteId), bankAccountId })
      .expect(200);
    const withdrawalId2 = String(withdraw2.body.id);

    await dataSource.manager.query(
      'UPDATE coin_withdrawal_request SET pending_expire_at = $2, created_at = $3 WHERE id = $1',
      [
        withdrawalId2,
        new Date(Date.now() - 3600 * 1000),
        new Date(Date.now() - 30 * 3600 * 1000),
      ],
    );

    const autoRejectRes = await request(server)
      .post('/api/v1/admin/withdrawals/auto-reject-expired')
      .set('Authorization', bearer(ADMIN_1))
      .send({})
      .expect(200);
    expect(autoRejectRes.body.updatedCount).toBe(1);

    const w2Check = await request(server)
      .get(`/api/v1/wallet/withdrawals/${withdrawalId2}`)
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(w2Check.body.status).toBe('AUTO_REJECTED');

    // 8. Voucher anti-oversell (1 mã cuối cùng giữa USER_7 và USER_8)
    const now = Date.now();
    const voucherRes = await request(server)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'E2EV',
        title: 'Voucher E2E Duy Nhất 1 Mã',
        description: 'Kiểm thử chống bán lố kho mã voucher',
        sourceType: 'INTERNAL',
        partnerName: 'GiftMatch Store',
        costCoin: 50,
        quantity: 10,
        maxPerUser: 2,
        validFrom: new Date(now - 3600_000).toISOString(),
        validUntil: new Date(now + 10 * 86400_000).toISOString(),
        benefit: { discountType: 'FIXED_VND', discountValueVnd: 30000 },
        conditions: { minOrderVnd: 100000, stackable: false },
        status: 'ACTIVE',
      })
      .expect(200);
    const voucherId = String(voucherRes.body.id);

    await request(server)
      .post(`/api/v1/admin/vouchers/${voucherId}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ codes: ['E2EV-ONLYONE1'], sourceBatchRef: 'BATCH-E2E-01' })
      .expect(200);

    const [redeem7, redeem8] = await Promise.all([
      request(server)
        .post(`/api/v1/vouchers/${voucherId}/redeem`)
        .set('Authorization', bearer(USER_7))
        .set('Idempotency-Key', 'e2e-v-redeem-u7')
        .send({}),
      request(server)
        .post(`/api/v1/vouchers/${voucherId}/redeem`)
        .set('Authorization', bearer(USER_8))
        .set('Idempotency-Key', 'e2e-v-redeem-u8')
        .send({}),
    ]);
    expect([redeem7.status, redeem8.status].sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);

    // 9. Admin Dashboard, Audit Logs, Ledger, Reconciliation & Monitoring
    const dashboardRes = await request(server)
      .get('/api/v1/admin/billing/dashboard')
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    expect(dashboardRes.body).toBeDefined();

    const auditRes = await request(server)
      .get('/api/v1/admin/billing/audit-logs')
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    expect(auditRes.body.immutable).toBe(true);

    const reconReportRes = await request(server)
      .get('/api/v1/admin/billing/reconciliation/report')
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    expect(reconReportRes.body.mutatedDatabase).toBe(false);
    expect(reconReportRes.body.autoBackfillPerformed).toBe(false);
  });
});
