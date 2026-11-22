import { inspect } from 'node:util';
import { BillingConfigValidationError } from '../../../src/common/utils/env.util';
import { TingeeConfig } from '../../../src/config/tingee-config.type';
import { buildTingeeConfig } from '../../../src/config/tingee.config';
import { TingeeClient } from '../../../src/modules/tingee/tingee.client';
import {
  TingeeError,
  TingeeTransportError,
} from '../../../src/modules/tingee/tingee.errors';
import {
  TingeeHttpRequest,
  TingeeHttpResponse,
  TingeeHttpTransport,
} from '../../../src/modules/tingee/tingee-http.transport';
import {
  computeTingeeSignature,
  formatTingeeRequestTimestamp,
  hmacSha512Hex,
  serializeTingeeBody,
  TingeeDirectDebitSigner,
  TingeeGatewaySigner,
  verifyTingeeSignature,
} from '../../../src/modules/tingee/tingee-signer';

jest.setTimeout(120000);

/** Giá trị CHỈ dùng cho test, không phải credential thật. */
const TEST_CLIENT_ID = 'tingee-test-client-id-0001';
const TEST_SECRET = 'tingee-test-vector-secret-0123456789';

/** 2026-06-07 14:30:00.123 (UTC+7) — trùng timestamp ví dụ trong tài liệu Tingee. */
const FIXED_NOW = new Date('2026-06-07T07:30:00.123Z');
const FIXED_TS = '20260607143000123';

/** Body ví dụ trong tài liệu Tingee Open API (create-va). */
const DOC_EXAMPLE_BODY = {
  accountType: 'personal-account',
  bankName: 'OCB',
  accountNumber: '123456789',
  accountName: 'NGUYEN VAN A',
  merchantName: 'NGUYEN VAN A',
  merchantAddress: 'Hanoi',
};
/**
 * Vector tính theo công thức chuẩn `@tingee/sdk-node`:
 * - POST/PUT/DELETE: HMAC-SHA512(secret, `${ts}:${JSON.stringify(body)}`)
 * - GET (không body): HMAC-SHA512(secret, `${ts}:{}`)
 */
const DOC_EXAMPLE_POST_SIGNATURE =
  '0037b2b242b205bcdf014a47c6a28adc60c1f1993cd3eb023ded450ff7d698b3091a7864b6607582a93d57f0a5ce6d7c0d6628bc33ed59744132efa4de8fe537';
const DOC_EXAMPLE_GET_SIGNATURE =
  'e407c799c3a4482ffb233479535793c7b0b2770b4b1d5340e5ec1f12bd06ad039e4200b4d0e3eec5726820fe1828dd931dead3c63f9d546477adf9346444fefa';

type Responder = (req: TingeeHttpRequest) => TingeeHttpResponse | Error;

class MockTingeeTransport implements TingeeHttpTransport {
  readonly requests: TingeeHttpRequest[] = [];
  private readonly queue: Responder[] = [];

  enqueue(...responders: Responder[]): this {
    this.queue.push(...responders);
    return this;
  }

  send(request: TingeeHttpRequest): Promise<TingeeHttpResponse> {
    this.requests.push(request);
    const responder = this.queue.shift();
    if (!responder) {
      return Promise.reject(
        new Error('MockTingeeTransport: no response queued'),
      );
    }
    const result = responder(request);
    return result instanceof Error
      ? Promise.reject(result)
      : Promise.resolve(result);
  }
}

const ok =
  (data: unknown): Responder =>
  () => ({
    status: 200,
    bodyText: JSON.stringify({ code: '00', message: 'Success', data }),
  });
const business =
  (code: string, message: string): Responder =>
  () => ({ status: 200, bodyText: JSON.stringify({ code, message }) });
const http =
  (status: number, body = ''): Responder =>
  () => ({ status, bodyText: body });
const timeout: Responder = () => new TingeeTransportError('TIMEOUT');
const network: Responder = () => new TingeeTransportError('NETWORK');

function uatConfig(extra: Record<string, string> = {}): TingeeConfig {
  return buildTingeeConfig({
    NODE_ENV: 'test',
    TINGEE_ENV: 'uat',
    TINGEE_CLIENT_ID: TEST_CLIENT_ID,
    TINGEE_SECRET_TOKEN: TEST_SECRET,
    TINGEE_RETRY_BASE_DELAY_MS: '0',
    ...extra,
  });
}

