import { Injectable } from '@nestjs/common';
import type {
  EventMilestoneInfo,
  ReminderEventRecord,
  SuggestedProduct,
} from '../../common/types/reminder.types';
import { calculateNextOccurrenceSolar } from '../../common/utils/vietnamese-lunar.util';
import { formatVnDateTime, vnDateTime } from '../../common/utils/vn-time.util';
import { NotificationPreferenceService } from '../../core/notification-preference.service';
import { ReminderStore } from '../../core/reminder-store.service';
import { UserDirectoryService } from '../integrations/user-directory.service';

/**
 * Lịch nhắc của sự kiện: tính các mốc 7/3/1/0 ngày, chu kỳ năm sau,
 * và giữ bản ghi PENDING ("đang chờ gửi") luôn khớp với cấu hình hiện tại.
 */
@Injectable()
export class EventScheduleService {
  constructor(
    private readonly store: ReminderStore,
    private readonly preferences: NotificationPreferenceService,
    private readonly userDirectory: UserDirectoryService,
  ) {}

  /** Các mốc nhắc của sự kiện cho 1 chu kỳ (mặc định `nextOccurrenceSolar`), giờ nhắc theo giờ VN */
  computeEventMilestones(
    event: ReminderEventRecord,
    occurrence: string = event.nextOccurrenceSolar,
  ): EventMilestoneInfo {
    const milestones = this.preferences.getEffectiveMilestones(event);
    const nowMs = Date.now();

    const list = milestones
      .map((daysBefore) => {
        const scheduledDate = vnDateTime(
          occurrence,
          event.remindTime,
          daysBefore,
        );
        return {
          daysBefore,
          scheduledDate,
          scheduledIso: scheduledDate.toISOString(),
          isUpcoming: scheduledDate.getTime() > nowMs,
        };
      })
      .sort((a, b) => a.scheduledDate.getTime() - b.scheduledDate.getTime());

    const upcoming = list.filter((m) => m.isUpcoming);
    const nextMilestone = upcoming[0] ?? null;

    let remindMilestones = 'Không nhắc nhở';
    if (milestones.length > 0) {
      const maxDays = Math.max(...milestones);
      const minDays = Math.min(...milestones);
      const endText = minDays === 0 ? 'đúng ngày' : `trước ${minDays} ngày`;
      remindMilestones =
        maxDays === 0
          ? 'Nhắc trong ngày'
          : `Mỗi ngày từ trước ${maxDays} ngày đến ${endText}`;
    }

    return {
      eventDate: occurrence,
      remindMilestones,
      remindersRemaining: upcoming.length,
      totalReminders: milestones.length,
      nextReminderAt: nextMilestone
        ? formatVnDateTime(nextMilestone.scheduledDate)
        : 'Đã hoàn thành',
      nextMilestone,
    };
  }

  /**
   * Chu kỳ nhắc hiện hành của sự kiện:
   * - Năm nay còn mốc chưa gửi → dùng năm nay.
   * - Đã nhắc hết mốc và sự kiện lặp hằng năm → lên lịch cho năm sau.
   */
  getReminderCycle(event: ReminderEventRecord): EventMilestoneInfo {
    const current = this.computeEventMilestones(event);
    if (current.nextMilestone || !event.repeatYearly) return current;
    return this.computeEventMilestones(
      event,
      this.computeFollowingOccurrence(event, event.nextOccurrenceSolar),
    );
  }

  /** Ngày diễn ra của năm kế tiếp (sau `occurrence`) cho sự kiện lặp hằng năm */
  computeFollowingOccurrence(
    event: ReminderEventRecord,
    occurrence: string,
  ): string {
    const [y, m, d] = occurrence.split('-').map(Number);
    const dayAfter = new Date(Date.UTC(y, (m ?? 1) - 1, (d ?? 1) + 1, 12));
    return calculateNextOccurrenceSolar(
      event.calendarType,
      event.eventDay,
      event.eventMonth,
      undefined,
      event.isLeapLunarMonth ?? false,
      true,
      dayAfter,
    );
  }

