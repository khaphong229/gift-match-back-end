import { registerAs } from '@nestjs/config';

export const CATALOG_DEFAULT_DATABASE_NAME = 'catalog_db';

export const FOREIGN_SERVICE_DATABASES: readonly string[] = [
  'user_db',
  'matching_db',
  'reminder_db',
  'billing_db',
];

const WEAK_PRODUCTION_PASSWORDS = new Set([
  'secret',
  'postgres',
  'password',
  'admin',
  'root',
  '123456',
  'changeme',
  'change_me',
]);
const PRODUCTION_PASSWORD_MIN_LENGTH = 12;

export interface CatalogDatabaseSslConfig {
  rejectUnauthorized: boolean;
  ca?: string;
  key?: string;
  cert?: string;
}

export interface CatalogDatabaseConfig {
  type: 'postgres';
  host: string;
  port: number;
  username: string;
  password: string;
  name: string;
  synchronize: false;
  migrationsRun: boolean;
  logging: boolean;
  maxConnections: number;
  retryAttempts: number;
  retryDelayMs: number;
  connectTimeoutMs: number;
  statementTimeoutMs: number;
  ssl: CatalogDatabaseSslConfig | null;
}

export interface CatalogConfig {
  catalogDatabase: CatalogDatabaseConfig;
}

