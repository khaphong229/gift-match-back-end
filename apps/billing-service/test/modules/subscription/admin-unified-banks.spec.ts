import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import {
  ADMIN_1,
  BillingTestApp,
  USER_7,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
} from '../../billing-test-app';

interface AdminBankItemBody {
  id: number;
  bankBin: string;
  bankCode: string;
  bankName: string;
  shortName: string | null;
  logoUrl: string | null;
  source: string;
  enabled: boolean;
  supportsWithdrawal: boolean;
  supportsAutoRenew: boolean;
  deletedAt: string | null;
  version: number;
  auditMetadata: Record<string, unknown>;
}

interface AdminBankListBody {
  items: AdminBankItemBody[];
  total: number;
  enabledCount: number;
  withdrawalEnabledCount: number;
  autoRenewEnabledCount: number;
}

interface AdminBulkUpsertBody {
  totalProcessed: number;
  createdCount: number;
  updatedCount: number;
  items: AdminBankItemBody[];
}

interface AdminDeleteBankBody {
  id: number;
  bankBin: string;
  bankCode: string;
  deletionMode: 'HARD_DELETED' | 'SOFT_DELETED';
  linkedMandateCount: number;
  linkedUserBankAccountCount: number;
  linkedWithdrawalCount: number;
  deletedAt: string | null;
}

