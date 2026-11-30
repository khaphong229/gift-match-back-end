import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BillingHealthController } from '../src/billing-health.controller';
import { BillingAuthModule } from '../src/common/auth/billing-auth.module';
import { buildDatabaseConfig } from '../src/config/database.config';
import {
  BILLING_ENTITY_GLOB,
  BILLING_MIGRATION_GLOB,
  BILLING_MIGRATIONS_TABLE,
} from '../src/database/typeorm-config.service';
import { AdminReportingModule } from '../src/modules/admin-reporting/admin-billing-reporting.module';
import { IntegrationModule } from '../src/modules/integration/integration.module';
import { BillingJobsRepository } from '../src/modules/jobs/billing-jobs.repository';
import { BillingJobsService } from '../src/modules/jobs/billing-jobs.service';
import { JobsModule } from '../src/modules/jobs/jobs.module';
import { PayosPayoutAdapter } from '../src/modules/payments/adapters/payos-payout.adapter';
import { PAYOS_CLIENT, PayosClient } from '../src/modules/payos/payos.client';
import { SubscriptionModule } from '../src/modules/subscription/subscription.module';
import { WalletModule } from '../src/modules/wallet/wallet.module';
import {
  bearer,
  createBillingTestApp,
  MATCHING_SERVICE_HEADERS,
  signPayosPaymentWebhookRequest,
  TEST_PAYOS_API_KEY,
  TEST_PAYOS_CHECKSUM_KEY,
  TEST_PAYOS_CLIENT_ID,
  TEST_PAYOS_PAYOUT_API_KEY,
  TEST_PAYOS_PAYOUT_CHECKSUM_KEY,
  TEST_PAYOS_PAYOUT_CLIENT_ID,
  USER_7,
} from './billing-test-app';

/**
 * [INTEGRATION — REAL POSTGRESQL DISPOSABLE DB]
 * Chỉ chạy khi BILLING_DB_FULL_E2E_TEST === 'true' và PostgreSQL local/CI đang lắng nghe.
 * Tạo DB tạm riêng biệt (billing_e2e_test_<timestamp>), nạp DDL từ docker/postgres/init-multi-db.sql,
 * thực thi toàn bộ 23 migrations (M001..M023), kiểm chứng khóa dòng FOR UPDATE / UNIQUE / restart persistence,
 * và xóa sạch DB tạm trong afterAll — tuyệt đối KHÔNG ghi hay sửa billing_db hoặc DB production.
 */
const runPgFullE2E = process.env.BILLING_DB_FULL_E2E_TEST === 'true';
if (runPgFullE2E) {
  loadDotenv({ quiet: true });
}
const describePgFullE2E = runPgFullE2E ? describe : describe.skip;

const DDL_PATH = resolve(
  __dirname,
  '../../../docker/postgres/init-multi-db.sql',
);
const ALLOWED_DISPOSABLE_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  'postgres',
]);

function extractBillingDdlSection(): string {
  const sql = readFileSync(DDL_PATH, 'utf8').replace(/\r\n/g, '\n');
  const section = sql.split('\\connect billing_db')[1];
  if (!section) {
    throw new Error(
      'Không tìm thấy section billing_db trong init-multi-db.sql',
    );
  }
  return section;
}

