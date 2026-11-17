import { BillingConfigValidationError } from '../../src/common/utils/env.util';
import {
  BILLING_DEFAULT_DATABASE_NAME,
  buildDatabaseConfig,
} from '../../src/config/database.config';

const FAKE_PASSWORD = 'unit-test-only-password';
const STRONG_FAKE_PASSWORD = 'unit-test-only-strong-password-2026';

function captureError(fn: () => unknown): BillingConfigValidationError {
  try {
    fn();
  } catch (error: unknown) {
    if (error instanceof BillingConfigValidationError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected BillingConfigValidationError to be thrown');
}

describe('buildDatabaseConfig (billing_db)', () => {
  it('should build local defaults with billing_db when only password is provided', () => {
    const config = buildDatabaseConfig({ DATABASE_PASSWORD: FAKE_PASSWORD });

    expect(config).toMatchObject({
      type: 'postgres',
      host: 'localhost',
      port: 5432,
      username: 'postgres',
      name: BILLING_DEFAULT_DATABASE_NAME,
      synchronize: false,
      migrationsRun: false,
      logging: false,
      ssl: null,
    });
  });

  it('should not use user_db fallback from DATABASE_NAME', () => {
    const config = buildDatabaseConfig({
      DATABASE_PASSWORD: FAKE_PASSWORD,
      DATABASE_NAME: 'user_db',
      DATABASE_URL: 'postgresql://postgres:x@localhost:5432/user_db',
    });

    expect(config.name).toBe('billing_db');
  });

  it('should use BILLING_DATABASE_NAME when provided', () => {
    const config = buildDatabaseConfig({
      DATABASE_PASSWORD: FAKE_PASSWORD,
      BILLING_DATABASE_NAME: 'billing_db_test',
    });

    expect(config.name).toBe('billing_db_test');
  });

  it('should reject BILLING_DATABASE_NAME pointing to another service database', () => {
    const error = captureError(() =>
      buildDatabaseConfig({
        DATABASE_PASSWORD: FAKE_PASSWORD,
        BILLING_DATABASE_NAME: 'user_db',
      }),
    );

    expect(error.issues.join(' ')).toContain('BILLING_DATABASE_NAME');
  });

  it('should keep synchronize off even when shared DATABASE_SYNCHRONIZE=true', () => {
    const config = buildDatabaseConfig({
      DATABASE_PASSWORD: FAKE_PASSWORD,
      DATABASE_SYNCHRONIZE: 'true',
    });

    expect(config.synchronize).toBe(false);
  });

  it('should reject BILLING_DATABASE_SYNCHRONIZE=true', () => {
    expect(() =>
      buildDatabaseConfig({
        DATABASE_PASSWORD: FAKE_PASSWORD,
        BILLING_DATABASE_SYNCHRONIZE: 'true',
      }),
    ).toThrow(BillingConfigValidationError);
  });

  it('should reject invalid DB config (bad port, out-of-range port, missing password, bad name, bad boolean)', () => {
    const cases: Array<Record<string, string>> = [
      { DATABASE_PASSWORD: FAKE_PASSWORD, DATABASE_PORT: 'abc' },
      { DATABASE_PASSWORD: FAKE_PASSWORD, DATABASE_PORT: '70000' },
      { DATABASE_PASSWORD: FAKE_PASSWORD, DATABASE_PORT: '0' },
      {},
      { DATABASE_PASSWORD: '' },
      {
        DATABASE_PASSWORD: FAKE_PASSWORD,
        BILLING_DATABASE_NAME: 'Billing-DB;',
      },
      {
        DATABASE_PASSWORD: FAKE_PASSWORD,
        BILLING_DATABASE_MIGRATIONS_RUN: 'maybe',
      },
      {
        DATABASE_PASSWORD: FAKE_PASSWORD,
        BILLING_DATABASE_MAX_CONNECTIONS: '1000',
      },
      { DATABASE_PASSWORD: FAKE_PASSWORD, NODE_ENV: 'prod' },
    ];

    for (const env of cases) {
      expect(() => buildDatabaseConfig(env)).toThrow(
        BillingConfigValidationError,
      );
    }
  });

  it('should never include the password value in validation errors', () => {
    const leakyPassword = 'p@ss-should-never-leak';
    const error = captureError(() =>
      buildDatabaseConfig({
        DATABASE_PASSWORD: leakyPassword,
        DATABASE_PORT: 'not-a-port',
        NODE_ENV: 'production',
      }),
    );

    expect(error.message).not.toContain(leakyPassword);
    expect(error.issues.join(' ')).not.toContain(leakyPassword);
  });

  it('should keep migrationsRun off by default and allow explicit opt-in', () => {
    expect(
      buildDatabaseConfig({ DATABASE_PASSWORD: FAKE_PASSWORD }).migrationsRun,
    ).toBe(false);
    expect(
      buildDatabaseConfig({
        DATABASE_PASSWORD: FAKE_PASSWORD,
        BILLING_DATABASE_MIGRATIONS_RUN: 'true',
      }).migrationsRun,
    ).toBe(true);
  });

  it('should prefer BILLING_DATABASE_MAX_CONNECTIONS over shared DATABASE_MAX_CONNECTIONS', () => {
    const config = buildDatabaseConfig({
      DATABASE_PASSWORD: FAKE_PASSWORD,
      DATABASE_MAX_CONNECTIONS: '50',
      BILLING_DATABASE_MAX_CONNECTIONS: '20',
    });

    expect(config.maxConnections).toBe(20);
  });

  describe('production fail-closed', () => {
    const productionBase = {
      NODE_ENV: 'production',
      DATABASE_HOST: 'billing-db.internal',
      DATABASE_USERNAME: 'billing_app',
      DATABASE_PASSWORD: STRONG_FAKE_PASSWORD,
    };

    it('should accept explicit strong production config', () => {
      const config = buildDatabaseConfig(productionBase);

      expect(config.host).toBe('billing-db.internal');
      expect(config.synchronize).toBe(false);
    });

    it('should reject missing host or username in production (no local defaults)', () => {
      expect(() =>
        buildDatabaseConfig({ ...productionBase, DATABASE_HOST: '' }),
      ).toThrow(BillingConfigValidationError);
      expect(() =>
        buildDatabaseConfig({ ...productionBase, DATABASE_USERNAME: '' }),
      ).toThrow(BillingConfigValidationError);
    });

    it('should reject weak or placeholder password in production', () => {
      for (const weak of ['secret', 'postgres', 'short']) {
        expect(() =>
          buildDatabaseConfig({ ...productionBase, DATABASE_PASSWORD: weak }),
        ).toThrow(BillingConfigValidationError);
      }
    });

    it('should reject SSL without certificate verification in production', () => {
      expect(() =>
        buildDatabaseConfig({
          ...productionBase,
          DATABASE_SSL_ENABLED: 'true',
          DATABASE_REJECT_UNAUTHORIZED: 'false',
        }),
      ).toThrow(BillingConfigValidationError);
    });

    it('should reject query logging in production', () => {
      expect(() =>
        buildDatabaseConfig({
          ...productionBase,
          BILLING_DATABASE_LOGGING: 'true',
        }),
      ).toThrow(BillingConfigValidationError);
    });
  });

  it('should decode single-line PEM values when SSL is enabled', () => {
    const config = buildDatabaseConfig({
      DATABASE_PASSWORD: FAKE_PASSWORD,
      DATABASE_SSL_ENABLED: 'true',
      DATABASE_CA:
        '-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----',
    });

    expect(config.ssl?.rejectUnauthorized).toBe(true);
    expect(config.ssl?.ca).toContain('\nabc\n');
  });
});
