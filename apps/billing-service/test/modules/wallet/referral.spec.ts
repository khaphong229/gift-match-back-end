import 'reflect-metadata';
import request from 'supertest';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import {
  ADMIN_1,
  bearer,
  BillingTestApp,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  MATCHING_SERVICE_HEADERS,
  USER_SERVICE_HEADERS,
} from '../../billing-test-app';

jest.setTimeout(120000);

function userAuthHeaders(userId: number): Record<string, string> {
  return {
    Authorization: bearer({ id: userId, role: { id: 2 }, sessionId: 1 }),
  };
}

describe('Referral (Prompt 25 — M10 Referral Code, Apply, Eligible Event & Reward Ledger)', () => {
  let ctx: BillingTestApp;

  beforeEach(async () => {
    delete process.env.BILLING_REFERRAL_REWARD_ENABLED;
    delete process.env.BILLING_REFERRAL_REWARD_POLICY_APPROVED;
    delete process.env.BILLING_REFERRAL_POLICY_BLOCKED;
    delete process.env.BILLING_REFERRAL_ELIGIBLE_STAGE;
    delete process.env.BILLING_REFERRAL_REFERRER_COIN;
    delete process.env.BILLING_REFERRAL_REFEREE_COIN;
    delete process.env.BILLING_REFERRAL_APPLY_ENABLED;
    delete process.env.BILLING_REFERRAL_VERIFY_USER_SERVICE;
    const dataSource = createInMemoryWalletDataSource();
    ctx = await createBillingTestApp({
      imports: [WalletModule],
      dataSource,
    });
  });

  afterEach(async () => {
    delete process.env.BILLING_REFERRAL_REWARD_ENABLED;
    delete process.env.BILLING_REFERRAL_REWARD_POLICY_APPROVED;
    delete process.env.BILLING_REFERRAL_POLICY_BLOCKED;
    delete process.env.BILLING_REFERRAL_ELIGIBLE_STAGE;
    delete process.env.BILLING_REFERRAL_REFERRER_COIN;
    delete process.env.BILLING_REFERRAL_REFEREE_COIN;
    delete process.env.BILLING_REFERRAL_APPLY_ENABLED;
    delete process.env.BILLING_REFERRAL_VERIFY_USER_SERVICE;
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  it('should reject self-referral', async () => {
    const referrerId = 5101;
    const refereeId = 5102;
    const thirdUserId = 5103;

    // 1. Lấy mã giới thiệu của user 5101
    const meRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/referrals/me?userId=${referrerId}`)
      .set(userAuthHeaders(referrerId))
      .expect(200);

    const referralCode = meRes.body.referralCode as string;
    expect(referralCode).toMatch(/^GM005101[A-F0-9]{6}$/);

    // 2. User 5101 tự nhập mã của chính mình -> 422 SELF_REFERRAL_FORBIDDEN
    const selfApplyRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/referrals/apply')
      .set(userAuthHeaders(referrerId))
      .send({
        userId: referrerId,
        referralCode,
      })
      .expect(422);
    expect(selfApplyRes.body.errorCode).toBe('SELF_REFERRAL_FORBIDDEN');

    // 3. Sự kiện nội bộ gửi referrerUserId === referredUserId -> 422 SELF_REFERRAL_FORBIDDEN
    const selfEventRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/internal/referrals/eligible-event')
      .set(USER_SERVICE_HEADERS)
      .send({
        eventId: 'evt-self-referral-5101',
        referrerUserId: referrerId,
        referredUserId: referrerId,
        stage: 'FIRST_QUALIFIED_ACTION',
      })
      .expect(422);
    expect(selfEventRes.body.errorCode).toBe('SELF_REFERRAL_FORBIDDEN');

    // 4. User 5102 áp mã của 5101 thành công -> 5101 không được áp ngược mã của 5102 (chặn vòng lặp A -> B -> A)
    const refereeMeRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/referrals/me?userId=${refereeId}`)
      .set(userAuthHeaders(refereeId))
      .expect(200);
    const refereeCode = refereeMeRes.body.referralCode as string;

    await request(ctx.app.getHttpServer())
      .post('/api/v1/referrals/apply')
      .set(userAuthHeaders(refereeId))
      .send({
        userId: refereeId,
        referralCode,
      })
      .expect(200);

    const loopApplyRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/referrals/apply')
      .set(userAuthHeaders(referrerId))
      .send({
        userId: referrerId,
        referralCode: refereeCode,
      })
      .expect(422);
    expect(loopApplyRes.body.errorCode).toBe('REFERRAL_LOOP_DETECTED');

    // 5. User 5102 cố áp thêm mã của user thứ 3 (5103) -> 409 DUPLICATE_REFERRER_FORBIDDEN
    const thirdMeRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/referrals/me?userId=${thirdUserId}`)
      .set(userAuthHeaders(thirdUserId))
      .expect(200);

    const duplicateReferrerRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/referrals/apply')
      .set(userAuthHeaders(refereeId))
      .send({
        userId: refereeId,
        referralCode: thirdMeRes.body.referralCode as string,
      })
      .expect(409);
    expect(duplicateReferrerRes.body.errorCode).toBe(
      'DUPLICATE_REFERRER_FORBIDDEN',
    );
  });

  it('should ignore duplicate event', async () => {
    const referrerId = 5201;
    const refereeId = 5202;

    const meRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/referrals/me?userId=${referrerId}`)
      .set(userAuthHeaders(referrerId))
      .expect(200);
    const referralCode = meRes.body.referralCode as string;

    await request(ctx.app.getHttpServer())
      .post('/api/v1/referrals/apply')
      .set(userAuthHeaders(refereeId))
      .send({
        userId: refereeId,
        referralCode,
      })
      .expect(200);

    const eventPayload = {
      eventId: 'evt-ref-5202-qualified-01',
      referrerUserId: referrerId,
      referredUserId: refereeId,
      referralCode,
      stage: 'FIRST_QUALIFIED_ACTION',
    };

    const firstRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/internal/referrals/eligible-event')
      .set(USER_SERVICE_HEADERS)
      .send(eventPayload)
      .expect(200);

    expect(firstRes.body).toMatchObject({
      eventId: 'evt-ref-5202-qualified-01',
      referrerUserId: referrerId,
      referredUserId: refereeId,
      status: 'REWARDED',
      idempotentReplay: false,
      referrerCoinsGranted: 50,
      refereeCoinsGranted: 20,
    });

    // Gửi lại đúng cùng eventId -> trả 200 idempotentReplay=true, không cộng trùng
    const duplicateRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/internal/referrals/eligible-event')
      .set(USER_SERVICE_HEADERS)
      .send(eventPayload)
      .expect(200);

    expect(duplicateRes.body).toMatchObject({
      recordId: firstRes.body.recordId,
      eventId: 'evt-ref-5202-qualified-01',
      status: 'REWARDED',
      idempotentReplay: true,
      referrerCoinsGranted: 50,
      refereeCoinsGranted: 20,
    });

    // Tái sử dụng cùng eventId cho referredUserId khác -> 409 REFERRAL_EVENT_ID_CONFLICT
    const conflictRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/internal/referrals/eligible-event')
      .set(USER_SERVICE_HEADERS)
      .send({
        ...eventPayload,
        referredUserId: 5299,
      })
      .expect(409);
    expect(conflictRes.body.errorCode).toBe('REFERRAL_EVENT_ID_CONFLICT');

    // Kiểm tra số dư ví: người mời chỉ nhận đúng +50 Coin, người được mời chỉ nhận đúng +20 Coin
    const referrerWallet = await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet?userId=${referrerId}`)
      .set(userAuthHeaders(referrerId))
      .expect(200);
    expect(referrerWallet.body.coinBalance).toBe(50);

    const refereeWallet = await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet?userId=${refereeId}`)
      .set(userAuthHeaders(refereeId))
      .expect(200);
    expect(refereeWallet.body.coinBalance).toBe(20);
  });

  it('should reject FE-forged eligibility', async () => {
    const referrerId = 5301;
    const refereeId = 5302;

    const meRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/referrals/me?userId=${referrerId}`)
      .set(userAuthHeaders(referrerId))
      .expect(200);
    const referralCode = meRes.body.referralCode as string;

    // 1. FE cố gửi kèm cờ eligible / coinsEarned / forceGrant vào POST /referrals/apply -> 400
    const forgedApply1 = await request(ctx.app.getHttpServer())
      .post('/api/v1/referrals/apply')
      .set(userAuthHeaders(refereeId))
      .send({
        userId: refereeId,
        referralCode,
        eligible: true,
      })
      .expect(400);
    expect(forgedApply1.body.errorCode).toBe(
      'FE_FORGED_REFERRAL_ELIGIBILITY_FORBIDDEN',
    );

    const forgedApply2 = await request(ctx.app.getHttpServer())
      .post('/api/v1/referrals/apply')
      .set(userAuthHeaders(refereeId))
      .send({
        userId: refereeId,
        referralCode,
        forceGrant: true,
        referrerRewardCoin: 500,
      })
      .expect(400);
    expect(forgedApply2.body.errorCode).toBe(
      'FE_FORGED_REFERRAL_ELIGIBILITY_FORBIDDEN',
    );

    // 2. Khi FE gọi POST /referrals/apply hợp lệ, chỉ ghi nhận PENDING_ELIGIBILITY và coinsGrantedNow = 0
    const validApply = await request(ctx.app.getHttpServer())
      .post('/api/v1/referrals/apply')
      .set(userAuthHeaders(refereeId))
      .send({
        userId: refereeId,
        referralCode,
      })
      .expect(200);

    expect(validApply.body).toMatchObject({
      referredUserId: refereeId,
      referrerUserId: referrerId,
      referralCode,
      rewardStage: 'APPLIED',
      status: 'PENDING_ELIGIBILITY',
      coinsGrantedNow: 0,
    });

    const referrerWalletBeforeEvent = await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet?userId=${referrerId}`)
      .set(userAuthHeaders(referrerId))
      .expect(200);
    expect(referrerWalletBeforeEvent.body.coinBalance).toBe(0);

    // 3. FE (USER JWT hoặc ADMIN JWT) hoặc service khác (matching-service) cố gọi thẳng POST /internal/referrals/eligible-event -> bị chặn
    await request(ctx.app.getHttpServer())
      .post('/api/v1/internal/referrals/eligible-event')
      .set(userAuthHeaders(refereeId))
      .send({
        eventId: 'evt-fe-forged-01',
        referredUserId: refereeId,
        stage: 'FIRST_QUALIFIED_ACTION',
      })
      .expect(401);

    await request(ctx.app.getHttpServer())
      .post('/api/v1/internal/referrals/eligible-event')
      .set({ Authorization: bearer(ADMIN_1) })
      .send({
        eventId: 'evt-admin-forged-01',
        referredUserId: refereeId,
        stage: 'FIRST_QUALIFIED_ACTION',
      })
      .expect(401);

    await request(ctx.app.getHttpServer())
      .post('/api/v1/internal/referrals/eligible-event')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        eventId: 'evt-wrong-service-01',
        referredUserId: refereeId,
        stage: 'FIRST_QUALIFIED_ACTION',
      })
      .expect(403);
  });

  it('should not double grant', async () => {
    const referrerId = 5401;
    const refereeId = 5402;
    const policyBlockedRefereeId = 5403;

    const meRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/referrals/me?userId=${referrerId}`)
      .set(userAuthHeaders(referrerId))
      .expect(200);
    const referralCode = meRes.body.referralCode as string;

    await request(ctx.app.getHttpServer())
      .post('/api/v1/referrals/apply')
      .set(userAuthHeaders(refereeId))
      .send({
        userId: refereeId,
        referralCode,
      })
      .expect(200);

    // 1. Bắn đồng thời 3 sự kiện có eventId KHÁC NHAU cho cùng (referredUserId, stage)
    const concurrentEvents = await Promise.all(
      ['evt-conc-1', 'evt-conc-2', 'evt-conc-3'].map((evtId) =>
        request(ctx.app.getHttpServer())
          .post('/api/v1/internal/referrals/eligible-event')
          .set(USER_SERVICE_HEADERS)
          .send({
            eventId: evtId,
            referrerUserId: referrerId,
            referredUserId: refereeId,
            referralCode,
            stage: 'FIRST_QUALIFIED_ACTION',
          }),
      ),
    );

    for (const res of concurrentEvents) {
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('REWARDED');
    }

    const freshGrants = concurrentEvents.filter(
      (r) => r.body.idempotentReplay === false,
    );
    const replayedGrants = concurrentEvents.filter(
      (r) => r.body.idempotentReplay === true,
    );
    expect(freshGrants).toHaveLength(1);
    expect(replayedGrants).toHaveLength(2);

    // 2. Gửi tiếp stage REGISTERED sau khi đã nhận thưởng FIRST_QUALIFIED_ACTION -> không phát thưởng lần 2
    const secondStageRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/internal/referrals/eligible-event')
      .set(USER_SERVICE_HEADERS)
      .send({
        eventId: 'evt-second-stage-registered',
        referrerUserId: referrerId,
        referredUserId: refereeId,
        referralCode,
        stage: 'REGISTERED',
      })
      .expect(200);
    expect(secondStageRes.body.idempotentReplay).toBe(true);

    // Kiểm tra ví: chỉ cộng đúng 1 lần (+50 cho referrer, +20 cho referee)
    const referrerWallet = await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet?userId=${referrerId}`)
      .set(userAuthHeaders(referrerId))
      .expect(200);
    expect(referrerWallet.body.coinBalance).toBe(50);

    const refereeWallet = await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet?userId=${refereeId}`)
      .set(userAuthHeaders(refereeId))
      .expect(200);
    expect(refereeWallet.body.coinBalance).toBe(20);

    // 3. Kiểm tra chế độ POLICY_BLOCKED (chưa chốt mức Coin/policy -> ghi nhận POLICY_BLOCKED, không tự phát thưởng thật)
    process.env.BILLING_REFERRAL_POLICY_BLOCKED = 'true';

    const blockedEventRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/internal/referrals/eligible-event')
      .set(USER_SERVICE_HEADERS)
      .send({
        eventId: 'evt-policy-blocked-5403',
        referrerUserId: referrerId,
        referredUserId: policyBlockedRefereeId,
        referralCode,
        stage: 'FIRST_QUALIFIED_ACTION',
      })
      .expect(200);

    expect(blockedEventRes.body).toMatchObject({
      status: 'POLICY_BLOCKED',
      policyBlocked: true,
      referrerCoinsGranted: 0,
      refereeCoinsGranted: 0,
    });

    // Kiểm tra lịch sử và thống kê GET /referrals/me & GET /referrals/history
    const updatedMeRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/referrals/me?userId=${referrerId}`)
      .set(userAuthHeaders(referrerId))
      .expect(200);

    expect(updatedMeRes.body).toMatchObject({
      userId: referrerId,
      referralCode,
      totalInvitedCount: 2,
      rewardedInvitedCount: 1,
      pendingInvitedCount: 1,
      totalCoinsEarnedFromReferrals: 50,
    });

    const historyRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/referrals/history?userId=${referrerId}&page=1&limit=10`)
      .set(userAuthHeaders(referrerId))
      .expect(200);

    expect(historyRes.body.items.length).toBeGreaterThanOrEqual(2);
    expect(historyRes.body.meta.total).toBeGreaterThanOrEqual(2);
  });

  it('should preserve signup referral attribution on REGISTERED when policy requires FIRST_QUALIFIED_ACTION', async () => {
    const referrerId = 5501;
    const refereeId = 5502;

    const meRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/referrals/me?userId=${referrerId}`)
      .set(userAuthHeaders(referrerId))
      .expect(200);
    const referralCode = meRes.body.referralCode as string;

    // 1. User đăng ký qua ?ref=<code/> -> user-service gửi REGISTERED khi policy đang là FIRST_QUALIFIED_ACTION
    const regEventRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/internal/referrals/eligible-event')
      .set(USER_SERVICE_HEADERS)
      .send({
        eventId: 'evt-user-registered-5502',
        referredUserId: refereeId,
        referralCode,
        stage: 'REGISTERED',
      })
      .expect(200);

    expect(regEventRes.body).toMatchObject({
      status: 'STAGE_NOT_ELIGIBLE_FOR_REWARD',
      referrerUserId: referrerId,
      referredUserId: refereeId,
      referralCode,
      referrerCoinsGranted: 0,
      refereeCoinsGranted: 0,
    });

    // 2. Sau đó user hoàn thành hành động hợp lệ đầu tiên (không cần gửi lại referralCode) -> tự khớp attribution đã lưu và cộng xu
    const qualifiedRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/internal/referrals/eligible-event')
      .set(USER_SERVICE_HEADERS)
      .send({
        eventId: 'evt-qualified-5502',
        referredUserId: refereeId,
        stage: 'FIRST_QUALIFIED_ACTION',
      })
      .expect(200);

    expect(qualifiedRes.body).toMatchObject({
      status: 'REWARDED',
      referrerUserId: referrerId,
      referredUserId: refereeId,
      referrerCoinsGranted: 50,
      refereeCoinsGranted: 20,
    });
  });

  it('should reward immediately on REGISTERED event when policy eligibleStage is REGISTERED', async () => {
    process.env.BILLING_REFERRAL_ELIGIBLE_STAGE = 'REGISTERED';
    process.env.BILLING_REFERRAL_REFERRER_COIN = '5000';
    process.env.BILLING_REFERRAL_REFEREE_COIN = '5000';

    const referrerId = 5601;
    const refereeId = 5602;

    const meRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/referrals/me?userId=${referrerId}`)
      .set(userAuthHeaders(referrerId))
      .expect(200);
    const referralCode = meRes.body.referralCode as string;

    const regEventRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/internal/referrals/eligible-event')
      .set(USER_SERVICE_HEADERS)
      .send({
        eventId: 'evt-user-registered-5602',
        referredUserId: refereeId,
        referralCode,
        stage: 'REGISTERED',
      })
      .expect(200);

    expect(regEventRes.body).toMatchObject({
      status: 'REWARDED',
      referrerUserId: referrerId,
      referredUserId: refereeId,
      referrerCoinsGranted: 5000,
      refereeCoinsGranted: 5000,
    });
  });

  it('should immediately reward both accounts on apply using admin configured coins when user exists in user-service even if inactive', async () => {
    const referrerId = 5701;
    const refereeId = 5702;

    // 1. Admin bật referral và cấu hình số xu (không truyền eligibleStage -> mặc định REGISTERED)
    const settingsRes = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/coin-settings')
      .set({ Authorization: bearer(ADMIN_1) })
      .send({
        expectedVersion: 1,
        referral: {
          enabled: true,
          referrerRewardCoin: 5000,
          refereeRewardCoin: 3000,
        },
        changeReason: 'Bật thưởng mời bạn bè ngay khi đăng nhập',
      })
      .expect(200);
    expect(settingsRes.body.activeSettings.referral).toMatchObject({
      enabled: true,
      eligibleStage: 'REGISTERED',
      referrerRewardCoin: 5000,
      refereeRewardCoin: 3000,
    });

    const meRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/referrals/me?userId=${referrerId}`)
      .set(userAuthHeaders(referrerId))
      .expect(200);
    const referralCode = meRes.body.referralCode as string;

    const httpSpy = jest.spyOn(ctx.http, 'request').mockResolvedValue({
      data: {
        userId: refereeId,
        exists: true,
        isActive: false,
        referredByCode: referralCode,
      },
      telemetry: {
        serviceName: 'user-service',
        attempts: 1,
        durationMs: 3,
        circuitState: 'CLOSED',
      },
    });

    try {
      // 2. Bạn bè đã đăng nhập (JWT hợp lệ, status_id=2 chưa verify OTP) áp mã -> cộng ngay cho cả hai
      const applyRes = await request(ctx.app.getHttpServer())
        .post('/api/v1/referrals/apply')
        .set(userAuthHeaders(refereeId))
        .send({
          userId: refereeId,
          referralCode,
        })
        .expect(200);

      expect(applyRes.body).toMatchObject({
        referredUserId: refereeId,
        referrerUserId: referrerId,
        referralCode,
        rewardStage: 'REGISTERED',
        status: 'REWARDED',
        coinsGrantedNow: 3000,
      });

      // 3. Cả hai ví đều nhận đúng số xu admin cấu hình
      const referrerWallet = await request(ctx.app.getHttpServer())
        .get(`/api/v1/wallet?userId=${referrerId}`)
        .set(userAuthHeaders(referrerId))
        .expect(200);
      expect(referrerWallet.body.coinBalance).toBe(5000);

      const refereeWallet = await request(ctx.app.getHttpServer())
        .get(`/api/v1/wallet?userId=${refereeId}`)
        .set(userAuthHeaders(refereeId))
        .expect(200);
      expect(refereeWallet.body.coinBalance).toBe(3000);

      // 4. Áp lại lần 2 sau khi đã REWARDED -> 409 REFERRAL_ALREADY_APPLIED, không cộng trùng
      const retryRes = await request(ctx.app.getHttpServer())
        .post('/api/v1/referrals/apply')
        .set(userAuthHeaders(refereeId))
        .send({
          userId: refereeId,
          referralCode,
        })
        .expect(409);
      expect(retryRes.body.errorCode).toBe('REFERRAL_ALREADY_APPLIED');
    } finally {
      httpSpy.mockRestore();
    }
  });

  it('should settle pending APPLIED referral when user retries apply or logs in later', async () => {
    const referrerId = 5801;
    const retryRefereeId = 5802;
    const loginRefereeId = 5803;

    await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/coin-settings')
      .set({ Authorization: bearer(ADMIN_1) })
      .send({
        expectedVersion: 1,
        referral: {
          enabled: true,
          eligibleStage: 'REGISTERED',
          referrerRewardCoin: 4000,
          refereeRewardCoin: 2500,
        },
      })
      .expect(200);

    const meRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/referrals/me?userId=${referrerId}`)
      .set(userAuthHeaders(referrerId))
      .expect(200);
    const referralCode = meRes.body.referralCode as string;

    // 1. Lần đầu user-service tạm lỗi -> cả hai bạn đều rơi về PENDING_ELIGIBILITY
    const httpSpy = jest
      .spyOn(ctx.http, 'request')
      .mockRejectedValue(new Error('ECONNREFUSED'));

    try {
      const firstApply1 = await request(ctx.app.getHttpServer())
        .post('/api/v1/referrals/apply')
        .set(userAuthHeaders(retryRefereeId))
        .send({ userId: retryRefereeId, referralCode })
        .expect(200);
      expect(firstApply1.body.status).toBe('PENDING_ELIGIBILITY');

      const firstApply2 = await request(ctx.app.getHttpServer())
        .post('/api/v1/referrals/apply')
        .set(userAuthHeaders(loginRefereeId))
        .send({ userId: loginRefereeId, referralCode })
        .expect(200);
      expect(firstApply2.body.status).toBe('PENDING_ELIGIBILITY');

      // 2. Khi user-service hồi phục -> retryRefereeId bấm áp lại đúng mã sẽ chốt thưởng ngay
      httpSpy.mockResolvedValue({
        data: { userId: retryRefereeId, exists: true, isActive: false },
        telemetry: {
          serviceName: 'user-service',
          attempts: 1,
          durationMs: 2,
          circuitState: 'CLOSED',
        },
      });

      const settledRetry = await request(ctx.app.getHttpServer())
        .post('/api/v1/referrals/apply')
        .set(userAuthHeaders(retryRefereeId))
        .send({ userId: retryRefereeId, referralCode })
        .expect(200);
      expect(settledRetry.body).toMatchObject({
        status: 'REWARDED',
        rewardStage: 'REGISTERED',
        coinsGrantedNow: 2500,
      });

      // 3. loginRefereeId đăng nhập lại -> user-service gửi REGISTERED không kèm referralCode -> khớp bản ghi PENDING và cộng xu cả hai
      const settledLogin = await request(ctx.app.getHttpServer())
        .post('/api/v1/internal/referrals/eligible-event')
        .set(USER_SERVICE_HEADERS)
        .send({
          eventId: `user-registered:${loginRefereeId}`,
          referredUserId: loginRefereeId,
          stage: 'REGISTERED',
        })
        .expect(200);
      expect(settledLogin.body).toMatchObject({
        status: 'REWARDED',
        referrerUserId: referrerId,
        referredUserId: loginRefereeId,
        referrerCoinsGranted: 4000,
        refereeCoinsGranted: 2500,
      });

      const referrerWallet = await request(ctx.app.getHttpServer())
        .get(`/api/v1/wallet?userId=${referrerId}`)
        .set(userAuthHeaders(referrerId))
        .expect(200);
      expect(referrerWallet.body.coinBalance).toBe(8000);
    } finally {
      httpSpy.mockRestore();
    }
  });
});
