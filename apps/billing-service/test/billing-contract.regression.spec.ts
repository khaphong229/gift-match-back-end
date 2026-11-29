import 'reflect-metadata';
import { RequestMethod, Type, VERSION_NEUTRAL } from '@nestjs/common';
import {
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
  VERSION_METADATA,
} from '@nestjs/common/constants';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { BillingModule } from '../src/billing.module';
import { createModularApp, runContractScenario } from './contract-scenario';
import {
  MATCHING_SERVICE_HEADERS,
  USER_SERVICE_HEADERS,
} from './billing-test-app';

// Full suite chạy song song/cold ts-jest có thể vượt mặc định 5s.
jest.setTimeout(120000);

const EXPECTED_ROUTES = [
  'GET /health',
  'GET /api/v1/subscriptions/plans',
  'GET /api/v1/subscriptions/direct-debit/banks',
  'POST /api/v1/subscriptions/direct-debit/authorize',
  'GET /api/v1/subscriptions/direct-debit/status',
  'POST /api/v1/subscriptions/direct-debit/unlink',
  'GET /api/v1/subscriptions/me',
  'POST /api/v1/subscriptions/checkout',
  'GET /api/v1/subscriptions/checkout/:orderId',
  'POST /api/v1/subscriptions/trial',
  'POST /api/v1/subscriptions/change-plan',
  'POST /api/v1/subscriptions/cancel',
  'PATCH /api/v1/subscriptions/auto-renew',
  'PATCH /api/v1/subscriptions/payment-method',
  'POST /api/v1/internal/subscriptions/renew',
  'GET /api/v1/payments/history',
  'GET /api/v1/payments/:paymentId/receipt',
  'GET /api/v1/payments/:paymentId/status',
  'GET /api/v1/admin/billing/dashboard',
  'GET /api/v1/admin/billing/audit-logs',
  'GET /api/v1/admin/payments',
  'GET /api/v1/admin/payments/:paymentId',
  'GET /api/v1/admin/subscriptions',
  'GET /api/v1/admin/referrals',
  'GET /api/v1/admin/wallets',
  'GET /api/v1/admin/wallet/ledger',
  'GET /api/v1/admin/subscription-plans',
  'POST /api/v1/admin/subscription-plans',
  'PATCH /api/v1/admin/subscription-plans/:id',
  'GET /api/v1/admin/banks',
  'POST /api/v1/admin/banks',
  'POST /api/v1/admin/banks/bulk',
  'PATCH /api/v1/admin/banks/:id',
  'DELETE /api/v1/admin/banks/:id',
  'GET /api/v1/admin/direct-debit/banks',
  'POST /api/v1/admin/direct-debit/banks',
  'PATCH /api/v1/admin/direct-debit/banks/:id',
  'POST /api/v1/admin/direct-debit/banks/sync',
  'POST /api/v1/payments/tingee/gateway-webhook',
  'POST /api/v1/payments/tingee/direct-debit-webhook',
  'POST /api/v1/payments/tingee/payout-webhook',
  'POST /api/v1/payments/webhook',
  'GET /api/v1/wallet',
  'GET /api/v1/wallet/ledger',
  'GET /api/v1/wallet/checkin/status',
  'POST /api/v1/wallet/checkin',
  'GET /api/v1/wallet/lucky-spin/config',
  'GET /api/v1/wallet/lucky-spin/rewards',
  'POST /api/v1/wallet/lucky-spin',
  'GET /api/v1/wallet/lucky-spin/history',
  'POST /api/v1/wallet/product-views/start',
  'POST /api/v1/wallet/product-views/:sessionId/complete',
  'GET /api/v1/admin/reward-videos',
  'POST /api/v1/admin/reward-videos/upload',
  'POST /api/v1/admin/reward-videos/upload-thumbnail',
  'POST /api/v1/admin/reward-videos',
  'PATCH /api/v1/admin/reward-videos/:videoId',
  'DELETE /api/v1/admin/reward-videos/:videoId',
  'GET /api/v1/admin/video-reward-settings',
  'PUT /api/v1/admin/video-reward-settings',
  'GET /api/v1/admin/coin-settings',
  'PUT /api/v1/admin/coin-settings',
  'GET /api/v1/admin/coin-conversion-rules',
  'POST /api/v1/admin/coin-conversion-rules',
  'GET /api/v1/admin/withdrawal-settings',
  'PUT /api/v1/admin/withdrawal-settings',
  'GET /api/v1/admin/lucky-spin/config',
  'PUT /api/v1/admin/lucky-spin/config',
  'GET /api/v1/admin/lucky-spin/rewards',
  'POST /api/v1/admin/lucky-spin/rewards',
  'PATCH /api/v1/admin/lucky-spin/rewards/:id',
  'DELETE /api/v1/admin/lucky-spin/rewards/:id',
  'POST /api/v1/admin/lucky-spin/publish',
  'GET /api/v1/admin/lucky-spin/statistics',
  'POST /api/v1/admin/lucky-spin/wheels',
  'DELETE /api/v1/admin/lucky-spin/wheels/:configVersion',
  'GET /api/v1/videos/feed',
  'GET /api/v1/videos/media/:assetName',
  'POST /api/v1/videos/:videoId/view-sessions',
  'POST /api/v1/videos/view-sessions/:sessionId/heartbeat',
  'POST /api/v1/videos/view-sessions/:sessionId/claim',
  'GET /api/v1/wallet/video-rewards/status',
  'GET /api/v1/wallet/conversion-rate',
  'POST /api/v1/wallet/conversion/quote',
  'GET /api/v1/wallet/bank-accounts/supported-banks',
  'GET /api/v1/wallet/bank-accounts',
  'POST /api/v1/wallet/bank-accounts',
  'POST /api/v1/wallet/bank-accounts/:id/verify',
  'DELETE /api/v1/wallet/bank-accounts/:id',
  'POST /api/v1/wallet/withdrawals',
  'GET /api/v1/wallet/withdrawals',
  'GET /api/v1/wallet/withdrawals/:id',
  'GET /api/v1/admin/withdrawals',
  'POST /api/v1/admin/withdrawals/auto-reject-expired',
  'GET /api/v1/admin/withdrawals/:id',
  'POST /api/v1/admin/withdrawals/:id/approve',
  'POST /api/v1/admin/withdrawals/:id/reject',
  'POST /api/v1/admin/withdrawals/:id/start-payout',
  'POST /api/v1/admin/withdrawals/:id/mark-paid',
  'GET /api/v1/admin/vouchers',
  'GET /api/v1/admin/vouchers/:id',
  'POST /api/v1/admin/vouchers',
  'PATCH /api/v1/admin/vouchers/:id',
  'DELETE /api/v1/admin/vouchers/:id',
  'POST /api/v1/admin/vouchers/:id/codes/import',
  'GET /api/v1/admin/voucher-redemptions',
  'GET /api/v1/vouchers',
  'GET /api/v1/vouchers/me',
  'GET /api/v1/vouchers/:id',
  'POST /api/v1/vouchers/:id/redeem',
  'GET /api/v1/referrals/me',
  'POST /api/v1/referrals/apply',
  'GET /api/v1/referrals/history',
  'POST /api/v1/internal/referrals/eligible-event',
  'POST /api/v1/wallet/deduct',
  'POST /api/v1/wallet/refund',
  'POST /api/v1/wallet/checkin/today-status',
  'POST /api/v1/wallet/events/recipient-completed',
  'GET /api/v1/admin/billing/monitoring/readiness',
  'GET /api/v1/admin/billing/monitoring/metrics',
  'GET /api/v1/admin/billing/reconciliation/report',
  'GET /api/v1/admin/billing/failed-events',
  'POST /api/v1/admin/billing/jobs/run',
].sort();

