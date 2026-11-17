import { config as loadDotenv } from 'dotenv';
import { DataSource } from 'typeorm';
import { buildDatabaseConfig } from '../../src/config/database.config';
import { buildBillingTypeOrmOptions } from '../../src/database/typeorm-config.service';

/**
 * Smoke test DB có điều kiện: chỉ chạy khi BILLING_DB_SMOKE=true và Postgres thật đang sẵn sàng.
 * Mặc định bị skip để `npm test` không phụ thuộc hạ tầng.
 * Ví dụ: $env:BILLING_DB_SMOKE='true'; npx jest apps/billing-service/test/database/billing-db.smoke.spec.ts
 */
const runSmoke = process.env.BILLING_DB_SMOKE === 'true';
if (runSmoke) {
  // Nạp .env local (không ghi đè biến đã có); không in giá trị.
  loadDotenv({ quiet: true });
}
const describeSmoke = runSmoke ? describe : describe.skip;

const BILLING_TABLES = [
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

describeSmoke('billing_db smoke (BILLING_DB_SMOKE=true)', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    const options = buildBillingTypeOrmOptions(
      buildDatabaseConfig(process.env),
    );
    dataSource = new DataSource({ ...options, entities: [], migrations: [] });
    await dataSource.initialize();
  }, 30000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  });

  it('should connect to billing_db with UTC session', async () => {
    const rows: Array<{ name: string; tz: string }> = await dataSource.query(
      "SELECT current_database() AS name, current_setting('TimeZone') AS tz",
    );

    expect(rows[0].name).toBe('billing_db');
    expect(rows[0].tz).toBe('UTC');
  });

  it('should find all 9 billing tables from the DDL', async () => {
    const rows: Array<{ table_name: string }> = await dataSource.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [BILLING_TABLES],
    );

    expect(rows.map((r) => r.table_name).sort()).toEqual(
      [...BILLING_TABLES].sort(),
    );
  });
});
