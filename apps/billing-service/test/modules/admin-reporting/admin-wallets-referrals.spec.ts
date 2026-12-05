import request from 'supertest';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import { AdminReportingModule } from '../../../src/modules/admin-reporting/admin-billing-reporting.module';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import {
  ADMIN_1,
  BillingTestApp,
  SimLedgerRow,
  SimReferralRewardRecordRow,
  SimWalletRow,
  USER_7,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
} from '../../billing-test-app';

interface AdminWalletSummaryItem {
  userId: number;
  coinBalance: number;
  availableCoin: number;
  lockedCoin: number;
  totalEarned: number;
  totalSpent: number;
  transactionCount: number;
  currentStreak: number;
  lastCheckinDate: string | null;
  updatedAt: string;
}

interface AdminWalletListBody {
  sourceOfTruth: string;
  items: AdminWalletSummaryItem[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    sort: string;
  };
}

interface AdminReferralItemBody {
  id: string;
  referrerUserId: number;
  referredUserId: number;
  referrerUser: {
    userId: number;
    email: string | null;
    fullName: string | null;
  } | null;
  referredUser: {
    userId: number;
    email: string | null;
    fullName: string | null;
  } | null;
  referrerEmail: string | null;
  referrerFullName: string | null;
  referredEmail: string | null;
  referredFullName: string | null;
  referralCode: string;
  status: string;
}

