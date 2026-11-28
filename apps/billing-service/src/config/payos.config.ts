import { registerAs } from '@nestjs/config';
import { PayosConfig, PayosSecret } from './payos-config.type';

const DEFAULT_PAYOS_BASE_URL = 'https://api-merchant.payos.vn';
const DEFAULT_PAYOS_ALLOWED_HOSTS = ['api-merchant.payos.vn'];
const DEFAULT_PAYOS_TIMEOUT_MS = 8000;
const MIN_PAYOS_TIMEOUT_MS = 1000;
const MAX_PAYOS_TIMEOUT_MS = 30000;
const DEFAULT_PAYOS_MAX_RETRIES = 2;
const MAX_PAYOS_MAX_RETRIES = 5;
const DEFAULT_PAYOS_RETRY_BASE_DELAY_MS = 300;
const MAX_PAYOS_RETRY_BASE_DELAY_MS = 5000;
const DEFAULT_FRONTEND_DOMAIN = 'http://localhost:3000';

const PLACEHOLDER_RE =
  /^(changeme|change-me|placeholder|replace-me|your[_-]|xxx+|test-placeholder)/i;

function readNonEmpty(
  env: Record<string, string | undefined>,
  key: string,
): string | null {
  const value = env[key]?.trim();
  return value && value.length > 0 ? value : null;
}

function readSecret(
  env: Record<string, string | undefined>,
  key: string,
): PayosSecret | null {
  const value = readNonEmpty(env, key);
  return value ? new PayosSecret(value) : null;
}

function parseBooleanFlag(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no') {
    return false;
  }
  return fallback;
}

function parseBoundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!raw || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

function parseAllowedHosts(
  raw: string | undefined,
  baseUrlHost: string,
): readonly string[] {
  const hosts = new Set<string>(
    DEFAULT_PAYOS_ALLOWED_HOSTS.map((h) => h.toLowerCase()),
  );
  if (baseUrlHost) {
    hosts.add(baseUrlHost.toLowerCase());
  }
  if (raw && raw.trim() !== '') {
    for (const entry of raw.split(',')) {
      const normalized = entry.trim().toLowerCase();
      if (normalized) {
        hosts.add(normalized);
      }
    }
  }
  return Array.from(hosts);
}

