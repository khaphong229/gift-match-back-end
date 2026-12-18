import { HttpException, ServiceUnavailableException } from '@nestjs/common';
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

const USER_1 = { id: 1, role: { id: 2 }, sessionId: 201 };
const USER_2 = { id: 2, role: { id: 2 }, sessionId: 202 };

describe('WalletController — Product View Start & Complete Reward', () => {
  let ctx: BillingTestApp;

  beforeEach(async () => {
    delete process.env.BILLING_PRODUCT_VIEW_MIN_SECONDS;
    delete process.env.BILLING_PRODUCT_VIEW_REWARD_COIN;
    delete process.env.BILLING_PRODUCT_VIEW_DAILY_CAP;
    delete process.env.BILLING_PRODUCT_VIEW_SESSION_TTL_SECONDS;
    delete process.env.BILLING_PRODUCT_VIEW_VERIFY_CATALOG;
    delete process.env.BILLING_PRODUCT_VIEW_REWARD_ENABLED;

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
        coin_balance: 50,
        locked_coin: 0,
        available_coin: 50,
        current_streak: 0,
        last_checkin_date: null,
      },
      {
        user_id: 7,
        coin_balance: 80,
        locked_coin: 0,
        available_coin: 80,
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

  it('should reject immediate complete', async () => {
    const startRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 101 })
      .expect(200);

    expect(startRes.body).toMatchObject({
      userId: 1,
      productId: 101,
      minDurationSeconds: 30,
      rewardCoin: 10,
      dailyRewardCap: 5,
      rewardedTodayCount: 0,
      remainingDailyRewards: 5,
      alreadyRewardedForProductToday: false,
      isProvisionalPolicy: true,
    });
    const sessionId = String(startRes.body.sessionId);

    // 1. Hoàn thành ngay lập tức khi mới xem < 30s -> 422 VIEW_DURATION_TOO_SHORT
    const immediateRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${sessionId}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1 })
      .expect(422);

    expect(immediateRes.body).toMatchObject({
      errorCode: 'VIEW_DURATION_TOO_SHORT',
      minDurationSeconds: 30,
    });

    // 2. Client cố tình giả mạo elapsedSeconds hoặc rewardCoin -> 400 CLIENT_PRODUCT_VIEW_OVERRIDE_FORBIDDEN
    const tamperedStartRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 101, rewardCoin: 999 })
      .expect(400);
    expect(tamperedStartRes.body.errorCode).toBe(
      'CLIENT_PRODUCT_VIEW_OVERRIDE_FORBIDDEN',
    );

    const tamperedCompleteRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${sessionId}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, elapsedSeconds: 999, rewardCoin: 500 })
      .expect(400);
    expect(tamperedCompleteRes.body.errorCode).toBe(
      'CLIENT_PRODUCT_VIEW_OVERRIDE_FORBIDDEN',
    );

    // 3. Phiên xem đã quá hạn TTL (mặc định 1800s) -> 409 VIEW_SESSION_EXPIRED
    await ctx.dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
      [new Date(Date.now() - 2000 * 1000), sessionId],
    );

    const expiredRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${sessionId}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1 })
      .expect(409);
    expect(expiredRes.body.errorCode).toBe('VIEW_SESSION_EXPIRED');
  });

  it('should reject another user', async () => {
    const startRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_7))
      .send({ userId: 7, productId: 201 })
      .expect(200);

    const sessionId = String(startRes.body.sessionId);
    await ctx.dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
      [new Date(Date.now() - 35 * 1000), sessionId],
    );

    // User 2 cố hoàn thành sessionId của User 7 (gửi userId: 2) -> 403 FORBIDDEN_PRODUCT_VIEW_SESSION_OWNER
    const crossUserRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${sessionId}/complete`)
      .set('Authorization', bearer(USER_2))
      .send({ userId: 2 })
      .expect(403);
    expect(crossUserRes.body.errorCode).toBe(
      'FORBIDDEN_PRODUCT_VIEW_SESSION_OWNER',
    );

    // User 2 gửi userId: 7 trong body -> bị OwnershipGuard chặn 403
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${sessionId}/complete`)
      .set('Authorization', bearer(USER_2))
      .send({ userId: 7 })
      .expect(403);

    // Admin (id=1) cũng không được hoàn thành hộ phiên xem của User 7
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${sessionId}/complete`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ userId: 1 })
      .expect(403);
  });

  it('should enforce 5 progressive daily turns (+10 coins and +10s per turn), allow same product across turns, and support replay', async () => {
    // Lượt 1/5 (30s -> +10 xu, số dư 120 -> 130) + kiểm tra Replay idempotent
    const startTurn1 = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 101 })
      .expect(200);
    expect(startTurn1.body).toMatchObject({
      minDurationSeconds: 30,
      rewardCoin: 10,
      dailyRewardCap: 5,
      rewardedTodayCount: 0,
      remainingDailyRewards: 5,
    });
    const sessionTurn1 = String(startTurn1.body.sessionId);

    await ctx.dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
      [new Date(Date.now() - 35 * 1000), sessionTurn1],
    );

    const completeTurn1 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${sessionTurn1}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1 })
      .expect(200);

    expect(completeTurn1.body).toMatchObject({
      sessionId: sessionTurn1,
      userId: 1,
      productId: 101,
      rewardCoin: 10,
      balanceAfter: 130,
      rewardedTodayCount: 1,
      remainingDailyRewards: 4,
      idempotentReplay: false,
    });
    expect(typeof completeTurn1.body.ledgerId).toBe('number');

    // Lượt 2/5 trên CÙNG sản phẩm #101: yêu cầu tăng lên 40s & thưởng 20 xu
    const startTurn2 = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 101 })
      .expect(200);
    expect(startTurn2.body).toMatchObject({
      minDurationSeconds: 40,
      rewardCoin: 20,
      rewardedTodayCount: 1,
      remainingDailyRewards: 4,
      alreadyRewardedForProductToday: true,
    });
    const sessionTurn2 = String(startTurn2.body.sessionId);

    // Mới xem 35s (< 40s của lượt 2) -> bị từ chối 422 VIEW_DURATION_TOO_SHORT
    await ctx.dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
      [new Date(Date.now() - 35 * 1000), sessionTurn2],
    );
    const shortTurn2 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${sessionTurn2}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1 })
      .expect(422);
    expect(shortTurn2.body).toMatchObject({
      errorCode: 'VIEW_DURATION_TOO_SHORT',
      minDurationSeconds: 40,
    });

    // Đủ 45s + gọi complete 2 lần SONG SONG (concurrent) -> chỉ cộng +20 xu đúng 1 lần (130 -> 150)
    await ctx.dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
      [new Date(Date.now() - 45 * 1000), sessionTurn2],
    );
    const [conc1, conc2] = await Promise.all([
      request(ctx.app.getHttpServer())
        .post(`/api/v1/wallet/product-views/${sessionTurn2}/complete`)
        .set('Authorization', bearer(USER_1))
        .send({ userId: 1 }),
      request(ctx.app.getHttpServer())
        .post(`/api/v1/wallet/product-views/${sessionTurn2}/complete`)
        .set('Authorization', bearer(USER_1))
        .send({ userId: 1 }),
    ]);
    expect(conc1.status).toBe(200);
    expect(conc2.status).toBe(200);
    expect(conc1.body.balanceAfter).toBe(150);
    expect(conc2.body.balanceAfter).toBe(150);
    expect([conc1.body.idempotentReplay, conc2.body.idempotentReplay]).toEqual(
      expect.arrayContaining([false, true]),
    );

    // Replay lại sessionTurn1 sau khi đã hoàn thành lượt 2 -> vẫn trả đúng 10 xu & balanceAfter=130 của bút toán gốc
    const replayTurn1 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${sessionTurn1}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1 })
      .expect(200);
    expect(replayTurn1.body).toMatchObject({
      sessionId: sessionTurn1,
      rewardCoin: 10,
      ledgerId: completeTurn1.body.ledgerId,
      balanceAfter: 130,
      rewardedTodayCount: 2,
      remainingDailyRewards: 3,
      idempotentReplay: true,
    });

    // Lượt 3/5 (50s -> +30 xu, 150 -> 180), Lượt 4/5 (60s -> +40 xu, 180 -> 220), Lượt 5/5 (70s -> +50 xu, 220 -> 270)
    const expectedTiers = [
      { turn: 3, minSeconds: 50, coin: 30, balanceAfter: 180, remaining: 2 },
      { turn: 4, minSeconds: 60, coin: 40, balanceAfter: 220, remaining: 1 },
      { turn: 5, minSeconds: 70, coin: 50, balanceAfter: 270, remaining: 0 },
    ];
    for (const tier of expectedTiers) {
      const sRes = await request(ctx.app.getHttpServer())
        .post('/api/v1/wallet/product-views/start')
        .set('Authorization', bearer(USER_1))
        .send({ userId: 1, productId: 102 })
        .expect(200);
      expect(sRes.body).toMatchObject({
        minDurationSeconds: tier.minSeconds,
        rewardCoin: tier.coin,
      });
      const sid = String(sRes.body.sessionId);
      await ctx.dataSource.manager.query(
        'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
        [new Date(Date.now() - (tier.minSeconds + 5) * 1000), sid],
      );
      const cRes = await request(ctx.app.getHttpServer())
        .post(`/api/v1/wallet/product-views/${sid}/complete`)
        .set('Authorization', bearer(USER_1))
        .send({ userId: 1 })
        .expect(200);
      expect(cRes.body).toMatchObject({
        rewardCoin: tier.coin,
        balanceAfter: tier.balanceAfter,
        rewardedTodayCount: tier.turn,
        remainingDailyRewards: tier.remaining,
      });
    }

    // Lượt thứ 6 trong ngày -> vượt trần 5 lần/ngày -> 403 DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED
    const startTurn6 = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 103 })
      .expect(200);
    const sessionTurn6 = String(startTurn6.body.sessionId);

    await ctx.dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
      [new Date(Date.now() - 80 * 1000), sessionTurn6],
    );

    const overCapRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${sessionTurn6}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1 })
      .expect(403);

    expect(overCapRes.body).toMatchObject({
      errorCode: 'DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED',
      dailyRewardCap: 5,
      rewardedTodayCount: 5,
      remainingDailyRewards: 0,
    });
  });

  it('should handle Vietnam midnight boundary and verify Catalog product via ResilientHttpService when policy is enabled', async () => {
    // 1. Kịch bản qua nửa đêm Việt Nam: phiên xem của ngày hôm qua (2026-11-09) không chặn thưởng của ngày hôm nay (2026-11-10)
    const startYesterday = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 301 })
      .expect(200);
    const yesterdaySessionId = String(startYesterday.body.sessionId);

    await ctx.dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1, view_date = $2 WHERE id = $3',
      [new Date(Date.now() - 40 * 1000), '2026-11-09', yesterdaySessionId],
    );

    const completeYesterday = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${yesterdaySessionId}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1 })
      .expect(200);
    expect(completeYesterday.body.viewDate).toBe('2026-11-09');
    expect(completeYesterday.body.balanceAfter).toBe(130);

    // Sang ngày mới (hôm nay), cùng productId=301 bắt đầu lại ở bậc lượt 1 (+10 xu, 30s)
    const startToday = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 301 })
      .expect(200);
    expect(startToday.body.alreadyRewardedForProductToday).toBe(false);
    expect(startToday.body.rewardCoin).toBe(10);
    const todaySessionId = String(startToday.body.sessionId);

    await ctx.dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
      [new Date(Date.now() - 35 * 1000), todaySessionId],
    );

    const completeToday = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${todaySessionId}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1 })
      .expect(200);
    expect(completeToday.body.balanceAfter).toBe(140);

    // 2. Bật chính sách xác minh sản phẩm với Catalog Service qua ResilientHttpService
    process.env.BILLING_PRODUCT_VIEW_VERIFY_CATALOG = 'true';

    const requestSpy = jest.spyOn(ctx.http, 'request');

    // 2a. Sản phẩm 404 trên Catalog -> trả 404 PRODUCT_NOT_FOUND
    requestSpy.mockRejectedValueOnce(
      new HttpException({ errorCode: 'PRODUCT_NOT_FOUND' }, 404),
    );
    const notFoundRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 9999 })
      .expect(404);
    expect(notFoundRes.body.errorCode).toBe('PRODUCT_NOT_FOUND');

    // 2b. Catalog Service timeout / 503 -> fail-closed 503 CATALOG_VERIFICATION_UNAVAILABLE, không cấp thưởng sai
    requestSpy.mockRejectedValueOnce(
      new ServiceUnavailableException('Catalog down'),
    );
    const unavailableRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 302 })
      .expect(503);
    expect(unavailableRes.body.errorCode).toBe(
      'CATALOG_VERIFICATION_UNAVAILABLE',
    );

    requestSpy.mockRestore();
  });

  it('should enable product view reward by default in production and only pause when explicitly disabled', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevEnabled = process.env.BILLING_PRODUCT_VIEW_REWARD_ENABLED;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.BILLING_PRODUCT_VIEW_REWARD_ENABLED;

      // Mặc định mở ngay cả khi NODE_ENV=production và chưa khai báo BILLING_PRODUCT_VIEW_REWARD_ENABLED
      const okRes = await request(ctx.app.getHttpServer())
        .post('/api/v1/wallet/product-views/start')
        .set('Authorization', bearer(USER_1))
        .send({ userId: 1, productId: 501 })
        .expect(200);
      expect(okRes.body.sessionId).toBeDefined();

      // Chỉ tạm dừng khi cố tình đặt BILLING_PRODUCT_VIEW_REWARD_ENABLED=false
      process.env.BILLING_PRODUCT_VIEW_REWARD_ENABLED = 'false';
      const disabledRes = await request(ctx.app.getHttpServer())
        .post('/api/v1/wallet/product-views/start')
        .set('Authorization', bearer(USER_1))
        .send({ userId: 1, productId: 502 })
        .expect(403);
      expect(disabledRes.body.errorCode).toBe(
        'PRODUCT_VIEW_REWARD_POLICY_NOT_ENABLED',
      );
    } finally {
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
      if (prevEnabled === undefined) {
        delete process.env.BILLING_PRODUCT_VIEW_REWARD_ENABLED;
      } else {
        process.env.BILLING_PRODUCT_VIEW_REWARD_ENABLED = prevEnabled;
      }
    }
  });
});
