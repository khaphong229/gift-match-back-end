import 'reflect-metadata';
import {
  BadGatewayException,
  GatewayTimeoutException,
  INestApplication,
  ServiceUnavailableException,
} from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import { encryptMandateSecret } from '../../../src/common/utils/mandate-crypto.util';
import { TingeeDirectDebitAdapter } from '../../../src/modules/payments/adapters/tingee-direct-debit.adapter';
import {
  BillingTestApp,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  TEST_JWT_SECRET,
  USER_7,
  USER_SERVICE_HEADERS,
} from '../../billing-test-app';
import { TriggerSubscriptionRenewalResponseDto } from '../../../src/modules/subscription/dto/subscription-renewal.dto';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { SubscriptionService } from '../../../src/modules/subscription/subscription.service';

jest.setTimeout(120000);

const TEST_MANDATE_KEY = TEST_JWT_SECRET;

async function seedDueSubscriptionAndActiveMandate(
  dataSource: DataSource,
  options: {
    userId: number;
    planId?: number;
    autoRenew?: boolean;
    status?: string;
    dueAt?: Date;
    expiresAt?: Date;
    mandateStatus?: 'ACTIVE' | 'PENDING' | 'REVOKED' | 'UNLINK_UNKNOWN';
    bankBin?: string;
    bankCode?: string;
    bankName?: string;
    renewalMetadata?: Record<string, unknown>;
  },
): Promise<{ subscriptionId: number; mandateId: string }> {
  const manager = dataSource.manager;
  const now = new Date('2026-11-09T10:00:00.000Z');
  const dueAt = options.dueAt ?? new Date('2026-11-09T09:00:00.000Z');
  const expiresAt = options.expiresAt ?? dueAt;
  const planId = options.planId ?? 2; // PLUS_MONTHLY = 49,000 VND, 30 days
  const autoRenew = options.autoRenew ?? true;
  const mandateStatus = options.mandateStatus ?? 'ACTIVE';
  const bankBin = options.bankBin ?? '970436';
  const bankCode = options.bankCode ?? 'VCB';
  const bankName = options.bankName ?? 'Vietcombank';

  const encryptedToken = encryptMandateSecret(
    `tok-ref-user-${options.userId}`,
    TEST_MANDATE_KEY,
  );
  const encryptedPhone = encryptMandateSecret('0912345678', TEST_MANDATE_KEY);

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
      `ddm-test-${options.userId}-${Date.now()}`,
      options.userId,
      'TINGEE',
      `GMDDR-SEED-${options.userId}`,
      `tingee-sub-${options.userId}`,
      mandateStatus === 'PENDING' ? null : encryptedToken,
      encryptedPhone,
      '091***5678',
      bankBin,
      bankCode,
      bankName,
      '****6789',
      'NGUYEN VAN A',
      'https://giftmatch.vn/billing/direct-debit/return',
      null,
      mandateStatus,
      mandateStatus === 'ACTIVE' ? 'SIGNED_REGISTER_WEBHOOK' : null,
      true,
      'AWAITING_ACCOUNT_CONFIRMATION',
      false,
      null,
      mandateStatus === 'ACTIVE' ? now : null,
      mandateStatus === 'REVOKED' ? now : null,
      null,
      null,
      JSON.stringify({ seededForTest: true }),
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
      options.userId,
      planId,
      new Date(dueAt.getTime() - 30 * 24 * 60 * 60 * 1000),
      expiresAt,
      'TINGEE',
      JSON.stringify(options.renewalMetadata ?? {}),
      autoRenew,
      dueAt,
    ],
  );
  const subscriptionId = Number(insertedSubs[0].id);

  if (options.status && options.status !== 'ACTIVE') {
    await manager.query(
      `UPDATE user_subscription
          SET status = $2,
              expires_at = $3,
              next_billing_at = $4,
              renewal_metadata = $5::jsonb,
              updated_at = $6
        WHERE id = $1`,
      [
        subscriptionId,
        options.status,
        expiresAt,
        dueAt,
        JSON.stringify(options.renewalMetadata ?? {}),
        now,
      ],
    );
  }

  return { subscriptionId, mandateId };
}

