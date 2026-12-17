import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DEFAULT_DEMO_USER_ID } from '../../common/constants/reminder.constants';
import type { NotificationRecord } from '../../common/types/reminder.types';
import { paginate } from '../../common/utils/query.util';
import { vnDateTime } from '../../common/utils/vn-time.util';
import { NotificationPreferenceService } from '../../core/notification-preference.service';
import { ReminderStore } from '../../core/reminder-store.service';
import {
  NotificationCategoryFilter,
  QueryNotificationDto,
} from './dto/query-notification.dto';

/** Trung tâm thông báo IN_APP của người dùng (chuông thông báo trên Frontend) */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly store: ReminderStore,
    private readonly preferences: NotificationPreferenceService,
  ) {}

  /**
   * Chỉ trả thông báo IN_APP đã gửi thành công (SENT) — không lộ PENDING hay log lỗi Email/Web Push.
   * Người dùng tắt kênh In-App → danh sách rỗng; tắt "Gợi ý quà" → ẩn phần gợi ý.
   */
  list(query: QueryNotificationDto) {
    const uid = query.userId ? Number(query.userId) : DEFAULT_DEMO_USER_ID;
    const showGifts = this.preferences.wantsGiftSuggestions(uid);
    const visible = this.preferences.isInAppEnabled(uid)
      ? this.store.notificationLogs
          .filter(
            (n) =>
              n.userId === uid &&
              n.channel === 'IN_APP' &&
              n.sendStatus === 'SENT',
          )
          .map((n) => this.withEventDetails(n))
          .map((n) => (showGifts ? n : stripGiftSuggestions(n)))
      : [];

    let list = visible;
    if (query.category && query.category !== NotificationCategoryFilter.ALL) {
      list = list.filter((n) => n.category === query.category);
    }
    if (query.isRead !== undefined) {
      const readBool = String(query.isRead) === 'true';
      list = list.filter((n) => n.isRead === readBool);
    }

    const page = query.page ? Number(query.page) : 1;
    const limit = query.limit ? Number(query.limit) : 20;
    const countBy = (category: NotificationRecord['category']) =>
      visible.filter((n) => n.category === category).length;

    return {
      ...paginate(list, page, limit),
      unreadCount: visible.filter((n) => !n.isRead).length,
      categoryCounts: {
        ALL: visible.length,
        REMINDER: countBy('REMINDER'),
        COIN: countBy('COIN'),
        SYSTEM: countBy('SYSTEM'),
      },
    };
  }

  markAsRead(id: number, userId?: number): NotificationRecord {
    const notif = this.store.notificationLogs.find((n) => n.id === id);
    if (!notif) throw notFound(id);
    if (userId !== undefined) {
      this.logger.log(`Marked notification #${id} as read for user ${userId}`);
    }
    notif.isRead = true;
    notif.readAt = new Date().toISOString();
    return notif;
  }

  markAllAsRead(userId?: number) {
    const uid = userId ?? DEFAULT_DEMO_USER_ID;
    const nowIso = new Date().toISOString();
    let updatedCount = 0;
    for (const notif of this.store.notificationLogs) {
      if (notif.userId === uid && !notif.isRead) {
        notif.isRead = true;
        notif.readAt = nowIso;
        updatedCount += 1;
      }
    }
    return { success: true, updatedCount, unreadCount: 0 };
  }

  /** Rule 4xx: không cho xóa thông báo bảo mật / hệ thống bắt buộc (400 CANNOT_DELETE_MANDATORY_NOTIFICATION) */
  delete(id: number, userId?: number) {
    const uid = userId ?? 1;
    const item = this.store.notificationLogs.find(
      (n) => n.id === id && n.userId === uid,
    );
    if (!item) throw notFound(id);
    if (item.isMandatory) {
      throw new BadRequestException({
        errorCode: 'CANNOT_DELETE_MANDATORY_NOTIFICATION',
        message: 'Không thể xóa thông báo bảo mật và hệ thống bắt buộc.',
      });
    }
    this.store.removeLogs((n) => n === item);
    return { deleted: true, id: item.id };
  }

  /** Bổ sung giờ hẹn & ghi chú của sự kiện cho thông báo cũ chưa lưu các trường này */
  private withEventDetails(n: NotificationRecord): NotificationRecord {
    const event = n.eventId ? this.store.findEvent(n.eventId) : undefined;
    const scheduledAt =
      n.scheduledAt ??
      (event && n.occurrenceDate && typeof n.daysBefore === 'number'
        ? vnDateTime(
            n.occurrenceDate,
            event.remindTime,
            n.daysBefore,
          ).toISOString()
        : undefined);
    return {
      ...n,
      ...(scheduledAt ? { scheduledAt } : {}),
      userNote: n.userNote ?? event?.notes?.trim() ?? null,
    };
  }
}

function notFound(id: number): NotFoundException {
  return new NotFoundException({
    errorCode: 'NOTIFICATION_NOT_FOUND',
    message: `Không tìm thấy thông báo #${id}`,
  });
}

/** Bản sao thông báo đã bỏ phần gợi ý quà (khi người dùng tắt "Gợi ý quà tặng") */
export function stripGiftSuggestions(
  n: NotificationRecord,
): NotificationRecord {
  if (n.category !== 'REMINDER') return n;
  const body =
    n.body
      .split(/(?<=[.!?])\s+/u)
      .filter((sentence) => !/gợi ý|chọn sẵn/iu.test(sentence))
      .join(' ')
      .trim() || 'Đừng quên chuẩn bị lời chúc ý nghĩa cho dịp đặc biệt này.';
  return {
    ...n,
    body,
    suggestedProducts: [],
    actionLabel: n.actionLabel === 'Xem gợi ý' ? 'Xem chi tiết' : n.actionLabel,
  };
}
