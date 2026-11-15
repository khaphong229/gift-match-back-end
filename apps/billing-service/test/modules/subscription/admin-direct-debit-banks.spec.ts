import 'reflect-metadata';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { encryptMandateSecret } from '../../../src/common/utils/mandate-crypto.util';
import { TingeeDirectDebitAdapter } from '../../../src/modules/payments/adapters/tingee-direct-debit.adapter';
import {
  ADMIN_1,
  bearer,
  BillingTestApp,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  TEST_JWT_SECRET,
  USER_7,
  USER_SERVICE_HEADERS,
} from '../../billing-test-app';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { SubscriptionRepository } from '../../../src/modules/subscription/subscription.repository';

jest.setTimeout(120000);

const USER_8 = { id: 8, role: { id: 2 }, sessionId: 8 };

async function seedDueSubscriptionAndMandateWithHistoricalCharge(
  dataSource: DataSource,
  params: {
    userId: number;
    bankBin: string;
    bankCode: string;
    bankName: string;
    dueAt: Date;
  },
): Promise<{
  subscriptionId: number;
  mandateId: string;
  historicalPaymentId: string;
}> {
  const manager = dataSource.manager;
  const now = new Date('2026-11-01T08:00:00.000Z');
  const encryptedToken = encryptMandateSecret(
    `dd-token-user-${params.userId}`,
    TEST_JWT_SECRET,
  );
  const encryptedPhone = encryptMandateSecret('0912345678', TEST_JWT_SECRET);

  const insertedMandates: Array<{ id: string }> = await manager.query(
    `INSERT INTO direct_debit_mandate
       (id, user_id, provider, provider_request_id, subscription_id, encrypted_token_ref,
        encrypted_phone, masked_phone, bank_bin, bank_code, bank_name, masked_account,
        account_holder_name, return_url, authorization_url, status, activation_source,
        requires_account_confirmation_per_charge, charge_confirmation_state,
        requires_reconciliation, last_reconciliation_error, activated_at,
        revoked_at, revoke_reason, expires_at, audit_metadata, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6,
             $7, $8, $9, $10, $11, $12,
             $13, $14, $15, $16, $17,
             $18, $19, $20, $21, $22,
             $23, $24, $25, $26::jsonb, $27, $27)
     RETURNING id`,
    [
      `00000000-0000-4000-8800-${String(params.userId).padStart(12, '0')}`,
      params.userId,
      'TINGEE',
      `GMDDR-HIST-${params.userId}`,
      `tingee-sub-hist-${params.userId}`,
      encryptedToken,
      encryptedPhone,
      '091***5678',
      params.bankBin,
      params.bankCode,
      params.bankName,
      '****6789',
      'NGUYEN VAN A',
      'https://giftmatch.vn/billing/direct-debit/return',
      null,
      'ACTIVE',
      'SIGNED_REGISTER_WEBHOOK',
      true,
      'AWAITING_ACCOUNT_CONFIRMATION',
      false,
      null,
      now,
      null,
      null,
      null,
      JSON.stringify({ seededHistoricalMandate: true }),
      now,
    ],
  );
  const mandateId = insertedMandates[0].id;

  const insertedSubs: Array<{ id: number }> = await manager.query(
    `INSERT INTO user_subscription
       (user_id, plan_id, status, started_at, expires_at, auto_renew, next_billing_at, preferred_provider, renewal_metadata, created_at, updated_at)
     VALUES ($1, $2, 'ACTIVE', $3, $4, $7, $8, $5, $6::jsonb, $3, $3)
     RETURNING id`,
    [
      params.userId,
      2,
      now,
      params.dueAt,
      'TINGEE',
      JSON.stringify({
        consentedAmount: 49000,
        mandateId,
      }),
      true,
      params.dueAt,
    ],
  );
  const subscriptionId = Number(insertedSubs[0].id);

  const insertedPayments: Array<{ id: string }> = await manager.query(
    `INSERT INTO payment_transaction
       (user_id, subscription_id, plan_id, order_code, transaction_type, amount, amount_paid,
        provider, provider_tx_id, payment_data, plan_snapshot, status, paid_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'RENEWAL', $5, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $11, $11)
     RETURNING id`,
    [
      params.userId,
      subscriptionId,
      2,
      `GMHIST-${params.userId}-001`,
      49000,
      'TINGEE',
      `TINGEE-HIST-TX-${params.userId}`,
      JSON.stringify({
        paymentMethod: 'DIRECT_DEBIT',
        bankBin: params.bankBin,
        mandateId,
      }),
      JSON.stringify({
        code: 'PLUS_MONTHLY',
        tier: 'PLUS',
        price: 49000,
        billingCycleDays: 30,
        version: 1,
      }),
      'PAID',
      now,
    ],
  );

  return {
    subscriptionId,
    mandateId,
    historicalPaymentId: insertedPayments[0].id,
  };
}

