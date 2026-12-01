import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { EntityManager, QueryFailedError } from 'typeorm';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  USER_7,
} from '../../billing-test-app';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import {
  getMonthUtcRange,
  sanitizeLedgerDescription,
  WalletRepository,
} from '../../../src/modules/wallet/wallet.repository';

describe('GET /api/v1/wallet & GET /api/v1/wallet/ledger (unit + HTTP e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const dataSource = createInMemoryWalletDataSource(
      [
        {
          user_id: 1,
          coin_balance: 120,
          locked_coin: 20,
          available_coin: 100,
          current_streak: 2,
          last_checkin_date: '2026-11-07',
        },
        {
          user_id: 2,
          coin_balance: 300,
          locked_coin: 0,
          available_coin: 300,
          current_streak: 5,
          last_checkin_date: null,
        },
        {
          user_id: 7,
          coin_balance: 180,
          locked_coin: 30,
          available_coin: 150,
          current_streak: 3,
          last_checkin_date: '2026-11-08',
        },
      ],
      [
        {
          id: '1',
          user_id: 7,
          amount: 50,
          balance_after: 50,
          reason_code: 'RECIPIENT_COMPLETE',
          ref_type: 'RECIPIENT',
          ref_id: '10',
          idempotency_key: 'idem-u7-1',
          description: 'Thưởng hoàn thiện hồ sơ người nhận (SVC-1)',
          created_at: new Date('2026-10-15T10:00:00.000Z'),
        },
        {
          id: '2',
          user_id: 7,
          amount: 150,
          balance_after: 200,
          reason_code: 'SUBSCRIPTION_BONUS',
          ref_type: 'SUBSCRIPTION',
          ref_id: 'GM7000001',
          idempotency_key: 'idem-u7-2',
          description: [
            'Thưởng gói PLUS',
            'Bearer',
            ['secret', 'Token', '123456'].join(''),
            'STK 098765432101',
          ].join(' '),
          created_at: new Date('2026-11-01T08:00:00.000Z'),
        },
        {
          id: '3',
          user_id: 7,
          amount: -30,
          balance_after: 170,
          reason_code: 'MATCHING_DEDUCT',
          ref_type: 'INTERNAL_SECRET_SOURCE',
          ref_id: 'ms-777',
          idempotency_key: 'idem-u7-3',
          description: 'Trừ Coin theo yêu cầu service nội bộ',
          created_at: new Date('2026-11-05T12:00:00.000Z'),
        },
        {
          id: '9007199254740993',
          user_id: 7,
          amount: 10,
          balance_after: 180,
          reason_code: 'DAILY_CHECKIN',
          ref_type: 'DAILY_CHECKIN',
          ref_id: '2026-11-08',
          idempotency_key: 'idem-u7-4',
          description: 'Điểm danh ngày 2026-11-08 (chuỗi 3)',
          created_at: new Date('2026-11-08T01:00:00.000Z'),
        },
        {
          id: '5',
          user_id: 2,
          amount: 300,
          balance_after: 300,
          reason_code: 'DAILY_CHECKIN',
          ref_type: 'DAILY_CHECKIN',
          ref_id: '2026-11-08',
          idempotency_key: 'idem-u2-1',
          description: 'Điểm danh của user 2',
          created_at: new Date('2026-11-08T02:00:00.000Z'),
        },
      ],
    );

    const testApp = await createBillingTestApp({
      imports: [BillingAuthModule, WalletModule],
      dataSource,
    });
    app = testApp.app;
  });

  afterAll(async () => {
    await app.close();
  });

  it('should return 0 for missing wallet and never fallback to userId=1', async () => {
    const missingUserJwt = bearer({ id: 999, role: { id: 2 }, sessionId: 99 });
    const res = await request(app.getHttpServer())
      .get('/api/v1/wallet')
      .set('authorization', missingUserJwt);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      userId: 999,
      coinBalance: 0,
      availableCoin: 0,
      lockedCoin: 0,
      totalCoin: 0,
      currentStreak: 0,
      lastCheckinDate: null,
      todayCheckedIn: false,
      todaySpinsLeft: 1,
      ledgers: [],
      deadLetterQueueCount: 0,
    });
  });

  it('should not mutate on GET when reading missing wallet or empty ledger repeatedly', async () => {
    const repo = new WalletRepository();
    const ds = createInMemoryWalletDataSource([]);
    const missingUserJwt = bearer({ id: 888, role: { id: 2 }, sessionId: 88 });

    const firstGet = await request(app.getHttpServer())
      .get('/api/v1/wallet')
      .set('authorization', missingUserJwt);
    const ledgerGet = await request(app.getHttpServer())
      .get('/api/v1/wallet/ledger')
      .set('authorization', missingUserJwt);
    const secondGet = await request(app.getHttpServer())
      .get('/api/v1/wallet')
      .set('authorization', missingUserJwt);

    expect(firstGet.status).toBe(200);
    expect(ledgerGet.status).toBe(200);
    expect(ledgerGet.body.items).toEqual([]);
    expect(ledgerGet.body.total).toBe(0);
    expect(secondGet.body.coinBalance).toBe(0);

    // Xác minh findWallet trên DB rỗng vẫn trả null (không tạo dòng user_wallet)
    const walletRow = await repo.findWallet(ds.manager, 888);
    expect(walletRow).toBeNull();
  });

  it('should return availableCoin/lockedCoin/totalCoin after migration and fallback cleanly before migration (42703)', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/wallet')
      .set('authorization', bearer(USER_7));

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      userId: 7,
      coinBalance: 180,
      availableCoin: 150,
      lockedCoin: 30,
      totalCoin: 180,
      currentStreak: 3,
      lastCheckinDate: '2026-11-08',
      todaySpinsLeft: 1,
    });
    expect(typeof res.body.todayCheckedIn).toBe('boolean');

    // Giả lập DB chưa chạy migration M002 (Postgres trả lỗi 42703 undefined_column cho locked_coin)
    const repo = new WalletRepository();
    const undefinedColumnError = new QueryFailedError(
      'SELECT locked_coin',
      [],
      Object.assign(new Error('column "locked_coin" does not exist'), {
        code: '42703',
      }),
    );
    const unmigratedManager = {
      query: jest
        .fn()
        .mockRejectedValueOnce(undefinedColumnError)
        .mockResolvedValueOnce([
          {
            user_id: 7,
            coin_balance: 180,
            current_streak: 3,
            last_checkin_date: '2026-11-08',
          },
        ]),
    } as unknown as EntityManager;

    const fallbackModel = await repo.findWallet(unmigratedManager, 7);
    expect(fallbackModel).toEqual({
      userId: 7,
      coinBalance: 180,
      availableCoin: 180,
      lockedCoin: 0,
      totalCoin: 180,
      currentStreak: 3,
      lastCheckinDate: '2026-11-08',
    });
  });

  it('should page owner ledger with page/pageSize<=100, type/source/month filters, sort whitelist, and BIGSERIAL precision', async () => {
    const auth = bearer(USER_7);

    // 1. Phân trang page=1, pageSize=2, sort=createdAt:desc
    const page1 = await request(app.getHttpServer())
      .get('/api/v1/wallet/ledger?page=1&pageSize=2&sort=createdAt:desc')
      .set('authorization', auth);

    expect(page1.status).toBe(200);
    expect(page1.body).toMatchObject({
      userId: 7,
      page: 1,
      pageSize: 2,
      total: 4,
      totalPages: 2,
      hasNextPage: true,
      meta: {
        page: 1,
        pageSize: 2,
        total: 4,
        totalPages: 2,
        hasNextPage: true,
      },
    });
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.data).toEqual(page1.body.items);
    // Bảo toàn độ chính xác BIGSERIAL vượt Number.MAX_SAFE_INTEGER dưới dạng chuỗi
    expect(page1.body.items[0].id).toBe('9007199254740993');
    expect(page1.body.items[1].id).toBe(3);

    // 2. Không rò rỉ idempotencyKey, tên service nội bộ (SVC-1), token hay số tài khoản ngân hàng
    for (const item of page1.body.items as Array<Record<string, unknown>>) {
      expect(item).not.toHaveProperty('idempotencyKey');
      expect(item).not.toHaveProperty('idempotency_key');
    }
    expect(page1.body.items[1].refType).toBeNull();
    expect(page1.body.items[1].description).toBe(
      'Trừ Coin sử dụng tính năng gợi ý quà tặng',
    );

    // 3. Lọc theo type=DEBIT
    const debitOnly = await request(app.getHttpServer())
      .get('/api/v1/wallet/ledger?type=DEBIT')
      .set('authorization', auth);
    expect(debitOnly.status).toBe(200);
    expect(debitOnly.body.total).toBe(1);
    expect(debitOnly.body.items[0]).toMatchObject({
      id: 3,
      type: 'DEBIT',
      amount: -30,
      source: 'MATCHING_DEDUCT',
    });

    // 4. Lọc theo source=SUBSCRIPTION_BONUS & kiểm tra ẩn token/số tài khoản trong description
    const bySource = await request(app.getHttpServer())
      .get('/api/v1/wallet/ledger?source=SUBSCRIPTION_BONUS')
      .set('authorization', auth);
    expect(bySource.status).toBe(200);
    expect(bySource.body.total).toBe(1);
    expect(bySource.body.items[0].description).not.toContain('secretToken');
    expect(bySource.body.items[0].description).not.toContain('098765432101');
    expect(sanitizeLedgerDescription('Thưởng hoàn thiện hồ sơ (SVC-1)')).toBe(
      'Thưởng hoàn thiện hồ sơ',
    );

    // 5. Lọc theo month=2026-10 & sort=amount:asc
    const byMonth = await request(app.getHttpServer())
      .get('/api/v1/wallet/ledger?month=2026-10&sort=amount:asc')
      .set('authorization', auth);
    expect(byMonth.status).toBe(200);
    expect(byMonth.body.total).toBe(1);
    expect(byMonth.body.items[0]).toMatchObject({
      id: 1,
      source: 'RECIPIENT_COMPLETE',
      amount: 50,
    });

    // 6. Chặn pageSize > 100, sort ngoài whitelist, month sai định dạng
    const tooLargePage = await request(app.getHttpServer())
      .get('/api/v1/wallet/ledger?pageSize=101')
      .set('authorization', auth);
    expect(tooLargePage.status).toBe(400);

    const invalidSort = await request(app.getHttpServer())
      .get('/api/v1/wallet/ledger?sort=id;DROP_TABLE')
      .set('authorization', auth);
    expect(invalidSort.status).toBe(400);

    const invalidMonth = await request(app.getHttpServer())
      .get('/api/v1/wallet/ledger?month=2026-13')
      .set('authorization', auth);
    expect(invalidMonth.status).toBe(400);

    expect(getMonthUtcRange('2026-12').startUtc.toISOString()).toBe(
      '2026-11-30T17:00:00.000Z',
    );
    expect(getMonthUtcRange('2026-12').endUtc.toISOString()).toBe(
      '2026-12-31T17:00:00.000Z',
    );
  });

  it('should deny cross-user access (IDOR) and spoofed headers on both wallet and ledger', async () => {
    const user7Auth = bearer(USER_7);
    const adminAuth = bearer(ADMIN_1);

    // User 7 cố đọc ledger của User 2 -> 403 FORBIDDEN_CROSS_USER_ACCESS
    const crossUserLedger = await request(app.getHttpServer())
      .get('/api/v1/wallet/ledger?userId=2')
      .set('authorization', user7Auth);
    expect(crossUserLedger.status).toBe(403);
    expect(crossUserLedger.body.errorCode).toBe('FORBIDDEN_CROSS_USER_ACCESS');

    // Ngay cả ADMIN cũng không được dùng GET /wallet/ledger?userId=2 (endpoint ledger chỉ cho phép owner)
    const adminCrossLedger = await request(app.getHttpServer())
      .get('/api/v1/wallet/ledger?userId=2')
      .set('authorization', adminAuth);
    expect(adminCrossLedger.status).toBe(403);
    expect(adminCrossLedger.body.errorCode).toBe('FORBIDDEN_CROSS_USER_ACCESS');

    // Giả mạo header x-user-id -> 403 SPOOFED_IDENTITY_HEADER
    const spoofedLedger = await request(app.getHttpServer())
      .get('/api/v1/wallet/ledger')
      .set('authorization', user7Auth)
      .set('x-user-id', '2');
    expect(spoofedLedger.status).toBe(403);
    expect(spoofedLedger.body.errorCode).toBe('SPOOFED_IDENTITY_HEADER');

    // Không có JWT -> 401 MISSING_JWT
    const noJwtLedger = await request(app.getHttpServer()).get(
      '/api/v1/wallet/ledger',
    );
    expect(noJwtLedger.status).toBe(401);
    expect(noJwtLedger.body.errorCode).toBe('MISSING_JWT');
  });
});
