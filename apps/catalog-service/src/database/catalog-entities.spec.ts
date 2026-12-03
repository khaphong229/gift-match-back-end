import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { DataSource, getMetadataArgsStorage, QueryRunner } from 'typeorm';
import {
  decimalNumericTransformer,
  integerNumericTransformer,
} from '../common/numeric.transformer';
import {
  buildCatalogDatabaseConfig,
  CatalogConfig,
  CatalogDatabaseConfigError,
  FOREIGN_SERVICE_DATABASES,
} from '../config/catalog-database.config';
import {
  AffiliateClickEntity,
  CATALOG_ENTITIES,
  DiscoveryCollectionEntity,
  DiscoveryCollectionItemEntity,
  GiftMeaningEntity,
  ProductEntity,
  ProductMeaningEntity,
  ProductTagEntity,
  TagEntity,
} from '../entities';
import {
  CATALOG_MIGRATIONS_TABLE,
  CatalogTypeOrmConfigService,
} from './catalog-typeorm-config.service';
import { InitCatalogSchema1762000000000 } from './migrations/1762000000000-InitCatalogSchema';

describe('Catalog Database Isolation, Migration & 8 TypeORM Entities (SVC-2)', () => {
  it('should register all 8 TypeORM entities matching catalog_db schema tables, indexes, composite keys, and FK isolation', () => {
    const storage = getMetadataArgsStorage();
    const tableByTarget = new Map<unknown, string>();

    for (const table of storage.tables) {
      tableByTarget.set(table.target, table.name ?? '');
    }

    expect(CATALOG_ENTITIES).toHaveLength(8);
    expect(tableByTarget.get(TagEntity)).toBe('tag');
    expect(tableByTarget.get(GiftMeaningEntity)).toBe('gift_meaning');
    expect(tableByTarget.get(ProductEntity)).toBe('product');
    expect(tableByTarget.get(ProductTagEntity)).toBe('product_tag');
    expect(tableByTarget.get(ProductMeaningEntity)).toBe('product_meaning');
    expect(tableByTarget.get(AffiliateClickEntity)).toBe('affiliate_click');
    expect(tableByTarget.get(DiscoveryCollectionEntity)).toBe(
      'discovery_collection',
    );
    expect(tableByTarget.get(DiscoveryCollectionItemEntity)).toBe(
      'discovery_collection_item',
    );

    const productColumns = storage.columns
      .filter((col) => col.target === ProductEntity)
      .map((col) => col.options.name ?? col.propertyName);
    expect(productColumns).toEqual(
      expect.arrayContaining([
        'sku',
        'price',
        'original_price',
        'thumbnail_url',
        'images',
        'affiliate_url',
        'merchant_source',
        'external_item_id',
        'custom_meaning_text',
        'rating',
        'review_count',
        'click_count',
        'status',
        'deleted_at',
      ]),
    );

    const indexNames = storage.indices
      .filter((idx) => idx.target === ProductEntity || idx.target === TagEntity)
      .map((idx) => idx.name);
    expect(indexNames).toEqual(
      expect.arrayContaining([
        'idx_tag_category_active',
        'idx_product_status_price',
        'idx_product_status_clicks',
      ]),
    );

    const productTagPkCols = storage.columns
      .filter((col) => col.target === ProductTagEntity && col.options.primary)
      .map((col) => col.options.name);
    expect(productTagPkCols).toEqual(['product_id', 'tag_id']);

    const productMeaningPkCols = storage.columns
      .filter(
        (col) => col.target === ProductMeaningEntity && col.options.primary,
      )
      .map((col) => col.options.name);
    expect(productMeaningPkCols).toEqual(['product_id', 'meaning_id']);

    const collectionItemPkCols = storage.columns
      .filter(
        (col) =>
          col.target === DiscoveryCollectionItemEntity && col.options.primary,
      )
      .map((col) => col.options.name);
    expect(collectionItemPkCols).toEqual(['collection_id', 'product_id']);

    // Đảm bảo affiliate_click không tạo FK sang bảng user/recipient ở user_db
    const affiliateJoinColumns = storage.joinColumns.filter(
      (jc) => jc.target === AffiliateClickEntity,
    );
    expect(affiliateJoinColumns.map((jc) => jc.name)).toEqual(['product_id']);
  });

  it('should convert PostgreSQL NUMERIC columns accurately and reject empty strings, scientific notation, decimals on integer columns, and unsafe integers', () => {
    expect(integerNumericTransformer.from('650000')).toBe(650000);
    expect(integerNumericTransformer.from('-0')).toBe(0);
    expect(integerNumericTransformer.from(null)).toBeNull();
    expect(integerNumericTransformer.to(89000)).toBe(89000);
    expect(integerNumericTransformer.to('89000')).toBe('89000');

    expect(() => integerNumericTransformer.to(99.5)).toThrow(RangeError);
    expect(() => integerNumericTransformer.to('')).toThrow(RangeError);
    expect(() => integerNumericTransformer.to('   ')).toThrow(RangeError);
    expect(() => integerNumericTransformer.to('1e5')).toThrow(RangeError);
    expect(() => integerNumericTransformer.from('999999999999999999')).toThrow(
      RangeError,
    );

    expect(decimalNumericTransformer.from('4.90')).toBeCloseTo(4.9);
    expect(decimalNumericTransformer.from(undefined)).toBeNull();
    expect(decimalNumericTransformer.to(4.85)).toBe(4.85);
    expect(() => decimalNumericTransformer.from('')).toThrow(RangeError);
  });

  it('should default catalog_db independently from DATABASE_NAME and block foreign DBs, synchronize=true, or weak production credentials', () => {
    const valid = buildCatalogDatabaseConfig({
      DATABASE_NAME: 'user_db',
      DATABASE_SYNCHRONIZE: 'true',
      DATABASE_HOST: 'postgres',
      DATABASE_PORT: '5432',
      DATABASE_MAX_CONNECTIONS: '150',
      CATALOG_DATABASE_MAX_CONNECTIONS: '20',
      DATABASE_USERNAME: 'postgres',
      DATABASE_PASSWORD: 'secret',
    });

    expect(valid.name).toBe('catalog_db');
    expect(valid.synchronize).toBe(false);
    expect(valid.maxConnections).toBe(20);

    for (const foreignDb of FOREIGN_SERVICE_DATABASES) {
      expect(() =>
        buildCatalogDatabaseConfig({
          CATALOG_DATABASE_NAME: foreignDb,
          DATABASE_PASSWORD: 'secret',
        }),
      ).toThrow(CatalogDatabaseConfigError);
    }

    expect(() =>
      buildCatalogDatabaseConfig({
        CATALOG_DATABASE_SYNCHRONIZE: 'true',
        DATABASE_PASSWORD: 'secret',
      }),
    ).toThrow(CatalogDatabaseConfigError);

    expect(() =>
      buildCatalogDatabaseConfig({
        NODE_ENV: 'production',
        DATABASE_HOST: 'db.internal',
        DATABASE_USERNAME: 'catalog_user',
        DATABASE_PASSWORD: 'secret',
      }),
    ).toThrow(CatalogDatabaseConfigError);

    const validProd = buildCatalogDatabaseConfig({
      NODE_ENV: 'production',
      DATABASE_HOST: 'db.internal',
      DATABASE_USERNAME: 'catalog_user',
      DATABASE_PASSWORD: 'StrongCatalogProdPassword#2026',
    });
    expect(validProd.name).toBe('catalog_db');
    expect(validProd.synchronize).toBe(false);
  });

  it('should expose strongly typed TypeOrmModuleOptions from CatalogTypeOrmConfigService', () => {
    const dbConfig = buildCatalogDatabaseConfig({
      CATALOG_DATABASE_NAME: 'catalog_db',
      DATABASE_PASSWORD: 'secret',
    });
    const configService = new ConfigService<CatalogConfig, true>({
      catalogDatabase: dbConfig,
    });
    const factory = new CatalogTypeOrmConfigService(configService);
    const options = factory.createTypeOrmOptions() as Record<string, unknown>;

    expect(options.type).toBe('postgres');
    expect(options.database).toBe('catalog_db');
    expect(options.synchronize).toBe(false);
    expect(options.dropSchema).toBe(false);
    expect(options.migrationsTableName).toBe(CATALOG_MIGRATIONS_TABLE);
    expect(options.entities).toHaveLength(8);
  });

  it('should execute InitCatalogSchema1762000000000 up and down cleanly with all 8 tables, 20 tags, 5 meanings, and <=100k product seed', async () => {
    const queries: string[] = [];
    const mockQueryRunner = {
      query: jest.fn((sql: string) => {
        queries.push(sql);
        return Promise.resolve([]);
      }),
    } as unknown as QueryRunner;

    const migration = new InitCatalogSchema1762000000000();
    await migration.up(mockQueryRunner);

    const combinedUpSql = queries.join('\n');
    for (const tableName of [
      'tag',
      'gift_meaning',
      'product',
      'product_tag',
      'product_meaning',
      'affiliate_click',
      'discovery_collection',
      'discovery_collection_item',
    ]) {
      expect(combinedUpSql).toContain(
        `CREATE TABLE IF NOT EXISTS ${tableName}`,
      );
    }
    expect(combinedUpSql).toContain("'GM-SACHET-105'");
    expect(combinedUpSql).toContain('89000');
    expect(combinedUpSql).toContain("'UNDER_100K'");
    expect(combinedUpSql).toContain("'thang-tien'");
    expect(combinedUpSql).toContain("'mother'");

    queries.length = 0;
    await migration.down(mockQueryRunner);
    expect(queries[0]).toContain(
      'DROP TABLE IF EXISTS discovery_collection_item;',
    );
    expect(queries[0]).toContain('DROP TABLE IF EXISTS tag;');

    const prevNodeEnv = process.env.NODE_ENV;
    delete process.env.CATALOG_ALLOW_MIGRATION_DOWN;
    process.env.NODE_ENV = 'production';
    try {
      await expect(migration.down(mockQueryRunner)).rejects.toThrow(
        /Chặn rollback DROP TABLE/,
      );
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('should build full TypeORM EntityMetadatas graph without relation/FK errors and enforce static project-rules invariants', async () => {
    class MetadataVerifyingDataSource extends DataSource {
      async verifyMetadatas(): Promise<void> {
        await this.buildMetadatas();
      }
    }

    const dbConfig = buildCatalogDatabaseConfig({
      CATALOG_DATABASE_NAME: 'catalog_db',
      DATABASE_PASSWORD: 'secret',
    });
    const ds = new MetadataVerifyingDataSource({
      type: 'postgres',
      database: dbConfig.name,
      entities: [...CATALOG_ENTITIES],
    });
    await ds.verifyMetadatas();

    expect(ds.entityMetadatas).toHaveLength(8);
    const collectionMeta = ds.entityMetadatas.find(
      (m) => m.tableName === 'discovery_collection',
    );
    expect(collectionMeta?.foreignKeys[0]?.onDelete).toBe('SET NULL');

    const collectTs = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          out.push(...collectTs(full));
        } else if (full.endsWith('.ts')) {
          out.push(full);
        }
      }
      return out;
    };

    const catalogRoot = resolve(__dirname, '..');
    const allFiles = collectTs(catalogRoot);
    const prodFiles = allFiles.filter((f) => !f.endsWith('.spec.ts'));
    const specFiles = allFiles.filter((f) => f.endsWith('.spec.ts'));

    for (const filePath of prodFiles) {
      const content = readFileSync(filePath, 'utf8');
      const normalized = filePath.replace(/\\/g, '/');
      if (!normalized.endsWith('/config/catalog-database.config.ts')) {
        expect(content).not.toMatch(
          /\b(user_db|matching_db|reminder_db|billing_db)\.[a-z_]/i,
        );
      }
      expect(content).not.toMatch(/synchronize\s*:\s*true/);
      expect(content).not.toMatch(/from\s+['"]axios['"]/);
      expect(content).not.toMatch(/\bfetch\s*\(/);
      if (normalized.endsWith('.controller.ts')) {
        expect(content).toContain('@ApiTags(');
      }
    }

    for (const specPath of specFiles) {
      const specContent = readFileSync(specPath, 'utf8');
      expect(specContent).not.toMatch(/\b(it|test|describe)\.only\s*\(/);
    }
  });
});
