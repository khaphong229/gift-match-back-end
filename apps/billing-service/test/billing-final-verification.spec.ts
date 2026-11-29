import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { getMetadataArgsStorage } from 'typeorm';
import { BillingHealthController } from '../src/billing-health.controller';
import { BillingAuthModule } from '../src/common/auth/billing-auth.module';
import { buildDatabaseConfig } from '../src/config/database.config';
import {
  BILLING_MIGRATIONS_TABLE,
  buildBillingTypeOrmOptions,
} from '../src/database/typeorm-config.service';
import { AdminReportingModule } from '../src/modules/admin-reporting/admin-billing-reporting.module';
import { BILLING_ENTITIES } from '../src/modules/billing-entities';
import { IntegrationModule } from '../src/modules/integration/integration.module';
import { JobsModule } from '../src/modules/jobs/jobs.module';
import { SubscriptionModule } from '../src/modules/subscription/subscription.module';
import { WalletModule } from '../src/modules/wallet/wallet.module';
import {
  createBillingTestApp,
  createInMemoryWalletDataSource,
} from './billing-test-app';

jest.setTimeout(180000);

interface OpenApiOperationObject {
  tags?: string[];
  summary?: string;
  responses?: Record<string, unknown>;
}

type HttpVerb = 'get' | 'post' | 'put' | 'patch' | 'delete';

interface OpenApiPathItem {
  get?: OpenApiOperationObject;
  post?: OpenApiOperationObject;
  put?: OpenApiOperationObject;
  patch?: OpenApiOperationObject;
  delete?: OpenApiOperationObject;
}

interface OpenApiDocumentShape {
  openapi?: string;
  paths: Record<string, OpenApiPathItem>;
}

