/**
 * Tiện ích tính toán & quy đổi Âm - Dương Lịch chuẩn Việt Nam (Múi giờ UTC+7).
 * Áp dụng thuật toán thiên văn học của TS. Hồ Ngọc Đức.
 * Phục vụ nghiệp vụ kiểm tra ngày âm lịch hợp lệ (tháng thiếu 29 ngày / tháng đủ 30 ngày)
 * và tự động tính ngày diễn ra tiếp theo (nextOccurrenceSolar) cho sự kiện lặp lại hàng năm.
 */

export interface LunarDate {
  day: number;
  month: number;
  year: number;
  isLeap: boolean;
}

export interface SolarDate {
  day: number;
  month: number;
  year: number;
}

const TIMEZONE = 7.0; // GMT+7 Việt Nam

/**
 * Chuyển ngày Dương lịch sang số ngày Julius (Julian Day Number)
 */
export function jdn(day: number, month: number, year: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  let jd =
    day +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045;
  if (jd < 2299161) {
    jd =
      day + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4) - 32083;
  }
  return jd;
}

/**
 * Chuyển số ngày Julius ngược về ngày Dương lịch
 */
export function jdToDate(jd: number): SolarDate {
  const a = jd + 32044;
  const b = Math.floor((4 * a + 3) / 146097);
  const c = a - Math.floor((146097 * b) / 4);
  const d = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor((1461 * d) / 4);
  const m = Math.floor((5 * e + 2) / 153);
  const day = e - Math.floor((153 * m + 2) / 5) + 1;
  const month = m + 3 - 12 * Math.floor(m / 10);
  const year = 100 * b + d - 4800 + Math.floor(m / 10);
  return { day, month, year };
}

/**
 * Tính thời điểm điểm Sóc (New Moon) theo số ngày Julius
 */
function getNewMoonDay(k: number, timeZone: number): number {
  const T = k / 1236.85;
  const T2 = T * T;
  const T3 = T2 * T;
  const dr = Math.PI / 180;
  let Jd1 = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 - 0.000000155 * T3;
  Jd1 += 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T2) * dr);
  const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
  const Mpr = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
  const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
  let C1 =
    (0.1734 - 0.000393 * T) * Math.sin(M * dr) + 0.0021 * Math.sin(2 * dr * M);
  C1 -= 0.4068 * Math.sin(Mpr * dr) + 0.0161 * Math.sin(2 * dr * Mpr);
  C1 -= 0.0004 * Math.sin(3 * dr * Mpr);
  C1 += 0.0104 * Math.sin(2 * dr * F) - 0.0051 * Math.sin((M + Mpr) * dr);
  C1 -= 0.0074 * Math.sin((M - Mpr) * dr) + 0.0004 * Math.sin((2 * F + M) * dr);
  C1 -=
    0.0004 * Math.sin((2 * F - M) * dr) - 0.0006 * Math.sin((2 * F + Mpr) * dr);
  C1 +=
    0.001 * Math.sin((2 * F - Mpr) * dr) +
    0.0005 * Math.sin((2 * Mpr + M) * dr);
  const deltat =
    T < -4
      ? 102.0 + 102.0 * T + 25.3 * T2
      : -0.000075 + 0.0000297 * T + 0.000024 * T2 - 0.0000002 * T3;
  const Jd = Jd1 + C1 - deltat;
  return Math.floor(Jd + 0.5 + timeZone / 24);
}

/**
 * Tính kinh độ Mặt Trời (Sun Longitude) tại một ngày Julius
 */
function getSunLongitude(jdnDay: number, timeZone: number): number {
  const T = (jdnDay - 0.5 - timeZone / 24 - 2451545.0) / 36525;
  const T2 = T * T;
  const dr = Math.PI / 180;
  const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
  const M = 357.5291 + 35999.0503 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
  const C =
    (1.9146 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M) +
    (0.019993 - 0.000101 * T) * Math.sin(dr * 2 * M) +
    0.00029 * Math.sin(dr * 3 * M);
  let theta = L0 + C;
  theta = theta * dr;
  theta = theta - Math.PI * 2 * Math.floor(theta / (Math.PI * 2));
  return Math.floor((theta / Math.PI) * 6);
}

/**
 * Tìm ngày mùng 1 của tháng 11 Âm lịch trong năm Mặt Trời
 */
