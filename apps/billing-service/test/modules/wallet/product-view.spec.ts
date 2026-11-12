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
      rewardCoin: 5,
      dailyRewardCap: 3,
      rewardedTodayCount: 0,
      remainingDailyRewards: 3,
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

  it('should enforce daily quota and replay', async () => {
    // 1. Sản phẩm #101: hoàn thành hợp lệ sau 35s + kiểm tra Replay idempotent
    const start101 = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 101 })
      .expect(200);
    const session101 = String(start101.body.sessionId);

    await ctx.dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
      [new Date(Date.now() - 35 * 1000), session101],
    );

    const complete101 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${session101}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1 })
      .expect(200);

    expect(complete101.body).toMatchObject({
      sessionId: session101,
      userId: 1,
      productId: 101,
      rewardCoin: 5,
      balanceAfter: 125,
      rewardedTodayCount: 1,
      remainingDailyRewards: 2,
      idempotentReplay: false,
    });
    expect(typeof complete101.body.ledgerId).toBe('number');

    // Gọi lại complete trên cùng session101 -> Replay trả đúng ledgerId, balanceAfter=125, không cộng trùng
    const replay101 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${session101}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1 })
      .expect(200);

    expect(replay101.body).toMatchObject({
      sessionId: session101,
      userId: 1,
      productId: 101,
      rewardCoin: 5,
      ledgerId: complete101.body.ledgerId,
      balanceAfter: 125,
      rewardedTodayCount: 1,
      remainingDailyRewards: 2,
      idempotentReplay: true,
    });

    // 2. Tạo phiên thứ 2 cho CÙNG sản phẩm #101 trong cùng ngày -> bị từ chối 409 VIEW_ALREADY_REWARDED
    const dupStart101 = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 101 })
      .expect(200);
    expect(dupStart101.body.alreadyRewardedForProductToday).toBe(true);
    const dupSession101 = String(dupStart101.body.sessionId);

    await ctx.dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
      [new Date(Date.now() - 40 * 1000), dupSession101],
    );

    const dupComplete101 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${dupSession101}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1 })
      .expect(409);
    expect(dupComplete101.body.errorCode).toBe('VIEW_ALREADY_REWARDED');

    // 3. Sản phẩm #102: gọi complete 2 lần SONG SONG (concurrent) -> chỉ cộng +5 Coin đúng 1 lần (125 -> 130)
    const start102 = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 102 })
      .expect(200);
    const session102 = String(start102.body.sessionId);

    await ctx.dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
      [new Date(Date.now() - 35 * 1000), session102],
    );

    const [conc1, conc2] = await Promise.all([
      request(ctx.app.getHttpServer())
        .post(`/api/v1/wallet/product-views/${session102}/complete`)
        .set('Authorization', bearer(USER_1))
        .send({ userId: 1 }),
      request(ctx.app.getHttpServer())
        .post(`/api/v1/wallet/product-views/${session102}/complete`)
        .set('Authorization', bearer(USER_1))
        .send({ userId: 1 }),
    ]);

    expect(conc1.status).toBe(200);
    expect(conc2.status).toBe(200);
    expect(conc1.body.balanceAfter).toBe(130);
    expect(conc2.body.balanceAfter).toBe(130);
    expect([conc1.body.idempotentReplay, conc2.body.idempotentReplay]).toEqual(
      expect.arrayContaining([false, true]),
    );

    // 4. Sản phẩm #103: lần thưởng thứ 3 trong ngày (đạt trần dailyRewardCap = 3, số dư 130 -> 135)
    const start103 = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 103 })
      .expect(200);
    const session103 = String(start103.body.sessionId);

    await ctx.dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
      [new Date(Date.now() - 35 * 1000), session103],
    );

    const complete103 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${session103}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1 })
      .expect(200);

    expect(complete103.body).toMatchObject({
      balanceAfter: 135,
      rewardedTodayCount: 3,
      remainingDailyRewards: 0,
    });

    // 5. Sản phẩm #104: vượt trần 3 lần/ngày -> bị từ chối 403 DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED
    const start104 = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 104 })
      .expect(200);
    const session104 = String(start104.body.sessionId);

    await ctx.dataSource.manager.query(
      'UPDATE product_view_session SET started_at = $1 WHERE id = $2',
      [new Date(Date.now() - 35 * 1000), session104],
    );

    const overCapRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/product-views/${session104}/complete`)
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1 })
      .expect(403);

    expect(overCapRes.body).toMatchObject({
      errorCode: 'DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED',
      dailyRewardCap: 3,
      rewardedTodayCount: 3,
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
    expect(completeYesterday.body.balanceAfter).toBe(125);

    // Sang ngày mới (hôm nay), cùng productId=301 vẫn được nhận thưởng bình thường
    const startToday = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/product-views/start')
      .set('Authorization', bearer(USER_1))
      .send({ userId: 1, productId: 301 })
      .expect(200);
    expect(startToday.body.alreadyRewardedForProductToday).toBe(false);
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
    expect(completeToday.body.balanceAfter).toBe(130);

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
});
