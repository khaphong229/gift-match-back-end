/**
 * Tiện ích ngày lịch cho Billing.
 * - Ngày nghiệp vụ (điểm danh, quay thưởng, xem sản phẩm) tính theo múi giờ Asia/Ho_Chi_Minh.
 * - Timestamp trả ra API luôn là ISO-8601 UTC (`toISOString()`).
 * Lưu ý: cột DATE được TypeORM hydrate thành chuỗi `YYYY-MM-DD`; luôn so sánh ngày dạng chuỗi
 * thay vì đối tượng Date để tránh lệch múi giờ của tiến trình Node.
 */
export const BILLING_CALENDAR_TIME_ZONE = 'Asia/Ho_Chi_Minh';

const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

interface ZonedDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function assertValidDate(date: Date): void {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new RangeError('Thời điểm không hợp lệ');
  }
}

function getZonedParts(date: Date, timeZone: string): ZonedDateTimeParts {
  const values: Record<string, number> = {};
  for (const part of getFormatter(timeZone).formatToParts(date)) {
    if (part.type !== 'literal') {
      values[part.type] = Number(part.value);
    }
  }
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour === 24 ? 0 : values.hour,
    minute: values.minute,
    second: values.second,
  };
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

function parseCalendarDate(value: string): {
  year: number;
  month: number;
  day: number;
} {
  const match = CALENDAR_DATE_PATTERN.exec(value);
  if (!match) {
    throw new RangeError('Ngày lịch phải có dạng YYYY-MM-DD');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new RangeError('Ngày lịch không tồn tại');
  }
  return { year, month, day };
}

export function isValidCalendarDate(value: string): boolean {
  try {
    parseCalendarDate(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Ngày lịch `YYYY-MM-DD` của một thời điểm theo múi giờ nghiệp vụ (mặc định Asia/Ho_Chi_Minh).
 */
export function toCalendarDate(
  date: Date = new Date(),
  timeZone: string = BILLING_CALENDAR_TIME_ZONE,
): string {
  assertValidDate(date);
  const parts = getZonedParts(date, timeZone);
  return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}`;
}

export function addCalendarDays(calendarDate: string, days: number): string {
  if (!Number.isSafeInteger(days)) {
    throw new RangeError('Số ngày cộng thêm phải là số nguyên');
  }
  const { year, month, day } = parseCalendarDate(calendarDate);
  const result = new Date(Date.UTC(year, month - 1, day + days));
  return `${pad(result.getUTCFullYear(), 4)}-${pad(result.getUTCMonth() + 1)}-${pad(result.getUTCDate())}`;
}

/**
 * Số ngày lịch từ `from` đến `to` (to - from).
 */
export function diffCalendarDays(from: string, to: string): number {
  const a = parseCalendarDate(from);
  const b = parseCalendarDate(to);
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) -
      Date.UTC(a.year, a.month - 1, a.day)) /
      MS_PER_DAY,
  );
}

/**
 * Độ lệch (ms) của múi giờ so với UTC tại một thời điểm.
 */
export function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  assertValidDate(date);
  const truncated = new Date(Math.floor(date.getTime() / 1000) * 1000);
  const p = getZonedParts(truncated, timeZone);
  const asUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
  );
  return asUtc - truncated.getTime();
}

/**
 * Thời điểm UTC bắt đầu ngày lịch (00:00) theo múi giờ nghiệp vụ.
 * Ví dụ: 2026-11-08 (Asia/Ho_Chi_Minh) -> 2026-11-07T17:00:00.000Z.
 */
export function startOfCalendarDayUtc(
  calendarDate: string,
  timeZone: string = BILLING_CALENDAR_TIME_ZONE,
): Date {
  const { year, month, day } = parseCalendarDate(calendarDate);
  const guess = Date.UTC(year, month - 1, day);
  const firstOffset = getTimeZoneOffsetMs(new Date(guess), timeZone);
  let result = guess - firstOffset;
  const secondOffset = getTimeZoneOffsetMs(new Date(result), timeZone);
  if (secondOffset !== firstOffset) {
    result = guess - secondOffset;
  }
  return new Date(result);
}

/**
 * Chuẩn hoá timestamp trả ra API: ISO-8601 UTC.
 */
export function toUtcIsoString(date: Date): string {
  assertValidDate(date);
  return date.toISOString();
}
