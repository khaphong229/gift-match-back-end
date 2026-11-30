import { randomBytes } from 'node:crypto';

/**
 * Bảng chữ cái chữ hoa + số không gây nhầm lẫn thị giác (loại bỏ `0/O`, `1/I`),
 * đúng 32 ký tự để ánh xạ `byte & 31` không lệch phân phối (zero modulo bias).
 */
const RECONCILIATION_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export const DEFAULT_TRANSFER_CONTENT_PREFIX = 'GIFTMATCH';
export const MAX_VIETQR_TRANSFER_CONTENT_LENGTH = 45;

/**
 * Chuẩn hóa chuỗi tiếng Việt sang chữ in hoa ASCII chỉ gồm `A-Z`, `0-9` và khoảng trắng đơn,
 * an toàn tuyệt đối cho nội dung chuyển khoản NAPAS 247 / VietQR / payOS.
 */
export function normalizeAsciiTransferToken(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function generateRandomAlphanumericToken(length: number): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += RECONCILIATION_ALPHABET[bytes[i] & 31];
  }
  return out;
}

/**
 * Sinh mã đơn đối soát Subscription gồm chữ hoa + số (`GM` + 8 ký tự, ví dụ `GM8K4P9X2A`).
 * Không chứa dấu `-` hay `_` để không bị ứng dụng ngân hàng xóa/biến đổi khi chuyển khoản QR.
 */
export function generateSubscriptionOrderCode(): string {
  return `GM${generateRandomAlphanumericToken(8)}`;
}

/**
 * Sinh mã đối soát chi hộ rút tiền Gift Coin (`WD` + 8 ký tự, ví dụ `WD9F4K2M8P`).
 */
export function generatePayoutReferenceCode(): string {
  return `WD${generateRandomAlphanumericToken(8)}`;
}

/**
 * Tạo nội dung giao dịch cố định kèm tên gói và mã chữ-số đối soát:
 * Ví dụ: `GIFTMATCH PRO GM8K4P9X2A` hoặc `GIFTMATCH PLUS GM3T7M5Q9C`.
 * Đảm bảo mã `orderCode` ở cuối KHÔNG BAO GIỜ bị cắt cụt.
 */
export function buildSubscriptionTransferContent(params: {
  prefix?: string | null;
  planCode?: string | null;
  planName?: string | null;
  orderCode: string;
  maxLength?: number;
}): string {
  const maxLength = Math.max(
    16,
    Math.min(
      params.maxLength ?? MAX_VIETQR_TRANSFER_CONTENT_LENGTH,
      MAX_VIETQR_TRANSFER_CONTENT_LENGTH,
    ),
  );
  const cleanPrefix =
    normalizeAsciiTransferToken(
      params.prefix ?? DEFAULT_TRANSFER_CONTENT_PREFIX,
    ).replace(/\s+/g, '') || DEFAULT_TRANSFER_CONTENT_PREFIX;

  const rawPlanLabel = normalizeAsciiTransferToken(
    params.planCode?.trim() || params.planName?.trim() || 'GOI',
  )
    .replace(/^GOI\s+/, '')
    .trim();
  const cleanPlan = (rawPlanLabel || 'GOI').slice(0, 12).trim();

  const cleanOrderCode = params.orderCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');

  const candidate = `${cleanPrefix} ${cleanPlan} ${cleanOrderCode}`
    .replace(/\s+/g, ' ')
    .trim();
  if (candidate.length <= maxLength) {
    return candidate;
  }

  const fallbackWithPrefix = `${cleanPrefix} ${cleanOrderCode}`.trim();
  if (fallbackWithPrefix.length <= maxLength) {
    return fallbackWithPrefix;
  }

  return cleanOrderCode.slice(0, maxLength);
}

/**
 * Tạo nội dung chuyển khoản chi hộ tự động rút tiền Gift Coin:
 * Ví dụ: `GIFTMATCH RUTCOIN WD9F4K2M8P`.
 */
export function buildPayoutTransferContent(params: {
  prefix?: string | null;
  referenceCode: string;
  maxLength?: number;
}): string {
  const maxLength = Math.max(
    16,
    Math.min(
      params.maxLength ?? MAX_VIETQR_TRANSFER_CONTENT_LENGTH,
      MAX_VIETQR_TRANSFER_CONTENT_LENGTH,
    ),
  );
  const cleanPrefix =
    normalizeAsciiTransferToken(
      params.prefix ?? DEFAULT_TRANSFER_CONTENT_PREFIX,
    ).replace(/\s+/g, '') || DEFAULT_TRANSFER_CONTENT_PREFIX;
  const cleanRef = params.referenceCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');

  const candidate = `${cleanPrefix} RUTCOIN ${cleanRef}`;
  if (candidate.length <= maxLength) {
    return candidate;
  }
  return `${cleanPrefix} ${cleanRef}`.slice(0, maxLength).trim();
}

