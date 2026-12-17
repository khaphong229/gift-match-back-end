import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type {
  NotificationRecord,
  ReminderEventRecord,
  SendStatus,
  SuggestedProduct,
} from '../../common/types/reminder.types';
import { generateReminderEmailHtml } from '../../common/utils/email-template.util';
import { calculateNextOccurrenceSolar } from '../../common/utils/vietnamese-lunar.util';
import {
  computeDaysRemaining,
  getVnDateStr,
  vnDateTime,
} from '../../common/utils/vn-time.util';
import {
  SMTP_FAILED_ERROR,
  WEB_PUSH_GONE_ERROR,
} from '../../common/constants/reminder.constants';
import { NotificationPreferenceService } from '../../core/notification-preference.service';
import { ReminderStore } from '../../core/reminder-store.service';
import { describePushFailure } from '../delivery/channel-dispatcher.service';
import { EmailSenderService } from '../delivery/email-sender.service';
import { WebPushSenderService } from '../delivery/web-push-sender.service';
import {
  CatalogFaultSimulation,
  GiftSuggestionClient,
} from '../integrations/gift-suggestion.client';
import { UserDirectoryService } from '../integrations/user-directory.service';
import { RecipientClient } from '../integrations/recipient.client';
import { EventScheduleService } from './event-schedule.service';

export interface CronScanOptions extends CatalogFaultSimulation {
  /** Gửi cho mọi sự kiện đang bật, không cần đúng ngày mốc (dùng để demo) */
  forceAll?: boolean;
}

/**
 * Gửi thông báo nhắc sự kiện cá nhân:
 * - Theo lịch (cron): đến giờ hẹn của mốc 7/3/1/0 ngày → gửi đúng 1 lần mỗi kênh (idempotency key).
 * - Thủ công: API trigger-reminder / trigger-cron dùng để demo fallback khi catalog-service sập.
 */
@Injectable()
export class EventReminderService {
  private readonly logger = new Logger(EventReminderService.name);

  constructor(
    private readonly store: ReminderStore,
    private readonly schedule: EventScheduleService,
    private readonly preferences: NotificationPreferenceService,
    private readonly userDirectory: UserDirectoryService,
    private readonly gifts: GiftSuggestionClient,
    private readonly emailSender: EmailSenderService,
    private readonly webPushSender: WebPushSenderService,
    private readonly recipientClient: RecipientClient,
  ) {}

  /**
   * Quét toàn bộ sự kiện đang bật:
   * - Sự kiện lặp hằng năm đã qua ngày diễn ra → cộng năm (nextOccurrenceSolar năm sau).
   * - Mốc nhắc đã đến giờ hẹn → gửi Web Push / Email / In-App.
   */
  async scanDueEvents(): Promise<void> {
    const todayVn = getVnDateStr();
    const [ty, tm, td] = todayVn.split('-').map(Number);
    const todayRef = new Date(Date.UTC(ty, tm - 1, td, 12));

    // Reconciliation: nếu cleanup service-to-service trước đó bị circuit/timeouts,
    // lần quét tiếp theo kiểm tra recipient còn tồn tại và dọn dữ liệu cũ.
    const recipientIds = [
      ...new Set(
        this.store.events
          .filter((event) => event.isActive && event.recipientId > 0)
          .map((event) => event.recipientId),
      ),
    ];
    for (const recipientId of recipientIds) {
      try {
        await this.recipientClient.findRecipientName(recipientId);
      } catch {
        // findRecipientName đã tự dọn dữ liệu khi nhận 404 RECIPIENT_NOT_FOUND.
      }
    }

    for (const event of this.store.events) {
      if (!event.isActive) continue;

      if (event.repeatYearly && event.nextOccurrenceSolar < todayVn) {
        const previous = event.nextOccurrenceSolar;
        event.nextOccurrenceSolar = calculateNextOccurrenceSolar(
          event.calendarType,
          event.eventDay,
          event.eventMonth,
          undefined,
          event.isLeapLunarMonth ?? false,
          true,
          todayRef,
        );
        event.updatedAt = new Date().toISOString();
        this.logger.log(
          `[Yearly] Event #${event.id} "${event.title}" đã qua ngày ${previous}. Năm sau: ${event.nextOccurrenceSolar}`,
        );
      }

      await this.dispatchDueMilestone(event);
    }
  }

