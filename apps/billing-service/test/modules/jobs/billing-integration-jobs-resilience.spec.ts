import { HttpException, INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import { runWithAuditRequestContext } from '../../../src/common/utils/audit-request-context.util';
import {
  BillingStructuredLogger,
  maskEmailAddress,
  maskStructuredLogPayload,
} from '../../../src/common/utils/structured-logger.util';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  USER_7,
  USER_SERVICE_HEADERS,
} from '../../billing-test-app';
import { AdminReportingModule } from '../../../src/modules/admin-reporting/admin-billing-reporting.module';
import { BillingMonitoringService } from '../../../src/modules/integration/billing-monitoring.service';
import { DurableInboxService } from '../../../src/modules/integration/durable-inbox.service';
import {
  DurableOutboxService,
  OUTBOX_RETRY_SCHEDULE_MS,
} from '../../../src/modules/integration/durable-outbox.service';
import { IntegrationModule } from '../../../src/modules/integration/integration.module';
import { BillingPaymentProviderAdapter } from '../../../src/modules/subscription/payment-provider.adapter';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import { BillingJobsRepository } from '../../../src/modules/jobs/billing-jobs.repository';
import { BillingJobsService } from '../../../src/modules/jobs/billing-jobs.service';
import { JobsModule } from '../../../src/modules/jobs/jobs.module';

jest.setTimeout(120000);

