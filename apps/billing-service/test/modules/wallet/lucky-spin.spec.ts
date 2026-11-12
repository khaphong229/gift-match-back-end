import request from 'supertest';
import {
  ADMIN_1,
  BillingTestApp,
  USER_7,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
} from '../../billing-test-app';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';

const USER_1 = { id: 1, role: { id: 2 }, sessionId: 101 };
const USER_2 = { id: 2, role: { id: 2 }, sessionId: 102 };

describe('WalletController — Lucky Spin (FREE/PAID, Config, Replay & History)', () => {
  let ctx: BillingTestApp;

  beforeEach(async () => {
    delete process.env.BILLING_PAID_LUCKY_SPIN_ENABLED;
    delete process.env.BILLING_LUCKY_SPIN_EXPOSE_WEIGHTS;
    delete process.env.BILLING_VOUCHER_REWARD_ENABLED;

    const dataSource = createInMemoryWalletDataSource([
      {
        user_id: 1,
        coin_balance: 120,
        locked_coin: 0,
        available_coin: 120,
        current_streak: 2,
        last_checkin_date: null,
      },
      {
        user_id: 2,
        coin_balance: 10,
        locked_coin: 0,
        available_coin: 10,
        current_streak: 0,
        last_checkin_date: null,
      },
      {
        user_id: 7,
        coin_balance: 200,
        locked_coin: 0,
        available_coin: 200,
        current_streak: 1,
        last_checkin_date: null,
      },
    ]);

    ctx = await createBillingTestApp({
      imports: [WalletModule],
      dataSource,
    });
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  it('should expose public lucky spin config without probability weights by default and support rewards alias', async () => {
    const configRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/lucky-spin/config')
      .expect(200);

    expect(configRes.body).toMatchObject({
      configVersion: 1,
      status: 'PUBLISHED',
      freeSpinEnabled: true,
      paidSpinEnabled: false,
      paidSpinCostCoin: 20,
      weightsExposed: false,
    });
    expect(Array.isArray(configRes.body.slots)).toBe(true);
    expect(configRes.body.slots).toHaveLength(4);
    for (const slot of configRes.body.slots as Array<Record<string, unknown>>) {
      expect(slot.probabilityWeight).toBeUndefined();
    }

    const rewardsAliasRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/lucky-spin/rewards')
      .expect(200);
    expect(rewardsAliasRes.body).toEqual(configRes.body);

    await ctx.dataSource.manager.query(
      'UPDATE lucky_spin_config SET expose_weights_publicly = $1',
      [true],
    );
    const exposedRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/lucky-spin/config')
      .expect(200);
    expect(exposedRes.body.weightsExposed).toBe(true);
    expect(exposedRes.body.slots[0].probabilityWeight).toBe(45);
  });

  it('should reject over quota', async () => {
    const firstSpin = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, mode: 'FREE' })
      .expect(200);

    expect(firstSpin.body).toMatchObject({
      userId: 1,
      mode: 'FREE',
      paidCostCoin: 0,
      dailyFreeSpinsTotal: 1,
      usedFreeSpinsToday: 1,
      remainingFreeSpinsToday: 0,
      idempotentReplay: false,
    });

    const overQuotaRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, mode: 'FREE' })
      .expect(403);

    expect(overQuotaRes.body).toMatchObject({
      errorCode: 'DAILY_FREE_SPIN_QUOTA_EXCEEDED',
      dailyFreeSpinsTotal: 1,
      usedFreeSpinsToday: 1,
      remainingFreeSpinsToday: 0,
    });

    // User 7 có gói PLUS (daily_free_spins = 3) được quay 3 lần miễn phí/ngày, lần thứ 4 bị chặn 403
    await ctx.dataSource.manager.query(
      `INSERT INTO user_subscription (user_id, plan_id, status, started_at, expires_at, auto_renew)
       VALUES ($1, $2, 'ACTIVE', $3, $4, FALSE)`,
      [
        7,
        2,
        new Date(Date.now() - 3600_000),
        new Date(Date.now() + 7 * 86400_000),
      ],
    );

    for (let i = 1; i <= 3; i += 1) {
      const spinRes = await request(ctx.app.getHttpServer())
        .post('/api/v1/wallet/lucky-spin')
        .set('Authorization', bearer(USER_7))
        .send({ userId: 7, mode: 'FREE' })
        .expect(200);
      expect(spinRes.body.dailyFreeSpinsTotal).toBe(3);
      expect(spinRes.body.usedFreeSpinsToday).toBe(i);
      expect(spinRes.body.remainingFreeSpinsToday).toBe(3 - i);
    }

    const fourthPlusSpin = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_7))
      .send({ userId: 7, mode: 'FREE' })
      .expect(403);
    expect(fourthPlusSpin.body.errorCode).toBe(
      'DAILY_FREE_SPIN_QUOTA_EXCEEDED',
    );
  });

  it('should charge paid spin atomically', async () => {
    // 1. Mặc định khi chưa bật chính sách PAID spin -> fail-closed 403 PAID_SPIN_POLICY_NOT_ENABLED
    const disabledPaidRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, mode: 'PAID' })
      .expect(403);
    expect(disabledPaidRes.body.errorCode).toBe('PAID_SPIN_POLICY_NOT_ENABLED');

    // 2. Bật chính sách PAID spin (chi phí 20 Coin, giới hạn 2 lượt/ngày) và cố định ô thưởng +50 Coin
    await ctx.dataSource.manager.query(
      'UPDATE lucky_spin_config SET paid_spin_enabled = $1, paid_spin_cost_coin = $2, daily_paid_spin_limit = $3',
      [true, 20, 2],
    );
    await ctx.dataSource.manager.query(
      'UPDATE lucky_spin_reward SET is_active = FALSE',
    );
    await ctx.dataSource.manager.query(
      'INSERT INTO lucky_spin_reward (config_version, name, reward_type, coin_amount, extra_spins, voucher_campaign_code, probability_weight, is_active) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [1, '+50 Gift Coin', 'COIN', 50, 0, null, 100, true],
    );

    // 3. User 2 chỉ có 10 Coin (< 20 Coin) -> thất bại nguyên tử 400 INSUFFICIENT_COIN_BALANCE
    const insufficientRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_2))
      .send({ userId: 2, mode: 'PAID' })
      .expect(400);
    expect(insufficientRes.body.errorCode).toBe('INSUFFICIENT_COIN_BALANCE');

    const user2WalletAfterFail = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_2))
      .expect(200);
    expect(user2WalletAfterFail.body.coinBalance).toBe(10);

    // 4. User 1 có 120 Coin -> trừ 20 Coin (còn 100) + cộng 50 Coin (thành 150) nguyên tử trong 1 transaction
    const paidSpinRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, mode: 'PAID' })
      .expect(200);

    expect(paidSpinRes.body).toMatchObject({
      userId: 1,
      mode: 'PAID',
      rewardType: 'COIN',
      paidCostCoin: 20,
      coinsWon: 50,
      netCoinDelta: 30,
      coinBalance: 150,
      availableCoin: 150,
      idempotentReplay: false,
    });
    expect(paidSpinRes.body.debitLedgerId).toBeTruthy();
    expect(paidSpinRes.body.rewardLedgerId).toBeTruthy();

    const ledgerRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/ledger?userId=1')
      .set('Authorization', bearer(USER_1))
      .expect(200);
    expect(ledgerRes.body.total).toBe(2);
    const reasons = (
      ledgerRes.body.items as Array<{ reasonCode: string; amount: number }>
    ).map((item) => ({
      reasonCode: item.reasonCode,
      amount: item.amount,
    }));
    expect(reasons).toEqual(
      expect.arrayContaining([
        { reasonCode: 'LUCKY_SPIN_PAID_COST', amount: -20 },
        { reasonCode: 'LUCKY_SPIN_REWARD', amount: 50 },
      ]),
    );
  });

  it('should replay', async () => {
    const firstRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_1))
      .set('Idempotency-Key', 'idem-spin-u1-001')
      .send({ userId: 1, mode: 'FREE' })
      .expect(200);

    expect(firstRes.body.idempotentReplay).toBe(false);

    const replayRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_1))
      .set('Idempotency-Key', 'idem-spin-u1-001')
      .send({ userId: 1, mode: 'FREE' })
      .expect(200);

    expect(replayRes.body).toMatchObject({
      spinLogId: firstRes.body.spinLogId,
      userId: 1,
      mode: 'FREE',
      rewardId: firstRes.body.rewardId,
      rewardType: firstRes.body.rewardType,
      coinsWon: firstRes.body.coinsWon,
      coinBalance: firstRes.body.coinBalance,
      idempotentReplay: true,
    });

    // Tái sử dụng cùng Idempotency-Key nhưng đổi mode sang PAID -> 409 IDEMPOTENCY_KEY_PAYLOAD_CONFLICT
    const conflictRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_1))
      .set('Idempotency-Key', 'idem-spin-u1-001')
      .send({ userId: 1, mode: 'PAID' })
      .expect(409);

    expect(conflictRes.body.errorCode).toBe('IDEMPOTENCY_KEY_PAYLOAD_CONFLICT');
  });

  it('should never trust client outcome', async () => {
    const tamperedPayloads = [
      { userId: 1, mode: 'FREE', rewardId: 3 },
      { userId: 1, mode: 'FREE', slotId: 3 },
      { userId: 1, mode: 'FREE', coinsWon: 999999 },
      { userId: 1, mode: 'FREE', rewardType: 'COIN' },
      { userId: 1, mode: 'FREE', coinAmount: 5000 },
      { userId: 1, mode: 'FREE', outcome: 'JACKPOT' },
      { userId: 1, mode: 'FREE', forceWin: true },
    ];

    for (const payload of tamperedPayloads) {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/v1/wallet/lucky-spin')
        .set('Authorization', bearer(USER_1))
        .send(payload)
        .expect(400);

      expect(res.body.errorCode).toBe('CLIENT_OUTCOME_OVERRIDE_FORBIDDEN');
    }

    // Đảm bảo không tiêu tốn lượt quay miễn phí của user sau khi từ chối các request giả mạo
    const historyRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/lucky-spin/history?userId=1')
      .set('Authorization', bearer(USER_1))
      .expect(200);
    expect(historyRes.body.total).toBe(0);
    expect(historyRes.body.todayQuota.usedFreeSpinsToday).toBe(0);
  });

  it('should handle EMPTY and EXTRA_SPIN rewards without writing zero-amount ledger rows and fail closed on VOUCHER rewards', async () => {
    // 1. Ô thưởng EXTRA_SPIN cộng thêm +1 lượt quay miễn phí trong ngày và không ghi coin_ledger = 0
    await ctx.dataSource.manager.query(
      'UPDATE lucky_spin_reward SET is_active = FALSE',
    );
    await ctx.dataSource.manager.query(
      'INSERT INTO lucky_spin_reward (config_version, name, reward_type, coin_amount, extra_spins, voucher_campaign_code, probability_weight, is_active) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [1, 'Thêm 1 lượt quay miễn phí', 'EXTRA_SPIN', 0, 1, null, 100, true],
    );

    const extraSpinRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, mode: 'FREE' })
      .expect(200);

    expect(extraSpinRes.body).toMatchObject({
      rewardType: 'EXTRA_SPIN',
      coinsWon: 0,
      extraSpinsWon: 1,
      dailyFreeSpinsTotal: 2,
      usedFreeSpinsToday: 1,
      remainingFreeSpinsToday: 1,
      rewardLedgerId: null,
    });

    // 2. Nhờ +1 EXTRA_SPIN vừa trúng, User 1 được quay thêm 1 lượt FREE nữa trong ngày (trúng EMPTY)
    await ctx.dataSource.manager.query(
      'UPDATE lucky_spin_reward SET is_active = FALSE',
    );
    await ctx.dataSource.manager.query(
      'INSERT INTO lucky_spin_reward (config_version, name, reward_type, coin_amount, extra_spins, voucher_campaign_code, probability_weight, is_active) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [1, 'Chúc bạn may mắn lần sau', 'EMPTY', 0, 0, null, 100, true],
    );

    const emptySpinRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, mode: 'FREE' })
      .expect(200);

    expect(emptySpinRes.body).toMatchObject({
      rewardType: 'EMPTY',
      coinsWon: 0,
      extraSpinsWon: 0,
      dailyFreeSpinsTotal: 2,
      usedFreeSpinsToday: 2,
      remainingFreeSpinsToday: 0,
      rewardLedgerId: null,
      coinBalance: 120,
    });

    // Không có bất kỳ dòng ledger 0 Coin nào được ghi
    const ledgerRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/ledger?userId=1')
      .set('Authorization', bearer(USER_1))
      .expect(200);
    expect(ledgerRes.body.total).toBe(0);

    // 3. Ô thưởng VOUCHER khi phân hệ Voucher chưa bật -> fail-closed 422 VOUCHER_REWARD_MODULE_NOT_READY
    await ctx.dataSource.manager.query(
      'UPDATE lucky_spin_reward SET is_active = FALSE',
    );
    await ctx.dataSource.manager.query(
      'INSERT INTO lucky_spin_reward (config_version, name, reward_type, coin_amount, extra_spins, voucher_campaign_code, probability_weight, is_active) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [1, 'Voucher Giảm 20%', 'VOUCHER', 0, 0, 'VOUCHER_20', 100, true],
    );

    const voucherSpinRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_2))
      .send({ userId: 2, mode: 'FREE' })
      .expect(422);

    expect(voucherSpinRes.body.errorCode).toBe(
      'VOUCHER_REWARD_MODULE_NOT_READY',
    );
  });

  it('should return paginated owner-only lucky spin history and block IDOR', async () => {
    await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, mode: 'FREE' })
      .expect(200);

    const historyRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/lucky-spin/history?userId=1&page=1&limit=10')
      .set('Authorization', bearer(USER_1))
      .expect(200);

    expect(historyRes.body).toMatchObject({
      userId: 1,
      page: 1,
      limit: 10,
      total: 1,
      totalPages: 1,
      todayQuota: {
        baseDailyFreeSpins: 1,
        usedFreeSpinsToday: 1,
        remainingFreeSpinsToday: 0,
      },
    });
    expect(historyRes.body.items).toHaveLength(1);
    expect(historyRes.body.items[0]).toMatchObject({
      mode: 'FREE',
      configVersion: 1,
    });

    // Chặn IDOR: User 2 hoặc Admin (id=1) không được xem lịch sử quay của user khác qua endpoint owner-only
    await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/lucky-spin/history?userId=1')
      .set('Authorization', bearer(USER_2))
      .expect(403);

    await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/lucky-spin/history?userId=2')
      .set('Authorization', bearer(ADMIN_1))
      .expect(403);
  });
});
