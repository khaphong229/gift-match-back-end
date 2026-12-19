import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ADMIN_BROADCAST_BATCH_SIZE,
  ADMIN_BROADCAST_CATCH_UP_MS,
  ADMIN_BROADCAST_CHANNELS,
  ADMIN_BROADCAST_PAST_GRACE_MS,
} from '../../common/constants/reminder.constants';
import type {
  AdminBroadcastRecord,
  ChannelDispatchResult,
  NotificationRecord,
} from '../../common/types/reminder.types';
import { errorMessage, escapeHtml } from '../../common/utils/type-guards.util';
import {
  formatVnDateTime,
  getVnDateStr,
  vnDateTime,
} from '../../common/utils/vn-time.util';
import type { ReminderConfig } from '../../config/reminder-config.type';
import { ReminderStore } from '../../core/reminder-store.service';
import { ChannelDispatcherService } from '../delivery/channel-dispatcher.service';
import { UserDirectoryService } from '../integrations/user-directory.service';
import {
  buildBroadcastRunId,
  filterRunLogs,
  parseBroadcastRunId,
} from './broadcast-run-id.util';
import { CreateAdminBroadcastDto } from './dto/admin-notification-log.dto';

/** Thông báo hàng loạt do Admin tạo: lên lịch, đến giờ gửi cho toàn bộ người dùng qua 3 kênh */
@Injectable()
export class AdminBroadcastService {
  private readonly logger = new Logger(AdminBroadcastService.name);
  private sequence = 0;

  constructor(
    private readonly store: ReminderStore,
    private readonly userDirectory: UserDirectoryService,
    private readonly dispatcher: ChannelDispatcherService,
    private readonly configService: ConfigService<ReminderConfig, true>,
  ) {}

