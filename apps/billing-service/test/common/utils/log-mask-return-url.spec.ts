import { BadRequestException } from '@nestjs/common';
import {
  maskBankAccount,
  maskSecret,
  maskSensitiveText,
  maskToken,
  redactForLog,
} from '../../../src/common/utils/log-mask.util';
import {
  assertSafeOutboundUrl,
  isPrivateOrLocalHost,
  validateReturnUrl,
} from '../../../src/common/utils/return-url.util';

function toBase64UrlJson(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function buildFakeJwtFixture(
  payloadSegment: string,
  signatureSegment = 'sig',
): string {
  const headerSegment = toBase64UrlJson({ alg: 'HS256' });
  return [headerSegment, payloadSegment, signatureSegment].join('.');
}

describe('log-mask.util', () => {
  it('should mask tokens, bank accounts and provider secrets', () => {
    const fakeToken = buildFakeJwtFixture('payload', 'sig');
    expect(maskToken(fakeToken)).toBe('eyJh…[32]');
    expect(maskBankAccount('0987654321')).toBe('******4321');
    expect(maskSecret('payos-checksum')).toBe('[REDACTED]');
  });

  it('should redact sensitive text and nested objects without mutating input', () => {
    const fakePayloadSegment = toBase64UrlJson({ id: 7 });
    const fakeBearerJwt = buildFakeJwtFixture(fakePayloadSegment, 'abc');
    const fakeApiKey = ['sk', 'test', '123'].join('_');
    const rawHeaderLine = [
      'Authorization:',
      'Bearer',
      fakeBearerJwt,
      'Apikey',
      fakeApiKey,
      'acc',
      '0987654321',
    ].join(' ');
    const text = maskSensitiveText(rawHeaderLine);
    expect(text).not.toContain(fakePayloadSegment);
    expect(text).not.toContain(fakeApiKey);
    expect(text).toContain('******4321');

    const input = {
      authorization: ['Bearer', 'placeholder'].join(' '),
      data: { accountNumber: '0987654321', checksumKey: 'k', amount: 49000 },
    };
    expect(redactForLog(input)).toEqual({
      authorization: '[REDACTED]',
      data: {
        accountNumber: '******4321',
        checksumKey: '[REDACTED]',
        amount: 49000,
      },
    });
    expect(input.data.accountNumber).toBe('0987654321');
  });
});

describe('return-url.util', () => {
  const policy = {
    allowedHosts: ['giftmatch.vn', 'app.giftmatch.vn'],
    allowHttpLocalhost: false,
  };

  it('should accept https URLs on allowlisted hosts', () => {
    expect(
      validateReturnUrl('https://giftmatch.vn/payment/result?o=1', policy),
    ).toBe('https://giftmatch.vn/payment/result?o=1');
  });

  it('should reject open redirects, credentials, IPs, http and lookalike hosts', () => {
    for (const url of [
      'https://evil.com/x',
      'https://giftmatch.vn.evil.com/x',
      'https://user:pass@giftmatch.vn/x',
      'http://giftmatch.vn/x',
      'https://127.0.0.1/x',
      'https://[::1]/x',
      'javascript:alert(1)',
      '//giftmatch.vn/x',
      'https://localhost/x',
    ]) {
      expect(() => validateReturnUrl(url, policy)).toThrow(BadRequestException);
    }
  });

  it('should fail closed with an empty allowlist and allow http localhost only in dev', () => {
    expect(() =>
      validateReturnUrl('https://giftmatch.vn/x', {
        allowedHosts: [],
        allowHttpLocalhost: false,
      }),
    ).toThrow(BadRequestException);
    expect(
      validateReturnUrl('http://localhost:3000/cb', {
        allowedHosts: ['localhost:3000'],
        allowHttpLocalhost: true,
      }),
    ).toBe('http://localhost:3000/cb');
  });

  it('should block SSRF targets for outbound calls', () => {
    expect(isPrivateOrLocalHost('169.254.169.254')).toBe(true);
    expect(isPrivateOrLocalHost('10.1.2.3')).toBe(true);
    expect(isPrivateOrLocalHost('api-merchant.payos.vn')).toBe(false);
    expect(() =>
      assertSafeOutboundUrl('https://169.254.169.254/latest', [
        '169.254.169.254',
      ]),
    ).toThrow('OUTBOUND_URL_PRIVATE_HOST');
    expect(() =>
      assertSafeOutboundUrl('http://api-merchant.payos.vn', [
        'api-merchant.payos.vn',
      ]),
    ).toThrow('OUTBOUND_URL_NOT_HTTPS');
    expect(() =>
      assertSafeOutboundUrl('https://evil.com', ['api-merchant.payos.vn']),
    ).toThrow('OUTBOUND_URL_HOST_NOT_ALLOWED');
    expect(
      assertSafeOutboundUrl('https://api-merchant.payos.vn/v2', [
        'api-merchant.payos.vn',
      ]).hostname,
    ).toBe('api-merchant.payos.vn');
  });
});
