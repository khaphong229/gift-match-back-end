import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import { encryptMandateSecret } from '../../../src/common/utils/mandate-crypto.util';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  signTingeeWebhookRequest,
  SimDirectDebitMandateRow,
  SimPlanRow,
  TEST_JWT_SECRET,
  USER_7,
  USER_SERVICE_HEADERS,
} from '../../billing-test-app';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';

const USER_2 = { id: 2, role: { id: 2 }, sessionId: 12 };

describe('Admin Subscription Plans CRUD, Pricing/Version/EffectiveAt & Snapshot Protection (M09 Prompt 33)', () => {
  let app: INestApplication;
  let dataSource: DataSource;

  async function setupApp(options?: {
    plans?: SimPlanRow[];
    directDebitMandates?: SimDirectDebitMandateRow[];
  }): Promise<void> {
    if (app) {
      await app.close();
    }
    dataSource = createInMemoryWalletDataSource(
      undefined,
      [],
      [],
      options?.plans ?? DEFAULT_SIM_PLANS,
      [],
      [],
      [
        {
          id: 1,
          bank_bin: '970422',
          bank_code: 'MB',
          bank_name: 'Ngân hàng TMCP Quân Đội',
          short_name: 'MBBank',
          logo_url: null,
          provider: 'TINGEE',
          provider_supported: true,
          verified_at: new Date('2026-11-01T00:00:00.000Z'),
          source: 'TINGEE_F2_CERTIFIED',
          enabled: true,
          display_order: 1,
          version: 1,
          audit_metadata: null,
          verified_by: 'admin-1',
          created_by: 'admin-1',
          updated_by: 'admin-1',
          created_at: new Date('2026-11-01T00:00:00.000Z'),
          updated_at: new Date('2026-11-01T00:00:00.000Z'),
        },
      ],
      options?.directDebitMandates ?? [],
    );

    const testApp = await createBillingTestApp({
      imports: [BillingAuthModule, SubscriptionModule],
      dataSource,
    });
    app = testApp.app;

    jest.spyOn(testApp.http, 'request').mockResolvedValue({
      data: { ok: true },
      telemetry: {
        serviceName: 'user-service',
        attempts: 1,
        durationMs: 1,
        circuitState: 'CLOSED',
      },
    });
  }

  beforeEach(async () => {
    await setupApp();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('should deny non-admin', async () => {
    const server = app.getHttpServer();

    // 1. Missing JWT -> 401 MISSING_JWT
    const noJwtList = await request(server)
      .get('/api/v1/admin/subscription-plans')
      .expect(401);
    expect(noJwtList.body.errorCode).toBe('MISSING_JWT');

    const noJwtCreate = await request(server)
      .post('/api/v1/admin/subscription-plans')
      .send({
        code: 'PLUS_QUARTERLY',
        tier: 'PLUS',
        name: 'Gói Plus Quý',
        priceVnd: 129000,
        billingCycleDays: 90,
      })
      .expect(401);
    expect(noJwtCreate.body.errorCode).toBe('MISSING_JWT');

    const noJwtPatch = await request(server)
      .patch('/api/v1/admin/subscription-plans/2')
      .send({ expectedVersion: 1, priceVnd: 59000 })
      .expect(401);
    expect(noJwtPatch.body.errorCode).toBe('MISSING_JWT');

    // 2. Standard USER JWT (role.id = 2) -> 403 FORBIDDEN_ROLE even with spoofed x-user-role: ADMIN
    const userList = await request(server)
      .get('/api/v1/admin/subscription-plans')
      .set('Authorization', bearer(USER_7))
      .set('x-user-role', 'ADMIN')
      .expect(403);
    expect(userList.body.errorCode).toBe('FORBIDDEN_ROLE');

    const userCreate = await request(server)
      .post('/api/v1/admin/subscription-plans')
      .set('Authorization', bearer(USER_7))
      .set('x-user-role', '1')
      .send({
        code: 'PLUS_QUARTERLY',
        tier: 'PLUS',
        name: 'Gói Plus Quý',
        priceVnd: 129000,
        billingCycleDays: 90,
      })
      .expect(403);
    expect(userCreate.body.errorCode).toBe('FORBIDDEN_ROLE');

    const userPatch = await request(server)
      .patch('/api/v1/admin/subscription-plans/2')
      .set('Authorization', bearer(USER_7))
      .set('x-user-role', 'ADMIN')
      .send({ expectedVersion: 1, priceVnd: 59000 })
      .expect(403);
    expect(userPatch.body.errorCode).toBe('FORBIDDEN_ROLE');

    // 3. Spoofed x-user-id header on ADMIN token -> 403 SPOOFED_IDENTITY_HEADER
    const spoofedAdmin = await request(server)
      .get('/api/v1/admin/subscription-plans')
      .set('Authorization', bearer(ADMIN_1))
      .set('x-user-id', '999')
      .expect(403);
    expect(spoofedAdmin.body.errorCode).toBe('SPOOFED_IDENTITY_HEADER');
  });

  it('should reject stale version', async () => {
    const server = app.getHttpServer();

    // 1. Admin lists all plans -> sees 3 seeded plans with version = 1 and SVC-1 mapping
    const initialList = await request(server)
      .get('/api/v1/admin/subscription-plans')
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    expect(initialList.body.total).toBe(3);
    expect(initialList.body.activeCount).toBe(3);
    expect(
      initialList.body.items.map((p: { code: string; tier: string }) => [
        p.code,
        p.tier,
      ]),
    ).toEqual([
      ['FREE', 'FREE'],
      ['PLUS_MONTHLY', 'PLUS'],
      ['PRO_YEARLY', 'PRO'],
    ]);

    // 2. Admin creates a new plan PLUS_QUARTERLY (90 days, 129000 VND, trialDays = 7)
    const createdRes = await request(server)
      .post('/api/v1/admin/subscription-plans')
      .set('Authorization', bearer(ADMIN_1))
      .set('Idempotency-Key', 'create-plus-q4-1')
      .send({
        code: 'PLUS_QUARTERLY',
        tier: 'PLUS',
        name: 'Gói GiftMatch Plus (Quý)',
        description: 'Mở khóa 50 hồ sơ trong 90 ngày & tặng 600 Coin',
        priceVnd: 129000,
        billingCycleDays: 90,
        trialDays: 7,
        benefits: {
          maxRecipients: 50,
          dailyFreeSpins: 3,
          bonusCoins: 600,
        },
        effectiveAt: '2026-11-15T00:00:00.000Z',
        isActive: true,
        reason: 'Bổ sung gói chu kỳ 90 ngày',
      })
      .expect(201);

    expect(createdRes.body).toMatchObject({
      code: 'PLUS_QUARTERLY',
      tier: 'PLUS',
      name: 'Gói GiftMatch Plus (Quý)',
      price: 129000,
      priceVnd: 129000,
      billingCycleDays: 90,
      periodDays: 90,
      trialDays: 7,
      isActive: true,
      effectiveAt: '2026-11-15T00:00:00.000Z',
      version: 1,
      svc1TierMapping: {
        planCode: 'PLUS_QUARTERLY',
        svc1Tier: 'PLUS',
        maxRecipientsQuota: 50,
        canonicalSeedCode: false,
      },
    });
    expect(createdRes.body.auditTrail).toHaveLength(1);
    expect(createdRes.body.auditTrail[0]).toMatchObject({
      action: 'CREATE',
      fromVersion: null,
      toVersion: 1,
      actorAdminId: ADMIN_1.id,
    });

    // 3. Reject duplicate plan code (409 DUPLICATE_SUBSCRIPTION_PLAN_CODE) and duplicate active plan identity (409 DUPLICATE_ACTIVE_PLAN_IDENTITY)
    const dupCode = await request(server)
      .post('/api/v1/admin/subscription-plans')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        code: 'PLUS_MONTHLY',
        tier: 'PLUS',
        name: 'Gói Plus Trùng Mã',
        priceVnd: 69000,
        billingCycleDays: 60,
      })
      .expect(409);
    expect(dupCode.body.errorCode).toBe('DUPLICATE_SUBSCRIPTION_PLAN_CODE');

    const dupActiveIdentity = await request(server)
      .post('/api/v1/admin/subscription-plans')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        code: 'PLUS_30D_ALT',
        tier: 'PLUS',
        name: 'Gói Plus 30 Ngày Trùng Identity Active',
        priceVnd: 55000,
        billingCycleDays: 30,
        isActive: true,
      })
      .expect(409);
    expect(dupActiveIdentity.body.errorCode).toBe(
      'DUPLICATE_ACTIVE_PLAN_IDENTITY',
    );

    // 4. Reject invalid SVC-1 canonical tier mapping & invalid pricing
    const badTierMapping = await request(server)
      .patch('/api/v1/admin/subscription-plans/2')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        tier: 'PRO',
      })
      .expect(400);
    expect(badTierMapping.body.errorCode).toBe('INVALID_PLAN_TIER_MAPPING');

    const deactivateFree = await request(server)
      .patch('/api/v1/admin/subscription-plans/1')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        isActive: false,
      })
      .expect(400);
    expect(deactivateFree.body.errorCode).toBe(
      'CANNOT_DEACTIVATE_DEFAULT_FREE_PLAN',
    );

    // 5. Update PLUS_MONTHLY (id=2) with expectedVersion=1 -> succeeds (version becomes 2)
    const patchV2 = await request(server)
      .patch('/api/v1/admin/subscription-plans/2')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        priceVnd: 59000,
        trialDays: 7,
        benefits: {
          maxRecipients: 60,
          dailyFreeSpins: 4,
          bonusCoins: 250,
        },
        effectiveAt: '2026-12-01T00:00:00.000Z',
        reason: 'Nâng cấp gói Plus đợt 1',
      })
      .expect(200);

    expect(patchV2.body).toMatchObject({
      id: 2,
      code: 'PLUS_MONTHLY',
      tier: 'PLUS',
      priceVnd: 59000,
      trialDays: 7,
      version: 2,
      effectiveAt: '2026-12-01T00:00:00.000Z',
      benefits: {
        maxRecipients: 60,
        dailyFreeSpins: 4,
        bonusCoins: 250,
      },
    });

    // 6. Stale version (expectedVersion = 1 when currentVersion = 2) -> 409 SUBSCRIPTION_PLAN_VERSION_CONFLICT
    const staleRes = await request(server)
      .patch('/api/v1/admin/subscription-plans/2')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        priceVnd: 69000,
        reason: 'Cập nhật với version cũ',
      })
      .expect(409);
    expect(staleRes.body.errorCode).toBe('SUBSCRIPTION_PLAN_VERSION_CONFLICT');

    // 7. Concurrent update race: two simultaneous PATCH requests both sending expectedVersion = 2
    const [race1, race2] = await Promise.all([
      request(server)
        .patch('/api/v1/admin/subscription-plans/2')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          expectedVersion: 2,
          priceVnd: 69000,
          reason: 'Concurrent update A',
        }),
      request(server)
        .patch('/api/v1/admin/subscription-plans/2')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          expectedVersion: 2,
          priceVnd: 75000,
          reason: 'Concurrent update B',
        }),
    ]);

    const statuses = [race1.status, race2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const conflictRes = race1.status === 409 ? race1 : race2;
    const winnerRes = race1.status === 200 ? race1 : race2;
    expect(conflictRes.body.errorCode).toBe(
      'SUBSCRIPTION_PLAN_VERSION_CONFLICT',
    );
    expect(winnerRes.body.version).toBe(3);

    // 8. Safe rollback to version 1 -> restores original 49000 VND and maxRecipients = 50, increments version to 4
    const rollbackRes = await request(server)
      .patch('/api/v1/admin/subscription-plans/2')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 3,
        rollbackToVersion: 1,
        reason: 'Rollback khẩn cấp về cấu hình gốc version 1',
      })
      .expect(200);

    expect(rollbackRes.body).toMatchObject({
      id: 2,
      code: 'PLUS_MONTHLY',
      priceVnd: 49000,
      trialDays: 0,
      version: 4,
      benefits: {
        maxRecipients: 50,
        dailyFreeSpins: 3,
        bonusCoins: 200,
      },
    });
    expect(
      rollbackRes.body.auditTrail[rollbackRes.body.auditTrail.length - 1],
    ).toMatchObject({
      action: 'ROLLBACK',
      fromVersion: 3,
      toVersion: 4,
      actorAdminId: ADMIN_1.id,
    });
  });

  it('should keep historical price snapshot', async () => {
    const encryptedTokenRef = encryptMandateSecret(
      'tok_ref_user2_active_mandate',
      TEST_JWT_SECRET,
    );
    const encryptedPhone = encryptMandateSecret('0912345678', TEST_JWT_SECRET);

    await setupApp({
      directDebitMandates: [
        {
          id: '00000000-0000-4000-8000-000000000202',
          user_id: 2,
          provider: 'TINGEE',
          provider_request_id: 'GMDD-U2-001',
          subscription_id: 'tingee_sub_u2_001',
          encrypted_token_ref: encryptedTokenRef,
          encrypted_phone: encryptedPhone,
          masked_phone: '091***5678',
          bank_bin: '970422',
          bank_code: 'MB',
          bank_name: 'Ngân hàng TMCP Quân Đội',
          masked_account: '******1234',
          account_holder_name: 'NGUYEN VAN B',
          return_url: 'https://giftmatch.vn/billing/return',
          authorization_url: null,
          status: 'ACTIVE',
          activation_source: 'SIGNED_REGISTER_WEBHOOK',
          requires_account_confirmation_per_charge: true,
          charge_confirmation_state: 'AWAITING_ACCOUNT_CONFIRMATION',
          requires_reconciliation: false,
          last_reconciliation_error: null,
          activated_at: new Date('2026-11-01T00:00:00.000Z'),
          revoked_at: null,
          revoke_reason: null,
          expires_at: null,
          audit_metadata: null,
          created_at: new Date('2026-11-01T00:00:00.000Z'),
          updated_at: new Date('2026-11-01T00:00:00.000Z'),
        },
      ],
    });

    const server = app.getHttpServer();

    // 1. User 7 creates a PENDING checkout order for PLUS_MONTHLY at initial price 49,000 VND
    const pendingCheckout = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        paymentMethod: 'BANK_TRANSFER',
        provider: 'TINGEE',
      })
      .expect(201);

    expect(pendingCheckout.body.amount).toBe(49000);
    expect(pendingCheckout.body.planSnapshot.price).toBe(49000);
    expect(pendingCheckout.body.planSnapshot.version).toBe(1);

    // 2. User 2 creates and pays a checkout order for PLUS_MONTHLY at initial price 49,000 VND
    const paidCheckout = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_2))
      .send({
        planCode: 'PLUS_MONTHLY',
        paymentMethod: 'BANK_TRANSFER',
        provider: 'TINGEE',
      })
      .expect(201);

    const signedPaid = signTingeeWebhookRequest(
      {
        orderCode: String(paidCheckout.body.orderCode),
        amountPaid: 49000,
        currency: 'VND',
        providerTxId: 'FT-USER2-INITIAL-49K',
        paymentStatus: 'SUCCESS',
        code: '00',
      },
      { eventId: 'evt-8801' },
    );
    await request(server)
      .post('/api/v1/payments/webhook')
      .set(signedPaid.headers)
      .send(signedPaid.rawBody)
      .expect(200);

    // 3. Admin increases PLUS_MONTHLY price from 49,000 VND to 79,000 VND and changes name & maxRecipients (50 -> 80)
    const adminUpdate = await request(server)
      .patch('/api/v1/admin/subscription-plans/2')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        name: 'Gói GiftMatch Plus 2027 (Tăng Giá)',
        priceVnd: 79000,
        benefits: {
          maxRecipients: 80,
          dailyFreeSpins: 5,
          bonusCoins: 300,
        },
        effectiveAt: '2026-12-01T00:00:00.000Z',
        reason: 'Điều chỉnh bảng giá Plus năm mới',
      })
      .expect(200);

    expect(adminUpdate.body.version).toBe(2);
    expect(adminUpdate.body.priceVnd).toBe(79000);

    // 4. Public catalog GET /api/v1/subscriptions/plans reflects the new DB price (79,000 VND, not hardcoded 49,000)
    const publicPlans = await request(server)
      .get('/api/v1/subscriptions/plans')
      .expect(200);
    const updatedPlusPublic = publicPlans.body.find(
      (p: { code: string }) => p.code === 'PLUS_MONTHLY',
    );
    expect(updatedPlusPublic).toMatchObject({
      code: 'PLUS_MONTHLY',
      tier: 'PLUS',
      name: 'Gói GiftMatch Plus 2027 (Tăng Giá)',
      price: 79000,
      features: {
        maxRecipients: 80,
        dailyFreeSpins: 5,
        bonusCoins: 300,
      },
    });

    // 5. User 7's in-flight PENDING checkout order STILL keeps historical snapshot (49,000 VND, version 1, maxRecipients 50)
    const order7Detail = await request(server)
      .get(`/api/v1/subscriptions/checkout/${pendingCheckout.body.orderCode}`)
      .set('Authorization', bearer(USER_7))
      .query({ reconcile: 'false' })
      .expect(200);

    expect(order7Detail.body.amount).toBe(49000);
    expect(order7Detail.body.planSnapshot).toMatchObject({
      planCode: 'PLUS_MONTHLY',
      planName: 'Gói GiftMatch Plus (Tháng)',
      price: 49000,
      amount: 49000,
      version: 1,
      maxRecipients: 50,
    });

    // 6. User 2's paid subscription & receipt STILL keep historical snapshot (49,000 VND, maxRecipients 50)
    const user2Me = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_2))
      .expect(200);

    expect(user2Me.body).toMatchObject({
      userId: 2,
      planCode: 'PLUS_MONTHLY',
      planName: 'Gói GiftMatch Plus (Tháng)',
      tier: 'PLUS',
      status: 'ACTIVE',
      entitlement: {
        tier: 'PLUS',
        planCode: 'PLUS_MONTHLY',
        planName: 'Gói GiftMatch Plus (Tháng)',
        maxRecipients: 50,
        dailyFreeSpins: 3,
        bonusCoins: 200,
        source: 'PAYMENT_SNAPSHOT',
      },
    });

    const user2Receipt = await request(server)
      .get(`/api/v1/payments/${paidCheckout.body.orderCode}/receipt`)
      .set('Authorization', bearer(USER_2))
      .expect(200);
    expect(user2Receipt.body.amount).toBe(49000);
    expect(user2Receipt.body.amountPaid).toBe(49000);
    expect(user2Receipt.body.planSnapshot).toMatchObject({
      planCode: 'PLUS_MONTHLY',
      planName: 'Gói GiftMatch Plus (Tháng)',
      price: 49000,
      version: 1,
    });

    const adminPaymentDetail = await request(server)
      .get(`/api/v1/admin/payments/${paidCheckout.body.orderCode}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    expect(adminPaymentDetail.body.liveCatalogPlan).toMatchObject({
      planCode: 'PLUS_MONTHLY',
      currentCatalogPrice: 79000,
      snapshotPrice: 49000,
      priceChangedSinceSnapshot: true,
    });

    // 7. Auto-renew protection: when User 2's subscription reaches next_billing_at,
    //    auto-renew MUST NOT silently charge the unconsented new price (79,000 VND > 49,000 VND)!
    const futureDueIso = new Date(
      Date.now() + 35 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const renewRes = await request(server)
      .post('/api/v1/internal/subscriptions/renew')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 2,
        nowIso: futureDueIso,
      })
      .expect(200);

    expect(renewRes.body.renewedCount).toBe(0);
    expect(renewRes.body.skippedCount).toBe(1);
    expect(renewRes.body.items[0]).toMatchObject({
      userId: 2,
      planCode: 'PLUS_MONTHLY',
      outcome: 'SKIPPED_PRICE_INCREASE_RECONSENT_REQUIRED',
      reasonCode: 'PLAN_PRICE_INCREASED_FROM_49000_TO_79000_WITHOUT_RECONSENT',
    });
  });
});
