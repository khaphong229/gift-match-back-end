import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ConflictException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import { buildDatabaseConfig } from '../../../src/config/database.config';
import {
  BILLING_ENTITY_GLOB,
  BILLING_MIGRATION_GLOB,
} from '../../../src/database/typeorm-config.service';
import { SubscriptionRepository } from '../../../src/modules/subscription/subscription.repository';
import { SubscriptionService } from '../../../src/modules/subscription/subscription.service';
import { CoinLedgerService } from '../../../src/modules/wallet/coin-ledger.service';
import { WalletRepository } from '../../../src/modules/wallet/wallet.repository';
import { WalletService } from '../../../src/modules/wallet/wallet.service';

const runIntegration =
  process.env.BILLING_DB_WALLET_TEST === 'true' ? describe : describe.skip;

function extractBillingDdl(): string {
  const initSqlPath = join(
    __dirname,
    '..',
    '..',
    '..',
    '..',
    '..',
    'docker',
    'postgres',
    'init-multi-db.sql',
  );
  const lines = readFileSync(initSqlPath, 'utf8').split(/\r?\n/);
  // Dòng 437..571 của init-multi-db.sql (bỏ dòng \c billing_db của psql)
  return lines
    .slice(436, 571)
    .filter((line) => !line.trim().startsWith('\\c'))
    .join('\n');
}

