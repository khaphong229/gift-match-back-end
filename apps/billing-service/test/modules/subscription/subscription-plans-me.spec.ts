import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import {
  PAYOS_CLIENT,
  PayosClient,
} from '../../../src/modules/payos/payos.client';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  signPayosPaymentWebhookRequest,
  SimPaymentTransactionRow,
  SimPlanRow,
  SimUserSubscriptionRow,
  TEST_PAYOS_API_KEY,
  TEST_PAYOS_CHECKSUM_KEY,
  TEST_PAYOS_CLIENT_ID,
  USER_7,
} from '../../billing-test-app';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { SubscriptionService } from '../../../src/modules/subscription/subscription.service';

const USER_1 = { id: 1, role: { id: 2 }, sessionId: 11 };
const USER_2 = { id: 2, role: { id: 2 }, sessionId: 12 };

describe('Subscription Plans DB, Me & Entitlement Snapshots (M09 Prompt 11)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let subscriptionService: SubscriptionService;

  async function setupApp(options?: {
    plans?: SimPlanRow[];
    subscriptions?: SimUserSubscriptionRow[];
    payments?: SimPaymentTransactionRow[];
    svc1Down?: boolean;
  }): Promise<void> {
    if (app) {
      await app.close();
    }
    dataSource = createInMemoryWalletDataSource(
      undefined,
      [],
      [],
      options?.plans ?? DEFAULT_SIM_PLANS,
      options?.subscriptions ?? [],
      options?.payments ?? [],
    );
    const testApp = await createBillingTestApp({
      imports: [BillingAuthModule, SubscriptionModule],
      dataSource,
      env: {
        PAYOS_CLIENT_ID: TEST_PAYOS_CLIENT_ID,
        PAYOS_API_KEY: TEST_PAYOS_API_KEY,
        PAYOS_CHECKSUM_KEY: TEST_PAYOS_CHECKSUM_KEY,
      },
    });
    app = testApp.app;
    subscriptionService = app.get(SubscriptionService);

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

    jest.spyOn(testApp.http, 'request').mockImplementation(() => {
      if (options?.svc1Down) {
        return Promise.reject(new Error('SVC-1 unavailable'));
      }
      return Promise.resolve({
        data: { ok: true },
        telemetry: {
          serviceName: 'user-service',
          attempts: 1,
          durationMs: 1,
          circuitState: 'CLOSED',
        },
      });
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

  it('should map camelCase (transform DB JSONB snake_case features to camelCase and filter out inactive/soft-deleted plans)', async () => {
    await setupApp({
      plans: [
        ...DEFAULT_SIM_PLANS.map((p) => ({
          ...p,
          features: {
            ...p.features,
            ai_priority_queue: p.code !== 'FREE',
            support_badge_level: p.code === 'PRO_YEARLY' ? 'VIP_GOLD' : 'BASIC',
          },
        })),
        {
          id: 4,
          code: 'PLUS_LEGACY_INACTIVE',
          name: 'Gói Plus Cũ (Ngừng kinh doanh)',
          description: 'Không được hiển thị trên GET /plans',
          price: 39000,
          billing_cycle_days: 30,
          features: {
            max_recipients: 20,
            daily_free_spins: 2,
            bonus_coins: 50,
          },
          is_active: false,
          deleted_at: null,
        },
        {
          id: 5,
          code: 'PRO_DELETED',
          name: 'Gói Pro Đã Xoá Mềm',
          description: 'Đã deleted_at',
          price: 299000,
          billing_cycle_days: 365,
          features: {
            max_recipients: 100,
            daily_free_spins: 5,
            bonus_coins: 1000,
          },
          is_active: true,
          deleted_at: new Date('2026-10-01T00:00:00.000Z'),
        },
      ],
    });

    const res = await request(app.getHttpServer())
      .get('/api/v1/subscriptions/plans')
      .expect(200);

    // Chỉ trả đúng 3 gói active & chưa xoá mềm
    expect(res.body).toHaveLength(3);
    expect(res.body.map((p: { code: string }) => p.code)).toEqual([
      'FREE',
      'PLUS_MONTHLY',
      'PRO_YEARLY',
    ]);

    for (const plan of res.body as Array<{
      features: Record<string, unknown>;
    }>) {
      // Mọi key snake_case từ JSONB phải được đổi sang camelCase, không còn key snake_case
      expect(plan.features).toHaveProperty('maxRecipients');
      expect(plan.features).toHaveProperty('dailyFreeSpins');
      expect(plan.features).toHaveProperty('bonusCoins');
      expect(plan.features).toHaveProperty('aiPriorityQueue');
      expect(plan.features).toHaveProperty('supportBadgeLevel');
      expect(plan.features).not.toHaveProperty('max_recipients');
      expect(plan.features).not.toHaveProperty('daily_free_spins');
      expect(plan.features).not.toHaveProperty('bonus_coins');
      expect(plan.features).not.toHaveProperty('ai_priority_queue');
    }
  });

  it('should return DB prices (read live price, billingCycleDays, description, and quotas from subscription_plan table instead of hardcoded constants)', async () => {
    await setupApp({
      plans: [
        {
          id: 1,
          code: 'FREE',
          name: 'Gói Miễn Phí DB',
          description: 'Mô tả từ DB',
          price: 0,
          billing_cycle_days: 30,
          features: { max_recipients: 4, daily_free_spins: 2, bonus_coins: 0 },
          is_active: true,
          deleted_at: null,
        },
        {
          id: 2,
          code: 'PLUS_MONTHLY',
          name: 'Gói Plus Khuyến Mãi DB',
          description: 'Giá cập nhật từ DB',
          price: 59000,
          billing_cycle_days: 45,
          features: {
            max_recipients: 60,
            daily_free_spins: 4,
            bonus_coins: 250,
          },
          is_active: true,
          deleted_at: null,
        },
        {
          id: 3,
          code: 'PRO_YEARLY',
          name: 'Gói VIP Pro DB',
          description: 'Chu kỳ 365 ngày từ DB',
          price: 459000,
          billing_cycle_days: 365,
          features: {
            max_recipients: 150,
            daily_free_spins: 8,
            bonus_coins: 1500,
          },
          is_active: true,
          deleted_at: null,
        },
      ],
    });

    const res = await request(app.getHttpServer())
      .get('/api/v1/subscriptions/plans')
      .expect(200);

    expect(res.body).toEqual([
      {
        id: 1,
        code: 'FREE',
        tier: 'FREE',
        name: 'Gói Miễn Phí DB',
        description: 'Mô tả từ DB',
        price: 0,
        currency: 'VND',
        billingCycleDays: 30,
        features: { maxRecipients: 4, dailyFreeSpins: 2, bonusCoins: 0 },
      },
      {
        id: 2,
        code: 'PLUS_MONTHLY',
        tier: 'PLUS',
        name: 'Gói Plus Khuyến Mãi DB',
        description: 'Giá cập nhật từ DB',
        price: 59000,
        currency: 'VND',
        billingCycleDays: 45,
        features: { maxRecipients: 60, dailyFreeSpins: 4, bonusCoins: 250 },
      },
      {
        id: 3,
        code: 'PRO_YEARLY',
        tier: 'PRO',
        name: 'Gói VIP Pro DB',
        description: 'Chu kỳ 365 ngày từ DB',
        price: 459000,
        currency: 'VND',
        billingCycleDays: 365,
        features: { maxRecipients: 150, dailyFreeSpins: 8, bonusCoins: 1500 },
      },
    ]);
  });

  it('should map tiers properly (FREE/PLUS_MONTHLY/PRO_YEARLY <-> FREE/PLUS/PRO, default FREE without creating DB rows, separate active entitlement vs PENDING_PAYMENT vs PAID_PENDING_SYNC, mask paymentMethod/mandate, and output reconciliation report)', async () => {
    const server = app.getHttpServer();

    // 1. User 7 chưa từng đăng ký gói: GET /me trả gói FREE mặc định, KHÔNG tự tạo dòng user_subscription trong DB
    const meDefaultFree = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);

    expect(meDefaultFree.body).toMatchObject({
      userId: 7,
      subscriptionId: null,
      planCode: 'FREE',
      planName: 'Gói Miễn Phí',
      tier: 'FREE',
      status: 'FREE',
      isDefaultFree: true,
      hasActiveEntitlement: true,
      isPaidEntitlement: false,
      syncStatus: 'NOT_APPLICABLE',
      period: {
        startedAt: null,
        expiresAt: null,
        billingCycleDays: 30,
      },
      startedAt: null,
      expiresAt: null,
      nextBillingAt: null,
      cancelledAt: null,
      autoRenew: false,
      renewalMode: 'MANUAL_QR_EMAIL_REMINDER',
      renewalReminderDaysBefore: 3,
      renewalReminderSentAt: null,
      daysUntilExpiry: null,
      preferredProvider: null,
      paymentMethod: null,
      mandate: null,
      entitlement: {
        tier: 'FREE',
        planCode: 'FREE',
        planName: 'Gói Miễn Phí',
        maxRecipients: 3,
        dailyFreeSpins: 1,
        bonusCoins: 0,
        features: {
          maxRecipients: 3,
          dailyFreeSpins: 1,
          bonusCoins: 0,
        },
        isActive: true,
        isPaid: false,
        source: 'DEFAULT_FREE',
      },
      pendingPayment: null,
    });

    const dbCountRows: Array<{ count: number }> =
      await dataSource.manager.query(
        'SELECT COUNT(*)::int AS count FROM user_subscription WHERE user_id = $1',
        [7],
      );
    expect(dbCountRows[0].count).toBe(0);

    // 2. User 7 tạo lệnh checkout PLUS_MONTHLY (chưa thanh toán):
    //    GET /me phải phân biệt rõ: active entitlement VẪN LÀ FREE (tier='FREE', maxRecipients=3), status='PENDING_PAYMENT', pendingPayment có thông tin đơn chờ
    const checkoutPlus = await request(server)
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({ planCode: 'PLUS_MONTHLY', provider: 'PAYOS' })
      .expect(201);

    const meWhilePending = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);

    expect(meWhilePending.body).toMatchObject({
      userId: 7,
      subscriptionId: null,
      planCode: 'FREE',
      tier: 'FREE',
      status: 'PENDING_PAYMENT',
      isDefaultFree: true,
      hasActiveEntitlement: true,
      isPaidEntitlement: false,
      syncStatus: 'NOT_APPLICABLE',
      entitlement: {
        tier: 'FREE',
        planCode: 'FREE',
        maxRecipients: 3,
        dailyFreeSpins: 1,
        bonusCoins: 0,
        isActive: true,
        isPaid: false,
      },
      pendingPayment: {
        orderCode: checkoutPlus.body.orderCode,
        planCode: 'PLUS_MONTHLY',
        tier: 'PLUS',
        amount: 53900,
        provider: 'PAYOS',
        status: 'PENDING',
      },
    });

    // 3. Webhook thanh toán payOS thành công cho PLUS_MONTHLY -> kích hoạt ACTIVE (tier='PLUS', quota=50, syncStatus='SYNCED', autoRenew=false)
    const signedPlus = signPayosPaymentWebhookRequest({
      orderCode: Number(checkoutPlus.body.payosOrderCode),
      amount: 53900,
      description: `GIFTMATCH ${String(checkoutPlus.body.orderCode)}`,
      reference: 'FT-PLUS-7',
      transactionDateTime: '2026-11-27 10:00:00',
      currency: 'VND',
      code: '00',
      desc: 'success',
    });
    await request(server)
      .post('/api/v1/payments/payos/webhook')
      .set(signedPlus.headers)
      .send(signedPlus.rawBody)
      .expect(200);

    const meActivePlus = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);

    expect(meActivePlus.body).toMatchObject({
      userId: 7,
      subscriptionId: expect.any(Number),
      planCode: 'PLUS_MONTHLY',
      planName: 'Gói GiftMatch Plus (Tháng)',
      tier: 'PLUS',
      status: 'ACTIVE',
      isDefaultFree: false,
      hasActiveEntitlement: true,
      isPaidEntitlement: true,
      syncStatus: 'SYNCED',
      autoRenew: false,
      renewalMode: 'MANUAL_QR_EMAIL_REMINDER',
      preferredProvider: 'PAYOS',
      entitlement: {
        tier: 'PLUS',
        planCode: 'PLUS_MONTHLY',
        maxRecipients: 50,
        dailyFreeSpins: 3,
        bonusCoins: 200,
        isActive: true,
        isPaid: true,
        source: 'PAYMENT_SNAPSHOT',
      },
      pendingPayment: null,
    });

    // 4. Kiểm tra PAID_PENDING_SYNC và masking paymentMethod cho PRO_YEARLY trên User 1
    const startedAt = new Date('2026-11-08T00:00:00.000Z');
    const expiresAt = new Date('2027-11-08T00:00:00.000Z');
    await setupApp({
      subscriptions: [
        {
          id: 10,
          user_id: 1,
          plan_id: 3, // PRO_YEARLY
          status: 'ACTIVE',
          started_at: startedAt,
          expires_at: expiresAt,
          auto_renew: false,
          next_billing_at: null,
          preferred_provider: 'PAYOS',
          renewal_metadata: {
            syncStatus: 'PENDING_SYNC',
            paymentMethod: {
              type: 'BANK_TRANSFER',
              bankCode: 'MB',
              accountNumber: '0987654321',
              accountHolder: 'DUONG VAN TU',
            },
          },
          cancelled_at: null,
          created_at: startedAt,
          updated_at: startedAt,
        },
      ],
    });

    const meProPendingSync = await request(app.getHttpServer())
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_1))
      .expect(200);

    expect(meProPendingSync.body).toMatchObject({
      userId: 1,
      subscriptionId: 10,
      planCode: 'PRO_YEARLY',
      tier: 'PRO',
      status: 'PAID_PENDING_SYNC',
      isDefaultFree: false,
      hasActiveEntitlement: true,
      isPaidEntitlement: true,
      syncStatus: 'PENDING_SYNC',
      period: {
        startedAt: '2026-11-08T00:00:00.000Z',
        expiresAt: '2027-11-08T00:00:00.000Z',
        billingCycleDays: 365,
      },
      autoRenew: false,
      preferredProvider: 'PAYOS',
      paymentMethod: {
        provider: 'PAYOS',
        type: 'BANK_TRANSFER',
        bankCode: 'MB',
        maskedAccount: '******4321',
        accountHolder: 'DUONG VAN TU',
      },
      mandate: null,
      entitlement: {
        tier: 'PRO',
        planCode: 'PRO_YEARLY',
        maxRecipients: 100,
        dailyFreeSpins: 5,
        bonusCoins: 1000,
        isActive: true,
        isPaid: true,
      },
    });
    // Tuyệt đối không lộ số tài khoản gốc
    const serialized = JSON.stringify(meProPendingSync.body);
    expect(serialized).not.toContain('0987654321');

    // 5. Xuất báo cáo đối soát (reconciliation) phát hiện lệch seed user_id = 2 (PRO ở user_db, PLUS ở SVC-1 memory, FREE ở billing_db) mà không sửa DB
    const report = await subscriptionService.generateSeedReconciliationReport();
    expect(report.mutatedDatabase).toBe(false);
    expect(report.discrepancies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          userId: 2,
          externalSource: 'USER_DB_SEED',
          externalTier: 'PRO',
          externalQuota: 100,
          billingEffectiveTier: 'FREE',
          billingEffectiveQuota: 3,
          issueCode: 'SEED_MISMATCH_NO_BILLING_SUBSCRIPTION',
        }),
        expect.objectContaining({
          userId: 2,
          externalSource: 'SVC1_CRM_MEMORY',
          externalTier: 'PLUS',
          externalQuota: 50,
          billingEffectiveTier: 'FREE',
          billingEffectiveQuota: 3,
          issueCode: 'SEED_MISMATCH_NO_BILLING_SUBSCRIPTION',
        }),
      ]),
    );
  });

  it('should isolate owners (require JWT on GET /me, reject cross-user query userId, spoofed headers, and even ADMIN reading another user via /me)', async () => {
    const startedAt = new Date(Date.now() - 5 * 86_400_000);
    const expiresAt = new Date(Date.now() + 25 * 86_400_000);
    await setupApp({
      subscriptions: [
        {
          id: 21,
          user_id: 2,
          plan_id: 2, // PLUS_MONTHLY cho User 2
          status: 'ACTIVE',
          started_at: startedAt,
          expires_at: expiresAt,
          auto_renew: true,
          next_billing_at: expiresAt,
          preferred_provider: 'TINGEE',
          renewal_metadata: null,
          cancelled_at: null,
          created_at: startedAt,
          updated_at: startedAt,
        },
      ],
    });
    const server = app.getHttpServer();

    // 1. Không có JWT -> 401 MISSING_JWT
    const noJwt = await request(server)
      .get('/api/v1/subscriptions/me')
      .expect(401);
    expect(noJwt.body.errorCode).toBe('MISSING_JWT');

    // 2. User 7 gọi GET /me -> chỉ thấy gói FREE của chính User 7, không thấy gói PLUS của User 2
    const self7 = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(self7.body.userId).toBe(7);
    expect(self7.body.tier).toBe('FREE');

    // 3. User 2 gọi GET /me -> thấy đúng gói PLUS_MONTHLY của chính User 2
    const self2 = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_2))
      .expect(200);
    expect(self2.body.userId).toBe(2);
    expect(self2.body.tier).toBe('PLUS');

    // 4. User 7 truyền ?userId=2 để xem lén gói của User 2 -> 403 FORBIDDEN_CROSS_USER_ACCESS
    const crossUser = await request(server)
      .get('/api/v1/subscriptions/me?userId=2')
      .set('Authorization', bearer(USER_7))
      .expect(403);
    expect(crossUser.body.errorCode).toBe('FORBIDDEN_CROSS_USER_ACCESS');

    // 5. User 7 giả mạo header x-user-id: 2 -> 403 SPOOFED_IDENTITY_HEADER
    const spoofedHeader = await request(server)
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7))
      .set('x-user-id', '2')
      .expect(403);
    expect(spoofedHeader.body.errorCode).toBe('SPOOFED_IDENTITY_HEADER');

    // 6. Kể cả ADMIN gọi /me?userId=2 cũng bị chặn 403 vì /subscriptions/me là endpoint cá nhân (allowAdmin: false)
    const adminCross = await request(server)
      .get('/api/v1/subscriptions/me?userId=2')
      .set('Authorization', bearer(ADMIN_1))
      .expect(403);
    expect(adminCross.body.errorCode).toBe('FORBIDDEN_CROSS_USER_ACCESS');
  });
});