function isClass(value: unknown): value is Type<unknown> {
  return typeof value === 'function';
}

/** Thu thập mọi controller đăng ký thật trong BillingModule (đệ quy qua imports). */
function collectControllers(
  moduleClass: unknown,
  seen = new Set<unknown>(),
): Type<unknown>[] {
  if (!isClass(moduleClass) || seen.has(moduleClass)) {
    return [];
  }
  seen.add(moduleClass);
  const controllers: unknown =
    Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, moduleClass) ?? [];
  const imports: unknown =
    Reflect.getMetadata(MODULE_METADATA.IMPORTS, moduleClass) ?? [];
  const own = Array.isArray(controllers) ? controllers.filter(isClass) : [];
  const nested = Array.isArray(imports)
    ? imports.flatMap((imported: unknown) => collectControllers(imported, seen))
    : [];
  return [...own, ...nested];
}

function joinPath(...parts: Array<string | undefined>): string {
  return `/${parts
    .filter((p): p is string => typeof p === 'string' && p.length > 0)
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter((p) => p.length > 0)
    .join('/')}`;
}

function routesOf(controller: Type<unknown>): string[] {
  const controllerPath: unknown = Reflect.getMetadata(
    PATH_METADATA,
    controller,
  );
  const version: unknown = Reflect.getMetadata(VERSION_METADATA, controller);
  const prototype = controller.prototype as Record<string, unknown>;
  const routes: string[] = [];
  for (const name of Object.getOwnPropertyNames(prototype)) {
    const handler = prototype[name];
    if (name === 'constructor' || typeof handler !== 'function') {
      continue;
    }
    const methodPath: unknown = Reflect.getMetadata(PATH_METADATA, handler);
    const method: unknown = Reflect.getMetadata(METHOD_METADATA, handler);
    if (methodPath === undefined || typeof method !== 'number') {
      continue;
    }
    const base = typeof controllerPath === 'string' ? controllerPath : '';
    const sub = typeof methodPath === 'string' ? methodPath : '';
    const isHealth = joinPath(base, sub) === '/health';
    const prefix =
      isHealth || version === undefined || version === VERSION_NEUTRAL
        ? []
        : ['api', `v${String(version)}`];
    routes.push(`${RequestMethod[method]} ${joinPath(...prefix, base, sub)}`);
  }
  return routes;
}

