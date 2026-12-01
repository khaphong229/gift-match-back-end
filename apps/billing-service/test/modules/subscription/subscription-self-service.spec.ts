import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import {
  BillingTestApp,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
} from '../../billing-test-app';
import { SubscriptionMeResponseDto } from '../../../src/modules/subscription/dto/subscription.dto';
import {
  CancelSubscriptionResponseDto,
  ChangeSubscriptionPlanResponseDto,
  SubscriptionTrialResponseDto,
} from '../../../src/modules/subscription/dto/subscription-self-service.dto';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';

jest.setTimeout(120000);

function userJwt(userId: number): string {
  return bearer({ id: userId, role: { id: 2 }, sessionId: userId });
}

async function seedActiveUserSubscription(
  dataSource: DataSource,
  params: {
    userId: number;
    planId?: number;
    startedAt?: Date;
    expiresAt?: Date;
    preferredProvider?: string;
    renewalMetadata?: Record<string, unknown>;
  },
): Promise<number> {
  const startedAt = params.startedAt ?? new Date(Date.now() - 5 * 86_400_000);
  const expiresAt = params.expiresAt ?? new Date(Date.now() + 25 * 86_400_000);
  const rows: Array<{ id: number }> = await dataSource.manager.query(
    `INSERT INTO user_subscription
       (user_id, plan_id, status, started_at, expires_at, auto_renew, next_billing_at, preferred_provider, renewal_metadata, created_at, updated_at)
     VALUES ($1, $2, 'ACTIVE', $3, $4, $7, $8, $5, $6::jsonb, $3, $3)
     RETURNING id`,
    [
      params.userId,
      params.planId ?? 2, // PLUS_MONTHLY
      startedAt,
      expiresAt,
      params.preferredProvider ?? 'PAYOS',
      JSON.stringify(
        params.renewalMetadata ?? {
          renewalMode: 'MANUAL_QR_EMAIL_REMINDER',
        },
      ),
      false,
      null,
    ],
  );
  return Number(rows[0].id);
}

