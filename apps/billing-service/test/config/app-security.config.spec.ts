import { BillingConfigValidationError } from '../../src/common/utils/env.util';
import { buildAppConfig } from '../../src/config/app.config';
import { buildSecurityConfig } from '../../src/config/security.config';

describe('buildAppConfig', () => {
  it('should default to development with Asia/Ho_Chi_Minh calendar time zone', () => {
    const config = buildAppConfig({});

    expect(config).toEqual({
      nodeEnv: 'development',
      isProduction: false,
      serviceName: 'billing-service',
      calendarTimeZone: 'Asia/Ho_Chi_Minh',
      healthDbTimeoutMs: 2000,
    });
  });

  it('should reject unknown NODE_ENV and invalid health timeout', () => {
    expect(() => buildAppConfig({ NODE_ENV: 'staging-ish' })).toThrow(
      BillingConfigValidationError,
    );
    expect(() =>
      buildAppConfig({ BILLING_HEALTH_DB_TIMEOUT_MS: '10' }),
    ).toThrow(BillingConfigValidationError);
  });
});

describe('buildSecurityConfig', () => {
  const strongSecret = 'x'.repeat(16) + '-unit-test-only-' + 'y'.repeat(16);

  it('should allow missing JWT secret outside production but mark it weak (fail closed later)', () => {
    const config = buildSecurityConfig({ NODE_ENV: 'test' });

    expect(config).toMatchObject({
      jwtSecret: null,
      jwtSecretIsWeak: true,
      serviceTokens: [],
      allowLegacyUnauthenticatedServiceCalls: false,
      returnUrlAllowedHosts: [],
    });
    expect(config.webhook.payosChecksumKey).toBeNull();
    expect(config.webhook.payosPayoutChecksumKey).toBeNull();
    expect(config.webhook.allowLegacyMockWebhook).toBe(false);
  });

  it('should never fall back to the gateway default secret', () => {
    const config = buildSecurityConfig({ NODE_ENV: 'test' });

    expect(config.jwtSecret).not.toBe('secret_jwt_giftmatch_mvp');
  });

  it('should reject missing or placeholder JWT secret in production', () => {
    expect(() => buildSecurityConfig({ NODE_ENV: 'production' })).toThrow(
      BillingConfigValidationError,
    );
    for (const placeholder of ['secret', 'secret_jwt_giftmatch_mvp', 'short']) {
      expect(() =>
        buildSecurityConfig({
          NODE_ENV: 'production',
          AUTH_JWT_SECRET: placeholder,
        }),
      ).toThrow(BillingConfigValidationError);
    }
  });

  it('should accept a strong JWT secret in production without echoing it in errors', () => {
    const config = buildSecurityConfig({
      NODE_ENV: 'production',
      AUTH_JWT_SECRET: strongSecret,
    });

    expect(config.jwtSecret).toBe(strongSecret);
    expect(config.jwtSecretIsWeak).toBe(false);
  });

  it('should accept a bare shared service token outside production with fallback to known services, while rejecting it in production', () => {
    const devSharedToken = 'unit-test-only-shared-dev-token-0123456789ab';
    const devConfig = buildSecurityConfig({
      NODE_ENV: 'development',
      BILLING_INTERNAL_SERVICE_TOKENS: devSharedToken,
    });

    expect(devConfig.serviceTokens.length).toBeGreaterThanOrEqual(4);
    expect(devConfig.serviceTokens.map((s) => s.serviceName)).toEqual(
      expect.arrayContaining(['user-service', 'matching-service']),
    );

    expect(() =>
      buildSecurityConfig({
        NODE_ENV: 'production',
        AUTH_JWT_SECRET: strongSecret,
        BILLING_INTERNAL_SERVICE_TOKENS: devSharedToken,
      }),
    ).toThrow(BillingConfigValidationError);

    expect(() =>
      buildSecurityConfig({
        NODE_ENV: 'development',
        BILLING_INTERNAL_SERVICE_TOKENS: `unknown-service:${devSharedToken}`,
      }),
    ).toThrow(BillingConfigValidationError);
  });

  it('should strip localhost from BILLING_RETURN_URL_ALLOWED_HOSTS in production without crashing and derive from FRONTEND_DOMAIN when empty', () => {
    const strippedConfig = buildSecurityConfig({
      NODE_ENV: 'production',
      AUTH_JWT_SECRET: strongSecret,
      BILLING_RETURN_URL_ALLOWED_HOSTS: 'localhost:3000,app.giftmatch.vn',
    });
    expect(strippedConfig.returnUrlAllowedHosts).toEqual(['app.giftmatch.vn']);

    const derivedConfig = buildSecurityConfig({
      NODE_ENV: 'production',
      AUTH_JWT_SECRET: strongSecret,
      FRONTEND_DOMAIN: 'https://giftmatch.io.vn',
    });
    expect(derivedConfig.returnUrlAllowedHosts).toEqual(['giftmatch.io.vn']);
  });
});
