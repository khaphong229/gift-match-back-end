import { AsyncLocalStorage } from 'node:async_hooks';
import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';

export interface AuditRequestContextStore {
  requestId: string | null;
  traceId?: string | null;
}

const auditRequestStorage = new AsyncLocalStorage<AuditRequestContextStore>();

const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9._:/-]+$/;

export function sanitizeAuditRequestId(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const clipped = trimmed.slice(0, 64);
  if (!SAFE_REQUEST_ID_PATTERN.test(clipped)) {
    return clipped.replace(/[^A-Za-z0-9._:/-]+/g, '_').slice(0, 64) || null;
  }
  return clipped;
}

function extractFirstHeaderValue(
  headers: Record<string, unknown> | undefined,
  keys: readonly string[],
): string | null {
  if (!headers) {
    return null;
  }
  for (const key of keys) {
    const candidate = headers[key];
    if (Array.isArray(candidate) && candidate.length > 0) {
      const normalized = sanitizeAuditRequestId(candidate[0]);
      if (normalized) {
        return normalized;
      }
    } else {
      const normalized = sanitizeAuditRequestId(candidate);
      if (normalized) {
        return normalized;
      }
    }
  }
  return null;
}

export function extractRequestIdFromHeaders(
  headers: Record<string, unknown> | undefined,
): string | null {
  return extractFirstHeaderValue(headers, [
    'x-request-id',
    'x-correlation-id',
    'x-trace-id',
  ]);
}

export function extractTraceIdFromHeaders(
  headers: Record<string, unknown> | undefined,
): string | null {
  if (!headers) {
    return null;
  }
  const direct = extractFirstHeaderValue(headers, [
    'x-trace-id',
    'x-correlation-id',
  ]);
  if (direct) {
    return direct;
  }
  const rawTraceparent = Array.isArray(headers['traceparent'])
    ? headers['traceparent'][0]
    : headers['traceparent'];
  if (typeof rawTraceparent === 'string') {
    const parts = rawTraceparent.trim().split('-');
    if (parts.length >= 2 && /^[0-9a-f]{32}$/i.test(parts[1])) {
      return parts[1].toLowerCase();
    }
  }
  return extractFirstHeaderValue(headers, ['x-request-id']);
}

export function runWithAuditRequestContext<T>(
  store: AuditRequestContextStore,
  callback: () => T,
): T {
  return auditRequestStorage.run(store, callback);
}

export function getCurrentAuditRequestId(): string | null {
  return auditRequestStorage.getStore()?.requestId ?? null;
}

export function getCurrentAuditTraceId(): string | null {
  const store = auditRequestStorage.getStore();
  return store?.traceId ?? store?.requestId ?? null;
}

export function getCurrentCorrelationContext(): {
  requestId: string | null;
  traceId: string | null;
} {
  const store = auditRequestStorage.getStore();
  const requestId = store?.requestId ?? null;
  const traceId = store?.traceId ?? requestId;
  return { requestId, traceId };
}

@Injectable()
export class BillingAuditRequestContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const httpReq = context.switchToHttp().getRequest<{
      headers?: Record<string, unknown>;
    }>();
    const requestId = extractRequestIdFromHeaders(httpReq?.headers);
    const traceId = extractTraceIdFromHeaders(httpReq?.headers);
    return new Observable<unknown>((subscriber) =>
      runWithAuditRequestContext({ requestId, traceId }, () =>
        next.handle().subscribe(subscriber),
      ),
    );
  }
}
