import { join } from 'node:path';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModuleOptions, TypeOrmOptionsFactory } from '@nestjs/typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import { BillingConfig } from '../config/billing-config.type';
import { DatabaseConfig } from '../config/database-config.type';

export const BILLING_MIGRATIONS_TABLE = 'billing_migrations';
export const BILLING_DB_APPLICATION_NAME = 'billing-service';

/** Glob phát hiện entity cho cả chạy ts-node/jest (.ts) lẫn bản build dist (.js). */
export const BILLING_ENTITY_GLOB = join(
  __dirname,
  '..',
  '**',
  '*.entity{.ts,.js}',
);
export const BILLING_MIGRATION_GLOB = join(
  __dirname,
  'migrations',
  '*{.ts,.js}',
);

export type BillingTypeOrmOptions = PostgresConnectionOptions & {
  retryAttempts: number;
  retryDelay: number;
  autoLoadEntities: boolean;
};

/**
 * Dựng tuỳ chọn TypeORM (thuần hàm, dễ test). `synchronize` và `dropSchema` luôn false.
 */
export function buildBillingTypeOrmOptions(
  db: DatabaseConfig,
): BillingTypeOrmOptions {
  return {
    type: 'postgres',
    host: db.host,
    port: db.port,
    username: db.username,
    password: db.password,
    database: db.name,
    applicationName: BILLING_DB_APPLICATION_NAME,
    synchronize: false,
    dropSchema: false,
    migrationsRun: db.migrationsRun,
    migrationsTableName: BILLING_MIGRATIONS_TABLE,
    migrationsTransactionMode: 'each',
    entities: [BILLING_ENTITY_GLOB],
    autoLoadEntities: true,
    migrations: [BILLING_MIGRATION_GLOB],
    logging: db.logging ? 'all' : ['error', 'warn', 'migration'],
    connectTimeoutMS: db.connectTimeoutMs,
    retryAttempts: db.retryAttempts,
    retryDelay: db.retryDelayMs,
    ssl: db.ssl
      ? {
          rejectUnauthorized: db.ssl.rejectUnauthorized,
          ca: db.ssl.ca,
          key: db.ssl.key,
          cert: db.ssl.cert,
        }
      : false,
    extra: {
      max: db.maxConnections,
      statement_timeout: db.statementTimeoutMs,
      // Phiên DB chạy UTC; ngày nghiệp vụ (Asia/Ho_Chi_Minh) được tính ở tầng ứng dụng.
      options: '-c timezone=UTC',
    },
  };
}

@Injectable()
export class BillingTypeOrmConfigService implements TypeOrmOptionsFactory {
  constructor(
    private readonly configService: ConfigService<BillingConfig, true>,
  ) {}

  createTypeOrmOptions(): TypeOrmModuleOptions {
    return buildBillingTypeOrmOptions(
      this.configService.get('database', { infer: true }),
    );
  }
}
