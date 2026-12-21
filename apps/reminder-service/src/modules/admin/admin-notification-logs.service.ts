import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { NotificationRecord } from '../../common/types/reminder.types';
import { generateReminderEmailHtml } from '../../common/utils/email-template.util';
import { paginate } from '../../common/utils/query.util';
import { ReminderStore } from '../../core/reminder-store.service';
import { EmailSenderService } from '../delivery/email-sender.service';
import { WebPushSenderService } from '../delivery/web-push-sender.service';
import { EventScheduleService } from '../events/event-schedule.service';
import {
  QueryAdminNotificationLogDto,
  ResendNotificationDto,
  TestDispatchNotificationDto,
} from './dto/admin-notification-log.dto';
import { getLogReferenceTime } from './broadcast-run-id.util';

/**
 * Không còn email mặc định: trước đây thiếu email thì gửi tới 1 hộp thư thật cố định (gửi nhầm người).
 * Thiếu email → 400 TARGET_EMAIL_REQUIRED.
 */
function requireTargetEmail(email: string | null | undefined): string {
  const trimmed = email?.trim();
  if (!trimmed) {
    throw new BadRequestException({
      errorCode: 'TARGET_EMAIL_REQUIRED',
      message: 'Thiếu email nhận thông báo (targetEmail / customTargetEmail).',
    });
  }
  return trimmed;
}

/** Nhật ký gửi thông báo đa kênh cho Admin: xem, lọc, xóa, gửi lại, gửi thử */
@Injectable()
export class AdminNotificationLogsService {
  constructor(
    private readonly store: ReminderStore,
    private readonly schedule: EventScheduleService,
    private readonly emailSender: EmailSenderService,
    private readonly webPushSender: WebPushSenderService,
  ) {}

  list(query: QueryAdminNotificationLogDto) {
    this.schedule.ensureUpcomingPendingLogs();

    let list = this.store.notificationLogs.map((n) => {
      const event = n.eventId ? this.store.findEvent(n.eventId) : undefined;
      // Log đã gửi giữ snapshot tiến độ lúc gửi; chỉ PENDING hiển thị tiến độ live
      if (n.eventId && n.sendStatus === 'PENDING') {
        if (event) {
          const info = this.schedule.getReminderCycle(event);
          return {
            ...n,
            giftPrepared: event.giftPrepared ?? false,
            eventDate: info.eventDate,
            remindMilestones: info.remindMilestones,
            remindersRemaining: info.remindersRemaining,
            totalReminders: info.totalReminders,
            nextReminderAt: info.nextReminderAt,
          };
        }
      }
      return {
        ...n,
        giftPrepared: event ? (event.giftPrepared ?? false) : null,
        eventDate: n.eventDate ?? n.occurrenceDate ?? null,
      };
    });

    // Mới nhất lên đầu theo thời điểm gửi / dự kiến gửi
    list.sort(
      (a, b) =>
        new Date(getLogReferenceTime(b)).getTime() -
          new Date(getLogReferenceTime(a)).getTime() || b.id - a.id,
    );

    // Log gửi hàng loạt xem ở màn "Gửi hàng loạt", không trộn vào nhắc sự kiện
    const scope = query.scope ?? 'EVENT';
    if (scope === 'EVENT') list = list.filter((n) => !n.campaign);
    else if (scope === 'BROADCAST')
      list = list.filter((n) => Boolean(n.campaign));

    if (query.eventId) {
      list = list.filter((n) => n.eventId === Number(query.eventId));
    }
    if (query.channel && query.channel !== 'ALL') {
      list = list.filter((n) => n.channel === query.channel);
    }
    if (query.sendStatus && query.sendStatus !== 'ALL') {
      list = list.filter((n) => n.sendStatus === query.sendStatus);
    }
    if (query.search && query.search.trim() !== '') {
      const term = query.search.toLowerCase().trim();
      list = list.filter(
        (n) =>
          n.title.toLowerCase().includes(term) ||
          n.body.toLowerCase().includes(term) ||
          (n.targetEmail && n.targetEmail.toLowerCase().includes(term)),
      );
    }

    return paginate(
      list,
      query.page ? Number(query.page) : 1,
      query.limit ? Number(query.limit) : 20,
    );
  }

