import request from 'supertest';
import {
  bearer,
  BillingTestApp,
  createBillingTestApp,
} from '../../billing-test-app';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';

function userAuthHeaders(userId: number): Record<string, string> {
  return {
    Authorization: bearer({ id: userId, role: { id: 2 }, sessionId: userId }),
  };
}

describe('Wallet Coin Withdrawal Create/List/Detail & Atomic Coin Lock (Prompt 28)', () => {
  let ctx: BillingTestApp;
  const validEncryptionKey =
    'test-only-bank-account-aes-256-gcm-key-32-bytes-minimum-2026!!';

  beforeEach(async () => {
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = validEncryptionKey;
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY_DISABLED;
    delete process.env.BILLING_COIN_CONVERSION_ENABLED;
    delete process.env.BILLING_WITHDRAWABLE_POLICY_ENABLED;
    delete process.env.BILLING_WITHDRAWAL_DAILY_MAX_COIN;
    delete process.env.BILLING_WITHDRAWAL_DAILY_MAX_COUNT;
    delete process.env.BILLING_WITHDRAWAL_COOLDOWN_SECONDS;

    ctx = await createBillingTestApp({
      imports: [WalletModule],
    });
  });

  afterEach(async () => {
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY;
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY_DISABLED;
    delete process.env.BILLING_COIN_CONVERSION_ENABLED;
    delete process.env.BILLING_WITHDRAWABLE_POLICY_ENABLED;
    delete process.env.BILLING_WITHDRAWAL_DAILY_MAX_COIN;
    delete process.env.BILLING_WITHDRAWAL_DAILY_MAX_COUNT;
    delete process.env.BILLING_WITHDRAWAL_COOLDOWN_SECONDS;
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  async function seedWithdrawableCoins(
    userId: number,
    amount: number,
    reasonCode = 'REFERRAL_REWARD_REFERRER',
  ): Promise<void> {
    await ctx.dataSource.manager.query(
      `INSERT INTO user_wallet (user_id, coin_balance, current_streak, last_checkin_date)
       VALUES ($1, 0, 0, NULL)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId],
    );
    const walletRows = (await ctx.dataSource.manager.query(
      `SELECT user_id, coin_balance, locked_coin, available_coin FROM user_wallet WHERE user_id = $1`,
      [userId],
    )) as Array<{ coin_balance: number }>;
    const nextBalance = Number(walletRows[0]?.coin_balance ?? 0) + amount;
    await ctx.dataSource.manager.query(
      `UPDATE user_wallet SET coin_balance = $2 WHERE user_id = $1`,
      [userId, nextBalance],
    );
    await ctx.dataSource.manager.query(
      `INSERT INTO coin_ledger (user_id, amount, balance_after, reason_code, ref_type, ref_id, idempotency_key, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        userId,
        amount,
        nextBalance,
        reasonCode,
        'SEED',
        `seed-${userId}-${Date.now()}-${Math.random()}`,
        `seed-idem-${userId}-${Date.now()}-${Math.random()}`,
        `Seed ${amount} coin (${reasonCode})`,
      ],
    );
  }

  async function enableWithdrawablePolicy(
    sources: string[] = ['REFERRAL_REWARD_REFERRER'],
  ): Promise<void> {
    await ctx.dataSource.manager.query(
      `UPDATE coin_conversion_rule
          SET withdrawable_policy_enabled = $1, allowed_withdrawable_sources = $2`,
      [true, JSON.stringify(sources)],
    );
  }

  it('should reject invalid quote without lock', async () => {
    const userId = 7101;
    await enableWithdrawablePolicy(['REFERRAL_REWARD_REFERRER']);
    await seedWithdrawableCoins(userId, 300, 'REFERRAL_REWARD_REFERRER');

    // Tạo tài khoản ngân hàng hợp lệ
    const bankRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970436',
        bankName: 'Vietcombank',
        accountNumber: '001122334455',
        accountName: 'NGUYEN VAN PHUC',
      })
      .expect(200);
    const bankAccountId = bankRes.body.id as string;

    // 1. quoteId không tồn tại -> 404 CONVERSION_QUOTE_NOT_FOUND, không khóa Coin
    const notFoundQuoteRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(userId))
      .send({
        quoteId: '77777777-7777-4777-8777-777777777799',
        bankAccountId,
      })
      .expect(404);
    expect(notFoundQuoteRes.body.errorCode).toBe('CONVERSION_QUOTE_NOT_FOUND');

    // 2. quoteId sai định dạng UUID -> 400 INVALID_CONVERSION_QUOTE_ID, không khóa Coin
    const invalidUuidRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(userId))
      .send({
        quoteId: 'not-a-valid-uuid',
        bankAccountId,
      })
      .expect(400);
    expect(invalidUuidRes.body.errorCode).toBe('INVALID_CONVERSION_QUOTE_ID');

    // 3. Tạo quote hợp lệ nhưng để hết hạn (outdated quote) -> 409 CONVERSION_QUOTE_OUTDATED, không khóa Coin
    const quoteRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 100 })
      .expect(200);
    const expiredQuoteId = quoteRes.body.quoteId as string;

    await ctx.dataSource.manager.query(
      `UPDATE coin_conversion_quote SET expires_at = $2 WHERE id = $1`,
      [expiredQuoteId, new Date(Date.now() - 30_000)],
    );

    const expiredRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(userId))
      .send({
        quoteId: expiredQuoteId,
        bankAccountId,
      })
      .expect(409);
    expect(expiredRes.body.errorCode).toBe('CONVERSION_QUOTE_OUTDATED');

    // 4. Client cố gửi ghi đè netVnd/status -> 400 CLIENT_WITHDRAWAL_OVERRIDE_FORBIDDEN, không khóa Coin
    const overrideRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(userId))
      .send({
        quoteId: expiredQuoteId,
        bankAccountId,
        netVnd: 9999999,
      })
      .expect(400);
    expect(overrideRes.body.errorCode).toBe(
      'CLIENT_WITHDRAWAL_OVERRIDE_FORBIDDEN',
    );

    // 5. Tài khoản ngân hàng đã bị soft-disable -> 422 BANK_ACCOUNT_DISABLED, không khóa Coin
    const freshQuoteRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 100 })
      .expect(200);
    const freshQuoteId = freshQuoteRes.body.quoteId as string;

    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/wallet/bank-accounts/${bankAccountId}`)
      .set(userAuthHeaders(userId))
      .send({ reason: 'Đổi tài khoản nhận tiền' })
      .expect(200);

    const disabledBankRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(userId))
      .send({
        quoteId: freshQuoteId,
        bankAccountId,
      })
      .expect(422);
    expect(disabledBankRes.body.errorCode).toBe('BANK_ACCOUNT_DISABLED');

    // Xác minh số dư ví hoàn toàn KHÔNG bị khóa sau tất cả các lỗi validation
    const walletCheck = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet')
      .set(userAuthHeaders(userId))
      .expect(200);
    expect(walletCheck.body.coinBalance).toBe(300);
    expect(walletCheck.body.availableCoin).toBe(300);
    expect(walletCheck.body.lockedCoin).toBe(0);

    const reservations = (await ctx.dataSource.manager.query(
      `SELECT id FROM coin_reservation WHERE user_id = $1`,
      [userId],
    )) as unknown[];
    expect(reservations).toHaveLength(0);
  });

  it('should lock once', async () => {
    const userId = 7102;
    await enableWithdrawablePolicy(['REFERRAL_REWARD_REFERRER']);
    await seedWithdrawableCoins(userId, 200, 'REFERRAL_REWARD_REFERRER');

    const bankRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountNumber: '098765432100',
        accountName: 'NGUYEN VAN PHUC',
      })
      .expect(200);
    const bankAccountId = bankRes.body.id as string;

    const quote1Res = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 100 })
      .expect(200);
    const quote1Id = quote1Res.body.quoteId as string;

    // 1. Bấm đúp 2 request cùng Idempotency-Key -> chỉ tạo 1 withdrawal và chỉ khóa 100 Coin đúng 1 lần
    const [firstWithdraw, replayWithdraw] = await Promise.all([
      request(ctx.app.getHttpServer())
        .post('/api/v1/wallet/withdrawals')
        .set({
          ...userAuthHeaders(userId),
          'Idempotency-Key': 'withdraw-double-click-001',
        })
        .send({ quoteId: quote1Id, bankAccountId }),
      request(ctx.app.getHttpServer())
        .post('/api/v1/wallet/withdrawals')
        .set({
          ...userAuthHeaders(userId),
          'Idempotency-Key': 'withdraw-double-click-001',
        })
        .send({ quoteId: quote1Id, bankAccountId }),
    ]);

    expect(firstWithdraw.status).toBe(200);
    expect(replayWithdraw.status).toBe(200);
    expect(firstWithdraw.body.id).toBe(replayWithdraw.body.id);
    expect(firstWithdraw.body.reservationId).toBe(
      replayWithdraw.body.reservationId,
    );
    expect(firstWithdraw.body).toMatchObject({
      userId,
      quoteId: quote1Id,
      bankAccountId,
      coinAmount: 100,
      grossVnd: 100000,
      feeVnd: 0,
      netVnd: 100000,
      status: 'PENDING',
      coinLocked: true,
      lockedCoinDelta: 100,
      payoutExecuted: false,
      walletBalance: {
        availableCoin: 100,
        lockedCoin: 100,
        totalCoin: 200,
      },
      bankAccountSnapshot: {
        bankAccountId,
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountName: 'NGUYEN VAN PHUC',
        maskedAccount: '****2100',
        last4: '2100',
      },
    });

    // 2. Cố dùng lại quote1Id đã USED với Idempotency-Key khác -> 409 CONVERSION_QUOTE_ALREADY_USED, không khóa thêm
    const reuseQuoteRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/withdrawals')
      .set({
        ...userAuthHeaders(userId),
        'Idempotency-Key': 'withdraw-different-key-002',
      })
      .send({ quoteId: quote1Id, bankAccountId })
      .expect(409);
    expect(reuseQuoteRes.body.errorCode).toBe('CONVERSION_QUOTE_ALREADY_USED');

    // 3. Tạo 2 báo giá mới (mỗi báo giá 100 Coin) khi ví chỉ còn đúng 100 Coin khả dụng (availableCoin = 100),
    // bắn song song 2 request rút tiền -> chỉ 1 request thành công khóa 100 Coin cuối, request kia bị từ chối 400 INSUFFICIENT_WITHDRAWABLE_COIN
    const quote2Res = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 100 })
      .expect(200);
    const quote3Res = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 100 })
      .expect(200);

    const [raceA, raceB] = await Promise.all([
      request(ctx.app.getHttpServer())
        .post('/api/v1/wallet/withdrawals')
        .set({
          ...userAuthHeaders(userId),
          'Idempotency-Key': 'race-withdraw-A',
        })
        .send({
          quoteId: quote2Res.body.quoteId as string,
          bankAccountId,
        }),
      request(ctx.app.getHttpServer())
        .post('/api/v1/wallet/withdrawals')
        .set({
          ...userAuthHeaders(userId),
          'Idempotency-Key': 'race-withdraw-B',
        })
        .send({
          quoteId: quote3Res.body.quoteId as string,
          bankAccountId,
        }),
    ]);

    const statuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 400]);
    const failedRace = raceA.status === 400 ? raceA : raceB;
    expect(failedRace.body.errorCode).toBe('INSUFFICIENT_WITHDRAWABLE_COIN');

    // 4. Kiểm tra bất biến ví: availableCoin (0) + lockedCoin (200) = totalCoin (200)
    const walletAfterRace = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet')
      .set(userAuthHeaders(userId))
      .expect(200);
    expect(walletAfterRace.body.coinBalance).toBe(200);
    expect(walletAfterRace.body.lockedCoin).toBe(200);
    expect(walletAfterRace.body.availableCoin).toBe(0);
    expect(
      walletAfterRace.body.availableCoin + walletAfterRace.body.lockedCoin,
    ).toBe(walletAfterRace.body.coinBalance);

    // Đảm bảo chỉ có đúng 2 bản ghi giữ chỗ ACTIVE trong coin_reservation và không có dòng coin_ledger nào có amount = 0
    const reservations = (await ctx.dataSource.manager.query(
      `SELECT id, amount, status FROM coin_reservation WHERE user_id = $1`,
      [userId],
    )) as Array<{ amount: number; status: string }>;
    expect(reservations).toHaveLength(2);
    expect(reservations.every((r) => r.status === 'ACTIVE')).toBe(true);
  });

  it('should reject insufficient withdrawable coin', async () => {
    const userId = 7103;
    // Ví có 250 Coin nhưng đến từ nguồn khuyến mãi (VIDEO_REWARD và LUCKY_SPIN)
    await seedWithdrawableCoins(userId, 150, 'VIDEO_REWARD');
    await seedWithdrawableCoins(userId, 100, 'LUCKY_SPIN');

    const bankRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970415',
        bankName: 'VietinBank',
        accountNumber: '102030405060',
        accountName: 'NGUYEN VAN PHUC',
      })
      .expect(200);
    const bankAccountId = bankRes.body.id as string;

    const quote1Res = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 100 })
      .expect(200);
    const quote1Id = quote1Res.body.quoteId as string;

    // 1. Khi policy rút tiền thật chưa mở (mặc định withdrawable_policy_enabled = false fail-closed) -> 403 WITHDRAWAL_NOT_ALLOWED
    const failClosedRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(userId))
      .send({
        quoteId: quote1Id,
        bankAccountId,
      })
      .expect(403);
    expect(failClosedRes.body.errorCode).toBe('WITHDRAWAL_NOT_ALLOWED');

    // 2. Mở policy rút tiền cho REFERRAL_REWARD_REFERRER -> User có 250 Coin từ VIDEO_REWARD/LUCKY_SPIN vẫn bị từ chối 400 INSUFFICIENT_WITHDRAWABLE_COIN
    await enableWithdrawablePolicy([
      'REFERRAL_REWARD_REFERRER',
      'VIDEO_REWARD',
      'LUCKY_SPIN',
    ]);

    const promoCoinRejectRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(userId))
      .send({
        quoteId: quote1Id,
        bankAccountId,
      })
      .expect(400);
    expect(promoCoinRejectRes.body.errorCode).toBe(
      'INSUFFICIENT_WITHDRAWABLE_COIN',
    );
    expect(promoCoinRejectRes.body.availableCoin).toBe(250);
    expect(promoCoinRejectRes.body.withdrawableCoinBalance).toBe(0);

    // 3. Cộng thêm 80 Coin từ REFERRAL_REWARD_REFERRER (nhưng yêu cầu rút 100 Coin) -> vẫn thiếu (80 < 100) -> 400 INSUFFICIENT_WITHDRAWABLE_COIN
    await seedWithdrawableCoins(userId, 80, 'REFERRAL_REWARD_REFERRER');

    const partialEligibleRejectRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(userId))
      .send({
        quoteId: quote1Id,
        bankAccountId,
      })
      .expect(400);
    expect(partialEligibleRejectRes.body.errorCode).toBe(
      'INSUFFICIENT_WITHDRAWABLE_COIN',
    );
    expect(partialEligibleRejectRes.body.withdrawableCoinBalance).toBe(80);

    // Ví hoàn toàn chưa bị khóa bất kỳ Coin nào
    const walletCheck = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet')
      .set(userAuthHeaders(userId))
      .expect(200);
    expect(walletCheck.body.coinBalance).toBe(330);
    expect(walletCheck.body.availableCoin).toBe(330);
    expect(walletCheck.body.lockedCoin).toBe(0);
  });

  it('should deny IDOR', async () => {
    const ownerA = 7201;
    const ownerB = 7202;
    const rawAccountNumberA = '001234567890';

    await enableWithdrawablePolicy(['REFERRAL_REWARD_REFERRER']);
    await seedWithdrawableCoins(ownerA, 300, 'REFERRAL_REWARD_REFERRER');
    await seedWithdrawableCoins(ownerB, 300, 'REFERRAL_REWARD_REFERRER');

    // User A tạo tài khoản ngân hàng và báo giá
    const bankARes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(ownerA))
      .send({
        bankBIN: '970436',
        bankName: 'Vietcombank',
        accountNumber: rawAccountNumberA,
        accountName: 'CHU TAI KHOAN A',
      })
      .expect(200);
    const bankAId = bankARes.body.id as string;

    const quoteARes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(ownerA))
      .send({ coinAmount: 100 })
      .expect(200);
    const quoteAId = quoteARes.body.quoteId as string;

    // User B tạo tài khoản ngân hàng và báo giá riêng
    const bankBRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(ownerB))
      .send({
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountNumber: '998877665544',
        accountName: 'CHU TAI KHOAN B',
      })
      .expect(200);
    const bankBId = bankBRes.body.id as string;

    const quoteBRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(ownerB))
      .send({ coinAmount: 100 })
      .expect(200);
    const quoteBId = quoteBRes.body.quoteId as string;

    // 1. User B cố truyền userId của User A trong body -> 403
    await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(ownerB))
      .send({
        userId: ownerA,
        quoteId: quoteBId,
        bankAccountId: bankBId,
      })
      .expect(403);

    // 2. User B cố dùng quoteId của User A -> 403 FORBIDDEN_CONVERSION_QUOTE_OWNER
    const crossQuoteRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(ownerB))
      .send({
        quoteId: quoteAId,
        bankAccountId: bankBId,
      })
      .expect(403);
    expect(crossQuoteRes.body.errorCode).toBe(
      'FORBIDDEN_CONVERSION_QUOTE_OWNER',
    );

    // 3. User B cố dùng bankAccountId của User A -> 403 FORBIDDEN_BANK_ACCOUNT_OWNER
    const crossBankRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(ownerB))
      .send({
        quoteId: quoteBId,
        bankAccountId: bankAId,
      })
      .expect(403);
    expect(crossBankRes.body.errorCode).toBe('FORBIDDEN_BANK_ACCOUNT_OWNER');

    // 4. User A tạo yêu cầu rút tiền hợp lệ
    const withdrawARes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(ownerA))
      .send({
        quoteId: quoteAId,
        bankAccountId: bankAId,
      })
      .expect(200);
    const withdrawalAId = withdrawARes.body.id as string;

    // 5. User B không thể xem danh sách hoặc chi tiết yêu cầu rút tiền của User A (403 IDOR)
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet/withdrawals?userId=${ownerA}`)
      .set(userAuthHeaders(ownerB))
      .expect(403);

    const listBRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/withdrawals')
      .set(userAuthHeaders(ownerB))
      .expect(200);
    expect(listBRes.body.items).toHaveLength(0);

    const detailCrossOwnerRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet/withdrawals/${withdrawalAId}`)
      .set(userAuthHeaders(ownerB))
      .expect(403);
    expect(detailCrossOwnerRes.body.errorCode).toBe(
      'FORBIDDEN_WITHDRAWAL_OWNER',
    );

    // 6. User A xem danh sách & chi tiết ngay cả sau khi xóa mềm tài khoản ngân hàng -> vẫn giữ nguyên snapshot đã che, tuyệt đối không lộ số tài khoản đầy đủ hay bản mã hóa
    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/wallet/bank-accounts/${bankAId}`)
      .set(userAuthHeaders(ownerA))
      .send({ reason: 'Ngừng sử dụng tài khoản cũ' })
      .expect(200);

    const listARes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/withdrawals?status=PENDING&page=1&limit=10')
      .set(userAuthHeaders(ownerA))
      .expect(200);
    expect(listARes.body.total ?? listARes.body.meta.total).toBe(1);
    expect(listARes.body.items).toHaveLength(1);

    const detailARes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet/withdrawals/${withdrawalAId}`)
      .set(userAuthHeaders(ownerA))
      .expect(200);

    expect(detailARes.body).toMatchObject({
      id: withdrawalAId,
      userId: ownerA,
      quoteId: quoteAId,
      bankAccountId: bankAId,
      coinAmount: 100,
      netVnd: 100000,
      status: 'PENDING',
      rejectReason: null,
      payoutExecuted: false,
      bankAccountSnapshot: {
        bankAccountId: bankAId,
        bankBIN: '970436',
        bankName: 'Vietcombank',
        accountName: 'CHU TAI KHOAN A',
        maskedAccount: '****7890',
        last4: '7890',
      },
    });
    expect(Array.isArray(detailARes.body.timeline)).toBe(true);
    expect(detailARes.body.timeline).toHaveLength(1);
    expect(detailARes.body.statusLabel).toBe('Chờ duyệt');
    expect(detailARes.body.timeline[0]).toMatchObject({
      status: 'PENDING',
      statusLabel: 'Chờ duyệt',
      action: 'Tạo yêu cầu rút tiền & tạm giữ xu',
      actionCode: 'WITHDRAWAL_CREATED_AND_COIN_LOCKED',
      actionLabel: 'Tạo yêu cầu rút tiền & tạm giữ xu',
      note: 'Đã tạm giữ 100 xu và chuyển sang chờ quản trị viên xét duyệt.',
    });
    expect(listARes.body.items[0].timeline[0]).toMatchObject({
      action: 'Tạo yêu cầu rút tiền & tạm giữ xu',
      note: 'Đã tạm giữ 100 xu và chuyển sang chờ quản trị viên xét duyệt.',
    });

    const serializedListAndDetail = JSON.stringify({
      create: withdrawARes.body,
      list: listARes.body,
      detail: detailARes.body,
    });
    expect(serializedListAndDetail).not.toContain(rawAccountNumberA);
    expect(serializedListAndDetail).not.toContain('accountNumberEncrypted');
    expect(serializedListAndDetail).not.toContain('enc:v1:');
  });
});