function makeClient(
  transport: MockTingeeTransport,
  config: TingeeConfig | undefined = uatConfig(),
) {
  const logs: string[] = [];
  const logger = {
    log: (m: unknown) => logs.push(String(m)),
    warn: (m: unknown) => logs.push(String(m)),
    error: (m: unknown) => logs.push(String(m)),
  };
  const sleeps: number[] = [];
  const client = new TingeeClient(config, transport, {
    now: () => FIXED_NOW,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    logger,
  });
  return { client, logs, sleeps };
}

const BILL = {
  requestId: 'GM-DD-0001-1',
  subscriptionId: 'sub-001',
  tokenRef: 'tokref-very-sensitive-001',
  amount: 49000,
  description: 'GiftMatch PLUS_MONTHLY ky 1',
};

describe('Tingee signer', () => {
  it('should match official signing test vector', () => {
    // RFC 4231 Test Case 2 — vector chính thức cho primitive HMAC-SHA512.
    expect(hmacSha512Hex('Jefe', 'what do ya want for nothing?')).toBe(
      '164b7a7bfcf819e2e395fbe73b56e0a387bd64222e831fd610270cd7ea2505549758bf75c05a994a6d034f65f8f0e6fdcaeab1a34d4a6b4b636e070a38bce737',
    );
    // Công thức Tingee: `${timestamp}:${minifiedBody}` / `${timestamp}:` cho GET.
    expect(formatTingeeRequestTimestamp(FIXED_NOW)).toBe(FIXED_TS);
    expect(
      computeTingeeSignature(
        TEST_SECRET,
        FIXED_TS,
        JSON.stringify(DOC_EXAMPLE_BODY),
      ),
    ).toBe(DOC_EXAMPLE_POST_SIGNATURE);
    expect(computeTingeeSignature(TEST_SECRET, FIXED_TS, null)).toBe(
      DOC_EXAMPLE_GET_SIGNATURE,
    );
    expect(
      verifyTingeeSignature(
        TEST_SECRET,
        FIXED_TS,
        JSON.stringify(DOC_EXAMPLE_BODY),
        DOC_EXAMPLE_POST_SIGNATURE.toUpperCase(),
      ),
    ).toBe(true);
    expect(
      verifyTingeeSignature(
        TEST_SECRET,
        FIXED_TS,
        '{}',
        DOC_EXAMPLE_POST_SIGNATURE,
      ),
    ).toBe(false);
  });

  it('should format timestamp in UTC+7 independent of host timezone', () => {
    expect(
      formatTingeeRequestTimestamp(new Date('2026-12-31T17:59:59.007Z')),
    ).toBe('20270101005959007');
  });

  it('should sign gateway and direct debit with separate serialization rules', () => {
    const config = uatConfig();
    const secret = config.secretToken;
    if (!secret) throw new Error('missing secret');
    const gw = new TingeeGatewaySigner(TEST_CLIENT_ID, secret);
    const dd = new TingeeDirectDebitSigner(TEST_CLIENT_ID, secret);

    const signedPost = gw.sign({
      method: 'POST',
      body: DOC_EXAMPLE_BODY,
      now: FIXED_NOW,
    });
    expect(signedPost.channel).toBe('GATEWAY');
    expect(signedPost.bodyText).toBe(JSON.stringify(DOC_EXAMPLE_BODY));
    expect(signedPost.headers['x-signature']).toBe(DOC_EXAMPLE_POST_SIGNATURE);
    expect(signedPost.headers['x-request-timestamp']).toBe(FIXED_TS);
    expect(signedPost.headers['x-client-id']).toBe(TEST_CLIENT_ID);
    expect(() =>
      gw.sign({ method: 'GET', body: null, now: FIXED_NOW }),
    ).toThrow();

    const signedGet = dd.sign({ method: 'GET', body: null, now: FIXED_NOW });
    expect(signedGet.channel).toBe('DIRECT_DEBIT');
    expect(signedGet.bodyText).toBeNull();
    expect(signedGet.headers['x-signature']).toBe(DOC_EXAMPLE_GET_SIGNATURE);
    expect(signedGet.headers['Content-Type']).toBeUndefined();
    expect(() =>
      dd.sign({ method: 'GET', body: { a: 1 }, now: FIXED_NOW }),
    ).toThrow();
    expect(() =>
      dd.sign({ method: 'DELETE', body: null, now: FIXED_NOW }),
    ).toThrow();
  });

  it('should sign the exact bytes sent on the wire', () => {
    expect(serializeTingeeBody({ a: 1, b: undefined, c: 'x' })).toBe(
      '{"a":1,"c":"x"}',
    );
  });
});

