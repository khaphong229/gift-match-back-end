import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { config as loadDotenv } from 'dotenv';
import {
  DataSource,
  ObjectLiteral,
  QueryFailedError,
  Repository,
} from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import { CatalogModule } from '../catalog.module';
import { CatalogService } from '../catalog.service';
import {
  buildCatalogDatabaseConfig,
  CatalogDatabaseConfig,
} from '../config/catalog-database.config';
import {
  AffiliateClickEntity,
  CATALOG_ENTITIES,
  DiscoveryCollectionEntity,
  GiftMeaningEntity,
  ProductEntity,
  TagEntity,
} from '../entities';
import {
  CATALOG_MIGRATIONS,
  CATALOG_MIGRATIONS_TABLE,
} from './catalog-typeorm-config.service';

/**
 * Integration test thực tế trên PostgreSQL 17 với DATABASE TẠM (catalog_mig_test_<timestamp>),
 * tuyệt đối không chạm vào catalog_db thật.
 * Chỉ kích hoạt khi CATALOG_DB_MIGRATION_TEST=true.
 */
const runDbTest = process.env.CATALOG_DB_MIGRATION_TEST === 'true';
if (runDbTest) {
  loadDotenv({ quiet: true });
}
const describeDb = runDbTest ? describe : describe.skip;

const DDL_PATH = resolve(
  __dirname,
  '../../../../docker/postgres/init-multi-db.sql',
);

function extractCatalogDdlSection(): string {
  const fullSql = readFileSync(DDL_PATH, 'utf8').replace(/\r\n/g, '\n');
  const afterCatalogConnect = fullSql.split('\\connect catalog_db')[1];
  if (!afterCatalogConnect) {
    throw new Error(
      'Không tìm thấy phân khu catalog_db trong init-multi-db.sql',
    );
  }
  return afterCatalogConnect.split('\\connect matching_db')[0] ?? '';
}

function getPgErrorCode(error: unknown): string | undefined {
  if (error instanceof QueryFailedError) {
    const driverErr = error.driverError as { code?: unknown } | undefined;
    return driverErr?.code !== undefined ? String(driverErr.code) : undefined;
  }
  return undefined;
}

jest.setTimeout(60000);