runIntegration(
  'CoinLedgerService & WalletService PostgreSQL integration (disposable DB)',
  () => {
    const tempDbName = `billing_wallet_test_${Date.now()}`;
    let adminDs: DataSource;
    let testDs: DataSource;
    let coinLedger: CoinLedgerService;
    let walletRepo: WalletRepository;
    let walletService: WalletService;

    beforeAll(async () => {
      const dbConfig = buildDatabaseConfig(process.env);
      adminDs = new DataSource({
        type: 'postgres',
        host: dbConfig.host,
        port: dbConfig.port,
        username: dbConfig.username,
        password: dbConfig.password,
        database: 'postgres',
        synchronize: false,
      });
      await adminDs.initialize();
      await adminDs.query(`CREATE DATABASE "${tempDbName}"`);

      testDs = new DataSource({
        type: 'postgres',
        host: dbConfig.host,
        port: dbConfig.port,
        username: dbConfig.username,
        password: dbConfig.password,
        database: tempDbName,
        entities: [BILLING_ENTITY_GLOB],
        migrations: [BILLING_MIGRATION_GLOB],
        synchronize: false,
        extra: { max: 10 },
      });
      await testDs.initialize();
      await testDs.query(extractBillingDdl());
      await testDs.runMigrations({ transaction: 'each' });

      coinLedger = new CoinLedgerService();
      walletRepo = new WalletRepository();
      walletService = new WalletService(testDs, coinLedger, walletRepo);
    });

    afterAll(async () => {
      if (testDs?.isInitialized) {
        await testDs.destroy();
      }
      if (adminDs?.isInitialized) {
        await adminDs.query(
          `DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`,
        );
        await adminDs.destroy();
      }
    });

    it('should replay same request and create new wallet with 0 Coin ON CONFLICT DO NOTHING', async () => {
      const first = await walletService.handleRecipientCompleted({
        userId: 77,
        recipientId: 10,
        idempotencyKey: 'pg-recipient-77-10',
      });
      const replay = await walletService.handleRecipientCompleted({
        userId: 77,
        recipientId: 10,
        idempotencyKey: 'pg-recipient-77-10',
      });

      expect(first).toEqual({
        status: 'REWARDED_50_COINS',
        ledgerId: expect.any(Number),
        balanceAfter: 50,
      });
      expect(replay).toEqual({
        status: 'IGNORED_DUPLICATE_IDEMPOTENT',
        ledgerId: first.status === 'REWARDED_50_COINS' ? first.ledgerId : 0,
        balanceAfter: 50,
      });

      const view = await walletService.getWallet(77);
      expect(view.coinBalance).toBe(50);
      expect(view.ledgers).toHaveLength(1);
    });

    it('should reject key different payload with 409 Conflict on PostgreSQL', async () => {
      await walletService.deductCoins({
        userId: 2,
        amount: 10,
        reasonCode: 'MATCHING_DEDUCT',
        refId: 'pg-ms-1',
        idempotencyKey: 'pg-shared-key-1',
      });

      await expect(
        walletService.deductCoins({
          userId: 2,
          amount: 20,
          reasonCode: 'MATCHING_DEDUCT',
          refId: 'pg-ms-1',
          idempotencyKey: 'pg-shared-key-1',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should rollback both user_wallet and coin_ledger when transaction fails', async () => {
      const before = await walletService.getWallet(1);

      await expect(
        testDs.transaction('READ COMMITTED', async (manager) => {
          await coinLedger.applyCoinChange(manager, {
            userId: 1,
            amount: -20,
            reasonCode: 'MATCHING_DEDUCT',
            refId: 'pg-rb-1',
            idempotencyKey: 'pg-rb-key-1',
          });
          throw new Error('Force PostgreSQL transaction rollback');
        }),
      ).rejects.toThrow('Force PostgreSQL transaction rollback');

      const after = await walletService.getWallet(1);
      expect(after.coinBalance).toBe(before.coinBalance);
      expect(
        after.ledgers.some((l) => l.idempotencyKey === 'pg-rb-key-1'),
      ).toBe(false);
    });

    it('should deny negative balance and enforce locked_coin <= coin_balance check constraint', async () => {
      await expect(
        walletService.deductCoins({
          userId: 1,
          amount: 999999,
          reasonCode: 'MATCHING_DEDUCT',
          refId: 'pg-neg-1',
          idempotencyKey: 'pg-neg-key-1',
        }),
      ).rejects.toMatchObject({
        response: { errorCode: 'INSUFFICIENT_COIN_BALANCE' },
      });

      // Khoá thử 100/120 Coin trên user 1 (chuẩn bị cho module rút tiền ở prompt sau)
      await testDs.query(
        'UPDATE user_wallet SET locked_coin = 100 WHERE user_id = 1',
      );
      await expect(
        walletService.deductCoins({
          userId: 1,
          amount: 50,
          reasonCode: 'MATCHING_DEDUCT',
          refId: 'pg-locked-1',
          idempotencyKey: 'pg-locked-key-1',
        }),
      ).rejects.toMatchObject({
        response: { errorCode: 'INSUFFICIENT_AVAILABLE_COIN' },
      });
      await testDs.query(
        'UPDATE user_wallet SET locked_coin = 0 WHERE user_id = 1',
      );
    });

    it('should serialize concurrent same wallet deductions and concurrent retries with FOR UPDATE', async () => {
      // Tạo ví user 88 với đúng 50 Coin
      await testDs.transaction('READ COMMITTED', (manager) =>
        coinLedger.applyCoinChange(manager, {
          userId: 88,
          amount: 50,
          reasonCode: 'RECIPIENT_COMPLETE',
          refType: 'RECIPIENT',
          refId: '1',
          idempotencyKey: 'pg-seed-88',
        }),
      );

      // 8 request đồng thời cùng idempotencyKey: chỉ trừ 1 lần (-10 => còn 40)
      const sameKeyResults = await Promise.all(
        Array.from({ length: 8 }, () =>
          walletService.deductCoins({
            userId: 88,
            amount: 10,
            reasonCode: 'MATCHING_DEDUCT',
            refId: 'pg-conc-same',
            idempotencyKey: 'pg-conc-same-key',
          }),
        ),
      );
      expect(sameKeyResults.filter((r) => !r.idempotentReplay)).toHaveLength(1);
      expect(sameKeyResults.filter((r) => r.idempotentReplay)).toHaveLength(7);

      // 6 request đồng thời khác idempotencyKey (mỗi request trừ 10 trên số dư 40): đúng 4 thành công, 2 lỗi
      const distinctResults = await Promise.allSettled(
        Array.from({ length: 6 }, (_, idx) =>
          walletService.deductCoins({
            userId: 88,
            amount: 10,
            reasonCode: 'MATCHING_DEDUCT',
            refId: `pg-conc-${idx}`,
            idempotencyKey: `pg-conc-distinct-${idx}`,
          }),
        ),
      );
      expect(
        distinctResults.filter((r) => r.status === 'fulfilled'),
      ).toHaveLength(4);
      expect(
        distinctResults.filter((r) => r.status === 'rejected'),
      ).toHaveLength(2);

      const finalWallet = await walletService.getWallet(88);
      expect(finalWallet.coinBalance).toBe(0);
    });

    it('should return 0 for missing wallet, not mutate on GET, compute todayCheckedIn/todaySpinsLeft, and page owner ledger on PostgreSQL', async () => {
      // 1. User 9999 chưa có ví: trả 0 Coin, không tạo dòng trong user_wallet
      const missingView = await walletService.getWallet(9999);
      expect(missingView).toEqual({
        userId: 9999,
        coinBalance: 0,
        availableCoin: 0,
        lockedCoin: 0,
        totalCoin: 0,
        currentStreak: 0,
        lastCheckinDate: null,
        todayCheckedIn: false,
        todaySpinsLeft: 1,
        ledgers: [],
        deadLetterQueueCount: 0,
      });
      const dbCheck: Array<{ user_id: number }> = await testDs.query(
        'SELECT user_id FROM user_wallet WHERE user_id = $1',
        [9999],
      );
      expect(dbCheck).toHaveLength(0);

      // 2. Khoá 30 Coin trên user 1 (120 Coin) và kiểm tra availableCoin/lockedCoin/totalCoin
      await testDs.query(
        'UPDATE user_wallet SET locked_coin = 30 WHERE user_id = 1',
      );
      const user1BeforeCheckin = await walletService.getWallet(1);
      expect(user1BeforeCheckin).toMatchObject({
        userId: 1,
        coinBalance: 120,
        availableCoin: 90,
        lockedCoin: 30,
        totalCoin: 120,
        todayCheckedIn: false,
        todaySpinsLeft: 1,
      });

      // Điểm danh hôm nay cho user 1 -> todayCheckedIn = true
      await walletService.dailyCheckin(1);
      const user1AfterCheckin = await walletService.getWallet(1);
      expect(user1AfterCheckin.todayCheckedIn).toBe(true);
      expect(user1AfterCheckin.totalCoin).toBe(130);
      expect(user1AfterCheckin.availableCoin).toBe(100);
      expect(user1AfterCheckin.lockedCoin).toBe(30);

      // 3. Phân trang & lọc lịch sử sổ cái của user 88 trên PostgreSQL
      const page1 = await walletService.getWalletLedger(88, {
        page: 1,
        pageSize: 3,
        type: 'DEBIT',
        sort: 'createdAt:desc',
      });
      expect(page1.userId).toBe(88);
      expect(page1.total).toBe(5);
      expect(page1.items).toHaveLength(3);
      expect(page1.hasNextPage).toBe(true);
      for (const item of page1.items) {
        expect(item.userId).toBe(88);
        expect(item.type).toBe('DEBIT');
        expect(item.amount).toBe(-10);
      }
    });

    it('should reject duplicate date 409, reset streak on missed day, handle midnight, and not double grant concurrent check-in on PostgreSQL', async () => {
      // Tạo ví user 501 đã điểm danh ngày 2026-11-05 với streak = 6 (bỏ lỡ ngày 06 và 07)
      await testDs.query(
        `INSERT INTO user_wallet (user_id, coin_balance, current_streak, last_checkin_date)
         VALUES (501, 100, 6, '2026-11-05')`,
      );
      await testDs.query(
        `INSERT INTO daily_checkin (user_id, checkin_date, streak_day, coins_earned)
         VALUES (501, '2026-11-05', 6, 10)`,
      );

      const day8MorningVn = new Date('2026-11-08T01:00:00.000Z'); // 08:00 giờ VN
      const statusBefore = await walletService.getCheckinStatus(
        501,
        { month: '2026-11' },
        day8MorningVn,
      );
      expect(statusBefore).toMatchObject({
        userId: 501,
        today: '2026-11-08',
        todayCheckedIn: false,
        storedStreak: 6,
        currentStreak: 0,
        nextStreakDay: 1,
        streakBroken: true,
        todayRewardCoins: 10,
        checkedInDates: ['2026-11-05'],
      });

      // 8 request điểm danh đồng thời cho user 501 vào ngày 2026-11-08: chỉ 1 thành công, 7 bị chặn 409, streak reset về 1
      const concurrentCheckins = await Promise.allSettled(
        Array.from({ length: 8 }, () =>
          walletService.dailyCheckin(501, day8MorningVn),
        ),
      );
      const fulfilled = concurrentCheckins.filter(
        (r) => r.status === 'fulfilled',
      );
      const rejected = concurrentCheckins.filter(
        (r) => r.status === 'rejected',
      );
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(7);

      const statusAfterDay8 = await walletService.getCheckinStatus(
        501,
        { month: '2026-11' },
        day8MorningVn,
      );
      expect(statusAfterDay8).toMatchObject({
        userId: 501,
        todayCheckedIn: true,
        storedStreak: 1,
        currentStreak: 1,
        nextStreakDay: 2,
        streakBroken: false,
        checkedInDates: ['2026-11-05', '2026-11-08'],
      });

      // Điểm danh lại lúc 23:59:59+07:00 cùng ngày 2026-11-08 -> 409 ALREADY_CHECKED_IN_TODAY
      await expect(
        walletService.dailyCheckin(501, new Date('2026-11-08T16:59:59.000Z')),
      ).rejects.toMatchObject({
        response: { errorCode: 'ALREADY_CHECKED_IN_TODAY' },
      });

      // Sang 00:00:01+07:00 ngày 2026-11-09 -> điểm danh thành công, streak tăng lên 2
      const day9Result = await walletService.dailyCheckin(
        501,
        new Date('2026-11-08T17:00:01.000Z'),
      );
      expect(day9Result).toMatchObject({
        userId: 501,
        coinsEarned: 10,
        currentStreak: 2,
        coinBalance: 120,
      });
    });

    it('should enforce Matching Saga deduct/refund invariants, reject over-refund, and never refund twice under concurrency on PostgreSQL', async () => {
      // Hoàn khi chưa có deduction gốc -> 409 ORIGINAL_DEDUCTION_NOT_FOUND
      await expect(
        walletService.refundCoins({
          userId: 501,
          amount: 10,
          refId: 'pg-ms-missing-1',
          idempotencyKey: 'pg-refund-missing-1',
        }),
      ).rejects.toMatchObject({
        response: { errorCode: 'ORIGINAL_DEDUCTION_NOT_FOUND' },
      });

      // Trừ 10 Coin cho phiên pg-ms-saga-1 (120 -> 110)
      const deducted = await walletService.deductCoins({
        userId: 501,
        amount: 10,
        reasonCode: 'MATCHING_DEDUCT',
        refId: 'pg-ms-saga-1',
        idempotencyKey: 'pg-deduct-ms-saga-1',
      });
      expect(deducted).toMatchObject({
        balanceAfter: 110,
        idempotentReplay: false,
      });

      // Cố trừ lần 2 cho cùng refId bằng key mới -> 409 DUPLICATE_DEDUCTION_REF
      await expect(
        walletService.deductCoins({
          userId: 501,
          amount: 10,
          reasonCode: 'MATCHING_DEDUCT',
          refId: 'pg-ms-saga-1',
          idempotencyKey: 'pg-deduct-ms-saga-1-dup',
        }),
      ).rejects.toMatchObject({
        response: { errorCode: 'DUPLICATE_DEDUCTION_REF' },
      });

      // 6 request hoàn Coin đồng thời với KHÁC idempotencyKey cho cùng refId: chỉ 1 thành công (compensated:true), 5 bị chặn 409
      const concurrentRefunds = await Promise.allSettled(
        Array.from({ length: 6 }, (_, idx) =>
          walletService.refundCoins({
            userId: 501,
            amount: 10,
            refId: 'pg-ms-saga-1',
            idempotencyKey: `pg-refund-ms-saga-1-conc-${idx}`,
          }),
        ),
      );
      expect(
        concurrentRefunds.filter((r) => r.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        concurrentRefunds.filter((r) => r.status === 'rejected'),
      ).toHaveLength(5);

      const finalView = await walletService.getWallet(501);
      expect(finalView.coinBalance).toBe(120);
    });

    it('should credit once per (userId, recipientId), ignore duplicates with different idempotencyKeys, and survive service restart on PostgreSQL', async () => {
      // Lần 1: User 601 hoàn thiện hồ sơ người nhận #88 -> nhận +50 Coin
      const first = await walletService.handleRecipientCompleted({
        userId: 601,
        recipientId: 88,
        idempotencyKey: 'pg-rcp-601-88-http',
      });
      expect(first).toEqual({
        status: 'REWARDED_50_COINS',
        ledgerId: expect.any(Number),
        balanceAfter: 50,
      });

      // Lần 2: Khởi tạo instance WalletService mới trên cùng kết nối PostgreSQL (mô phỏng restart service)
      // và gửi đồng thời 6 sự kiện cho cùng cặp (userId=601, recipientId=88) với các idempotencyKey KHÁC NHAU
      const restartedWalletService = new WalletService(
        testDs,
        new CoinLedgerService(),
        new WalletRepository(),
      );
      const duplicateDeliveries = await Promise.all(
        Array.from({ length: 6 }, (_, idx) =>
          restartedWalletService.handleRecipientCompleted({
            userId: 601,
            recipientId: 88,
            idempotencyKey: `pg-rcp-601-88-rmq-dup-${idx}`,
          }),
        ),
      );
      for (const dup of duplicateDeliveries) {
        expect(dup).toEqual({
          status: 'IGNORED_DUPLICATE_IDEMPOTENT',
          ledgerId: first.status === 'REWARDED_50_COINS' ? first.ledgerId : 0,
          balanceAfter: 50,
        });
      }

      const view601 = await restartedWalletService.getWallet(601);
      expect(view601.coinBalance).toBe(50);
      expect(view601.ledgers).toHaveLength(1);
    });

    it('should read active plans with camelCase features from PostgreSQL, return default FREE on GET /me without DB mutation, and report seed reconciliation', async () => {
      const subRepo = new SubscriptionRepository();
      const fakeHttp = new ResilientHttpService();
      jest.spyOn(fakeHttp, 'request').mockResolvedValue({
        data: { ok: true },
        telemetry: {
          serviceName: 'user-service',
          attempts: 1,
          durationMs: 1,
          circuitState: 'CLOSED',
        },
      });
      const subService = new SubscriptionService(testDs, subRepo, fakeHttp);

      // 1. Đọc danh sách gói từ PostgreSQL (seed từ init-multi-db.sql)
      const plans = await subService.getPlans();
      expect(plans).toHaveLength(3);
      expect(
        plans.map((p) => ({ code: p.code, tier: p.tier, price: p.price })),
      ).toEqual([
        { code: 'FREE', tier: 'FREE', price: 0 },
        { code: 'PLUS_MONTHLY', tier: 'PLUS', price: 49000 },
        { code: 'PRO_YEARLY', tier: 'PRO', price: 399000 },
      ]);
      expect(plans[1].features).toEqual({
        maxRecipients: 50,
        dailyFreeSpins: 3,
        bonusCoins: 200,
      });

      // 2. User 2 trên billing_db mới seed: chưa có dòng user_subscription -> trả FREE mặc định, không ghi DB
      const me2Before = await subService.getMySubscription(2);
      expect(me2Before).toMatchObject({
        userId: 2,
        subscriptionId: null,
        planCode: 'FREE',
        tier: 'FREE',
        status: 'FREE',
        isDefaultFree: true,
        isPaidEntitlement: false,
      });

      // 3. Báo cáo đối soát phát hiện user 2 lệch seed (PRO ở user_db vs FREE ở billing_db) mà không sửa DB
      const reconciliation =
        await subService.generateSeedReconciliationReport();
      expect(reconciliation.mutatedDatabase).toBe(false);
      expect(reconciliation.discrepancies).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            userId: 2,
            externalSource: 'USER_DB_SEED',
            externalTier: 'PRO',
            billingEffectiveTier: 'FREE',
            issueCode: 'SEED_MISMATCH_NO_BILLING_SUBSCRIPTION',
          }),
        ]),
      );
    });
  },
);
