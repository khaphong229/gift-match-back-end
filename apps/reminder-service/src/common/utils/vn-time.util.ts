/**
 * Tiện ích ngày giờ theo múi giờ Việt Nam (UTC+7), không phụ thuộc TZ của server/container.
 * Mọi giờ hẹn nhắc (08:00, 21:00...) đều hiểu là giờ Việt Nam.
 */

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface VnDateParts {
  year: number;
  month: number;
  day: number;
  hours: number;
  minutes: number;
}

/** Các thành phần ngày giờ theo giờ Việt Nam */
export function getVnParts(date: Date = new Date()): VnDateParts {
  const d = new Date(date.getTime() + VN_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hours: d.getUTCHours(),
    minutes: d.getUTCMinutes(),
  };
}

export function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Ngày hôm nay theo giờ Việt Nam dạng YYYY-MM-DD */
export function getVnDateStr(date: Date = new Date()): string {
  const p = getVnParts(date);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** Thời điểm tuyệt đối từ ngày YYYY-MM-DD + giờ HH:mm (giờ Việt Nam), lùi `daysBefore` ngày */
export function vnDateTime(
  dateStr: string,
  time: string,
  daysBefore = 0,
): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(
    Date.UTC(y, (m ?? 1) - 1, (d ?? 1) - daysBefore, hh ?? 8, mm ?? 0) -
      VN_OFFSET_MS,
  );
}

/** "HH:mm - DD/MM/YYYY" theo giờ Việt Nam */
export function formatVnDateTime(date: Date): string {
  const p = getVnParts(date);
  return `${pad2(p.hours)}:${pad2(p.minutes)} - ${pad2(p.day)}/${pad2(p.month)}/${p.year}`;
}

/** Cộng/trừ ngày cho chuỗi YYYY-MM-DD */
export function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Số ngày còn lại từ hôm nay (giờ VN) đến ngày YYYY-MM-DD; âm nếu đã qua */
export function computeDaysRemaining(dateSolarStr: string): number {
  const today = getVnParts();
  const [y, m, d] = dateSolarStr.split('-').map(Number);
  return Math.round(
    (Date.UTC(y, m - 1, d) - Date.UTC(today.year, today.month - 1, today.day)) /
      DAY_MS,
  );
}
