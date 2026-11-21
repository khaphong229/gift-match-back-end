import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { DataSource, QueryFailedError } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import { buildDatabaseConfig } from '../../src/config/database.config';
import { DatabaseConfig } from '../../src/config/database-config.type';
import { BillingMigrationGuardError } from '../../src/database/migration-helpers';
import {
  BILLING_MIGRATION_GLOB,
  BILLING_MIGRATIONS_TABLE,
} from '../../src/database/typeorm-config.service';

/**
 * Integration test up/down trên DATABASE TẠM (billing_mig_test_<timestamp>), KHÔNG chạy vào billing_db thật.
 * Chỉ chạy khi BILLING_DB_MIGRATION_TEST=true:
 *   $env:BILLING_DB_MIGRATION_TEST='true'; npx jest apps/billing-service/test/database/billing-migrations.integration.spec.ts
 * DB tạm được dựng từ section billing_db của docker/postgres/init-multi-db.sql (đọc, không sửa) và bị xoá sau test.
 */
const runDbTest = process.env.BILLING_DB_MIGRATION_TEST === 'true';
if (runDbTest) {
  loadDotenv({ quiet: true });
}
const describeDb = runDbTest ? describe : describe.skip;

const TEST_DB_PREFIX = 'billing_mig_test_';
const DDL_PATH = resolve(
  __dirname,
  '../../../../docker/postgres/init-multi-db.sql',
);
const ORIGINAL_TABLES = [
  'subscription_plan',
  'user_subscription',
  'payment_transaction',
  'user_wallet',
  'coin_ledger',
  'daily_checkin',
  'product_view_session',
  'lucky_spin_reward',
  'lucky_spin_log',
];
const NEW_RELATIONS = [
  'idempotency_record',
  'coin_reservation',
  'inbox_message',
  'outbox_event',
  'billing_audit_log',
  'supported_bank',
  'direct_debit_mandate',
  'subscription_renewal_attempt',
  'v_billing_wallet_reconciliation',
  'v_billing_payment_reconciliation',
];
const FINGERPRINT = 'a'.repeat(64);

function billingDdlSection(): string {
  const sql = readFileSync(DDL_PATH, 'utf8').replace(/\r\n/g, '\n');
  const section = sql.split('\\connect billing_db')[1];
  if (!section) {
    throw new Error('Không tìm thấy section billing_db trong DDL');
  }
  return section;
}

function pgErrorCode(error: unknown): string | undefined {
  if (error instanceof QueryFailedError) {
    const driverError: unknown = error.driverError;
    if (
      typeof driverError === 'object' &&
      driverError !== null &&
      'code' in driverError
    ) {
      return String((driverError as { code: unknown }).code);
    }
  }
  return undefined;
}

async function expectPgError(
  action: Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  try {
    await action;
  } catch (error: unknown) {
    expect(pgErrorCode(error)).toBe(expectedCode);
    return;
  }
  throw new Error(`Expected Postgres error ${expectedCode}`);
}

interface Snapshot {
  counts: Record<string, number>;
  wallets: Array<{ user_id: number; coin_balance: number }>;
}

