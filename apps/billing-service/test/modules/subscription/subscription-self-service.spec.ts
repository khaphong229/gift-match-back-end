import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import { encryptMandateSecret } from '../../../src/common/utils/mandate-crypto.util';
import {
  BillingTestApp,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  TEST_JWT_SECRET,
} from '../../billing-test-app';
import { SubscriptionMeResponseDto } from '../../../src/modules/subscription/dto/subscription.dto';
import {
  CancelSubscriptionResponseDto,
  ChangeSubscriptionPlanResponseDto,
  SubscriptionTrialResponseDto,
  UpdateSubscriptionAutoRenewResponseDto,
  UpdateSubscriptionPaymentMethodResponseDto,
} from '../../../src/modules/subscription/dto/subscription-self-service.dto';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';

jest.setTimeout(120000);

const TEST_MANDATE_KEY = TEST_JWT_SECRET;

function userJwt(userId: number): string {
  return bearer({ id: userId, role: { id: 2 }, sessionId: userId });
}

async function seedMandate(
  dataSource: DataSource,
  params: {
    id: string;
    userId: number;
    status?: 'ACTIVE' | 'PENDING' | 'REVOKED';
    bankBin?: string;
    bankCode?: string;
    bankName?: string;
  },
): Promise<string> {
  const status = params.status ?? 'ACTIVE';
  const bankBin = params.bankBin ?? '970436';
  const bankCode = params.bankCode ?? 'VCB';
  const bankName = params.bankName ?? 'Vietcombank';
  const now = new Date('2026-11-10T08:00:00.000Z');
  const encryptedToken = encryptMandateSecret(
    `tok-ref-self-service-${params.userId}`,
    TEST_MANDATE_KEY,
  );
  const encryptedPhone = encryptMandateSecret('0912345678', TEST_MANDATE_KEY);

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
      params.id,
      params.userId,
      'TINGEE',
      `GMDDR-SELF-${params.id}`,
      status === 'ACTIVE' ? `tingee-sub-${params.id}` : null,
      status === 'ACTIVE' ? encryptedToken : null,
      encryptedPhone,
      '091***5678',
      bankBin,
      bankCode,
      bankName,
      '****6789',
      'NGUYEN VAN A',
      'https://giftmatch.vn/billing/direct-debit/return',
      null,
      status,
      status === 'ACTIVE' ? 'SIGNED_REGISTER_WEBHOOK' : null,
      true,
      'AWAITING_ACCOUNT_CONFIRMATION',
      false,
      null,
      status === 'ACTIVE' ? now : null,
      status === 'REVOKED' ? now : null,
      null,
      null,
      JSON.stringify({ seededForSelfServiceSpec: true }),
      now,
    ],
  );
  return params.id;
}

async function seedActiveUserSubscription(
  dataSource: DataSource,
  params: {
    userId: number;
    planId?: number;
    autoRenew?: boolean;
    startedAt?: Date;
    expiresAt?: Date;
    preferredProvider?: string;
    renewalMetadata?: Record<string, unknown>;
  },
): Promise<number> {
  const startedAt = params.startedAt ?? new Date(Date.now() - 5 * 86_400_000);
  const expiresAt = params.expiresAt ?? new Date(Date.now() + 25 * 86_400_000);
  const autoRenew = params.autoRenew ?? true;
  const nextBillingAt = autoRenew ? expiresAt : null;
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
      params.preferredProvider ?? 'TINGEE',
      JSON.stringify(
        params.renewalMetadata ?? {
          nextPaymentMethod: 'DIRECT_DEBIT',
          autoRenewConsent: true,
          consentedAmount: 49000,
        },
      ),
      autoRenew,
      nextBillingAt,
    ],
  );
  return Number(rows[0].id);
}

