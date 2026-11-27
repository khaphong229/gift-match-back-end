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
import { WalletModule } from '../../../src/modules/wallet/wallet.module';

const USER_2 = { id: 2, role: { id: 2 }, sessionId: 12 };

describe('Admin Subscription Plans CRUD, Pricing/Version/EffectiveAt & Snapshot Protection (M09 Prompt 33)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let httpSpy: jest.SpyInstance;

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
      imports: [BillingAuthModule, SubscriptionModule, WalletModule],
      dataSource,
    });
    app = testApp.app;

    httpSpy = jest.spyOn(testApp.http, 'request').mockResolvedValue({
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

    // 2. Reject creating non-PRO tier (PLUS) or non-Monthly/Yearly billing cycle (90 days)
    await request(server)
      .post('/api/v1/admin/subscription-plans')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        code: 'PLUS_QUARTERLY',
        tier: 'PLUS',
        name: 'Gói GiftMatch Plus (Quý)',
        priceVnd: 129000,
        billingCycleDays: 90,
      })
      .expect(400);

    await request(server)
      .post('/api/v1/admin/subscription-plans')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        code: 'PRO_QUARTERLY',
        tier: 'PRO',
        name: 'Gói GiftMatch Pro (Quý)',
        priceVnd: 199000,
        billingCycleDays: 90,
      })
      .expect(400);

    // 3. Admin creates standardized paid plan PRO_MONTHLY (30 days, tier = PRO, 79000 VND, trialDays = 7)
    const createdRes = await request(server)
      .post('/api/v1/admin/subscription-plans')
      .set('Authorization', bearer(ADMIN_1))
      .set('Idempotency-Key', 'create-pro-monthly-1')
      .send({
        code: 'PRO_MONTHLY',
        tier: 'PRO',
        name: 'Gói GiftMatch Pro (Tháng)',
        description: 'Mở khóa 200 hồ sơ trong 30 ngày & tặng 300 Coin',
        priceVnd: 79000,
        billingCycleDays: 30,
        trialDays: 7,
        benefits: {
          maxRecipients: 200,
          dailyFreeSpins: 5,
          bonusCoins: 300,
        },
        effectiveAt: '2026-11-15T00:00:00.000Z',
        isActive: true,
        reason: 'Chuẩn hóa gói Pro Tháng 30 ngày',
      })
      .expect(201);

    expect(createdRes.body).toMatchObject({
      code: 'PRO_MONTHLY',
      tier: 'PRO',
      name: 'Gói GiftMatch Pro (Tháng)',
      price: 79000,
      priceVnd: 79000,
      billingCycleDays: 30,
      periodDays: 30,
      trialDays: 7,
      isActive: true,
      effectiveAt: '2026-11-15T00:00:00.000Z',
      version: 1,
      svc1TierMapping: {
        planCode: 'PRO_MONTHLY',
        svc1Tier: 'PRO',
        maxRecipientsQuota: 200,
        canonicalSeedCode: true,
      },
    });
    expect(createdRes.body.auditTrail).toHaveLength(1);
    expect(createdRes.body.auditTrail[0]).toMatchObject({
      action: 'CREATE',
      fromVersion: null,
      toVersion: 1,
      actorAdminId: ADMIN_1.id,
    });

    // 4. Reject duplicate plan code (409 DUPLICATE_SUBSCRIPTION_PLAN_CODE) and duplicate active plan identity (409 DUPLICATE_ACTIVE_PLAN_IDENTITY)
    const dupCode = await request(server)
      .post('/api/v1/admin/subscription-plans')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        code: 'PRO_MONTHLY',
        tier: 'PRO',
        name: 'Gói Pro Trùng Mã',
        priceVnd: 89000,
        billingCycleDays: 30,
      })
      .expect(409);
    expect(dupCode.body.errorCode).toBe('DUPLICATE_SUBSCRIPTION_PLAN_CODE');

    const dupActiveIdentity = await request(server)
      .post('/api/v1/admin/subscription-plans')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        code: 'PRO_30D_ALT',
        tier: 'PRO',
        name: 'Gói Pro 30 Ngày Trùng Identity Active',
        priceVnd: 85000,
        billingCycleDays: 30,
        isActive: true,
      })
      .expect(409);
    expect(dupActiveIdentity.body.errorCode).toBe(
      'DUPLICATE_ACTIVE_PLAN_IDENTITY',
    );

    // 5. Allow safely deactivating legacy PLUS_MONTHLY (isActive = false), reject deactivating FREE
    const deactivateLegacyPlus = await request(server)
      .patch('/api/v1/admin/subscription-plans/2')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        isActive: false,
        reason: 'Ngưng phát hành gói PLUS_MONTHLY cũ, chuẩn hóa sang PRO',
      })
      .expect(200);
    expect(deactivateLegacyPlus.body.isActive).toBe(false);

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

    // 6. Update PRO_YEARLY (id=3) with expectedVersion=1 -> succeeds (version becomes 2)
    const patchV2 = await request(server)
      .patch('/api/v1/admin/subscription-plans/3')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        priceVnd: 549000,
        trialDays: 7,
        benefits: {
          maxRecipients: 250,
          dailyFreeSpins: 6,
          bonusCoins: 1200,
        },
        effectiveAt: '2026-12-01T00:00:00.000Z',
        reason: 'Nâng cấp gói Pro Năm đợt 1',
      })
      .expect(200);

    expect(patchV2.body).toMatchObject({
      id: 3,
      code: 'PRO_YEARLY',
      tier: 'PRO',
      priceVnd: 549000,
      trialDays: 7,
      version: 2,
      effectiveAt: '2026-12-01T00:00:00.000Z',
      benefits: {
        maxRecipients: 250,
        dailyFreeSpins: 6,
        bonusCoins: 1200,
      },
    });

    // 7. Stale version (expectedVersion = 1 when currentVersion = 2) -> 409 SUBSCRIPTION_PLAN_VERSION_CONFLICT
    const staleRes = await request(server)
      .patch('/api/v1/admin/subscription-plans/3')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        priceVnd: 599000,
        reason: 'Cập nhật với version cũ',
      })
      .expect(409);
    expect(staleRes.body.errorCode).toBe('SUBSCRIPTION_PLAN_VERSION_CONFLICT');

    // 8. Concurrent update race: two simultaneous PATCH requests both sending expectedVersion = 2
    const [race1, race2] = await Promise.all([
      request(server)
        .patch('/api/v1/admin/subscription-plans/3')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          expectedVersion: 2,
          priceVnd: 579000,
          reason: 'Concurrent update A',
        }),
      request(server)
        .patch('/api/v1/admin/subscription-plans/3')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          expectedVersion: 2,
          priceVnd: 589000,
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

    // 9. Safe rollback to version 1 -> restores original 399000 VND and maxRecipients = 100, increments version to 4
    const rollbackRes = await request(server)
      .patch('/api/v1/admin/subscription-plans/3')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 3,
        rollbackToVersion: 1,
        reason: 'Rollback khẩn cấp về cấu hình gốc version 1',
      })
      .expect(200);

    expect(rollbackRes.body).toMatchObject({
      id: 3,
      code: 'PRO_YEARLY',
      priceVnd: 399000,
      trialDays: 0,
      version: 4,
      benefits: {
        maxRecipients: 100,
        dailyFreeSpins: 5,
        bonusCoins: 1000,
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

    // 1. User 7 creates a PENDING checkout order for PRO_YEARLY at initial price 399,000 VND
    const pendingCheckout = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PRO_YEARLY',
        paymentMethod: 'BANK_TRANSFER',
        provider: 'TINGEE',
      })
      .expect(201);

    expect(pendingCheckout.body.amount).toBe(399000);
    expect(pendingCheckout.body.planSnapshot.price).toBe(399000);
    expect(pendingCheckout.body.planSnapshot.version).toBe(1);

    // 2. User 2 creates and pays a checkout order for PRO_YEARLY at initial price 399,000 VND
    const paidCheckout = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_2))
      .send({
        planCode: 'PRO_YEARLY',
        paymentMethod: 'BANK_TRANSFER',
        provider: 'TINGEE',
      })
      .expect(201);

    const signedPaid = signTingeeWebhookRequest(
      {
        orderCode: String(paidCheckout.body.orderCode),
        amountPaid: 399000,
        currency: 'VND',
        providerTxId: 'FT-USER2-INITIAL-399K',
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

    // 3. Admin increases PRO_YEARLY price from 399,000 VND to 599,000 VND and changes name & maxRecipients (100 -> 300)
    const adminUpdate = await request(server)
      .patch('/api/v1/admin/subscription-plans/3')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        name: 'Gói GiftMatch Pro 2027 (Tăng Giá)',
        priceVnd: 599000,
        benefits: {
          maxRecipients: 300,
          dailyFreeSpins: 6,
          bonusCoins: 1500,
        },
        effectiveAt: '2026-12-01T00:00:00.000Z',
        reason: 'Điều chỉnh bảng giá Pro năm mới',
      })
      .expect(200);

    expect(adminUpdate.body.version).toBe(2);
    expect(adminUpdate.body.priceVnd).toBe(599000);

    // 4. Public catalog GET /api/v1/subscriptions/plans reflects the new DB price (599,000 VND)
    const publicPlans = await request(server)
      .get('/api/v1/subscriptions/plans')
      .expect(200);
    const updatedProPublic = publicPlans.body.find(
      (p: { code: string }) => p.code === 'PRO_YEARLY',
    );
    expect(updatedProPublic).toMatchObject({
      code: 'PRO_YEARLY',
      tier: 'PRO',
      name: 'Gói GiftMatch Pro 2027 (Tăng Giá)',
      price: 599000,
      features: {
        maxRecipients: 300,
        dailyFreeSpins: 6,
        bonusCoins: 1500,
      },
    });

    // 5. User 7's in-flight PENDING checkout order STILL keeps historical snapshot (399,000 VND, version 1, maxRecipients 100)
    const order7Detail = await request(server)
      .get(`/api/v1/subscriptions/checkout/${pendingCheckout.body.orderCode}`)
      .set('Authorization', bearer(USER_7))
      .query({ reconcile: 'false' })
      .expect(200);

    expect(order7Detail.body.amount).toBe(399000);
    expect(order7Detail.body.planSnapshot).toMatchObject({
      planCode: 'PRO_YEARLY',
      planName: 'Gói GiftMatch VIP Pro (Năm)',
      price: 399000,
      amount: 399000,
      version: 1,
      maxRecipients: 100,
    });

    // 6. User 2's paid subscription & receipt STILL keep historical snapshot (399,000 VND, maxRecipients 100)
    const user2Me = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_2))
      .expect(200);

    expect(user2Me.body).toMatchObject({
      userId: 2,
      planCode: 'PRO_YEARLY',
      planName: 'Gói GiftMatch VIP Pro (Năm)',
      tier: 'PRO',
      status: 'ACTIVE',
      entitlement: {
        tier: 'PRO',
        planCode: 'PRO_YEARLY',
        planName: 'Gói GiftMatch VIP Pro (Năm)',
        maxRecipients: 100,
        dailyFreeSpins: 5,
        bonusCoins: 1000,
        source: 'PAYMENT_SNAPSHOT',
      },
    });

    const user2Receipt = await request(server)
      .get(`/api/v1/payments/${paidCheckout.body.orderCode}/receipt`)
      .set('Authorization', bearer(USER_2))
      .expect(200);
    expect(user2Receipt.body.amount).toBe(399000);
    expect(user2Receipt.body.amountPaid).toBe(399000);
    expect(user2Receipt.body.planSnapshot).toMatchObject({
      planCode: 'PRO_YEARLY',
      planName: 'Gói GiftMatch VIP Pro (Năm)',
      price: 399000,
      version: 1,
    });

    const adminPaymentDetail = await request(server)
      .get(`/api/v1/admin/payments/${paidCheckout.body.orderCode}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    expect(adminPaymentDetail.body.liveCatalogPlan).toMatchObject({
      planCode: 'PRO_YEARLY',
      currentCatalogPrice: 599000,
      snapshotPrice: 399000,
      priceChangedSinceSnapshot: true,
    });

    // 7. Auto-renew protection: when User 2's subscription reaches next_billing_at,
    //    auto-renew MUST NOT silently charge the unconsented new price (599,000 VND > 399,000 VND)!
    const futureDueIso = new Date(
      Date.now() + 370 * 24 * 60 * 60 * 1000,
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
      planCode: 'PRO_YEARLY',
      outcome: 'SKIPPED_PRICE_INCREASE_RECONSENT_REQUIRED',
      reasonCode:
        'PLAN_PRICE_INCREASED_FROM_399000_TO_599000_WITHOUT_RECONSENT',
    });
  });

  it('should allow editing FREE plan name, description, billingCycleDays and benefits and sync quota to SVC-1', async () => {
    const server = app.getHttpServer();
    httpSpy.mockClear();

    const patchFree = await request(server)
      .patch('/api/v1/admin/subscription-plans/1')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        tier: 'FREE',
        name: 'Gói Miễn Phí Khởi Đầu',
        description: 'Tối đa 5 hồ sơ người nhận & 2 lượt quay miễn phí/ngày',
        priceVnd: 0,
        billingCycle: 'MONTHLY',
        billingCycleDays: 45,
        trialDays: 0,
        isActive: true,
        benefits: {
          maxRecipients: 5,
          dailyFreeSpins: 2,
          bonusCoins: 50,
        },
        reason: 'Mở rộng quyền lợi gói FREE mặc định',
      })
      .expect(200);

    expect(patchFree.body).toMatchObject({
      id: 1,
      code: 'FREE',
      tier: 'FREE',
      name: 'Gói Miễn Phí Khởi Đầu',
      description: 'Tối đa 5 hồ sơ người nhận & 2 lượt quay miễn phí/ngày',
      priceVnd: 0,
      billingCycle: null,
      billingCycleDays: 45,
      periodDays: 45,
      trialDays: 0,
      isActive: true,
      version: 2,
      benefits: {
        maxRecipients: 5,
        dailyFreeSpins: 2,
        bonusCoins: 50,
      },
      svc1TierMapping: {
        planCode: 'FREE',
        svc1Tier: 'FREE',
        maxRecipientsQuota: 5,
      },
    });

    expect(httpSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'user-service',
        method: 'PATCH',
        body: {
          tier: 'FREE',
          maxRecipientsQuota: 5,
          isDefaultFreePlan: true,
        },
      }),
    );

    const meRes = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);

    expect(meRes.body).toMatchObject({
      planCode: 'FREE',
      planName: 'Gói Miễn Phí Khởi Đầu',
      tier: 'FREE',
      period: {
        billingCycleDays: 45,
      },
      entitlement: {
        tier: 'FREE',
        planCode: 'FREE',
        planName: 'Gói Miễn Phí Khởi Đầu',
        maxRecipients: 5,
        dailyFreeSpins: 2,
        bonusCoins: 50,
      },
    });

    // User 7 mới hoàn toàn mở ví lần đầu -> tự động nhận 50 Coin WELCOME_FREE_BONUS (1 lần duy nhất)
    const u7Wallet = await request(server)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(u7Wallet.body).toMatchObject({
      userId: USER_7.id,
      coinBalance: 50,
      availableCoin: 50,
    });
    expect(u7Wallet.body.ledgers).toEqual([
      expect.objectContaining({
        reasonCode: 'WELCOME_FREE_BONUS',
        amount: 50,
        balanceAfter: 50,
      }),
    ]);

    // User 2 mua gói PRO_YEARLY (bonusCoins = 1000) qua VietQR -> tự động cộng 1000 Coin SUBSCRIPTION_BONUS ngay khi thanh toán thành công (idempotent khi replay webhook)
    const checkoutPro = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_2))
      .send({
        planCode: 'PRO_YEARLY',
        paymentMethod: 'BANK_TRANSFER',
        provider: 'TINGEE',
      })
      .expect(201);

    const signedProPaid = signTingeeWebhookRequest(
      {
        orderCode: String(checkoutPro.body.orderCode),
        amountPaid: 399000,
        currency: 'VND',
        providerTxId: 'FT-PRO-BONUS-1000',
        paymentStatus: 'SUCCESS',
        code: '00',
      },
      { eventId: 'evt-pro-bonus-1' },
    );

    await request(server)
      .post('/api/v1/payments/webhook')
      .set(signedProPaid.headers)
      .send(signedProPaid.rawBody)
      .expect(200);

    // Replay cùng webhook không được cộng trùng xu lần 2
    await request(server)
      .post('/api/v1/payments/webhook')
      .set(signedProPaid.headers)
      .send(signedProPaid.rawBody)
      .expect(200);

    const u2Wallet = await request(server)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_2))
      .expect(200);
    // USER_2 có sẵn 300 Coin seed mặc định + 1000 Coin SUBSCRIPTION_BONUS = 1300 Coin
    expect(u2Wallet.body).toMatchObject({
      userId: USER_2.id,
      coinBalance: 1300,
      availableCoin: 1300,
    });
    expect(u2Wallet.body.ledgers).toEqual([
      expect.objectContaining({
        reasonCode: 'SUBSCRIPTION_BONUS',
        amount: 1000,
        balanceAfter: 1300,
        idempotencyKey: `sub-bonus:${String(checkoutPro.body.orderCode)}`,
      }),
    ]);
  });
});
