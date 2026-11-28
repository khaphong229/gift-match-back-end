import request from 'supertest';
import {
  ADMIN_1,
  BillingTestApp,
  USER_7,
  bearer,
  createBillingTestApp,
} from '../../billing-test-app';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';

interface ErrorEnvelope {
  errorCode: string;
  message: string;
  lockedFields?: string[];
  duplicateMaskedCodes?: string[];
}

interface AdminVoucherAuditEntry {
  action: string;
  actorAdminId: number | null;
  actorType: string;
  changedFields: string[];
  before: Record<string, unknown> | null;
  after: Record<string, unknown>;
  reason: string | null;
  at: string;
}

interface AdminVoucherItemResponse {
  id: string;
  voucherId: string;
  codePrefix: string;
  title: string;
  description: string | null;
  sourceType: 'INTERNAL' | 'THIRD_PARTY';
  partnerName: string | null;
  partnerLicenseRef: string | null;
  costCoin: number;
  quantity: number;
  totalQuantity: number;
  availableQuantity: number;
  issuedCount: number;
  redeemedCount: number;
  maxPerUser: number;
  validFrom: string;
  validUntil: string;
  benefit: Record<string, unknown>;
  conditions: Record<string, unknown>;
  status: string;
  committedTermsLocked: boolean;
  version: number;
  auditTrail: AdminVoucherAuditEntry[];
  idempotentReplay: boolean;
}

interface AdminVoucherListResponse {
  items: AdminVoucherItemResponse[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
}

interface AdminVoucherCodeImportResponse {
  voucherId: string;
  importedCount: number;
  availableQuantity: number;
  totalQuantity: number;
  issuedCount: number;
  version: number;
  maskedPreviewCodes: string[];
  sourceBatchRef: string | null;
  auditEntry: AdminVoucherAuditEntry;
}

interface AdminVoucherRedemptionItemResponse {
  id: string;
  redemptionId: string;
  userVoucherId: string;
  voucherId: string;
  voucherCodeId: string;
  userId: number;
  costCoin: number;
  maskedCode: string;
  voucherTitleSnapshot: string;
  benefitSnapshot: Record<string, unknown>;
  conditionsSnapshot: Record<string, unknown>;
  status: string;
  channel: string;
  orderOrUsageRef: string | null;
  redeemedAt: string;
  usedAt: string | null;
}

interface AdminVoucherRedemptionListResponse {
  items: AdminVoucherRedemptionItemResponse[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
}

describe('AdminVoucherController (Prompt 31: Voucher Admin Inventory, Code Import & Redemptions)', () => {
  let ctx: BillingTestApp;

  beforeEach(async () => {
    ctx = await createBillingTestApp({
      imports: [WalletModule],
    });
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  it('should reject invalid/duplicate codes', async () => {
    const httpServer = ctx.app.getHttpServer() as Parameters<typeof request>[0];

    // 1. RBAC: USER_7 bị chặn 403 FORBIDDEN_ROLE trên tất cả 5 API Admin Voucher
    const userListRes = await request(httpServer)
      .get('/api/v1/admin/vouchers')
      .set('Authorization', bearer(USER_7));
    expect(userListRes.status).toBe(403);
    expect((userListRes.body as ErrorEnvelope).errorCode).toBe(
      'FORBIDDEN_ROLE',
    );

    const userCreateRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(USER_7))
      .send({
        title: 'User mencoba tạo voucher',
        costCoin: 100,
        validFrom: '2026-04-01T00:00:00.000Z',
        validUntil: '2026-12-31T23:59:59.000Z',
      });
    expect(userCreateRes.status).toBe(403);

    const userRedemptionsRes = await request(httpServer)
      .get('/api/v1/admin/voucher-redemptions')
      .set('Authorization', bearer(USER_7));
    expect(userRedemptionsRes.status).toBe(403);

    // 2. Nghiêm cấm tự sinh mã thương mại giả (autoGenerateCodes = true) -> 422 VOUCHER_AUTO_GENERATE_CODES_FORBIDDEN
    const autoGenRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'GMV',
        title: 'Voucher Tự Sinh Mã Giả',
        costCoin: 100,
        validFrom: '2026-04-01T00:00:00.000Z',
        validUntil: '2026-12-31T23:59:59.000Z',
        autoGenerateCodes: true,
      });
    expect(autoGenRes.status).toBe(422);
    expect((autoGenRes.body as ErrorEnvelope).errorCode).toBe(
      'VOUCHER_AUTO_GENERATE_CODES_FORBIDDEN',
    );

    // 3. Voucher THIRD_PARTY thiếu partnerLicenseRef hợp lệ -> 422 THIRD_PARTY_VOUCHER_LICENSE_REQUIRED
    const unlicensedThirdPartyRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'URBOX',
        title: 'Voucher Đối Tác Chưa Có Hợp Đồng',
        sourceType: 'THIRD_PARTY',
        partnerName: 'UrBox Coffee',
        costCoin: 150,
        validFrom: '2026-04-01T00:00:00.000Z',
        validUntil: '2026-12-31T23:59:59.000Z',
      });
    expect(unlicensedThirdPartyRes.status).toBe(422);
    expect((unlicensedThirdPartyRes.body as ErrorEnvelope).errorCode).toBe(
      'THIRD_PARTY_VOUCHER_LICENSE_REQUIRED',
    );

    // 4. Tạo voucher THIRD_PARTY có partnerLicenseRef hợp lệ ở trạng thái DRAFT
    const createRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'HL26',
        title: 'Voucher Highlands Coffee 50K',
        sourceType: 'THIRD_PARTY',
        partnerName: 'Highlands Coffee VN',
        partnerLicenseRef: 'LIC-HL-2026-8899',
        costCoin: 200,
        quantity: 10,
        maxPerUser: 2,
        validFrom: '2026-04-01T00:00:00.000Z',
        validUntil: '2026-12-31T23:59:59.000Z',
        benefit: { discountType: 'FIXED_VND', discountValueVnd: 50000 },
        conditions: { minOrderVnd: 150000 },
        status: 'DRAFT',
      });
    expect(createRes.status).toBe(200);
    const createdVoucher = createRes.body as AdminVoucherItemResponse;
    expect(createdVoucher.availableQuantity).toBe(0);
    expect(createdVoucher.totalQuantity).toBe(10);

