import { Injectable, Logger } from '@nestjs/common';
import { BILLING_FALLBACK_REASON } from '../../common/constants/reminder.constants';
import { getVnDateStr, vnDateTime } from '../../common/utils/vn-time.util';
import { NotificationPreferenceService } from '../../core/notification-preference.service';
import { ReminderStore } from '../../core/reminder-store.service';
import { ChannelDispatcherService } from '../delivery/channel-dispatcher.service';
import { BillingCheckinClient } from '../integrations/billing-checkin.client';
import { UserDirectoryService } from '../integrations/user-directory.service';
import { ConfigService } from '@nestjs/config';
import type { ReminderConfig } from '../../config/reminder-config.type';

/**
 * Nhắc điểm danh nhận Xu GiGi hằng ngày vào giờ người dùng chọn (mặc định 21:00 giờ VN),
 * gửi In-app, Email, Web Push (theo kênh đang bật), mỗi ngày 1 lần.
 * Chỉ nhắc người CHƯA điểm danh (hỏi billing-service theo lô);
 * billing-service không phản hồi → vẫn nhắc, ghi chú ở fallbackReason (Graceful Degradation).
 */
@Injectable()
export class CheckinReminderService {
  private readonly logger = new Logger(CheckinReminderService.name);

  constructor(
    private readonly store: ReminderStore,
    private readonly preferences: NotificationPreferenceService,
    private readonly userDirectory: UserDirectoryService,
    private readonly billing: BillingCheckinClient,
    private readonly dispatcher: ChannelDispatcherService,
    private readonly configService: ConfigService<ReminderConfig, true>,
  ) {}

  async runDailyCheckinReminder(): Promise<void> {
    const todayVn = getVnDateStr();
    const nowMs = Date.now();

    const dueUsers = this.userDirectory
      .getBroadcastUserIds()
      .filter((userId) => {
        if (!this.preferences.isCheckinReminderEnabled(userId)) return false;
        if (this.store.checkinSkippedByDate.get(todayVn)?.has(userId)) {
          return false;
        }
        const remindAt = vnDateTime(
          todayVn,
          this.preferences.getCheckinRemindTime(userId),
        );
        if (nowMs < remindAt.getTime()) return false;
        if (this.preferences.isChangedAfter(userId, 'checkin', remindAt)) {
          return false;
        }
        return this.preferences
          .getBroadcastChannels(userId)
          .some((ch) => !this.isCheckinReminderSent(userId, todayVn, ch));
      });
    if (dueUsers.length === 0) return;

    const checkedIn = await this.billing.fetchCheckedInUserIds(dueUsers);
    const fallbackReason = checkedIn === null ? BILLING_FALLBACK_REASON : null;

    for (const userId of dueUsers) {
      if (checkedIn?.has(userId)) {
        const skipped =
          this.store.checkinSkippedByDate.get(todayVn) ?? new Set<number>();
        skipped.add(userId);
        this.store.checkinSkippedByDate.set(todayVn, skipped);
        continue;
      }
      await this.sendCheckinReminder({
        userId,
        todayVn,
        scheduledAt: vnDateTime(
          todayVn,
          this.preferences.getCheckinRemindTime(userId),
        ),
        fallbackReason,
      });
    }
  }

  private isCheckinReminderSent(
    userId: number,
    dateVn: string,
    channel: string,
  ): boolean {
    if (
      this.store.deliveredKeys.has(checkinDeliveryKey(dateVn, userId, channel))
    ) {
      return true;
    }
    return this.store.notificationLogs.some(
      (l) =>
        l.userId === userId &&
        l.campaign === 'DAILY_CHECKIN' &&
        l.occurrenceDate === dateVn &&
        l.channel === channel &&
        l.sendStatus !== 'PENDING',
    );
  }

  /** Gửi nhắc điểm danh hôm nay cho 1 người dùng qua các kênh chưa gửi */
  private async sendCheckinReminder(params: {
    userId: number;
    todayVn: string;
    scheduledAt: Date;
    fallbackReason: string | null;
  }): Promise<void> {
    const { userId, todayVn } = params;
    const targetEmail = this.userDirectory.resolveUserEmail(userId);
    const title = 'Nhắc điểm danh nhận Xu GiGi';
    const body = params.fallbackReason
      ? 'Nếu hôm nay bạn chưa điểm danh, hãy điểm danh trước 23:59 để duy trì chuỗi và nhận Xu GiGi mỗi ngày.'
      : 'Hôm nay bạn chưa điểm danh! Điểm danh trước 23:59 để duy trì chuỗi và nhận Xu GiGi mỗi ngày.';
    const actionUrl = '/vi-xu';
    const { appUrl } = this.configService.get('app', { infer: true });
    const remindTime = this.preferences.getCheckinRemindTime(userId);

    for (const channel of this.preferences.getBroadcastChannels(userId)) {
      if (this.isCheckinReminderSent(userId, todayVn, channel)) continue;
      this.store.deliveredKeys.add(
        checkinDeliveryKey(todayVn, userId, channel),
      );
      const result = await this.dispatcher.dispatch({
        userId,
        channel,
        targetEmail,
        push: { title, body, url: actionUrl },
        email: {
          subject: '[GiftMatch] Nhắc điểm danh nhận Xu GiGi hôm nay',
          html: `<h2>${title}</h2><p>${body}</p><a href="${appUrl}/vi-xu">Điểm danh ngay</a>`,
        },
      });
      // Billing không phản hồi chỉ ghi chú ở fallbackReason; kênh gửi được vẫn là SENT
      const sendStatus = channel === 'IN_APP' ? 'SENT' : result.status;
      const nowIso = new Date().toISOString();
      this.store.notificationLogs.unshift({
        id: this.store.nextLogId(),
        userId,
        campaign: 'DAILY_CHECKIN',
        targetEmail,
        title,
        body,
        category: 'COIN',
        iconType: 'GIGI_COIN',
        actionUrl,
        actionLabel: 'Điểm danh',
        isMandatory: false,
        sendStatus,
        channel,
        retryCount: 0,
        isRead: false,
        lastError: result.lastError,
        fallbackReason: params.fallbackReason,
        occurrenceDate: todayVn,
        eventDate: todayVn,
        remindMilestones: `Hằng ngày lúc ${remindTime}`,
        scheduledAt: params.scheduledAt.toISOString(),
        sentAt: nowIso,
        createdAt: nowIso,
      });
      this.logger.log(
        `[Checkin] userId=${userId} · ${channel} · ${sendStatus}`,
      );
    }
  }
}

/** Khóa idempotency nhắc điểm danh: 1 người / 1 ngày / 1 kênh */
function checkinDeliveryKey(dateVn: string, userId: number, channel: string) {
  return `DAILY_CHECKIN:${dateVn}:${userId}:${channel}`;
}
