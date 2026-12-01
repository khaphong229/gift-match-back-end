import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import { EntityManager, QueryFailedError } from 'typeorm';
import {
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
} from '../../billing-test-app';
import {
  CoinChangeCommand,
  CoinLedgerService,
  isSameCoinChange,
  MAX_COIN_BALANCE,
  MAX_COIN_CHANGE,
  validateCoinChange,
} from '../../../src/modules/wallet/coin-ledger.service';
import { toLedgerIdContract } from '../../../src/modules/wallet/entities/coin-ledger.entity';
import { WalletRepository } from '../../../src/modules/wallet/wallet.repository';
import { WalletService } from '../../../src/modules/wallet/wallet.service';

describe('CoinLedgerService & WalletService atomic ledger invariants', () => {
  const coinLedger = new CoinLedgerService();
  const walletRepo = new WalletRepository();

  it('should create a new wallet with 0 Coin on first change and refuse execution outside transaction', async () => {
    const dataSource = createInMemoryWalletDataSource([]);
    await expect(
      coinLedger.applyCoinChange(dataSource.manager, {
        userId: 99,
        amount: 50,
        reasonCode: 'RECIPIENT_COMPLETE',
        refType: 'RECIPIENT',
        refId: '10',
        idempotencyKey: 'no-tx-1',
      }),
    ).rejects.toThrow(InternalServerErrorException);

    const created = await dataSource.transaction('READ COMMITTED', (manager) =>
      coinLedger.applyCoinChange(manager, {
        userId: 99,
        amount: 50,
        reasonCode: 'RECIPIENT_COMPLETE',
        refType: 'RECIPIENT',
        refId: '10',
        idempotencyKey: 'init-wallet-99',
        description: 'Thưởng hồ sơ đầu tiên',
      }),
    );

    expect(created).toMatchObject({
      ledgerId: 1,
      userId: 99,
      amount: 50,
      balanceAfter: 50,
      reasonCode: 'RECIPIENT_COMPLETE',
      refType: 'RECIPIENT',
      refId: '10',
      idempotencyKey: 'init-wallet-99',
      replayed: false,
    });
  });

  it('should replay same request when idempotencyKey and payload match without double-counting', async () => {
    const dataSource = createInMemoryWalletDataSource([
      {
        user_id: 2,
        coin_balance: 300,
        current_streak: 0,
        last_checkin_date: null,
      },
    ]);
    const command: CoinChangeCommand = {
      userId: 2,
      amount: -10,
      reasonCode: 'MATCHING_DEDUCT',
      refId: 'ms-replay-1',
      idempotencyKey: 'idem-same-1',
      description: 'Trừ Coin phiên gợi ý',
    };

    const first = await dataSource.transaction('READ COMMITTED', (manager) =>
      coinLedger.applyCoinChange(manager, command),
    );
    const second = await dataSource.transaction('READ COMMITTED', (manager) =>
      coinLedger.applyCoinChange(manager, {
        ...command,
        description: 'Mô tả khác vẫn được coi là cùng nghiệp vụ',
      }),
    );

    expect(first.replayed).toBe(false);
    expect(first.balanceAfter).toBe(290);
    expect(second.replayed).toBe(true);
    expect(second.ledgerId).toBe(first.ledgerId);
    expect(second.balanceAfter).toBe(290);

    const wallet = await walletRepo.findWallet(dataSource.manager, 2);
    const ledgers = await walletRepo.recentLedgers(dataSource.manager, 2);
    expect(wallet?.coinBalance).toBe(290);
    expect(ledgers).toHaveLength(1);
  });

  it('should reject key different payload with 409 IDEMPOTENCY_KEY_REUSED', async () => {
    const dataSource = createInMemoryWalletDataSource([
      {
        user_id: 2,
        coin_balance: 300,
        current_streak: 0,
        last_checkin_date: null,
      },
    ]);
    await dataSource.transaction('READ COMMITTED', (manager) =>
      coinLedger.applyCoinChange(manager, {
        userId: 2,
        amount: -10,
        reasonCode: 'MATCHING_DEDUCT',
        refId: 'ms-1',
        idempotencyKey: 'shared-key-1',
      }),
    );

    const differentPayloads: CoinChangeCommand[] = [
      {
        userId: 2,
        amount: -20,
        reasonCode: 'MATCHING_DEDUCT',
        refId: 'ms-1',
        idempotencyKey: 'shared-key-1',
      },
      {
        userId: 2,
        amount: -10,
        reasonCode: 'OTHER_REASON',
        refId: 'ms-1',
        idempotencyKey: 'shared-key-1',
      },
      {
        userId: 2,
        amount: -10,
        reasonCode: 'MATCHING_DEDUCT',
        refId: 'ms-2',
        idempotencyKey: 'shared-key-1',
      },
      {
        userId: 1,
        amount: -10,
        reasonCode: 'MATCHING_DEDUCT',
        refId: 'ms-1',
        idempotencyKey: 'shared-key-1',
      },
    ];

    for (const conflictCommand of differentPayloads) {
      await expect(
        dataSource.transaction('READ COMMITTED', (manager) =>
          coinLedger.applyCoinChange(manager, conflictCommand),
        ),
      ).rejects.toMatchObject({
        response: { errorCode: 'IDEMPOTENCY_KEY_REUSED' },
      });
      await expect(
        dataSource.transaction('READ COMMITTED', (manager) =>
          coinLedger.applyCoinChange(manager, conflictCommand),
        ),
      ).rejects.toThrow(ConflictException);
    }

    const wallet = await walletRepo.findWallet(dataSource.manager, 2);
    expect(wallet?.coinBalance).toBe(290);
  });

  it('should rollback both wallet and ledger when transaction fails or hits locked_coin constraint (23514)', async () => {
    const dataSource = createInMemoryWalletDataSource([
      {
        user_id: 2,
        coin_balance: 100,
        current_streak: 0,
        last_checkin_date: null,
      },
    ]);

    await expect(
      dataSource.transaction('READ COMMITTED', async (manager) => {
        await coinLedger.applyCoinChange(manager, {
          userId: 2,
          amount: -40,
          reasonCode: 'MATCHING_DEDUCT',
          refId: 'ms-rollback',
          idempotencyKey: 'idem-rollback-1',
        });
        throw new Error('Downstream step failed inside same transaction');
      }),
    ).rejects.toThrow('Downstream step failed inside same transaction');

    const wallet = await walletRepo.findWallet(dataSource.manager, 2);
    const ledgers = await walletRepo.recentLedgers(dataSource.manager, 2);
    expect(wallet?.coinBalance).toBe(100);
    expect(ledgers).toHaveLength(0);

    // Giả lập lỗi Postgres 23514 (CHECK locked_coin <= coin_balance từ migration M002) khi UPDATE user_wallet
    const checkError = new QueryFailedError(
      'UPDATE user_wallet',
      [],
      Object.assign(new Error('check violation'), { code: '23514' }),
    );
    const fakeManager = {
      queryRunner: { isTransactionActive: true },
      query: jest.fn((sql: string) => {
        if (sql.includes('INSERT INTO user_wallet')) return Promise.resolve([]);
        if (sql.includes('FROM user_wallet')) {
          return Promise.resolve([
            {
              user_id: 2,
              coin_balance: 100,
              current_streak: 0,
              last_checkin_date: null,
            },
          ]);
        }
        if (sql.includes('FROM coin_ledger WHERE idempotency_key')) {
          return Promise.resolve([]);
        }
        if (sql.includes('INSERT INTO coin_ledger')) {
          return Promise.resolve([
            {
              id: '1',
              user_id: 2,
              amount: -80,
              balance_after: 20,
              reason_code: 'MATCHING_DEDUCT',
              ref_type: null,
              ref_id: 'ms-lock',
              idempotency_key: 'idem-lock-check',
              description: null,
              created_at: new Date(),
            },
          ]);
        }
        if (sql.includes('UPDATE user_wallet')) {
          return Promise.reject(checkError);
        }
        return Promise.resolve([]);
      }),
    } as unknown as EntityManager;

    await expect(
      coinLedger.applyCoinChange(fakeManager, {
        userId: 2,
        amount: -80,
        reasonCode: 'MATCHING_DEDUCT',
        refId: 'ms-lock',
        idempotencyKey: 'idem-lock-check',
      }),
    ).rejects.toMatchObject({
      response: { errorCode: 'INSUFFICIENT_AVAILABLE_COIN' },
    });
  });

  it('should deny negative balance, amount=0, non-integer amounts, and overflow above INT4', async () => {
    const dataSource = createInMemoryWalletDataSource([
      {
        user_id: 2,
        coin_balance: 15,
        current_streak: 0,
        last_checkin_date: null,
      },
    ]);

    await expect(
      dataSource.transaction('READ COMMITTED', (manager) =>
        coinLedger.applyCoinChange(manager, {
          userId: 2,
          amount: -20,
          reasonCode: 'MATCHING_DEDUCT',
          refId: 'ms-neg',
          idempotencyKey: 'idem-neg-1',
        }),
      ),
    ).rejects.toMatchObject({
      response: {
        errorCode: 'INSUFFICIENT_COIN_BALANCE',
        coinBalance: 15,
        requiredAmount: 20,
      },
    });

    expect(() =>
      validateCoinChange({
        userId: 2,
        amount: 0,
        reasonCode: 'MATCHING_DEDUCT',
        idempotencyKey: 'zero-key',
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      validateCoinChange({
        userId: 2,
        amount: 1.5,
        reasonCode: 'MATCHING_DEDUCT',
        idempotencyKey: 'float-key',
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      validateCoinChange({
        userId: 2,
        amount: MAX_COIN_CHANGE + 1,
        reasonCode: 'MATCHING_DEDUCT',
        idempotencyKey: 'huge-key',
      }),
    ).toThrow(BadRequestException);

    const richDataSource = createInMemoryWalletDataSource([
      {
        user_id: 3,
        coin_balance: MAX_COIN_BALANCE - 5,
        current_streak: 0,
        last_checkin_date: null,
      },
    ]);
    await expect(
      richDataSource.transaction('READ COMMITTED', (manager) =>
        coinLedger.applyCoinChange(manager, {
          userId: 3,
          amount: 10,
          reasonCode: 'DAILY_CHECKIN',
          idempotencyKey: 'overflow-balance',
        }),
      ),
    ).rejects.toMatchObject({
      response: { errorCode: 'COIN_BALANCE_LIMIT_EXCEEDED' },
    });
  });

  it('should serialize concurrent same wallet deductions and concurrent duplicate retries safely', async () => {
    const dataSource = createInMemoryWalletDataSource([
      {
        user_id: 2,
        coin_balance: 50,
        current_streak: 0,
        last_checkin_date: null,
      },
    ]);
    const walletService = new WalletService(dataSource, coinLedger, walletRepo);

    // 10 retry đồng thời với CÙNG idempotencyKey: chỉ trừ đúng 1 lần (10 Coin)
    const retryResults = await Promise.all(
      Array.from({ length: 10 }, () =>
        walletService.deductCoins({
          userId: 2,
          amount: 10,
          reasonCode: 'MATCHING_DEDUCT',
          refId: 'ms-concurrent-retry',
          idempotencyKey: 'idem-concurrent-retry-1',
        }),
      ),
    );
    expect(retryResults.filter((r) => !r.idempotentReplay)).toHaveLength(1);
    expect(retryResults.filter((r) => r.idempotentReplay)).toHaveLength(9);
    for (const res of retryResults) {
      expect(res.balanceAfter).toBe(40);
      expect(res.ledgerId).toBe(1);
    }

    // 6 yêu cầu trừ 10 Coin đồng thời với KHÁC idempotencyKey trên số dư 40: chỉ 4 thành công, 2 bị từ chối
    const deductAttempts = await Promise.allSettled(
      Array.from({ length: 6 }, (_, idx) =>
        walletService.deductCoins({
          userId: 2,
          amount: 10,
          reasonCode: 'MATCHING_DEDUCT',
          refId: `ms-concurrent-${idx}`,
          idempotencyKey: `idem-concurrent-distinct-${idx}`,
        }),
      ),
    );
    const fulfilled = deductAttempts.filter((a) => a.status === 'fulfilled');
    const rejected = deductAttempts.filter((a) => a.status === 'rejected');
    expect(fulfilled).toHaveLength(4);
    expect(rejected).toHaveLength(2);

    const finalWallet = await walletService.getWallet(2);
    expect(finalWallet.coinBalance).toBe(0);
    expect(finalWallet.ledgers).toHaveLength(5);
  });

  it('should prevent refunding more coins than debited for the same refId and preserve SVC-3 number ledgerId contract', async () => {
    const dataSource = createInMemoryWalletDataSource([
      {
        user_id: 2,
        coin_balance: 100,
        current_streak: 0,
        last_checkin_date: null,
      },
    ]);
    const walletService = new WalletService(dataSource, coinLedger, walletRepo);

    const deducted = await walletService.deductCoins({
      userId: 2,
      amount: 10,
      reasonCode: 'MATCHING_DEDUCT',
      refId: 'ms-saga-99',
      idempotencyKey: 'deduct-ms-saga-99',
    });
    expect(typeof deducted.ledgerId).toBe('number');
    expect(deducted.balanceAfter).toBe(90);

    // Hoàn vượt quá số đã trừ (hoặc hoàn khi chưa trừ) -> 409 REFUND_EXCEEDS_DEBIT
    await expect(
      walletService.refundCoins({
        userId: 2,
        amount: 20,
        refId: 'ms-saga-99',
        idempotencyKey: 'refund-too-much',
      }),
    ).rejects.toMatchObject({
      response: { errorCode: 'REFUND_EXCEEDS_DEBIT', debited: 10, refunded: 0 },
    });

    const refunded = await walletService.refundCoins({
      userId: 2,
      amount: 10,
      refId: 'ms-saga-99',
      idempotencyKey: 'refund-ms-saga-99',
    });
    expect(refunded).toEqual({
      ledgerId: 2,
      balanceAfter: 100,
      compensated: true,
    });

    // Hoàn lần 2 với key mới cho cùng refId đã hoàn đủ -> 409 REFUND_EXCEEDS_DEBIT
    await expect(
      walletService.refundCoins({
        userId: 2,
        amount: 10,
        refId: 'ms-saga-99',
        idempotencyKey: 'refund-ms-saga-99-duplicate-new-key',
      }),
    ).rejects.toMatchObject({
      response: {
        errorCode: 'REFUND_EXCEEDS_DEBIT',
        debited: 10,
        refunded: 10,
      },
    });

    // Kiểm tra bảo vệ BIGSERIAL: number trong ngưỡng safe integer, throw nếu vượt 2^53 - 1
    expect(toLedgerIdContract(42)).toBe(42);
    expect(() => toLedgerIdContract('9007199254740993')).toThrow(RangeError);
    expect(
      isSameCoinChange(
        {
          user_id: 2,
          amount: -10,
          reason_code: 'MATCHING_DEDUCT',
          ref_type: null,
          ref_id: 'ms-1',
        },
        validateCoinChange({
          userId: 2,
          amount: -10,
          reasonCode: 'MATCHING_DEDUCT',
          refId: 'ms-1',
          idempotencyKey: 'k1',
        }),
      ),
    ).toBe(true);
  });

  it('should grant WELCOME_FREE_BONUS once on first wallet initialization when FREE plan bonusCoins > 0', async () => {
    const plansWithFreeBonus = DEFAULT_SIM_PLANS.map((p) =>
      p.code === 'FREE'
        ? {
            ...p,
            features: {
              max_recipients: 3,
              daily_free_spins: 1,
              bonus_coins: 50,
            },
          }
        : p,
    );
    const dataSource = createInMemoryWalletDataSource(
      [
        {
          user_id: 1,
          coin_balance: 0,
          current_streak: 0,
          last_checkin_date: null,
        },
      ],
      [],
      [],
      plansWithFreeBonus,
    );
    const walletService = new WalletService(dataSource, coinLedger, walletRepo);

    // 1. User 99 mới hoàn toàn mở ví lần đầu (GET /wallet) -> nhận đúng 50 Coin WELCOME_FREE_BONUS
    const firstOpen = await walletService.getWallet(99);
    expect(firstOpen).toMatchObject({
      userId: 99,
      coinBalance: 50,
      availableCoin: 50,
    });
    expect(firstOpen.ledgers).toHaveLength(1);
    expect(firstOpen.ledgers[0]).toMatchObject({
      userId: 99,
      amount: 50,
      balanceAfter: 50,
      reasonCode: 'WELCOME_FREE_BONUS',
      idempotencyKey: 'welcome-free-bonus:99',
    });

    // 2. Mở ví lần 2 và điểm danh -> không cộng trùng WELCOME_FREE_BONUS (50 + 10 = 60)
    const secondOpen = await walletService.getWallet(99);
    expect(secondOpen.coinBalance).toBe(50);
    expect(secondOpen.ledgers).toHaveLength(1);

    const afterCheckin = await walletService.dailyCheckin(
      99,
      new Date('2026-11-17T02:00:00.000Z'),
    );
    expect(afterCheckin.coinBalance).toBe(60);

    // 3. User 100 mới hoàn toàn điểm danh trước khi mở ví -> nhận cả WELCOME_FREE_BONUS (50) + DAILY_CHECKIN (10) = 60
    const directCheckin = await walletService.dailyCheckin(
      100,
      new Date('2026-11-17T02:00:00.000Z'),
    );
    expect(directCheckin.coinBalance).toBe(60);
    const u100Ledgers = await walletRepo.recentLedgers(dataSource.manager, 100);
    expect(u100Ledgers.map((l) => [l.reasonCode, l.amount])).toEqual([
      ['WELCOME_FREE_BONUS', 50],
      ['DAILY_CHECKIN', 10],
    ]);

    // 4. User 1 đã có sẵn ví từ trước (dù số dư = 0) không bị cộng bù lại WELCOME_FREE_BONUS
    const existingWallet = await walletService.getWallet(1);
    expect(existingWallet.coinBalance).toBe(0);
    expect(existingWallet.ledgers).toHaveLength(0);
  });
});
