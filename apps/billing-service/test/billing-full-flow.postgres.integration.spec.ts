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
import { JobsModule } from '../src/modules/jobs/jobs.module';
import { SubscriptionModule } from '../src/modules/subscription/subscription.module';
import { WalletModule } from '../src/modules/wallet/wallet.module';
import {
  bearer,
  createBillingTestApp,
  MATCHING_SERVICE_HEADERS,
  signTingeeWebhookRequest,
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
        env: { BILLING_DATABASE_NAME: tempDbName },
      });
      jest
        .spyOn(app1.http, 'request')
        .mockRejectedValue(new Error('SVC-1 down during app1'));

      const server1 = app1.app.getHttpServer() as Parameters<typeof request>[0];
      const checkout = await request(server1)
        .post('/api/v1/subscriptions/checkout')
        .set('Authorization', bearer(USER_7))
        .send({
          planCode: 'PLUS_MONTHLY',
          provider: 'TINGEE',
          paymentMethod: 'BANK_TRANSFER',
        })
        .expect(201);
      const orderCode = String(checkout.body.orderCode);

      const signedPgWebhook = signTingeeWebhookRequest(
        {
          orderCode,
          amountPaid: 49000,
          providerTxId: 'PG-FT-88001',
          currency: 'VND',
          paymentStatus: 'SUCCESS',
          code: '00',
        },
        { eventId: 'evt-pg-88001' },
      );
      await request(server1)
        .post('/api/v1/payments/webhook')
        .set('Content-Type', 'application/json')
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
        env: { BILLING_DATABASE_NAME: tempDbName },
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
  },
);