function getLunarMonth11(year: number, timeZone: number): number {
  const off = jdn(31, 12, year) - 2415021;
  const k = Math.floor(off / 29.530588853);
  let nm = getNewMoonDay(k, timeZone);
  const sunLong = getSunLongitude(nm, timeZone);
  if (sunLong >= 9) {
    nm = getNewMoonDay(k - 1, timeZone);
  }
  return nm;
}

/**
 * Quy đổi ngày Dương lịch sang Âm lịch
 */
export function convertSolarToLunar(
  solarDay: number,
  solarMonth: number,
  solarYear: number,
): LunarDate {
  const dayNumber = jdn(solarDay, solarMonth, solarYear);
  const k = Math.floor((dayNumber - 2415021.0769986) / 29.530588853);
  let monthStart = getNewMoonDay(k + 1, TIMEZONE);
  if (monthStart > dayNumber) {
    monthStart = getNewMoonDay(k, TIMEZONE);
  }
  let a11 = getLunarMonth11(solarYear, TIMEZONE);
  let b11 = a11;
  let lunarYear = solarYear;
  if (a11 >= monthStart) {
    lunarYear = solarYear - 1;
    a11 = getLunarMonth11(solarYear - 1, TIMEZONE);
  } else {
    b11 = getLunarMonth11(solarYear + 1, TIMEZONE);
  }
  const lunarDay = dayNumber - monthStart + 1;
  const diff = Math.floor((monthStart - a11) / 29);
  let lunarLeap = false;
  let lunarMonth = diff + 11;
  if (b11 - a11 > 365) {
    let leapMonthDiff = 0;
    let last = 0;
    for (let i = 1; i <= diff; i++) {
      const arc = getSunLongitude(
        getNewMoonDay(k - diff + i, TIMEZONE),
        TIMEZONE,
      );
      if (arc === last) {
        leapMonthDiff = i;
        break;
      }
      last = arc;
    }
    if (leapMonthDiff > 0) {
      if (diff >= leapMonthDiff) {
        lunarMonth = diff + 10;
        if (diff === leapMonthDiff) {
          lunarLeap = true;
        }
      }
    }
  }
  if (lunarMonth > 12) {
    lunarMonth -= 12;
  }
  if (lunarMonth >= 11 && diff < 4) {
    lunarYear -= 1;
  }
  return {
    day: lunarDay,
    month: lunarMonth,
    year: lunarYear,
    isLeap: lunarLeap,
  };
}

/**
 * Quy đổi ngày Âm lịch sang Dương lịch
 */
export function convertLunarToSolar(
  lunarDay: number,
  lunarMonth: number,
  lunarYear: number,
  isLeap: boolean = false,
): SolarDate {
  let a11: number;
  let b11: number;
  if (lunarMonth < 11) {
    a11 = getLunarMonth11(lunarYear - 1, TIMEZONE);
    b11 = getLunarMonth11(lunarYear, TIMEZONE);
  } else {
    a11 = getLunarMonth11(lunarYear, TIMEZONE);
    b11 = getLunarMonth11(lunarYear + 1, TIMEZONE);
  }
  const k = Math.floor(0.5 + (a11 - 2415021.0769986) / 29.530588853);
  let off = lunarMonth - 11;
  if (off < 0) {
    off += 12;
  }
  if (b11 - a11 > 365) {
    let leapMonth = 0;
    let last = 0;
    for (let i = 1; i <= 13; i++) {
      const arc = getSunLongitude(getNewMoonDay(k + i, TIMEZONE), TIMEZONE);
      if (arc === last) {
        leapMonth = i - 1;
        break;
      }
      last = arc;
    }
    let leapMonthIndex = leapMonth - 2;
    if (leapMonthIndex < 0) {
      leapMonthIndex += 12;
    }
    if (isLeap && lunarMonth === leapMonthIndex) {
      off = leapMonth;
    } else if (off >= leapMonth) {
      off += 1;
    }
  }
  const monthStart = getNewMoonDay(k + off, TIMEZONE);
  return jdToDate(monthStart + lunarDay - 1);
}

/**
 * Lấy số ngày thực tế trong tháng Âm lịch cụ thể (29 ngày = tháng thiếu, 30 ngày = tháng đủ)
 */
