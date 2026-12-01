import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  USER_7,
} from '../../billing-test-app';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';

const USER_8 = { id: 8, role: { id: 2 }, sessionId: 8 };

describe('Voucher User Browse / Redeem / My & Anti-Oversell (M10 - Prompt 32)', () => {
  let app: INestApplication;
  let dataSource: DataSource;

  beforeEach(async () => {
    dataSource = createInMemoryWalletDataSource([
      {
        user_id: USER_7.id,
        coin_balance: 500,
        available_coin: 500,
        locked_coin: 0,
        current_streak: 1,
        last_checkin_date: null,
      },
      {
        user_id: USER_8.id,
        coin_balance: 500,
        available_coin: 500,
        locked_coin: 0,
        current_streak: 1,
        last_checkin_date: null,
      },
    ]);

    const ctx = await createBillingTestApp({
      imports: [WalletModule],
      dataSource,
      env: {
        BILLING_VOUCHER_ENCRYPTION_KEY:
          'voucher-aes-256-gcm-secret-passphrase-for-test-2026',
      },
    });
    app = ctx.app;
  });

  afterEach(async () => {
    await app.close();
  });

  async function seedActiveVoucherWithCodes(options: {
    codePrefix?: string;
    title?: string;
    costCoin?: number;
    maxPerUser?: number;
    codes: string[];
  }): Promise<{ voucherId: string }> {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    const now = Date.now();

    const createRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: options.codePrefix ?? 'GMV50',
        title: options.title ?? 'Voucher Giảm 50.000đ Quà Tặng Sinh Nhật',
        description: 'Áp dụng cho đơn hàng quà tặng từ 200.000đ',
        sourceType: 'INTERNAL',
        partnerName: 'GiftMatch Store',
        costCoin: options.costCoin ?? 100,
        quantity: Math.max(10, options.codes.length),
        maxPerUser: options.maxPerUser ?? 2,
        validFrom: new Date(now - 3600_000).toISOString(),
        validUntil: new Date(now + 30 * 86400_000).toISOString(),
        benefit: { discountType: 'FIXED_VND', discountValueVnd: 50000 },
        conditions: { minOrderVnd: 200000, stackable: false },
        status: 'ACTIVE',
      })
      .expect(200);

    const voucherId = String((createRes.body as { id: string }).id);

    if (options.codes.length > 0) {
      await request(httpServer)
        .post(`/api/v1/admin/vouchers/${voucherId}/codes/import`)
        .set('Authorization', bearer(ADMIN_1))
        .send({
          codes: options.codes,
          sourceBatchRef: 'BATCH-P32-TEST',
        })
        .expect(200);
    }

    return { voucherId };
  }

  it('should not oversell', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    // 1. Tạo chiến dịch chỉ có duy nhất 1 mã khả dụng trong kho
    const { voucherId } = await seedActiveVoucherWithCodes({
      codePrefix: 'LAST1',
      title: 'Voucher Duy Nhất 1 Mã Cuối Cùng',
      costCoin: 120,
      maxPerUser: 2,
      codes: ['LAST1-ONLY9999'],
    });

    // 2. Hai người dùng (USER_7 và USER_8) gửi đồng thời yêu cầu đổi mã cuối cùng
    const [res7, res8] = await Promise.all([
      request(httpServer)
        .post(`/api/v1/vouchers/${voucherId}/redeem`)
        .set('Authorization', bearer(USER_7))
        .set('Idempotency-Key', 'race-u7-last-code')
        .send({}),
      request(httpServer)
        .post(`/api/v1/vouchers/${voucherId}/redeem`)
        .set('Authorization', bearer(USER_8))
        .set('Idempotency-Key', 'race-u8-last-code')
        .send({}),
    ]);

    const statuses = [res7.status, res8.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const winnerRes = res7.status === 200 ? res7 : res8;
    const loserRes = res7.status === 200 ? res8 : res7;
    const winnerUser = res7.status === 200 ? USER_7 : USER_8;
    const loserUser = res7.status === 200 ? USER_8 : USER_7;

    expect(
      (
        winnerRes.body as {
          maskedCode: string;
          remainingAvailableQuantity: number;
          walletBalance: { availableCoin: number };
        }
      ).maskedCode,
    ).toBe('********9999');
    expect(
      (
        winnerRes.body as {
          remainingAvailableQuantity: number;
        }
      ).remainingAvailableQuantity,
    ).toBe(0);
    expect(
      (
        winnerRes.body as {
          walletBalance: { availableCoin: number };
        }
      ).walletBalance.availableCoin,
    ).toBe(380);

    expect((loserRes.body as { errorCode: string }).errorCode).toBe(
      'VOUCHER_OUT_OF_STOCK',
    );

    // Người thua cuộc trong race tuyệt đối không bị trừ Coin
    const loserWalletRows: Array<{
      coin_balance: number;
      available_coin: number;
    }> = await dataSource.manager.query(
      'SELECT user_id, coin_balance, locked_coin, available_coin FROM user_wallet WHERE user_id = $1',
      [loserUser.id],
    );
    expect(Number(loserWalletRows[0]?.available_coin)).toBe(500);

    const winnerWalletRows: Array<{
      coin_balance: number;
      available_coin: number;
    }> = await dataSource.manager.query(
      'SELECT user_id, coin_balance, locked_coin, available_coin FROM user_wallet WHERE user_id = $1',
      [winnerUser.id],
    );
    expect(Number(winnerWalletRows[0]?.available_coin)).toBe(380);

    // 3. Kiểm tra tích hợp nguyên tử với Vòng quay may mắn (rewardType = 'VOUCHER')
    const { voucherId: spinVoucherId } = await seedActiveVoucherWithCodes({
      codePrefix: 'SPIN_VCH_20',
      title: 'Voucher Vòng Quay May Mắn 20%',
      costCoin: 100,
      maxPerUser: 5,
      codes: ['SPINVCH-LUCKY77A'],
    });

    await dataSource.manager.query(
      'UPDATE lucky_spin_reward SET is_active = FALSE',
      [],
    );
    await dataSource.manager.query(
      `INSERT INTO lucky_spin_reward (config_version, name, reward_type, coin_amount, extra_spins, voucher_campaign_code, probability_weight, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [1, 'Trúng Voucher 20%', 'VOUCHER', 0, 0, 'SPIN_VCH_20', 100, true],
    );

    const spinRes = await request(httpServer)
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_8))
      .set('Idempotency-Key', 'lucky-spin-voucher-u8-01')
      .send({ userId: USER_8.id, mode: 'FREE' })
      .expect(200);

    const spinBody = spinRes.body as {
      rewardType: string;
      voucherReward?: {
        userVoucherId: string;
        voucherId: string;
        codePrefix: string;
        maskedCode: string;
      };
    };
    expect(spinBody.rewardType).toBe('VOUCHER');
    expect(spinBody.voucherReward).toBeDefined();
    expect(spinBody.voucherReward?.voucherId).toBe(spinVoucherId);
    expect(spinBody.voucherReward?.codePrefix).toBe('SPIN_VCH_20');
    expect(spinBody.voucherReward?.maskedCode).toBe('********Y77A');
  });

  it('should rollback deduction on issue failure', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    const { voucherId } = await seedActiveVoucherWithCodes({
      codePrefix: 'RBK100',
      title: 'Voucher Kiểm Thử Rollback Nguyên Tử',
      costCoin: 150,
      maxPerUser: 2,
      codes: ['RBK100-CODE1111'],
    });

    // 1. Khi phát hành mã gặp lỗi sau bước trừ Coin -> toàn bộ transaction phải rollback
    const failRes = await request(httpServer)
      .post(`/api/v1/vouchers/${voucherId}/redeem`)
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'redeem-rbk-fail-01')
      .send({
        simulateIssueFailure: true,
      })
      .expect(409);

    expect((failRes.body as { errorCode: string }).errorCode).toBe(
      'VOUCHER_ISSUE_ATOMIC_FAILURE',
    );

    // Số dư ví của USER_7 vẫn nguyên vẹn 500 Coin (không bị mất 150 Coin)
    const walletAfterFail: Array<{
      coin_balance: number;
      available_coin: number;
    }> = await dataSource.manager.query(
      'SELECT user_id, coin_balance, locked_coin, available_coin FROM user_wallet WHERE user_id = $1',
      [USER_7.id],
    );
    expect(Number(walletAfterFail[0]?.coin_balance)).toBe(500);
    expect(Number(walletAfterFail[0]?.available_coin)).toBe(500);

    // Tồn kho voucher vẫn còn nguyên 1 mã AVAILABLE
    const detailAfterFail = await request(httpServer)
      .get(`/api/v1/vouchers/${voucherId}`)
      .expect(200);
    expect(
      (detailAfterFail.body as { availableQuantity: number }).availableQuantity,
    ).toBe(1);

    // Danh sách voucher của USER_7 vẫn trống (0 bản ghi)
    const myVouchersAfterFail = await request(httpServer)
      .get('/api/v1/vouchers/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(
      (myVouchersAfterFail.body as { items: unknown[] }).items,
    ).toHaveLength(0);

    // 2. Kiểm tra từ chối 400 INSUFFICIENT_COIN_BALANCE khi giá đổi vượt quá số dư ví
    const { voucherId: expensiveVoucherId } = await seedActiveVoucherWithCodes({
      codePrefix: 'VIP999',
      title: 'Voucher VIP 999 Coin',
      costCoin: 999,
      maxPerUser: 1,
      codes: ['VIP999-CODE2222'],
    });

    const insufficientRes = await request(httpServer)
      .post(`/api/v1/vouchers/${expensiveVoucherId}/redeem`)
      .set('Authorization', bearer(USER_7))
      .send({})
      .expect(400);

    expect((insufficientRes.body as { errorCode: string }).errorCode).toBe(
      'INSUFFICIENT_COIN_BALANCE',
    );
  });

  it('should replay', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    const { voucherId } = await seedActiveVoucherWithCodes({
      codePrefix: 'RPL50',
      title: 'Voucher Kiểm Thử Idempotent Replay',
      costCoin: 100,
      maxPerUser: 2,
      codes: ['RPL50-CODEAAAA', 'RPL50-CODEBBBB'],
    });
    const { voucherId: secondVoucherId } = await seedActiveVoucherWithCodes({
      codePrefix: 'RPL80',
      title: 'Voucher Khác Để Kiểm Tra Xung Đột Key',
      costCoin: 80,
      maxPerUser: 2,
      codes: ['RPL80-CODECCCC'],
    });

    // 1. Lần gọi đầu tiên với Idempotency-Key -> trừ 100 Coin và cấp phát 1 mã
    const firstRes = await request(httpServer)
      .post(`/api/v1/vouchers/${voucherId}/redeem`)
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'idem-voucher-u7-key-01')
      .send({})
      .expect(200);

    const firstBody = firstRes.body as {
      userVoucherId: string;
      voucherCodeId: string;
      maskedCode: string;
      costCoinPaid: number;
      idempotentReplay: boolean;
      walletBalance: { availableCoin: number };
      remainingAvailableQuantity: number;
    };
    expect(firstBody.idempotentReplay).toBe(false);
    expect(firstBody.costCoinPaid).toBe(100);
    expect(firstBody.walletBalance.availableCoin).toBe(400);
    expect(firstBody.remainingAvailableQuantity).toBe(1);

    // 2. Gửi lại cùng Idempotency-Key -> trả về đúng kết quả cũ (idempotentReplay = true), KHÔNG trừ Coin lần 2, KHÔNG tốn thêm mã
    const replayRes = await request(httpServer)
      .post(`/api/v1/vouchers/${voucherId}/redeem`)
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'idem-voucher-u7-key-01')
      .send({})
      .expect(200);

    const replayBody = replayRes.body as typeof firstBody;
    expect(replayBody.idempotentReplay).toBe(true);
    expect(replayBody.userVoucherId).toBe(firstBody.userVoucherId);
    expect(replayBody.voucherCodeId).toBe(firstBody.voucherCodeId);
    expect(replayBody.maskedCode).toBe(firstBody.maskedCode);
    expect(replayBody.walletBalance.availableCoin).toBe(400);
    expect(replayBody.remainingAvailableQuantity).toBe(1);

    // 3. Dùng lại cùng Idempotency-Key cho một voucherId khác -> từ chối 409 IDEMPOTENCY_KEY_PAYLOAD_CONFLICT
    const conflictRes = await request(httpServer)
      .post(`/api/v1/vouchers/${secondVoucherId}/redeem`)
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'idem-voucher-u7-key-01')
      .send({})
      .expect(409);

    expect((conflictRes.body as { errorCode: string }).errorCode).toBe(
      'IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
    );
  });

  it('should deny other user code', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    const secretPlainCode = 'GMVSEC-2026-9F8E7D6C';
    const { voucherId } = await seedActiveVoucherWithCodes({
      codePrefix: 'GMVSEC',
      title: 'Voucher Bảo Mật Mã Độc Quyền',
      costCoin: 100,
      maxPerUser: 1,
      codes: [secretPlainCode],
    });

    // 1. Danh sách công khai GET /api/v1/vouchers và chi tiết công khai GET /api/v1/vouchers/:id tuyệt đối KHÔNG lộ mã gốc
    const publicListRes = await request(httpServer)
      .get('/api/v1/vouchers')
      .expect(200);
    expect(JSON.stringify(publicListRes.body)).not.toContain(secretPlainCode);
    expect(JSON.stringify(publicListRes.body)).not.toContain('7D6C');

    const publicDetailRes = await request(httpServer)
      .get(`/api/v1/vouchers/${voucherId}`)
      .expect(200);
    expect(JSON.stringify(publicDetailRes.body)).not.toContain(secretPlainCode);

    // 2. USER_7 đổi voucher thành công
    const redeemRes = await request(httpServer)
      .post(`/api/v1/vouchers/${voucherId}/redeem`)
      .set('Authorization', bearer(USER_7))
      .send({})
      .expect(200);

    const user7VoucherId = String(
      (redeemRes.body as { userVoucherId: string }).userVoucherId,
    );
    expect((redeemRes.body as { maskedCode: string }).maskedCode).toBe(
      '********7D6C',
    );
    expect((redeemRes.body as { code: string | null }).code).toBeNull();

    // 3. GET /api/v1/vouchers/me mặc định chỉ hiển thị maskedCode (code = null)
    const myDefaultRes = await request(httpServer)
      .get('/api/v1/vouchers/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);

    const myDefaultItems = (
      myDefaultRes.body as {
        items: Array<{
          userVoucherId: string;
          maskedCode: string;
          code: string | null;
          codeRevealed: boolean;
        }>;
      }
    ).items;
    expect(myDefaultItems).toHaveLength(1);
    expect(myDefaultItems[0].maskedCode).toBe('********7D6C');
    expect(myDefaultItems[0].code).toBeNull();
    expect(myDefaultItems[0].codeRevealed).toBe(false);

    // 4. Chính chủ USER_7 yêu cầu revealCode=true trên chi tiết voucher -> giải mã thành công mã đầy đủ
    const ownerRevealRes = await request(httpServer)
      .get(`/api/v1/vouchers/${user7VoucherId}?revealCode=true`)
      .set('Authorization', bearer(USER_7))
      .expect(200);

    expect(
      (ownerRevealRes.body as { code: string; codeRevealed: boolean }).code,
    ).toBe(secretPlainCode);
    expect(
      (ownerRevealRes.body as { codeRevealed: boolean }).codeRevealed,
    ).toBe(true);

    // 5. Người dùng khác (USER_8) cố tình xem hoặc giải mã userVoucherId của USER_7 -> bị chặn 403 FORBIDDEN_VOUCHER_CODE_ACCESS
    const otherUserDirectRes = await request(httpServer)
      .get(`/api/v1/vouchers/${user7VoucherId}?revealCode=true`)
      .set('Authorization', bearer(USER_8))
      .expect(403);

    expect((otherUserDirectRes.body as { errorCode: string }).errorCode).toBe(
      'FORBIDDEN_VOUCHER_CODE_ACCESS',
    );
    expect(JSON.stringify(otherUserDirectRes.body)).not.toContain(
      secretPlainCode,
    );

    // 6. USER_8 gọi GET /api/v1/vouchers/:voucherId?userVoucherId=<user7VoucherId>&revealCode=true -> bị chặn 403 FORBIDDEN_VOUCHER_CODE_ACCESS
    const otherUserQueryRes = await request(httpServer)
      .get(
        `/api/v1/vouchers/${voucherId}?userVoucherId=${user7VoucherId}&revealCode=true`,
      )
      .set('Authorization', bearer(USER_8))
      .expect(403);

    expect((otherUserQueryRes.body as { errorCode: string }).errorCode).toBe(
      'FORBIDDEN_VOUCHER_CODE_ACCESS',
    );
    expect(JSON.stringify(otherUserQueryRes.body)).not.toContain(
      secretPlainCode,
    );

    // 7. USER_8 gọi GET /api/v1/vouchers/:voucherId?revealCode=true khi chưa sở hữu voucher -> bị chặn 403 FORBIDDEN_VOUCHER_CODE_ACCESS
    const nonOwnerCampaignRevealRes = await request(httpServer)
      .get(`/api/v1/vouchers/${voucherId}?revealCode=true`)
      .set('Authorization', bearer(USER_8))
      .expect(403);

    expect(
      (nonOwnerCampaignRevealRes.body as { errorCode: string }).errorCode,
    ).toBe('FORBIDDEN_VOUCHER_CODE_ACCESS');

    // 8. USER_8 cố tình truyền ?userId=7 vào GET /api/v1/vouchers/me -> bị chặn 403 (chống IDOR)
    await request(httpServer)
      .get(`/api/v1/vouchers/me?userId=${USER_7.id}`)
      .set('Authorization', bearer(USER_8))
      .expect(403);
  });

  it('should issue the shared promo code to multiple users on SINGLE_CODE vouchers while enforcing quotas', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    const now = Date.now();
    const sharedPlainCode = 'GMV-ONE4ALL-7788';

    // 1. Admin tạo ưu đãi SINGLE_CODE với hạn ngạch 2 lượt, maxPerUser = 1 (không cần import kho mã)
    const createRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'GMVALL',
        title: 'Ưu Đãi Dùng Chung Một Mã Duy Nhất',
        sourceType: 'INTERNAL',
        codeMode: 'SINGLE_CODE',
        singleCode: sharedPlainCode,
        costCoin: 100,
        quantity: 2,
        maxPerUser: 1,
        validFrom: new Date(now - 3600_000).toISOString(),
        validUntil: new Date(now + 30 * 86400_000).toISOString(),
        benefit: { discountType: 'PERCENT', discountValue: 15 },
        conditions: { minOrderVnd: 150000 },
        status: 'ACTIVE',
      })
      .expect(200);

    const voucherId = String((createRes.body as { id: string }).id);

    // 2. Danh sách công khai hiển thị còn hàng (availableQuantity = 2) và không lộ mã gốc hay 4 ký tự cuối
    const publicRes = await request(httpServer)
      .get('/api/v1/vouchers')
      .expect(200);
    expect(JSON.stringify(publicRes.body)).not.toContain(sharedPlainCode);
    expect(JSON.stringify(publicRes.body)).not.toContain('7788');
    expect(JSON.stringify(publicRes.body)).not.toContain('__voucherCodePolicy');

    // 3. USER_7 đổi lượt thứ 1 -> nhận mã đã che ********7788 và giải mã đúng mã chung
    const redeem7 = await request(httpServer)
      .post(`/api/v1/vouchers/${voucherId}/redeem`)
      .set('Authorization', bearer(USER_7))
      .send({})
      .expect(200);
    const u7VoucherId = String(
      (redeem7.body as { userVoucherId: string }).userVoucherId,
    );
    expect((redeem7.body as { maskedCode: string }).maskedCode).toBe(
      '********7788',
    );
    expect(
      (redeem7.body as { remainingAvailableQuantity: number })
        .remainingAvailableQuantity,
    ).toBe(1);

    const reveal7 = await request(httpServer)
      .get(`/api/v1/vouchers/${u7VoucherId}?revealCode=true`)
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect((reveal7.body as { code: string }).code).toBe(sharedPlainCode);

    // 4. USER_7 đổi thêm lần 2 -> bị chặn 409 VOUCHER_USER_QUOTA_EXCEEDED (maxPerUser = 1)
    const quota7 = await request(httpServer)
      .post(`/api/v1/vouchers/${voucherId}/redeem`)
      .set('Authorization', bearer(USER_7))
      .send({})
      .expect(409);
    expect((quota7.body as { errorCode: string }).errorCode).toBe(
      'VOUCHER_USER_QUOTA_EXCEEDED',
    );

    // 5. USER_8 đổi lượt thứ 2 -> nhận cùng mã chung ********7788, remainingAvailableQuantity = 0
    const redeem8 = await request(httpServer)
      .post(`/api/v1/vouchers/${voucherId}/redeem`)
      .set('Authorization', bearer(USER_8))
      .send({})
      .expect(200);
    const u8VoucherId = String(
      (redeem8.body as { userVoucherId: string }).userVoucherId,
    );
    expect(
      (redeem8.body as { remainingAvailableQuantity: number })
        .remainingAvailableQuantity,
    ).toBe(0);

    const reveal8 = await request(httpServer)
      .get(`/api/v1/vouchers/${u8VoucherId}?revealCode=true`)
      .set('Authorization', bearer(USER_8))
      .expect(200);
    expect((reveal8.body as { code: string }).code).toBe(sharedPlainCode);

    // 6. Sau khi đã phát hành (issuedCount > 0), khóa sửa đổi singleCode và codeMode -> 409 VOUCHER_COMMITTED_TERMS_IMMUTABLE
    const mutateSingleCodeRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${voucherId}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        singleCode: 'GMV-OTHER-9999',
      })
      .expect(409);
    expect((mutateSingleCodeRes.body as { errorCode: string }).errorCode).toBe(
      'VOUCHER_COMMITTED_TERMS_IMMUTABLE',
    );
  });

  it('should list both exchanged and lucky-spin reward vouchers with channel filter, search, and vault summary', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    // 1. Tạo 1 voucher đổi bằng xu và 1 voucher thưởng Vòng quay may mắn
    const { voucherId: exchangeVoucherId } = await seedActiveVoucherWithCodes({
      codePrefix: 'EXCH50',
      title: 'Voucher Đổi Xu Giảm 50.000đ Highlands',
      costCoin: 100,
      maxPerUser: 2,
      codes: ['EXCH50-CODE1234'],
    });
    const { voucherId: spinVoucherId } = await seedActiveVoucherWithCodes({
      codePrefix: 'SPINWIN',
      title: 'Voucher Trúng Thưởng Vòng Quay Giảm 30%',
      costCoin: 200,
      maxPerUser: 3,
      codes: ['SPINWIN-LUCKY888'],
    });

    // 2. USER_7 đổi 1 voucher bằng xu
    const redeemRes = await request(httpServer)
      .post(`/api/v1/vouchers/${exchangeVoucherId}/redeem`)
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'vault-exchange-u7-01')
      .send({})
      .expect(200);
    const exchangedUserVoucherId = String(
      (redeemRes.body as { userVoucherId: string }).userVoucherId,
    );

    // 3. USER_7 quay trúng 1 voucher từ Vòng quay may mắn
    await dataSource.manager.query(
      'UPDATE lucky_spin_reward SET is_active = FALSE',
      [],
    );
    await dataSource.manager.query(
      `INSERT INTO lucky_spin_reward (config_version, name, reward_type, coin_amount, extra_spins, voucher_id, voucher_campaign_code, probability_weight, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        1,
        'Trúng Voucher Vòng Quay 30%',
        'VOUCHER',
        0,
        0,
        spinVoucherId,
        'SPINWIN',
        100,
        true,
      ],
    );

    const spinRes = await request(httpServer)
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'vault-spin-u7-01')
      .send({ userId: USER_7.id, mode: 'FREE' })
      .expect(200);
    const wonUserVoucherId = String(
      (spinRes.body as { voucherReward?: { userVoucherId: string } })
        .voucherReward?.userVoucherId,
    );

    // 4. GET /api/v1/vouchers/me (không truyền channel) phải trả về CẢ 2 voucher kèm summary chính xác
    const allRes = await request(httpServer)
      .get('/api/v1/vouchers/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);

    const allBody = allRes.body as {
      items: Array<{
        userVoucherId: string;
        channel: string;
        costCoinPaid: number;
        partnerName: string | null;
        sourceType: string;
        maskedCode: string;
        code: string | null;
      }>;
      summary: {
        totalAll: number;
        exchangedCount: number;
        rewardWonCount: number;
        usableCount: number;
        usedCount: number;
        expiredCount: number;
      };
    };
    expect(allBody.items).toHaveLength(2);
    expect(allBody.summary).toEqual({
      totalAll: 2,
      exchangedCount: 1,
      rewardWonCount: 1,
      usableCount: 2,
      usedCount: 0,
      expiredCount: 0,
    });
    expect(allBody.items.every((item) => item.code === null)).toBe(true);
    expect(
      allBody.items.every((item) => item.partnerName === 'GiftMatch Store'),
    ).toBe(true);

    // 5. Lọc riêng channel=WALLET_EXCHANGE -> chỉ trả voucher đã đổi bằng xu
    const exchangedOnlyRes = await request(httpServer)
      .get('/api/v1/vouchers/me?channel=WALLET_EXCHANGE')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    const exchangedOnlyItems = (
      exchangedOnlyRes.body as {
        items: Array<{
          userVoucherId: string;
          channel: string;
          costCoinPaid: number;
        }>;
      }
    ).items;
    expect(exchangedOnlyItems).toHaveLength(1);
    expect(exchangedOnlyItems[0].userVoucherId).toBe(exchangedUserVoucherId);
    expect(exchangedOnlyItems[0].channel).toBe('WALLET_EXCHANGE');
    expect(exchangedOnlyItems[0].costCoinPaid).toBe(100);

    // 6. Lọc riêng channel=LUCKY_SPIN -> chỉ trả voucher trúng thưởng
    const wonOnlyRes = await request(httpServer)
      .get('/api/v1/vouchers/me?channel=LUCKY_SPIN')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    const wonOnlyItems = (
      wonOnlyRes.body as {
        items: Array<{
          userVoucherId: string;
          channel: string;
          costCoinPaid: number;
        }>;
      }
    ).items;
    expect(wonOnlyItems).toHaveLength(1);
    expect(wonOnlyItems[0].userVoucherId).toBe(wonUserVoucherId);
    expect(wonOnlyItems[0].channel).toBe('LUCKY_SPIN');
    expect(wonOnlyItems[0].costCoinPaid).toBe(0);

    // 7. Tìm kiếm theo từ khóa search=Highlands -> chỉ khớp voucher đổi xu Highlands
    const searchRes = await request(httpServer)
      .get('/api/v1/vouchers/me?search=Highlands')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(
      (searchRes.body as { items: Array<{ userVoucherId: string }> }).items,
    ).toHaveLength(1);
    expect(
      (searchRes.body as { items: Array<{ userVoucherId: string }> }).items[0]
        .userVoucherId,
    ).toBe(exchangedUserVoucherId);

    // 8. Chính chủ giải mã được mã thật của voucher trúng thưởng Vòng quay may mắn
    const revealWonRes = await request(httpServer)
      .get(
        `/api/v1/vouchers/${spinVoucherId}?userVoucherId=${wonUserVoucherId}&revealCode=true`,
      )
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(
      (revealWonRes.body as { code: string; codeRevealed: boolean }).code,
    ).toBe('SPINWIN-LUCKY888');
    expect((revealWonRes.body as { codeRevealed: boolean }).codeRevealed).toBe(
      true,
    );
  });

  it('should allow redeeming a voucher with coins after winning the same voucher via lucky spin', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    const now = Date.now();
    const sharedPlainCode = 'GMV-2026-CHAOMUNG';

    // 1. Tạo voucher SINGLE_CODE giống "Chào mừng 2026" với maxPerUser = 1, tổng 5 suất
    const createSingleRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'GMV2026',
        title: 'Chào mừng 2026',
        sourceType: 'INTERNAL',
        codeMode: 'SINGLE_CODE',
        singleCode: sharedPlainCode,
        costCoin: 100,
        quantity: 5,
        maxPerUser: 1,
        validFrom: new Date(now - 3600_000).toISOString(),
        validUntil: new Date(now + 30 * 86400_000).toISOString(),
        benefit: {
          discountType: 'PERCENT',
          discountValue: 10,
          maxDiscountVnd: 200000,
        },
        conditions: { minOrderVnd: 100000 },
        status: 'ACTIVE',
      })
      .expect(200);

    const singleVoucherId = String((createSingleRes.body as { id: string }).id);

    // 2. Gắn voucher này vào Vòng quay may mắn (100% trúng) và cho USER_7 quay trúng
    await dataSource.manager.query(
      'UPDATE lucky_spin_reward SET is_active = FALSE',
      [],
    );
    await dataSource.manager.query(
      `INSERT INTO lucky_spin_reward (config_version, name, reward_type, coin_amount, extra_spins, voucher_id, voucher_campaign_code, probability_weight, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        1,
        'Trúng Chào mừng 2026',
        'VOUCHER',
        0,
        0,
        singleVoucherId,
        'GMV2026',
        100,
        true,
      ],
    );

    const spinRes = await request(httpServer)
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'spin-win-then-coin-redeem-single-u7')
      .send({ userId: USER_7.id, mode: 'FREE' })
      .expect(200);

    const wonSingleUserVoucherId = String(
      (spinRes.body as { voucherReward?: { userVoucherId: string } })
        .voucherReward?.userVoucherId,
    );
    expect(wonSingleUserVoucherId).toBeTruthy();

    // 3. Kiểm tra GET /api/v1/vouchers và GET /api/v1/vouchers/:id:
    //    trúng vòng quay KHÔNG trừ hạn mức đổi bằng xu (myRedeemedCount = 0, remainingQuotaForMe = 1, isRedeemable = true)
    const publicListRes = await request(httpServer)
      .get('/api/v1/vouchers')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    const singleCatalogItem = (
      publicListRes.body as {
        items: Array<{
          voucherId: string;
          availableQuantity: number;
          myRedeemedCount?: number;
          remainingQuotaForMe?: number;
          isRedeemable: boolean;
        }>;
      }
    ).items.find((item) => item.voucherId === singleVoucherId);

    expect(singleCatalogItem).toBeDefined();
    expect(singleCatalogItem?.availableQuantity).toBe(4);
    expect(singleCatalogItem?.myRedeemedCount).toBe(0);
    expect(singleCatalogItem?.remainingQuotaForMe).toBe(1);
    expect(singleCatalogItem?.isRedeemable).toBe(true);

    const detailRevealRes = await request(httpServer)
      .get(`/api/v1/vouchers/${singleVoucherId}?revealCode=true`)
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(
      (
        detailRevealRes.body as {
          myRedeemedCount?: number;
          remainingQuotaForMe?: number;
          isRedeemable: boolean;
        }
      ).myRedeemedCount,
    ).toBe(0);
    expect(
      (
        detailRevealRes.body as {
          remainingQuotaForMe?: number;
        }
      ).remainingQuotaForMe,
    ).toBe(1);
    expect(
      (detailRevealRes.body as { isRedeemable: boolean }).isRedeemable,
    ).toBe(true);

    // 4. USER_7 vẫn có thể đổi đúng voucher đó bằng xu thành công
    const redeemRes = await request(httpServer)
      .post(`/api/v1/vouchers/${singleVoucherId}/redeem`)
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'coin-redeem-after-spin-single-u7-1')
      .send({})
      .expect(200);

    const redeemBody = redeemRes.body as {
      userVoucherId: string;
      channel: string;
      costCoinPaid: number;
      remainingAvailableQuantity: number;
      userRedeemedCountForVoucher: number;
      remainingUserQuota: number;
      walletBalance: { availableCoin: number };
    };
    expect(redeemBody.userVoucherId).not.toBe(wonSingleUserVoucherId);
    expect(redeemBody.channel).toBe('WALLET_EXCHANGE');
    expect(redeemBody.costCoinPaid).toBe(100);
    expect(redeemBody.remainingAvailableQuantity).toBe(3);
    expect(redeemBody.userRedeemedCountForVoucher).toBe(1);
    expect(redeemBody.remainingUserQuota).toBe(0);
    expect(redeemBody.walletBalance.availableCoin).toBe(400);

    // 5. Đổi bằng xu lần thứ 2 -> bây giờ mới bị chặn 409 VOUCHER_USER_QUOTA_EXCEEDED vì đã dùng hết maxPerUser = 1 lượt đổi xu
    const secondRedeemRes = await request(httpServer)
      .post(`/api/v1/vouchers/${singleVoucherId}/redeem`)
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'coin-redeem-after-spin-single-u7-2')
      .send({})
      .expect(409);
    expect((secondRedeemRes.body as { errorCode: string }).errorCode).toBe(
      'VOUCHER_USER_QUOTA_EXCEEDED',
    );

    // 6. Kho voucher của USER_7 có đủ cả 2 voucher (1 trúng thưởng + 1 đổi bằng xu)
    const vaultRes = await request(httpServer)
      .get('/api/v1/vouchers/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    const vaultBody = vaultRes.body as {
      items: Array<{ userVoucherId: string; channel: string }>;
      summary: {
        totalAll: number;
        exchangedCount: number;
        rewardWonCount: number;
        usableCount: number;
        usedCount: number;
        expiredCount: number;
      };
    };
    expect(vaultBody.items).toHaveLength(2);
    expect(vaultBody.summary).toEqual({
      totalAll: 2,
      exchangedCount: 1,
      rewardWonCount: 1,
      usableCount: 2,
      usedCount: 0,
      expiredCount: 0,
    });

    // 7. Kiểm tra tương tự với voucher MULTI_CODE (maxPerUser = 1, còn 2 mã trong kho)
    const { voucherId: multiVoucherId } = await seedActiveVoucherWithCodes({
      codePrefix: 'MULTISPIN',
      title: 'Voucher Multi Code Trúng Vòng Quay Vẫn Đổi Xu Được',
      costCoin: 120,
      maxPerUser: 1,
      codes: ['MULTISPIN-CODE0001', 'MULTISPIN-CODE0002'],
    });

    await dataSource.manager.query(
      'UPDATE lucky_spin_reward SET is_active = FALSE',
      [],
    );
    await dataSource.manager.query(
      `INSERT INTO lucky_spin_reward (config_version, name, reward_type, coin_amount, extra_spins, voucher_id, voucher_campaign_code, probability_weight, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        1,
        'Trúng Multi Code',
        'VOUCHER',
        0,
        0,
        multiVoucherId,
        'MULTISPIN',
        100,
        true,
      ],
    );

    await request(httpServer)
      .post('/api/v1/wallet/lucky-spin')
      .set('Authorization', bearer(USER_8))
      .set('Idempotency-Key', 'spin-win-then-coin-redeem-multi-u8')
      .send({ userId: USER_8.id, mode: 'FREE' })
      .expect(200);

    const multiRedeemRes = await request(httpServer)
      .post(`/api/v1/vouchers/${multiVoucherId}/redeem`)
      .set('Authorization', bearer(USER_8))
      .set('Idempotency-Key', 'coin-redeem-after-spin-multi-u8')
      .send({})
      .expect(200);

    expect(
      multiRedeemRes.body as {
        channel: string;
        userRedeemedCountForVoucher: number;
        remainingUserQuota: number;
        remainingAvailableQuantity: number;
      },
    ).toMatchObject({
      channel: 'WALLET_EXCHANGE',
      userRedeemedCountForVoucher: 1,
      remainingUserQuota: 0,
      remainingAvailableQuantity: 0,
    });
  });
});
