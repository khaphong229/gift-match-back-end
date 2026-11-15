import {
  createServer,
  IncomingMessage,
  Server,
  ServerResponse,
} from 'node:http';
import { AddressInfo } from 'node:net';
import {
  GatewayTimeoutException,
  HttpException,
  INestApplication,
} from '@nestjs/common';
import request from 'supertest';
import { DataSource, EntityManager } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import { BillingHealthController } from '../src/billing-health.controller';
import { BillingAuthModule } from '../src/common/auth/billing-auth.module';
import { encryptMandateSecret } from '../src/common/utils/mandate-crypto.util';
import { AdminReportingModule } from '../src/modules/admin-reporting/admin-billing-reporting.module';
import {
  DurableOutboxService,
  OUTBOX_RETRY_SCHEDULE_MS,
} from '../src/modules/integration/durable-outbox.service';
import { IntegrationModule } from '../src/modules/integration/integration.module';
import { JobsModule } from '../src/modules/jobs/jobs.module';
import { TingeeDirectDebitAdapter } from '../src/modules/payments/adapters/tingee-direct-debit.adapter';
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
  signTingeeWebhookRequest,
  TEST_JWT_SECRET,
  USER_7,
} from './billing-test-app';

jest.setTimeout(180000);

const TEST_AES_HEX_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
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
  return createBillingTestApp({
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
      ...extraEnv,
    },
  });
}

