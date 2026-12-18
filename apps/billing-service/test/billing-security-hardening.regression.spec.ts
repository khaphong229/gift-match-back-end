import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExecutionContext, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BillingAuthModule } from '../src/common/auth/billing-auth.module';
import { BillingRequest } from '../src/common/guards/billing-request.type';
import { WebhookSignatureGuard } from '../src/common/guards/webhook-signature.guard';
import { BillingConfig } from '../src/config/billing-config.type';
import { buildSecurityConfig } from '../src/config/security.config';
import { BillingIntegrationRepository } from '../src/modules/integration/billing-integration.repository';
import { BillingMonitoringService } from '../src/modules/integration/billing-monitoring.service';
import { DurableOutboxService } from '../src/modules/integration/durable-outbox.service';
import { BillingDistributedLockService } from '../src/modules/jobs/billing-distributed-lock.service';
import { BillingJobsRepository } from '../src/modules/jobs/billing-jobs.repository';
import { BillingJobsService } from '../src/modules/jobs/billing-jobs.service';
import { PayosPaymentGatewayAdapter } from '../src/modules/payments/adapters/payos-payment-gateway.adapter';
import { PayosPayoutAdapter } from '../src/modules/payments/adapters/payos-payout.adapter';
import { BillingPaymentProviderAdapter } from '../src/modules/subscription/payment-provider.adapter';
import { SubscriptionService } from '../src/modules/subscription/subscription.service';
import { BankAccountVerificationService } from '../src/modules/wallet/bank-account-verification.service';
import { CloudinaryVideoService } from '../src/modules/wallet/cloudinary/cloudinary-video.service';
import { WalletModule } from '../src/modules/wallet/wallet.module';
import { WalletRepository } from '../src/modules/wallet/wallet.repository';
import { WalletService } from '../src/modules/wallet/wallet.service';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  signPayosPaymentWebhookRequest,
  TEST_PAYOS_CHECKSUM_KEY,
  USER_7,
  vietnamNow,
} from './billing-test-app';

