import { registerAs } from '@nestjs/config';
import { DatabaseConfig } from './database-config.type';

export function buildDatabaseConfig(
  env: Record<string, string | undefined> = process.env,
): DatabaseConfig {
  return {
    host: env.DATABASE_HOST ?? 'localhost',
    port: env.DATABASE_PORT ? parseInt(env.DATABASE_PORT, 10) : 5432,
    username: env.DATABASE_USERNAME ?? 'postgres',
    password: env.DATABASE_PASSWORD ?? 'secret',
    name: env.MATCHING_DATABASE_NAME ?? 'matching_db',
    synchronize: env.DATABASE_SYNCHRONIZE === 'true',
    maxConnections: env.DATABASE_MAX_CONNECTIONS
      ? parseInt(env.DATABASE_MAX_CONNECTIONS, 10)
      : 20,
    logging: env.NODE_ENV !== 'production',
    sslEnabled: env.DATABASE_SSL_ENABLED === 'true',
    rejectUnauthorized: env.DATABASE_REJECT_UNAUTHORIZED === 'true',
    ca: env.DATABASE_CA,
    key: env.DATABASE_KEY,
    cert: env.DATABASE_CERT,
  };
}

export default registerAs<DatabaseConfig>('database', () =>
  buildDatabaseConfig(process.env),
);
