import { INestApplication, Type } from '@nestjs/common';
import request from 'supertest';
import { BillingAuthModule } from '../src/common/auth/billing-auth.module';
import { AdminReportingModule } from '../src/modules/admin-reporting/admin-billing-reporting.module';
import { IntegrationModule } from '../src/modules/integration/integration.module';
import { JobsModule } from '../src/modules/jobs/jobs.module';
import { PAYOS_CLIENT, PayosClient } from '../src/modules/payos/payos.client';
import { SubscriptionModule } from '../src/modules/subscription/subscription.module';
import { WalletModule } from '../src/modules/wallet/wallet.module';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  MATCHING_SERVICE_HEADERS,
  signPayosPaymentWebhookRequest,
  TEST_PAYOS_API_KEY,
  TEST_PAYOS_CHECKSUM_KEY,
  TEST_PAYOS_CLIENT_ID,
  USER_7,
  USER_SERVICE_HEADERS,
} from './billing-test-app';

export interface ContractStep {
  name: string;
  status: number;
  body: unknown;
}

const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DATE_ONLY = /\d{4}-\d{2}-\d{2}/g;

/** Chuẩn hoá giá trị phụ thuộc thời gian (timestamp, orderCode) để so sánh hợp đồng. */
export function normalize(value: unknown): unknown {
  if (typeof value === 'string') {
    if (ISO_TS.test(value)) {
      return '<iso-timestamp>';
    }
    return value
      .replace(/GM[0-9A-Z]{7,12}/g, '<orderCode>')
      .replace(
        /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g,
        '<iso-timestamp>',
      )
      .replace(DATE_ONLY, '<date>');
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalize(item));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, normalize(inner)]),
    );
  }
  return value;
}

/** Hai cấu hình app cần so sánh: legacy (controller gộp cũ) và modular (feature modules). */
export async function createModularApp(): Promise<{
  app: INestApplication;
  setUserServiceAvailable: (available: boolean) => void;
  userServiceCalls: Array<{ url: string; method?: string; body?: unknown }>;
}> {
  return createAppWithMocks({
    imports: [
      IntegrationModule,
      AdminReportingModule,
      SubscriptionModule,
      WalletModule,
      JobsModule,
    ],
  });
}