describe('Prompt 19: Subscription Self-Service (Trial, Change-Plan, Cancel, Auto-Renew, Payment-Method)', () => {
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
          provider: 'TINGEE',
          provider_supported: true,
          verified_at: new Date('2026-01-15T00:00:00.000Z'),
          source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
          enabled: true,
          display_order: 1,
          version: 1,
          audit_metadata: { certifiedByMerchantContract: true },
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
      autoRenew: false,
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
      autoRenew: false,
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

    // 5. User 505 đủ điều kiện nhưng gửi autoRenewAfterTrial=true mà không có consent hoặc mandate -> 400 TRIAL_AUTO_RENEW_REQUIRES_CONSENT_AND_MANDATE
    const noConsentRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/trial')
      .set('Authorization', userJwt(505))
      .send({
        planCode: 'PLUS_MONTHLY',
        autoRenewAfterTrial: true,
        trialAutoRenewConsent: false,
      });
    expect(noConsentRes.status).toBe(400);
    expect((noConsentRes.body as { errorCode: string }).errorCode).toBe(
      'TRIAL_AUTO_RENEW_REQUIRES_CONSENT_AND_MANDATE',
    );
  });

  it('should activate trial with autoRenew=false by default and sync tier to SVC-1 idempotently', async () => {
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
    const mandateId = await seedMandate(dataSource, {
      id: 'ddm-cancel-520',
      userId: 520,
      status: 'ACTIVE',
    });
    const subId = await seedActiveUserSubscription(dataSource, {
      userId: 520,
      planId: 2, // PLUS_MONTHLY
      autoRenew: true,
      expiresAt: futureExpiresAt,
      renewalMetadata: {
        nextPaymentMethod: 'DIRECT_DEBIT',
        mandateId,
        autoRenewConsent: true,
        consentedAmount: 49000,
      },
    });

    // Thực hiện huỷ gói (cancelAtPeriodEnd=true mặc định)
    const cancelRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/cancel')
      .set('Authorization', userJwt(520))
      .send({ reason: 'Chi dùng hết tháng này' });

    expect(cancelRes.status).toBe(200);
    const cancelBody = cancelRes.body as CancelSubscriptionResponseDto;
    expect(cancelBody.subscriptionId).toBe(subId);
    expect(cancelBody.status).toBe('ACTIVE');
    expect(cancelBody.cancelAtPeriodEnd).toBe(true);
    expect(cancelBody.hasActiveEntitlement).toBe(true);
    expect(cancelBody.autoRenew).toBe(false);
    expect(cancelBody.nextBillingAt).toBeNull();
    expect(cancelBody.mandateUnlinked).toBe(false);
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

    // Kiểm tra mandate vẫn còn ACTIVE (cancel không tự động unlink mandate)
    const mandates: Array<{ status: string }> = await dataSource.manager.query(
      `SELECT id, user_id, provider, provider_request_id, subscription_id, encrypted_token_ref,
              encrypted_phone, masked_phone, bank_bin, bank_code, bank_name, masked_account,
              account_holder_name, return_url, authorization_url, status, activation_source,
              requires_account_confirmation_per_charge, charge_confirmation_state,
              requires_reconciliation, last_reconciliation_error, activated_at,
              revoked_at, revoke_reason, expires_at, audit_metadata, created_at, updated_at
         FROM direct_debit_mandate
        WHERE id = $1`,
      [mandateId],
    );
    expect(mandates[0]?.status).toBe('ACTIVE');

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

  it('should reject auto-renew without mandate', async () => {
    // 1. User 530 có gói trả phí qua BANK_TRANSFER và KHÔNG có mandate Direct Debit -> 400 ACTIVE_DIRECT_DEBIT_MANDATE_REQUIRED
    await seedActiveUserSubscription(dataSource, {
      userId: 530,
      planId: 2,
      autoRenew: false,
      renewalMetadata: {
        nextPaymentMethod: 'BANK_TRANSFER',
      },
    });

    const noMandateRes = await request(app.getHttpServer())
      .patch('/api/v1/subscriptions/auto-renew')
      .set('Authorization', userJwt(530))
      .send({ autoRenew: true, autoRenewConsent: true });

    expect(noMandateRes.status).toBe(400);
    expect((noMandateRes.body as { errorCode: string }).errorCode).toBe(
      'ACTIVE_DIRECT_DEBIT_MANDATE_REQUIRED',
    );

    // 2. User 531 có mandate chỉ ở trạng thái PENDING -> 400 ACTIVE_DIRECT_DEBIT_MANDATE_REQUIRED
    const pendingMandateId = await seedMandate(dataSource, {
      id: 'ddm-pending-531',
      userId: 531,
      status: 'PENDING',
    });
    await seedActiveUserSubscription(dataSource, {
      userId: 531,
      planId: 2,
      autoRenew: false,
      renewalMetadata: {
        nextPaymentMethod: 'DIRECT_DEBIT',
        mandateId: pendingMandateId,
      },
    });

    const pendingMandateRes = await request(app.getHttpServer())
      .patch('/api/v1/subscriptions/auto-renew')
      .set('Authorization', userJwt(531))
      .send({
        autoRenew: true,
        autoRenewConsent: true,
        mandateId: pendingMandateId,
      });

    expect(pendingMandateRes.status).toBe(400);
    expect((pendingMandateRes.body as { errorCode: string }).errorCode).toBe(
      'ACTIVE_DIRECT_DEBIT_MANDATE_REQUIRED',
    );

    // 3. User 532 có mandate ACTIVE nhưng gửi mandateId của user khác (531) -> 403 FORBIDDEN_MANDATE_OWNER
    const activeMandate532 = await seedMandate(dataSource, {
      id: 'ddm-active-532',
      userId: 532,
      status: 'ACTIVE',
    });
    await seedActiveUserSubscription(dataSource, {
      userId: 532,
      planId: 2,
      autoRenew: false,
      renewalMetadata: {
        nextPaymentMethod: 'DIRECT_DEBIT',
      },
    });

    const foreignMandateRes = await request(app.getHttpServer())
      .patch('/api/v1/subscriptions/auto-renew')
      .set('Authorization', userJwt(532))
      .send({
        autoRenew: true,
        autoRenewConsent: true,
        mandateId: pendingMandateId,
      });
    expect(foreignMandateRes.status).toBe(403);
    expect((foreignMandateRes.body as { errorCode: string }).errorCode).toBe(
      'FORBIDDEN_MANDATE_OWNER',
    );

    // 4. User 532 có mandate ACTIVE nhưng thiếu autoRenewConsent=true -> 400 AUTO_RENEW_CONSENT_REQUIRED
    const missingConsentRes = await request(app.getHttpServer())
      .patch('/api/v1/subscriptions/auto-renew')
      .set('Authorization', userJwt(532))
      .send({
        autoRenew: true,
        autoRenewConsent: false,
        mandateId: activeMandate532,
      });
    expect(missingConsentRes.status).toBe(400);
    expect((missingConsentRes.body as { errorCode: string }).errorCode).toBe(
      'AUTO_RENEW_CONSENT_REQUIRED',
    );

    // 5. User 532 có mandate ACTIVE + autoRenewConsent=true -> bật autoRenew thành công
    const enableRes = await request(app.getHttpServer())
      .patch('/api/v1/subscriptions/auto-renew')
      .set('Authorization', userJwt(532))
      .send({
        autoRenew: true,
        autoRenewConsent: true,
        mandateId: activeMandate532,
      });
    expect(enableRes.status).toBe(200);
    const enableBody = enableRes.body as UpdateSubscriptionAutoRenewResponseDto;
    expect(enableBody.autoRenew).toBe(true);
    expect(enableBody.paymentMethod).toBe('DIRECT_DEBIT');
    expect(enableBody.nextBillingAt).not.toBeNull();
    expect(enableBody.mandate?.status).toBe('ACTIVE');

    // 6. Tắt autoRenew=false -> thành công và không unlink mandate
    const disableRes = await request(app.getHttpServer())
      .patch('/api/v1/subscriptions/auto-renew')
      .set('Authorization', userJwt(532))
      .send({ autoRenew: false });
    expect(disableRes.status).toBe(200);
    const disableBody =
      disableRes.body as UpdateSubscriptionAutoRenewResponseDto;
    expect(disableBody.autoRenew).toBe(false);
    expect(disableBody.nextBillingAt).toBeNull();
    expect(disableBody.mandateUnlinked).toBe(false);
  });

  it('should quote plan change, schedule period-end change, and fail closed with 422 on immediate upgrade without proration policy', async () => {
    const expiresAt = new Date(Date.now() + 18 * 86_400_000);
    await seedActiveUserSubscription(dataSource, {
      userId: 540,
      planId: 2, // PLUS_MONTHLY (49,000 VND)
      expiresAt,
    });

    // 1. Xem báo giá (mode=QUOTE) nâng cấp lên PRO_YEARLY (499,000 VND)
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
        autoRenewConsent: true,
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
        autoRenewConsent: true,
      });
    expect(replayRes.status).toBe(200);
    expect(
      (replayRes.body as ChangeSubscriptionPlanResponseDto).idempotentReplay,
    ).toBe(true);
  });

  it('should update next billing payment method for BANK_TRANSFER and DIRECT_DEBIT while enforcing ownership and mandate status', async () => {
    const mandate550 = await seedMandate(dataSource, {
      id: 'ddm-active-550',
      userId: 550,
      status: 'ACTIVE',
    });
    const mandateOther = await seedMandate(dataSource, {
      id: 'ddm-active-999',
      userId: 999,
      status: 'ACTIVE',
    });
    await seedActiveUserSubscription(dataSource, {
      userId: 550,
      planId: 2,
      autoRenew: true,
      renewalMetadata: {
        nextPaymentMethod: 'DIRECT_DEBIT',
        mandateId: mandate550,
        autoRenewConsent: true,
      },
    });

    // 1. Phương thức không hợp lệ -> 400 UNSUPPORTED_PAYMENT_METHOD
    const invalidMethodRes = await request(app.getHttpServer())
      .patch('/api/v1/subscriptions/payment-method')
      .set('Authorization', userJwt(550))
      .send({ paymentMethod: 'CREDIT_CARD' });
    expect(invalidMethodRes.status).toBe(400);
    expect((invalidMethodRes.body as { errorCode: string }).errorCode).toBe(
      'UNSUPPORTED_PAYMENT_METHOD',
    );

    // 2. BANK_TRANSFER kèm autoRenew=true -> 400 BANK_TRANSFER_CANNOT_AUTO_RENEW
    const invalidBankTransferAutoRenew = await request(app.getHttpServer())
      .patch('/api/v1/subscriptions/payment-method')
      .set('Authorization', userJwt(550))
      .send({ paymentMethod: 'BANK_TRANSFER', autoRenew: true });
    expect(invalidBankTransferAutoRenew.status).toBe(400);
    expect(
      (invalidBankTransferAutoRenew.body as { errorCode: string }).errorCode,
    ).toBe('BANK_TRANSFER_CANNOT_AUTO_RENEW');

    // 3. Chuyển sang BANK_TRANSFER hợp lệ -> tự động tắt autoRenew, không unlink mandate
    const toBankTransferRes = await request(app.getHttpServer())
      .patch('/api/v1/subscriptions/payment-method')
      .set('Authorization', userJwt(550))
      .send({ paymentMethod: 'BANK_TRANSFER' });
    expect(toBankTransferRes.status).toBe(200);
    const btBody =
      toBankTransferRes.body as UpdateSubscriptionPaymentMethodResponseDto;
    expect(btBody.paymentMethod).toBe('BANK_TRANSFER');
    expect(btBody.autoRenew).toBe(false);
    expect(btBody.nextBillingAt).toBeNull();
    expect(btBody.mandateUnlinked).toBe(false);

    // 4. Chọn DIRECT_DEBIT với mandateId của người khác -> 403 FORBIDDEN_MANDATE_OWNER
    const foreignMandateRes = await request(app.getHttpServer())
      .patch('/api/v1/subscriptions/payment-method')
      .set('Authorization', userJwt(550))
      .send({
        paymentMethod: 'DIRECT_DEBIT',
        mandateId: mandateOther,
      });
    expect(foreignMandateRes.status).toBe(403);
    expect((foreignMandateRes.body as { errorCode: string }).errorCode).toBe(
      'FORBIDDEN_MANDATE_OWNER',
    );

    // 5. Chuyển lại sang DIRECT_DEBIT với mandate ACTIVE của chính user 550
    const toDirectDebitRes = await request(app.getHttpServer())
      .patch('/api/v1/subscriptions/payment-method')
      .set('Authorization', userJwt(550))
      .send({
        paymentMethod: 'DIRECT_DEBIT',
        mandateId: mandate550,
        autoRenew: true,
        autoRenewConsent: true,
      });
    expect(toDirectDebitRes.status).toBe(200);
    const ddBody =
      toDirectDebitRes.body as UpdateSubscriptionPaymentMethodResponseDto;
    expect(ddBody.paymentMethod).toBe('DIRECT_DEBIT');
    expect(ddBody.autoRenew).toBe(true);
    expect(ddBody.nextBillingAt).not.toBeNull();
    expect(ddBody.mandate?.status).toBe('ACTIVE');
  });
});