describe('Prompt 19: Subscription Self-Service (Trial, Change-Plan, Cancel)', () => {
  let ctx: BillingTestApp;
  let app: INestApplication;
  let dataSource: DataSource;
  let http: ResilientHttpService;

  const prevTrialEnabled = process.env.BILLING_TRIAL_ENABLED;
  const prevTrialDays = process.env.BILLING_TRIAL_DURATION_DAYS;
  const prevTrialPlan = process.env.BILLING_TRIAL_PLAN_CODE;
  const prevProrationPolicy = process.env.BILLING_CHANGE_PLAN_PRORATION_POLICY;

  beforeEach(async () => {
    process.env.BILLING_TRIAL_ENABLED = 'true';
    process.env.BILLING_TRIAL_DURATION_DAYS = '7';
    process.env.BILLING_TRIAL_PLAN_CODE = 'PLUS_MONTHLY';
    delete process.env.BILLING_CHANGE_PLAN_PRORATION_POLICY;

    dataSource = createInMemoryWalletDataSource(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [
        {
          id: 1,
          bank_bin: '970436',
          bank_code: 'VCB',
          bank_name: 'Vietcombank',
          short_name: 'Vietcombank',
          logo_url: null,
          provider: 'VIETQR',
          provider_supported: true,
          verified_at: new Date('2026-01-15T00:00:00.000Z'),
          source: 'VIETQR_DIRECTORY',
          enabled: true,
          display_order: 1,
          version: 1,
          audit_metadata: {},
          verified_by: 'admin',
          created_by: 'system',
          updated_by: 'admin',
          created_at: new Date('2026-01-15T00:00:00.000Z'),
          updated_at: new Date('2026-01-15T00:00:00.000Z'),
        },
      ],
    );

    ctx = await createBillingTestApp({
      imports: [SubscriptionModule],
      dataSource,
    });
    app = ctx.app;
    http = ctx.http;

    jest.spyOn(http, 'request').mockImplementation((opts) =>
      Promise.resolve({
        data: { synced: true },
        telemetry: {
          serviceName: opts.serviceName,
          attempts: 1,
          durationMs: 5,
          circuitState: 'CLOSED',
        },
      }),
    );
  });

  afterEach(async () => {
    if (prevTrialEnabled === undefined) {
      delete process.env.BILLING_TRIAL_ENABLED;
    } else {
      process.env.BILLING_TRIAL_ENABLED = prevTrialEnabled;
    }
    if (prevTrialDays === undefined) {
      delete process.env.BILLING_TRIAL_DURATION_DAYS;
    } else {
      process.env.BILLING_TRIAL_DURATION_DAYS = prevTrialDays;
    }
    if (prevTrialPlan === undefined) {
      delete process.env.BILLING_TRIAL_PLAN_CODE;
    } else {
      process.env.BILLING_TRIAL_PLAN_CODE = prevTrialPlan;
    }
    if (prevProrationPolicy === undefined) {
      delete process.env.BILLING_CHANGE_PLAN_PRORATION_POLICY;
    } else {
      process.env.BILLING_CHANGE_PLAN_PRORATION_POLICY = prevProrationPolicy;
    }
    await app.close();
  });

  it('should deny trial ineligible', async () => {
    // 1. Khi chính sách trial bị tắt -> 403 TRIAL_POLICY_NOT_ENABLED
    process.env.BILLING_TRIAL_ENABLED = 'false';
    const disabledRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/trial')
      .set('Authorization', userJwt(501))
      .send({ planCode: 'PLUS_MONTHLY' });
    expect(disabledRes.status).toBe(403);
    expect((disabledRes.body as { errorCode: string }).errorCode).toBe(
      'TRIAL_POLICY_NOT_ENABLED',
    );

    process.env.BILLING_TRIAL_ENABLED = 'true';

    // 2. User 502 đã từng dùng thử trước đó -> 403 TRIAL_NOT_ELIGIBLE (ALREADY_USED_TRIAL)
    await seedActiveUserSubscription(dataSource, {
      userId: 502,
      planId: 2,
      startedAt: new Date(Date.now() - 20 * 86_400_000),
      expiresAt: new Date(Date.now() - 13 * 86_400_000), // đã hết hạn
      renewalMetadata: {
        isTrial: true,
        trialDays: 7,
      },
    });
    const usedTrialRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/trial')
      .set('Authorization', userJwt(502))
      .send({ planCode: 'PLUS_MONTHLY' });
    expect(usedTrialRes.status).toBe(403);
    expect(
      (usedTrialRes.body as { errorCode: string; reasonCode: string })
        .errorCode,
    ).toBe('TRIAL_NOT_ELIGIBLE');
    expect(
      (usedTrialRes.body as { errorCode: string; reasonCode: string })
        .reasonCode,
    ).toBe('ALREADY_USED_TRIAL');

    // 3. User 503 đang có gói active -> 403 TRIAL_NOT_ELIGIBLE (ACTIVE_SUBSCRIPTION_EXISTS)
    await seedActiveUserSubscription(dataSource, {
      userId: 503,
      planId: 2,
    });
    const activeSubRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/trial')
      .set('Authorization', userJwt(503))
      .send({ planCode: 'PLUS_MONTHLY' });
    expect(activeSubRes.status).toBe(403);
    expect(
      (activeSubRes.body as { errorCode: string; reasonCode: string })
        .errorCode,
    ).toBe('TRIAL_NOT_ELIGIBLE');
    expect(
      (activeSubRes.body as { errorCode: string; reasonCode: string })
        .reasonCode,
    ).toBe('ACTIVE_SUBSCRIPTION_EXISTS');

    // 4. User 504 đã từng có gói trả phí trong lịch sử (đã hết hạn) -> 403 TRIAL_NOT_ELIGIBLE (HISTORICAL_PAID_SUBSCRIPTION_EXISTS)
    await seedActiveUserSubscription(dataSource, {
      userId: 504,
      planId: 2,
      startedAt: new Date(Date.now() - 60 * 86_400_000),
      expiresAt: new Date(Date.now() - 30 * 86_400_000),
      renewalMetadata: { isTrial: false },
    });
    const historicalPaidRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/trial')
      .set('Authorization', userJwt(504))
      .send({ planCode: 'PLUS_MONTHLY' });
    expect(historicalPaidRes.status).toBe(403);
    expect(
      (historicalPaidRes.body as { errorCode: string; reasonCode: string })
        .errorCode,
    ).toBe('TRIAL_NOT_ELIGIBLE');
    expect(
      (historicalPaidRes.body as { errorCode: string; reasonCode: string })
        .reasonCode,
    ).toBe('HISTORICAL_PAID_SUBSCRIPTION_EXISTS');
  });

  it('should activate trial with autoRenew=false and sync tier to SVC-1 idempotently', async () => {
    const firstRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/trial')
      .set('Authorization', userJwt(510))
      .set('Idempotency-Key', 'idem-trial-510')
      .send({ planCode: 'PLUS_MONTHLY' });

    expect(firstRes.status).toBe(201);
    const body = firstRes.body as SubscriptionTrialResponseDto;
    expect(body.userId).toBe(510);
    expect(body.planCode).toBe('PLUS_MONTHLY');
    expect(body.tier).toBe('PLUS');
    expect(body.isTrial).toBe(true);
    expect(body.trialDays).toBe(7);
    expect(body.autoRenew).toBe(false);
    expect(body.nextBillingAt).toBeNull();
    expect(body.paymentMethod).toBe('NONE');
    expect(body.tierSyncStatus).toBe('SYNCED');
    expect(body.idempotentReplay).toBe(false);
    expect(http.request).toHaveBeenCalledTimes(1);

    // Gọi lại với cùng Idempotency-Key -> trả kết quả idempotentReplay=true, không tạo thêm dòng mới
    const replayRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/trial')
      .set('Authorization', userJwt(510))
      .set('Idempotency-Key', 'idem-trial-510')
      .send({ planCode: 'PLUS_MONTHLY' });

    expect(replayRes.status).toBe(201);
    const replayBody = replayRes.body as SubscriptionTrialResponseDto;
    expect(replayBody.subscriptionId).toBe(body.subscriptionId);
    expect(replayBody.idempotentReplay).toBe(true);
    expect(http.request).toHaveBeenCalledTimes(1);
  });

  it('should preserve entitlement on cancel', async () => {
    const futureExpiresAt = new Date(Date.now() + 20 * 86_400_000);
    const subId = await seedActiveUserSubscription(dataSource, {
      userId: 520,
      planId: 2, // PLUS_MONTHLY
      expiresAt: futureExpiresAt,
    });

    // Thực hiện huỷ gói (cancelAtPeriodEnd=true mặc định)
    const cancelRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/cancel')
      .set('Authorization', userJwt(520))
      .send({ reason: 'Chỉ dùng hết tháng này' });

    expect(cancelRes.status).toBe(200);
    const cancelBody = cancelRes.body as CancelSubscriptionResponseDto;
    expect(cancelBody.subscriptionId).toBe(subId);
    expect(cancelBody.status).toBe('ACTIVE');
    expect(cancelBody.cancelAtPeriodEnd).toBe(true);
    expect(cancelBody.hasActiveEntitlement).toBe(true);
    expect(cancelBody.autoRenew).toBe(false);
    expect(cancelBody.nextBillingAt).toBeNull();
    expect(cancelBody.expiresAt).toBe(futureExpiresAt.toISOString());
    expect(cancelBody.entitlementPreservedUntil).toBe(
      futureExpiresAt.toISOString(),
    );
    expect(cancelBody.entitlement.maxRecipients).toBe(50);
    expect(cancelBody.idempotentReplay).toBe(false);

    // Kiểm tra GET /api/v1/subscriptions/me vẫn giữ nguyên quyền lợi PLUS cho đến hết expires_at
    const meRes = await request(app.getHttpServer())
      .get('/api/v1/subscriptions/me')
      .set('Authorization', userJwt(520));
    expect(meRes.status).toBe(200);
    const meBody = meRes.body as SubscriptionMeResponseDto;
    expect(meBody.status).toBe('ACTIVE');
    expect(meBody.tier).toBe('PLUS');
    expect(meBody.hasActiveEntitlement).toBe(true);
    expect(meBody.isPaidEntitlement).toBe(true);
    expect(meBody.autoRenew).toBe(false);
    expect(meBody.nextBillingAt).toBeNull();
    expect(meBody.cancelledAt).not.toBeNull();
    expect(meBody.expiresAt).toBe(futureExpiresAt.toISOString());
    expect(meBody.entitlement.maxRecipients).toBe(50);

    // Gọi cancel lần 2 -> idempotentReplay = true
    const secondCancelRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/cancel')
      .set('Authorization', userJwt(520))
      .send({});
    expect(secondCancelRes.status).toBe(200);
    expect(
      (secondCancelRes.body as CancelSubscriptionResponseDto).idempotentReplay,
    ).toBe(true);
  });

  it('should quote plan change, schedule period-end change, and fail closed with 422 on immediate upgrade without proration policy', async () => {
    const expiresAt = new Date(Date.now() + 18 * 86_400_000);
    await seedActiveUserSubscription(dataSource, {
      userId: 540,
      planId: 2, // PLUS_MONTHLY (49,000 VND)
      expiresAt,
    });

    // 1. Xem báo giá (mode=QUOTE) nâng cấp lên PRO_YEARLY (399,000 VND)
    const quoteRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/change-plan')
      .set('Authorization', userJwt(540))
      .send({
        targetPlanCode: 'PRO_YEARLY',
        mode: 'QUOTE',
      });
    expect(quoteRes.status).toBe(200);
    const quoteBody = quoteRes.body as ChangeSubscriptionPlanResponseDto;
    expect(quoteBody.status).toBe('QUOTE_ONLY');
    expect(quoteBody.quote.currentPlanCode).toBe('PLUS_MONTHLY');
    expect(quoteBody.quote.targetPlanCode).toBe('PRO_YEARLY');
    expect(quoteBody.quote.changeDirection).toBe('UPGRADE');
    expect(quoteBody.quote.priceDelta).toBe(350000);

    // 2. Áp dụng nâng cấp IMMEDIATE khi chưa cấu hình BILLING_CHANGE_PLAN_PRORATION_POLICY -> 422 CHANGE_PLAN_POLICY_NOT_CONFIGURED (fail-closed)
    const immediateUpgradeRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/change-plan')
      .set('Authorization', userJwt(540))
      .send({
        targetPlanCode: 'PRO_YEARLY',
        mode: 'APPLY',
        effectiveMode: 'IMMEDIATE',
      });
    expect(immediateUpgradeRes.status).toBe(422);
    expect((immediateUpgradeRes.body as { errorCode: string }).errorCode).toBe(
      'CHANGE_PLAN_POLICY_NOT_CONFIGURED',
    );

    // 3. Lên lịch đổi gói vào kỳ tiếp theo (NEXT_BILLING_CYCLE) -> 200 SCHEDULED_AT_PERIOD_END, bảo toàn quyền lợi hiện tại đến expires_at
    const scheduledRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/change-plan')
      .set('Authorization', userJwt(540))
      .set('Idempotency-Key', 'idem-change-540')
      .send({
        targetPlanCode: 'PRO_YEARLY',
        mode: 'APPLY',
        effectiveMode: 'NEXT_BILLING_CYCLE',
      });
    expect(scheduledRes.status).toBe(200);
    const scheduledBody =
      scheduledRes.body as ChangeSubscriptionPlanResponseDto;
    expect(scheduledBody.status).toBe('SCHEDULED_AT_PERIOD_END');
    expect(scheduledBody.entitlementPreservedUntil).toBe(
      expiresAt.toISOString(),
    );
    expect(scheduledBody.idempotentReplay).toBe(false);

    // Gọi lặp lại -> idempotentReplay = true
    const replayRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/change-plan')
      .set('Authorization', userJwt(540))
      .set('Idempotency-Key', 'idem-change-540')
      .send({
        targetPlanCode: 'PRO_YEARLY',
        mode: 'APPLY',
        effectiveMode: 'NEXT_BILLING_CYCLE',
      });
    expect(replayRes.status).toBe(200);
    expect(
      (replayRes.body as ChangeSubscriptionPlanResponseDto).idempotentReplay,
    ).toBe(true);
  });
});