describePgFullE2E(
  '[INTEGRATION - REAL POSTGRESQL] Billing Full-Flow, Row-Lock Concurrency & Restart Persistence (Disposable DB)',
  () => {
    jest.setTimeout(90000);

    const tempDbName = `billing_e2e_test_${Date.now()}`;
    let adminDs: DataSource;
    let testDs: DataSource;

    beforeAll(async () => {
      const dbConfig = buildDatabaseConfig(process.env);
      if (
        !ALLOWED_DISPOSABLE_HOSTS.has(dbConfig.host) &&
        process.env.BILLING_ALLOW_DISPOSABLE_DB_ON_HOST !== 'true'
      ) {
        throw new Error(
          `Từ chối tạo disposable DB trên host không phải local/CI (${dbConfig.host}) để bảo vệ DB dùng chung/production.`,
        );
      }

      adminDs = new DataSource({
        type: 'postgres',
        host: dbConfig.host,
        port: dbConfig.port,
        username: dbConfig.username,
        password: dbConfig.password,
        database: 'postgres',
        synchronize: false,
      });
      await adminDs.initialize();
      await adminDs.query(`CREATE DATABASE "${tempDbName}"`);

      testDs = new DataSource({
        type: 'postgres',
        host: dbConfig.host,
        port: dbConfig.port,
        username: dbConfig.username,
        password: dbConfig.password,
        database: tempDbName,
        entities: [BILLING_ENTITY_GLOB],
        migrations: [BILLING_MIGRATION_GLOB],
        migrationsTableName: BILLING_MIGRATIONS_TABLE,
        synchronize: false,
        extra: { max: 10, options: '-c timezone=UTC' },
      });
      await testDs.initialize();
      await testDs.query(extractBillingDdlSection());
      await testDs.runMigrations({ transaction: 'each' });
    });

    afterAll(async () => {
      if (testDs?.isInitialized) {
        await testDs.destroy();
      }
      if (adminDs?.isInitialized) {
        await adminDs.query(
          `DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`,
        );
        await adminDs.destroy();
      }
    });

    it('should apply all 23 Billing migrations cleanly on disposable PostgreSQL and serve Swagger /docs', async () => {
      const executedMigrations: Array<{ name: string }> = await testDs.query(
        `SELECT name FROM ${BILLING_MIGRATIONS_TABLE} ORDER BY id ASC`,
      );
      expect(executedMigrations.length).toBeGreaterThanOrEqual(23);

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
        dataSource: testDs,
        enableSwagger: true,
        env: {
          BILLING_DATABASE_NAME: tempDbName,
          BILLING_VOUCHER_ENCRYPTION_KEY:
            'billing-test-only-pg-voucher-key-2026-safe!!',
        },
      });

      try {
        const server = harness.app.getHttpServer() as Parameters<
          typeof request
        >[0];
        const health = await request(server).get('/health').expect(200);
        expect(health.body.status).toBe('ok');
        expect(health.body.database).toBe(tempDbName);

        const docsJson = await request(server).get('/docs/json').expect(200);
        expect(
          Object.keys(docsJson.body.paths as object).length,
        ).toBeGreaterThan(50);
      } finally {
        await harness.app.close();
      }
    });

    it('should enforce real PostgreSQL FOR UPDATE row locks, UNIQUE constraints, and distributed job lease locks under concurrency', async () => {
      const harness = await createBillingTestApp({
        imports: [
          BillingAuthModule,
          IntegrationModule,
          AdminReportingModule,
          SubscriptionModule,
          WalletModule,
          JobsModule,
        ],
        dataSource: testDs,
        env: {
          BILLING_DATABASE_NAME: tempDbName,
          BILLING_VOUCHER_ENCRYPTION_KEY:
            'billing-test-only-pg-voucher-key-2026-safe!!',
        },
      });
      const server = harness.app.getHttpServer() as Parameters<
        typeof request
      >[0];

      try {
        // 1. Đua 5 check-in đồng thời trên PostgreSQL thật -> UNIQUE(user_id, checkin_date) + FOR UPDATE chỉ cho 1 thắng
        const checkins = await Promise.all(
          Array.from({ length: 5 }, () =>
            request(server)
              .post('/api/v1/wallet/checkin')
              .set('Authorization', bearer(USER_7))
              .send({}),
          ),
        );
        expect(checkins.filter((r) => r.status === 200).length).toBe(1);
        expect(checkins.filter((r) => r.status === 409).length).toBe(4);

        // 2. Đua trừ Coin đồng thời trên user 2 (seed có 500 Coin): 2 lệnh trừ 300 Coin -> đúng 1 thành công, 1 trả 400
        const deducts = await Promise.all([
          request(server)
            .post('/api/v1/wallet/deduct')
            .set(MATCHING_SERVICE_HEADERS)
            .send({
              userId: 2,
              amount: 300,
              reasonCode: 'MATCHING_DEDUCT',
              refId: 'pg-race-1',
              idempotencyKey: 'pg-race-deduct-1',
            }),
          request(server)
            .post('/api/v1/wallet/deduct')
            .set(MATCHING_SERVICE_HEADERS)
            .send({
              userId: 2,
              amount: 300,
              reasonCode: 'MATCHING_DEDUCT',
              refId: 'pg-race-2',
              idempotencyKey: 'pg-race-deduct-2',
            }),
        ]);
        expect(deducts.map((r) => r.status).sort((a, b) => a - b)).toEqual([
          200, 400,
        ]);

        // 3. Khóa phân tán billing_job_lock trên PostgreSQL thật
        const jobsRepo = harness.app.get(BillingJobsRepository);
        const now = new Date();
        const [lockA, lockB] = await Promise.all([
          jobsRepo.acquireJobLock(testDs.manager, {
            jobName: 'PAYMENT_RECONCILIATION',
            workerId: 'pg-worker-A',
            now,
            lockedUntil: new Date(now.getTime() + 60_000),
          }),
          jobsRepo.acquireJobLock(testDs.manager, {
            jobName: 'PAYMENT_RECONCILIATION',
            workerId: 'pg-worker-B',
            now,
            lockedUntil: new Date(now.getTime() + 60_000),
          }),
        ]);
        expect([lockA.acquired, lockB.acquired].sort()).toEqual([false, true]);
      } finally {
        await harness.app.close();
      }
    });

    it('should persist paid subscription and outbox state across NestJS restart on real PostgreSQL', async () => {
      const app1 = await createBillingTestApp({
        imports: [
          BillingAuthModule,
          IntegrationModule,
          SubscriptionModule,
          WalletModule,
          JobsModule,
        ],
        dataSource: testDs,
        env: {
          BILLING_DATABASE_NAME: tempDbName,
          PAYOS_CLIENT_ID: TEST_PAYOS_CLIENT_ID,
          PAYOS_API_KEY: TEST_PAYOS_API_KEY,
          PAYOS_CHECKSUM_KEY: TEST_PAYOS_CHECKSUM_KEY,
        },
      });
      const payosClient1 = app1.app.get<PayosClient>(PAYOS_CLIENT);
      jest
        .spyOn(payosClient1, 'createPaymentRequest')
        .mockImplementation((req) =>
          Promise.resolve({
            bin: '970422',
            accountNumber: '0000123456789',
            accountName: 'GIFTMATCH PAYOS',
            amount: req.amount,
            description: req.description,
            orderCode: req.orderCode,
            currency: 'VND',
            paymentLinkId: `payos-pg-link-${req.orderCode}`,
            status: 'PENDING',
            checkoutUrl: `https://pay.payos.vn/web/payos-pg-link-${req.orderCode}`,
            qrCode: `000201010212${req.orderCode}`,
          }),
        );
      jest
        .spyOn(app1.http, 'request')
        .mockRejectedValue(new Error('SVC-1 down during app1'));

      const server1 = app1.app.getHttpServer() as Parameters<typeof request>[0];
      const checkout = await request(server1)
        .post('/api/v1/subscriptions/checkout')
        .set('Authorization', bearer(USER_7))
        .send({
          planCode: 'PLUS_MONTHLY',
          provider: 'PAYOS',
          paymentMethod: 'BANK_TRANSFER',
        })
        .expect(201);
      const orderCode = String(checkout.body.orderCode);
      const payosOrderCode = Number(checkout.body.payosOrderCode);

      const signedPgWebhook = signPayosPaymentWebhookRequest({
        orderCode: payosOrderCode,
        amount: 53900,
        description: `GIFTMATCH PLUS ${orderCode}`,
        accountNumber: '0000123456789',
        reference: 'PG-FT-88001',
        transactionDateTime: '2026-11-27 10:30:00',
        currency: 'VND',
        paymentLinkId: `payos-pg-link-${payosOrderCode}`,
        code: '00',
        desc: 'success',
      });
      await request(server1)
        .post('/api/v1/payments/payos/webhook')
        .set(signedPgWebhook.headers)
        .send(signedPgWebhook.rawBody)
        .expect(200);

      await app1.app.close();

      const app2 = await createBillingTestApp({
        imports: [
          BillingAuthModule,
          IntegrationModule,
          SubscriptionModule,
          WalletModule,
          JobsModule,
        ],
        dataSource: testDs,
        env: {
          BILLING_DATABASE_NAME: tempDbName,
          PAYOS_CLIENT_ID: TEST_PAYOS_CLIENT_ID,
          PAYOS_API_KEY: TEST_PAYOS_API_KEY,
          PAYOS_CHECKSUM_KEY: TEST_PAYOS_CHECKSUM_KEY,
        },
      });
      try {
        const server2 = app2.app.getHttpServer() as Parameters<
          typeof request
        >[0];
        const me = await request(server2)
          .get('/api/v1/subscriptions/me')
          .set('Authorization', bearer(USER_7))
          .expect(200);
        expect(me.body.tier).toBe('PLUS');
      } finally {
        await app2.app.close();
      }
    });

    it('should execute PAYOUT_RECONCILIATION, PAYMENT_RECONCILIATION, and OUTBOX_RETRY_SYNC on real PostgreSQL idempotently without duplicate transfers', async () => {
      const harness = await createBillingTestApp({
        imports: [
          BillingAuthModule,
          IntegrationModule,
          AdminReportingModule,
          SubscriptionModule,
          WalletModule,
          JobsModule,
        ],
        dataSource: testDs,
        env: {
          BILLING_DATABASE_NAME: tempDbName,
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

      try {
        const jobsService = harness.app.get(BillingJobsService);
        const payoutAdapter = harness.app.get(PayosPayoutAdapter);

        jest.spyOn(payoutAdapter, 'isConfigured', 'get').mockReturnValue(true);
        const initiateSpy = jest
          .spyOn(payoutAdapter, 'createPayout')
          .mockRejectedValue(
            new Error('Should never initiate real or duplicate bank transfer'),
          );
        const inquireSpy = jest
          .spyOn(payoutAdapter, 'inquirePayout')
          .mockResolvedValue({
            found: true,
            status: 'SUCCEEDED',
            payoutId: 'payos-pg-payout-9901',
            referenceId: 'wd_payout_pg_91',
            providerTxId: 'PAYOS-PG-PAYOUT-9901',
            amount: 50000,
            errorCode: null,
            errorMessage: null,
            completedAt: new Date(),
            rawPayload: { status: 'COMPLETED' },
          });

        // 1. Tạo dữ liệu rút tiền đang PROCESSING_PAYOUT + coin_payout_transaction PROCESSING trên DB tạm
        await testDs.query(
          'INSERT INTO user_wallet (user_id, coin_balance) VALUES (91, 200) ON CONFLICT (user_id) DO NOTHING',
        );
        await testDs.query(
          'UPDATE user_wallet SET coin_balance = 200, locked_coin = 50, version = version + 1 WHERE user_id = 91',
        );
        const quoteRows: Array<{ id: string }> = await testDs.query(`
          INSERT INTO coin_conversion_quote (
            user_id, rate_version, coin_amount, coin_unit, vnd_unit,
            gross_vnd, fee_vnd, net_vnd, rule_effective_at, expires_at
          )
          VALUES (91, 1, 50, 1, 1000, 50000, 0, 50000, now(), now() + interval '10 minutes')
          RETURNING id
        `);
        const reservationRows: Array<{ id: string }> = await testDs.query(`
          INSERT INTO coin_reservation (user_id, amount, status, purpose, idempotency_key)
          VALUES (91, 50, 'ACTIVE', 'WITHDRAWAL', 'pg-payout-reconcile-res-91')
          RETURNING id
        `);
        const withdrawalRows: Array<{ id: string }> = await testDs.query(
          `INSERT INTO coin_withdrawal_request (
             user_id, quote_id, bank_account_id, reservation_id,
             coin_amount, gross_vnd, fee_vnd, net_vnd, status,
             bank_account_snapshot
           )
           VALUES (
             91, $1, uuid_generate_v4(), $2,
             50, 50000, 0, 50000, 'PROCESSING_PAYOUT',
             '{"bankBIN":"970422","bankName":"MB Bank","accountName":"NGUYEN VAN A","maskedAccount":"****8888"}'::jsonb
           )
           RETURNING id`,
          [quoteRows[0].id, reservationRows[0].id],
        );
        const withdrawalId = withdrawalRows[0].id;

        await testDs.query(
          `INSERT INTO coin_payout_transaction (
             withdrawal_id, user_id, provider, provider_tx_id, amount_vnd, status,
             beneficiary_snapshot, provider_payload, idempotency_key, initiated_at
           )
           VALUES (
             $1, 91, 'PAYOS', 'payos-pg-payout-9901', 50000, 'PROCESSING',
             '{"bankBIN":"970422","maskedAccount":"****8888"}'::jsonb,
             '{"payoutId":"payos-pg-payout-9901","referenceId":"wd_payout_pg_91"}'::jsonb,
             'wd_payout_pg_91',
             now()
           )`,
          [withdrawalId],
        );

        // 2. Xóa hạn lease từ test concurrency trước đó rồi chạy cả 3 job nền trên PostgreSQL thật
        await testDs.query(
          "UPDATE billing_job_lock SET locked_until = now() - interval '1 minute' WHERE job_name = 'PAYMENT_RECONCILIATION'",
        );
        const paymentJob = await jobsService.runJob({
          jobName: 'PAYMENT_RECONCILIATION',
          workerId: 'pg-test-payment-worker',
        });
        expect(paymentJob.executionStatus).toBe('COMPLETED');

        const outboxJob = await jobsService.runJob({
          jobName: 'OUTBOX_RETRY_SYNC',
          workerId: 'pg-test-outbox-worker',
        });
        expect(outboxJob.executionStatus).toBe('COMPLETED');

        const payoutJob1 = await jobsService.runJob({
          jobName: 'PAYOUT_RECONCILIATION',
          workerId: 'pg-test-payout-worker-1',
        });
        expect(payoutJob1.executionStatus).toBe('COMPLETED');
        expect(payoutJob1.summary).toMatchObject({
          inquiredCount: 1,
          settledPaidCount: 1,
          errorCount: 0,
        });
        expect(inquireSpy).toHaveBeenCalledTimes(1);
        expect(initiateSpy).not.toHaveBeenCalled();

        // Kiểm chứng ví bị trừ đúng 1 lần và coin_ledger.metadata được ghi chuẩn xác
        const walletAfter1: Array<{
          coin_balance: number;
          locked_coin: number;
          available_coin: number;
        }> = await testDs.query(
          'SELECT coin_balance, locked_coin, available_coin FROM user_wallet WHERE user_id = 91',
        );
        expect(walletAfter1[0]).toEqual({
          coin_balance: 150,
          locked_coin: 0,
          available_coin: 150,
        });

        const ledgerAfter1: Array<{
          amount: number;
          reason_code: string;
          metadata: Record<string, unknown> | null;
        }> = await testDs.query(
          "SELECT amount, reason_code, metadata FROM coin_ledger WHERE user_id = 91 AND reason_code = 'COIN_WITHDRAWAL'",
        );
        expect(ledgerAfter1).toHaveLength(1);
        expect(Number(ledgerAfter1[0].amount)).toBe(-50);
        expect(ledgerAfter1[0].metadata).toMatchObject({
          withdrawalId,
          bankTransferReference: 'PAYOS-PG-PAYOUT-9901',
        });

        const auditRows: Array<{
          actor_type: string;
          action: string;
        }> = await testDs.query(
          "SELECT actor_type, action FROM billing_audit_log WHERE action = 'SETTLE_PAYOS_AUTO_PAYOUT_PAID'",
        );
        expect(auditRows).toEqual([
          {
            actor_type: 'SYSTEM_JOB',
            action: 'SETTLE_PAYOS_AUTO_PAYOUT_PAID',
          },
        ]);

        // 3. Cho hết hạn lease nội bộ rồi chạy lại PAYOUT_RECONCILIATION lần 2 -> idempotent tuyệt đối
        await testDs.query(
          "UPDATE withdrawal_auto_reject_job_lease SET lease_until = now() - interval '1 minute' WHERE job_name = 'PAYOS_PAYOUT_RECONCILIATION'",
        );
        const payoutJob2 = await jobsService.runJob({
          jobName: 'PAYOUT_RECONCILIATION',
          workerId: 'pg-test-payout-worker-2',
        });
        expect(payoutJob2.executionStatus).toBe('COMPLETED');
        expect(payoutJob2.summary).toMatchObject({
          inquiredCount: 0,
          settledPaidCount: 0,
          dispatchedApprovedCount: 0,
          errorCount: 0,
        });
        expect(inquireSpy).toHaveBeenCalledTimes(1);
        expect(initiateSpy).not.toHaveBeenCalled();
      } finally {
        await harness.app.close();
      }
    });
  },
);
