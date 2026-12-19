import type { SuggestedProduct } from '../types/reminder.types';

/** Kiểm tra giá trị là object (không null) — dùng thay cho `any` khi đọc JSON từ service khác */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Lỗi bất kỳ → chuỗi mô tả */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Đọc HTTP status từ lỗi của ResilientHttpService (HttpException) hoặc object lỗi thô */
export function extractHttpStatus(error: unknown): number | undefined {
  if (!isRecord(error)) return undefined;
  if (typeof error.getStatus === 'function') {
    const status: unknown = (error.getStatus as () => unknown)();
    if (typeof status === 'number') return status;
  }
  if (typeof error.status === 'number') return error.status;
  if (typeof error.statusCode === 'number') return error.statusCode;
  return undefined;
}

/**
 * Các service trong hệ thống trả về envelope `{ success, statusCode, message, data }`
 * (TransformResponseInterceptor) — hàm này bóc lớp `data` nếu có.
 */
export function unwrapEnvelope(payload: unknown): unknown {
  if (isRecord(payload) && isRecord(payload.data)) {
    return payload.data;
  }
  return payload;
}

/** Lấy danh sách `items` từ payload (có hoặc không có envelope) */
export function extractItems(payload: unknown): unknown[] {
  const body = unwrapEnvelope(payload);
  if (isRecord(body) && Array.isArray(body.items)) return body.items;
  if (isRecord(payload) && Array.isArray(payload.items)) return payload.items;
  return [];
}

/** Thu gọn sản phẩm từ catalog-service về dạng gợi ý; bỏ qua phần tử sai kiểu */
export function toSuggestedProduct(item: unknown): SuggestedProduct | null {
  if (!isRecord(item)) return null;
  const { id, name, price } = item;
  if (
    typeof id !== 'number' ||
    typeof name !== 'string' ||
    typeof price !== 'number'
  ) {
    return null;
  }
  return { id, name, price };
}

/** Sản phẩm có tag hoặc ý nghĩa khớp với dịp lễ hay không */
export function matchesHolidayTags(item: unknown, tags: string[]): boolean {
  if (!isRecord(item)) return false;
  const { tagSlugs, meaningSlugs } = item;
  const slugs: unknown[] = [
    ...(Array.isArray(tagSlugs) ? (tagSlugs as unknown[]) : []),
    ...(Array.isArray(meaningSlugs) ? (meaningSlugs as unknown[]) : []),
  ];
  return slugs.some((s) => typeof s === 'string' && tags.includes(s));
}

/** Điểm xếp hạng sản phẩm: rating × 100 + lượt click */
export function productScore(item: unknown): number {
  if (!isRecord(item)) return 0;
  const { rating, clickCount } = item;
  return (
    (typeof rating === 'number' ? rating * 100 : 0) +
    (typeof clickCount === 'number' ? clickCount : 0)
  );
}

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Chống chèn HTML vào email khi nội dung do Admin nhập */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ENTITIES[ch] ?? ch);
}
