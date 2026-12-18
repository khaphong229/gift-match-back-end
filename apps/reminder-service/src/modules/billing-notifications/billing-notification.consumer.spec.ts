import { RabbitMqEnvelope } from '@app/common';
import { ReminderStore } from '../../core/reminder-store.service';
import { ReminderPersistence } from '../../database/reminder-persistence';
import {
  createReminderTestApp,
  ReminderTestApp,
} from '../../testing/reminder-test-app';
import {
  BillingNotificationConsumer,
  BillingNotificationPayload,
} from './billing-notification.consumer';

describe('BillingNotificationConsumer', () => {
  let app: ReminderTestApp;
  let consumer: BillingNotificationConsumer;
  let store: ReminderStore;
  let flush: jest.SpyInstance;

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

  beforeEach(async () => {
    app = await createReminderTestApp();
    consumer = app.get(BillingNotificationConsumer);
    store = app.get(ReminderStore);
    flush = jest.spyOn(
      app.moduleRef.get<ReminderPersistence>(ReminderPersistence),
      'flush',
    );
  });

  afterEach(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  it('should persist notification once and skip duplicate deliveries with same dedupeKey', async () => {
    const logsBefore = store.notificationLogs.length;

    const first = await consumer.handleEvent(envelope);
    const second = await consumer.handleEvent(envelope);

    expect(first.status).toBe('PROCESSED');
    expect(second).toEqual({ status: 'DUPLICATE_SKIPPED' });
    expect(store.notificationLogs).toHaveLength(logsBefore + 1);
    expect(store.notificationLogs[store.notificationLogs.length - 1]).toEqual(
      expect.objectContaining({
        id: first.notificationId,
        userId: 5,
        category: 'SYSTEM',
        sendStatus: 'SENT',
        channel: 'IN_APP',
      }),
    );
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it('should keep the notification when flushing to the database fails', async () => {
    flush.mockRejectedValueOnce(new Error('DB down'));

    const result = await consumer.handleEvent(envelope);

    expect(result.status).toBe('PROCESSED');
    expect(
      store.notificationLogs.some((log) => log.id === result.notificationId),
    ).toBe(true);
  });

  it('should reject poison payload missing title or userId so broker routes to DLQ', async () => {
    const logsBefore = store.notificationLogs.length;
    const badEnvelope: RabbitMqEnvelope<BillingNotificationPayload> = {
      ...envelope,
      eventId: 'evt-notify-bad',
      dedupeKey: 'svc4-notify:BAD',
      payload: { userId: 0, title: '   ', body: '' },
    };

    await expect(consumer.handleEvent(badEnvelope)).rejects.toThrow(
      'INVALID_BILLING_NOTIFICATION_FIELDS',
    );
    expect(store.notificationLogs).toHaveLength(logsBefore);
  });
});
