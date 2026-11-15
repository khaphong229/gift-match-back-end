import { AppConfig } from './app-config.type';
import { CloudinaryConfig } from './cloudinary-config.type';
import { DatabaseConfig } from './database-config.type';
import { SecurityConfig } from './security-config.type';
import { TingeeConfig } from './tingee-config.type';

/**
 * Kiểu tổng hợp cho `ConfigService<BillingConfig, true>` (typed + đã validate).
 */
export interface BillingConfig {
  app: AppConfig;
  database: DatabaseConfig;
  security: SecurityConfig;
  /** Optional để không phá các test cũ dựng ConfigService thủ công; thiếu ⇒ Tingee fail closed. */
  tingee?: TingeeConfig;
  /** Optional cho tích hợp upload video nhận thưởng lên Cloudinary; thiếu ⇒ fail closed khi upload. */
  cloudinary?: CloudinaryConfig;
}
