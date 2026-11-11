/**
 * Che dữ liệu nhạy cảm trước khi ghi log: token, số tài khoản ngân hàng, secret provider.
 */

const SECRET_KEY_PATTERN =
  /(token|secret|password|passwd|authorization|api[-_]?key|checksum|signature|cookie|private[-_]?key)/i;
const BANK_KEY_PATTERN =
  /(account[-_]?(number|no)|bank[-_]?account|accountnumber|sub[-_]?account|card[-_]?number|virtual[-_]?account)/i;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*\b/g;
const BEARER_PATTERN = /\b(Bearer|Apikey)\s+[^\s,;]+/gi;
const LONG_DIGITS_PATTERN = /\b\d{8,19}\b/g;

export function maskToken(token: string | null | undefined): string {
  if (!token) {
    return '[empty]';
  }
  return `${token.slice(0, 4)}…[${token.length}]`;
}

export function maskSecret(secret: string | null | undefined): string {
  return secret ? '[REDACTED]' : '[empty]';
}

/** 0987654321 -> ******4321 */
export function maskBankAccount(account: string | null | undefined): string {
  if (!account) {
    return '[empty]';
  }
  const digits = account.replace(/\s+/g, '');
  if (digits.length <= 4) {
    return '*'.repeat(digits.length);
  }
  return `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}`;
}

/** Che token/JWT/Bearer/Apikey và chuỗi số dài (số tài khoản/thẻ) trong chuỗi tự do. */
export function maskSensitiveText(text: string): string {
  return text
    .replace(BEARER_PATTERN, (_match, scheme: string) => `${scheme} [REDACTED]`)
    .replace(JWT_PATTERN, '[JWT_REDACTED]')
    .replace(LONG_DIGITS_PATTERN, (digits) => maskBankAccount(digits));
}

/**
 * Deep-redact object JSON trước khi log (không thay đổi object gốc).
 */
export function redactForLog(value: unknown, depth = 0): unknown {
  if (depth > 8) {
    return '[MAX_DEPTH]';
  }
  if (typeof value === 'string') {
    return maskSensitiveText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactForLog(item, depth + 1));
  }
  if (typeof value === 'object' && value !== null) {
    const result: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        result[key] = '[REDACTED]';
      } else if (BANK_KEY_PATTERN.test(key)) {
        result[key] =
          typeof inner === 'string' || typeof inner === 'number'
            ? maskBankAccount(String(inner))
            : '[REDACTED]';
      } else {
        result[key] = redactForLog(inner, depth + 1);
      }
    }
    return result;
  }
  return value;
}
