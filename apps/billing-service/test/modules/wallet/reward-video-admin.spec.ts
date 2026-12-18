import 'reflect-metadata';
import request from 'supertest';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import {
  ADMIN_1,
  bearer,
  BillingTestApp,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  USER_7,
} from '../../billing-test-app';

describe('Reward Video Model, Admin CRUD & Video Reward Settings (P23)', () => {
  let ctx: BillingTestApp;

  beforeEach(async () => {
    delete process.env.BILLING_REWARD_VIDEO_ALLOWED_HOSTS;
    delete process.env.BILLING_VIDEO_REWARD_POLICY_APPROVED;
    const dataSource = createInMemoryWalletDataSource();
    ctx = await createBillingTestApp({
      imports: [WalletModule],
      dataSource,
    });
  });

  afterEach(async () => {
    delete process.env.BILLING_REWARD_VIDEO_ALLOWED_HOSTS;
    delete process.env.BILLING_VIDEO_REWARD_POLICY_APPROVED;
    await ctx?.app.close();
  });

  it('should deny user admin write', async () => {
    const userAuth = bearer(USER_7);
    const validCreatePayload = {
      title: 'Video quà tặng sinh nhật',
      videoUrl: 'https://cdn.giftmatch.vn/videos/birthday-01.mp4',
      thumbnailUrl: 'https://cdn.giftmatch.vn/thumbnails/birthday-01.jpg',
      durationSeconds: 30,
      aspectRatio: '9:16',
    };

    const unauthPost = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/reward-videos')
      .send(validCreatePayload);
    expect(unauthPost.status).toBe(401);

    const userGetList = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/reward-videos')
      .set('Authorization', userAuth);
    expect(userGetList.status).toBe(403);
    expect(userGetList.body.errorCode).toBe('FORBIDDEN_ROLE');

    const userPost = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/reward-videos')
      .set('Authorization', userAuth)
      .send(validCreatePayload);
    expect(userPost.status).toBe(403);
    expect(userPost.body.errorCode).toBe('FORBIDDEN_ROLE');

    const userPatch = await request(ctx.app.getHttpServer())
      .patch('/api/v1/admin/reward-videos/8b79f8ea-4b4e-4b32-89a3-6fb6f710b111')
      .set('Authorization', userAuth)
      .send({ status: 'PAUSED' });
    expect(userPatch.status).toBe(403);
    expect(userPatch.body.errorCode).toBe('FORBIDDEN_ROLE');

    const userGetSettings = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/video-reward-settings')
      .set('Authorization', userAuth);
    expect(userGetSettings.status).toBe(403);
    expect(userGetSettings.body.errorCode).toBe('FORBIDDEN_ROLE');

    const userPutSettings = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/video-reward-settings')
      .set('Authorization', userAuth)
      .send({
        enabled: true,
        coinPerView: 15,
        minWatchSeconds: 15,
        maxCoinPerDay: 60,
        repeatRewardAllowed: false,
      });
    expect(userPutSettings.status).toBe(403);
    expect(userPutSettings.body.errorCode).toBe('FORBIDDEN_ROLE');
  });

  it('should reject unsafe media URL', async () => {
    const adminAuth = bearer(ADMIN_1);
    const unsafeVideoUrls = [
      'http://cdn.giftmatch.vn/videos/insecure-http.mp4',
      'https://127.0.0.1/videos/local.mp4',
      'https://169.254.169.254/latest/meta-data',
      'https://localhost/videos/test.mp4',
      'https://internal.service.local/videos/test.mp4',
      'https://admin:secret@cdn.giftmatch.vn/videos/cred.mp4',
      'https://evil-domain.example.com/videos/phishing.mp4',
      'https://cdn.giftmatch.vn/',
    ];

    for (const badUrl of unsafeVideoUrls) {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/v1/admin/reward-videos')
        .set('Authorization', adminAuth)
        .send({
          title: 'Video kiểm thử URL',
          videoUrl: badUrl,
          thumbnailUrl: 'https://cdn.giftmatch.vn/thumbnails/valid.jpg',
          durationSeconds: 25,
          aspectRatio: '9:16',
        });

      expect(res.status).toBe(400);
      expect(res.body.errorCode).toBe('UNSAFE_MEDIA_URL');
    }

    const unsafeThumbnailRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/reward-videos')
      .set('Authorization', adminAuth)
      .send({
        title: 'Video kiểm thử Thumbnail URL',
        videoUrl: 'https://cdn.giftmatch.vn/videos/valid.mp4',
        thumbnailUrl: 'http://media.giftmatch.vn/thumbnails/non-https.jpg',
        durationSeconds: 25,
        aspectRatio: '9:16',
      });
    expect(unsafeThumbnailRes.status).toBe(400);
    expect(unsafeThumbnailRes.body.errorCode).toBe('UNSAFE_MEDIA_URL');
  });

  it('should version settings', async () => {
    const adminAuth = bearer(ADMIN_1);

    const initialRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/video-reward-settings')
      .set('Authorization', adminAuth);
    expect(initialRes.status).toBe(200);
    expect(initialRes.body.activeSettings).toMatchObject({
      version: 1,
      status: 'ACTIVE',
      enabled: false,
      coinPerView: 10,
      minWatchSeconds: 15,
      maxCoinPerDay: 50,
      repeatRewardAllowed: false,
    });
    expect(initialRes.body.history).toHaveLength(1);

    const putV2 = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/video-reward-settings')
      .set('Authorization', adminAuth)
      .send({
        expectedVersion: 1,
        enabled: true,
        coinPerView: 15,
        minWatchSeconds: 20,
        maxCoinPerDay: 75,
        repeatRewardAllowed: true,
        changeReason: 'Mở chiến dịch xem video nhận thưởng tháng 4',
      });
    expect(putV2.status).toBe(200);
    expect(putV2.body.activeSettings).toMatchObject({
      version: 2,
      status: 'ACTIVE',
      enabled: true,
      coinPerView: 15,
      minWatchSeconds: 20,
      maxCoinPerDay: 75,
      repeatRewardAllowed: true,
      updatedByAdminId: 1,
      changeReason: 'Mở chiến dịch xem video nhận thưởng tháng 4',
    });
    expect(putV2.body.history).toHaveLength(2);
    expect(putV2.body.history[0]).toMatchObject({
      version: 2,
      status: 'ACTIVE',
    });
    expect(putV2.body.history[1]).toMatchObject({
      version: 1,
      status: 'ARCHIVED',
    });

    const stalePut = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/video-reward-settings')
      .set('Authorization', adminAuth)
      .send({
        expectedVersion: 1,
        enabled: false,
        coinPerView: 10,
        minWatchSeconds: 15,
        maxCoinPerDay: 50,
        repeatRewardAllowed: false,
      });
    expect(stalePut.status).toBe(409);
    expect(stalePut.body.errorCode).toBe(
      'VIDEO_REWARD_SETTINGS_VERSION_CONFLICT',
    );

    const invalidCapRes = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/video-reward-settings')
      .set('Authorization', adminAuth)
      .send({
        expectedVersion: 2,
        enabled: true,
        maxViewsPerDay: 0,
        repeatRewardAllowed: false,
      });
    expect(invalidCapRes.status).toBe(422);
    expect(invalidCapRes.body.errorCode).toBe('INVALID_VIDEO_REWARD_SETTINGS');

    // Chỉ cần cấu hình số lượt nhận xu miễn phí / ngày (không còn xu mặc định, giây tối thiểu, trần xu)
    const viewsOnlyRes = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/video-reward-settings')
      .set('Authorization', adminAuth)
      .send({
        expectedVersion: 2,
        enabled: true,
        maxViewsPerDay: 7,
        repeatRewardAllowed: false,
        changeReason: 'Tăng lượt nhận xu miễn phí mỗi ngày',
      });
    expect(viewsOnlyRes.status).toBe(200);
    expect(viewsOnlyRes.body.activeSettings.version).toBe(3);
    expect(viewsOnlyRes.body.activeSettings.maxViewsPerDay).toBe(7);
  });

  it('should create, filter, paginate and update reward videos with 9:16 aspect ratio and optimistic version locking', async () => {
    const adminAuth = bearer(ADMIN_1);

    const badAspectRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/reward-videos')
      .set('Authorization', adminAuth)
      .send({
        title: 'Video ngang không hợp lệ',
        videoUrl: 'https://cdn.giftmatch.vn/videos/landscape.mp4',
        thumbnailUrl: 'https://cdn.giftmatch.vn/thumbnails/landscape.jpg',
        durationSeconds: 30,
        aspectRatio: '16:9',
      });
    expect(badAspectRes.status).toBe(422);
    expect(badAspectRes.body.errorCode).toBe('INVALID_VIDEO_ASPECT_RATIO');

    const createdRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/reward-videos')
      .set('Authorization', adminAuth)
      .send({
        title: 'Gợi ý quà tặng công nghệ 9:16',
        description: 'Top 5 món quà công nghệ đáng mua',
        videoUrl: 'https://cdn.giftmatch.vn/videos/tech-gifts-01.mp4',
        thumbnailUrl: 'https://cdn.giftmatch.vn/thumbnails/tech-gifts-01.jpg',
        durationSeconds: 35,
        aspectRatio: '9:16',
        displayOrder: 1,
        status: 'PUBLISHED',
      });
    expect(createdRes.status).toBe(201);
    expect(createdRes.body).toMatchObject({
      title: 'Gợi ý quà tặng công nghệ 9:16',
      aspectRatio: '9:16',
      durationSeconds: 35,
      status: 'PUBLISHED',
      version: 1,
      createdByAdminId: 1,
    });
    expect(createdRes.body.publishedAt).toBeTruthy();

    const videoId = String(createdRes.body.videoId);

    const listRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/reward-videos?status=PUBLISHED&search=công%20nghệ')
      .set('Authorization', adminAuth);
    expect(listRes.status).toBe(200);
    expect(listRes.body.items).toHaveLength(1);
    expect(listRes.body.items[0].videoId).toBe(videoId);
    expect(listRes.body.meta).toMatchObject({
      page: 1,
      total: 1,
      totalPages: 1,
    });

    const conflictPatch = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/admin/reward-videos/${videoId}`)
      .set('Authorization', adminAuth)
      .send({
        expectedVersion: 99,
        title: 'Cập nhật sai version',
      });
    expect(conflictPatch.status).toBe(409);
    expect(conflictPatch.body.errorCode).toBe('REWARD_VIDEO_VERSION_CONFLICT');
  });

  it('should preserve existing reward_video_session reward_snapshot when admin pauses or unpublishes a reward video', async () => {
    const adminAuth = bearer(ADMIN_1);

    const createdRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/reward-videos')
      .set('Authorization', adminAuth)
      .send({
        title: 'Video đang chạy chiến dịch',
        videoUrl: 'https://cdn.giftmatch.vn/videos/campaign-active.mp4',
        thumbnailUrl: 'https://cdn.giftmatch.vn/thumbnails/campaign-active.jpg',
        durationSeconds: 20,
        status: 'PUBLISHED',
      });
    expect(createdRes.status).toBe(201);
    const videoId = String(createdRes.body.videoId);

    const sessionId = '8b79f8ea-4b4e-4b32-89a3-6fb6f710b999';
    const originalSnapshot = {
      coinPerView: 15,
      minWatchSeconds: 15,
      maxCoinPerDay: 60,
      videoVersion: 1,
      settingsVersion: 2,
    };
    await ctx.dataSource.manager.query(
      `INSERT INTO reward_video_session (
         id, user_id, video_id, watch_date, settings_version, video_version, reward_snapshot, started_at, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        sessionId,
        USER_7.id,
        videoId,
        '2026-04-20',
        2,
        1,
        JSON.stringify(originalSnapshot),
        new Date('2026-04-20T09:00:00.000Z'),
        'STARTED',
      ],
    );

    const pauseRes = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/admin/reward-videos/${videoId}`)
      .set('Authorization', adminAuth)
      .send({
        expectedVersion: 1,
        status: 'PAUSED',
        changeReason: 'Tạm dừng phân phối lượt xem mới',
      });
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body).toMatchObject({
      videoId,
      status: 'PAUSED',
      version: 2,
      activeSessionsPreserved: true,
      preservedSessionCount: 1,
    });
    expect(pauseRes.body.pausedAt).toBeTruthy();

    const unpublishRes = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/admin/reward-videos/${videoId}`)
      .set('Authorization', adminAuth)
      .send({
        expectedVersion: 2,
        status: 'UNPUBLISHED',
        changeReason: 'Ngừng xuất bản video',
      });
    expect(unpublishRes.status).toBe(200);
    expect(unpublishRes.body).toMatchObject({
      videoId,
      status: 'UNPUBLISHED',
      version: 3,
      activeSessionsPreserved: true,
      preservedSessionCount: 1,
    });
    expect(unpublishRes.body.unpublishedAt).toBeTruthy();

    const sessionRows: Array<{
      id: string;
      settings_version: number;
      video_version: number;
      reward_snapshot: Record<string, unknown>;
    }> = await ctx.dataSource.manager.query(
      `SELECT id, settings_version, video_version, reward_snapshot
         FROM reward_video_session
        WHERE id = $1`,
      [sessionId],
    );
    expect(sessionRows).toHaveLength(1);
    expect(sessionRows[0].settings_version).toBe(2);
    expect(sessionRows[0].video_version).toBe(1);
    expect(sessionRows[0].reward_snapshot).toEqual(originalSnapshot);
  });

  it('should allow admin to enable and disable video rewards directly in production without policy env approval', async () => {
    const prodCtx = await createBillingTestApp({
      imports: [WalletModule],
      dataSource: createInMemoryWalletDataSource(),
      env: { NODE_ENV: 'production' },
    });

    try {
      const adminAuth = bearer(ADMIN_1);
      const enabledRes = await request(prodCtx.app.getHttpServer())
        .put('/api/v1/admin/video-reward-settings')
        .set('Authorization', adminAuth)
        .send({
          expectedVersion: 1,
          enabled: true,
          coinPerView: 10,
          minWatchSeconds: 15,
          maxCoinPerDay: 50,
          repeatRewardAllowed: false,
        })
        .expect(200);
      expect(enabledRes.body.activeSettings).toMatchObject({
        enabled: true,
        version: 2,
      });

      const disabledRes = await request(prodCtx.app.getHttpServer())
        .put('/api/v1/admin/video-reward-settings')
        .set('Authorization', adminAuth)
        .send({
          expectedVersion: 2,
          enabled: false,
          coinPerView: 10,
          minWatchSeconds: 15,
          maxCoinPerDay: 50,
          repeatRewardAllowed: false,
        })
        .expect(200);
      expect(disabledRes.body.activeSettings).toMatchObject({
        enabled: false,
        version: 3,
      });
    } finally {
      await prodCtx.app.close();
    }
  });
});
