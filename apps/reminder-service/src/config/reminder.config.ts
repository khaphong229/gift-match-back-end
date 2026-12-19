import { registerAs } from '@nestjs/config';
import type {
  ReminderAppConfig,
  ReminderDatabaseConfig,
  ReminderStorageMode,
} from './reminder-config.type';

type Env = Record<string, string | undefined>;

/** Khóa VAPID thử nghiệm cho môi trường dev — production phải đặt VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY */
const DEV_VAPID_PUBLIC_KEY =
  'BH6CVOmx0bQF4eGzlO0OMjAUGg_Ei1blrpY0m2H9VguiSBwEkz9Bb7PV00ycqkI_N87eTkpNGHlQxiH57GOohs4';
const DEV_VAPID_PRIVATE_KEY = 'LdT6xrYFPYlaD6Iss10-c0uT3WfIEN6Ne_-3yIv7X7M';

function toInt(value: string | undefined, fallback: number): number {
  const parsed = value ? parseInt(value, 10) : NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

function resolveStorage(env: Env): ReminderStorageMode {
  const raw = (env.REMINDER_STORAGE ?? '').toLowerCase();
  if (raw === 'memory' || raw === 'postgres') return raw;
  // Jest luôn chạy ở chế độ RAM để unit test không cần Postgres
  return env.JEST_WORKER_ID ? 'memory' : 'postgres';
}

export function buildReminderAppConfig(
  env: Env = process.env,
): ReminderAppConfig {
  return {
    nodeEnv: env.NODE_ENV ?? 'development',
    serviceName: 'reminder-service',
    port: toInt(env.REMINDER_SERVICE_PORT, 3004),
    storage: resolveStorage(env),
    seedDemoData: env.REMINDER_SEED_DEMO_DATA !== 'false',
    cronEnabled: env.REMINDER_CRON_ENABLED !== 'false',
    cronIntervalMs: toInt(env.REMINDER_CRON_INTERVAL_MS, 15000),
    userServiceUrl: env.USER_SERVICE_URL ?? 'http://localhost:3001',
    catalogServiceUrl: env.CATALOG_SERVICE_URL ?? 'http://localhost:3002',
    matchingServiceUrl: env.MATCHING_SERVICE_URL ?? 'http://localhost:3003',
    billingServiceUrl: env.BILLING_SERVICE_URL ?? 'http://localhost:3005',
    internalServiceToken: env.INTERNAL_SERVICE_TOKEN || undefined,
    appUrl: env.APP_URL ?? 'https://giftmatch.vn',
    mailFrom: env.MAIL_FROM || '"GiftMatch" <no-reply@giftmatch.vn>',
    smtp: {
      host: env.SMTP_HOST || undefined,
      port: toInt(env.SMTP_PORT, 587),
      secure: env.SMTP_SECURE === 'true',
      user: env.SMTP_USER || undefined,
      pass: env.SMTP_PASS || undefined,
    },
    vapid: {
      publicKey: env.VAPID_PUBLIC_KEY || DEV_VAPID_PUBLIC_KEY,
      privateKey: env.VAPID_PRIVATE_KEY || DEV_VAPID_PRIVATE_KEY,
      subject: env.VAPID_SUBJECT || 'mailto:admin@giftmatch.vn',
    },
  };
}

export function buildReminderDatabaseConfig(
  env: Env = process.env,
): ReminderDatabaseConfig {
  return {
    host: env.DATABASE_HOST ?? 'localhost',
    port: toInt(env.DATABASE_PORT, 5432),
    username: env.DATABASE_USERNAME ?? 'postgres',
    password: env.DATABASE_PASSWORD ?? 'secret',
    name: env.REMINDER_DATABASE_NAME ?? 'reminder_db',
    maxConnections: toInt(env.DATABASE_MAX_CONNECTIONS, 10),
    logging: env.REMINDER_DB_LOGGING === 'true',
    sslEnabled: env.DATABASE_SSL_ENABLED === 'true',
    rejectUnauthorized: env.DATABASE_REJECT_UNAUTHORIZED === 'true',
  };
}

export const reminderAppConfig = registerAs<ReminderAppConfig>('app', () =>
  buildReminderAppConfig(process.env),
);

export const reminderDatabaseConfig = registerAs<ReminderDatabaseConfig>(
  'database',
  () => buildReminderDatabaseConfig(process.env),
);
