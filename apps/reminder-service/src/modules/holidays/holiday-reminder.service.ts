import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { SMTP_FAILED_ERROR } from '../../common/constants/reminder.constants';
import type {
  NotificationRecord,
  SuggestedProduct,
} from '../../common/types/reminder.types';
import { generateReminderEmailHtml } from '../../common/utils/email-template.util';
import {
  findNationalHoliday,
  getNextHolidayOccurrence,
  NATIONAL_HOLIDAYS,
  type NationalHoliday,
} from '../../common/utils/national-holidays.util';
import {
  computeDaysRemaining,
  formatVnDateTime,
  getVnDateStr,
  pad2,
  vnDateTime,
} from '../../common/utils/vn-time.util';
import { NotificationPreferenceService } from '../../core/notification-preference.service';
import { ReminderStore } from '../../core/reminder-store.service';
import { describePushFailure } from '../delivery/channel-dispatcher.service';
import { EmailSenderService } from '../delivery/email-sender.service';
import { WebPushSenderService } from '../delivery/web-push-sender.service';
import {
  GiftSuggestionClient,
  GiftSuggestionResult,
} from '../integrations/gift-suggestion.client';
import { UserDirectoryService } from '../integrations/user-directory.service';

interface HolidayDeliveryParams {
  userId: number;
  holidayKey: string;
  occurrenceDate: string;
  daysBefore: number;
  channel: string;
}

/**
 * Nhắc ngày lễ cả nước hằng năm (20/11, 20/10, 8/3, Tết...):
 * mỗi ngày 1 lần từ `specialHolidayDaysBefore` ngày trước đến đúng ngày lễ,
 * vào `specialHolidayRemindTime` (mặc định 08:00, trước 3 ngày → 4 lần trong 4 ngày).
 */
@Injectable()
export class HolidayReminderService {
  private readonly logger = new Logger(HolidayReminderService.name);

  constructor(
    private readonly store: ReminderStore,
    private readonly preferences: NotificationPreferenceService,
    private readonly userDirectory: UserDirectoryService,
    private readonly gifts: GiftSuggestionClient,
    private readonly emailSender: EmailSenderService,
    private readonly webPushSender: WebPushSenderService,
  ) {}

  /** Cron: gửi mốc nhắc ngày lễ của hôm nay cho mọi người dùng đã đến giờ hẹn */
  async runNationalHolidayReminders(): Promise<void> {
    const nowMs = Date.now();
    for (const userId of this.userDirectory.getBroadcastUserIds()) {
      const setting = this.preferences.getHolidaySetting(userId);
      if (!setting.enabled) continue;

      for (const holiday of NATIONAL_HOLIDAYS) {
        const occurrenceDate = getNextHolidayOccurrence(
          holiday,
          getVnDateStr(),
        );
        // Chỉ nhắc khi hôm nay nằm trong khoảng N..0 ngày trước lễ
        const daysLeft = computeDaysRemaining(occurrenceDate);
        if (daysLeft < 0 || daysLeft > setting.daysBefore) continue;
        const remindAt = vnDateTime(
          occurrenceDate,
          setting.remindTime,
          daysLeft,
        );
        if (nowMs < remindAt.getTime()) continue;
        // Đổi giờ / số ngày nhắc sau giờ hẹn hôm nay → mốc hôm nay đã qua, không gửi bù
        if (this.preferences.isChangedAfter(userId, 'holiday', remindAt)) {
          continue;
        }

        // Người dùng đã tự tạo sự kiện cho đúng ngày lễ này → để nhắc sự kiện cá nhân lo, tránh trùng
        const hasOwnEvent = this.store.events.some(
          (e) =>
            e.userId === userId &&
            e.isActive &&
            e.eventType === 'HOLIDAY' &&
            e.nextOccurrenceSolar === occurrenceDate,
        );
        if (hasOwnEvent) continue;

        await this.sendHolidayReminder({
          userId,
          holiday,
          occurrenceDate,
          scheduledAt: remindAt,
        });
      }
    }
  }