export function getLunarMonthDays(
  lunarMonth: number,
  lunarYear: number,
  isLeap: boolean = false,
): number {
  const day1 = convertLunarToSolar(1, lunarMonth, lunarYear, isLeap);
  const jd1 = jdn(day1.day, day1.month, day1.year);
  // Thử tính ngày 1 của tháng kế tiếp
  let nextMonth = lunarMonth + 1;
  let nextYear = lunarYear;
  if (nextMonth > 12) {
    nextMonth = 1;
    nextYear += 1;
  }
  const nextMonthDay1 = convertLunarToSolar(1, nextMonth, nextYear, false);
  const jdNext = jdn(
    nextMonthDay1.day,
    nextMonthDay1.month,
    nextMonthDay1.year,
  );
  const days = jdNext - jd1;
  return days === 29 || days === 30 ? days : 29;
}

/**
 * Kiểm tra tính hợp lệ của ngày Dương lịch
 */
export function isValidSolarDate(
  day: number,
  month: number,
  year: number = 2026,
): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  if (month === 2) {
    const isLeapYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return day <= (isLeapYear ? 29 : 28);
  }
  if ([4, 6, 9, 11].includes(month)) {
    return day <= 30;
  }
  return true;
}

/**
 * Kiểm tra tính hợp lệ của ngày Âm lịch (Rule 4xx)
 * Nếu ngày > 30 hoặc tháng thiếu chỉ có 29 ngày mà nhập 30 => không hợp lệ!
 */
export function validateLunarDate(
  day: number,
  month: number,
  year: number = 2026,
  isLeap: boolean = false,
): { isValid: boolean; maxDays: number; message?: string } {
  if (month < 1 || month > 12) {
    return {
      isValid: false,
      maxDays: 30,
      message: `Tháng ${month} Âm lịch không hợp lệ (phải từ 1 đến 12).`,
    };
  }
  if (day < 1 || day > 30) {
    return {
      isValid: false,
      maxDays: 30,
      message: `Ngày ${day} Âm lịch không hợp lệ. Tháng Âm lịch chỉ có từ 1 đến 30 ngày.`,
    };
  }

  const maxDays = getLunarMonthDays(month, year, isLeap);
  if (day > maxDays) {
    return {
      isValid: false,
      maxDays,
      message: `Ngày ${day}/${month} (Âm lịch) không hợp lệ vì tháng ${month} Âm lịch năm ${year} là tháng thiếu chỉ có ${maxDays} ngày.`,
    };
  }

  return { isValid: true, maxDays };
}

/**
 * Tính ngày diễn ra tiếp theo theo Dương lịch (YYYY-MM-DD)
 * Hỗ trợ sự kiện lặp lại hàng năm (repeatYearly).
 */
export function calculateNextOccurrenceSolar(
  calendarType: 'SOLAR' | 'LUNAR',
  day: number,
  month: number,
  year?: number,
  isLeapLunar: boolean = false,
  repeatYearly: boolean = true,
  referenceDate: Date = new Date(),
): string {
  const currentYear = referenceDate.getFullYear();
  const todayStr = referenceDate.toISOString().slice(0, 10);

  if (calendarType === 'SOLAR') {
    // Nếu không lặp hàng năm: giữ nguyên năm được chỉ định hoặc năm hiện tại
    if (!repeatYearly) {
      const targetYear = year ?? currentYear;
      return `${targetYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    // Sự kiện Dương lịch lặp hàng năm
    let targetYear = currentYear;
    // Xử lý 29/02: nếu năm hiện tại không nhuận thì lấy 28/02 theo quy tắc BR-M06-02
    const targetDay =
      month === 2 && day === 29
        ? isValidSolarDate(29, 2, targetYear)
          ? 29
          : 28
        : day;
    let candidate = `${targetYear}-${String(month).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;

    if (repeatYearly && candidate < todayStr) {
      targetYear += 1;
      const nextDay =
        month === 2 && day === 29
          ? isValidSolarDate(29, 2, targetYear)
            ? 29
            : 28
          : day;
      candidate = `${targetYear}-${String(month).padStart(2, '0')}-${String(nextDay).padStart(2, '0')}`;
    }
    return candidate;
  }

  // Sự kiện Âm lịch
  let targetLunarYear = currentYear;
  let solar = convertLunarToSolar(day, month, targetLunarYear, isLeapLunar);
  let candidate = `${solar.year}-${String(solar.month).padStart(2, '0')}-${String(solar.day).padStart(2, '0')}`;

  if (repeatYearly && candidate < todayStr) {
    targetLunarYear += 1;
    solar = convertLunarToSolar(day, month, targetLunarYear, isLeapLunar);
    candidate = `${solar.year}-${String(solar.month).padStart(2, '0')}-${String(solar.day).padStart(2, '0')}`;
  }

  return candidate;
}