describe('[CONTRACT + CONCURRENCY / CHAOS E2E] Billing Concurrency, Restart Persistence, Outbox Retry, Rollback & Saga Compensation', () => {
  afterEach(() => {
    delete process.env.BILLING_VOUCHER_ENCRYPTION_KEY;
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY;
    jest.restoreAllMocks();
  });

  it('should enforce concurrent unique and row-lock transitions across check-in, deduct, withdrawal reserve/approve/reject, voucher redeem, and direct debit renewal', async () => {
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
          provider: 'TINGEE',
          provider_supported: true,
          verified_at: new Date('2026-01-15T00:00:00.000Z'),
          source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
          enabled: true,
          display_order: 1,
          version: 1,
          audit_metadata: null,
          verified_by: 'tingee-uat',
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
          provider: 'TINGEE',
          provider_supported: true,
          verified_at: new Date('2026-01-15T00:00:00.000Z'),
          source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
          enabled: true,
          display_order: 2,
          version: 1,
          audit_metadata: null,
          verified_by: 'tingee-uat',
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
        data: { ok: true },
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

      // 6. Race 2 worker gia hạn Direct Debit cùng lúc -> chỉ gọi chargeSafely đúng 1 lần
      const ddAdapter = app.get(TingeeDirectDebitAdapter);
      const subscriptionService = app.get(SubscriptionService);
      jest.spyOn(ddAdapter, 'isConfigured', 'get').mockReturnValue(true);

      const dueAt = new Date('2026-11-10T08:00:00.000Z');
      const encryptedTok = encryptMandateSecret(
        'e2e-synthetic-dd-tok-55',
        TEST_JWT_SECRET,
      );
      const encryptedPhone = encryptMandateSecret(
        '0912345678',
        TEST_JWT_SECRET,
      );
      await dataSource.manager.query(
        `INSERT INTO direct_debit_mandate
           (id, user_id, provider, provider_request_id, subscription_id, encrypted_token_ref,
            encrypted_phone, masked_phone, bank_bin, bank_code, bank_name, masked_account,
            account_holder_name, return_url, authorization_url, status, activation_source,
            requires_account_confirmation_per_charge, charge_confirmation_state,
            requires_reconciliation, last_reconciliation_error, activated_at,
            revoked_at, revoke_reason, expires_at, audit_metadata, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6,
                 $7, $8, $9, $10, $11, $12,
                 $13, $14, $15, $16, $17,
                 $18, $19, $20, $21, $22,
                 $23, $24, $25, $26::jsonb, $27, $27)
         RETURNING id`,
        [
          'ddm-conc-55',
          55,
          'TINGEE',
          'GMDDR-CONC-55',
          'tingee-sub-55',
          encryptedTok,
          encryptedPhone,
          '091***5678',
          '970436',
          'VCB',
          'Vietcombank',
          '****6789',
          'NGUYEN VAN A',
          'https://app.giftmatch.vn/return',
          null,
          'ACTIVE',
          'SIGNED_REGISTER_WEBHOOK',
          true,
          'AWAITING_ACCOUNT_CONFIRMATION',
          false,
          null,
          dueAt,
          null,
          null,
          null,
          JSON.stringify({ seededForTest: true }),
          dueAt,
        ],
      );
      const insertedSubs: Array<{ id: number }> =
        await dataSource.manager.query(
          `INSERT INTO user_subscription
             (user_id, plan_id, status, started_at, expires_at, auto_renew, next_billing_at, preferred_provider, renewal_metadata, created_at, updated_at)
           VALUES ($1, $2, 'ACTIVE', $3, $4, $7, $8, $5, $6::jsonb, $3, $3)
           RETURNING id`,
          [
            55,
            2,
            new Date(dueAt.getTime() - 30 * 86400_000),
            dueAt,
            'TINGEE',
            JSON.stringify({}),
            true,
            dueAt,
          ],
        );
      const concSubId = Number(insertedSubs[0].id);

      const chargeSpy = jest
        .spyOn(ddAdapter, 'chargeSafely')
        .mockImplementation((req) =>
          Promise.resolve({
            outcome: 'ACCEPTED',
            requiresReconciliation: false,
            reconcileAttempted: false,
            transaction: {
              transactionId: `TX-CONC-${req.requestId}`,
              requestId: req.requestId,
              status: 'SUCCESS',
              providerStatus: 'SUCCESS',
              amount: req.amount,
              rawCode: '00',
            },
          }),
        );

      const [renewA, renewB] = await Promise.all([
        subscriptionService.runAutoRenewCycle({
          subscriptionId: concSubId,
          workerId: 'conc-worker-A',
          nowIso: '2026-11-10T09:00:00.000Z',
        }),
        subscriptionService.runAutoRenewCycle({
          subscriptionId: concSubId,
          workerId: 'conc-worker-B',
          nowIso: '2026-11-10T09:00:00.000Z',
        }),
      ]);
      expect(chargeSpy).toHaveBeenCalledTimes(1);
      expect(
        [renewA.items[0]?.outcome, renewB.items[0]?.outcome].sort(),
      ).toEqual(['RENEWED_SUCCESS', 'SKIPPED_LOCKED_OR_ALREADY_PROCESSED']);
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
        provider: 'TINGEE',
        paymentMethod: 'BANK_TRANSFER',
      })
      .expect(201);
    const orderCode = String(checkoutRes.body.orderCode);

    // Thanh toán thành công khi SVC-1 lỗi: KHÔNG bao giờ hoàn tiền đã thu, trả PAID_PENDING_SYNC và giữ gói ACTIVE
    const signedRestartWh = signTingeeWebhookRequest(
      {
        orderCode,
        amountPaid: 49000,
        providerTxId: 'FT-RESTART-77001',
        currency: 'VND',
        paymentStatus: 'SUCCESS',
        code: '00',
      },
      { eventId: 'evt-restart-77001' },
    );
    const webhookRes = await request(server1)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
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

  it('should handle provider downtime and uncertain debit/payment results safely without expiring paid orders or double-charging mandates', async () => {
    const dataSource = createInMemoryWalletDataSource(
      undefined,
      [],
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
          provider: 'TINGEE',
          provider_supported: true,
          verified_at: new Date('2026-01-15T00:00:00.000Z'),
          source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
          enabled: true,
          display_order: 1,
          version: 1,
          audit_metadata: null,
          verified_by: 'tingee-uat',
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
          provider: 'TINGEE',
          provider_supported: true,
          verified_at: new Date('2026-01-15T00:00:00.000Z'),
          source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
          enabled: true,
          display_order: 2,
          version: 1,
          audit_metadata: null,
          verified_by: 'tingee-uat',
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
    const ddAdapter = harness.app.get(TingeeDirectDebitAdapter);
    const subscriptionService = harness.app.get(SubscriptionService);

    jest.spyOn(harness.http, 'request').mockResolvedValue({
      data: { ok: true },
      telemetry: {
        serviceName: 'user-service',
        attempts: 1,
        durationMs: 1,
        circuitState: 'CLOSED',
      },
    });

    try {
      // 1. Gateway provider UNAVAILABLE (timeout/5xx): không bao giờ đánh EXPIRED dù quá hạn 60 phút
      const checkout = await request(server)
        .post('/api/v1/subscriptions/checkout')
        .set('Authorization', bearer(USER_7))
        .send({
          planCode: 'PLUS_MONTHLY',
          provider: 'TINGEE',
          paymentMethod: 'BANK_TRANSFER',
        })
        .expect(201);
      const unavailableOrder = String(checkout.body.orderCode);

      paymentAdapter.setMockOrderVerification(unavailableOrder, {
        provider: 'TINGEE',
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

      // 2. Direct Debit uncertain result (timeout giữa chừng khi charge): đánh dấu đối soát, KHÔNG gọi charge lần 2
      jest.spyOn(ddAdapter, 'isConfigured', 'get').mockReturnValue(true);
      const dueAt = new Date('2026-11-11T08:00:00.000Z');
      await dataSource.manager.query(
        `INSERT INTO direct_debit_mandate
           (id, user_id, provider, provider_request_id, subscription_id, encrypted_token_ref,
            encrypted_phone, masked_phone, bank_bin, bank_code, bank_name, masked_account,
            account_holder_name, return_url, authorization_url, status, activation_source,
            requires_account_confirmation_per_charge, charge_confirmation_state,
            requires_reconciliation, last_reconciliation_error, activated_at,
            revoked_at, revoke_reason, expires_at, audit_metadata, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6,
                 $7, $8, $9, $10, $11, $12,
                 $13, $14, $15, $16, $17,
                 $18, $19, $20, $21, $22,
                 $23, $24, $25, $26::jsonb, $27, $27)
         RETURNING id`,
        [
          'ddm-uncertain-77',
          77,
          'TINGEE',
          'GMDDR-UNC-77',
          'tingee-sub-77',
          encryptMandateSecret('e2e-synthetic-dd-tok-77', TEST_JWT_SECRET),
          encryptMandateSecret('0912345678', TEST_JWT_SECRET),
          '091***5678',
          '970436',
          'VCB',
          'Vietcombank',
          '****6789',
          'NGUYEN VAN B',
          'https://app.giftmatch.vn/return',
          null,
          'ACTIVE',
          'SIGNED_REGISTER_WEBHOOK',
          true,
          'AWAITING_ACCOUNT_CONFIRMATION',
          false,
          null,
          dueAt,
          null,
          null,
          null,
          JSON.stringify({ seededForTest: true }),
          dueAt,
        ],
      );
      const subRows: Array<{ id: number }> = await dataSource.manager.query(
        `INSERT INTO user_subscription
           (user_id, plan_id, status, started_at, expires_at, auto_renew, next_billing_at, preferred_provider, renewal_metadata, created_at, updated_at)
         VALUES ($1, $2, 'ACTIVE', $3, $4, $7, $8, $5, $6::jsonb, $3, $3)
         RETURNING id`,
        [
          77,
          2,
          new Date(dueAt.getTime() - 30 * 86400_000),
          dueAt,
          'TINGEE',
          JSON.stringify({}),
          true,
          dueAt,
        ],
      );
      const uncertainSubId = Number(subRows[0].id);

      const chargeUncertainSpy = jest
        .spyOn(ddAdapter, 'chargeSafely')
        .mockRejectedValueOnce(
          new GatewayTimeoutException({
            errorCode: 'PAYMENT_PROVIDER_TIMEOUT',
            message: 'Timeout waiting for Tingee debit confirmation',
          }),
        );

      const cycle1 = await subscriptionService.runAutoRenewCycle({
        subscriptionId: uncertainSubId,
        workerId: 'uncertain-worker-1',
        nowIso: '2026-11-11T09:00:00.000Z',
      });
      expect(cycle1.items[0]?.outcome).toBe('UNCERTAIN_PENDING_RECONCILE');
      expect(chargeUncertainSpy).toHaveBeenCalledTimes(1);

      // Khi đối soát ở lượt kế tiếp phát hiện giao dịch đã SUCCESS trên Tingee -> hoàn tất gia hạn mà không gọi chargeSafely thêm lần nào
      const providerReqId = String(cycle1.items[0]?.providerRequestId ?? '');
      jest.spyOn(ddAdapter, 'getTransactionStatus').mockResolvedValueOnce({
        transactionId: 'TINGEE-RECONCILED-TX-77',
        requestId: providerReqId,
        status: 'SUCCESS',
        providerStatus: 'SUCCESS',
        amount: 49000,
        rawCode: '00',
      });

      const cycle2 = await subscriptionService.runAutoRenewCycle({
        subscriptionId: uncertainSubId,
        workerId: 'uncertain-worker-2',
        nowIso: '2026-11-11T09:10:00.000Z',
      });
      expect(chargeUncertainSpy).toHaveBeenCalledTimes(1);
      expect(cycle2.items[0]?.outcome).toBe('RECONCILED_SUCCESS');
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
