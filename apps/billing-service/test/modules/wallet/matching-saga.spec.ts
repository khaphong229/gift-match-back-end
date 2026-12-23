import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
import request from 'supertest';
import { ResilientHttpService } from '@app/common';
import { MatchingController } from '../../../../matching-service/src/matching.controller';
import { createInMemoryMatchingService } from '../../../../matching-service/src/modules/matching/tests/in-memory-matching.helper';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  MATCHING_SERVICE_HEADERS,
  USER_7,
  USER_SERVICE_HEADERS,
} from '../../billing-test-app';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';

describe('Matching Saga Deduct/Refund (M10 <-> SVC-3 contract & invariants)', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const dataSource = createInMemoryWalletDataSource([
      {
        user_id: 1,
        coin_balance: 120,
        locked_coin: 0,
        available_coin: 120,
        current_streak: 2,
        last_checkin_date: null,
      },
      {
        user_id: 2,
        coin_balance: 15,
        locked_coin: 0,
        available_coin: 15,
        current_streak: 0,
        last_checkin_date: null,
      },
    ]);
    const testApp = await createBillingTestApp({
      imports: [BillingAuthModule, WalletModule],
      dataSource,
    });
    app = testApp.app;
  });

  afterEach(async () => {
    await app.close();
  });

  it('should keep matching.controller.spec contract end-to-end (SVC-3 MatchingController <-> SVC-5 Billing HTTP)', async () => {
    const server = app.getHttpServer();
    const bridgeHttp = new ResilientHttpService();

    // Kết nối trực tiếp MatchingController (SVC-3) vào HTTP server thật của Billing (SVC-5)
    jest.spyOn(bridgeHttp, 'request').mockImplementation(async (opts) => {
      if (opts.url.endsWith('/api/v1/wallet/deduct')) {
        const res = await request(server)
          .post('/api/v1/wallet/deduct')
          .set(MATCHING_SERVICE_HEADERS)
          .send(opts.body as Record<string, unknown>);
        if (res.status >= 400) {
          throw new Error(`Billing deduct failed: ${res.status}`);
        }
        return {
          data: res.body,
          telemetry: {
            serviceName: 'billing-service',
            attempts: 1,
            durationMs: 2,
            circuitState: 'CLOSED',
          },
        };
      }
      if (opts.url.endsWith('/api/v1/wallet/refund')) {
        const res = await request(server)
          .post('/api/v1/wallet/refund')
          .set(MATCHING_SERVICE_HEADERS)
          .send(opts.body as Record<string, unknown>);
        if (res.status >= 400) {
          throw new Error(`Billing refund failed: ${res.status}`);
        }
        return {
          data: res.body,
          telemetry: {
            serviceName: 'billing-service',
            attempts: 1,
            durationMs: 2,
            circuitState: 'CLOSED',
          },
        };
      }
      if (opts.url.includes('/api/v1/recipients/')) {
        return {
          data: {
            id: 1,
            name: 'Mẹ',
            interestSlugs: ['tra-thao-moc'],
            avoidSlugs: [],
            giftedProductIds: [],
          },
          telemetry: {
            serviceName: 'user-service',
            attempts: 1,
            durationMs: 2,
            circuitState: 'CLOSED',
          },
        };
      }
      if (opts.url.endsWith('/api/v1/internal/products/candidates')) {
        const body = opts.body as { simulateFail?: boolean };
        if (body?.simulateFail) {
          throw new ServiceUnavailableException('SVC-2 Catalog Down');
        }
        return {
          data: {
            items: [
              {
                id: 101,
                name: 'Trà Thảo Mộc',
                price: 500000,
                customMeaningText: 'Chúc sức khoẻ',
                tagSlugs: ['tra-thao-moc'],
                meaningSlugs: ['suc-khoe'],
                clickCount: 10,
              },
            ],
          },
          telemetry: {
            serviceName: 'catalog-service',
            attempts: 1,
            durationMs: 2,
            circuitState: 'CLOSED',
          },
        };
      }
      throw new Error(`Unexpected URL: ${opts.url}`);
    });

    const matchingController = new MatchingController(
      createInMemoryMatchingService(bridgeHttp),
    );

    // 1. Luồng Saga lỗi ở bước SVC-2 -> tự động gọi POST /api/v1/wallet/refund (không gửi reasonCode) và hoàn lại 10 Coin
    await expect(
      matchingController.createMatchingSession({
        userId: 1,
        recipientId: 1,
        relationship: 'MOTHER',
        budgetMin: 200000,
        budgetMax: 1000000,
        useCoinBoost: true,
        simulateCatalogFailure: true,
      }),
    ).rejects.toThrow(ServiceUnavailableException);

    const walletAfterCompensation = await request(server)
      .get('/api/v1/wallet')
      .set('authorization', bearer(ADMIN_1));
    expect(walletAfterCompensation.status).toBe(200);
    expect(walletAfterCompensation.body.coinBalance).toBe(120);
    expect(walletAfterCompensation.body.ledgers).toHaveLength(2);
    expect(walletAfterCompensation.body.ledgers[0].amount).toBe(-10);
    expect(walletAfterCompensation.body.ledgers[1].amount).toBe(10);

    // 2. Luồng Saga thành công -> trừ 10 Coin (120 -> 110)
    const completedSession = await matchingController.createMatchingSession({
      userId: 1,
      recipientId: 1,
      relationship: 'MOTHER',
      budgetMin: 200000,
      budgetMax: 1000000,
      useCoinBoost: true,
      simulateCatalogFailure: false,
    });
    expect(completedSession.status).toBe('COMPLETED');
    expect(completedSession.walletTxRef).toBe('3');

    const walletAfterSuccess = await request(server)
      .get('/api/v1/wallet')
      .set('authorization', bearer(ADMIN_1));
    expect(walletAfterSuccess.body.coinBalance).toBe(110);
  });

  it('should reject over-refund and refund without original deduction while supporting partial refunds up to debited amount', async () => {
    const server = app.getHttpServer();

    // 1. Hoàn Coin cho refId chưa từng bị trừ -> 409 ORIGINAL_DEDUCTION_NOT_FOUND
    const noDebitRefund = await request(server)
      .post('/api/v1/wallet/refund')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        userId: 1,
        amount: 10,
        refId: 'ms-never-deducted',
        idempotencyKey: 'refund-never-deducted',
      });
    expect(noDebitRefund.status).toBe(409);
    expect(noDebitRefund.body).toMatchObject({
      errorCode: 'ORIGINAL_DEDUCTION_NOT_FOUND',
      refId: 'ms-never-deducted',
      debited: 0,
      refunded: 0,
      maxRefundable: 0,
    });

    // 2. Trừ 10 Coin cho phiên ms-over-1
    const deductRes = await request(server)
      .post('/api/v1/wallet/deduct')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        userId: 1,
        amount: 10,
        reasonCode: 'MATCHING_DEDUCT',
        refId: 'ms-over-1',
        idempotencyKey: 'saga-match-ms-over-1',
      });
    expect(deductRes.status).toBe(200);
    expect(deductRes.body).toEqual({
      ledgerId: 1,
      balanceAfter: 110,
      idempotentReplay: false,
    });

    // 3. Hoàn vượt số đã trừ (yêu cầu hoàn 15 > 10) -> 409 REFUND_EXCEEDS_DEBIT
    const overRefund = await request(server)
      .post('/api/v1/wallet/refund')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        userId: 1,
        amount: 15,
        refId: 'ms-over-1',
        idempotencyKey: 'refund-over-15',
      });
    expect(overRefund.status).toBe(409);
    expect(overRefund.body).toMatchObject({
      errorCode: 'REFUND_EXCEEDS_DEBIT',
      refId: 'ms-over-1',
      debited: 10,
      refunded: 0,
      maxRefundable: 10,
    });

    // 4. Hoàn một phần (6 Coin), sau đó cố hoàn thêm 5 Coin (> maxRefundable = 4) -> 409
    const partial1 = await request(server)
      .post('/api/v1/wallet/refund')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        userId: 1,
        amount: 6,
        refId: 'ms-over-1',
        idempotencyKey: 'refund-part-1',
      });
    expect(partial1.status).toBe(200);
    expect(partial1.body).toEqual({
      ledgerId: 2,
      balanceAfter: 116,
      compensated: true,
    });

    const partialOver = await request(server)
      .post('/api/v1/wallet/refund')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        userId: 1,
        amount: 5,
        refId: 'ms-over-1',
        idempotencyKey: 'refund-part-over',
      });
    expect(partialOver.status).toBe(409);
    expect(partialOver.body).toMatchObject({
      errorCode: 'REFUND_EXCEEDS_DEBIT',
      debited: 10,
      refunded: 6,
      maxRefundable: 4,
    });
  });

  it('should never refund twice or deduct the same business ref twice, and return HTTP 200 on idempotent replay', async () => {
    const server = app.getHttpServer();

    const deductBody = {
      userId: 2,
      amount: 10,
      reasonCode: 'MATCHING_DEDUCT',
      refId: 'ms-unique-ref-1',
      idempotencyKey: 'saga-match-ms-unique-ref-1',
    };

    // 1. Trừ lần đầu -> 200, idempotentReplay: false
    const firstDeduct = await request(server)
      .post('/api/v1/wallet/deduct')
      .set(MATCHING_SERVICE_HEADERS)
      .send(deductBody);
    expect(firstDeduct.status).toBe(200);
    expect(firstDeduct.body).toEqual({
      ledgerId: 1,
      balanceAfter: 5,
      idempotentReplay: false,
    });

    // 2. Replay cùng idempotencyKey -> 200, idempotentReplay: true, không trừ thêm
    const replayDeduct = await request(server)
      .post('/api/v1/wallet/deduct')
      .set(MATCHING_SERVICE_HEADERS)
      .send(deductBody);
    expect(replayDeduct.status).toBe(200);
    expect(replayDeduct.body).toEqual({
      ledgerId: 1,
      balanceAfter: 5,
      idempotentReplay: true,
    });

    // 3. Cố trừ lần 2 cho CÙNG refId (cuando đủ số dư, ví dụ trừ 5) bằng idempotencyKey MỚI -> 409 DUPLICATE_DEDUCTION_REF
    const duplicateRefDeduct = await request(server)
      .post('/api/v1/wallet/deduct')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        userId: 2,
        amount: 5,
        reasonCode: 'MATCHING_DEDUCT',
        refId: 'ms-unique-ref-1',
        idempotencyKey: 'saga-match-ms-unique-ref-1-new-key',
      });
    expect(duplicateRefDeduct.status).toBe(409);
    expect(duplicateRefDeduct.body.errorCode).toBe('DUPLICATE_DEDUCTION_REF');

    // 4. Thiếu Coin (cần 10 nhưng còn 5) -> 400 INSUFFICIENT_COIN_BALANCE
    const insufficientDeduct = await request(server)
      .post('/api/v1/wallet/deduct')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        userId: 2,
        amount: 10,
        reasonCode: 'MATCHING_DEDUCT',
        refId: 'ms-unique-ref-2',
        idempotencyKey: 'saga-match-ms-unique-ref-2',
      });
    expect(insufficientDeduct.status).toBe(400);
    expect(insufficientDeduct.body).toMatchObject({
      errorCode: 'INSUFFICIENT_COIN_BALANCE',
      coinBalance: 5,
      requiredAmount: 10,
    });

    // 5. Hoàn Coin lần đầu (chỉ gửi 4 trường userId, amount, refId, idempotencyKey) -> compensated: true
    const refundBody = {
      userId: 2,
      amount: 10,
      refId: 'ms-unique-ref-1',
      idempotencyKey: 'refund-saga-match-ms-unique-ref-1',
    };
    const firstRefund = await request(server)
      .post('/api/v1/wallet/refund')
      .set(MATCHING_SERVICE_HEADERS)
      .send(refundBody);
    expect(firstRefund.status).toBe(200);
    expect(firstRefund.body).toEqual({
      ledgerId: 2,
      balanceAfter: 15,
      compensated: true,
    });

    // 6. Replay cùng idempotencyKey -> 200, idempotentReplay: true, số dư giữ nguyên 15
    const replayRefund = await request(server)
      .post('/api/v1/wallet/refund')
      .set(MATCHING_SERVICE_HEADERS)
      .send(refundBody);
    expect(replayRefund.status).toBe(200);
    expect(replayRefund.body).toEqual({
      ledgerId: 2,
      balanceAfter: 15,
      idempotentReplay: true,
    });

    // 7. Cố hoàn lần 2 bằng idempotencyKey MỚI -> 409 REFUND_EXCEEDS_DEBIT
    const secondRefundNewKey = await request(server)
      .post('/api/v1/wallet/refund')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        ...refundBody,
        idempotencyKey: 'refund-saga-match-ms-unique-ref-1-second-key',
      });
    expect(secondRefundNewKey.status).toBe(409);
    expect(secondRefundNewKey.body).toMatchObject({
      errorCode: 'REFUND_EXCEEDS_DEBIT',
      debited: 10,
      refunded: 10,
      maxRefundable: 0,
    });

    // 8. Chặn FE (User/Admin JWT) hoặc service không đúng quyền gọi deduct/refund
    const feDeduct = await request(server)
      .post('/api/v1/wallet/deduct')
      .set('authorization', bearer(USER_7))
      .send(deductBody);
    expect(feDeduct.status).toBe(401);

    const feRefund = await request(server)
      .post('/api/v1/wallet/refund')
      .set('authorization', bearer(ADMIN_1))
      .send(refundBody);
    expect(feRefund.status).toBe(401);

    const wrongServiceRefund = await request(server)
      .post('/api/v1/wallet/refund')
      .set(USER_SERVICE_HEADERS)
      .send(refundBody);
    expect(wrongServiceRefund.status).toBe(403);
    expect(wrongServiceRefund.body.errorCode).toBe('SERVICE_NOT_ALLOWED');
  });
});
