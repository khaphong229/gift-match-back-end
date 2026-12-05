import { createHmac } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { config as loadDotenv } from 'dotenv';
import request from 'supertest';
import { DataSource } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import { GatewayModule } from '../../../api-gateway/src/gateway.module';
import { CatalogModule } from '../catalog.module';
import {
  buildCatalogDatabaseConfig,
  CatalogDatabaseConfig,
} from '../config/catalog-database.config';
import { AffiliateClickEntity, CATALOG_ENTITIES } from '../entities';
import {
  CATALOG_MIGRATIONS,
  CATALOG_MIGRATIONS_TABLE,
} from './catalog-typeorm-config.service';

/**
 * Bộ kiểm thử End-to-End toàn ngăn xếp:
 * Client (HTTP + TCP thô) -> API Gateway (ADM01) -> Catalog Service SVC-2 (M03/M07/ADM04) -> PostgreSQL 17.
 * Kích hoạt khi CATALOG_DB_MIGRATION_TEST=true.
 */
const runE2eDbTest = process.env.CATALOG_DB_MIGRATION_TEST === 'true';
if (runE2eDbTest) {
  loadDotenv({ quiet: true });
}
const describeE2e = runE2eDbTest ? describe : describe.skip;

function signHs256Jwt(
  payload: Record<string, unknown>,
  secret: string,
): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
  ).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

function sendRawTcpHttpRequest(
  port: number,
  method: string,
  path: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const rawReq = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
      },
      (rawRes) => {
        let chunks = '';
        rawRes.setEncoding('utf8');
        rawRes.on('data', (chunk: string) => {
          chunks += chunk;
        });
        rawRes.on('end', () => {
          try {
            resolve({
              status: rawRes.statusCode ?? 0,
              body: JSON.parse(chunks) as Record<string, unknown>,
            });
          } catch {
            resolve({
              status: rawRes.statusCode ?? 0,
              body: { raw: chunks },
            });
          }
        });
      },
    );
    rawReq.on('error', reject);
    rawReq.end();
  });
}

function getVietnamIsoToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

jest.setTimeout(120000);

