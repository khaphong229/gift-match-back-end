import { registerAs } from '@nestjs/config';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  BillingConfigValidationError,
  collectValidationIssues,
  EnvSource,
  parseEnvBoolean,
  parseEnvInteger,
  readEnvSecret,
  readEnvString,
  resolveNodeEnv,
} from '../common/utils/env.util';
import { DatabaseConfig, DatabaseSslConfig } from './database-config.type';

/** Tên DB mặc định của SVC-5 (Database-per-Service). */
export const BILLING_DEFAULT_DATABASE_NAME = 'billing_db';

/** DB thuộc service khác — Billing tuyệt đối không được trỏ vào. */
export const FOREIGN_SERVICE_DATABASES: readonly string[] = [
  'user_db',
  'catalog_db',
  'matching_db',
  'reminder_db',
];

/**
 * Giá trị mặc định CHỈ áp dụng ngoài production (local/dev/test).
 * Mật khẩu không có default: phải khai báo qua DATABASE_PASSWORD.
 */
export const DATABASE_LOCAL_DEFAULTS = {
  host: 'localhost',
  port: 5432,
  username: 'postgres',
  maxConnections: 10,
  retryAttempts: 3,
  retryDelayMs: 3000,
  connectTimeoutMs: 5000,
  statementTimeoutMs: 15000,
} as const;

/** Mật khẩu yếu/placeholder bị chặn ở production (so sánh không phân biệt hoa thường). */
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

class DatabaseEnvValidator {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  DATABASE_HOST: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  DATABASE_PORT: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(63)
  DATABASE_USERNAME: string;

  @IsString()
  @IsNotEmpty()
  DATABASE_PASSWORD: string;

  @IsString()
  @Matches(/^[a-z_][a-z0-9_]{0,62}$/)
  BILLING_DATABASE_NAME: string;

  @IsBoolean()
  BILLING_DATABASE_MIGRATIONS_RUN: boolean;

  @IsBoolean()
  BILLING_DATABASE_LOGGING: boolean;

  @IsInt()
  @Min(1)
  @Max(100)
  BILLING_DATABASE_MAX_CONNECTIONS: number;

  @IsInt()
  @Min(0)
  @Max(50)
  BILLING_DATABASE_RETRY_ATTEMPTS: number;

  @IsInt()
  @Min(100)
  @Max(60000)
  BILLING_DATABASE_RETRY_DELAY_MS: number;

  @IsInt()
  @Min(500)
  @Max(60000)
  BILLING_DATABASE_CONNECT_TIMEOUT_MS: number;

  @IsInt()
  @Min(0)
  @Max(600000)
  BILLING_DATABASE_STATEMENT_TIMEOUT_MS: number;
}

function readPem(env: EnvSource, key: string): string | undefined {
  const value = readEnvSecret(env, key);
  // Hỗ trợ PEM khai báo 1 dòng với ký tự "\n" trong file env.
  return value?.replace(/\\n/g, '\n');
}

/**
 * Dựng cấu hình DB cho Billing từ biến môi trường, validate và fail-closed ở production.
 * KHÔNG đọc DATABASE_NAME / DATABASE_URL (dùng chung với user-service, trỏ tới user_db).
 */
