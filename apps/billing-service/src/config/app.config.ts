import { registerAs } from '@nestjs/config';
import { IsInt, Max, Min } from 'class-validator';
import { BILLING_CALENDAR_TIME_ZONE } from '../common/utils/date.util';
import {
  BillingConfigValidationError,
  collectValidationIssues,
  EnvSource,
  parseEnvInteger,
  resolveNodeEnv,
} from '../common/utils/env.util';
import { AppConfig } from './app-config.type';

export const APP_CONFIG_DEFAULTS = {
  healthDbTimeoutMs: 2000,
} as const;

class AppEnvValidator {
  @IsInt()
  @Min(100)
  @Max(30000)
  BILLING_HEALTH_DB_TIMEOUT_MS: number;
}

export function buildAppConfig(env: EnvSource): AppConfig {
  const nodeEnv = resolveNodeEnv(env);
  const issues: string[] = [];
  const healthDbTimeoutMs =
    parseEnvInteger(env, 'BILLING_HEALTH_DB_TIMEOUT_MS', issues) ??
    APP_CONFIG_DEFAULTS.healthDbTimeoutMs;

  issues.push(
    ...collectValidationIssues(AppEnvValidator, {
      BILLING_HEALTH_DB_TIMEOUT_MS: healthDbTimeoutMs,
    }),
  );
  if (issues.length > 0) {
    throw new BillingConfigValidationError('app', issues);
  }

  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    serviceName: 'billing-service',
    calendarTimeZone: BILLING_CALENDAR_TIME_ZONE,
    healthDbTimeoutMs,
  };
}

export default registerAs<AppConfig>('app', () => buildAppConfig(process.env));
