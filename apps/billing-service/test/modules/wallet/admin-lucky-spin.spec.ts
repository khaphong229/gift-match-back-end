import 'reflect-metadata';
import request from 'supertest';
import {
  ADMIN_1,
  bearer,
  BillingTestApp,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  USER_7,
} from '../../billing-test-app';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';

jest.setTimeout(120000);

describe('AdminLuckySpinGovernance (Prompt 36 — Admin Lucky Spin Config, Slots, Atomic Publish & Statistics)', () => {
  let ctx: BillingTestApp;
  const adminHeaders = { Authorization: bearer(ADMIN_1) };
  const userHeaders = { Authorization: bearer(USER_7) };
  const validEncryptionKey =
    'test-only-voucher-aes-256-gcm-key-32-bytes-minimum-2026!!';

  beforeEach(async () => {
    process.env.BILLING_VOUCHER_ENCRYPTION_KEY = validEncryptionKey;
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = validEncryptionKey;
    delete process.env.BILLING_PAID_LUCKY_SPIN_ENABLED;
    delete process.env.BILLING_PAID_LUCKY_SPIN_COST_COIN;
    delete process.env.BILLING_DAILY_PAID_SPIN_LIMIT;
    delete process.env.BILLING_LUCKY_SPIN_EXPOSE_WEIGHTS;
    delete process.env.BILLING_PAID_SPIN_POLICY_APPROVED;
    delete process.env.BILLING_PAID_LUCKY_SPIN_POLICY_APPROVED;
    delete process.env.BILLING_VOUCHER_REWARD_ENABLED;

    ctx = await createBillingTestApp({
      imports: [WalletModule],
      dataSource: createInMemoryWalletDataSource(),
    });
  });

  afterEach(async () => {
    delete process.env.BILLING_VOUCHER_ENCRYPTION_KEY;
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY;
    delete process.env.BILLING_PAID_LUCKY_SPIN_ENABLED;
    delete process.env.BILLING_PAID_LUCKY_SPIN_COST_COIN;
    delete process.env.BILLING_DAILY_PAID_SPIN_LIMIT;
    delete process.env.BILLING_LUCKY_SPIN_EXPOSE_WEIGHTS;
    delete process.env.BILLING_PAID_SPIN_POLICY_APPROVED;
    delete process.env.BILLING_PAID_LUCKY_SPIN_POLICY_APPROVED;
    delete process.env.BILLING_VOUCHER_REWARD_ENABLED;
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  async function createActiveVoucherWithCodes(
    codePrefix: string,
    codes: string[],
  ): Promise<{ voucherId: string; codePrefix: string }> {
    const now = Date.now();
    const createRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/vouchers')
      .set(adminHeaders)
      .send({
        codePrefix,
        title: `Voucher Vòng Quay ${codePrefix}`,
        description: 'Voucher phần thưởng Vòng quay may mắn',
        sourceType: 'INTERNAL',
        costCoin: 50,
        quantity: Math.max(codes.length, 1),
        maxPerUser: 50,
        validFrom: new Date(now - 3600_000).toISOString(),
        validUntil: new Date(now + 30 * 86400_000).toISOString(),
        benefit: { discountType: 'FIXED_VND', discountValueVnd: 20_000 },
        conditions: { minOrderVnd: 100_000 },
        status: 'ACTIVE',
      });
    expect(createRes.status).toBe(200);
    const voucherId = String(createRes.body.id);

    if (codes.length > 0) {
      const importRes = await request(ctx.app.getHttpServer())
        .post(`/api/v1/admin/vouchers/${voucherId}/codes/import`)
        .set(adminHeaders)
        .send({
          codes,
          sourceBatchRef: `BATCH-${codePrefix}`,
        });
      expect(importRes.status).toBe(200);
      expect(importRes.body.importedCount).toBe(codes.length);
    }

    return { voucherId, codePrefix };
  }

  async function seedUserCoins(userId: number, amount: number): Promise<void> {
    await ctx.dataSource.manager.query(
      `INSERT INTO user_wallet (user_id, coin_balance, current_streak, last_checkin_date)
       VALUES ($1, 0, 0, NULL)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId],
    );
    await ctx.dataSource.manager.query(
      `UPDATE user_wallet SET coin_balance = $2 WHERE user_id = $1`,
      [userId, amount],
    );
    await ctx.dataSource.manager.query(
      `INSERT INTO coin_ledger (user_id, amount, balance_after, reason_code, ref_type, ref_id, idempotency_key, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        userId,
        amount,
        amount,
        'DAILY_CHECKIN',
        'TEST_SEED',
        `seed-u${userId}`,
        `seed-spin-u${userId}-${Date.now()}`,
        'Seed Gift Coin kiểm thử Vòng quay may mắn',
      ],
    );
  }

  it('should reject non-admin access across all admin lucky spin endpoints', async () => {
    const endpoints: Array<{
      method: 'get' | 'put' | 'post' | 'patch' | 'delete';
      path: string;
      body?: Record<string, unknown>;
    }> = [
      { method: 'get', path: '/api/v1/admin/lucky-spin/config' },
      {
        method: 'put',
        path: '/api/v1/admin/lucky-spin/config',
        body: { dailyFreeSpins: 2 },
      },
      { method: 'get', path: '/api/v1/admin/lucky-spin/rewards' },
      {
        method: 'post',
        path: '/api/v1/admin/lucky-spin/rewards',
        body: {
          name: '+10 Coin',
          rewardType: 'COIN',
          coinAmount: 10,
          weight: 50,
        },
      },
      {
        method: 'patch',
        path: '/api/v1/admin/lucky-spin/rewards/1',
        body: { weight: 60 },
      },
      { method: 'delete', path: '/api/v1/admin/lucky-spin/rewards/1' },
      { method: 'post', path: '/api/v1/admin/lucky-spin/publish', body: {} },
      { method: 'get', path: '/api/v1/admin/lucky-spin/statistics' },
    ];

    for (const ep of endpoints) {
      const unauthReq = request(ctx.app.getHttpServer())[ep.method](ep.path);
      const unauthRes = ep.body
        ? await unauthReq.send(ep.body)
        : await unauthReq;
      expect(unauthRes.status).toBe(401);

      const userReq = request(ctx.app.getHttpServer())
        [ep.method](ep.path)
        .set(userHeaders);
      const userRes = ep.body ? await userReq.send(ep.body) : await userReq;
      expect(userRes.status).toBe(403);
    }
  });

  it('should reject editing published version', async () => {
    // 1. Kiểm tra trạng thái ban đầu: v1 đang PUBLISHED, không có DRAFT
    const initialGet = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders);
    expect(initialGet.status).toBe(200);
    expect(initialGet.body.publishedConfig.configVersion).toBe(1);
    expect(initialGet.body.publishedConfig.status).toBe('PUBLISHED');
    expect(initialGet.body.draftConfig).toBeNull();
    const initialV1Slots = initialGet.body.publishedConfig.slots;
    expect(initialV1Slots).toHaveLength(4);

    // 2. Cố tình PUT /config nhắm trực tiếp vào v1 PUBLISHED -> 409 LUCKY_SPIN_PUBLISHED_IMMUTABLE
    const putPublishedV1 = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders)
      .send({
        configVersion: 1,
        dailyFreeSpins: 5,
        paidSpinCostCoin: 10,
      });
    expect(putPublishedV1.status).toBe(409);
    expect(putPublishedV1.body.errorCode).toBe(
      'LUCKY_SPIN_PUBLISHED_IMMUTABLE',
    );

    // 3. Cố tình POST /rewards khi chưa mở DRAFT hoặc nhắm vào v1 PUBLISHED -> 409 LUCKY_SPIN_PUBLISHED_IMMUTABLE
    const postWithoutDraft = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        name: '+100 Gift Coin',
        rewardType: 'COIN',
        coinAmount: 100,
        weight: 10,
      });
    expect(postWithoutDraft.status).toBe(409);
    expect(postWithoutDraft.body.errorCode).toBe(
      'LUCKY_SPIN_PUBLISHED_IMMUTABLE',
    );

    const postTargetV1 = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        configVersion: 1,
        name: '+100 Gift Coin',
        rewardType: 'COIN',
        coinAmount: 100,
        weight: 10,
      });
    expect(postTargetV1.status).toBe(409);
    expect(postTargetV1.body.errorCode).toBe('LUCKY_SPIN_PUBLISHED_IMMUTABLE');

    // 4. Cố tình PATCH / DELETE ô thưởng thuộc v1 PUBLISHED -> 409 LUCKY_SPIN_PUBLISHED_IMMUTABLE
    const patchPublishedSlot = await request(ctx.app.getHttpServer())
      .patch('/api/v1/admin/lucky-spin/rewards/1')
      .set(adminHeaders)
      .send({ weight: 99, coinAmount: 999 });
    expect(patchPublishedSlot.status).toBe(409);
    expect(patchPublishedSlot.body.errorCode).toBe(
      'LUCKY_SPIN_PUBLISHED_IMMUTABLE',
    );

    const deletePublishedSlot = await request(ctx.app.getHttpServer())
      .delete('/api/v1/admin/lucky-spin/rewards/1')
      .set(adminHeaders);
    expect(deletePublishedSlot.status).toBe(409);
    expect(deletePublishedSlot.body.errorCode).toBe(
      'LUCKY_SPIN_PUBLISHED_IMMUTABLE',
    );

    // 5. Tạo DRAFT v2 và publish v2 -> v1 chuyển sang ARCHIVED, v2 chuyển sang PUBLISHED
    const createDraftV2 = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders)
      .send({
        name: 'Vòng quay may mắn v2',
        dailyFreeSpins: 2,
        paidSpinCostCoin: 25,
        changeReason: 'Tạo bản nháp v2 để kiểm thử bất biến sau publish',
      });
    expect(createDraftV2.status).toBe(200);
    expect(createDraftV2.body.configVersion).toBe(2);
    expect(createDraftV2.body.status).toBe('DRAFT');
    const v2SlotId = Number(createDraftV2.body.slots[0].id);

    const publishV2 = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/publish')
      .set(adminHeaders)
      .send({ configVersion: 2 });
    expect(publishV2.status).toBe(200);
    expect(publishV2.body.archivedConfigVersion).toBe(1);
    expect(publishV2.body.publishedConfig.configVersion).toBe(2);
    expect(publishV2.body.publishedConfig.status).toBe('PUBLISHED');

    // 6. Cố tình sửa v2 (PUBLISHED) và v1 (ARCHIVED) đều phải bị chặn 409 LUCKY_SPIN_PUBLISHED_IMMUTABLE
    const putPublishedV2 = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders)
      .send({ configVersion: 2, dailyFreeSpins: 4 });
    expect(putPublishedV2.status).toBe(409);
    expect(putPublishedV2.body.errorCode).toBe(
      'LUCKY_SPIN_PUBLISHED_IMMUTABLE',
    );

    const putArchivedV1 = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders)
      .send({ configVersion: 1, dailyFreeSpins: 4 });
    expect(putArchivedV1.status).toBe(409);
    expect(putArchivedV1.body.errorCode).toBe('LUCKY_SPIN_PUBLISHED_IMMUTABLE');

    const patchV2Slot = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/admin/lucky-spin/rewards/${v2SlotId}`)
      .set(adminHeaders)
      .send({ weight: 80 });
    expect(patchV2Slot.status).toBe(409);
    expect(patchV2Slot.body.errorCode).toBe('LUCKY_SPIN_PUBLISHED_IMMUTABLE');

    const deleteV2Slot = await request(ctx.app.getHttpServer())
      .delete(`/api/v1/admin/lucky-spin/rewards/${v2SlotId}`)
      .set(adminHeaders);
    expect(deleteV2Slot.status).toBe(409);
    expect(deleteV2Slot.body.errorCode).toBe('LUCKY_SPIN_PUBLISHED_IMMUTABLE');

    // 7. Xác nhận lịch sử v1 (ARCHIVED) và v2 (PUBLISHED) giữ nguyên 100% dữ liệu gốc
    const getHistoryV1 = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/lucky-spin/config?configVersion=1')
      .set(adminHeaders);
    expect(getHistoryV1.status).toBe(200);
    expect(getHistoryV1.body.selectedConfig.status).toBe('ARCHIVED');
    expect(getHistoryV1.body.selectedConfig.dailyFreeSpins).toBe(1);
    expect(getHistoryV1.body.selectedConfig.slots).toEqual(initialV1Slots);
  });

  it('should reject invalid weight/reward', async () => {
    // 1. Validate biên cấu hình (PUT /config)
    const invalidDailyFree = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders)
      .send({ dailyFreeSpins: -1 });
    expect(invalidDailyFree.status).toBe(422);
    expect(invalidDailyFree.body.errorCode).toBe(
      'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
    );

    const invalidPaidCost = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders)
      .send({ paidSpinCostCoin: 0 });
    expect(invalidPaidCost.status).toBe(422);
    expect(invalidPaidCost.body.errorCode).toBe(
      'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
    );

    const invalidEffectiveAt = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders)
      .send({ effectiveAt: 'not-an-iso-date' });
    expect(invalidEffectiveAt.status).toBe(400);
    expect(invalidEffectiveAt.body.errorCode).toBe('INVALID_EFFECTIVE_AT');

    // 2. Tạo bản nháp DRAFT rỗng (clonePublishedSlots: false) để kiểm thử validate từng ô thưởng
    const createEmptyDraft = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders)
      .send({
        name: 'Draft kiểm thử ràng buộc phần thưởng',
        dailyFreeSpins: 1,
        paidSpinCostCoin: 20,
        clonePublishedSlots: false,
      });
    expect(createEmptyDraft.status).toBe(200);
    expect(createEmptyDraft.body.status).toBe('DRAFT');
    expect(createEmptyDraft.body.slots).toHaveLength(0);

    // Cấm publish DRAFT không có ô thưởng active
    const publishEmptyRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/publish')
      .set(adminHeaders)
      .send({});
    expect(publishEmptyRes.status).toBe(422);
    expect(publishEmptyRes.body.errorCode).toBe(
      'LUCKY_SPIN_EMPTY_ACTIVE_SLOTS',
    );

    // 3. Trọng số xác suất không hợp lệ (<= 0, > 999.99, > 2 chữ số thập phân, sai kiểu)
    for (const badWeight of [0, -10, 1000.01, 12.345, 'abc']) {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/v1/admin/lucky-spin/rewards')
        .set(adminHeaders)
        .send({
          name: '+10 Coin',
          rewardType: 'COIN',
          coinAmount: 10,
          weight: badWeight,
        });
      expect(res.status).toBe(422);
      expect(res.body.errorCode).toBe('INVALID_LUCKY_SPIN_WEIGHT');
    }

    // 4. Loại phần thưởng không hợp lệ (chỉ nhận COIN, VOUCHER, EXTRA_SPIN, NONE)
    for (const badType of ['CASH', 'EMPTY', 'JACKPOT']) {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/v1/admin/lucky-spin/rewards')
        .set(adminHeaders)
        .send({
          name: 'Ô lỗi loại',
          rewardType: badType,
          weight: 10,
        });
      expect(res.status).toBe(422);
      expect(res.body.errorCode).toBe('INVALID_LUCKY_SPIN_REWARD_TYPE');
    }

    // 5. Ô COIN: bắt buộc coinAmount nguyên dương (> 0), cấm 0 Coin, cấm kèm extraSpins/voucher
    for (const badCoinPayload of [
      { name: '0 Coin cấm', rewardType: 'COIN', coinAmount: 0, weight: 20 },
      { name: 'Âm Coin', rewardType: 'COIN', coinAmount: -5, weight: 20 },
      { name: 'Lẻ Coin', rewardType: 'COIN', coinAmount: 5.5, weight: 20 },
      {
        name: 'Coin lẫn ExtraSpin',
        rewardType: 'COIN',
        coinAmount: 10,
        extraSpins: 1,
        weight: 20,
      },
      {
        name: 'Coin lẫn Voucher',
        rewardType: 'COIN',
        coinAmount: 10,
        voucherCampaignCode: 'VCH1',
        weight: 20,
      },
    ]) {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/v1/admin/lucky-spin/rewards')
        .set(adminHeaders)
        .send(badCoinPayload);
      expect(res.status).toBe(422);
      expect(res.body.errorCode).toBe('INVALID_LUCKY_SPIN_COIN_REWARD');
    }

    // 6. Ô EXTRA_SPIN: bắt buộc extraSpins nguyên dương (> 0), coinAmount = 0, không voucher
    for (const badExtraPayload of [
      {
        name: '0 lượt thêm',
        rewardType: 'EXTRA_SPIN',
        extraSpins: 0,
        weight: 15,
      },
      {
        name: 'ExtraSpin lẫn Coin',
        rewardType: 'EXTRA_SPIN',
        extraSpins: 1,
        coinAmount: 10,
        weight: 15,
      },
    ]) {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/v1/admin/lucky-spin/rewards')
        .set(adminHeaders)
        .send(badExtraPayload);
      expect(res.status).toBe(422);
      expect(res.body.errorCode).toBe('INVALID_LUCKY_SPIN_EXTRA_SPIN_COUNT');
    }

    // 7. Ô NONE: bắt buộc coinAmount = 0, extraSpins = 0, không voucher
    for (const badNonePayload of [
      {
        name: 'NONE có Coin',
        rewardType: 'NONE',
        coinAmount: 10,
        weight: 25,
      },
      {
        name: 'NONE có ExtraSpin',
        rewardType: 'NONE',
        extraSpins: 1,
        weight: 25,
      },
    ]) {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/v1/admin/lucky-spin/rewards')
        .set(adminHeaders)
        .send(badNonePayload);
      expect(res.status).toBe(422);
      expect(res.body.errorCode).toBe('INVALID_LUCKY_SPIN_NONE_REWARD');
    }

    // 8. Ô VOUCHER: kiểm tra tồn tại, trạng thái ACTIVE và kho mã AVAILABLE
    const missingVoucherRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        name: 'Voucher không tồn tại',
        rewardType: 'VOUCHER',
        voucherCampaignCode: 'NONEXISTENT',
        weight: 10,
      });
    expect(missingVoucherRes.status).toBe(422);
    expect(missingVoucherRes.body.errorCode).toBe(
      'LUCKY_SPIN_VOUCHER_NOT_FOUND',
    );

    // Tạo voucher DRAFT -> bị từ chối 422 LUCKY_SPIN_VOUCHER_NOT_ACTIVE
    const draftVoucherRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/vouchers')
      .set(adminHeaders)
      .send({
        codePrefix: 'SPINDRAFT',
        title: 'Voucher Nháp',
        sourceType: 'INTERNAL',
        costCoin: 30,
        quantity: 5,
        maxPerUser: 5,
        validFrom: new Date(Date.now() - 3600_000).toISOString(),
        validUntil: new Date(Date.now() + 7 * 86400_000).toISOString(),
        benefit: { discountType: 'FIXED_VND', discountValueVnd: 10_000 },
        conditions: {},
        status: 'DRAFT',
      });
    expect(draftVoucherRes.status).toBe(200);

    const inactiveVoucherSlotRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        name: 'Ô thưởng Voucher DRAFT',
        rewardType: 'VOUCHER',
        voucherId: draftVoucherRes.body.id,
        weight: 10,
      });
    expect(inactiveVoucherSlotRes.status).toBe(422);
    expect(inactiveVoucherSlotRes.body.errorCode).toBe(
      'LUCKY_SPIN_VOUCHER_NOT_ACTIVE',
    );

    // Tạo voucher ACTIVE nhưng chưa nạp mã vào voucher_code -> bị từ chối 422 LUCKY_SPIN_VOUCHER_OUT_OF_STOCK
    const noCodesVoucher = await createActiveVoucherWithCodes('SPINNOCO', []);
    const outOfStockSlotRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        name: 'Ô thưởng Voucher rỗng kho mã',
        rewardType: 'VOUCHER',
        voucherId: noCodesVoucher.voucherId,
        weight: 10,
      });
    expect(outOfStockSlotRes.status).toBe(422);
    expect(outOfStockSlotRes.body.errorCode).toBe(
      'LUCKY_SPIN_VOUCHER_OUT_OF_STOCK',
    );
  });

  it('should publish atomically', async () => {
    const activeVoucher = await createActiveVoucherWithCodes('SPINPUB', [
      'SPINPUB-CODE-0001',
      'SPINPUB-CODE-0002',
      'SPINPUB-CODE-0003',
    ]);

    // 1. Tạo DRAFT v2 mới rỗng và thêm đầy đủ 4 loại ô thưởng + 1 ô tạm để test PATCH/DELETE
    const putDraftRes = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders)
      .send({
        name: 'Vòng quay mùa lễ hội v2',
        dailyFreeSpins: 2,
        freeSpinEnabled: true,
        paidSpinEnabled: true,
        paidSpinCostCoin: 15,
        dailyPaidSpinLimit: 5,
        exposeWeightsPublicly: true,
        clonePublishedSlots: false,
        changeReason: 'Chuẩn bị chiến dịch vòng quay lễ hội v2',
      });
    expect(putDraftRes.status).toBe(200);
    expect(putDraftRes.body.configVersion).toBe(2);
    expect(putDraftRes.body.status).toBe('DRAFT');

    const coinSlotRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        name: '+30 Gift Coin',
        rewardType: 'COIN',
        coinAmount: 30,
        weight: 40,
        sortOrder: 0,
      });
    expect(coinSlotRes.status).toBe(201);

    const voucherSlotRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        name: 'Voucher 20K',
        rewardType: 'VOUCHER',
        voucherId: activeVoucher.voucherId,
        weight: 15,
        sortOrder: 1,
      });
    expect(voucherSlotRes.status).toBe(201);

    const extraSpinSlotRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        name: '+1 Lượt quay miễn phí',
        rewardType: 'EXTRA_SPIN',
        extraSpinCount: 1,
        weight: 20,
        sortOrder: 2,
      });
    expect(extraSpinSlotRes.status).toBe(201);

    const noneSlotRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        name: 'Chúc bạn may mắn lần sau',
        rewardType: 'NONE',
        weight: 25,
        sortOrder: 3,
      });
    expect(noneSlotRes.status).toBe(201);

    const tempSlotRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        name: 'Ô nháp tạm thời',
        rewardType: 'COIN',
        coinAmount: 5,
        weight: 10,
        sortOrder: 4,
      });
    expect(tempSlotRes.status).toBe(201);

    // Chỉnh sửa rồi xóa ô tạm thời trên DRAFT v2
    const patchTempRes = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/admin/lucky-spin/rewards/${tempSlotRes.body.id}`)
      .set(adminHeaders)
      .send({ name: 'Ô nháp đã sửa', weight: 12.5 });
    expect(patchTempRes.status).toBe(200);
    expect(patchTempRes.body.probabilityWeight).toBe(12.5);

    const deleteTempRes = await request(ctx.app.getHttpServer())
      .delete(`/api/v1/admin/lucky-spin/rewards/${tempSlotRes.body.id}`)
      .set(adminHeaders);
    expect(deleteTempRes.status).toBe(200);
    expect(deleteTempRes.body.deleted).toBe(true);
    expect(deleteTempRes.body.remainingActiveWeight).toBe(100);

    // 2. Khi v2 đang là DRAFT, runtime công khai BẮT BUỘC vẫn đọc v1 PUBLISHED (không rò rỉ DRAFT)
    const runtimeBeforePublish = await request(ctx.app.getHttpServer()).get(
      '/api/v1/wallet/lucky-spin/config',
    );
    expect(runtimeBeforePublish.status).toBe(200);
    expect(runtimeBeforePublish.body.configVersion).toBe(1);
    expect(runtimeBeforePublish.body.paidSpinEnabled).toBe(false);
    expect(runtimeBeforePublish.body.weightsExposed).toBe(false);

    // 3. Publish sai expected version -> 409 LUCKY_SPIN_VERSION_CONFLICT
    const wrongVerPublish = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/publish')
      .set(adminHeaders)
      .send({ configVersion: 99 });
    expect(wrongVerPublish.status).toBe(409);
    expect(wrongVerPublish.body.errorCode).toBe('LUCKY_SPIN_VERSION_CONFLICT');

    // 4. Nếu kho mã voucher cạn kiệt trước thời điểm publish -> rollback nguyên tử, v1 giữ nguyên PUBLISHED, v2 giữ nguyên DRAFT
    await ctx.dataSource.manager.query(
      `UPDATE voucher SET available_quantity = $2 WHERE id = $1`,
      [activeVoucher.voucherId, 0],
    );
    const failedPublishRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/publish')
      .set(adminHeaders)
      .send({ configVersion: 2 });
    expect(failedPublishRes.status).toBe(422);
    expect(failedPublishRes.body.errorCode).toBe(
      'LUCKY_SPIN_VOUCHER_OUT_OF_STOCK',
    );

    const checkAfterRollback = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders);
    expect(checkAfterRollback.status).toBe(200);
    expect(checkAfterRollback.body.publishedConfig.configVersion).toBe(1);
    expect(checkAfterRollback.body.publishedConfig.status).toBe('PUBLISHED');
    expect(checkAfterRollback.body.draftConfig.configVersion).toBe(2);
    expect(checkAfterRollback.body.draftConfig.status).toBe('DRAFT');

    // 5. Khôi phục tồn kho voucher và thực hiện publish nguyên tử thành công
    await ctx.dataSource.manager.query(
      `UPDATE voucher SET available_quantity = $2 WHERE id = $1`,
      [activeVoucher.voucherId, 3],
    );
    const publishRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/publish')
      .set(adminHeaders)
      .send({
        configVersion: 2,
        changeReason: 'Phát hành chính thức vòng quay v2',
      });
    expect(publishRes.status).toBe(200);
    expect(publishRes.body.archivedConfigVersion).toBe(1);
    expect(publishRes.body.publishedConfig.configVersion).toBe(2);
    expect(publishRes.body.publishedConfig.status).toBe('PUBLISHED');
    expect(publishRes.body.publishedConfig.dailyFreeSpins).toBe(2);
    expect(publishRes.body.publishedConfig.paidSpinEnabled).toBe(true);
    expect(publishRes.body.publishedConfig.paidSpinCostCoin).toBe(15);
    expect(publishRes.body.publishedConfig.totalActiveWeight).toBe(100);
    expect(publishRes.body.publishedConfig.slots).toHaveLength(4);

    // 6. Runtime công khai lập tức chuyển sang dùng v2 PUBLISHED
    const runtimeAfterPublish = await request(ctx.app.getHttpServer()).get(
      '/api/v1/wallet/lucky-spin/config',
    );
    expect(runtimeAfterPublish.status).toBe(200);
    expect(runtimeAfterPublish.body.configVersion).toBe(2);
    expect(runtimeAfterPublish.body.paidSpinEnabled).toBe(true);
    expect(runtimeAfterPublish.body.paidSpinCostCoin).toBe(15);
    expect(runtimeAfterPublish.body.weightsExposed).toBe(true);
    expect(runtimeAfterPublish.body.slots).toHaveLength(4);

    // 7. Gọi publish lần nữa khi không còn DRAFT -> 409 LUCKY_SPIN_NO_DRAFT_TO_PUBLISH
    const duplicatePublish = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/publish')
      .set(adminHeaders)
      .send({});
    expect(duplicatePublish.status).toBe(409);
    expect(duplicatePublish.body.errorCode).toBe(
      'LUCKY_SPIN_NO_DRAFT_TO_PUBLISH',
    );
  });

  it('should consume published config statistically in spin runtime without zero-amount ledger rows and aggregate admin statistics with pagination', async () => {
    const voucherCodes = Array.from(
      { length: 40 },
      (_, idx) => `SPINSTAT-CODE-${String(idx + 1).padStart(4, '0')}`,
    );
    const activeVoucher = await createActiveVoucherWithCodes(
      'SPINSTAT',
      voucherCodes,
    );

    // 1. Tạo và phát hành cấu hình v2 với 4 loại phần thưởng có trọng số rõ ràng
    const putDraft = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders)
      .send({
        name: 'Vòng quay thống kê v2',
        dailyFreeSpins: 3,
        freeSpinEnabled: true,
        paidSpinEnabled: true,
        paidSpinCostCoin: 10,
        dailyPaidSpinLimit: 30,
        exposeWeightsPublicly: true,
        clonePublishedSlots: false,
      });
    expect(putDraft.status).toBe(200);

    for (const slot of [
      {
        name: '+25 Gift Coin',
        rewardType: 'COIN',
        coinAmount: 25,
        weight: 45,
        sortOrder: 0,
      },
      {
        name: 'Chúc bạn may mắn lần sau',
        rewardType: 'NONE',
        weight: 25,
        sortOrder: 1,
      },
      {
        name: '+1 Lượt quay miễn phí',
        rewardType: 'EXTRA_SPIN',
        extraSpins: 1,
        weight: 15,
        sortOrder: 2,
      },
      {
        name: 'Voucher Quà Tặng',
        rewardType: 'VOUCHER',
        voucherId: activeVoucher.voucherId,
        weight: 15,
        sortOrder: 3,
      },
    ]) {
      const addRes = await request(ctx.app.getHttpServer())
        .post('/api/v1/admin/lucky-spin/rewards')
        .set(adminHeaders)
        .send(slot);
      expect(addRes.status).toBe(201);
    }

    const publishRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/publish')
      .set(adminHeaders)
      .send({ configVersion: 2 });
    expect(publishRes.status).toBe(200);

    // 2. Xác nhận client gửi trước outcome vẫn bị chặn 400 CLIENT_OUTCOME_OVERRIDE_FORBIDDEN
    const spoofRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set({
        Authorization: bearer({ id: 501, role: { id: 2 }, sessionId: 501 }),
      })
      .send({ userId: 501, mode: 'FREE', coinsWon: 9999 });
    expect(spoofRes.status).toBe(400);
    expect(spoofRes.body.errorCode).toBe('CLIENT_OUTCOME_OVERRIDE_FORBIDDEN');

    // 3. Chạy 60 lượt quay thật trên nhiều user (3 lượt FREE theo dailyFreeSpins=3 + lượt PAID)
    const userIds = [501, 502, 503, 504, 505, 506];
    for (const uid of userIds) {
      await seedUserCoins(uid, 500);
    }

    const spinResults: Array<{
      spinLogId: number;
      userId: number;
      mode: string;
      rewardType: string;
      coinsWon: number;
      paidCostCoin: number;
      extraSpinsWon: number;
    }> = [];

    for (const uid of userIds) {
      const uidAuth = {
        Authorization: bearer({ id: uid, role: { id: 2 }, sessionId: uid }),
      };
      // 3 lượt FREE mặc định từ v2.dailyFreeSpins = 3
      for (let i = 0; i < 3; i += 1) {
        const res = await request(ctx.app.getHttpServer())
          .post('/api/v1/wallet/lucky-spin')
          .set(uidAuth)
          .send({
            userId: uid,
            mode: 'FREE',
            idempotencyKey: `stat-free-${uid}-${i}`,
          });
        expect(res.status).toBe(200);
        expect(res.body.configVersion).toBe(2);
        spinResults.push({
          spinLogId: Number(res.body.spinLogId),
          userId: uid,
          mode: String(res.body.mode),
          rewardType: String(res.body.rewardType),
          coinsWon: Number(res.body.coinsWon),
          paidCostCoin: Number(res.body.paidCostCoin),
          extraSpinsWon: Number(res.body.extraSpinsWon),
        });
      }

      // 7 lượt PAID (paidSpinCostCoin = 10)
      for (let j = 0; j < 7; j += 1) {
        const res = await request(ctx.app.getHttpServer())
          .post('/api/v1/wallet/lucky-spin')
          .set(uidAuth)
          .send({
            userId: uid,
            mode: 'PAID',
            idempotencyKey: `stat-paid-${uid}-${j}`,
          });
        expect(res.status).toBe(200);
        expect(res.body.configVersion).toBe(2);
        expect(res.body.paidCostCoin).toBe(10);
        spinResults.push({
          spinLogId: Number(res.body.spinLogId),
          userId: uid,
          mode: String(res.body.mode),
          rewardType: String(res.body.rewardType),
          coinsWon: Number(res.body.coinsWon),
          paidCostCoin: Number(res.body.paidCostCoin),
          extraSpinsWon: Number(res.body.extraSpinsWon),
        });
      }
    }

    expect(spinResults).toHaveLength(60);

    // Kiểm thử tính chất thống kê (không giả định RNG ngẫu nhiên là tất định 1 lượt cố định):
    // Với N=60 lượt độc lập và phân phối [0.45, 0.25, 0.15, 0.15], xác suất chỉ rơi vào đúng 1 ô < 10^-20
    const observedTypes = new Set(spinResults.map((s) => s.rewardType));
    expect(observedTypes.size).toBeGreaterThanOrEqual(2);
    for (const s of spinResults) {
      expect(['COIN', 'NONE', 'EXTRA_SPIN', 'VOUCHER']).toContain(s.rewardType);
      if (s.rewardType === 'NONE') {
        expect(s.coinsWon).toBe(0);
        expect(s.extraSpinsWon).toBe(0);
      }
      if (s.rewardType === 'COIN') {
        expect(s.coinsWon).toBe(25);
      }
    }
    const coinHits = spinResults.filter((s) => s.rewardType === 'COIN').length;
    // Khoảng tin cậy nhị thức cực rộng (p=0.45, N=60 -> kỳ vọng 27, độ lệch chuẩn ~3.85; biên [6..50] > 5.5 sigma)
    expect(coinHits).toBeGreaterThanOrEqual(6);
    expect(coinHits).toBeLessThanOrEqual(50);

    // 4. Bất biến sổ cái: tuyệt đối KHÔNG có bất kỳ bút toán amount = 0 nào trong coin_ledger
    for (const uid of userIds) {
      const ledgerRes = await request(ctx.app.getHttpServer())
        .get('/api/v1/wallet/ledger?page=1&pageSize=100')
        .set({
          Authorization: bearer({ id: uid, role: { id: 2 }, sessionId: uid }),
        });
      expect(ledgerRes.status).toBe(200);
      for (const item of ledgerRes.body.items as Array<{ amount: number }>) {
        expect(item.amount).not.toBe(0);
      }
    }

    // 5. Phân bổ ngày cho 60 bản ghi sang 3 ngày lịch để kiểm thử lọc khoảng thời gian & phân trang thống kê
    for (let idx = 0; idx < spinResults.length; idx += 1) {
      const targetDate =
        idx < 20 ? '2026-05-01' : idx < 40 ? '2026-05-02' : '2026-05-03';
      await ctx.dataSource.manager.query(
        `UPDATE lucky_spin_log SET spin_date = $1 WHERE id = $2`,
        [targetDate, spinResults[idx].spinLogId],
      );
    }

    const expectedCoinsRewarded = spinResults.reduce(
      (sum, s) => sum + s.coinsWon,
      0,
    );
    const expectedPaidCollected = spinResults.reduce(
      (sum, s) => sum + s.paidCostCoin,
      0,
    );
    const expectedExtraSpins = spinResults.reduce(
      (sum, s) => sum + s.extraSpinsWon,
      0,
    );
    const expectedVouchers = spinResults.filter(
      (s) => s.rewardType === 'VOUCHER',
    ).length;
    const expectedNone = spinResults.filter(
      (s) => s.rewardType === 'NONE',
    ).length;

    // Truy vấn báo cáo tổng thể kèm phân trang limit=2 (3 ngày -> 2 trang)
    const statsPage1 = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/lucky-spin/statistics?page=1&limit=2&configVersion=2')
      .set(adminHeaders);
    expect(statsPage1.status).toBe(200);
    expect(statsPage1.body.summary).toEqual({
      totalSpins: 60,
      uniqueUsers: 6,
      freeSpinsCount: 18,
      paidSpinsCount: 42,
      totalCoinsRewarded: expectedCoinsRewarded,
      totalPaidSpinCoinsCollected: expectedPaidCollected,
      netCoinEmission: expectedCoinsRewarded - expectedPaidCollected,
      totalExtraSpinsGranted: expectedExtraSpins,
      totalVouchersIssued: expectedVouchers,
      totalNoneOutcomes: expectedNone,
    });
    expect(statsPage1.body.meta).toEqual({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
      hasNext: true,
      hasPrev: false,
    });
    expect(statsPage1.body.items).toHaveLength(2);
    expect(statsPage1.body.items[0].spinDate).toBe('2026-05-03');
    expect(statsPage1.body.items[0].totalSpins).toBe(20);
    expect(statsPage1.body.items[1].spinDate).toBe('2026-05-02');
    expect(statsPage1.body.items[1].totalSpins).toBe(20);

    const statsPage2 = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/lucky-spin/statistics?page=2&limit=2&configVersion=2')
      .set(adminHeaders);
    expect(statsPage2.status).toBe(200);
    expect(statsPage2.body.meta.hasNext).toBe(false);
    expect(statsPage2.body.meta.hasPrev).toBe(true);
    expect(statsPage2.body.items).toHaveLength(1);
    expect(statsPage2.body.items[0].spinDate).toBe('2026-05-01');
    expect(statsPage2.body.items[0].totalSpins).toBe(20);

    // Lọc theo khoảng ngày fromDate / toDate + mode=PAID
    const filteredRangeRes = await request(ctx.app.getHttpServer())
      .get(
        '/api/v1/admin/lucky-spin/statistics?fromDate=2026-05-02&toDate=2026-05-03&mode=PAID',
      )
      .set(adminHeaders);
    expect(filteredRangeRes.status).toBe(200);
    expect(filteredRangeRes.body.summary.freeSpinsCount).toBe(0);
    expect(filteredRangeRes.body.meta.total).toBe(2);

    // Validate lỗi khoảng ngày không hợp lệ (fromDate > toDate)
    const badRangeRes = await request(ctx.app.getHttpServer())
      .get(
        '/api/v1/admin/lucky-spin/statistics?fromDate=2026-05-10&toDate=2026-05-01',
      )
      .set(adminHeaders);
    expect(badRangeRes.status).toBe(400);
    expect(badRangeRes.body.errorCode).toBe(
      'INVALID_SPIN_STATISTICS_DATE_RANGE',
    );
  });
});
