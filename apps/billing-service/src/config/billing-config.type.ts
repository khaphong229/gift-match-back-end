import { AppConfig } from './app-config.type';
import { DatabaseConfig } from './database-config.type';
import { SecurityConfig } from './security-config.type';

/**
 * Kiểu tổng hợp cho `ConfigService<BillingConfig, true>` (typed + đã validate).
 */
export interface BillingConfig {
  app: AppConfig;
  database: DatabaseConfig;
  security: SecurityConfig;
}
