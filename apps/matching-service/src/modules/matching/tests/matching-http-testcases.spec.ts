import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ResilientHttpService } from '@app/common';
import request from 'supertest';
import { MatchingController } from '../../../matching.controller';
import { CandidateProduct } from '../services/matching-engine.service';
import { MatchingService } from '../services/matching.service';
import { createInMemoryMatchingService } from './in-memory-matching.helper';

interface ErrorBody {
  errorCode?: string;
  message?: string | string[];
}

interface SessionBody {
  id: string;
  status: string;
  recommendations: Array<{
    productId: number;
    productName: string;
    price: number;
    tierMatched: number;
    matchScore: number;
  }>;
}

interface RecommendationBody {
  productId: number;
  productName: string;
  price: number;
  tierMatched: number;
  matchScore: number;
}

const SAMPLE_PRODUCTS: CandidateProduct[] = [
  {
    id: 1,
    name: 'Móc khóa len thủ công',
    price: 45000,
    tagSlugs: ['thu-cong'],
    meaningSlugs: ['yeu-thuong'],
    rating: 4.7,
    reviewCount: 35,
  },
  {
    id: 2,
    name: 'Sổ tay bìa vải tối giản',
    price: 150000,
    tagSlugs: ['do-cong-so'],
    meaningSlugs: ['biet-on'],
    rating: 4.6,
    reviewCount: 20,
  },
  {
    id: 3,
    name: 'Hộp trà hoa cúc thảo mộc',
    price: 250000,
    tagSlugs: ['tra-thao-moc'],
    meaningSlugs: ['suc-khoe'],
    rating: 4.8,
    reviewCount: 60,
  },
  {
    id: 4,
    name: 'Bình giữ nhiệt văn phòng',
    price: 350000,
    tagSlugs: ['do-cong-so'],
    meaningSlugs: ['suc-khoe'],
    rating: 4.5,
    reviewCount: 42,
  },
  {
    id: 5,
    name: 'Set trà ô long thượng hạng',
    price: 480000,
    tagSlugs: ['tra-thao-moc'],
    meaningSlugs: ['biet-on'],
    rating: 4.9,
    reviewCount: 95,
  },
  {
    id: 6,
    name: 'Bộ ấm chén trà cao cấp',
    price: 650000,
    tagSlugs: ['tra-thao-moc'],
    meaningSlugs: ['suc-khoe'],
    rating: 4.9,
    reviewCount: 110,
  },
];

