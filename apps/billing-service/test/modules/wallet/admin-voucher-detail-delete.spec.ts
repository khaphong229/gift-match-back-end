import request from 'supertest';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import {
  ADMIN_1,
  BillingTestApp,
  USER_7,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
} from '../../billing-test-app';

interface AdminVoucherStockStatsBody {
  totalPoolCodes: number;
  availablePoolCodes: number;
  assignedPoolCodes: number;
  redeemedPoolCodes: number;
  voidedOrExpiredPoolCodes: number;
  remainingQuota: number;
}

interface AdminVoucherPoolCodeItemBody {
  id: string;
  code: string;
  maskedCode: string;
  status: 'AVAILABLE' | 'ISSUED' | 'REDEEMED' | 'EXPIRED' | 'VOIDED';
  isUsed: boolean;
  sourceBatchRef: string | null;
  issuedToUserId: number | null;
  issuedAt: string | null;
  redeemedAt: string | null;
  channel: string | null;
}

interface AdminVoucherDetailBody {
  id: string;
  voucherId: string;
  codePrefix: string;
  title: string;
  status: string;
  availableQuantity: number;
  issuedCount: number;
  redeemedCount: number;
  codeStockStats: AdminVoucherStockStatsBody;
  poolCodes: AdminVoucherPoolCodeItemBody[];
}

interface AdminDeleteVoucherBody {
  voucherId: string;
  deletionMode: 'HARD_DELETED' | 'SOFT_DISABLED';
  status: string;
  issuedCount: number;
  redeemedCount: number;
  archivedUnusedCodeCount: number;
  processedAt: string;
}