export class CatalogDatabaseConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Cấu hình catalog_db không hợp lệ: ${issues.join('; ')}`);
    this.name = 'CatalogDatabaseConfigError';
  }
}

function readTrimmed(
  env: Record<string, string | undefined>,
  key: string,
): string | undefined {
  const value = env[key]?.trim();
  return value && value.length > 0 ? value : undefined;
}

function parseIntEnv(
  env: Record<string, string | undefined>,
  key: string,
  fallback: number,
  issues: string[],
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
): number {
  const raw = readTrimmed(env, key);
  if (raw === undefined) {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    issues.push(`${key} phải là số nguyên trong khoảng ${min}..${max}`);
    return fallback;
  }
  return parsed;
}

function parseBoolEnv(
  env: Record<string, string | undefined>,
  key: string,
  fallback: boolean,
  issues: string[],
): boolean {
  const raw = readTrimmed(env, key);
  if (raw === undefined) {
    return fallback;
  }
  const normalized = raw.toLowerCase();
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }
  issues.push(`${key} phải là true hoặc false`);
  return fallback;
}

/**
 * Dựng cấu hình PostgreSQL cô lập riêng cho SVC-2 (catalog_db).
 * Không đọc DATABASE_NAME/DATABASE_URL vốn dùng chung cho user_db.
 */
export function buildCatalogDatabaseConfig(
  env: Record<string, string | undefined>,
): CatalogDatabaseConfig {
  const nodeEnv = readTrimmed(env, 'NODE_ENV') ?? 'development';
  const isProduction = nodeEnv === 'production';
  const issues: string[] = [];

  const rawHost =
    readTrimmed(env, 'CATALOG_DATABASE_HOST') ??
    readTrimmed(env, 'DATABASE_HOST');
  const rawUsername =
    readTrimmed(env, 'CATALOG_DATABASE_USERNAME') ??
    readTrimmed(env, 'DATABASE_USERNAME');
  const rawPassword = env.CATALOG_DATABASE_PASSWORD ?? env.DATABASE_PASSWORD;

  if (isProduction && !rawHost) {
    issues.push('DATABASE_HOST bắt buộc khai báo ở production');
  }
  if (isProduction && !rawUsername) {
    issues.push('DATABASE_USERNAME bắt buộc khai báo ở production');
  }
  if (isProduction) {
    const trimmedPwd = rawPassword?.trim() ?? '';
    if (!trimmedPwd) {
      issues.push('DATABASE_PASSWORD bắt buộc khai báo ở production');
    } else if (
      trimmedPwd.length < PRODUCTION_PASSWORD_MIN_LENGTH ||
      WEAK_PRODUCTION_PASSWORDS.has(trimmedPwd.toLowerCase())
    ) {
      issues.push(
        `DATABASE_PASSWORD quá yếu cho production (tối thiểu ${PRODUCTION_PASSWORD_MIN_LENGTH} ký tự, không dùng placeholder)`,
      );
    }
  }

  const name =
    readTrimmed(env, 'CATALOG_DATABASE_NAME') ?? CATALOG_DEFAULT_DATABASE_NAME;
  if (FOREIGN_SERVICE_DATABASES.includes(name)) {
    issues.push(
      `CATALOG_DATABASE_NAME='${name}' vi phạm Database-per-Service; SVC-2 không được trỏ vào DB của service khác`,
    );
  }
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) {
    issues.push('CATALOG_DATABASE_NAME không đúng định dạng tên database');
  }

  const synchronizeFlag = parseBoolEnv(
    env,
    'CATALOG_DATABASE_SYNCHRONIZE',
    false,
    issues,
  );
  if (synchronizeFlag) {
    issues.push(
      'CATALOG_DATABASE_SYNCHRONIZE=true bị cấm; schema phải quản lý qua migration',
    );
  }

  const migrationsRun = parseBoolEnv(
    env,
    'CATALOG_DATABASE_MIGRATIONS_RUN',
    false,
    issues,
  );
  const logging = parseBoolEnv(env, 'CATALOG_DATABASE_LOGGING', false, issues);
  if (isProduction && logging) {
    issues.push('CATALOG_DATABASE_LOGGING=true bị chặn ở production');
  }

  const port =
    readTrimmed(env, 'CATALOG_DATABASE_PORT') !== undefined
      ? parseIntEnv(env, 'CATALOG_DATABASE_PORT', 5432, issues, 1, 65535)
      : parseIntEnv(env, 'DATABASE_PORT', 5432, issues, 1, 65535);
  const maxConnections =
    readTrimmed(env, 'CATALOG_DATABASE_MAX_CONNECTIONS') !== undefined
      ? parseIntEnv(env, 'CATALOG_DATABASE_MAX_CONNECTIONS', 10, issues, 1, 100)
      : parseIntEnv(env, 'DATABASE_MAX_CONNECTIONS', 10, issues, 1, 100);
  const retryAttempts = parseIntEnv(
    env,
    'CATALOG_DATABASE_RETRY_ATTEMPTS',
    3,
    issues,
    0,
    50,
  );
  const retryDelayMs = parseIntEnv(
    env,
    'CATALOG_DATABASE_RETRY_DELAY_MS',
    3000,
    issues,
    100,
    60000,
  );
  const connectTimeoutMs = parseIntEnv(
    env,
    'CATALOG_DATABASE_CONNECT_TIMEOUT_MS',
    5000,
    issues,
    500,
    60000,
  );
  const statementTimeoutMs = parseIntEnv(
    env,
    'CATALOG_DATABASE_STATEMENT_TIMEOUT_MS',
    15000,
    issues,
    0,
    600000,
  );

  const sslEnabled = parseBoolEnv(env, 'DATABASE_SSL_ENABLED', false, issues);
  const rejectUnauthorized = parseBoolEnv(
    env,
    'DATABASE_REJECT_UNAUTHORIZED',
    true,
    issues,
  );
  let ssl: CatalogDatabaseSslConfig | null = null;
  if (sslEnabled) {
    if (isProduction && !rejectUnauthorized) {
      issues.push('DATABASE_REJECT_UNAUTHORIZED=false bị chặn ở production');
    }
    ssl = {
      rejectUnauthorized,
      ca: readTrimmed(env, 'DATABASE_CA')?.replace(/\\n/g, '\n'),
      key: readTrimmed(env, 'DATABASE_KEY')?.replace(/\\n/g, '\n'),
      cert: readTrimmed(env, 'DATABASE_CERT')?.replace(/\\n/g, '\n'),
    };
  }

  if (issues.length > 0) {
    throw new CatalogDatabaseConfigError(issues);
  }

  return {
    type: 'postgres',
    host: rawHost ?? 'localhost',
    port,
    username: rawUsername ?? 'postgres',
    password: rawPassword ?? 'secret',
    name,
    synchronize: false,
    migrationsRun,
    logging,
    maxConnections,
    retryAttempts,
    retryDelayMs,
    connectTimeoutMs,
    statementTimeoutMs,
    ssl,
  };
}

export default registerAs<CatalogDatabaseConfig>('catalogDatabase', () =>
  buildCatalogDatabaseConfig(process.env),
);