  /** Xóa 1 log; khóa idempotency vẫn giữ nên bộ quét không gửi lại mốc đã gửi */
  delete(id: number) {
    const log = this.store.notificationLogs.find((n) => n.id === id);
    if (!log) {
      throw new NotFoundException({
        errorCode: 'NOTIFICATION_NOT_FOUND',
        message: `Không tìm thấy nhật ký thông báo #${id}`,
      });
    }
    this.store.removeLogs((n) => n === log);
    return { deleted: true, id: log.id };
  }

  getEventSendHistory(eventId: number) {
    const event = this.store.findEvent(eventId);
    const items = this.store.notificationLogs
      .filter((l) => l.eventId === eventId && l.sendStatus !== 'PENDING')
      .sort(
        (a, b) =>
          new Date(getLogReferenceTime(b)).getTime() -
            new Date(getLogReferenceTime(a)).getTime() || b.id - a.id,
      )
      .map((l) => ({
        id: l.id,
        channel: l.channel,
        sendStatus: l.sendStatus,
        daysBefore: l.daysBefore ?? null,
        occurrenceDate: l.occurrenceDate ?? l.eventDate ?? null,
        scheduledAt: l.scheduledAt ?? null,
        sentAt: l.sentAt ?? l.createdAt,
        retryCount: l.retryCount ?? 0,
        lastError: l.lastError ?? null,
        targetEmail: l.targetEmail ?? null,
      }));
    return {
      eventId,
      eventTitle: event?.title ?? null,
      totalSent: items.length,
      items,
    };
  }

  /** Gửi lại thông báo lỗi (tăng retryCount, cập nhật trạng thái) */
  async resend(id: number, body: ResendNotificationDto = {}) {
    const notif = this.store.notificationLogs.find((n) => n.id === id);
    if (!notif) {
      throw new NotFoundException({
        errorCode: 'NOTIFICATION_LOG_NOT_FOUND',
        message: `Không tìm thấy nhật ký thông báo #${id}`,
      });
    }

    // Chỉ gửi lại bản ghi lỗi thật — gửi lại log SENT/PENDING sẽ gửi trùng cho người dùng
    if (notif.sendStatus !== 'FAILED') {
      throw new ConflictException({
        errorCode: 'NOTIFICATION_NOT_RESENDABLE',
        message: `Chỉ gửi lại được thông báo FAILED (nhật ký #${id} đang ${notif.sendStatus}).`,
        sendStatus: notif.sendStatus,
      });
    }

    const rawEmail = body.customTargetEmail || notif.targetEmail || null;
    const targetEmail =
      notif.channel === 'EMAIL' ? requireTargetEmail(rawEmail) : rawEmail;
    notif.targetEmail = targetEmail;
    notif.retryCount = (notif.retryCount || 0) + 1;

    let errorMessage: string | null = null;
    if (notif.channel === 'EMAIL') {
      const res = await this.emailSender.send({
        to: requireTargetEmail(targetEmail),
        subject: `[GiftMatch Nhắc hẹn] ${notif.title}`,
        html: generateReminderEmailHtml(this.resendEmailContent(notif)),
      });
      if (!res.success) errorMessage = res.error ?? 'Lỗi gửi email';
    } else if (notif.channel === 'WEB_PUSH') {
      const res = await this.webPushSender.send(
        { userId: notif.userId, email: targetEmail ?? undefined },
        {
          title: notif.title,
          body: notif.body,
          url: notif.actionUrl ?? undefined,
        },
      );
      if (res.sent === 0) {
        errorMessage =
          res.failed > 0
            ? 'Web Push subscription hết hạn hoặc không phản hồi (410 Gone)'
            : 'Chưa có thiết bị nào đăng ký nhận Web Push';
      }
    }

    const success = errorMessage === null;
    if (success) {
      notif.sendStatus = 'SENT';
      notif.sentAt = new Date().toISOString();
      notif.lastError = null;
    } else {
      notif.sendStatus = 'FAILED';
      notif.lastError = errorMessage;
    }
    return {
      success,
      message: success
        ? `Gửi lại thông báo thành công tới ${targetEmail ?? `người dùng #${notif.userId}`}`
        : `Gửi lại thông báo thất bại: ${errorMessage}`,
      log: notif,
    };
  }

