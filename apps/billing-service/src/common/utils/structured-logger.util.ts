import { Logger } from '@nestjs/common';
import {
  maskAccountDigits,
  maskPhoneDigits,
  redactAdminSensitiveData,
  redactAdminText,
} from './admin-redaction.util';
import { getCurrentCorrelationContext } from './audit-request-context.util';

const EMAIL_IN_TEXT_PATTERN =
  /\b([A-Za-z0-9._%+-])([A-Za-z0-9._%+-]*)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const VN_PHONE_IN_TEXT_PATTERN = /\b(?:\+?84|0)(?:3|5|7|8|9)\d{8}\b/g;
const EMAIL_KEY_PATTERN = /^(email|user[-_]?email|payer[-_]?email)$/i;

export function maskEmailAddress(raw: string | null | undefined): string {
  if (!raw) {
    return '[REDACTED_EMAIL]';
  }
  const trimmed = raw.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0 || atIdx === trimmed.length - 1) {
    return '[REDACTED_EMAIL]';
  }
  const firstChar = trimmed[0];
  const domain = trimmed.slice(atIdx + 1);
  return `${firstChar}***@${domain}`;
}

export function maskStructuredText(raw: string): string {
  if (!raw) {
    return raw;
  }
  const withPhoneAndEmailMasked = raw
    .replace(
      EMAIL_IN_TEXT_PATTERN,
      (_full, first: string, _rest: string, domain: string) => {
        return `${first}***@${domain}`;
      },
    )
    .replace(VN_PHONE_IN_TEXT_PATTERN, (phone) => maskPhoneDigits(phone));

  return redactAdminText(withPhoneAndEmailMasked);
}

/**
 * Che toàn bộ secret, tokenRef, header xác thực, số tài khoản ngân hàng đầy đủ và PII (SĐT, email)
 * trước khi phát structured log JSON (Prompt 38).
 */
export function maskStructuredLogPayload<T = unknown>(value: T, depth = 0): T {
  if (depth > 8) {
    return '[MAX_DEPTH]' as unknown as T;
  }
  const adminRedacted = redactAdminSensitiveData(value, depth);
  return maskPiiDeep(adminRedacted, depth) as T;
}

function maskPiiDeep(value: unknown, depth: number): unknown {
  if (depth > 8 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return maskStructuredText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => maskPiiDeep(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (EMAIL_KEY_PATTERN.test(key)) {
        out[key] =
          inner === null || inner === undefined
            ? null
            : maskEmailAddress(String(inner));
        continue;
      }
      if (/^(full[-_]?account|iban)$/i.test(key)) {
        out[key] =
          inner === null || inner === undefined
            ? null
            : maskAccountDigits(String(inner));
        continue;
      }
      out[key] = maskPiiDeep(inner, depth + 1);
    }
    return out;
  }
  return value;
}

export interface StructuredLogEntry {
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  service: 'billing-service';
  context: string;
  event: string;
  requestId: string | null;
  traceId: string | null;
  details: Record<string, unknown>;
}

/**
 * Structured JSON logger cho `billing-service`:
 * - Luôn gắn `requestId` / `traceId` từ `AsyncLocalStorage` (hoặc giá trị override từ job/worker).
 * - Tự động che secret, `tokenRef`, `Authorization`, full STK, SĐT và email PII.
 */
export class BillingStructuredLogger {
  private readonly nestLogger: Logger;

  constructor(private readonly contextName: string) {
    this.nestLogger = new Logger(contextName);
  }

  buildEntry(
    level: 'INFO' | 'WARN' | 'ERROR',
    event: string,
    details: Record<string, unknown> = {},
    correlationOverride?: {
      requestId?: string | null;
      traceId?: string | null;
    },
  ): StructuredLogEntry {
    const activeCtx = getCurrentCorrelationContext();
    const requestId =
      correlationOverride?.requestId !== undefined
        ? correlationOverride.requestId
        : activeCtx.requestId;
    const traceId =
      correlationOverride?.traceId !== undefined
        ? correlationOverride.traceId
        : (activeCtx.traceId ?? requestId);
    const maskedDetails = maskStructuredLogPayload(details);

    return {
      timestamp: new Date().toISOString(),
      level,
      service: 'billing-service',
      context: this.contextName,
      event,
      requestId: requestId ? maskStructuredText(requestId) : null,
      traceId: traceId ? maskStructuredText(traceId) : null,
      details:
        maskedDetails && typeof maskedDetails === 'object' ? maskedDetails : {},
    };
  }

  info(
    event: string,
    details: Record<string, unknown> = {},
    correlationOverride?: {
      requestId?: string | null;
      traceId?: string | null;
    },
  ): StructuredLogEntry {
    const entry = this.buildEntry('INFO', event, details, correlationOverride);
    this.nestLogger.log(JSON.stringify(entry));
    return entry;
  }

  warn(
    event: string,
    details: Record<string, unknown> = {},
    correlationOverride?: {
      requestId?: string | null;
      traceId?: string | null;
    },
  ): StructuredLogEntry {
    const entry = this.buildEntry('WARN', event, details, correlationOverride);
    this.nestLogger.warn(JSON.stringify(entry));
    return entry;
  }

  error(
    event: string,
    details: Record<string, unknown> = {},
    correlationOverride?: {
      requestId?: string | null;
      traceId?: string | null;
    },
  ): StructuredLogEntry {
    const entry = this.buildEntry('ERROR', event, details, correlationOverride);
    this.nestLogger.error(JSON.stringify(entry));
    return entry;
  }
}
