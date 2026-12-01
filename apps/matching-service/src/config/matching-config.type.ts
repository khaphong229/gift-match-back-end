import { AppConfig } from './app-config.type';
import { DatabaseConfig } from './database-config.type';

export interface MatchingConfig {
  app: AppConfig;
  database: DatabaseConfig;
}
