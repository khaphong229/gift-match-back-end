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

export interface ZonedCalendarCycleResult {
  /** Thời điểm kết thúc chu kỳ / kỳ thu cước tiếp theo (UTC Date). */
  nextDate: Date;
  /** Ngày neo trong tháng (`1..31`) theo múi giờ nghiệp vụ để không bị trôi ngày sau tháng 2/tháng thiếu. */
  anchorDayOfMonth: number;
  /** Số ngày thực tế của chu kỳ vừa tính (30, 31, 28, 29...). */
  effectiveDays: number;
  /** Số tháng lịch đã cộng (`1`, `3`, `6`, `12`) hoặc `null` nếu gói dùng số ngày lẻ tùy chỉnh. */
  calendarMonths: number | null;
}

function getDaysInCalendarMonth(year: number, monthOneBased: number): number {
  return new Date(Date.UTC(year, monthOneBased, 0)).getUTCDate();
}

/**
 * Lấy ngày trong tháng (`1..31`) của một thời điểm theo múi giờ nghiệp vụ (`Asia/Ho_Chi_Minh`).
 */
export function getZonedDayOfMonth(
  date: Date,
  timeZone: string = BILLING_CALENDAR_TIME_ZONE,
): number {
  assertValidDate(date);
  return getZonedParts(date, timeZone).day;
}

/**
 * Cộng số tháng lịch thực tế theo múi giờ nghiệp vụ (`Asia/Ho_Chi_Minh`):
 * - Tháng 30 ngày (4, 6, 9, 11) -> cách đúng 30 ngày.
 * - Tháng 31 ngày (1, 3, 5, 7, 8, 10, 12) -> cách đúng 31 ngày.
 * - Tháng 2 -> tự động 28 ngày (năm thường) hoặc 29 ngày (năm nhuận).
 * - Bảo toàn `anchorDayOfMonth` (ví dụ đăng ký 31/01 -> kỳ T2 thu 28/02 -> kỳ T3 khôi phục 31/03).
 */
export function addZonedCalendarMonths(
  anchor: Date,
  months: number,
  options?: {
    anchorDayOfMonth?: number | null;
    timeZone?: string;
  },
): ZonedCalendarCycleResult {
  assertValidDate(anchor);
  if (!Number.isSafeInteger(months) || months <= 0) {
    throw new RangeError('Số tháng cộng thêm phải là số nguyên dương');
  }
  const timeZone = options?.timeZone ?? BILLING_CALENDAR_TIME_ZONE;
  const parts = getZonedParts(anchor, timeZone);
  const ms = ((anchor.getTime() % 1000) + 1000) % 1000;

  const rawAnchorDay = options?.anchorDayOfMonth;
  const anchorDayOfMonth =
    typeof rawAnchorDay === 'number' &&
    Number.isInteger(rawAnchorDay) &&
    rawAnchorDay >= 1 &&
    rawAnchorDay <= 31
      ? rawAnchorDay
      : parts.day;

  const totalMonths = parts.year * 12 + (parts.month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthZeroBased = ((totalMonths % 12) + 12) % 12;
  const targetMonth = targetMonthZeroBased + 1;
  const maxDayInTargetMonth = getDaysInCalendarMonth(targetYear, targetMonth);
  const targetDay = Math.min(anchorDayOfMonth, maxDayInTargetMonth);

  const guess = Date.UTC(
    targetYear,
    targetMonth - 1,
    targetDay,
    parts.hour,
    parts.minute,
    parts.second,
    ms,
  );
  const firstOffset = getTimeZoneOffsetMs(new Date(guess), timeZone);
  let resultMs = guess - firstOffset;
  const secondOffset = getTimeZoneOffsetMs(new Date(resultMs), timeZone);
  if (secondOffset !== firstOffset) {
    resultMs = guess - secondOffset;
  }

  const nextDate = new Date(resultMs);
  const effectiveDays = Math.max(
    1,
    Math.round((nextDate.getTime() - anchor.getTime()) / MS_PER_DAY),
  );

  return {
    nextDate,
    anchorDayOfMonth,
    effectiveDays,
    calendarMonths: months,
  };
}

function mapBillingCycleDaysToCalendarMonths(
  billingCycleDays: number,
): number | null {
  switch (billingCycleDays) {
    case 30:
      return 1;
    case 90:
      return 3;
    case 180:
      return 6;
    case 360:
    case 365:
      return 12;
    default:
      return null;
  }
}

/**
 * Tính thời điểm hết hạn / kỳ thu cước tiếp theo cho gói thuê bao:
 * - Gói tháng chuẩn (`30`), quý (`90`), nửa năm (`180`), năm (`360`/`365`) -> cộng theo Tháng Lịch thực tế
 *   (30 ngày cho tháng 30 ngày, 31 ngày cho tháng 31 ngày, 28/29 ngày cho tháng 2).
 * - Các gói có số ngày đặc thù khác (ví dụ gói thử nghiệm 7 ngày) -> cộng chính xác số ngày đó.
 */
export function computeNextSubscriptionCycleEnd(
  anchor: Date,
  billingCycleDays: number,
  options?: {
    anchorDayOfMonth?: number | null;
    timeZone?: string;
  },
): ZonedCalendarCycleResult {
  assertValidDate(anchor);
  const normalizedCycleDays =
    Number.isFinite(billingCycleDays) && billingCycleDays > 0
      ? Math.trunc(billingCycleDays)
      : 30;
  const calendarMonths =
    mapBillingCycleDaysToCalendarMonths(normalizedCycleDays);
  if (calendarMonths !== null) {
    return addZonedCalendarMonths(anchor, calendarMonths, options);
  }

  const timeZone = options?.timeZone ?? BILLING_CALENDAR_TIME_ZONE;
  const nextDate = new Date(
    anchor.getTime() + normalizedCycleDays * MS_PER_DAY,
  );
  const anchorDayOfMonth =
    typeof options?.anchorDayOfMonth === 'number' &&
    Number.isInteger(options.anchorDayOfMonth) &&
    options.anchorDayOfMonth >= 1 &&
    options.anchorDayOfMonth <= 31
      ? options.anchorDayOfMonth
      : getZonedDayOfMonth(anchor, timeZone);

  return {
    nextDate,
    anchorDayOfMonth,
    effectiveDays: normalizedCycleDays,
    calendarMonths: null,
  };
}