describe('Admin Wallets Summary (/api/v1/admin/wallets) & Referrals HTTP Enrichment (/api/v1/admin/referrals)', () => {
  let ctx: BillingTestApp | undefined;

  async function setupApp(): Promise<BillingTestApp> {
    if (ctx) {
      await ctx.app.close();
    }

    const wallets: SimWalletRow[] = [
      {
        user_id: 7,
        coin_balance: 520,
        locked_coin: 120,
        available_coin: 400,
        current_streak: 4,
        last_checkin_date: '2026-11-14',
      },
      {
        user_id: 19,
        coin_balance: 90,
        locked_coin: 0,
        available_coin: 90,
        current_streak: 1,
        last_checkin_date: '2026-11-13',
      },
    ];

    const ledgers: SimLedgerRow[] = [
      {
        id: '501',
        user_id: 7,
        amount: 600,
        balance_after: 600,
        reason_code: 'REFERRAL_REWARD',
        ref_type: 'REFERRAL',
        ref_id: 'ref-001',
        idempotency_key: 'idem-501',
        description: 'Thưởng giới thiệu bạn bè',
        created_at: new Date('2026-11-12T08:00:00.000Z'),
      },
      {
        id: '502',
        user_id: 7,
        amount: -80,
        balance_after: 520,
        reason_code: 'VOUCHER_REDEEM',
        ref_type: 'VOUCHER',
        ref_id: 'vch-001',
        idempotency_key: 'idem-502',
        description: 'Đổi voucher giảm giá',
        created_at: new Date('2026-11-13T09:00:00.000Z'),
      },
      {
        id: '503',
        user_id: 19,
        amount: 90,
        balance_after: 90,
        reason_code: 'DAILY_CHECKIN',
        ref_type: 'CHECKIN',
        ref_id: 'chk-019',
        idempotency_key: 'idem-503',
        description: 'Điểm danh nhận xu',
        created_at: new Date('2026-11-13T10:00:00.000Z'),
      },
    ];

    const referrals: SimReferralRewardRecordRow[] = [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
        referrer_user_id: 7,
        referred_user_id: 19,
        referral_code: 'GMREF777',
        reward_stage: 'FIRST_QUALIFIED_ACTION',
        event_id: 'evt-ref-777',
        status: 'REWARDED',
        source_service: 'user-service',
        idempotency_key: 'ref-idem-01',
        config_version: 1,
        referrer_coins_rewarded: 50,
        referee_coins_rewarded: 20,
        referrer_ledger_id: '501',
        referee_ledger_id: '503',
        reward_snapshot: { referrerCoins: 50, refereeCoins: 20 },
        qualified_at: new Date('2026-11-12T08:00:00.000Z'),
        rewarded_at: new Date('2026-11-12T08:00:01.000Z'),
        created_at: new Date('2026-11-12T07:55:00.000Z'),
        updated_at: new Date('2026-11-12T08:00:01.000Z'),
      },
    ];

    const dataSource = createInMemoryWalletDataSource(
      wallets,
      ledgers,
      [],
      DEFAULT_SIM_PLANS,
    );

    for (const rr of referrals) {
      await dataSource.manager.query('/* TEST_SEED_REFERRAL_RECORD */', [rr]);
    }

    ctx = await createBillingTestApp({
      imports: [
        BillingAuthModule,
        SubscriptionModule,
        WalletModule,
        AdminReportingModule,
      ],
      dataSource,
    });
    return ctx;
  }

  afterEach(async () => {
    jest.restoreAllMocks();
    if (ctx) {
      await ctx.app.close();
      ctx = undefined;
    }
  });

  it('should enforce ADMIN RBAC and list user wallet summaries with earned/spent aggregates and filters', async () => {
    const appCtx = await setupApp();
    const server = appCtx.app.getHttpServer();

    await request(server)
      .get('/api/v1/admin/wallets')
      .set('Authorization', bearer(USER_7))
      .expect(403);

    // List sorted by coinBalance:desc
    const allRes = await request(server)
      .get('/api/v1/admin/wallets')
      .set('Authorization', bearer(ADMIN_1))
      .query({ sort: 'coinBalance:desc' })
      .expect(200);

    const allBody = allRes.body as AdminWalletListBody;
    expect(allBody.sourceOfTruth).toBe('billing_db.user_wallet');
    expect(allBody.meta.total).toBe(2);
    expect(allBody.items[0]).toMatchObject({
      userId: 7,
      coinBalance: 520,
      availableCoin: 400,
      lockedCoin: 120,
      totalEarned: 600,
      totalSpent: 80,
      transactionCount: 2,
      currentStreak: 4,
      lastCheckinDate: '2026-11-14',
    });
    expect(allBody.items[1]).toMatchObject({
      userId: 19,
      coinBalance: 90,
      availableCoin: 90,
      lockedCoin: 0,
      totalEarned: 90,
      totalSpent: 0,
      transactionCount: 1,
    });

    // Filter hasLockedCoin=true & minBalance=200 -> only user 7
    const lockedRes = await request(server)
      .get('/api/v1/admin/wallets')
      .set('Authorization', bearer(ADMIN_1))
      .query({ hasLockedCoin: 'true', minBalance: 200 })
      .expect(200);
    const lockedBody = lockedRes.body as AdminWalletListBody;
    expect(lockedBody.meta.total).toBe(1);
    expect(lockedBody.items[0].userId).toBe(7);
  });

  it('should enrich /api/v1/admin/referrals via HTTP GET to user-service forwarding Admin Authorization and fall back safely when SVC-1 is down', async () => {
    const appCtx = await setupApp();
    const server = appCtx.app.getHttpServer();
    const adminToken = bearer(ADMIN_1);

    const seenCalls: Array<{ url: string; authHeader?: string }> = [];
    const requestSpy = jest
      .spyOn(appCtx.http, 'request')
      .mockImplementation((opts) => {
        seenCalls.push({
          url: opts.url,
          authHeader: opts.headers?.Authorization,
        });
        if (opts.url.endsWith('/api/v1/users/7')) {
          return Promise.resolve({
            data: {
              id: 7,
              email: 'phuc.referrer@giftmatch.vn',
              firstName: 'Phúc',
              lastName: 'Nguyễn',
            },
            telemetry: {
              serviceName: 'user-service',
              attempts: 1,
              durationMs: 4,
              circuitState: 'CLOSED',
            },
          });
        }
        if (opts.url.endsWith('/api/v1/users/19')) {
          return Promise.resolve({
            data: {
              id: 19,
              email: 'linh.referee@giftmatch.vn',
              fullName: 'Trần Khánh Linh',
            },
            telemetry: {
              serviceName: 'user-service',
              attempts: 1,
              durationMs: 5,
              circuitState: 'CLOSED',
            },
          });
        }
        return Promise.reject(new Error('Unexpected URL'));
      });

    const enrichedRes = await request(server)
      .get('/api/v1/admin/referrals')
      .set('Authorization', adminToken)
      .expect(200);

    const enrichedItem = (enrichedRes.body.items as AdminReferralItemBody[])[0];
    expect(enrichedItem).toMatchObject({
      referrerUserId: 7,
      referredUserId: 19,
      referrerEmail: 'phuc.referrer@giftmatch.vn',
      referrerFullName: 'Phúc Nguyễn',
      referredEmail: 'linh.referee@giftmatch.vn',
      referredFullName: 'Trần Khánh Linh',
      referrerUser: {
        userId: 7,
        email: 'phuc.referrer@giftmatch.vn',
        fullName: 'Phúc Nguyễn',
      },
      referredUser: {
        userId: 19,
        email: 'linh.referee@giftmatch.vn',
        fullName: 'Trần Khánh Linh',
      },
    });
    expect(seenCalls).toHaveLength(2);
    expect(seenCalls.every((c) => c.authHeader === adminToken)).toBe(true);

    // Simulate SVC-1 outage -> must NOT fail 500; returns null user fields safely
    requestSpy.mockRejectedValue(new Error('ECONNREFUSED user-service:3001'));

    const fallbackRes = await request(server)
      .get('/api/v1/admin/referrals')
      .set('Authorization', adminToken)
      .expect(200);
    const fallbackItem = (fallbackRes.body.items as AdminReferralItemBody[])[0];
    expect(fallbackItem).toMatchObject({
      referrerUserId: 7,
      referredUserId: 19,
      referralCode: 'GMREF777',
      referrerUser: null,
      referredUser: null,
      referrerEmail: null,
      referrerFullName: null,
      referredEmail: null,
      referredFullName: null,
    });
  });

  it('should unwrap standard TransformResponseInterceptor { success, data } payload from user-service across referrals, wallets, and wallet ledger', async () => {
    const appCtx = await setupApp();
    const server = appCtx.app.getHttpServer();
    const adminToken = bearer(ADMIN_1);

    jest.spyOn(appCtx.http, 'request').mockImplementation((opts) => {
      if (opts.url.endsWith('/api/v1/users/7')) {
        return Promise.resolve({
          data: {
            success: true,
            statusCode: 200,
            message: 'Thành công',
            data: {
              id: 7,
              email: 'maidinhphuc2005@gmail.com',
              fullName: 'Phúc Mai',
            },
          },
          telemetry: {
            serviceName: 'user-service',
            attempts: 1,
            durationMs: 3,
            circuitState: 'CLOSED',
          },
        });
      }
      if (opts.url.endsWith('/api/v1/users/19')) {
        return Promise.resolve({
          data: {
            success: true,
            statusCode: 200,
            message: 'Thành công',
            data: {
              id: 19,
              email: 'maidinhphuc1010@gmail.com',
              firstName: 'Phuc',
              lastName: 'Mai',
            },
          },
          telemetry: {
            serviceName: 'user-service',
            attempts: 1,
            durationMs: 3,
            circuitState: 'CLOSED',
          },
        });
      }
      return Promise.reject(new Error(`Unexpected URL: ${opts.url}`));
    });

    const refRes = await request(server)
      .get('/api/v1/admin/referrals')
      .set('Authorization', adminToken)
      .expect(200);
    expect((refRes.body.items as AdminReferralItemBody[])[0]).toMatchObject({
      referrerUserId: 7,
      referredUserId: 19,
      referrerFullName: 'Phúc Mai',
      referrerEmail: 'maidinhphuc2005@gmail.com',
      referredFullName: 'Phuc Mai',
      referredEmail: 'maidinhphuc1010@gmail.com',
      referrerUser: {
        userId: 7,
        fullName: 'Phúc Mai',
        email: 'maidinhphuc2005@gmail.com',
      },
      referredUser: {
        userId: 19,
        fullName: 'Phuc Mai',
        email: 'maidinhphuc1010@gmail.com',
      },
    });

    const walletsRes = await request(server)
      .get('/api/v1/admin/wallets')
      .set('Authorization', adminToken)
      .query({ sort: 'coinBalance:desc' })
      .expect(200);
    expect(walletsRes.body.items[0]).toMatchObject({
      userId: 7,
      userFullName: 'Phúc Mai',
      userEmail: 'maidinhphuc2005@gmail.com',
      user: {
        userId: 7,
        fullName: 'Phúc Mai',
        email: 'maidinhphuc2005@gmail.com',
      },
    });
    expect(walletsRes.body.items[1]).toMatchObject({
      userId: 19,
      userFullName: 'Phuc Mai',
      userEmail: 'maidinhphuc1010@gmail.com',
    });

    const ledgerRes = await request(server)
      .get('/api/v1/admin/wallet/ledger')
      .set('Authorization', adminToken)
      .query({ userId: 7 })
      .expect(200);
    expect(ledgerRes.body.items[0]).toMatchObject({
      userId: 7,
      userFullName: 'Phúc Mai',
      userEmail: 'maidinhphuc2005@gmail.com',
      user: {
        userId: 7,
        fullName: 'Phúc Mai',
        email: 'maidinhphuc2005@gmail.com',
      },
    });
  });
});
