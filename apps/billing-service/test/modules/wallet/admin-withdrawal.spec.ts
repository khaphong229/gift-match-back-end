import request from 'supertest';
import {
  PAYOS_CLIENT,
  PayosClient,
} from '../../../src/modules/payos/payos.client';
import { CloudinaryVideoService } from '../../../src/modules/wallet/cloudinary/cloudinary-video.service';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import {
  ADMIN_1,
  bearer,
  BillingTestApp,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  signPayosPayoutWebhookRequest,
  TEST_PAYOS_PAYOUT_API_KEY,
  TEST_PAYOS_PAYOUT_CHECKSUM_KEY,
  TEST_PAYOS_PAYOUT_CLIENT_ID,
  USER_7,
} from '../../billing-test-app';

describe('AdminWithdrawalController (Prompt 29: Admin Withdrawal Approve/Reject/Start-Payout/Mark-Paid)', () => {
  let ctx: BillingTestApp;

  const USER_8 = { id: 8, role: { id: 2 }, sessionId: 8 };
  const TEST_AES_KEY_HEX =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  beforeEach(async () => {
    const dataSource = createInMemoryWalletDataSource(
      [
        {
          user_id: USER_7.id,
          coin_balance: 300,
          locked_coin: 0,
          available_coin: 300,
          current_streak: 3,
          last_checkin_date: '2026-04-19',
        },
        {
          user_id: USER_8.id,
          coin_balance: 200,
          locked_coin: 0,
          available_coin: 200,
          current_streak: 1,
          last_checkin_date: '2026-04-19',
        },
      ],
      [
        {
          id: '101',
          user_id: USER_7.id,
          amount: 250,
          balance_after: 250,
          reason_code: 'VIDEO_VIEW_REWARD',
          ref_type: 'VIDEO_REWARD',
          ref_id: 'vid-session-101',
          idempotency_key: 'seed-vid-101',
          description: 'Thưởng xem video #101',
          created_at: new Date('2026-04-18T10:00:00.000Z'),
        },
        {
          id: '102',
          user_id: USER_7.id,
          amount: 50,
          balance_after: 300,
          reason_code: 'REFERRAL_REWARD_REFERRER',
          ref_type: 'REFERRAL_REWARD',
          ref_id: 'ref-rec-102',
          idempotency_key: 'seed-ref-102',
          description: 'Thưởng giới thiệu bạn mới',
          created_at: new Date('2026-04-19T10:00:00.000Z'),
        },
        {
          id: '201',
          user_id: USER_8.id,
          amount: 200,
          balance_after: 200,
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

  async function createPendingWithdrawalForUser(
    user: { id: number; role: { id: number }; sessionId: number },
    coinAmount: number,
    accountNumber = '19036889900123',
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

  it('should enforce state machine', async () => {
    const httpServer = ctx.app.getHttpServer();
    const fullAccountNumber = '19036889900123';
    const withdrawalId = await createPendingWithdrawalForUser(
      USER_7,
      100,
      fullAccountNumber,
    );

    // 1. RBAC: USER thường gọi approve/reject/list admin đều bị chặn 403 FORBIDDEN_ROLE
    const userApproveAttempt = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/approve`)
      .set('Authorization', bearer(USER_7))
      .send({ reason: 'User tự duyệt' })
      .expect(403);
    expect(userApproveAttempt.body.errorCode).toBe('FORBIDDEN_ROLE');

    const userListAttempt = await request(httpServer)
      .get('/api/v1/admin/withdrawals')
      .set('Authorization', bearer(USER_7))
      .expect(403);
    expect(userListAttempt.body.errorCode).toBe('FORBIDDEN_ROLE');

    // 2. Admin list + detail: chỉ trả thông tin ngân hàng đã che (maskedAccount, last4)
    const adminListRes = await request(httpServer)
      .get('/api/v1/admin/withdrawals')
      .set('Authorization', bearer(ADMIN_1))
      .query({ status: 'PENDING', userId: USER_7.id })
      .expect(200);
    expect(adminListRes.body.meta.total).toBe(1);
    expect(adminListRes.body.items[0].id).toBe(withdrawalId);
    expect(adminListRes.body.items[0].bankAccountSnapshot.maskedAccount).toBe(
      '****0123',
    );
    expect(JSON.stringify(adminListRes.body)).not.toContain(fullAccountNumber);

    const adminDetailRes = await request(httpServer)
      .get(`/api/v1/admin/withdrawals/${withdrawalId}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    expect(adminDetailRes.body.status).toBe('PENDING');
    expect(adminDetailRes.body.version).toBe(1);
    expect(adminDetailRes.body.autoRejectEligible).toBe(true);

    // 3. Không thể nhảy cóc PENDING -> PROCESSING_PAYOUT hoặc PENDING -> PAID
    const prematureStartPayout = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/start-payout`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Nhảy cóc sang PROCESSING_PAYOUT' })
      .expect(409);
    expect(prematureStartPayout.body.errorCode).toBe(
      'INVALID_WITHDRAWAL_STATE_TRANSITION',
    );

    const prematureMarkPaid = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/mark-paid`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        bankTransferReference: 'TCB-PREMATURE-001',
        paidAt: '2026-04-20T10:00:00.000Z',
        evidence: 'UNC-001',
      })
      .expect(409);
    expect(prematureMarkPaid.body.errorCode).toBe(
      'INVALID_WITHDRAWAL_STATE_TRANSITION',
    );

    // 4. Fail-closed khi chưa cấu hình payOS Payout mà gọi approve mặc định (không truyền skipAutoPayout=true)
    const unconfiguredAutoPayout = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        reason: 'Duyệt chi hộ tự động khi chưa cấu hình payOS Payout',
        expectedStatus: 'PENDING',
        expectedVersion: 1,
      })
      .expect(503);
    expect(unconfiguredAutoPayout.body.errorCode).toBe(
      'PAYOS_PAYOUT_NOT_CONFIGURED',
    );

    const stillPendingAfter503 = await request(httpServer)
      .get(`/api/v1/admin/withdrawals/${withdrawalId}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    expect(stillPendingAfter503.body.status).toBe('PENDING');
    expect(stillPendingAfter503.body.version).toBe(1);

    // Kiểm tra expectedStatus và expectedVersion sai sẽ bị từ chối 409
    const wrongExpectedVersion = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        reason: 'Sai version',
        expectedStatus: 'PENDING',
        expectedVersion: 99,
        skipAutoPayout: true,
      })
      .expect(409);
    expect(wrongExpectedVersion.body.errorCode).toBe(
      'WITHDRAWAL_VERSION_CONFLICT',
    );

    // 5. Đua đồng thời (race condition): approve vs reject trên một lệnh PENDING thứ 2 -> chỉ 1 thành công
    const raceWithdrawalId = await createPendingWithdrawalForUser(
      USER_7,
      60,
      '19036889900456',
    );
    const [raceApprove, raceReject] = await Promise.all([
      request(httpServer)
        .post(`/api/v1/admin/withdrawals/${raceWithdrawalId}/approve`)
        .set('Authorization', bearer(ADMIN_1))
        .send({
          reason: 'Admin A duyệt đồng thời',
          expectedStatus: 'PENDING',
          expectedVersion: 1,
          skipAutoPayout: true,
        }),
      request(httpServer)
        .post(`/api/v1/admin/withdrawals/${raceWithdrawalId}/reject`)
        .set('Authorization', bearer(ADMIN_1))
        .send({
          reason: 'Admin B từ chối đồng thời',
          expectedStatus: 'PENDING',
          expectedVersion: 1,
        }),
    ]);
    const raceStatuses = [raceApprove.status, raceReject.status].sort(
      (a, b) => a - b,
    );
    expect(raceStatuses).toEqual([200, 409]);

    // 6. Nhánh PENDING -> REJECTED mở khóa (unlock) đúng 1 lần trên một lệnh riêng của USER_8
    const rejectTargetId = await createPendingWithdrawalForUser(
      USER_8,
      80,
      '19036889900789',
    );
    const rejectRes = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${rejectTargetId}/reject`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        reason: 'Tài khoản ngân hàng chưa đối chiếu tên thụ hưởng.',
        expectedStatus: 'PENDING',
        expectedVersion: 1,
      })
      .expect(200);
    expect(rejectRes.body.status).toBe('REJECTED');
    expect(rejectRes.body.coinLocked).toBe(false);
    expect(rejectRes.body.walletBalance).toEqual({
      availableCoin: 200,
      lockedCoin: 0,
      totalCoin: 200,
    });

    // Gọi reject lần 2 trên lệnh đã REJECTED bị chặn, không bao giờ unlock lần 2
    const doubleRejectRes = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${rejectTargetId}/reject`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Thử từ chối lần 2' })
      .expect(409);
    expect(doubleRejectRes.body.errorCode).toBe(
      'INVALID_WITHDRAWAL_STATE_TRANSITION',
    );

    // 7. Nhánh chính PENDING -> APPROVED -> PROCESSING_PAYOUT -> PAID trên withdrawalId
    const approveRes = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        reason: 'Hợp lệ, duyệt chi trả.',
        expectedStatus: 'PENDING',
        expectedVersion: 1,
        skipAutoPayout: true,
      })
      .expect(200);
    expect(approveRes.body.status).toBe('APPROVED');
    expect(approveRes.body.version).toBe(2);
    expect(approveRes.body.reviewedByAdminId).toBe(ADMIN_1.id);
    expect(approveRes.body.autoRejectEligible).toBe(false);
    expect(approveRes.body.payoutExecuted).toBe(false);

    // Không được phép REJECT khi đã ở trạng thái APPROVED
    const rejectAfterApprove = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/reject`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Từ chối muộn sau khi đã APPROVED' })
      .expect(409);
    expect(rejectAfterApprove.body.errorCode).toBe(
      'INVALID_WITHDRAWAL_STATE_TRANSITION',
    );

    // APPROVED -> PROCESSING_PAYOUT: tạo snapshot chi trả, chưa chi thật
    const startPayoutRes = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/start-payout`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        reason: 'Bắt đầu chuyển khoản ngân hàng thủ công.',
        expectedStatus: 'APPROVED',
        expectedVersion: 2,
      })
      .expect(200);
    expect(startPayoutRes.body.status).toBe('PROCESSING_PAYOUT');
    expect(startPayoutRes.body.version).toBe(3);
    expect(startPayoutRes.body.payoutExecuted).toBe(false);
    expect(startPayoutRes.body.payoutTransaction).toMatchObject({
      withdrawalId,
      provider: 'MANUAL_BANK_TRANSFER',
      amountVnd: 100000,
      status: 'PROCESSING',
    });

    // PROCESSING_PAYOUT -> PAID: hoàn tất chi trả kèm audit đầy đủ
    const markPaidRes = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/mark-paid`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        bankTransferReference: 'TCB-FT26110000111',
        paidAt: '2026-04-20T11:30:00.000Z',
        evidence: {
          receiptUrl: 'https://cdn.giftmatch.vn/receipts/tcb-ft26110000111.png',
          adminBankName: 'Techcombank',
        },
        reason: 'Đã chuyển khoản thành công 100.000đ.',
        expectedStatus: 'PROCESSING_PAYOUT',
        expectedVersion: 3,
      })
      .expect(200);
    expect(markPaidRes.body.status).toBe('PAID');
    expect(markPaidRes.body.version).toBe(4);
    expect(markPaidRes.body.payoutExecuted).toBe(true);
    expect(markPaidRes.body.bankTransferReference).toBe('TCB-FT26110000111');
    expect(markPaidRes.body.auditTrail.length).toBeGreaterThanOrEqual(4);
    const lastAudit =
      markPaidRes.body.auditTrail[markPaidRes.body.auditTrail.length - 1];
    expect(lastAudit).toMatchObject({
      fromStatus: 'PROCESSING_PAYOUT',
      toStatus: 'PAID',
      actorAdminId: ADMIN_1.id,
      action: 'ADMIN_MARKED_WITHDRAWAL_PAID',
    });
  });

  it('should reject double paid', async () => {
    const httpServer = ctx.app.getHttpServer();
    const withdrawalId = await createPendingWithdrawalForUser(USER_7, 100);

    // Lúc vừa tạo lệnh rút 100 Coin: total=300, locked=100, available=200
    await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Duyệt', skipAutoPayout: true })
      .expect(200);

    await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/start-payout`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Bắt đầu chi trả' })
      .expect(200);

    // Lần 1 mark-paid: giảm đồng thời locked_coin (100 -> 0) và total_coin (300 -> 200), available_coin giữ nguyên 200
    const firstPaidRes = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/mark-paid`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        bankTransferReference: 'VCB-PAID-ONCE-001',
        paidAt: '2026-04-20T12:00:00.000Z',
        evidence: {
          receiptCode: 'UNC-VCB-001',
          confirmedManualBankTransfer: true,
        },
        reason: 'Đã chuyển khoản ngoài hệ thống.',
      })
      .expect(200);

    expect(firstPaidRes.body.status).toBe('PAID');
    expect(firstPaidRes.body.coinLocked).toBe(false);
    expect(firstPaidRes.body.walletBalance).toEqual({
      availableCoin: 200,
      lockedCoin: 0,
      totalCoin: 200,
    });
    expect(firstPaidRes.body.captureLedgerId).toBeDefined();

    // Lần 2 gọi lại mark-paid: bị chặn 409 WITHDRAWAL_ALREADY_PAID
    const secondPaidRes = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/mark-paid`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        bankTransferReference: 'VCB-PAID-ONCE-001',
        paidAt: '2026-04-20T12:05:00.000Z',
        evidence: 'UNC-VCB-001-DUP',
      })
      .expect(409);
    expect(secondPaidRes.body.errorCode).toBe('WITHDRAWAL_ALREADY_PAID');

    // Kiểm tra ví và sổ cái: đúng 1 dòng ledger âm (-100 Coin) và số dư không bị trừ lần 2
    const walletRes = await request(httpServer)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(walletRes.body.totalCoin).toBe(200);
    expect(walletRes.body.lockedCoin).toBe(0);
    expect(walletRes.body.availableCoin).toBe(200);

    const ledgerRows: Array<{
      id: string;
      amount: number;
      reason_code: string;
      ref_id: string | null;
    }> = await ctx.dataSource.manager.query(
      `SELECT id, amount, reason_code, ref_id FROM coin_ledger WHERE user_id = $1 ORDER BY id DESC LIMIT $2`,
      [USER_7.id, 50],
    );
    const withdrawalDebits = ledgerRows.filter(
      (l) => l.reason_code === 'COIN_WITHDRAWAL' && l.ref_id === withdrawalId,
    );
    expect(withdrawalDebits).toHaveLength(1);
    expect(Number(withdrawalDebits[0].amount)).toBe(-100);
  });

  it('should not unlock processing payout', async () => {
    const httpServer = ctx.app.getHttpServer();
    const withdrawalId = await createPendingWithdrawalForUser(USER_7, 120);

    await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Duyệt lệnh rút 120 Coin', skipAutoPayout: true })
      .expect(200);

    await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/start-payout`)
      .set('Authorization', bearer(ADMIN_1))
      .send({ reason: 'Chuyển sang PROCESSING_PAYOUT' })
      .expect(200);

    // 1. Khi gặp lỗi mơ hồ sau bước chuyển tiền (transferOutcome = 'UNCERTAIN' / ambiguousAfterTransfer = true):
    // giữ nguyên PROCESSING_PAYOUT để đối soát, tuyệt đối không giả lập PAID và không unlock Coin!
    const uncertainRes = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/mark-paid`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        bankTransferReference: 'TCB-UNCERTAIN-999',
        paidAt: '2026-04-20T12:15:00.000Z',
        evidence: {
          note: 'App ngân hàng timeout sau khi bấm chuyển khoản, chờ sao kê đối soát',
        },
        transferOutcome: 'UNCERTAIN',
        ambiguousAfterTransfer: true,
      })
      .expect(200);

    expect(uncertainRes.body.status).toBe('PROCESSING_PAYOUT');
    expect(uncertainRes.body.payoutExecuted).toBe(false);
    expect(uncertainRes.body.coinLocked).toBe(true);
    expect(uncertainRes.body.walletBalance).toEqual({
      availableCoin: 180,
      lockedCoin: 120,
      totalCoin: 300,
    });
    expect(uncertainRes.body.payoutTransaction.status).toBe(
      'UNCERTAIN_PENDING_RECONCILE',
    );

    // 2. Cố tình gọi reject để unlock khi đang PROCESSING_PAYOUT phải bị chặn 409 CANNOT_REJECT_OR_UNLOCK_PROCESSING_PAYOUT
    const rejectProcessingAttempt = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/reject`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        reason: 'Thử hủy/mở khóa khi đang PROCESSING_PAYOUT',
      })
      .expect(409);
    expect(rejectProcessingAttempt.body.errorCode).toBe(
      'CANNOT_REJECT_OR_UNLOCK_PROCESSING_PAYOUT',
    );

    // 3. Kiểm tra coin_reservation vẫn ACTIVE và locked_coin = 120 giữ nguyên
    const reservations: Array<{ status: string; amount: number }> =
      await ctx.dataSource.manager.query(
        `SELECT status, amount FROM coin_reservation WHERE user_id = $1`,
        [USER_7.id],
      );
    expect(reservations).toHaveLength(1);
    expect(reservations[0].status).toBe('ACTIVE');
    expect(Number(reservations[0].amount)).toBe(120);
  });

  it('should reject duplicate transfer reference', async () => {
    const httpServer = ctx.app.getHttpServer();

    const withdrawalId1 = await createPendingWithdrawalForUser(
      USER_7,
      80,
      '19036889900111',
    );
    const withdrawalId2 = await createPendingWithdrawalForUser(
      USER_8,
      90,
      '19036889900222',
    );

    // Đưa cả 2 lệnh sang PROCESSING_PAYOUT
    for (const id of [withdrawalId1, withdrawalId2]) {
      await request(httpServer)
        .post(`/api/v1/admin/withdrawals/${id}/approve`)
        .set('Authorization', bearer(ADMIN_1))
        .send({ reason: 'Duyệt', skipAutoPayout: true })
        .expect(200);

      await request(httpServer)
        .post(`/api/v1/admin/withdrawals/${id}/start-payout`)
        .set('Authorization', bearer(ADMIN_1))
        .send({ reason: 'Bắt đầu chi trả' })
        .expect(200);
    }

    const sharedRef = 'VCB-UNIQUE-REF-20260420-888';

    // Lệnh 1 dùng mã tham chiếu sharedRef thành công
    const paid1 = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId1}/mark-paid`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        bankTransferReference: sharedRef,
        paidAt: '2026-04-20T13:00:00.000Z',
        evidence: {
          receiptUrl: 'https://cdn.giftmatch.vn/receipts/vcb-888.png',
        },
      })
      .expect(200);
    expect(paid1.body.status).toBe('PAID');
    expect(paid1.body.bankTransferReference).toBe(sharedRef);

    // Lệnh 2 dùng lại đúng mã tham chiếu sharedRef -> bị từ chối 409 DUPLICATE_BANK_TRANSFER_REFERENCE
    const paid2Dup = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId2}/mark-paid`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        bankTransferReference: sharedRef,
        paidAt: '2026-04-20T13:02:00.000Z',
        evidence: {
          receiptUrl: 'https://cdn.giftmatch.vn/receipts/vcb-888-reused.png',
        },
      })
      .expect(409);
    expect(paid2Dup.body.errorCode).toBe('DUPLICATE_BANK_TRANSFER_REFERENCE');

    // Lệnh 2 vẫn giữ nguyên PROCESSING_PAYOUT và locked_coin = 90 không bị mất
    const detail2 = await request(httpServer)
      .get(`/api/v1/admin/withdrawals/${withdrawalId2}`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);
    expect(detail2.body.status).toBe('PROCESSING_PAYOUT');
    expect(detail2.body.coinLocked).toBe(true);
    expect(detail2.body.walletBalance.lockedCoin).toBe(90);
    expect(detail2.body.walletBalance.totalCoin).toBe(200);
  });

  it('should execute payOS auto-payout on admin approval and atomically refund locked coins when payOS confirms payout FAILED via webhook', async () => {
    await ctx.app.close();
    const dataSource = createInMemoryWalletDataSource(
      [
        {
          user_id: USER_7.id,
          coin_balance: 300,
          locked_coin: 0,
          available_coin: 300,
          current_streak: 3,
          last_checkin_date: '2026-04-19',
        },
        {
          user_id: USER_8.id,
          coin_balance: 200,
          locked_coin: 0,
          available_coin: 200,
          current_streak: 1,
          last_checkin_date: '2026-04-19',
        },
      ],
      [
        {
          id: '101',
          user_id: USER_7.id,
          amount: 300,
          balance_after: 300,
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
          amount: 200,
          balance_after: 200,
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
        BILLING_WITHDRAWABLE_ALLOWED_SOURCES: 'VIDEO_VIEW_REWARD',
        BILLING_CONVERSION_COIN_UNIT: '1',
        BILLING_CONVERSION_VND_UNIT: '1000',
        BILLING_CONVERSION_MIN_COIN: '50',
        BILLING_CONVERSION_MAX_COIN: '10000',
        BILLING_CONVERSION_MIN_NET_VND: '10000',
        BILLING_WITHDRAWAL_COOLDOWN_SECONDS: '0',
        PAYOS_PAYOUT_CLIENT_ID: TEST_PAYOS_PAYOUT_CLIENT_ID,
        PAYOS_PAYOUT_API_KEY: TEST_PAYOS_PAYOUT_API_KEY,
        PAYOS_PAYOUT_CHECKSUM_KEY: TEST_PAYOS_PAYOUT_CHECKSUM_KEY,
      },
    });
    await ctx.dataSource.manager.query(
      `UPDATE coin_conversion_rule
          SET withdrawable_policy_enabled = $1, allowed_withdrawable_sources = $2`,
      [true, JSON.stringify(['VIDEO_VIEW_REWARD'])],
    );

    const payosClient = ctx.app.get<PayosClient>(PAYOS_CLIENT);
    const createPayoutSpy = jest.spyOn(payosClient, 'createPayout');

    const httpServer = ctx.app.getHttpServer();

    // Case 1: payOS returns immediate SUCCEEDED -> withdrawal transitions directly to PAID and captures locked coins
    const wdSuccessId = await createPendingWithdrawalForUser(
      USER_7,
      100,
      '19036889900777',
    );
    createPayoutSpy.mockResolvedValueOnce({
      id: 'payos_po_ok_1',
      referenceId: `wd_${wdSuccessId.replace(/-/g, '').slice(0, 20)}`,
      approvalState: 'COMPLETED',
      transactions: [
        {
          id: 'payos_potx_ok_1',
          referenceId: `wd_${wdSuccessId.replace(/-/g, '').slice(0, 20)}`,
          amount: 100000,
          description: 'GIFTMATCH RUTCOIN',
          toBin: '970407',
          toAccountNumber: '19036889900777',
          reference: 'FT-PAYOS-OK-001',
          state: 'SUCCEEDED',
        },
      ],
    });

    const approvedPaidRes = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${wdSuccessId}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        reason: 'Duyệt chi hộ tự động payOS',
        expectedStatus: 'PENDING',
        expectedVersion: 1,
      })
      .expect(200);

    expect(approvedPaidRes.body.status).toBe('PAID');
    expect(approvedPaidRes.body.payoutExecuted).toBe(true);
    expect(approvedPaidRes.body.coinLocked).toBe(false);
    expect(approvedPaidRes.body.walletBalance).toEqual({
      availableCoin: 200,
      lockedCoin: 0,
      totalCoin: 200,
    });

    // Case 2: payOS returns PROCESSING -> withdrawal stays PROCESSING_PAYOUT with locked coins,
    // then signed payOS payout webhook reports FAILED -> atomically marks FAILED and refunds locked coins back to availableCoin!
    const wdFailId = await createPendingWithdrawalForUser(
      USER_8,
      80,
      '19036889900888',
    );
    const payoutRefId = `wd_${wdFailId.replace(/-/g, '').slice(0, 20)}`;
    createPayoutSpy.mockResolvedValueOnce({
      id: 'payos_po_proc_2',
      referenceId: payoutRefId,
      approvalState: 'PROCESSING',
      transactions: [
        {
          id: 'payos_potx_proc_2',
          referenceId: payoutRefId,
          amount: 80000,
          description: 'GIFTMATCH RUTCOIN',
          toBin: '970407',
          toAccountNumber: '19036889900888',
          state: 'PROCESSING',
        },
      ],
    });

    const approvedProcRes = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${wdFailId}/approve`)
      .set('Authorization', bearer(ADMIN_1))
      .send({
        reason: 'Duyệt chi hộ payOS (đang xử lý)',
        expectedStatus: 'PENDING',
        expectedVersion: 1,
      })
      .expect(200);

    expect(approvedProcRes.body.status).toBe('PROCESSING_PAYOUT');
    expect(approvedProcRes.body.payoutMethod).toBe('AUTO');
    expect(approvedProcRes.body.payoutMethodLabel).toBe('Tự động (payOS)');
    expect(approvedProcRes.body.coinLocked).toBe(true);
    expect(approvedProcRes.body.walletBalance).toEqual({
      availableCoin: 120,
      lockedCoin: 80,
      totalCoin: 200,
    });

    const failedWebhook = signPayosPayoutWebhookRequest({
      id: 'payos_po_proc_2',
      referenceId: payoutRefId,
      approvalState: 'FAILED',
      transactions: [
        {
          id: 'payos_potx_proc_2',
          referenceId: payoutRefId,
          amount: 80000,
          state: 'FAILED',
          errorCode: 'BENEFICIARY_ACCOUNT_CLOSED',
          errorMessage: 'Tài khoản thụ hưởng đã đóng',
        },
      ],
    });

    // Reject forged signature
    await request(httpServer)
      .post('/api/v1/payments/payos/payout-webhook')
      .set('Content-Type', 'application/json')
      .send({ ...failedWebhook.body, signature: '0'.repeat(64) })
      .expect(401);

    // Valid signed FAILED webhook atomically refunds 80 locked coins back to availableCoin
    const webhookRes = await request(httpServer)
      .post('/api/v1/payments/payos/payout-webhook')
      .set(failedWebhook.headers)
      .send(failedWebhook.rawBody)
      .expect(200);
    expect(webhookRes.body).toMatchObject({
      code: '00',
      withdrawalId: wdFailId,
      withdrawalStatus: 'FAILED',
    });

    const userAutoDetailRes = await request(httpServer)
      .get(`/api/v1/wallet/withdrawals/${wdFailId}`)
      .set('Authorization', bearer(USER_8))
      .expect(200);
    expect(userAutoDetailRes.body).toMatchObject({
      status: 'FAILED',
      payoutMethod: 'AUTO',
      payoutMethodLabel: 'Tự động (payOS)',
    });

    const walletAfterRefund = await request(httpServer)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_8))
      .expect(200);
    expect(walletAfterRefund.body).toMatchObject({
      availableCoin: 200,
      lockedCoin: 0,
      totalCoin: 200,
    });

    // Duplicate replay of same FAILED webhook must be idempotent and never double-credit
    const replayRes = await request(httpServer)
      .post('/api/v1/payments/payos/payout-webhook')
      .set(failedWebhook.headers)
      .send(failedWebhook.rawBody)
      .expect(200);
    expect(replayRes.body.code).toBe('00');

    const walletAfterReplay = await request(httpServer)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_8))
      .expect(200);
    expect(walletAfterReplay.body).toMatchObject({
      availableCoin: 200,
      lockedCoin: 0,
      totalCoin: 200,
    });
  });

  it('should generate VietQR manual transfer info, require bill image upload to mark PAID, keep bill only on Admin, and expose MANUAL payoutMethod to User', async () => {
    const httpServer = ctx.app.getHttpServer();
    const rawAccountNumber = '19036889900123';
    const withdrawalId = await createPendingWithdrawalForUser(
      USER_7,
      100,
      rawAccountNumber,
    );

    // 1. Non-admin bị chặn tuyệt đối (403)
    await request(httpServer)
      .get(`/api/v1/admin/withdrawals/${withdrawalId}/manual-transfer-info`)
      .set('Authorization', bearer(USER_7))
      .expect(403);

    await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/manual-transfer/confirm`)
      .set('Authorization', bearer(USER_7))
      .attach('file', Buffer.from('fake-png-bytes'), {
        filename: 'bill.png',
        contentType: 'image/png',
      })
      .expect(403);

    // 2. Admin lấy thông tin tài khoản thật & mã VietQR theo đúng số tiền thực nhận
    const qrInfoRes = await request(httpServer)
      .get(`/api/v1/admin/withdrawals/${withdrawalId}/manual-transfer-info`)
      .set('Authorization', bearer(ADMIN_1))
      .expect(200);

    expect(qrInfoRes.body).toMatchObject({
      withdrawalId,
      userId: USER_7.id,
      status: 'PENDING',
      statusLabel: 'Chờ duyệt',
      coinAmount: 100,
      netVnd: 100000,
      bankBIN: '970407',
      accountNumber: rawAccountNumber,
      maskedAccount: '****0123',
      payoutMethod: 'MANUAL',
      payoutMethodLabel: 'Thủ công',
    });
    expect(String(qrInfoRes.body.vietQrImageUrl)).toContain(
      `https://img.vietqr.io/image/970407-${rawAccountNumber}-compact2.png?`,
    );
    expect(String(qrInfoRes.body.vietQrImageUrl)).toContain('amount=100000');

    // 3. Bắt buộc tải lên hình ảnh bill — thiếu file phải từ chối 400 và giữ nguyên trạng thái PENDING
    const missingBillRes = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/manual-transfer/confirm`)
      .set('Authorization', bearer(ADMIN_1))
      .field('bankTransferReference', 'MB-MANUAL-20261205-001')
      .expect(400);
    expect(missingBillRes.body.errorCode).toBe(
      'MANUAL_TRANSFER_BILL_IMAGE_REQUIRED',
    );

    // 4. Từ chối định dạng file không phải ảnh (text/plain)
    const invalidMimeRes = await request(httpServer)
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/manual-transfer/confirm`)
      .set('Authorization', bearer(ADMIN_1))
      .attach('file', Buffer.from('not-an-image'), {
        filename: 'bill.txt',
        contentType: 'text/plain',
      })
      .expect(400);
    expect(invalidMimeRes.body.errorCode).toBe('INVALID_BILL_IMAGE_MIME_TYPE');

    // 5. Upload ảnh bill hợp lệ -> chuyển thẳng PENDING -> PAID, trừ xu đang khóa 1 lần, lưu ảnh ở Admin
    const uploadedUrl =
      'https://res.cloudinary.com/demo/image/upload/v1796446184/giftmatch/withdrawal-bills/wd_bill_001.png';
    const cloudinaryService = ctx.app.get(CloudinaryVideoService);
    const uploadSpy = jest
      .spyOn(cloudinaryService, 'uploadWithdrawalBillImage')
      .mockResolvedValue({
        billImageUrl: uploadedUrl,
        cloudinaryPublicId: 'giftmatch/withdrawal-bills/wd_bill_001',
        bytes: 4096,
        format: 'png',
        storageDriver: 'CLOUDINARY',
      });

    try {
      const confirmRes = await request(httpServer)
        .post(
          `/api/v1/admin/withdrawals/${withdrawalId}/manual-transfer/confirm`,
        )
        .set('Authorization', bearer(ADMIN_1))
        .field('bankTransferReference', 'MB-MANUAL-20261205-001')
        .field('note', 'Đã chuyển khoản thủ công bằng VietQR')
        .attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]), {
          filename: 'bill.png',
          contentType: 'image/png',
        })
        .expect(200);

      expect(uploadSpy).toHaveBeenCalledTimes(1);
      expect(confirmRes.body).toMatchObject({
        id: withdrawalId,
        status: 'PAID',
        statusLabel: 'Đã chi trả',
        payoutMethod: 'MANUAL',
        payoutMethodLabel: 'Thủ công',
        payoutExecuted: true,
        bankTransferReference: 'MB-MANUAL-20261205-001',
        billImageUrl: uploadedUrl,
        walletBalance: {
          availableCoin: 200,
          lockedCoin: 0,
          totalCoin: 200,
        },
      });
      expect(confirmRes.body.payoutEvidence).toMatchObject({
        payoutMethod: 'MANUAL',
        billImageUrl: uploadedUrl,
        confirmedManualBankTransfer: true,
      });

      // Xác nhận lại lần 2 phải bị chặn 409 WITHDRAWAL_ALREADY_PAID
      const replayConfirmRes = await request(httpServer)
        .post(
          `/api/v1/admin/withdrawals/${withdrawalId}/manual-transfer/confirm`,
        )
        .set('Authorization', bearer(ADMIN_1))
        .attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
          filename: 'bill2.png',
          contentType: 'image/png',
        })
        .expect(409);
      expect(replayConfirmRes.body.errorCode).toBe('WITHDRAWAL_ALREADY_PAID');

      // 6. Kiểm tra Admin detail vẫn thấy đầy đủ billImageUrl nguyên vẹn (không bị redact timestamp 10 chữ số)
      const adminDetailRes = await request(httpServer)
        .get(`/api/v1/admin/withdrawals/${withdrawalId}`)
        .set('Authorization', bearer(ADMIN_1))
        .expect(200);
      expect(adminDetailRes.body).toMatchObject({
        status: 'PAID',
        payoutMethod: 'MANUAL',
        payoutMethodLabel: 'Thủ công',
        billImageUrl: uploadedUrl,
      });

      // 7. Kiểm tra User detail: chỉ thông báo thanh toán thành công + phương thức Thủ công, TUYỆT ĐỐI KHÔNG lộ ảnh bill hay STK thật
      const userDetailRes = await request(httpServer)
        .get(`/api/v1/wallet/withdrawals/${withdrawalId}`)
        .set('Authorization', bearer(USER_7))
        .expect(200);
      expect(userDetailRes.body).toMatchObject({
        id: withdrawalId,
        status: 'PAID',
        statusLabel: 'Đã chi trả',
        payoutMethod: 'MANUAL',
        payoutMethodLabel: 'Thủ công',
        payoutExecuted: true,
      });
      expect(userDetailRes.body.paidAt).toBeTruthy();
      expect(userDetailRes.body.billImageUrl).toBeUndefined();
      expect(userDetailRes.body.payoutEvidence).toBeUndefined();
      expect(
        userDetailRes.body.timeline[userDetailRes.body.timeline.length - 1],
      ).toMatchObject({
        status: 'PAID',
        statusLabel: 'Đã chi trả',
        action: 'Chuyển khoản thủ công thành công',
        actionCode: 'ADMIN_MANUAL_TRANSFER_PAID',
      });

      const serializedUserPayload = JSON.stringify(userDetailRes.body);
      expect(serializedUserPayload).not.toContain(uploadedUrl);
      expect(serializedUserPayload).not.toContain('res.cloudinary.com');
      expect(serializedUserPayload).not.toContain('billImageUrl');
      expect(serializedUserPayload).not.toContain(rawAccountNumber);
    } finally {
      uploadSpy.mockRestore();
    }
  });
});