describe('Prompt 38 — Durable Inbox/Outbox, Background Jobs, Reconciliation, Monitoring & Resilience', () => {
  let app: INestApplication;
  let http: ResilientHttpService;
  let dataSource: DataSource;
  let durableInbox: DurableInboxService;
  let durableOutbox: DurableOutboxService;
  let jobsService: BillingJobsService;
  let jobsRepo: BillingJobsRepository;
  let monitoringService: BillingMonitoringService;
  let providerAdapter: BillingPaymentProviderAdapter;

  beforeEach(async () => {
    delete process.env.BILLING_SVC4_NOTIFICATION_CONTRACT_ENABLED;
    delete process.env.BILLING_BACKGROUND_WORKERS_ENABLED;

    const testEnv = await createBillingTestApp({
      imports: [
        BillingAuthModule,
        IntegrationModule,
        AdminReportingModule,
        SubscriptionModule,
        WalletModule,
        JobsModule,
      ],
    });
    app = testEnv.app;
    http = testEnv.http;
    dataSource = testEnv.dataSource;
    durableInbox = app.get(DurableInboxService);
    durableOutbox = app.get(DurableOutboxService);
    jobsService = app.get(BillingJobsService);
    jobsRepo = app.get(BillingJobsRepository);
    monitoringService = app.get(BillingMonitoringService);
    providerAdapter = app.get(BillingPaymentProviderAdapter);
  });

  afterEach(async () => {
    providerAdapter?.clearMockOrderVerifications();
    delete process.env.BILLING_SVC4_NOTIFICATION_CONTRACT_ENABLED;
    delete process.env.BILLING_BACKGROUND_WORKERS_ENABLED;
    if (app) {
      await app.close();
    }
  });

  it('should deduplicate inbox event', async () => {
    let handlerExecutions = 0;
    const payload = {
      orderCode: 'GMSUB-DEDUPE-01',
      amountPaid: 49000,
      currency: 'VND',
    };

    const first = await durableInbox.processInboundEvent({
      source: 'TINGEE_GATEWAY',
      messageId: 'evt-tingee-001',
      messageType: 'PAYMENT_WEBHOOK',
      payload,
      signatureVerified: true,
      handler: async () => {
        await Promise.resolve();
        handlerExecutions += 1;
        return { activated: true };
      },
    });

    expect(first.deduplicated).toBe(false);
    expect(first.status).toBe('PROCESSED');
    expect(first.eventFingerprint).toHaveLength(64);
    expect(handlerExecutions).toBe(1);

    // Exact replay with different key order in JSON must compute identical canonical fingerprint and deduplicate
    const second = await durableInbox.processInboundEvent({
      source: 'TINGEE_GATEWAY',
      messageId: 'evt-tingee-001',
      messageType: 'PAYMENT_WEBHOOK',
      payload: {
        currency: 'VND',
        orderCode: 'GMSUB-DEDUPE-01',
        amountPaid: 49000,
      },
      signatureVerified: true,
      handler: async () => {
        await Promise.resolve();
        handlerExecutions += 1;
        return { activated: true };
      },
    });

    expect(second.deduplicated).toBe(true);
    expect(second.status).toBe('PROCESSED');
    expect(second.eventFingerprint).toBe(first.eventFingerprint);
    expect(handlerExecutions).toBe(1);

    // Same (source, messageId) with mutated payload must fail closed with 409 conflict
    await expect(
      durableInbox.processInboundEvent({
        source: 'TINGEE_GATEWAY',
        messageId: 'evt-tingee-001',
        messageType: 'PAYMENT_WEBHOOK',
        payload: {
          orderCode: 'GMSUB-DEDUPE-01',
          amountPaid: 399000,
          currency: 'VND',
        },
        signatureVerified: true,
        handler: async () => {
          await Promise.resolve();
          return { activated: false };
        },
      }),
    ).rejects.toMatchObject({ status: 409 });

    // Recipient completion event + poison message quarantine into persistent failed-event table
    const recipientOk = await request(app.getHttpServer())
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 7,
        recipientId: 101,
        idempotencyKey: 'svc1-rec-complete-101',
      })
      .expect(200);
    expect(recipientOk.body.status).toBe('REWARDED_50_COINS');

    const recipientDup = await request(app.getHttpServer())
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 7,
        recipientId: 101,
        idempotencyKey: 'svc1-rec-complete-101',
      })
      .expect(200);
    expect(recipientDup.body.status).toBe('IGNORED_DUPLICATE_IDEMPOTENT');

    const poisonRes = await request(app.getHttpServer())
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 7,
        recipientId: 999,
        idempotencyKey: 'svc1-rec-poison-999',
        simulatePoisonMessage: true,
      })
      .expect(200);
    expect(poisonRes.body.status).toBe('ROUTED_TO_DLQ');

    const failedEventsRes = await request(app.getHttpServer())
      .get('/api/v1/admin/billing/failed-events')
      .set('authorization', bearer(ADMIN_1))
      .query({ failureCategory: 'POISON_MESSAGE' })
      .expect(200);

    expect(failedEventsRes.body.queueTransport).toBe(
      'PERSISTENT_FAILED_EVENT_TABLE',
    );
    expect(failedEventsRes.body.rabbitMqBrokerConsumerActive).toBe(false);
    expect(failedEventsRes.body.total).toBeGreaterThanOrEqual(1);
    expect(failedEventsRes.body.items[0].errorCode).toBe(
      'POISON_MESSAGE_ROUTED_TO_DLQ',
    );
  });

  it('should retry bounded 5xx', async () => {
    const baseTime = new Date('2026-11-11T10:00:00.000Z');
    const enqueued = await durableOutbox.enqueueSvc1TierSyncInTransaction(
      dataSource.manager,
      {
        subscriptionId: 501,
        paymentId: null,
        orderCode: 'GMSUB-5XX-BOUNDED-01',
        userId: 7,
        tier: 'PLUS',
        maxRecipientsQuota: 50,
        maxAttempts: 3,
        now: baseTime,
      },
    );
    expect(enqueued.status).toBe('PENDING');

    let outboundAttempts = 0;
    const httpSpy = jest.spyOn(http, 'request').mockImplementation(() => {
      outboundAttempts += 1;
      return Promise.reject(
        new HttpException('Upstream user-service 503 unavailable', 503),
      );
    });

    // Attempt 1 -> 503 -> RETRY_SCHEDULED_5XX (+30s)
    const batch1 = await durableOutbox.dispatchDueOutboxEvents({
      workerId: 'outbox-worker-test',
      now: baseTime,
    });
    expect(batch1.claimedCount).toBe(1);
    expect(batch1.retryScheduledCount).toBe(1);
    expect(batch1.items[0].outcome).toBe('RETRY_SCHEDULED_5XX');
    expect(batch1.items[0].attempts).toBe(1);
    expect(outboundAttempts).toBe(1);

    // Polling 5s later (before 30s backoff) must NOT claim or retry prematurely
    const prematureBatch = await durableOutbox.dispatchDueOutboxEvents({
      workerId: 'outbox-worker-test',
      now: new Date(baseTime.getTime() + 5_000),
    });
    expect(prematureBatch.claimedCount).toBe(0);
    expect(outboundAttempts).toBe(1);

    // Attempt 2 at +31s -> 503 -> RETRY_SCHEDULED_5XX (+120s)
    const timeAttempt2 = new Date(
      baseTime.getTime() + OUTBOX_RETRY_SCHEDULE_MS[0] + 1_000,
    );
    const batch2 = await durableOutbox.dispatchDueOutboxEvents({
      workerId: 'outbox-worker-test',
      now: timeAttempt2,
    });
    expect(batch2.claimedCount).toBe(1);
    expect(batch2.retryScheduledCount).toBe(1);
    expect(batch2.items[0].attempts).toBe(2);
    expect(outboundAttempts).toBe(2);

    // Attempt 3 (maxAttempts = 3) after +121s -> 503 -> DEAD_MAX_RETRIES_EXCEEDED + quarantined
    const timeAttempt3 = new Date(
      timeAttempt2.getTime() + OUTBOX_RETRY_SCHEDULE_MS[1] + 1_000,
    );
    const batch3 = await durableOutbox.dispatchDueOutboxEvents({
      workerId: 'outbox-worker-test',
      now: timeAttempt3,
    });
    expect(batch3.claimedCount).toBe(1);
    expect(batch3.deadMaxRetriesCount).toBe(1);
    expect(batch3.items[0].outcome).toBe('DEAD_MAX_RETRIES_EXCEEDED');
    expect(batch3.items[0].attempts).toBe(3);
    expect(outboundAttempts).toBe(3);

    // Further polling even hours later must NEVER retry a DEAD event
    const batch4 = await durableOutbox.dispatchDueOutboxEvents({
      workerId: 'outbox-worker-test',
      now: new Date(timeAttempt3.getTime() + 3_600_000),
    });
    expect(batch4.claimedCount).toBe(0);
    expect(outboundAttempts).toBe(3);

    const quarantinedList = await durableInbox.listFailedEvents({
      failureCategory: 'MAX_RETRIES_EXCEEDED',
    });
    expect(quarantinedList.total).toBe(1);
    expect(quarantinedList.items[0].attempts).toBe(3);

    // Recovery scenario: transient 503 followed by 200 OK publishes cleanly
    await durableOutbox.enqueueSvc1TierSyncInTransaction(dataSource.manager, {
      subscriptionId: 502,
      paymentId: null,
      orderCode: 'GMSUB-5XX-RECOVER-02',
      userId: 7,
      tier: 'PRO',
      maxRecipientsQuota: 100,
      maxAttempts: 3,
      now: baseTime,
    });

    let recoveryCalls = 0;
    httpSpy.mockImplementation((opts) => {
      recoveryCalls += 1;
      if (recoveryCalls === 1) {
        return Promise.reject(new HttpException('Gateway Timeout', 504));
      }
      return Promise.resolve({
        data: { synced: true },
        telemetry: {
          serviceName: opts.serviceName,
          attempts: 1,
          durationMs: 2,
          circuitState: 'CLOSED',
        },
      });
    });

    const recBatch1 = await durableOutbox.dispatchDueOutboxEvents({
      workerId: 'outbox-worker-test',
      now: baseTime,
    });
    expect(recBatch1.retryScheduledCount).toBe(1);

    const recBatch2 = await durableOutbox.dispatchDueOutboxEvents({
      workerId: 'outbox-worker-test',
      now: new Date(baseTime.getTime() + OUTBOX_RETRY_SCHEDULE_MS[0] + 1_000),
    });
    expect(recBatch2.publishedCount).toBe(1);
    expect(recBatch2.items[0].outcome).toBe('PUBLISHED');

    httpSpy.mockRestore();
  });

  it('should never retry 4xx', async () => {
    const baseTime = new Date('2026-11-11T11:00:00.000Z');
    await durableOutbox.enqueueSvc1TierSyncInTransaction(dataSource.manager, {
      subscriptionId: 601,
      paymentId: null,
      orderCode: 'GMSUB-4XX-TERMINAL-01',
      userId: 7,
      tier: 'PLUS',
      maxRecipientsQuota: 50,
      maxAttempts: 5,
      now: baseTime,
    });

    let httpCallCount = 0;
    const httpSpy = jest.spyOn(http, 'request').mockImplementation(() => {
      httpCallCount += 1;
      return Promise.reject(
        new HttpException('Invalid tier payload rejected by SVC-1', 400),
      );
    });

    const firstDispatch = await durableOutbox.dispatchDueOutboxEvents({
      workerId: 'outbox-4xx-worker',
      now: baseTime,
    });

    expect(httpCallCount).toBe(1);
    expect(firstDispatch.claimedCount).toBe(1);
    expect(firstDispatch.deadNonRetryable4xxCount).toBe(1);
    expect(firstDispatch.retryScheduledCount).toBe(0);
    expect(firstDispatch.items[0].outcome).toBe('DEAD_NON_RETRYABLE_4XX');
    expect(firstDispatch.items[0].httpStatus).toBe(400);
    expect(firstDispatch.items[0].nextRetryAt).toBeNull();

    // Advance 2 hours and trigger OUTBOX_RETRY_SYNC via HTTP job runner -> 0 retries!
    const jobRunRes = await request(app.getHttpServer())
      .post('/api/v1/admin/billing/jobs/run')
      .set('authorization', bearer(ADMIN_1))
      .send({
        jobName: 'OUTBOX_RETRY_SYNC',
        nowIso: new Date(baseTime.getTime() + 7_200_000).toISOString(),
      })
      .expect(200);

    expect(jobRunRes.body.executionStatus).toBe('COMPLETED');
    expect(jobRunRes.body.summary.claimedCount).toBe(0);
    expect(httpCallCount).toBe(1);

    // SVC-4 notification contract disabled by default -> fail-closed without blind HTTP calls
    const skippedEnqueue =
      await durableOutbox.enqueueSvc4NotificationInTransaction(
        dataSource.manager,
        {
          aggregateType: 'USER_SUBSCRIPTION',
          aggregateId: '601',
          dedupeKey: 'svc4-notify:601',
          userId: 7,
          notificationType: 'SUBSCRIPTION_RENEWED',
          title: 'Gói Plus đã gia hạn',
          body: 'Cảm ơn bạn đã sử dụng GiftMatch Plus',
          now: baseTime,
        },
      );
    expect(skippedEnqueue.enqueued).toBe(false);
    expect(skippedEnqueue.contractSupported).toBe(false);

    // If an SVC-4 event was enqueued while temporarily enabled and contract is then disabled, worker marks DEAD_CONTRACT_NOT_SUPPORTED without HTTP call
    process.env.BILLING_SVC4_NOTIFICATION_CONTRACT_ENABLED = 'true';
    const enqueuedSvc4 =
      await durableOutbox.enqueueSvc4NotificationInTransaction(
        dataSource.manager,
        {
          aggregateType: 'USER_SUBSCRIPTION',
          aggregateId: '602',
          dedupeKey: 'svc4-notify:602',
          userId: 7,
          notificationType: 'SUBSCRIPTION_RENEWED',
          title: 'Gói Plus đã gia hạn',
          body: 'Cảm ơn bạn đã sử dụng GiftMatch Plus',
          now: baseTime,
        },
      );
    expect(enqueuedSvc4.enqueued).toBe(true);
    delete process.env.BILLING_SVC4_NOTIFICATION_CONTRACT_ENABLED;

    const svc4Dispatch = await durableOutbox.dispatchDueOutboxEvents({
      workerId: 'outbox-svc4-worker',
      now: baseTime,
    });
    expect(svc4Dispatch.deadContractUnsupportedCount).toBe(1);
    expect(svc4Dispatch.items[0].outcome).toBe('DEAD_CONTRACT_NOT_SUPPORTED');
    expect(httpCallCount).toBe(1);

    const failed4xx = await durableInbox.listFailedEvents({
      failureCategory: 'NON_RETRYABLE_4XX',
    });
    expect(failed4xx.total).toBe(1);
    expect(failed4xx.items[0].httpStatus).toBe(400);

    httpSpy.mockRestore();
  });

  it('should reconcile pending safely', async () => {
    const httpSpy = jest.spyOn(http, 'request').mockImplementation((opts) =>
      Promise.resolve({
        data: { ok: true },
        telemetry: {
          serviceName: opts.serviceName,
          attempts: 1,
          durationMs: 1,
          circuitState: 'CLOSED',
        },
      }),
    );

    // Create 4 PENDING checkout orders
    const createOrder = async (idemKey: string): Promise<string> => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/subscriptions/checkout')
        .set('authorization', bearer(USER_7))
        .set('idempotency-key', idemKey)
        .send({
          planCode: 'PLUS_MONTHLY',
          paymentMethod: 'BANK_TRANSFER',
        })
        .expect(201);
      return String(res.body.orderCode);
    };

    const orderPaidLostWebhook = await createOrder('recon-order-paid-1');
    const orderAmountMismatch = await createOrder('recon-order-mismatch-2');
    const orderProviderUnavailable = await createOrder('recon-order-unavail-3');
    const orderStuckUnpaidExpired = await createOrder('recon-order-expired-4');

    // 1) Lost webhook order verified paid at provider with exact amount (49,000 VND)
    providerAdapter.setMockOrderVerification(orderPaidLostWebhook, {
      provider: 'PAYOS',
      orderCode: orderPaidLostWebhook,
      status: 'SUCCESS',
      verified: true,
      providerTxId: 'PROV-TX-RECON-001',
      amountPaid: 53900,
      paidAt: new Date().toISOString(),
    });

    // 2) Provider reports SUCCESS but underpaid (10,000 != 49,000) -> MUST NOT activate subscription!
    providerAdapter.setMockOrderVerification(orderAmountMismatch, {
      provider: 'PAYOS',
      orderCode: orderAmountMismatch,
      status: 'SUCCESS',
      verified: true,
      providerTxId: 'PROV-TX-UNDERPAID-002',
      amountPaid: 10000,
      paidAt: new Date().toISOString(),
    });

    // 3) Provider times out / 5xx -> UNAVAILABLE -> MUST keep PENDING even past deadline!
    providerAdapter.setMockOrderVerification(orderProviderUnavailable, {
      provider: 'PAYOS',
      orderCode: orderProviderUnavailable,
      status: 'UNAVAILABLE',
      verified: false,
      providerTxId: null,
      amountPaid: null,
      paidAt: null,
    });

    // 4) Provider positively confirms order is still unpaid PENDING -> STUCK_PENDING expires it after deadline
    providerAdapter.setMockOrderVerification(orderStuckUnpaidExpired, {
      provider: 'PAYOS',
      orderCode: orderStuckUnpaidExpired,
      status: 'PENDING',
      verified: true,
      providerTxId: null,
      amountPaid: null,
      paidAt: null,
    });

    // Run PAYMENT_RECONCILIATION at +2 minutes (before 15m checkout expiry)
    const future2Min = new Date(Date.now() + 2 * 60 * 1000).toISOString();
    const reconRun = await request(app.getHttpServer())
      .post('/api/v1/admin/billing/jobs/run')
      .set('authorization', bearer(ADMIN_1))
      .send({
        jobName: 'PAYMENT_RECONCILIATION',
        nowIso: future2Min,
        minAgeSeconds: 0,
      })
      .expect(200);

    expect(reconRun.body.executionStatus).toBe('COMPLETED');
    expect(reconRun.body.summary.activatedPaidCount).toBe(1);
    expect(reconRun.body.summary.conflictRecordedCount).toBe(1);
    expect(reconRun.body.summary.keptPendingUnavailableCount).toBe(1);

    // Run STUCK_PENDING at +30 minutes (past 15m checkout expiry)
    const future30Min = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const stuckRun = await request(app.getHttpServer())
      .post('/api/v1/admin/billing/jobs/run')
      .set('authorization', bearer(ADMIN_1))
      .send({
        jobName: 'STUCK_PENDING',
        nowIso: future30Min,
      })
      .expect(200);

    expect(stuckRun.body.executionStatus).toBe('COMPLETED');
    expect(stuckRun.body.summary.expiredPastDeadlineCount).toBe(1);
    // Order with UNAVAILABLE provider status MUST remain PENDING, never expired blindly!
    expect(stuckRun.body.summary.keptPendingUnavailableCount).toBe(1);

    // Verify final order states via GET /api/v1/subscriptions/checkout/:orderId?reconcile=false
    const checkPaid = await request(app.getHttpServer())
      .get(`/api/v1/subscriptions/checkout/${orderPaidLostWebhook}`)
      .set('authorization', bearer(USER_7))
      .query({ reconcile: 'false' })
      .expect(200);
    expect(checkPaid.body.status).toBe('PAID');
    expect(checkPaid.body.subscriptionActivated).toBe(true);

    const checkMismatch = await request(app.getHttpServer())
      .get(`/api/v1/subscriptions/checkout/${orderAmountMismatch}`)
      .set('authorization', bearer(USER_7))
      .query({ reconcile: 'false' })
      .expect(200);
    expect(checkMismatch.body.status).toBe('PENDING');
    expect(checkMismatch.body.subscriptionActivated).toBe(false);

    const checkUnavailable = await request(app.getHttpServer())
      .get(`/api/v1/subscriptions/checkout/${orderProviderUnavailable}`)
      .set('authorization', bearer(USER_7))
      .query({ reconcile: 'false' })
      .expect(200);
    expect(checkUnavailable.body.status).toBe('PENDING');

    const checkExpired = await request(app.getHttpServer())
      .get(`/api/v1/subscriptions/checkout/${orderStuckUnpaidExpired}`)
      .set('authorization', bearer(USER_7))
      .query({ reconcile: 'false' })
      .expect(200);
    expect(checkExpired.body.status).toBe('EXPIRED');

    httpSpy.mockRestore();
  });

  it('should enforce distributed job locks, graceful shutdown drain, structured log PII masking, operational metrics/readiness, and read-only reconciliation reports', async () => {
    // 1. Distributed DB lease lock + concurrent duplicate execution guard
    const now = new Date('2026-11-11T12:00:00.000Z');
    const preAcquired = await jobsRepo.acquireJobLock(dataSource.manager, {
      jobName: 'PAYMENT_RECONCILIATION',
      workerId: 'remote-replica-worker-A',
      now,
      lockedUntil: new Date(now.getTime() + 60_000),
    });
    expect(preAcquired.acquired).toBe(true);
    expect(preAcquired.fenceToken).toBe(1);

    const blockedRun = await jobsService.runJob({
      jobName: 'PAYMENT_RECONCILIATION',
      workerId: 'local-replica-worker-B',
      nowIso: new Date(now.getTime() + 10_000).toISOString(),
    });
    expect(blockedRun.executionStatus).toBe('SKIPPED_LOCK_HELD');
    expect(blockedRun.fenceToken).toBeNull();

    // After lease expires (+65s), worker B acquires fence_token = 2 cleanly
    const afterExpiryRun = await jobsService.runJob({
      jobName: 'PAYMENT_RECONCILIATION',
      workerId: 'local-replica-worker-B',
      nowIso: new Date(now.getTime() + 65_000).toISOString(),
    });
    expect(afterExpiryRun.executionStatus).toBe('COMPLETED');
    expect(afterExpiryRun.fenceToken).toBe(2);

    // Two simultaneous in-process calls: exactly one completes, one skips with IN_PROCESS_LOCK_HELD
    const [parallelA, parallelB] = await Promise.all([
      jobsService.runJob({
        jobName: 'OUTBOX_RETRY_SYNC',
        workerId: 'same-proc-1',
      }),
      jobsService.runJob({
        jobName: 'OUTBOX_RETRY_SYNC',
        workerId: 'same-proc-2',
      }),
    ]);
    const statuses = [
      parallelA.executionStatus,
      parallelB.executionStatus,
    ].sort();
    expect(statuses).toEqual(['COMPLETED', 'SKIPPED_LOCK_HELD']);

    // 2. Graceful shutdown guard & readiness 503 transition
    jobsService.setShuttingDownForTesting(true);
    await request(app.getHttpServer())
      .get('/api/v1/admin/billing/monitoring/readiness')
      .set('authorization', bearer(ADMIN_1))
      .expect(503);

    const skippedDuringShutdown = await jobsService.runJob({
      jobName: 'SUBSCRIPTION_LIFECYCLE',
    });
    expect(skippedDuringShutdown.executionStatus).toBe('SKIPPED_SHUTTING_DOWN');

    jobsService.setShuttingDownForTesting(false);
    const readyRes = await request(app.getHttpServer())
      .get('/api/v1/admin/billing/monitoring/readiness')
      .set('authorization', bearer(ADMIN_1))
      .expect(200);
    expect(readyRes.body.databaseReady).toBe(true);
    expect(readyRes.body.shuttingDown).toBe(false);
    expect(readyRes.body.failedEventTransport).toBe(
      'PERSISTENT_FAILED_EVENT_TABLE',
    );
    expect(readyRes.body.rabbitMqBrokerConsumerActive).toBe(false);

    const metricsRes = await request(app.getHttpServer())
      .get('/api/v1/admin/billing/monitoring/metrics')
      .set('authorization', bearer(ADMIN_1))
      .expect(200);
    expect(metricsRes.body.counters.jobLockSkippedTotal).toBeGreaterThanOrEqual(
      2,
    );
    expect(monitoringService.getInFlightJobsCount()).toBe(0);

    // 3. Structured JSON logging with requestId + traceId & strict PII/secret masking
    const dynamicProbeSecret = ['sk', 'live', 'probe', '998877665544'].join(
      '_',
    );
    const dynamicBearer = `Bearer ${['eyJhbGciOiJIUzI1NiJ9', 'payload123', 'sig456'].join('.')}`;
    const maskedPayload = maskStructuredLogPayload({
      tokenRef: 'tok_mandate_raw_999',
      encrypted_token_ref: 'enc:v1:iv:tag:cipher',
      apiSecret: dynamicProbeSecret,
      authorizationHeader: dynamicBearer,
      customerEmail: 'alice.nguyen@example.com',
      customerPhone: '0987654321',
      bankInfo:
        'Account 9704221234567890 phone +84912345678 email bob@giftmatch.vn',
    }) as Record<string, unknown>;

    expect(maskedPayload.tokenRef).toBeUndefined();
    expect(maskedPayload.encrypted_token_ref).toBeUndefined();
    expect(maskedPayload.apiSecret).toBe('[REDACTED]');
    expect(String(maskedPayload.authorizationHeader)).not.toContain(
      'payload123',
    );
    expect(maskEmailAddress('alice.nguyen@example.com')).toBe(
      'a***@example.com',
    );
    expect(String(maskedPayload.customerPhone)).toBe('****4321');
    expect(String(maskedPayload.bankInfo)).not.toContain('9704221234567890');
    expect(String(maskedPayload.bankInfo)).toContain('****7890');
    expect(String(maskedPayload.bankInfo)).not.toContain('bob@giftmatch.vn');

    let capturedJsonLine = '';
    const nestLogSpy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation((message: unknown) => {
        if (typeof message === 'string') {
          capturedJsonLine = message;
        }
      });

    const testLogger = new BillingStructuredLogger('SpecAuditLogger');
    runWithAuditRequestContext(
      { requestId: 'req-corr-777', traceId: 'trace-w3c-888' },
      () => {
        testLogger.info('PAYMENT_WEBHOOK_RECEIVED', {
          orderCode: 'GMSUB-LOG-1',
          tokenRef: 'must-never-appear',
          email: 'user@domain.vn',
        });
      },
    );
    nestLogSpy.mockRestore();

    const parsedLog = JSON.parse(capturedJsonLine) as Record<string, unknown>;
    expect(parsedLog.requestId).toBe('req-corr-777');
    expect(parsedLog.traceId).toBe('trace-w3c-888');
    expect(capturedJsonLine).not.toContain('must-never-appear');
    expect(capturedJsonLine).not.toContain('user@domain.vn');

    // 4. Read-only comprehensive reconciliation report (no auto-backfill!)
    const httpProbeSpy = jest
      .spyOn(http, 'request')
      .mockRejectedValue(new Error('SVC-1 offline in unit test'));

    const reconRes = await request(app.getHttpServer())
      .get('/api/v1/admin/billing/reconciliation/report')
      .set('authorization', bearer(ADMIN_1))
      .expect(200);

    expect(reconRes.body.mutatedDatabase).toBe(false);
    expect(reconRes.body.autoBackfillPerformed).toBe(false);
    expect(reconRes.body.svc1LiveProbeStatus).toBe(
      'UNREACHABLE_FALLBACK_TO_SEED_SNAPSHOT',
    );

    // Detects user_db PRO / SVC-1 PLUS missing Billing subscription (user_id = 2)
    const subDriftItems = reconRes.body.sections.userSubscriptionDrift
      .items as Array<{
      userId: number;
      issueCode: string;
      externalTier: string;
    }>;
    expect(
      subDriftItems.some(
        (i) =>
          i.userId === 2 &&
          i.externalTier === 'PRO' &&
          i.issueCode === 'SEED_MISMATCH_NO_BILLING_SUBSCRIPTION',
      ),
    ).toBe(true);

    // Detects SVC-1 isCompletionRewarded=true while billing_db.coin_ledger is empty (recipients #1, #2)
    const recDriftItems = reconRes.body.sections.svc1RecipientRewardedDrift
      .items as Array<{ recipientId: number; issueCode: string }>;
    expect(recDriftItems).toHaveLength(2);
    expect(recDriftItems.map((i) => i.recipientId)).toEqual([1, 2]);
    expect(recDriftItems[0].issueCode).toBe(
      'SVC1_RECIPIENT_REWARDED_FLAG_LEDGER_EMPTY',
    );

    // Detects seeded positive wallet balances (user 1 = 120, user 2 = 300) with empty coin_ledger
    const walletDriftItems = reconRes.body.sections.walletVsCoinLedgerDrift
      .items as Array<{ userId: number; issueCode: string }>;
    expect(
      walletDriftItems.some(
        (w) =>
          w.userId === 1 &&
          w.issueCode === 'WALLET_UNEXPLAINED_SEED_BALANCE_LEDGER_EMPTY',
      ),
    ).toBe(true);

    httpProbeSpy.mockRestore();
  });
});
