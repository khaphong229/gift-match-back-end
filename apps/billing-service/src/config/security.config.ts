import { Logger } from '@nestjs/common';
import { registerAs } from '@nestjs/config';
import {
  BillingConfigValidationError,
  EnvSource,
  readEnvSecret,
  resolveNodeEnv,
} from '../common/utils/env.util';
import { SecurityConfig } from './security-config.type';

export const JWT_SECRET_MIN_LENGTH = 32;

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

function isWeakSecret(secret: string): boolean {
  return (
    KNOWN_PLACEHOLDER_SECRETS.has(secret.toLowerCase()) ||
    secret.length < JWT_SECRET_MIN_LENGTH
  );
}

/**
 * Cấu hình bảo mật: production fail-closed (thiếu/yếu -> không khởi động).
 * Không bao giờ fallback sang secret mặc định của Gateway.
 */
export function buildSecurityConfig(env: EnvSource): SecurityConfig {
  const nodeEnv = resolveNodeEnv(env);
  const jwtSecret = readEnvSecret(env, 'AUTH_JWT_SECRET') ?? null;
  const jwtSecretIsWeak = jwtSecret === null || isWeakSecret(jwtSecret);

  if (nodeEnv === 'production') {
    const issues: string[] = [];
    if (jwtSecret === null) {
      issues.push('AUTH_JWT_SECRET bắt buộc khai báo ở production');
    } else if (jwtSecretIsWeak) {
      issues.push(
        `AUTH_JWT_SECRET quá yếu cho production (tối thiểu ${JWT_SECRET_MIN_LENGTH} ký tự, không dùng placeholder)`,
      );
    }
    if (issues.length > 0) {
      throw new BillingConfigValidationError('security', issues);
    }
  } else if (jwtSecret === null) {
    new Logger('BillingSecurityConfig').warn(
      'AUTH_JWT_SECRET chưa cấu hình: mọi endpoint yêu cầu JWT sẽ bị từ chối (fail closed).',
    );
  } else if (jwtSecretIsWeak) {
    new Logger('BillingSecurityConfig').warn(
      'AUTH_JWT_SECRET đang là placeholder/yếu — chỉ chấp nhận cho môi trường local/dev.',
    );
  }

  return { jwtSecret, jwtSecretIsWeak };
}

export default registerAs<SecurityConfig>('security', () =>
  buildSecurityConfig(process.env),
);