describe('Billing contract regression (modular controllers)', () => {
  it('should have no duplicate routes and keep every original route', () => {
    const controllers = collectControllers(BillingModule);
    const routes = controllers.flatMap((c) => routesOf(c));

    expect(new Set(routes).size).toBe(routes.length);
    expect([...routes].sort()).toEqual(EXPECTED_ROUTES);
    expect(controllers.map((c) => c.name)).not.toContain('BillingController');
  });

  it('should preserve SVC-1/SVC-3 request/response and client contracts', async () => {
    const harness = await createModularApp();
    try {
      const steps = await runContractScenario(harness);
      const byName = Object.fromEntries(steps.map((s) => [s.name, s]));

      expect(Object.fromEntries(steps.map((s) => [s.name, s.status]))).toEqual({
        plans: 200,
        'checkout PLUS': 201,
        'checkout invalid plan': 400,
        'checkout FREE': 400,
        'webhook paid': 200,
        'webhook replay': 200,
        'checkout PLUS again': 409,
        'webhook unknown order': 400,
        'checkout PRO': 201,
        'webhook paid, SVC-1 down': 200,
        'webhook unsigned': 401,
        'wallet self': 200,
        checkin: 200,
        'checkin again': 409,
        'SVC-3 deduct': 200,
        'SVC-3 deduct replay': 200,
        'SVC-3 deduct insufficient': 400,
        'SVC-3 refund': 200,
        'SVC-3 refund replay': 200,
        'SVC-1 recipient completed': 200,
        'SVC-1 recipient replay': 200,
        'SVC-1 poison to DLQ': 200,
        'admin reads wallet 2': 200,
        'service no auth': 401,
        'wallet no jwt': 401,
      });

      expect(byName['checkout PLUS'].body).toEqual({
        orderCode: '<orderCode>',
        userId: 7,
        planCode: 'PLUS_MONTHLY',
        amount: 49000,
        provider: 'TINGEE',
        status: 'PENDING',
        qrCodeUrl:
          'https://uat-qr.tingee.vn/vietqr/<orderCode>.png?amount=49000&content=GIFTMATCH%20PLUS%20MONTHLY%20<orderCode>',
        createdAt: '<iso-timestamp>',
      });
      expect(byName['checkout invalid plan'].body).toMatchObject({
        errorCode: 'INVALID_SUBSCRIPTION_PLAN',
      });
      expect(byName['checkout PLUS again'].body).toMatchObject({
        errorCode: 'PLAN_ALREADY_ACTIVE',
      });
      expect(byName['webhook paid'].body).toMatchObject({
        code: '00',
        status: 'PROCESSED',
        orderCode: '<orderCode>',
        userId: 7,
        providerTxId: 'FT-1',
        subscriptionStatus: 'PAID',
        expiresAt: '<iso-timestamp>',
        idempotentReplay: false,
      });
      expect(byName['webhook replay'].body).toMatchObject({
        code: '02',
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
        orderCode: '<orderCode>',
        providerTxId: 'FT-1',
        subscriptionStatus: 'PAID',
        idempotentReplay: true,
      });
      expect(byName['webhook unknown order'].body).toMatchObject({
        errorCode: 'ORDER_CODE_NOT_FOUND',
      });
      expect(byName['webhook paid, SVC-1 down'].body).toMatchObject({
        subscriptionStatus: 'PAID_PENDING_SYNC',
      });
      expect(byName['checkin again'].body).toMatchObject({
        errorCode: 'ALREADY_CHECKED_IN_TODAY',
      });

      // SVC-3: ledgerId kiểu number, balanceAfter, idempotentReplay/compensated.
      expect(byName['SVC-3 deduct'].body).toEqual({
        ledgerId: 3,
        balanceAfter: 290,
        idempotentReplay: false,
      });
      expect(byName['SVC-3 deduct replay'].body).toEqual({
        ledgerId: 3,
        balanceAfter: 290,
        idempotentReplay: true,
      });
      expect(byName['SVC-3 deduct insufficient'].body).toMatchObject({
        errorCode: 'INSUFFICIENT_COIN_BALANCE',
        coinBalance: 290,
        requiredAmount: 100000,
      });
      expect(byName['SVC-3 refund'].body).toEqual({
        ledgerId: 4,
        balanceAfter: 300,
        compensated: true,
      });
      expect(byName['SVC-3 refund replay'].body).toEqual({
        ledgerId: 4,
        balanceAfter: 300,
        idempotentReplay: true,
      });

      // SVC-1: status REWARDED_50_COINS / IGNORED_DUPLICATE_IDEMPOTENT / ROUTED_TO_DLQ.
      expect(byName['SVC-1 recipient completed'].body).toEqual({
        status: 'REWARDED_50_COINS',
        ledgerId: 5,
        balanceAfter: 350,
      });
      expect(byName['SVC-1 recipient replay'].body).toEqual({
        status: 'IGNORED_DUPLICATE_IDEMPOTENT',
        ledgerId: 5,
        balanceAfter: 350,
      });
      expect(byName['SVC-1 poison to DLQ'].body).toEqual({
        status: 'ROUTED_TO_DLQ',
        dlqSize: 1,
      });
      expect(byName['admin reads wallet 2'].body).toMatchObject({
        userId: 2,
        coinBalance: 350,
        deadLetterQueueCount: 1,
      });

      // Billing -> SVC-1: PATCH internal subscription-tier giữ nguyên hợp đồng.
      expect(harness.userServiceCalls[0]).toEqual({
        url: expect.stringMatching(
          /\/api\/v1\/internal\/users\/7\/subscription-tier$/,
        ),
        method: 'PATCH',
        body: { tier: 'PLUS', maxRecipientsQuota: 50 },
      });
    } finally {
      await harness.app.close();
    }
  });

  it('should reject invalid service payloads that the legacy inline bodies accepted', async () => {
    const harness = await createModularApp();
    try {
      const server = harness.app.getHttpServer();
      const negativeRefund = await request(server)
        .post('/api/v1/wallet/refund')
        .set(MATCHING_SERVICE_HEADERS)
        .send({ userId: 2, amount: -500, refId: 'x', idempotencyKey: 'neg-1' });
      expect(negativeRefund.status).toBe(400);

      const zeroDeduct = await request(server)
        .post('/api/v1/wallet/deduct')
        .set(MATCHING_SERVICE_HEADERS)
        .send({
          userId: 2,
          amount: 0,
          reasonCode: 'X',
          refId: 'r',
          idempotencyKey: 'zero-1',
        });
      expect(zeroDeduct.status).toBe(400);

      const missingKey = await request(server)
        .post('/api/v1/wallet/events/recipient-completed')
        .set(USER_SERVICE_HEADERS)
        .send({ userId: 2, recipientId: 5 });
      expect(missingKey.status).toBe(400);
    } finally {
      await harness.app.close();
    }
  });

  it('should document every route in Swagger with Vietnamese summaries and tags', async () => {
    const harness = await createModularApp();
    try {
      const document = SwaggerModule.createDocument(
        harness.app,
        new DocumentBuilder().setTitle('billing').build(),
      );
      const operations = Object.entries(document.paths).flatMap(
        ([path, item]) =>
          Object.entries(item)
            .filter(([method]) =>
              ['get', 'post', 'patch', 'put', 'delete'].includes(method),
            )
            .map(([method, op]) => ({
              path,
              method,
              op: op as { summary?: string; tags?: string[] },
            })),
      );
      expect(
        operations
          .map(
            (o) =>
              `${o.method.toUpperCase()} ${o.path.replace(/\{(\w+)\}/g, ':$1')}`,
          )
          .sort(),
      ).toEqual(EXPECTED_ROUTES.filter((r) => r !== 'GET /health'));
      for (const { op } of operations) {
        expect(op.summary).toMatch(/^M(09|10)/);
        expect(op.tags?.length).toBeGreaterThan(0);
      }
    } finally {
      await harness.app.close();
    }
  });
});
