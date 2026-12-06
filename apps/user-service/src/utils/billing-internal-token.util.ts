/**
 * Đọc token xác thực nội bộ để `user-service` gọi sang `billing-service`.
 * Ưu tiên `BILLING_INTERNAL_SERVICE_TOKEN` (số ít); nếu chưa khai báo thì tự động trích xuất
 * từ `BILLING_INTERNAL_SERVICE_TOKENS` (hỗ trợ cả định dạng `user-service:<token>` và token đơn local/dev)
 * để tránh lệch token giữa hai service.
 */
export function resolveBillingInternalServiceToken(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const direct = env.BILLING_INTERNAL_SERVICE_TOKEN?.trim();
  if (direct) {
    return direct;
  }

  const rawList = env.BILLING_INTERNAL_SERVICE_TOKENS?.trim();
  if (!rawList) {
    return undefined;
  }

  const entries = rawList
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (entries.length === 0) {
    return undefined;
  }

  if (entries.length === 1 && !entries[0].includes(':')) {
    return entries[0];
  }

  for (const entry of entries) {
    const separator = entry.indexOf(':');
    if (separator > 0 && entry.slice(0, separator).trim() === 'user-service') {
      const token = entry.slice(separator + 1).trim();
      if (token) {
        return token;
      }
    }
  }

  return undefined;
}
