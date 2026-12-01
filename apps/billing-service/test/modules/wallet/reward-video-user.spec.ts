import 'reflect-metadata';
import request from 'supertest';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import { WalletService } from '../../../src/modules/wallet/wallet.service';
import {
  ADMIN_1,
  bearer,
  BillingTestApp,
  createBillingTestApp,
  createInMemoryWalletDataSource,
} from '../../billing-test-app';

jest.setTimeout(120000);

function userAuthHeaders(userId: number): Record<string, string> {
  return {
    Authorization: bearer({ id: userId, role: { id: 2 }, sessionId: 1 }),
  };
}

describe('RewardVideoUser (Prompt 24 — M10 Video User Feed, Start, Heartbeat, Claim & Quota Status)', () => {
  let ctx: BillingTestApp;
  const adminHeaders = { Authorization: bearer(ADMIN_1) };

  beforeEach(async () => {
    delete process.env.BILLING_VIDEO_REWARD_ENABLED;
    delete process.env.BILLING_VIDEO_REWARD_REPEAT_ALLOWED;
    delete process.env.BILLING_VIDEO_MAX_HEARTBEAT_STEP_SECONDS;
    const dataSource = createInMemoryWalletDataSource();
    ctx = await createBillingTestApp({
      imports: [WalletModule],
      dataSource,
    });
  });

  afterEach(async () => {
    delete process.env.BILLING_VIDEO_REWARD_ENABLED;
    delete process.env.BILLING_VIDEO_REWARD_REPEAT_ALLOWED;
    delete process.env.BILLING_VIDEO_MAX_HEARTBEAT_STEP_SECONDS;
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  async function createPublishedVideo(
    title = 'Video Quà Tặng 9:16',
    displayOrder = 1,
    durationSeconds = 30,
    rewardCoin?: number,
  ): Promise<string> {
    const res = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/reward-videos')
      .set(adminHeaders)
      .send({
        title,
        description: 'Video thưởng xem nhận Gift Coin',
        videoUrl: 'https://cdn.giftmatch.vn/videos/gift-guide.mp4',
        thumbnailUrl: 'https://cdn.giftmatch.vn/thumbs/gift-guide.jpg',
        durationSeconds,
        ...(rewardCoin !== undefined ? { rewardCoin } : {}),
        aspectRatio: '9:16',
        displayOrder,
        status: 'PUBLISHED',
      })
      .expect(201);
    return res.body.videoId as string;
  }

  async function backdateSessionStart(
    sessionId: string,
    secondsAgo: number,
  ): Promise<void> {
    const past = new Date(Date.now() - secondsAgo * 1000);
    await ctx.dataSource.manager.query(
      `UPDATE reward_video_session SET started_at = $1 WHERE id = $2`,
      [past, sessionId],
    );
  }

  async function completeValidHeartbeats(
    sessionId: string,
    userId: number,
    targetSeconds = 30,
  ): Promise<void> {
    const headers = userAuthHeaders(userId);
    for (let sec = 5; sec <= targetSeconds; sec += 5) {
      await request(ctx.app.getHttpServer())
        .post(`/api/v1/videos/view-sessions/${sessionId}/heartbeat`)
        .set(headers)
        .send({
          userId,
          watchedSecond: sec,
          playing: true,
          visible: true,
        })
        .expect(200);
    }
  }

  it('should grant once/session', async () => {
    const userId = 4101;
    const userHeaders = userAuthHeaders(userId);
    const videoId = await createPublishedVideo(
      'Video Thưởng 1 Lần Mỗi Session',
      1,
      30,
    );

    const feedBefore = await request(ctx.app.getHttpServer())
      .get('/api/v1/videos/feed')
      .set(userHeaders)
      .expect(200);
    expect(feedBefore.body.items[0]).toMatchObject({
      videoId,
      alreadyRewarded: false,
      coinReward: 10,
      minWatchSeconds: 30,
    });

    const startRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/${videoId}/view-sessions`)
      .set(userHeaders)
      .send({ userId })
      .expect(200);

    const sessionId = startRes.body.sessionId as string;
    expect(startRes.body.status).toBe('STARTED');
    expect(startRes.body.rewardSnapshot).toMatchObject({
      videoId,
      coinReward: 10,
      minWatchSeconds: 30,
      maxCoinPerDay: 50,
    });

    await backdateSessionStart(sessionId, 35);
    await completeValidHeartbeats(sessionId, userId, 30);

    const claimRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${sessionId}/claim`)
      .set(userHeaders)
      .send({ userId })
      .expect(200);

    expect(claimRes.body).toMatchObject({
      sessionId,
      userId,
      videoId,
      status: 'COMPLETED',
      isRewarded: true,
      coinsEarned: 10,
      earnedToday: 10,
      dailyLimit: 5,
      remaining: 4,
      balance: 10,
      coinBalance: 10,
    });

    const feedAfter = await request(ctx.app.getHttpServer())
      .get('/api/v1/videos/feed')
      .set(userHeaders)
      .expect(200);
    expect(feedAfter.body.items[0]).toMatchObject({
      videoId,
      alreadyRewarded: true,
    });

    const duplicateClaimRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${sessionId}/claim`)
      .set(userHeaders)
      .send({ userId })
      .expect(409);

    expect(duplicateClaimRes.body.errorCode).toBe(
      'VIDEO_SESSION_ALREADY_REWARDED',
    );

    const statusRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet/video-rewards/status?userId=${userId}`)
      .set(userHeaders)
      .expect(200);

    expect(statusRes.body).toMatchObject({
      userId,
      earnedToday: 10,
      dailyLimit: 5,
      remaining: 4,
      balance: 10,
      rewardedSessionsToday: 1,
    });
  });

  it('should enforce lifetime once-per-user-video reward even across days and allow distinct videos with per-video rewardCoin', async () => {
    const userId = 4102;
    const userHeaders = userAuthHeaders(userId);
    const video1Id = await createPublishedVideo(
      'Video Trọn Đời 1 Lần #1',
      1,
      10,
    );
    const video2Id = await createPublishedVideo(
      'Video Số Xu Riêng #2',
      2,
      15,
      18,
    );

    await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/video-reward-settings')
      .set(adminHeaders)
      .send({
        enabled: true,
        coinPerView: 10,
        minWatchSeconds: 10,
        maxCoinPerDay: 50,
        repeatRewardAllowed: true,
      })
      .expect(200);

    // Session 1 trên video1 (10s -> xem đủ 100% 10s)
    const start1 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/${video1Id}/view-sessions`)
      .set(userHeaders)
      .send({ userId })
      .expect(200);
    const session1Id = start1.body.sessionId as string;
    await backdateSessionStart(session1Id, 15);
    await completeValidHeartbeats(session1Id, userId, 10);

    const claim1 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${session1Id}/claim`)
      .set(userHeaders)
      .send({ userId })
      .expect(200);
    expect(claim1.body).toMatchObject({
      coinsEarned: 10,
      earnedToday: 10,
      remaining: 4,
      balance: 10,
    });

    // Xem lại cùng video1 ngay trong CÙNG NGÀY -> bị chặn 409 VIDEO_REPEAT_REWARD_NOT_ALLOWED (1 lần / tài khoản / ngày)
    const startSameDayDup = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/${video1Id}/view-sessions`)
      .set(userHeaders)
      .send({ userId })
      .expect(200);
    const sameDayDupSessionId = startSameDayDup.body.sessionId as string;
    await backdateSessionStart(sameDayDupSessionId, 15);
    await completeValidHeartbeats(sameDayDupSessionId, userId, 10);

    const sameDayDupClaim = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${sameDayDupSessionId}/claim`)
      .set(userHeaders)
      .send({ userId })
      .expect(409);
    expect(sameDayDupClaim.body.errorCode).toBe(
      'VIDEO_REPEAT_REWARD_NOT_ALLOWED',
    );

    // Giả lập phiên 1 đã diễn ra từ ngày hôm qua (`watch_date = 2026-01-01`) -> sang ngày mới xem lại video1 được mở khóa và cộng xu bình thường!
    await ctx.dataSource.manager.query(
      `UPDATE reward_video_session SET watch_date = $1 WHERE id = $2`,
      ['2026-01-01', session1Id],
    );

    const feedNewDay = await request(ctx.app.getHttpServer())
      .get('/api/v1/videos/feed')
      .set(userHeaders)
      .expect(200);
    const feedItem1 = (
      feedNewDay.body.items as Array<{
        videoId: string;
        alreadyRewarded: boolean;
      }>
    ).find((v) => v.videoId === video1Id);
    expect(feedItem1?.alreadyRewarded).toBe(false);

    const start2 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/${video1Id}/view-sessions`)
      .set(userHeaders)
      .send({ userId })
      .expect(200);
    const session2Id = start2.body.sessionId as string;
    expect(session2Id).not.toBe(session1Id);
    await backdateSessionStart(session2Id, 15);
    await completeValidHeartbeats(session2Id, userId, 10);

    const claim2 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${session2Id}/claim`)
      .set(userHeaders)
      .send({ userId })
      .expect(200);
    expect(claim2.body).toMatchObject({
      coinsEarned: 10,
      earnedToday: 10,
      remaining: 4,
      balance: 20,
    });

    // Xem sang video2 khác (có rewardCoin riêng = 18, durationSeconds = 15) -> xem đủ 15s nhận đúng 18 xu!
    const start3 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/${video2Id}/view-sessions`)
      .set(userHeaders)
      .send({ userId })
      .expect(200);
    const session3Id = start3.body.sessionId as string;
    await backdateSessionStart(session3Id, 20);
    await completeValidHeartbeats(session3Id, userId, 15);

    const claim3 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${session3Id}/claim`)
      .set(userHeaders)
      .send({ userId })
      .expect(200);
    expect(claim3.body).toMatchObject({
      coinsEarned: 18,
      earnedToday: 28,
      remaining: 3,
      balance: 38,
    });
  });

  it('should reject synthetic leaps', async () => {
    const userId = 4103;
    const userHeaders = userAuthHeaders(userId);
    const videoId = await createPublishedVideo('Video Chống Tua Nhanh');

    // 1. Client cố gửi trường ghi đè cấu hình thưởng khi start
    const spoofStart = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/${videoId}/view-sessions`)
      .set(userHeaders)
      .send({ userId, coinReward: 999 })
      .expect(400);
    expect(spoofStart.body.errorCode).toBe(
      'CLIENT_VIDEO_REWARD_OVERRIDE_FORBIDDEN',
    );

    const startRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/${videoId}/view-sessions`)
      .set(userHeaders)
      .send({ userId })
      .expect(200);
    const sessionId = startRes.body.sessionId as string;

    // 2. Gửi bước nhảy lớn 5s ngay lập tức khi serverElapsedSeconds = 0
    const instantLeapRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${sessionId}/heartbeat`)
      .set(userHeaders)
      .send({
        userId,
        watchedSecond: 5,
        playing: true,
        visible: true,
      })
      .expect(422);
    expect(instantLeapRes.body.errorCode).toBe('SYNTHETIC_WATCH_PROGRESS_LEAP');

    // Lùi started_at về 25s trước để kiểm tra bước nhảy lớn trong 1 heartbeat (0 -> 15)
    await backdateSessionStart(sessionId, 25);

    const stepLeapRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${sessionId}/heartbeat`)
      .set(userHeaders)
      .send({
        userId,
        watchedSecond: 15,
        playing: true,
        visible: true,
      })
      .expect(422);
    expect(stepLeapRes.body.errorCode).toBe('SYNTHETIC_WATCH_PROGRESS_LEAP');

    // Gửi heartbeat hợp lệ ở giây thứ 5
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${sessionId}/heartbeat`)
      .set(userHeaders)
      .send({
        userId,
        watchedSecond: 5,
        playing: true,
        visible: true,
      })
      .expect(200);

    // 3. Gửi watchedSecond lùi (3 < 5) -> 422 VIDEO_HEARTBEAT_NON_MONOTONIC
    const nonMonotonicRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${sessionId}/heartbeat`)
      .set(userHeaders)
      .send({
        userId,
        watchedSecond: 3,
        playing: true,
        visible: true,
      })
      .expect(422);
    expect(nonMonotonicRes.body.errorCode).toBe(
      'VIDEO_HEARTBEAT_NON_MONOTONIC',
    );

    // 4. Tăng watchedSecond khi đang pause (playing=false) hoặc ẩn tab (visible=false)
    const pausedHeartbeatRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${sessionId}/heartbeat`)
      .set(userHeaders)
      .send({
        userId,
        watchedSecond: 10,
        playing: false,
        visible: true,
      })
      .expect(422);
    expect(pausedHeartbeatRes.body.errorCode).toBe(
      'VIDEO_HEARTBEAT_NOT_PLAYING_OR_HIDDEN',
    );

    const hiddenTabHeartbeatRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${sessionId}/heartbeat`)
      .set(userHeaders)
      .send({
        userId,
        watchedSecond: 10,
        playing: true,
        visible: false,
      })
      .expect(422);
    expect(hiddenTabHeartbeatRes.body.errorCode).toBe(
      'VIDEO_HEARTBEAT_NOT_PLAYING_OR_HIDDEN',
    );

    // 5. Claim sớm khi mới xem 5s (< durationSeconds = 30s) -> 422 VIDEO_WATCH_DURATION_TOO_SHORT
    const earlyClaimRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${sessionId}/claim`)
      .set(userHeaders)
      .send({ userId })
      .expect(422);
    expect(earlyClaimRes.body.errorCode).toBe('VIDEO_WATCH_DURATION_TOO_SHORT');
  });

  it('should enforce daily cap concurrently', async () => {
    const userId = 4104;
    const userHeaders = userAuthHeaders(userId);
    const distinctVideoIds: string[] = [];
    for (let i = 1; i <= 4; i += 1) {
      distinctVideoIds.push(
        await createPublishedVideo(`Video Test Hạn Mức Ngày #${i}`, i, 10),
      );
    }

    // Cấu hình tối đa 2 lượt nhận xu miễn phí/ngày (chỉ tối đa 2 phiên được nhận thưởng)
    await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/video-reward-settings')
      .set(adminHeaders)
      .send({
        enabled: true,
        coinPerView: 10,
        minWatchSeconds: 10,
        maxViewsPerDay: 2,
        repeatRewardAllowed: false,
      })
      .expect(200);

    const sessionIds: string[] = [];
    for (const vid of distinctVideoIds) {
      const startRes = await request(ctx.app.getHttpServer())
        .post(`/api/v1/videos/${vid}/view-sessions`)
        .set(userHeaders)
        .send({ userId })
        .expect(200);
      const sId = startRes.body.sessionId as string;
      await backdateSessionStart(sId, 15);
      await completeValidHeartbeats(sId, userId, 10);
      sessionIds.push(sId);
    }

    // Bắn đồng thời 4 yêu cầu claim
    const claimResponses = await Promise.all(
      sessionIds.map((sId) =>
        request(ctx.app.getHttpServer())
          .post(`/api/v1/videos/view-sessions/${sId}/claim`)
          .set(userHeaders)
          .send({ userId }),
      ),
    );

    const successResponses = claimResponses.filter((r) => r.status === 200);
    const quotaExceededResponses = claimResponses.filter(
      (r) => r.status === 403,
    );

    expect(successResponses).toHaveLength(2);
    expect(quotaExceededResponses).toHaveLength(2);
    for (const failed of quotaExceededResponses) {
      expect(failed.body.errorCode).toBe('DAILY_VIDEO_REWARD_QUOTA_EXCEEDED');
    }

    const statusRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet/video-rewards/status?userId=${userId}`)
      .set(userHeaders)
      .expect(200);

    expect(statusRes.body).toMatchObject({
      userId,
      earnedToday: 20,
      dailyLimit: 2,
      remaining: 0,
      balance: 20,
      rewardedSessionsToday: 2,
      dailyCapReached: true,
    });
  });

  it('should paginate PUBLISHED videos in feed and reject non-PUBLISHED videos or foreign session access', async () => {
    const v1 = await createPublishedVideo('Video Feed #1', 1, 20);
    const v2 = await createPublishedVideo('Video Feed #2', 2, 25);

    const pausedRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/reward-videos')
      .set(adminHeaders)
      .send({
        title: 'Video Đang Tạm Dừng',
        videoUrl: 'https://cdn.giftmatch.vn/videos/paused.mp4',
        thumbnailUrl: 'https://cdn.giftmatch.vn/thumbs/paused.jpg',
        durationSeconds: 20,
        aspectRatio: '9:16',
        displayOrder: 3,
        status: 'PAUSED',
      })
      .expect(201);
    const pausedVideoId = pausedRes.body.videoId as string;

    const feedPage1 = await request(ctx.app.getHttpServer())
      .get('/api/v1/videos/feed?limit=1')
      .expect(200);

    expect(feedPage1.body.items).toHaveLength(1);
    expect(feedPage1.body.items[0].videoId).toBe(v1);
    expect(feedPage1.body.hasMore).toBe(true);
    expect(typeof feedPage1.body.nextCursor).toBe('string');

    const feedPage2 = await request(ctx.app.getHttpServer())
      .get(
        `/api/v1/videos/feed?limit=1&cursor=${encodeURIComponent(feedPage1.body.nextCursor as string)}`,
      )
      .expect(200);

    expect(feedPage2.body.items).toHaveLength(1);
    expect(feedPage2.body.items[0].videoId).toBe(v2);
    expect(feedPage2.body.hasMore).toBe(false);
    expect(feedPage2.body.nextCursor).toBeNull();

    // Không cho phép khởi tạo view-session cho video PAUSED
    const startPaused = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/${pausedVideoId}/view-sessions`)
      .set(userAuthHeaders(4105))
      .send({ userId: 4105 })
      .expect(422);
    expect(startPaused.body.errorCode).toBe('VIDEO_NOT_AVAILABLE_FOR_REWARD');

    // Kiểm tra chống truy cập chéo (IDOR) sang session của user khác
    const ownerSession = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/${v1}/view-sessions`)
      .set(userAuthHeaders(4105))
      .send({ userId: 4105 })
      .expect(200);

    const attackerHeartbeat = await request(ctx.app.getHttpServer())
      .post(
        `/api/v1/videos/view-sessions/${ownerSession.body.sessionId as string}/heartbeat`,
      )
      .set(userAuthHeaders(4106))
      .send({
        userId: 4106,
        watchedSecond: 5,
        playing: true,
        visible: true,
      })
      .expect(403);
    expect(attackerHeartbeat.body.errorCode).toBe(
      'FORBIDDEN_VIDEO_SESSION_OWNER',
    );
  });

  it('should enforce maxViewsPerDay free daily reward limit, forbid paying coins to watch videos, and keep feed watchable without rewards', async () => {
    const userId = 4199;
    const userHeaders = userAuthHeaders(userId);
    const v1 = await createPublishedVideo('Video Miễn Phí #1', 1, 10);
    const v2 = await createPublishedVideo('Video Miễn Phí #2', 2, 10);

    // Cấu hình tối đa 1 lượt nhận xu miễn phí / ngày (dù trần xu maxCoinPerDay = 100 vẫn còn dư)
    await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/video-reward-settings')
      .set(adminHeaders)
      .send({
        enabled: true,
        coinPerView: 10,
        minWatchSeconds: 10,
        maxCoinPerDay: 100,
        maxViewsPerDay: 1,
        repeatRewardAllowed: false,
      })
      .expect(200);

    // Xem và nhận xu thành công ở lượt miễn phí thứ 1
    const s1 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/${v1}/view-sessions`)
      .set(userHeaders)
      .send({ userId })
      .expect(200);
    await backdateSessionStart(s1.body.sessionId as string, 15);
    await completeValidHeartbeats(s1.body.sessionId as string, userId, 10);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${s1.body.sessionId as string}/claim`)
      .set(userHeaders)
      .send({ userId })
      .expect(200);

    const statusAfter1 = await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet/video-rewards/status?userId=${userId}`)
      .set(userHeaders)
      .expect(200);
    expect(statusAfter1.body).toMatchObject({
      maxViewsPerDay: 1,
      rewardedSessionsToday: 1,
      remainingFreeViewsToday: 0,
      dailyCapReached: true,
    });

    // Sang video 2: đã hết lượt nhận xu miễn phí hôm nay -> claim bị từ chối 403, nhưng feed vẫn trả đầy đủ video để xem miễn phí
    const s2 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/${v2}/view-sessions`)
      .set(userHeaders)
      .send({ userId })
      .expect(200);
    await backdateSessionStart(s2.body.sessionId as string, 15);
    await completeValidHeartbeats(s2.body.sessionId as string, userId, 10);
    const overLimitClaim = await request(ctx.app.getHttpServer())
      .post(`/api/v1/videos/view-sessions/${s2.body.sessionId as string}/claim`)
      .set(userHeaders)
      .send({ userId })
      .expect(403);
    expect(overLimitClaim.body.errorCode).toBe(
      'DAILY_VIDEO_REWARD_QUOTA_EXCEEDED',
    );

    // Kể cả khi tắt chương trình cộng xu (enabled=false), feed vẫn hiển thị video để xem miễn phí (0 xu)
    await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/video-reward-settings')
      .set(adminHeaders)
      .send({
        expectedVersion: 2,
        enabled: false,
        coinPerView: 10,
        minWatchSeconds: 10,
        maxCoinPerDay: 100,
        maxViewsPerDay: 1,
        repeatRewardAllowed: false,
      })
      .expect(200);

    const freeFeedRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/videos/feed')
      .set(userHeaders)
      .expect(200);
    expect(freeFeedRes.body.enabled).toBe(false);
    expect(freeFeedRes.body.items).toHaveLength(2);

    // Nghiêm cấm trừ Gift Coin để xem video hoặc mua thêm lượt xem
    const walletSvc = ctx.app.get(WalletService);
    await expect(
      walletSvc.deductCoins({
        userId,
        amount: 5,
        reasonCode: 'VIDEO_WATCH_UNLOCK',
        refId: v2,
        idempotencyKey: 'forbid-paid-video-1',
      }),
    ).rejects.toMatchObject({
      response: {
        errorCode: 'PAID_VIDEO_WATCH_FORBIDDEN',
      },
    });
  });
});