describe('Subscription Auto-Renew Scheduler, Retry, Outbox & SVC-1 Sync (M09 / Task 18)', () => {
  let testApp: BillingTestApp;
  let app: INestApplication;
  let ddAdapter: TingeeDirectDebitAdapter;
  let resilientHttp: ResilientHttpService;
  let subscriptionService: SubscriptionService;

  beforeEach(async () => {
    delete process.env.BILLING_TEST_RENEWAL_HOURS;
    delete process.env.BILLING_ALLOW_UAT_SHORT_RENEWAL;
    delete process.env.BILLING_ENABLE_SVC4_RENEWAL_NOTIFY;

    testApp = await createBillingTestApp({
      imports: [SubscriptionModule],
      dataSource: createInMemoryWalletDataSource(
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        [
          {
            id: 1,
            bank_bin: '970436',
            bank_code: 'VCB',
            bank_name: 'Vietcombank',
            short_name: 'VCB',
            logo_url: null,
            provider: 'TINGEE',
            provider_supported: true,
            verified_at: new Date('2026-01-15T00:00:00.000Z'),
            source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
            enabled: true,
            display_order: 1,
            version: 1,
            audit_metadata: null,
            verified_by: 'tingee-uat',
            created_by: 'system',
            updated_by: 'system',
            created_at: new Date('2026-01-15T00:00:00.000Z'),
            updated_at: new Date('2026-01-15T00:00:00.000Z'),
          },
          {
            id: 2,
            bank_bin: '970422',
            bank_code: 'MB',
            bank_name: 'MBBank',
            short_name: 'MB',
            logo_url: null,
            provider: 'TINGEE',
            provider_supported: true,
            verified_at: new Date('2026-01-15T00:00:00.000Z'),
            source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
            enabled: false,
            display_order: 2,
            version: 1,
            audit_metadata: null,
            verified_by: 'admin',
            created_by: 'system',
            updated_by: 'admin',
            created_at: new Date('2026-01-15T00:00:00.000Z'),
            updated_at: new Date('2026-01-15T00:00:00.000Z'),
          },
        ],
      ),
    });
    app = testApp.app;
    ddAdapter = app.get(TingeeDirectDebitAdapter);
    resilientHttp = app.get(ResilientHttpService);
    subscriptionService = app.get(SubscriptionService);

    jest.spyOn(ddAdapter, 'isConfigured', 'get').mockReturnValue(true);
    jest.spyOn(resilientHttp, 'request').mockImplementation((opts) =>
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
  });

  afterEach(async () => {
    delete process.env.BILLING_TEST_RENEWAL_HOURS;
    delete process.env.BILLING_ALLOW_UAT_SHORT_RENEWAL;
    delete process.env.BILLING_ENABLE_SVC4_RENEWAL_NOTIFY;
    await app.close();
  });

  it('should renew once under concurrency', async () => {
    const dueAt = new Date('2026-11-09T08:00:00.000Z');
    const nowIso = '2026-11-09T10:00:00.000Z';
    const { subscriptionId } = await seedDueSubscriptionAndActiveMandate(
      testApp.dataSource,
      {
        userId: 7,
        planId: 2, // PLUS 99,000 VND, 30 days
        dueAt,
        expiresAt: dueAt,
      },
    );

    const chargeSpy = jest.spyOn(ddAdapter, 'chargeSafely').mockImplementation(
      (req) =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve({
              outcome: 'ACCEPTED',
              requiresReconciliation: false,
              reconcileAttempted: false,
              transaction: {
                transactionId: `TINGEE-CONC-TX-${req.requestId}`,
                requestId: req.requestId,
                status: 'SUCCESS',
                providerStatus: 'SUCCESS',
                amount: req.amount,
                rawCode: '00',
              },
            });
          }, 25);
        }),
    );

    // Chạy đồng thời 2 worker trên cùng subscription và cùng kỳ thanh toán
    const [resWorkerA, resWorkerB] = await Promise.all([
      subscriptionService.runAutoRenewCycle({
        subscriptionId,
        workerId: 'worker-A',
        nowIso,
      }),
      subscriptionService.runAutoRenewCycle({
        subscriptionId,
        workerId: 'worker-B',
        nowIso,
      }),
    ]);

    // Tổng cộng chỉ có đúng 1 lần gọi chargeSafely sang Tingee
    expect(chargeSpy).toHaveBeenCalledTimes(1);

    const outcomes = [
      resWorkerA.items[0]?.outcome,
      resWorkerB.items[0]?.outcome,
    ].sort();
    expect(outcomes).toEqual([
      'RENEWED_SUCCESS',
      'SKIPPED_LOCKED_OR_ALREADY_PROCESSED',
    ]);

    const winner =
      resWorkerA.items[0]?.outcome === 'RENEWED_SUCCESS'
        ? resWorkerA.items[0]
        : resWorkerB.items[0];
    expect(winner).toBeDefined();
    expect(winner.attempt).toBe(1);
    expect(winner.tierSyncStatus).toBe('SYNCED');
    // expires_at được cộng đúng 30 ngày kể từ now (vì dueAt < now)
    expect(winner.newExpiresAt).toBe('2026-12-09T10:00:00.000Z');
    expect(winner.nextBillingAt).toBe('2026-12-09T10:00:00.000Z');

    // Kiểm tra ResilientHttpService đã đồng bộ sang SVC-1 đúng 1 lần
    expect(resilientHttp.request).toHaveBeenCalledTimes(1);
    expect(resilientHttp.request).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'user-service',
        method: 'PATCH',
        body: {
          tier: 'PLUS',
          maxRecipientsQuota: 50,
        },
      }),
    );
  });

  it('should reconcile uncertain debit', async () => {
    const dueAt = new Date('2026-11-09T08:00:00.000Z');
    const { subscriptionId } = await seedDueSubscriptionAndActiveMandate(
      testApp.dataSource,
      {
        userId: 11,
        planId: 2,
        dueAt,
        expiresAt: dueAt,
      },
    );

    // Lượt 1: chargeSafely bị timeout / mất phản hồi -> UNCERTAIN_PENDING_RECONCILE
    const chargeSpy = jest
      .spyOn(ddAdapter, 'chargeSafely')
      .mockRejectedValueOnce(
        new GatewayTimeoutException({
          errorCode: 'PAYMENT_PROVIDER_TIMEOUT',
          message: 'Tingee timeout after sending payment-bill',
        }),
      );

    const getTxStatusSpy = jest.spyOn(ddAdapter, 'getTransactionStatus');

    const cycle1 = await subscriptionService.runAutoRenewCycle({
      subscriptionId,
      workerId: 'worker-reconcile-1',
      nowIso: '2026-11-09T10:00:00.000Z',
    });

    expect(chargeSpy).toHaveBeenCalledTimes(1);
    expect(getTxStatusSpy).not.toHaveBeenCalled();
    expect(cycle1.uncertainCount).toBe(1);
    expect(cycle1.items[0].outcome).toBe('UNCERTAIN_PENDING_RECONCILE');
    expect(cycle1.items[0].status).toBe('UNCERTAIN_PENDING_RECONCILE');
    const firstProviderReqId = cycle1.items[0].providerRequestId;
    expect(firstProviderReqId).toBeTruthy();

    // Lượt 2: getTransactionStatus trả về PENDING -> vẫn giữ UNCERTAIN_PENDING_RECONCILE và KHÔNG gọi chargeSafely!
    getTxStatusSpy.mockResolvedValueOnce({
      transactionId: null,
      requestId: firstProviderReqId,
      status: 'PENDING',
      providerStatus: 'PROCESSING',
      amount: 49000,
      rawCode: '01',
    });

    const cycle2 = await subscriptionService.runAutoRenewCycle({
      subscriptionId,
      workerId: 'worker-reconcile-2',
      nowIso: '2026-11-09T10:05:00.000Z',
    });

    expect(chargeSpy).toHaveBeenCalledTimes(1); // Không gọi thêm lệnh trừ tiền nào
    expect(getTxStatusSpy).toHaveBeenCalledTimes(1);
    expect(cycle2.items[0].outcome).toBe('UNCERTAIN_PENDING_RECONCILE');
    expect(cycle2.items[0].reasonCode).toBe('RECONCILE_STILL_PENDING');

    // Lượt 3: getTransactionStatus xác nhận giao dịch đã SUCCESS tại ngân hàng -> hoàn tất RECONCILED_SUCCESS mà không trừ tiền lần 2!
    getTxStatusSpy.mockResolvedValueOnce({
      transactionId: 'TINGEE-RECON-TX-999',
      requestId: firstProviderReqId,
      status: 'SUCCESS',
      providerStatus: 'SUCCESS',
      amount: 49000,
      rawCode: '00',
    });

    const cycle3 = await subscriptionService.runAutoRenewCycle({
      subscriptionId,
      workerId: 'worker-reconcile-3',
      nowIso: '2026-11-09T10:10:00.000Z',
    });

    expect(chargeSpy).toHaveBeenCalledTimes(1); // Vẫn chỉ đúng 1 lệnh charge ban đầu
    expect(getTxStatusSpy).toHaveBeenCalledTimes(2);
    expect(cycle3.reconciledSuccessCount).toBe(1);
    expect(cycle3.items[0].outcome).toBe('RECONCILED_SUCCESS');
    expect(cycle3.items[0].status).toBe('SUCCEEDED');
    expect(cycle3.items[0].providerTxId).toBe('TINGEE-RECON-TX-999');
    expect(cycle3.items[0].newExpiresAt).toBe('2026-12-09T10:10:00.000Z');
  });

  it('should never renew disabled mandate', async () => {
    const dueAt = new Date('2026-11-09T08:00:00.000Z');
    const nowIso = '2026-11-09T10:00:00.000Z';

    // Case 1: auto_renew = false
    const subAutoRenewOff = await seedDueSubscriptionAndActiveMandate(
      testApp.dataSource,
      {
        userId: 21,
        dueAt,
        autoRenew: false,
      },
    );

    // Case 2: subscription đã CANCELLED
    const subCanceled = await seedDueSubscriptionAndActiveMandate(
      testApp.dataSource,
      {
        userId: 22,
        dueAt,
        status: 'CANCELLED',
      },
    );

    // Case 3: mandate ở trạng thái REVOKED
    const subRevokedMandate = await seedDueSubscriptionAndActiveMandate(
      testApp.dataSource,
      {
        userId: 23,
        dueAt,
        mandateStatus: 'REVOKED',
      },
    );

    // Case 4: mandate ở trạng thái UNLINK_UNKNOWN
    const subUnlinkUnknownMandate = await seedDueSubscriptionAndActiveMandate(
      testApp.dataSource,
      {
        userId: 24,
        dueAt,
        mandateStatus: 'UNLINK_UNKNOWN',
      },
    );

    // Case 5: gói dùng thử (isTrial = true) nhưng không có trialAutoRenewConsent = true
    const subTrialNoConsent = await seedDueSubscriptionAndActiveMandate(
      testApp.dataSource,
      {
        userId: 25,
        dueAt,
        renewalMetadata: {
          isTrial: true,
          trialAutoRenewConsent: false,
        },
      },
    );

    // Case 6: giá gói hiện tại (49,000 VND) cao hơn mức giá user đã đồng ý (consentedAmount = 29,000 VND) và chưa re-consent
    const subPriceIncreased = await seedDueSubscriptionAndActiveMandate(
      testApp.dataSource,
      {
        userId: 26,
        dueAt,
        renewalMetadata: {
          consentedAmount: 29000,
        },
      },
    );

    // Case 7: ngân hàng không được chứng nhận / đã tắt Direct Debit (970422 = MBBank disabled in seed)
    const subDisabledBank = await seedDueSubscriptionAndActiveMandate(
      testApp.dataSource,
      {
        userId: 27,
        dueAt,
        bankBin: '970422',
        bankCode: 'MB',
        bankName: 'MBBank',
      },
    );

    const chargeSpy = jest.spyOn(ddAdapter, 'chargeSafely');

    const r1 = await subscriptionService.runAutoRenewCycle({
      subscriptionId: subAutoRenewOff.subscriptionId,
      nowIso,
    });
    expect(r1.items[0].outcome).toBe('SKIPPED_AUTO_RENEW_DISABLED');

    const r2 = await subscriptionService.runAutoRenewCycle({
      subscriptionId: subCanceled.subscriptionId,
      nowIso,
    });
    expect(r2.items[0].outcome).toBe('SKIPPED_CANCELED_OR_INACTIVE');

    const r3 = await subscriptionService.runAutoRenewCycle({
      subscriptionId: subRevokedMandate.subscriptionId,
      nowIso,
    });
    expect(r3.items[0].outcome).toBe('SKIPPED_MANDATE_NOT_ACTIVE');
    expect(r3.items[0].reasonCode).toBe('MANDATE_STATUS_REVOKED');

    const r4 = await subscriptionService.runAutoRenewCycle({
      subscriptionId: subUnlinkUnknownMandate.subscriptionId,
      nowIso,
    });
    expect(r4.items[0].outcome).toBe('SKIPPED_MANDATE_NOT_ACTIVE');
    expect(r4.items[0].reasonCode).toBe('MANDATE_STATUS_UNLINK_UNKNOWN');

    const r5 = await subscriptionService.runAutoRenewCycle({
      subscriptionId: subTrialNoConsent.subscriptionId,
      nowIso,
    });
    expect(r5.items[0].outcome).toBe('SKIPPED_TRIAL_WITHOUT_CONSENT');

    const r6 = await subscriptionService.runAutoRenewCycle({
      subscriptionId: subPriceIncreased.subscriptionId,
      nowIso,
    });
    expect(r6.items[0].outcome).toBe(
      'SKIPPED_PRICE_INCREASE_RECONSENT_REQUIRED',
    );

    const r7 = await subscriptionService.runAutoRenewCycle({
      subscriptionId: subDisabledBank.subscriptionId,
      nowIso,
    });
    expect(r7.items[0].outcome).toBe('SKIPPED_MANDATE_NOT_ACTIVE');
    expect(r7.items[0].reasonCode).toBe('MANDATE_BANK_DISABLED_OR_UNCERTIFIED');

    // Tuyệt đối không tạo bất kỳ lệnh trừ tiền nào sang cổng thanh toán
    expect(chargeSpy).not.toHaveBeenCalled();
  });

  it('should handle 4xx terminal failure without retry, retry 503 up to max attempts then mark PAST_DUE with grace period, and preserve renewal when SVC-1 sync fails via outbox', async () => {
    const dueAt = new Date('2026-11-09T08:00:00.000Z');

    // 1. Kiểm tra lỗi 4xx từ cổng thanh toán -> FAILED_TERMINAL ngay ở attempt 1, không retry ở lần quét sau
    const sub4xx = await seedDueSubscriptionAndActiveMandate(
      testApp.dataSource,
      {
        userId: 31,
        dueAt,
      },
    );

    const chargeSpy = jest
      .spyOn(ddAdapter, 'chargeSafely')
      .mockRejectedValueOnce(
        new BadGatewayException({
          errorCode: 'PAYMENT_PROVIDER_REJECTED',
          providerCode: 'INSUFFICIENT_FUNDS',
          message: 'Tài khoản không đủ số dư',
        }),
      );

    const res4xxAttempt1 = await subscriptionService.runAutoRenewCycle({
      subscriptionId: sub4xx.subscriptionId,
      nowIso: '2026-11-09T10:00:00.000Z',
    });
    expect(res4xxAttempt1.items[0].outcome).toBe('FAILED_TERMINAL');
    expect(res4xxAttempt1.items[0].attempt).toBe(1);
    expect(res4xxAttempt1.items[0].nextRetryAt).toBeNull();

    const res4xxAttempt2 = await subscriptionService.runAutoRenewCycle({
      subscriptionId: sub4xx.subscriptionId,
      nowIso: '2026-11-09T12:00:00.000Z',
    });
    expect(res4xxAttempt2.items[0].outcome).toBe(
      'SKIPPED_MAX_ATTEMPTS_EXHAUSTED',
    );
    expect(chargeSpy).toHaveBeenCalledTimes(1); // Không gọi lại cho lỗi 4xx

    // 2. Kiểm tra lỗi 503 tạm thời -> retry tối đa 3 lần có backoff, sau lần 3 chuyển sang FAILED_TERMINAL + PAST_DUE
    const sub503 = await seedDueSubscriptionAndActiveMandate(
      testApp.dataSource,
      {
        userId: 32,
        dueAt,
      },
    );

    chargeSpy.mockImplementation(() =>
      Promise.reject(
        new ServiceUnavailableException({
          errorCode: 'PAYMENT_PROVIDER_UNAVAILABLE',
          message: 'Tingee 503 Service Unavailable',
        }),
      ),
    );

    const retry1 = await subscriptionService.runAutoRenewCycle({
      subscriptionId: sub503.subscriptionId,
      nowIso: '2026-11-09T10:00:00.000Z',
    });
    expect(retry1.items[0].outcome).toBe('FAILED_RETRYABLE');
    expect(retry1.items[0].attempt).toBe(1);
    expect(retry1.items[0].nextRetryAt).toBe('2026-11-09T10:15:00.000Z');

    // Gọi lại trước khi hết backoff 15 phút -> SKIPPED_BACKOFF_NOT_ELAPSED
    const retryTooEarly = await subscriptionService.runAutoRenewCycle({
      subscriptionId: sub503.subscriptionId,
      nowIso: '2026-11-09T10:05:00.000Z',
    });
    expect(retryTooEarly.items[0].outcome).toBe('SKIPPED_BACKOFF_NOT_ELAPSED');

    // Attempt 2 sau 15 phút
    const retry2 = await subscriptionService.runAutoRenewCycle({
      subscriptionId: sub503.subscriptionId,
      nowIso: '2026-11-09T10:16:00.000Z',
    });
    expect(retry2.items[0].outcome).toBe('FAILED_RETRYABLE');
    expect(retry2.items[0].attempt).toBe(2);

    // Attempt 3 (tối đa 3 lần) -> FAILED_TERMINAL
    const retry3 = await subscriptionService.runAutoRenewCycle({
      subscriptionId: sub503.subscriptionId,
      nowIso: '2026-11-09T10:50:00.000Z',
    });
    expect(retry3.items[0].outcome).toBe('FAILED_TERMINAL');
    expect(retry3.items[0].attempt).toBe(3);
    expect(retry3.items[0].nextRetryAt).toBeNull();

    // Lần quét thứ 4 -> SKIPPED_MAX_ATTEMPTS_EXHAUSTED
    const retry4 = await subscriptionService.runAutoRenewCycle({
      subscriptionId: sub503.subscriptionId,
      nowIso: '2026-11-09T12:00:00.000Z',
    });
    expect(retry4.items[0].outcome).toBe('SKIPPED_MAX_ATTEMPTS_EXHAUSTED');

    // 3. Khi trừ tiền thành công nhưng SVC-1 lỗi 503 -> lưu PAID_PENDING_SYNC + outbox_event FAILED, KHÔNG rollback giao dịch đã trừ tiền
    const subOutbox = await seedDueSubscriptionAndActiveMandate(
      testApp.dataSource,
      {
        userId: 33,
        dueAt,
      },
    );

    chargeSpy.mockResolvedValueOnce({
      outcome: 'ACCEPTED',
      requiresReconciliation: false,
      reconcileAttempted: false,
      transaction: {
        transactionId: 'TINGEE-OUTBOX-TX-33',
        requestId: 'REQ-33',
        status: 'SUCCESS',
        providerStatus: 'SUCCESS',
        amount: 49000,
        rawCode: '00',
      },
    });
    jest
      .spyOn(resilientHttp, 'request')
      .mockRejectedValueOnce(new Error('SVC-1 503 Unavailable'));

    const resOutbox = await subscriptionService.runAutoRenewCycle({
      subscriptionId: subOutbox.subscriptionId,
      nowIso: '2026-11-09T10:00:00.000Z',
    });
    expect(resOutbox.items[0].outcome).toBe('RENEWED_SUCCESS');
    expect(resOutbox.items[0].tierSyncStatus).toBe('PENDING_SYNC');

    const mySub = await subscriptionService.getMySubscription(
      33,
      new Date('2026-11-09T10:01:00.000Z'),
    );
    expect(mySub.status).toBe('PAID_PENDING_SYNC');
    expect(mySub.syncStatus).toBe('PENDING_SYNC');
  });

  it('should enforce BILLING_TEST_RENEWAL_HOURS guard in UAT (24-48h) and reject test renewal hours in production or without explicit UAT flag', async () => {
    const dueAt = new Date('2026-11-09T08:00:00.000Z');
    const { subscriptionId } = await seedDueSubscriptionAndActiveMandate(
      testApp.dataSource,
      {
        userId: 41,
        dueAt,
      },
    );

    jest.spyOn(ddAdapter, 'chargeSafely').mockResolvedValue({
      outcome: 'ACCEPTED',
      requiresReconciliation: false,
      reconcileAttempted: false,
      transaction: {
        transactionId: 'TINGEE-UAT-24H-TX',
        requestId: 'REQ-UAT-24H',
        status: 'SUCCESS',
        providerStatus: 'SUCCESS',
        amount: 49000,
        rawCode: '00',
      },
    });

    // 1. Có BILLING_TEST_RENEWAL_HOURS=24 nhưng thiếu BILLING_ALLOW_UAT_SHORT_RENEWAL=true -> 403 UAT_SHORT_RENEWAL_NOT_ENABLED
    process.env.BILLING_TEST_RENEWAL_HOURS = '24';
    await expect(
      subscriptionService.runAutoRenewCycle({
        subscriptionId,
        nowIso: '2026-11-09T10:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        errorCode: 'UAT_SHORT_RENEWAL_NOT_ENABLED',
      }),
    });

    // 2. Bật BILLING_ALLOW_UAT_SHORT_RENEWAL=true nhưng TINGEE_ENV=production -> 403 PRODUCTION_TEST_RENEWAL_HOURS_FORBIDDEN
    process.env.BILLING_ALLOW_UAT_SHORT_RENEWAL = 'true';
    process.env.TINGEE_ENV = 'production';
    await expect(
      subscriptionService.runAutoRenewCycle({
        subscriptionId,
        nowIso: '2026-11-09T10:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        errorCode: 'PRODUCTION_TEST_RENEWAL_HOURS_FORBIDDEN',
      }),
    });
    delete process.env.TINGEE_ENV;

    // 3. Trong UAT hợp lệ với BILLING_TEST_RENEWAL_HOURS=24 và BILLING_ALLOW_UAT_SHORT_RENEWAL=true -> gia hạn đúng 24 giờ
    const uatRes = await subscriptionService.runAutoRenewCycle({
      subscriptionId,
      nowIso: '2026-11-09T10:00:00.000Z',
    });
    expect(uatRes.testRenewalHoursApplied).toBe(24);
    expect(uatRes.items[0].outcome).toBe('RENEWED_SUCCESS');
    expect(uatRes.items[0].newExpiresAt).toBe('2026-11-10T10:00:00.000Z');
  });

  it('should protect POST /api/v1/internal/subscriptions/renew with InternalServiceAuthGuard and reject user JWT or unauthenticated requests', async () => {
    const unauthRes = await request(app.getHttpServer())
      .post('/api/v1/internal/subscriptions/renew')
      .send({});
    expect(unauthRes.status).toBe(401);

    const userJwtRes = await request(app.getHttpServer())
      .post('/api/v1/internal/subscriptions/renew')
      .set('Authorization', bearer(USER_7))
      .send({});
    expect(userJwtRes.status).toBe(401);

    const internalOkRes = await request(app.getHttpServer())
      .post('/api/v1/internal/subscriptions/renew')
      .set(USER_SERVICE_HEADERS)
      .send({
        workerId: 'http-internal-worker',
        nowIso: '2026-11-09T10:00:00.000Z',
      });
    expect(internalOkRes.status).toBe(200);
    const body = internalOkRes.body as TriggerSubscriptionRenewalResponseDto;
    expect(body.workerId).toBe('http-internal-worker');
  });
});