  /** Gửi mốc nhắc của hôm nay cho sự kiện nếu đã đến giờ hẹn và chưa gửi */
  async dispatchDueMilestone(event: ReminderEventRecord): Promise<void> {
    const daysLeft = computeDaysRemaining(event.nextOccurrenceSolar);
    // Mốc không có hiệu lực (hoặc đã bị tắt trong Cấu hình thông báo) → không gửi
    if (!this.preferences.getEffectiveMilestones(event).includes(daysLeft)) {
      return;
    }

    const occurrenceDate = event.nextOccurrenceSolar;
    const scheduledDate = vnDateTime(
      occurrenceDate,
      event.remindTime,
      daysLeft,
    );
    // Chưa đến giờ hẹn → bản PENDING do EventScheduleService quản lý
    if (Date.now() < scheduledDate.getTime()) return;
    // Sự kiện tạo / đổi lịch nhắc sau giờ hẹn của mốc này → mốc đã ở quá khứ, không gửi bù
    const scheduleChangedAt = event.scheduleChangedAt ?? event.createdAt;
    if (new Date(scheduleChangedAt).getTime() > scheduledDate.getTime()) return;

    // Khóa idempotency: mỗi (sự kiện, chu kỳ, mốc, kênh) chỉ gửi 1 lần — kể cả khi Admin xóa nhật ký
    const deliveryKey = (ch: string) =>
      `EVENT:${event.id}:${occurrenceDate}:${daysLeft}:${ch}`;
    const alreadySent = (ch: string) =>
      this.store.deliveredKeys.has(deliveryKey(ch)) ||
      this.store.notificationLogs.some(
        (l) =>
          l.eventId === event.id &&
          l.channel === ch &&
          l.sendStatus !== 'PENDING' &&
          l.occurrenceDate === occurrenceDate &&
          l.daysBefore === daysLeft,
      );
    const channelsToSend = this.preferences
      .getEnabledChannels(event)
      .filter((channel) => !alreadySent(channel));
    if (channelsToSend.length === 0) return;

    const targetEmail =
      event.userEmail ?? this.userDirectory.resolveUserEmail(event.userId);
    const notifTitle =
      daysLeft === 0
        ? `Đúng ngày hôm nay: ${event.title} (${event.recipientNameSnapshot})`
        : `Còn ${daysLeft} ngày: ${event.title} (${event.recipientNameSnapshot})`;
    const notifBody = `Đến giờ hẹn ${event.remindTime}! GiGi nhắc bạn chuẩn bị quà tặng và gửi lời chúc ý nghĩa cho ${event.recipientNameSnapshot}.`;
    const actionUrl = `/trang-chu?recipientId=${event.recipientId}`;
    const existingSuggestions = this.store.notificationLogs.find(
      (log) =>
        log.eventId === event.id &&
        log.sendStatus !== 'PENDING' &&
        log.occurrenceDate === occurrenceDate &&
        log.daysBefore === daysLeft &&
        Array.isArray(log.suggestedProducts),
    )?.suggestedProducts;
    const suggestedProducts =
      existingSuggestions ?? (await this.gifts.getEventGiftSuggestions(event));
    const actionLabel =
      suggestedProducts.length > 0 ? 'Xem gợi ý' : 'Xem chi tiết';

    // Mốc vừa đến giờ đã nằm ở quá khứ → remindersRemaining đã được trừ 1 cho lần gửi này
    const milestoneInfo = this.schedule.computeEventMilestones(event);
    let nextReminderAt = milestoneInfo.nextReminderAt;
    if (milestoneInfo.remindersRemaining === 0 && event.repeatYearly) {
      nextReminderAt = `Năm sau: ${this.schedule.getReminderCycle(event).nextReminderAt}`;
    }
    const snapshot = {
      title: notifTitle,
      body: notifBody,
      suggestedProducts,
      eventTitle: event.title,
      recipientName: event.recipientNameSnapshot,
      userNote: event.notes?.trim() || null,
      actionLabel,
      scheduledAt: scheduledDate.toISOString(),
      occurrenceDate,
      daysBefore: daysLeft,
      eventDate: occurrenceDate,
      remindMilestones: milestoneInfo.remindMilestones,
      remindersRemaining: milestoneInfo.remindersRemaining,
      totalReminders: milestoneInfo.totalReminders,
      nextReminderAt,
    };

    const shouldSendInApp =
      this.preferences.isInAppEnabled(event.userId) && !alreadySent('IN_APP');
    const inAppNotificationId = shouldSendInApp ? this.store.nextLogId() : null;

    for (const ch of channelsToSend) {
      this.store.deliveredKeys.add(deliveryKey(ch));

      let channelStatus: 'SENT' | 'FAILED' = 'SENT';
      let lastError: string | null = null;

      if (ch === 'EMAIL') {
        const emailRes = await this.emailSender.send({
          to: targetEmail,
          subject: `[GiftMatch Nhắc hẹn] ${notifTitle}`,
          html: generateReminderEmailHtml({
            recipientName: event.recipientNameSnapshot,
            eventTitle: event.title,
            daysLeft,
            eventDate: occurrenceDate,
            suggestedProducts,
            actionUrl,
          }),
        });
        if (!emailRes.success) {
          channelStatus = 'FAILED';
          lastError = emailRes.error ?? SMTP_FAILED_ERROR;
        }
      } else if (ch === 'WEB_PUSH') {
        const pushRes = await this.webPushSender.send(
          { userId: event.userId, email: targetEmail },
          {
            title: notifTitle,
            body: notifBody,
            url: inAppNotificationId
              ? `/thong-bao?notificationId=${inAppNotificationId}`
              : actionUrl,
            notificationId: inAppNotificationId ?? undefined,
          },
        );
        if (pushRes.sent === 0) {
          channelStatus = 'FAILED';
          lastError = describePushFailure(pushRes);
        }
      }

      const nowIso = new Date().toISOString();
      const fields = {
        ...snapshot,
        sendStatus: channelStatus,
        lastError,
        sentAt: nowIso,
      };
      // Bản PENDING của kênh này trở thành log gửi (giữ nguyên id)
      const pending = this.store.notificationLogs.find(
        (l) =>
          l.eventId === event.id &&
          l.channel === ch &&
          l.sendStatus === 'PENDING',
      );
      if (pending) {
        Object.assign(pending, fields);
      } else {
        this.store.notificationLogs.unshift({
          id: this.store.nextLogId(),
          userId: event.userId,
          eventId: event.id,
          targetEmail,
          category: 'REMINDER',
          iconType: 'GIGI_REMINDER',
          actionUrl,
          isMandatory: false,
          channel: ch,
          retryCount: 0,
          isRead: false,
          createdAt: nowIso,
          ...fields,
        });
      }
      this.logger.log(
        `[Send] Event #${event.id} · ${ch} · mốc ${daysLeft} ngày · ${channelStatus}`,
      );
    }

    // Thông báo IN-APP cho người dùng (duy nhất 1 lần mỗi mốc) — kiểm tra lại vì
    // vòng lặp trên đã gửi IN_APP nếu sự kiện chọn kênh này trong notifyChannels
    if (
      this.preferences.isInAppEnabled(event.userId) &&
      !alreadySent('IN_APP')
    ) {
      this.store.deliveredKeys.add(deliveryKey('IN_APP'));
      const nowIso = new Date().toISOString();
      this.store.notificationLogs.unshift({
        id: inAppNotificationId ?? this.store.nextLogId(),
        userId: event.userId,
        eventId: event.id,
        targetEmail,
        category: 'REMINDER',
        iconType: 'GIGI_REMINDER',
        actionUrl,
        isMandatory: false,
        sendStatus: 'SENT',
        channel: 'IN_APP',
        retryCount: 0,
        isRead: false,
        sentAt: nowIso,
        createdAt: nowIso,
        ...snapshot,
      });
    }
  }

