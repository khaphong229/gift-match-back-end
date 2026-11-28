import { AppConfig } from './app-config.type';
import { CloudinaryConfig } from './cloudinary-config.type';
import { DatabaseConfig } from './database-config.type';
import { PayosConfig } from './payos-config.type';
import { SecurityConfig } from './security-config.type';

/**
 * Kiểu tổng hợp cho `ConfigService<BillingConfig, true>` (typed + đã validate).
 */
export interface BillingConfig {
  app: AppConfig;
  database: DatabaseConfig;
  security: SecurityConfig;
  /** Optional để tương thích test dựng ConfigService thủ công; thiếu => payOS fail closed. */
  payos?: PayosConfig;
  /** Optional cho tích hợp upload video nhận thưởng lên Cloudinary; thiếu => fail closed khi upload. */
  cloudinary?: CloudinaryConfig;
}
