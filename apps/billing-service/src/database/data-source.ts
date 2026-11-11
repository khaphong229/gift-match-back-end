import 'dotenv/config';
import { DataSource } from 'typeorm';
import { buildDatabaseConfig } from '../config/database.config';
import { buildBillingTypeOrmOptions } from './typeorm-config.service';

/**
 * DataSource RIÊNG cho TypeORM CLI của Billing (chỉ trỏ billing_db qua BILLING_DATABASE_NAME).
 * Không dùng data-source của user-service. Xem apps/billing-service/docs/MIGRATIONS.md.
 * Chỉ export DEFAULT một DataSource (yêu cầu của TypeORM CLI).
 */
export default new DataSource({
  ...buildBillingTypeOrmOptions(buildDatabaseConfig(process.env)),
  synchronize: false,
  migrationsRun: false,
});