    // 5. Không cho phép bật ACTIVE cho voucher THIRD_PARTY khi chưa import mã thực tế -> 422 THIRD_PARTY_VOUCHER_CODES_REQUIRED_BEFORE_ACTIVE
    const prematureActiveRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${createdVoucher.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        status: 'ACTIVE',
      });
    expect(prematureActiveRes.status).toBe(422);
    expect((prematureActiveRes.body as ErrorEnvelope).errorCode).toBe(
      'THIRD_PARTY_VOUCHER_CODES_REQUIRED_BEFORE_ACTIVE',
    );

    // 6. Import rỗng -> 400 VOUCHER_IMPORT_EMPTY_PAYLOAD
    const emptyImportRes = await request(httpServer)
      .post(`/api/v1/admin/vouchers/${createdVoucher.id}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codes: [],
      });
    expect(emptyImportRes.status).toBe(400);
    expect((emptyImportRes.body as ErrorEnvelope).errorCode).toBe(
      'VOUCHER_IMPORT_EMPTY_PAYLOAD',
    );

    // 7. Import mã giả / placeholder / sai định dạng -> 400 INVALID_VOUCHER_CODE_FORMAT
    const invalidFormatRes = await request(httpServer)
      .post(`/api/v1/admin/vouchers/${createdVoucher.id}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codes: ['FAKE-123456', 'TEST-0001', 'AB'],
      });
    expect(invalidFormatRes.status).toBe(400);
    expect((invalidFormatRes.body as ErrorEnvelope).errorCode).toBe(
      'INVALID_VOUCHER_CODE_FORMAT',
    );

    // 8. Import trùng mã ngay trong cùng payload (không phân biệt hoa/thường) -> 409 DUPLICATE_VOUCHER_CODE_IN_PAYLOAD
    const dupInPayloadRes = await request(httpServer)
      .post(`/api/v1/admin/vouchers/${createdVoucher.id}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codes: ['HL2026-8F9A1B2C', 'hl2026-8f9a1b2c'],
      });
    expect(dupInPayloadRes.status).toBe(409);
    expect((dupInPayloadRes.body as ErrorEnvelope).errorCode).toBe(
      'DUPLICATE_VOUCHER_CODE_IN_PAYLOAD',
    );

    // 9. Import hợp lệ kết hợp mảng codes + csvContent -> mã hóa AES-256-GCM, lưu fingerprint HMAC-SHA256 và tăng availableQuantity
    const validImportRes = await request(httpServer)
      .post(`/api/v1/admin/vouchers/${createdVoucher.id}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codes: ['HL2026-8F9A1B2C', 'HL2026-7D3E4C5A'],
        csvContent: 'code\nHL2026-9K1L2M3N\nHL2026-5P6Q7R8S',
        sourceBatchRef: 'BATCH-HL-202604-01',
        reason: 'Import 4 mã đối tác đợt 1',
      });
    expect(validImportRes.status).toBe(200);
    const importBody = validImportRes.body as AdminVoucherCodeImportResponse;
    expect(importBody.importedCount).toBe(4);
    expect(importBody.availableQuantity).toBe(4);
    expect(importBody.totalQuantity).toBe(10);
    expect(importBody.version).toBe(2);
    expect(importBody.maskedPreviewCodes).toEqual([
      '********1B2C',
      '********4C5A',
      '********2M3N',
      '********7R8S',
    ]);
    // Tuyệt đối không lộ mã đầy đủ trong response import
    expect(JSON.stringify(importBody)).not.toContain('HL2026-8F9A1B2C');

    // Kiểm tra bản ghi DB trong bảng voucher_code: code_encrypted chuẩn enc:v1:... và code_fingerprint 64 hex
    const dbCodes = (await ctx.dataSource.manager.query(
      `SELECT code_fingerprint, code_encrypted, masked_code, status FROM voucher_code WHERE voucher_id = $1`,
      [createdVoucher.id],
    )) as Array<{
      code_fingerprint: string;
      code_encrypted: string;
      masked_code: string;
      status: string;
    }>;
    expect(dbCodes).toHaveLength(4);
    for (const row of dbCodes) {
      expect(row.code_encrypted).toMatch(/^enc:v1:/);
      expect(row.code_encrypted).not.toContain('HL2026-');
      expect(row.code_fingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(row.masked_code).toMatch(/^\*{8}[A-Z0-9]{4}$/);
      expect(row.status).toBe('AVAILABLE');
    }

    // 10. Import lại mã đã tồn tại trong hệ thống -> 409 VOUCHER_CODE_ALREADY_EXISTS
    const dupInDbRes = await request(httpServer)
      .post(`/api/v1/admin/vouchers/${createdVoucher.id}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codes: ['HL2026-8F9A1B2C', 'HL2026-NEW9988A'],
      });
    expect(dupInDbRes.status).toBe(409);
    const dupErrBody = dupInDbRes.body as ErrorEnvelope;
    expect(dupErrBody.errorCode).toBe('VOUCHER_CODE_ALREADY_EXISTS');
    expect(dupErrBody.duplicateMaskedCodes).toEqual(['********1B2C']);
  });

  it('should not mutate redeemed benefit', async () => {
    const httpServer = ctx.app.getHttpServer() as Parameters<typeof request>[0];

    // 1. Tạo chương trình voucher nội bộ và import 2 mã
    const createRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'GMV50',
        title: 'Voucher Giảm 50.000đ Quà Tặng Sinh Nhật',
        description: 'Áp dụng cho đơn quà tặng từ 200.000đ',
        sourceType: 'INTERNAL',
        costCoin: 120,
        quantity: 2,
        maxPerUser: 2,
        validFrom: '2026-04-01T00:00:00.000Z',
        validUntil: '2026-12-31T23:59:59.000Z',
        benefit: {
          discountType: 'FIXED_VND',
          discountValueVnd: 50000,
          maxDiscountVnd: 50000,
        },
        conditions: {
          minOrderVnd: 200000,
          applicableCategories: ['BIRTHDAY', 'ANNIVERSARY'],
          nonRefundable: true,
        },
        status: 'DRAFT',
      });
    expect(createRes.status).toBe(200);
    const voucher = createRes.body as AdminVoucherItemResponse;

    const importRes = await request(httpServer)
      .post(`/api/v1/admin/vouchers/${voucher.id}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codes: ['GMV50-2026-1B2C', 'GMV50-2026-3D4E'],
      });
    expect(importRes.status).toBe(200);

    // Kích hoạt chương trình sang ACTIVE trước khi cấp cho người dùng
    const activateRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${voucher.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        status: 'ACTIVE',
        reason: 'Mở bán voucher sinh nhật',
      });
    expect(activateRes.status).toBe(200);
    expect((activateRes.body as AdminVoucherItemResponse).status).toBe(
      'ACTIVE',
    );
    expect(
      (activateRes.body as AdminVoucherItemResponse).committedTermsLocked,
    ).toBe(false);

    // 2. Mô phỏng 1 người dùng (USER_7) đã đổi voucher -> lưu snapshot bất biến vào user_voucher + voucher_redemption
    const importedCodes = (await ctx.dataSource.manager.query(
      `SELECT id, masked_code FROM voucher_code WHERE voucher_id = $1`,
      [voucher.id],
    )) as Array<{ id: string; masked_code: string }>;
    const firstCode = importedCodes[0];

    const userVoucherId = '77777777-7777-4777-8777-777777777771';
    const redemptionId = '88888888-8888-4888-8888-888888888881';
    const redeemedAt = new Date('2026-04-20T10:15:00.000Z');

    await ctx.dataSource.manager.query(
      `INSERT INTO user_voucher (id, user_id, voucher_id, voucher_code_id, cost_coin_paid, debit_ledger_id, masked_code, committed_title, committed_benefit, committed_conditions, valid_from, valid_until, status, now) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        userVoucherId,
        USER_7.id,
        voucher.id,
        firstCode.id,
        120,
        '9001',
        firstCode.masked_code,
        voucher.title,
        JSON.stringify(voucher.benefit),
        JSON.stringify(voucher.conditions),
        new Date(voucher.validFrom),
        new Date(voucher.validUntil),
        'REDEEMED',
        redeemedAt,
      ],
    );

    await ctx.dataSource.manager.query(
      `INSERT INTO voucher_redemption (id, user_voucher_id, voucher_id, voucher_code_id, user_id, cost_coin, debit_ledger_id, masked_code, voucher_title_snapshot, benefit_snapshot, conditions_snapshot, status, channel, order_or_usage_ref, now) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        redemptionId,
        userVoucherId,
        voucher.id,
        firstCode.id,
        USER_7.id,
        120,
        '9001',
        firstCode.masked_code,
        voucher.title,
        JSON.stringify(voucher.benefit),
        JSON.stringify(voucher.conditions),
        'USED',
        'WALLET_EXCHANGE',
        'ORD-GIFT-2026-0091',
        redeemedAt,
      ],
    );

    await ctx.dataSource.manager.query(
      `UPDATE voucher SET issued_count = $2, available_quantity = $3, redeemed_count = $4 WHERE id = $1`,
      [voucher.id, 1, 1, 1],
    );

    // 3. Khi đã có voucher cấp phát (issued_count > 0), mọi nỗ lực sửa benefit, conditions, costCoin, validFrom, rút ngắn validUntil hoặc giảm maxPerUser đều bị chặn 409 VOUCHER_COMMITTED_TERMS_IMMUTABLE
    const mutateBenefitRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${voucher.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        benefit: {
          discountType: 'FIXED_VND',
          discountValueVnd: 10000,
        },
      });
    expect(mutateBenefitRes.status).toBe(409);
    const mutateBenefitErr = mutateBenefitRes.body as ErrorEnvelope;
    expect(mutateBenefitErr.errorCode).toBe(
      'VOUCHER_COMMITTED_TERMS_IMMUTABLE',
    );
    expect(mutateBenefitErr.lockedFields).toContain('benefit');

    const mutateConditionsRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${voucher.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        conditions: {
          minOrderVnd: 999000,
        },
      });
    expect(mutateConditionsRes.status).toBe(409);
    expect((mutateConditionsRes.body as ErrorEnvelope).errorCode).toBe(
      'VOUCHER_COMMITTED_TERMS_IMMUTABLE',
    );

    const mutateCostCoinRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${voucher.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        costCoin: 300,
      });
    expect(mutateCostCoinRes.status).toBe(409);
    expect((mutateCostCoinRes.body as ErrorEnvelope).errorCode).toBe(
      'VOUCHER_COMMITTED_TERMS_IMMUTABLE',
    );

    const shortenValidUntilRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${voucher.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        validUntil: '2026-06-30T23:59:59.000Z',
      });
    expect(shortenValidUntilRes.status).toBe(409);
    expect((shortenValidUntilRes.body as ErrorEnvelope).errorCode).toBe(
      'VOUCHER_COMMITTED_TERMS_IMMUTABLE',
    );

    const reduceMaxPerUserRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${voucher.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        maxPerUser: 1,
      });
    expect(reduceMaxPerUserRes.status).toBe(409);
    expect((reduceMaxPerUserRes.body as ErrorEnvelope).errorCode).toBe(
      'VOUCHER_COMMITTED_TERMS_IMMUTABLE',
    );

    // 4. Giảm quantity thấp hơn số mã đã cam kết (availableQuantity + issuedCount = 2) -> 422 VOUCHER_QUANTITY_BELOW_COMMITTED_STOCK
    const reduceQuantityRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${voucher.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        quantity: 1,
      });
    expect(reduceQuantityRes.status).toBe(422);
    expect((reduceQuantityRes.body as ErrorEnvelope).errorCode).toBe(
      'VOUCHER_QUANTITY_BELOW_COMMITTED_STOCK',
    );

    // 5. Cập nhật vận hành hợp lệ (tạm dừng mở mới status = PAUSED, đổi tiêu đề hiển thị, gia hạn thêm validUntil) được phép
    const pauseRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${voucher.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        title: 'Voucher Giảm 50.000đ Quà Tặng Sinh Nhật (Đợt 2)',
        status: 'PAUSED',
        validUntil: '2027-01-31T23:59:59.000Z',
        maxPerUser: 3,
        reason: 'Tạm dừng phát hành mới để kiểm kê kho',
      });
    expect(pauseRes.status).toBe(200);
    const pausedVoucher = pauseRes.body as AdminVoucherItemResponse;
    expect(pausedVoucher.status).toBe('PAUSED');
    expect(pausedVoucher.committedTermsLocked).toBe(true);
    expect(pausedVoucher.benefit).toEqual({
      discountType: 'FIXED_VND',
      discountValueVnd: 50000,
      maxDiscountVnd: 50000,
    });

    // 6. Kiểm tra GET /api/v1/admin/voucher-redemptions: quyền lợi đã cấp phát của USER_7 giữ nguyên bất biến và chỉ hiển thị maskedCode
    const redemptionsRes = await request(httpServer)
      .get('/api/v1/admin/voucher-redemptions')
      .set('Authorization', bearer(ADMIN_1))
      .query({
        voucherId: voucher.id,
        userId: USER_7.id,
        status: 'USED',
        search: '1B2C',
      });
    expect(redemptionsRes.status).toBe(200);
    const redemptionsBody =
      redemptionsRes.body as AdminVoucherRedemptionListResponse;
    expect(redemptionsBody.meta.total).toBe(1);
    expect(redemptionsBody.items).toHaveLength(1);

    const redemptionItem = redemptionsBody.items[0];
    expect(redemptionItem.id).toBe(redemptionId);
    expect(redemptionItem.userId).toBe(USER_7.id);
    expect(redemptionItem.costCoin).toBe(120);
    expect(redemptionItem.maskedCode).toBe('********1B2C');
    // Tiêu đề và quyền lợi snapshot tại thời điểm đổi không bị biến đổi bởi lần PATCH tiêu đề sau đó
    expect(redemptionItem.voucherTitleSnapshot).toBe(
      'Voucher Giảm 50.000đ Quà Tặng Sinh Nhật',
    );
    expect(redemptionItem.benefitSnapshot).toEqual({
      discountType: 'FIXED_VND',
      discountValueVnd: 50000,
      maxDiscountVnd: 50000,
    });
    expect(redemptionItem.conditionsSnapshot).toEqual({
      minOrderVnd: 200000,
      applicableCategories: ['BIRTHDAY', 'ANNIVERSARY'],
      nonRefundable: true,
    });
    expect(redemptionItem.orderOrUsageRef).toBe('ORD-GIFT-2026-0091');
    // Tuyệt đối không lộ mã gốc đầy đủ
    expect(JSON.stringify(redemptionsBody)).not.toContain('GMV50-2026-1B2C');
  });

  it('should audit admin change', async () => {
    const httpServer = ctx.app.getHttpServer() as Parameters<typeof request>[0];

    // 1. Tạo chương trình voucher với Idempotency-Key -> ghi nhận ADMIN_CREATED_VOUCHER (before: null, after: {...})
    const createRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .set('Idempotency-Key', 'idem-voucher-create-p31-01')
      .send({
        codePrefix: 'VIP26',
        title: 'Voucher Đặc Quyền VIP 100K',
        description: 'Dành cho khách hàng thân thiết',
        sourceType: 'INTERNAL',
        costCoin: 250,
        quantity: 20,
        maxPerUser: 1,
        validFrom: '2026-04-01T00:00:00.000Z',
        validUntil: '2026-12-31T23:59:59.000Z',
        benefit: { discountType: 'FIXED_VND', discountValueVnd: 100000 },
        conditions: { minOrderVnd: 500000 },
        status: 'DRAFT',
        reason: 'Tạo chương trình voucher VIP quý 2',
      });
    expect(createRes.status).toBe(200);
    const created = createRes.body as AdminVoucherItemResponse;
    expect(created.idempotentReplay).toBe(false);
    expect(created.version).toBe(1);
    expect(created.auditTrail).toHaveLength(1);
    expect(created.auditTrail[0]).toMatchObject({
      action: 'ADMIN_CREATED_VOUCHER',
      actorAdminId: ADMIN_1.id,
      actorType: 'ADMIN',
      before: null,
      reason: 'Tạo chương trình voucher VIP quý 2',
    });
    expect(created.auditTrail[0].after).toMatchObject({
      codePrefix: 'VIP26',
      title: 'Voucher Đặc Quyền VIP 100K',
      costCoin: 250,
      status: 'DRAFT',
    });

    // 2. Gọi lại cùng Idempotency-Key -> trả về idempotentReplay: true, không sinh bản ghi thứ 2
    const replayRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .set('Idempotency-Key', 'idem-voucher-create-p31-01')
      .send({
        codePrefix: 'VIP26',
        title: 'Voucher Đặc Quyền VIP 100K',
        costCoin: 250,
        validFrom: '2026-04-01T00:00:00.000Z',
        validUntil: '2026-12-31T23:59:59.000Z',
      });
    expect(replayRes.status).toBe(200);
    expect((replayRes.body as AdminVoucherItemResponse).idempotentReplay).toBe(
      true,
    );
    expect((replayRes.body as AdminVoucherItemResponse).id).toBe(created.id);

    // 3. Import 2 mã voucher -> ghi nhận ADMIN_IMPORTED_VOUCHER_CODES vào auditTrail (version 1 -> 2)
    const importRes = await request(httpServer)
      .post(`/api/v1/admin/vouchers/${created.id}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codes: ['VIP2026-AAAA1111', 'VIP2026-BBBB2222'],
        sourceBatchRef: 'VIP-BATCH-01',
        reason: 'Import 2 mã VIP đợt đầu',
      });
    expect(importRes.status).toBe(200);
    const importBody = importRes.body as AdminVoucherCodeImportResponse;
    expect(importBody.version).toBe(2);
    expect(importBody.auditEntry).toMatchObject({
      action: 'ADMIN_IMPORTED_VOUCHER_CODES',
      actorAdminId: ADMIN_1.id,
      before: {
        totalQuantity: 20,
        availableQuantity: 0,
        issuedCount: 0,
      },
      after: {
        totalQuantity: 20,
        availableQuantity: 2,
        issuedCount: 0,
        importedCount: 2,
        sourceBatchRef: 'VIP-BATCH-01',
      },
      reason: 'Import 2 mã VIP đợt đầu',
    });

    // 4. Cập nhật chương trình trước khi có người đổi (cho phép điều chỉnh costCoin & bật ACTIVE) -> ghi nhận ADMIN_UPDATED_VOUCHER trước/sau (version 2 -> 3)
    const updateRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${created.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        title: 'Voucher Đặc Quyền VIP 100K (Chính thức)',
        costCoin: 220,
        status: 'ACTIVE',
        expectedVersion: 2,
        reason: 'Điều chỉnh giá ưu đãi trước khi mở bán và kích hoạt ACTIVE',
      });
    expect(updateRes.status).toBe(200);
    const updated = updateRes.body as AdminVoucherItemResponse;
    expect(updated.version).toBe(3);
    expect(updated.costCoin).toBe(220);
    expect(updated.status).toBe('ACTIVE');
    expect(updated.auditTrail).toHaveLength(3);

    const lastAudit = updated.auditTrail[2];
    expect(lastAudit.action).toBe('ADMIN_UPDATED_VOUCHER');
    expect(lastAudit.actorAdminId).toBe(ADMIN_1.id);
    expect(lastAudit.changedFields).toEqual(
      expect.arrayContaining(['title', 'costCoin', 'status']),
    );
    expect(lastAudit.before).toMatchObject({
      title: 'Voucher Đặc Quyền VIP 100K',
      costCoin: 250,
      status: 'DRAFT',
    });
    expect(lastAudit.after).toMatchObject({
      title: 'Voucher Đặc Quyền VIP 100K (Chính thức)',
      costCoin: 220,
      status: 'ACTIVE',
    });
    expect(lastAudit.reason).toBe(
      'Điều chỉnh giá ưu đãi trước khi mở bán và kích hoạt ACTIVE',
    );

    // 5. Kiểm tra Optimistic Locking: gửi expectedVersion cũ (2 thay vì 3) -> 409 VOUCHER_VERSION_CONFLICT
    const staleVersionRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${created.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        title: 'Cập nhật với version cũ',
        expectedVersion: 2,
      });
    expect(staleVersionRes.status).toBe(409);
    expect((staleVersionRes.body as ErrorEnvelope).errorCode).toBe(
      'VOUCHER_VERSION_CONFLICT',
    );

    // 6. Kiểm tra GET /api/v1/admin/vouchers có phân trang và lọc theo status/sourceType/search
    const listRes = await request(httpServer)
      .get('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .query({
        page: 1,
        limit: 10,
        status: 'ACTIVE',
        sourceType: 'INTERNAL',
        search: 'VIP26',
      });
    expect(listRes.status).toBe(200);
    const listBody = listRes.body as AdminVoucherListResponse;
    expect(listBody.meta.total).toBe(1);
    expect(listBody.items[0].id).toBe(created.id);
    expect(listBody.items[0].availableQuantity).toBe(2);
    expect(listBody.items[0].auditTrail).toHaveLength(3);
  });

  it('should support SINGLE_CODE vouchers without pool import and auto-generate codes on MULTI_CODE import', async () => {
    const httpServer = ctx.app.getHttpServer() as Parameters<typeof request>[0];

    // 1. SINGLE_CODE thiếu singleCode -> 400 VOUCHER_SINGLE_CODE_REQUIRED
    const missingCodeRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'GMV',
        title: 'Ưu Đãi Một Mã Thiếu Code',
        codeMode: 'SINGLE_CODE',
        costCoin: 100,
        quantity: 50,
        validFrom: '2026-04-01T00:00:00.000Z',
        validUntil: '2026-12-31T23:59:59.000Z',
      });
    expect(missingCodeRes.status).toBe(400);
    expect((missingCodeRes.body as ErrorEnvelope).errorCode).toBe(
      'VOUCHER_SINGLE_CODE_REQUIRED',
    );

    // 2. Tạo ưu đãi SINGLE_CODE hợp lệ -> availableQuantity ngay lập tức bằng quantity (50), không cần nhập kho
    const singleCreateRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'GMV',
        title: 'Ưu Đãi Chào Mừng 1 Mã Chung',
        codeMode: 'SINGLE_CODE',
        singleCode: 'gmv-chaomung-2026',
        costCoin: 200,
        quantity: 50,
        maxPerUser: 1,
        validFrom: '2026-04-01T00:00:00.000Z',
        validUntil: '2026-12-31T23:59:59.000Z',
        conditions: { minOrderVnd: 100000 },
        status: 'ACTIVE',
      });
    expect(singleCreateRes.status).toBe(200);
    const singleCreated = singleCreateRes.body as AdminVoucherItemResponse & {
      codeMode: string;
      singleCodeMasked: string | null;
    };
    expect(singleCreated.codeMode).toBe('SINGLE_CODE');
    expect(singleCreated.singleCodeMasked).toBe('********2026');
    expect(singleCreated.availableQuantity).toBe(50);
    expect(singleCreated.totalQuantity).toBe(50);
    expect(singleCreated.conditions).toEqual({ minOrderVnd: 100000 });
    expect(JSON.stringify(singleCreated)).not.toContain('GMV-CHAOMUNG-2026');

    // 3. Chi tiết SINGLE_CODE & danh sách Admin trả về singleCode đã giải mã để hiển thị và sao chép
    const detailRes = await request(httpServer)
      .get(`/api/v1/admin/vouchers/${singleCreated.id}`)
      .set('Authorization', bearer(ADMIN_1));
    expect(detailRes.status).toBe(200);
    const detailBody = detailRes.body as {
      singleCode: string | null;
      codeStockStats: {
        availablePoolCodes: number;
        totalPoolCodes: number;
        remainingQuota: number;
      };
    };
    expect(detailBody.singleCode).toBe('GMV-CHAOMUNG-2026');
    expect(detailBody.codeStockStats).toMatchObject({
      availablePoolCodes: 50,
      totalPoolCodes: 50,
      remainingQuota: 50,
    });

    const singleListRes = await request(httpServer)
      .get('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1));
    expect(singleListRes.status).toBe(200);
    const listedSingle = (
      singleListRes.body as {
        items: Array<{ id: string; singleCode?: string | null }>;
      }
    ).items.find((item) => item.id === singleCreated.id);
    expect(listedSingle?.singleCode).toBe('GMV-CHAOMUNG-2026');

    // 4. Chặn gọi nhập kho mã rời trên voucher SINGLE_CODE -> 422 VOUCHER_SINGLE_CODE_IMPORT_NOT_ALLOWED
    const importOnSingleRes = await request(httpServer)
      .post(`/api/v1/admin/vouchers/${singleCreated.id}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codes: ['GMV-EXTRA-8899'],
      });
    expect(importOnSingleRes.status).toBe(422);
    expect((importOnSingleRes.body as ErrorEnvelope).errorCode).toBe(
      'VOUCHER_SINGLE_CODE_IMPORT_NOT_ALLOWED',
    );

    // 5. Cập nhật tăng hạn ngạch quantity trên SINGLE_CODE -> tự động cập nhật availableQuantity
    const updateSingleRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${singleCreated.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        quantity: 80,
        expectedVersion: 1,
      });
    expect(updateSingleRes.status).toBe(200);
    expect(
      (updateSingleRes.body as AdminVoucherItemResponse).availableQuantity,
    ).toBe(80);

    // 6. Voucher MULTI_CODE hỗ trợ autoGenerateCount theo quy tắc <CODE_PREFIX>-XXXX-XXXX khi nhập kho
    const multiCreateRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'GMAUTO',
        title: 'Ưu Đãi Nhiều Mã Sinh Tự Động',
        codeMode: 'MULTI_CODE',
        sourceType: 'INTERNAL',
        costCoin: 150,
        quantity: 20,
        validFrom: '2026-04-01T00:00:00.000Z',
        validUntil: '2026-12-31T23:59:59.000Z',
        status: 'ACTIVE',
      });
    expect(multiCreateRes.status).toBe(200);
    const multiCreated = multiCreateRes.body as AdminVoucherItemResponse & {
      codeMode: string;
    };
    expect(multiCreated.codeMode).toBe('MULTI_CODE');
    expect(multiCreated.availableQuantity).toBe(0);

    const autoImportRes = await request(httpServer)
      .post(`/api/v1/admin/vouchers/${multiCreated.id}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        autoGenerateCount: 15,
        sourceBatchRef: 'AUTO-GEN-BATCH-01',
        reason: 'Sinh tự động 15 mã theo quy tắc tiền tố GMAUTO',
      });
    expect(autoImportRes.status).toBe(200);
    const autoImportBody = autoImportRes.body as AdminVoucherCodeImportResponse;
    expect(autoImportBody.importedCount).toBe(15);
    expect(autoImportBody.availableQuantity).toBe(15);
    expect(autoImportBody.totalQuantity).toBe(20);
    expect(autoImportBody.maskedPreviewCodes).toHaveLength(10);

    // 7. Khi Admin Portal FE gửi đồng thời cả mảng codes (100 mã đã sinh trên UI), csvContent trùng gương và autoGenerateCount=100
    // -> không báo lỗi giả DUPLICATE_VOUCHER_CODE_IN_PAYLOAD và chỉ nhập đúng 100 mã
    const gmvCreateRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'GMV',
        title: 'Chào mừng',
        codeMode: 'MULTI_CODE',
        sourceType: 'INTERNAL',
        costCoin: 100,
        quantity: 100,
        validFrom: '2026-04-01T00:00:00.000Z',
        validUntil: '2026-12-31T23:59:59.000Z',
        status: 'ACTIVE',
      });
    expect(gmvCreateRes.status).toBe(200);
    const gmvId = (gmvCreateRes.body as AdminVoucherItemResponse).id;

    const mirrored100Codes = Array.from(
      { length: 100 },
      (_, idx) =>
        `GMV-${String(idx + 1).padStart(4, '0')}-XL${String((idx % 89) + 10)}`,
    );
    const mirroredImportRes = await request(httpServer)
      .post(`/api/v1/admin/vouchers/${gmvId}/codes/import`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codes: mirrored100Codes,
        csvContent: mirrored100Codes.join('\n'),
        autoGenerateCount: 100,
      });
    expect(mirroredImportRes.status).toBe(200);
    const mirroredBody =
      mirroredImportRes.body as AdminVoucherCodeImportResponse;
    expect(mirroredBody.importedCount).toBe(100);
    expect(mirroredBody.availableQuantity).toBe(100);
    expect(mirroredBody.totalQuantity).toBe(100);
  });

  it('should accept null description, partnerName, and partnerLicenseRef on PATCH /admin/vouchers/:id without throwing 500', async () => {
    const httpServer = ctx.app.getHttpServer() as Parameters<typeof request>[0];

    const createdRes = await request(httpServer)
      .post('/api/v1/admin/vouchers')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        codePrefix: 'GMNULL',
        title: 'Voucher Nội Bộ Có Mô Tả',
        description: 'Mô tả ban đầu',
        sourceType: 'INTERNAL',
        codeMode: 'SINGLE_CODE',
        singleCode: 'GMNULL-2026',
        costCoin: 100,
        quantity: 20,
        maxPerUser: 1,
        validFrom: '2026-04-01T00:00:00.000Z',
        validUntil: '2026-12-31T23:59:59.000Z',
        status: 'ACTIVE',
      });
    expect(createdRes.status).toBe(200);
    const created = createdRes.body as AdminVoucherItemResponse;

    const patchNullRes = await request(httpServer)
      .patch(`/api/v1/admin/vouchers/${created.id}`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        expectedVersion: created.version,
        title: 'Voucher Nội Bộ Đã Xóa Mô Tả',
        description: null,
        partnerName: null,
        partnerLicenseRef: null,
        quantity: 30,
        status: 'ACTIVE',
      });
    expect(patchNullRes.status).toBe(200);
    const patched = patchNullRes.body as AdminVoucherItemResponse & {
      description: string | null;
      partnerName: string | null;
      partnerLicenseRef: string | null;
    };
    expect(patched.title).toBe('Voucher Nội Bộ Đã Xóa Mô Tả');
    expect(patched.description).toBeNull();
    expect(patched.partnerName).toBeNull();
    expect(patched.partnerLicenseRef).toBeNull();
    expect(patched.totalQuantity).toBe(30);
  });
});