describeDb(
  'Catalog PostgreSQL 17 Live Migration, Seed Idempotency & TypeORM Entities Integration',
  () => {
    let base: CatalogDatabaseConfig;
    const testDbName = `catalog_mig_test_${Date.now()}`;
    let adminDs: DataSource;
    let testDs: DataSource;

    function buildConn(database: string): PostgresConnectionOptions {
      return {
        type: 'postgres',
        host: base.host,
        port: base.port,
        username: base.username,
        password: base.password,
        database,
        entities: [...CATALOG_ENTITIES],
        migrations: [...CATALOG_MIGRATIONS],
        migrationsTableName: CATALOG_MIGRATIONS_TABLE,
        migrationsTransactionMode: 'each',
        synchronize: false,
      };
    }

    beforeAll(async () => {
      base = buildCatalogDatabaseConfig(process.env);
      adminDs = new DataSource(buildConn('postgres'));
      await adminDs.initialize();
      await adminDs.query(`CREATE DATABASE "${testDbName}"`);

      testDs = new DataSource(buildConn(testDbName));
      await testDs.initialize();
    }, 30000);

    afterAll(async () => {
      if (testDs?.isInitialized) {
        await testDs.destroy();
      }
      if (adminDs?.isInitialized) {
        await adminDs.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [testDbName],
        );
        await adminDs.query(`DROP DATABASE IF EXISTS "${testDbName}"`);
        await adminDs.destroy();
      }
    }, 30000);

    it('should execute init-multi-db.sql twice idempotently and run InitCatalogSchema1762000000000 on top without 23505 conflicts', async () => {
      const catalogSql = extractCatalogDdlSection();
      await testDs.query(catalogSql);
      await testDs.query(catalogSql);

      const executed = await testDs.runMigrations();
      expect(executed).toHaveLength(2);
      expect(executed.map((m) => m.name)).toEqual([
        'InitCatalogSchema1762000000000',
        'AddAffiliateClickIndexes1762000100000',
      ]);

      const clickIndexes: Array<{ indexname: string }> = await testDs.query(
        `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'affiliate_click'`,
      );
      expect(clickIndexes.map((r) => r.indexname)).toEqual(
        expect.arrayContaining([
          'idx_affiliate_click_product_id',
          'idx_affiliate_click_clicked_at',
          'idx_affiliate_click_source_screen',
        ]),
      );

      const countOf = async (table: string): Promise<number> => {
        const rows: Array<{ count: string }> = await testDs.query(
          `SELECT COUNT(*) AS count FROM ${table}`,
        );
        return Number(rows[0].count);
      };

      expect(await countOf('tag')).toBe(20);
      expect(await countOf('gift_meaning')).toBe(5);
      expect(await countOf('product')).toBe(5);
      expect(await countOf('product_tag')).toBe(29);
      expect(await countOf('product_meaning')).toBe(11);
      expect(await countOf('discovery_collection')).toBe(5);
      expect(await countOf('discovery_collection_item')).toBe(14);

      // Kiểm chứng cột thực tế trong PostgreSQL 17 khớp 1-1 với cả 8 TypeORM EntityMetadatas
      for (const meta of testDs.entityMetadatas) {
        const dbCols: Array<{ column_name: string }> = await testDs.query(
          `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
          [meta.tableName],
        );
        const actualCols = dbCols.map((c) => c.column_name).sort();
        const entityCols = meta.columns.map((c) => c.databaseName).sort();
        expect(actualCols).toEqual(entityCols);
      }
    });

    it('should round-trip all 8 TypeORM entities, NumericTransformer numbers, soft-delete, CHECK (price > 0), CASCADE, SET NULL, and auto-increment sequences', async () => {
      const productRepo = testDs.getRepository(ProductEntity);
      const tagRepo = testDs.getRepository(TagEntity);
      const meaningRepo = testDs.getRepository(GiftMeaningEntity);
      const clickRepo = testDs.getRepository(AffiliateClickEntity);
      const collectionRepo = testDs.getRepository(DiscoveryCollectionEntity);

      // 1. Kiểm tra đọc sản phẩm <= 100k và kiểu number từ NumericTransformer
      const under100k = await productRepo.findOne({
        where: { sku: 'GM-SACHET-105' },
        relations: {
          productTags: { tag: true },
          productMeanings: { meaning: true },
        },
      });
      expect(under100k).not.toBeNull();
      expect(typeof under100k?.price).toBe('number');
      expect(under100k?.price).toBe(89000);
      expect(typeof under100k?.rating).toBe('number');
      expect(under100k?.rating).toBeCloseTo(4.75);
      expect(under100k?.productTags?.length).toBe(6);
      expect(under100k?.productMeanings?.length).toBe(2);

      // 2. Kiểm tra sequence SERIAL không đụng ID seed khi thêm mới
      const newTag = await tagRepo.save({
        name: 'Quà kỷ niệm',
        slug: 'qua-ky-niem',
        category: 'OCCASION',
      });
      expect(newTag.id).toBeGreaterThan(20);

      const newMeaning = await meaningRepo.save({
        name: 'Tri ân',
        slug: 'tri-an',
        description: 'Gửi lời tri ân chân thành.',
        defaultQuote: 'Trân trọng từng khoảnh khắc.',
      });
      expect(newMeaning.id).toBeGreaterThan(5);

      const newCollection = await collectionRepo.save({
        sectionType: 'CUSTOM_PROMO',
        title: 'Bộ sưu tập Tri ân',
        subtitle: null,
        meaningId: newMeaning.id,
        maxPriceFilter: 300000,
        displayDate: '2026-11-20',
        sortOrder: 9,
      });
      expect(newCollection.id).toBeGreaterThan(5);
      expect(newCollection.maxPriceFilter).toBe(300000);

      // 3. Kiểm tra ON DELETE SET NULL trên discovery_collection.meaning_id
      await meaningRepo.delete({ id: newMeaning.id });
      const reloadedCollection = await collectionRepo.findOneByOrFail({
        id: newCollection.id,
      });
      expect(reloadedCollection.meaningId).toBeNull();

      // 4. Kiểm tra tạo Product mới, AffiliateClick BIGSERIAL & Soft Delete + ON DELETE CASCADE
      const createdProduct = await productRepo.save({
        sku: 'GM-TEST-206',
        name: 'Hộp Quà Trầm Hương Tự Nhiên',
        slug: 'hop-qua-tram-huong-gm-test-206',
        description: null,
        price: 350000,
        originalPrice: 420000,
        thumbnailUrl:
          'https://images.unsplash.com/photo-1544787219-7f47ccb76574',
        images: ['https://images.unsplash.com/photo-1544787219-7f47ccb76574'],
        affiliateUrl: 'https://shopee.vn/giftmatch-incense-206',
        merchantSource: 'SHOPEE',
        customMeaningText: 'Bình tâm an trí',
        rating: 4.95,
      });
      expect(createdProduct.id).toBeGreaterThan(105);

      const savedClick = await clickRepo.save({
        productId: createdProduct.id,
        userId: 42,
        recipientId: 7,
        sourceScreen: 'PRODUCT_DETAIL',
        ipAddress: '203.0.113.9',
        userAgent: 'JestPostgres17/1.0',
      });
      expect(typeof savedClick.id).toBe('number');
      expect(savedClick.id).toBeGreaterThanOrEqual(1);

      // Soft-delete ẩn khỏi findOne thường nhưng vẫn thấy khi withDeleted: true
      await productRepo.softDelete({ id: createdProduct.id });
      expect(
        await productRepo.findOne({ where: { id: createdProduct.id } }),
      ).toBeNull();
      const withDeleted = await productRepo.findOne({
        where: { sku: 'GM-TEST-206' },
        withDeleted: true,
      });
      expect(withDeleted?.deletedAt).toBeInstanceOf(Date);

      // Hard delete kiểm chứng ON DELETE CASCADE sang affiliate_click
      await productRepo.delete({ id: createdProduct.id });
      expect(
        await clickRepo.findOne({ where: { id: savedClick.id } }),
      ).toBeNull();

      // 5. Kiểm tra ràng buộc CHECK (price > 0) ném đúng lỗi PostgreSQL 23514
      let constraintCode: string | undefined;
      try {
        await productRepo.save({
          sku: 'GM-ZERO-PRICE',
          name: 'Sản phẩm giá 0 lỗi',
          slug: 'san-pham-gia-0',
          price: 0,
          thumbnailUrl:
            'https://images.unsplash.com/photo-1544787219-7f47ccb76574',
          affiliateUrl: 'https://shopee.vn/zero',
        });
      } catch (err) {
        constraintCode = getPgErrorCode(err);
      }
      expect(constraintCode).toBe('23514');
    });

    it('should revert (down) both catalog migrations and re-run (up) cleanly with indexes and seed data', async () => {
      await testDs.undoLastMigration();
      const idxAfterFirstUndo: Array<{ exists: boolean }> = await testDs.query(
        `SELECT to_regclass('public.idx_affiliate_click_clicked_at') IS NOT NULL AS exists`,
      );
      expect(idxAfterFirstUndo[0].exists).toBe(false);

      await testDs.undoLastMigration();
      const afterDown: Array<{ exists: boolean }> = await testDs.query(
        `SELECT to_regclass('public.product') IS NOT NULL AS exists`,
      );
      expect(afterDown[0].exists).toBe(false);

      const reApplied = await testDs.runMigrations();
      expect(reApplied).toHaveLength(2);
      const afterReUp: Array<{ count: string }> = await testDs.query(
        `SELECT COUNT(*) AS count FROM product`,
      );
      expect(Number(afterReUp[0].count)).toBe(5);
      const restoredIndexes: Array<{ indexname: string }> = await testDs.query(
        `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'affiliate_click'`,
      );
      expect(restoredIndexes.map((r) => r.indexname)).toEqual(
        expect.arrayContaining([
          'idx_affiliate_click_product_id',
          'idx_affiliate_click_clicked_at',
          'idx_affiliate_click_source_screen',
        ]),
      );
    });

    it('should bootstrap NestJS CatalogModule and resolve all 8 TypeORM entity repositories against live PostgreSQL 17', async () => {
      const prevDbName = process.env.CATALOG_DATABASE_NAME;
      process.env.CATALOG_DATABASE_NAME = testDbName;
      const moduleRef = await Test.createTestingModule({
        imports: [CatalogModule],
      }).compile();

      try {
        for (const entity of CATALOG_ENTITIES) {
          const repo = moduleRef.get<Repository<ObjectLiteral>>(
            getRepositoryToken(entity),
          );
          expect(repo).toBeDefined();
        }
        const productRepo = moduleRef.get<Repository<ProductEntity>>(
          getRepositoryToken(ProductEntity),
        );
        const activeProducts = await productRepo.find({
          where: { status: 'ACTIVE' },
          order: { id: 'ASC' },
        });
        expect(activeProducts).toHaveLength(5);
        expect(activeProducts[0].sku).toBe('GM-TEA-101');
        expect(activeProducts[0].price).toBe(650000);

        const catalogService = moduleRef.get(CatalogService);
        const filtered = await catalogService.listProducts({
          tag: 'mother',
          meaning: 'biet-on',
          q: 'Trà\\',
          sort: 'price_asc',
        });
        expect(filtered).toHaveLength(0);

        const motherGifts = await catalogService.listProducts({
          tag: 'mother',
          meaning: 'biet-on',
          sort: 'price_asc',
        });
        expect(motherGifts.map((p) => p.sku)).toEqual([
          'GM-TEA-101',
          'GM-SILK-102',
        ]);
        expect(motherGifts[0].tagSlugs.length).toBeGreaterThan(2);

        const clickRes = await catalogService.recordAffiliateClick(
          101,
          { recipientId: 1, sourceScreen: 'PRODUCT_DETAIL' },
          {
            userId: 1,
            ipAddress: '203.0.113.88',
            userAgent: 'JestLivePostgres/1.0',
          },
        );
        expect(clickRes.productId).toBe(101);
        expect(clickRes.clickCount).toBe(143);

        // Kiểm chứng Phase 5 trên PostgreSQL 17: Daily Discovery, Collection CRUD & ADM04 Affiliate Stats
        const discoveryHome = await catalogService.getDiscoveryHome();
        expect(discoveryHome.todaysMeaning.slug).toBe('biet-on');
        expect(discoveryHome.collections).toHaveLength(5);
        expect(discoveryHome.under100kCollection.map((p) => p.sku)).toEqual([
          'GM-SACHET-105',
        ]);
        expect(discoveryHome.dailyGiftIdeas.length).toBeGreaterThanOrEqual(4);

        const adminCols = await catalogService.listAdminDiscoveryCollections();
        expect(adminCols).toHaveLength(5);

        const createdCol = await catalogService.createDiscoveryCollection({
          sectionType: 'UNDER_300K',
          title: 'Dưới 300k thử nghiệm',
          maxPriceFilter: 300000,
          displayDate: '2026-11-18',
          sortOrder: 6,
          productIds: [105],
        });
        expect(createdCol.productIds).toEqual([105]);

        const updatedCol = await catalogService.updateDiscoveryCollection(
          createdCol.id,
          {
            maxPriceFilter: null,
            sortOrder: 2,
            productIds: [101, 103],
          },
        );
        expect(updatedCol.maxPriceFilter).toBeNull();
        expect(updatedCol.sortOrder).toBe(2);
        expect(updatedCol.productIds).toEqual([101, 103]);

        const delCol = await catalogService.deleteDiscoveryCollection(
          createdCol.id,
        );
        expect(delCol).toEqual({ deleted: true, id: createdCol.id });

        // Tạo sản phẩm tạm + affiliate click rồi xóa mềm -> xác minh getAffiliateStats loại trừ click của sản phẩm đã xóa mềm
        const tempProduct = await catalogService.createProduct({
          sku: 'GM-PG17-SOFTDEL',
          name: 'Sản phẩm kiểm thử soft-delete stats',
          price: 199000,
          affiliateUrl: 'https://shopee.vn/softdel-test',
          merchantSource: 'LAZADA',
          customMeaningText: 'Chúc bình an',
        });
        await catalogService.recordAffiliateClick(
          tempProduct.id,
          { sourceScreen: 'SOFT_DELETED_TEST' },
          { userId: 1, ipAddress: '203.0.113.89', userAgent: 'JestLive/1.0' },
        );
        const beforeSoftDeleteStats = await catalogService.getAffiliateStats();
        expect(beforeSoftDeleteStats.bySourceScreen).toEqual(
          expect.arrayContaining([
            { sourceScreen: 'SOFT_DELETED_TEST', totalClicks: 1 },
          ]),
        );

        await catalogService.softDeleteProduct(tempProduct.id);

        const affiliateStats = await catalogService.getAffiliateStats();
        expect(affiliateStats.totalProducts).toBe(5);
        expect(affiliateStats.totalClicks).toBe(596);
        expect(affiliateStats.clicksLast7Days).toBe(1);
        expect(affiliateStats.bySourceScreen).toEqual([
          { sourceScreen: 'PRODUCT_DETAIL', totalClicks: 1 },
        ]);
        expect(affiliateStats.topTrendingProducts[0].sku).toBe('GM-CANDLE-103');
      } finally {
        await moduleRef.close();
        if (prevDbName === undefined) {
          delete process.env.CATALOG_DATABASE_NAME;
        } else {
          process.env.CATALOG_DATABASE_NAME = prevDbName;
        }
      }
    });
  },
);
