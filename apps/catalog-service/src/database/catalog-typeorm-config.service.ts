import { join } from 'node:path';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModuleOptions, TypeOrmOptionsFactory } from '@nestjs/typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import {
  CatalogConfig,
  CatalogDatabaseConfig,
} from '../config/catalog-database.config';
import { CATALOG_ENTITIES } from '../entities';
import { InitCatalogSchema1762000000000 } from './migrations/1762000000000-InitCatalogSchema';
import { AddAffiliateClickIndexes1762000100000 } from './migrations/1762000100000-AddAffiliateClickIndexes';

export const CATALOG_MIGRATIONS_TABLE = 'catalog_migrations';
export const CATALOG_DB_APPLICATION_NAME = 'catalog-service';

export const CATALOG_MIGRATION_GLOB = join(
  __dirname,
  'migrations',
  '*{.ts,.js}',
);

export const CATALOG_MIGRATIONS = [
  InitCatalogSchema1762000000000,
  AddAffiliateClickIndexes1762000100000,
] as const;

export type CatalogTypeOrmOptions = PostgresConnectionOptions & {
  retryAttempts: number;
  retryDelay: number;
  autoLoadEntities: boolean;
};

/**
 * Dựng tuỳ chọn TypeORM cô lập cho SVC-2 (catalog_db).
 * synchronize và dropSchema luôn bị khóa false.
 */
export function buildCatalogTypeOrmOptions(
  db: CatalogDatabaseConfig,
): CatalogTypeOrmOptions {
  return {
    type: 'postgres',
    host: db.host,
    port: db.port,
    username: db.username,
    password: db.password,
    database: db.name,
    applicationName: CATALOG_DB_APPLICATION_NAME,
    synchronize: false,
    dropSchema: false,
    migrationsRun: db.migrationsRun,
    migrationsTableName: CATALOG_MIGRATIONS_TABLE,
    migrationsTransactionMode: 'each',
    entities: [...CATALOG_ENTITIES],
    autoLoadEntities: true,
    migrations: [...CATALOG_MIGRATIONS],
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
      options: '-c timezone=UTC',
    },
  };
}

@Injectable()
export class CatalogTypeOrmConfigService implements TypeOrmOptionsFactory {
  constructor(
    private readonly configService: ConfigService<CatalogConfig, true>,
  ) {}

  createTypeOrmOptions(): TypeOrmModuleOptions {
    const db = this.configService.get('catalogDatabase', { infer: true });
    return buildCatalogTypeOrmOptions(db);
  }
}
