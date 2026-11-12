import { BadRequestException } from '@nestjs/common';
import request from 'supertest';
import {
  bearer,
  BillingTestApp,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  USER_7,
} from '../../billing-test-app';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { SubscriptionRepository } from '../../../src/modules/subscription/subscription.repository';
import { SubscriptionService } from '../../../src/modules/subscription/subscription.service';

describe('Direct Debit Certified Supported Banks — GET /api/v1/subscriptions/direct-debit/banks (Prompt 15)', () => {
  let ctx: BillingTestApp;
  let subscriptionRepo: SubscriptionRepository;
  let subscriptionService: SubscriptionService;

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
    });
    subscriptionRepo = ctx.app.get(SubscriptionRepository);
    subscriptionService = ctx.app.get(SubscriptionService);
  });

  afterEach(async () => {
    delete process.env.TINGEE_DIRECT_DEBIT_WHITELIST_BINS;
    subscriptionRepo.clearSupportedBankFixtures();
    subscriptionRepo.clearMandateFixtures();
    await ctx.app.close();
  });

  it('should exclude unsupported/disabled banks', async () => {
    const em = ctx.dataSource.manager;

    // 1. Ngân hàng đủ điều kiện: được Tingee chứng nhận Direct Debit + admin bật
    await subscriptionRepo.upsertSupportedBank(em, {
      bankBin: '970436',
      bankCode: 'VCB',
      bankName: 'Ngân hàng TMCP Ngoại thương Việt Nam',
      shortName: 'Vietcombank',
      logoUrl: 'https://cdn.tingee.vn/banks/vcb.png',
      provider: 'TINGEE',
      providerSupported: true,
      verifiedAt: '2026-11-01T08:00:00.000Z',
      source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
      enabled: true,
      displayOrder: 2,
      version: 1,
      verifiedBy: 'tingee-cert-team',
      updatedBy: 'admin-billing',
    });

    // 2. Ngân hàng chưa được provider hỗ trợ Direct Debit (providerSupported = false) -> phải bị loại
    await subscriptionRepo.upsertSupportedBank(em, {
      bankBin: '970415',
      bankCode: 'ICB',
      bankName: 'Ngân hàng TMCP Công Thương Việt Nam',
      shortName: 'VietinBank',
      logoUrl: 'https://cdn.tingee.vn/banks/icb.png',
      provider: 'TINGEE',
      providerSupported: false,
      verifiedAt: null,
      source: 'MANUAL_DRAFT',
      enabled: true,
      displayOrder: 1,
    });

    // 3. Ngân hàng được provider hỗ trợ nhưng admin tắt (enabled = false) -> phải bị loại
    await subscriptionRepo.upsertSupportedBank(em, {
      bankBin: '970418',
      bankCode: 'BIDV',
      bankName: 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam',
      shortName: 'BIDV',
      logoUrl: 'https://cdn.tingee.vn/banks/bidv.png',
      provider: 'TINGEE',
      providerSupported: true,
      verifiedAt: '2026-11-01T08:00:00.000Z',
      source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
      enabled: false,
      displayOrder: 3,
    });

    // 4. Ngân hàng lấy từ GET /v1/get-banks (VA/Banking chung, không phải chứng nhận Direct Debit) -> CẤM suy diễn, phải bị loại
    await subscriptionRepo.upsertSupportedBank(em, {
      bankBin: '970422',
      bankCode: 'MB',
      bankName: 'Ngân hàng TMCP Quân Đội',
      shortName: 'MBBank',
      logoUrl: 'https://cdn.tingee.vn/banks/mb.png',
      provider: 'TINGEE',
      providerSupported: true,
      verifiedAt: '2026-11-01T08:00:00.000Z',
      source: 'TINGEE_GET_BANKS_VA_UNVERIFIED',
      enabled: true,
      displayOrder: 4,
    });

    // 5. Ngân hàng thiếu verifiedAt -> phải bị loại
    await subscriptionRepo.upsertSupportedBank(em, {
      bankBin: '970407',
      bankCode: 'TCB',
      bankName: 'Ngân hàng TMCP Kỹ thương Việt Nam',
      shortName: 'Techcombank',
      logoUrl: 'https://cdn.tingee.vn/banks/tcb.png',
      provider: 'TINGEE',
      providerSupported: true,
      verifiedAt: null,
      source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
      enabled: true,
      displayOrder: 5,
    });

    // 6. Ngân hàng có logoUrl không phải HTTPS hợp lệ -> phải bị loại
    await subscriptionRepo.upsertSupportedBank(em, {
      bankBin: '970432',
      bankCode: 'VPB',
      bankName: 'Ngân hàng TMCP Việt Nam Thịnh Vượng',
      shortName: 'VPBank',
      logoUrl: 'http://insecure.tingee.vn/vpb.png',
      provider: 'TINGEE',
      providerSupported: true,
      verifiedAt: '2026-11-01T08:00:00.000Z',
      source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
      enabled: true,
      displayOrder: 6,
    });

    const res = await request(ctx.app.getHttpServer())
      .get('/api/v1/subscriptions/direct-debit/banks')
      .expect(200);

    expect(res.body.total).toBe(1);
    expect(res.body.whitelistReady).toBe(true);
    expect(res.body.providerBlocker).toBeNull();
    expect(res.body.banks).toHaveLength(1);
    expect(res.body.banks[0]).toMatchObject({
      bankBin: '970436',
      bankCode: 'VCB',
      shortName: 'Vietcombank',
      provider: 'TINGEE',
      providerSupported: true,
      source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
      enabled: true,
      displayOrder: 2,
      version: 1,
      isTestFixture: false,
      audit: {
        verifiedBy: 'tingee-cert-team',
        updatedBy: 'admin-billing',
      },
    });
  });

  it('should preserve leading zero BIN', async () => {
    const em = ctx.dataSource.manager;

    await subscriptionRepo.upsertSupportedBank(em, {
      bankBin: '01201001',
      bankCode: 'TEST_ZERO_1',
      bankName: 'Ngân hàng Kiểm thử Giữ số 0 đầu 1',
      shortName: 'ZeroBank1',
      logoUrl: 'https://cdn.tingee.vn/banks/zero1.png',
      provider: 'TINGEE',
      providerSupported: true,
      verifiedAt: '2026-11-02T10:00:00.000Z',
      source: 'TEST_ONLY',
      enabled: true,
      displayOrder: 1,
    });

    await subscriptionRepo.upsertSupportedBank(em, {
      bankBin: '00970422',
      bankCode: 'TEST_ZERO_2',
      bankName: 'Ngân hàng Kiểm thử Giữ số 0 đầu 2',
      shortName: 'ZeroBank2',
      logoUrl: null,
      provider: 'TINGEE',
      providerSupported: true,
      verifiedAt: '2026-11-02T10:00:00.000Z',
      source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
      enabled: true,
      displayOrder: 2,
    });

    const res = await request(ctx.app.getHttpServer())
      .get('/api/v1/subscriptions/direct-debit/banks')
      .expect(200);

    expect(res.body.banks).toHaveLength(2);
    expect(typeof res.body.banks[0].bankBin).toBe('string');
    expect(res.body.banks[0].bankBin).toBe('01201001');
    expect(res.body.banks[0].bankBin.startsWith('0')).toBe(true);
    expect(res.body.banks[0].isTestFixture).toBe(true);

    expect(typeof res.body.banks[1].bankBin).toBe('string');
    expect(res.body.banks[1].bankBin).toBe('00970422');
    expect(res.body.banks[1].bankBin.startsWith('00')).toBe(true);

    // Kiểm tra tra cứu trực tiếp theo chuỗi có số 0 ở đầu
    const verified =
      await subscriptionService.assertSupportedDirectDebitBank('01201001');
    expect(verified.bankBin).toBe('01201001');

    // Nếu truyền số nguyên hoặc chuỗi bị cắt mất số 0 đầu ('1201001') -> bắt buộc fail-closed
    await expect(
      subscriptionService.assertSupportedDirectDebitBank(1201001),
    ).rejects.toThrow(BadRequestException);
    await expect(
      subscriptionService.assertSupportedDirectDebitBank('1201001'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        errorCode: 'UNSUPPORTED_DIRECT_DEBIT_BANK',
      }),
    });
  });

  it('should fail closed unknown bank', async () => {
    // 1. Khi chưa có bất kỳ ngân hàng Direct Debit nào được chứng nhận -> trả mảng rỗng + providerBlocker rõ ràng, không bịa dữ liệu Production
    const emptyRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/subscriptions/direct-debit/banks')
      .expect(200);

    expect(emptyRes.body).toEqual({
      banks: [],
      total: 0,
      provider: 'TINGEE',
      environment: 'uat',
      whitelistReady: false,
      providerBlocker: expect.stringContaining(
        'BLOCKED_MISSING_TINGEE_DIRECT_DEBIT_WHITELIST',
      ),
    });

    // 2. Tra cứu một bankBin chưa đăng ký -> fail-closed 400 UNSUPPORTED_DIRECT_DEBIT_BANK
    await expect(
      subscriptionService.assertSupportedDirectDebitBank('970499'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        errorCode: 'UNSUPPORTED_DIRECT_DEBIT_BANK',
        reasonCode: 'UNKNOWN_BANK_BIN',
        bankBin: '970499',
      }),
    });

    // 3. Ngân hàng chỉ có trong /v1/get-banks (VA) hoặc bị admin disable -> fail-closed 400 UNSUPPORTED_DIRECT_DEBIT_BANK
    const em = ctx.dataSource.manager;
    await subscriptionRepo.upsertSupportedBank(em, {
      bankBin: '970422',
      bankCode: 'MB',
      bankName: 'Ngân hàng TMCP Quân Đội',
      providerSupported: true,
      verifiedAt: '2026-11-01T08:00:00.000Z',
      source: 'TINGEE_GET_BANKS_VA_UNVERIFIED',
      enabled: true,
    });

    await expect(
      subscriptionService.assertSupportedDirectDebitBank('970422'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        errorCode: 'UNSUPPORTED_DIRECT_DEBIT_BANK',
        reasonCode: 'VA_SOURCE_INFERENCE_FORBIDDEN',
        bankBin: '970422',
      }),
    });

    // 4. Checkout DIRECT_DEBIT với mandate gắn bankBin không được hỗ trợ -> fail-closed 400 UNSUPPORTED_DIRECT_DEBIT_BANK
    subscriptionRepo.registerMandateFixture({
      mandateId: 'MANDATE-UNKNOWN-BANK-01',
      userId: USER_7.id,
      provider: 'TINGEE',
      status: 'ACTIVE',
      authorizedAt: '2026-11-01T00:00:00.000Z',
      bankBin: '970499',
      bankCode: 'UNKNOWN',
    });

    const checkoutRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', bearer(USER_7))
      .send({
        planCode: 'PLUS_MONTHLY',
        paymentMethod: 'DIRECT_DEBIT',
        provider: 'TINGEE',
        mandateId: 'MANDATE-UNKNOWN-BANK-01',
      })
      .expect(400);

    expect(checkoutRes.body).toMatchObject({
      errorCode: 'UNSUPPORTED_DIRECT_DEBIT_BANK',
      reasonCode: 'UNKNOWN_BANK_BIN',
      bankBin: '970499',
    });
  });
});
