import { buildTingeeConfig } from '../src/config/tingee.config';
import { TingeeSecret } from '../src/config/tingee-config.type';
import {
  computeTingeeSignature,
  formatTingeeRequestTimestamp,
  TingeeGatewaySigner,
} from '../src/modules/tingee/tingee-signer';
import { FetchTingeeHttpTransport } from '../src/modules/tingee/tingee-http.transport';
import { TingeeClient } from '../src/modules/tingee/tingee.client';

export interface TingeeUatPreflightStatus {
  readyForLiveUatSmoke: boolean;
  blockedReasons: string[];
  environment: string;
  baseUrl: string;
}

export function evaluateTingeeUatPreflight(
  env: NodeJS.ProcessEnv,
): TingeeUatPreflightStatus {
  const blockedReasons: string[] = [];
  const flagEnabled = env.BILLING_TINGEE_UAT_SMOKE === 'true';
  const tingeeEnv = (env.TINGEE_ENV ?? env.TINGEE_ENVIRONMENT ?? '')
    .trim()
    .toLowerCase();
  const baseUrl = (env.TINGEE_BASE_URL ?? '').trim();
  const clientId = (env.TINGEE_CLIENT_ID ?? '').trim();
  const secretToken = (env.TINGEE_SECRET_TOKEN ?? '').trim();

  if (!flagEnabled) {
    blockedReasons.push(
      'BILLING_TINGEE_UAT_SMOKE chưa bật (=true) để cho phép gọi mạng sang Tingee UAT sandbox',
    );
  }
  if (tingeeEnv !== 'uat') {
    blockedReasons.push(
      `TINGEE_ENV phải là 'uat' (hiện tại: '${tingeeEnv || 'unset'}') — nghiêm cấm chạy smoke tự động vào production`,
    );
  }
  if (
    !baseUrl.startsWith('https://') ||
    !baseUrl.toLowerCase().includes('uat')
  ) {
    blockedReasons.push(
      'TINGEE_BASE_URL phải là HTTPS endpoint thuộc môi trường UAT của Tingee',
    );
  }
  if (!clientId || clientId.startsWith('billing-test-only-')) {
    blockedReasons.push('Thiếu TINGEE_CLIENT_ID UAT được cấp phát thật');
  }
  if (!secretToken || secretToken.startsWith('billing-test-only-')) {
    blockedReasons.push('Thiếu TINGEE_SECRET_TOKEN UAT được cấp phát thật');
  }

  return {
    readyForLiveUatSmoke: blockedReasons.length === 0,
    blockedReasons,
    environment: tingeeEnv || 'unset',
    baseUrl: baseUrl || 'unset',
  };
}

const uatPreflight = evaluateTingeeUatPreflight(process.env);
const describeLiveTingeeUat = uatPreflight.readyForLiveUatSmoke
  ? describe
  : describe.skip;

describe('[UAT TINGEE — OFFLINE SAFETY GUARD & SIGNER CONTRACT] Tingee Preflight & Anti-Production Guard', () => {
  it('should block unapproved or production Tingee smoke execution and produce deterministic HMAC-SHA512 headers', () => {
    // 1. Chặn tuyệt đối cấu hình trỏ sang production trong automated smoke test
    const prodAttempt = evaluateTingeeUatPreflight({
      BILLING_TINGEE_UAT_SMOKE: 'true',
      TINGEE_ENVIRONMENT: 'production',
      TINGEE_BASE_URL: 'https://open-api.tingee.vn',
      TINGEE_CLIENT_ID: 'merchant-prod-01',
      TINGEE_SECRET_TOKEN: 'billing-test-only-placeholder',
    });
    expect(prodAttempt.readyForLiveUatSmoke).toBe(false);
    expect(prodAttempt.blockedReasons.length).toBeGreaterThanOrEqual(2);

    // 2. Kiểm chứng định dạng chữ ký chuẩn HMAC-SHA512 `${timestamp}:${rawBody}` & TingeeSecret redaction không cần gọi tiền thật
    const fixedDate = new Date('2026-11-11T12:00:00.000Z');
    const timestamp = formatTingeeRequestTimestamp(fixedDate);
    const bodyObj = {
      orderCode: 'GMSMOKE001',
      amount: 49000,
    };
    const rawBody = JSON.stringify(bodyObj);
    const testSecret = new TingeeSecret(
      'billing-test-only-uat-signer-secret-012345',
    );
    expect(String(testSecret)).toBe('[REDACTED]');
    expect(JSON.stringify(testSecret)).toBe('"[REDACTED]"');

    const signer = new TingeeGatewaySigner(
      'billing-test-only-uat-client-01',
      testSecret,
    );
    const signedRequest = signer.sign({
      method: 'POST',
      body: bodyObj,
      now: fixedDate,
    });

    expect(signedRequest.headers['x-request-timestamp']).toBe(timestamp);
    expect(signedRequest.headers['x-signature']).toBe(
      computeTingeeSignature(testSecret, timestamp, rawBody),
    );
    expect(signedRequest.headers['x-signature']).toHaveLength(128);
  });
});

describeLiveTingeeUat(
  '[UAT TINGEE — LIVE SANDBOX SMOKE] Approved Read-Only Tingee UAT Status Probe',
  () => {
    it('should query non-existent UAT probe transaction safely without charging any real money', async () => {
      const config = buildTingeeConfig(process.env);
      if (config.environment !== 'uat') {
        throw new Error(
          'Cấm tuyệt đối thực thi live smoke khi TINGEE_ENVIRONMENT !== uat',
        );
      }

      const transport = new FetchTingeeHttpTransport();
      const client = new TingeeClient(config, transport);

      // Chỉ gọi API tra cứu trạng thái (READ-ONLY), tuyệt đối KHÔNG gọi payment-bill / charge tiền thật
      const probeOrderCode = `GM-UAT-READONLY-PROBE-${Date.now()}`;
      const result = await client.getTransactionStatus({
        requestId: probeOrderCode,
        transactionId: probeOrderCode,
      });

      expect(result).toBeDefined();
      expect(typeof result.rawCode).toBe('string');
    });
  },
);
