import { buildPayosConfig } from '../../../src/config/payos.config';
import {
  computePayosPaymentRequestSignature,
  computePayosPayoutSignature,
  computePayosWebhookSignature,
  verifyPayosPayoutWebhookSignature,
  verifyPayosWebhookSignature,
} from '../../../src/modules/payos/payos-signer';
import { PayosClient } from '../../../src/modules/payos/payos.client';
import { PayosHttpTransport } from '../../../src/modules/payos/payos-http.transport';
import { PayosError } from '../../../src/modules/payos/payos.errors';
import { mapPayosError } from '../../../src/modules/payments/adapters/payos-error.mapper';

describe('payOS Signer, Config & Client', () => {
  const checksumKey = 'unit-test-payos-checksum-key-1234567890abcdef';
  const payoutChecksumKey = 'unit-test-payos-payout-checksum-1234567890';

  it('should compute deterministic HMAC-SHA256 signatures for payOS payment requests and webhooks', () => {
    const reqSig1 = computePayosPaymentRequestSignature(checksumKey, {
      amount: 149000,
      cancelUrl: 'https://app.giftmatch.vn/thanh-toan',
      description: 'GIFTMATCH PRO GM8K4P9X2A',
      orderCode: 2611270001,
      returnUrl: 'https://app.giftmatch.vn/thanh-toan',
    });
    const reqSig2 = computePayosPaymentRequestSignature(checksumKey, {
      amount: 149000,
      cancelUrl: 'https://app.giftmatch.vn/thanh-toan',
      description: 'GIFTMATCH PRO GM8K4P9X2A',
      orderCode: 2611270001,
      returnUrl: 'https://app.giftmatch.vn/thanh-toan',
    });
    expect(reqSig1).toMatch(/^[a-f0-9]{64}$/);
    expect(reqSig1).toBe(reqSig2);

    const dataA = {
      orderCode: 2611270001,
      amount: 149000,
      description: 'GIFTMATCH PRO',
      reference: 'FT-123',
      code: '00',
    };
    const dataB = {
      code: '00',
      reference: 'FT-123',
      description: 'GIFTMATCH PRO',
      amount: 149000,
      orderCode: 2611270001,
    };
    const sigA = computePayosWebhookSignature(checksumKey, dataA);
    const sigB = computePayosWebhookSignature(checksumKey, dataB);
    expect(sigA).toBe(sigB);
    expect(verifyPayosWebhookSignature(checksumKey, dataA, sigA)).toBe(true);
    expect(
      verifyPayosWebhookSignature(checksumKey, { ...dataA, amount: 1 }, sigA),
    ).toBe(false);
    expect(verifyPayosWebhookSignature('wrong-key', dataA, sigA)).toBe(false);
  });

  it('should compute and verify payOS payout signatures via encoded x-signature format', () => {
    const payoutBody = {
      referenceId: 'wd_ref_001',
      amount: 50000,
      description: 'GIFTMATCH RUTCOIN WD12345678',
      toBin: '970436',
      toAccountNumber: '0011001234567',
    };
    const sig = computePayosPayoutSignature(payoutChecksumKey, payoutBody);
    expect(sig).toMatch(/^[a-f0-9]{64}$/);
    expect(
      verifyPayosPayoutWebhookSignature(payoutChecksumKey, payoutBody, sig),
    ).toBe(true);
    expect(
      verifyPayosPayoutWebhookSignature(
        payoutChecksumKey,
        { ...payoutBody, amount: 99999 },
        sig,
      ),
    ).toBe(false);
  });

  it('should parse payOS configuration cleanly with separate payout credentials fallback', () => {
    const cfg = buildPayosConfig({
      PAYOS_BASE_URL: 'https://api-merchant.payos.vn',
      PAYOS_CLIENT_ID: 'client-1',
      PAYOS_API_KEY: 'api-key-1',
      PAYOS_CHECKSUM_KEY: checksumKey,
      PAYOS_PAYOUT_CLIENT_ID: 'payout-client-1',
      PAYOS_PAYOUT_API_KEY: 'payout-api-key-1',
      PAYOS_PAYOUT_CHECKSUM_KEY: payoutChecksumKey,
    });

    expect(cfg.configured).toBe(true);
    expect(cfg.payoutConfigured).toBe(true);
    expect(cfg.baseUrl).toBe('https://api-merchant.payos.vn');
    expect(cfg.checksumKey?.reveal()).toBe(checksumKey);
    expect(cfg.payoutChecksumKey?.reveal()).toBe(payoutChecksumKey);
  });

  it('should call PayosHttpTransport with proper headers & signature for createPaymentRequest and createPayout', async () => {
    const cfg = buildPayosConfig({
      PAYOS_CLIENT_ID: 'client-live',
      PAYOS_API_KEY: 'api-live',
      PAYOS_CHECKSUM_KEY: checksumKey,
      PAYOS_PAYOUT_CLIENT_ID: 'payout-live',
      PAYOS_PAYOUT_API_KEY: 'payout-api-live',
      PAYOS_PAYOUT_CHECKSUM_KEY: payoutChecksumKey,
    });

    const sendMock = jest.fn();
    const fakeTransport = {
      send: sendMock,
    } as unknown as PayosHttpTransport;

    const client = new PayosClient(cfg, fakeTransport);

    sendMock.mockResolvedValueOnce({
      status: 200,
      bodyText: JSON.stringify({
        code: '00',
        desc: 'success',
        data: {
          bin: '970422',
          accountNumber: '0000123456',
          accountName: 'GIFTMATCH',
          amount: 149000,
          description: 'GIFTMATCH PRO',
          orderCode: 123456789,
          currency: 'VND',
          paymentLinkId: 'pl_1',
          status: 'PENDING',
          checkoutUrl: 'https://pay.payos.vn/web/pl_1',
          qrCode: '000201...',
        },
      }),
    });

    const created = await client.createPaymentRequest({
      orderCode: 123456789,
      amount: 149000,
      description: 'GIFTMATCH PRO',
      returnUrl: 'https://app.giftmatch.vn/thanh-toan',
      cancelUrl: 'https://app.giftmatch.vn/thanh-toan',
    });
    expect(created.paymentLinkId).toBe('pl_1');
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: 'https://api-merchant.payos.vn/v2/payment-requests',
        headers: expect.objectContaining({
          'x-client-id': 'client-live',
          'x-api-key': 'api-live',
        }),
      }),
    );

    sendMock.mockResolvedValueOnce({
      status: 200,
      bodyText: JSON.stringify({
        code: '00',
        desc: 'success',
        data: {
          id: 'payout_001',
          referenceId: 'wd_ref_01',
          approvalState: 'COMPLETED',
          transactions: [
            {
              id: 'ptx_1',
              referenceId: 'wd_ref_01',
              amount: 50000,
              description: 'GIFTMATCH RUTCOIN WD12345678',
              toBin: '970436',
              toAccountNumber: '0011223344',
              reference: 'FT998877',
              state: 'SUCCEEDED',
            },
          ],
        },
      }),
    });

    const payout = await client.createPayout({
      referenceId: 'wd_ref_01',
      amount: 50000,
      description: 'GIFTMATCH RUTCOIN WD12345678',
      toBin: '970436',
      toAccountNumber: '0011223344',
      idempotencyKey: 'idem-payout-1',
    });
    expect(payout.id).toBe('payout_001');
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: 'https://api-merchant.payos.vn/v1/payouts',
        headers: expect.objectContaining({
          'x-client-id': 'payout-live',
          'x-api-key': 'payout-api-live',
          'x-idempotency-key': 'idem-payout-1',
          'x-signature': expect.stringMatching(/^[a-f0-9]{64}$/),
        }),
      }),
    );
  });

  it('should map payOS API errors accurately to normalized billing error codes', () => {
    const dupErr = new PayosError({
      kind: 'BUSINESS',
      endpoint: 'createPaymentRequest',
      httpStatus: 200,
      providerCode: '231',
      providerMessage: 'Đơn thanh toán đã tồn tại',
    });
    expect(mapPayosError(dupErr)).toMatchObject({
      errorCode: 'PAYOS_REJECTED',
      category: 'DETERMINISTIC_REJECTED',
      retryable: false,
      outcomeUnknown: false,
      providerCode: '231',
    });

    const timeoutErr = new PayosError({
      kind: 'TIMEOUT',
      endpoint: 'createPayout',
    });
    expect(mapPayosError(timeoutErr)).toMatchObject({
      errorCode: 'PAYOS_TIMEOUT',
      category: 'TRANSIENT_UNKNOWN_OUTCOME',
      retryable: true,
      outcomeUnknown: true,
    });
  });
});