describe('Tingee config', () => {
  it('should mask secrets', () => {
    const config = uatConfig();
    const serialized = JSON.stringify(config);
    const inspected = inspect(config, { depth: 5 });
    expect(serialized).not.toContain(TEST_SECRET);
    expect(inspected).not.toContain(TEST_SECRET);
    expect(String(config.secretToken)).toBe('[REDACTED]');
    expect(config.secretToken?.reveal()).toBe(TEST_SECRET);
  });

  it('should be not configured without credentials and fail closed', async () => {
    const transport = new MockTingeeTransport();
    const config = buildTingeeConfig({ NODE_ENV: 'test' });
    expect(config.configured).toBe(false);
    expect(config.baseUrl).toBe('https://uat-open-api.tingee.vn');
    const { client } = makeClient(transport, config);
    await expect(
      client.createPaymentLink({
        requestId: 'r',
        orderId: 'o',
        amount: 1000,
        description: 'd',
      }),
    ).rejects.toMatchObject({ kind: 'NOT_CONFIGURED' });
    expect(transport.requests).toHaveLength(0);
  });

  it('should default production host and reject UAT in production', () => {
    const prod = buildTingeeConfig({
      NODE_ENV: 'production',
      TINGEE_CLIENT_ID: TEST_CLIENT_ID,
      TINGEE_SECRET_TOKEN: TEST_SECRET,
    });
    expect(prod.environment).toBe('production');
    expect(prod.baseUrl).toBe('https://open-api.tingee.vn');
    expect(() =>
      buildTingeeConfig({
        NODE_ENV: 'production',
        TINGEE_ENV: 'uat',
        TINGEE_CLIENT_ID: TEST_CLIENT_ID,
        TINGEE_SECRET_TOKEN: TEST_SECRET,
      }),
    ).toThrow(BillingConfigValidationError);
  });

  it('should reject hosts outside allowlist, http, partial credentials and bad bounds without leaking values', () => {
    const cases: Record<string, string>[] = [
      { TINGEE_BASE_URL: 'https://evil.example.com' },
      { TINGEE_BASE_URL: 'http://uat-open-api.tingee.vn' },
      { TINGEE_ALLOWED_HOSTS: '127.0.0.1' },
      {
        TINGEE_ENV: 'production',
        TINGEE_BASE_URL: 'https://uat-open-api.tingee.vn',
      },
      { TINGEE_API_VERSION: 'v2' },
      { TINGEE_TIMEOUT_MS: '100' },
      { TINGEE_MAX_RETRIES: '9' },
    ];
    for (const extra of cases) {
      expect(() => uatConfig(extra)).toThrow(BillingConfigValidationError);
    }
    try {
      buildTingeeConfig({ NODE_ENV: 'test', TINGEE_SECRET_TOKEN: TEST_SECRET });
      throw new Error('expected failure');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(BillingConfigValidationError);
      expect((error as Error).message).not.toContain(TEST_SECRET);
    }
  });
});