  /**
   * Đảm bảo mỗi sự kiện còn mốc nhắc trong tương lai luôn có bản ghi PENDING (mỗi kênh 1 bản)
   * để Admin thấy "lần gửi kế tiếp". Sự kiện đã nhắc hết mốc:
   * - Lặp hằng năm → PENDING cho mốc đầu tiên của năm sau.
   * - Không lặp → xóa PENDING (không còn gì để gửi).
   */
  ensureUpcomingPendingLogs(): void {
    this.markPastPendingLogs();
    this.normalizeFuturePendingLogs();

    for (const event of this.store.events) {
      const hasMilestones =
        event.isActive &&
        this.preferences.getEffectiveMilestones(event).length > 0;
      const info = hasMilestones ? this.getReminderCycle(event) : null;
      const next = info?.nextMilestone ?? null;
      const enabledChannels = next
        ? this.preferences.getEnabledChannels(event)
        : [];

      // Xóa PENDING không còn hợp lệ (kênh bị tắt, hết mốc nhắc, sự kiện bị tắt)
      this.store.removeLogs(
        (l) =>
          l.eventId === event.id &&
          l.sendStatus === 'PENDING' &&
          !enabledChannels.includes(l.channel),
      );

      if (!info || !next) continue;

      const targetEmail =
        event.userEmail ?? this.userDirectory.resolveUserEmail(event.userId);
      const suggestedProducts: SuggestedProduct[] = [];
      const dStr =
        next.daysBefore === 0 ? 'Đúng ngày' : `Trước ${next.daysBefore} ngày`;

      for (const ch of enabledChannels) {
        const fields = {
          suggestedProducts,
          actionLabel:
            suggestedProducts.length > 0 ? 'Xem gợi ý' : 'Xem chi tiết',
          title: `Đang chờ gửi: ${event.title} (${event.recipientNameSnapshot})`,
          body: `Lịch nhắc sẽ tự động gửi qua ${ch === 'WEB_PUSH' ? 'Web Push' : 'Email'} vào lúc ${info.nextReminderAt} (${dStr}).`,
          scheduledAt: next.scheduledIso,
          occurrenceDate: info.eventDate,
          daysBefore: next.daysBefore,
          eventDate: info.eventDate,
          remindMilestones: info.remindMilestones,
          remindersRemaining: info.remindersRemaining,
          totalReminders: info.totalReminders,
          nextReminderAt: info.nextReminderAt,
        };
        const existingPending = this.store.notificationLogs.find(
          (l) =>
            l.eventId === event.id &&
            l.channel === ch &&
            l.sendStatus === 'PENDING',
        );
        if (existingPending) {
          Object.assign(existingPending, fields);
          continue;
        }
        this.store.notificationLogs.unshift({
          id: this.store.nextLogId(),
          userId: event.userId,
          eventId: event.id,
          targetEmail,
          category: 'REMINDER',
          iconType: 'GIGI_REMINDER',
          actionUrl: `/trang-chu?recipientId=${event.recipientId}`,
          isMandatory: false,
          sendStatus: 'PENDING',
          channel: ch,
          retryCount: 0,
          isRead: false,
          createdAt: new Date().toISOString(),
          ...fields,
        });
      }
    }
  }

  /**
   * Log có thời điểm gửi dự kiến (scheduledAt) ở tương lai thì chưa thể là đã gửi
   * → đưa về PENDING, đồng thời chỉ giữ 1 bản PENDING cho mỗi (sự kiện, kênh).
   */
  private markPastPendingLogs(): void {
    const nowMs = Date.now();
    const missedGraceMs = 5 * 60 * 1000;
    for (const log of this.store.notificationLogs) {
      if (
        log.sendStatus === 'PENDING' &&
        log.scheduledAt &&
        nowMs - new Date(log.scheduledAt).getTime() > missedGraceMs
      ) {
        const event = log.eventId
          ? this.store.findEvent(log.eventId)
          : undefined;
        const scheduleChangedAt = event?.scheduleChangedAt
          ? new Date(event.scheduleChangedAt).getTime()
          : 0;
        const scheduledAt = new Date(log.scheduledAt).getTime();

        // Một lịch đã quá giờ phải kết thúc bằng MISSED, không tự động gửi lại/bù.
        log.sendStatus = 'MISSED';
        log.lastError = 'REMINDER_TIME_PASSED';
        log.sentAt = null;
        log.retryCount = 0;

        if (event && scheduleChangedAt > scheduledAt) {
          log.lastError = 'REMINDER_RESCHEDULED_AFTER_TIME';
        }
      }
    }
  }

  private normalizeFuturePendingLogs(): void {
    const nowMs = Date.now();
    for (const log of this.store.notificationLogs) {
      if (
        log.sendStatus !== 'PENDING' &&
        log.scheduledAt &&
        new Date(log.scheduledAt).getTime() > nowMs
      ) {
        log.sendStatus = 'PENDING';
        log.sentAt = null;
        log.lastError = null;
      }
    }

    const seenPending = new Set<string>();
    this.store.removeLogs((log) => {
      if (log.sendStatus !== 'PENDING' || !log.eventId) return false;
      const key = `${log.eventId}:${log.channel}`;
      if (seenPending.has(key)) return true;
      seenPending.add(key);
      return false;
    });
  }
}
