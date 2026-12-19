import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export const REQUEST_ID_HEADER = 'x-request-id';

export interface RequestContext {
  requestId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Chạy `fn` trong ngữ cảnh của 1 request — mọi log/lời gọi HTTP bên trong tự mang requestId */
export function runWithRequestContext<T>(
  context: RequestContext,
  fn: () => T,
): T {
  return storage.run(context, fn);
}

/** requestId của request đang xử lý (undefined khi chạy ngoài request, ví dụ cron) */
export function getRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}

/** Lấy requestId từ header nếu hợp lệ, không thì tạo mới */
export function resolveRequestId(headerValue: unknown): string {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof raw === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(raw)) {
    return raw;
  }
  return randomUUID();
}