  /**
   * BUG-055: email gửi lại phải giống email gốc (tên người nhận, tên sự kiện, số ngày còn lại, ngày diễn ra),
   * không lấy tiêu đề thông báo làm tên người nhận / cố định "còn 3 ngày".
   * Ưu tiên dữ liệu sự kiện hiện tại, sau đó tới snapshot lưu trong log.
   */
  private resendEmailContent(notif: NotificationRecord) {
    const event = notif.eventId
      ? this.store.findEvent(notif.eventId)
      : undefined;
    return {
      recipientName:
        event?.recipientNameSnapshot ?? notif.recipientName ?? 'Người thân',
      eventTitle: event?.title ?? notif.eventTitle ?? notif.title,
      daysLeft: Math.max(0, notif.daysBefore ?? 0),
      eventDate:
        notif.occurrenceDate ??
        event?.nextOccurrenceSolar ??
        new Date().toISOString().slice(0, 10),
      suggestedProducts: notif.suggestedProducts,
      actionUrl: notif.actionUrl ?? undefined,
    };
  }

  /**
   * Gửi thử THẬT 1 thông báo tới email / thiết bị Web Push (kiểm tra cấu hình SMTP & VAPID).
   * Không còn kịch bản lỗi giả lập: lỗi trong nhật ký luôn là lỗi thật (xem docs/postman/README cách tạo lỗi thật).
   */
  async testDispatch(dto: TestDispatchNotificationDto) {
    const targetEmail = requireTargetEmail(dto.targetEmail);
    let lastError: string | null = null;
    let sendStatus: NotificationRecord['sendStatus'] = 'SENT';
    if (dto.channel === 'EMAIL') {
      const res = await this.emailSender.send({
        to: targetEmail,
        subject: `[GiftMatch Test] ${dto.title}`,
        html: generateReminderEmailHtml({
          recipientName: 'Bạn (Tài khoản kiểm thử)',
          eventTitle: dto.title,
          daysLeft: 3,
          eventDate: new Date().toISOString().slice(0, 10),
          suggestedProducts: [
            {
              id: 101,
              name: 'Bộ quà Trà Thảo Mộc Thượng Hạng',
              price: 650000,
            },
            {
              id: 102,
              name: 'Khăn Lụa Tơ Tằm Bảo Lộc Cao Cấp',
              price: 890000,
            },
            { id: 103, name: 'Hộp Bánh Thơm Macaron Pháp', price: 320000 },
          ],
          actionUrl: dto.actionUrl || 'https://giftmatch.vn/trang-chu',
        }),
      });
      if (!res.success) {
        sendStatus = 'FAILED';
        lastError = res.error ?? 'Gửi email test thất bại';
      }
    } else if (dto.channel === 'WEB_PUSH') {
      const res = await this.webPushSender.send(
        { email: targetEmail },
        { title: dto.title, body: dto.body, url: dto.actionUrl },
      );
      if (res.sent === 0) {
        sendStatus = 'FAILED';
        lastError =
          res.failed > 0
            ? `Web push subscription không sẵn sàng hoặc đã hết hạn (mã ${res.lastStatusCode ?? 'không rõ'}).`
            : `Tài khoản ${targetEmail} chưa có thiết bị nào kích hoạt Web Push!`;
      }
    }
    const nowIso = new Date().toISOString();
    const newLog: NotificationRecord = {
      id: this.store.nextLogId(),
      userId: 1,
      targetEmail,
      title: dto.title,
      body: dto.body,
      category: 'REMINDER',
      iconType: 'GIGI_REMINDER',
      actionUrl: dto.actionUrl || '/trang-chu',
      actionLabel: dto.actionLabel || 'Xem ngay',
      isMandatory: false,
      sendStatus,
      channel: dto.channel,
      retryCount: 0,
      lastError,
      fallbackReason: null,
      isRead: false,
      scheduledAt: nowIso,
      sentAt: sendStatus === 'FAILED' ? null : nowIso,
      createdAt: nowIso,
    };
    this.store.notificationLogs.unshift(newLog);

    return {
      success: sendStatus === 'SENT',
      message:
        sendStatus === 'SENT'
          ? `Gửi thử nghiệm thành công tới ${targetEmail}`
          : `Gửi thử nghiệm thất bại: ${lastError}`,
      log: newLog,
    };
  }
}