describe('Admin Voucher Detail Stock Stats & Safe Delete (GET/DELETE /api/v1/admin/vouchers/:id)', () => {
  let ctx: BillingTestApp | undefined;

  async function setupApp(): Promise<BillingTestApp> {
    if (ctx) {
      await ctx.app.close();
    }
    const dataSource = createInMemoryWalletDataSource([
      {
        user_id: USER_7.id,
        coin_balance: 1000,
        locked_coin: 0,
        available_coin: 1000,
        current_streak: 1,
        last_checkin_date: null,
      },
    ]);
    ctx = await createBillingTestApp({
      imports: [BillingAuthModule, WalletModule],
      dataSource,
      env: {
        BILLING_MANDATE_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef',
      },
    });
    return ctx;
  }

  afterEach(async () => {
    if (ctx) {
      await ctx.app.close();
      ctx = undefined;
    }
  });

  it('should enforce ADMIN RBAC and return 404 VOUCHER_NOT_FOUND for unknown voucher', async () => {
    const appCtx = await setupApp();
    const server = appCtx.app.getHttpServer();
    const missingId = '99999999-9999-4999-8999-999999999999';

    await request(server)
      .get(`/api/v1/admin/vouchers/${missingId}`)
      .set('Authorization', bearer(USER_7))
      .expect(403);

    await request(server)
      .delete(`/api/v1/admin/vouchers/${missingId}`)
      .set('Authorization', bearer(USER_7))
      .expect(403);

    const notFoundGet = await request(server)
      .get(`/api/v1/admin/vouchers/${missingId}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(404);
    expect(notFoundGet.body.errorCode).toBe('VOUCHER_NOT_FOUND');

    const notFoundDel = await request(server)
      .delete(`/api/v1/admin/vouchers/${missingId}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(404);
    expect(notFoundDel.body.errorCode).toBe('VOUCHER_NOT_FOUND');
  });

  it('should hard-delete an unissued voucher and remove its unused imported codes', async () => {
    const appCtx = await setupApp();
    const server = appCtx.app.getHttpServer();

    const validFrom = new Date(Date.now() - 3600 * 1000).toISOString();
    const validUntil = new Date(
      Date.now() + 30 * 24 * 3600 * 1000,
    ).toISOString();

    const createRes = await request(server)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'GMHARD',
        title: 'Voucher Chưa Phát Hành',
        sourceType: 'INTERNAL',
        costCoin: 80,
        quantity: 10,
        maxPerUser: 2,
        validFrom,
        validUntil,
        benefit: { discountType: 'FIXED_VND', discountValueVnd: 30000 },
        conditions: { minOrderVnd: 150000 },
        status: 'DRAFT',
      })
      .expect(200);

    const voucherId = String(createRes.body.id);

    // Import 2 codes into pool
    await request(server)
      .post(`/api/v1/admin/vouchers/${voucherId}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codes: ['GMHARD-CODE-0001', 'GMHARD-CODE-0002'],
        sourceBatchRef: 'BATCH-HARD-01',
      })
      .expect(200);

    // Check detail + stock stats before delete
    const detailRes = await request(server)
      .get(`/api/v1/admin/vouchers/${voucherId}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    const detail = detailRes.body as AdminVoucherDetailBody;
    expect(detail.codeStockStats).toMatchObject({
      totalPoolCodes: 2,
      availablePoolCodes: 2,
      assignedPoolCodes: 0,
      redeemedPoolCodes: 0,
      voidedOrExpiredPoolCodes: 0,
      remainingQuota: 2,
    });

    // Delete unissued voucher -> HARD_DELETED
    const delRes = await request(server)
      .delete(`/api/v1/admin/vouchers/${voucherId}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Hủy chiến dịch nháp chưa phát hành' })
      .expect(200);
    const delBody = delRes.body as AdminDeleteVoucherBody;
    expect(delBody).toMatchObject({
      voucherId,
      deletionMode: 'HARD_DELETED',
      status: 'DELETED',
      issuedCount: 0,
      redeemedCount: 0,
      archivedUnusedCodeCount: 2,
    });

    // Subsequent GET returns 404
    await request(server)
      .get(`/api/v1/admin/vouchers/${voucherId}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(404);
  });

  it('should soft-disable an issued voucher and void remaining AVAILABLE codes while preserving user redemptions', async () => {
    const appCtx = await setupApp();
    const server = appCtx.app.getHttpServer();

    const validFrom = new Date(Date.now() - 3600 * 1000).toISOString();
    const validUntil = new Date(
      Date.now() + 30 * 24 * 3600 * 1000,
    ).toISOString();

    const createRes = await request(server)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'GMSOFT',
        title: 'Voucher Đã Có Người Đổi',
        sourceType: 'INTERNAL',
        costCoin: 100,
        quantity: 10,
        maxPerUser: 2,
        validFrom,
        validUntil,
        benefit: { discountType: 'FIXED_VND', discountValueVnd: 50000 },
        conditions: { minOrderVnd: 200000 },
        status: 'DRAFT',
      })
      .expect(200);

    const voucherId = String(createRes.body.id);

    // Import 3 codes and activate voucher
    await request(server)
      .post(`/api/v1/admin/vouchers/${voucherId}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codes: ['GMSOFT-CODE-0001', 'GMSOFT-CODE-0002', 'GMSOFT-CODE-0003'],
        sourceBatchRef: 'BATCH-SOFT-01',
      })
      .expect(200);

    await request(server)
      .patch(`/api/v1/admin/vouchers/${voucherId}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ status: 'ACTIVE', reason: 'Mở đổi voucher' })
      .expect(200);

    // USER_7 redeems 1 voucher code
    await request(server)
      .post(`/api/v1/vouchers/${voucherId}/redeem`)
      .set('Authorization', bearer(USER_7))
      .send({})
      .expect(200);

    // Admin inspects voucher detail -> 1 assigned, 2 available + full poolCodes breakdown (used vs unused)
    const beforeDelDetail = await request(server)
      .get(`/api/v1/admin/vouchers/${voucherId}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    const beforeBody = beforeDelDetail.body as AdminVoucherDetailBody;
    expect(beforeBody.codeStockStats).toMatchObject({
      totalPoolCodes: 3,
      availablePoolCodes: 2,
      assignedPoolCodes: 1,
      voidedOrExpiredPoolCodes: 0,
    });
    expect(beforeBody.poolCodes).toHaveLength(3);
    expect(beforeBody.poolCodes.map((item) => item.code).sort()).toEqual([
      'GMSOFT-CODE-0001',
      'GMSOFT-CODE-0002',
      'GMSOFT-CODE-0003',
    ]);
    const usedPoolItems = beforeBody.poolCodes.filter((item) => item.isUsed);
    const unusedPoolItems = beforeBody.poolCodes.filter(
      (item) => item.status === 'AVAILABLE' && !item.isUsed,
    );
    expect(usedPoolItems).toHaveLength(1);
    expect(unusedPoolItems).toHaveLength(2);
    expect(usedPoolItems[0]).toMatchObject({
      status: 'ISSUED',
      isUsed: true,
      issuedToUserId: USER_7.id,
      channel: 'WALLET_EXCHANGE',
      sourceBatchRef: 'BATCH-SOFT-01',
    });
    expect(unusedPoolItems.map((item) => item.code)).not.toContain(
      usedPoolItems[0].code,
    );

    // Admin deletes voucher -> SOFT_DISABLED + voids 2 unused codes
    const delRes = await request(server)
      .delete(`/api/v1/admin/vouchers/${voucherId}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Kết thúc sớm chương trình, giữ mã đã đổi cho khách' })
      .expect(200);

    const delBody = delRes.body as AdminDeleteVoucherBody;
    expect(delBody).toMatchObject({
      voucherId,
      deletionMode: 'SOFT_DISABLED',
      status: 'DISABLED',
      issuedCount: 1,
      archivedUnusedCodeCount: 2,
    });

    // Detail still accessible for audit with 0 available, 2 voided, 1 assigned
    const afterDelDetail = await request(server)
      .get(`/api/v1/admin/vouchers/${voucherId}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    const afterBody = afterDelDetail.body as AdminVoucherDetailBody;
    expect(afterBody.status).toBe('DISABLED');
    expect(afterBody.availableQuantity).toBe(0);
    expect(afterBody.codeStockStats).toMatchObject({
      totalPoolCodes: 3,
      availablePoolCodes: 0,
      assignedPoolCodes: 1,
      voidedOrExpiredPoolCodes: 2,
      remainingQuota: 0,
    });

    // USER_7 still sees their already-redeemed voucher in /vouchers/me
    const myVouchers = await request(server)
      .get('/api/v1/vouchers/me')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(myVouchers.body.items).toHaveLength(1);
    expect(myVouchers.body.items[0].voucherId).toBe(voucherId);
  });
});
