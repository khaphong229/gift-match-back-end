import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  RABBITMQ_QUEUES,
  RABBITMQ_ROUTING_KEYS,
  RabbitMqClientService,
  RabbitMqEnvelope,
} from '@app/common';
import { ReminderPersistenceService } from './reminder-persistence.service';
import type { NotificationRecord } from './reminder.controller';

export interface BillingNotificationPayload {
  userId: number;
  notificationType?: string;
  title: string;
  body: string;
  actionUrl?: string | null;
  actionLabel?: string | null;
}

@Injectable()
export class BillingNotificationConsumer implements OnModuleInit {
  private readonly logger = new Logger(BillingNotificationConsumer.name);

  constructor(
    private readonly rabbitMq: RabbitMqClientService,
    private readonly persistence: ReminderPersistenceService,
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
  ): Promise<{
    status: 'PROCESSED' | 'DUPLICATE_SKIPPED';
    notificationId?: number;
  }> {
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

    const claimed = await this.persistence.claimProcessedEvent(
      envelope.dedupeKey,
      envelope.eventType,
    );
    if (!claimed) {
      this.logger.log(
        `Skipped duplicate billing notification event ${envelope.dedupeKey} for userId=${userId}`,
      );
      return { status: 'DUPLICATE_SKIPPED' };
    }

    const nowIso = new Date().toISOString();
    try {
      const notificationId = await this.persistence.allocateNotificationLogId();
      const record: NotificationRecord = {
        id: notificationId,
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
      await this.persistence.saveNotificationLog(record);

      this.logger.log(
        `Saved billing notification #${notificationId} for userId=${userId}, dedupeKey=${envelope.dedupeKey}`,
      );
      return { status: 'PROCESSED', notificationId };
    } catch (error: unknown) {
      await this.persistence.releaseProcessedEvent(envelope.dedupeKey);
      throw error;
    }
  }
}
