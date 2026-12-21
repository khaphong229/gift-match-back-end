import type { ReminderEventRecord } from '../../common/types/reminder.types';
import {
  createReminderTestApp,
  fakeHttpResult,
  ReminderTestApp,
  vn,
} from '../../testing/reminder-test-app';
import { AdminNotificationLogsService } from '../admin/admin-notification-logs.service';
import { GiftSuggestionClient } from '../integrations/gift-suggestion.client';
import { NotificationsService } from '../notifications/notifications.service';
import { ReminderSchedulerService } from '../scheduler/reminder-scheduler.service';
import { NotificationSettingsService } from '../settings/notification-settings.service';
import { EventReminderService } from './event-reminder.service';
import { EventsService } from './events.service';

describe('EventReminderService (gửi nhắc theo lịch & thủ công)', () => {
  let app: ReminderTestApp;
  let events: EventsService;
  let scheduler: ReminderSchedulerService;
  let adminLogs: AdminNotificationLogsService;

  beforeEach(async () => {
    jest.useFakeTimers({
      now: vn('2026-11-29T09:00:00'),
      doNotFake: ['nextTick', 'setImmediate'],
    });
    app = await createReminderTestApp();
    events = app.get(EventsService);
    scheduler = app.get(ReminderSchedulerService);
    adminLogs = app.get(AdminNotificationLogsService);
  });

  afterEach(async () => {
    await app.close();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const createTodayEvent = () =>
    events.create({
      userId: 5,
      recipientId: 0,
      recipientNameSnapshot: 'Mẹ',
      title: 'Sinh nhật test 10h',
      eventType: 'BIRTHDAY',
      calendarType: 'SOLAR',
      eventDay: 29,
      eventMonth: 11,
      repeatYearly: true,
      remindDaysBefore: [3, 1, 0],
      remindTime: '10:00',
      notifyChannels: ['EMAIL'],
    });

  const emailLogsOf = (eventId: number) =>
    adminLogs
      .list({ eventId, limit: 1000 })
      .items.filter((l) => l.channel === 'EMAIL');

  it('should send exactly at configured time once and then schedule next year', async () => {
    const created = await createTodayEvent();

    const before = emailLogsOf(created.id);
    expect(before).toHaveLength(1);
    expect(before[0]?.sendStatus).toBe('PENDING');
    expect(before[0]?.scheduledAt).toBe(
      vn('2026-11-29T10:00:00').toISOString(),
    );

    jest.setSystemTime(vn('2026-11-29T09:59:00'));
    await scheduler.runScheduledReminderScan();
    expect(emailLogsOf(created.id).some((l) => l.sendStatus === 'SENT')).toBe(
      false,
    );

    jest.setSystemTime(vn('2026-11-29T10:00:30'));
    await scheduler.runScheduledReminderScan();
    await scheduler.runScheduledReminderScan();

    const after = emailLogsOf(created.id);
    expect(after.filter((l) => l.sendStatus === 'SENT')).toHaveLength(1);
    const pending = after.filter((l) => l.sendStatus === 'PENDING');
    expect(pending).toHaveLength(1);
    expect(pending[0]?.scheduledAt?.startsWith('2027-11-')).toBe(true);
  }, 20000);

  it('should mark an overdue pending reminder as MISSED and never send it', async () => {
    jest.setSystemTime(vn('2026-11-29T09:00:00'));
    const created = await createTodayEvent();
    const pendingBefore = emailLogsOf(created.id).find(
      (log) => log.sendStatus === 'PENDING',
    );
    expect(pendingBefore).toBeDefined();

    jest.setSystemTime(vn('2026-11-29T10:06:01'));
    await scheduler.runScheduledReminderScan();

    const logs = emailLogsOf(created.id);
    expect(logs.some((log) => log.sendStatus === 'SENT')).toBe(false);
    expect(logs.some((log) => log.sendStatus === 'MISSED')).toBe(true);
    expect(logs.find((log) => log.sendStatus === 'MISSED')?.lastError).toBe(
      'REMINDER_TIME_PASSED',
    );
  });

  it('should remind daily and move next reminder to the following day after each send', async () => {
    const created = await events.create({
      userId: 5,
      recipientId: 0,
      recipientNameSnapshot: 'Mẹ',
      title: 'Kỷ niệm 3 ngày tới',
      eventType: 'ANNIVERSARY',
      calendarType: 'SOLAR',
      eventDay: 2,
      eventMonth: 12,
      repeatYearly: true,
      remindDaysBefore: [3, 2, 1, 0],
      remindTime: '10:00',
      notifyChannels: ['EMAIL'],
    });

    const first = emailLogsOf(created.id).find(
      (l) => l.sendStatus === 'PENDING',
    );
    expect(first?.totalReminders).toBe(4);
    expect(first?.remindersRemaining).toBe(4);
    expect(first?.scheduledAt).toBe(vn('2026-11-29T10:00:00').toISOString());

    jest.setSystemTime(vn('2026-11-29T10:00:30'));
    await scheduler.runScheduledReminderScan();

    const sent = emailLogsOf(created.id).filter((l) => l.sendStatus === 'SENT');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.daysBefore).toBe(3);
    expect(sent[0]?.remindersRemaining).toBe(3);

    const next = emailLogsOf(created.id).find(
      (l) => l.sendStatus === 'PENDING',
    );
    expect(next?.scheduledAt).toBe(vn('2026-11-30T10:00:00').toISOString());
    expect(next?.daysBefore).toBe(2);
    expect(next?.remindersRemaining).toBe(3);

    const history = adminLogs.getEventSendHistory(created.id);
    expect(history.items.map((h) => h.channel).sort()).toEqual([
      'EMAIL',
      'IN_APP',
    ]);
  }, 20000);

  it('should request event gift suggestions from Matching with recipient context', async () => {
    app.http.mockResolvedValue(
      fakeHttpResult(
        {
          id: 'matching-session-1',
          recommendations: [
            { productId: 42, productName: 'Trà sen', price: 300000 },
          ],
        },
        'matching-service',
      ),
    );
    const event: ReminderEventRecord = {
      id: 501,
      userId: 5,
      recipientId: 1,
      recipientNameSnapshot: 'Mẹ',
      recipientRelationship: 'Gia đình',
      title: 'Sinh nhật Mẹ',
      eventType: 'BIRTHDAY',
      calendarType: 'SOLAR',
      eventDay: 29,
      eventMonth: 11,
      repeatYearly: true,
      nextOccurrenceSolar: '2026-11-29',
      remindDaysBefore: [0],
      remindTime: '10:00',
      notifyChannels: ['IN_APP'],
      isActive: true,
      notes: 'Thích trà sen',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    };

    const suggestions = await app
      .get(GiftSuggestionClient)
      .getEventGiftSuggestions(event);

    const calls = app.http.mock.calls as Array<[{ serviceName: string }]>;
    const matchingRequest = calls.find(
      ([r]) => r.serviceName === 'matching-service',
    )?.[0];
    expect(matchingRequest).toEqual(
      expect.objectContaining({
        method: 'POST',
        url: expect.stringContaining('/api/v1/matching/sessions') as unknown,
        body: expect.objectContaining({
          userId: 5,
          recipientId: 1,
          relationship: 'PARENT',
          occasionSlug: 'sinh-nhat',
          useCoinBoost: false,
        }) as unknown,
      }),
    );
    expect(suggestions).toEqual([{ id: 42, name: 'Trà sen', price: 300000 }]);
  });

  it('should fall back to catalog candidates when Matching times out', async () => {
    app.http.mockImplementation((req: { serviceName: string }) =>
      req.serviceName === 'catalog-service'
        ? Promise.resolve(
            fakeHttpResult(
              { items: [{ id: 7, name: 'Khăn lụa', price: 450000 }] },
              'catalog-service',
            ),
          )
        : Promise.reject(new Error('matching timeout')),
    );
    const event: ReminderEventRecord = {
      id: 502,
      userId: 5,
      recipientId: 1,
      recipientNameSnapshot: 'Mẹ',
      recipientRelationship: 'Gia đình',
      title: 'Sinh nhật Mẹ',
      eventType: 'BIRTHDAY',
      calendarType: 'SOLAR',
      eventDay: 29,
      eventMonth: 11,
      repeatYearly: true,
      nextOccurrenceSolar: '2026-11-29',
      remindDaysBefore: [0],
      remindTime: '10:00',
      notifyChannels: ['IN_APP'],
      isActive: true,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    };

    const suggestions = await app
      .get(GiftSuggestionClient)
      .getEventGiftSuggestions(event);

    expect(suggestions).toEqual([{ id: 7, name: 'Khăn lụa', price: 450000 }]);
  });

  it('should apply notification settings immediately when toggled', async () => {
    const settings = app.get(NotificationSettingsService);
    const notifications = app.get(NotificationsService);
    const created = await createTodayEvent();
    jest.setSystemTime(vn('2026-11-29T10:00:30'));
    await scheduler.runScheduledReminderScan();

    settings.update(5, {
      channelInApp: false,
      giftRecommendations: false,
      remindEvent3Days: false,
    });
    expect(notifications.list({ userId: 5 }).items).toHaveLength(0);
    const pending = emailLogsOf(created.id).find(
      (l) => l.sendStatus === 'PENDING',
    );
    expect(pending?.suggestedProducts).toEqual([]);
    expect(pending?.totalReminders).toBe(2);

    settings.update(5, {
      channelInApp: true,
      giftRecommendations: true,
      remindEvent3Days: true,
    });
    expect(notifications.list({ userId: 5 }).items.length).toBeGreaterThan(0);
    const restored = emailLogsOf(created.id).find(
      (l) => l.sendStatus === 'PENDING',
    );
    expect(restored?.suggestedProducts).toEqual([]);
    expect(restored?.totalReminders).toBe(4);
  }, 20000);
});

describe('EventReminderService — quét thủ công khi catalog-service sập', () => {
  let app: ReminderTestApp;

  beforeEach(async () => {
    app = await createReminderTestApp();
  });

  afterEach(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  it('should run cron scan and create reminder notifications with fallback if catalog fails', async () => {
    app.http.mockRejectedValue(new Error('SVC-2 down'));

    const result = await app
      .get(EventReminderService)
      .triggerCronScan({ forceAll: true });
    expect(result.success).toBe(true);
    expect(result.scannedEventsCount).toBeGreaterThan(0);
    expect(result.triggeredCount).toBeGreaterThan(0);

    const recent = app.get(AdminNotificationLogsService).list({ limit: 10 });
    expect(
      recent.items.some((i) => i.sendStatus === 'SENT_WITH_FALLBACK'),
    ).toBe(true);
  }, 60000);

  it('should send a manual reminder with SENT_WITH_FALLBACK when catalog is simulated down', async () => {
    const log = await app
      .get(EventReminderService)
      .triggerManualReminder(1, { simulateFail: true });
    expect(log.sendStatus).toBe('SENT_WITH_FALLBACK');
    expect(log.fallbackReason).toBeTruthy();
  });
});
