import {
  createServer,
  IncomingMessage,
  Server,
  ServerResponse,
} from 'node:http';
import { AddressInfo } from 'node:net';
import { HttpException, INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource, EntityManager } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import { BillingHealthController } from '../src/billing-health.controller';
import { BillingAuthModule } from '../src/common/auth/billing-auth.module';
import { AdminReportingModule } from '../src/modules/admin-reporting/admin-billing-reporting.module';
import {
  DurableOutboxService,
  OUTBOX_RETRY_SCHEDULE_MS,
} from '../src/modules/integration/durable-outbox.service';
import { IntegrationModule } from '../src/modules/integration/integration.module';
import { JobsModule } from '../src/modules/jobs/jobs.module';
import { PAYOS_CLIENT, PayosClient } from '../src/modules/payos/payos.client';
import { BillingPaymentProviderAdapter } from '../src/modules/subscription/payment-provider.adapter';
import { SubscriptionModule } from '../src/modules/subscription/subscription.module';
import { SubscriptionService } from '../src/modules/subscription/subscription.service';
import { WalletModule } from '../src/modules/wallet/wallet.module';
import {
  ADMIN_1,
  bearer,
  BillingTestApp,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  MATCHING_SERVICE_HEADERS,
  signPayosPaymentWebhookRequest,
  TEST_PAYOS_API_KEY,
  TEST_PAYOS_CHECKSUM_KEY,
  TEST_PAYOS_CLIENT_ID,
  USER_7,
} from './billing-test-app';

jest.setTimeout(180000);

const TEST_VOUCHER_KEY =
  'billing-test-only-voucher-aes-256-gcm-passphrase-2026!!';

function userPrincipal(userId: number): {
  id: number;
  role: { id: number };
  sessionId: number;
} {
  return { id: userId, role: { id: 2 }, sessionId: userId };
}

async function createFullStackHarness(
  dataSource: DataSource,
  extraEnv: Record<string, string> = {},
): Promise<BillingTestApp> {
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
      BILLING_WITHDRAWAL_DAILY_MAX_COUNT: '10',
      BILLING_WITHDRAWAL_DAILY_MAX_COIN: '10000',
      PAYOS_CLIENT_ID: TEST_PAYOS_CLIENT_ID,
      PAYOS_API_KEY: TEST_PAYOS_API_KEY,
      PAYOS_CHECKSUM_KEY: TEST_PAYOS_CHECKSUM_KEY,
      ...extraEnv,
    },
  });

  const payosClient = harness.app.get<PayosClient>(PAYOS_CLIENT);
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

  return harness;
}

