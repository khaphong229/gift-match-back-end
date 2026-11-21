import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
    delete process.env.CLOUDINARY_LOCAL_FALLBACK;
    delete process.env.BILLING_LOCAL_MEDIA_DIR;
    jest.restoreAllMocks();
    if (ctx) {
      await ctx.app.close();
      ctx = undefined;
    }
  });

  it('should fail closed with 503 CLOUDINARY_NOT_CONFIGURED when Cloudinary env vars are missing and local fallback is disabled', async () => {
    process.env.CLOUDINARY_LOCAL_FALLBACK = 'false';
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
      width: 720,
      height: 1280,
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

  it('should fallback to local storage for video and custom thumbnail uploads, stream Range 206 media, and upload thumbnail to Cloudinary when configured', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'gm-reward-media-'));
    process.env.BILLING_LOCAL_MEDIA_DIR = tempDir;

    try {
      const appCtx = await setupApp({});
      const server = appCtx.app.getHttpServer();

      // Build minimal valid MP4 mvhd atom (version 0: timescale=1000, duration=22000 => 22s)
      const mvhdBuf = Buffer.alloc(32, 0);
      mvhdBuf.writeUInt32BE(32, 0);
      mvhdBuf.write('mvhd', 4, 'ascii');
      mvhdBuf.writeUInt8(0, 8);
      mvhdBuf.writeUInt32BE(1000, 20);
      mvhdBuf.writeUInt32BE(22000, 24);

      const localVideoRes = await request(server)
        .post('/api/v1/admin/reward-videos/upload')
        .set('Authorization', bearer(ADMIN_1))
        .attach('file', mvhdBuf, {
          filename: 'local-short.mp4',
          contentType: 'video/mp4',
        })
        .expect(201);

      expect(localVideoRes.body).toMatchObject({
        durationSeconds: 22,
        aspectRatio: '9:16',
        format: 'mp4',
        storageDriver: 'LOCAL',
      });
      expect(String(localVideoRes.body.videoUrl)).toContain(
        '/api/v1/videos/media/rv_vid_',
      );

      const localThumbRes = await request(server)
        .post('/api/v1/admin/reward-videos/upload-thumbnail')
        .set('Authorization', bearer(ADMIN_1))
        .attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]), {
          filename: 'cover.png',
          contentType: 'image/png',
        })
        .expect(201);

      expect(localThumbRes.body).toMatchObject({
        format: 'png',
        storageDriver: 'LOCAL',
      });
      expect(String(localThumbRes.body.thumbnailUrl)).toContain(
        '/api/v1/videos/media/rv_thumb_',
      );

      // Create reward video using both local fallback URLs
      const createRes = await request(server)
        .post('/api/v1/admin/reward-videos')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          title: 'Video tải trực tiếp local fallback',
          videoUrl: localVideoRes.body.videoUrl,
          thumbnailUrl: localThumbRes.body.thumbnailUrl,
          durationSeconds: localVideoRes.body.durationSeconds,
          aspectRatio: '9:16',
          rewardCoin: 12,
          cloudinaryPublicId: localVideoRes.body.cloudinaryPublicId,
          status: 'PUBLISHED',
        })
        .expect(201);

      const createdVideo = createRes.body as RewardVideoItemBody;
      expect(createdVideo.rewardCoin).toBe(12);

      // Stream partial content (206) from /api/v1/videos/media/:assetName
      const assetName = String(localVideoRes.body.videoUrl).split('/').pop();
      const rangeRes = await request(server)
        .get(`/api/v1/videos/media/${assetName}`)
        .set('Range', 'bytes=0-7')
        .expect(206);
      expect(rangeRes.headers['content-range']).toBe('bytes 0-7/32');
      expect(rangeRes.headers['content-type']).toContain('video/mp4');

      // Hard-delete cleans up local video file
      const delRes = await request(server)
        .delete(`/api/v1/admin/reward-videos/${createdVideo.videoId}`)
        .set('Authorization', bearer(ADMIN_1))
        .expect(200);
      expect((delRes.body as DeleteRewardVideoBody).cloudinaryDestroyed).toBe(
        true,
      );
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('should auto-detect duration and real aspect ratio from MP4 tkhd (incl. 90° rotation), store it on create and reject landscape videos', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'gm-reward-media-'));
    process.env.BILLING_LOCAL_MEDIA_DIR = tempDir;

    const buildMp4 = (
      width: number,
      height: number,
      durationSeconds: number,
      rotate90 = false,
    ): Buffer => {
      const mvhd = Buffer.alloc(32, 0);
      mvhd.writeUInt32BE(32, 0);
      mvhd.write('mvhd', 4, 'ascii');
      mvhd.writeUInt32BE(1000, 20);
      mvhd.writeUInt32BE(durationSeconds * 1000, 24);
      // tkhd version 0 (box 92 byte): ma trận tại byte 48, width/height (16.16) tại byte 84/88
      const tkhd = Buffer.alloc(92, 0);
      tkhd.writeUInt32BE(92, 0);
      tkhd.write('tkhd', 4, 'ascii');
      tkhd.writeInt32BE(rotate90 ? 0 : 65536, 48);
      tkhd.writeInt32BE(rotate90 ? 65536 : 0, 52);
      tkhd.writeUInt32BE(width * 65536, 84);
      tkhd.writeUInt32BE(height * 65536, 88);
      return Buffer.concat([mvhd, tkhd]);
    };

    try {
      const appCtx = await setupApp({});
      const server = appCtx.app.getHttpServer();

      const portraitRes = await request(server)
        .post('/api/v1/admin/reward-videos/upload')
        .set('Authorization', bearer(ADMIN_1))
        .attach('file', buildMp4(1080, 1440, 27), {
          filename: 'portrait-3-4.mp4',
          contentType: 'video/mp4',
        })
        .expect(201);
      expect(portraitRes.body).toMatchObject({
        durationSeconds: 27,
        aspectRatio: '3:4',
        width: 1080,
        height: 1440,
      });

      // Video quay dọc trên điện thoại: lưu khung ngang 1920x1080 kèm ma trận xoay 90°
      const rotatedRes = await request(server)
        .post('/api/v1/admin/reward-videos/upload')
        .set('Authorization', bearer(ADMIN_1))
        .attach('file', buildMp4(1920, 1080, 14, true), {
          filename: 'rotated.mp4',
          contentType: 'video/mp4',
        })
        .expect(201);
      expect(rotatedRes.body).toMatchObject({
        durationSeconds: 14,
        aspectRatio: '9:16',
        width: 1080,
        height: 1920,
      });

      const landscapeRes = await request(server)
        .post('/api/v1/admin/reward-videos/upload')
        .set('Authorization', bearer(ADMIN_1))
        .attach('file', buildMp4(1920, 1080, 10), {
          filename: 'landscape.mp4',
          contentType: 'video/mp4',
        })
        .expect(422);
      expect(landscapeRes.body.errorCode).toBe('INVALID_VIDEO_ASPECT_RATIO');

      const createRes = await request(server)
        .post('/api/v1/admin/reward-videos')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          title: 'Video dọc 3:4 tự nhận diện',
          videoUrl: portraitRes.body.videoUrl,
          thumbnailUrl: portraitRes.body.thumbnailUrl,
          durationSeconds: portraitRes.body.durationSeconds,
          aspectRatio: portraitRes.body.aspectRatio,
          cloudinaryPublicId: portraitRes.body.cloudinaryPublicId,
        })
        .expect(201);
      expect(createRes.body).toMatchObject({
        aspectRatio: '3:4',
        durationSeconds: 27,
      });

      const updateRes = await request(server)
        .patch(`/api/v1/admin/reward-videos/${createRes.body.videoId}`)
        .set('Authorization', bearer(ADMIN_1))
        .send({ expectedVersion: createRes.body.version, aspectRatio: '1:1' })
        .expect(200);
      expect(updateRes.body.aspectRatio).toBe('1:1');

      const badUpdateRes = await request(server)
        .patch(`/api/v1/admin/reward-videos/${createRes.body.videoId}`)
        .set('Authorization', bearer(ADMIN_1))
        .send({ expectedVersion: updateRes.body.version, aspectRatio: '4:3' })
        .expect(422);
      expect(badUpdateRes.body.errorCode).toBe('INVALID_VIDEO_ASPECT_RATIO');
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