const EXPECTED_BILLING_ENDPOINTS: ReadonlyArray<{
  reqId: string;
  method: Uppercase<HttpVerb>;
  openApiPath: string;
}> = [
  // Health (outside /api/v1)
  { reqId: 'H01', method: 'GET', openApiPath: '/health' },

  // S01–S16: Subscriptions & User Payments + Signed Webhooks + Internal Renewal
  { reqId: 'S01', method: 'GET', openApiPath: '/api/v1/subscriptions/plans' },
  { reqId: 'S02', method: 'GET', openApiPath: '/api/v1/subscriptions/me' },
  {
    reqId: 'S03',
    method: 'POST',
    openApiPath: '/api/v1/subscriptions/checkout',
  },
  {
    reqId: 'S04',
    method: 'GET',
    openApiPath: '/api/v1/subscriptions/checkout/{orderId}',
  },
  {
    reqId: 'S05',
    method: 'GET',
    openApiPath: '/api/v1/subscriptions/direct-debit/banks',
  },
  {
    reqId: 'S06',
    method: 'POST',
    openApiPath: '/api/v1/subscriptions/direct-debit/authorize',
  },
  {
    reqId: 'S07',
    method: 'GET',
    openApiPath: '/api/v1/subscriptions/direct-debit/status',
  },
  {
    reqId: 'S08',
    method: 'POST',
    openApiPath: '/api/v1/subscriptions/direct-debit/unlink',
  },
  { reqId: 'S09', method: 'POST', openApiPath: '/api/v1/subscriptions/trial' },
  {
    reqId: 'S10',
    method: 'POST',
    openApiPath: '/api/v1/subscriptions/change-plan',
  },
  {
    reqId: 'S11',
    method: 'POST',
    openApiPath: '/api/v1/subscriptions/cancel',
  },
  {
    reqId: 'S12',
    method: 'PATCH',
    openApiPath: '/api/v1/subscriptions/auto-renew',
  },
  {
    reqId: 'S13',
    method: 'PATCH',
    openApiPath: '/api/v1/subscriptions/payment-method',
  },
  { reqId: 'S14', method: 'GET', openApiPath: '/api/v1/payments/history' },
  {
    reqId: 'S15',
    method: 'GET',
    openApiPath: '/api/v1/payments/{paymentId}/receipt',
  },
  {
    reqId: 'S16',
    method: 'GET',
    openApiPath: '/api/v1/payments/{paymentId}/status',
  },
  {
    reqId: 'WH01',
    method: 'POST',
    openApiPath: '/api/v1/payments/tingee/gateway-webhook',
  },
  {
    reqId: 'WH02',
    method: 'POST',
    openApiPath: '/api/v1/payments/tingee/direct-debit-webhook',
  },
  { reqId: 'WH03', method: 'POST', openApiPath: '/api/v1/payments/webhook' },
  {
    reqId: 'WH04',
    method: 'POST',
    openApiPath: '/api/v1/payments/tingee/payout-webhook',
  },
  {
    reqId: 'D5-RENEW',
    method: 'POST',
    openApiPath: '/api/v1/internal/subscriptions/renew',
  },

  // W01–W07: Wallet, Ledger, Check-in, Lucky Spin & Product Views
  { reqId: 'W01', method: 'GET', openApiPath: '/api/v1/wallet' },
  { reqId: 'W02', method: 'GET', openApiPath: '/api/v1/wallet/ledger' },
  {
    reqId: 'W03A',
    method: 'GET',
    openApiPath: '/api/v1/wallet/checkin/status',
  },
  { reqId: 'W03B', method: 'POST', openApiPath: '/api/v1/wallet/checkin' },
  {
    reqId: 'W04A',
    method: 'GET',
    openApiPath: '/api/v1/wallet/lucky-spin/config',
  },
  {
    reqId: 'W04B',
    method: 'GET',
    openApiPath: '/api/v1/wallet/lucky-spin/rewards',
  },
  {
    reqId: 'W05A',
    method: 'POST',
    openApiPath: '/api/v1/wallet/lucky-spin',
  },
  {
    reqId: 'W05B',
    method: 'GET',
    openApiPath: '/api/v1/wallet/lucky-spin/history',
  },
  {
    reqId: 'W06',
    method: 'POST',
    openApiPath: '/api/v1/wallet/product-views/start',
  },
  {
    reqId: 'W07',
    method: 'POST',
    openApiPath: '/api/v1/wallet/product-views/{sessionId}/complete',
  },

  // V01–V05: Reward Videos
  { reqId: 'V01', method: 'GET', openApiPath: '/api/v1/videos/feed' },
  {
    reqId: 'V01M',
    method: 'GET',
    openApiPath: '/api/v1/videos/media/{assetName}',
  },
  {
    reqId: 'V02',
    method: 'POST',
    openApiPath: '/api/v1/videos/{videoId}/view-sessions',
  },
  {
    reqId: 'V03',
    method: 'POST',
    openApiPath: '/api/v1/videos/view-sessions/{sessionId}/heartbeat',
  },
  {
    reqId: 'V04',
    method: 'POST',
    openApiPath: '/api/v1/videos/view-sessions/{sessionId}/claim',
  },
  {
    reqId: 'V05',
    method: 'GET',
    openApiPath: '/api/v1/wallet/video-rewards/status',
  },

  // R01–R03 + Internal Referral Eligible Event
  { reqId: 'R01', method: 'GET', openApiPath: '/api/v1/referrals/me' },
  { reqId: 'R02', method: 'POST', openApiPath: '/api/v1/referrals/apply' },
  { reqId: 'R03', method: 'GET', openApiPath: '/api/v1/referrals/history' },
  {
    reqId: 'D5-REF',
    method: 'POST',
    openApiPath: '/api/v1/internal/referrals/eligible-event',
  },

  // C01–C02: Coin Conversion
  {
    reqId: 'C01',
    method: 'GET',
    openApiPath: '/api/v1/wallet/conversion-rate',
  },
  {
    reqId: 'C02',
    method: 'POST',
    openApiPath: '/api/v1/wallet/conversion/quote',
  },

  // B01–B05: User Bank Accounts, Provider Verification & Allowed Banks
  {
    reqId: 'B04',
    method: 'GET',
    openApiPath: '/api/v1/wallet/bank-accounts/supported-banks',
  },
  { reqId: 'B01', method: 'GET', openApiPath: '/api/v1/wallet/bank-accounts' },
  {
    reqId: 'B02',
    method: 'POST',
    openApiPath: '/api/v1/wallet/bank-accounts',
  },
  {
    reqId: 'B05',
    method: 'POST',
    openApiPath: '/api/v1/wallet/bank-accounts/{id}/verify',
  },
  {
    reqId: 'B03',
    method: 'DELETE',
    openApiPath: '/api/v1/wallet/bank-accounts/{id}',
  },

  // X01–X03: User Withdrawals
  { reqId: 'X01', method: 'POST', openApiPath: '/api/v1/wallet/withdrawals' },
  { reqId: 'X02', method: 'GET', openApiPath: '/api/v1/wallet/withdrawals' },
  {
    reqId: 'X03',
    method: 'GET',
    openApiPath: '/api/v1/wallet/withdrawals/{id}',
  },

  // Q01–Q04: Vouchers
  { reqId: 'Q01', method: 'GET', openApiPath: '/api/v1/vouchers' },
  { reqId: 'Q02', method: 'GET', openApiPath: '/api/v1/vouchers/me' },
  { reqId: 'Q03', method: 'GET', openApiPath: '/api/v1/vouchers/{id}' },
  {
    reqId: 'Q04',
    method: 'POST',
    openApiPath: '/api/v1/vouchers/{id}/redeem',
  },

  // D5: Inter-Service Saga & Events (SVC-3 & SVC-1)
  { reqId: 'D5-DEDUCT', method: 'POST', openApiPath: '/api/v1/wallet/deduct' },
  { reqId: 'D5-REFUND', method: 'POST', openApiPath: '/api/v1/wallet/refund' },
  {
    reqId: 'D5-CHECKIN-STATUS',
    method: 'POST',
    openApiPath: '/api/v1/wallet/checkin/today-status',
  },
  {
    reqId: 'D5-RECIP',
    method: 'POST',
    openApiPath: '/api/v1/wallet/events/recipient-completed',
  },

  // A01–A42 + Admin Reporting & Ops Resilience Addenda (50 Admin Endpoints)
  {
    reqId: 'A01',
    method: 'GET',
    openApiPath: '/api/v1/admin/subscription-plans',
  },
  {
    reqId: 'A02',
    method: 'POST',
    openApiPath: '/api/v1/admin/subscription-plans',
  },
  {
    reqId: 'A03',
    method: 'PATCH',
    openApiPath: '/api/v1/admin/subscription-plans/{id}',
  },
  {
    reqId: 'A04',
    method: 'GET',
    openApiPath: '/api/v1/admin/direct-debit/banks',
  },
  {
    reqId: 'A05',
    method: 'POST',
    openApiPath: '/api/v1/admin/direct-debit/banks',
  },
  {
    reqId: 'A06',
    method: 'POST',
    openApiPath: '/api/v1/admin/direct-debit/banks/sync',
  },
  {
    reqId: 'A07',
    method: 'PATCH',
    openApiPath: '/api/v1/admin/direct-debit/banks/{id}',
  },
  { reqId: 'A04B', method: 'GET', openApiPath: '/api/v1/admin/banks' },
  { reqId: 'A05B', method: 'POST', openApiPath: '/api/v1/admin/banks' },
  { reqId: 'A06B', method: 'POST', openApiPath: '/api/v1/admin/banks/bulk' },
  { reqId: 'A07B', method: 'PATCH', openApiPath: '/api/v1/admin/banks/{id}' },
  { reqId: 'A07C', method: 'DELETE', openApiPath: '/api/v1/admin/banks/{id}' },
  { reqId: 'A08', method: 'GET', openApiPath: '/api/v1/admin/coin-settings' },
  { reqId: 'A09', method: 'PUT', openApiPath: '/api/v1/admin/coin-settings' },
  {
    reqId: 'A10',
    method: 'GET',
    openApiPath: '/api/v1/admin/coin-conversion-rules',
  },
  {
    reqId: 'A11',
    method: 'POST',
    openApiPath: '/api/v1/admin/coin-conversion-rules',
  },
  {
    reqId: 'A12',
    method: 'GET',
    openApiPath: '/api/v1/admin/withdrawal-settings',
  },
  {
    reqId: 'A13',
    method: 'PUT',
    openApiPath: '/api/v1/admin/withdrawal-settings',
  },
  {
    reqId: 'A14',
    method: 'GET',
    openApiPath: '/api/v1/admin/lucky-spin/config',
  },
  {
    reqId: 'A15',
    method: 'PUT',
    openApiPath: '/api/v1/admin/lucky-spin/config',
  },
  {
    reqId: 'A16',
    method: 'GET',
    openApiPath: '/api/v1/admin/lucky-spin/rewards',
  },
  {
    reqId: 'A17',
    method: 'POST',
    openApiPath: '/api/v1/admin/lucky-spin/rewards',
  },
  {
    reqId: 'A18',
    method: 'PATCH',
    openApiPath: '/api/v1/admin/lucky-spin/rewards/{id}',
  },
  {
    reqId: 'A19',
    method: 'DELETE',
    openApiPath: '/api/v1/admin/lucky-spin/rewards/{id}',
  },
  {
    reqId: 'A20',
    method: 'POST',
    openApiPath: '/api/v1/admin/lucky-spin/publish',
  },
  {
    reqId: 'A21',
    method: 'GET',
    openApiPath: '/api/v1/admin/lucky-spin/statistics',
  },
  {
    reqId: 'A21W',
    method: 'POST',
    openApiPath: '/api/v1/admin/lucky-spin/wheels',
  },
  {
    reqId: 'A21D',
    method: 'DELETE',
    openApiPath: '/api/v1/admin/lucky-spin/wheels/{configVersion}',
  },
  { reqId: 'A22', method: 'GET', openApiPath: '/api/v1/admin/reward-videos' },
  {
    reqId: 'A23U',
    method: 'POST',
    openApiPath: '/api/v1/admin/reward-videos/upload',
  },
  {
    reqId: 'A23T',
    method: 'POST',
    openApiPath: '/api/v1/admin/reward-videos/upload-thumbnail',
  },
  { reqId: 'A23', method: 'POST', openApiPath: '/api/v1/admin/reward-videos' },
  {
    reqId: 'A24',
    method: 'PATCH',
    openApiPath: '/api/v1/admin/reward-videos/{videoId}',
  },
  {
    reqId: 'A24D',
    method: 'DELETE',
    openApiPath: '/api/v1/admin/reward-videos/{videoId}',
  },
  {
    reqId: 'A25',
    method: 'GET',
    openApiPath: '/api/v1/admin/video-reward-settings',
  },
  {
    reqId: 'A26',
    method: 'PUT',
    openApiPath: '/api/v1/admin/video-reward-settings',
  },
  { reqId: 'A27', method: 'GET', openApiPath: '/api/v1/admin/withdrawals' },
  {
    reqId: 'A28',
    method: 'GET',
    openApiPath: '/api/v1/admin/withdrawals/{id}',
  },
  {
    reqId: 'A29',
    method: 'POST',
    openApiPath: '/api/v1/admin/withdrawals/{id}/approve',
  },
  {
    reqId: 'A30',
    method: 'POST',
    openApiPath: '/api/v1/admin/withdrawals/{id}/reject',
  },
  {
    reqId: 'A31',
    method: 'POST',
    openApiPath: '/api/v1/admin/withdrawals/{id}/start-payout',
  },
  {
    reqId: 'A32',
    method: 'POST',
    openApiPath: '/api/v1/admin/withdrawals/{id}/mark-paid',
  },
  {
    reqId: 'A33',
    method: 'POST',
    openApiPath: '/api/v1/admin/withdrawals/auto-reject-expired',
  },
  { reqId: 'A34', method: 'GET', openApiPath: '/api/v1/admin/vouchers' },
  {
    reqId: 'A34D',
    method: 'GET',
    openApiPath: '/api/v1/admin/vouchers/{id}',
  },
  { reqId: 'A35', method: 'POST', openApiPath: '/api/v1/admin/vouchers' },
  {
    reqId: 'A36',
    method: 'PATCH',
    openApiPath: '/api/v1/admin/vouchers/{id}',
  },
  {
    reqId: 'A36X',
    method: 'DELETE',
    openApiPath: '/api/v1/admin/vouchers/{id}',
  },
  {
    reqId: 'A37',
    method: 'POST',
    openApiPath: '/api/v1/admin/vouchers/{id}/codes/import',
  },
  {
    reqId: 'A38',
    method: 'GET',
    openApiPath: '/api/v1/admin/voucher-redemptions',
  },
  {
    reqId: 'A39',
    method: 'GET',
    openApiPath: '/api/v1/admin/billing/dashboard',
  },
  {
    reqId: 'A40',
    method: 'GET',
    openApiPath: '/api/v1/admin/billing/audit-logs',
  },
  { reqId: 'A41', method: 'GET', openApiPath: '/api/v1/admin/payments' },
  {
    reqId: 'A42',
    method: 'GET',
    openApiPath: '/api/v1/admin/payments/{paymentId}',
  },
  {
    reqId: 'OPS01',
    method: 'GET',
    openApiPath: '/api/v1/admin/subscriptions',
  },
  { reqId: 'OPS02', method: 'GET', openApiPath: '/api/v1/admin/referrals' },
  { reqId: 'OPS03W', method: 'GET', openApiPath: '/api/v1/admin/wallets' },
  {
    reqId: 'OPS03',
    method: 'GET',
    openApiPath: '/api/v1/admin/wallet/ledger',
  },
  {
    reqId: 'OPS04',
    method: 'GET',
    openApiPath: '/api/v1/admin/billing/monitoring/readiness',
  },
  {
    reqId: 'OPS05',
    method: 'GET',
    openApiPath: '/api/v1/admin/billing/monitoring/metrics',
  },
  {
    reqId: 'OPS06',
    method: 'GET',
    openApiPath: '/api/v1/admin/billing/reconciliation/report',
  },
  {
    reqId: 'OPS07',
    method: 'GET',
    openApiPath: '/api/v1/admin/billing/failed-events',
  },
  {
    reqId: 'OPS08',
    method: 'POST',
    openApiPath: '/api/v1/admin/billing/jobs/run',
  },
];

