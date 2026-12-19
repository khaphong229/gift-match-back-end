/** Header xác thực service-to-service (api-gateway chặn các route /internal/* từ bên ngoài) */
export function internalServiceHeaders(
  token: string | undefined,
): Record<string, string> {
  return {
    'x-internal-service-name': 'reminder-service',
    ...(token ? { 'x-internal-service-token': token } : {}),
  };
}
