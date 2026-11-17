import 'dotenv/config';
import { DataSource } from 'typeorm';
import { buildCatalogDatabaseConfig } from '../config/catalog-database.config';
import { buildCatalogTypeOrmOptions } from './catalog-typeorm-config.service';

/**
 * DataSource riêng cho TypeORM CLI của SVC-2 (Catalog Service -> catalog_db).
 * Không dùng chung data-source với user_db hay billing_db.
 */
export default new DataSource({
  ...buildCatalogTypeOrmOptions(buildCatalogDatabaseConfig(process.env)),
  synchronize: false,
  migrationsRun: false,
});
