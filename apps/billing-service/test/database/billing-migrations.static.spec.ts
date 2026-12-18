import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { MigrationInterface } from 'typeorm';
import { BILLING_MIGRATION_GLOB } from '../../src/database/typeorm-config.service';

const MIGRATIONS_DIR = resolve(__dirname, '../../src/database/migrations');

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

const ORIGINAL_COLUMNS_THAT_MUST_SURVIVE = [
  'coin_balance',
  'current_streak',
  'last_checkin_date',
  'amount',
  'amount_paid',
  'balance_after',
  'provider_tx_id',
  'order_code',
];

interface LoadedMigration {
  file: string;
  timestamp: number;
  source: string;
  className: string;
  instance: MigrationInterface;
}

function isMigrationConstructor(
  value: unknown,
): value is new () => MigrationInterface {
  return (
    typeof value === 'function' &&
    typeof (value as { prototype?: { up?: unknown } }).prototype?.up ===
      'function'
  );
}

function loadMigrations(): LoadedMigration[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
    .sort()
    .map((file) => {
      const fullPath = join(MIGRATIONS_DIR, file);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const moduleExports = require(fullPath) as Record<string, unknown>;
      const entries = Object.entries(moduleExports).filter(([, value]) =>
        isMigrationConstructor(value),
      );
      if (entries.length !== 1) {
        throw new Error(`${file} phải export đúng 1 migration class`);
      }
      const [className, ctor] = entries[0];
      if (!isMigrationConstructor(ctor)) {
        throw new Error(`${file} export không hợp lệ`);
      }
      return {
        file,
        timestamp: Number(file.split('-')[0]),
        source: readFileSync(fullPath, 'utf8'),
        className,
        instance: new ctor(),
      };
    });
}

describe('Billing migrations (static safety checks)', () => {
  const migrations = loadMigrations();

  it('should provide the foundation migration map in module order', () => {
    expect(migrations.map((m) => m.className)).toEqual([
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
      'BillingPayosVietqrAndRenewalReminder1794096000033',
      'BillingSupportedBankLocalLogoUrl1794096000034',
      'BillingEnableDefaultWithdrawalModes1794096000035',
    ]);
  });

  it('should use unique increasing timestamps that match class and name', () => {
    const timestamps = migrations.map((m) => m.timestamp);
    expect(new Set(timestamps).size).toBe(timestamps.length);
    expect([...timestamps].sort((a, b) => a - b)).toEqual(timestamps);
    for (const migration of migrations) {
      expect(migration.className.endsWith(String(migration.timestamp))).toBe(
        true,
      );
      expect(migration.instance.name).toBe(migration.className);
      expect(typeof migration.instance.down).toBe('function');
    }
  });

  it('should never drop, truncate or delete from the 9 original billing tables', () => {
    for (const migration of migrations) {
      for (const table of ORIGINAL_TABLES) {
        expect({
          file: migration.file,
          drops: new RegExp(
            `DROP\\s+TABLE\\s+(IF\\s+EXISTS\\s+)?"?${table}"?\\b`,
            'i',
          ).test(migration.source),
          truncates: new RegExp(
            `TRUNCATE\\s+(TABLE\\s+)?"?${table}\\b`,
            'i',
          ).test(migration.source),
          deletes: new RegExp(`DELETE\\s+FROM\\s+"?${table}\\b`, 'i').test(
            migration.source,
          ),
        }).toEqual({
          file: migration.file,
          drops: false,
          truncates: false,
          deletes: false,
        });
      }
    }
  });

  it('should never drop legacy columns such as coin_balance', () => {
    for (const migration of migrations) {
      for (const column of ORIGINAL_COLUMNS_THAT_MUST_SURVIVE) {
        expect({
          file: migration.file,
          column,
          dropped: new RegExp(
            `DROP\\s+COLUMN\\s+"?${column}"?\\s*[,;\\n'\`]`,
            'i',
          ).test(migration.source),
        }).toEqual({ file: migration.file, column, dropped: false });
      }
    }
  });

  it('should target billing_db only (no other service database, no psql meta-commands, no synchronize)', () => {
    for (const migration of migrations) {
      expect(migration.source).not.toMatch(
        /\b(user_db|catalog_db|matching_db|reminder_db)\b/,
      );
      expect(migration.source).not.toMatch(/\\connect/);
      expect(migration.source).not.toMatch(/synchronize\s*:\s*true/);
    }
  });

  it('should not seed or backfill business data (no PRO backfill, no reward backfill)', () => {
    for (const migration of migrations) {
      expect(migration.source).not.toMatch(
        /INSERT\s+INTO\s+(user_subscription|coin_ledger|user_wallet|payment_transaction)\b/i,
      );
      expect(migration.source).not.toMatch(
        /UPDATE\s+(user_wallet|coin_ledger|user_subscription)\s+SET/i,
      );
    }
  });

  it('should be discovered by the configured migration glob', () => {
    expect(BILLING_MIGRATION_GLOB.replace(/\\/g, '/')).toContain(
      '/database/migrations/',
    );
  });

  it('should reconcile missing payout transaction and coin_ledger metadata columns idempotently in M024', () => {
    const m024 = migrations.find(
      (m) =>
        m.className ===
        'BillingPayoutTransactionSchemaReconciliation1794096000023',
    );
    expect(m024).toBeDefined();
    if (!m024) {
      return;
    }

    for (const column of [
      'beneficiary_snapshot',
      'provider_payload',
      'error_code',
      'error_message',
      'idempotency_key',
      'initiated_at',
      'completed_at',
    ]) {
      expect(m024.source).toMatch(
        new RegExp(`ADD\\s+COLUMN\\s+IF\\s+NOT\\s+EXISTS\\s+${column}\\b`, 'i'),
      );
    }

    expect(m024.source).toMatch(
      /ALTER\s+TABLE\s+coin_ledger[\s\S]*?ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+metadata\s+JSONB/i,
    );
    expect(m024.source).toContain('uq_coin_payout_transaction_idempotency_key');
    expect(m024.source).toContain(
      'idx_coin_payout_transaction_reconcile_pending',
    );
    expect(m024.source).toContain('chk_billing_audit_log_actor_type');
    expect(m024.source).toContain('SYSTEM_JOB');
    expect(m024.source).toContain('WEBHOOK');
    expect(m024.source).toContain('assertSafeToRollback');
  });
});
