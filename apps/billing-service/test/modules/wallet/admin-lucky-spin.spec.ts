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
      {
        method: 'post',
        path: '/api/v1/admin/lucky-spin/wheels',
        body: {
          name: 'Vòng quay mới',
          slots: [{ name: 'Trượt', rewardType: 'NONE', probabilityPct: 100 }],
        },
      },
      { method: 'delete', path: '/api/v1/admin/lucky-spin/wheels/2' },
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
    // 1. Validate biên cấu hình (PUT /config) và chính sách cấm quay bằng xu
    const invalidNameRes = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders)
      .send({ name: '   ' });
    expect(invalidNameRes.status).toBe(422);
    expect(invalidNameRes.body.errorCode).toBe(
      'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
    );

    const invalidFreeFlagRes = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders)
      .send({ freeSpinEnabled: 'yes' });
    expect(invalidFreeFlagRes.status).toBe(422);
    expect(invalidFreeFlagRes.body.errorCode).toBe(
      'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
    );

    const forbiddenPaidConfigRes = await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders)
      .send({ name: 'Thử bật quay bằng xu', paidSpinEnabled: true });
    expect(forbiddenPaidConfigRes.status).toBe(403);
    expect(forbiddenPaidConfigRes.body.errorCode).toBe(
      'PAID_SPIN_POLICY_NOT_ENABLED',
    );

    const forbiddenPaidWheelRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/wheels')
      .set(adminHeaders)
      .send({
        name: 'Vòng quay thử bật trả xu',
        paidSpinEnabled: true,
        slots: [{ name: 'Trượt', rewardType: 'NONE', probabilityPct: 100 }],
      });
    expect(forbiddenPaidWheelRes.status).toBe(403);
    expect(forbiddenPaidWheelRes.body.errorCode).toBe(
      'PAID_SPIN_POLICY_NOT_ENABLED',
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
        freeSpinEnabled: true,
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

    // Tổng tỉ lệ rơi hiện tại 85%: thêm ô 25% sẽ vượt 100% -> 422 LUCKY_SPIN_TOTAL_PROBABILITY_EXCEEDED
    const overflowSlotRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        name: 'Chúc bạn may mắn lần sau',
        rewardType: 'NONE',
        weight: 25,
        sortOrder: 3,
      });
    expect(overflowSlotRes.status).toBe(422);
    expect(overflowSlotRes.body.errorCode).toBe(
      'LUCKY_SPIN_TOTAL_PROBABILITY_EXCEEDED',
    );

    // Chỉnh sửa rồi xóa ô tạm thời trên DRAFT v2
    const patchTempRes = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/admin/lucky-spin/rewards/${tempSlotRes.body.id}`)
      .set(adminHeaders)
      .send({ name: 'Ô nháp đã sửa', weight: 12.5 });
    expect(patchTempRes.status).toBe(200);
    expect(patchTempRes.body.probabilityWeight).toBe(12.5);

    const patchOverflowRes = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/admin/lucky-spin/rewards/${tempSlotRes.body.id}`)
      .set(adminHeaders)
      .send({ weight: 30 });
    expect(patchOverflowRes.status).toBe(422);
    expect(patchOverflowRes.body.errorCode).toBe(
      'LUCKY_SPIN_TOTAL_PROBABILITY_EXCEEDED',
    );

    // Publish khi tổng tỉ lệ rơi chưa đủ 100% -> 422 LUCKY_SPIN_TOTAL_PROBABILITY_NOT_100
    const notFullPublish = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/publish')
      .set(adminHeaders)
      .send({ configVersion: 2 });
    expect(notFullPublish.status).toBe(422);
    expect(notFullPublish.body.errorCode).toBe(
      'LUCKY_SPIN_TOTAL_PROBABILITY_NOT_100',
    );

    const deleteTempRes = await request(ctx.app.getHttpServer())
      .delete(`/api/v1/admin/lucky-spin/rewards/${tempSlotRes.body.id}`)
      .set(adminHeaders);
    expect(deleteTempRes.status).toBe(200);
    expect(deleteTempRes.body.deleted).toBe(true);
    expect(deleteTempRes.body.remainingActiveWeight).toBe(75);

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
    expect(noneSlotRes.body.totalActiveWeight).toBe(100);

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
    expect(publishRes.body.publishedConfig.paidSpinEnabled).toBe(false);
    expect(publishRes.body.publishedConfig.dailyPaidSpinLimit).toBe(0);
    expect(publishRes.body.publishedConfig.totalActiveWeight).toBe(100);
    expect(publishRes.body.publishedConfig.slots).toHaveLength(4);

    // 6. Runtime công khai lập tức chuyển sang dùng v2 PUBLISHED (luôn tắt paidSpinEnabled)
    const runtimeAfterPublish = await request(ctx.app.getHttpServer()).get(
      '/api/v1/wallet/lucky-spin/config',
    );
    expect(runtimeAfterPublish.status).toBe(200);
    expect(runtimeAfterPublish.body.configVersion).toBe(2);
    expect(runtimeAfterPublish.body.paidSpinEnabled).toBe(false);
    expect(runtimeAfterPublish.body.dailyPaidSpinLimit).toBe(0);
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
        freeSpinEnabled: true,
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

    // 3. Cấu hình gói FREE 10 lượt quay miễn phí/ngày tại subscription_plan rồi chạy 60 lượt FREE trên 6 user
    await ctx.dataSource.manager.query(
      'UPDATE subscription_plan SET tier = $3, name = $4, description = $5, price = $6, billing_cycle_days = $7, trial_days = $8, features = $9::jsonb, is_active = $10, effective_at = $11, updated_by_admin_id = $12, audit_trail = $13::jsonb, version = version + 1, updated_at = $14 WHERE id = $1 AND version = $2',
      [
        1,
        1,
        'FREE',
        'Gói Miễn Phí Thống Kê',
        'Cấu hình 10 lượt quay miễn phí/ngày cho kiểm thử thống kê',
        0,
        30,
        0,
        JSON.stringify({
          max_recipients: 3,
          daily_free_spins: 10,
          bonus_coins: 0,
        }),
        true,
        new Date(),
        1,
        JSON.stringify([]),
        new Date(),
      ],
    );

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
      // Mọi nỗ lực quay bằng xu đều bị từ chối 403 PAID_SPIN_POLICY_NOT_ENABLED
      const rejectedPaid = await request(ctx.app.getHttpServer())
        .post('/api/v1/wallet/lucky-spin')
        .set(uidAuth)
        .send({ userId: uid, mode: 'PAID' });
      expect(rejectedPaid.status).toBe(403);
      expect(rejectedPaid.body.errorCode).toBe('PAID_SPIN_POLICY_NOT_ENABLED');

      // 10 lượt FREE theo hạn mức gói đăng ký
      for (let i = 0; i < 10; i += 1) {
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
        expect(res.body.paidCostCoin).toBe(0);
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
      freeSpinsCount: 60,
      paidSpinsCount: 0,
      totalCoinsRewarded: expectedCoinsRewarded,
      totalPaidSpinCoinsCollected: 0,
      netCoinEmission: expectedCoinsRewarded,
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

    // Lọc theo khoảng ngày fromDate / toDate + mode=FREE (và xác nhận mode=PAID = 0)
    const filteredRangeRes = await request(ctx.app.getHttpServer())
      .get(
        '/api/v1/admin/lucky-spin/statistics?fromDate=2026-05-02&toDate=2026-05-03&mode=FREE',
      )
      .set(adminHeaders);
    expect(filteredRangeRes.status).toBe(200);
    expect(filteredRangeRes.body.summary.freeSpinsCount).toBe(40);
    expect(filteredRangeRes.body.summary.paidSpinsCount).toBe(0);
    expect(filteredRangeRes.body.meta.total).toBe(2);

    const paidFilterRes = await request(ctx.app.getHttpServer())
      .get(
        '/api/v1/admin/lucky-spin/statistics?fromDate=2026-05-02&toDate=2026-05-03&mode=PAID',
      )
      .set(adminHeaders);
    expect(paidFilterRes.status).toBe(200);
    expect(paidFilterRes.body.summary.totalSpins).toBe(0);
    expect(paidFilterRes.body.meta.total).toBe(0);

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

  it('should allow adding, editing, and deleting any slot without fixed slots, auto-create draft when requested, and recalculate all drop percentages to 100%', async () => {
    // 1. Ô #4 mặc định ('EMPTY' trong seed) phải được chuẩn hóa thành 'NONE' trên Admin API
    const initialRewardsRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders);
    expect(initialRewardsRes.status).toBe(200);
    expect(initialRewardsRes.body.totalNormalizedPct).toBe(100);
    const initialSlots = initialRewardsRes.body.slots as Array<{
      id: number;
      rewardType: string;
      probabilityWeight: number;
      normalizedProbabilityPct: number;
    }>;
    expect(initialSlots).toHaveLength(4);
    expect(initialSlots[3].rewardType).toBe('NONE');

    // 2. Xóa trực tiếp ô #4 ("Chúc bạn may mắn lần sau") từ bản v1 PUBLISHED với ?autoCreateDraft=true
    // -> Tự động mở DRAFT v2, xóa bản sao ô #4, tính lại % rơi của 3 ô còn lại [45, 25, 10] => [56.25%, 31.25%, 12.5%] = 100%
    const deleteNoneRes = await request(ctx.app.getHttpServer())
      .delete(
        `/api/v1/admin/lucky-spin/rewards/${initialSlots[3].id}?autoCreateDraft=true`,
      )
      .set(adminHeaders);
    expect(deleteNoneRes.status).toBe(200);
    expect(deleteNoneRes.body.deleted).toBe(true);
    expect(deleteNoneRes.body.autoCreatedDraft).toBe(true);
    expect(deleteNoneRes.body.configVersion).toBe(2);
    expect(deleteNoneRes.body.remainingActiveWeight).toBe(80);
    expect(deleteNoneRes.body.totalNormalizedPct).toBe(100);
    const afterDeleteSlots = deleteNoneRes.body.slots as Array<{
      id: number;
      name: string;
      rewardType: string;
      probabilityWeight: number;
      normalizedProbabilityPct: number;
    }>;
    expect(afterDeleteSlots).toHaveLength(3);
    expect(afterDeleteSlots.map((s) => s.normalizedProbabilityPct)).toEqual([
      56.25, 31.25, 12.5,
    ]);

    // 3. Sửa đổi tự do ô đầu tiên (đổi từ COIN sang EXTRA_SPIN và đặt trọng số chia lẻ [10, 10, 10])
    for (const s of afterDeleteSlots) {
      const patchRes = await request(ctx.app.getHttpServer())
        .patch(`/api/v1/admin/lucky-spin/rewards/${s.id}`)
        .set(adminHeaders)
        .send(
          s.id === afterDeleteSlots[0].id
            ? {
                name: '+2 Lượt quay miễn phí',
                rewardType: 'EXTRA_SPIN',
                extraSpins: 2,
                weight: 10,
              }
            : { weight: 10 },
        );
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.totalNormalizedPct).toBe(100);
    }

    const equalWeightList = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders);
    expect(equalWeightList.status).toBe(200);
    const eqPcts = (
      equalWeightList.body.slots as Array<{ normalizedProbabilityPct: number }>
    ).map((s) => s.normalizedProbabilityPct);
    expect(eqPcts).toEqual([33.34, 33.33, 33.33]);
    expect(Math.round(eqPcts.reduce((sum, p) => sum + p, 0) * 100) / 100).toBe(
      100,
    );

    // 4. Thêm ô quà mới bằng targetProbabilityPct=40% -> ô mới nhận đúng 40%, 3 ô cũ tự cân đối 60% còn lại (20% mỗi ô)
    const addByPctRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        name: '+200 Gift Coin Jackpot',
        rewardType: 'COIN',
        coinAmount: 200,
        targetProbabilityPct: 40,
        sortOrder: 10,
      });
    expect(addByPctRes.status).toBe(201);
    expect(addByPctRes.body.normalizedProbabilityPct).toBe(40);
    expect(addByPctRes.body.totalActiveWeight).toBe(100);
    expect(addByPctRes.body.totalNormalizedPct).toBe(100);
    const rebalancedSlots = addByPctRes.body.slots as Array<{
      id: number;
      normalizedProbabilityPct: number;
    }>;
    expect(rebalancedSlots).toHaveLength(4);
    expect(rebalancedSlots.map((s) => s.normalizedProbabilityPct)).toEqual([
      20, 20, 20, 40,
    ]);

    // 5. Sửa trực tiếp % rơi của ô Jackpot từ 40% lên 55% -> 3 ô còn lại tự động chia đều 45% (15% mỗi ô)
    const patchByPctRes = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/admin/lucky-spin/rewards/${addByPctRes.body.id}`)
      .set(adminHeaders)
      .send({
        targetProbabilityPct: 55,
      });
    expect(patchByPctRes.status).toBe(200);
    expect(patchByPctRes.body.normalizedProbabilityPct).toBe(55);
    expect(patchByPctRes.body.totalNormalizedPct).toBe(100);
    expect(
      (
        patchByPctRes.body.slots as Array<{ normalizedProbabilityPct: number }>
      ).map((s) => s.normalizedProbabilityPct),
    ).toEqual([15, 15, 15, 55]);

    // 6. Xuất bản v2 (không có bất kỳ ô NONE/EMPTY nào) và quay thử thành công
    const publishCustomRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/publish')
      .set(adminHeaders)
      .send({ configVersion: 2 });
    expect(publishCustomRes.status).toBe(200);
    expect(publishCustomRes.body.publishedConfig.slots).toHaveLength(4);
    expect(publishCustomRes.body.publishedConfig.totalNormalizedPct).toBe(100);

    const spinRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set(userHeaders)
      .send({ userId: USER_7.id, mode: 'FREE' });
    expect(spinRes.status).toBe(200);
    expect(spinRes.body.configVersion).toBe(2);
    expect(['COIN', 'EXTRA_SPIN']).toContain(spinRes.body.rewardType);
  });

  it('should create up to 4 complete draft wheels with all slots, cap total probability at 100% and publish exactly one wheel', async () => {
    const buildWheel = (
      name: string,
      pcts: number[],
    ): Record<string, unknown> => ({
      name,
      dailyFreeSpins: 2,
      slots: pcts.map((pct, idx) =>
        idx === pcts.length - 1
          ? {
              name: 'Chúc bạn may mắn lần sau',
              rewardType: 'NONE',
              probabilityPct: pct,
            }
          : {
              name: `+${(idx + 1) * 10} Gift Coin`,
              rewardType: 'COIN',
              coinAmount: (idx + 1) * 10,
              probabilityPct: pct,
            },
      ),
    });

    // 1. Tổng tỉ lệ rơi vượt 100% -> 422, không tạo vòng quay nào
    const overflowRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/wheels')
      .set(adminHeaders)
      .send(buildWheel('Vòng quay vượt 100%', [60, 30, 20]));
    expect(overflowRes.status).toBe(422);
    expect(overflowRes.body.errorCode).toBe(
      'LUCKY_SPIN_TOTAL_PROBABILITY_EXCEEDED',
    );

    // Thiếu danh sách ô thưởng / thiếu tỉ lệ -> 422
    const noSlotsRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/wheels')
      .set(adminHeaders)
      .send({ name: 'Vòng quay rỗng', slots: [] });
    expect(noSlotsRes.status).toBe(422);
    expect(noSlotsRes.body.errorCode).toBe('INVALID_LUCKY_SPIN_WHEEL_SLOTS');

    const missingPctRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/wheels')
      .set(adminHeaders)
      .send({
        name: 'Vòng quay thiếu tỉ lệ',
        slots: [{ name: 'Trượt', rewardType: 'NONE' }],
      });
    expect(missingPctRes.status).toBe(422);
    expect(missingPctRes.body.errorCode).toBe('INVALID_LUCKY_SPIN_WEIGHT');

    // 2. Thêm 4 vòng quay hoàn chỉnh (mỗi vòng thêm toàn bộ ô thưởng trong 1 request)
    const wheelSpecs: Array<{ name: string; pcts: number[] }> = [
      { name: 'Vòng quay A', pcts: [50, 30, 20] },
      { name: 'Vòng quay B', pcts: [40, 25, 15, 20] },
      { name: 'Vòng quay C', pcts: [45, 45] },
      { name: 'Vòng quay D (chưa đủ 100%)', pcts: [30, 20, 10] },
    ];
    const createdVersions: number[] = [];
    for (const spec of wheelSpecs) {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/v1/admin/lucky-spin/wheels')
        .set(adminHeaders)
        .send(buildWheel(spec.name, spec.pcts));
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('DRAFT');
      expect(res.body.name).toBe(spec.name);
      expect(res.body.slots).toHaveLength(spec.pcts.length);
      expect(
        (res.body.slots as Array<{ probabilityWeight: number }>).map(
          (s) => s.probabilityWeight,
        ),
      ).toEqual(spec.pcts);
      createdVersions.push(Number(res.body.configVersion));
    }
    expect(createdVersions).toEqual([2, 3, 4, 5]);

    // Vòng quay thứ 5 -> 409 vượt giới hạn 4 vòng quay nháp
    const fifthRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/wheels')
      .set(adminHeaders)
      .send(buildWheel('Vòng quay E', [100]));
    expect(fifthRes.status).toBe(409);
    expect(fifthRes.body.errorCode).toBe(
      'LUCKY_SPIN_DRAFT_WHEEL_LIMIT_REACHED',
    );

    const overview = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders);
    expect(overview.status).toBe(200);
    expect(overview.body.maxDraftWheels).toBe(4);
    expect(overview.body.maxTotalProbabilityPct).toBe(100);
    expect(
      (overview.body.draftConfigs as Array<{ configVersion: number }>).map(
        (c) => c.configVersion,
      ),
    ).toEqual([5, 4, 3, 2]);
    expect(overview.body.publishedConfig.configVersion).toBe(1);

    // 3. Thêm ô vào đúng vòng quay C (configVersion=4) nhưng làm tổng vượt 100% -> 422
    const addOverflowRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        configVersion: 4,
        name: '+5 Gift Coin',
        rewardType: 'COIN',
        coinAmount: 5,
        weight: 15,
      });
    expect(addOverflowRes.status).toBe(422);
    expect(addOverflowRes.body.errorCode).toBe(
      'LUCKY_SPIN_TOTAL_PROBABILITY_EXCEEDED',
    );

    const addToCRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders)
      .send({
        configVersion: 4,
        name: '+5 Gift Coin',
        rewardType: 'COIN',
        coinAmount: 5,
        weight: 10,
      });
    expect(addToCRes.status).toBe(201);
    expect(addToCRes.body.configVersion).toBe(4);
    expect(addToCRes.body.totalActiveWeight).toBe(100);

    // 4. Có nhiều vòng quay nháp -> publish bắt buộc chỉ định configVersion
    const ambiguousPublish = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/publish')
      .set(adminHeaders)
      .send({});
    expect(ambiguousPublish.status).toBe(409);
    expect(ambiguousPublish.body.errorCode).toBe(
      'LUCKY_SPIN_DRAFT_VERSION_REQUIRED',
    );

    // Vòng quay D mới đạt 60% -> không được xuất bản
    const publishD = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/publish')
      .set(adminHeaders)
      .send({ configVersion: 5 });
    expect(publishD.status).toBe(422);
    expect(publishD.body.errorCode).toBe(
      'LUCKY_SPIN_TOTAL_PROBABILITY_NOT_100',
    );

    // 5. Xuất bản vòng quay B -> chỉ duy nhất B PUBLISHED, v1 ARCHIVED, các vòng quay nháp khác giữ nguyên
    const publishB = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/publish')
      .set(adminHeaders)
      .send({ configVersion: 3 });
    expect(publishB.status).toBe(200);
    expect(publishB.body.publishedConfig.configVersion).toBe(3);
    expect(publishB.body.archivedConfigVersion).toBe(1);

    const publishA = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/publish')
      .set(adminHeaders)
      .send({ configVersion: 2 });
    expect(publishA.status).toBe(200);
    expect(publishA.body.publishedConfig.configVersion).toBe(2);
    expect(publishA.body.archivedConfigVersion).toBe(3);

    const afterPublish = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders);
    const statuses = (
      afterPublish.body.history as Array<{
        configVersion: number;
        status: string;
      }>
    )
      .map((c) => `${c.configVersion}:${c.status}`)
      .sort();
    expect(statuses).toEqual([
      '1:ARCHIVED',
      '2:PUBLISHED',
      '3:ARCHIVED',
      '4:DRAFT',
      '5:DRAFT',
    ]);

    const runtimeConfig = await request(ctx.app.getHttpServer()).get(
      '/api/v1/wallet/lucky-spin/config',
    );
    expect(runtimeConfig.status).toBe(200);
    expect(runtimeConfig.body.configVersion).toBe(2);
    expect(runtimeConfig.body.slots).toHaveLength(3);

    // 6. Xóa vòng quay nháp D VÀ xóa được cả vòng quay đang xuất bản A (kể cả sau khi đã có lượt quay)
    const spinBeforeDelete = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/lucky-spin')
      .set(userHeaders)
      .send({ userId: USER_7.id, mode: 'FREE' });
    expect(spinBeforeDelete.status).toBe(200);
    expect(spinBeforeDelete.body.configVersion).toBe(2);

    const deleteD = await request(ctx.app.getHttpServer())
      .delete('/api/v1/admin/lucky-spin/wheels/5')
      .set(adminHeaders);
    expect(deleteD.status).toBe(200);
    expect(deleteD.body).toEqual({
      deleted: true,
      configVersion: 5,
      deletedSlotsCount: 3,
    });

    const rewardsOfDeleted = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/lucky-spin/rewards?configVersion=5')
      .set(adminHeaders);
    expect(rewardsOfDeleted.status).toBe(404);

    const deletePublished = await request(ctx.app.getHttpServer())
      .delete('/api/v1/admin/lucky-spin/wheels/2')
      .set(adminHeaders);
    expect(deletePublished.status).toBe(200);
    expect(deletePublished.body).toEqual({
      deleted: true,
      configVersion: 2,
      deletedSlotsCount: 3,
    });

    const afterDeletePublished = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders);
    expect(afterDeletePublished.status).toBe(200);
    expect(afterDeletePublished.body.publishedConfig).toBeNull();
    expect(
      (
        afterDeletePublished.body.draftConfigs as Array<{
          configVersion: number;
        }>
      ).map((c) => c.configVersion),
    ).toEqual([4]);

    const deleteMissing = await request(ctx.app.getHttpServer())
      .delete('/api/v1/admin/lucky-spin/wheels/99')
      .set(adminHeaders);
    expect(deleteMissing.status).toBe(404);
    expect(deleteMissing.body.errorCode).toBe('LUCKY_SPIN_CONFIG_NOT_FOUND');
  });

  it('should allow deleting the sole default published wheel without resurrecting it and allow creating a new wheel afterwards', async () => {
    const deleteV1 = await request(ctx.app.getHttpServer())
      .delete('/api/v1/admin/lucky-spin/wheels/1')
      .set(adminHeaders);
    expect(deleteV1.status).toBe(200);
    expect(deleteV1.body).toEqual({
      deleted: true,
      configVersion: 1,
      deletedSlotsCount: 4,
    });

    const overviewAfter = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/lucky-spin/config')
      .set(adminHeaders);
    expect(overviewAfter.status).toBe(200);
    expect(overviewAfter.body.publishedConfig).toBeNull();
    expect(overviewAfter.body.draftConfigs).toEqual([]);
    expect(overviewAfter.body.history).toEqual([]);

    const rewardsAfter = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/lucky-spin/rewards')
      .set(adminHeaders);
    expect(rewardsAfter.status).toBe(200);
    expect(rewardsAfter.body.slots).toEqual([]);

    const publicRuntimeWhenEmpty = await request(ctx.app.getHttpServer()).get(
      '/api/v1/wallet/lucky-spin/config',
    );
    expect(publicRuntimeWhenEmpty.status).toBe(422);
    expect(publicRuntimeWhenEmpty.body.errorCode).toBe(
      'LUCKY_SPIN_CONFIG_INVALID_WEIGHTS',
    );

    const createV2 = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/lucky-spin/wheels')
      .set(adminHeaders)
      .send({
        name: 'Vòng quay mới v2 sau khi xóa v1',
        slots: [
          {
            name: '+15 Gift Coin',
            rewardType: 'COIN',
            coinAmount: 15,
            probabilityPct: 100,
          },
        ],
      });
    expect(createV2.status).toBe(201);
    expect(createV2.body.configVersion).toBe(2);
  });
});