  /** Danh sách ngày lễ kèm lịch nhắc theo cấu hình của người dùng */
  listForUser(userId: number) {
    const setting = this.preferences.getHolidaySetting(userId);
    const items = NATIONAL_HOLIDAYS.map((holiday) => {
      const schedule = this.computeHolidaySchedule(holiday, userId);
      return {
        key: holiday.key,
        name: holiday.name,
        calendarType: holiday.calendarType,
        day: holiday.day,
        month: holiday.month,
        recipientHint: holiday.recipientHint,
        giftIdeas: holiday.giftIdeas,
        nextOccurrenceSolar: schedule.occurrenceDate,
        daysLeft: schedule.daysLeft,
        remindAt: schedule.enabled ? schedule.remindAt.toISOString() : null,
        remindAtText: schedule.enabled
          ? formatVnDateTime(schedule.remindAt)
          : 'Đã tắt nhắc ngày lễ',
        remindMilestones:
          schedule.daysBefore === 0
            ? 'Nhắc trong ngày lễ (1 lần)'
            : `Mỗi ngày 1 lần từ trước ${schedule.daysBefore} ngày đến đúng ngày (${schedule.totalReminders} lần)`,
        totalReminders: schedule.totalReminders,
        remindersRemaining: schedule.remindersRemaining,
        actionUrl: `/goi-y-qua?q=${encodeURIComponent(holiday.searchQuery)}`,
      };
    }).sort((a, b) =>
      a.nextOccurrenceSolar.localeCompare(b.nextOccurrenceSolar),
    );
    return {
      userId,
      remindSpecialHolidays: setting.enabled,
      specialHolidayRemindTime: setting.remindTime,
      specialHolidayDaysBefore: setting.daysBefore,
      items,
    };
  }

  /** Gửi ngay nhắc 1 ngày lễ (kiểm thử) — 404 HOLIDAY_NOT_FOUND nếu sai mã */
  async triggerNow(key: string, userId: number) {
    const holiday = findNationalHoliday(key);
    if (!holiday) {
      throw new NotFoundException({
        errorCode: 'HOLIDAY_NOT_FOUND',
        message: `Không tìm thấy ngày lễ "${key}". Các mã hợp lệ: ${NATIONAL_HOLIDAYS.map((h) => h.key).join(', ')}`,
      });
    }
    const occurrenceDate = getNextHolidayOccurrence(holiday, getVnDateStr());
    const items = await this.sendHolidayReminder({
      userId,
      holiday,
      occurrenceDate,
      scheduledAt: new Date(),
      force: true,
    });
    return { success: true, holidayKey: holiday.key, occurrenceDate, items };
  }

  /**
   * Lịch nhắc của một ngày lễ cho người dùng: "nhắc trước N ngày" = mỗi ngày 1 lần
   * từ N ngày trước đến đúng ngày lễ (N + 1 lần). Hết mốc năm nay → lên lịch cho năm sau.
   */
  computeHolidaySchedule(holiday: NationalHoliday, userId: number) {
    const setting = this.preferences.getHolidaySetting(userId);
    const nowMs = Date.now();
    const milestones: number[] = [];
    for (let d = setting.daysBefore; d >= 0; d--) milestones.push(d);

    const buildCycle = (occurrenceDate: string) => ({
      occurrenceDate,
      upcoming: milestones
        .map((daysBefore) => ({
          daysBefore,
          at: vnDateTime(occurrenceDate, setting.remindTime, daysBefore),
        }))
        .filter((m) => m.at.getTime() > nowMs),
    });

    let cycle = buildCycle(getNextHolidayOccurrence(holiday, getVnDateStr()));
    if (cycle.upcoming.length === 0) {
      const [y, m, d] = cycle.occurrenceDate.split('-').map(Number);
      const dayAfter = new Date(Date.UTC(y, m - 1, d + 1));
      cycle = buildCycle(
        getNextHolidayOccurrence(holiday, dayAfter.toISOString().slice(0, 10)),
      );
    }
    const next = cycle.upcoming[0];
    return {
      ...setting,
      occurrenceDate: cycle.occurrenceDate,
      daysLeft: computeDaysRemaining(cycle.occurrenceDate),
      remindAt:
        next?.at ??
        vnDateTime(
          cycle.occurrenceDate,
          setting.remindTime,
          setting.daysBefore,
        ),
      totalReminders: milestones.length,
      remindersRemaining: cycle.upcoming.length,
    };
  }

