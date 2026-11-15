import request from 'supertest';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import { WalletRepository } from '../../../src/modules/wallet/wallet.repository';
import {
  ADMIN_1,
  bearer,
  BillingTestApp,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  USER_7,
} from '../../billing-test-app';

jest.setTimeout(120000);

describe('AdminWithdrawalController (Prompt 30: Auto-Reject Expired Pending Withdrawals & Race Safety)', () => {
  let ctx: BillingTestApp;

  const USER_8 = { id: 8, role: { id: 2 }, sessionId: 8 };
  const TEST_AES_KEY_HEX =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  beforeEach(async () => {
    const dataSource = createInMemoryWalletDataSource(
      [
        {
          user_id: USER_7.id,
          coin_balance: 500,
          locked_coin: 0,
          available_coin: 500,
          current_streak: 3,
          last_checkin_date: '2026-04-19',
        },
        {
          user_id: USER_8.id,
          coin_balance: 300,
          locked_coin: 0,
          available_coin: 300,
          current_streak: 1,
          last_checkin_date: '2026-04-19',
        },
      ],
      [
        {
          id: '101',
          user_id: USER_7.id,
          amount: 500,
          balance_after: 500,
          reason_code: 'VIDEO_VIEW_REWARD',
          ref_type: 'VIDEO_REWARD',
          ref_id: 'vid-session-101',
          idempotency_key: 'seed-vid-101',
          description: 'Thưởng xem video #101',
          created_at: new Date('2026-04-18T10:00:00.000Z'),
        },
        {
          id: '201',
          user_id: USER_8.id,
          amount: 300,
          balance_after: 300,
          reason_code: 'VIDEO_VIEW_REWARD',
          ref_type: 'VIDEO_REWARD',
          ref_id: 'vid-session-201',
          idempotency_key: 'seed-vid-201',
          description: 'Thưởng xem video #201',
          created_at: new Date('2026-04-19T11:00:00.000Z'),
        },
      ],
    );

    ctx = await createBillingTestApp({
      imports: [WalletModule],
      dataSource,
      env: {
        BILLING_MANDATE_ENCRYPTION_KEY: TEST_AES_KEY_HEX,
        BILLING_CONVERSION_ENABLED: 'true',
        BILLING_WITHDRAWABLE_POLICY_ENABLED: 'true',
        BILLING_WITHDRAWABLE_ALLOWED_SOURCES:
          'VIDEO_VIEW_REWARD,REFERRAL_REWARD_REFERRER',
        BILLING_CONVERSION_COIN_UNIT: '1',
        BILLING_CONVERSION_VND_UNIT: '1000',
        BILLING_CONVERSION_MIN_COIN: '50',
        BILLING_CONVERSION_MAX_COIN: '10000',
        BILLING_CONVERSION_MIN_NET_VND: '10000',
        BILLING_WITHDRAWAL_COOLDOWN_SECONDS: '0',
        BILLING_WITHDRAWAL_DAILY_MAX_COUNT: '20',
        BILLING_WITHDRAWAL_DAILY_MAX_COIN: '10000',
      },
    });

    await ctx.dataSource.manager.query(
      `UPDATE coin_conversion_rule
          SET withdrawable_policy_enabled = $1, allowed_withdrawable_sources = $2`,
      [true, JSON.stringify(['VIDEO_VIEW_REWARD', 'REFERRAL_REWARD_REFERRER'])],
    );
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  async function enableAutoRejectPolicyInAdminRule(
    afterHours = 24,
  ): Promise<void> {
    await ctx.dataSource.manager.query(
      `UPDATE coin_conversion_rule
          SET auto_reject_enabled = $1, pending_auto_reject_after_hours = $2`,
      [true, afterHours],
    );
  }

  async function createPendingWithdrawalForUser(
    user: { id: number; role: { id: number }; sessionId: number },
    coinAmount: number,
    accountNumber: string,
  ): Promise<string> {
    const httpServer = ctx.app.getHttpServer();

    const bankRes = await request(httpServer)
      .post('/api/v1/wallet/bank-accounts')
      .set('Authorization', bearer(user))
      .send({
        bankBIN: '970407',
        bankName: 'Techcombank',
        accountNumber,
        accountName: 'NGUYEN VAN PHUC',
      })
      .expect(200);
    const bankAccountId = String(bankRes.body.id);

    const quoteRes = await request(httpServer)
      .post('/api/v1/wallet/conversion/quote')
      .set('Authorization', bearer(user))
      .send({ coinAmount })
      .expect(200);
    const quoteId = String(quoteRes.body.quoteId);

    const withdrawalRes = await request(httpServer)
      .post('/api/v1/wallet/withdrawals')
      .set('Authorization', bearer(user))
      .send({
        quoteId,
        bankAccountId,
      })
      .expect(200);

    return String(withdrawalRes.body.id);
  }

  it('should auto reject pending only', async () => {
    const httpServer = ctx.app.getHttpServer();

    // 1. RBAC: USER thường gọi job auto-reject bị chặn 403 FORBIDDEN_ROLE
    const userAttempt = await request(httpServer)
      .post('/api/v1/admin/withdrawals/auto-reject-expired')
      .set('Authorization', bearer(USER_7))
      .send({})
      .expect(403);
    expect(userAttempt.body.errorCode).toBe('FORBIDDEN_ROLE');

    // 2. Fail-closed khi Admin version chưa bật auto_reject_enabled / chưa cấu hình pending_auto_reject_after_hours
    const unconfiguredRes = await request(httpServer)
      .post('/api/v1/admin/withdrawals/auto-reject-expired')
      .set('Authorization', bearer(ADMIN_1))
      .send({})
      .expect(200);
    expect(unconfiguredRes.body).toMatchObject({
      status: 'SKIPPED_POLICY_NOT_CONFIGURED',
      policyConfigured: false,
      pendingAutoRejectAfterHours: null,
      updatedCount: 0,
    });

    // 3. Bật cấu hình auto-reject theo Admin version (24 giờ)
    await enableAutoRejectPolicyInAdminRule(24);

    // Tạo 5 lệnh rút tiền:
    // - wExpiredPending: PENDING đã quá hạn
    // - wFreshPending: PENDING chưa quá hạn
    // - wApproved: APPROVED (dù có mốc thời gian cũ cũng tuyệt đối không bị auto-reject)
    // - wProcessing: PROCESSING_PAYOUT
    // - wPaid: PAID
    const wExpiredPending = await createPendingWithdrawalForUser(
      USER_7,
      100,
      '19036889900101',
    );
    const wFreshPending = await createPendingWithdrawalForUser(
      USER_7,
      80,
      '19036889900102',
    );
    const wApproved = await createPendingWithdrawalForUser(
      USER_7,
      70,
      '19036889900103',
    );
    const wProcessing = await createPendingWithdrawalForUser(
      USER_7,
      60,
      '19036889900104',
    );
    const wPaid = await createPendingWithdrawalForUser(
      USER_7,
      50,
      '19036889900105',
    );

    // Chuyển trạng thái cho wApproved, wProcessing, wPaid
    await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${wApproved}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Duyệt đơn wApproved', skipAutoPayout: true })
      .expect(200);

    await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${wProcessing}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Duyệt đơn wProcessing', skipAutoPayout: true })
      .expect(200);
    await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${wProcessing}/start-payout`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Đang chuyển khoản' })
      .expect(200);

    await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${wPaid}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Duyệt đơn wPaid', skipAutoPayout: true })
      .expect(200);
    await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${wPaid}/start-payout`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Đang chuyển khoản wPaid' })
      .expect(200);
    await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${wPaid}/mark-paid`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        bankTransferReference: 'FT26110AUTO0001',
        paidAt: '2026-04-20T12:00:00.000Z',
        evidence: { receiptCode: 'UNC-AUTO-0001' },
        reason: 'Đã thanh toán wPaid',
      })
      .expect(200);

    // Lùi thời gian hết hạn cho wExpiredPending, và cố tình lùi thời gian của cả wApproved, wProcessing, wPaid
    // để chứng minh job CHỈ chọn status = 'PENDING'
    const pastExpireAt = new Date(Date.now() - 3600 * 1000);
    const pastCreatedAt = new Date(Date.now() - 30 * 3600 * 1000);
    for (const id of [wExpiredPending, wApproved, wProcessing, wPaid]) {
      await ctx.dataSource.manager.query(
        `UPDATE coin_withdrawal_request SET pending_expire_at = $2, created_at = $3 WHERE id = $1`,
        [id, pastExpireAt, pastCreatedAt],
      );
    }

    // Kiểm tra số dư trước khi chạy job:
    // Ban đầu 500, wPaid đã trừ vĩnh viễn 50 => coin_balance = 450
    // Đang khóa: wExpiredPending(100) + wFreshPending(80) + wApproved(70) + wProcessing(60) = 310
    const walletBefore = await request(httpServer)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(walletBefore.body).toMatchObject({
      coinBalance: 450,
      lockedCoin: 310,
      availableCoin: 140,
    });

    // 4. Chạy job auto-reject
    const jobRes = await request(httpServer)
      .post('/api/v1/admin/withdrawals/auto-reject-expired')
      .set('Authorization', bearer(ADMIN_1))
      .send({ batchSize: 20 })
      .expect(200);

    expect(jobRes.body).toMatchObject({
      status: 'COMPLETED',
      configVersion: 1,
      policyConfigured: true,
      pendingAutoRejectAfterHours: 24,
      candidateCount: 1,
      updatedCount: 1,
      skippedRaceOrAlreadyProcessedCount: 0,
      errorCount: 0,
      autoRejectedIds: [wExpiredPending],
      alerts: [],
    });

    // 5. Xác minh chỉ wExpiredPending chuyển sang AUTO_REJECTED và hoàn khóa 100 coin về available_coin
    const walletAfter = await request(httpServer)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(walletAfter.body).toMatchObject({
      coinBalance: 450,
      lockedCoin: 210,
      availableCoin: 240,
    });

    const expiredDetail = await request(httpServer)
      .get(`/api/v1/admin/withdrawals/${wExpiredPending}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    expect(expiredDetail.body.status).toBe('AUTO_REJECTED');
    expect(expiredDetail.body.pendingExpireAt).toBeTruthy();
    expect(expiredDetail.body.auditTrail).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: 'AUTO_REJECTED',
          fromStatus: 'PENDING',
          actorType: 'SYSTEM_JOB',
          actorId: 'SYSTEM:WITHDRAWAL_AUTO_REJECT_JOB',
          action: 'SYSTEM_AUTO_REJECTED_EXPIRED_PENDING_WITHDRAWAL',
        }),
      ]),
    );

    // Các đơn khác giữ nguyên trạng thái
    for (const [id, expectedStatus] of [
      [wFreshPending, 'PENDING'],
      [wApproved, 'APPROVED'],
      [wProcessing, 'PROCESSING_PAYOUT'],
      [wPaid, 'PAID'],
    ] as const) {
      const detail = await request(httpServer)
        .get(`/api/v1/admin/withdrawals/${id}`)
        .set('Authorization', bearer(ADMIN_1))
        .expect(200);
      expect(detail.body.status).toBe(expectedStatus);
    }
  });

  it('should race approve/reject safely', async () => {
    const httpServer = ctx.app.getHttpServer();
    await enableAutoRejectPolicyInAdminRule(24);

    // Kịch bản A: Race giữa Admin approve và Auto-reject job tại bước CAS
    // Khi auto-reject đã đọc danh sách ứng viên PENDING nhưng Admin vừa kịp approve trước khi auto-reject thực hiện CAS:
    // Phải chỉ có 1 bên thắng (APPROVED), auto-reject phải rollback việc unlock coin để tiền vẫn khóa cho lệnh APPROVED!
    const wRaceApprove = await createPendingWithdrawalForUser(
      USER_7,
      100,
      '19036889900201',
    );
    const pastExpireAt = new Date(Date.now() - 3600 * 1000);
    await ctx.dataSource.manager.query(
      `UPDATE coin_withdrawal_request SET pending_expire_at = $2 WHERE id = $1`,
      [wRaceApprove, pastExpireAt],
    );

    const walletRepo = ctx.app.get(WalletRepository);
    const origUpdateCas =
      walletRepo.updateCoinWithdrawalStateCas.bind(walletRepo);
    let simulatedApproveInterleaving = false;

    jest
      .spyOn(walletRepo, 'updateCoinWithdrawalStateCas')
      .mockImplementationOnce(async (manager, input) => {
        if (input.toStatus === 'AUTO_REJECTED') {
          simulatedApproveInterleaving = true;
          // Giả lập Admin approve vừa thắng CAS ngay trước mặt auto-reject job
          await origUpdateCas(ctx.dataSource.manager, {
            id: input.id,
            fromStatus: 'PENDING',
            expectedVersion: input.expectedVersion,
            toStatus: 'APPROVED',
            timeline: [
              {
                status: 'APPROVED',
                fromStatus: 'PENDING',
                at: new Date().toISOString(),
                actorType: 'ADMIN',
                actorId: ADMIN_1.id,
                action: 'ADMIN_APPROVED_WITHDRAWAL',
              },
            ],
            rejectReason: null,
            reviewedByAdminId: ADMIN_1.id,
            reviewedAt: new Date(),
            completedAt: null,
            paidAt: null,
            bankTransferReference: null,
            payoutEvidence: null,
            captureLedgerId: null,
            now: new Date(),
          });
          return null;
        }
        return origUpdateCas(manager, input);
      });

    const raceApproveJobRes = await request(httpServer)
      .post('/api/v1/admin/withdrawals/auto-reject-expired')
      .set('Authorization', bearer(ADMIN_1))
      .send({})
      .expect(200);

    expect(simulatedApproveInterleaving).toBe(true);
    expect(raceApproveJobRes.body).toMatchObject({
      status: 'COMPLETED',
      candidateCount: 1,
      updatedCount: 0,
      skippedRaceOrAlreadyProcessedCount: 1,
      errorCount: 0,
    });

    // Đơn vẫn ở trạng thái APPROVED và 100 coin vẫn đang bị khóa (không bị unlock nhầm do rollback transaction)
    const afterApproveRace = await request(httpServer)
      .get(`/api/v1/admin/withdrawals/${wRaceApprove}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    expect(afterApproveRace.body.status).toBe('APPROVED');

    const walletAfterApproveRace = await request(httpServer)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(walletAfterApproveRace.body).toMatchObject({
      coinBalance: 500,
      lockedCoin: 100,
      availableCoin: 400,
    });

    // Kịch bản B: Race song song (`Promise.all`) giữa Admin reject và Auto-reject job trên đơn PENDING quá hạn
    const wRaceReject = await createPendingWithdrawalForUser(
      USER_8,
      120,
      '19036889900202',
    );
    await ctx.dataSource.manager.query(
      `UPDATE coin_withdrawal_request SET pending_expire_at = $2 WHERE id = $1`,
      [wRaceReject, pastExpireAt],
    );

    const [adminRejectRes, autoRejectRes] = await Promise.all([
      request(httpServer)
        .post(`/api/v1/admin/withdrawals/${wRaceReject}/reject`)
        .set('Authorization', bearer(ADMIN_1))
        .send({ reason: 'Admin từ chối cùng lúc với job' }),
      request(httpServer)
        .post('/api/v1/admin/withdrawals/auto-reject-expired')
        .set('Authorization', bearer(ADMIN_1))
        .send({}),
    ]);

    expect(autoRejectRes.status).toBe(200);
    expect([200, 409]).toContain(adminRejectRes.status);

    // Nếu auto-reject thắng thì Admin reject nhận 409; nếu Admin reject thắng thì auto-reject ghi nhận skippedRaceOrAlreadyProcessedCount
    if (adminRejectRes.status === 200) {
      expect(autoRejectRes.body.updatedCount).toBe(0);
    } else {
      expect([
        'INVALID_WITHDRAWAL_STATE_TRANSITION',
        'WITHDRAWAL_CONCURRENT_STATE_CONFLICT',
      ]).toContain(adminRejectRes.body.errorCode);
      expect(autoRejectRes.body.updatedCount).toBe(1);
    }

    // Dù bên nào thắng, số coin của USER_8 chỉ được mở khóa ĐÚNG 1 LẦN (available_coin = 300, locked_coin = 0)
    const user8Wallet = await request(httpServer)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_8))
      .expect(200);
    expect(user8Wallet.body).toMatchObject({
      coinBalance: 300,
      lockedCoin: 0,
      availableCoin: 300,
    });

    // Khi đơn đã ở AUTO_REJECTED (hoặc REJECTED), Admin gọi approve sau đó phải bị chặn 409
    const lateApproveRes = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${wRaceReject}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Cố duyệt sau khi đã bị từ chối', skipAutoPayout: true })
      .expect(409);
    expect(lateApproveRes.body.errorCode).toBe(
      'INVALID_WITHDRAWAL_STATE_TRANSITION',
    );
  });

  it('should unlock once after restart', async () => {
    const httpServer = ctx.app.getHttpServer();
    await enableAutoRejectPolicyInAdminRule(24);

    const wExpired1 = await createPendingWithdrawalForUser(
      USER_7,
      150,
      '19036889900301',
    );
    const pastExpireAt = new Date(Date.now() - 7200 * 1000);
    await ctx.dataSource.manager.query(
      `UPDATE coin_withdrawal_request SET pending_expire_at = $2 WHERE id = $1`,
      [wExpired1, pastExpireAt],
    );

    // 1. Giả lập Worker A đang giữ lease chưa hết hạn (multi-instance protection)
    const activeLeaseUntil = new Date(Date.now() + 60_000);
    await ctx.dataSource.manager.query(
      `INSERT INTO withdrawal_auto_reject_job_lease (
         job_name, worker_id, lease_until, last_run_at, last_updated_count, last_error_count, version, updated_at
       ) VALUES ($1, $2, $3, $4, 0, 0, 1, $4)`,
      [
        'WITHDRAWAL_PENDING_AUTO_REJECT',
        'worker-instance-a',
        activeLeaseUntil,
        new Date(),
      ],
    );

    // Worker B gọi chạy job khi lease của Worker A còn hạn -> bị skip an toàn
    const lockedRes = await request(httpServer)
      .post('/api/v1/admin/withdrawals/auto-reject-expired')
      .set('Authorization', bearer(ADMIN_1))
      .send({ workerId: 'worker-instance-b' })
      .expect(200);
    expect(lockedRes.body).toMatchObject({
      status: 'SKIPPED_LEASE_HELD_BY_ANOTHER_WORKER',
      leaseAcquired: false,
      updatedCount: 0,
    });

    // 2. Giả lập Worker A bị crash/restart và lease đã hết hạn (`lease_until <= now`)
    await ctx.dataSource.manager.query(
      `UPDATE withdrawal_auto_reject_job_lease
          SET lease_until = $3, last_run_at = $3, last_updated_count = $4, last_error_count = $5, version = version + 1, updated_at = $3
        WHERE job_name = $1 AND worker_id = $2`,
      [
        'WITHDRAWAL_PENDING_AUTO_REJECT',
        'worker-instance-a',
        new Date(Date.now() - 5000),
        0,
        0,
      ],
    );

    // Worker B tiếp quản lease sau restart và xử lý đơn quá hạn
    const firstRunAfterRestart = await request(httpServer)
      .post('/api/v1/admin/withdrawals/auto-reject-expired')
      .set('Authorization', bearer(ADMIN_1))
      .send({ workerId: 'worker-instance-b' })
      .expect(200);
    expect(firstRunAfterRestart.body).toMatchObject({
      status: 'COMPLETED',
      candidateCount: 1,
      updatedCount: 1,
      errorCount: 0,
      autoRejectedIds: [wExpired1],
    });

    // 3. Chạy lại job nhiều lần sau restart (retry idempotent): tuyệt đối KHÔNG unlock lần 2
    const secondRunAfterRestart = await request(httpServer)
      .post('/api/v1/admin/withdrawals/auto-reject-expired')
      .set('Authorization', bearer(ADMIN_1))
      .send({ workerId: 'worker-instance-b' })
      .expect(200);
    expect(secondRunAfterRestart.body).toMatchObject({
      status: 'COMPLETED',
      candidateCount: 0,
      updatedCount: 0,
      errorCount: 0,
    });

    const walletAfterRetry = await request(httpServer)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(walletAfterRetry.body).toMatchObject({
      coinBalance: 500,
      lockedCoin: 0,
      availableCoin: 500,
    });

    // 4. Kiểm tra cơ chế báo động (alert) khi reservation bị lệch bất thường (không còn ACTIVE):
    // Tạo thêm 1 đơn quá hạn và giả lập reservation đã bị RELEASED trước đó
    const wAnomaly = await createPendingWithdrawalForUser(
      USER_7,
      100,
      '19036889900302',
    );
    await ctx.dataSource.manager.query(
      `UPDATE coin_withdrawal_request SET pending_expire_at = $2 WHERE id = $1`,
      [wAnomaly, pastExpireAt],
    );
    const anomalyRows: Array<{ reservation_id: string }> =
      await ctx.dataSource.manager.query(
        `SELECT reservation_id FROM coin_withdrawal_request WHERE id = $1`,
        [wAnomaly],
      );
    await ctx.dataSource.manager.query(
      `UPDATE coin_reservation SET status = $2 WHERE id = $1`,
      [anomalyRows[0].reservation_id, 'RELEASED'],
    );

    const alertRunRes = await request(httpServer)
      .post('/api/v1/admin/withdrawals/auto-reject-expired')
      .set('Authorization', bearer(ADMIN_1))
      .send({ workerId: 'worker-instance-b' })
      .expect(200);
    expect(alertRunRes.body).toMatchObject({
      status: 'COMPLETED_WITH_ERRORS',
      candidateCount: 1,
      updatedCount: 0,
      errorCount: 1,
    });
    expect(alertRunRes.body.alerts).toEqual([
      expect.objectContaining({
        withdrawalId: wAnomaly,
        code: 'AUTO_REJECT_UNLOCK_FAILED',
      }),
    ]);
  });
});