describeE2e(
  'Catalog & API Gateway Full-Stack Integration (Gateway -> SVC-2 -> PostgreSQL 17)',
  () => {
    const jwtSecret = 'e2e_giftmatch_hs256_secret_at_least_32_chars';
    const testDbName = `catalog_e2e_test_${Date.now()}`;
    const originalEnv = { ...process.env };

    let baseConfig: CatalogDatabaseConfig;
    let adminDs: DataSource;
    let catalogApp: INestApplication;
    let gatewayApp: INestApplication;
    let catalogBaseUrl: string;
    let gatewayBaseUrl: string;
    let catalogPort: number;
    let gatewayPort: number;
    let gatewayServer: http.Server;
    let catalogServer: http.Server;

    function buildDbOptions(database: string): PostgresConnectionOptions {
      return {
        type: 'postgres',
        host: baseConfig.host,
        port: baseConfig.port,
        username: baseConfig.username,
        password: baseConfig.password,
        database,
        entities: [...CATALOG_ENTITIES],
        migrations: [...CATALOG_MIGRATIONS],
        migrationsTableName: CATALOG_MIGRATIONS_TABLE,
        migrationsTransactionMode: 'each',
        synchronize: false,
      };
    }

    beforeAll(async () => {
      baseConfig = buildCatalogDatabaseConfig(process.env);
      adminDs = new DataSource(buildDbOptions('postgres'));
      await adminDs.initialize();
      await adminDs.query(`CREATE DATABASE "${testDbName}"`);

      const migrateDs = new DataSource(buildDbOptions(testDbName));
      await migrateDs.initialize();
      try {
        await migrateDs.runMigrations();
      } finally {
        await migrateDs.destroy();
      }

      process.env.CATALOG_DATABASE_NAME = testDbName;
      process.env.NODE_ENV = 'test';
      process.env.AUTH_JWT_SECRET = jwtSecret;
      process.env.GATEWAY_RATE_LIMIT_PER_MIN = '500';
      process.env.USER_SERVICE_URL = 'http://127.0.0.1:19991';
      process.env.MATCHING_SERVICE_URL = 'http://127.0.0.1:19993';
      process.env.REMINDER_SERVICE_URL = 'http://127.0.0.1:19994';
      process.env.BILLING_SERVICE_URL = 'http://127.0.0.1:19995';

      const catalogModule = await Test.createTestingModule({
        imports: [CatalogModule],
      }).compile();
      catalogApp = catalogModule.createNestApplication();
      catalogApp.setGlobalPrefix('api', { exclude: ['/', '/health'] });
      catalogApp.enableVersioning({ type: VersioningType.URI });
      catalogApp.useGlobalPipes(
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: false,
        }),
      );
      await catalogApp.listen(0, '127.0.0.1');
      catalogServer = catalogApp.getHttpServer() as http.Server;
      catalogPort = (catalogServer.address() as AddressInfo).port;
      catalogBaseUrl = `http://127.0.0.1:${catalogPort}`;
      process.env.CATALOG_SERVICE_URL = catalogBaseUrl;

      const gatewayModule = await Test.createTestingModule({
        imports: [GatewayModule],
      }).compile();
      gatewayApp = gatewayModule.createNestApplication({ rawBody: true });
      gatewayApp.setGlobalPrefix('api', { exclude: ['/', '/health'] });
      gatewayApp.enableVersioning({ type: VersioningType.URI });
      gatewayApp.useGlobalPipes(
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: false,
        }),
      );
      await gatewayApp.listen(0, '127.0.0.1');
      gatewayServer = gatewayApp.getHttpServer() as http.Server;
      gatewayPort = (gatewayServer.address() as AddressInfo).port;
      gatewayBaseUrl = `http://127.0.0.1:${gatewayPort}`;
    }, 60000);

    afterAll(async () => {
      await gatewayApp?.close();
      await catalogApp?.close();
      process.env = { ...originalEnv };
      if (adminDs?.isInitialized) {
        await adminDs.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [testDbName],
        );
        await adminDs.query(`DROP DATABASE IF EXISTS "${testDbName}"`);
        await adminDs.destroy();
      }
    }, 30000);

    it('should enforce ADM01 Gateway auth/routing, block internal & path-traversal attacks, and block direct SVC-2 admin bypass', async () => {
      const userToken = signHs256Jwt(
        {
          id: 7,
          role: { id: 2, name: 'User' },
          exp: Math.floor(Date.now() / 1000) + 600,
        },
        jwtSecret,
      );
      const coercedBoolAdminToken = signHs256Jwt(
        {
          id: 8,
          role: { id: true },
          exp: Math.floor(Date.now() / 1000) + 600,
        },
        jwtSecret,
      );
      const coercedArrayAdminToken = signHs256Jwt(
        {
          id: 9,
          role: { id: [1] },
          exp: Math.floor(Date.now() / 1000) + 600,
        },
        jwtSecret,
      );
      const expiredAdminToken = signHs256Jwt(
        {
          id: 1,
          role: 'ADMIN',
          exp: Math.floor(Date.now() / 1000) - 60,
        },
        jwtSecret,
      );
      const hs384Header = Buffer.from(
        JSON.stringify({ alg: 'HS384', typ: 'JWT' }),
      ).toString('base64url');
      const hs384Body = Buffer.from(
        JSON.stringify({
          id: 1,
          role: 'ADMIN',
          exp: Math.floor(Date.now() / 1000) + 600,
        }),
      ).toString('base64url');
      const hs384Sig = createHmac('sha384', jwtSecret)
        .update(`${hs384Header}.${hs384Body}`)
        .digest('base64url');
      const hs384Token = `${hs384Header}.${hs384Body}.${hs384Sig}`;

      const gwHealth = await request(gatewayServer).get('/health');
      expect(gwHealth.status).toBe(200);
      expect(gwHealth.body).toMatchObject({
        status: 'ok',
        service: 'api-gateway',
      });
      const svc2Health = (
        gwHealth.body.downstreamServices as Array<{
          service: string;
          status: string;
          details?: { database?: string };
        }>
      ).find((s) => s.service === 'catalog-service');
      expect(svc2Health?.status).toBe('UP');
      expect(svc2Health?.details?.database).toBe(testDbName);

      // Chặn path traversal và dot-segment ngay trên đường truyền TCP thô
      for (const badPath of [
        '/api/v1/discovery/%2e%2e/products',
        '/api/v1/discovery/../internal/products/candidates',
        '/api/v1/auth//refresh',
        '/api/v1/products%2f1',
        '/api/v1/products\\1',
      ]) {
        const rawRes = await sendRawTcpHttpRequest(gatewayPort, 'GET', badPath);
        expect(rawRes.status).toBe(400);
        expect(rawRes.body).toMatchObject({
          errorCode: 'INVALID_REQUEST_PATH',
        });
      }
      const doubleLeadingSlash = await sendRawTcpHttpRequest(
        gatewayPort,
        'GET',
        '//api/v1/products',
      );
      expect([400, 404]).toContain(doubleLeadingSlash.status);

      const blockedInternal = await request(gatewayServer)
        .post('/api/v1/internal/products/candidates')
        .send({ budgetMax: 500000 });
      expect(blockedInternal.status).toBe(404);
      expect(blockedInternal.body).toMatchObject({
        errorCode: 'GATEWAY_ROUTE_NOT_FOUND',
      });

      for (const path of [
        '/api/v1/admin/products',
        '/api/v1/admin/discovery/collections',
        '/api/v1/admin/catalog/affiliate-stats',
        '/api/v1/products',
      ]) {
        const method = path === '/api/v1/products' ? 'post' : 'get';
        const unauthRes = await request(gatewayServer)[method](path);
        expect(unauthRes.status).toBe(401);
        expect(unauthRes.body).toMatchObject({
          errorCode: 'GATEWAY_MISSING_JWT',
        });

        for (const badTok of [expiredAdminToken, hs384Token, 'invalid.jwt.x']) {
          const invRes = await request(gatewayServer)
            [method](path)
            .set('Authorization', `Bearer ${badTok}`);
          expect(invRes.status).toBe(401);
          expect(invRes.body).toMatchObject({
            errorCode: 'GATEWAY_INVALID_JWT',
          });
        }
      }

      for (const tok of [
        userToken,
        coercedBoolAdminToken,
        coercedArrayAdminToken,
      ]) {
        for (const [m, u] of [
          ['get', '/api/v1/admin/products'],
          ['get', '/api/v1/admin/discovery/collections'],
          ['get', '/api/v1/admin/catalog/affiliate-stats'],
          ['post', '/api/v1/products'],
          ['post', '/api/v1/products/import-csv'],
          ['patch', '/api/v1/products/1'],
          ['delete', '/api/v1/products/1'],
          ['delete', '/api/v1/products/1/affiliate-click'],
          ['post', '/api/v1/products/0/affiliate-click'],
        ] as const) {
          const forbidden = await request(gatewayServer)
            [m](u)
            .set('Authorization', `Bearer ${tok}`);
          expect(forbidden.status).toBe(403);
          expect(forbidden.body).toMatchObject({
            errorCode: 'FORBIDDEN_ADMIN_ONLY',
          });
        }
      }

      // Chặn truy cập trực tiếp vào cổng nội bộ của SVC-2 khi không có JWT ADMIN
      for (const directAdminPath of [
        '/api/v1/admin/products',
        '/api/v1/admin/discovery/collections',
        '/api/v1/admin/catalog/affiliate-stats',
      ]) {
        const noJwtDirect = await request(catalogServer).get(directAdminPath);
        expect(noJwtDirect.status).toBe(401);
        const userDirect = await request(catalogServer)
          .get(directAdminPath)
          .set('Authorization', `Bearer ${userToken}`);
        expect(userDirect.status).toBe(403);
      }

      // Fail-closed khi chạy ở môi trường production với secret yếu hoặc placeholder
      process.env.NODE_ENV = 'production';
      process.env.AUTH_JWT_SECRET = 'secret_jwt_giftmatch_mvp';
      try {
        const gwFailClosed = await request(gatewayServer)
          .get('/api/v1/admin/products')
          .set('Authorization', `Bearer ${userToken}`);
        expect(gwFailClosed.status).toBe(500);
        expect(gwFailClosed.body).toMatchObject({
          errorCode: 'GATEWAY_JWT_MISCONFIGURED',
        });

        const svc2FailClosed = await request(catalogServer)
          .get('/api/v1/admin/catalog/affiliate-stats')
          .set('Authorization', `Bearer ${userToken}`);
        expect(svc2FailClosed.status).toBe(500);
        expect(svc2FailClosed.body).toMatchObject({
          errorCode: 'GATEWAY_JWT_MISCONFIGURED',
        });
      } finally {
        process.env.NODE_ENV = 'test';
        process.env.AUTH_JWT_SECRET = jwtSecret;
      }
    });

    it('should serve M03 public catalog filters, LIKE-escape, boundary IDs, anti-spoofing clicks & concurrent atomicity through live Gateway', async () => {
      const userToken = signHs256Jwt(
        { id: 7, role: 'USER', exp: Math.floor(Date.now() / 1000) + 600 },
        jwtSecret,
      );

      const tagsRes = await request(gatewayServer).get('/api/v1/products/tags');
      expect(tagsRes.status).toBe(200);
      expect(tagsRes.body).toHaveLength(20);
      expect(tagsRes.headers['x-routed-service']).toBe('catalog-service');

      const meaningsRes = await request(gatewayServer).get(
        '/api/v1/products/meanings',
      );
      expect(meaningsRes.status).toBe(200);
      expect(meaningsRes.body).toHaveLength(5);

      const emptyQueryRes = await request(gatewayServer).get(
        '/api/v1/products?minPrice=&maxPrice=&limit=20',
      );
      expect(emptyQueryRes.status).toBe(200);
      expect(emptyQueryRes.body).toHaveLength(5);

      const multiFilterRes = await request(gatewayServer).get(
        '/api/v1/products?minPrice=80000&maxPrice=500000&merchantSource=shopee&tag=nen-thom,friend&meaning=yeu-thuong&sort=price_asc',
      );
      expect(multiFilterRes.status).toBe(200);
      expect(
        (multiFilterRes.body as Array<{ sku: string }>).map((p) => p.sku),
      ).toEqual(['GM-SACHET-105']);

      // Đảm bảo ký tự đại diện % trong từ khóa tìm kiếm được escape an toàn
      const wildcardRes = await request(gatewayServer).get(
        '/api/v1/products?q=%25',
      );
      expect(wildcardRes.status).toBe(200);
      expect(wildcardRes.body).toEqual([]);

      const sqliRes = await request(gatewayServer).get(
        "/api/v1/products?q=' OR 1=1 --",
      );
      expect(sqliRes.status).toBe(200);
      expect(sqliRes.body).toEqual([]);

      const viSearchRes = await request(gatewayServer).get(
        '/api/v1/products?q=Tr%C3%A0',
      );
      expect(viSearchRes.status).toBe(200);
      expect(
        (viSearchRes.body as Array<{ sku: string }>).some(
          (p) => p.sku === 'GM-TEA-101',
        ),
      ).toBe(true);

      const listAll = emptyQueryRes.body as Array<{
        id: number;
        sku: string;
        clickCount: number;
      }>;
      const tea = listAll.find((p) => p.sku === 'GM-TEA-101')!;
      expect(tea).toBeDefined();

      expect(
        (await request(gatewayServer).get('/api/v1/products/0')).status,
      ).toBe(404);
      expect(
        (await request(gatewayServer).get('/api/v1/products/-5')).status,
      ).toBe(404);
      expect(
        (await request(gatewayServer).get('/api/v1/products/9999999999'))
          .status,
      ).toBe(404);
      expect(
        (await request(gatewayServer).get('/api/v1/products/abc')).status,
      ).toBe(400);

      // Chống giả mạo danh tính userId từ client khi ghi nhận lượt click Affiliate
      const spoofClickRes = await request(gatewayServer)
        .post(`/api/v1/products/${tea.id}/affiliate-click`)
        .set('Authorization', `Bearer ${userToken}`)
        .set('x-user-id', '9999')
        .set('x-forwarded-for', '203.0.113.77')
        .set('user-agent', 'GiftMatchE2E/2.0')
        .send({ userId: 8888, recipientId: 2, sourceScreen: 'DISCOVERY' });
      expect(spoofClickRes.status).toBe(200);
      expect(spoofClickRes.headers['x-gateway-attempts']).toBe('1');
      expect(spoofClickRes.body.clickCount).toBe(tea.clickCount + 1);

      const anonSpoofRes = await request(gatewayServer)
        .post(`/api/v1/products/${tea.id}/affiliate-click`)
        .set('x-user-id', '9999')
        .set('x-forwarded-for', '198.51.100.88')
        .set('user-agent', 'GiftMatchAnon/1.0')
        .send({ userId: 9999, sourceScreen: 'product_detail' });
      expect(anonSpoofRes.status).toBe(200);
      expect(anonSpoofRes.body.clickCount).toBe(tea.clickCount + 2);
      expect(anonSpoofRes.body.sourceScreen).toBe('PRODUCT_DETAIL');

      const clickDs = new DataSource(buildDbOptions(testDbName));
      await clickDs.initialize();
      try {
        const clickRepo = clickDs.getRepository(AffiliateClickEntity);
        const clicksAfterSpoof = await clickRepo.find({
          where: { productId: tea.id },
          order: { id: 'ASC' },
        });
        expect(clicksAfterSpoof).toHaveLength(2);
        expect(clicksAfterSpoof[0].userId).toBe(7);
        expect(clicksAfterSpoof[0].ipAddress).toBe('203.0.113.77');
        expect(clicksAfterSpoof[1].userId).toBeNull();
        expect(clicksAfterSpoof[1].sourceScreen).toBe('PRODUCT_DETAIL');

        // Gửi đồng thời 10 lượt click song song qua Gateway để kiểm tra tính nguyên tử của click_count
        const beforeConcurrent = tea.clickCount + 2;
        const concurrentResponses = await Promise.all(
          Array.from({ length: 10 }, (_, idx) =>
            fetch(
              `${gatewayBaseUrl}/api/v1/products/${tea.id}/affiliate-click`,
              {
                method: 'POST',
                headers: {
                  'content-type': 'application/json',
                  authorization: `Bearer ${userToken}`,
                },
                body: JSON.stringify({
                  recipientId: idx + 1,
                  sourceScreen: 'CONCURRENT_TEST',
                }),
              },
            ),
          ),
        );
        expect(concurrentResponses.every((r) => r.status === 200)).toBe(true);

        const teaAfterConcurrent = await request(gatewayServer).get(
          `/api/v1/products/${tea.id}`,
        );
        expect(teaAfterConcurrent.status).toBe(200);
        expect(teaAfterConcurrent.body.clickCount).toBe(beforeConcurrent + 10);

        const totalClickRows = await clickRepo.count({
          where: { productId: tea.id },
        });
        expect(totalClickRows).toBe(12);
      } finally {
        await clickDs.destroy();
      }
    });

    it('should execute Admin CRUD, concurrent 23505 SKU handling, OUT_OF_STOCK/soft-delete lifecycles, and atomic CSV import/rollback via Gateway', async () => {
      const adminToken = signHs256Jwt(
        {
          id: 1,
          role: ['USER', 'ADMIN'],
          exp: Math.floor(Date.now() / 1000) + 600,
        },
        jwtSecret,
      );

      const zeroPriceRes = await request(gatewayServer)
        .post('/api/v1/admin/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sku: 'GM-E2E-BADPRICE',
          name: 'Giá 0',
          price: 0,
          affiliateUrl: 'https://shopee.vn/badprice',
          customMeaningText: 'Chúc bình an',
        });
      expect([400, 422]).toContain(zeroPriceRes.status);

      const xssUrlRes = await request(gatewayServer)
        .post('/api/v1/admin/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sku: 'GM-E2E-XSS',
          name: 'URL XSS',
          price: 150000,
          affiliateUrl: 'javascript:alert(1)',
          customMeaningText: 'Chúc bình an',
        });
      expect(xssUrlRes.status).toBe(422);
      expect(xssUrlRes.body).toMatchObject({
        errorCode: 'INVALID_PRODUCT_URL',
      });

      // Xử lý tranh chấp tạo trùng SKU đồng thời (1 request 201, 1 request 409)
      const dupPayload = {
        sku: 'GM-E2E-RACE-01',
        name: 'Quà Race Condition E2E',
        price: 350000,
        originalPrice: 420000,
        thumbnailUrl:
          'https://images.unsplash.com/photo-1544787219-7f47ccb76574',
        affiliateUrl: 'https://shopee.vn/e2e-race-01',
        merchantSource: 'shopee',
        customMeaningText: 'Chúc bình an',
        tagSlugs: ['tra-thao-moc'],
        meaningSlugs: ['suc-khoe'],
      };
      const [r1, r2] = await Promise.all([
        fetch(`${gatewayBaseUrl}/api/v1/admin/products`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify(dupPayload),
        }),
        fetch(`${gatewayBaseUrl}/api/v1/admin/products`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify(dupPayload),
        }),
      ]);
      const raceStatuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(raceStatuses).toEqual([201, 409]);

      const winnerJson = (
        r1.status === 201 ? await r1.json() : await r2.json()
      ) as { id: number; sku: string; images: string[] };
      const loserJson = (
        r1.status === 409 ? await r1.json() : await r2.json()
      ) as { errorCode: string };
      expect(winnerJson.sku).toBe('GM-E2E-RACE-01');
      expect(loserJson.errorCode).toBe('DUPLICATE_SKU');

      // PATCH một phần giữ nguyên mảng images; OUT_OF_STOCK vẫn đọc được ở trang chi tiết cho Wishlist; DELETE ẩn hoàn toàn
      const patchRes = await request(gatewayServer)
        .patch(`/api/v1/admin/products/${winnerJson.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ price: 365000 });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.price).toBe(365000);
      expect(patchRes.body.images).toEqual(winnerJson.images);

      const oosStatusRes = await request(gatewayServer)
        .patch(`/api/v1/admin/products/${winnerJson.id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'OUT_OF_STOCK' });
      expect(oosStatusRes.status).toBe(200);
      expect(oosStatusRes.body.status).toBe('OUT_OF_STOCK');

      const oosListRes = await request(gatewayServer).get('/api/v1/products');
      expect(oosListRes.status).toBe(200);
      expect(
        (oosListRes.body as Array<{ sku: string }>).some(
          (p) => p.sku === winnerJson.sku,
        ),
      ).toBe(false);

      const wishlistReadRes = await request(gatewayServer).get(
        `/api/v1/products/${winnerJson.id}`,
      );
      expect(wishlistReadRes.status).toBe(200);
      expect(wishlistReadRes.body.status).toBe('OUT_OF_STOCK');

      // Record a click on disposable product before soft-deleting it to verify ADM04 exclusion later
      const tempClickRes = await request(gatewayServer)
        .post(`/api/v1/products/${winnerJson.id}/affiliate-click`)
        .send({ sourceScreen: 'SOFT_DEL_E2E_SCREEN' });
      expect(tempClickRes.status).toBe(200);

      const delProductRes = await request(gatewayServer)
        .delete(`/api/v1/admin/products/${winnerJson.id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(delProductRes.status).toBe(200);
      expect(delProductRes.body).toMatchObject({
        deleted: true,
        status: 'HIDDEN',
      });

      expect(
        (await request(gatewayServer).get(`/api/v1/products/${winnerJson.id}`))
          .status,
      ).toBe(404);
      expect(
        (
          await request(gatewayServer)
            .post(`/api/v1/products/${winnerJson.id}/affiliate-click`)
            .send({ sourceScreen: 'DISCOVERY' })
        ).status,
      ).toBe(404);

      // Import CSV: lọc ký tự công thức, hỗ trợ dryRun, rollback toàn bộ nếu có dòng lỗi và chặn SKU đã xóa mềm
      const rollbackCsv = [
        '\uFEFFsku,name,price,affiliateUrl,customMeaningText,tagSlugs',
        'GM-CSV-RB-01,"Trà Sen, Hộp Thiếc",280000,https://shopee.vn/rb1,=Chúc bình an,tra-thao-moc',
        'GM-CSV-RB-02,SP Lỗi Tag,190000,https://shopee.vn/rb2,Chúc bình an,tag-khong-ton-tai',
      ].join('\r\n');
      const rollbackRes = await request(gatewayServer)
        .post('/api/v1/admin/products/import-csv')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ csvContent: rollbackCsv, dryRun: false });
      expect(rollbackRes.status).toBe(422);

      const adminListAfterRb = await request(gatewayServer)
        .get('/api/v1/admin/products?status=ACTIVE')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(
        (adminListAfterRb.body as Array<{ sku: string }>).some(
          (p) => p.sku === 'GM-CSV-RB-01',
        ),
      ).toBe(false);

      const conflictDeletedCsv = [
        'sku,name,price,affiliateUrl,customMeaningText',
        'GM-E2E-RACE-01,Trùng SKU đã xóa mềm,220000,https://shopee.vn/dup,Chúc an yên',
      ].join('\n');
      const dupDelCsvRes = await request(gatewayServer)
        .post('/api/v1/admin/products/import-csv')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ csvContent: conflictDeletedCsv, dryRun: true });
      expect(dupDelCsvRes.status).toBe(409);
      expect(dupDelCsvRes.body).toMatchObject({ errorCode: 'DUPLICATE_SKU' });

      const validCsv = [
        '\uFEFFsku,name,price,originalPrice,thumbnailUrl,affiliateUrl,merchantSource,customMeaningText,tagSlugs,meaningSlugs',
        'GM-E2E-CSV-1,"=Set Quà Sen, Hộp Gỗ",310000,390000,https://images.unsplash.com/photo-1544787219-7f47ccb76574,https://shopee.vn/e2ecsv1,SHOPEE,+Tặng người thương,tra-thao-moc|friend,biet-on',
        'GM-E2E-CSV-2,Cốc Gốm Thủ Công,175000,,https://images.unsplash.com/photo-1549465220-1a8b9238cd48,https://lazada.vn/e2ecsv2,LAZADA,Bình an mỗi ngày,tra-thao-moc,binh-an',
      ].join('\r\n');

      const dryCsvRes = await request(gatewayServer)
        .post('/api/v1/admin/products/import-csv')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ csvContent: validCsv, dryRun: true });
      expect(dryCsvRes.status).toBe(201);
      expect(dryCsvRes.body).toMatchObject({
        valid: true,
        dryRun: true,
        previewCount: 2,
      });
      expect(dryCsvRes.body.items[0].name).toBe('Set Quà Sen, Hộp Gỗ');
      expect(dryCsvRes.body.items[0].customMeaningText).toBe(
        'Tặng người thương',
      );

      const commitCsvRes = await request(gatewayServer)
        .post('/api/v1/admin/products/import-csv')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ csvContent: validCsv, dryRun: false });
      expect(commitCsvRes.status).toBe(201);
      expect(commitCsvRes.body).toMatchObject({
        valid: true,
        dryRun: false,
        importedCount: 2,
      });

      // Cleanup 2 imported CSV products by soft delete
      for (const item of commitCsvRes.body.items as Array<{ id: number }>) {
        const cleanDel = await request(gatewayServer)
          .delete(`/api/v1/admin/products/${item.id}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(cleanDel.status).toBe(200);
      }

      const createTagRes = await request(gatewayServer)
        .post('/api/v1/admin/tags')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Thủ công E2E',
          slug: 'thu-cong-e2e',
          category: 'STYLE',
        });
      expect(createTagRes.status).toBe(201);
      const dupTagRes = await request(gatewayServer)
        .post('/api/v1/admin/tags')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Trùng', slug: 'thu-cong-e2e', category: 'STYLE' });
      expect(dupTagRes.status).toBe(409);
      const patchTagRes = await request(gatewayServer)
        .patch(`/api/v1/admin/tags/${createTagRes.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Thủ công Mới' });
      expect(patchTagRes.status).toBe(200);
      const delTagRes = await request(gatewayServer)
        .delete(`/api/v1/admin/tags/${createTagRes.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(delTagRes.status).toBe(200);
      expect(
        (
          await request(gatewayServer)
            .delete(`/api/v1/admin/tags/${createTagRes.body.id}`)
            .set('Authorization', `Bearer ${adminToken}`)
        ).status,
      ).toBe(404);

      const createMeaningRes = await request(gatewayServer)
        .post('/api/v1/admin/meanings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Tri ân E2E',
          slug: 'tri-an-e2e',
          description: 'Mô tả tri ân E2E',
        });
      expect(createMeaningRes.status).toBe(201);
      const delMeaningRes = await request(gatewayServer)
        .delete(`/api/v1/admin/meanings/${createMeaningRes.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(delMeaningRes.status).toBe(200);
    });

    it('should execute M07 Discovery scheduling, Hybrid Collections, Internal SVC-3/4 Contract, ADM04 Stats, Scale >100, and Rate Limit', async () => {
      const adminToken = signHs256Jwt(
        {
          id: 1,
          role: 'ADMIN',
          exp: Math.floor(Date.now() / 1000) + 600,
        },
        jwtSecret,
      );
      const vnToday = getVietnamIsoToday();

      const seedHome = await request(gatewayServer).get(
        '/api/v1/discovery/home',
      );
      expect(seedHome.status).toBe(200);
      expect(seedHome.body.todaysMeaning.slug).toBe('biet-on');
      expect(seedHome.body.collections).toHaveLength(5);
      expect(seedHome.body.dailyGiftIdeas.length).toBeLessThanOrEqual(6);

      const productsRes = await request(gatewayServer).get('/api/v1/products');
      const seededProducts = productsRes.body as Array<{
        id: number;
        sku: string;
        price: number;
      }>;
      const sachet = seededProducts.find((p) => p.sku === 'GM-SACHET-105')!;
      const tea = seededProducts.find((p) => p.sku === 'GM-TEA-101')!;

      expect(
        (
          await request(gatewayServer)
            .post('/api/v1/admin/discovery/collections')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
              sectionType: 'CUSTOM',
              title: 'Ngày sai',
              displayDate: '2026-02-31',
            })
        ).status,
      ).toBe(422);

      for (const badBody of [
        { sectionType: 'CUSTOM', title: 'Null ids', productIds: null },
        { sectionType: 'CUSTOM', title: 'Bool ids', productIds: [true] },
        { sectionType: null, title: 'Null section' },
      ]) {
        const badRes = await request(gatewayServer)
          .post('/api/v1/admin/discovery/collections')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(badBody);
        expect(badRes.status).toBe(400);
      }

      // Lập lịch TODAYS_MEANING theo ngày: bản ghi tương lai chưa hiển thị trước ngày đến hạn
      const futureColRes = await request(gatewayServer)
        .post('/api/v1/admin/discovery/collections')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sectionType: 'TODAYS_MEANING',
          title: 'Tương lai 2999',
          subtitle: 'Chưa được hiện',
          displayDate: '2999-12-31',
          sortOrder: 0,
          productIds: [tea.id],
        });
      expect(futureColRes.status).toBe(201);

      const todayColRes = await request(gatewayServer)
        .post('/api/v1/admin/discovery/collections')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sectionType: 'TODAYS_MEANING',
          title: 'Chủ đề Hôm Nay Override',
          subtitle: 'Phụ đề do Admin cấu hình hôm nay',
          displayDate: vnToday,
          sortOrder: 10,
          productIds: [sachet.id, tea.id],
        });
      expect(todayColRes.status).toBe(201);
      expect(todayColRes.body.productIds).toEqual([sachet.id, tea.id]);

      const homeAfterSchedule = await request(gatewayServer).get(
        '/api/v1/discovery/home',
      );
      expect(homeAfterSchedule.status).toBe(200);
      expect(homeAfterSchedule.body.todaysMeaning.title).toBe(
        'Chủ đề Hôm Nay Override',
      );
      expect(homeAfterSchedule.body.todaysMeaning.description).toBe(
        'Phụ đề do Admin cấu hình hôm nay',
      );
      expect(
        (
          homeAfterSchedule.body.todaysMeaning.featuredProducts as Array<{
            id: number;
          }>
        ).map((p) => p.id),
      ).toEqual([sachet.id, tea.id]);

      // Deactivate FEATURED_DEALS -> featuredDeals must return [] instead of falling back
      const adminColsRes = await request(gatewayServer)
        .get('/api/v1/admin/discovery/collections')
        .set('Authorization', `Bearer ${adminToken}`);
      const featuredDealsCol = (
        adminColsRes.body as Array<{ id: number; sectionType: string }>
      ).find((c) => c.sectionType === 'FEATURED_DEALS')!;

      await request(gatewayServer)
        .patch(`/api/v1/admin/discovery/collections/${featuredDealsCol.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: false });
      const homeDealsOff = await request(gatewayServer).get(
        '/api/v1/discovery/home',
      );
      expect(homeDealsOff.body.featuredDeals).toEqual([]);

      // Restore FEATURED_DEALS and cleanup scheduled collections
      await request(gatewayServer)
        .patch(`/api/v1/admin/discovery/collections/${featuredDealsCol.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: true });
      await request(gatewayServer)
        .delete(`/api/v1/admin/discovery/collections/${todayColRes.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      await request(gatewayServer)
        .delete(`/api/v1/admin/discovery/collections/${futureColRes.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(
        (
          await request(gatewayServer)
            .delete(
              `/api/v1/admin/discovery/collections/${futureColRes.body.id}`,
            )
            .set('Authorization', `Bearer ${adminToken}`)
        ).status,
      ).toBe(404);

      // Hợp đồng nội bộ cho SVC-3 & SVC-4: không lọc cứng budgetMin, loại trừ avoidSlugs và hỗ trợ giả lập sự cố
      const candRes = await fetch(
        `${catalogBaseUrl}/api/v1/internal/products/candidates`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            budgetMin: 500000,
            budgetMax: 700000,
            avoidSlugs: [' CHAM-SOC-SUC-KHOE '],
            simulateDelayMs: 60,
          }),
        },
      );
      expect(candRes.status).toBe(200);
      const candBody = (await candRes.json()) as {
        totalCandidates: number;
        items: Array<{ sku: string; price: number }>;
      };
      expect(candBody.items.some((p) => p.sku === 'GM-SACHET-105')).toBe(true);
      expect(candBody.items.some((p) => p.sku === 'GM-TEA-101')).toBe(false);

      const failRes = await fetch(
        `${catalogBaseUrl}/api/v1/internal/products/candidates`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ simulateFail: true }),
        },
      );
      expect(failRes.status).toBe(503);
      expect(await failRes.json()).toMatchObject({
        errorCode: 'SIMULATED_CATALOG_OUTAGE',
      });

      // Thống kê Affiliate tự động loại trừ các sản phẩm đã xóa mềm
      const statsRes = await request(gatewayServer)
        .get('/api/v1/admin/catalog/affiliate-stats')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(statsRes.status).toBe(200);
      expect(statsRes.body.totalProducts).toBe(5);
      expect(statsRes.body.clicksLast7Days).toBe(12);
      const sourceScreens = (
        statsRes.body.bySourceScreen as Array<{ sourceScreen: string }>
      ).map((s) => s.sourceScreen);
      expect(sourceScreens).not.toContain('SOFT_DEL_E2E_SCREEN');
      expect(sourceScreens).toEqual(
        expect.arrayContaining([
          'CONCURRENT_TEST',
          'DISCOVERY',
          'PRODUCT_DETAIL',
        ]),
      );

      // Khi số lượng sản phẩm ACTIVE vượt quá 100: API danh sách giới hạn 100, còn Discovery & Internal không bị cắt ngắn
      const scaleDs = new DataSource(buildDbOptions(testDbName));
      await scaleDs.initialize();
      try {
        const valuesSql = Array.from({ length: 105 }, (_, idx) => {
          const n = idx + 1;
          return `('GM-SCALE-${n}', 'Scale Gift ${n}', 'scale-gift-${n}', 95000, 'https://images.unsplash.com/photo-1549465220-1a8b9238cd48', '["https://images.unsplash.com/photo-1549465220-1a8b9238cd48"]', 'https://shopee.vn/scale-${n}', 'SHOPEE', 'Bình an', 'ACTIVE')`;
        }).join(',\n');
        await scaleDs.query(`
          INSERT INTO product (sku, name, slug, price, thumbnail_url, images, affiliate_url, merchant_source, custom_meaning_text, status)
          VALUES ${valuesSql}
        `);

        const publicListRes = await request(gatewayServer).get(
          '/api/v1/products?maxPrice=100000',
        );
        expect(publicListRes.status).toBe(200);
        expect(publicListRes.body).toHaveLength(100);

        const internalUnbounded = await fetch(
          `${catalogBaseUrl}/api/v1/internal/products/candidates`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ budgetMax: 100000 }),
          },
        );
        const unboundedJson = (await internalUnbounded.json()) as {
          totalCandidates: number;
        };
        expect(unboundedJson.totalCandidates).toBeGreaterThanOrEqual(106);

        const under100kCol = (
          adminColsRes.body as Array<{ id: number; sectionType: string }>
        ).find((c) => c.sectionType === 'UNDER_100K')!;
        const clearItemsRes = await request(gatewayServer)
          .patch(`/api/v1/admin/discovery/collections/${under100kCol.id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ productIds: [] });
        expect(clearItemsRes.status).toBe(200);

        const discoveryUnbounded = await request(gatewayServer).get(
          '/api/v1/discovery/home',
        );
        expect(discoveryUnbounded.status).toBe(200);
        expect(
          discoveryUnbounded.body.under100kCollection.length,
        ).toBeGreaterThanOrEqual(106);
        expect(
          discoveryUnbounded.body.dailyGiftIdeas.length,
        ).toBeLessThanOrEqual(6);
      } finally {
        await scaleDs.destroy();
      }

      const prevRate = process.env.GATEWAY_RATE_LIMIT_PER_MIN;
      process.env.GATEWAY_RATE_LIMIT_PER_MIN = '3';
      try {
        const rateLimitRes = await request(gatewayServer).get(
          '/api/v1/products/tags',
        );
        expect(rateLimitRes.status).toBe(429);
        expect(rateLimitRes.body).toMatchObject({
          errorCode: 'GATEWAY_RATE_LIMIT_EXCEEDED',
        });
      } finally {
        process.env.GATEWAY_RATE_LIMIT_PER_MIN = prevRate;
      }
    });
  },
);
