import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  RABBITMQ_QUEUES,
  RABBITMQ_ROUTING_KEYS,
  RabbitMqClientService,
  RabbitMqEnvelope,
} from '@app/common';
import type { NotificationRecord } from '../../common/types/reminder.types';
import { errorMessage } from '../../common/utils/type-guards.util';
import { ReminderStore } from '../../core/reminder-store.service';
import { ReminderPersistence } from '../../database/reminder-persistence';

export interface BillingNotificationPayload {
  userId: number;
  notificationType?: string;
  title: string;
  body: string;
  actionUrl?: string | null;
  actionLabel?: string | null;
}

export interface BillingNotificationResult {
  status: 'PROCESSED' | 'DUPLICATE_SKIPPED';
  notificationId?: number;
}

/** Tiền tố khóa chống xử lý trùng (lưu chung bảng notification_delivery_key) */
const BILLING_DEDUPE_PREFIX = 'BILLING_NOTIFY:';

/**
 * Nhận thông báo gói thành viên / giao dịch từ SVC-5 (Billing) qua RabbitMQ
 * (`billing.notification.dispatch`) hoặc HTTP nội bộ, lưu vào hộp thông báo của user.
 * Mỗi dedupeKey chỉ được xử lý 1 lần; payload hỏng → ném lỗi để broker chuyển sang DLQ.
 */
@Injectable()
export class BillingNotificationConsumer implements OnModuleInit {
  private readonly logger = new Logger(BillingNotificationConsumer.name);

  constructor(
    private readonly rabbitMq: RabbitMqClientService,
    private readonly store: ReminderStore,
    private readonly persistence: ReminderPersistence,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitMq.registerConsumer<BillingNotificationPayload>({
      queue: RABBITMQ_QUEUES.REMINDER_BILLING_NOTIFY,
      dlq: RABBITMQ_QUEUES.REMINDER_BILLING_NOTIFY_DLQ,
      routingKey: RABBITMQ_ROUTING_KEYS.BILLING_NOTIFICATION,
      prefetch: 10,
      handler: (envelope) => this.handleEvent(envelope).then(() => undefined),
    });
  }

  async handleEvent(
    envelope: RabbitMqEnvelope<BillingNotificationPayload>,
  ): Promise<BillingNotificationResult> {
    const payload = envelope.payload;
    if (!payload || typeof payload !== 'object') {
      throw new Error('INVALID_BILLING_NOTIFICATION_PAYLOAD');
    }

    const userId = Number(payload.userId);
    const title = typeof payload.title === 'string' ? payload.title.trim() : '';
    const body = typeof payload.body === 'string' ? payload.body.trim() : '';
    if (!Number.isInteger(userId) || userId <= 0 || !title || !body) {
      throw new Error(
        `INVALID_BILLING_NOTIFICATION_FIELDS (userId=${String(payload.userId)})`,
      );
    }

    const dedupeKey = `${BILLING_DEDUPE_PREFIX}${envelope.dedupeKey}`;
    if (this.store.deliveredKeys.has(dedupeKey)) {
      this.logger.log(
        `Skipped duplicate billing notification event ${envelope.dedupeKey} for userId=${userId}`,
      );
      return { status: 'DUPLICATE_SKIPPED' };
    }

    const nowIso = new Date().toISOString();
    const record: NotificationRecord = {
      id: this.store.nextLogId(),
      userId,
      title,
      body,
      category: 'SYSTEM',
      iconType: 'GIGI_HAPPY',
      actionUrl: payload.actionUrl ?? '/billing',
      actionLabel: payload.actionLabel ?? 'Xem gói thành viên',
      isMandatory: true,
      sendStatus: 'SENT',
      channel: 'IN_APP',
      isRead: false,
      sentAt: nowIso,
      createdAt: nowIso,
    };
    // Ghi khóa + log cùng lúc (đồng bộ) nên không có khe hở cho bản tin trùng chen vào
    this.store.deliveredKeys.add(dedupeKey);
    this.store.notificationLogs.push(record);

    // DB lỗi: dữ liệu vẫn nằm trong store và được ghi ở lần flush sau → không gỡ khóa để tránh tạo trùng
    await this.persistence
      .flush(`rabbitmq ${envelope.eventType}`)
      .catch((error: unknown) => {
        this.logger.error(
          `Flush billing notification #${record.id} thất bại: ${errorMessage(error)}`,
        );
      });

    this.logger.log(
      `Saved billing notification #${record.id} for userId=${userId}, dedupeKey=${envelope.dedupeKey}`,
    );
    return { status: 'PROCESSED', notificationId: record.id };
  }
}
