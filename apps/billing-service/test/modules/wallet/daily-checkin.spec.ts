import { ConflictException, INestApplication } from '@nestjs/common';
import request from 'supertest';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  USER_7,
} from '../../billing-test-app';
import { CoinLedgerService } from '../../../src/modules/wallet/coin-ledger.service';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import { WalletRepository } from '../../../src/modules/wallet/wallet.repository';
import { WalletService } from '../../../src/modules/wallet/wallet.service';

describe('Daily Check-in & Status/Streak (M10 — unit + HTTP e2e)', () => {
  jest.setTimeout(120000);
  const coinLedger = new CoinLedgerService();
  const walletRepo = new WalletRepository();

  it('should reject duplicate date 409 ALREADY_CHECKED_IN_TODAY on same Asia/Ho_Chi_Minh day', async () => {
    const dataSource = createInMemoryWalletDataSource([
      {
        user_id: 7,
        coin_balance: 100,
        current_streak: 2,
        last_checkin_date: '2026-11-07',
      },
    ]);
    const service = new WalletService(dataSource, coinLedger, walletRepo);
    const morningVn = new Date('2026-11-08T01:30:00.000Z'); // 08:30 giờ VN
    const eveningVn = new Date('2026-11-08T15:30:00.000Z'); // 22:30 giờ VN

    const first = await service.dailyCheckin(7, morningVn);
    expect(first).toMatchObject({
      userId: 7,
      coinsEarned: 10,
      currentStreak: 3,
      nextStreakDay: 4,
      wasReset: false,
      coinBalance: 110,
    });

    await expect(service.dailyCheckin(7, eveningVn)).rejects.toThrow(
      ConflictException,
    );
    await expect(service.dailyCheckin(7, eveningVn)).rejects.toMatchObject({
      response: {
        errorCode: 'ALREADY_CHECKED_IN_TODAY',
        currentStreak: 3,
        coinBalance: 110,
      },
    });
  });

  it('should reset streak and coins to 10 when missing a day, advance schedule to day 8 after day 7, and step +10 coins every 7 consecutive days', async () => {
    const dataSource = createInMemoryWalletDataSource([
      {
        user_id: 7,
        coin_balance: 200,
        current_streak: 14, // Đang ở bậc 2 (+20 xu) nhưng bỏ lỡ 1 ngày
        last_checkin_date: '2026-11-06', // Bỏ lỡ ngày 2026-11-07
      },
      {
        user_id: 8,
        coin_balance: 200,
        current_streak: 6,
        last_checkin_date: '2026-11-07', // Liên tục tới hôm qua (sắp lên ngày 7)
      },
      {
        user_id: 9,
        coin_balance: 0,
        current_streak: 0,
        last_checkin_date: null,
      },
    ]);
    const service = new WalletService(dataSource, coinLedger, walletRepo);
    const day8NovVn = new Date('2026-11-08T03:00:00.000Z'); // 2026-11-08 10:00 giờ VN
    const day9NovVn = new Date('2026-11-09T03:00:00.000Z'); // 2026-11-09 10:00 giờ VN

    // 1. User 7 bỏ lỡ 1 ngày (2026-11-07): trước khi điểm danh hiển thị currentStreak = 0, streakBroken = true, todayRewardCoins = 10, khung Ngày 1..7
    const statusBefore = await service.getCheckinStatus(
      7,
      { month: '2026-11' },
      day8NovVn,
    );
    expect(statusBefore).toMatchObject({
      userId: 7,
      today: '2026-11-08',
      todayCheckedIn: false,
      lastCheckinDate: '2026-11-06',
      storedStreak: 14,
      currentStreak: 0,
      nextStreakDay: 1,
      streakBroken: true,
      todayRewardCoins: 10,
      rewardPolicy: {
        windowStartDay: 1,
        windowEndDay: 7,
      },
    });

    // User 7 điểm danh lại -> reset chuỗi về 1 và reset xu thưởng về 10 xu (không còn nhận 20 xu)
    const afterMissed = await service.dailyCheckin(7, day8NovVn);
    expect(afterMissed).toMatchObject({
      userId: 7,
      coinsEarned: 10,
      currentStreak: 1,
      nextStreakDay: 2,
      wasReset: true,
      windowStartDay: 1,
      windowEndDay: 7,
      coinBalance: 210,
    });

    // 2. User 8 điểm danh ngày thứ 7 -> nhận 10 xu (thuộc 7 ngày đầu) VÀ lịch hiển thị tự động chuyển sang Ngày 8..14 (+20 xu/ngày)!
    const day7Checkin = await service.dailyCheckin(8, day8NovVn);
    expect(day7Checkin).toMatchObject({
      userId: 8,
      coinsEarned: 10,
      currentStreak: 7,
      nextStreakDay: 8,
      nextRewardCoins: 20,
      wasReset: false,
      windowStartDay: 8,
      windowEndDay: 14,
      coinBalance: 210,
    });
    expect(day7Checkin.schedule.map((s) => [s.streakDay, s.coins])).toEqual([
      [8, 20],
      [9, 20],
      [10, 20],
      [11, 20],
      [12, 20],
      [13, 20],
      [14, 20],
    ]);

    const statusDay7 = await service.getCheckinStatus(
      8,
      { month: '2026-11' },
      day8NovVn,
    );
    expect(statusDay7.rewardPolicy.windowStartDay).toBe(8);
    expect(statusDay7.rewardPolicy.schedule[0]).toMatchObject({
      streakDay: 8,
      coins: 20,
      checkedIn: false,
      isNext: true,
    });

    // Sang hôm sau User 8 điểm danh Ngày 8 -> nhận 20 xu, Ngày 8 được tick checkedIn=true, Ngày 9 isNext=true
    const day8Checkin = await service.dailyCheckin(8, day9NovVn);
    expect(day8Checkin).toMatchObject({
      currentStreak: 8,
      nextStreakDay: 9,
      coinsEarned: 20,
      windowStartDay: 8,
      windowEndDay: 14,
    });
    expect(day8Checkin.schedule[0]).toMatchObject({
      streakDay: 8,
      coins: 20,
      checkedIn: true,
      isCurrent: true,
      isNext: false,
    });
    expect(day8Checkin.schedule[1]).toMatchObject({
      streakDay: 9,
      coins: 20,
      checkedIn: false,
      isNext: true,
    });

    // 3. User 9 điểm danh liên tiếp 25 ngày:
    // - Ngày 1..7: +10 xu/ngày
    // - Ngày 8..14: +20 xu/ngày
    // - Ngày 15..21: +30 xu/ngày
    // - Ngày 22..25: +40 xu/ngày
    const baseMs = new Date('2026-10-01T03:00:00.000Z').getTime();
    const earnedByDay: number[] = [];
    for (let i = 0; i < 25; i += 1) {
      const res = await service.dailyCheckin(
        9,
        new Date(baseMs + i * 86_400_000),
      );
      earnedByDay.push(res.coinsEarned);
      expect(res.currentStreak).toBe(i + 1);
    }
    expect(earnedByDay.slice(0, 7)).toEqual(Array(7).fill(10));
    expect(earnedByDay.slice(7, 14)).toEqual(Array(7).fill(20));
    expect(earnedByDay.slice(14, 21)).toEqual(Array(7).fill(30));
    expect(earnedByDay.slice(21, 25)).toEqual(Array(4).fill(40));

    // Bỏ lỡ ngày thứ 26 (i = 25), điểm danh lại ngày thứ 27 (i = 26) -> reset về Ngày 1 nhận 10 xu!
    const resetAfter25 = await service.dailyCheckin(
      9,
      new Date(baseMs + 26 * 86_400_000),
    );
    expect(resetAfter25).toMatchObject({
      currentStreak: 1,
      coinsEarned: 10,
      wasReset: true,
      windowStartDay: 1,
      windowEndDay: 7,
    });
  });

  it('should handle midnight boundary in Asia/Ho_Chi_Minh (+07:00) vs UTC midnight', async () => {
    const dataSource = createInMemoryWalletDataSource([]);
    const service = new WalletService(dataSource, coinLedger, walletRepo);

    // 2026-11-08 00:10:00+07:00 (tức 2026-11-07 17:10:00Z) -> thuộc ngày 2026-11-08 giờ VN
    const justAfterMidnightDay8Vn = new Date('2026-11-07T17:10:00.000Z');
    // 2026-11-08 23:59:58+07:00 (tức 2026-11-08 16:59:58Z) -> VẪN thuộc ngày 2026-11-08 giờ VN dù khác ngày UTC!
    const justBeforeMidnightDay8Vn = new Date('2026-11-08T16:59:58.000Z');
    // 2026-11-09 00:00:02+07:00 (tức 2026-11-08 17:00:02Z) -> sang ngày mới 2026-11-09 giờ VN
    const justAfterMidnightDay9Vn = new Date('2026-11-08T17:00:02.000Z');

    const day1 = await service.dailyCheckin(15, justAfterMidnightDay8Vn);
    expect(day1.currentStreak).toBe(1);
    expect(day1.ledger.refId).toBe('2026-11-08');

    // Điểm danh lại lúc 23:59:58 giờ VN cùng ngày 2026-11-08 -> bị chặn 409
    await expect(
      service.dailyCheckin(15, justBeforeMidnightDay8Vn),
    ).rejects.toMatchObject({
      response: { errorCode: 'ALREADY_CHECKED_IN_TODAY' },
    });

    // Chỉ 4 giây sau (00:00:02 ngày 2026-11-09 giờ VN) -> điểm danh ngày mới thành công, streak tăng lên 2
    const day2 = await service.dailyCheckin(15, justAfterMidnightDay9Vn);
    expect(day2).toMatchObject({
      userId: 15,
      coinsEarned: 10,
      currentStreak: 2,
      coinBalance: 20,
    });
    expect(day2.ledger.refId).toBe('2026-11-09');
  });

  it('should not double grant concurrent check-in requests on the same wallet', async () => {
    const dataSource = createInMemoryWalletDataSource([
      {
        user_id: 21,
        coin_balance: 50,
        current_streak: 1,
        last_checkin_date: '2026-11-07',
      },
    ]);
    const service = new WalletService(dataSource, coinLedger, walletRepo);
    const nowVn = new Date('2026-11-08T04:00:00.000Z');

    const attempts = await Promise.allSettled(
      Array.from({ length: 10 }, () => service.dailyCheckin(21, nowVn)),
    );
    const succeeded = attempts.filter((a) => a.status === 'fulfilled');
    const rejected = attempts.filter((a) => a.status === 'rejected');

    expect(succeeded).toHaveLength(1);
    expect(rejected).toHaveLength(9);

    const wallet = await service.getWallet(21, nowVn);
    expect(wallet.coinBalance).toBe(60);
    expect(wallet.currentStreak).toBe(2);
    expect(wallet.ledgers).toHaveLength(1);
  });

  it('should expose GET /api/v1/wallet/checkin/status, ignore FE coin spoofing on POST /checkin, and enforce owner-only auth', async () => {
    const dataSource = createInMemoryWalletDataSource(
      [
        {
          user_id: 7,
          coin_balance: 120,
          locked_coin: 0,
          available_coin: 120,
          current_streak: 2,
          last_checkin_date: '2026-11-07',
        },
      ],
      [],
      [
        {
          id: 1,
          user_id: 7,
          checkin_date: '2026-11-06',
          streak_day: 1,
          coins_earned: 10,
        },
        {
          id: 2,
          user_id: 7,
          checkin_date: '2026-11-07',
          streak_day: 2,
          coins_earned: 10,
        },
      ],
    );

    const { app }: { app: INestApplication } = await createBillingTestApp({
      imports: [BillingAuthModule, WalletModule],
      dataSource,
    });

    try {
      const user7Auth = bearer(USER_7);
      const adminAuth = bearer(ADMIN_1);

      const statusRes = await request(app.getHttpServer())
        .get('/api/v1/wallet/checkin/status?month=2026-11')
        .set('authorization', user7Auth);

      expect(statusRes.status).toBe(200);
      expect(statusRes.body).toMatchObject({
        userId: 7,
        timezone: 'Asia/Ho_Chi_Minh',
        month: '2026-11',
        checkedInDates: ['2026-11-06', '2026-11-07'],
        rewardPolicy: {
          version: 'tiered-7d-v2',
          baseCoins: 10,
          tierDays: 7,
          tierStepCoins: 10,
          milestoneStreakDays: 7,
          milestoneCoins: 20,
          windowStartDay: 1,
          windowEndDay: 7,
        },
      });
      expect(statusRes.body.calendar).toHaveLength(30);
      expect(statusRes.body.rewardPolicy.schedule).toHaveLength(7);

      // Giả mạo gửi số Coin lớn từ FE trong POST /api/v1/wallet/checkin -> bị bỏ qua, chỉ cộng đúng mức thưởng policy (10 Coin)
      const checkinRes = await request(app.getHttpServer())
        .post('/api/v1/wallet/checkin')
        .set('authorization', user7Auth)
        .send({ userId: 7, amount: 999999, coinsEarned: 999999 });

      expect(checkinRes.status).toBe(200);
      expect(checkinRes.body.coinsEarned).toBe(10);
      expect(checkinRes.body.coinBalance).toBe(130);

      // Chống IDOR trên GET /api/v1/wallet/checkin/status (cả USER khác lẫn ADMIN truyền ?userId=2 đều bị chặn 403)
      const crossUser = await request(app.getHttpServer())
        .get('/api/v1/wallet/checkin/status?userId=2')
        .set('authorization', user7Auth);
      expect(crossUser.status).toBe(403);
      expect(crossUser.body.errorCode).toBe('FORBIDDEN_CROSS_USER_ACCESS');

      const adminCross = await request(app.getHttpServer())
        .get('/api/v1/wallet/checkin/status?userId=7')
        .set('authorization', adminAuth);
      expect(adminCross.status).toBe(403);

      const invalidMonth = await request(app.getHttpServer())
        .get('/api/v1/wallet/checkin/status?month=2026-99')
        .set('authorization', user7Auth);
      expect(invalidMonth.status).toBe(400);
    } finally {
      await app.close();
    }
  });
});