describeDb('Billing migrations up/down on disposable DB', () => {
  // Lưu ý: thân describe vẫn chạy khi describe.skip => chỉ đọc config trong beforeAll.
  let base: DatabaseConfig;
  const testDbName = `${TEST_DB_PREFIX}${Date.now()}`;
  let admin: DataSource;
  let db: DataSource;
  let before: Snapshot;

  function connection(database: string): PostgresConnectionOptions {
    return {
      type: 'postgres',
      host: base.host,
      port: base.port,
      username: base.username,
      password: base.password,
      database,
      ssl: base.ssl
        ? {
            rejectUnauthorized: base.ssl.rejectUnauthorized,
            ca: base.ssl.ca,
            key: base.ssl.key,
            cert: base.ssl.cert,
          }
        : false,
      extra: { options: '-c timezone=UTC' },
    };
  }

  async function count(sql: string): Promise<number> {
    const rows: Array<{ count: string }> = await db.query(sql);
    return Number(rows[0].count);
  }

  async function snapshot(): Promise<Snapshot> {
    const counts: Record<string, number> = {};
    for (const table of ORIGINAL_TABLES) {
      counts[table] = await count(`SELECT count(*) AS count FROM ${table}`);
    }
    const wallets: Array<{ user_id: number; coin_balance: number }> =
      await db.query(
        'SELECT user_id, coin_balance FROM user_wallet ORDER BY user_id',
      );
    return { counts, wallets };
  }

  async function relationExists(name: string): Promise<boolean> {
    const rows: Array<{ exists: boolean }> = await db.query(
      'SELECT to_regclass($1) IS NOT NULL AS exists',
      [`public.${name}`],
    );
    return rows[0].exists;
  }

  async function columnsOf(table: string): Promise<string[]> {
    const rows: Array<{ column_name: string }> = await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1 ORDER BY column_name`,
      [table],
    );
    return rows.map((r) => r.column_name);
  }

  beforeAll(async () => {
    base = buildDatabaseConfig(process.env);
    expect(testDbName.startsWith(TEST_DB_PREFIX)).toBe(true);
    admin = new DataSource(connection('postgres'));
    await admin.initialize();
    await admin.query(`CREATE DATABASE "${testDbName}"`);

    db = new DataSource({
      ...connection(testDbName),
      entities: [],
      migrations: [BILLING_MIGRATION_GLOB],
      migrationsTableName: BILLING_MIGRATIONS_TABLE,
      migrationsTransactionMode: 'each',
      synchronize: false,
    });
    await db.initialize();

    // Dựng billing_db "gốc" (DDL + seed) rồi thêm lịch sử giả lập trước khi migrate.
    await db.query(billingDdlSection());
    await db.query(
      "INSERT INTO coin_ledger (user_id, amount, balance_after, reason_code, idempotency_key) VALUES (1, 10, 130, 'DAILY_CHECKIN', 'pre-migration-checkin-1')",
    );
    await db.query(
      'UPDATE user_wallet SET coin_balance = 130 WHERE user_id = 1',
    );
    await db.query(
      "INSERT INTO daily_checkin (user_id, checkin_date, streak_day, coins_earned) VALUES (1, '2026-11-07', 3, 10)",
    );
    await db.query(
      "INSERT INTO payment_transaction (user_id, plan_id, order_code, amount, provider) VALUES (1, 2, 'GM-PRE-001', 49000, 'SEPAY')",
    );
    before = await snapshot();
  }, 60000);

  afterAll(async () => {
    if (db?.isInitialized) {
      await db.destroy();
    }
    if (admin?.isInitialized) {
      if (/^billing_mig_test_\d+$/.test(testDbName)) {
        await admin.query(
          `DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`,
        );
      }
      await admin.destroy();
    }
  }, 60000);

  it('should migrate schema on fresh billing_db', async () => {
    const applied = await db.runMigrations({ transaction: 'each' });

    expect(applied.map((m) => m.name)).toEqual([
      'BillingIdempotencyFoundation1794096000000',
      'BillingWalletReservation1794096000001',
      'BillingPaymentSnapshot1794096000002',
      'BillingInboxOutbox1794096000003',
      'BillingAuditLog1794096000004',
      'BillingReconciliationViews1794096000005',
      'BillingSupportedBank1794096000006',
      'BillingDirectDebitMandate1794096000007',
      'BillingSubscriptionRenewalAttempt1794096000008',
      'BillingLuckySpinConfigAndIdempotency1794096000009',
      'BillingProductViewSessionIndexes1794096000010',
      'BillingRewardVideoAndSettings1794096000011',
      'BillingReferralAndRewardRecord1794096000012',
      'BillingCoinConversionRuleAndQuote1794096000013',
      'BillingUserBankAccount1794096000014',
      'BillingCoinWithdrawalAndPayout1794096000015',
      'BillingVoucherAndRedemption1794096000016',
      'BillingSubscriptionPlanAdminConfig1794096000017',
      'BillingSupportedBankAdminGovernance1794096000018',
      'BillingAdminCoinAndWithdrawalSettings1794096000019',
      'BillingAdminLuckySpinGovernance1794096000020',
      'BillingAdminReportingAuditIndexes1794096000021',
      'BillingIntegrationOutboxJobsAndLocks1794096000022',
      'BillingPayoutTransactionSchemaReconciliation1794096000023',
      'BillingSupportedBankUnifiedFlagsAndSoftDelete1794096000024',
      'BillingSubscriptionPlanProStandardization1794096000025',
      'BillingRewardVideoPerVideoCoinAndLifetimeUnique1794096000026',
      'BillingRewardVideoLocalMediaUrls1794096000027',
      'BillingLuckySpinMultipleDraftWheels1794096000028',
      'BillingRewardVideoDetectedAspectRatio1794096000029',
      'BillingLuckySpinWheelSoftDelete1794096000030',
      'BillingProductViewMultiTurnPerDay1794096000031',
      'BillingRewardVideoOncePerDayPerUser1794096000032',
    ]);
    for (const relation of NEW_RELATIONS) {
      expect({ relation, exists: await relationExists(relation) }).toEqual({
        relation,
        exists: true,
      });
    }
    expect(await columnsOf('user_wallet')).toEqual(
      expect.arrayContaining([
        'coin_balance',
        'locked_coin',
        'available_coin',
        'version',
      ]),
    );
    expect(await columnsOf('payment_transaction')).toEqual(
      expect.arrayContaining([
        'plan_snapshot',
        'idempotency_key',
        'request_fingerprint',
        'currency',
        'expires_at',
        'version',
        'deleted_at',
      ]),
    );
    expect(await columnsOf('coin_payout_transaction')).toEqual(
      expect.arrayContaining([
        'beneficiary_snapshot',
        'provider_payload',
        'error_code',
        'error_message',
        'idempotency_key',
        'initiated_at',
        'completed_at',
      ]),
    );
    expect(await columnsOf('coin_ledger')).toEqual(
      expect.arrayContaining(['metadata']),
    );
    expect(await columnsOf('supported_bank')).toEqual(
      expect.arrayContaining([
        'supports_withdrawal',
        'supports_auto_renew',
        'deleted_at',
      ]),
    );
    expect(await columnsOf('reward_video')).toEqual(
      expect.arrayContaining([
        'reward_coin',
        'cloudinary_public_id',
        'deleted_at',
      ]),
    );
  }, 60000);

  it('should preserve existing balances and rows while standardizing active PRO plans', async () => {
    const after = await snapshot();
    expect(after).toEqual({
      ...before,
      counts: {
        ...before.counts,
        subscription_plan: before.counts.subscription_plan + 1,
      },
    });

    const activePaidPlans: Array<{
      code: string;
      tier: string;
      billing_cycle_days: number;
    }> = await db.query(
      `SELECT code, tier, billing_cycle_days
         FROM subscription_plan
        WHERE is_active = true
          AND deleted_at IS NULL
          AND tier <> 'FREE'
        ORDER BY billing_cycle_days ASC`,
    );
    expect(activePaidPlans).toEqual([
      { code: 'PRO_MONTHLY', tier: 'PRO', billing_cycle_days: 30 },
      { code: 'PRO_YEARLY', tier: 'PRO', billing_cycle_days: 365 },
    ]);

    const wallets: Array<{
      user_id: number;
      coin_balance: number;
      locked_coin: number;
      available_coin: number;
    }> = await db.query(
      'SELECT user_id, coin_balance, locked_coin, available_coin FROM user_wallet ORDER BY user_id',
    );
    for (const wallet of wallets) {
      expect(wallet.locked_coin).toBe(0);
      expect(wallet.available_coin).toBe(wallet.coin_balance);
      expect(wallet.available_coin + wallet.locked_coin).toBe(
        wallet.coin_balance,
      );
    }
    expect(wallets.map((w) => [w.user_id, w.coin_balance])).toEqual([
      [1, 130],
      [2, 500],
    ]);
  });

  it('should roll back M027..M024 cleanly on empty columns, upgrade legacy M016 rows without data loss, and re-apply', async () => {
    // Undo M033, M032, M031, M030, M029, M028, M027, M026, M025, M024 theo thứ tự ngược lại
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    expect(await columnsOf('coin_payout_transaction')).not.toContain(
      'beneficiary_snapshot',
    );
    expect(await columnsOf('coin_ledger')).not.toContain('metadata');
    expect(await columnsOf('supported_bank')).not.toContain(
      'supports_withdrawal',
    );
    expect(await columnsOf('reward_video')).not.toContain('reward_coin');
    expect(await snapshot()).toEqual({
      ...before,
      counts: {
        ...before.counts,
        subscription_plan: before.counts.subscription_plan + 1,
      },
    });

    // Giả lập DB đã có dữ liệu ở bảng coin_payout_transaction phiên bản M016 cũ (chỉ có recipient_snapshot/failure_code)
    const legacyQuoteRows: Array<{ id: string }> = await db.query(`
      INSERT INTO coin_conversion_quote (
        user_id, rate_version, coin_amount, coin_unit, vnd_unit,
        gross_vnd, fee_vnd, net_vnd, rule_effective_at, expires_at
      )
      VALUES (1, 1, 50, 1, 1000, 50000, 0, 50000, now(), now() + interval '5 minutes')
      RETURNING id
    `);
    const legacyResRows: Array<{ id: string }> = await db.query(`
      INSERT INTO coin_reservation (user_id, amount, purpose, idempotency_key)
      VALUES (1, 50, 'WITHDRAWAL', 'legacy-m016-res-1')
      RETURNING id
    `);
    await db.query(
      'UPDATE user_wallet SET locked_coin = locked_coin + 50, version = version + 1 WHERE user_id = 1',
    );
    const legacyWdRows: Array<{ id: string }> = await db.query(
      `INSERT INTO coin_withdrawal_request (
         user_id, quote_id, bank_account_id, reservation_id,
         coin_amount, gross_vnd, fee_vnd, net_vnd, status
       )
       VALUES (1, $1, uuid_generate_v4(), $2, 50, 50000, 0, 50000, 'APPROVED')
       RETURNING id`,
      [legacyQuoteRows[0].id, legacyResRows[0].id],
    );
    const legacyPayoutRows: Array<{ id: string }> = await db.query(
      `INSERT INTO coin_payout_transaction (
         withdrawal_id, user_id, provider, amount_vnd, status,
         recipient_snapshot, failure_code, failure_message
       )
       VALUES (
         $1, 1, 'TINGEE', 50000, 'FAILED',
         '{"bankBIN":"970422","maskedAccount":"****9999"}'::jsonb,
         'LEGACY_BANK_REJECTED',
         'Legacy failure before M024'
       )
       RETURNING id`,
      [legacyWdRows[0].id],
    );

    const reapplied = await db.runMigrations({ transaction: 'each' });
    expect(reapplied.map((m) => m.name)).toEqual([
      'BillingPayoutTransactionSchemaReconciliation1794096000023',
      'BillingSupportedBankUnifiedFlagsAndSoftDelete1794096000024',
      'BillingSubscriptionPlanProStandardization1794096000025',
      'BillingRewardVideoPerVideoCoinAndLifetimeUnique1794096000026',
      'BillingRewardVideoLocalMediaUrls1794096000027',
      'BillingLuckySpinMultipleDraftWheels1794096000028',
      'BillingRewardVideoDetectedAspectRatio1794096000029',
      'BillingLuckySpinWheelSoftDelete1794096000030',
      'BillingProductViewMultiTurnPerDay1794096000031',
      'BillingRewardVideoOncePerDayPerUser1794096000032',
    ]);

    const upgradedRows: Array<{
      id: string;
      beneficiary_snapshot: Record<string, unknown>;
      error_code: string | null;
      error_message: string | null;
      initiated_at: Date | null;
      completed_at: Date | null;
    }> = await db.query(
      `SELECT id, beneficiary_snapshot, error_code, error_message, initiated_at, completed_at
         FROM coin_payout_transaction
        WHERE id = $1`,
      [legacyPayoutRows[0].id],
    );
    expect(upgradedRows).toHaveLength(1);
    expect(upgradedRows[0].beneficiary_snapshot).toEqual({
      bankBIN: '970422',
      maskedAccount: '****9999',
    });
    expect(upgradedRows[0].error_code).toBe('LEGACY_BANK_REJECTED');
    expect(upgradedRows[0].error_message).toBe('Legacy failure before M024');
    expect(upgradedRows[0].initiated_at).not.toBeNull();
    expect(upgradedRows[0].completed_at).not.toBeNull();

    // Undo M031, M030, M029, M028, M027, M026, M025 để kiểm tra riêng M024.down() từ chối rollback khi có dữ liệu payout lịch sử
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });
    await db.undoLastMigration({ transaction: 'each' });

    let refusedM024: unknown;
    try {
      await db.undoLastMigration({ transaction: 'each' });
    } catch (error: unknown) {
      refusedM024 = error;
    }
    expect(refusedM024).toBeInstanceOf(BillingMigrationGuardError);
    expect(String(refusedM024)).toContain('BILLING_MIGRATION_DOWN_REFUSED');

    // Áp dụng lại M025..M027 và khôi phục trạng thái ví user 1 để các bài test tiếp theo chạy độc lập
    await db.runMigrations({ transaction: 'each' });
    await db.query(
      "UPDATE coin_reservation SET status = 'RELEASED', released_at = now() WHERE id = $1",
      [legacyResRows[0].id],
    );
    await db.query(
      'UPDATE user_wallet SET locked_coin = locked_coin - 50, version = 1 WHERE user_id = 1',
    );
    expect(await snapshot()).toEqual({
      ...before,
      counts: {
        ...before.counts,
        subscription_plan: before.counts.subscription_plan + 1,
      },
    });
  }, 60000);

  it('should reject duplicate unique keys', async () => {
    await db.query(
      "INSERT INTO idempotency_record (scope, idempotency_key, request_fingerprint) VALUES ('WALLET_DEDUCT', 'k-1', $1)",
      [FINGERPRINT],
    );
    await expectPgError(
      db.query(
        "INSERT INTO idempotency_record (scope, idempotency_key, request_fingerprint) VALUES ('WALLET_DEDUCT', 'k-1', $1)",
        [FINGERPRINT],
      ),
      '23505',
    );
    // Cùng key nhưng khác scope là hợp lệ.
    await db.query(
      "INSERT INTO idempotency_record (scope, idempotency_key, request_fingerprint) VALUES ('CHECKOUT', 'k-1', $1)",
      [FINGERPRINT],
    );

    await db.query(
      "INSERT INTO inbox_message (source, message_id, payload_hash) VALUES ('SEPAY', 'evt-1', $1)",
      [FINGERPRINT],
    );
    await expectPgError(
      db.query(
        "INSERT INTO inbox_message (source, message_id, payload_hash) VALUES ('SEPAY', 'evt-1', $1)",
        [FINGERPRINT],
      ),
      '23505',
    );

    await db.query(
      "INSERT INTO payment_transaction (user_id, plan_id, order_code, amount, provider, idempotency_key) VALUES (1, 2, 'GM-IDEM-1', 49000, 'SEPAY', 'checkout-1')",
    );
    await expectPgError(
      db.query(
        "INSERT INTO payment_transaction (user_id, plan_id, order_code, amount, provider, idempotency_key) VALUES (1, 2, 'GM-IDEM-2', 49000, 'SEPAY', 'checkout-1')",
      ),
      '23505',
    );

    await db.query(
      "INSERT INTO outbox_event (aggregate_type, aggregate_id, event_type, destination, payload, dedupe_key) VALUES ('payment', 'p1', 'SUBSCRIPTION_TIER_SYNC', 'user-service', '{}'::jsonb, 'sync-p1')",
    );
    await expectPgError(
      db.query(
        "INSERT INTO outbox_event (aggregate_type, aggregate_id, event_type, destination, payload, dedupe_key) VALUES ('payment', 'p1', 'SUBSCRIPTION_TIER_SYNC', 'user-service', '{}'::jsonb, 'sync-p1')",
      ),
      '23505',
    );

    await expectPgError(
      db.query(
        "INSERT INTO coin_ledger (user_id, amount, balance_after, reason_code, idempotency_key) VALUES (1, 5, 135, 'X', 'pre-migration-checkin-1')",
      ),
      '23505',
    );
  });

  it('should lock, capture and validate wallet invariants without zero-amount ledger rows', async () => {
    const ledgerBefore = await count(
      'SELECT count(*) AS count FROM coin_ledger',
    );

    await db.transaction(async (manager) => {
      await manager.query(
        'SELECT coin_balance FROM user_wallet WHERE user_id = 1 FOR UPDATE',
      );
      await manager.query(
        "INSERT INTO coin_reservation (user_id, amount, purpose, idempotency_key) VALUES (1, 50, 'WITHDRAWAL', 'reserve-1')",
      );
      await manager.query(
        'UPDATE user_wallet SET locked_coin = locked_coin + 50, version = version + 1 WHERE user_id = 1',
      );
    });

    const locked: Array<{
      coin_balance: number;
      locked_coin: number;
      available_coin: number;
    }> = await db.query(
      'SELECT coin_balance, locked_coin, available_coin FROM user_wallet WHERE user_id = 1',
    );
    expect(locked[0]).toEqual({
      coin_balance: 130,
      locked_coin: 50,
      available_coin: 80,
    });
    // LOCK không ghi ledger.
    expect(await count('SELECT count(*) AS count FROM coin_ledger')).toBe(
      ledgerBefore,
    );

    await db.transaction(async (manager) => {
      await manager.query(
        'SELECT coin_balance FROM user_wallet WHERE user_id = 1 FOR UPDATE',
      );
      const inserted: Array<{ id: string }> = await manager.query(
        "INSERT INTO coin_ledger (user_id, amount, balance_after, reason_code, ref_type, ref_id, idempotency_key) VALUES (1, -50, 80, 'WITHDRAWAL_PAYOUT', 'coin_reservation', 'reserve-1', 'capture-reserve-1') RETURNING id",
      );
      await manager.query(
        'UPDATE user_wallet SET coin_balance = coin_balance - 50, locked_coin = locked_coin - 50, version = version + 1 WHERE user_id = 1',
      );
      await manager.query(
        "UPDATE coin_reservation SET status = 'CAPTURED', capture_ledger_id = $1, captured_at = now() WHERE idempotency_key = 'reserve-1'",
        [inserted[0].id],
      );
    });

    const reconciliation: Array<{
      coin_balance: number;
      locked_coin: number;
      locked_mismatch: string;
      last_balance_mismatch: boolean;
    }> = await db.query(
      'SELECT coin_balance, locked_coin, locked_mismatch, last_balance_mismatch FROM v_billing_wallet_reconciliation WHERE user_id = 1',
    );
    // SUM() trả bigint (string trong pg) => so sánh bằng Number.
    expect({
      ...reconciliation[0],
      locked_mismatch: Number(reconciliation[0].locked_mismatch),
    }).toEqual({
      coin_balance: 80,
      locked_coin: 0,
      locked_mismatch: 0,
      last_balance_mismatch: false,
    });

    // Vi phạm bất biến bị DB từ chối (23514 = check_violation).
    await expectPgError(
      db.query('UPDATE user_wallet SET locked_coin = 9999 WHERE user_id = 1'),
      '23514',
    );
    await expectPgError(
      db.query(
        "INSERT INTO coin_reservation (user_id, amount, purpose, idempotency_key) VALUES (1, 0, 'X', 'reserve-zero')",
      ),
      '23514',
    );
    await expectPgError(
      db.query(
        "INSERT INTO coin_reservation (user_id, amount, status, purpose, idempotency_key) VALUES (1, 5, 'CAPTURED', 'X', 'reserve-bad-capture')",
      ),
      '23514',
    );
    await expectPgError(
      db.query(
        "INSERT INTO coin_ledger (user_id, amount, balance_after, reason_code, idempotency_key) VALUES (1, 0, 80, 'LOCK', 'zero-ledger')",
      ),
      '23514',
    );
    await expectPgError(
      db.query('UPDATE user_wallet SET available_coin = 1 WHERE user_id = 1'),
      '428C9',
    );
  });

  it('should keep the audit log append-only', async () => {
    await db.query(
      "INSERT INTO billing_audit_log (actor_type, actor_id, action, entity_type, entity_id) VALUES ('SYSTEM', 'migration-test', 'TEST', 'user_wallet', '1')",
    );
    await expectPgError(
      db.query("UPDATE billing_audit_log SET action = 'TAMPER'"),
      '42501',
    );
    await expectPgError(db.query('DELETE FROM billing_audit_log'), '42501');
    await expectPgError(db.query('TRUNCATE billing_audit_log'), '42501');
  });

  it('should report unreconciled seed balances read-only without PRO or reward backfill', async () => {
    const rows: Array<{
      user_id: number;
      unexplained_balance: string;
      ledger_count: string;
    }> = await db.query(
      'SELECT user_id, unexplained_balance, ledger_count FROM v_billing_wallet_reconciliation WHERE user_id = 2',
    );

    expect(Number(rows[0].unexplained_balance)).toBe(500);
    expect(Number(rows[0].ledger_count)).toBe(0);
    expect(
      await count(
        'SELECT count(*) AS count FROM user_subscription WHERE user_id = 2',
      ),
    ).toBe(0);
    expect(
      await count(
        "SELECT count(*) AS count FROM coin_ledger WHERE reason_code = 'RECIPIENT_COMPLETE'",
      ),
    ).toBe(0);
  });

  it('should refuse a destructive rollback when new tables contain data', async () => {
    let refused: unknown;
    try {
      await db.undoLastMigration({ transaction: 'each' });
    } catch (error: unknown) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(BillingMigrationGuardError);
    expect(String(refused)).toContain('BILLING_MIGRATION_DOWN_REFUSED');
    expect(await relationExists('coin_payout_transaction')).toBe(true);
    expect(
      await count('SELECT count(*) AS count FROM coin_payout_transaction'),
    ).toBe(1);
    expect(await relationExists('billing_audit_log')).toBe(true);
    expect(await count('SELECT count(*) AS count FROM billing_audit_log')).toBe(
      1,
    );
  });
});