const TEST_AES_KEY_HEX =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Billing Security & Financial Hardening Regressions (SVC-5)', () => {
  describe('H-01: Local withdrawal bill image isolation & Admin-only access', () => {
    let tempRoot: string;

    beforeEach(async () => {
      tempRoot = await mkdtemp(join(tmpdir(), 'billing-bill-test-'));
    });

    afterEach(async () => {
      delete process.env.BILLING_LOCAL_MEDIA_DIR;
      delete process.env.BILLING_LOCAL_WITHDRAWAL_BILLS_DIR;
      await rm(tempRoot, { recursive: true, force: true });
    });

    it('should isolate local withdrawal bills from public /videos/media and serve only to ADMIN via /admin/withdrawals/bills', async () => {
      process.env.BILLING_LOCAL_MEDIA_DIR = join(tempRoot, 'reward-videos');
      process.env.BILLING_LOCAL_WITHDRAWAL_BILLS_DIR = join(
        tempRoot,
        'withdrawal-bills',
      );

      const dataSource = createInMemoryWalletDataSource();
      const harness = await createBillingTestApp({
        imports: [BillingAuthModule, WalletModule],
        dataSource,
      });

      try {
        const cloudinaryService = harness.app.get(CloudinaryVideoService);
        const pngBytes = Buffer.from(
          '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
          'hex',
        );

        const uploaded = await cloudinaryService.uploadWithdrawalBillImage({
          buffer: pngBytes,
          mimetype: 'image/png',
          originalname: 'receipt.png',
          size: pngBytes.length,
        });

        expect(uploaded.storageDriver).toBe('LOCAL');
        expect(uploaded.billImageUrl).toContain(
          '/api/v1/admin/withdrawals/bills/wd_bill_',
        );
        expect(uploaded.billImageUrl).not.toContain('/api/v1/videos/media/');
        expect(uploaded.cloudinaryPublicId).toMatch(/^local-bill:wd_bill_/);

        const assetName = uploaded.cloudinaryPublicId.replace(
          'local-bill:',
          '',
        );
        const httpServer = harness.app.getHttpServer() as Parameters<
          typeof request
        >[0];

        // Public media endpoint MUST reject wd_bill_* assets
        const publicRes = await request(httpServer)
          .get(`/api/v1/videos/media/${assetName}`)
          .expect(400);
        expect(publicRes.body).toMatchObject({
          errorCode: 'INVALID_MEDIA_ASSET_NAME',
        });

        // Admin bill endpoint MUST reject unauthenticated & non-admin requests
        await request(httpServer)
          .get(`/api/v1/admin/withdrawals/bills/${assetName}`)
          .expect(401);

        await request(httpServer)
          .get(`/api/v1/admin/withdrawals/bills/${assetName}`)
          .set('Authorization', bearer(USER_7))
          .expect(403);

        // Admin receives private no-store image bytes
        const adminRes = await request(httpServer)
          .get(`/api/v1/admin/withdrawals/bills/${assetName}`)
          .set('Authorization', bearer(ADMIN_1))
          .expect(200);
        expect(adminRes.headers['content-type']).toContain('image/png');
        expect(adminRes.headers['cache-control']).toBe('private, no-store');
      } finally {
        await harness.app.close();
      }
    });
  });

  describe('H-02: Double payout race prevention (skipAutoPayout persistence & in-flight PayOS guard)', () => {
    it('should persist skipAutoPayout=true so background PayOS worker never dispatches manual orders, and block manual confirm while PayOS payout is active', async () => {
      const dataSource = createInMemoryWalletDataSource(
        [
          {
            user_id: USER_7.id,
            coin_balance: 500,
            locked_coin: 0,
            available_coin: 500,
            current_streak: 0,
            last_checkin_date: null,
          },
        ],
        [
          {
            id: '101',
            user_id: USER_7.id,
            amount: 500,
            balance_after: 500,
            reason_code: 'VIDEO_VIEW_REWARD',
            ref_type: 'VIDEO_VIEW_SESSION',
            ref_id: 'vid-seed-1',
            idempotency_key: 'seed-vid-h02-1',
            description: 'Thưởng xem video seed',
            created_at: new Date('2026-04-19T11:00:00.000Z'),
          },
        ],
      );

      const harness = await createBillingTestApp({
        imports: [BillingAuthModule, WalletModule],
        dataSource,
        env: {
          BILLING_MANDATE_ENCRYPTION_KEY: TEST_AES_KEY_HEX,
          BILLING_CONVERSION_ENABLED: 'true',
          BILLING_WITHDRAWABLE_POLICY_ENABLED: 'true',
          BILLING_WITHDRAWABLE_ALLOWED_SOURCES: 'VIDEO_VIEW_REWARD',
          BILLING_CONVERSION_COIN_UNIT: '1',
          BILLING_CONVERSION_VND_UNIT: '1000',
          BILLING_CONVERSION_MIN_COIN: '50',
          BILLING_CONVERSION_MAX_COIN: '10000',
          BILLING_CONVERSION_MIN_NET_VND: '10000',
          BILLING_WITHDRAWAL_COOLDOWN_SECONDS: '0',
        },
      });

      try {
        await harness.dataSource.manager.query(
          `UPDATE coin_conversion_rule
              SET withdrawable_policy_enabled = $1, allowed_withdrawable_sources = $2`,
          [true, JSON.stringify(['VIDEO_VIEW_REWARD'])],
        );

        const httpServer = harness.app.getHttpServer() as Parameters<
          typeof request
        >[0];
        const walletService = harness.app.get(WalletService);
        const walletRepository = harness.app.get(WalletRepository);
        const payosPayoutAdapter = harness.app.get(PayosPayoutAdapter);

        const bankRes = await request(httpServer)
          .post('/api/v1/wallet/bank-accounts')
          .set('Authorization', bearer(USER_7))
          .send({
            bankBIN: '970407',
            bankName: 'Techcombank',
            accountNumber: '19036889900777',
            accountName: 'NGUYEN VAN PHUC',
          })
          .expect(200);
        const bankAccountId = String(bankRes.body.id);

        const createWithdrawal = async (
          coinAmount: number,
        ): Promise<string> => {
          const quoteRes = await request(httpServer)
            .post('/api/v1/wallet/conversion/quote')
            .set('Authorization', bearer(USER_7))
            .send({ coinAmount })
            .expect(200);
          const wdRes = await request(httpServer)
            .post('/api/v1/wallet/withdrawals')
            .set('Authorization', bearer(USER_7))
            .send({
              quoteId: String(quoteRes.body.quoteId),
              bankAccountId,
            })
            .expect(200);
          return String(wdRes.body.id);
        };

        const manualWithdrawalId = await createWithdrawal(100);
        const autoWithdrawalId = await createWithdrawal(100);

        // 1. Admin approves manualWithdrawalId with skipAutoPayout=true -> persisted in payout_evidence
        const approved = await walletService.approveAdminWithdrawal(
          ADMIN_1.id,
          manualWithdrawalId,
          { reason: 'Chuyển khoản thủ công VietQR', skipAutoPayout: true },
        );
        expect(approved.status).toBe('APPROVED');
        expect(approved.payoutEvidence).toMatchObject({
          payoutMode: 'MANUAL',
          skipAutoPayout: true,
        });

        // 2. Seed an in-flight PAYOS payout transaction on autoWithdrawalId
        const now = new Date();
        await walletRepository.upsertCoinPayoutTransaction(
          harness.dataSource.manager,
          {
            id: '33333333-3333-4333-8333-333333333333',
            withdrawalId: autoWithdrawalId,
            userId: USER_7.id,
            provider: 'PAYOS',
            providerTxId: 'payos-po-inflight-1',
            amountVnd: 100000,
            status: 'PROCESSING',
            beneficiarySnapshot: { bankBIN: '970407' },
            providerPayload: { referenceId: 'ref-inflight-1' },
            errorCode: null,
            errorMessage: null,
            idempotencyKey: 'payout-auto-inflight-1',
            initiatedAt: now,
            completedAt: null,
            now,
          },
        );

        // 3. Background PayOS worker runs with autoDispatchOnApprove=true -> MUST skip manual order
        jest
          .spyOn(payosPayoutAdapter, 'isConfigured', 'get')
          .mockReturnValue(true);
        jest
          .spyOn(payosPayoutAdapter, 'autoDispatchOnApprove', 'get')
          .mockReturnValue(true);
        const executeSpy = jest.spyOn(
          walletService,
          'executeAutomaticPayosPayout',
        );
        jest.spyOn(payosPayoutAdapter, 'inquirePayout').mockResolvedValue({
          found: true,
          payoutId: 'payos-po-inflight-1',
          referenceId: 'ref-inflight-1',
          providerTxId: 'payos-po-inflight-1',
          status: 'PROCESSING',
          amount: 100000,
          errorCode: null,
          errorMessage: null,
          completedAt: null,
          rawPayload: {},
        });

        const reconcileRes = await walletService.reconcilePendingPayosPayouts({
          workerId: 'test-worker',
        });
        expect(reconcileRes.dispatchedApprovedCount).toBe(0);
        expect(executeSpy).not.toHaveBeenCalledWith(
          manualWithdrawalId,
          expect.anything(),
        );

        // 4. Manual transfer confirm MUST be blocked with 409 when PayOS payout tx is active
        const fakeBill = {
          buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          mimetype: 'image/png',
          originalname: 'bill.png',
          size: 8,
        };
        await expect(
          walletService.confirmAdminManualTransfer(
            ADMIN_1.id,
            autoWithdrawalId,
            { note: 'Cố xác nhận thủ công khi payOS đang chi' },
            fakeBill,
          ),
        ).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: expect.objectContaining({
            errorCode: 'PAYOS_PAYOUT_ALREADY_IN_PROGRESS_OR_SUCCEEDED',
          }),
        });
      } finally {
        await harness.app.close();
      }
    });
  });

  describe('H-03: Outbox stale PROCESSING lease reclaim', () => {
    it('should reclaim expired PROCESSING outbox rows while skipping actively leased PROCESSING rows', async () => {
      const dataSource = createInMemoryWalletDataSource();
      const repo = new BillingIntegrationRepository();
      const t0 = new Date('2026-12-09T10:00:00.000Z');

      const staleRow = await repo.enqueueDurableOutboxEvent(
        dataSource.manager,
        {
          aggregateType: 'USER_SUBSCRIPTION',
          aggregateId: '101',
          eventType: 'SVC1_SUBSCRIPTION_TIER_SYNC',
          destination: 'user-service',
          payload: { userId: 7, tier: 'PRO' },
          dedupeKey: 'stale-key-1',
          now: t0,
        },
      );
      const activeRow = await repo.enqueueDurableOutboxEvent(
        dataSource.manager,
        {
          aggregateType: 'USER_SUBSCRIPTION',
          aggregateId: '102',
          eventType: 'SVC1_SUBSCRIPTION_TIER_SYNC',
          destination: 'user-service',
          payload: { userId: 8, tier: 'PRO' },
          dedupeKey: 'active-key-1',
          now: t0,
        },
      );

      // Claim staleRow with short 5s lease (simulating crashed worker)
      const firstClaim = await repo.claimDueOutboxEvents(dataSource.manager, {
        workerId: 'crashed-worker',
        now: t0,
        leaseDurationMs: 5_000,
        batchSize: 1,
      });
      expect(firstClaim.map((r) => r.id)).toEqual([staleRow.id]);

      // Claim activeRow with long 120s lease (healthy worker still running)
      const secondClaim = await repo.claimDueOutboxEvents(dataSource.manager, {
        workerId: 'healthy-worker',
        now: t0,
        leaseDurationMs: 120_000,
        batchSize: 1,
      });
      expect(secondClaim.map((r) => r.id)).toEqual([activeRow.id]);

      // 30s later: staleRow's 5s lease expired (still PROCESSING), activeRow's 120s lease still valid
      const tAfter30s = new Date(t0.getTime() + 30_000);
      const reclaimed = await repo.claimDueOutboxEvents(dataSource.manager, {
        workerId: 'recovery-worker',
        now: tAfter30s,
        leaseDurationMs: 30_000,
        batchSize: 10,
      });

      expect(reclaimed.map((r) => r.id)).toEqual([staleRow.id]);
      expect(reclaimed[0].locked_by).toBe('recovery-worker');
    });
  });

  describe('H-04 & M-04: PayOS EXPIRED/CANCELLED verification, orderCode preservation & NaN interval safety', () => {
    it('should return verified=true for PayOS EXPIRED and CANCELLED order statuses', async () => {
      const mockGatewayAdapter = {
        isConfigured: true,
        verifyPaymentOrder: jest
          .fn()
          .mockResolvedValueOnce({
            status: 'EXPIRED',
            providerTxId: null,
            amountPaid: 0,
            paidAt: null,
            rawPayload: { status: 'EXPIRED' },
          })
          .mockResolvedValueOnce({
            status: 'CANCELLED',
            providerTxId: null,
            amountPaid: 0,
            paidAt: null,
            rawPayload: { status: 'CANCELLED' },
          }),
      } as unknown as PayosPaymentGatewayAdapter;

      const adapter = new BillingPaymentProviderAdapter(
        undefined,
        undefined,
        mockGatewayAdapter,
      );

      const expiredRes = await adapter.verifyOrderStatus({
        orderCode: 'GM8K4P9X2A',
        payosOrderCode: 123456789,
        provider: 'PAYOS',
        expectedAmount: 53900,
        providerOrderRef: 'plink-1',
      });
      expect(expiredRes.status).toBe('EXPIRED');
      expect(expiredRes.verified).toBe(true);

      const cancelledRes = await adapter.verifyOrderStatus({
        orderCode: 'GM8K4P9X2B',
        payosOrderCode: 123456790,
        provider: 'PAYOS',
        expectedAmount: 53900,
        providerOrderRef: 'plink-2',
      });
      expect(cancelledRes.status).toBe('FAILED');
      expect(cancelledRes.verified).toBe(true);
    });

    it('should preserve full orderCode within 25-char PayOS transfer description instead of truncating it', async () => {
      const adapter = new BillingPaymentProviderAdapter();
      const result = await adapter.createPaymentLink({
        userId: USER_7.id,
        currency: 'VND',
        orderCode: 'GM8K4P9X2A',
        payosOrderCode: 987654321,
        amount: 53900,
        provider: 'PAYOS',
        planCode: 'PRO_ANNUAL_ENTERPRISE',
        planName: 'Gói Pro Cao Cấp 12 Tháng',
        returnUrl: 'https://giftmatch.vn/billing/return',
        cancelUrl: 'https://giftmatch.vn/billing/cancel',
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      });

      const desc = result.transferContent ?? '';
      expect(desc.length).toBeLessThanOrEqual(25);
      expect(desc).toContain('GM8K4P9X2A');
    });

    it('should guard background job intervals against NaN env values', async () => {
      const origWorkers = process.env.BILLING_BACKGROUND_WORKERS_ENABLED;
      const origPoll = process.env.BILLING_OUTBOX_POLL_INTERVAL_MS;
      const capturedIntervals: number[] = [];
      const setIntervalSpy = jest
        .spyOn(global, 'setInterval')
        .mockImplementation((_cb, ms) => {
          capturedIntervals.push(Number(ms));
          return {
            unref: jest.fn(),
          } as unknown as ReturnType<typeof setInterval>;
        });

      try {
        process.env.BILLING_BACKGROUND_WORKERS_ENABLED = 'true';
        process.env.BILLING_OUTBOX_POLL_INTERVAL_MS = 'not-a-number';

        const mockMonitoring = {
          isShuttingDown: jest.fn().mockReturnValue(false),
          setShuttingDown: jest.fn(),
        } as unknown as BillingMonitoringService;

        const jobsService = new BillingJobsService(
          {} as DataSource,
          {} as BillingDistributedLockService,
          {} as BillingJobsRepository,
          {} as BillingIntegrationRepository,
          {} as DurableOutboxService,
          mockMonitoring,
          {} as SubscriptionService,
          {} as WalletService,
        );

        jobsService.onModuleInit();

        expect(capturedIntervals).toHaveLength(7);
        for (const ms of capturedIntervals) {
          expect(Number.isFinite(ms)).toBe(true);
          expect(ms).toBeGreaterThanOrEqual(5_000);
        }
        expect(capturedIntervals[0]).toBe(30_000);

        await jobsService.onApplicationShutdown('SIGTERM');
      } finally {
        setIntervalSpy.mockRestore();
        if (origWorkers === undefined) {
          delete process.env.BILLING_BACKGROUND_WORKERS_ENABLED;
        } else {
          process.env.BILLING_BACKGROUND_WORKERS_ENABLED = origWorkers;
        }
        if (origPoll === undefined) {
          delete process.env.BILLING_OUTBOX_POLL_INTERVAL_MS;
        } else {
          process.env.BILLING_OUTBOX_POLL_INTERVAL_MS = origPoll;
        }
      }
    });
  });

  describe('H-05: Webhook replay window & production safety guards', () => {
    afterEach(() => {
      delete process.env.BILLING_WEBHOOK_ENFORCE_TIMESTAMP_WINDOW;
      delete process.env.VIETQR_SANDBOX_LOOKUP_ENABLED;
      delete process.env.PAYOS_VIETQR_FALLBACK_ENABLED;
      delete process.env.VIETQR_RECEIVER_ACCOUNT_NUMBER;
    });

    it('should reject expired and future-skewed signed webhooks when timestamp enforcement is active and allow fresh ones', () => {
      process.env.BILLING_WEBHOOK_ENFORCE_TIMESTAMP_WINDOW = 'true';
      const security = buildSecurityConfig({
        NODE_ENV: 'test',
        PAYOS_CHECKSUM_KEY: TEST_PAYOS_CHECKSUM_KEY,
        BILLING_WEBHOOK_MAX_AGE_SECONDS: '300',
        BILLING_WEBHOOK_MAX_FUTURE_SKEW_SECONDS: '120',
      });
      const configService = {
        get: (key: string) => {
          if (key === 'security') return security;
          if (key === 'app') return { isProduction: false };
          return undefined;
        },
      } as unknown as ConfigService<BillingConfig, true>;

      const reflector = {
        getAllAndOverride: () => 'PAYOS',
      } as unknown as Reflector;
      const guard = new WebhookSignatureGuard(reflector, configService);

      const makeContext = (offsetSeconds: number): ExecutionContext => {
        const signed = signPayosPaymentWebhookRequest({
          orderCode: 712345678,
          amount: 53900,
          description: 'GIFTMATCH GM8K4P9X2A',
          accountNumber: '0123456789',
          reference: 'FT-REPLAY-CHECK',
          transactionDateTime: vietnamNow(offsetSeconds),
          currency: 'VND',
          paymentLinkId: 'plink-replay',
          code: '00',
          desc: 'success',
        });
        const req = {
          headers: {},
          body: signed.body,
          rawBody: Buffer.from(signed.rawBody, 'utf8'),
          socket: { remoteAddress: '127.0.0.1' },
        } as unknown as BillingRequest;

        return {
          switchToHttp: () => ({ getRequest: () => req }),
          getHandler: () => () => undefined,
          getClass: () => class Dummy {},
        } as unknown as ExecutionContext;
      };

      // Fresh timestamp passes
      expect(guard.canActivate(makeContext(0))).toBe(true);

      // Expired (> 300s old) rejected with 401 WEBHOOK_TIMESTAMP_EXPIRED
      expect(() => guard.canActivate(makeContext(-600))).toThrow(
        expect.objectContaining({
          status: HttpStatus.UNAUTHORIZED,
          response: expect.objectContaining({
            errorCode: 'WEBHOOK_TIMESTAMP_EXPIRED',
          }),
        }),
      );

      // Future skew (> 120s ahead) rejected with 401 WEBHOOK_TIMESTAMP_FUTURE_SKEW
      expect(() => guard.canActivate(makeContext(600))).toThrow(
        expect.objectContaining({
          status: HttpStatus.UNAUTHORIZED,
          response: expect.objectContaining({
            errorCode: 'WEBHOOK_TIMESTAMP_FUTURE_SKEW',
          }),
        }),
      );
    });

    it('should block VIETQR_SANDBOX_LOOKUP_ENABLED and placeholder PAYOS_VIETQR_FALLBACK_ENABLED in production', async () => {
      const origNodeEnv = process.env.NODE_ENV;
      const origClientId = process.env.VIETQR_CLIENT_ID;
      const origApiKey = process.env.VIETQR_API_KEY;
      const origLookupClientId = process.env.VIETQR_LOOKUP_CLIENT_ID;
      const origLookupApiKey = process.env.VIETQR_LOOKUP_API_KEY;
      try {
        process.env.NODE_ENV = 'production';
        delete process.env.VIETQR_CLIENT_ID;
        delete process.env.VIETQR_API_KEY;
        delete process.env.VIETQR_LOOKUP_CLIENT_ID;
        delete process.env.VIETQR_LOOKUP_API_KEY;
        process.env.VIETQR_SANDBOX_LOOKUP_ENABLED = 'true';
        process.env.PAYOS_VIETQR_FALLBACK_ENABLED = 'true';
        process.env.VIETQR_RECEIVER_ACCOUNT_NUMBER = '0000123456789';

        const verifier = new BankAccountVerificationService();
        await expect(
          verifier.inquireAccountHolder({
            bankBin: '970422',
            accountNumber: '1234567890',
            fallbackAccountNameHint: 'NGUYEN VAN A',
          }),
        ).rejects.toMatchObject({
          status: HttpStatus.SERVICE_UNAVAILABLE,
          response: expect.objectContaining({
            errorCode: 'BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED',
          }),
        });

        const adapter = new BillingPaymentProviderAdapter();
        await expect(
          adapter.createPaymentLink({
            userId: USER_7.id,
            currency: 'VND',
            orderCode: 'GM9A8B7C6D',
            payosOrderCode: 112233445,
            amount: 53900,
            provider: 'PAYOS',
            planCode: 'PRO_MONTHLY',
            returnUrl: 'https://giftmatch.vn/billing/return',
            cancelUrl: 'https://giftmatch.vn/billing/cancel',
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
          }),
        ).rejects.toMatchObject({
          status: HttpStatus.SERVICE_UNAVAILABLE,
          response: expect.objectContaining({
            errorCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
          }),
        });
      } finally {
        process.env.NODE_ENV = origNodeEnv;
        if (origClientId !== undefined)
          process.env.VIETQR_CLIENT_ID = origClientId;
        if (origApiKey !== undefined) process.env.VIETQR_API_KEY = origApiKey;
        if (origLookupClientId !== undefined)
          process.env.VIETQR_LOOKUP_CLIENT_ID = origLookupClientId;
        if (origLookupApiKey !== undefined)
          process.env.VIETQR_LOOKUP_API_KEY = origLookupApiKey;
      }
    });
  });
});
