import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import {
  ADMIN_1,
  BillingTestApp,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  signPayosPaymentWebhookRequest,
  TEST_PAYOS_API_KEY,
  TEST_PAYOS_CHECKSUM_KEY,
  TEST_PAYOS_CLIENT_ID,
} from '../../billing-test-app';
import {
  PAYOS_CLIENT,
  PayosClient,
} from '../../../src/modules/payos/payos.client';
import { CheckoutOrderDetailResponseDto } from '../../../src/modules/subscription/dto/checkout-subscription.dto';
import {
  AdminPaymentDetailResponseDto,
  PaymentHistoryResponseDto,
  PaymentReceiptResponseDto,
  PaymentStatusResponseDto,
} from '../../../src/modules/subscription/dto/payment-history-receipt.dto';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';

jest.setTimeout(120000);

function userJwt(userId: number): string {
  return bearer({ id: userId, role: { id: 2 }, sessionId: userId });
}

function adminJwt(): string {
  return bearer(ADMIN_1);
}

describe('Prompt 20: Payment History, Receipt, Status, and Admin Payment Details', () => {
  let ctx: BillingTestApp;
  let app: INestApplication;
  let dataSource: DataSource;
  let http: ResilientHttpService;

  beforeEach(async () => {
    dataSource = createInMemoryWalletDataSource();
    ctx = await createBillingTestApp({
      imports: [SubscriptionModule],
      dataSource,
      env: {
        PAYOS_CLIENT_ID: TEST_PAYOS_CLIENT_ID,
        PAYOS_API_KEY: TEST_PAYOS_API_KEY,
        PAYOS_CHECKSUM_KEY: TEST_PAYOS_CHECKSUM_KEY,
      },
    });
    app = ctx.app;
    http = ctx.http;

    const payosClient = app.get<PayosClient>(PAYOS_CLIENT);
    jest.spyOn(payosClient, 'createPaymentRequest').mockImplementation((req) =>
      Promise.resolve({
        bin: '970422',
        accountNumber: '0000123456789',
        accountName: 'GIFTMATCH PAYOS',
        amount: req.amount,
        description: req.description,
        orderCode: req.orderCode,
        currency: 'VND',
        paymentLinkId: `payos-link-${req.orderCode}`,
        status: 'PENDING',
        checkoutUrl: `https://pay.payos.vn/web/payos-link-${req.orderCode}`,
        qrCode: `000201010212${req.orderCode}`,
      }),
    );

    jest.spyOn(http, 'request').mockImplementation((opts) =>
      Promise.resolve({
        data: { synced: true },
        telemetry: {
          serviceName: opts.serviceName,
          attempts: 1,
          durationMs: 5,
          circuitState: 'CLOSED',
        },
      }),
    );
  });

  afterEach(async () => {
    await app.close();
  });

  it('should list only owner payments', async () => {
    // 1. User 601 tạo đơn BANK_TRANSFER (PLUS_MONTHLY = 49,000 VND) và thanh toán thành công qua webhook payOS
    const checkout601A = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', userJwt(601))
      .send({
        planCode: 'PLUS_MONTHLY',
        paymentMethod: 'BANK_TRANSFER',
        provider: 'PAYOS',
      });
    expect(checkout601A.status).toBe(201);
    const { orderCode: orderCode601A, payosOrderCode: payosOrderCode601A } =
      checkout601A.body as { orderCode: string; payosOrderCode: number };

    const signed601A = signPayosPaymentWebhookRequest({
      orderCode: payosOrderCode601A,
      amount: 53900,
      description: `GIFTMATCH ${orderCode601A}`,
      reference: 'FT-601-A',
      transactionDateTime: '2026-11-27 10:00:00',
      currency: 'VND',
      code: '00',
      desc: 'success',
    });
    const webhook601A = await request(app.getHttpServer())
      .post('/api/v1/payments/payos/webhook')
      .set(signed601A.headers)
      .send(signed601A.rawBody);
    expect(webhook601A.status).toBe(200);

    // 2. Seed thêm 1 giao dịch lịch sử RENEWAL (DIRECT_DEBIT = 49,000 VND, provider cũ TINGEE) cho User 601 để kiểm tra bảo toàn dữ liệu lịch sử & mask trường nhạy cảm
    await dataSource.manager.query(
      `INSERT INTO payment_transaction
         (user_id, subscription_id, plan_id, order_code, transaction_type, amount, amount_paid,
          provider, provider_tx_id, payment_data, plan_snapshot, status, paid_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'RENEWAL', $5, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $11, $11)
       RETURNING id`,
      [
        601,
        1,
        2,
        'GMREN-601-A1-20261110-AA11BB',
        49000,
        'TINGEE',
        'LEGACY-DD-TX-601',
        JSON.stringify({
          paymentMethod: 'DIRECT_DEBIT',
          mandateId: 'ddm-secret-mandate-601',
          tokenRef: 'raw-secret-token-ref-never-expose',
          encrypted_token_ref: 'enc:v1:secret-cipher',
          tierSyncStatus: 'SYNCED',
        }),
        JSON.stringify({
          planId: 2,
          planCode: 'PLUS_MONTHLY',
          planName: 'Gói GiftMatch Plus (Tháng)',
          tier: 'PLUS',
          price: 49000,
          amount: 49000,
          currency: 'VND',
          billingCycleDays: 30,
          version: 1,
          features: { maxRecipients: 50, dailyFreeSpins: 3, bonusCoins: 200 },
        }),
        'PAID',
        new Date('2026-11-10T09:00:00.000Z'),
      ],
    );

    // 3. User 602 tạo 1 đơn riêng
    const checkout602 = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', userJwt(602))
      .send({
        planCode: 'PRO_YEARLY',
        paymentMethod: 'BANK_TRANSFER',
        provider: 'PAYOS',
      });
    expect(checkout602.status).toBe(201);

    // 4. User 601 gọi GET /api/v1/payments/history -> chỉ thấy đúng 2 giao dịch của User 601 (gồm cả BANK_TRANSFER và lịch sử DIRECT_DEBIT), không thấy của User 602
    const historyRes = await request(app.getHttpServer())
      .get(
        '/api/v1/payments/history?page=1&limit=10&sortBy=createdAt&sortOrder=DESC',
      )
      .set('Authorization', userJwt(601));

    expect(historyRes.status).toBe(200);
    const historyBody = historyRes.body as PaymentHistoryResponseDto;
    expect(historyBody.userId).toBe(601);
    expect(historyBody.total).toBe(2);
    expect(historyBody.items).toHaveLength(2);
    expect(historyBody.items.every((item) => item.userId === 601)).toBe(true);

    const methods = historyBody.items.map((i) => i.paymentMethod).sort();
    expect(methods).toEqual(['BANK_TRANSFER', 'DIRECT_DEBIT']);

    // Không bao giờ rò rỉ tokenRef hoặc encrypted_token_ref trong JSON trả về
    const serialized = JSON.stringify(historyBody);
    expect(serialized).not.toContain('raw-secret-token-ref-never-expose');
    expect(serialized).not.toContain('enc:v1:secret-cipher');

    // Lọc theo paymentMethod=DIRECT_DEBIT (bảo toàn đọc lịch sử cũ)
    const ddOnlyRes = await request(app.getHttpServer())
      .get('/api/v1/payments/history?paymentMethod=DIRECT_DEBIT')
      .set('Authorization', userJwt(601));
    expect(ddOnlyRes.status).toBe(200);
    expect((ddOnlyRes.body as PaymentHistoryResponseDto).total).toBe(1);
    expect(
      (ddOnlyRes.body as PaymentHistoryResponseDto).items[0]?.paymentMethod,
    ).toBe('DIRECT_DEBIT');

    // Chặn IDOR khi truyền query userId của người khác
    const crossUserRes = await request(app.getHttpServer())
      .get('/api/v1/payments/history?userId=602')
      .set('Authorization', userJwt(601));
    expect(crossUserRes.status).toBe(403);
  });

  it('should deny another user receipt', async () => {
    // 1. User 610 tạo đơn thanh toán
    const checkout610 = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', userJwt(610))
      .send({
        planCode: 'PLUS_MONTHLY',
        paymentMethod: 'BANK_TRANSFER',
        provider: 'PAYOS',
      });
    expect(checkout610.status).toBe(201);
    const { orderCode: orderCode610, payosOrderCode: payosOrderCode610 } =
      checkout610.body as { orderCode: string; payosOrderCode: number };

    // 2. Khi đơn đang PENDING, chủ đơn gọi receipt -> 409 PAYMENT_NOT_PAID_FOR_RECEIPT
    const pendingReceiptRes = await request(app.getHttpServer())
      .get(`/api/v1/payments/${orderCode610}/receipt`)
      .set('Authorization', userJwt(610));
    expect(pendingReceiptRes.status).toBe(409);
    expect((pendingReceiptRes.body as { errorCode: string }).errorCode).toBe(
      'PAYMENT_NOT_PAID_FOR_RECEIPT',
    );

    // 3. Xác nhận thanh toán qua webhook payOS đã ký
    const signed610 = signPayosPaymentWebhookRequest({
      orderCode: payosOrderCode610,
      amount: 53900,
      description: `GIFTMATCH ${orderCode610}`,
      reference: 'FT-610-PAID',
      transactionDateTime: '2026-11-27 10:10:00',
      currency: 'VND',
      code: '00',
      desc: 'success',
    });
    const webhook610 = await request(app.getHttpServer())
      .post('/api/v1/payments/payos/webhook')
      .set(signed610.headers)
      .send(signed610.rawBody);
    expect(webhook610.status).toBe(200);

    // 4. User khác (611) cố tình đọc receipt của User 610 -> 403 FORBIDDEN_PAYMENT_OWNER
    const otherUserRes = await request(app.getHttpServer())
      .get(`/api/v1/payments/${orderCode610}/receipt`)
      .set('Authorization', userJwt(611));
    expect(otherUserRes.status).toBe(403);
    expect((otherUserRes.body as { errorCode: string }).errorCode).toBe(
      'FORBIDDEN_PAYMENT_OWNER',
    );

    // 5. Chủ đơn (610) đọc receipt -> 200 OK, biên nhận nội bộ GiftMatch, isLegalElectronicInvoice=false
    const ownerReceiptRes = await request(app.getHttpServer())
      .get(`/api/v1/payments/${orderCode610}/receipt`)
      .set('Authorization', userJwt(610));
    expect(ownerReceiptRes.status).toBe(200);
    const receipt = ownerReceiptRes.body as PaymentReceiptResponseDto;
    expect(receipt.receiptNumber).toBe(`GMRCPT-${orderCode610}`);
    expect(receipt.documentType).toBe('PAYMENT_CONFIRMATION_RECEIPT');
    expect(receipt.isLegalElectronicInvoice).toBe(false);
    expect(receipt.legalDisclaimer).toContain('KHÔNG phải hóa đơn điện tử');
    expect(receipt.userId).toBe(610);
    expect(receipt.originalAmount).toBe(49000);
    expect(receipt.vatRate).toBe(0.1);
    expect(receipt.vatAmount).toBe(4900);
    expect(receipt.amountPaid).toBe(53900);
    expect(receipt.planSnapshot.planCode).toBe('PLUS_MONTHLY');
    expect(receipt.planSnapshot.price).toBe(49000);
  });

  it('should show immutable snapshots', async () => {
    // 1. User 620 mua gói PLUS_MONTHLY ở mức giá gốc 49,000 VND + 10% VAT = 53,900 VND (maxRecipients = 50)
    const checkout620 = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/checkout')
      .set('Authorization', userJwt(620))
      .send({
        planCode: 'PLUS_MONTHLY',
        paymentMethod: 'BANK_TRANSFER',
        provider: 'PAYOS',
      });
    expect(checkout620.status).toBe(201);
    const { orderCode: orderCode620, payosOrderCode: payosOrderCode620 } =
      checkout620.body as { orderCode: string; payosOrderCode: number };

    const signed620 = signPayosPaymentWebhookRequest({
      orderCode: payosOrderCode620,
      amount: 53900,
      description: `GIFTMATCH ${orderCode620}`,
      reference: 'FT-620-PAID',
      transactionDateTime: '2026-11-27 10:20:00',
      currency: 'VND',
      code: '00',
      desc: 'success',
    });
    const webhook620 = await request(app.getHttpServer())
      .post('/api/v1/payments/payos/webhook')
      .set(signed620.headers)
      .send(signed620.rawBody);
    expect(webhook620.status).toBe(200);

    // 2. Admin đổi giá gói PLUS_MONTHLY trong bảng subscription_plan lên 79,000 VND và đổi features max_recipients = 80
    await dataSource.manager.query(
      `UPDATE subscription_plan SET price = $2, features = $3::jsonb, name = $4 WHERE code = $1`,
      [
        'PLUS_MONTHLY',
        79000,
        JSON.stringify({
          max_recipients: 80,
          daily_free_spins: 5,
          bonus_coins: 500,
        }),
        'Gói GiftMatch Plus (Giá Mới 79K)',
      ],
    );

    // 3. Kiểm tra GET /api/v1/payments/:paymentId/receipt vẫn giữ nguyên snapshot lịch sử (49,000 VND, +10% VAT = 53,900 VND, maxRecipients = 50)
    const receiptRes = await request(app.getHttpServer())
      .get(`/api/v1/payments/${orderCode620}/receipt`)
      .set('Authorization', userJwt(620));
    expect(receiptRes.status).toBe(200);
    const receipt = receiptRes.body as PaymentReceiptResponseDto;
    expect(receipt.amount).toBe(53900);
    expect(receipt.originalAmount).toBe(49000);
    expect(receipt.vatRate).toBe(0.1);
    expect(receipt.vatAmount).toBe(4900);
    expect(receipt.planSnapshot.price).toBe(49000);
    expect(receipt.planSnapshot.planName).toBe('Gói GiftMatch Plus (Tháng)');
    expect(receipt.planSnapshot.features.maxRecipients).toBe(50);

    // 4. Kiểm tra GET /api/v1/payments/history vẫn giữ nguyên snapshot 49,000 VND
    const historyRes = await request(app.getHttpServer())
      .get('/api/v1/payments/history')
      .set('Authorization', userJwt(620));
    expect(historyRes.status).toBe(200);
    const historyItem = (historyRes.body as PaymentHistoryResponseDto).items[0];
    expect(historyItem?.planSnapshot.price).toBe(49000);
    expect(historyItem?.planSnapshot.features.maxRecipients).toBe(50);

    // 5. Kiểm tra GET /api/v1/payments/:paymentId/status và GET /api/v1/subscriptions/checkout/:orderId
    const statusRes = await request(app.getHttpServer())
      .get(`/api/v1/payments/${orderCode620}/status?reconcile=false`)
      .set('Authorization', userJwt(620));
    expect(statusRes.status).toBe(200);
    const statusBody = statusRes.body as PaymentStatusResponseDto;
    expect(statusBody.returnUrlGrantsEntitlement).toBe(false);
    expect(statusBody.planSnapshot.price).toBe(49000);

    const checkoutOrderRes = await request(app.getHttpServer())
      .get(`/api/v1/subscriptions/checkout/${orderCode620}?reconcile=false`)
      .set('Authorization', userJwt(620));
    expect(checkoutOrderRes.status).toBe(200);
    expect(
      (checkoutOrderRes.body as CheckoutOrderDetailResponseDto).planSnapshot
        .price,
    ).toBe(49000);

    // 6. Kiểm tra RBAC & Admin view GET /api/v1/admin/payments/:paymentId
    const userForbiddenAdminRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/payments/${orderCode620}`)
      .set('Authorization', userJwt(620));
    expect(userForbiddenAdminRes.status).toBe(403);

    const adminDetailRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/payments/${orderCode620}`)
      .set('Authorization', adminJwt());
    expect(adminDetailRes.status).toBe(200);
    const adminDetail = adminDetailRes.body as AdminPaymentDetailResponseDto;
    expect(adminDetail.planSnapshot.price).toBe(49000);
    expect(adminDetail.liveCatalogPlan.snapshotPrice).toBe(49000);
    expect(adminDetail.liveCatalogPlan.currentCatalogPrice).toBe(79000);
    expect(adminDetail.liveCatalogPlan.priceChangedSinceSnapshot).toBe(true);
    expect(adminDetail.svc1Sync.tierSyncStatus).toBe('SYNCED');
    expect(adminDetail.svc1Sync.outboxEvents.length).toBeGreaterThanOrEqual(1);
    expect(adminDetail.signedCallbacks.length).toBeGreaterThanOrEqual(1);
  });
});