describe('TingeeClient', () => {
  it('should call gateway create-link on the UAT host with signed headers', async () => {
    const transport = new MockTingeeTransport().enqueue(
      ok({
        checkoutUrl: 'https://pay.tingee.vn/c/abc',
        qrCodeUrl: 'https://qr.tingee.vn/abc',
      }),
    );
    const { client } = makeClient(transport);
    const result = await client.createPaymentLink({
      requestId: 'GM-ORD-1',
      orderId: 'GM-ORD-1',
      amount: 49000,
      description: 'GiftMatch PLUS',
      returnUrl: 'https://giftmatch.vn/checkout/return',
    });
    expect(result.checkoutUrl).toBe('https://pay.tingee.vn/c/abc');
    const req = transport.requests[0];
    expect(req.method).toBe('POST');
    expect(req.url).toBe(
      'https://uat-open-api.tingee.vn/v1/payment-gateway/create-link',
    );
    expect(req.headers['x-signature']).toBe(
      computeTingeeSignature(TEST_SECRET, FIXED_TS, req.bodyText),
    );
    expect(JSON.parse(req.bodyText ?? '{}')).toEqual({
      requestId: 'GM-ORD-1',
      orderId: 'GM-ORD-1',
      amount: 49000,
      description: 'GiftMatch PLUS',
      returnUrl: 'https://giftmatch.vn/checkout/return',
    });
  });

  it('should use direct debit endpoints with GET query signing and DELETE body', async () => {
    const transport = new MockTingeeTransport().enqueue(
      ok({ subscriptionId: 'sub-001', confirmId: 'cf-1' }),
      ok({ subscriptionId: 'sub-001', status: 'ACTIVE' }),
      ok({ transactionId: 'tx-1', status: 'SUCCESS', amount: 49000 }),
      ok(null),
    );
    const { client } = makeClient(transport);
    await client.registerDirectDebit({ requestId: 'reg-1', customerId: 'u-1' });
    const sub = await client.getSubscriptionStatus({
      requestId: 'q-1',
      subscriptionId: 'sub-001',
    });
    const tx = await client.getTransactionStatus({
      requestId: 'q-2',
      transactionId: 'tx-1',
    });
    await client.deleteSubscription({
      requestId: 'del-1',
      subscriptionId: 'sub-001',
    });

    expect(sub.status).toBe('ACTIVE');
    expect(tx.status).toBe('SUCCESS');
    const [reg, getSub, getTx, del] = transport.requests;
    expect(reg.url).toBe(
      'https://uat-open-api.tingee.vn/v1/direct-debit/register',
    );
    expect(getSub.method).toBe('GET');
    expect(getSub.url).toBe(
      'https://uat-open-api.tingee.vn/v1/direct-debit/get-subscription-status?requestId=q-1&subscriptionId=sub-001',
    );
    expect(getSub.bodyText).toBeNull();
    expect(getSub.headers['x-signature']).toBe(DOC_EXAMPLE_GET_SIGNATURE);
    expect(getTx.url).toContain('/v1/direct-debit/get-transaction-status?');
    expect(del.method).toBe('DELETE');
    expect(del.url).toBe(
      'https://uat-open-api.tingee.vn/v1/direct-debit/delete-subscription',
    );
    expect(del.bodyText).toBe(
      '{"requestId":"del-1","subscriptionId":"sub-001"}',
    );
  });

  it('should reject provider business error in 200', async () => {
    const transport = new MockTingeeTransport().enqueue(
      business('99', 'Invalid signature'),
    );
    const { client } = makeClient(transport);
    const error = await client
      .createPaymentLink({
        requestId: 'r1',
        orderId: 'o1',
        amount: 1000,
        description: 'd',
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TingeeError);
    expect(error).toMatchObject({
      kind: 'BUSINESS',
      httpStatus: 200,
      providerCode: '99',
      retryable: false,
    });
    expect(transport.requests).toHaveLength(1);
  });

  it('should treat 200 without code or with non-JSON body as invalid response', async () => {
    const transport = new MockTingeeTransport().enqueue(
      http(200, '{"message":"ok"}'),
      http(200, '<html>ok</html>'),
    );
    const { client } = makeClient(transport);
    await expect(
      client.getSubscriptionStatus({ requestId: 'q', subscriptionId: 's' }),
    ).rejects.toMatchObject({ kind: 'INVALID_RESPONSE' });
    await expect(
      client.getSubscriptionStatus({ requestId: 'q', subscriptionId: 's' }),
    ).rejects.toMatchObject({ kind: 'INVALID_RESPONSE' });
  });

  it('should not retry 4xx', async () => {
    const transport = new MockTingeeTransport().enqueue(
      http(401, '{"code":"401","message":"Unauthorized"}'),
    );
    const { client } = makeClient(transport);
    await expect(
      client.getSubscriptionStatus({ requestId: 'q', subscriptionId: 's' }),
    ).rejects.toMatchObject({ kind: 'HTTP_4XX', httpStatus: 401, attempts: 1 });
    expect(transport.requests).toHaveLength(1);
  });

  it('should retry network, timeout and 5xx with bounded exponential backoff', async () => {
    const transport = new MockTingeeTransport().enqueue(
      network,
      timeout,
      ok({ subscriptionId: 's', status: 'PENDING' }),
    );
    const { client, sleeps } = makeClient(
      transport,
      uatConfig({ TINGEE_RETRY_BASE_DELAY_MS: '100' }),
    );
    const res = await client.getSubscriptionStatus({
      requestId: 'q',
      subscriptionId: 's',
    });
    expect(res.status).toBe('PENDING');
    expect(transport.requests).toHaveLength(3);
    expect(sleeps).toEqual([100, 200]);

    const failing = new MockTingeeTransport().enqueue(
      http(502),
      http(503),
      http(500),
      http(500),
    );
    const { client: c2 } = makeClient(failing);
    await expect(
      c2.getSubscriptionStatus({ requestId: 'q', subscriptionId: 's' }),
    ).rejects.toMatchObject({ kind: 'HTTP_5XX', attempts: 3 });
    expect(failing.requests).toHaveLength(3);
  });

  it('should re-sign every retry with a fresh timestamp', async () => {
    const times = [
      new Date('2026-06-07T07:30:00.123Z'),
      new Date('2026-06-07T07:30:01.456Z'),
    ];
    const transport = new MockTingeeTransport().enqueue(
      timeout,
      ok('https://pay.tingee.vn/x'),
    );
    const client = new TingeeClient(uatConfig(), transport, {
      now: () => times.shift() ?? new Date(),
      sleep: () => Promise.resolve(),
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    });
    await client.createPaymentLink({
      requestId: 'r',
      orderId: 'o',
      amount: 1000,
      description: 'd',
    });
    const [a, b] = transport.requests;
    expect(a.headers['x-request-timestamp']).toBe('20260607143000123');
    expect(b.headers['x-request-timestamp']).toBe('20260607143001456');
    expect(a.headers['x-signature']).not.toBe(b.headers['x-signature']);
  });

  it('should never retry payment-bill and reconcile before any retry on timeout', async () => {
    const transport = new MockTingeeTransport().enqueue(
      timeout,
      ok({
        transactionId: 'tx-9',
        requestId: BILL.requestId,
        status: 'SUCCESS',
        amount: 49000,
      }),
    );
    const { client } = makeClient(transport);
    const result = await client.chargePaymentBillSafely(BILL);
    expect(result).toMatchObject({
      outcome: 'RECONCILED',
      reconcileAttempted: true,
      requiresReconciliation: false,
      transaction: { status: 'SUCCESS', transactionId: 'tx-9' },
    });
    expect(transport.requests.map((r) => r.url.split('?')[0])).toEqual([
      'https://uat-open-api.tingee.vn/v1/direct-debit/payment-bill',
      'https://uat-open-api.tingee.vn/v1/direct-debit/get-transaction-status',
    ]);
    expect(
      transport.requests.filter((r) => r.url.includes('/payment-bill')),
    ).toHaveLength(1);
  });

  it('should return UNKNOWN and block new charge when reconcile is unavailable', async () => {
    const transport = new MockTingeeTransport().enqueue(
      http(504),
      network,
      network,
      network,
    );
    const { client } = makeClient(transport);
    const result = await client.chargePaymentBillSafely(BILL);
    expect(result).toEqual({
      outcome: 'UNKNOWN',
      transaction: null,
      requiresReconciliation: true,
      reconcileAttempted: true,
    });
    expect(
      transport.requests.filter((r) => r.url.includes('/payment-bill')),
    ).toHaveLength(1);
  });

  it('should surface definitive payment-bill rejection without reconcile or retry', async () => {
    const transport = new MockTingeeTransport().enqueue(
      business('51', 'Insufficient funds'),
    );
    const { client } = makeClient(transport);
    await expect(client.chargePaymentBillSafely(BILL)).rejects.toMatchObject({
      kind: 'BUSINESS',
      providerCode: '51',
    });
    expect(transport.requests).toHaveLength(1);
  });

  it('should not accept success when provider amount mismatches or status is unknown', async () => {
    const transport = new MockTingeeTransport().enqueue(
      ok({ transactionId: 'tx-1', status: 'SUCCESS', amount: 1000 }),
      ok({ transactionId: 'tx-2', status: 'WEIRD_STATE' }),
    );
    const { client } = makeClient(transport);
    const mismatch = await client.chargePaymentBillSafely(BILL);
    expect(mismatch.transaction?.status).toBe('UNKNOWN');
    expect(mismatch.requiresReconciliation).toBe(true);
    const unknown = await client.chargePaymentBillSafely({
      ...BILL,
      requestId: 'GM-DD-0001-2',
    });
    expect(unknown.transaction?.status).toBe('UNKNOWN');
  });

  it('should mask secrets in errors and logs', async () => {
    const fakeJwtHeader = Buffer.from(
      JSON.stringify({ alg: 'HS256' }),
      'utf8',
    ).toString('base64url');
    const fakeJwtPayload = Buffer.from(
      JSON.stringify({ sub: '1' }),
      'utf8',
    ).toString('base64url');
    const fakeJwtToken = [fakeJwtHeader, fakeJwtPayload, 'abc'].join('.');
    const transport = new MockTingeeTransport().enqueue(
      timeout,
      business('99', ['bad token', TEST_SECRET, fakeJwtToken].join(' ')),
    );
    const { client, logs } = makeClient(transport);
    const result = await client.chargePaymentBillSafely(BILL);
    expect(result.outcome).toBe('UNKNOWN');

    const t2 = new MockTingeeTransport().enqueue(
      business('99', ['Authorization:', 'Bearer', TEST_SECRET].join(' ')),
    );
    const { client: c2 } = makeClient(t2);
    const err = await c2
      .createPaymentLink({
        requestId: 'r',
        orderId: 'o',
        amount: 1000,
        description: 'd',
      })
      .catch((e: unknown) => e);
    const dump = [
      ...logs,
      JSON.stringify(err),
      String(err),
      inspect(err),
      JSON.stringify(result),
    ].join('\n');
    expect(dump).not.toContain(TEST_SECRET);
    expect(dump).not.toContain(BILL.tokenRef);
    expect(dump).not.toContain(TEST_CLIENT_ID);
    expect(dump).not.toContain(DOC_EXAMPLE_POST_SIGNATURE);
    expect(dump).not.toMatch(/x-signature/i);
  });

  it('should refuse to call hosts outside the allowlist at request time', async () => {
    const transport = new MockTingeeTransport();
    const base = uatConfig();
    const tampered: TingeeConfig = {
      ...base,
      baseUrl: 'https://evil.example.com',
    };
    const { client } = makeClient(transport, tampered);
    await expect(
      client.getSubscriptionStatus({ requestId: 'q', subscriptionId: 's' }),
    ).rejects.toMatchObject({ kind: 'UNSAFE_URL' });
    expect(transport.requests).toHaveLength(0);
  });

  it('should send official OpenApiRegisterDto fields and parse string redirect URL from direct-debit/register', async () => {
    const authUrl =
      'https://direct-debit.tingee.vn/direct-debit?requestId=11111111-2222-4333-8444-555555555555&bankName=MBB';
    const transport = new MockTingeeTransport().enqueue(ok(authUrl));
    const { client } = makeClient(transport);

    const result = await client.registerDirectDebit({
      requestId: '11111111-2222-4333-8444-555555555555',
      bankBin: '970422',
      phone: '0912345678',
      accountName: 'NGUYEN VAN A',
      returnUrl: 'https://giftmatch.io.vn/thanh-toan',
    });

    expect(result.redirectUrl).toBe(authUrl);
    expect(result.rawCode).toBe('00');
    const sent = JSON.parse(transport.requests[0].bodyText ?? '{}') as Record<
      string,
      unknown
    >;
    expect(sent).toEqual({
      requestId: '11111111-2222-4333-8444-555555555555',
      bankBin: '970422',
      phone: '0912345678',
      accountName: 'NGUYEN VAN A',
      returnUrl: 'https://giftmatch.io.vn/thanh-toan',
    });
  });

  it('should normalize raw base64 PNG from generate-viet-qr and parse transaction/get-paging items', async () => {
    const transport = new MockTingeeTransport().enqueue(
      ok({
        qrCode: '00020101021238560010A000000727',
        qrCodeImage: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ',
      }),
      ok({
        totalCount: 1,
        items: [
          {
            transactionId: 'FT-998877',
            code: 'TX-998877',
            amount: 49000,
            type: 'credit',
            content: 'GIFTMATCH PRO GM8K4P9X2A',
            accountNumber: '101020057777',
            bankBin: '970422',
            transactionDate: '20261119143000',
          },
        ],
      }),
    );
    const { client } = makeClient(transport);

    const qr = await client.generateVietQr({
      bankName: 'MBB',
      bankBin: '970422',
      accountNumber: '101020057777',
      amount: 49000,
      content: 'GIFTMATCH PRO GM8K4P9X2A',
    });
    expect(qr.qrCodeImage).toBe(
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ',
    );

    const page = await client.getTransactionPaging({
      bankBin: '970422',
      filter: 'GM8K4P9X2A',
      startTime: '20261118143000',
      endTime: '20261119143000',
    });
    expect(page.totalCount).toBe(1);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      transactionId: 'FT-998877',
      amount: 49000,
      content: 'GIFTMATCH PRO GM8K4P9X2A',
    });
    expect(transport.requests[1].url).toBe(
      'https://uat-open-api.tingee.vn/v1/transaction/get-paging',
    );
  });
});
