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
import { maskBankAccount } from '../common/utils/mandate-crypto.util';
import { DEFAULT_TRANSFER_CONTENT_PREFIX } from '../common/utils/transfer-content.util';
import {
  TingeeApiVersion,
  TingeeConfig,
  TingeeEnvironment,
  TingeePayoutConfig,
  TingeeSecret,
  TingeeVietQrConfig,
} from './tingee-config.type';

/** Host chính thức theo tài liệu Tingee Open API. */
export const TINGEE_OFFICIAL_HOSTS: Readonly<
  Record<TingeeEnvironment, string>
> = Object.freeze({
  uat: 'uat-open-api.tingee.vn',
  production: 'open-api.tingee.vn',
});

export const TINGEE_SUPPORTED_API_VERSIONS: readonly TingeeApiVersion[] = [
  'v1',
];

export const TINGEE_CONFIG_DEFAULTS = {
  timeoutMs: 10000,
  maxRetries: 2,
  retryBaseDelayMs: 200,
} as const;

export const TINGEE_SECRET_MIN_LENGTH = 16;

const HOST_PATTERN = /^[a-z0-9.-]+$/;
const PRIVATE_HOST_PATTERN =
  /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1\]?$)/;

function parseEnvironment(
  env: EnvSource,
  isProduction: boolean,
  issues: string[],
): TingeeEnvironment {
  const raw = readEnvString(env, 'TINGEE_ENV')?.toLowerCase();
  if (raw === undefined) {
    return isProduction ? 'production' : 'uat';
  }
  if (raw === 'uat' || raw === 'production') {
    return raw;
  }
  issues.push('TINGEE_ENV phải là uat hoặc production');
  return isProduction ? 'production' : 'uat';
}

function parseApiVersion(env: EnvSource, issues: string[]): TingeeApiVersion {
  const raw = readEnvString(env, 'TINGEE_API_VERSION')?.toLowerCase() ?? 'v1';
  const match = TINGEE_SUPPORTED_API_VERSIONS.find((v) => v === raw);
  if (!match) {
    issues.push(
      `TINGEE_API_VERSION chỉ hỗ trợ: ${TINGEE_SUPPORTED_API_VERSIONS.join(', ')}`,
    );
    return 'v1';
  }
  return match;
}

function parseAllowedHosts(
  env: EnvSource,
  environment: TingeeEnvironment,
  issues: string[],
): string[] {
  const raw = readEnvString(env, 'TINGEE_ALLOWED_HOSTS');
  if (raw === undefined) {
    return [TINGEE_OFFICIAL_HOSTS[environment]];
  }
  const hosts: string[] = [];
  for (const entry of raw.split(',')) {
    const host = entry.trim().toLowerCase();
    if (host === '') {
      continue;
    }
    if (!HOST_PATTERN.test(host)) {
      issues.push(
        'TINGEE_ALLOWED_HOSTS chỉ chứa hostname (không scheme/port/path/wildcard)',
      );
      continue;
    }
    if (PRIVATE_HOST_PATTERN.test(host)) {
      issues.push(
        'TINGEE_ALLOWED_HOSTS không được chứa localhost/IP nội bộ (chống SSRF)',
      );
      continue;
    }
    hosts.push(host);
  }
  if (
    environment === 'production' &&
    hosts.some((h) => h !== TINGEE_OFFICIAL_HOSTS.production)
  ) {
    issues.push(
      `TINGEE_ALLOWED_HOSTS ở production chỉ được chứa ${TINGEE_OFFICIAL_HOSTS.production}`,
    );
  }
  return hosts.length > 0 ? hosts : [TINGEE_OFFICIAL_HOSTS[environment]];
}

function parseBaseUrl(
  env: EnvSource,
  environment: TingeeEnvironment,
  allowedHosts: readonly string[],
  issues: string[],
): string {
  const raw =
    readEnvString(env, 'TINGEE_BASE_URL') ??
    `https://${TINGEE_OFFICIAL_HOSTS[environment]}`;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    issues.push('TINGEE_BASE_URL không phải URL hợp lệ');
    return `https://${TINGEE_OFFICIAL_HOSTS[environment]}`;
  }
  if (parsed.protocol !== 'https:') {
    issues.push('TINGEE_BASE_URL bắt buộc dùng https');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    issues.push('TINGEE_BASE_URL không được chứa thông tin đăng nhập');
  }
  if (parsed.port !== '') {
    issues.push('TINGEE_BASE_URL không được chỉ định port');
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    issues.push('TINGEE_BASE_URL không được chứa query/fragment');
  }
  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    issues.push(
      'TINGEE_BASE_URL chỉ gồm scheme + host (path /v1/... do client tự ghép)',
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (!allowedHosts.includes(host)) {
    issues.push('TINGEE_BASE_URL có host không nằm trong allowlist Tingee');
  }
  if (
    environment === 'production' &&
    host !== TINGEE_OFFICIAL_HOSTS.production
  ) {
    issues.push(
      `TINGEE_ENV=production bắt buộc dùng host ${TINGEE_OFFICIAL_HOSTS.production}`,
    );
  }
  if (environment === 'uat' && host === TINGEE_OFFICIAL_HOSTS.production) {
    issues.push('TINGEE_ENV=uat không được trỏ vào host Production');
  }
  return `https://${host}`;
}

