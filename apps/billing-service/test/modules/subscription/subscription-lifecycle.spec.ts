import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { SubscriptionService } from '../../../src/modules/subscription/subscription.service';
import {
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  SimUserSubscriptionRow,
  USER_SERVICE_HEADERS,
} from '../../billing-test-app';

describe('Subscription Lifecycle (3-Day Renewal Reminder Email & Auto-Downgrade to FREE)', () => {
  let app: INestApplication;
  let dataSource: ReturnType<typeof createInMemoryWalletDataSource>;
  let httpRequestSpy: jest.SpyInstance;
  let subscriptionService: SubscriptionService;

  async function setupApp(
    subscriptions: SimUserSubscriptionRow[] = [],
  ): Promise<void> {
    if (app) {
      await app.close();
    }
    dataSource = createInMemoryWalletDataSource(
      undefined,
      [],
      [],
      DEFAULT_SIM_PLANS,
      subscriptions,
      [],
    );
    const harness = await createBillingTestApp({
      imports: [BillingAuthModule, SubscriptionModule],
      dataSource,
      env: {
        FRONTEND_DOMAIN: 'https://app.giftmatch.vn',
        BILLING_RENEWAL_REMINDER_DAYS_BEFORE: '3',
      },
    });
    app = harness.app;
    subscriptionService = app.get(SubscriptionService);
    httpRequestSpy = jest.spyOn(harness.http, 'request').mockResolvedValue({
      data: { ok: true, sent: true },
      telemetry: {
        serviceName: 'user-service',
        attempts: 1,
        durationMs: 1,
        circuitState: 'CLOSED',
      },
    });
  }

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('should send a 3-day renewal reminder email once per cycle and skip duplicate runs', async () => {
    const expiresIn2Days = new Date(Date.now() + 2 * 24 * 3600 * 1000);
    await setupApp([
      {
        id: 101,
        user_id: 7,
        plan_id: 2,
        status: 'ACTIVE',
        started_at: new Date(Date.now() - 28 * 24 * 3600 * 1000),
        expires_at: expiresIn2Days,
        auto_renew: false,
        next_billing_at: null,
        preferred_provider: 'PAYOS',
        renewal_metadata: {},
        cancelled_at: null,
        created_at: new Date(Date.now() - 28 * 24 * 3600 * 1000),
        updated_at: new Date(),
      },
    ]);

    const firstRun =
      await subscriptionService.runSubscriptionRenewalReminderCycle({
        reminderDaysBefore: 3,
        limit: 50,
      });

    expect(firstRun.sentCount).toBe(1);
    expect(firstRun.skippedCount).toBe(0);
    expect(httpRequestSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'user-service',
        method: 'POST',
        url: expect.stringContaining(
          '/api/v1/internal/users/7/subscription-renewal-reminder',
        ),
        body: expect.objectContaining({
          planCode: 'PLUS_MONTHLY',
          renewUrl: expect.stringContaining(
            '/thanh-toan?planCode=PLUS_MONTHLY&renew=1',
          ),
        }),
      }),
    );

    httpRequestSpy.mockClear();

    // Second run on the same expiry cycle must NOT send duplicate email
    const secondRun =
      await subscriptionService.runSubscriptionRenewalReminderCycle({
        reminderDaysBefore: 3,
        limit: 50,
      });
    expect(secondRun.sentCount).toBe(0);
    expect(secondRun.skippedCount).toBe(1);
    expect(httpRequestSpy).not.toHaveBeenCalled();
  });

  it('should automatically downgrade expired paid subscriptions to FREE and sync tier to user-service', async () => {
    const expiredYesterday = new Date(Date.now() - 24 * 3600 * 1000);
    await setupApp([
      {
        id: 102,
        user_id: 7,
        plan_id: 3,
        status: 'ACTIVE',
        started_at: new Date(Date.now() - 366 * 24 * 3600 * 1000),
        expires_at: expiredYesterday,
        auto_renew: false,
        next_billing_at: null,
        preferred_provider: 'PAYOS',
        renewal_metadata: {},
        cancelled_at: null,
        created_at: new Date(Date.now() - 366 * 24 * 3600 * 1000),
        updated_at: new Date(),
      },
    ]);

    const result =
      await subscriptionService.runSubscriptionExpiryDowngradeCycle({
        limit: 50,
      });

    expect(result.downgradedCount).toBe(1);
    expect(result.pendingSyncCount).toBe(0);
    expect(result.items[0]).toMatchObject({
      subscriptionId: 102,
      userId: 7,
      newTier: 'FREE',
      outcome: 'DOWNGRADED_TO_FREE',
      tierSyncStatus: 'SYNCED',
    });
    expect(httpRequestSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'user-service',
        method: 'PATCH',
        url: expect.stringContaining(
          '/api/v1/internal/users/7/subscription-tier',
        ),
        body: expect.objectContaining({
          tier: 'FREE',
          maxRecipientsQuota: 3,
        }),
      }),
    );
  });

  it('should trigger combined renewal-reminder and expiry-downgrade cycle via internal service endpoint', async () => {
    await setupApp([
      {
        id: 201,
        user_id: 7,
        plan_id: 2,
        status: 'ACTIVE',
        started_at: new Date(Date.now() - 28 * 24 * 3600 * 1000),
        expires_at: new Date(Date.now() + 2 * 24 * 3600 * 1000),
        auto_renew: false,
        next_billing_at: null,
        preferred_provider: 'PAYOS',
        renewal_metadata: {},
        cancelled_at: null,
        created_at: new Date(Date.now() - 28 * 24 * 3600 * 1000),
        updated_at: new Date(),
      },
      {
        id: 202,
        user_id: 8,
        plan_id: 2,
        status: 'ACTIVE',
        started_at: new Date(Date.now() - 31 * 24 * 3600 * 1000),
        expires_at: new Date(Date.now() - 3600 * 1000),
        auto_renew: false,
        next_billing_at: null,
        preferred_provider: 'PAYOS',
        renewal_metadata: {},
        cancelled_at: null,
        created_at: new Date(Date.now() - 31 * 24 * 3600 * 1000),
        updated_at: new Date(),
      },
    ]);
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    const res = await request(server)
      .post('/api/v1/internal/subscriptions/process-lifecycle')
      .set(USER_SERVICE_HEADERS)
      .send({ reminderDaysBefore: 3, limit: 50 })
      .expect(200);

    expect(res.body).toMatchObject({
      reminders: { sentCount: 1 },
      expirations: { downgradedCount: 1 },
    });
  });
});
