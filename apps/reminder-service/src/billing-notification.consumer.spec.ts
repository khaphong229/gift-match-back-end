import { RabbitMqClientService, RabbitMqEnvelope } from '@app/common';
import {
  BillingNotificationConsumer,
  BillingNotificationPayload,
} from './billing-notification.consumer';
import { ReminderPersistenceService } from './reminder-persistence.service';

describe('BillingNotificationConsumer', () => {
  let rabbitMq: RabbitMqClientService;
  let seenKeys: Set<string>;
  let saveNotificationLog: jest.Mock;
  let consumer: BillingNotificationConsumer;

  beforeEach(() => {
    rabbitMq = new RabbitMqClientService();
    seenKeys = new Set<string>();
    saveNotificationLog = jest.fn().mockResolvedValue(undefined);

    const mockPersistence = {
      claimProcessedEvent: jest.fn((key: string) => {
        if (seenKeys.has(key)) return Promise.resolve(false);
        seenKeys.add(key);
        return Promise.resolve(true);
      }),
      releaseProcessedEvent: jest.fn((key: string) => {
        seenKeys.delete(key);
        return Promise.resolve();
      }),
      allocateNotificationLogId: jest.fn().mockResolvedValue(501),
      saveNotificationLog,
    } as unknown as ReminderPersistenceService;

    consumer = new BillingNotificationConsumer(rabbitMq, mockPersistence);
  });

  it('should persist notification once and skip duplicate deliveries with same dedupeKey', async () => {
    const envelope: RabbitMqEnvelope<BillingNotificationPayload> = {
      eventId: 'evt-notify-1',
      eventType: 'SVC4_BILLING_NOTIFICATION',
      dedupeKey: 'svc4-notify:GM20261215',
      correlationId: 'req-99',
      occurredAt: '2026-12-15T10:00:00.000Z',
      payload: {
        userId: 5,
        notificationType: 'VIP_ACTIVATED',
        title: 'Nâng cấp gói PLUS thành công',
        body: 'Bạn đã mở khóa tối đa 50 hồ sơ người nhận quà.',
      },
    };

    const first = await consumer.handleEvent(envelope);
    const second = await consumer.handleEvent(envelope);

    expect(first).toEqual({ status: 'PROCESSED', notificationId: 501 });
    expect(second).toEqual({ status: 'DUPLICATE_SKIPPED' });
    expect(saveNotificationLog).toHaveBeenCalledTimes(1);
    expect(saveNotificationLog).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 501,
        userId: 5,
        sendStatus: 'SENT',
        channel: 'IN_APP',
      }),
    );
  });

  it('should reject poison payload missing title or userId so broker routes to DLQ', async () => {
    const badEnvelope: RabbitMqEnvelope<BillingNotificationPayload> = {
      eventId: 'evt-notify-bad',
      eventType: 'SVC4_BILLING_NOTIFICATION',
      dedupeKey: 'svc4-notify:BAD',
      occurredAt: '2026-12-15T10:00:00.000Z',
      payload: {
        userId: 0,
        title: '   ',
        body: '',
      },
    };

    await expect(consumer.handleEvent(badEnvelope)).rejects.toThrow(
      'INVALID_BILLING_NOTIFICATION_FIELDS',
    );
    expect(saveNotificationLog).not.toHaveBeenCalled();
  });
});
