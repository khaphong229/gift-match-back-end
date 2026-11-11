import { isIP } from 'node:net';
import { BadRequestException } from '@nestjs/common';

/**
 * Kiểm soát returnUrl/cancelUrl (chống open redirect) và URL gọi ra ngoài (chống SSRF).
 * Fail closed: allowlist rỗng => từ chối mọi URL.
 */

export const MAX_URL_LENGTH = 2048;

export interface ReturnUrlPolicy {
  allowedHosts: readonly string[];
  /** Chỉ ngoài production: cho phép http://localhost|127.0.0.1 (nếu có trong allowlist). */
  allowHttpLocalhost: boolean;
}

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  const [a, b] = parts;
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

/** true nếu hostname là IP literal nội bộ/loopback/link-local hoặc tên local. */
export function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  ) {
    return true;
  }
  const version = isIP(host);
  if (version === 4) {
    return isPrivateIPv4(host);
  }
  if (version === 6) {
    return (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80') ||
      host.startsWith('::ffff:')
    );
  }
  return false;
}

function invalid(message: string): BadRequestException {
  return new BadRequestException({ errorCode: 'INVALID_RETURN_URL', message });
}

/**
 * Validate returnUrl: https, không credential, host khớp CHÍNH XÁC allowlist (kèm port nếu có),
 * không IP literal (trừ localhost dev). Trả về URL đã chuẩn hoá.
 */
export function validateReturnUrl(
  raw: string,
  policy: ReturnUrlPolicy,
): string {
  if (
    typeof raw !== 'string' ||
    raw.length === 0 ||
    raw.length > MAX_URL_LENGTH
  ) {
    throw invalid('returnUrl rỗng hoặc quá dài.');
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw invalid('returnUrl không phải URL tuyệt đối hợp lệ.');
  }
  if (url.username || url.password) {
    throw invalid('returnUrl không được chứa thông tin đăng nhập.');
  }
  const hostKey = url.port ? `${url.hostname}:${url.port}` : url.hostname;
  const isLocal = LOCAL_HOSTNAMES.has(url.hostname);

  if (url.protocol === 'http:') {
    if (!(policy.allowHttpLocalhost && isLocal)) {
      throw invalid('returnUrl bắt buộc dùng https.');
    }
  } else if (url.protocol !== 'https:') {
    throw invalid('returnUrl chỉ chấp nhận https.');
  }
  if (!isLocal && isIP(url.hostname.replace(/^\[|\]$/g, '')) !== 0) {
    throw invalid('returnUrl không được dùng địa chỉ IP.');
  }
  if (isLocal && !policy.allowHttpLocalhost) {
    throw invalid('returnUrl không được trỏ về localhost.');
  }
  if (!policy.allowedHosts.includes(hostKey.toLowerCase())) {
    throw invalid('Host của returnUrl không nằm trong danh sách cho phép.');
  }
  return url.toString();
}

/**
 * Kiểm tra URL server-side sắp gọi ra ngoài (provider): https + host allowlist + không IP nội bộ.
 */
export function assertSafeOutboundUrl(
  raw: string,
  allowedHosts: readonly string[],
): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('OUTBOUND_URL_INVALID');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('OUTBOUND_URL_NOT_HTTPS');
  }
  if (
    isPrivateOrLocalHost(url.hostname) ||
    isIP(url.hostname.replace(/^\[|\]$/g, '')) !== 0
  ) {
    throw new Error('OUTBOUND_URL_PRIVATE_HOST');
  }
  if (!allowedHosts.includes(url.hostname.toLowerCase())) {
    throw new Error('OUTBOUND_URL_HOST_NOT_ALLOWED');
  }
  return url;
}
