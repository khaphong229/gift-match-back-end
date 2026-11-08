import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ConflictException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { buildDatabaseConfig } from '../../config/database.config';
import {
  BILLING_ENTITY_GLOB,
  BILLING_MIGRATION_GLOB,
} from '../../database/typeorm-config.service';
import { CoinLedgerService } from './coin-ledger.service';
import { WalletRepository } from './wallet.repository';
import { WalletService } from './wallet.service';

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
  },
);
