import { DEFAULT_CHECKIN_REMIND_TIME } from '../constants/reminder.constants';
import type { UserNotificationSettingValues } from '../types/reminder.types';
import {
  DEFAULT_HOLIDAY_DAYS_BEFORE,
  DEFAULT_HOLIDAY_REMIND_TIME,
} from './national-holidays.util';

/** Cấu hình thông báo mặc định của người dùng mới */
export function createDefaultNotificationSettings(): UserNotificationSettingValues {
  return {
    accountSecurity: true,
    criticalTransactions: true,
    remindEvent7Days: true,
    remindEvent3Days: true,
    remindEvent1Day: true,
    remindEventSameDay: true,
    giftRecommendations: true,
    priceDropAlerts: true,
    promotionsAndVouchers: false,
    dailyCheckinReminder: true,
    dailyCheckinRemindTime: DEFAULT_CHECKIN_REMIND_TIME,
    luckySpinReminder: true,
    remindSpecialHolidays: true,
    specialHolidayRemindTime: DEFAULT_HOLIDAY_REMIND_TIME,
    specialHolidayDaysBefore: DEFAULT_HOLIDAY_DAYS_BEFORE,
    channelWebPush: true,
    channelEmail: true,
    channelInApp: true,
  };
}
