import { config as loadDotenv } from 'dotenv';
import { DataSource } from 'typeorm';
import { buildDatabaseConfig } from '../../src/config/database.config';
import { buildBillingTypeOrmOptions } from '../../src/database/typeorm-config.service';
import { BILLING_ENTITIES } from '../../src/modules/billing-entities';
import { SubscriptionPlanEntity } from '../../src/modules/subscription/entities';
import {
  LuckySpinRewardEntity,
  UserWalletEntity,
} from '../../src/modules/wallet/entities';

/**
 * Kiểm tra READ-ONLY schema + seed billing_db với entity (chỉ khi BILLING_DB_SMOKE=true).
 * Phiên DB bật `default_transaction_read_only=on` nên mọi lệnh ghi đều bị Postgres từ chối.
 * Ví dụ: $env:BILLING_DB_SMOKE='true'; npx jest apps/billing-service/test/modules/billing-schema.smoke.spec.ts
 */
const runSmoke = process.env.BILLING_DB_SMOKE === 'true';
if (runSmoke) {
  loadDotenv({ quiet: true });
}
const describeSmoke = runSmoke ? describe : describe.skip;

describeSmoke(
  'billing_db schema & seed (read-only, BILLING_DB_SMOKE=true)',
  () => {
    let dataSource: DataSource;

    beforeAll(async () => {
      const options = buildBillingTypeOrmOptions(
        buildDatabaseConfig(process.env),
      );
      dataSource = new DataSource({
        ...options,
        entities: [...BILLING_ENTITIES],
        migrations: [],
        synchronize: false,
        migrationsRun: false,
        extra: {
          ...options.extra,
          options: '-c timezone=UTC -c default_transaction_read_only=on',
        },
      });
      await dataSource.initialize();
    }, 30000);

    afterAll(async () => {
      if (dataSource?.isInitialized) {
        await dataSource.destroy();
      }
    });

    it('should run in a read-only session', async () => {
      const rows: Array<{ ro: string }> = await dataSource.query(
        "SELECT current_setting('default_transaction_read_only') AS ro",
      );

      expect(rows[0].ro).toBe('on');
    });

    it('should have no schema drift between entities and billing_db', async () => {
      // log() chỉ sinh SQL trong bộ nhớ, KHÔNG thực thi.
      const sql = await dataSource.driver.createSchemaBuilder().log();

      expect(sql.upQueries.map((q) => q.query)).toEqual([]);
    });

    it('should match seed: plan durations 30/30/365 and VND prices as numbers', async () => {
      const plans = await dataSource
        .getRepository(SubscriptionPlanEntity)
        .find({
          order: { id: 'ASC' },
        });

      expect(plans.map((p) => [p.code, p.billingCycleDays, p.price])).toEqual([
        ['FREE', 30, 0],
        ['PLUS_MONTHLY', 30, 49000],
        ['PRO_YEARLY', 365, 399000],
      ]);
    });

    it('should match seed: wallet user 2 has 500 Coin (DB), not 300 (old mock)', async () => {
      const wallet = await dataSource
        .getRepository(UserWalletEntity)
        .findOneBy({ userId: 2 });

      expect(wallet?.coinBalance).toBe(500);
    });

    it('should match seed: 4 lucky spin slots weighted 45/25/10/20', async () => {
      const rewards = await dataSource
        .getRepository(LuckySpinRewardEntity)
        .find({
          order: { sortOrder: 'ASC' },
        });

      expect(rewards.map((r) => r.probabilityWeight)).toEqual([45, 25, 10, 20]);
    });
  },
);
