import request from 'supertest';
import {
  ADMIN_1,
  bearer,
  BillingTestApp,
  createBillingTestApp,
} from '../../billing-test-app';
import { computeExactCoinToVndConversion } from '../../../src/modules/wallet/wallet.service';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';

function userAuthHeaders(userId: number): Record<string, string> {
  return {
    Authorization: bearer({ id: userId, role: { id: 2 }, sessionId: userId }),
  };
}

describe('Wallet Coin Conversion Rate & Quote Snapshot (Prompt 26)', () => {
  let ctx: BillingTestApp;

  beforeEach(async () => {
    delete process.env.BILLING_COIN_CONVERSION_ENABLED;
    delete process.env.BILLING_WITHDRAWABLE_POLICY_ENABLED;
    ctx = await createBillingTestApp({
      imports: [WalletModule],
    });
  });

  afterEach(async () => {
    delete process.env.BILLING_COIN_CONVERSION_ENABLED;
    delete process.env.BILLING_WITHDRAWABLE_POLICY_ENABLED;
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  it('should compute integer rounding accurately', async () => {
    const userId = 6001;

    // 1. Kiểm thử hàm số học BigInt thuần túy với các tỷ lệ lẻ (floor(coinAmount * vndUnit / coinUnit) - fee)
    const exact1 = computeExactCoinToVndConversion({
      coinAmount: 100,
      coinUnit: 3,
      vndUnit: 1000,
      feeType: 'FLAT_PLUS_BPS',
      flatFeeVnd: 1000,
      feeBps: 150, // 1.5%: floor(33333 * 150 / 10000) = 499
    });
    expect(exact1).toEqual({
      coinAmount: 100,
      coinUnit: 3,
      vndUnit: 1000,
      grossVnd: 33333,
      feeVnd: 1499,
      netVnd: 31834,
    });

    const exact2 = computeExactCoinToVndConversion({
      coinAmount: 77,
      coinUnit: 7,
      vndUnit: 1234,
      feeType: 'BPS',
      flatFeeVnd: 0,
      feeBps: 333, // 3.33%: gross = 11 * 1234 = 13574, fee = floor(13574 * 333 / 10000) = 452
    });
    expect(exact2).toEqual({
      coinAmount: 77,
      coinUnit: 7,
      vndUnit: 1234,
      grossVnd: 13574,
      feeVnd: 452,
      netVnd: 13122,
    });

    // 2. Kiểm tra zero denominator -> 422 CONVERSION_RULE_ZERO_DENOMINATOR
    expect(() =>
      computeExactCoinToVndConversion({
        coinAmount: 100,
        coinUnit: 0,
        vndUnit: 1000,
      }),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          errorCode: 'CONVERSION_RULE_ZERO_DENOMINATOR',
        }),
      }),
    );

    // 3. Kiểm tra invalid precision (số thực / dấu chấm thập phân) -> 400 INVALID_COIN_PRECISION / INVALID_CONVERSION_PRECISION
    expect(() =>
      computeExactCoinToVndConversion({
        coinAmount: 100.5,
        coinUnit: 1,
        vndUnit: 1000,
      }),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          errorCode: 'INVALID_COIN_PRECISION',
        }),
      }),
    );

    expect(() =>
      computeExactCoinToVndConversion({
        coinAmount: 100,
        coinUnit: 1,
        vndUnit: '1000.25',
      }),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          errorCode: 'INVALID_CONVERSION_PRECISION',
        }),
      }),
    );

    // 4. Kiểm tra overflow -> 400 CONVERSION_AMOUNT_OVERFLOW
    expect(() =>
      computeExactCoinToVndConversion({
        coinAmount: '999999999999999999999',
        coinUnit: 1,
        vndUnit: 1000,
      }),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          errorCode: 'CONVERSION_AMOUNT_OVERFLOW',
        }),
      }),
    );

    expect(() =>
      computeExactCoinToVndConversion({
        coinAmount: Number.MAX_SAFE_INTEGER,
        coinUnit: 1,
        vndUnit: 1000,
      }),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          errorCode: 'CONVERSION_AMOUNT_OVERFLOW',
        }),
      }),
    );

    // 5. Kiểm thử qua HTTP POST /api/v1/wallet/conversion/quote với cấu hình tỷ lệ lẻ (coinUnit=3, vndUnit=1000, FLAT_PLUS_BPS)
    await ctx.dataSource.manager.query(
      `UPDATE coin_conversion_rule
          SET coin_unit = $1, vnd_unit = $2, fee_type = $3, flat_fee_vnd = $4, fee_bps = $5, version = $6, effective_at = $7`,
      [
        3,
        1000,
        'FLAT_PLUS_BPS',
        1000,
        150,
        2,
        new Date('2026-04-20T01:00:00.000Z'),
      ],
    );

    const quoteRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 100 })
      .expect(200);

    expect(quoteRes.body).toMatchObject({
      ownerUserId: userId,
      userId,
      coinAmount: 100,
      coinUnit: 3,
      vndUnit: 1000,
      roundingMode: 'FLOOR',
      grossVnd: 33333,
      feeVnd: 1499,
      netVnd: 31834,
      rateVersion: 2,
      version: 2,
      coinLocked: false,
      lockedCoinDelta: 0,
    });

    // Từ chối số thập phân qua HTTP -> 400 INVALID_COIN_PRECISION
    const invalidPrecisionHttp = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 55.75 })
      .expect(400);
    expect(invalidPrecisionHttp.body.errorCode).toBe('INVALID_COIN_PRECISION');

    // Từ chối overflow qua HTTP -> 400 CONVERSION_AMOUNT_OVERFLOW
    const overflowHttp = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: '9007199254740999' })
      .expect(400);
    expect(overflowHttp.body.errorCode).toBe('CONVERSION_AMOUNT_OVERFLOW');

    // Từ chối nhỏ hơn minCoinAmount (50) hoặc lớn hơn maxCoinAmount (10000) -> 400
    const belowMinHttp = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 10 })
      .expect(400);
    expect(belowMinHttp.body.errorCode).toBe('CONVERSION_AMOUNT_BELOW_MIN');

    const aboveMaxHttp = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 20000 })
      .expect(400);
    expect(aboveMaxHttp.body.errorCode).toBe('CONVERSION_AMOUNT_ABOVE_MAX');

    // Từ chối client gửi ghi đè grossVnd/netVnd/rateVersion -> 400 CLIENT_CONVERSION_OVERRIDE_FORBIDDEN
    const overrideHttp = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 100, netVnd: 999999 })
      .expect(400);
    expect(overrideHttp.body.errorCode).toBe(
      'CLIENT_CONVERSION_OVERRIDE_FORBIDDEN',
    );
  });

  it('should snapshot rule', async () => {
    const userId = 2; // Ví seed có 300 Coin

    // 1. Tra cứu GET /api/v1/wallet/conversion-rate (mặc định v1: 1 Coin = 1000 VND, withdrawablePolicyEnabled = false fail-closed)
    const rateRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/conversion-rate')
      .set(userAuthHeaders(userId))
      .expect(200);

    expect(rateRes.body).toMatchObject({
      userId,
      version: 1,
      rateVersion: 1,
      effectiveAt: '2026-04-20T00:00:00.000Z',
      coinUnit: 1,
      vndUnit: 1000,
      roundingMode: 'FLOOR',
      minCoinAmount: 50,
      maxCoinAmount: 10000,
      feeType: 'FLAT',
      flatFeeVnd: 0,
      feeBps: 0,
      availableCoin: 300,
      lockedCoin: 0,
      totalCoin: 300,
      withdrawablePolicyEnabled: false,
      withdrawableCoinBalance: 0,
      withdrawalEligible: false,
      withdrawalBlockedReason: 'WITHDRAWABLE_POLICY_NOT_ENABLED',
    });

    // 2. Tạo quote ở version 1 -> kiểm tra quote KHÔNG tự lock Coin trong ví
    const quoteV1Res = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set({
        ...userAuthHeaders(userId),
        'Idempotency-Key': 'quote-v1-snapshot-key',
      })
      .send({ coinAmount: 100 })
      .expect(200);

    const quoteV1Id = quoteV1Res.body.quoteId as string;
    expect(quoteV1Id).toBeDefined();
    expect(quoteV1Res.body).toMatchObject({
      quoteId: quoteV1Id,
      ownerUserId: userId,
      coinAmount: 100,
      grossVnd: 100000,
      feeVnd: 0,
      netVnd: 100000,
      rateVersion: 1,
      version: 1,
      ruleEffectiveAt: '2026-04-20T00:00:00.000Z',
      coinLocked: false,
      lockedCoinDelta: 0,
      withdrawablePolicyEnabled: false,
      withdrawalEligible: false,
      withdrawalBlockedReason: 'WITHDRAWABLE_POLICY_NOT_ENABLED',
      ruleSnapshot: {
        version: 1,
        rateVersion: 1,
        coinUnit: 1,
        vndUnit: 1000,
        roundingMode: 'FLOOR',
        flatFeeVnd: 0,
      },
    });

    const walletAfterQuote = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet')
      .set(userAuthHeaders(userId))
      .expect(200);
    expect(walletAfterQuote.body.coinBalance).toBe(300);
    expect(walletAfterQuote.body.availableCoin).toBe(300);
    expect(walletAfterQuote.body.lockedCoin).toBe(0);

    // 3. Admin cập nhật quy tắc tỷ giá lên version 3 (1 Coin = 800 VND, phí cố định 5000 VND)
    await ctx.dataSource.manager.query(
      `UPDATE coin_conversion_rule
          SET coin_unit = $1, vnd_unit = $2, fee_type = $3, flat_fee_vnd = $4, fee_bps = $5, version = $6, effective_at = $7`,
      [1, 800, 'FLAT', 5000, 0, 3, new Date('2026-05-01T00:00:00.000Z')],
    );

    // Quote cũ (quoteV1Id) vẫn giữ nguyên snapshot bất biến của version 1 (grossVnd = 100000, netVnd = 100000)
    const verifyOldQuote = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 100, quoteId: quoteV1Id })
      .expect(200);
    expect(verifyOldQuote.body).toMatchObject({
      quoteId: quoteV1Id,
      rateVersion: 1,
      grossVnd: 100000,
      feeVnd: 0,
      netVnd: 100000,
      ruleSnapshot: {
        version: 1,
        vndUnit: 1000,
        flatFeeVnd: 0,
      },
    });

    // Trong khi quote mới tạo sẽ dùng version 3 (grossVnd = 80000, feeVnd = 5000, netVnd = 75000)
    const quoteV3Res = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 100 })
      .expect(200);
    expect(quoteV3Res.body).toMatchObject({
      rateVersion: 3,
      grossVnd: 80000,
      feeVnd: 5000,
      netVnd: 75000,
      ruleEffectiveAt: '2026-05-01T00:00:00.000Z',
    });

    // 4. Kiểm tra outdated quote (hết hạn expiresAt) -> trả 409 CONVERSION_QUOTE_OUTDATED
    await ctx.dataSource.manager.query(
      `UPDATE coin_conversion_quote SET expires_at = $2 WHERE id = $1`,
      [quoteV1Id, new Date(Date.now() - 10_000)],
    );

    const outdatedRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 100, quoteId: quoteV1Id })
      .expect(409);
    expect(outdatedRes.body.errorCode).toBe('CONVERSION_QUOTE_OUTDATED');

    // 5. Kiểm tra policy nguồn Coin được rút: bật withdrawable_policy_enabled = true nhưng chỉ cho phép REFERRAL_REWARD_REFERRER;
    // Coin từ VIDEO_REWARD / LUCKY_SPIN không được tính vào withdrawableCoinBalance!
    await ctx.dataSource.manager.query(
      `UPDATE coin_conversion_rule
          SET withdrawable_policy_enabled = $1, allowed_withdrawable_sources = $2`,
      [
        true,
        JSON.stringify([
          'REFERRAL_REWARD_REFERRER',
          'VIDEO_REWARD',
          'LUCKY_SPIN',
        ]),
      ],
    );

    const rateWithPolicy = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/conversion-rate')
      .set(userAuthHeaders(userId))
      .expect(200);
    // VIDEO_REWARD và LUCKY_SPIN tự động bị lọc bỏ khỏi allowedWithdrawableSources mặc định
    expect(rateWithPolicy.body.allowedWithdrawableSources).toEqual([
      'REFERRAL_REWARD_REFERRER',
    ]);
    expect(rateWithPolicy.body.withdrawableCoinBalance).toBe(0);
    expect(rateWithPolicy.body.withdrawalEligible).toBe(false);

    // 6. Kiểm tra rule hết hạn (expires_at trong quá khứ) -> 422 CONVERSION_RULE_EXPIRED
    await ctx.dataSource.manager.query(
      `UPDATE coin_conversion_rule SET expires_at = $1`,
      [new Date(Date.now() - 60_000)],
    );

    const expiredPolicyRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(userId))
      .send({ coinAmount: 100 })
      .expect(422);
    expect(expiredPolicyRes.body.errorCode).toBe('CONVERSION_RULE_EXPIRED');
  });

  it('should isolate quote owner', async () => {
    const ownerA = 6101;
    const ownerB = 6102;

    // 1. User A tạo báo giá với Idempotency-Key
    const quoteARes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set({
        ...userAuthHeaders(ownerA),
        'Idempotency-Key': 'shared-idem-key-01',
      })
      .send({ coinAmount: 150 })
      .expect(200);

    const quoteAId = quoteARes.body.quoteId as string;
    expect(quoteARes.body.ownerUserId).toBe(ownerA);

    // 2. User B cố truyền userId của User A trong body -> bị chặn 403 (chống IDOR)
    await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(ownerB))
      .send({ userId: ownerA, coinAmount: 150 })
      .expect(403);

    // 3. User B cố truy cập/sử dụng lại quoteId của User A -> bị chặn 403 FORBIDDEN_CONVERSION_QUOTE_OWNER
    const crossOwnerRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set(userAuthHeaders(ownerB))
      .send({ coinAmount: 150, quoteId: quoteAId })
      .expect(403);
    expect(crossOwnerRes.body.errorCode).toBe(
      'FORBIDDEN_CONVERSION_QUOTE_OWNER',
    );

    // 4. User B gửi cùng Idempotency-Key 'shared-idem-key-01' -> được cô lập theo (user_id, idempotency_key),
    // nhận quoteId riêng thuộc về ownerB, tuyệt đối không lộ quote của ownerA
    const quoteBRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/conversion/quote')
      .set({
        ...userAuthHeaders(ownerB),
        'Idempotency-Key': 'shared-idem-key-01',
      })
      .send({ coinAmount: 200 })
      .expect(200);

    expect(quoteBRes.body.ownerUserId).toBe(ownerB);
    expect(quoteBRes.body.quoteId).not.toBe(quoteAId);
    expect(quoteBRes.body.coinAmount).toBe(200);

    // 5. User B không thể xem conversion-rate của User A qua query ?userId=ownerA (403), nhưng ADMIN thì được phép (allowAdmin: true)
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet/conversion-rate?userId=${ownerA}`)
      .set(userAuthHeaders(ownerB))
      .expect(403);

    const adminReadRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet/conversion-rate?userId=${ownerA}`)
      .set({ Authorization: bearer(ADMIN_1) })
      .expect(200);
    expect(adminReadRes.body.userId).toBe(ownerA);
  });
});
