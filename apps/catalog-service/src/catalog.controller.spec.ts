import { createHmac } from 'node:crypto';
import type http from 'node:http';
import {
  INestApplication,
  ServiceUnavailableException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  GlobalHttpExceptionFilter,
  TransformResponseInterceptor,
} from '@app/common';
import { CatalogHealthController } from './catalog-health.controller';
import { AdminDiscoveryController } from './modules/discovery/admin-discovery.controller';
import { DiscoveryController } from './modules/discovery/discovery.controller';
import { DiscoveryService } from './modules/discovery/discovery.service';
import { AdminProductsController } from './modules/products/admin-products.controller';
import { ProductsController } from './modules/products/products.controller';
import { ProductsService } from './modules/products/products.service';
import { AdminTaxonomyController } from './modules/taxonomy/admin-taxonomy.controller';
import { TaxonomyController } from './modules/taxonomy/taxonomy.controller';
import { TaxonomyService } from './modules/taxonomy/taxonomy.service';

function signJwt(payload: Record<string, unknown>, secret: string): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
  ).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

describe('Catalog Modular Controllers (HTTP Routing, ValidationPipe, Response Standard & Admin Guard)', () => {
  jest.setTimeout(30000);

  let app: INestApplication;
  let httpServer: http.Server;
  let productsService: {
    listProducts: jest.Mock;
    getProductById: jest.Mock;
    createProduct: jest.Mock;
    importProductsFromCsv: jest.Mock;
    listAdminProducts: jest.Mock;
    updateProduct: jest.Mock;
    updateProductStatus: jest.Mock;
    softDeleteProduct: jest.Mock;
    recordAffiliateClick: jest.Mock;
    getCandidateProducts: jest.Mock;
  };
  let taxonomyService: {
    listTags: jest.Mock;
    listMeanings: jest.Mock;
    listAdminTags: jest.Mock;
    createTag: jest.Mock;
    updateTag: jest.Mock;
    deleteTag: jest.Mock;
    listAdminMeanings: jest.Mock;
    createMeaning: jest.Mock;
    updateMeaning: jest.Mock;
    deleteMeaning: jest.Mock;
  };
  let discoveryService: {
    getDiscoveryHome: jest.Mock;
    listAdminDiscoveryCollections: jest.Mock;
    createDiscoveryCollection: jest.Mock;
    updateDiscoveryCollection: jest.Mock;
    deleteDiscoveryCollection: jest.Mock;
    getAffiliateStats: jest.Mock;
  };
  let prevSecret: string | undefined;
  let prevDbName: string | undefined;
  const secret = 'giftmatch_dev_jwt_secret_key';

  beforeAll(async () => {
    prevSecret = process.env.AUTH_JWT_SECRET;
    prevDbName = process.env.CATALOG_DATABASE_NAME;
    process.env.AUTH_JWT_SECRET = secret;
    process.env.CATALOG_DATABASE_NAME = 'catalog_db';

    productsService = {
      listProducts: jest.fn().mockResolvedValue([]),
      getProductById: jest
        .fn()
        .mockResolvedValue({ id: 101, sku: 'GM-TEA-101', price: 650000 }),
      createProduct: jest
        .fn()
        .mockResolvedValue({ id: 106, sku: 'GM-NEW-106', price: 250000 }),
      importProductsFromCsv: jest
        .fn()
        .mockResolvedValue({ valid: true, dryRun: true, previewCount: 1 }),
      listAdminProducts: jest.fn().mockResolvedValue([]),
      updateProduct: jest.fn().mockResolvedValue({ id: 101, price: 700000 }),
      updateProductStatus: jest
        .fn()
        .mockResolvedValue({ id: 101, status: 'OUT_OF_STOCK' }),
      softDeleteProduct: jest
        .fn()
        .mockResolvedValue({ deleted: true, id: 101, status: 'HIDDEN' }),
      recordAffiliateClick: jest.fn().mockResolvedValue({
        productId: 101,
        sku: 'GM-TEA-101',
        clickCount: 143,
        redirectUrl: 'https://shopee.vn/giftmatch-tea-101',
        sourceScreen: 'PRODUCT_DETAIL',
        clickedAt: '2026-11-18T00:00:00.000Z',
      }),
      getCandidateProducts: jest.fn().mockResolvedValue({
        totalCandidates: 1,
        items: [{ id: 105, sku: 'GM-SACHET-105', price: 89000 }],
      }),
    };

    taxonomyService = {
      listTags: jest
        .fn()
        .mockResolvedValue([
          { id: 1, name: 'Trà thảo mộc', slug: 'tra-thao-moc' },
        ]),
      listMeanings: jest
        .fn()
        .mockResolvedValue([
          { id: 2, name: 'Biết ơn & Trân quý', slug: 'biet-on' },
        ]),
      listAdminTags: jest.fn().mockResolvedValue([]),
      createTag: jest
        .fn()
        .mockResolvedValue({ id: 21, name: 'Gốm', slug: 'gom' }),
      updateTag: jest.fn().mockResolvedValue({ id: 21, name: 'Gốm Bát Tràng' }),
      deleteTag: jest.fn().mockResolvedValue({ deleted: true, id: 21 }),
      listAdminMeanings: jest.fn().mockResolvedValue([]),
      createMeaning: jest
        .fn()
        .mockResolvedValue({ id: 6, name: 'Tri ân', slug: 'tri-an' }),
      updateMeaning: jest
        .fn()
        .mockResolvedValue({ id: 6, name: 'Tri ân sâu sắc' }),
      deleteMeaning: jest.fn().mockResolvedValue({ deleted: true, id: 6 }),
    };

    discoveryService = {
      getDiscoveryHome: jest.fn().mockResolvedValue({
        todaysMeaning: { slug: 'biet-on', title: 'Biết ơn & Trân quý' },
        featuredDeals: [],
        dailyGiftIdeas: [],
        trendingProducts: [],
        under100kCollection: [],
        under500kCollection: [],
        collections: [],
      }),
      listAdminDiscoveryCollections: jest.fn().mockResolvedValue([]),
      createDiscoveryCollection: jest.fn().mockResolvedValue({
        id: 6,
        sectionType: 'UNDER_300K',
        title: 'Dưới 300k',
      }),
      updateDiscoveryCollection: jest.fn().mockResolvedValue({
        id: 6,
        sortOrder: 1,
      }),
      deleteDiscoveryCollection: jest
        .fn()
        .mockResolvedValue({ deleted: true, id: 6 }),
      getAffiliateStats: jest.fn().mockResolvedValue({
        totalProducts: 5,
        activeProducts: 5,
        totalClicks: 595,
        clicksLast7Days: 3,
        byMerchant: [],
        bySourceScreen: [],
        topTrendingProducts: [],
      }),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [
        CatalogHealthController,
        TaxonomyController,
        AdminTaxonomyController,
        ProductsController,
        AdminProductsController,
        DiscoveryController,
        AdminDiscoveryController,
      ],
      providers: [
        { provide: ProductsService, useValue: productsService },
        { provide: TaxonomyService, useValue: taxonomyService },
        { provide: DiscoveryService, useValue: discoveryService },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api', { exclude: ['/', '/health'] });
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: false,
      }),
    );
    const reflector = app.get(Reflector);
    app.useGlobalInterceptors(new TransformResponseInterceptor(reflector));
    app.useGlobalFilters(new GlobalHttpExceptionFilter());
    await app.init();
    httpServer = app.getHttpServer() as http.Server;
  });

  afterAll(async () => {
    await app?.close();
    if (prevSecret === undefined) {
      delete process.env.AUTH_JWT_SECRET;
    } else {
      process.env.AUTH_JWT_SECRET = prevSecret;
    }
    if (prevDbName === undefined) {
      delete process.env.CATALOG_DATABASE_NAME;
    } else {
      process.env.CATALOG_DATABASE_NAME = prevDbName;
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should serve GET /health outside /api prefix without response wrapping', async () => {
    const res = await request(httpServer).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'ok',
      service: 'catalog-service (SVC-2)',
      owner: 'Phong',
      database: 'catalog_db',
    });
    expect(res.body.success).toBeUndefined();
  });

  it('should route /products/tags and /products/meanings ahead of /products/:id and wrap standard ApiSuccessResponse', async () => {
    const tagsRes = await request(httpServer).get('/api/v1/products/tags');
    expect(tagsRes.status).toBe(200);
    expect(tagsRes.body).toMatchObject({
      success: true,
      statusCode: 200,
      message: 'Lấy danh sách Tag thành công',
      data: [{ id: 1, slug: 'tra-thao-moc' }],
    });
    expect(taxonomyService.listTags).toHaveBeenCalledTimes(1);

    const meaningsRes = await request(httpServer).get(
      '/api/v1/products/meanings',
    );
    expect(meaningsRes.status).toBe(200);
    expect(meaningsRes.body).toMatchObject({
      success: true,
      statusCode: 200,
      message: 'Lấy danh sách Ý nghĩa món quà thành công',
    });
    expect(taxonomyService.listMeanings).toHaveBeenCalledTimes(1);

    const listRes = await request(httpServer).get(
      '/api/v1/products?maxPrice=&limit=20',
    );
    expect(listRes.status).toBe(200);
    expect(listRes.body).toMatchObject({
      success: true,
      statusCode: 200,
      message: 'Lấy danh sách sản phẩm thành công',
      data: [],
    });
    expect(productsService.listProducts).toHaveBeenCalledWith(
      expect.objectContaining({ maxPrice: undefined, limit: 20 }),
    );

    const detailRes = await request(httpServer).get('/api/v1/products/101');
    expect(detailRes.status).toBe(200);
    expect(detailRes.body).toMatchObject({
      success: true,
      statusCode: 200,
      data: { id: 101, sku: 'GM-TEA-101', price: 650000 },
    });
    expect(productsService.getProductById).toHaveBeenCalledWith(101);
  });

  it('should serve public GET /api/v1/discovery/home and forward verified headers on affiliate-click', async () => {
    const homeRes = await request(httpServer).get('/api/v1/discovery/home');
    expect(homeRes.status).toBe(200);
    expect(homeRes.body).toMatchObject({
      success: true,
      statusCode: 200,
      data: {
        todaysMeaning: { slug: 'biet-on' },
      },
    });

    const clickRes = await request(httpServer)
      .post('/api/v1/products/101/affiliate-click')
      .set('x-user-id', '7')
      .set('x-forwarded-for', '203.0.113.9, 10.0.0.1')
      .set('user-agent', 'GiftMatchWeb/2.0')
      .send({ userId: 999, recipientId: 2, sourceScreen: 'DISCOVERY' });
    expect(clickRes.status).toBe(200);
    expect(clickRes.body).toMatchObject({
      success: true,
      statusCode: 200,
      data: {
        productId: 101,
        clickCount: 143,
      },
    });
    expect(productsService.recordAffiliateClick).toHaveBeenCalledWith(
      101,
      { recipientId: 2, sourceScreen: 'DISCOVERY' },
      {
        userId: 7,
        ipAddress: '203.0.113.9',
        userAgent: 'GiftMatchWeb/2.0',
      },
    );
  });

  it('should bypass response transform on internal POST /api/v1/internal/products/candidates for SVC-3 & SVC-4 compatibility', async () => {
    const okRes = await request(httpServer)
      .post('/api/v1/internal/products/candidates')
      .send({
        budgetMin: 100000,
        budgetMax: 200000,
        avoidSlugs: ['muoi'],
        gender: 'FEMALE',
        targetGender: 'FEMALE',
      });
    expect(okRes.status).toBe(200);
    expect(okRes.body).toEqual({
      totalCandidates: 1,
      items: [{ id: 105, sku: 'GM-SACHET-105', price: 89000 }],
    });
    expect(okRes.body.success).toBeUndefined();
    expect(productsService.getCandidateProducts).toHaveBeenCalledWith({
      budgetMin: 100000,
      budgetMax: 200000,
      avoidSlugs: ['muoi'],
      gender: 'FEMALE',
      targetGender: 'FEMALE',
    });

    const badDelayRes = await request(httpServer)
      .post('/api/v1/internal/products/candidates')
      .send({ simulateDelayMs: 999999 });
    expect(badDelayRes.status).toBe(400);

    productsService.getCandidateProducts.mockRejectedValueOnce(
      new ServiceUnavailableException({
        errorCode: 'SIMULATED_CATALOG_OUTAGE',
      }),
    );
    const failRes = await request(httpServer)
      .post('/api/v1/internal/products/candidates')
      .send({ simulateFail: true });
    expect(failRes.status).toBe(503);
    expect(failRes.body).toMatchObject({
      success: false,
      statusCode: 503,
      error: { errorCode: 'SIMULATED_CATALOG_OUTAGE' },
    });
  });

  it('should enforce CatalogAdminGuard (401/403) across admin controllers, reject invalid null/boolean DTOs (400), and serve Collection CRUD & ADM04 Stats', async () => {
    const noJwtStatsRes = await request(httpServer).get(
      '/api/v1/admin/catalog/affiliate-stats',
    );
    expect(noJwtStatsRes.status).toBe(401);

    const noJwtListColsRes = await request(httpServer).get(
      '/api/v1/admin/discovery/collections',
    );
    expect(noJwtListColsRes.status).toBe(401);

    const userToken = signJwt(
      { id: 15, role: 'USER', exp: Math.floor(Date.now() / 1000) + 300 },
      secret,
    );
    const forbiddenListRes = await request(httpServer)
      .get('/api/v1/admin/discovery/collections')
      .set('Authorization', `Bearer ${userToken}`);
    expect(forbiddenListRes.status).toBe(403);

    const forbiddenPostRes = await request(httpServer)
      .post('/api/v1/admin/discovery/collections')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ sectionType: 'UNDER_300K', title: 'Test' });
    expect(forbiddenPostRes.status).toBe(403);

    const forbiddenPatchRes = await request(httpServer)
      .patch('/api/v1/admin/discovery/collections/6')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ sortOrder: 1 });
    expect(forbiddenPatchRes.status).toBe(403);

    const forbiddenDeleteRes = await request(httpServer)
      .delete('/api/v1/admin/discovery/collections/6')
      .set('Authorization', `Bearer ${userToken}`);
    expect(forbiddenDeleteRes.status).toBe(403);

    const adminToken = signJwt(
      {
        id: 2,
        role: { id: 1, name: 'Admin' },
        exp: Math.floor(Date.now() / 1000) + 300,
      },
      secret,
    );

    const statsRes = await request(httpServer)
      .get('/api/v1/admin/catalog/affiliate-stats')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(statsRes.status).toBe(200);
    expect(statsRes.body).toMatchObject({
      success: true,
      statusCode: 200,
      data: { totalClicks: 595 },
    });

    const listColsRes = await request(httpServer)
      .get('/api/v1/admin/discovery/collections')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listColsRes.status).toBe(200);
    expect(
      discoveryService.listAdminDiscoveryCollections,
    ).toHaveBeenCalledTimes(1);

    const nullPostIdsRes = await request(httpServer)
      .post('/api/v1/admin/discovery/collections')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sectionType: 'UNDER_300K', title: 'Bad Null', productIds: null });
    expect(nullPostIdsRes.status).toBe(400);

    const boolPostIdsRes = await request(httpServer)
      .post('/api/v1/admin/discovery/collections')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        sectionType: 'UNDER_300K',
        title: 'Bad Bool',
        productIds: [true],
      });
    expect(boolPostIdsRes.status).toBe(400);

    const createColRes = await request(httpServer)
      .post('/api/v1/admin/discovery/collections')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        sectionType: 'UNDER_300K',
        title: 'Quà Dưới 300k',
        displayDate: '2026-11-18',
        productIds: [105],
      });
    expect(createColRes.status).toBe(201);
    expect(discoveryService.createDiscoveryCollection).toHaveBeenCalledWith(
      expect.objectContaining({
        sectionType: 'UNDER_300K',
        title: 'Quà Dưới 300k',
        displayDate: '2026-11-18',
        productIds: [105],
      }),
    );

    const badDateRes = await request(httpServer)
      .patch('/api/v1/admin/discovery/collections/6')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ displayDate: 'not-a-date' });
    expect(badDateRes.status).toBe(400);

    const emptyDatePatchRes = await request(httpServer)
      .patch('/api/v1/admin/discovery/collections/6')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ displayDate: '' });
    expect(emptyDatePatchRes.status).toBe(400);

    const nullPatchIdsRes = await request(httpServer)
      .patch('/api/v1/admin/discovery/collections/6')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ productIds: null });
    expect(nullPatchIdsRes.status).toBe(400);

    const boolPatchIdsRes = await request(httpServer)
      .patch('/api/v1/admin/discovery/collections/6')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ productIds: [true] });
    expect(boolPatchIdsRes.status).toBe(400);

    const nullPatchSectionRes = await request(httpServer)
      .patch('/api/v1/admin/discovery/collections/6')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sectionType: null });
    expect(nullPatchSectionRes.status).toBe(400);

    const nullPatchTitleRes = await request(httpServer)
      .patch('/api/v1/admin/discovery/collections/6')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: null });
    expect(nullPatchTitleRes.status).toBe(400);

    const updateColRes = await request(httpServer)
      .patch('/api/v1/admin/discovery/collections/6')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ meaningId: null, sortOrder: 1 });
    expect(updateColRes.status).toBe(200);
    expect(discoveryService.updateDiscoveryCollection).toHaveBeenCalledWith(6, {
      meaningId: null,
      sortOrder: 1,
    });

    const delColRes = await request(httpServer)
      .delete('/api/v1/admin/discovery/collections/6')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delColRes.status).toBe(200);
    expect(discoveryService.deleteDiscoveryCollection).toHaveBeenCalledWith(6);
  });
});
