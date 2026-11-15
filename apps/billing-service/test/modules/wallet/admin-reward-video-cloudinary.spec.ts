import { createHash } from 'node:crypto';
import request from 'supertest';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import {
  CloudinaryHttpRequest,
  CloudinaryHttpResponse,
  FetchCloudinaryHttpTransport,
} from '../../../src/modules/wallet/cloudinary/cloudinary-http.transport';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import {
  ADMIN_1,
  BillingTestApp,
  USER_7,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
} from '../../billing-test-app';

interface UploadVideoResponseBody {
  videoUrl: string;
  thumbnailUrl: string;
  cloudinaryPublicId: string;
  durationSeconds: number;
  aspectRatio: string;
  bytes: number;
  format: string;
}

interface RewardVideoItemBody {
  videoId: string;
  title: string;
  videoUrl: string;
  thumbnailUrl: string;
  durationSeconds: number;
  rewardCoin: number | null;
  cloudinaryPublicId: string | null;
  status: string;
  version: number;
}

interface DeleteRewardVideoBody {
  videoId: string;
  deletionMode: 'HARD_DELETED' | 'SOFT_DELETED';
  sessionCount: number;
  cloudinaryDestroyed: boolean;
  deletedAt: string | null;
}

describe('Admin Reward Video Cloudinary Upload, Per-Video Coin & Hard/Soft Delete', () => {
  let ctx: BillingTestApp | undefined;

  async function setupApp(
    extraEnv: Record<string, string> = {},
  ): Promise<BillingTestApp> {
    if (ctx) {
      await ctx.app.close();
    }
    const dataSource = createInMemoryWalletDataSource();
    ctx = await createBillingTestApp({
      imports: [BillingAuthModule, WalletModule],
      dataSource,
      env: extraEnv,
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

  it('should fail closed with 503 CLOUDINARY_NOT_CONFIGURED when Cloudinary env vars are missing and reject invalid files', async () => {
    const appCtx = await setupApp({
      CLOUDINARY_MAX_VIDEO_BYTES: String(1024 * 1024), // 1 MB
    });
    const server = appCtx.app.getHttpServer();

    // Missing file -> 400 REWARD_VIDEO_FILE_REQUIRED
    const missingFile = await request(server)
      .post('/api/v1/admin/reward-videos/upload')
      .set('Authorization', bearer(ADMIN_1))
      .expect(400);
    expect(missingFile.body.errorCode).toBe('REWARD_VIDEO_FILE_REQUIRED');

    // Invalid MIME -> 400 INVALID_REWARD_VIDEO_MIME_TYPE
    const badMime = await request(server)
      .post('/api/v1/admin/reward-videos/upload')
      .set('Authorization', bearer(ADMIN_1))
      .attach('file', Buffer.from('not-a-video'), {
        filename: 'malicious.txt',
        contentType: 'text/plain',
      })
      .expect(400);
    expect(badMime.body.errorCode).toBe('INVALID_REWARD_VIDEO_MIME_TYPE');

    // Oversized video (> 1 MB) -> 400 REWARD_VIDEO_FILE_TOO_LARGE
    const oversizedBuffer = Buffer.alloc(1024 * 1024 + 2048, 1);
    const tooLarge = await request(server)
      .post('/api/v1/admin/reward-videos/upload')
      .set('Authorization', bearer(ADMIN_1))
      .attach('file', oversizedBuffer, {
        filename: 'oversized.mp4',
        contentType: 'video/mp4',
      })
      .expect(400);
    expect(tooLarge.body.errorCode).toBe('REWARD_VIDEO_FILE_TOO_LARGE');

    // Valid MP4 but Cloudinary credentials unset -> 503 CLOUDINARY_NOT_CONFIGURED
    const unconfigured = await request(server)
      .post('/api/v1/admin/reward-videos/upload')
      .set('Authorization', bearer(ADMIN_1))
      .attach('file', Buffer.from('fake-mp4-binary-bytes'), {
        filename: 'promo.mp4',
        contentType: 'video/mp4',
      })
      .expect(503);
    expect(unconfigured.body.errorCode).toBe('CLOUDINARY_NOT_CONFIGURED');
  });

  it('should upload MP4 to Cloudinary with SHA-1 signature, create video with custom rewardCoin, hard-delete unused video and soft-delete watched video', async () => {
    const testCloudSecret = 'cloudinary-test-only-api-secret';
    const appCtx = await setupApp({
      CLOUDINARY_CLOUD_NAME: 'giftmatch-demo',
      CLOUDINARY_API_KEY: '123456789012345',
      CLOUDINARY_API_SECRET: testCloudSecret,
      CLOUDINARY_REWARD_VIDEO_FOLDER: 'giftmatch/reward-videos',
    });
    const server = appCtx.app.getHttpServer();

    const capturedUrls: string[] = [];
    jest
      .spyOn(FetchCloudinaryHttpTransport.prototype, 'postMultipart')
      .mockImplementation(
        (req: CloudinaryHttpRequest): Promise<CloudinaryHttpResponse> => {
          capturedUrls.push(req.url);
          if (req.url.endsWith('/video/upload')) {
            const folder = String(req.formData.get('folder') ?? '');
            const timestamp = String(req.formData.get('timestamp') ?? '');
            const signature = String(req.formData.get('signature') ?? '');
            const expectedSig = createHash('sha1')
              .update(
                `folder=${folder}&timestamp=${timestamp}${testCloudSecret}`,
                'utf8',
              )
              .digest('hex');
            expect(signature).toBe(expectedSig);

            return Promise.resolve({
              status: 200,
              bodyText: JSON.stringify({
                secure_url:
                  'https://res.cloudinary.com/giftmatch-demo/video/upload/v1731500000/giftmatch/reward-videos/vid_promo_01.mp4',
                public_id: 'giftmatch/reward-videos/vid_promo_01',
                duration: 18.4,
                width: 720,
                height: 1280,
                bytes: 204800,
                format: 'mp4',
              }),
            });
          }

          if (req.url.endsWith('/video/destroy')) {
            return Promise.resolve({
              status: 200,
              bodyText: JSON.stringify({ result: 'ok' }),
            });
          }

          return Promise.resolve({ status: 404, bodyText: '{}' });
        },
      );

    // 1. Upload multipart video
    const uploadRes = await request(server)
      .post('/api/v1/admin/reward-videos/upload')
      .set('Authorization', bearer(ADMIN_1))
      .attach('file', Buffer.from('mp4-header-payload-bytes'), {
        filename: 'promo-01.mp4',
        contentType: 'video/mp4',
      })
      .expect(201);

    const uploaded = uploadRes.body as UploadVideoResponseBody;
    expect(uploaded).toMatchObject({
      videoUrl:
        'https://res.cloudinary.com/giftmatch-demo/video/upload/v1731500000/giftmatch/reward-videos/vid_promo_01.mp4',
      thumbnailUrl:
        'https://res.cloudinary.com/giftmatch-demo/video/upload/so_0/v1731500000/giftmatch/reward-videos/vid_promo_01.jpg',
      cloudinaryPublicId: 'giftmatch/reward-videos/vid_promo_01',
      durationSeconds: 18,
      aspectRatio: '9:16',
      format: 'mp4',
    });

    // Enable video reward settings for non-prod testing
    await request(server)
      .put('/api/v1/admin/video-reward-settings')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        enabled: true,
        coinPerView: 10,
        minWatchSeconds: 10,
        maxCoinPerDay: 200,
        repeatRewardAllowed: true,
        changeReason: 'Bật cấu hình kiểm thử video Cloudinary',
      })
      .expect(200);

    // 2. Create unused video A on res.cloudinary.com allowlist & hard-delete it (destroys Cloudinary asset)
    const createUnusedRes = await request(server)
      .post('/api/v1/admin/reward-videos')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        title: 'Video nháp chưa ai xem',
        videoUrl: uploaded.videoUrl,
        thumbnailUrl: uploaded.thumbnailUrl,
        durationSeconds: uploaded.durationSeconds,
        aspectRatio: '9:16',
        rewardCoin: 25,
        cloudinaryPublicId: uploaded.cloudinaryPublicId,
        status: 'DRAFT',
      })
      .expect(201);

    const unusedVideo = createUnusedRes.body as RewardVideoItemBody;
    expect(unusedVideo.rewardCoin).toBe(25);
    expect(unusedVideo.cloudinaryPublicId).toBe(
      'giftmatch/reward-videos/vid_promo_01',
    );

    const hardDeleteRes = await request(server)
      .delete(`/api/v1/admin/reward-videos/${unusedVideo.videoId}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    const hardDeleteBody = hardDeleteRes.body as DeleteRewardVideoBody;
    expect(hardDeleteBody).toMatchObject({
      videoId: unusedVideo.videoId,
      deletionMode: 'HARD_DELETED',
      sessionCount: 0,
      cloudinaryDestroyed: true,
    });
    expect(hardDeleteBody.deletedAt).not.toBeNull();
    expect(
      capturedUrls.some((u) =>
        u.includes(
          'https://api.cloudinary.com/v1_1/giftmatch-demo/video/destroy',
        ),
      ),
    ).toBe(true);

    // 3. Create published video B, start a user view session, then delete -> SOFT_DELETED
    const createWatchedRes = await request(server)
      .post('/api/v1/admin/reward-videos')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        title: 'Video chiến dịch Tết 35 xu',
        videoUrl: uploaded.videoUrl,
        thumbnailUrl: uploaded.thumbnailUrl,
        durationSeconds: 12,
        aspectRatio: '9:16',
        rewardCoin: 35,
        cloudinaryPublicId: 'giftmatch/reward-videos/vid_tet_35',
        status: 'PUBLISHED',
      })
      .expect(201);
    const watchedVideo = createWatchedRes.body as RewardVideoItemBody;

    // Update rewardCoin via PATCH before user watches
    const patchedRes = await request(server)
      .patch(`/api/v1/admin/reward-videos/${watchedVideo.videoId}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: watchedVideo.version,
        rewardCoin: 40,
      })
      .expect(200);
    expect((patchedRes.body as RewardVideoItemBody).rewardCoin).toBe(40);

    // User starts a view session -> creates 1 row in reward_video_session
    await request(server)
      .post(`/api/v1/videos/${watchedVideo.videoId}/view-sessions`)
      .set('Authorization', bearer(USER_7))
      .send({})
      .expect(200);

    // Deleting watchedVideo must SOFT_DELETE (preserving session audit history)
    const softDeleteRes = await request(server)
      .delete(`/api/v1/admin/reward-videos/${watchedVideo.videoId}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    const softDeleteBody = softDeleteRes.body as DeleteRewardVideoBody;
    expect(softDeleteBody.deletionMode).toBe('SOFT_DELETED');
    expect(softDeleteBody.sessionCount).toBe(1);
    expect(softDeleteBody.cloudinaryDestroyed).toBe(false);
    expect(softDeleteBody.deletedAt).not.toBeNull();

    // Soft-deleted video is hidden from both user feed and admin list
    const feedRes = await request(server)
      .get('/api/v1/videos/feed')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    const feedIds = (feedRes.body.items as Array<{ videoId: string }>).map(
      (v) => v.videoId,
    );
    expect(feedIds).not.toContain(watchedVideo.videoId);

    const adminListRes = await request(server)
      .get('/api/v1/admin/reward-videos')
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    const adminIds = (
      adminListRes.body.items as Array<{ videoId: string }>
    ).map((v) => v.videoId);
    expect(adminIds).not.toContain(watchedVideo.videoId);
  });

  it('should reject untrusted non-Cloudinary hosts in FetchCloudinaryHttpTransport', async () => {
    const transport = new FetchCloudinaryHttpTransport();
    await expect(
      transport.postMultipart({
        url: 'https://evil.example.com/v1_1/demo/video/upload',
        formData: new FormData(),
        timeoutMs: 2000,
      }),
    ).rejects.toMatchObject({
      response: {
        errorCode: 'CLOUDINARY_UNTRUSTED_HOST',
      },
    });
  });
});