  /**
   * Rule 4xx: nội dung không rỗng (INVALID_BROADCAST_CONTENT), ngày tồn tại (INVALID_CALENDAR_DATE),
   * giờ nhắc không ở quá khứ (INVALID_BROADCAST_SCHEDULE).
   * Không tải được danh sách người dùng từ user-service → 503 (không thể biết gửi cho ai).
   */
  async create(body: CreateAdminBroadcastDto) {
    const title = body.title.trim();
    const message = body.body.trim();
    if (!title || !message) {
      throw new BadRequestException({
        errorCode: 'INVALID_BROADCAST_CONTENT',
        message: 'Tiêu đề và mô tả không được để trống.',
      });
    }
    const scheduledAt = vnDateTime(body.date, body.remindTime);
    if (
      Number.isNaN(scheduledAt.getTime()) ||
      getVnDateStr(scheduledAt) !== body.date
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_CALENDAR_DATE',
        message: `Ngày ${body.date} không tồn tại.`,
      });
    }
    if (scheduledAt.getTime() < Date.now() - ADMIN_BROADCAST_PAST_GRACE_MS) {
      throw new BadRequestException({
        errorCode: 'INVALID_BROADCAST_SCHEDULE',
        message: 'Thời gian nhắc phải là hiện tại hoặc trong tương lai.',
      });
    }

    await this.userDirectory.refresh(true);
    const targetUsers = this.userDirectory.getBroadcastUserIds().length;
    if (targetUsers === 0) {
      throw new ServiceUnavailableException({
        errorCode: 'USER_DIRECTORY_UNAVAILABLE',
        message:
          'Không thể tạo thông báo vì chưa tải được danh sách người dùng từ user-service.',
      });
    }

    const record: AdminBroadcastRecord = {
      id: `${Date.now()}-${++this.sequence}`,
      title,
      body: message,
      date: body.date,
      remindTime: body.remindTime,
      scheduledAt: scheduledAt.toISOString(),
      createdAt: new Date().toISOString(),
    };
    this.store.adminBroadcasts.set(record.id, record);
    const runId = `ADMIN_CUSTOM:${record.id}`;

    const isDue = scheduledAt.getTime() <= Date.now();
    let failedDeliveries = 0;
    if (isDue) {
      await this.send(record);
      failedDeliveries = filterRunLogs(
        this.store.notificationLogs,
        runId,
      ).filter((l) => l.sendStatus === 'FAILED').length;
    }

    return {
      success: true,
      message: isDue
        ? `Đã gửi thông báo cho ${targetUsers} người dùng qua 3 kênh.`
        : `Đã lên lịch gửi lúc ${formatVnDateTime(scheduledAt)} cho ${targetUsers} người dùng qua 3 kênh.`,
      runId,
      scheduledAt: record.scheduledAt,
      targetUsers,
      totalDeliveries: targetUsers * ADMIN_BROADCAST_CHANNELS.length,
      failedDeliveries,
    };
  }

  /** Cron: gửi các thông báo hàng loạt đã đến giờ hẹn (bỏ qua nếu quá 24h) */
  async runDueBroadcasts(): Promise<void> {
    const nowMs = Date.now();
    for (const record of this.store.adminBroadcasts.values()) {
      const dueAt = new Date(record.scheduledAt).getTime();
      if (nowMs < dueAt || nowMs - dueAt > ADMIN_BROADCAST_CATCH_UP_MS) {
        continue;
      }
      await this.send(record);
    }
  }

  /** Xóa nhật ký 1 đợt gửi (và hủy lịch nếu là thông báo Admin) — không gửi lại các mốc đã qua */
  deleteRun(runId: string) {
    const run = parseBroadcastRunId(runId);
    if (run.broadcastId) this.store.adminBroadcasts.delete(run.broadcastId);
    for (const key of this.store.deliveredKeys) {
      if (key.startsWith(`${runId}:`)) {
        this.store.deliveredKeys.delete(key);
      }
    }
    const deletedCount = this.store.removeLogs(
      (l) => buildBroadcastRunId(l) === runId,
    );
    return { deleted: true, runId, deletedCount };
  }

  /** Gửi tới mọi người dùng chưa nhận, đủ 3 kênh, theo lô song song */
  private async send(record: AdminBroadcastRecord): Promise<void> {
    const runId = `ADMIN_CUSTOM:${record.id}`;
    const actionUrl = '/trang-chu';
    const { appUrl } = this.configService.get('app', { infer: true });
    const emailHtml = `<h2>${escapeHtml(record.title)}</h2><p>${escapeHtml(record.body).replace(/\r?\n/g, '<br>')}</p><p><a href="${escapeHtml(new URL(actionUrl, appUrl).toString())}">Xem chi tiết</a></p>`;

    // Đánh dấu trước khi gửi → nhịp cron chạy song song không gửi trùng
    const pending: Array<{ userId: number; channel: string }> = [];
    for (const userId of this.userDirectory.getBroadcastUserIds()) {
      for (const channel of ADMIN_BROADCAST_CHANNELS) {
        const key = `${runId}:${userId}:${channel}`;
        if (this.store.deliveredKeys.has(key)) continue;
        this.store.deliveredKeys.add(key);
        pending.push({ userId, channel });
      }
    }

    for (
      let offset = 0;
      offset < pending.length;
      offset += ADMIN_BROADCAST_BATCH_SIZE
    ) {
      const batchLogs = await Promise.all(
        pending
          .slice(offset, offset + ADMIN_BROADCAST_BATCH_SIZE)
          .map(async ({ userId, channel }): Promise<NotificationRecord> => {
            const email = this.userDirectory.resolveUserEmail(userId);
            let result: ChannelDispatchResult;
            try {
              result = await this.dispatcher.dispatch({
                userId,
                channel,
                targetEmail: email,
                push: {
                  title: record.title,
                  body: record.body,
                  url: actionUrl,
                },
                email: {
                  subject: `[GiftMatch] ${record.title}`,
                  html: emailHtml,
                },
              });
            } catch (error: unknown) {
              const lastError = errorMessage(error);
              this.logger.error(
                `[AdminBroadcast] run=${runId} userId=${userId} channel=${channel}: ${lastError}`,
              );
              result = { status: 'FAILED', lastError };
            }
            const attemptAt = new Date().toISOString();
            return {
              id: this.store.nextLogId(),
              userId,
              targetEmail: email || null,
              title: record.title,
              body: record.body,
              category: 'SYSTEM',
              iconType: 'GIGI_HAPPY',
              actionUrl,
              actionLabel: 'Xem chi tiết',
              isMandatory: false,
              sendStatus: result.status,
              channel,
              lastError: result.lastError,
              isRead: false,
              campaign: 'ADMIN_CUSTOM',
              broadcastId: record.id,
              occurrenceDate: record.date,
              scheduledAt: record.scheduledAt,
              sentAt: attemptAt,
              createdAt: attemptAt,
            };
          }),
      );
      this.store.notificationLogs.unshift(...batchLogs.reverse());
    }
    if (pending.length > 0) {
      this.logger.log(
        `[AdminBroadcast] run=${runId} đã gửi ${pending.length} lượt (${ADMIN_BROADCAST_CHANNELS.length} kênh)`,
      );
    }
  }
}