/**
 * Tách mã đối soát đơn hàng (`orderCode`) từ nội dung chuyển khoản ngân hàng (webhook VietQR / payOS).
 * Hỗ trợ cả trường hợp:
 * - Ngân hàng giữ nguyên khoảng trắng: `"NGUYEN VAN A CK GIFTMATCH PRO GM8K4P9X2A"`
 * - Ngân hàng xóa toàn bộ khoảng trắng: `"MBVCB.998811.GIFTMATCHPROGM8K4P9X2A.CT TU ..."`
 * - Mã đơn định dạng cũ trong lịch sử/test: `"GM101123456"` hoặc `"GM-2026-0001"`
 */
export function extractSubscriptionOrderCodeFromContent(
  rawContent: unknown,
): string | null {
  if (typeof rawContent !== 'string') {
    return null;
  }
  const trimmed = rawContent.trim();
  if (!trimmed) {
    return null;
  }

  // 1. Ưu tiên khớp theo ranh giới từ (giữ nguyên mã chuẩn `GM8K4P9X2A` hoặc mã cũ `GM-...`)
  const wordBoundaryMatch = /\b(GM(?:[-_]?[A-Z0-9]){4,30})\b/i.exec(trimmed);
  if (wordBoundaryMatch) {
    return wordBoundaryMatch[1].toUpperCase();
  }

  // 2. Dự phòng khi ngân hàng gộp dính không khoảng trắng (ví dụ `GIFTMATCHPROGM8K4P9X2A`):
  // Mã mới luôn có định dạng `GM` + đúng 8 ký tự thuộc bảng chữ-số không chứa nguyên âm dễ nhầm
  const compactUpper = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const gluedNewCodeMatch = /(GM[2-9A-HJ-NP-Z]{8})(?![0-9A-Z])/i.exec(
    compactUpper,
  );
  if (gluedNewCodeMatch) {
    return gluedNewCodeMatch[1].toUpperCase();
  }

  const gluedAnyAtEndMatch = /(GM[2-9A-HJ-NP-Z]{8})/.exec(compactUpper);
  if (gluedAnyAtEndMatch) {
    return gluedAnyAtEndMatch[1].toUpperCase();
  }

  return null;
}

/**
 * Tách mã tham chiếu chi hộ (`WD...`) từ nội dung giao dịch hoặc callback chi hộ.
 */
export function extractPayoutReferenceFromContent(
  rawContent: unknown,
): string | null {
  if (typeof rawContent !== 'string') {
    return null;
  }
  const trimmed = rawContent.trim();
  if (!trimmed) {
    return null;
  }
  const boundaryMatch = /\b(WD(?:[-_]?[A-Z0-9]){4,36})\b/i.exec(trimmed);
  if (boundaryMatch) {
    return boundaryMatch[1].toUpperCase();
  }
  const compactUpper = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const gluedMatch = /(WD[2-9A-HJ-NP-Z]{8})/.exec(compactUpper);
  return gluedMatch ? gluedMatch[1].toUpperCase() : null;
}

/**
 * Tạo URL ảnh VietQR Quick Link (`https://img.vietqr.io/image/...-compact2.png`) để hiển thị QR chuyển khoản
 * kèm sẵn số tiền, nội dung đối soát và tên chủ tài khoản nhận.
 */
export function buildVietQrQuickLinkUrl(params: {
  bankCodeOrBin: string;
  accountNumber: string;
  amount: number;
  transferContent: string;
  accountName?: string | null;
}): string {
  const bankId = encodeURIComponent(params.bankCodeOrBin.trim());
  const accountNo = encodeURIComponent(params.accountNumber.trim());
  const query = new URLSearchParams();
  if (Number.isFinite(params.amount) && params.amount > 0) {
    query.set('amount', String(Math.round(params.amount)));
  }
  if (params.transferContent.trim()) {
    query.set('addInfo', params.transferContent.trim());
  }
  if (params.accountName && params.accountName.trim()) {
    query.set('accountName', params.accountName.trim());
  }
  const qs = query.toString();
  return `https://img.vietqr.io/image/${bankId}-${accountNo}-compact2.png${qs ? `?${qs}` : ''}`;
}
