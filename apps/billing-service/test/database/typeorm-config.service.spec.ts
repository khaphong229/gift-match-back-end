import { ConfigService } from '@nestjs/config';
import { BillingConfig } from '../../src/config/billing-config.type';
import { buildAppConfig } from '../../src/config/app.config';
import { buildDatabaseConfig } from '../../src/config/database.config';
import { buildSecurityConfig } from '../../src/config/security.config';
import {
  BILLING_ENTITY_GLOB,
  BILLING_MIGRATIONS_TABLE,
  BillingTypeOrmConfigService,
  buildBillingTypeOrmOptions,
} from '../../src/database/typeorm-config.service';

function createConfigService(
  env: Record<string, string>,
): ConfigService<BillingConfig, true> {
  const config: BillingConfig = {
    app: buildAppConfig(env),
    database: buildDatabaseConfig(env),
    security: buildSecurityConfig(env),
  };
  return new ConfigService<BillingConfig, true>(config);
}

describe('BillingTypeOrmConfigService', () => {
  const baseEnv = {
    NODE_ENV: 'test',
    DATABASE_PASSWORD: 'unit-test-only-password',
    DATABASE_NAME: 'user_db',
    DATABASE_SYNCHRONIZE: 'true',
  };

  it('should keep synchronize and dropSchema off and target billing_db', () => {
    const service = new BillingTypeOrmConfigService(
      createConfigService(baseEnv),
    );
    const options = service.createTypeOrmOptions();

    expect(options).toMatchObject({
      type: 'postgres',
      database: 'billing_db',
      synchronize: false,
      dropSchema: false,
      migrationsRun: false,
      migrationsTableName: BILLING_MIGRATIONS_TABLE,
      autoLoadEntities: true,
    });
  });

  it('should discover entities for both .ts and .js builds', () => {
    const options = buildBillingTypeOrmOptions(buildDatabaseConfig(baseEnv));

    expect(options.entities).toEqual([BILLING_ENTITY_GLOB]);
    expect(BILLING_ENTITY_GLOB).toMatch(/\*\.entity\{\.ts,\.js\}$/);
  });

  it('should configure pool limits, statement timeout and UTC session', () => {
    const options = buildBillingTypeOrmOptions(
      buildDatabaseConfig({
        ...baseEnv,
        BILLING_DATABASE_MAX_CONNECTIONS: '7',
        BILLING_DATABASE_STATEMENT_TIMEOUT_MS: '9000',
      }),
    );

    expect(options.extra).toEqual({
      max: 7,
      statement_timeout: 9000,
      options: '-c timezone=UTC',
    });
    expect(options.ssl).toBe(false);
  });

  it('should pass SSL verification settings when SSL is enabled', () => {
    const options = buildBillingTypeOrmOptions(
      buildDatabaseConfig({ ...baseEnv, DATABASE_SSL_ENABLED: 'true' }),
    );

    expect(options.ssl).toMatchObject({ rejectUnauthorized: true });
  });
});
