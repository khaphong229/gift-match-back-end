import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { registerAs } from '@nestjs/config';
import {
  BillingConfigValidationError,
  EnvSource,
  parseEnvBoolean,
  parseEnvInteger,
  readEnvSecret,
  readEnvString,
  resolveNodeEnv,
} from '../common/utils/env.util';
import { SecurityConfig, ServiceTokenConfig } from './security-config.type';
import { TingeeSecret } from './tingee-config.type';
import { TINGEE_SECRET_MIN_LENGTH } from './tingee.config';

export const JWT_SECRET_MIN_LENGTH = 32;
export const SERVICE_TOKEN_MIN_LENGTH = 32;
export const WEBHOOK_SECRET_MIN_LENGTH = 24;

/** Service được phép gọi endpoint nội bộ của Billing (theo SERVICE_REGISTRY của repo). */
export const KNOWN_CALLER_SERVICES: readonly string[] = [
  'user-service',
  'catalog-service',
  'matching-service',
  'reminder-service',
  'billing-service',
];

/**
 * Cửa sổ thời gian mặc định cho webhook Tingee (cấu hình được qua env).
 */
export const WEBHOOK_DEFAULTS = {
  maxBodyBytes: 64 * 1024,
  maxAgeSeconds: 300,
  maxFutureSkewSeconds: 300,
} as const;

/** Placeholder đang tồn tại trong repo (env-example, fallback Gateway/compose). */
const KNOWN_PLACEHOLDER_SECRETS = new Set([
  'secret',
  'secret_jwt_giftmatch_mvp',
  'secret_for_refresh',
  'secret_for_forgot',
  'secret_for_confirm_email',
  'changeme',
  'change_me',
]);

const HOST_PATTERN = /^[a-z0-9.-]+(:\d{1,5})?$/;

function isWeakSecret(secret: string, minLength: number): boolean {
  return (
    KNOWN_PLACEHOLDER_SECRETS.has(secret.toLowerCase()) ||
    secret.length < minLength
  );
}

export function sha256Digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * BILLING_INTERNAL_SERVICE_TOKENS="matching-service:<token>,user-service:<token>"
 * Ngoài production (local/dev/test), nếu khai báo 1 token đơn không có tiền tố "<service>:"
 * thì hệ thống ghi cảnh báo và ánh xạ dùng chung cho các caller nội bộ hợp lệ;
 * ở production bắt buộc tách riêng định dạng <service>:<token>.
 */
function parseServiceTokens(
  env: EnvSource,
  isProduction: boolean,
  issues: string[],
  logger: Logger,
): ServiceTokenConfig[] {
  const raw = readEnvSecret(env, 'BILLING_INTERNAL_SERVICE_TOKENS');
  if (raw === undefined) {
    return [];
  }
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  if (entries.length === 0) {
    return [];
  }
  if (!isProduction && entries.length === 1 && !entries[0].includes(':')) {
    const sharedDigest = sha256Digest(entries[0]);
    logger.warn(
      'BILLING_INTERNAL_SERVICE_TOKENS đang khai báo dạng token đơn không có tiền tố <service>:<token> — chỉ chấp nhận cho local/dev; production bắt buộc tách riêng từng service.',
    );
    return KNOWN_CALLER_SERVICES.map((serviceName) => ({
      serviceName,
      tokenDigest: sharedDigest,
    }));
  }
  const result: ServiceTokenConfig[] = [];
  const seen = new Set<string>();
  for (const trimmed of entries) {
    const separator = trimmed.indexOf(':');
    const serviceName = separator > 0 ? trimmed.slice(0, separator) : '';
    const token = separator > 0 ? trimmed.slice(separator + 1) : '';
    if (!KNOWN_CALLER_SERVICES.includes(serviceName)) {
      issues.push(
        'BILLING_INTERNAL_SERVICE_TOKENS chứa tên service không hợp lệ (định dạng service:token)',
      );
      continue;
    }
    if (seen.has(serviceName)) {
      issues.push(
        `BILLING_INTERNAL_SERVICE_TOKENS khai báo trùng ${serviceName}`,
      );
      continue;
    }
    if (
      token === '' ||
      (isProduction && isWeakSecret(token, SERVICE_TOKEN_MIN_LENGTH))
    ) {
      issues.push(
        `Token nội bộ của ${serviceName} rỗng hoặc quá yếu (production tối thiểu ${SERVICE_TOKEN_MIN_LENGTH} ký tự)`,
      );
      continue;
    }
    seen.add(serviceName);
    result.push({ serviceName, tokenDigest: sha256Digest(token) });
  }
  return result;
}

