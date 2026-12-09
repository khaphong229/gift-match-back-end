import request from 'supertest';
import {
  decryptMandateSecret,
  isEncryptedMandateSecret,
} from '../../../src/common/utils/mandate-crypto.util';
import {
  bearer,
  BillingTestApp,
  createBillingTestApp,
} from '../../billing-test-app';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import { WalletService } from '../../../src/modules/wallet/wallet.service';
import {
  BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT,
  BankAccountLookupHttpRequest,
  BankAccountLookupHttpResponse,
  BankAccountLookupHttpTransport,
} from '../../../src/modules/wallet/bank-account-verification.service';

function userAuthHeaders(userId: number): Record<string, string> {
  return {
    Authorization: bearer({ id: userId, role: { id: 2 }, sessionId: userId }),
  };
}

const TEST_ENCRYPTION_KEY_32 =
  'test-only-bank-encryption-key-32-chars-minimum-safe';

describe('Wallet User Bank Accounts Encrypted At Rest (Prompt 27)', () => {
  let ctx: BillingTestApp;

  beforeEach(async () => {
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY_32;
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY_DISABLED;
    delete process.env.BILLING_REQUIRE_BANK_ENCRYPTION_KEY;
    delete process.env.BILLING_MAX_BANK_ACCOUNTS_PER_USER;
    ctx = await createBillingTestApp({
      imports: [WalletModule],
    });
  });

  afterEach(async () => {
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY;
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY_DISABLED;
    delete process.env.BILLING_REQUIRE_BANK_ENCRYPTION_KEY;
    delete process.env.BILLING_MAX_BANK_ACCOUNTS_PER_USER;
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  it('should encrypt stored number', async () => {
    const userId = 7001;
    const rawAccountNumber = '1020309012';

    // 1. Tạo tài khoản ngân hàng với bankBIN có chữ số 0 ở đầu ('01201001')
    const createRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '01201001',
        bankName: 'Vietcombank',
        accountName: 'NGUYEN VAN PHUC',
        accountNumber: rawAccountNumber,
      })
      .expect(200);

    const bankAccountId = createRes.body.id as string;
    expect(bankAccountId).toBeDefined();
    expect(createRes.body.bankBIN).toBe('01201001');
    expect(createRes.body.bankBin).toBe('01201001');
    expect(createRes.body.isVerified).toBe(false);
    expect(createRes.body.verificationStatus).toBe('UNVERIFIED');

    // 2. Kiểm tra dữ liệu lưu trữ trực tiếp trong DB: bắt buộc là AES-256-GCM enc:v1:..., không chứa plaintext
    const dbRows: Array<{
      id: string;
      bank_bin: string;
      account_number_encrypted: string;
      account_number_hash: string;
      account_last4: string;
      masked_account: string;
      is_verified: boolean;
    }> = await ctx.dataSource.manager.query(
      `SELECT id,
              bank_bin,
              account_number_encrypted,
              account_number_hash,
              account_last4,
              masked_account,
              is_verified
         FROM user_bank_account
        WHERE id = $1`,
      [bankAccountId],
    );

    expect(dbRows).toHaveLength(1);
    const dbRow = dbRows[0];
    expect(dbRow.bank_bin).toBe('01201001');
    expect(isEncryptedMandateSecret(dbRow.account_number_encrypted)).toBe(true);
    expect(dbRow.account_number_encrypted).not.toContain(rawAccountNumber);
    expect(dbRow.account_number_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(dbRow.account_last4).toBe('9012');
    expect(dbRow.masked_account).toBe('****9012');
    expect(dbRow.is_verified).toBe(false);

    const decryptedInMemory = decryptMandateSecret(
      dbRow.account_number_encrypted,
      TEST_ENCRYPTION_KEY_32,
    );
    expect(decryptedInMemory).toBe(rawAccountNumber);

    // 3. Kiểm tra khi thiếu encryption key (key absence) -> fail-closed 503 BANK_ENCRYPTION_KEY_NOT_CONFIGURED (tuyệt đối không lưu/đọc plaintext)
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY;
    process.env.BILLING_REQUIRE_BANK_ENCRYPTION_KEY = 'true';

    const missingKeyWrite = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountName: 'NGUYEN VAN PHUC',
        accountNumber: '88889999',
      })
      .expect(503);
    expect(missingKeyWrite.body.errorCode).toBe(
      'BANK_ENCRYPTION_KEY_NOT_CONFIGURED',
    );

    const missingKeyRead = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .expect(503);
    expect(missingKeyRead.body.errorCode).toBe(
      'BANK_ENCRYPTION_KEY_NOT_CONFIGURED',
    );

    // 4. Kiểm tra khi key quá ngắn (< 32 ký tự) -> fail-closed 503 BANK_ENCRYPTION_KEY_WEAK_OR_INVALID
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = 'short-weak-key';
    const weakKeyRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountName: 'NGUYEN VAN PHUC',
        accountNumber: '88889999',
      })
      .expect(503);
    expect(weakKeyRes.body.errorCode).toBe(
      'BANK_ENCRYPTION_KEY_WEAK_OR_INVALID',
    );
  });

  it('should return full accountNumber for owner without leaking ciphertext and keep masked fields', async () => {
    const userId = 7002;
    const rawAccountNumber = '005566774321';

    // 1. Tạo tài khoản ngân hàng -> trả accountNumber đầy đủ cho chính chủ cùng maskedAccount/last4, không bao giờ lộ bản mã hóa
    const createRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountName: 'TRAN THI B',
        accountNumber: rawAccountNumber,
      })
      .expect(200);

    const serializedCreate = JSON.stringify(createRes.body);
    expect(serializedCreate).not.toContain('enc:v1:');
    expect(createRes.body.accountNumberEncrypted).toBeUndefined();
    expect(createRes.body).toMatchObject({
      userId,
      bankBIN: '970422',
      bankBin: '970422',
      bankName: 'MB Bank',
      accountName: 'TRAN THI B',
      accountNumber: rawAccountNumber,
      maskedAccount: '****4321',
      last4: '4321',
      accountLast4: '4321',
      isVerified: false,
      verificationStatus: 'UNVERIFIED',
      status: 'ACTIVE',
      disabledAt: null,
    });

    // 2. GET /api/v1/wallet/bank-accounts -> trả accountNumber đầy đủ cho chính chủ và không lộ bản mã hóa
    const listRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .expect(200);

    const serializedList = JSON.stringify(listRes.body);
    expect(serializedList).not.toContain('enc:v1:');
    expect(listRes.body.activeCount).toBe(1);
    expect(listRes.body.items[0]).toMatchObject({
      accountNumber: rawAccountNumber,
      maskedAccount: '****4321',
      last4: '4321',
      accountLast4: '4321',
    });

    // 3. Chống tạo trùng cùng (userId, bankBIN, accountNumber) -> 409 DUPLICATE_BANK_ACCOUNT
    const dupRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountName: 'TRAN THI B',
        accountNumber: rawAccountNumber,
      })
      .expect(409);
    expect(dupRes.body.errorCode).toBe('DUPLICATE_BANK_ACCOUNT');

    // 4. Chặn client tự gửi isVerified: true -> 400 CLIENT_BANK_ACCOUNT_OVERRIDE_FORBIDDEN
    const overrideRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970436',
        bankName: 'Vietcombank',
        accountName: 'TRAN THI B',
        accountNumber: '1122338899',
        isVerified: true,
      })
      .expect(400);
    expect(overrideRes.body.errorCode).toBe(
      'CLIENT_BANK_ACCOUNT_OVERRIDE_FORBIDDEN',
    );

    // 5. Giới hạn số lượng tài khoản ngân hàng mỗi user (BILLING_MAX_BANK_ACCOUNTS_PER_USER = 2) -> 403 BANK_ACCOUNT_LIMIT_EXCEEDED
    process.env.BILLING_MAX_BANK_ACCOUNTS_PER_USER = '2';
    await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970436',
        bankName: 'Vietcombank',
        accountName: 'TRAN THI B',
        accountNumber: '1122338899',
      })
      .expect(200);

    const limitRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970415',
        bankName: 'VietinBank',
        accountName: 'TRAN THI B',
        accountNumber: '3344556677',
      })
      .expect(403);
    expect(limitRes.body.errorCode).toBe('BANK_ACCOUNT_LIMIT_EXCEEDED');
  });

  it('should reject IDOR', async () => {
    const ownerA = 7101;
    const attackerB = 7102;

    const createARes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(ownerA))
      .send({
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountName: 'LE VAN A',
        accountNumber: '2233445566',
      })
      .expect(200);
    const accountAId = createARes.body.id as string;

    // 1. User B cố xem danh sách tài khoản ngân hàng của User A qua ?userId=ownerA -> 403
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/wallet/bank-accounts?userId=${ownerA}`)
      .set(userAuthHeaders(attackerB))
      .expect(403);

    // 2. User B cố thêm tài khoản ngân hàng vào hồ sơ của User A qua body.userId = ownerA -> 403
    await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(attackerB))
      .send({
        userId: ownerA,
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountName: 'ATTACKER B',
        accountNumber: '6677889900',
      })
      .expect(403);

    // 3. User B cố xóa mềm tài khoản ngân hàng của User A -> 403 FORBIDDEN_BANK_ACCOUNT_OWNER
    const delIdorRes = await request(ctx.app.getHttpServer())
      .delete(`/api/v1/wallet/bank-accounts/${accountAId}`)
      .set(userAuthHeaders(attackerB))
      .send({})
      .expect(403);
    expect(delIdorRes.body.errorCode).toBe('FORBIDDEN_BANK_ACCOUNT_OWNER');

    // 4. User B cố chụp withdrawal snapshot từ tài khoản ngân hàng của User A -> 403 FORBIDDEN_BANK_ACCOUNT_OWNER
    const walletService = ctx.app.get(WalletService);
    await expect(
      walletService.createWithdrawalBankRecipientSnapshot(
        attackerB,
        accountAId,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        errorCode: 'FORBIDDEN_BANK_ACCOUNT_OWNER',
      }),
    });
  });

  it('should preserve withdrawal snapshots', async () => {
    const userId = 7201;
    const rawAccountNumber = '7788991122';

    const createRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970407',
        bankName: 'Techcombank',
        accountName: 'PHAM VAN C',
        accountNumber: rawAccountNumber,
      })
      .expect(200);

    const bankAccountId = createRes.body.id as string;
    const walletService = ctx.app.get(WalletService);

    // 1. Chụp snapshot tài khoản thụ hưởng khi tạo lệnh rút tiền (trước khi user xóa mềm tài khoản ngân hàng)
    const withdrawalSnapshot =
      await walletService.createWithdrawalBankRecipientSnapshot(
        userId,
        bankAccountId,
      );

    expect(withdrawalSnapshot).toMatchObject({
      bankAccountId,
      ownerUserId: userId,
      bankBIN: '970407',
      bankBin: '970407',
      bankName: 'Techcombank',
      accountName: 'PHAM VAN C',
      accountLast4: '1122',
      last4: '1122',
      maskedAccount: '****1122',
      isVerified: false,
      verificationStatus: 'UNVERIFIED',
    });
    expect(
      isEncryptedMandateSecret(withdrawalSnapshot.accountNumberEncrypted),
    ).toBe(true);
    expect(withdrawalSnapshot.accountNumberEncrypted).not.toContain(
      rawAccountNumber,
    );

    // 2. Người dùng gọi DELETE /api/v1/wallet/bank-accounts/:id -> xóa mềm (soft disable), không xóa vật lý
    const deleteRes = await request(ctx.app.getHttpServer())
      .delete(`/api/v1/wallet/bank-accounts/${bankAccountId}`)
      .set(userAuthHeaders(userId))
      .send({ reason: 'Đổi sang ngân hàng khác' })
      .expect(200);

    expect(deleteRes.body).toMatchObject({
      id: bankAccountId,
      userId,
      bankBIN: '970407',
      maskedAccount: '****1122',
      last4: '1122',
      accountLast4: '1122',
      status: 'DISABLED',
      historicalSnapshotsPreserved: true,
      idempotentReplay: false,
    });
    expect(deleteRes.body.disabledAt).toBeDefined();

    // 3. Danh sách mặc định không còn hiển thị tài khoản đã xóa mềm, nhưng includeDisabled=true vẫn giữ đầy đủ bằng chứng lịch sử
    const activeListRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .expect(200);
    expect(activeListRes.body.activeCount).toBe(0);
    expect(activeListRes.body.items).toHaveLength(0);

    const historyListRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/bank-accounts?includeDisabled=true')
      .set(userAuthHeaders(userId))
      .expect(200);
    expect(historyListRes.body.items).toHaveLength(1);
    expect(historyListRes.body.items[0]).toMatchObject({
      id: bankAccountId,
      status: 'DISABLED',
      maskedAccount: '****1122',
      last4: '1122',
    });

    // 4. Bản ghi trong DB và withdrawalSnapshot đã chụp trước đó vẫn nguyên vẹn 100%, giải mã được phục vụ đối soát lịch sử
    expect(
      decryptMandateSecret(
        withdrawalSnapshot.accountNumberEncrypted,
        TEST_ENCRYPTION_KEY_32,
      ),
    ).toBe(rawAccountNumber);

    // 5. Ngăn không cho tạo lệnh rút tiền MỚI trên tài khoản ngân hàng đã bị vô hiệu hóa mềm -> 422 BANK_ACCOUNT_DISABLED
    await expect(
      walletService.createWithdrawalBankRecipientSnapshot(
        userId,
        bankAccountId,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        errorCode: 'BANK_ACCOUNT_DISABLED',
      }),
    });
  });

  it('should permanently delete both disabled and active bank accounts when permanent=true while blocking active withdrawals', async () => {
    const ownerId = 7205;
    const otherUserId = 7206;

    // 1. Tạo tài khoản A -> soft-disable -> xóa vĩnh viễn bằng ?permanent=true
    const createARes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(ownerId))
      .send({
        bankBIN: '970422',
        bankName: 'Ngân hàng TMCP Quân Đội',
        accountName: 'MAI DINH PHUC',
        accountNumber: '0011227777',
      })
      .expect(200);
    const bankAId = createARes.body.id as string;

    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/wallet/bank-accounts/${bankAId}`)
      .set(userAuthHeaders(ownerId))
      .send({})
      .expect(200);

    // Chặn IDOR khi user khác gọi permanent=true -> 403 FORBIDDEN_BANK_ACCOUNT_OWNER
    const idorPermanentRes = await request(ctx.app.getHttpServer())
      .delete(`/api/v1/wallet/bank-accounts/${bankAId}?permanent=true`)
      .set(userAuthHeaders(otherUserId))
      .send({ permanent: true })
      .expect(403);
    expect(idorPermanentRes.body.errorCode).toBe(
      'FORBIDDEN_BANK_ACCOUNT_OWNER',
    );

    const hardDeleteARes = await request(ctx.app.getHttpServer())
      .delete(`/api/v1/wallet/bank-accounts/${bankAId}?permanent=true`)
      .set(userAuthHeaders(ownerId))
      .send({})
      .expect(200);
    expect(hardDeleteARes.body).toMatchObject({
      id: bankAId,
      deletionMode: 'HARD_DELETED',
      deleted: true,
      historicalSnapshotsPreserved: true,
      idempotentReplay: false,
    });

    // Kiểm tra đã xóa hẳn khỏi DB ngay cả khi includeDisabled=true
    const listAfterHardDeleteA = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/bank-accounts?includeDisabled=true')
      .set(userAuthHeaders(ownerId))
      .expect(200);
    expect(listAfterHardDeleteA.body.items).toHaveLength(0);

    // 2. Tạo tài khoản B (ACTIVE) -> xóa vĩnh viễn trực tiếp bằng body { permanent: true }
    const createBRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(ownerId))
      .send({
        bankBIN: '970422',
        bankName: 'Ngân hàng TMCP Quân Đội',
        accountName: 'MAI DINH PHUC',
        accountNumber: '0011221376',
      })
      .expect(200);
    const bankBId = createBRes.body.id as string;

    const hardDeleteBRes = await request(ctx.app.getHttpServer())
      .delete(`/api/v1/wallet/bank-accounts/${bankBId}`)
      .set(userAuthHeaders(ownerId))
      .send({ permanent: true })
      .expect(200);
    expect(hardDeleteBRes.body).toMatchObject({
      id: bankBId,
      deletionMode: 'HARD_DELETED',
      deleted: true,
    });

    const listAfterHardDeleteB = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/bank-accounts?includeDisabled=true')
      .set(userAuthHeaders(ownerId))
      .expect(200);
    expect(listAfterHardDeleteB.body.activeCount).toBe(0);
    expect(listAfterHardDeleteB.body.items).toHaveLength(0);

    // 3. Tạo tài khoản C + đơn rút tiền đang PENDING -> chặn xóa vĩnh viễn với 409 BANK_ACCOUNT_HAS_ACTIVE_WITHDRAWAL
    const createCRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(ownerId))
      .send({
        bankBIN: '970436',
        bankName: 'Vietcombank',
        accountName: 'MAI DINH PHUC',
        accountNumber: '9988112233',
      })
      .expect(200);
    const bankCId = createCRes.body.id as string;

    await ctx.dataSource.manager.query(
      `INSERT INTO coin_withdrawal_request (
         id, user_id, quote_id, bank_account_id, reservation_id,
         coin_amount, rate_version, coin_unit, vnd_unit,
         gross_vnd, fee_vnd, net_vnd,
         bank_account_snapshot, quote_snapshot, timeline,
         pending_expire_at, idempotency_key, request_fingerprint
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
      [
        '33333333-3333-4333-8333-333333333333',
        ownerId,
        '11111111-1111-4111-8111-111111111111',
        bankCId,
        '22222222-2222-4222-8222-222222222222',
        100,
        1,
        1,
        1000,
        100000,
        0,
        100000,
        JSON.stringify({ bankAccountId: bankCId, maskedAccount: '****2233' }),
        JSON.stringify({}),
        JSON.stringify([]),
        new Date(Date.now() + 86_400_000),
        'test-pending-wd-bank-c',
        'fp-bank-c',
      ],
    );

    const blockedRes = await request(ctx.app.getHttpServer())
      .delete(`/api/v1/wallet/bank-accounts/${bankCId}?permanent=true`)
      .set(userAuthHeaders(ownerId))
      .send({ permanent: true })
      .expect(409);
    expect(blockedRes.body.errorCode).toBe(
      'BANK_ACCOUNT_HAS_ACTIVE_WITHDRAWAL',
    );
  });
});

describe('Wallet User Bank Account Provider Verification & VietQR Directory/Lookup', () => {
  let ctx: BillingTestApp | undefined;

  const clearVerificationEnv = (): void => {
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY;
    delete process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY_DISABLED;
    delete process.env.BILLING_REQUIRE_BANK_ENCRYPTION_KEY;
    delete process.env.BANK_ACCOUNT_VERIFICATION_PROVIDER;
    delete process.env.VIETQR_LOOKUP_CLIENT_ID;
    delete process.env.VIETQR_LOOKUP_API_KEY;
    delete process.env.VIETQR_CLIENT_ID;
    delete process.env.VIETQR_API_KEY;
  };

  afterEach(async () => {
    clearVerificationEnv();
    if (ctx?.app) {
      await ctx.app.close();
      ctx = undefined;
    }
  });

  it('should verify bank account via VietQR NAPAS inquiry and mark VERIFIED when account holder name matches', async () => {
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY_32;

    const recordedRequests: BankAccountLookupHttpRequest[] = [];
    const mockLookupTransport: BankAccountLookupHttpTransport = {
      postJson: (
        req: BankAccountLookupHttpRequest,
      ): Promise<BankAccountLookupHttpResponse> => {
        recordedRequests.push(req);
        return Promise.resolve({
          status: 200,
          bodyText: JSON.stringify({
            code: '00',
            desc: 'Success',
            data: {
              accountName: 'Mai Đình   Phúc',
            },
          }),
        });
      },
    };

    ctx = await createBillingTestApp({
      imports: [WalletModule],
      overrides: [
        {
          token: BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT,
          value: mockLookupTransport,
        },
      ],
    });

    const userId = 7301;
    const rawAccountNumber = '0011227777';

    // Tạo bản ghi UNVERIFIED trước khi bật khóa VietQR để kiểm tra luồng POST /:id/verify độc lập
    const createRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountName: 'MAI DINH PHUC',
        accountNumber: rawAccountNumber,
      })
      .expect(200);
    const bankAccountId = createRes.body.id as string;

    process.env.VIETQR_LOOKUP_CLIENT_ID = 'test-vietqr-client-id';
    process.env.VIETQR_LOOKUP_API_KEY = 'test-vietqr-api-key';

    const verifyRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/bank-accounts/${bankAccountId}/verify`)
      .set(userAuthHeaders(userId))
      .send({})
      .expect(200);

    expect(recordedRequests).toHaveLength(1);
    expect(recordedRequests[0].url).toBe('https://api.vietqr.io/v2/lookup');
    expect(recordedRequests[0].headers['x-client-id']).toBe(
      'test-vietqr-client-id',
    );
    expect(recordedRequests[0].headers['x-api-key']).toBe(
      'test-vietqr-api-key',
    );
    expect(JSON.parse(recordedRequests[0].bodyText)).toEqual({
      bin: '970422',
      accountNumber: rawAccountNumber,
    });

    const serialized = JSON.stringify(verifyRes.body);
    expect(serialized).not.toContain('enc:v1:');
    expect(serialized).not.toContain('test-vietqr-api-key');
    expect(verifyRes.body).toMatchObject({
      id: bankAccountId,
      userId,
      accountNumber: rawAccountNumber,
      maskedAccount: '****7777',
      isVerified: true,
      verified: true,
      verificationStatus: 'VERIFIED',
      verificationProvider: 'VIETQR_NAPAS',
      verificationReasonCode: 'MATCHED',
    });
    expect(verifyRes.body.verifiedAt).toBeTruthy();

    // Xác minh lại trên tài khoản đã VERIFIED -> trả idempotent ALREADY_VERIFIED, không gọi lại provider
    const replayRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/bank-accounts/${bankAccountId}/verify`)
      .set(userAuthHeaders(userId))
      .send({})
      .expect(200);
    expect(replayRes.body.verificationReasonCode).toBe('ALREADY_VERIFIED');
    expect(recordedRequests).toHaveLength(1);

    // Xác nhận trạng thái VERIFIED đã lưu bền vững và hiển thị trong GET /bank-accounts
    const listRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .expect(200);
    expect(listRes.body.items[0]).toMatchObject({
      id: bankAccountId,
      isVerified: true,
      verificationStatus: 'VERIFIED',
    });
  });

  it('should mark bank account FAILED when provider returns mismatched holder name or account not found', async () => {
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY_32;

    let callIndex = 0;
    const mockLookupTransport: BankAccountLookupHttpTransport = {
      postJson: (): Promise<BankAccountLookupHttpResponse> => {
        callIndex += 1;
        if (callIndex === 1) {
          return Promise.resolve({
            status: 200,
            bodyText: JSON.stringify({
              code: '00',
              desc: 'Success',
              data: { accountName: 'TRAN VAN KHAC' },
            }),
          });
        }
        return Promise.resolve({
          status: 200,
          bodyText: JSON.stringify({
            code: '42',
            desc: 'Account number is invalid',
            data: null,
          }),
        });
      },
    };

    ctx = await createBillingTestApp({
      imports: [WalletModule],
      overrides: [
        {
          token: BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT,
          value: mockLookupTransport,
        },
      ],
    });

    const userId = 7302;
    const createRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountName: 'MAI DINH PHUC',
        accountNumber: '9988776655',
      })
      .expect(200);
    const bankAccountId = createRes.body.id as string;

    process.env.VIETQR_LOOKUP_CLIENT_ID = 'test-vietqr-client-id';
    process.env.VIETQR_LOOKUP_API_KEY = 'test-vietqr-api-key';

    // 1. Lệch tên chủ tài khoản -> cập nhật FAILED, không lộ tên người lạ
    const mismatchRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/bank-accounts/${bankAccountId}/verify`)
      .set(userAuthHeaders(userId))
      .send({})
      .expect(200);

    expect(JSON.stringify(mismatchRes.body)).not.toContain('TRAN VAN KHAC');
    expect(mismatchRes.body).toMatchObject({
      id: bankAccountId,
      isVerified: false,
      verified: false,
      verificationStatus: 'FAILED',
      verifiedAt: null,
      verificationProvider: 'VIETQR_NAPAS',
      verificationReasonCode: 'ACCOUNT_NAME_MISMATCH',
    });

    // 2. Tài khoản không tồn tại tại ngân hàng -> FAILED với BANK_ACCOUNT_NOT_FOUND
    const notFoundRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/bank-accounts/${bankAccountId}/verify`)
      .set(userAuthHeaders(userId))
      .send({})
      .expect(200);

    expect(notFoundRes.body).toMatchObject({
      id: bankAccountId,
      isVerified: false,
      verified: false,
      verificationStatus: 'FAILED',
      verifiedAt: null,
      verificationProvider: 'VIETQR_NAPAS',
      verificationReasonCode: 'BANK_ACCOUNT_NOT_FOUND',
    });
  });

  it('should fetch supported bank list from VietQR /v2/banks and lookup account holder via VietQR /v2/lookup', async () => {
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY_32;
    process.env.VIETQR_LOOKUP_CLIENT_ID = 'test-vietqr-client-id';
    process.env.VIETQR_LOOKUP_API_KEY = 'test-vietqr-api-key';

    const getUrls: string[] = [];
    const postReqs: BankAccountLookupHttpRequest[] = [];
    const mockTransport: BankAccountLookupHttpTransport = {
      getJson: (req) => {
        getUrls.push(req.url);
        return Promise.resolve({
          status: 200,
          bodyText: JSON.stringify({
            code: '00',
            desc: 'Get Bank list successful! Total 2 banks',
            data: [
              {
                id: 17,
                name: 'Ngân hàng TMCP Công thương Việt Nam',
                code: 'ICB',
                bin: '970415',
                shortName: 'VietinBank',
                logo: 'https://api.vietqr.io/img/ICB.png',
                transferSupported: 1,
                lookupSupported: 1,
              },
              {
                id: 21,
                name: 'Ngân hàng TMCP Quân đội',
                code: 'MB',
                bin: '970422',
                shortName: 'MBBank',
                logo: 'https://api.vietqr.io/img/MB.png',
                transferSupported: 1,
                lookupSupported: 1,
              },
            ],
          }),
        });
      },
      postJson: (
        req: BankAccountLookupHttpRequest,
      ): Promise<BankAccountLookupHttpResponse> => {
        postReqs.push(req);
        return Promise.resolve({
          status: 200,
          bodyText: JSON.stringify({
            code: '00',
            desc: 'Success',
            data: {
              accountName: 'NGUYEN VAN PHUC',
            },
          }),
        });
      },
    };

    ctx = await createBillingTestApp({
      imports: [WalletModule],
      overrides: [
        {
          token: BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT,
          value: mockTransport,
        },
      ],
    });

    const userId = 7303;
    const banksRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/bank-accounts/supported-banks')
      .set(userAuthHeaders(userId))
      .expect(200);

    expect(getUrls[0]).toBe('https://api.vietqr.io/v2/banks');
    expect(banksRes.body.items.length).toBeGreaterThanOrEqual(2);
    expect(
      (
        banksRes.body.items as Array<{ bankBin: string; bankCode: string }>
      ).some((b) => b.bankBin === '970422' && b.bankCode === 'MB'),
    ).toBe(true);

    const lookupRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts/lookup')
      .set(userAuthHeaders(userId))
      .send({
        bankBin: '970422',
        accountNumber: '1234567777',
        accountName: 'Nguyễn Văn Phúc',
      })
      .expect(200);

    expect(postReqs[0].url).toBe('https://api.vietqr.io/v2/lookup');
    expect(lookupRes.body).toMatchObject({
      found: true,
      matched: true,
      reasonCode: 'FOUND',
      bankBin: '970422',
      accountName: 'NGUYEN VAN PHUC',
    });
  });

  it('should enforce owner isolation and reject disabled accounts or unconfigured verification providers', async () => {
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY_32;

    ctx = await createBillingTestApp({
      imports: [WalletModule],
    });

    const ownerId = 7304;
    const attackerId = 7305;

    const createRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(ownerId))
      .send({
        bankBIN: '970436',
        bankName: 'Vietcombank',
        accountName: 'NGUYEN VAN TEST',
        accountNumber: '1122334455',
      })
      .expect(200);
    const bankAccountId = createRes.body.id as string;

    // 1. Cross-user IDOR -> 403 FORBIDDEN_BANK_ACCOUNT_OWNER
    const idorRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/bank-accounts/${bankAccountId}/verify`)
      .set(userAuthHeaders(attackerId))
      .send({})
      .expect(403);
    expect(idorRes.body.errorCode).toBe('FORBIDDEN_BANK_ACCOUNT_OWNER');

    // 2. Không cấu hình VietQR lẫn Tingee -> fail-closed 503 BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED
    const unconfiguredRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/bank-accounts/${bankAccountId}/verify`)
      .set(userAuthHeaders(ownerId))
      .send({})
      .expect(503);
    expect(unconfiguredRes.body.errorCode).toBe(
      'BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED',
    );

    // 3. Tài khoản đã xóa mềm -> 422 BANK_ACCOUNT_DISABLED
    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/wallet/bank-accounts/${bankAccountId}`)
      .set(userAuthHeaders(ownerId))
      .send({})
      .expect(200);

    const disabledRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/bank-accounts/${bankAccountId}/verify`)
      .set(userAuthHeaders(ownerId))
      .send({})
      .expect(422);
    expect(disabledRes.body.errorCode).toBe('BANK_ACCOUNT_DISABLED');
  });

  it('should support sandbox bank lookup when VIETQR_SANDBOX_LOOKUP_ENABLED=true and VietQR keys are unset', async () => {
    const prevSandbox = process.env.VIETQR_SANDBOX_LOOKUP_ENABLED;
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY_32;
    process.env.VIETQR_SANDBOX_LOOKUP_ENABLED = 'true';
    try {
      ctx = await createBillingTestApp({
        imports: [WalletModule],
      });
      const lookupRes = await request(ctx.app.getHttpServer())
        .post('/api/v1/wallet/bank-accounts/lookup')
        .set(userAuthHeaders(7308))
        .send({
          bankBIN: '970436',
          accountNumber: '0123456789',
          accountName: 'CHU TAI KHOAN GIFTMATCH',
        })
        .expect(200);

      expect(lookupRes.body.found).toBe(true);
      expect(lookupRes.body.matched).toBe(true);
      expect(lookupRes.body.accountName).toBe('CHU TAI KHOAN GIFTMATCH');
    } finally {
      if (prevSandbox === undefined) {
        delete process.env.VIETQR_SANDBOX_LOOKUP_ENABLED;
      } else {
        process.env.VIETQR_SANDBOX_LOOKUP_ENABLED = prevSandbox;
      }
    }
  });

  it('should reject beneficiary accountNumber longer than 20 digits on create and lookup', async () => {
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY_32;
    ctx = await createBillingTestApp({
      imports: [WalletModule],
    });

    const createRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(7309))
      .send({
        bankBIN: '970436',
        bankName: 'Vietcombank',
        accountName: 'NGUYEN VAN A',
        accountNumber: '123456789012345678901',
      })
      .expect(400);
    expect(createRes.body.errorCode).toBe('INVALID_BANK_ACCOUNT_NUMBER');

    const lookupRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts/lookup')
      .set(userAuthHeaders(7309))
      .send({
        bankBIN: '970436',
        accountNumber: '123456789012345678901',
        accountName: 'NGUYEN VAN A',
      })
      .expect(400);
    expect(lookupRes.body.errorCode).toBe('INVALID_BANK_ACCOUNT_NUMBER');
  });

  it('should require accountName on lookup and reject mismatched holder name without leaking provider name', async () => {
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY_32;
    process.env.VIETQR_LOOKUP_CLIENT_ID = 'test-vietqr-client-id';
    process.env.VIETQR_LOOKUP_API_KEY = 'test-vietqr-api-key';

    const postReqs: BankAccountLookupHttpRequest[] = [];
    const mockTransport: BankAccountLookupHttpTransport = {
      postJson: (
        req: BankAccountLookupHttpRequest,
      ): Promise<BankAccountLookupHttpResponse> => {
        postReqs.push(req);
        return Promise.resolve({
          status: 200,
          bodyText: JSON.stringify({
            code: '00',
            desc: 'Success',
            data: { accountName: 'TRAN VAN CHINH CHU' },
          }),
        });
      },
    };

    ctx = await createBillingTestApp({
      imports: [WalletModule],
      overrides: [
        {
          token: BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT,
          value: mockTransport,
        },
      ],
    });

    const userId = 7310;

    // 1. Không nhập tên chủ tài khoản -> 400 và không gọi VietQR
    const missingNameRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts/lookup')
      .set(userAuthHeaders(userId))
      .send({
        bankBin: '970422',
        accountNumber: '0123456789',
        accountName: '   ',
      })
      .expect(400);
    expect(missingNameRes.body.errorCode).toBe('INVALID_BANK_ACCOUNT_NAME');
    expect(postReqs).toHaveLength(0);

    // 2. Nhập sai tên chủ tài khoản -> found=false, matched=false, ACCOUNT_NAME_MISMATCH, không lộ tên thật
    const mismatchRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts/lookup')
      .set(userAuthHeaders(userId))
      .send({
        bankBin: '970422',
        accountNumber: '0123456789',
        accountName: 'NGUYEN VAN SAI',
      })
      .expect(200);
    expect(postReqs).toHaveLength(1);
    expect(mismatchRes.body).toMatchObject({
      found: false,
      matched: false,
      reasonCode: 'ACCOUNT_NAME_MISMATCH',
      accountName: null,
    });
    expect(JSON.stringify(mismatchRes.body)).not.toContain(
      'TRAN VAN CHINH CHU',
    );
  });

  it('should enforce VietQR verification on create bank account and reject not-found or name mismatch', async () => {
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY_32;
    process.env.VIETQR_LOOKUP_CLIENT_ID = 'test-vietqr-client-id';
    process.env.VIETQR_LOOKUP_API_KEY = 'test-vietqr-api-key';

    const mockTransport: BankAccountLookupHttpTransport = {
      postJson: (
        req: BankAccountLookupHttpRequest,
      ): Promise<BankAccountLookupHttpResponse> => {
        const parsed = JSON.parse(req.bodyText) as { accountNumber?: string };
        if (parsed.accountNumber === '0000000000') {
          return Promise.resolve({
            status: 200,
            bodyText: JSON.stringify({
              code: '42',
              desc: 'Account number is invalid',
              data: null,
            }),
          });
        }
        return Promise.resolve({
          status: 200,
          bodyText: JSON.stringify({
            code: '00',
            desc: 'Success',
            data: { accountName: 'LE THI DUNG' },
          }),
        });
      },
    };

    ctx = await createBillingTestApp({
      imports: [WalletModule],
      overrides: [
        {
          token: BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT,
          value: mockTransport,
        },
      ],
    });

    const userId = 7311;

    // 1. Số tài khoản không tồn tại -> chặn lưu 422 BANK_ACCOUNT_NOT_FOUND
    const notFoundCreateRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountName: 'LE THI DUNG',
        accountNumber: '0000000000',
      })
      .expect(422);
    expect(notFoundCreateRes.body.errorCode).toBe('BANK_ACCOUNT_NOT_FOUND');

    // 2. Sai tên chủ tài khoản -> chặn lưu 422 ACCOUNT_NAME_MISMATCH
    const mismatchCreateRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountName: 'NGUOI LA',
        accountNumber: '1234568888',
      })
      .expect(422);
    expect(mismatchCreateRes.body.errorCode).toBe('ACCOUNT_NAME_MISMATCH');

    // 3. Số tài khoản và tên trùng khớp -> cho lưu và tự động đánh dấu VERIFIED
    const okCreateRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountName: 'LE THI DUNG',
        accountNumber: '1234568888',
      })
      .expect(200);
    expect(okCreateRes.body).toMatchObject({
      bankBin: '970422',
      accountName: 'LE THI DUNG',
      isVerified: true,
      verificationStatus: 'VERIFIED',
    });
    expect(okCreateRes.body.verifiedAt).toBeTruthy();
  });

  it('should use VIETQR_CLIENT_ID and VIETQR_API_KEY when VIETQR_LOOKUP_* are empty strings instead of sandbox fallback', async () => {
    const prevSandbox = process.env.VIETQR_SANDBOX_LOOKUP_ENABLED;
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY_32;
    process.env.VIETQR_CLIENT_ID = 'primary-vietqr-client-id';
    process.env.VIETQR_API_KEY = 'primary-vietqr-api-key';
    process.env.VIETQR_LOOKUP_CLIENT_ID = '';
    process.env.VIETQR_LOOKUP_API_KEY = '   ';
    process.env.VIETQR_SANDBOX_LOOKUP_ENABLED = 'true';

    const recordedRequests: BankAccountLookupHttpRequest[] = [];
    const mockTransport: BankAccountLookupHttpTransport = {
      postJson: (
        req: BankAccountLookupHttpRequest,
      ): Promise<BankAccountLookupHttpResponse> => {
        recordedRequests.push(req);
        return Promise.resolve({
          status: 200,
          bodyText: JSON.stringify({
            code: '42',
            desc: 'Account number is invalid',
            data: null,
          }),
        });
      },
    };

    try {
      ctx = await createBillingTestApp({
        imports: [WalletModule],
        overrides: [
          {
            token: BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT,
            value: mockTransport,
          },
        ],
      });

      const lookupRes = await request(ctx.app.getHttpServer())
        .post('/api/v1/wallet/bank-accounts/lookup')
        .set(userAuthHeaders(7312))
        .send({
          bankBin: '970443',
          accountNumber: '101020076776',
          accountName: 'CHU TAI KHOAN GIFTMATCH',
        })
        .expect(200);

      expect(recordedRequests).toHaveLength(1);
      expect(recordedRequests[0].headers['x-client-id']).toBe(
        'primary-vietqr-client-id',
      );
      expect(recordedRequests[0].headers['x-api-key']).toBe(
        'primary-vietqr-api-key',
      );
      expect(lookupRes.body).toMatchObject({
        found: false,
        matched: false,
        reasonCode: 'BANK_ACCOUNT_NOT_FOUND',
        accountName: null,
      });
    } finally {
      if (prevSandbox === undefined) {
        delete process.env.VIETQR_SANDBOX_LOOKUP_ENABLED;
      } else {
        process.env.VIETQR_SANDBOX_LOOKUP_ENABLED = prevSandbox;
      }
    }
  });
});