export function buildDatabaseConfig(env: EnvSource): DatabaseConfig {
  const nodeEnv = resolveNodeEnv(env);
  const isProduction = nodeEnv === 'production';
  const issues: string[] = [];

  const rawHost = readEnvString(env, 'DATABASE_HOST');
  const rawUsername = readEnvString(env, 'DATABASE_USERNAME');
  const password = readEnvSecret(env, 'DATABASE_PASSWORD');

  if (isProduction && rawHost === undefined) {
    issues.push('DATABASE_HOST bắt buộc khai báo ở production');
  }
  if (isProduction && rawUsername === undefined) {
    issues.push('DATABASE_USERNAME bắt buộc khai báo ở production');
  }
  if (password === undefined) {
    issues.push('DATABASE_PASSWORD bắt buộc khai báo');
  }

  const host = rawHost ?? DATABASE_LOCAL_DEFAULTS.host;
  const username = rawUsername ?? DATABASE_LOCAL_DEFAULTS.username;
  const port =
    parseEnvInteger(env, 'DATABASE_PORT', issues) ??
    DATABASE_LOCAL_DEFAULTS.port;
  const name =
    readEnvString(env, 'BILLING_DATABASE_NAME') ??
    BILLING_DEFAULT_DATABASE_NAME;

  if (FOREIGN_SERVICE_DATABASES.includes(name)) {
    issues.push(
      'BILLING_DATABASE_NAME không được trỏ tới database của service khác (Database-per-Service)',
    );
  }

  // synchronize luôn tắt; chặn cờ riêng của Billing nếu ai đó cố bật.
  // DATABASE_SYNCHRONIZE (dùng chung với user-service) bị bỏ qua hoàn toàn.
  const synchronizeFlag = parseEnvBoolean(
    env,
    'BILLING_DATABASE_SYNCHRONIZE',
    issues,
  );
  if (synchronizeFlag === true) {
    issues.push(
      'BILLING_DATABASE_SYNCHRONIZE=true không được hỗ trợ; thay đổi schema phải qua migration',
    );
  }

  const migrationsRun =
    parseEnvBoolean(env, 'BILLING_DATABASE_MIGRATIONS_RUN', issues) ?? false;
  const logging =
    parseEnvBoolean(env, 'BILLING_DATABASE_LOGGING', issues) ?? false;
  if (isProduction && logging) {
    issues.push(
      'BILLING_DATABASE_LOGGING=true bị chặn ở production (tránh ghi tham số giao dịch vào log)',
    );
  }

  const maxConnections =
    parseEnvInteger(env, 'BILLING_DATABASE_MAX_CONNECTIONS', issues) ??
    parseEnvInteger(env, 'DATABASE_MAX_CONNECTIONS', issues) ??
    DATABASE_LOCAL_DEFAULTS.maxConnections;
  const retryAttempts =
    parseEnvInteger(env, 'BILLING_DATABASE_RETRY_ATTEMPTS', issues) ??
    DATABASE_LOCAL_DEFAULTS.retryAttempts;
  const retryDelayMs =
    parseEnvInteger(env, 'BILLING_DATABASE_RETRY_DELAY_MS', issues) ??
    DATABASE_LOCAL_DEFAULTS.retryDelayMs;
  const connectTimeoutMs =
    parseEnvInteger(env, 'BILLING_DATABASE_CONNECT_TIMEOUT_MS', issues) ??
    DATABASE_LOCAL_DEFAULTS.connectTimeoutMs;
  const statementTimeoutMs =
    parseEnvInteger(env, 'BILLING_DATABASE_STATEMENT_TIMEOUT_MS', issues) ??
    DATABASE_LOCAL_DEFAULTS.statementTimeoutMs;

  const sslEnabled =
    parseEnvBoolean(env, 'DATABASE_SSL_ENABLED', issues) ?? false;
  const rejectUnauthorized =
    parseEnvBoolean(env, 'DATABASE_REJECT_UNAUTHORIZED', issues) ?? true;
  let ssl: DatabaseSslConfig | null = null;
  if (sslEnabled) {
    if (isProduction && !rejectUnauthorized) {
      issues.push(
        'DATABASE_REJECT_UNAUTHORIZED=false bị chặn ở production khi bật SSL',
      );
    }
    ssl = {
      rejectUnauthorized,
      ca: readPem(env, 'DATABASE_CA'),
      key: readPem(env, 'DATABASE_KEY'),
      cert: readPem(env, 'DATABASE_CERT'),
    };
  }

  if (isProduction && password !== undefined) {
    if (
      WEAK_PRODUCTION_PASSWORDS.has(password.toLowerCase()) ||
      password.length < PRODUCTION_PASSWORD_MIN_LENGTH
    ) {
      issues.push(
        `DATABASE_PASSWORD quá yếu cho production (tối thiểu ${PRODUCTION_PASSWORD_MIN_LENGTH} ký tự, không dùng placeholder)`,
      );
    }
  }

  issues.push(
    ...collectValidationIssues(DatabaseEnvValidator, {
      DATABASE_HOST: host,
      DATABASE_PORT: port,
      DATABASE_USERNAME: username,
      DATABASE_PASSWORD: password ?? '',
      BILLING_DATABASE_NAME: name,
      BILLING_DATABASE_MIGRATIONS_RUN: migrationsRun,
      BILLING_DATABASE_LOGGING: logging,
      BILLING_DATABASE_MAX_CONNECTIONS: maxConnections,
      BILLING_DATABASE_RETRY_ATTEMPTS: retryAttempts,
      BILLING_DATABASE_RETRY_DELAY_MS: retryDelayMs,
      BILLING_DATABASE_CONNECT_TIMEOUT_MS: connectTimeoutMs,
      BILLING_DATABASE_STATEMENT_TIMEOUT_MS: statementTimeoutMs,
    }).filter(
      // Thiếu mật khẩu đã được báo bằng thông điệp rõ ràng phía trên.
      (issue) =>
        !(password === undefined && issue.startsWith('DATABASE_PASSWORD')),
    ),
  );

  if (issues.length > 0) {
    throw new BillingConfigValidationError('database', issues);
  }

  return {
    type: 'postgres',
    host,
    port,
    username,
    password: password ?? '',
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

export default registerAs<DatabaseConfig>('database', () =>
  buildDatabaseConfig(process.env),
);
