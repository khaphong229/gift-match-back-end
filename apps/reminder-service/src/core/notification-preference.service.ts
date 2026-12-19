import { Injectable } from '@nestjs/common';
import { DEFAULT_CHECKIN_REMIND_TIME } from '../common/constants/reminder.constants';
import type {
  ReminderEventRecord,
  UserNotificationSettingValues,
} from '../common/types/reminder.types';
import {
  DEFAULT_HOLIDAY_DAYS_BEFORE,
  DEFAULT_HOLIDAY_REMIND_TIME,
} from '../common/utils/national-holidays.util';
import { createDefaultNotificationSettings } from '../common/utils/notification-settings.util';
import { ReminderStore } from './reminder-store.service';

/**
 * Đọc cấu hình nhận thông báo của người dùng (kênh, mốc nhắc, giờ nhắc).
 * Lớp thấp, chỉ phụ thuộc ReminderStore → mọi module đều dùng được mà không bị vòng phụ thuộc.
 */
@Injectable()
export class NotificationPreferenceService {
  constructor(private readonly store: ReminderStore) {}

  /** Cấu hình đã lưu (undefined nếu người dùng chưa từng chỉnh) */
  find(userId: number): UserNotificationSettingValues | undefined {
    return this.store.userSettings.get(userId);
  }

  /** Cấu hình hiệu lực (mặc định nếu chưa có) */
  getOrDefault(userId: number): UserNotificationSettingValues {
    return this.find(userId) ?? createDefaultNotificationSettings();
  }

  /** Bật kênh Web Push khi người dùng đăng ký thiết bị (tạo cấu hình mặc định nếu chưa có) */
  enableWebPush(userId: number): void {
    const setting = this.find(userId);
    if (setting) {
      setting.channelWebPush = true;
    } else {
      this.store.userSettings.set(userId, createDefaultNotificationSettings());
    }
  }

  disableWebPush(userId: number): void {
    const setting = this.find(userId);
    if (setting) setting.channelWebPush = false;
  }

  /** Đã có thiết bị đăng ký Web Push còn hoạt động hay chưa */
  hasActivePushSubscription(userId: number): boolean {
    return this.store.pushSubscriptions.some(
      (s) => s.userId === userId && s.isActive,
    );
  }

  /**
   * Kênh Web Push có hiệu lực: bật trong cài đặt hoặc đã đăng ký thiết bị nhận
   * (khớp với giá trị `channelWebPush` mà màn Cấu hình thông báo hiển thị).
   */
  isWebPushEnabled(userId: number): boolean {
    return (
      this.find(userId)?.channelWebPush ??
      this.hasActivePushSubscription(userId)
    );
  }

  /** Người dùng có muốn nhận gợi ý quà không */
  wantsGiftSuggestions(userId: number): boolean {
    return this.find(userId)?.giftRecommendations !== false;
  }

  isInAppEnabled(userId: number): boolean {
    return this.find(userId)?.channelInApp !== false;
  }

  /** Các kênh nhận thông báo hàng loạt (điểm danh / ngày lễ) đang bật của người dùng */
  getBroadcastChannels(userId: number): string[] {
    const setting = this.find(userId);
    const channels: string[] = [];
    if (setting?.channelInApp !== false) channels.push('IN_APP');
    if (setting?.channelEmail !== false) channels.push('EMAIL');
    // Web Push là 1 kênh chính (không phải dự phòng): luôn gửi trừ khi người dùng tắt hẳn
    if (setting?.channelWebPush !== false) channels.push('WEB_PUSH');
    return channels;
  }

  /** Các kênh gửi của sự kiện sau khi lọc theo cấu hình bật/tắt của người dùng */
  getEnabledChannels(event: ReminderEventRecord): string[] {
    const setting = this.find(event.userId);
    const channels =
      event.notifyChannels && event.notifyChannels.length > 0
        ? event.notifyChannels
        : ['WEB_PUSH', 'EMAIL'];
    return channels.filter((ch) => {
      if (ch === 'EMAIL') return setting?.channelEmail !== false;
      if (ch === 'WEB_PUSH') return this.isWebPushEnabled(event.userId);
      return true;
    });
  }

  /**
   * Các mốc nhắc thực sự có hiệu lực của sự kiện.
   * Mốc "nhắc trước N ngày" → nhắc mỗi ngày 1 lần từ N ngày trước đến đúng ngày (N+1 lần).
   * Mốc bị tắt trong Cấu hình thông báo → lùi về mốc gần nhất còn bật (7 → 3 → 1 → 0).
   */
  getEffectiveMilestones(event: ReminderEventRecord): number[] {
    const days = event.remindDaysBefore ?? [];
    if (days.length === 0) return [];
    const setting = this.find(event.userId);
    const isOffsetEnabled = (offset: number) => {
      if (offset === 7) return setting?.remindEvent7Days !== false;
      if (offset === 3) return setting?.remindEvent3Days !== false;
      if (offset === 1) return setting?.remindEvent1Day !== false;
      return true;
    };
    const maxOffset = Math.max(...days);
    const offset =
      [7, 3, 1, 0].find((o) => o <= maxOffset && isOffsetEnabled(o)) ?? 0;
    const result: number[] = [];
    for (let d = offset; d >= 0; d--) {
      if (d === 0 && setting?.remindEventSameDay === false) continue;
      result.push(d);
    }
    return result;
  }

  /** Cấu hình nhắc ngày lễ cả nước (mặc định bật, 08:00, trước 3 ngày) */
  getHolidaySetting(userId: number) {
    const setting = this.find(userId);
    return {
      enabled: setting?.remindSpecialHolidays !== false,
      remindTime:
        setting?.specialHolidayRemindTime ?? DEFAULT_HOLIDAY_REMIND_TIME,
      daysBefore:
        setting?.specialHolidayDaysBefore ?? DEFAULT_HOLIDAY_DAYS_BEFORE,
    };
  }

  isCheckinReminderEnabled(userId: number): boolean {
    return this.find(userId)?.dailyCheckinReminder !== false;
  }

  /** Giờ nhắc điểm danh (HH:mm giờ VN), mặc định 21:00 */
  getCheckinRemindTime(userId: number): string {
    return (
      this.find(userId)?.dailyCheckinRemindTime ?? DEFAULT_CHECKIN_REMIND_TIME
    );
  }

  /** Mốc nhắc có giờ hẹn trước lần đổi cấu hình gần nhất → coi như đã qua, không gửi bù */
  isChangedAfter(
    userId: number,
    kind: 'checkin' | 'holiday',
    scheduledAt: Date,
  ): boolean {
    const changedAt = this.store.broadcastScheduleChangedAt.get(userId)?.[kind];
    return changedAt !== undefined && changedAt > scheduledAt.getTime();
  }
}
