import { BadRequestException } from '@nestjs/common';
import { addCalendarDays } from '../../common/utils/date.util';

export interface CheckinRewardScheduleItem {
  streakDay: number;
  coins: number;
  checkedIn: boolean;
  isCurrent: boolean;
  isNext: boolean;
}

/**
 * Cấu hình thưởng điểm danh chuỗi ngày lũy tiến theo bậc (Admin config versioned):
 * - 10 ngày đầu (`streakDay` 1..10): nhận `baseCoins` (+10 Xu / lần).
 * - Cứ mỗi `tierDays` (10 ngày) liên tiếp tiếp theo: cộng thêm `tierStepCoins` (+10 Xu / lần)
 *   => Ngày 11..20: +20 Xu; Ngày 21..30: +30 Xu; Ngày 31..40: +40 Xu...
 * - Nếu bỏ lỡ >= 1 ngày không điểm danh: reset chuỗi và mức xu thưởng về lại từ đầu (Ngày 1 = +10 Xu).
 * - Khung hiển thị (`scheduleDays`, mặc định 7 ô): khi hoàn thành Ngày 7 (`nextStreakDay = 8`),
 *   tự động chuyển khung sang Ngày 8..14, hoàn thành Ngày 14 chuyển sang Ngày 15..21...
 * Tuyệt đối không nhận số Coin thưởng từ request của Frontend.
 */
export interface CheckinRewardPolicy {
  version: string;
  baseCoins: number;
  tierDays: number;
  tierStepCoins: number;
  milestoneStreakDays: number;
  milestoneCoins: number;
  scheduleDays: number;
}

export interface CheckinScheduleWindowState {
  currentStreak?: number;
  nextStreakDay?: number;
  todayCheckedIn?: boolean;
}

export interface CheckinScheduleWindow {
  windowStartDay: number;
  windowEndDay: number;
  schedule: CheckinRewardScheduleItem[];
}

export const DEFAULT_CHECKIN_REWARD_POLICY: Readonly<CheckinRewardPolicy> =
  Object.freeze({
    version: 'tiered-10d-v2',
    baseCoins: 10,
    tierDays: 10,
    tierStepCoins: 10,
    milestoneStreakDays: 10,
    milestoneCoins: 20,
    scheduleDays: 7,
  });

export function computeCheckinReward(
  streakDay: number,
  policy: CheckinRewardPolicy = DEFAULT_CHECKIN_REWARD_POLICY,
): number {
  if (!Number.isSafeInteger(streakDay) || streakDay < 1) {
    throw new RangeError('streakDay phải là số nguyên dương >= 1');
  }
  const tierDays = Math.max(
    1,
    Math.trunc(policy.tierDays ?? policy.milestoneStreakDays ?? 10),
  );
  const tierStepCoins = Math.max(
    0,
    Math.trunc(
      policy.tierStepCoins !== undefined
        ? policy.tierStepCoins
        : Math.max(0, (policy.milestoneCoins ?? 20) - policy.baseCoins),
    ),
  );
  const tierIndex = Math.floor((streakDay - 1) / tierDays);
  return policy.baseCoins + tierIndex * tierStepCoins;
}

export function computeCheckinScheduleWindow(
  policy: CheckinRewardPolicy = DEFAULT_CHECKIN_REWARD_POLICY,
  state: CheckinScheduleWindowState = {},
): CheckinScheduleWindow {
  const windowSize = Math.max(1, Math.trunc(policy.scheduleDays || 7));
  const currentStreak = Math.max(0, Math.trunc(state.currentStreak ?? 0));
  const todayCheckedIn = Boolean(state.todayCheckedIn);
  const nextStreakDay = Math.max(
    1,
    Math.trunc(state.nextStreakDay ?? currentStreak + 1),
  );
  const windowStartDay =
    Math.floor((nextStreakDay - 1) / windowSize) * windowSize + 1;
  const windowEndDay = windowStartDay + windowSize - 1;

  const schedule: CheckinRewardScheduleItem[] = Array.from(
    { length: windowSize },
    (_, idx) => {
      const streakDay = windowStartDay + idx;
      return {
        streakDay,
        coins: computeCheckinReward(streakDay, policy),
        checkedIn: currentStreak >= streakDay,
        isCurrent: todayCheckedIn && currentStreak === streakDay,
        isNext: streakDay === nextStreakDay,
      };
    },
  );

  return {
    windowStartDay,
    windowEndDay,
    schedule,
  };
}

export function buildCheckinRewardSchedule(
  policy: CheckinRewardPolicy = DEFAULT_CHECKIN_REWARD_POLICY,
  state: CheckinScheduleWindowState = {},
): CheckinRewardScheduleItem[] {
  return computeCheckinScheduleWindow(policy, state).schedule;
}

/**
 * Tính chuỗi Streak mới khi người dùng thực hiện điểm danh vào ngày `today` (`YYYY-MM-DD` theo Asia/Ho_Chi_Minh).
 * - Nếu `lastCheckinDate === yesterday`: duy trì chuỗi (`storedStreak + 1`).
 * - Nếu `lastCheckinDate === today`: giữ nguyên chuỗi hiện tại.
 * - Nếu `lastCheckinDate === null` hoặc `lastCheckinDate < yesterday`: bỏ lỡ ít nhất 1 ngày (hoặc chưa từng điểm danh)
 *   => reset chuỗi về `1` và tính lại mức xu từ đầu.
 */
export function computeNextCheckinStreak(
  lastCheckinDate: string | null,
  storedStreak: number,
  today: string,
): { nextStreak: number; wasReset: boolean } {
  const safeStored = Math.max(0, Math.trunc(storedStreak));
  if (lastCheckinDate === null) {
    return { nextStreak: 1, wasReset: safeStored > 0 };
  }
  const yesterday = addCalendarDays(today, -1);
  if (lastCheckinDate === yesterday) {
    return { nextStreak: safeStored + 1, wasReset: false };
  }
  if (lastCheckinDate === today) {
    return { nextStreak: Math.max(1, safeStored), wasReset: false };
  }
  // Đã bỏ lỡ >= 1 ngày (lastCheckinDate < yesterday) -> reset chuỗi và mức xu về 1
  return { nextStreak: 1, wasReset: safeStored > 0 };
}

/**
 * Tính trạng thái Streak hiển thị trên `GET /api/v1/wallet/checkin/status` tại ngày `today` (thuần đọc).
 * - Nếu đã điểm danh hôm nay (`lastCheckinDate === today` hoặc `todayCheckedIn === true`):
 *   `currentStreak = storedStreak`, `nextStreakDay = currentStreak + 1`, `streakBroken = false`.
 * - Nếu đã điểm danh hôm qua (`lastCheckinDate === yesterday`):
 *   chuỗi đang duy trì (`currentStreak = storedStreak`), lần điểm danh hôm nay sẽ đạt `storedStreak + 1`.
 * - Nếu `lastCheckinDate === null` hoặc `lastCheckinDate < yesterday`:
 *   đã bỏ lỡ ngày (hoặc chưa từng điểm danh) => `currentStreak = 0`, `nextStreakDay = 1`, `streakBroken = lastCheckinDate !== null && storedStreak > 0`.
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
      currentStreak: 0,
      nextStreakDay: 1,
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