function parseBoundedInteger(
  env: EnvSource,
  key: string,
  fallback: number,
  min: number,
  max: number,
  issues: string[],
): number {
  const value = parseEnvInteger(env, key, issues) ?? fallback;
  if (value < min || value > max) {
    issues.push(`${key} phải trong khoảng ${min}..${max}`);
    return fallback;
  }
  return value;
}

function parseVietQrConfig(
  env: EnvSource,
  configured: boolean,
  issues: string[],
): TingeeVietQrConfig {
  const bankName = readEnvString(env, 'TINGEE_VIETQR_BANK_NAME') ?? null;
  const bankBin = readEnvString(env, 'TINGEE_VIETQR_BANK_BIN') ?? null;
  const accountNumber =
    readEnvString(env, 'TINGEE_VIETQR_ACCOUNT_NUMBER') ?? null;

  if (bankBin !== null && !/^[0-9]{6,12}$/.test(bankBin)) {
    issues.push('TINGEE_VIETQR_BANK_BIN phải là chuỗi từ 6 đến 12 chữ số');
  }
  if (
    accountNumber !== null &&
    !/^[A-Za-z0-9]{4,30}$/.test(accountNumber.trim())
  ) {
    issues.push(
      'TINGEE_VIETQR_ACCOUNT_NUMBER phải là chuỗi chữ-số từ 4 đến 30 ký tự',
    );
  }
  const hasBankIdentity = bankName !== null || bankBin !== null;
  if (hasBankIdentity !== (accountNumber !== null)) {
    issues.push(
      'TINGEE_VIETQR_ACCOUNT_NUMBER phải được khai báo cùng TINGEE_VIETQR_BANK_NAME hoặc TINGEE_VIETQR_BANK_BIN',
    );
  }

  const rawPrefix =
    readEnvString(env, 'TINGEE_TRANSFER_CONTENT_PREFIX')?.toUpperCase() ??
    DEFAULT_TRANSFER_CONTENT_PREFIX;
  if (!/^[A-Z0-9]{2,16}$/.test(rawPrefix)) {
    issues.push(
      'TINGEE_TRANSFER_CONTENT_PREFIX chỉ gồm chữ in hoa A-Z và số 0-9 (2..16 ký tự)',
    );
  }

  return {
    enabled: configured && hasBankIdentity && accountNumber !== null,
    bankName,
    bankBin,
    accountNumber,
    transferContentPrefix: rawPrefix,
  };
}

function parsePayoutConfig(
  env: EnvSource,
  configured: boolean,
  issues: string[],
): TingeePayoutConfig {
  const bankBin = readEnvString(env, 'TINGEE_PAYOUT_BANK_BIN') ?? null;
  const rawDebitAccount =
    readEnvSecret(env, 'TINGEE_PAYOUT_DEBIT_ACCOUNT_NUMBER') ?? null;

  if (bankBin !== null && !/^[0-9]{6,12}$/.test(bankBin)) {
    issues.push('TINGEE_PAYOUT_BANK_BIN phải là chuỗi từ 6 đến 12 chữ số');
  }
  if (
    rawDebitAccount !== null &&
    !/^[A-Za-z0-9]{6,30}$/.test(rawDebitAccount.trim())
  ) {
    issues.push(
      'TINGEE_PAYOUT_DEBIT_ACCOUNT_NUMBER phải là chuỗi chữ-số từ 6 đến 30 ký tự',
    );
  }
  if ((bankBin === null) !== (rawDebitAccount === null)) {
    issues.push(
      'TINGEE_PAYOUT_BANK_BIN và TINGEE_PAYOUT_DEBIT_ACCOUNT_NUMBER phải được khai báo cùng nhau',
    );
  }

  const hasSourceAccount = bankBin !== null && rawDebitAccount !== null;
  const explicitEnabled = parseEnvBoolean(env, 'TINGEE_PAYOUT_ENABLED', issues);
  if (explicitEnabled === true && (!configured || !hasSourceAccount)) {
    issues.push(
      'TINGEE_PAYOUT_ENABLED=true yêu cầu đủ TINGEE_CLIENT_ID, TINGEE_SECRET_TOKEN, TINGEE_PAYOUT_BANK_BIN và TINGEE_PAYOUT_DEBIT_ACCOUNT_NUMBER',
    );
  }
  const enabled =
    explicitEnabled !== undefined
      ? explicitEnabled && configured && hasSourceAccount
      : configured && hasSourceAccount;

  const autoDispatchOnApprove =
    parseEnvBoolean(env, 'TINGEE_PAYOUT_AUTO_ON_APPROVE', issues) ?? true;

  return {
    enabled,
    bankBin,
    debitAccountNumber:
      rawDebitAccount === null ? null : new TingeeSecret(rawDebitAccount),
    maskedDebitAccount:
      rawDebitAccount === null ? null : maskBankAccount(rawDebitAccount),
    autoDispatchOnApprove,
  };
}