  /**
   * Gửi ngay nhắc quà cho 1 sự kiện kèm 3 gợi ý từ SVC-2 catalog-service.
   * catalog-service tắt / timeout → vẫn gửi, trạng thái SENT_WITH_FALLBACK (Graceful Degradation).
   */
  async triggerManualReminder(
    eventId: number,
    simulation: CatalogFaultSimulation = {},
  ): Promise<NotificationRecord> {
    const event = this.store.findEvent(eventId);
    if (!event) {
      throw new NotFoundException({
        errorCode: 'EVENT_NOT_FOUND',
        message: `Không tìm thấy sự kiện #${eventId}`,
      });
    }

    const targetEmail =
      event.userEmail ?? this.userDirectory.resolveUserEmail(event.userId);
    const gifts = await this.gifts.fetchCatalogCandidates(simulation);
    const sendStatus: SendStatus = gifts.fallbackReason
      ? 'SENT_WITH_FALLBACK'
      : 'SENT';
    const suggestedProducts: SuggestedProduct[] =
      this.preferences.wantsGiftSuggestions(event.userId) ? gifts.products : [];

    const title = `Sắp đến ${event.title} (${event.recipientNameSnapshot})`;
    const notifBody =
      suggestedProducts.length > 0
        ? `Đừng quên chuẩn bị món quà ý nghĩa cho ${event.recipientNameSnapshot}. GiGi đã chọn sẵn ${suggestedProducts.length} gợi ý phù hợp!`
        : `Đừng quên chuẩn bị món quà ý nghĩa cho ${event.recipientNameSnapshot} vào ngày ${event.nextOccurrenceSolar}.`;
    const actionUrl = `/trang-chu?recipientId=${event.recipientId}`;
    const daysBefore = computeDaysRemaining(event.nextOccurrenceSolar);

    const createdRecords: NotificationRecord[] = [];
    const inAppNotificationId = this.store.nextLogId();
    const channels =
      event.notifyChannels && event.notifyChannels.length > 0
        ? event.notifyChannels
        : ['WEB_PUSH', 'EMAIL'];

    for (const channel of channels) {
      let channelStatus: SendStatus = sendStatus;
      let lastError: string | null = null;

      if (channel === 'EMAIL') {
        const emailRes = await this.emailSender.send({
          to: targetEmail,
          subject: `[GiftMatch Nhắc hẹn] ${title}`,
          html: generateReminderEmailHtml({
            recipientName: event.recipientNameSnapshot,
            eventTitle: event.title,
            daysLeft: Math.max(0, daysBefore),
            eventDate: event.nextOccurrenceSolar,
            suggestedProducts,
            actionUrl,
          }),
        });
        if (!emailRes.success) {
          channelStatus = 'FAILED';
          lastError = emailRes.error ?? SMTP_FAILED_ERROR;
        }
      } else if (channel === 'WEB_PUSH') {
        const pushRes = await this.webPushSender.send(
          { userId: event.userId, email: targetEmail },
          {
            title,
            body: notifBody,
            url: `/thong-bao?notificationId=${inAppNotificationId}`,
            notificationId: inAppNotificationId,
          },
        );
        if (pushRes.sent === 0 && pushRes.failed > 0) {
          channelStatus = 'FAILED';
          lastError = WEB_PUSH_GONE_ERROR;
        }
      }

      const nowIso = new Date().toISOString();
      const logRecord: NotificationRecord = {
        id: this.store.nextLogId(),
        userId: event.userId,
        eventId: event.id,
        eventTitle: event.title,
        recipientName: event.recipientNameSnapshot,
        targetEmail,
        title,
        body: notifBody,
        suggestedProducts,
        sendStatus: channelStatus,
        fallbackReason: gifts.fallbackReason,
        channel,
        category: 'REMINDER',
        iconType: 'GIGI_REMINDER',
        actionUrl,
        actionLabel: 'Xem gợi ý',
        isMandatory: false,
        isRead: false,
        lastError,
        occurrenceDate: event.nextOccurrenceSolar,
        daysBefore,
        scheduledAt: nowIso,
        sentAt: nowIso,
        createdAt: nowIso,
      };
      this.store.notificationLogs.unshift(logRecord);
      createdRecords.push(logRecord);
      this.logger.log(
        `[Manual] Event #${event.id} · ${channel} · ${channelStatus}${gifts.fallbackReason ? ' (fallback: catalog-service lỗi)' : ''}`,
      );
    }

    // Luôn tạo thêm thông báo IN-APP trong trung tâm thông báo của người dùng
    const milestoneInfo = this.schedule.computeEventMilestones(event);
    const nowIso = new Date().toISOString();
    const inAppRecord: NotificationRecord = {
      id: inAppNotificationId,
      userId: event.userId,
      eventId: event.id,
      eventTitle: event.title,
      recipientName: event.recipientNameSnapshot,
      targetEmail,
      title,
      body: notifBody,
      suggestedProducts,
      sendStatus: 'SENT',
      fallbackReason: null,
      channel: 'IN_APP',
      category: 'REMINDER',
      iconType: 'GIGI_REMINDER',
      actionUrl,
      actionLabel: 'Xem gợi ý',
      isMandatory: false,
      isRead: false,
      scheduledAt: nowIso,
      eventDate: milestoneInfo.eventDate,
      remindMilestones: milestoneInfo.remindMilestones,
      remindersRemaining: milestoneInfo.remindersRemaining,
      totalReminders: milestoneInfo.totalReminders,
      nextReminderAt: milestoneInfo.nextReminderAt,
      occurrenceDate: event.nextOccurrenceSolar,
      daysBefore,
      sentAt: nowIso,
      createdAt: nowIso,
    };
    this.store.notificationLogs.unshift(inAppRecord);
    createdRecords.push(inAppRecord);

    return createdRecords[0] ?? inAppRecord;
  }

