import { BadRequestException } from '@nestjs/common';
import { addCalendarDays } from '../../common/utils/date.util';

export interface CheckinRewardScheduleItem {
  streakDay: number;
  coins: number;
}

/**
 * Cấu hình thưởng điểm danh có đánh phiên bản (Admin config versioned).
 * Khi chưa chốt chính sách mới từ tài liệu ngoài repo, giữ nguyên công thức legacy:
 * - Chuỗi 1..6 ngày: +10 Coin
 * - Chuỗi từ 7 ngày trở lên: +30 Coin
 * Tuyệt đối không nhận số Coin thưởng từ request của Frontend.
 */
export interface CheckinRewardPolicy {
  version: string;
  baseCoins: number;
  milestoneStreakDays: number;
  milestoneCoins: number;
  scheduleDays: number;
}

export const DEFAULT_CHECKIN_REWARD_POLICY: Readonly<CheckinRewardPolicy> =
  Object.freeze({
    version: 'legacy-v1',
    baseCoins: 10,
    milestoneStreakDays: 7,
    milestoneCoins: 30,
    scheduleDays: 7,
  });

export function computeCheckinReward(
  streakDay: number,
  policy: CheckinRewardPolicy = DEFAULT_CHECKIN_REWARD_POLICY,
): number {
  if (!Number.isSafeInteger(streakDay) || streakDay < 1) {
    throw new RangeError('streakDay phải là số nguyên dương >= 1');
  }
  return streakDay >= policy.milestoneStreakDays
    ? policy.milestoneCoins
    : policy.baseCoins;
}

export function buildCheckinRewardSchedule(
  policy: CheckinRewardPolicy = DEFAULT_CHECKIN_REWARD_POLICY,
): CheckinRewardScheduleItem[] {
  return Array.from({ length: policy.scheduleDays }, (_, idx) => {
    const streakDay = idx + 1;
    return {
      streakDay,
      coins: computeCheckinReward(streakDay, policy),
    };
  });
}

/**
 * Tính chuỗi Streak mới khi người dùng thực hiện điểm danh vào ngày `today` (`YYYY-MM-DD` theo Asia/Ho_Chi_Minh).
 * - Nếu `lastCheckinDate === yesterday`: duy trì chuỗi (`storedStreak + 1`).
 * - Nếu `lastCheckinDate !== null && lastCheckinDate < yesterday`: bỏ lỡ ít nhất 1 ngày => reset chuỗi về `1`.
 * - Nếu `lastCheckinDate === null`: ví mới (`storedStreak = 0 => 1`) hoặc ví seed legacy (`storedStreak + 1`).
 */
export function computeNextCheckinStreak(
  lastCheckinDate: string | null,
  storedStreak: number,
  today: string,
): { nextStreak: number; wasReset: boolean } {
  const safeStored = Math.max(0, Math.trunc(storedStreak));
  if (lastCheckinDate === null) {
    return { nextStreak: safeStored + 1, wasReset: false };
  }
  const yesterday = addCalendarDays(today, -1);
  if (lastCheckinDate === yesterday) {
    return { nextStreak: safeStored + 1, wasReset: false };
  }
  if (lastCheckinDate === today) {
    return { nextStreak: Math.max(1, safeStored), wasReset: false };
  }
  // Đã bỏ lỡ >= 1 ngày (lastCheckinDate < yesterday) -> reset chuỗi về 1
  return { nextStreak: 1, wasReset: safeStored > 0 };
}

/**
 * Tính trạng thái Streak hiển thị trên `GET /api/v1/wallet/checkin/status` tại ngày `today` (thuần đọc).
 * - Nếu đã điểm danh hôm nay (`lastCheckinDate === today` hoặc `todayCheckedIn === true`):
 *   `currentStreak = storedStreak`, `nextStreakDay = currentStreak + 1`, `streakBroken = false`.
 * - Nếu đã điểm danh hôm qua (`lastCheckinDate === yesterday`):
 *   chuỗi đang duy trì (`currentStreak = storedStreak`), lần điểm danh hôm nay sẽ đạt `storedStreak + 1`.
 * - Nếu `lastCheckinDate < yesterday`: đã bỏ lỡ ngày => `currentStreak = 0`, `nextStreakDay = 1`, `streakBroken = storedStreak > 0`.
 */
export function computeEffectiveCheckinStreak(
  lastCheckinDate: string | null,
  storedStreak: number,
  today: string,
  todayCheckedIn: boolean,
): {
  currentStreak: number;
  nextStreakDay: number;
  streakBroken: boolean;
} {
  const safeStored = Math.max(0, Math.trunc(storedStreak));
  if (todayCheckedIn || lastCheckinDate === today) {
    const active = Math.max(1, safeStored);
    return {
      currentStreak: active,
      nextStreakDay: active + 1,
      streakBroken: false,
    };
  }
  if (lastCheckinDate === null) {
    return {
      currentStreak: safeStored,
      nextStreakDay: safeStored + 1,
      streakBroken: false,
    };
  }
  const yesterday = addCalendarDays(today, -1);
  if (lastCheckinDate === yesterday) {
    return {
      currentStreak: safeStored,
      nextStreakDay: safeStored + 1,
      streakBroken: false,
    };
  }
  return {
    currentStreak: 0,
    nextStreakDay: 1,
    streakBroken: safeStored > 0,
  };
}

/**
 * Liệt kê danh sách tất cả ngày `YYYY-MM-DD` trong một tháng `YYYY-MM`.
 */
export function listMonthCalendarDates(month: string): {
  startDate: string;
  endDate: string;
  dates: string[];
} {
  const match = /^(19\d\d|20\d\d|2100)-(0[1-9]|1[0-2])$/.exec(month.trim());
  if (!match) {
    throw new BadRequestException({
      errorCode: 'INVALID_CHECKIN_MONTH',
      message: 'month phải theo định dạng YYYY-MM hợp lệ (ví dụ: 2026-11).',
    });
  }
  const year = Number(match[1]);
  const monthNum = Number(match[2]);
  const daysInMonth = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  const pad = (n: number): string => String(n).padStart(2, '0');
  const prefix = `${year}-${pad(monthNum)}`;
  const dates = Array.from(
    { length: daysInMonth },
    (_, i) => `${prefix}-${pad(i + 1)}`,
  );
  return {
    startDate: dates[0],
    endDate: dates[dates.length - 1],
    dates,
  };
}