/**
 * Cấu hình Tingee typed:
 * - Thiếu cả client id + secret ⇒ `configured=false` (adapter fail closed, KHÔNG fixture thành công).
 * - Khai báo thiếu một trong hai, secret yếu, host ngoài allowlist, http ⇒ lỗi cấu hình.
 * - NODE_ENV=production + credentials ⇒ bắt buộc TINGEE_ENV=production và host chính thức.
 * Thông điệp lỗi KHÔNG chứa giá trị secret/client id.
 */
export function buildTingeeConfig(env: EnvSource): TingeeConfig {
  const nodeEnv = resolveNodeEnv(env);
  const isProduction = nodeEnv === 'production';
  const issues: string[] = [];

  const environment = parseEnvironment(env, isProduction, issues);
  const apiVersion = parseApiVersion(env, issues);
  const allowedHosts = parseAllowedHosts(env, environment, issues);
  const baseUrl = parseBaseUrl(env, environment, allowedHosts, issues);

  const clientId = readEnvString(env, 'TINGEE_CLIENT_ID') ?? null;
  const rawSecret = readEnvSecret(env, 'TINGEE_SECRET_TOKEN') ?? null;
  if ((clientId === null) !== (rawSecret === null)) {
    issues.push(
      'TINGEE_CLIENT_ID và TINGEE_SECRET_TOKEN phải được khai báo cùng nhau',
    );
  }
  if (rawSecret !== null && rawSecret.length < TINGEE_SECRET_MIN_LENGTH) {
    issues.push(
      `TINGEE_SECRET_TOKEN quá ngắn (tối thiểu ${TINGEE_SECRET_MIN_LENGTH} ký tự)`,
    );
  }
  const configured = clientId !== null && rawSecret !== null;
  if (isProduction && configured && environment !== 'production') {
    issues.push('NODE_ENV=production bắt buộc TINGEE_ENV=production');
  }

  const vietQr = parseVietQrConfig(env, configured, issues);
  const payout = parsePayoutConfig(env, configured, issues);

  const timeoutMs = parseBoundedInteger(
    env,
    'TINGEE_TIMEOUT_MS',
    TINGEE_CONFIG_DEFAULTS.timeoutMs,
    500,
    30000,
    issues,
  );
  const maxRetries = parseBoundedInteger(
    env,
    'TINGEE_MAX_RETRIES',
    TINGEE_CONFIG_DEFAULTS.maxRetries,
    0,
    3,
    issues,
  );
  const retryBaseDelayMs = parseBoundedInteger(
    env,
    'TINGEE_RETRY_BASE_DELAY_MS',
    TINGEE_CONFIG_DEFAULTS.retryBaseDelayMs,
    0,
    5000,
    issues,
  );

  if (issues.length > 0) {
    throw new BillingConfigValidationError('tingee', issues);
  }

  return {
    configured,
    environment,
    apiVersion,
    baseUrl,
    allowedHosts: Object.freeze([...allowedHosts]),
    clientId,
    secretToken: rawSecret === null ? null : new TingeeSecret(rawSecret),
    timeoutMs,
    maxRetries,
    retryBaseDelayMs,
    vietQr,
    payout,
  };
}

export default registerAs<TingeeConfig>('tingee', () =>
  buildTingeeConfig(process.env),
);
