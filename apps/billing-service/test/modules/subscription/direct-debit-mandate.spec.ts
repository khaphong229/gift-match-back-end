import { GatewayTimeoutException, INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import {
  decryptMandateSecret,
  isEncryptedMandateSecret,
} from '../../../src/common/utils/mandate-crypto.util';
import {
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  SimDirectDebitMandateRow,
  SimPaymentTransactionRow,
  SimSupportedBankRow,
  SimUserSubscriptionRow,
  TEST_JWT_SECRET,
  USER_7,
} from '../../billing-test-app';
import { TingeeDirectDebitAdapter } from '../../../src/modules/payments/adapters/tingee-direct-debit.adapter';
import {
  computeTingeeSignature,
  formatTingeeRequestTimestamp,
} from '../../../src/modules/tingee/tingee-signer';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { SubscriptionRepository } from '../../../src/modules/subscription/subscription.repository';
import { SubscriptionService } from '../../../src/modules/subscription/subscription.service';

const USER_8 = { id: 8, role: { id: 2 }, sessionId: 88 };

const TEST_TINGEE_CLIENT_ID = 'tingee-test-merchant-client-01';
const TEST_TINGEE_SECRET = 'tingee-test-only-webhook-secret-key-0123456789';

function signRawTingeeWebhook(
  rawBody: string,
  secretToken: string = TEST_TINGEE_SECRET,
  date: Date = new Date(),
): { timestamp: string; signature: string } {
  const timestamp = formatTingeeRequestTimestamp(date);
  const signature = computeTingeeSignature(secretToken, timestamp, rawBody);
  return { timestamp, signature };
}

function buildSupportedBankFixtures(): SimSupportedBankRow[] {
  const now = new Date('2026-11-09T08:00:00.000Z');
  return [
    {
      id: 1,
      bank_bin: '970436',
      bank_code: 'VCB',
      bank_name: 'Ngân hàng TMCP Ngoại thương Việt Nam (Vietcombank)',
      short_name: 'Vietcombank',
      logo_url: 'https://cdn.giftmatch.vn/banks/vcb.png',
      provider: 'TINGEE',
      provider_supported: true,
      verified_at: now,
      source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
      enabled: true,
      display_order: 1,
      version: 1,
      audit_metadata: {},
      verified_by: 'tingee-ops',
      created_by: 'admin',
      updated_by: 'admin',
      created_at: now,
      updated_at: now,
    },
    {
      id: 2,
      bank_bin: '01201001',
      bank_code: 'ZPB_ZERO',
      bank_name: 'Ngân hàng Zero Leading BIN',
      short_name: 'ZeroBank',
      logo_url: 'https://cdn.giftmatch.vn/banks/zero.png',
      provider: 'TINGEE',
      provider_supported: true,
      verified_at: now,
      source: 'MERCHANT_WHITELIST_CERTIFIED',
      enabled: true,
      display_order: 2,
      version: 1,
      audit_metadata: {},
      verified_by: 'tingee-ops',
      created_by: 'admin',
      updated_by: 'admin',
      created_at: now,
      updated_at: now,
    },
    {
      id: 3,
      bank_bin: '970422',
      bank_code: 'MB',
      bank_name: 'Ngân hàng TMCP Quân đội (MB Bank)',
      short_name: 'MBBank',
      logo_url: 'https://cdn.giftmatch.vn/banks/mb.png',
      provider: 'TINGEE',
      provider_supported: true,
      verified_at: now,
      source: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
      enabled: false, // Admin tắt
      display_order: 3,
      version: 1,
      audit_metadata: {},
      verified_by: 'tingee-ops',
      created_by: 'admin',
      updated_by: 'admin',
      created_at: now,
      updated_at: now,
    },
    {
      id: 4,
      bank_bin: '970415',
      bank_code: 'CTG',
      bank_name: 'Ngân hàng TMCP Công thương Việt Nam (VietinBank)',
      short_name: 'VietinBank',
      logo_url: 'https://cdn.giftmatch.vn/banks/ctg.png',
      provider: 'TINGEE',
      provider_supported: false,
      verified_at: null,
      source: 'TINGEE_GET_BANKS_VA_UNVERIFIED', // Suy từ /v1/get-banks => bị từ chối
      enabled: false,
      display_order: 4,
      version: 1,
      audit_metadata: {},
      verified_by: null,
      created_by: 'admin',
      updated_by: 'admin',
      created_at: now,
      updated_at: now,
    },
  ];
}

describe('Direct Debit Mandate Authorization, Status, Unlink & Signed Callback (M09 Prompt 16)', () => {
  jest.setTimeout(120000);

  let app: INestApplication;
  let dataSource: DataSource;
  let subscriptionService: SubscriptionService;
  let subscriptionRepo: SubscriptionRepository;
  let ddAdapter: TingeeDirectDebitAdapter;

  async function setupApp(options?: {
    supportedBanks?: SimSupportedBankRow[];
    subscriptions?: SimUserSubscriptionRow[];
    payments?: SimPaymentTransactionRow[];
    mandates?: SimDirectDebitMandateRow[];
    env?: Record<string, string>;
  }): Promise<void> {
    if (app) {
      await app.close();
    }

    dataSource = createInMemoryWalletDataSource(
      undefined,
      [],
      [],
      DEFAULT_SIM_PLANS,
      options?.subscriptions ?? [],
      options?.payments ?? [],
      options?.supportedBanks ?? buildSupportedBankFixtures(),
      options?.mandates ?? [],
    );

    const testApp = await createBillingTestApp({
      imports: [BillingAuthModule, SubscriptionModule],
      dataSource,
      env: {
        BILLING_RETURN_URL_ALLOWED_HOSTS: 'app.giftmatch.vn,localhost:3000',
        TINGEE_ENVIRONMENT: 'uat',
        TINGEE_BASE_URL: 'https://uat-open-api.tingee.vn',
        TINGEE_CLIENT_ID: TEST_TINGEE_CLIENT_ID,
        TINGEE_SECRET_TOKEN: TEST_TINGEE_SECRET,
        TINGEE_WEBHOOK_SECRET_TOKEN: TEST_TINGEE_SECRET,
        ...(options?.env ?? {}),
      },
    });

    app = testApp.app;
    subscriptionService = app.get(SubscriptionService);
    subscriptionRepo = app.get(SubscriptionRepository);
    ddAdapter = app.get(TingeeDirectDebitAdapter);

    jest.spyOn(ddAdapter, 'registerMandate').mockImplementation((req) =>
      Promise.resolve({
        subscriptionId: `sub-${req.requestId}`,
        confirmId: `cfm-${req.requestId}`,
        redirectUrl: `https://uat-open-api.tingee.vn/direct-debit/confirm/${req.requestId}`,
        rawCode: '00',
      }),
    );

    jest.spyOn(ddAdapter, 'getSubscriptionStatus').mockImplementation((query) =>
      Promise.resolve({
        subscriptionId: query.subscriptionId,
        status: 'ACTIVE',
        providerStatus: 'ACTIVE',
        rawCode: '00',
      }),
    );

    jest.spyOn(ddAdapter, 'cancelMandate').mockImplementation(() =>
      Promise.resolve({
        deleted: true,
        rawCode: '00',
      }),
    );
  }

  afterEach(async () => {
    jest.restoreAllMocks();
    if (app) {
      await app.close();
    }
  });

  it('should reject unsupported bank', async () => {
    await setupApp();

    // 1. Ngân hàng không tồn tại trong supported_bank
    const unknownRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/direct-debit/authorize')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBin: '970499',
        phone: '0912345678',
        returnUrl: 'https://app.giftmatch.vn/billing/direct-debit/return',
      });
    expect(unknownRes.status).toBe(400);
    expect(unknownRes.body.errorCode).toBe('UNSUPPORTED_DIRECT_DEBIT_BANK');
    expect(unknownRes.body.reasonCode).toBe('UNKNOWN_BANK_BIN');

    // 2. Ngân hàng đã chứng nhận nhưng bị admin tắt (enabled = false)
    const disabledRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/direct-debit/authorize')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBin: '970422',
        phone: '0912345678',
        returnUrl: 'https://app.giftmatch.vn/billing/direct-debit/return',
      });
    expect(disabledRes.status).toBe(400);
    expect(disabledRes.body.errorCode).toBe('UNSUPPORTED_DIRECT_DEBIT_BANK');
    expect(disabledRes.body.reasonCode).toBe('ADMIN_DISABLED');

    // 3. Ngân hàng suy diễn từ /v1/get-banks (VA/Banking chung, chưa chứng nhận Direct Debit)
    const vaInferredRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/direct-debit/authorize')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBin: '970415',
        phone: '0912345678',
        returnUrl: 'https://app.giftmatch.vn/billing/direct-debit/return',
      });
    expect(vaInferredRes.status).toBe(400);
    expect(vaInferredRes.body.errorCode).toBe('UNSUPPORTED_DIRECT_DEBIT_BANK');

    // 4. Ngân hàng có số 0 ở đầu ('01201001') đã được chứng nhận -> thành công và giữ nguyên số 0 đầu
    const leadingZeroRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/direct-debit/authorize')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBin: '01201001',
        phone: '0912345678',
        returnUrl: 'https://app.giftmatch.vn/billing/direct-debit/return',
      });
    expect(leadingZeroRes.status).toBe(201);
    expect(leadingZeroRes.body.bankBin).toBe('01201001');
    expect(leadingZeroRes.body.status).toBe('PENDING');

    // 5. Từ chối returnUrl không thuộc BILLING_RETURN_URL_ALLOWED_HOSTS
    const badReturnUrlRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/direct-debit/authorize')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBin: '970436',
        phone: '0912345678',
        returnUrl: 'https://evil-phishing.example.com/callback',
      });
    expect(badReturnUrlRes.status).toBe(400);
    expect(badReturnUrlRes.body.errorCode).toBe('INVALID_RETURN_URL');
  });

  it('should not activate from redirect', async () => {
    await setupApp();

    // Bước 1: User 7 khởi tạo mandate -> trạng thái PENDING
    const authRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/direct-debit/authorize')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBin: '970436',
        phone: '0912345678',
        returnUrl: 'https://app.giftmatch.vn/billing/direct-debit/return',
      });
    expect(authRes.status).toBe(201);
    expect(authRes.body.status).toBe('PENDING');
    const mandateId = String(authRes.body.mandateId);
    const providerRequestId = String(authRes.body.providerRequestId);

    // Bước 2: Giả lập trình duyệt redirect về kèm query params giả mạo status=ACTIVE&code=00&tokenRef=...
    const redirectSpoofRes = await request(app.getHttpServer())
      .get('/api/v1/subscriptions/direct-debit/status')
      .query({
        mandateId,
        status: 'ACTIVE',
        code: '00',
        tokenRef: 'spoofed-redirect-token-ref',
        subscriptionId: 'spoofed-redirect-sub-id',
      })
      .set('Authorization', bearer(USER_7));

    expect(redirectSpoofRes.status).toBe(200);
    expect(redirectSpoofRes.body.status).toBe('PENDING');
    expect(redirectSpoofRes.body.activationSource).toBeNull();
    expect(redirectSpoofRes.body.activatedAt).toBeNull();
    expect(redirectSpoofRes.body.tokenRef).toBeUndefined();

    // Kiểm tra trong DB mandate vẫn là PENDING và encrypted_token_ref vẫn là null
    const dbBeforeWebhook = await subscriptionRepo.findDirectDebitMandateById(
      dataSource.manager,
      mandateId,
    );
    expect(dbBeforeWebhook?.status).toBe('PENDING');
    expect(dbBeforeWebhook?.encrypted_token_ref).toBeNull();

    // Bước 3: Chỉ khi nhận signed register webhook hợp lệ + get-subscription-status ACTIVE mới chuyển ACTIVE
    const rawWebhookBody = JSON.stringify({
      type: 'register',
      code: '00',
      message: 'Success',
      requestId: providerRequestId,
      subscriptionId: `sub-${providerRequestId}`,
      tokenRef: 'tok-verified-from-signed-webhook-999',
      status: 'ACTIVE',
      bankBin: '970436',
      bankCode: 'VCB',
      maskedAccount: '****6789',
      accountHolderName: 'NGUYEN VAN A',
      requiresAccountConfirmationPerCharge: true,
      clientId: TEST_TINGEE_CLIENT_ID,
    });
    const signed = signRawTingeeWebhook(rawWebhookBody);

    const webhookRes = await request(app.getHttpServer())
      .post('/api/v1/payments/tingee/direct-debit-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', signed.timestamp)
      .set('x-signature', signed.signature)
      .send(rawWebhookBody);

    expect(webhookRes.status).toBe(200);
    expect(webhookRes.body.code).toBe('00');
    expect(webhookRes.body.status).toBe('PROCESSED');
    expect(webhookRes.body.subscriptionStatus).toBe('ACTIVE');

    // Bước 4: Kiểm tra lại GET /status -> nay đã ACTIVE với activationSource = SIGNED_WEBHOOK_AND_STATUS_API
    const statusAfterWebhook = await request(app.getHttpServer())
      .get('/api/v1/subscriptions/direct-debit/status')
      .query({ mandateId })
      .set('Authorization', bearer(USER_7));

    expect(statusAfterWebhook.status).toBe(200);
    expect(statusAfterWebhook.body.status).toBe('ACTIVE');
    expect(statusAfterWebhook.body.activationSource).toBe(
      'SIGNED_WEBHOOK_AND_STATUS_API',
    );
    expect(statusAfterWebhook.body.maskedAccount).toBe('****6789');
    expect(statusAfterWebhook.body.requiresAccountConfirmationPerCharge).toBe(
      true,
    );
    expect(statusAfterWebhook.body.chargeConfirmationState).toBe(
      'AWAITING_ACCOUNT_CONFIRMATION',
    );
  });

  it('should reject spoofed callback', async () => {
    await setupApp();

    const authRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/direct-debit/authorize')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBin: '970436',
        phone: '0912345678',
        returnUrl: 'https://app.giftmatch.vn/billing/direct-debit/return',
      });
    const mandateId = String(authRes.body.mandateId);
    const providerRequestId = String(authRes.body.providerRequestId);

    const validPayloadObj = {
      type: 'register',
      code: '00',
      requestId: providerRequestId,
      subscriptionId: `sub-${providerRequestId}`,
      tokenRef: 'tok-secret-001',
      status: 'ACTIVE',
      clientId: TEST_TINGEE_CLIENT_ID,
    };
    const rawBody = JSON.stringify(validPayloadObj);

    // 1. Callback giả mạo chữ ký sai
    const badSigRes = await request(app.getHttpServer())
      .post('/api/v1/payments/tingee/direct-debit-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', formatTingeeRequestTimestamp(new Date()))
      .set('x-signature', 'deadbeef'.repeat(16))
      .send(rawBody);
    expect(badSigRes.status).toBe(401);
    expect(badSigRes.body.errorCode).toBe('WEBHOOK_SIGNATURE_INVALID');

    // 2. Callback bị sửa nội dung rawBody sau khi ký
    const signed = signRawTingeeWebhook(rawBody);
    const tamperedBody = JSON.stringify({
      ...validPayloadObj,
      tokenRef: 'tok-tampered-999',
    });
    const tamperedRes = await request(app.getHttpServer())
      .post('/api/v1/payments/tingee/direct-debit-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', signed.timestamp)
      .set('x-signature', signed.signature)
      .send(tamperedBody);
    expect(tamperedRes.status).toBe(401);
    expect(tamperedRes.body.errorCode).toBe('WEBHOOK_SIGNATURE_INVALID');

    // 3. Callback dùng timestamp quá hạn (replay > 24h trước)
    const expiredDate = new Date(Date.now() - 48 * 3600 * 1000);
    const expiredSigned = signRawTingeeWebhook(
      rawBody,
      TEST_TINGEE_SECRET,
      expiredDate,
    );
    const expiredRes = await request(app.getHttpServer())
      .post('/api/v1/payments/tingee/direct-debit-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', expiredSigned.timestamp)
      .set('x-signature', expiredSigned.signature)
      .send(rawBody);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.errorCode).toBe('WEBHOOK_EXPIRED');

    // 4. Callback đính kèm Bearer JWT (cấm dùng JWT cho webhook)
    const jwtOnWebhookRes = await request(app.getHttpServer())
      .post('/api/v1/payments/tingee/direct-debit-webhook')
      .set('Content-Type', 'application/json')
      .set('Authorization', bearer(USER_7))
      .set('x-request-timestamp', signed.timestamp)
      .set('x-signature', signed.signature)
      .send(rawBody);
    expect(jwtOnWebhookRes.status).toBe(401);
    expect(jwtOnWebhookRes.body.errorCode).toBe('WEBHOOK_JWT_FORBIDDEN');

    // 5. Callback đúng chữ ký nhưng sai merchantId/clientId
    const wrongMerchantBody = JSON.stringify({
      ...validPayloadObj,
      clientId: 'other-merchant-id',
    });
    const wrongMerchantSigned = signRawTingeeWebhook(wrongMerchantBody);
    const wrongMerchantRes = await request(app.getHttpServer())
      .post('/api/v1/payments/tingee/direct-debit-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', wrongMerchantSigned.timestamp)
      .set('x-signature', wrongMerchantSigned.signature)
      .send(wrongMerchantBody);
    expect(wrongMerchantRes.status).toBe(400);
    expect(wrongMerchantRes.body.errorCode).toBe('WEBHOOK_MERCHANT_MISMATCH');

    // 6. Callback đúng chữ ký nhưng get-subscription-status của provider báo PENDING (chưa ACTIVE thật)
    jest.spyOn(ddAdapter, 'getSubscriptionStatus').mockResolvedValueOnce({
      subscriptionId: `sub-${providerRequestId}`,
      status: 'PENDING',
      providerStatus: 'PENDING',
      rawCode: '00',
    });
    const unconfirmedStatusRes = await request(app.getHttpServer())
      .post('/api/v1/payments/tingee/direct-debit-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', signed.timestamp)
      .set('x-signature', signed.signature)
      .send(rawBody);
    expect(unconfirmedStatusRes.status).toBe(400);
    expect(unconfirmedStatusRes.body.errorCode).toBe(
      'MANDATE_PROVIDER_STATUS_NOT_ACTIVE',
    );

    // Đảm bảo sau mọi cuộc tấn công giả mạo, mandate vẫn giữ nguyên trạng thái PENDING
    const dbRow = await subscriptionRepo.findDirectDebitMandateById(
      dataSource.manager,
      mandateId,
    );
    expect(dbRow?.status).toBe('PENDING');
    expect(dbRow?.encrypted_token_ref).toBeNull();
  });

  it('should mask token', async () => {
    await setupApp();

    const rawPhone = '0987654321';
    const rawTokenRef = 'tok-live-sensitive-mandate-secret-778899';
    const rawSubscriptionId = 'sub-tingee-private-id-112233';
    const rawAccountNumber = '00110099887766';

    // 1. Khởi tạo mandate
    const authRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/direct-debit/authorize')
      .set('Authorization', bearer(USER_7))
      .send({
        bankBin: '970436',
        phone: rawPhone,
        returnUrl: 'https://app.giftmatch.vn/billing/direct-debit/return',
        accountHolderName: 'TRAN THI B',
      });

    expect(authRes.status).toBe(201);
    expect(authRes.body.maskedPhone).toBe('******4321');
    expect(JSON.stringify(authRes.body)).not.toContain(rawPhone);
    expect(JSON.stringify(authRes.body)).not.toContain(rawSubscriptionId);
    expect(authRes.body.tokenRef).toBeUndefined();
    expect(authRes.body.subscriptionId).toBeUndefined();

    const mandateId = String(authRes.body.mandateId);
    const providerRequestId = String(authRes.body.providerRequestId);

    // 2. Kích hoạt qua signed register webhook
    const rawWebhook = JSON.stringify({
      type: 'register',
      code: '00',
      requestId: providerRequestId,
      subscriptionId: rawSubscriptionId,
      tokenRef: rawTokenRef,
      status: 'ACTIVE',
      accountNumber: rawAccountNumber,
      accountHolderName: 'TRAN THI B',
      requiresAccountConfirmationPerCharge: true,
      clientId: TEST_TINGEE_CLIENT_ID,
    });
    const signed = signRawTingeeWebhook(rawWebhook);

    const webhookRes = await request(app.getHttpServer())
      .post('/api/v1/payments/tingee/direct-debit-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', signed.timestamp)
      .set('x-signature', signed.signature)
      .send(rawWebhook);

    expect(webhookRes.status).toBe(200);
    expect(JSON.stringify(webhookRes.body)).not.toContain(rawTokenRef);
    expect(JSON.stringify(webhookRes.body)).not.toContain(rawSubscriptionId);
    expect(JSON.stringify(webhookRes.body)).not.toContain(rawAccountNumber);

    // 3. Kiểm tra lưu trữ mã hoá at-rest (AES-256-GCM enc:v1:...) trong direct_debit_mandate
    const storedRow = await subscriptionRepo.findDirectDebitMandateById(
      dataSource.manager,
      mandateId,
    );
    expect(storedRow).not.toBeNull();
    expect(isEncryptedMandateSecret(storedRow?.encrypted_token_ref)).toBe(true);
    expect(isEncryptedMandateSecret(storedRow?.encrypted_phone)).toBe(true);
    expect(storedRow?.encrypted_token_ref).not.toContain(rawTokenRef);
    expect(storedRow?.encrypted_phone).not.toContain(rawPhone);
    expect(
      decryptMandateSecret(storedRow!.encrypted_token_ref!, TEST_JWT_SECRET),
    ).toBe(rawTokenRef);
    expect(
      decryptMandateSecret(storedRow!.encrypted_phone, TEST_JWT_SECRET),
    ).toBe(rawPhone);
    expect(storedRow?.masked_phone).toBe('******4321');
    expect(storedRow?.masked_account).toBe('****7766');

    // Kiểm tra inbox_message cũng đã redact tokenRef và mask subscriptionId
    const inboxRows = await subscriptionRepo.findAllInboxMessages(
      dataSource.manager,
    );
    expect(inboxRows.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(inboxRows)).not.toContain(rawTokenRef);
    expect(JSON.stringify(inboxRows)).not.toContain(rawSubscriptionId);

    // 4. Kiểm tra GET /direct-debit/status không bao giờ lộ tokenRef, subscriptionId, số điện thoại hay số tài khoản đầy đủ
    const statusRes = await request(app.getHttpServer())
      .get('/api/v1/subscriptions/direct-debit/status')
      .query({ mandateId })
      .set('Authorization', bearer(USER_7));

    expect(statusRes.status).toBe(200);
    expect(statusRes.body.maskedPhone).toBe('******4321');
    expect(statusRes.body.maskedAccount).toBe('****7766');
    expect(statusRes.body.tokenRef).toBeUndefined();
    expect(statusRes.body.encryptedTokenRef).toBeUndefined();
    expect(statusRes.body.subscriptionId).toBeUndefined();
    expect(JSON.stringify(statusRes.body)).not.toContain(rawTokenRef);
    expect(JSON.stringify(statusRes.body)).not.toContain(rawSubscriptionId);
    expect(JSON.stringify(statusRes.body)).not.toContain(rawPhone);
    expect(JSON.stringify(statusRes.body)).not.toContain(rawAccountNumber);

    // 5. Cố tình lưu plaintext tokenRef xuống repository phải bị chặn ngay lập tức
    await expect(
      subscriptionRepo.updateDirectDebitMandate(dataSource.manager, mandateId, {
        encryptedTokenRef: 'plaintext-token-not-encrypted',
      }),
    ).rejects.toThrow('PLAINTEXT_TOKEN_REF_AT_REST_FORBIDDEN');
  });

  it('should enforce owner-only access, deduplicate callbacks via single-handler router, and handle unlink timeout safely while preserving paid subscription period', async () => {
    const paidExpiresAt = new Date(Date.now() + 25 * 24 * 3600 * 1000);
    await setupApp({
      subscriptions: [
        {
          id: 501,
          user_id: USER_7.id,
          plan_id: 2, // PLUS_MONTHLY
          status: 'ACTIVE',
          started_at: new Date(Date.now() - 5 * 24 * 3600 * 1000),
          expires_at: paidExpiresAt,
          auto_renew: true,
          next_billing_at: paidExpiresAt,
          preferred_provider: 'TINGEE',
          renewal_metadata: {
            paymentMethod: {
              method: 'DIRECT_DEBIT',
              provider: 'TINGEE',
              bankBin: '970436',
              bankCode: 'VCB',
              accountNumber: '****6789',
            },
          },
          cancelled_at: null,
          created_at: new Date(Date.now() - 5 * 24 * 3600 * 1000),
          updated_at: new Date(Date.now() - 5 * 24 * 3600 * 1000),
        },
      ],
      payments: [
        {
          id: 'pay-dd-501',
          user_id: USER_7.id,
          subscription_id: null,
          plan_id: 2,
          order_code: 'GM-20261109-DD501',
          transaction_type: 'INITIAL',
          amount: 49000,
          amount_paid: 0,
          provider: 'TINGEE',
          provider_tx_id: null,
          payment_data: {
            paymentMethod: 'DIRECT_DEBIT',
          },
          plan_snapshot: null,
          expires_at: null,
          raw_webhook_payload: null,
          deleted_at: null,
          status: 'PENDING',
          paid_at: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ],
    });

    // 1. Kiểm tra TingeeWebhookRouter chỉ đăng ký đúng 1 handler cho mỗi loại sự kiện ('register' | 'transaction')
    const router = subscriptionService.getWebhookRouter();
    expect(router.getRegisteredHandlerCount('register')).toBe(1);
    expect(router.getRegisteredHandlerCount('transaction')).toBe(1);
    expect(() =>
      router.registerHandler('register', () =>
        Promise.resolve({
          code: '00',
          message: 'dup',
          status: 'PROCESSED',
          orderCode: 'X',
          providerTxId: null,
          subscriptionStatus: 'ACTIVE',
          idempotentReplay: false,
          reconciliationRequired: false,
          outboxEventId: null,
        }),
      ),
    ).toThrow('Loại sự kiện webhook Tingee');

    // 2. User 7 khởi tạo và kích hoạt mandate
    const authRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/direct-debit/authorize')
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'idem-dd-user7-001')
      .send({
        bankBin: '970436',
        phone: '0912345678',
        returnUrl: 'https://app.giftmatch.vn/billing/direct-debit/return',
      });
    expect(authRes.status).toBe(201);
    const mandateId = String(authRes.body.mandateId);
    const providerRequestId = String(authRes.body.providerRequestId);

    // Gọi lại cùng Idempotency-Key trả kết quả idempotent (replayed = true)
    const replayAuthRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/direct-debit/authorize')
      .set('Authorization', bearer(USER_7))
      .set('Idempotency-Key', 'idem-dd-user7-001')
      .send({
        bankBin: '970436',
        phone: '0912345678',
        returnUrl: 'https://app.giftmatch.vn/billing/direct-debit/return',
      });
    expect(replayAuthRes.status).toBe(201);
    expect(replayAuthRes.body.replayed).toBe(true);
    expect(replayAuthRes.body.mandateId).toBe(mandateId);

    // Kích hoạt mandate qua signed register callback
    const registerRaw = JSON.stringify({
      type: 'register',
      code: '00',
      requestId: providerRequestId,
      subscriptionId: `sub-${providerRequestId}`,
      tokenRef: 'tok-dd-user7-active',
      status: 'ACTIVE',
      maskedAccount: '****6789',
      clientId: TEST_TINGEE_CLIENT_ID,
    });
    const registerSigned = signRawTingeeWebhook(registerRaw);
    const regWebhook1 = await request(app.getHttpServer())
      .post('/api/v1/payments/tingee/direct-debit-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', registerSigned.timestamp)
      .set('x-signature', registerSigned.signature)
      .send(registerRaw);
    expect(regWebhook1.status).toBe(200);
    expect(regWebhook1.body.code).toBe('00');
    expect(regWebhook1.body.idempotentReplay).toBe(false);

    // Callback register trùng lần 2 -> trả code = '02', ALREADY_PROCESSED_IDEMPOTENT
    const regWebhook2 = await request(app.getHttpServer())
      .post('/api/v1/payments/tingee/direct-debit-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', registerSigned.timestamp)
      .set('x-signature', registerSigned.signature)
      .send(registerRaw);
    expect(regWebhook2.status).toBe(200);
    expect(regWebhook2.body.code).toBe('02');
    expect(regWebhook2.body.status).toBe('ALREADY_PROCESSED_IDEMPOTENT');
    expect(regWebhook2.body.idempotentReplay).toBe(true);

    // 3. Gửi sự kiện type = 'transaction' vào cùng endpoint /direct-debit-webhook -> router phân luồng sang handler transaction
    const txRaw = JSON.stringify({
      type: 'transaction',
      code: '00',
      orderCode: 'GM-20261109-DD501',
      transactionId: 'TXN-DD-501',
      amount: 49000,
      currency: 'VND',
      status: 'SUCCESS',
      clientId: TEST_TINGEE_CLIENT_ID,
    });
    const txSigned = signRawTingeeWebhook(txRaw);
    const txWebhookRes = await request(app.getHttpServer())
      .post('/api/v1/payments/tingee/direct-debit-webhook')
      .set('Content-Type', 'application/json')
      .set('x-request-timestamp', txSigned.timestamp)
      .set('x-signature', txSigned.signature)
      .send(txRaw);
    expect(txWebhookRes.status).toBe(200);
    expect(txWebhookRes.body.code).toBe('00');
    expect(txWebhookRes.body.orderCode).toBe('GM-20261109-DD501');

    // 4. User 8 (không phải chủ mandate) cố xem status hoặc unlink mandate của User 7 -> 403 FORBIDDEN_MANDATE_OWNER
    const crossStatusRes = await request(app.getHttpServer())
      .get('/api/v1/subscriptions/direct-debit/status')
      .query({ mandateId })
      .set('Authorization', bearer(USER_8));
    expect(crossStatusRes.status).toBe(403);
    expect(crossStatusRes.body.errorCode).toBe('FORBIDDEN_MANDATE_OWNER');

    const crossUnlinkRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/direct-debit/unlink')
      .set('Authorization', bearer(USER_8))
      .send({ mandateId });
    expect(crossUnlinkRes.status).toBe(403);
    expect(crossUnlinkRes.body.errorCode).toBe('FORBIDDEN_MANDATE_OWNER');

    // 5. User 7 gọi unlink khi provider bị timeout -> chuyển sang UNLINK_UNKNOWN, requiresReconciliation = true, tắt auto_renew nhưng GIỮ NGUYÊN gói đã trả tiền
    jest.spyOn(ddAdapter, 'cancelMandate').mockRejectedValueOnce(
      new GatewayTimeoutException({
        errorCode: 'PAYMENT_PROVIDER_TIMEOUT',
        message: 'Cổng thanh toán Tingee phản hồi quá thời gian.',
      }),
    );

    const unlinkTimeoutRes = await request(app.getHttpServer())
      .post('/api/v1/subscriptions/direct-debit/unlink')
      .set('Authorization', bearer(USER_7))
      .send({ mandateId, reason: 'SWITCH_TO_MANUAL_RENEWAL' });

    expect(unlinkTimeoutRes.status).toBe(200);
    expect(unlinkTimeoutRes.body.status).toBe('UNLINK_UNKNOWN');
    expect(unlinkTimeoutRes.body.requiresReconciliation).toBe(true);
    expect(unlinkTimeoutRes.body.autoRenewDisabled).toBe(true);
    expect(unlinkTimeoutRes.body.paidSubscriptionPreserved).toBe(true);
    expect(unlinkTimeoutRes.body.subscriptionExpiresAt).not.toBeNull();

    // Kiểm tra gói thuê bao đã thanh toán của User 7 vẫn ACTIVE nhưng autoRenew = false
    const meAfterUnlinkTimeout = await request(app.getHttpServer())
      .get('/api/v1/subscriptions/me')
      .set('Authorization', bearer(USER_7));
    expect(meAfterUnlinkTimeout.status).toBe(200);
    expect(meAfterUnlinkTimeout.body.tier).toBe('PLUS');
    expect(meAfterUnlinkTimeout.body.autoRenew).toBe(false);

    // 6. Khi đối soát lại qua GET /direct-debit/status?refreshFromProvider=true và provider báo INACTIVE -> chuyển sang REVOKED
    jest.spyOn(ddAdapter, 'getSubscriptionStatus').mockResolvedValueOnce({
      subscriptionId: `sub-${providerRequestId}`,
      status: 'INACTIVE',
      providerStatus: 'CANCELLED',
      rawCode: '00',
    });

    const reconciledStatusRes = await request(app.getHttpServer())
      .get('/api/v1/subscriptions/direct-debit/status')
      .query({ mandateId, refreshFromProvider: 'true' })
      .set('Authorization', bearer(USER_7));

    expect(reconciledStatusRes.status).toBe(200);
    expect(reconciledStatusRes.body.status).toBe('REVOKED');
    expect(reconciledStatusRes.body.requiresReconciliation).toBe(false);
    expect(reconciledStatusRes.body.revokedAt).not.toBeNull();
  });
});