  /** Quét thủ công: gửi nhắc cho các sự kiện đúng mốc hôm nay (hoặc tất cả nếu forceAll) */
  async triggerCronScan(options: CronScanOptions = {}) {
    let triggeredCount = 0;
    const createdLogs: NotificationRecord[] = [];

    for (const event of this.store.events) {
      if (!event.isActive) continue;

      const daysLeft = computeDaysRemaining(event.nextOccurrenceSolar);
      const isDue =
        this.preferences.getEffectiveMilestones(event).includes(daysLeft) ||
        options.forceAll;
      if (!isDue) continue;

      const targetEmail =
        event.userEmail ?? this.userDirectory.resolveUserEmail(event.userId);
      const gifts = await this.gifts.fetchCatalogCandidates({
        simulateFail: options.simulateFail,
        simulateDelayMs: options.simulateDelayMs,
      });
      const sendStatus: SendStatus = gifts.fallbackReason
        ? 'SENT_WITH_FALLBACK'
        : 'SENT';
      const suggestedProducts = this.preferences.wantsGiftSuggestions(
        event.userId,
      )
        ? gifts.products
        : [];

      const shownDays = daysLeft > 0 ? daysLeft : 0;
      const notifTitle = `Còn ${shownDays} ngày: ${event.title}`;
      const notifBody =
        suggestedProducts.length > 0
          ? `Đừng quên chuẩn bị món quà ý nghĩa cho ${event.recipientNameSnapshot}. GiGi đã chọn sẵn ${suggestedProducts.length} gợi ý phù hợp!`
          : `Đừng quên chuẩn bị món quà ý nghĩa cho ${event.recipientNameSnapshot} vào ngày ${event.nextOccurrenceSolar}.`;
      const actionUrl = `/trang-chu?recipientId=${event.recipientId}`;
      const channels =
        event.notifyChannels && event.notifyChannels.length > 0
          ? event.notifyChannels
          : ['WEB_PUSH', 'EMAIL'];

      for (const channel of channels) {
        let channelStatus: SendStatus = sendStatus;
        let lastError: string | null = null;

        if (channel === 'EMAIL') {
          const emailRes = await this.emailSender.send({
            to: targetEmail,
            subject: `[GiftMatch Nhắc hẹn] ${notifTitle}`,
            html: generateReminderEmailHtml({
              recipientName: event.recipientNameSnapshot,
              eventTitle: event.title,
              daysLeft: shownDays,
              eventDate: event.nextOccurrenceSolar,
              suggestedProducts,
              actionUrl,
            }),
          });
          if (!emailRes.success) {
            channelStatus = 'FAILED';
            lastError = emailRes.error ?? SMTP_FAILED_ERROR;
          }
        } else if (channel === 'WEB_PUSH') {
          const pushRes = await this.webPushSender.send(
            { userId: event.userId, email: targetEmail },
            { title: notifTitle, body: notifBody, url: actionUrl },
          );
          if (pushRes.sent === 0 && pushRes.failed > 0) {
            channelStatus = 'FAILED';
            lastError = WEB_PUSH_GONE_ERROR;
          }
        }

        const nowIso = new Date().toISOString();
        const logRecord: NotificationRecord = {
          id: this.store.nextLogId(),
          userId: event.userId,
          eventId: event.id,
          targetEmail,
          title: notifTitle,
          body: notifBody,
          suggestedProducts,
          sendStatus: channelStatus,
          fallbackReason: gifts.fallbackReason,
          channel,
          category: 'REMINDER',
          iconType: 'GIGI_REMINDER',
          actionUrl,
          actionLabel: 'Xem gợi ý',
          isMandatory: false,
          isRead: false,
          retryCount: 0,
          lastError,
          occurrenceDate: event.nextOccurrenceSolar,
          daysBefore: daysLeft,
          scheduledAt: nowIso,
          sentAt: nowIso,
          createdAt: nowIso,
        };
        this.store.notificationLogs.unshift(logRecord);
        createdLogs.push(logRecord);
        triggeredCount += 1;
      }
    }

    return {
      success: true,
      message: `Đã quét ${this.store.events.length} sự kiện, kích hoạt ${triggeredCount} thông báo nhắc lịch`,
      scannedEventsCount: this.store.events.length,
      triggeredCount,
      logsCreated: createdLogs.length,
    };
  }
}