function parseAllowedHosts(
  env: EnvSource,
  isProduction: boolean,
  issues: string[],
): string[] {
  const raw = readEnvString(env, 'BILLING_RETURN_URL_ALLOWED_HOSTS');
  if (raw === undefined) {
    return [];
  }
  const hosts: string[] = [];
  for (const entry of raw.split(',')) {
    const host = entry.trim().toLowerCase();
    if (host === '') {
      continue;
    }
    if (!HOST_PATTERN.test(host)) {
      issues.push(
        'BILLING_RETURN_URL_ALLOWED_HOSTS chỉ chứa hostname[:port], không có scheme/path/wildcard',
      );
      continue;
    }
    if (isProduction && /^(localhost|127\.|0\.0\.0\.0)/.test(host)) {
      issues.push(
        'BILLING_RETURN_URL_ALLOWED_HOSTS không được chứa localhost ở production',
      );
      continue;
    }
    hosts.push(host);
  }
  return hosts;
}

/**
 * Cấu hình bảo mật: production fail-closed (thiếu/yếu/cờ legacy -> không khởi động).
 * Không bao giờ fallback sang secret mặc định của Gateway.
 */
export function buildSecurityConfig(env: EnvSource): SecurityConfig {
  const nodeEnv = resolveNodeEnv(env);
  const isProduction = nodeEnv === 'production';
  const logger = new Logger('BillingSecurityConfig');
  const issues: string[] = [];

  const jwtSecret = readEnvSecret(env, 'AUTH_JWT_SECRET') ?? null;
  const jwtSecretIsWeak =
    jwtSecret === null || isWeakSecret(jwtSecret, JWT_SECRET_MIN_LENGTH);

  if (isProduction) {
    if (jwtSecret === null) {
      issues.push('AUTH_JWT_SECRET bắt buộc khai báo ở production');
    } else if (jwtSecretIsWeak) {
      issues.push(
        `AUTH_JWT_SECRET quá yếu cho production (tối thiểu ${JWT_SECRET_MIN_LENGTH} ký tự, không dùng placeholder)`,
      );
    }
  }

  const serviceTokens = parseServiceTokens(env, isProduction, issues, logger);

  const allowLegacyUnauthenticatedServiceCalls =
    parseEnvBoolean(
      env,
      'BILLING_ALLOW_LEGACY_UNAUTHENTICATED_SERVICE_CALLS',
      issues,
    ) ?? false;
  if (isProduction && allowLegacyUnauthenticatedServiceCalls) {
    issues.push(
      'BILLING_ALLOW_LEGACY_UNAUTHENTICATED_SERVICE_CALLS=true bị cấm ở production',
    );
  }

  const allowLegacyMockWebhook =
    parseEnvBoolean(env, 'BILLING_ALLOW_LEGACY_MOCK_WEBHOOK', issues) ?? false;
  if (isProduction && allowLegacyMockWebhook) {
    issues.push('BILLING_ALLOW_LEGACY_MOCK_WEBHOOK=true bị cấm ở production');
  }

  const tingeeWebhookClientId =
    readEnvString(env, 'TINGEE_WEBHOOK_CLIENT_ID') ??
    readEnvString(env, 'TINGEE_CLIENT_ID') ??
    null;
  const rawTingeeWebhookSecret =
    readEnvSecret(env, 'TINGEE_WEBHOOK_SECRET_TOKEN') ??
    readEnvSecret(env, 'TINGEE_SECRET_TOKEN') ??
    null;
  if (
    rawTingeeWebhookSecret !== null &&
    rawTingeeWebhookSecret.length < TINGEE_SECRET_MIN_LENGTH
  ) {
    issues.push(
      `TINGEE_WEBHOOK_SECRET_TOKEN quá ngắn (tối thiểu ${TINGEE_SECRET_MIN_LENGTH} ký tự)`,
    );
  }

  const tingeeWebhookVerifyClientId =
    readEnvString(env, 'TINGEE_WEBHOOK_VERIFY_CLIENT_ID') ?? null;
  const explicitTingeeWebhookVerifySecret =
    readEnvSecret(env, 'TINGEE_WEBHOOK_VERIFY_SECRET_TOKEN') ??
    readEnvSecret(env, 'TINGEE_WEBHOOK_VERIFY_SECRET') ??
    null;
  if (
    explicitTingeeWebhookVerifySecret !== null &&
    explicitTingeeWebhookVerifySecret.length < TINGEE_SECRET_MIN_LENGTH
  ) {
    issues.push(
      `TINGEE_WEBHOOK_VERIFY_SECRET_TOKEN quá ngắn (tối thiểu ${TINGEE_SECRET_MIN_LENGTH} ký tự)`,
    );
  }
  const rawTingeeWebhookVerifySecret =
    explicitTingeeWebhookVerifySecret ?? rawTingeeWebhookSecret;

  const maxBodyBytes =
    parseEnvInteger(env, 'BILLING_WEBHOOK_MAX_BODY_BYTES', issues) ??
    WEBHOOK_DEFAULTS.maxBodyBytes;
  const maxAgeSeconds =
    parseEnvInteger(env, 'BILLING_WEBHOOK_MAX_AGE_SECONDS', issues) ??
    WEBHOOK_DEFAULTS.maxAgeSeconds;
  const maxFutureSkewSeconds =
    parseEnvInteger(env, 'BILLING_WEBHOOK_MAX_FUTURE_SKEW_SECONDS', issues) ??
    WEBHOOK_DEFAULTS.maxFutureSkewSeconds;
  if (maxBodyBytes < 1024 || maxBodyBytes > 1024 * 1024) {
    issues.push(
      'BILLING_WEBHOOK_MAX_BODY_BYTES phải trong khoảng 1024..1048576',
    );
  }
  if (maxAgeSeconds < 30 || maxAgeSeconds > 7 * 24 * 3600) {
    issues.push('BILLING_WEBHOOK_MAX_AGE_SECONDS phải trong khoảng 30..604800');
  }
  if (maxFutureSkewSeconds < 0 || maxFutureSkewSeconds > 3600) {
    issues.push(
      'BILLING_WEBHOOK_MAX_FUTURE_SKEW_SECONDS phải trong khoảng 0..3600',
    );
  }

  const returnUrlAllowedHosts = parseAllowedHosts(env, isProduction, issues);

  if (issues.length > 0) {
    throw new BillingConfigValidationError('security', issues);
  }

  if (!isProduction) {
    if (jwtSecret === null) {
      logger.warn(
        'AUTH_JWT_SECRET chưa cấu hình: mọi endpoint yêu cầu JWT sẽ bị từ chối (fail closed).',
      );
    } else if (jwtSecretIsWeak) {
      logger.warn(
        'AUTH_JWT_SECRET đang là placeholder/yếu — chỉ chấp nhận cho môi trường local/dev.',
      );
    }
    if (allowLegacyUnauthenticatedServiceCalls) {
      logger.warn(
        'Đang bật chế độ legacy cho endpoint SERVICE (chỉ loopback, chỉ local). Không dùng cho môi trường chia sẻ.',
      );
    }
  }

  return {
    jwtSecret,
    jwtSecretIsWeak,
    serviceTokens,
    allowLegacyUnauthenticatedServiceCalls,
    webhook: {
      maxBodyBytes,
      maxAgeSeconds,
      maxFutureSkewSeconds,
      tingeeWebhookClientId,
      tingeeWebhookSecretToken:
        rawTingeeWebhookSecret === null
          ? null
          : new TingeeSecret(rawTingeeWebhookSecret),
      tingeeWebhookVerifyClientId,
      tingeeWebhookVerifySecretToken:
        rawTingeeWebhookVerifySecret === null
          ? null
          : new TingeeSecret(rawTingeeWebhookVerifySecret),
      allowLegacyMockWebhook,
    },
    returnUrlAllowedHosts,
  };
}

export default registerAs<SecurityConfig>('security', () =>
  buildSecurityConfig(process.env),
);