export async function createAppWithMocks(options: {
  imports?: Array<Type<unknown>>;
  controllers?: Type<unknown>[];
}): Promise<{
  app: INestApplication;
  setUserServiceAvailable: (available: boolean) => void;
  userServiceCalls: Array<{ url: string; method?: string; body?: unknown }>;
}> {
  const { app, http } = await createBillingTestApp({
    imports: [BillingAuthModule, ...(options.imports ?? [])],
    controllers: options.controllers,
    env: {
      PAYOS_CLIENT_ID: TEST_PAYOS_CLIENT_ID,
      PAYOS_API_KEY: TEST_PAYOS_API_KEY,
      PAYOS_CHECKSUM_KEY: TEST_PAYOS_CHECKSUM_KEY,
    },
  });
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
  let available = true;
  const userServiceCalls: Array<{
    url: string;
    method?: string;
    body?: unknown;
  }> = [];
  jest.spyOn(http, 'request').mockImplementation((opts) => {
    userServiceCalls.push({
      url: opts.url,
      method: opts.method,
      body: opts.body,
    });
    if (!available) {
      return Promise.reject(new Error('user-service down'));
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
  return {
    app,
    setUserServiceAvailable: (value: boolean) => {
      available = value;
    },
    userServiceCalls,
  };
}

function payosWebhook(
  app: INestApplication,
  body: {
    payosOrderCode: number;
    orderCode: string;
    amountPaid: number;
    providerTxId: string;
  },
) {
  const signed = signPayosPaymentWebhookRequest({
    orderCode: body.payosOrderCode,
    amount: body.amountPaid,
    description: `GIFTMATCH ${body.orderCode}`,
    reference: body.providerTxId,
    transactionDateTime: '2026-11-27 10:00:00',
    currency: 'VND',
    code: '00',
    desc: 'success',
  });
  return request(app.getHttpServer())
    .post('/api/v1/payments/payos/webhook')
    .set('content-type', 'application/json')
    .set(signed.headers)
    .send(signed.rawBody);
}

/**
 * Kịch bản hợp đồng đầy đủ (SVC-1, SVC-3, client) — chạy tuần tự trên app mới khởi tạo.
 * Chỉ dùng input HỢP LỆ (validation hardening được test riêng).
 */
export async function runContractScenario(
  harness: Awaited<ReturnType<typeof createModularApp>>,
): Promise<ContractStep[]> {
  const server = harness.app.getHttpServer();
  const steps: ContractStep[] = [];
  const record = async (name: string, action: Promise<request.Response>) => {
    const res = await action;
    steps.push({ name, status: res.status, body: normalize(res.body) });
    return res;
  };
  const userAuth = bearer(USER_7);
  const adminAuth = bearer(ADMIN_1);

  await record('plans', request(server).get('/api/v1/subscriptions/plans'));
  const checkout = await record(
    'checkout PLUS',
    request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('authorization', userAuth)
      .send({ userId: 7, planCode: 'PLUS_MONTHLY', provider: 'PAYOS' }),
  );
  await record(
    'checkout invalid plan',
    request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('authorization', userAuth)
      .send({ planCode: 'GOLD', provider: 'PAYOS' }),
  );
  await record(
    'checkout FREE',
    request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('authorization', userAuth)
      .send({ planCode: 'FREE', provider: 'PAYOS' }),
  );
  const orderCode = String((checkout.body as { orderCode: string }).orderCode);
  const payosOrderCode = Number(
    (checkout.body as { payosOrderCode: number }).payosOrderCode,
  );
  await record(
    'webhook paid',
    payosWebhook(harness.app, {
      payosOrderCode,
      orderCode,
      amountPaid: 53900,
      providerTxId: 'FT-1',
    }),
  );
  await record(
    'webhook replay',
    payosWebhook(harness.app, {
      payosOrderCode,
      orderCode,
      amountPaid: 53900,
      providerTxId: 'FT-1',
    }),
  );
  await record(
    'checkout PLUS again',
    request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('authorization', userAuth)
      .send({ planCode: 'PLUS_MONTHLY', provider: 'PAYOS' }),
  );
  await record(
    'webhook unknown order',
    payosWebhook(harness.app, {
      payosOrderCode: 999999999,
      orderCode: 'GM0000000',
      amountPaid: 1,
      providerTxId: 'FT-2',
    }),
  );
  const pro = await record(
    'checkout PRO',
    request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('authorization', userAuth)
      .send({ planCode: 'PRO_YEARLY', provider: 'PAYOS' }),
  );
  harness.setUserServiceAvailable(false);
  await record(
    'webhook paid, SVC-1 down',
    payosWebhook(harness.app, {
      payosOrderCode: Number(
        (pro.body as { payosOrderCode: number }).payosOrderCode,
      ),
      orderCode: String((pro.body as { orderCode: string }).orderCode),
      amountPaid: 438900,
      providerTxId: 'FT-3',
    }),
  );
  harness.setUserServiceAvailable(true);
  await record(
    'webhook unsigned',
    request(server)
      .post('/api/v1/payments/payos/webhook')
      .send({ code: '00', data: { orderCode: payosOrderCode } }),
  );

  await record(
    'wallet self',
    request(server).get('/api/v1/wallet').set('authorization', userAuth),
  );
  await record(
    'checkin',
    request(server)
      .post('/api/v1/wallet/checkin')
      .set('authorization', userAuth)
      .send({ userId: 7 }),
  );
  await record(
    'checkin again',
    request(server)
      .post('/api/v1/wallet/checkin')
      .set('authorization', userAuth)
      .send({}),
  );

  // Hợp đồng SVC-3 (matching.controller.ts): body chính xác như code SVC-3 gửi.
  const sessionId = 'ms-contract-1';
  const sagaKey = `saga-match-${sessionId}`;
  const deductBody = {
    userId: 2,
    amount: 10,
    reasonCode: 'MATCHING_DEDUCT',
    refId: sessionId,
    idempotencyKey: sagaKey,
  };
  await record(
    'SVC-3 deduct',
    request(server)
      .post('/api/v1/wallet/deduct')
      .set(MATCHING_SERVICE_HEADERS)
      .send(deductBody),
  );
  await record(
    'SVC-3 deduct replay',
    request(server)
      .post('/api/v1/wallet/deduct')
      .set(MATCHING_SERVICE_HEADERS)
      .send(deductBody),
  );
  await record(
    'SVC-3 deduct insufficient',
    request(server)
      .post('/api/v1/wallet/deduct')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        ...deductBody,
        amount: 100000,
        idempotencyKey: 'saga-match-big',
      }),
  );
  const refundBody = {
    userId: 2,
    amount: 10,
    refId: sessionId,
    idempotencyKey: `refund-${sagaKey}`,
  };
  await record(
    'SVC-3 refund',
    request(server)
      .post('/api/v1/wallet/refund')
      .set(MATCHING_SERVICE_HEADERS)
      .send(refundBody),
  );
  await record(
    'SVC-3 refund replay',
    request(server)
      .post('/api/v1/wallet/refund')
      .set(MATCHING_SERVICE_HEADERS)
      .send(refundBody),
  );

  // Hợp đồng SVC-1 (crm.controller.ts): `recipient-complete-${userId}-${recipientId}`.
  const recipientBody = {
    userId: 2,
    recipientId: 5,
    idempotencyKey: 'recipient-complete-2-5',
  };
  await record(
    'SVC-1 recipient completed',
    request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send(recipientBody),
  );
  await record(
    'SVC-1 recipient replay',
    request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send(recipientBody),
  );
  await record(
    'SVC-1 poison to DLQ',
    request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        ...recipientBody,
        idempotencyKey: 'poison-1',
        simulatePoisonMessage: true,
      }),
  );
  await record(
    'admin reads wallet 2',
    request(server)
      .get('/api/v1/wallet?userId=2')
      .set('authorization', adminAuth),
  );
  await record(
    'service no auth',
    request(server).post('/api/v1/wallet/refund').send(refundBody),
  );
  await record('wallet no jwt', request(server).get('/api/v1/wallet'));
  return steps;
}
