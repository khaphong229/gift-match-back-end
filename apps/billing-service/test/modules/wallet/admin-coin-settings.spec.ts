import 'reflect-metadata';
import request from 'supertest';
import {
  ADMIN_1,
  bearer,
  BillingTestApp,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  USER_7,
  USER_SERVICE_HEADERS,
} from '../../billing-test-app';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';

jest.setTimeout(120000);

function userAuthHeaders(userId: number): Record<string, string> {
  return {
    Authorization: bearer({ id: userId, role: { id: 2 }, sessionId: userId }),
  };
}

describe('AdminCoinGovernance (Prompt 35 — Admin Coin Settings, Conversion Rules, Withdrawal & Video Configuration)', () => {
  let ctx: BillingTestApp;
  const adminHeaders = { Authorization: bearer(ADMIN_1) };
  const validBankEncryptionKey =
    'test-only-bank-account-aes-256-gcm-key-32-bytes-minimum-2026!!';

  beforeEach(async () => {
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = validBankEncryptionKey;
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY_DISABLED;
    delete process.env.BILLING_COIN_CONVERSION_ENABLED;
    delete process.env.BILLING_WITHDRAWABLE_POLICY_ENABLED;
    delete process.env.BILLING_ALLOWED_WITHDRAWABLE_SOURCES;
    delete process.env.BILLING_PROMO_CASHOUT_POLICY_APPROVED;
    delete process.env.BILLING_WITHDRAWAL_POLICY_APPROVED;
    delete process.env.BILLING_REFERRAL_REWARD_POLICY_APPROVED;
    delete process.env.BILLING_PAID_LUCKY_SPIN_POLICY_APPROVED;
    delete process.env.BILLING_VIDEO_REWARD_POLICY_APPROVED;
    delete process.env.BILLING_STRICT_VIDEO_SETTINGS_EXPECTED_VERSION;

    ctx = await createBillingTestApp({
      imports: [WalletModule],
      dataSource: createInMemoryWalletDataSource(),
    });
  });

  afterEach(async () => {
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY;
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY_DISABLED;
    delete process.env.BILLING_COIN_CONVERSION_ENABLED;
    delete process.env.BILLING_WITHDRAWABLE_POLICY_ENABLED;
    delete process.env.BILLING_ALLOWED_WITHDRAWABLE_SOURCES;
    delete process.env.BILLING_PROMO_CASHOUT_POLICY_APPROVED;
    delete process.env.BILLING_WITHDRAWAL_POLICY_APPROVED;
    delete process.env.BILLING_REFERRAL_REWARD_POLICY_APPROVED;
    delete process.env.BILLING_PAID_LUCKY_SPIN_POLICY_APPROVED;
    delete process.env.BILLING_VIDEO_REWARD_POLICY_APPROVED;
    delete process.env.BILLING_STRICT_VIDEO_SETTINGS_EXPECTED_VERSION;
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  async function seedUserCoins(
    userId: number,
    amount: number,
    reasonCode: string,
  ): Promise<void> {
    await ctx.dataSource.manager.query(
      `INSERT INTO user_wallet (user_id, coin_balance, current_streak, last_checkin_date)
       VALUES ($1, 0, 0, NULL)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId],
    );
    const walletRows = (await ctx.dataSource.manager.query(
      `SELECT user_id, coin_balance, locked_coin, available_coin FROM user_wallet WHERE user_id = $1`,
      [userId],
    )) as Array<{ coin_balance: number }>;
    const nextBalance = Number(walletRows[0]?.coin_balance ?? 0) + amount;
    await ctx.dataSource.manager.query(
      `UPDATE user_wallet SET coin_balance = $2 WHERE user_id = $1`,
      [userId, nextBalance],
    );
    await ctx.dataSource.manager.query(
      `INSERT INTO coin_ledger (user_id, amount, balance_after, reason_code, ref_type, ref_id, idempotency_key, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        userId,
        amount,
        nextBalance,
        reasonCode,
        'SEED',
        `seed-${userId}-${Date.now()}-${Math.random()}`,
        `seed-idem-${userId}-${Date.now()}-${Math.random()}`,
        `Seed ${amount} coin (${reasonCode})`,
      ],
    );
  }

  it('should deny non-admin', async () => {
    const userAuth = bearer(USER_7);
    const server = ctx.app.getHttpServer();

    const endpoints: Array<{
      method: 'get' | 'put' | 'post';
      path: string;
      body?: Record<string, unknown>;
    }> = [
      { method: 'get', path: '/api/v1/admin/coin-settings' },
      {
        method: 'put',
        path: '/api/v1/admin/coin-settings',
        body: { expectedVersion: 1 },
      },
      { method: 'get', path: '/api/v1/admin/coin-conversion-rules' },
      {
        method: 'post',
        path: '/api/v1/admin/coin-conversion-rules',
        body: {
          expectedVersion: 1,
          coinUnit: 1,
          vndUnit: 1000,
          minCoinAmount: 50,
          maxCoinAmount: 10000,
        },
      },
      { method: 'get', path: '/api/v1/admin/withdrawal-settings' },
      {
        method: 'put',
        path: '/api/v1/admin/withdrawal-settings',
        body: {
          expectedVersion: 1,
          minCoinAmount: 50,
          maxCoinAmount: 10000,
          cooldownSeconds: 60,
          autoRejectEnabled: false,
        },
      },
      { method: 'get', path: '/api/v1/admin/video-reward-settings' },
      {
        method: 'put',
        path: '/api/v1/admin/video-reward-settings',
        body: {
          expectedVersion: 1,
          enabled: false,
          coinPerView: 10,
          minWatchSeconds: 15,
          maxCoinPerDay: 50,
          repeatRewardAllowed: false,
        },
      },
    ];

    for (const ep of endpoints) {
      const unauthRes = await request(server)
        [ep.method](ep.path)
        .send(ep.body ?? {});
      expect(unauthRes.status).toBe(401);

      const userRes = await request(server)
        [ep.method](ep.path)
        .set('Authorization', userAuth)
        .send(ep.body ?? {});
      expect(userRes.status).toBe(403);
      expect(userRes.body.errorCode).toBe('FORBIDDEN_ROLE');

      const spoofRes = await request(server)
        [ep.method](ep.path)
        .set('Authorization', adminHeaders.Authorization)
        .set('x-user-id', '999')
        .send(ep.body ?? {});
      expect(spoofRes.status).toBe(403);
      expect(spoofRes.body.errorCode).toBe('SPOOFED_IDENTITY_HEADER');
    }
  });

  it('should reject stale version', async () => {
    const server = ctx.app.getHttpServer();

    // 1. Missing expectedVersion -> 400 EXPECTED_VERSION_REQUIRED
    const missingCoinVer = await request(server)
      .put('/api/v1/admin/coin-settings')
      .set(adminHeaders)
      .send({ checkin: { baseCoins: 15 } });
    expect(missingCoinVer.status).toBe(400);
    expect(missingCoinVer.body.errorCode).toBe('EXPECTED_VERSION_REQUIRED');

    const missingRuleVer = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        coinUnit: 1,
        vndUnit: 1200,
        minCoinAmount: 50,
        maxCoinAmount: 10000,
      });
    expect(missingRuleVer.status).toBe(400);
    expect(missingRuleVer.body.errorCode).toBe('EXPECTED_VERSION_REQUIRED');

    const missingWithdrawVer = await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        minCoinAmount: 50,
        maxCoinAmount: 10000,
        cooldownSeconds: 60,
        autoRejectEnabled: false,
      });
    expect(missingWithdrawVer.status).toBe(400);
    expect(missingWithdrawVer.body.errorCode).toBe('EXPECTED_VERSION_REQUIRED');

    // Invalid expectedVersion type -> 400 INVALID_EXPECTED_VERSION
    const invalidVideoVer = await request(server)
      .put('/api/v1/admin/video-reward-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 0,
        enabled: false,
        coinPerView: 10,
        minWatchSeconds: 15,
        maxCoinPerDay: 50,
        repeatRewardAllowed: false,
      });
    expect(invalidVideoVer.status).toBe(400);
    expect(invalidVideoVer.body.errorCode).toBe('INVALID_EXPECTED_VERSION');

    // 2. Concurrent writes with expectedVersion = 1 -> 1 succeeds, 1 gets 409 conflict
    const [coinResA, coinResB] = await Promise.all([
      request(server)
        .put('/api/v1/admin/coin-settings')
        .set(adminHeaders)
        .send({
          expectedVersion: 1,
          checkin: { baseCoins: 12 },
          changeReason: 'Concurrent update A',
        }),
      request(server)
        .put('/api/v1/admin/coin-settings')
        .set(adminHeaders)
        .send({
          expectedVersion: 1,
          checkin: { baseCoins: 14 },
          changeReason: 'Concurrent update B',
        }),
    ]);
    expect([coinResA.status, coinResB.status].sort()).toEqual([200, 409]);
    const coinConflict = coinResA.status === 409 ? coinResA : coinResB;
    expect(coinConflict.body.errorCode).toBe('COIN_SETTINGS_VERSION_CONFLICT');

    // Stale expectedVersion on coin-conversion-rules
    await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        coinUnit: 1,
        vndUnit: 1100,
        minCoinAmount: 50,
        maxCoinAmount: 10000,
        changeReason: 'Upgrade rate to v2',
      })
      .expect(201);

    const staleRuleRes = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        coinUnit: 1,
        vndUnit: 1200,
        minCoinAmount: 50,
        maxCoinAmount: 10000,
      });
    expect(staleRuleRes.status).toBe(409);
    expect(staleRuleRes.body.errorCode).toBe(
      'CONVERSION_RULE_VERSION_CONFLICT',
    );

    // Concurrent writes on withdrawal-settings
    const [wdResA, wdResB] = await Promise.all([
      request(server)
        .put('/api/v1/admin/withdrawal-settings')
        .set(adminHeaders)
        .send({
          expectedVersion: 1,
          minCoinAmount: 60,
          maxCoinAmount: 5000,
          cooldownSeconds: 30,
          autoRejectEnabled: false,
        }),
      request(server)
        .put('/api/v1/admin/withdrawal-settings')
        .set(adminHeaders)
        .send({
          expectedVersion: 1,
          minCoinAmount: 80,
          maxCoinAmount: 5000,
          cooldownSeconds: 60,
          autoRejectEnabled: false,
        }),
    ]);
    expect([wdResA.status, wdResB.status].sort()).toEqual([200, 409]);
    const wdConflict = wdResA.status === 409 ? wdResA : wdResB;
    expect(wdConflict.body.errorCode).toBe(
      'WITHDRAWAL_SETTINGS_VERSION_CONFLICT',
    );

    // Stale expectedVersion on video-reward-settings
    await request(server)
      .put('/api/v1/admin/video-reward-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        enabled: true,
        coinPerView: 15,
        minWatchSeconds: 15,
        maxCoinPerDay: 60,
        repeatRewardAllowed: false,
      })
      .expect(200);

    const staleVideoRes = await request(server)
      .put('/api/v1/admin/video-reward-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        enabled: true,
        coinPerView: 20,
        minWatchSeconds: 15,
        maxCoinPerDay: 80,
        repeatRewardAllowed: false,
      });
    expect(staleVideoRes.status).toBe(409);
    expect(staleVideoRes.body.errorCode).toBe(
      'VIDEO_REWARD_SETTINGS_VERSION_CONFLICT',
    );
  });

  it('should preserve historic snapshots', async () => {
    const server = ctx.app.getHttpServer();

    // 1. Setup initial v2 Admin configs so withdrawal, referral, video & check-in are active with baseline rates
    await request(server)
      .put('/api/v1/admin/coin-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        checkin: {
          enabled: true,
          baseCoins: 10,
          milestoneStreakDays: 7,
          milestoneCoins: 30,
          scheduleDays: 7,
        },
        referral: {
          enabled: true,
          eligibleStage: 'FIRST_QUALIFIED_ACTION',
          referrerRewardCoin: 50,
          refereeRewardCoin: 20,
        },
        luckySpin: {
          freeSpinEnabled: true,
          paidSpinEnabled: false,
          paidSpinCostCoin: 20,
          dailyPaidSpinLimit: 10,
        },
        changeReason: 'Enable baseline v2 coin settings for snapshot test',
      })
      .expect(200);

    await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        enabled: true,
        withdrawablePolicyEnabled: true,
        allowedWithdrawableSources: ['REFERRAL_REWARD_REFERRER'],
        minCoinAmount: 50,
        maxCoinAmount: 5000,
        dailyMaxCoin: 20000,
        dailyMaxCount: 5,
        cooldownSeconds: 0,
        autoRejectEnabled: true,
        pendingAutoRejectAfterHours: 24,
        changeReason: 'Enable baseline v2 withdrawal policy',
      })
      .expect(200);

    await request(server)
      .put('/api/v1/admin/video-reward-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        enabled: true,
        coinPerView: 12,
        minWatchSeconds: 10,
        maxCoinPerDay: 60,
        repeatRewardAllowed: false,
        changeReason: 'Enable baseline v2 video reward settings',
      })
      .expect(200);

    const videoCreateRes = await request(server)
      .post('/api/v1/admin/reward-videos')
      .set(adminHeaders)
      .send({
        title: 'Video Snapshot Test 9:16',
        videoUrl: 'https://cdn.giftmatch.vn/videos/snapshot-test.mp4',
        thumbnailUrl: 'https://cdn.giftmatch.vn/thumbnails/snapshot-test.jpg',
        durationSeconds: 30,
        aspectRatio: '9:16',
        status: 'PUBLISHED',
      })
      .expect(201);
    const videoId = String(videoCreateRes.body.videoId);

    // 2. Create historic records under baseline configs:
    // (a) Daily check-in for User 31 -> 10 Coins
    const checkinUser31 = await request(server)
      .post('/api/v1/wallet/checkin')
      .set(userAuthHeaders(31))
      .send({})
      .expect(200);
    expect(checkinUser31.body.coinsEarned).toBe(10);

    // (b) Referral reward between Referrer 41 and Referee 42 -> 50 / 20 Coins
    const refMeRes = await request(server)
      .get('/api/v1/referrals/me')
      .set(userAuthHeaders(41))
      .expect(200);
    const referralCode = String(refMeRes.body.referralCode);

    await request(server)
      .post('/api/v1/referrals/apply')
      .set(userAuthHeaders(42))
      .send({ referralCode })
      .expect(200);

    const refEventRes = await request(server)
      .post('/api/v1/internal/referrals/eligible-event')
      .set(USER_SERVICE_HEADERS)
      .send({
        referredUserId: 42,
        stage: 'FIRST_QUALIFIED_ACTION',
        eventId: 'evt-p35-historic-ref-42',
      })
      .expect(200);
    expect(refEventRes.body.referrerCoinsGranted).toBe(50);
    expect(refEventRes.body.refereeCoinsGranted).toBe(20);

    // (c) Start video view session for User 51 (captures coinReward = 12)
    const videoStartRes = await request(server)
      .post(`/api/v1/videos/${videoId}/view-sessions`)
      .set(userAuthHeaders(51))
      .send({})
      .expect(200);
    const sessionId = String(videoStartRes.body.sessionId);
    expect(videoStartRes.body.rewardSnapshot.coinReward).toBe(12);

    // (d) Create Quote #1 (kept unused) & Quote #2 + PENDING Withdrawal for User 61 under v1 conversion rate (1 Coin = 1000 VND)
    await seedUserCoins(61, 500, 'REFERRAL_REWARD_REFERRER');
    const bankRes = await request(server)
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(61))
      .send({
        bankBin: '970436',
        bankName: 'Vietcombank',
        accountNumber: '0123456789',
        accountName: 'NGUYEN VAN PHUC',
      })
      .expect(200);
    const bankAccountId = String(bankRes.body.id);

    const quote1Res = await request(server)
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(61))
      .send({ coinAmount: 100 })
      .expect(200);
    const quote1Id = String(quote1Res.body.quoteId);
    expect(quote1Res.body).toMatchObject({
      rateVersion: 1,
      coinAmount: 100,
      grossVnd: 100000,
      feeVnd: 0,
      netVnd: 100000,
    });

    const quote2Res = await request(server)
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(61))
      .send({ coinAmount: 150 })
      .expect(200);
    const withdrawalRes = await request(server)
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(61))
      .send({
        quoteId: quote2Res.body.quoteId,
        bankAccountId,
      })
      .expect(200);
    const withdrawalId = String(withdrawalRes.body.id);
    expect(withdrawalRes.body).toMatchObject({
      rateVersion: 1,
      coinAmount: 150,
      grossVnd: 150000,
      netVnd: 150000,
      status: 'PENDING',
    });

    // 3. Admin updates ALL configs/rates to new active versions AND creates future SCHEDULED versions
    await request(server)
      .put('/api/v1/admin/coin-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 2,
        checkin: {
          enabled: true,
          baseCoins: 25,
          milestoneStreakDays: 5,
          milestoneCoins: 80,
          scheduleDays: 7,
        },
        referral: {
          enabled: true,
          eligibleStage: 'FIRST_QUALIFIED_ACTION',
          referrerRewardCoin: 120,
          refereeRewardCoin: 60,
        },
        changeReason: 'Upgrade active rewards to v3',
      })
      .expect(200);

    const futureIso = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const scheduledCoinRes = await request(server)
      .put('/api/v1/admin/coin-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 3,
        checkin: {
          enabled: true,
          baseCoins: 99,
          milestoneStreakDays: 5,
          milestoneCoins: 200,
          scheduleDays: 7,
        },
        effectiveAt: futureIso,
        changeReason:
          'Scheduled future v4 coin settings (must not apply early)',
      })
      .expect(200);
    expect(scheduledCoinRes.body.activeSettings.version).toBe(3);
    expect(scheduledCoinRes.body.activeSettings.checkin.baseCoins).toBe(25);
    expect(scheduledCoinRes.body.scheduledSettings).toHaveLength(1);
    expect(scheduledCoinRes.body.scheduledSettings[0].version).toBe(4);
    expect(scheduledCoinRes.body.scheduledSettings[0].status).toBe('SCHEDULED');

    await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        coinUnit: 1,
        vndUnit: 2000,
        roundingMode: 'FLOOR',
        minCoinAmount: 50,
        maxCoinAmount: 10000,
        feeType: 'FLAT',
        flatFeeVnd: 5000,
        minNetVnd: 10000,
        withdrawablePolicyEnabled: false,
        allowedWithdrawableSources: [],
        changeReason:
          'Double conversion rate to 2000 VND/coin and close withdrawal policy',
      })
      .expect(201);

    await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 2,
        enabled: true,
        withdrawablePolicyEnabled: false,
        allowedWithdrawableSources: [],
        minCoinAmount: 200,
        maxCoinAmount: 5000,
        cooldownSeconds: 120,
        autoRejectEnabled: false,
        changeReason: 'Turn off withdrawal policy fail-closed for new requests',
      })
      .expect(200);

    await request(server)
      .put('/api/v1/admin/video-reward-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 2,
        enabled: true,
        coinPerView: 35,
        minWatchSeconds: 20,
        maxCoinPerDay: 140,
        repeatRewardAllowed: false,
        changeReason: 'Increase video reward to 35 coins for new sessions',
      })
      .expect(200);

    // 4. Verify historic snapshots are 100% immutable!
    // (a) Historic Quote #1 keeps rateVersion=1, netVnd=100000, vndUnit=1000
    const quoteRows = (await ctx.dataSource.manager.query(
      `SELECT id, rate_version, vnd_unit, gross_vnd, fee_vnd, net_vnd, rule_snapshot
         FROM coin_conversion_quote
        WHERE id = $1`,
      [quote1Id],
    )) as Array<{
      rate_version: number;
      vnd_unit: number;
      gross_vnd: number;
      fee_vnd: number;
      net_vnd: number;
      rule_snapshot: Record<string, unknown>;
    }>;
    expect(quoteRows[0]).toMatchObject({
      rate_version: 1,
      vnd_unit: 1000,
      gross_vnd: 100000,
      fee_vnd: 0,
      net_vnd: 100000,
    });
    expect(quoteRows[0].rule_snapshot.vndUnit).toBe(1000);

    // (b) Historic PENDING Withdrawal keeps rateVersion=1, coinAmount=150, netVnd=150000
    const wdDetailRes = await request(server)
      .get(`/api/v1/wallet/withdrawals/${withdrawalId}`)
      .set(userAuthHeaders(61))
      .expect(200);
    expect(wdDetailRes.body).toMatchObject({
      id: withdrawalId,
      rateVersion: 1,
      coinAmount: 150,
      grossVnd: 150000,
      feeVnd: 0,
      netVnd: 150000,
      status: 'PENDING',
    });

    // (c) In-flight video session started before update still claims using its v2 snapshot (12 coins, 100% 30s watch duration)
    await ctx.dataSource.manager.query(
      `UPDATE reward_video_session SET started_at = $1 WHERE id = $2`,
      [new Date(Date.now() - 35 * 1000), sessionId],
    );
    for (const sec of [5, 10, 15, 20, 25, 30]) {
      await request(server)
        .post(`/api/v1/videos/view-sessions/${sessionId}/heartbeat`)
        .set(userAuthHeaders(51))
        .send({ watchedSecond: sec, playing: true, visible: true })
        .expect(200);
    }
    const claimRes = await request(server)
      .post(`/api/v1/videos/view-sessions/${sessionId}/claim`)
      .set(userAuthHeaders(51))
      .send({})
      .expect(200);
    expect(claimRes.body.coinsEarned).toBe(12);

    // (d) Historic referral history keeps 50 / 20 coins
    const refHistRes = await request(server)
      .get('/api/v1/referrals/history')
      .set(userAuthHeaders(41))
      .expect(200);
    expect(refHistRes.body.items[0]).toMatchObject({
      referredUserId: 42,
      referrerCoinsRewarded: 50,
      refereeCoinsRewarded: 20,
    });

    // (e) Historic check-in status for User 31 keeps 10 coins today, while NEW User 32 gets v3's 25 coins (NOT future v4's 99!)
    const user31Status = await request(server)
      .get('/api/v1/wallet/checkin/status')
      .set(userAuthHeaders(31))
      .expect(200);
    expect(user31Status.body.todayRewardCoins).toBe(10);

    const user32Checkin = await request(server)
      .post('/api/v1/wallet/checkin')
      .set(userAuthHeaders(32))
      .send({})
      .expect(200);
    expect(user32Checkin.body.coinsEarned).toBe(25);

    // (f) New quote uses v2 conversion rule (1 Coin = 2000 VND, flatFee = 5000 VND)
    const newQuoteRes = await request(server)
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(61))
      .send({ coinAmount: 100 })
      .expect(200);
    expect(newQuoteRes.body).toMatchObject({
      rateVersion: 2,
      grossVnd: 200000,
      feeVnd: 5000,
      netVnd: 195000,
      withdrawablePolicyEnabled: false,
    });

    // (g) Immutable billing_audit_log recorded all Admin governance updates
    const auditRows = (await ctx.dataSource.manager.query(
      `SELECT actor_type, actor_id, action, entity_type FROM billing_audit_log`,
    )) as Array<{
      actor_type: string;
      actor_id: string;
      action: string;
      entity_type: string;
    }>;
    expect(auditRows.length).toBeGreaterThanOrEqual(6);
    expect(
      auditRows.every((r) => r.actor_type === 'ADMIN' && r.actor_id === '1'),
    ).toBe(true);
    const recordedActions = new Set(auditRows.map((r) => r.action));
    expect(recordedActions.has('UPDATE_COIN_SETTINGS')).toBe(true);
    expect(recordedActions.has('CREATE_COIN_CONVERSION_RULE')).toBe(true);
    expect(recordedActions.has('UPDATE_WITHDRAWAL_SETTINGS')).toBe(true);
    expect(recordedActions.has('UPDATE_VIDEO_REWARD_SETTINGS')).toBe(true);
  });

  it('should validate bounds', async () => {
    const server = ctx.app.getHttpServer();

    // 1. Conversion rules: float precision, zero/negative denominator/numerator, overflow, and rounding
    const floatRuleRes = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        coinUnit: 1.5,
        vndUnit: 1000,
        minCoinAmount: 50,
        maxCoinAmount: 10000,
      });
    expect(floatRuleRes.status).toBe(400);
    expect(floatRuleRes.body.errorCode).toBe('INVALID_CONVERSION_PRECISION');

    const zeroDenomRes = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        coinUnit: 0,
        vndUnit: 1000,
        minCoinAmount: 50,
        maxCoinAmount: 10000,
      });
    expect(zeroDenomRes.status).toBe(422);
    expect(zeroDenomRes.body.errorCode).toBe(
      'CONVERSION_RULE_ZERO_DENOMINATOR',
    );

    const negNumRes = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        coinUnit: 1,
        vndUnit: -500,
        minCoinAmount: 50,
        maxCoinAmount: 10000,
      });
    expect(negNumRes.status).toBe(422);
    expect(negNumRes.body.errorCode).toBe('CONVERSION_RULE_INVALID_NUMERATOR');

    const badRoundingRes = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        coinUnit: 1,
        vndUnit: 1000,
        roundingMode: 'BANKERS_FLOAT',
        minCoinAmount: 50,
        maxCoinAmount: 10000,
      });
    expect(badRoundingRes.status).toBe(422);
    expect(badRoundingRes.body.errorCode).toBe(
      'INVALID_CONVERSION_ROUNDING_MODE',
    );

    const minGreaterMaxRes = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        coinUnit: 1,
        vndUnit: 1000,
        minCoinAmount: 5000,
        maxCoinAmount: 100,
      });
    expect(minGreaterMaxRes.status).toBe(422);
    expect(minGreaterMaxRes.body.errorCode).toBe('INVALID_CONVERSION_BOUNDS');

    const overflowRiskRes = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        coinUnit: 1,
        vndUnit: 2_000_000_000,
        minCoinAmount: 50,
        maxCoinAmount: 10_000_000,
      });
    expect(overflowRiskRes.status).toBe(422);
    expect(overflowRiskRes.body.errorCode).toBe(
      'CONVERSION_RULE_OVERFLOW_RISK',
    );

    const inputOverflowRes = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        coinUnit: 1,
        vndUnit: '99999999999999999999',
        minCoinAmount: 50,
        maxCoinAmount: 10000,
      });
    expect(inputOverflowRes.status).toBe(400);
    expect(inputOverflowRes.body.errorCode).toBe('CONVERSION_AMOUNT_OVERFLOW');

    // 2. Overlapping effective intervals rejected; HALF_UP & CEIL integer rounding + adjacent windows allowed
    const overlapOpenEndedRes = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        coinUnit: 3,
        vndUnit: 1000,
        roundingMode: 'HALF_UP',
        minCoinAmount: 50,
        maxCoinAmount: 10000,
        supersedeOpenEndedActive: false,
      });
    expect(overlapOpenEndedRes.status).toBe(409);
    expect(overlapOpenEndedRes.body.errorCode).toBe(
      'CONVERSION_RULE_EFFECTIVE_INTERVAL_OVERLAP',
    );

    const t1 = new Date(Date.now() - 1000).toISOString();
    const t2 = new Date(Date.now() + 3600 * 1000).toISOString();
    const t3 = new Date(Date.now() + 7200 * 1000).toISOString();
    const overlapStart = new Date(Date.now() + 1800 * 1000).toISOString();

    // Supersede v1 with bounded v2 [t1, t2) using HALF_UP (coinUnit=3, vndUnit=1000)
    await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        coinUnit: 3,
        vndUnit: 1000,
        roundingMode: 'HALF_UP',
        minCoinAmount: 50,
        maxCoinAmount: 10000,
        minNetVnd: 10000,
        effectiveAt: t1,
        expiresAt: t2,
      })
      .expect(201);

    // Quote 62 coins under HALF_UP: 62 * 1000 / 3 = 20666.666... -> 20667 VND
    const halfUpQuote = await request(server)
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(7))
      .send({ coinAmount: 62 })
      .expect(200);
    expect(halfUpQuote.body.roundingMode).toBe('HALF_UP');
    expect(halfUpQuote.body.grossVnd).toBe(20667);

    // Overlapping [overlapStart, t3) against [t1, t2) -> 409 CONVERSION_RULE_EFFECTIVE_INTERVAL_OVERLAP
    const boundedOverlapRes = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 2,
        coinUnit: 3,
        vndUnit: 1000,
        roundingMode: 'CEIL',
        minCoinAmount: 50,
        maxCoinAmount: 10000,
        effectiveAt: overlapStart,
        expiresAt: t3,
      });
    expect(boundedOverlapRes.status).toBe(409);
    expect(boundedOverlapRes.body.errorCode).toBe(
      'CONVERSION_RULE_EFFECTIVE_INTERVAL_OVERLAP',
    );

    // Adjacent half-open [t2, t3) does NOT overlap [t1, t2) -> 201 SCHEDULED with CEIL
    const adjacentRuleRes = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 2,
        coinUnit: 3,
        vndUnit: 1000,
        roundingMode: 'CEIL',
        minCoinAmount: 50,
        maxCoinAmount: 10000,
        effectiveAt: t2,
        expiresAt: t3,
      })
      .expect(201);
    expect(adjacentRuleRes.body.latestVersion).toBe(3);

    // 3. Bounds validation on coin-settings, withdrawal-settings, and video-reward-settings
    const badCoinSettings = await request(server)
      .put('/api/v1/admin/coin-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        checkin: {
          enabled: true,
          baseCoins: 40,
          milestoneStreakDays: 7,
          milestoneCoins: 20, // < baseCoins!
          scheduleDays: 7,
        },
      });
    expect(badCoinSettings.status).toBe(422);
    expect(badCoinSettings.body.errorCode).toBe('INVALID_COIN_SETTINGS_BOUNDS');

    const badAutoRejectSettings = await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        minCoinAmount: 50,
        maxCoinAmount: 5000,
        cooldownSeconds: 60,
        autoRejectEnabled: true,
        pendingAutoRejectAfterHours: null,
      });
    expect(badAutoRejectSettings.status).toBe(422);
    expect(badAutoRejectSettings.body.errorCode).toBe(
      'INVALID_WITHDRAWAL_SETTINGS_BOUNDS',
    );

    const floatVideoSettings = await request(server)
      .put('/api/v1/admin/video-reward-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        enabled: false,
        coinPerView: 12.5,
        minWatchSeconds: 15,
        maxCoinPerDay: 50,
        repeatRewardAllowed: false,
      });
    expect(floatVideoSettings.status).toBe(422);
    expect(floatVideoSettings.body.errorCode).toBe(
      'INVALID_VIDEO_REWARD_SETTINGS',
    );

    // 4. Fail-closed withdrawable coin sources & production approval gates
    const wildcardWithdrawRes = await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        minCoinAmount: 50,
        maxCoinAmount: 5000,
        cooldownSeconds: 60,
        autoRejectEnabled: false,
        withdrawablePolicyEnabled: true,
        allowedWithdrawableSources: ['ALL'],
      });
    expect(wildcardWithdrawRes.status).toBe(422);
    expect(wildcardWithdrawRes.body.errorCode).toBe(
      'UNRESTRICTED_WITHDRAWABLE_SOURCE_FORBIDDEN',
    );

    const promoWithdrawRes = await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        minCoinAmount: 50,
        maxCoinAmount: 5000,
        cooldownSeconds: 60,
        autoRejectEnabled: false,
        withdrawablePolicyEnabled: true,
        allowedWithdrawableSources: ['VIDEO_REWARD', 'LUCKY_SPIN'],
      });
    expect(promoWithdrawRes.status).toBe(422);
    expect(promoWithdrawRes.body.errorCode).toBe(
      'PROMO_COIN_SOURCE_NOT_WITHDRAWABLE',
    );

    const emptySourcesRes = await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        minCoinAmount: 50,
        maxCoinAmount: 5000,
        cooldownSeconds: 60,
        autoRejectEnabled: false,
        withdrawablePolicyEnabled: true,
        allowedWithdrawableSources: [],
      });
    expect(emptySourcesRes.status).toBe(422);
    expect(emptySourcesRes.body.errorCode).toBe(
      'WITHDRAWABLE_SOURCES_REQUIRED',
    );

    // Production: Admin can toggle referral, paid spin, and withdrawal policy directly without env approval flags
    const prodCtx = await createBillingTestApp({
      imports: [WalletModule],
      dataSource: createInMemoryWalletDataSource(),
      env: { NODE_ENV: 'production' },
    });
    try {
      const prodServer = prodCtx.app.getHttpServer();

      const prodReferralRes = await request(prodServer)
        .put('/api/v1/admin/coin-settings')
        .set(adminHeaders)
        .send({
          expectedVersion: 1,
          referral: { enabled: true },
        })
        .expect(200);
      expect(prodReferralRes.body.activeSettings.referral.enabled).toBe(true);
      expect(prodReferralRes.body.activeSettings.version).toBe(2);

      const prodPaidSpinRes = await request(prodServer)
        .put('/api/v1/admin/coin-settings')
        .set(adminHeaders)
        .send({
          expectedVersion: 2,
          luckySpin: { paidSpinEnabled: true },
        })
        .expect(200);
      expect(
        prodPaidSpinRes.body.activeSettings.luckySpin.paidSpinEnabled,
      ).toBe(true);
      expect(prodPaidSpinRes.body.activeSettings.version).toBe(3);

      const prodWithdrawalRes = await request(prodServer)
        .put('/api/v1/admin/withdrawal-settings')
        .set(adminHeaders)
        .send({
          expectedVersion: 1,
          minCoinAmount: 50,
          maxCoinAmount: 5000,
          cooldownSeconds: 60,
          autoRejectEnabled: false,
          withdrawablePolicyEnabled: true,
          allowedWithdrawableSources: ['REFERRAL_REWARD_REFERRER'],
        })
        .expect(200);
      expect(
        prodWithdrawalRes.body.activeSettings.withdrawablePolicyEnabled,
      ).toBe(true);
      expect(prodWithdrawalRes.body.activeSettings.version).toBe(2);
    } finally {
      await prodCtx.app.close();
    }
  });

  it('should default to approved non-promo sources when withdrawablePolicyEnabled is true and allowedWithdrawableSources is omitted', async () => {
    const server = ctx.app.getHttpServer();

    // 1. Admin Web UI payload for PUT /admin/withdrawal-settings (omits allowedWithdrawableSources)
    const wdSaveRes = await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        enabled: true,
        minCoinAmount: 50,
        maxCoinAmount: 5000,
        dailyMaxCoin: 20000,
        dailyMaxCount: 5,
        cooldownSeconds: 0,
        autoRejectEnabled: true,
        pendingAutoRejectAfterHours: 72,
        withdrawablePolicyEnabled: true,
        changeReason: 'Bật chính sách rút Coin từ trang Admin Web',
      })
      .expect(200);

    expect(wdSaveRes.body.activeSettings.withdrawablePolicyEnabled).toBe(true);
    expect(wdSaveRes.body.activeSettings.allowedWithdrawableSources).toEqual([
      'REFERRAL_REWARD',
      'REFERRAL_REWARD_REFERRER',
      'REFERRAL_REWARD_REFEREE',
      'RECIPIENT_COMPLETE',
      'WITHDRAWABLE_GRANT',
      'ADMIN_GRANT',
      'TOPUP',
      'CASHBACK',
    ]);

    // 2. Promo/gamification Coin remains strictly blocked, while eligible Coin succeeds
    await seedUserCoins(71, 200, 'VIDEO_REWARD');
    const bank71Res = await request(server)
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(71))
      .send({
        bankBin: '970436',
        bankName: 'Vietcombank',
        accountNumber: '0987654321',
        accountName: 'TRAN VAN MINH',
      })
      .expect(200);
    const quote71Res = await request(server)
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(71))
      .send({ coinAmount: 100 })
      .expect(200);
    expect(quote71Res.body.withdrawalEligible).toBe(false);

    const promoBlockedRes = await request(server)
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(71))
      .send({
        quoteId: quote71Res.body.quoteId,
        bankAccountId: String(bank71Res.body.id),
      });
    expect(promoBlockedRes.status).toBe(400);
    expect(promoBlockedRes.body.errorCode).toBe(
      'INSUFFICIENT_WITHDRAWABLE_COIN',
    );

    await seedUserCoins(71, 120, 'RECIPIENT_COMPLETE');
    const eligibleQuote71Res = await request(server)
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(71))
      .send({ coinAmount: 100 })
      .expect(200);
    expect(eligibleQuote71Res.body.withdrawalEligible).toBe(true);

    // 3. Narrow sources explicitly, then omit allowedWithdrawableSources on subsequent UI update -> preserves custom whitelist
    await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 2,
        enabled: true,
        minCoinAmount: 50,
        maxCoinAmount: 5000,
        cooldownSeconds: 30,
        autoRejectEnabled: false,
        withdrawablePolicyEnabled: true,
        allowedWithdrawableSources: ['REFERRAL_REWARD_REFERRER'],
      })
      .expect(200);

    const wdInheritRes = await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 3,
        enabled: true,
        minCoinAmount: 50,
        maxCoinAmount: 5000,
        cooldownSeconds: 60,
        autoRejectEnabled: false,
        withdrawablePolicyEnabled: true,
      })
      .expect(200);
    expect(wdInheritRes.body.activeSettings.allowedWithdrawableSources).toEqual(
      ['REFERRAL_REWARD_REFERRER'],
    );

    // 4. Turn off policy via withdrawal-settings, then re-enable via Admin Web UI POST /admin/coin-conversion-rules (omits allowedWithdrawableSources)
    await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 4,
        enabled: true,
        minCoinAmount: 50,
        maxCoinAmount: 5000,
        cooldownSeconds: 0,
        autoRejectEnabled: false,
        withdrawablePolicyEnabled: false,
      })
      .expect(200);

    await new Promise((resolve) => setTimeout(resolve, 10));

    const convSaveRes = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        enabled: true,
        coinUnit: 1,
        vndUnit: 1000,
        roundingMode: 'FLOOR',
        minCoinAmount: 50,
        maxCoinAmount: 10000,
        feeType: 'FLAT',
        flatFeeVnd: 0,
        feeBps: 0,
        minNetVnd: 10000,
        quoteTtlSeconds: 180,
        withdrawablePolicyEnabled: true,
        supersedeOpenEndedActive: true,
        changeReason: 'Bật chính sách rút Coin từ tab Quy tắc tỷ giá',
      })
      .expect(201);

    expect(convSaveRes.body.activeRule.withdrawablePolicyEnabled).toBe(true);
    expect(convSaveRes.body.activeRule.allowedWithdrawableSources).toEqual([
      'REFERRAL_REWARD',
      'REFERRAL_REWARD_REFERRER',
      'REFERRAL_REWARD_REFEREE',
      'RECIPIENT_COMPLETE',
      'WITHDRAWABLE_GRANT',
      'ADMIN_GRANT',
      'TOPUP',
      'CASHBACK',
    ]);

    const convQuoteRes = await request(server)
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(71))
      .send({ coinAmount: 100 })
      .expect(200);
    const wdAfterConvRes = await request(server)
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(71))
      .send({
        quoteId: convQuoteRes.body.quoteId,
        bankAccountId: String(bank71Res.body.id),
      })
      .expect(200);
    expect(wdAfterConvRes.body.status).toBe('PENDING');
  });

  it('should allow admin to toggle allowPromoCashout on and off for promo coin sources end-to-end', async () => {
    const server = ctx.app.getHttpServer();

    // 1. Seed user 72 with only promo/gamification coins
    await seedUserCoins(72, 100, 'DAILY_CHECKIN');
    await seedUserCoins(72, 200, 'LUCKY_SPIN_REWARD');
    await seedUserCoins(72, 70, 'VIDEO_REWARD');
    await seedUserCoins(72, 30, 'PRODUCT_VIEW_REWARD');

    const bank72Res = await request(server)
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(72))
      .send({
        bankBin: '970436',
        bankName: 'Vietcombank',
        accountNumber: '0911223344',
        accountName: 'NGUYEN VAN PROMO',
      })
      .expect(200);

    // 2. Enable withdrawal policy WITH allowPromoCashout = true via Admin withdrawal-settings
    const enablePromoRes = await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        enabled: true,
        minCoinAmount: 50,
        maxCoinAmount: 10000,
        dailyMaxCoin: 50000,
        dailyMaxCount: 10,
        cooldownSeconds: 0,
        autoRejectEnabled: false,
        withdrawablePolicyEnabled: true,
        allowPromoCashout: true,
        changeReason: 'Mở rút xu khuyến mãi từ trang quản trị',
      })
      .expect(200);

    expect(enablePromoRes.body.activeSettings.allowPromoCashout).toBe(true);
    expect(enablePromoRes.body.activeSettings.nonCashoutPromoSources).toEqual(
      [],
    );
    expect(
      enablePromoRes.body.activeSettings.allowedWithdrawableSources,
    ).toEqual(
      expect.arrayContaining([
        'DAILY_CHECKIN',
        'LUCKY_SPIN_REWARD',
        'VIDEO_REWARD',
        'PRODUCT_VIEW_REWARD',
        'REFERRAL_REWARD',
      ]),
    );

    // 3. User 72 sees full 400 promo coins as withdrawable and succeeds creating quote + withdrawal
    const rateOnRes = await request(server)
      .get('/api/v1/wallet/conversion-rate')
      .set(userAuthHeaders(72))
      .expect(200);
    expect(rateOnRes.body.allowPromoCashout).toBe(true);
    expect(rateOnRes.body.nonCashoutPromoSources).toEqual([]);
    expect(rateOnRes.body.withdrawableCoinBalance).toBe(400);
    expect(rateOnRes.body.withdrawalEligible).toBe(true);

    const quoteRes = await request(server)
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(72))
      .send({ coinAmount: 100 })
      .expect(200);
    expect(quoteRes.body.withdrawalEligible).toBe(true);
    expect(quoteRes.body.withdrawableCoinBalance).toBe(400);

    const wdRes = await request(server)
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(72))
      .send({
        quoteId: quoteRes.body.quoteId,
        bankAccountId: String(bank72Res.body.id),
      })
      .expect(200);
    expect(wdRes.body.status).toBe('PENDING');

    // 4. Admin toggles allowPromoCashout back to false -> promo sources are stripped and blocked
    const disablePromoRes = await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 2,
        enabled: true,
        minCoinAmount: 50,
        maxCoinAmount: 10000,
        dailyMaxCoin: 50000,
        dailyMaxCount: 10,
        cooldownSeconds: 0,
        autoRejectEnabled: false,
        withdrawablePolicyEnabled: true,
        allowPromoCashout: false,
        changeReason: 'Tắt rút xu khuyến mãi',
      })
      .expect(200);

    expect(disablePromoRes.body.activeSettings.allowPromoCashout).toBe(false);
    expect(
      disablePromoRes.body.activeSettings.allowedWithdrawableSources,
    ).not.toContain('DAILY_CHECKIN');
    expect(
      disablePromoRes.body.activeSettings.allowedWithdrawableSources,
    ).not.toContain('LUCKY_SPIN_REWARD');

    const rateOffRes = await request(server)
      .get('/api/v1/wallet/conversion-rate')
      .set(userAuthHeaders(72))
      .expect(200);
    expect(rateOffRes.body.allowPromoCashout).toBe(false);
    expect(rateOffRes.body.withdrawableCoinBalance).toBe(0);
    expect(rateOffRes.body.withdrawalEligible).toBe(false);

    // 5. Admin can also toggle allowPromoCashout = true via POST /admin/coin-conversion-rules
    await new Promise((resolve) => setTimeout(resolve, 10));
    const convPromoRes = await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        enabled: true,
        coinUnit: 1,
        vndUnit: 1000,
        roundingMode: 'FLOOR',
        minCoinAmount: 50,
        maxCoinAmount: 10000,
        feeType: 'FLAT',
        flatFeeVnd: 0,
        feeBps: 0,
        minNetVnd: 10000,
        quoteTtlSeconds: 180,
        withdrawablePolicyEnabled: true,
        allowPromoCashout: true,
        supersedeOpenEndedActive: true,
      })
      .expect(201);

    expect(convPromoRes.body.activeRule.allowPromoCashout).toBe(true);
    expect(convPromoRes.body.activeRule.allowedWithdrawableSources).toEqual(
      expect.arrayContaining(['DAILY_CHECKIN', 'LUCKY_SPIN_REWARD']),
    );

    const rateConvOnRes = await request(server)
      .get('/api/v1/wallet/conversion-rate')
      .set(userAuthHeaders(72))
      .expect(200);
    expect(rateConvOnRes.body.allowPromoCashout).toBe(true);
    expect(rateConvOnRes.body.withdrawableCoinBalance).toBe(300);
    expect(rateConvOnRes.body.withdrawalEligible).toBe(true);
  });

  it('should reflect updated withdrawal-settings minCoinAmount and maxCoinAmount on conversion-rate and quote APIs', async () => {
    const server = ctx.app.getHttpServer();

    // 1. Seed user 73 with 120,000 promo coins and a bank account
    await seedUserCoins(73, 120_000, 'LUCKY_SPIN_REWARD');
    const bank73Res = await request(server)
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(73))
      .send({
        bankBin: '970436',
        bankName: 'Vietcombank',
        accountNumber: '0977889900',
        accountName: 'TRAN THI HAN MUC',
      })
      .expect(200);

    // 2. Conversion rule has default maxCoinAmount = 10,000, then Admin raises withdrawal-settings maxCoinAmount to 100,000
    await request(server)
      .post('/api/v1/admin/coin-conversion-rules')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        enabled: true,
        coinUnit: 1,
        vndUnit: 1,
        roundingMode: 'FLOOR',
        minCoinAmount: 50,
        maxCoinAmount: 10_000,
        feeType: 'FLAT',
        flatFeeVnd: 0,
        feeBps: 0,
        minNetVnd: 1000,
        quoteTtlSeconds: 180,
        withdrawablePolicyEnabled: true,
        allowPromoCashout: true,
        supersedeOpenEndedActive: true,
      })
      .expect(201);

    await new Promise((resolve) => setTimeout(resolve, 10));

    await request(server)
      .put('/api/v1/admin/withdrawal-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 1,
        enabled: true,
        minCoinAmount: 50,
        maxCoinAmount: 100_000,
        dailyMaxCoin: 500_000,
        dailyMaxCount: 10,
        cooldownSeconds: 0,
        autoRejectEnabled: true,
        pendingAutoRejectAfterHours: 72,
        withdrawablePolicyEnabled: true,
        allowPromoCashout: true,
      })
      .expect(200);

    // 3. GET /wallet/conversion-rate returns maxCoinAmount = 100,000 (not stale 10,000)
    const rateRes = await request(server)
      .get('/api/v1/wallet/conversion-rate')
      .set(userAuthHeaders(73))
      .expect(200);
    expect(rateRes.body.minCoinAmount).toBe(50);
    expect(rateRes.body.maxCoinAmount).toBe(100_000);
    expect(rateRes.body.rule.maxCoinAmount).toBe(100_000);

    // 4. POST /wallet/conversion/quote & POST /wallet/withdrawals accept 50,000 coins cleanly
    const quoteRes = await request(server)
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(73))
      .send({ coinAmount: 50_000 })
      .expect(200);
    expect(quoteRes.body.coinAmount).toBe(50_000);
    expect(quoteRes.body.netVnd).toBe(50_000);
    expect(quoteRes.body.withdrawalEligible).toBe(true);

    const wdRes = await request(server)
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(73))
      .send({
        quoteId: quoteRes.body.quoteId,
        bankAccountId: String(bank73Res.body.id),
      })
      .expect(200);
    expect(wdRes.body.status).toBe('PENDING');
  });
});