describe('Admin Direct Debit Supported Banks Sync & Whitelist Governance (Prompt 34)', () => {
  let ctx: BillingTestApp;
  let subscriptionRepo: SubscriptionRepository;

  beforeEach(async () => {
    delete process.env.TINGEE_DIRECT_DEBIT_WHITELIST_BINS;
    const dataSource = createInMemoryWalletDataSource(
      [],
      [],
      [],
      DEFAULT_SIM_PLANS,
      [],
      [],
      [],
    );
    ctx = await createBillingTestApp({
      imports: [SubscriptionModule],
      dataSource,
      env: {
        BILLING_RETURN_URL_ALLOWED_HOSTS: 'giftmatch.vn',
      },
    });
    subscriptionRepo = ctx.app.get(SubscriptionRepository);
  });

  afterEach(async () => {
    delete process.env.TINGEE_DIRECT_DEBIT_WHITELIST_BINS;
    subscriptionRepo.clearSupportedBankFixtures();
    subscriptionRepo.clearMandateFixtures();
    await ctx.app.close();
  });

  it('should reject unsupported bank enable', async () => {
    // 1. Từ chối tạo mới và bật ngay một ngân hàng có providerSupported = false
    const createUnsupportedEnabled = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks')
      .set('authorization', bearer(ADMIN_1))
      .send({
        bankBin: '970415',
        bankCode: 'ICB',
        bankName: 'Ngân hàng TMCP Công Thương Việt Nam',
        shortName: 'VietinBank',
        logoUrl: 'https://cdn.tingee.vn/banks/icb.png',
        providerSupported: false,
        verifiedAt: '2026-11-10T08:00:00.000Z',
        source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
        enabled: true,
      });

    expect(createUnsupportedEnabled.status).toBe(422);
    expect(createUnsupportedEnabled.body.errorCode).toBe(
      'UNSUPPORTED_BANK_CANNOT_BE_ENABLED',
    );

    // 2. Từ chối thêm mới ngân hàng chưa có chứng nhận hỗ trợ Direct Debit kể cả khi enabled = false
    const createUnsupportedDisabled = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks')
      .set('authorization', bearer(ADMIN_1))
      .send({
        bankBin: '970415',
        bankCode: 'ICB',
        bankName: 'Ngân hàng TMCP Công Thương Việt Nam',
        providerSupported: false,
        verifiedAt: null,
        source: 'MANUAL_DRAFT',
        enabled: false,
      });

    expect(createUnsupportedDisabled.status).toBe(422);
    expect(createUnsupportedDisabled.body.errorCode).toBe(
      'DIRECT_DEBIT_SUPPORT_PROOF_REQUIRED',
    );

    // 3. Có sẵn dòng bản nháp/chưa chứng nhận trong DB -> Admin PATCH enabled=true phải bị chặn 422
    const draftRow = await subscriptionRepo.upsertSupportedBank(
      ctx.dataSource.manager,
      {
        bankBin: '01201099',
        bankCode: 'DRAFTB',
        bankName: 'Ngân hàng Bản nháp Chưa Chứng Nhận',
        providerSupported: false,
        verifiedAt: null,
        source: 'MANUAL_DRAFT',
        enabled: false,
        displayOrder: 50,
        version: 1,
      },
    );

    const patchEnableUnsupported = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/admin/direct-debit/banks/${draftRow.id}`)
      .set('authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        enabled: true,
      });

    expect(patchEnableUnsupported.status).toBe(422);
    expect(patchEnableUnsupported.body.errorCode).toBe(
      'UNSUPPORTED_BANK_CANNOT_BE_ENABLED',
    );

    // 4. Ở môi trường Production, nguồn TEST_ONLY tuyệt đối không được phép bật
    const prodDs = createInMemoryWalletDataSource(
      [],
      [],
      [],
      DEFAULT_SIM_PLANS,
      [],
      [],
      [],
    );
    const prodCtx = await createBillingTestApp({
      imports: [SubscriptionModule],
      dataSource: prodDs,
      env: {
        NODE_ENV: 'production',
        TINGEE_ENV: 'production',
      },
    });
    try {
      const prodRepo = prodCtx.app.get(SubscriptionRepository);
      const testOnlyRow = await prodRepo.upsertSupportedBank(prodDs.manager, {
        bankBin: '970422',
        bankCode: 'MB',
        bankName: 'MB Bank Test Fixture',
        providerSupported: true,
        verifiedAt: '2026-11-10T08:00:00.000Z',
        source: 'TEST_ONLY',
        enabled: false,
        version: 1,
      });

      const prodEnableRes = await request(prodCtx.app.getHttpServer())
        .patch(`/api/v1/admin/direct-debit/banks/${testOnlyRow.id}`)
        .set('authorization', bearer(ADMIN_1))
        .send({
          expectedVersion: 1,
          enabled: true,
        });

      expect(prodEnableRes.status).toBe(422);
      expect(prodEnableRes.body.errorCode).toBe(
        'UNSUPPORTED_BANK_CANNOT_BE_ENABLED',
      );
    } finally {
      await prodCtx.app.close();
    }
  });

  it('should version update', async () => {
    const createRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks')
      .set('authorization', bearer(ADMIN_1))
      .set('Idempotency-Key', 'admin-create-dd-bank-01201001')
      .send({
        bankBin: '01201001',
        bankCode: 'VCB',
        bankName: 'Ngân hàng TMCP Ngoại thương Việt Nam',
        shortName: 'Vietcombank',
        logoUrl: 'https://cdn.tingee.vn/banks/vcb.png',
        providerSupported: true,
        verifiedAt: '2026-11-10T08:00:00.000Z',
        verifiedBy: 'tingee-onboarding-team',
        source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
        enabled: false,
        displayOrder: 20,
        note: 'Khởi tạo từ phụ lục Direct Debit đợt 1',
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.bankBin).toBe('01201001');
    expect(typeof createRes.body.bankBin).toBe('string');
    expect(createRes.body.version).toBe(1);
    expect(createRes.body.enabled).toBe(false);
    expect(createRes.body.auditTrail).toHaveLength(1);
    expect(createRes.body.auditTrail[0].action).toBe('CREATE');

    const bankId: number = createRes.body.id;

    // Thiếu expectedVersion -> 400 EXPECTED_VERSION_REQUIRED
    const missingVersionRes = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/admin/direct-debit/banks/${bankId}`)
      .set('authorization', bearer(ADMIN_1))
      .send({
        displayOrder: 5,
      });
    expect(missingVersionRes.status).toBe(400);
    expect(missingVersionRes.body.errorCode).toBe('EXPECTED_VERSION_REQUIRED');

    // Cố tình sửa bankBin -> 400 BANK_BIN_IMMUTABLE
    const mutateBinRes = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/admin/direct-debit/banks/${bankId}`)
      .set('authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        bankBin: '970436',
      });
    expect(mutateBinRes.status).toBe(400);
    expect(mutateBinRes.body.errorCode).toBe('BANK_BIN_IMMUTABLE');

    // Cập nhật hợp lệ từ version 1 -> version 2
    const updateRes = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/admin/direct-debit/banks/${bankId}`)
      .set('authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        enabled: true,
        displayOrder: 1,
        note: 'Đã nghiệm thu UAT Direct Debit, cho phép liên kết mới',
      });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.version).toBe(2);
    expect(updateRes.body.enabled).toBe(true);
    expect(updateRes.body.displayOrder).toBe(1);
    expect(updateRes.body.note).toBe(
      'Đã nghiệm thu UAT Direct Debit, cho phép liên kết mới',
    );
    expect(updateRes.body.auditTrail).toHaveLength(2);
    expect(updateRes.body.auditTrail[1]).toMatchObject({
      action: 'UPDATE',
      fromVersion: 1,
      toVersion: 2,
      actorAdminId: 1,
    });

    // Gửi lại expectedVersion=1 (stale) -> 409 SUPPORTED_BANK_VERSION_CONFLICT
    const staleRes = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/admin/direct-debit/banks/${bankId}`)
      .set('authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: 1,
        displayOrder: 9,
      });
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.errorCode).toBe('SUPPORTED_BANK_VERSION_CONFLICT');

    // Hai yêu cầu cập nhật đồng thời cùng expectedVersion=2 -> đúng 1 thành công (v3), 1 xung đột (409)
    const [concurrentA, concurrentB] = await Promise.all([
      request(ctx.app.getHttpServer())
        .patch(`/api/v1/admin/direct-debit/banks/${bankId}`)
        .set('authorization', bearer(ADMIN_1))
        .send({
          expectedVersion: 2,
          displayOrder: 2,
          note: 'Admin A cập nhật thứ tự',
        }),
      request(ctx.app.getHttpServer())
        .patch(`/api/v1/admin/direct-debit/banks/${bankId}`)
        .set('authorization', bearer(ADMIN_1))
        .send({
          expectedVersion: 2,
          displayOrder: 3,
          note: 'Admin B cập nhật thứ tự',
        }),
    ]);

    const statuses = [concurrentA.status, concurrentB.status].sort();
    expect(statuses).toEqual([200, 409]);

    const winner = concurrentA.status === 200 ? concurrentA : concurrentB;
    const loser = concurrentA.status === 409 ? concurrentA : concurrentB;
    expect(winner.body.version).toBe(3);
    expect(loser.body.errorCode).toBe('SUPPORTED_BANK_VERSION_CONFLICT');
  });

  it('should not equate Banking/VA list', async () => {
    // 1. POST thêm mới từ nguồn GET /v1/get-banks Banking/VA -> 422
    const postVaSource = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks')
      .set('authorization', bearer(ADMIN_1))
      .send({
        bankBin: '970407',
        bankCode: 'TCB',
        bankName: 'Techcombank',
        providerSupported: true,
        verifiedAt: '2026-11-10T08:00:00.000Z',
        source: 'TINGEE_GET_BANKS_VA_UNVERIFIED',
        enabled: false,
      });
    expect(postVaSource.status).toBe(422);
    expect(postVaSource.body.errorCode).toBe(
      'BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT',
    );

    const postGetBanksEndpoint = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks')
      .set('authorization', bearer(ADMIN_1))
      .send({
        bankBin: '970407',
        bankCode: 'TCB',
        bankName: 'Techcombank',
        providerSupported: true,
        verifiedAt: '2026-11-10T08:00:00.000Z',
        source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
        sourceEndpoint: 'https://uat-open-api.tingee.vn/v1/get-banks',
        enabled: false,
      });
    expect(postGetBanksEndpoint.status).toBe(422);
    expect(postGetBanksEndpoint.body.errorCode).toBe(
      'BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT',
    );

    // 2. Sync truyền sourceEndpoint=/v1/get-banks hoặc channel=BANKING_VA hoặc item source=VIETQR_GENERAL -> 422
    const syncGetBanksEndpoint = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks/sync')
      .set('authorization', bearer(ADMIN_1))
      .send({
        mode: 'CERTIFIED_WHITELIST_IMPORT',
        source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
        sourceEndpoint: '/v1/get-banks',
        verifiedAt: '2026-11-10T08:00:00.000Z',
        banks: [
          {
            bankBin: '970407',
            bankCode: 'TCB',
            bankName: 'Techcombank',
          },
        ],
      });
    expect(syncGetBanksEndpoint.status).toBe(422);
    expect(syncGetBanksEndpoint.body.errorCode).toBe(
      'BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT',
    );

    const syncVaItem = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks/sync')
      .set('authorization', bearer(ADMIN_1))
      .send({
        mode: 'CERTIFIED_WHITELIST_IMPORT',
        source: 'MERCHANT_WHITELIST_CERTIFIED',
        verifiedAt: '2026-11-10T08:00:00.000Z',
        banks: [
          {
            bankBin: '01201001',
            bankCode: 'VCB',
            bankName: 'Vietcombank',
            source: 'VIETQR_GENERAL',
          },
        ],
      });
    expect(syncVaItem.status).toBe(422);
    expect(syncVaItem.body.errorCode).toBe(
      'BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT',
    );

    // 3. TINGEE_PROVIDER_SYNC mặc định fail-closed 503 (không được phép tự gọi /v1/get-banks)
    const syncProviderDefault = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks/sync')
      .set('authorization', bearer(ADMIN_1))
      .send({
        mode: 'TINGEE_PROVIDER_SYNC',
      });
    expect(syncProviderDefault.status).toBe(503);
    expect(syncProviderDefault.body.errorCode).toBe(
      'TINGEE_DIRECT_DEBIT_SYNC_SOURCE_UNAVAILABLE',
    );

    // 4. Ngay cả khi adapter trả về dữ liệu có dính /v1/get-banks, tầng service vẫn chặn fail-closed 422
    const ddAdapter = ctx.app.get(TingeeDirectDebitAdapter);
    const spy = jest
      .spyOn(ddAdapter, 'fetchCertifiedDirectDebitBanks')
      .mockResolvedValueOnce([
        {
          bankBin: '970407',
          bankCode: 'TCB',
          bankName: 'Techcombank',
          providerSupported: true,
          verifiedAt: '2026-11-10T08:00:00.000Z',
          source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
          sourceEndpoint: '/v1/get-banks',
        },
      ]);
    try {
      const syncContaminatedFeed = await request(ctx.app.getHttpServer())
        .post('/api/v1/admin/direct-debit/banks/sync')
        .set('authorization', bearer(ADMIN_1))
        .send({
          mode: 'TINGEE_PROVIDER_SYNC',
        });
      expect(syncContaminatedFeed.status).toBe(422);
      expect(syncContaminatedFeed.body.errorCode).toBe(
        'BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT',
      );
    } finally {
      spy.mockRestore();
    }
  });

  it('should preserve leading zeros in bankBin string and forbid auto-enabling all banks during sync', async () => {
    // Từ chối kiểu số nguyên làm mất chữ số 0 đầu
    const numericBinRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks')
      .set('authorization', bearer(ADMIN_1))
      .send({
        bankBin: 1201001,
        bankCode: 'VCB',
        bankName: 'Vietcombank',
        providerSupported: true,
        verifiedAt: '2026-11-10T08:00:00.000Z',
        source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
      });
    expect(numericBinRes.status).toBe(400);
    expect(numericBinRes.body.errorCode).toBe('INVALID_BANK_BIN');

    // Từ chối autoEnableAll=true trong sync
    const autoEnableAllRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks/sync')
      .set('authorization', bearer(ADMIN_1))
      .send({
        mode: 'CERTIFIED_WHITELIST_IMPORT',
        source: 'MERCHANT_WHITELIST_CERTIFIED',
        verifiedAt: '2026-11-10T08:00:00.000Z',
        autoEnableAll: true,
        banks: [
          {
            bankBin: '01201001',
            bankCode: 'VCB',
            bankName: 'Vietcombank',
          },
        ],
      });
    expect(autoEnableAllRes.status).toBe(400);
    expect(autoEnableAllRes.body.errorCode).toBe(
      'SYNC_AUTO_ENABLE_ALL_FORBIDDEN',
    );

    // Từ chối enabled=true trên từng dòng của payload sync
    const itemAutoEnableRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks/sync')
      .set('authorization', bearer(ADMIN_1))
      .send({
        mode: 'CERTIFIED_WHITELIST_IMPORT',
        source: 'MERCHANT_WHITELIST_CERTIFIED',
        verifiedAt: '2026-11-10T08:00:00.000Z',
        banks: [
          {
            bankBin: '01201001',
            bankCode: 'VCB',
            bankName: 'Vietcombank',
            enabled: true,
          },
        ],
      });
    expect(itemAutoEnableRes.status).toBe(400);
    expect(itemAutoEnableRes.body.errorCode).toBe('SYNC_AUTO_ENABLE_FORBIDDEN');

    // Đồng bộ hợp lệ 2 ngân hàng có chữ số 0 ở đầu: luôn khởi tạo enabled = false
    const syncPayload = {
      mode: 'CERTIFIED_WHITELIST_IMPORT',
      source: 'MERCHANT_WHITELIST_CERTIFIED',
      verifiedAt: '2026-11-10T08:00:00.000Z',
      verifiedBy: 'tingee-appendix-2026-11',
      certificationReference: 'TINGEE-DD-WHITELIST-01',
      note: 'Đồng bộ whitelist có kiểm chứng đợt 1',
      banks: [
        {
          bankBin: '01201001',
          bankCode: 'VCB',
          bankName: 'Ngân hàng TMCP Ngoại thương Việt Nam',
          shortName: 'Vietcombank',
          logoUrl: 'https://cdn.tingee.vn/banks/vcb.png',
          displayOrder: 1,
        },
        {
          bankBin: '00970436',
          bankCode: 'BIDV',
          bankName: 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam',
          shortName: 'BIDV',
          logoUrl: 'https://cdn.tingee.vn/banks/bidv.png',
          displayOrder: 2,
        },
      ],
    };

    const syncRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks/sync')
      .set('authorization', bearer(ADMIN_1))
      .set('Idempotency-Key', 'sync-whitelist-2026-11-01')
      .send(syncPayload);

    expect(syncRes.status).toBe(200);
    expect(syncRes.body.importedCount).toBe(2);
    expect(syncRes.body.autoEnabledAny).toBe(false);
    expect(syncRes.body.idempotentReplay).toBe(false);
    expect(
      syncRes.body.items.map((i: { bankBin: string }) => i.bankBin),
    ).toEqual(['01201001', '00970436']);
    expect(
      syncRes.body.items.every(
        (i: { enabled: boolean }) => i.enabled === false,
      ),
    ).toBe(true);

    // Gọi lại cùng Idempotency-Key -> replay an toàn không tăng version
    const replayRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks/sync')
      .set('authorization', bearer(ADMIN_1))
      .set('Idempotency-Key', 'sync-whitelist-2026-11-01')
      .send(syncPayload);
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotentReplay).toBe(true);

    // API public vẫn trả rỗng vì chưa có ngân hàng nào được Admin bật thủ công
    const publicBeforeEnable = await request(ctx.app.getHttpServer()).get(
      '/api/v1/subscriptions/direct-debit/banks',
    );
    expect(publicBeforeEnable.status).toBe(200);
    expect(publicBeforeEnable.body.banks).toEqual([]);
  });

  it('should enforce ADMIN RBAC and return full governance fields on GET /api/v1/admin/direct-debit/banks', async () => {
    const unauthRes = await request(ctx.app.getHttpServer()).get(
      '/api/v1/admin/direct-debit/banks',
    );
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.body.errorCode).toBe('MISSING_JWT');

    const userForbiddenRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/direct-debit/banks')
      .set('authorization', bearer(USER_7));
    expect(userForbiddenRes.status).toBe(403);
    expect(userForbiddenRes.body.errorCode).toBe('FORBIDDEN_ROLE');

    const spoofedHeaderRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/direct-debit/banks')
      .set('authorization', bearer(ADMIN_1))
      .set('x-user-id', '999');
    expect(spoofedHeaderRes.status).toBe(403);
    expect(spoofedHeaderRes.body.errorCode).toBe('SPOOFED_IDENTITY_HEADER');

    await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/direct-debit/banks')
      .set('authorization', bearer(ADMIN_1))
      .send({
        bankBin: '01201001',
        bankCode: 'VCB',
        bankName: 'Vietcombank',
        providerSupported: true,
        verifiedAt: '2026-11-10T08:00:00.000Z',
        source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
        enabled: true,
        displayOrder: 3,
        note: 'Ngân hàng ưu tiên số 1',
      });

    const listRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/direct-debit/banks')
      .set('authorization', bearer(ADMIN_1));

    expect(listRes.status).toBe(200);
    expect(listRes.body.total).toBe(1);
    expect(listRes.body.enabledCount).toBe(1);
    expect(listRes.body.items[0]).toMatchObject({
      bankBin: '01201001',
      bankCode: 'VCB',
      providerSupported: true,
      verifiedAt: '2026-11-10T08:00:00.000Z',
      source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
      enabled: true,
      displayOrder: 3,
      note: 'Ngân hàng ưu tiên số 1',
      existingMandatePolicy: 'PAUSE_RENEWAL_NOTIFY_USER',
      eligibleForNewLink: true,
      version: 1,
    });
  });

  it('should block new mandate links when bank is disabled while preserving historical mandates/charges and applying explicit existingMandatePolicy', async () => {
    const svc1Spy = jest.spyOn(ctx.http, 'request').mockImplementation((opts) =>
      Promise.resolve({
        data: { updated: true },
        telemetry: {
          serviceName: opts.serviceName,
          attempts: 1,
          durationMs: 5,
          circuitState: 'CLOSED',
        },
      }),
    );

    try {
      // 1. Admin tạo và bật ngân hàng Direct Debit '01201001'
      const createdBankRes = await request(ctx.app.getHttpServer())
        .post('/api/v1/admin/direct-debit/banks')
        .set('authorization', bearer(ADMIN_1))
        .send({
          bankBin: '01201001',
          bankCode: 'VCB',
          bankName: 'Ngân hàng TMCP Ngoại thương Việt Nam',
          shortName: 'Vietcombank',
          logoUrl: 'https://cdn.tingee.vn/banks/vcb.png',
          providerSupported: true,
          verifiedAt: '2026-11-01T08:00:00.000Z',
          source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
          enabled: true,
          displayOrder: 1,
        });
      expect(createdBankRes.status).toBe(201);
      const bankId: number = createdBankRes.body.id;

      // 2. Seed thuê bao đến hạn + mandate ACTIVE + giao dịch lịch sử PAID của USER_7 trên BIN '01201001'
      const dueAt = new Date('2026-11-10T08:00:00.000Z');
      const seeded = await seedDueSubscriptionAndMandateWithHistoricalCharge(
        ctx.dataSource,
        {
          userId: USER_7.id,
          bankBin: '01201001',
          bankCode: 'VCB',
          bankName: 'Vietcombank',
          dueAt,
        },
      );

      // 3. Admin tắt ngân hàng với chính sách mặc định PAUSE_RENEWAL_NOTIFY_USER
      const disableRes = await request(ctx.app.getHttpServer())
        .patch(`/api/v1/admin/direct-debit/banks/${bankId}`)
        .set('authorization', bearer(ADMIN_1))
        .send({
          expectedVersion: 1,
          enabled: false,
          existingMandatePolicy: 'PAUSE_RENEWAL_NOTIFY_USER',
          note: 'Tạm ngưng liên kết mới để đối tác bảo trì cổng Direct Debit',
        });

      expect(disableRes.status).toBe(200);
      expect(disableRes.body.enabled).toBe(false);
      expect(disableRes.body.version).toBe(2);
      expect(disableRes.body.activeMandateCount).toBe(1);
      expect(disableRes.body.notificationQueuedCount).toBe(1);
      expect(disableRes.body.existingMandatePolicy).toBe(
        'PAUSE_RENEWAL_NOTIFY_USER',
      );

      // 4. Liên kết mới cho USER_8 phải bị chặn ngay lập tức + biến mất khỏi danh sách public
      const publicAfterDisable = await request(ctx.app.getHttpServer()).get(
        '/api/v1/subscriptions/direct-debit/banks',
      );
      expect(publicAfterDisable.status).toBe(200);
      expect(publicAfterDisable.body.banks).toEqual([]);

      const newLinkBlockedRes = await request(ctx.app.getHttpServer())
        .post('/api/v1/subscriptions/direct-debit/authorize')
        .set('authorization', bearer(USER_8))
        .send({
          bankBin: '01201001',
          phone: '0987654321',
          returnUrl: 'https://giftmatch.vn/billing/direct-debit/return',
        });
      expect(newLinkBlockedRes.status).toBe(400);
      expect(newLinkBlockedRes.body.errorCode).toBe(
        'UNSUPPORTED_DIRECT_DEBIT_BANK',
      );
      expect(newLinkBlockedRes.body.reasonCode).toBe('ADMIN_DISABLED');

      // 5. Mandate ACTIVE cũ và giao dịch PAID lịch sử KHÔNG bị xoá, KHÔNG bị tự động revoke
      const preservedMandate =
        await subscriptionRepo.findDirectDebitMandateById(
          ctx.dataSource.manager,
          seeded.mandateId,
        );
      expect(preservedMandate).not.toBeNull();
      expect(preservedMandate?.status).toBe('ACTIVE');
      expect(preservedMandate?.revoked_at).toBeNull();

      const userPayments =
        await subscriptionRepo.findAllUserPaymentTransactions(
          ctx.dataSource.manager,
          USER_7.id,
        );
      expect(
        userPayments.some(
          (pt) => pt.id === seeded.historicalPaymentId && pt.status === 'PAID',
        ),
      ).toBe(true);

      // Outbox phải có sự kiện thông báo chính thức cho user có mandate đang ACTIVE
      const outboxEvents = await subscriptionRepo.findOutboxEvents(
        ctx.dataSource.manager,
      );
      expect(
        outboxEvents.some(
          (ev) =>
            ev.event_type === 'DIRECT_DEBIT_BANK_DISABLED_USER_NOTICE' &&
            ev.aggregate_id === seeded.mandateId,
        ),
      ).toBe(true);

      // 6. Auto-renew bị tạm dừng theo chính sách PAUSE_RENEWAL_NOTIFY_USER (nhưng không xoá/revoke mandate)
      const pausedRenewRes = await request(ctx.app.getHttpServer())
        .post('/api/v1/internal/subscriptions/renew')
        .set(USER_SERVICE_HEADERS)
        .send({
          subscriptionId: seeded.subscriptionId,
          nowIso: '2026-11-10T10:00:00.000Z',
        });
      expect(pausedRenewRes.status).toBe(200);
      expect(pausedRenewRes.body.skippedCount).toBe(1);
      expect(pausedRenewRes.body.items[0].outcome).toBe(
        'SKIPPED_MANDATE_NOT_ACTIVE',
      );
      expect(pausedRenewRes.body.items[0].reasonCode).toBe(
        'MANDATE_BANK_DISABLED_OR_UNCERTIFIED',
      );

      // 7. Admin chuyển chính sách sang ALLOW_EXISTING_ACTIVE_MANDATES (grandfathering):
      //    vẫn chặn liên kết mới nhưng cho phép mandate ACTIVE cũ tiếp tục gia hạn tự động
      const grandfatherRes = await request(ctx.app.getHttpServer())
        .patch(`/api/v1/admin/direct-debit/banks/${bankId}`)
        .set('authorization', bearer(ADMIN_1))
        .send({
          expectedVersion: 2,
          existingMandatePolicy: 'ALLOW_EXISTING_ACTIVE_MANDATES',
          note: 'Chỉ ngưng liên kết mới; giữ nguyên thu hộ định kỳ cho các mandate đã liên kết',
        });
      expect(grandfatherRes.status).toBe(200);
      expect(grandfatherRes.body.version).toBe(3);
      expect(grandfatherRes.body.enabled).toBe(false);
      expect(grandfatherRes.body.existingMandatePolicy).toBe(
        'ALLOW_EXISTING_ACTIVE_MANDATES',
      );

      const stillBlockedNewLink = await request(ctx.app.getHttpServer())
        .post('/api/v1/subscriptions/direct-debit/authorize')
        .set('authorization', bearer(USER_8))
        .send({
          bankBin: '01201001',
          phone: '0987654321',
          returnUrl: 'https://giftmatch.vn/billing/direct-debit/return',
        });
      expect(stillBlockedNewLink.status).toBe(400);
      expect(stillBlockedNewLink.body.reasonCode).toBe('ADMIN_DISABLED');

      const allowedRenewRes = await request(ctx.app.getHttpServer())
        .post('/api/v1/internal/subscriptions/renew')
        .set(USER_SERVICE_HEADERS)
        .send({
          subscriptionId: seeded.subscriptionId,
          nowIso: '2026-11-10T10:05:00.000Z',
        });
      expect(allowedRenewRes.status).toBe(200);
      expect(allowedRenewRes.body.renewedCount).toBe(1);
      expect(allowedRenewRes.body.items[0].outcome).toBe('RENEWED_SUCCESS');
    } finally {
      svc1Spy.mockRestore();
    }
  });
});