function collectTsFiles(dirPath: string): string[] {
  const entries = readdirSync(dirPath);
  const results: string[] = [];
  for (const entry of entries) {
    const full = join(dirPath, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

describe('[FINAL VERIFICATION — PROMPT 40] API Catalog, OpenAPI Swagger, Scope Isolation & Project-Rules Compliance', () => {
  let app: INestApplication;
  let openApiDoc: OpenApiDocumentShape;

  beforeAll(async () => {
    const ds = createInMemoryWalletDataSource();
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
      dataSource: ds,
      enableSwagger: true,
    });
    app = harness.app;

    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const docsJsonRes = await request(server).get('/docs/json').expect(200);
    openApiDoc = docsJsonRes.body as OpenApiDocumentShape;
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('should register all 123 expected REST endpoints across S01-S16, W01-W07, V01-V05, R01-R03, C01-C02, B01-B05, X01-X03, Q01-Q04, A01-A42, D5 and Ops addenda without duplicate routes', () => {
    expect(EXPECTED_BILLING_ENDPOINTS).toHaveLength(123);

    const verbs: readonly HttpVerb[] = [
      'get',
      'post',
      'put',
      'patch',
      'delete',
    ];
    const actualKeys: string[] = [];

    for (const [openApiPath, pathItem] of Object.entries(openApiDoc.paths)) {
      for (const verb of verbs) {
        if (pathItem[verb]) {
          actualKeys.push(`${verb.toUpperCase()} ${openApiPath}`);
        }
      }
    }

    const expectedKeys = EXPECTED_BILLING_ENDPOINTS.map(
      (e) => `${e.method} ${e.openApiPath}`,
    );

    // 1. Không trùng lặp trong danh mục chuẩn
    expect(new Set(expectedKeys).size).toBe(expectedKeys.length);

    // 2. Khớp chính xác 117/117 endpoints (không thiếu route yêu cầu, không dư route mồ côi)
    expect([...actualKeys].sort()).toEqual([...expectedKeys].sort());

    // 3. Kiểm tra không có hai handler trùng (method, path) trong Express router stack
    const httpInstance = app.getHttpAdapter().getInstance() as {
      _router?: {
        stack?: Array<{
          route?: {
            path?: string;
            methods?: Record<string, boolean>;
          };
        }>;
      };
    };
    const stackRoutes = httpInstance._router?.stack ?? [];
    const seenExpressRoutes = new Set<string>();
    const duplicateExpressRoutes: string[] = [];

    for (const layer of stackRoutes) {
      if (!layer.route?.path || !layer.route.methods) {
        continue;
      }
      if (layer.route.path.startsWith('/docs')) {
        continue;
      }
      for (const [m, enabled] of Object.entries(layer.route.methods)) {
        if (!enabled) {
          continue;
        }
        const routeSig = `${m.toUpperCase()} ${layer.route.path}`;
        if (seenExpressRoutes.has(routeSig)) {
          duplicateExpressRoutes.push(routeSig);
        }
        seenExpressRoutes.add(routeSig);
      }
    }
    expect(duplicateExpressRoutes).toEqual([]);
  });

  it('should serve GET /health outside /api/v1 and OpenAPI /docs + /docs/json with @ApiTags and Vietnamese @ApiOperation summaries on all 117 endpoints', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    const healthRes = await request(server).get('/health').expect(200);
    expect(healthRes.body.status).toBe('ok');
    expect(healthRes.body.service).toBe('billing-service (SVC-5)');

    await request(server).get('/api/v1/health').expect(404);

    const docsHtmlRes = await request(server).get('/docs').expect(200);
    expect(docsHtmlRes.text).toContain('swagger-ui');

    expect(openApiDoc.openapi).toMatch(/^3\./);

    const verbs: readonly HttpVerb[] = [
      'get',
      'post',
      'put',
      'patch',
      'delete',
    ];
    for (const [openApiPath, pathItem] of Object.entries(openApiDoc.paths)) {
      for (const verb of verbs) {
        const op = pathItem[verb];
        if (!op) {
          continue;
        }
        expect(Array.isArray(op.tags) && op.tags.length > 0).toBe(true);
        expect(typeof op.summary).toBe('string');
        expect((op.summary ?? '').trim().length).toBeGreaterThan(10);
        if (openApiPath.startsWith('/api/v1/')) {
          expect(op.summary).toMatch(/^(M09|M10)\b/);
        }
        expect(op.responses).toBeDefined();
      }
    }
  });

  it('should enforce project-rules.md static invariants: TypeORM synchronize:false, billing_db isolation, zero cross-DB JOIN or foreign @ManyToOne, ResilientHttpService-only inter-service calls, and strict test naming', () => {
    // 1. TypeORM synchronize:false, dropSchema:false, và khóa cứng tên DB billing_db
    const dbConfig = buildDatabaseConfig({
      NODE_ENV: 'development',
      DATABASE_HOST: 'localhost',
      DATABASE_PORT: '5432',
      DATABASE_USERNAME: 'root',
      DATABASE_PASSWORD: 'billing-test-only-db-password',
      DATABASE_NAME: 'user_db', // Biến dùng chung của SVC-1 phải bị bỏ qua, giữ nguyên billing_db
    });
    expect(dbConfig.name).toBe('billing_db');
    expect(() =>
      buildDatabaseConfig({
        NODE_ENV: 'development',
        DATABASE_HOST: 'localhost',
        DATABASE_PORT: '5432',
        DATABASE_USERNAME: 'root',
        DATABASE_PASSWORD: 'billing-test-only-db-password',
        BILLING_DATABASE_NAME: 'user_db',
      }),
    ).toThrow();

    const typeOrmOpts = buildBillingTypeOrmOptions(dbConfig);
    expect(typeOrmOpts.synchronize).toBe(false);
    expect(typeOrmOpts.dropSchema).toBe(false);
    expect(typeOrmOpts.database).toBe('billing_db');
    expect(typeOrmOpts.migrationsTableName).toBe(BILLING_MIGRATIONS_TABLE);

    // 2. Không có ORM relation (@ManyToOne/@OneToMany/...) từ Entity Billing sang Entity của service khác
    const billingEntitySet = new Set<unknown>(BILLING_ENTITIES);
    const relations = getMetadataArgsStorage().relations.filter((rel) =>
      billingEntitySet.has(rel.target),
    );
    for (const rel of relations) {
      const targetType =
        typeof rel.type === 'function'
          ? (rel.type as () => unknown)()
          : rel.type;
      expect(billingEntitySet.has(targetType)).toBe(true);
    }

    // 3. Quét mã nguồn sản xuất trong apps/billing-service/src
    const billingSrcDir = resolve(__dirname, '../src');
    const allSrcFiles = collectTsFiles(billingSrcDir).filter(
      (f) => !f.endsWith('.spec.ts'),
    );
    expect(allSrcFiles.length).toBeGreaterThan(50);

    for (const filePath of allSrcFiles) {
      const content = readFileSync(filePath, 'utf8');
      const normalizedRel = filePath.replace(/\\/g, '/');

      // Cấm SQL JOIN hoặc truy cập chéo sang 4 DB của service khác
      expect(content).not.toMatch(
        /\b(user_db|catalog_db|matching_db|reminder_db)\s*\./i,
      );

      // Cấm import axios; fetch trần chỉ được phép tồn tại duy nhất trong adapter external Tingee / Cloudinary / VietQR Lookup
      expect(content).not.toMatch(/from\s+['"]axios['"]/);
      if (
        !normalizedRel.endsWith('/tingee/tingee-http.transport.ts') &&
        !normalizedRel.endsWith('/cloudinary/cloudinary-http.transport.ts') &&
        !normalizedRel.endsWith('/wallet/bank-account-lookup-http.transport.ts')
      ) {
        expect(content).not.toMatch(/\bfetch\s*\(/);
      }

      // Mọi controller phải khai báo @ApiTags
      if (normalizedRel.endsWith('.controller.ts')) {
        expect(content).toContain('@ApiTags(');
      }
    }

    // 4. Quét toàn bộ file .spec.ts của Billing: không có .only và 100% it('should ...')
    const billingRootDir = resolve(__dirname, '..');
    const allSpecFiles = collectTsFiles(billingRootDir).filter((f) =>
      f.endsWith('.spec.ts'),
    );
    expect(allSpecFiles.length).toBeGreaterThanOrEqual(50);

    for (const specPath of allSpecFiles) {
      const specContent = readFileSync(specPath, 'utf8');
      expect(specContent).not.toMatch(/\b(it|test|describe)\.only\s*\(/);

      const testMatches = specContent.matchAll(
        /\b(?:it|test)\s*\(\s*(['"`])([\s\S]*?)\1/g,
      );
      for (const match of testMatches) {
        const title = match[2].trim();
        expect(title.startsWith('should ')).toBe(true);
      }
    }
  });

  it('should audit API Gateway route coverage against Billing OpenAPI catalog in read-only mode', () => {
    const gatewayControllerPath = resolve(
      __dirname,
      '../../../apps/api-gateway/src/gateway.controller.ts',
    );
    const gatewaySource = readFileSync(gatewayControllerPath, 'utf8');

    // Trích xuất các prefix trỏ tới billing-service trong GatewayController (chỉ đọc)
    const billingPrefixes: string[] = [];
    const blockRegex =
      /\{[^{}]*?prefix:\s*'([^']+)'[^{}]*?serviceName:\s*'billing-service'[^{}]*?\}/g;
    for (const match of gatewaySource.matchAll(blockRegex)) {
      billingPrefixes.push(match[1]);
    }
    expect(billingPrefixes.sort()).toEqual([
      '/api/v1/admin',
      '/api/v1/payments',
      '/api/v1/referrals',
      '/api/v1/subscriptions',
      '/api/v1/videos',
      '/api/v1/vouchers',
      '/api/v1/wallet',
    ]);

    let routedByGatewayPrefix = 0;
    let missingClientRoutes = 0;
    let missingAdminRoutes = 0;
    let internalOnlyRoutes = 0;
    let healthRoutes = 0;

    for (const ep of EXPECTED_BILLING_ENDPOINTS) {
      if (ep.openApiPath === '/health') {
        healthRoutes += 1;
      } else if (
        billingPrefixes.some((prefix) => ep.openApiPath.startsWith(prefix))
      ) {
        routedByGatewayPrefix += 1;
      } else if (ep.openApiPath.startsWith('/api/v1/internal/')) {
        internalOnlyRoutes += 1;
      } else if (ep.openApiPath.startsWith('/api/v1/admin/')) {
        missingAdminRoutes += 1;
      } else {
        missingClientRoutes += 1;
      }
    }

    expect(healthRoutes).toBe(1);
    expect(routedByGatewayPrefix).toBe(120);
    expect(missingClientRoutes).toBe(0);
    expect(missingAdminRoutes).toBe(0);
    expect(internalOnlyRoutes).toBe(2); // /internal/subscriptions/renew + /internal/referrals/eligible-event
    expect(
      healthRoutes +
        routedByGatewayPrefix +
        missingClientRoutes +
        missingAdminRoutes +
        internalOnlyRoutes,
    ).toBe(123);
  });
});