describe('[CONTRACT + CONCURRENCY / CHAOS E2E] Billing Concurrency, Restart Persistence, Outbox Retry, Rollback & Saga Compensation', () => {
  afterEach(() => {
    delete process.env.BILLING_VOUCHER_ENCRYPTION_KEY;
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY;
    jest.restoreAllMocks();
  });

  it('should enforce concurrent unique and row-lock transitions across check-in, deduct, withdrawal reserve/approve/reject, voucher redeem, and payOS webhook / subscription lifecycle', async () => {
    process.env.BILLING_VOUCHER_ENCRYPTION_KEY = TEST_VOUCHER_KEY;
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_VOUCHER_KEY;

    const dataSource = createInMemoryWalletDataSource(
      [
        {
          user_id: USER_7.id,
          coin_balance: 150,
          available_coin: 150,
          locked_coin: 0,
          current_streak: 1,
          last_checkin_date: null,
        },
        {
          user_id: 20,
          coin_balance: 20,
          available_coin: 20,
          locked_coin: 0,
          current_streak: 0,
          last_checkin_date: null,
        },
        ...[31, 32, 33, 34].map((uid) => ({
          user_id: uid,
          coin_balance: 200,
          available_coin: 200,
          locked_coin: 0,
          current_streak: 0,
          last_checkin_date: null,
        })),
      ],
      [
        {
          id: '5001',
          user_id: USER_7.id,
          amount: 150,
          balance_after: 150,
          reason_code: 'VIDEO_VIEW_REWARD',
          ref_type: 'VIDEO_REWARD',
          ref_id: 'seed-conc-vid-u7',
          idempotency_key: 'seed-conc-ledger-u7',
          description: 'Nguồn Coin hợp lệ để rút tiền',
          created_at: new Date('2026-11-01T08:00:00.000Z'),
        },
      ],
      [],
      DEFAULT_SIM_PLANS,
      [],
      [],
      [
        {
          id: 1,
          bank_bin: '970436',
          bank_code: 'VCB',
          bank_name: 'Vietcombank',
          short_name: 'VCB',
          logo_url: null,
          provider: 'VIETQR',
          provider_supported: true,
          verified_at: new Date('2026-01-15T00:00:00.000Z'),
          source: 'VIETQR_BANK_DIRECTORY',
          enabled: true,
          display_order: 1,
          version: 1,
          audit_metadata: null,
          verified_by: 'vietqr-directory',
          created_by: 'system',
          updated_by: 'system',
          created_at: new Date('2026-01-15T00:00:00.000Z'),
          updated_at: new Date('2026-01-15T00:00:00.000Z'),
        },
        {
          id: 2,
          bank_bin: '970407',
          bank_code: 'TCB',
          bank_name: 'Techcombank',
          short_name: 'TCB',
          logo_url: null,
          provider: 'VIETQR',
          provider_supported: true,
          verified_at: new Date('2026-01-15T00:00:00.000Z'),
          source: 'VIETQR_BANK_DIRECTORY',
          enabled: true,
          display_order: 2,
          version: 1,
          audit_metadata: null,
          verified_by: 'vietqr-directory',
          created_by: 'system',
          updated_by: 'system',
          created_at: new Date('2026-01-15T00:00:00.000Z'),
          updated_at: new Date('2026-01-15T00:00:00.000Z'),
        },
      ],
    );

    const harness = await createFullStackHarness(dataSource);
    const app: INestApplication = harness.app;
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      await dataSource.manager.query(
        `UPDATE coin_conversion_rule
            SET withdrawable_policy_enabled = $1, allowed_withdrawable_sources = $2`,
        [
          true,
          JSON.stringify(['VIDEO_VIEW_REWARD', 'REFERRAL_REWARD_REFERRER']),
        ],
      );

      jest.spyOn(harness.http, 'request').mockResolvedValue({
        data: { ok: true, sent: true },
        telemetry: {
          serviceName: 'user-service',
          attempts: 1,
          durationMs: 1,
          circuitState: 'CLOSED',
        },
      });

      // 1. Race 5 check-in đồng thời của USER_7 -> đúng 1 thành công (200), 4 bị từ chối (409)
      const checkinRace = await Promise.all(
        Array.from({ length: 5 }, () =>
          request(server)
            .post('/api/v1/wallet/checkin')
            .set('Authorization', bearer(USER_7))
            .send({}),
        ),
      );
      expect(checkinRace.filter((r) => r.status === 200).length).toBe(1);
      expect(checkinRace.filter((r) => r.status === 409).length).toBe(4);

      // 2. Race 3 lệnh trừ 10 Coin đồng thời trên ví USER_20 chỉ có 20 Coin -> đúng 2 thành công (200), 1 thất bại (400), số dư cuối = 0
      const deductRace = await Promise.all(
        [1, 2, 3].map((idx) =>
          request(server)
            .post('/api/v1/wallet/deduct')
            .set(MATCHING_SERVICE_HEADERS)
            .send({
              userId: 20,
              amount: 10,
              reasonCode: 'MATCHING_DEDUCT',
              refId: `race-sess-${idx}`,
              idempotencyKey: `race-deduct-u20-${idx}`,
            }),
        ),
      );
      expect(deductRace.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 200, 400,
      ]);
      const u20Wallet = await request(server)
        .get('/api/v1/wallet')
        .set('Authorization', bearer(userPrincipal(20)))
        .expect(200);
      expect(u20Wallet.body.coinBalance).toBe(0);

      // 3. Race 2 yêu cầu rút 100 Coin đồng thời khi USER_7 chỉ có 150 withdrawable Coin -> đúng 1 lệnh khóa được 100 Coin, 1 lệnh bị từ chối 400
      const bankRes = await request(server)
        .post('/api/v1/wallet/bank-accounts')
        .set('Authorization', bearer(USER_7))
        .send({
          bankBIN: '970407',
          bankName: 'Techcombank',
          accountNumber: '19036889911111',
          accountName: 'NGUYEN VAN PHUC',
        })
        .expect(200);
      const bankAccountId = String(bankRes.body.id);

      const [qA, qB] = await Promise.all([
        request(server)
          .post('/api/v1/wallet/conversion/quote')
          .set('Authorization', bearer(USER_7))
          .send({ coinAmount: 100 }),
        request(server)
          .post('/api/v1/wallet/conversion/quote')
          .set('Authorization', bearer(USER_7))
          .send({ coinAmount: 100 }),
      ]);

      const [wA, wB] = await Promise.all([
        request(server)
          .post('/api/v1/wallet/withdrawals')
          .set('Authorization', bearer(USER_7))
          .send({ quoteId: String(qA.body.quoteId), bankAccountId }),
        request(server)
          .post('/api/v1/wallet/withdrawals')
          .set('Authorization', bearer(USER_7))
          .send({ quoteId: String(qB.body.quoteId), bankAccountId }),
      ]);
      expect([wA.status, wB.status].sort((a, b) => a - b)).toEqual([200, 400]);

      const winnerWithdrawal = wA.status === 200 ? wA : wB;
      const pendingWithdrawalId = String(winnerWithdrawal.body.id);

      // 4. Race Admin approve vs reject đồng thời trên cùng lệnh PENDING -> đúng 1 thắng (200), 1 thua (409)
      const [admApprove, admReject] = await Promise.all([
        request(server)
          .post(`/api/v1/admin/withdrawals/${pendingWithdrawalId}/approve`)
          .set('Authorization', bearer(ADMIN_1))
          .send({
            reason: 'Admin A duyệt đồng thời',
            expectedStatus: 'PENDING',
            expectedVersion: 1,
            skipAutoPayout: true,
          }),
        request(server)
          .post(`/api/v1/admin/withdrawals/${pendingWithdrawalId}/reject`)
          .set('Authorization', bearer(ADMIN_1))
          .send({
            reason: 'Admin B từ chối đồng thời',
            expectedStatus: 'PENDING',
            expectedVersion: 1,
          }),
      ]);
      expect(
        [admApprove.status, admReject.status].sort((a, b) => a - b),
      ).toEqual([200, 409]);

      // Kiểm tra bất biến ví: available_coin + locked_coin === coin_balance
      const walletRows: Array<{
        coin_balance: number;
        available_coin: number;
        locked_coin: number;
      }> = await dataSource.manager.query(
        'SELECT user_id, coin_balance, locked_coin, available_coin FROM user_wallet WHERE user_id = $1',
        [USER_7.id],
      );
      expect(
        Number(walletRows[0].available_coin) +
          Number(walletRows[0].locked_coin),
      ).toBe(Number(walletRows[0].coin_balance));

      // 5. Race 4 người dùng tranh 2 mã voucher cuối cùng -> đúng 2 người trúng (200), 2 người trượt (409), không ai mất oan Coin
      const now = Date.now();
      const createVoucher = await request(server)
        .post('/api/v1/admin/vouchers')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          codePrefix: 'RACE2',
          title: 'Voucher Đua 4 Người Tranh 2 Mã',
          description: 'Kiểm thử chống oversell nhiều luồng',
          sourceType: 'INTERNAL',
          partnerName: 'GiftMatch Store',
          costCoin: 80,
          quantity: 10,
          maxPerUser: 1,
          validFrom: new Date(now - 3600_000).toISOString(),
          validUntil: new Date(now + 7 * 86400_000).toISOString(),
          benefit: { discountType: 'FIXED_VND', discountValueVnd: 20000 },
          conditions: { minOrderVnd: 100000, stackable: false },
          status: 'ACTIVE',
        })
        .expect(200);
      const raceVoucherId = String(createVoucher.body.id);

      await request(server)
        .post(`/api/v1/admin/vouchers/${raceVoucherId}/codes/import`)
        .set('Authorization', bearer(ADMIN_1))
        .send({
          codes: ['RACE2-CODE0001', 'RACE2-CODE0002'],
          sourceBatchRef: 'BATCH-RACE-2',
        })
        .expect(200);

      const voucherResults = await Promise.all(
        [31, 32, 33, 34].map((uid) =>
          request(server)
            .post(`/api/v1/vouchers/${raceVoucherId}/redeem`)
            .set('Authorization', bearer(userPrincipal(uid)))
            .set('Idempotency-Key', `race-v-uid-${uid}`)
            .send({}),
        ),
      );
      expect(voucherResults.map((r) => r.status).sort((a, b) => a - b)).toEqual(
        [200, 200, 409, 409],
      );

      for (const idx of [0, 1, 2, 3]) {
        const uid = [31, 32, 33, 34][idx];
        const uWallet = await request(server)
          .get('/api/v1/wallet')
          .set('Authorization', bearer(userPrincipal(uid)))
          .expect(200);
        if (voucherResults[idx].status === 200) {
          expect(uWallet.body.coinBalance).toBe(120);
        } else {
          expect(uWallet.body.coinBalance).toBe(200);
        }
      }

      // 6. Race 2 webhook payOS đồng thời cho cùng 1 đơn & race 2 worker kiểm tra nhắc gia hạn / hạ cấp hết hạn -> mỗi sự kiện xử lý đúng 1 lần
      const u55Checkout = await request(server)
        .post('/api/v1/subscriptions/checkout')
        .set('Authorization', bearer(userPrincipal(55)))
        .send({
          planCode: 'PLUS_MONTHLY',
          provider: 'PAYOS',
          paymentMethod: 'BANK_TRANSFER',
        })
        .expect(201);
      const u55OrderCode = String(u55Checkout.body.orderCode);
      const u55PayosOrderCode = Number(u55Checkout.body.payosOrderCode);

      const signedU55Wh = signPayosPaymentWebhookRequest({
        orderCode: u55PayosOrderCode,
        amount: 53900,
        description: `GIFTMATCH PLUS ${u55OrderCode}`,
        accountNumber: '0000123456789',
        reference: 'FT-CONC-U55-01',
        transactionDateTime: '2026-11-10 08:00:00',
        currency: 'VND',
        paymentLinkId: `payos-link-${u55PayosOrderCode}`,
        code: '00',
        desc: 'success',
      });

      const [whA, whB] = await Promise.all([
        request(server)
          .post('/api/v1/payments/payos/webhook')
          .set(signedU55Wh.headers)
          .send(signedU55Wh.rawBody),
        request(server)
          .post('/api/v1/payments/payos/webhook')
          .set(signedU55Wh.headers)
          .send(signedU55Wh.rawBody),
      ]);
      expect(whA.status).toBe(200);
      expect(whB.status).toBe(200);
      expect(
        [
          Boolean(whA.body.idempotentReplay),
          Boolean(whB.body.idempotentReplay),
        ].sort(),
      ).toEqual([false, true]);

      const u55Me = await request(server)
        .get('/api/v1/subscriptions/me')
        .set('Authorization', bearer(userPrincipal(55)))
        .expect(200);
      expect(u55Me.body).toMatchObject({
        tier: 'PLUS',
        status: 'ACTIVE',
        autoRenew: false,
      });

      const subscriptionService = app.get(SubscriptionService);
      const expiresAtMs = new Date(
        String(u55Me.body.period.expiresAt),
      ).getTime();
      const reminderNowIso = new Date(
        expiresAtMs - 2 * 24 * 3600 * 1000,
      ).toISOString();

      const remA =
        await subscriptionService.runSubscriptionRenewalReminderCycle({
          reminderDaysBefore: 3,
          nowIso: reminderNowIso,
          limit: 50,
        });
      const remB =
        await subscriptionService.runSubscriptionRenewalReminderCycle({
          reminderDaysBefore: 3,
          nowIso: reminderNowIso,
          limit: 50,
        });
      expect(remA.sentCount).toBe(1);
      expect(remB.sentCount).toBe(0);
      expect(remB.skippedCount).toBeGreaterThanOrEqual(1);

      const expiredNowIso = new Date(
        expiresAtMs + 24 * 3600 * 1000,
      ).toISOString();
      const [expA, expB] = await Promise.all([
        subscriptionService.runSubscriptionExpiryDowngradeCycle({
          nowIso: expiredNowIso,
          limit: 50,
        }),
        subscriptionService.runSubscriptionExpiryDowngradeCycle({
          nowIso: expiredNowIso,
          limit: 50,
        }),
      ]);
      expect(expA.downgradedCount + expB.downgradedCount).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('should preserve committed state across NestJS restart and retry pending Outbox sync to SVC-1 without refunding confirmed payment', async () => {
    const sharedDataSource = createInMemoryWalletDataSource();

    // Phase 1: Khởi chạy appInstance1 khi SVC-1 đang sập (503)
    const appInstance1 = await createFullStackHarness(sharedDataSource);
    const server1 = appInstance1.app.getHttpServer() as Parameters<
      typeof request
    >[0];

    jest
      .spyOn(appInstance1.http, 'request')
      .mockRejectedValue(
        new HttpException('SVC-1 temporarily down (503)', 503),
      );

    const checkoutRes = await request(server1)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        provider: 'PAYOS',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);
    const orderCode = String(checkoutRes.body.orderCode);
    const payosOrderCode = Number(checkoutRes.body.payosOrderCode);

    // Thanh toán thành công khi SVC-1 lỗi: KHÔNG bao giờ hoàn tiền đã thu, trả PAID_PENDING_SYNC và giữ gói ACTIVE
    const signedRestartWh = signPayosPaymentWebhookRequest({
      orderCode: payosOrderCode,
      amount: 53900,
      description: `GIFTMATCH PLUS ${orderCode}`,
      accountNumber: '0000123456789',
      reference: 'FT-RESTART-77001',
      transactionDateTime: '2026-11-27 10:00:00',
      currency: 'VND',
      paymentLinkId: `payos-link-${payosOrderCode}`,
      code: '00',
      desc: 'success',
    });
    const webhookRes = await request(server1)
      .post('/api/v1/payments/payos/webhook')
      .set(signedRestartWh.headers)
      .send(signedRestartWh.rawBody)
      .expect(200);
    expect(webhookRes.body.subscriptionStatus).toBe('PAID_PENDING_SYNC');

    const checkinRes = await request(server1)
      .post('/api/v1/wallet/checkin')
      .set('Authorization', bearer(USER_7))
      .send({})
      .expect(200);
    const balanceBeforeRestart = Number(checkinRes.body.coinBalance);

    const dispatchNow = new Date(Date.now() + 1_000);
    const outbox1 = appInstance1.app.get(DurableOutboxService);
    await outbox1.enqueueSvc1TierSyncInTransaction(sharedDataSource.manager, {
      subscriptionId: 1,
      paymentId: null,
      orderCode,
      userId: USER_7.id,
      tier: 'PLUS',
      maxRecipientsQuota: 50,
      maxAttempts: 4,
      now: dispatchNow,
    });

    const failedBatch = await outbox1.dispatchDueOutboxEvents({
      workerId: 'restart-worker-1',
      now: dispatchNow,
    });
    expect(failedBatch.retryScheduledCount).toBeGreaterThanOrEqual(1);

    // Đóng hoàn toàn appInstance1 (mô phỏng restart process, kích hoạt OnApplicationShutdown)
    await appInstance1.app.close();

    // Phase 2: Khởi chạy appInstance2 mới hoàn toàn trên cùng nguồn dữ liệu đã bền vững, nay SVC-1 đã hồi phục (200)
    const appInstance2 = await createFullStackHarness(sharedDataSource);
    const server2 = appInstance2.app.getHttpServer() as Parameters<
      typeof request
    >[0];
    const svc1RecoveredCalls: Array<{ url: string; body?: unknown }> = [];

    jest.spyOn(appInstance2.http, 'request').mockImplementation((opts) => {
      svc1RecoveredCalls.push({ url: opts.url, body: opts.body });
      return Promise.resolve({
        data: { synced: true },
        telemetry: {
          serviceName: opts.serviceName,
          attempts: 1,
          durationMs: 1,
          circuitState: 'CLOSED',
        },
      });
    });

    try {
      const subAfterRestart = await request(server2)
        .get('/api/v1/subscriptions/me')
        .set('Authorization', bearer(USER_7))
        .expect(200);
      expect(subAfterRestart.body.tier).toBe('PLUS');
      expect(['ACTIVE', 'PAID_PENDING_SYNC']).toContain(
        subAfterRestart.body.status,
      );

      const walletAfterRestart = await request(server2)
        .get('/api/v1/wallet')
        .set('Authorization', bearer(USER_7))
        .expect(200);
      expect(walletAfterRestart.body.coinBalance).toBe(balanceBeforeRestart);

      // Chạy job OUTBOX_RETRY_SYNC trên instance mới sau khoảng backoff (attempt #2 = 120s) -> đẩy bù sang SVC-1 thành công
      const retryTime = new Date(
        dispatchNow.getTime() + OUTBOX_RETRY_SCHEDULE_MS[1] + 5_000,
      ).toISOString();
      const jobRes = await request(server2)
        .post('/api/v1/admin/billing/jobs/run')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          jobName: 'OUTBOX_RETRY_SYNC',
          nowIso: retryTime,
        })
        .expect(200);

      expect(jobRes.body.executionStatus).toBe('COMPLETED');
      expect(jobRes.body.summary.publishedCount).toBeGreaterThanOrEqual(1);
      expect(svc1RecoveredCalls.length).toBeGreaterThanOrEqual(1);
      expect(svc1RecoveredCalls[0].body).toEqual({
        tier: 'PLUS',
        maxRecipientsQuota: 50,
      });
    } finally {
      await appInstance2.app.close();
    }
  });

  it('should handle provider downtime and uncertain payment/sync results safely without expiring paid orders or losing expiry FREE downgrades', async () => {
    const expiredAt = new Date('2026-11-10T08:00:00.000Z');
    const dataSource = createInMemoryWalletDataSource(
      undefined,
      [],
      [],
      DEFAULT_SIM_PLANS,
      [
        {
          id: 7701,
          user_id: 77,
          plan_id: 2,
          status: 'ACTIVE',
          started_at: new Date(expiredAt.getTime() - 30 * 86400_000),
          expires_at: expiredAt,
          auto_renew: false,
          next_billing_at: null,
          preferred_provider: 'PAYOS',
          renewal_metadata: {},
          cancelled_at: null,
          created_at: new Date(expiredAt.getTime() - 30 * 86400_000),
          updated_at: new Date(expiredAt.getTime() - 30 * 86400_000),
        },
      ],
      [],
      [
        {
          id: 1,
          bank_bin: '970436',
          bank_code: 'VCB',
          bank_name: 'Vietcombank',
          short_name: 'VCB',
          logo_url: null,
          provider: 'VIETQR',
          provider_supported: true,
          verified_at: new Date('2026-01-15T00:00:00.000Z'),
          source: 'VIETQR_BANK_DIRECTORY',
          enabled: true,
          display_order: 1,
          version: 1,
          audit_metadata: null,
          verified_by: 'vietqr-directory',
          created_by: 'system',
          updated_by: 'system',
          created_at: new Date('2026-01-15T00:00:00.000Z'),
          updated_at: new Date('2026-01-15T00:00:00.000Z'),
        },
        {
          id: 2,
          bank_bin: '970407',
          bank_code: 'TCB',
          bank_name: 'Techcombank',
          short_name: 'TCB',
          logo_url: null,
          provider: 'VIETQR',
          provider_supported: true,
          verified_at: new Date('2026-01-15T00:00:00.000Z'),
          source: 'VIETQR_BANK_DIRECTORY',
          enabled: true,
          display_order: 2,
          version: 1,
          audit_metadata: null,
          verified_by: 'vietqr-directory',
          created_by: 'system',
          updated_by: 'system',
          created_at: new Date('2026-01-15T00:00:00.000Z'),
          updated_at: new Date('2026-01-15T00:00:00.000Z'),
        },
      ],
    );

    const harness = await createFullStackHarness(dataSource);
    const server = harness.app.getHttpServer() as Parameters<typeof request>[0];
    const paymentAdapter = harness.app.get(BillingPaymentProviderAdapter);
    const subscriptionService = harness.app.get(SubscriptionService);

    let svc1Online = true;
    const svc1Calls: Array<{ url: string; body?: unknown }> = [];
    jest.spyOn(harness.http, 'request').mockImplementation((opts) => {
      svc1Calls.push({ url: opts.url, body: opts.body });
      if (!svc1Online) {
        return Promise.reject(new HttpException('SVC-1 down (503)', 503));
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

    try {
      // 1. Gateway provider payOS UNAVAILABLE (timeout/5xx): không bao giờ đánh EXPIRED dù quá hạn 60 phút
      const checkout = await request(server)
        .post('/api/v1/subscriptions/checkout')
        .set('Authorization', bearer(USER_7))
        .send({
          planCode: 'PLUS_MONTHLY',
          provider: 'PAYOS',
          paymentMethod: 'BANK_TRANSFER',
        })
        .expect(201);
      const unavailableOrder = String(checkout.body.orderCode);

      paymentAdapter.setMockOrderVerification(unavailableOrder, {
        provider: 'PAYOS',
        orderCode: unavailableOrder,
        status: 'UNAVAILABLE',
        verified: false,
        providerTxId: null,
        amountPaid: null,
        paidAt: null,
      });

      const stuckRes = await request(server)
        .post('/api/v1/admin/billing/jobs/run')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          jobName: 'STUCK_PENDING',
          nowIso: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        })
        .expect(200);
      expect(stuckRes.body.summary.keptPendingUnavailableCount).toBe(1);

      const orderCheck = await request(server)
        .get(
          `/api/v1/subscriptions/checkout/${unavailableOrder}?reconcile=false`,
        )
        .set('Authorization', bearer(USER_7))
        .expect(200);
      expect(orderCheck.body.status).toBe('PENDING');

      // 2. Hạ cấp hết hạn sang FREE khi SVC-1 tạm sập -> vẫn chuyển EXPIRED và đẩy sang durable outbox chờ retry
      svc1Online = false;
      const downgradeNow = '2026-11-11T09:00:00.000Z';
      const downgradeRes =
        await subscriptionService.runSubscriptionExpiryDowngradeCycle({
          nowIso: downgradeNow,
          limit: 50,
        });
      expect(downgradeRes.downgradedCount).toBe(1);
      expect(downgradeRes.pendingSyncCount).toBe(1);
      expect(downgradeRes.items[0]).toMatchObject({
        subscriptionId: 7701,
        userId: 77,
        newTier: 'FREE',
        tierSyncStatus: 'PENDING_SYNC',
      });

      // Khi SVC-1 hồi phục, job OUTBOX_RETRY_SYNC đồng bộ bù tier FREE + quota 3 thành công
      svc1Online = true;
      svc1Calls.length = 0;
      const outboxRetryRes = await request(server)
        .post('/api/v1/admin/billing/jobs/run')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          jobName: 'OUTBOX_RETRY_SYNC',
          nowIso: '2026-11-11T09:05:00.000Z',
        })
        .expect(200);
      expect(outboxRetryRes.body.executionStatus).toBe('COMPLETED');
      expect(outboxRetryRes.body.summary.publishedCount).toBeGreaterThanOrEqual(
        1,
      );
      expect(svc1Calls).toContainEqual(
        expect.objectContaining({
          body: { tier: 'FREE', maxRecipientsQuota: 3 },
        }),
      );
    } finally {
      paymentAdapter.clearMockOrderVerifications();
      await harness.app.close();
    }
  });

  it('should roll back all uncommitted mutations atomically when a mid-transaction failure occurs', async () => {
    process.env.BILLING_VOUCHER_ENCRYPTION_KEY = TEST_VOUCHER_KEY;

    const baseDataSource = createInMemoryWalletDataSource([
      {
        user_id: USER_7.id,
        coin_balance: 300,
        available_coin: 300,
        locked_coin: 0,
        current_streak: 1,
        last_checkin_date: null,
      },
    ]);

    let failNextVoucherRedemptionInsert = false;
    const origTransaction = baseDataSource.transaction.bind(baseDataSource);
    jest
      .spyOn(baseDataSource, 'transaction')
      .mockImplementation(
        <T>(
          isolationOrWork:
            | string
            | ((entityManager: EntityManager) => Promise<T>),
          maybeWork?: (entityManager: EntityManager) => Promise<T>,
        ): Promise<T> => {
          const work =
            typeof isolationOrWork === 'function'
              ? isolationOrWork
              : maybeWork!;
          return origTransaction((txManager: EntityManager) => {
            const origQuery = txManager.query.bind(txManager);
            const wrappedManager = {
              ...txManager,
              queryRunner: txManager.queryRunner,
              query: (sql: string, params?: unknown[]): Promise<unknown> => {
                if (
                  failNextVoucherRedemptionInsert &&
                  sql
                    .replace(/\s+/g, ' ')
                    .trim()
                    .startsWith('INSERT INTO voucher_redemption')
                ) {
                  failNextVoucherRedemptionInsert = false;
                  return Promise.reject(
                    new Error('SIMULATED_MID_TX_CRASH_AFTER_COIN_DEBIT'),
                  );
                }
                return origQuery(sql, params);
              },
            } as unknown as EntityManager;
            return work(wrappedManager);
          });
        },
      );

    const harness = await createFullStackHarness(baseDataSource);
    const server = harness.app.getHttpServer() as Parameters<typeof request>[0];

    try {
      const now = Date.now();
      const createRes = await request(server)
        .post('/api/v1/admin/vouchers')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          codePrefix: 'RBACK',
          title: 'Voucher Kiểm Chứng Rollback Nguyên Tử',
          description:
            'Nếu lỗi giữa transaction phải hoàn tác cả ví lẫn kho mã',
          sourceType: 'INTERNAL',
          partnerName: 'GiftMatch Store',
          costCoin: 120,
          quantity: 5,
          maxPerUser: 2,
          validFrom: new Date(now - 3600_000).toISOString(),
          validUntil: new Date(now + 7 * 86400_000).toISOString(),
          benefit: { discountType: 'FIXED_VND', discountValueVnd: 25000 },
          conditions: { minOrderVnd: 100000, stackable: false },
          status: 'ACTIVE',
        })
        .expect(200);
      const voucherId = String(createRes.body.id);

      await request(server)
        .post(`/api/v1/admin/vouchers/${voucherId}/codes/import`)
        .set('Authorization', bearer(ADMIN_1))
        .send({
          codes: ['RBACK-ATOM0001'],
          sourceBatchRef: 'BATCH-ROLLBACK-1',
        })
        .expect(200);

      // Kích hoạt lỗi ngay sau khi đã trừ Coin + đánh dấu ISSUED trên working state
      failNextVoucherRedemptionInsert = true;
      const crashedRes = await request(server)
        .post(`/api/v1/vouchers/${voucherId}/redeem`)
        .set('Authorization', bearer(USER_7))
        .set('Idempotency-Key', 'idem-rollback-voucher-1')
        .send({});
      expect(crashedRes.status).toBe(500);

      // Kiểm chứng ROLLBACK: số dư ví vẫn giữ nguyên 300 Coin, kho mã vẫn còn nguyên 1 mã AVAILABLE!
      const walletAfterCrash = await request(server)
        .get('/api/v1/wallet')
        .set('Authorization', bearer(USER_7))
        .expect(200);
      expect(walletAfterCrash.body.coinBalance).toBe(300);

      const voucherDetailAfterCrash = await request(server)
        .get(`/api/v1/vouchers/${voucherId}`)
        .expect(200);
      expect(voucherDetailAfterCrash.body.availableQuantity).toBe(1);

      // Thử lại cùng Idempotency-Key khi không còn lỗi -> thành công trọn vẹn (300 - 120 = 180 Coin, kho còn 0)
      const retrySuccess = await request(server)
        .post(`/api/v1/vouchers/${voucherId}/redeem`)
        .set('Authorization', bearer(USER_7))
        .set('Idempotency-Key', 'idem-rollback-voucher-1')
        .send({})
        .expect(200);
      expect(retrySuccess.body.walletBalance.availableCoin).toBe(180);
      expect(retrySuccess.body.remainingAvailableQuantity).toBe(0);
    } finally {
      await harness.app.close();
    }
  });

  it('should enforce ResilientHttpService inter-service contract (4xx never retries or trips circuit breaker, 5xx bounded retry) and Matching Saga deduct/refund compensation', async () => {
    let calls4xx = 0;
    let calls503 = 0;

    const stubServer: Server = createServer(
      (req: IncomingMessage, res: ServerResponse) => {
        if (req.url === '/bad-400') {
          calls4xx += 1;
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              errorCode: 'INVALID_BUDGET_RANGE',
              message: 'Ngân sách tối thiểu lớn hơn tối đa',
            }),
          );
          return;
        }
        if (req.url === '/flaky-503') {
          calls503 += 1;
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              errorCode: 'UPSTREAM_UNAVAILABLE',
              message: 'Service tạm ngưng',
            }),
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      },
    );

    await new Promise<void>((resolve) => {
      stubServer.listen(0, '127.0.0.1', () => resolve());
    });
    const port = (stubServer.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const realHttp = new ResilientHttpService();
    const dataSource = createInMemoryWalletDataSource([
      {
        user_id: USER_7.id,
        coin_balance: 100,
        available_coin: 100,
        locked_coin: 0,
        current_streak: 0,
        last_checkin_date: null,
      },
    ]);
    const harness = await createFullStackHarness(dataSource);
    const server = harness.app.getHttpServer() as Parameters<typeof request>[0];

    try {
      // 1. Lỗi 4xx: gọi 5 lần liên tiếp -> mỗi lần chỉ đúng 1 attempt (KHÔNG retry), Circuit Breaker giữ nguyên CLOSED & failureCount = 0
      for (let i = 0; i < 5; i += 1) {
        await expect(
          realHttp.request({
            serviceName: 'catalog-4xx-probe',
            url: `${baseUrl}/bad-400`,
            method: 'GET',
            timeoutMs: 15000,
            maxRetries: 2,
            retryDelayMs: 5,
          }),
        ).rejects.toThrow(HttpException);
      }
      expect(calls4xx).toBe(5);
      expect(realHttp.getCircuitStatus('catalog-4xx-probe')).toMatchObject({
        state: 'CLOSED',
        failureCount: 0,
      });

      // 2. Lỗi 503: retry hữu hạn maxRetries = 2 (tổng 3 lần gọi cho 1 request) và mở Circuit Breaker sau ngưỡng lỗi
      await expect(
        realHttp.request({
          serviceName: 'catalog-503-probe',
          url: `${baseUrl}/flaky-503`,
          method: 'GET',
          timeoutMs: 15000,
          maxRetries: 2,
          retryDelayMs: 5,
        }),
      ).rejects.toThrow();
      expect(calls503).toBe(3);

      // 3. Kịch bản Saga đầy đủ SVC-3 -> SVC-5: trừ 10 Coin -> gặp lỗi 503 ở SVC-2 -> gọi hoàn tiền /wallet/refund (+10 Coin) -> replay idempotent
      const sagaSessionId = 'ms-e2e-saga-comp-01';
      const deductRes = await request(server)
        .post('/api/v1/wallet/deduct')
        .set(MATCHING_SERVICE_HEADERS)
        .send({
          userId: USER_7.id,
          amount: 10,
          reasonCode: 'MATCHING_DEDUCT',
          refId: sagaSessionId,
          idempotencyKey: `saga-deduct-${sagaSessionId}`,
        })
        .expect(200);
      expect(deductRes.body.balanceAfter).toBe(90);

      // Giả lập bước kế tiếp của Saga gọi SVC-2 bị lỗi 503 -> kích hoạt compensation /wallet/refund
      const refundRes = await request(server)
        .post('/api/v1/wallet/refund')
        .set(MATCHING_SERVICE_HEADERS)
        .send({
          userId: USER_7.id,
          amount: 10,
          refId: sagaSessionId,
          idempotencyKey: `saga-refund-${sagaSessionId}`,
        })
        .expect(200);
      expect(refundRes.body).toMatchObject({
        balanceAfter: 100,
        compensated: true,
      });

      // Replay compensation lần 2 do timeout mạng -> idempotentReplay: true, không bao giờ cộng thừa lên 110 Coin
      const refundReplay = await request(server)
        .post('/api/v1/wallet/refund')
        .set(MATCHING_SERVICE_HEADERS)
        .send({
          userId: USER_7.id,
          amount: 10,
          refId: sagaSessionId,
          idempotencyKey: `saga-refund-${sagaSessionId}`,
        })
        .expect(200);
      expect(refundReplay.body).toMatchObject({
        balanceAfter: 100,
        idempotentReplay: true,
      });
    } finally {
      await harness.app.close();
      await new Promise<void>((resolve) => {
        stubServer.close(() => resolve());
      });
    }
  });
});
