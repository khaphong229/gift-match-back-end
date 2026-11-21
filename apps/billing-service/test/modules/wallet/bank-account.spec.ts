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
import {
  TINGEE_HTTP_TRANSPORT,
  TingeeHttpRequest,
  TingeeHttpResponse,
  TingeeHttpTransport,
} from '../../../src/modules/tingee/tingee-http.transport';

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

  it('should only mask response', async () => {
    const userId = 7002;
    const rawAccountNumber = '5566774321';

    // 1. Tạo tài khoản ngân hàng -> kiểm tra phản hồi chỉ chứa maskedAccount & last4, không lộ số đầy đủ hay bản mã hóa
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
    expect(serializedCreate).not.toContain(rawAccountNumber);
    expect(serializedCreate).not.toContain('enc:v1:');
    expect(createRes.body.accountNumber).toBeUndefined();
    expect(createRes.body.accountNumberEncrypted).toBeUndefined();
    expect(createRes.body).toMatchObject({
      userId,
      bankBIN: '970422',
      bankBin: '970422',
      bankName: 'MB Bank',
      accountName: 'TRAN THI B',
      maskedAccount: '****4321',
      last4: '4321',
      accountLast4: '4321',
      isVerified: false,
      verificationStatus: 'UNVERIFIED',
      status: 'ACTIVE',
      disabledAt: null,
    });

    // 2. GET /api/v1/wallet/bank-accounts -> chỉ trả maskedAccount & last4
    const listRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .expect(200);

    const serializedList = JSON.stringify(listRes.body);
    expect(serializedList).not.toContain(rawAccountNumber);
    expect(serializedList).not.toContain('enc:v1:');
    expect(listRes.body.activeCount).toBe(1);
    expect(listRes.body.items[0]).toMatchObject({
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
});

describe('Wallet User Bank Account Provider Verification (VietQR NAPAS & Tingee)', () => {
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
    process.env.VIETQR_LOOKUP_CLIENT_ID = 'test-vietqr-client-id';
    process.env.VIETQR_LOOKUP_API_KEY = 'test-vietqr-api-key';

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
    expect(serialized).not.toContain(rawAccountNumber);
    expect(serialized).not.toContain('test-vietqr-api-key');
    expect(verifyRes.body).toMatchObject({
      id: bankAccountId,
      userId,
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
    process.env.VIETQR_LOOKUP_CLIENT_ID = 'test-vietqr-client-id';
    process.env.VIETQR_LOOKUP_API_KEY = 'test-vietqr-api-key';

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

  it('should verify via Tingee Direct Link validate-charge-account and fail closed 503 when feature is paused', async () => {
    process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY_32;
    process.env.BANK_ACCOUNT_VERIFICATION_PROVIDER = 'TINGEE';

    let attempt = 0;
    const tingeeCalls: TingeeHttpRequest[] = [];
    const mockTingeeTransport: TingeeHttpTransport = {
      send: (req: TingeeHttpRequest): Promise<TingeeHttpResponse> => {
        tingeeCalls.push(req);
        attempt += 1;
        if (attempt === 1) {
          return Promise.resolve({
            status: 200,
            bodyText: JSON.stringify({
              code: '400',
              message: 'Tính năng này tạm thời bị dừng hoạt động',
              data: null,
            }),
          });
        }
        return Promise.resolve({
          status: 200,
          bodyText: JSON.stringify({
            code: '00',
            message: 'Success',
            data: {
              bankBin: '970422',
              accountName: 'MAI DINH PHUC',
            },
          }),
        });
      },
    };

    ctx = await createBillingTestApp({
      imports: [WalletModule],
      env: {
        TINGEE_ENV: 'uat',
        TINGEE_CLIENT_ID: 'test-tingee-client-01',
        TINGEE_SECRET_TOKEN: 'test-tingee-secret-token-minimum-32-chars',
      },
      overrides: [{ token: TINGEE_HTTP_TRANSPORT, value: mockTingeeTransport }],
    });

    const userId = 7303;
    const createRes = await request(ctx.app.getHttpServer())
      .post('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .send({
        bankBIN: '970422',
        bankName: 'MB Bank',
        accountName: 'MAI DINH PHUC',
        accountNumber: '1234567777',
      })
      .expect(200);
    const bankAccountId = createRes.body.id as string;

    // 1. Khi Tingee trả "Tính năng này tạm thời bị dừng hoạt động" -> fail-closed 503, giữ UNVERIFIED (không fake VERIFIED, không đánh sai thành FAILED)
    const pausedRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/bank-accounts/${bankAccountId}/verify`)
      .set(userAuthHeaders(userId))
      .send({})
      .expect(503);
    expect(pausedRes.body.errorCode).toBe(
      'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
    );
    expect(tingeeCalls[0].url).toContain(
      '/v1/direct-link/financial-utility/validate-charge-account',
    );

    const listAfterPause = await request(ctx.app.getHttpServer())
      .get('/api/v1/wallet/bank-accounts')
      .set(userAuthHeaders(userId))
      .expect(200);
    expect(listAfterPause.body.items[0].verificationStatus).toBe('UNVERIFIED');
    expect(listAfterPause.body.items[0].isVerified).toBe(false);

    // 2. Khi Tingee mở tính năng và trả tên khớp -> cập nhật VERIFIED
    const verifiedRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/wallet/bank-accounts/${bankAccountId}/verify`)
      .set(userAuthHeaders(userId))
      .send({})
      .expect(200);
    expect(verifiedRes.body).toMatchObject({
      id: bankAccountId,
      isVerified: true,
      verified: true,
      verificationStatus: 'VERIFIED',
      verificationProvider: 'TINGEE_DIRECT_LINK',
      verificationReasonCode: 'MATCHED',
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
});