describe('MatchingController HTTP Test Cases (TC-M01, M02, M03, M07, M08)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const resilientHttp = new ResilientHttpService();
    jest.spyOn(resilientHttp, 'request').mockImplementation((opts) => {
      if (opts.url.includes('/internal/products/candidates')) {
        const body = (opts.body ?? {}) as {
          budgetMin?: number;
          budgetMax?: number;
        };
        const maxB = body.budgetMax ?? Number.MAX_SAFE_INTEGER;
        const items = SAMPLE_PRODUCTS.filter((p) => p.price <= maxB);
        return Promise.resolve({
          data: { items },
          telemetry: {
            serviceName: 'catalog-service',
            attempts: 1,
            durationMs: 5,
            circuitState: 'CLOSED',
          },
        });
      }
      return Promise.resolve({
        data: {},
        telemetry: {
          serviceName: opts.serviceName,
          attempts: 1,
          durationMs: 5,
          circuitState: 'CLOSED',
        },
      });
    });

    const moduleRef = await Test.createTestingModule({
      controllers: [MatchingController],
      providers: [
        {
          provide: MatchingService,
          useValue: createInMemoryMatchingService(resilientHttp),
        },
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
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('should [TC-M01] reject budgetMax = 49999 (< 50000) with 400 INVALID_BUDGET_RANGE', async () => {
    const res = await request(
      app.getHttpServer() as Parameters<typeof request>[0],
    )
      .post('/api/v1/matching/sessions')
      .send({
        userId: 1,
        relationship: 'FRIEND',
        budgetMin: 10000,
        budgetMax: 49999,
      });

    expect(res.status).toBe(400);
    const body = res.body as ErrorBody;
    expect(body.errorCode).toBe('INVALID_BUDGET_RANGE');
  });

  it('should [TC-M02] accept boundary budgetMax = 50000 (and min == max == 50000) with 201 COMPLETED', async () => {
    const resBoundary = await request(
      app.getHttpServer() as Parameters<typeof request>[0],
    )
      .post('/api/v1/matching/sessions')
      .send({
        userId: 1,
        relationship: 'FRIEND',
        budgetMin: 0,
        budgetMax: 50000,
      });

    expect(resBoundary.status).toBe(201);
    const session1 = resBoundary.body as SessionBody;
    expect(session1.status).toBe('COMPLETED');
    expect(session1.recommendations.length).toBeGreaterThan(0);

    const resEqual = await request(
      app.getHttpServer() as Parameters<typeof request>[0],
    )
      .post('/api/v1/matching/sessions')
      .send({
        userId: 1,
        relationship: 'FRIEND',
        budgetMin: 50000,
        budgetMax: 50000,
      });

    expect(resEqual.status).toBe(201);
    const session2 = resEqual.body as SessionBody;
    expect(session2.status).toBe('COMPLETED');
  });

  it('should [TC-M03] reject budgetMin = -1 at ValidationPipe (@Min(0)) with 400 Bad Request', async () => {
    const res = await request(
      app.getHttpServer() as Parameters<typeof request>[0],
    )
      .post('/api/v1/matching/sessions')
      .send({
        userId: 1,
        relationship: 'FRIEND',
        budgetMin: -1,
        budgetMax: 200000,
      });

    expect(res.status).toBe(400);
    const body = res.body as ErrorBody;
    const messages = Array.isArray(body.message)
      ? body.message.join('; ')
      : String(body.message ?? '');
    expect(messages).toContain('budgetMin must not be less than 0');
  });

  it('should [TC-M07] filter recommendations by minPrice/maxPrice and sort PRICE_ASC', async () => {
    const created = await request(
      app.getHttpServer() as Parameters<typeof request>[0],
    )
      .post('/api/v1/matching/sessions')
      .send({
        userId: 1,
        relationship: 'MOTHER',
        interestSlugs: ['tra-thao-moc'],
        budgetMin: 100000,
        budgetMax: 700000,
      });

    expect(created.status).toBe(201);
    const session = created.body as SessionBody;

    const filtered = await request(
      app.getHttpServer() as Parameters<typeof request>[0],
    )
      .get(`/api/v1/matching/sessions/${session.id}/recommendations`)
      .query({ minPrice: 200000, maxPrice: 500000, sortBy: 'PRICE_ASC' });

    expect(filtered.status).toBe(200);
    const body = filtered.body as {
      items: RecommendationBody[];
      total: number;
    };
    const recs = body.items;
    expect(body.total).toBe(recs.length);
    expect(recs.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < recs.length; i += 1) {
      expect(recs[i].price).toBeGreaterThanOrEqual(200000);
      expect(recs[i].price).toBeLessThanOrEqual(500000);
      if (i > 0) {
        expect(recs[i].price).toBeGreaterThanOrEqual(recs[i - 1].price);
      }
    }
  });

  it('should [TC-M08] filter recommendations by tier=1 and sort PRICE_DESC', async () => {
    const created = await request(
      app.getHttpServer() as Parameters<typeof request>[0],
    )
      .post('/api/v1/matching/sessions')
      .send({
        userId: 1,
        relationship: 'MOTHER',
        interestSlugs: ['tra-thao-moc'],
        budgetMin: 100000,
        budgetMax: 700000,
      });

    expect(created.status).toBe(201);
    const session = created.body as SessionBody;

    const filtered = await request(
      app.getHttpServer() as Parameters<typeof request>[0],
    )
      .get(`/api/v1/matching/sessions/${session.id}/recommendations`)
      .query({ tier: 1, sortBy: 'PRICE_DESC' });

    expect(filtered.status).toBe(200);
    const body = filtered.body as {
      items: RecommendationBody[];
      total: number;
    };
    const recs = body.items;
    expect(body.total).toBe(recs.length);
    expect(recs.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < recs.length; i += 1) {
      expect(recs[i].tierMatched).toBe(1);
      if (i > 0) {
        expect(recs[i].price).toBeLessThanOrEqual(recs[i - 1].price);
      }
    }
  });
});
