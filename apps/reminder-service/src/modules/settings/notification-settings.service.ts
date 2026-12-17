import { BadRequestException, Injectable } from '@nestjs/common';
import type { UserNotificationSettingValues } from '../../common/types/reminder.types';
import { NotificationPreferenceService } from '../../core/notification-preference.service';
import { ReminderStore } from '../../core/reminder-store.service';
import { EventScheduleService } from '../events/event-schedule.service';
import { UpdateNotificationSettingDto } from './dto/update-notification-setting.dto';

/** Cấu hình bật/tắt nhận thông báo (bắt buộc vs tùy chọn) */
@Injectable()
export class NotificationSettingsService {
  constructor(
    private readonly store: ReminderStore,
    private readonly preferences: NotificationPreferenceService,
    private readonly schedule: EventScheduleService,
  ) {}

  get(userId: number) {
    const settings = this.preferences.getOrDefault(userId);
    return {
      userId,
      ...settings,
      // Thông báo bảo mật & giao dịch luôn bật
      accountSecurity: true,
      criticalTransactions: true,
    };
  }

  /**
   * Rule 4xx: cấm tắt thông báo bảo mật / giao dịch (400 CANNOT_DISABLE_MANDATORY_NOTIFICATION).
   * Áp dụng ngay: tạo/xóa PENDING theo kênh & mốc vừa bật/tắt.
   */
  update(userId: number, dto: UpdateNotificationSettingDto) {
    if (dto.accountSecurity === false || dto.criticalTransactions === false) {
      throw new BadRequestException({
        errorCode: 'CANNOT_DISABLE_MANDATORY_NOTIFICATION',
        message:
          'Thông báo bảo mật và giao dịch là bắt buộc để bảo vệ tài khoản, không thể tắt.',
      });
    }

    const current = this.preferences.getOrDefault(userId);
    // Bỏ các field không gửi lên (undefined) để không ghi đè giá trị đang có
    const changes = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    ) as Partial<UserNotificationSettingValues>;
    const updated: UserNotificationSettingValues = {
      ...current,
      ...changes,
      accountSecurity: true,
      criticalTransactions: true,
    };

    // Đổi giờ / bật lại nhắc → mốc có giờ hẹn trước lúc đổi coi như đã qua, không gửi bù
    const changedAt = this.store.broadcastScheduleChangedAt.get(userId) ?? {};
    const isChanged = (key: keyof UserNotificationSettingValues) =>
      updated[key] !== current[key];
    if (
      isChanged('dailyCheckinRemindTime') ||
      isChanged('dailyCheckinReminder')
    ) {
      changedAt.checkin = Date.now();
    }
    if (
      isChanged('specialHolidayRemindTime') ||
      isChanged('specialHolidayDaysBefore') ||
      isChanged('remindSpecialHolidays')
    ) {
      changedAt.holiday = Date.now();
    }
    this.store.broadcastScheduleChangedAt.set(userId, changedAt);
    this.store.userSettings.set(userId, updated);

    this.schedule.ensureUpcomingPendingLogs();
    return { userId, ...updated };
  }
}