function normalizeBaseUrl(raw: string | null, isProduction: boolean): string {
  const candidate = (raw ?? DEFAULT_PAYOS_BASE_URL).trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`PAYOS_BASE_URL không hợp lệ: "${candidate}"`);
  }
  const isHttps = parsed.protocol === 'https:';
  const isLocalHttp =
    !isProduction &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1');
  if (!isHttps && !isLocalHttp) {
    throw new Error(
      `PAYOS_BASE_URL phải dùng giao thức https:// (hoặc http://localhost ngoài production), nhận được: "${parsed.protocol}"`,
    );
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

function normalizeCallbackUrl(
  raw: string | null,
  fallbackOrigin: string,
  fallbackPath: string,
): string {
  const candidate =
    raw ?? `${fallbackOrigin.replace(/\/+$/, '')}${fallbackPath}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // fallback below
  }
  return `${DEFAULT_FRONTEND_DOMAIN}${fallbackPath}`;
}

export function buildPayosConfig(
  env: Record<string, string | undefined> = process.env,
): PayosConfig {
  const isProduction = env.NODE_ENV === 'production';
  const baseUrl = normalizeBaseUrl(
    readNonEmpty(env, 'PAYOS_BASE_URL'),
    isProduction,
  );
  const baseUrlHost = new URL(baseUrl).hostname.toLowerCase();
  const allowedHosts = parseAllowedHosts(env.PAYOS_ALLOWED_HOSTS, baseUrlHost);

  const clientId = readNonEmpty(env, 'PAYOS_CLIENT_ID');
  const apiKey = readSecret(env, 'PAYOS_API_KEY');
  const checksumKey = readSecret(env, 'PAYOS_CHECKSUM_KEY');

  if (
    isProduction &&
    ((clientId && PLACEHOLDER_RE.test(clientId)) ||
      (apiKey && PLACEHOLDER_RE.test(apiKey.reveal())) ||
      (checksumKey && PLACEHOLDER_RE.test(checksumKey.reveal())))
  ) {
    throw new Error(
      'Cấu hình payOS trên production không được sử dụng giá trị placeholder.',
    );
  }

  const configured = Boolean(clientId && apiKey && checksumKey);

  const payoutClientId =
    readNonEmpty(env, 'PAYOS_PAYOUT_CLIENT_ID') ?? clientId;
  const payoutApiKey = readSecret(env, 'PAYOS_PAYOUT_API_KEY') ?? apiKey;
  const payoutChecksumKey =
    readSecret(env, 'PAYOS_PAYOUT_CHECKSUM_KEY') ?? checksumKey;

  if (
    isProduction &&
    ((payoutClientId && PLACEHOLDER_RE.test(payoutClientId)) ||
      (payoutApiKey && PLACEHOLDER_RE.test(payoutApiKey.reveal())) ||
      (payoutChecksumKey && PLACEHOLDER_RE.test(payoutChecksumKey.reveal())))
  ) {
    throw new Error(
      'Cấu hình kênh chi hộ payOS trên production không được sử dụng giá trị placeholder.',
    );
  }

  const payoutEnabled = parseBooleanFlag(env.PAYOS_PAYOUT_ENABLED, true);
  const payoutAutoOnApprove = parseBooleanFlag(
    env.PAYOS_PAYOUT_AUTO_ON_APPROVE,
    true,
  );
  const payoutConfigured = Boolean(
    payoutEnabled && payoutClientId && payoutApiKey && payoutChecksumKey,
  );

  const rawCategory = readNonEmpty(env, 'PAYOS_PAYOUT_CATEGORY');
  const payoutCategory = rawCategory
    ? rawCategory
        .split(',')
        .map((c) => c.trim())
        .filter((c) => c.length > 0)
    : ['withdrawal'];

  const transferContentPrefix = (
    readNonEmpty(env, 'PAYOS_TRANSFER_CONTENT_PREFIX') ?? 'GIFTMATCH'
  )
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);

  const frontendDomain =
    readNonEmpty(env, 'FRONTEND_DOMAIN') ?? DEFAULT_FRONTEND_DOMAIN;
  const defaultReturnUrl = normalizeCallbackUrl(
    readNonEmpty(env, 'PAYOS_RETURN_URL'),
    frontendDomain,
    '/thanh-toan',
  );
  const defaultCancelUrl = normalizeCallbackUrl(
    readNonEmpty(env, 'PAYOS_CANCEL_URL'),
    frontendDomain,
    '/thanh-toan',
  );

  return {
    baseUrl,
    allowedHosts,
    clientId,
    apiKey,
    checksumKey,
    configured,
    payoutEnabled,
    payoutAutoOnApprove,
    payoutClientId,
    payoutApiKey,
    payoutChecksumKey,
    payoutConfigured,
    payoutCategory,
    transferContentPrefix: transferContentPrefix || 'GIFTMATCH',
    defaultReturnUrl,
    defaultCancelUrl,
    timeoutMs: parseBoundedInt(
      env.PAYOS_TIMEOUT_MS,
      DEFAULT_PAYOS_TIMEOUT_MS,
      MIN_PAYOS_TIMEOUT_MS,
      MAX_PAYOS_TIMEOUT_MS,
    ),
    maxRetries: parseBoundedInt(
      env.PAYOS_MAX_RETRIES,
      DEFAULT_PAYOS_MAX_RETRIES,
      0,
      MAX_PAYOS_MAX_RETRIES,
    ),
    retryBaseDelayMs: parseBoundedInt(
      env.PAYOS_RETRY_BASE_DELAY_MS,
      DEFAULT_PAYOS_RETRY_BASE_DELAY_MS,
      50,
      MAX_PAYOS_RETRY_BASE_DELAY_MS,
    ),
  };
}

export default registerAs<PayosConfig>('payos', () => buildPayosConfig());