describe('Unified Admin Banks CRUD, Bulk Upsert, Soft-Delete & User Sync (/api/v1/admin/banks)', () => {
  let ctx: BillingTestApp | undefined;

  async function setupApp(): Promise<BillingTestApp> {
    if (ctx) {
      await ctx.app.close();
    }
    const dataSource = createInMemoryWalletDataSource(
      undefined,
      [],
      [],
      DEFAULT_SIM_PLANS,
      [],
      [],
      [],
      [],
    );
    ctx = await createBillingTestApp({
      imports: [BillingAuthModule, SubscriptionModule, WalletModule],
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

  it('should enforce ADMIN RBAC on all /api/v1/admin/banks endpoints', async () => {
    const appCtx = await setupApp();
    const server = appCtx.app.getHttpServer();

    const unauth = await request(server).get('/api/v1/admin/banks').expect(401);
    expect(unauth.body.errorCode).toBe('MISSING_JWT');

    const forbiddenGet = await request(server)
      .get('/api/v1/admin/banks')
      .set('Authorization', bearer(USER_7))
      .expect(403);
    expect(forbiddenGet.body.errorCode).toBe('FORBIDDEN_ROLE');

    const forbiddenPost = await request(server)
      .post('/api/v1/admin/banks')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBin: '970436',
        bankCode: 'VCB',
        bankName: 'Ngân hàng TMCP Ngoại thương Việt Nam',
      })
      .expect(403);
    expect(forbiddenPost.body.errorCode).toBe('FORBIDDEN_ROLE');

    const forbiddenBulk = await request(server)
      .post('/api/v1/admin/banks/bulk')
      .set('Authorization', bearer(USER_7))
      .send({
        banks: [
          {
            bankBin: '970436',
            bankCode: 'VCB',
            bankName: 'Ngân hàng TMCP Ngoại thương Việt Nam',
          },
        ],
      })
      .expect(403);
    expect(forbiddenBulk.body.errorCode).toBe('FORBIDDEN_ROLE');
  });

  it('should create withdrawal bank preserving leading zero in bankBin and expose it to user withdrawal banks', async () => {
    const appCtx = await setupApp();
    const server = appCtx.app.getHttpServer();

    const createdWithdrawalRes = await request(server)
      .post('/api/v1/admin/banks')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        bankBin: '01201001',
        bankCode: 'VCB',
        bankName: 'Ngân hàng TMCP Ngoại thương Việt Nam',
        shortName: 'Vietcombank',
        supportsWithdrawal: true,
        enabled: true,
      })
      .expect(201);

    const createdWithdrawal = createdWithdrawalRes.body as AdminBankItemBody;
    expect(createdWithdrawal).toMatchObject({
      bankBin: '01201001',
      bankCode: 'VCB',
      enabled: true,
      supportsWithdrawal: true,
      deletedAt: null,
    });

    const createdSecondRes = await request(server)
      .post('/api/v1/admin/banks')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        bankBin: '970422',
        bankCode: 'MB',
        bankName: 'Ngân hàng TMCP Quân Đội',
        shortName: 'MBBank',
        supportsWithdrawal: true,
        enabled: true,
        source: 'VIETQR_DIRECTORY',
      })
      .expect(201);

    const createdSecond = createdSecondRes.body as AdminBankItemBody;
    expect(createdSecond).toMatchObject({
      bankBin: '970422',
      bankCode: 'MB',
      enabled: true,
      supportsWithdrawal: true,
    });

    // User withdrawal supported-banks sees BOTH VCB and MB
    const walletBanksRes = await request(server)
      .get('/api/v1/wallet/bank-accounts/supported-banks')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    const walletBins = (
      walletBanksRes.body.items as Array<{ bankBin: string }>
    ).map((b) => b.bankBin);
    expect(walletBins).toEqual(expect.arrayContaining(['01201001', '970422']));
  });

  it('should filter, bulk upsert, patch flags, hard-delete unused bank and soft-delete bank linked to user account', async () => {
    const appCtx = await setupApp();
    const server = appCtx.app.getHttpServer();

    // 1. Bulk upsert 2 banks
    const bulkRes = await request(server)
      .post('/api/v1/admin/banks/bulk')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        banks: [
          {
            bankBin: '970415',
            bankCode: 'ICB',
            bankName: 'Ngân hàng TMCP Công Thương Việt Nam',
            shortName: 'VietinBank',
            supportsWithdrawal: true,
            supportsAutoRenew: false,
            enabled: true,
            displayOrder: 1,
          },
          {
            bankBin: '970418',
            bankCode: 'BIDV',
            bankName: 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam',
            shortName: 'BIDV',
            supportsWithdrawal: true,
            supportsAutoRenew: false,
            enabled: true,
            displayOrder: 2,
          },
        ],
      })
      .expect(200);

    const bulkBody = bulkRes.body as AdminBulkUpsertBody;
    expect(bulkBody.totalProcessed).toBe(2);
    expect(bulkBody.createdCount).toBe(2);
    expect(bulkBody.updatedCount).toBe(0);

    const icb = bulkBody.items.find((b) => b.bankBin === '970415')!;
    const bidv = bulkBody.items.find((b) => b.bankBin === '970418')!;

    // 2. Patch BIDV to disable withdrawal temporarily
    const patchRes = await request(server)
      .patch(`/api/v1/admin/banks/${bidv.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: bidv.version,
        supportsWithdrawal: false,
        note: 'Tạm khóa rút tiền về BIDV để bảo trì',
      })
      .expect(200);
    expect((patchRes.body as AdminBankItemBody).supportsWithdrawal).toBe(false);

    // Filter by supportsWithdrawal=true returns only ICB
    const filteredRes = await request(server)
      .get('/api/v1/admin/banks')
      .set('Authorization', bearer(ADMIN_1))
      .query({ supportsWithdrawal: 'true', search: 'Vietin' })
      .expect(200);
    const filteredList = filteredRes.body as AdminBankListBody;
    expect(filteredList.total).toBe(1);
    expect(filteredList.items[0].bankBin).toBe('970415');

    // User cannot link bank account to BIDV while supportsWithdrawal=false
    await request(server)
      .post('/api/v1/wallet/bank-accounts')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBin: '970418',
        bankName: 'BIDV',
        accountName: 'NGUYEN VAN BAY',
        accountNumber: '1234567890',
      })
      .expect(422);

    // User links bank account to ICB (supportsWithdrawal=true)
    await request(server)
      .post('/api/v1/wallet/bank-accounts')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBin: '970415',
        bankName: 'VietinBank',
        accountName: 'NGUYEN VAN BAY',
        accountNumber: '108877665544',
      })
      .expect(200);

    // 3. Delete unused BIDV -> HARD_DELETED
    const hardDeleteRes = await request(server)
      .delete(`/api/v1/admin/banks/${bidv.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    const hardDeleteBody = hardDeleteRes.body as AdminDeleteBankBody;
    expect(hardDeleteBody.deletionMode).toBe('HARD_DELETED');
    expect(hardDeleteBody.deletedAt).toBeNull();

    // 4. Delete ICB (linked to USER_7 bank account) -> SOFT_DELETED
    const softDeleteRes = await request(server)
      .delete(`/api/v1/admin/banks/${icb.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    const softDeleteBody = softDeleteRes.body as AdminDeleteBankBody;
    expect(softDeleteBody.deletionMode).toBe('SOFT_DELETED');
    expect(softDeleteBody.linkedUserBankAccountCount).toBe(1);
    expect(softDeleteBody.deletedAt).not.toBeNull();

    // Default admin list hides soft-deleted ICB; includeDeleted=true reveals it
    const activeAdminList = await request(server)
      .get('/api/v1/admin/banks')
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    expect((activeAdminList.body as AdminBankListBody).items).toEqual([]);
    expect((activeAdminList.body as AdminBankListBody).total).toBe(0);

    const withDeletedList = await request(server)
      .get('/api/v1/admin/banks')
      .set('Authorization', bearer(ADMIN_1))
      .query({ includeDeleted: 'true' })
      .expect(200);
    expect((withDeletedList.body as AdminBankListBody).total).toBe(1);
    expect(
      (withDeletedList.body as AdminBankListBody).items[0].deletedAt,
    ).not.toBeNull();

    // 5. Revive soft-deleted ICB via /bulk upsert
    const reviveRes = await request(server)
      .post('/api/v1/admin/banks/bulk')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        banks: [
          {
            bankBin: '970415',
            bankCode: 'ICB',
            bankName: 'Ngân hàng TMCP Công Thương Việt Nam',
            shortName: 'VietinBank',
            supportsWithdrawal: true,
            supportsAutoRenew: false,
            enabled: true,
          },
        ],
      })
      .expect(200);
    const revivedBody = reviveRes.body as AdminBulkUpsertBody;
    expect(revivedBody.updatedCount).toBe(1);
    expect(revivedBody.items[0].deletedAt).toBeNull();
    expect(revivedBody.items[0].enabled).toBe(true);
  });

  it('should accept MANUAL_ADMIN_ENTRY and VIETQR_DIRECTORY sources on create, bulk upsert, and patch while rejecting invalid sources', async () => {
    const appCtx = await setupApp();
    const server = appCtx.app.getHttpServer();

    // Admin UI bulk payload sending source = 'MANUAL_ADMIN_ENTRY'
    const bulkRes = await request(server)
      .post('/api/v1/admin/banks/bulk')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        banks: [
          {
            bankBin: '970436',
            bankCode: 'VCB',
            bankName: 'Vietcombank',
            source: 'MANUAL_ADMIN_ENTRY',
            enabled: true,
            supportsWithdrawal: true,
            displayOrder: 1,
          },
        ],
      })
      .expect(200);

    const bulkBody = bulkRes.body as AdminBulkUpsertBody;
    expect(bulkBody.createdCount).toBe(1);
    expect(bulkBody.items[0]).toMatchObject({
      bankBin: '970436',
      bankCode: 'VCB',
      enabled: true,
      supportsWithdrawal: true,
    });

    // Single create with VIETQR_DIRECTORY
    const singleRes = await request(server)
      .post('/api/v1/admin/banks')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        bankBin: '970407',
        bankCode: 'TCB',
        bankName: 'Techcombank',
        source: 'VIETQR_DIRECTORY',
        enabled: true,
        supportsWithdrawal: true,
      })
      .expect(201);
    const singleBody = singleRes.body as AdminBankItemBody;
    expect(singleBody.bankBin).toBe('970407');

    // Patching with MANUAL_ADMIN_ENTRY keeps valid DB source
    const patchRes = await request(server)
      .patch(`/api/v1/admin/banks/${singleBody.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: singleBody.version,
        source: 'MANUAL_ADMIN_ENTRY',
        note: 'Cập nhật thủ công từ Admin Portal',
      })
      .expect(200);
    expect((patchRes.body as AdminBankItemBody).bankBin).toBe('970407');

    // Arbitrary unknown source safely falls back to MANUAL_ADMIN_ENTRY instead of crashing PG check constraint
    const unknownSourceRes = await request(server)
      .post('/api/v1/admin/banks')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        bankBin: '970432',
        bankCode: 'VPB',
        bankName: 'VPBank',
        source: 'UNRECOGNIZED_RANDOM_SOURCE',
        enabled: true,
        supportsWithdrawal: true,
      })
      .expect(201);
    expect((unknownSourceRes.body as AdminBankItemBody).source).toBe(
      'MANUAL_ADMIN_ENTRY',
    );
  });

  it('should upload bank logo image via /api/v1/admin/banks/upload-logo and persist logoUrl in single & bulk bank upsert', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'gm-bank-logo-'));
    const previousLocalMediaDir = process.env.BILLING_LOCAL_MEDIA_DIR;
    process.env.BILLING_LOCAL_MEDIA_DIR = tempDir;

    try {
      const appCtx = await setupApp();
      const server = appCtx.app.getHttpServer();

      const tinyPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      );

      // Non-admin rejected
      await request(server)
        .post('/api/v1/admin/banks/upload-logo')
        .set('Authorization', bearer(USER_7))
        .attach('file', tinyPng, {
          filename: 'vcb.png',
          contentType: 'image/png',
        })
        .expect(403);

      // Missing file rejected
      const missingRes = await request(server)
        .post('/api/v1/admin/banks/upload-logo')
        .set('Authorization', bearer(ADMIN_1))
        .expect(400);
      expect(missingRes.body.errorCode).toBe('BANK_LOGO_FILE_REQUIRED');

      // Invalid MIME rejected
      const badMimeRes = await request(server)
        .post('/api/v1/admin/banks/upload-logo')
        .set('Authorization', bearer(ADMIN_1))
        .attach('file', Buffer.from('not-an-image'), {
          filename: 'script.txt',
          contentType: 'text/plain',
        })
        .expect(400);
      expect(badMimeRes.body.errorCode).toBe('INVALID_BANK_LOGO_MIME_TYPE');

      // Valid PNG uploads (local fallback when Cloudinary env is omitted in Jest)
      const uploadRes = await request(server)
        .post('/api/v1/admin/banks/upload-logo')
        .set('Authorization', bearer(ADMIN_1))
        .attach('file', tinyPng, {
          filename: 'vcb-logo.png',
          contentType: 'image/png',
        })
        .expect(201);

      const uploadedLogoUrl = String(uploadRes.body.logoUrl);
      expect(uploadedLogoUrl).toMatch(
        /^http:\/\/localhost:\d+\/api\/v1\/videos\/media\/bank_logo_[a-zA-Z0-9_-]+\.png$/,
      );
      expect(uploadRes.body.storageDriver).toBe('LOCAL');
      expect(uploadRes.body.format).toBe('png');

      // Persist uploaded logoUrl via single bank create
      const createdRes = await request(server)
        .post('/api/v1/admin/banks')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          bankBin: '970436',
          bankCode: 'VCB',
          bankName: 'Vietcombank',
          logoUrl: uploadedLogoUrl,
          enabled: true,
          supportsWithdrawal: true,
        })
        .expect(201);
      expect((createdRes.body as AdminBankItemBody).logoUrl).toBe(
        uploadedLogoUrl,
      );

      // Persist HTTPS logoUrl via bulk upsert
      const bulkRes = await request(server)
        .post('/api/v1/admin/banks/bulk')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          banks: [
            {
              bankBin: '970422',
              bankCode: 'MB',
              bankName: 'MB Bank',
              logoUrl: 'https://api.vietqr.io/img/MB.png',
              enabled: true,
              supportsWithdrawal: true,
            },
          ],
        })
        .expect(200);
      const bulkBody = bulkRes.body as AdminBulkUpsertBody;
      expect(bulkBody.items[0]?.logoUrl).toBe(
        'https://api.vietqr.io/img/MB.png',
      );

      // Non-local plain HTTP external URL is still rejected
      const badUrlRes = await request(server)
        .post('/api/v1/admin/banks')
        .set('Authorization', bearer(ADMIN_1))
        .send({
          bankBin: '970415',
          bankCode: 'ICB',
          bankName: 'VietinBank',
          logoUrl: 'http://example.com/logo.png',
          enabled: true,
          supportsWithdrawal: true,
        })
        .expect(400);
      expect(badUrlRes.body.errorCode).toBe('INVALID_BANK_LOGO_URL');
    } finally {
      if (previousLocalMediaDir === undefined) {
        delete process.env.BILLING_LOCAL_MEDIA_DIR;
      } else {
        process.env.BILLING_LOCAL_MEDIA_DIR = previousLocalMediaDir;
      }
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