  /** Gửi nhắc ngày lễ của hôm nay cho 1 người dùng qua các kênh đang bật; mỗi ngày mỗi kênh chỉ 1 lần */
  private async sendHolidayReminder(params: {
    userId: number;
    holiday: NationalHoliday;
    occurrenceDate: string;
    scheduledAt: Date;
    force?: boolean;
  }): Promise<NotificationRecord[]> {
    const { userId, holiday, occurrenceDate } = params;
    const channels = this.preferences.getBroadcastChannels(userId);
    const daysLeft = Math.max(0, computeDaysRemaining(occurrenceDate));
    const deliveryOf = (channel: string): HolidayDeliveryParams => ({
      userId,
      holidayKey: holiday.key,
      occurrenceDate,
      daysBefore: daysLeft,
      channel,
    });
    const pendingChannels = params.force
      ? channels
      : channels.filter((ch) => !this.isHolidayMilestoneSent(deliveryOf(ch)));
    if (pendingChannels.length === 0) return [];

    const wantGifts = this.preferences.wantsGiftSuggestions(userId);
    const gifts: GiftSuggestionResult = wantGifts
      ? await this.gifts.fetchHolidayGiftSuggestions(holiday)
      : { products: [] as SuggestedProduct[], fallbackReason: null };
    const suggestedProducts = gifts.products;
    const baseStatus = gifts.fallbackReason ? 'SENT_WITH_FALLBACK' : 'SENT';

    const [, m, d] = occurrenceDate.split('-').map(Number);
    const title =
      daysLeft === 0
        ? `Hôm nay là ${holiday.name} 🎁`
        : `Còn ${daysLeft} ngày nữa đến ${holiday.name} (${pad2(d)}/${pad2(m)})`;
    const giftText = wantGifts
      ? suggestedProducts.length > 0
        ? ` GiGi đã chọn sẵn ${suggestedProducts.length} gợi ý quà đúng dịp!`
        : ` Gợi ý: ${holiday.giftIdeas}.`
      : '';
    const body = `Đừng quên chuẩn bị quà và lời chúc cho ${holiday.recipientHint}.${giftText}`;
    const actionUrl = `/goi-y-qua?q=${encodeURIComponent(holiday.searchQuery)}`;
    const targetEmail = this.userDirectory.resolveUserEmail(userId);

    const created: NotificationRecord[] = [];
    for (const ch of pendingChannels) {
      this.store.deliveredKeys.add(holidayDeliveryKey(deliveryOf(ch)));
      let sendStatus: NotificationRecord['sendStatus'] = baseStatus;
      let lastError: string | null = null;

      if (ch === 'EMAIL') {
        const res = await this.emailSender.send({
          to: targetEmail,
          subject: `[GiftMatch Nhắc ngày lễ] ${title}`,
          html: generateReminderEmailHtml({
            recipientName: holiday.recipientHint,
            eventTitle: holiday.name,
            daysLeft,
            eventDate: occurrenceDate,
            suggestedProducts,
            actionUrl,
          }),
        });
        if (!res.success) {
          sendStatus = 'FAILED';
          lastError = res.error ?? SMTP_FAILED_ERROR;
        }
      } else if (ch === 'WEB_PUSH') {
        const res = await this.webPushSender.send(
          { userId, email: targetEmail },
          { title, body, url: actionUrl },
        );
        if (res.sent === 0) {
          sendStatus = 'FAILED';
          lastError = describePushFailure(res);
        }
      }

      const nowIso = new Date().toISOString();
      const record: NotificationRecord = {
        id: this.store.nextLogId(),
        userId,
        eventId: null,
        campaign: 'NATIONAL_HOLIDAY',
        holidayKey: holiday.key,
        targetEmail,
        title,
        body,
        category: 'REMINDER',
        iconType: 'GIGI_REMINDER',
        actionUrl,
        actionLabel: wantGifts ? 'Xem gợi ý' : 'Xem chi tiết',
        isMandatory: false,
        suggestedProducts,
        sendStatus: ch === 'IN_APP' ? 'SENT' : sendStatus,
        channel: ch,
        retryCount: 0,
        lastError: ch === 'IN_APP' ? null : lastError,
        fallbackReason: gifts.fallbackReason,
        isRead: false,
        scheduledAt: params.scheduledAt.toISOString(),
        eventDate: occurrenceDate,
        occurrenceDate,
        daysBefore: daysLeft,
        sentAt: nowIso,
        createdAt: nowIso,
      };
      this.store.notificationLogs.unshift(record);
      created.push(record);
      this.logger.log(
        `[Holiday] ${holiday.key} · userId=${userId} · ${ch} · ${record.sendStatus}`,
      );
    }
    return created;
  }

  private isHolidayMilestoneSent(params: HolidayDeliveryParams): boolean {
    if (this.store.deliveredKeys.has(holidayDeliveryKey(params))) return true;
    return this.store.notificationLogs.some(
      (l) =>
        l.userId === params.userId &&
        l.holidayKey === params.holidayKey &&
        l.occurrenceDate === params.occurrenceDate &&
        l.daysBefore === params.daysBefore &&
        l.channel === params.channel &&
        l.sendStatus !== 'PENDING',
    );
  }
}

/** Khóa idempotency của 1 lượt nhắc ngày lễ */
function holidayDeliveryKey(params: HolidayDeliveryParams): string {
  return `NATIONAL_HOLIDAY:${params.holidayKey}:${params.occurrenceDate}:${params.userId}:${params.daysBefore}:${params.channel}`;
}
