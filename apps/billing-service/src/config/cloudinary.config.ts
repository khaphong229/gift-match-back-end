import { registerAs } from '@nestjs/config';
import {
  BillingConfigValidationError,
  EnvSource,
  parseEnvInteger,
  readEnvSecret,
  readEnvString,
} from '../common/utils/env.util';
import { CloudinaryConfig } from './cloudinary-config.type';

export const DEFAULT_CLOUDINARY_REWARD_VIDEO_FOLDER = 'giftmatch/reward-videos';
export const DEFAULT_CLOUDINARY_MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB
export const DEFAULT_CLOUDINARY_TIMEOUT_MS = 60_000;

export function buildCloudinaryConfig(env: EnvSource): CloudinaryConfig {
  const issues: string[] = [];
  const cloudName = readEnvString(env, 'CLOUDINARY_CLOUD_NAME') ?? null;
  const apiKey = readEnvSecret(env, 'CLOUDINARY_API_KEY')?.trim() || null;
  const apiSecret = readEnvSecret(env, 'CLOUDINARY_API_SECRET')?.trim() || null;
  const rawFolder =
    readEnvString(env, 'CLOUDINARY_REWARD_VIDEO_FOLDER') ??
    DEFAULT_CLOUDINARY_REWARD_VIDEO_FOLDER;
  const sanitizedFolder =
    rawFolder
      .replace(/^\/+|\/+$/g, '')
      .replace(/[^a-zA-Z0-9/_-]/g, '')
      .trim() || DEFAULT_CLOUDINARY_REWARD_VIDEO_FOLDER;

  const rawMaxBytes = parseEnvInteger(
    env,
    'CLOUDINARY_MAX_VIDEO_BYTES',
    issues,
  );
  const maxVideoBytes = rawMaxBytes ?? DEFAULT_CLOUDINARY_MAX_VIDEO_BYTES;
  if (
    rawMaxBytes !== undefined &&
    (rawMaxBytes < 1024 * 1024 || rawMaxBytes > 500 * 1024 * 1024)
  ) {
    issues.push('CLOUDINARY_MAX_VIDEO_BYTES phải nằm trong khoảng 1MB..500MB');
  }

  const rawTimeoutMs = parseEnvInteger(env, 'CLOUDINARY_TIMEOUT_MS', issues);
  const timeoutMs = rawTimeoutMs ?? DEFAULT_CLOUDINARY_TIMEOUT_MS;
  if (
    rawTimeoutMs !== undefined &&
    (rawTimeoutMs < 1_000 || rawTimeoutMs > 300_000)
  ) {
    issues.push('CLOUDINARY_TIMEOUT_MS phải nằm trong khoảng 1000..300000');
  }

  if (issues.length > 0) {
    throw new BillingConfigValidationError('cloudinary', issues);
  }

  return {
    cloudName,
    apiKey,
    apiSecret,
    rewardVideoFolder: sanitizedFolder,
    maxVideoBytes,
    timeoutMs,
  };
}

export default registerAs(
  'cloudinary',
  (): CloudinaryConfig => buildCloudinaryConfig(process.env),
);
