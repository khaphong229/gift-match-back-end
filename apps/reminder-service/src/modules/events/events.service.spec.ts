import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import type { ReminderEventRecord } from '../../common/types/reminder.types';
import { ReminderSchedulerService } from '../scheduler/reminder-scheduler.service';
import { AdminNotificationLogsService } from '../admin/admin-notification-logs.service';
import {
  createReminderTestApp,
  fakeHttpResult,
  ReminderTestApp,
  vn,
} from '../../testing/reminder-test-app';
import { EventScheduleService } from './event-schedule.service';
import { EventsService } from './events.service';
import { UserDirectoryService } from '../integrations/user-directory.service';
import { ReminderStore } from '../../core/reminder-store.service';

function errorCodeOf(error: unknown): string | undefined {
  if (!(error instanceof HttpException)) return undefined;
  const body = error.getResponse();
  return typeof body === 'object' && body !== null && 'errorCode' in body
    ? String((body as { errorCode: unknown }).errorCode)
    : undefined;
}

describe('EventsService (CRUD sự kiện & rule 4xx)', () => {
  let app: ReminderTestApp;
  let events: EventsService;
  let adminLogs: AdminNotificationLogsService;

  beforeEach(async () => {
    app = await createReminderTestApp();
    events = app.get(EventsService);
    adminLogs = app.get(AdminNotificationLogsService);
  });

  afterEach(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  it('should reject invalid lunar date day > 30 with 400 INVALID_CALENDAR_DATE', async () => {
    const promise = events.create({
      userId: 1,
      recipientId: 1,
      title: 'Lễ hội Vu Lan',
      eventType: 'HOLIDAY',
      calendarType: 'LUNAR',
      eventDay: 31,
      eventMonth: 7,
    });
    await expect(promise).rejects.toThrow(BadRequestException);
    expect(errorCodeOf(await promise.catch((e: unknown) => e))).toBe(
      'INVALID_CALENDAR_DATE',
    );
  });

  it('should reject invalid solar date 30/02 with 400 INVALID_CALENDAR_DATE', async () => {
    const error = await events
      .create({
        userId: 1,
        recipientId: 1,
        title: 'Kỷ niệm đặc biệt',
        eventType: 'ANNIVERSARY',
        calendarType: 'SOLAR',
        eventDay: 30,
        eventMonth: 2,
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect(errorCodeOf(error)).toBe('INVALID_CALENDAR_DATE');
  });

  it('should reject non-existing recipient with 404 NotFoundException from SVC-1', async () => {
    app.http.mockRejectedValue({
      status: 404,
      statusCode: 404,
      message: 'Recipient not found',
    });

    await expect(
      events.create({
        userId: 1,
        recipientId: 9999,
        title: 'Sinh nhật bạn ảo',
        eventType: 'BIRTHDAY',
        calendarType: 'SOLAR',
        eventDay: 15,
        eventMonth: 10,
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('should create event, read recipient name from the SVC-1 envelope and compute next occurrence', async () => {
    app.http.mockResolvedValue(
      fakeHttpResult(
        { success: true, data: { id: 1, name: 'Chị Lan' } },
        'user-service',
      ),
    );

    const result = await events.create({
      userId: 1,
      recipientId: 1,
      recipientRelationship: 'Gia đình',
      title: 'Ngày kỷ niệm Chị Lan',
      eventType: 'ANNIVERSARY',
      calendarType: 'SOLAR',
      eventDay: 4,
      eventMonth: 10,
      repeatYearly: true,
      remindDaysBefore: [7, 3, 1],
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
    });

    expect(result.id).toBeDefined();
    expect(result.recipientNameSnapshot).toBe('Chị Lan');
    expect(result.recipientRelationship).toBe('Gia đình');
    expect(result.nextOccurrenceSolar).toContain('-10-04');
    expect(result.remindDaysBefore).toEqual([7, 3, 1]);
  });

  it('should allow multiple events for the same recipient and date', async () => {
    const first = await events.create({
      userId: 1,
      recipientId: 1,
      recipientNameSnapshot: 'Chị Lan',
      title: 'Sinh nhật Chị Lan',
      eventType: 'BIRTHDAY',
      calendarType: 'SOLAR',
      eventDay: 18,
      eventMonth: 12,
    });
    const second = await events.create({
      userId: 1,
      recipientId: 1,
      recipientNameSnapshot: 'Chị Lan',
      title: 'Đám cưới Chị Lan',
      eventType: 'ANNIVERSARY',
      calendarType: 'SOLAR',
      eventDay: 18,
      eventMonth: 12,
    });
    expect(first.id).not.toBe(second.id);
    expect(second.title).toBe('Đám cưới Chị Lan');
  });

  it('should reject an identical event for the same recipient with 409 DUPLICATE_EVENT', async () => {
    const dto = {
      userId: 1,
      recipientId: 1,
      recipientNameSnapshot: 'Chị Lan',
      title: 'Sinh nhật Chị Lan',
      eventType: 'BIRTHDAY',
      calendarType: 'SOLAR' as const,
      eventDay: 18,
      eventMonth: 12,
    };
    await events.create(dto);

    const error = await events.create(dto).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect(errorCodeOf(error)).toBe('DUPLICATE_EVENT');
    // recipientId = 0 (người nhận chưa lưu hồ sơ) không bị chặn, giống unique index của DB
    await expect(
      events.create({ ...dto, recipientId: 0 }),
    ).resolves.toBeDefined();
    await expect(
      events.create({ ...dto, recipientId: 0 }),
    ).resolves.toBeDefined();
  });

  it('should reject renaming an event into a duplicate with 409 DUPLICATE_EVENT', async () => {
    const base = {
      userId: 1,
      recipientId: 1,
      recipientNameSnapshot: 'Chị Lan',
      eventType: 'BIRTHDAY',
      calendarType: 'SOLAR' as const,
      eventDay: 18,
      eventMonth: 12,
    };
    await events.create({ ...base, title: 'Sinh nhật Chị Lan' });
    const other = await events.create({ ...base, title: 'Tiệc Chị Lan' });

    const error = await events
      .update(other.id, { title: 'Sinh nhật Chị Lan' })
      .catch((e: unknown) => e);
    expect(errorCodeOf(error)).toBe('DUPLICATE_EVENT');
    // Sửa trường khác của chính nó thì không tính là trùng
    await expect(
      events.update(other.id, { notes: 'mang hoa' }),
    ).resolves.toBeDefined();
  });

  it('should list upcoming events sorted by days left ascending', () => {
    const list = events.listUpcoming(1);
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((event) => event.daysLeft >= 0)).toBe(true);
    const days = list.map((e) => e.daysLeft);
    expect(days).toEqual([...days].sort((a, b) => a - b));
  });

  it('should update event successfully and recalculate next occurrence solar date', async () => {
    const updated = await events.update(1, {
      title: 'Sinh nhật Chị Lan (Đã đổi tên)',
      eventDay: 5,
      eventMonth: 10,
    });

    expect(updated.title).toBe('Sinh nhật Chị Lan (Đã đổi tên)');
    expect(updated.eventDay).toBe(5);
    expect(updated.nextOccurrenceSolar).toContain('-10-05');
  });

  it('should delete event and keep sent logs as history without event id', () => {
    const res = events.delete(2);
    expect(res).toEqual({ deleted: true, id: 2 });
    expect(() => events.getById(2)).toThrow(NotFoundException);
    expect(
      adminLogs.list({ limit: 1000 }).items.some((l) => l.eventId === 2),
    ).toBe(false);
  });

  it('should reject event operations owned by another user', () => {
    expect(() => events.getById(1, 999)).toThrow(NotFoundException);
  });

  it('should remove events and connected notifications when recipient is deleted', () => {
    const store = app.get(ReminderStore);
    const beforeEvents = store.events.filter(
      (event) => event.recipientId === 1,
    ).length;
    expect(beforeEvents).toBeGreaterThan(0);

    const result = store.removeRecipientData(1);

    expect(result.eventsRemoved).toBe(beforeEvents);
    expect(store.events.some((event) => event.recipientId === 1)).toBe(false);
    expect(
      store.notificationLogs.some(
        (log) =>
          log.eventId !== null &&
          log.eventId !== undefined &&
          store.events.every((event) => event.id !== log.eventId),
      ),
    ).toBe(false);
  });

  it('should reject past reminder time when creating today event', async () => {
    jest.useFakeTimers({
      now: vn('2026-11-29T12:00:00'),
      doNotFake: ['nextTick', 'setImmediate'],
    });
    const error = await events
      .create({
        userId: 5,
        recipientId: 0,
        recipientNameSnapshot: 'Mẹ',
        title: 'Sinh nhật mẹ',
        eventType: 'BIRTHDAY',
        calendarType: 'SOLAR',
        eventDay: 29,
        eventMonth: 11,
        remindTime: '10:00',
        notifyChannels: ['EMAIL'],
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect(errorCodeOf(error)).toBe('REMIND_TIME_IN_PAST');
  });

  it('should require at least one notification channel', async () => {
    const error = await events
      .create({
        userId: 5,
        recipientId: 0,
        recipientNameSnapshot: 'Mẹ',
        title: 'Sự kiện không có kênh',
        eventType: 'OTHER',
        calendarType: 'SOLAR',
        eventDay: 30,
        eventMonth: 11,
        notifyChannels: [],
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
  });

  it('should remove reminder data when user disappears from user-service', async () => {
    const directory = app.get(UserDirectoryService);
    const store = app.get(ReminderStore);
    expect(store.events.some((event) => event.userId === 1)).toBe(true);
    app.http.mockResolvedValue(
      fakeHttpResult(
        {
          success: true,
          data: {
            items: [{ id: 5, email: 'active@giftmatch.vn' }],
            hasNextPage: false,
          },
        },
        'user-service',
      ),
    );
    await directory.refresh(true);
    expect(store.events.some((event) => event.userId === 1)).toBe(false);
    expect(store.notificationLogs.some((log) => log.userId === 1)).toBe(false);
  });

  it('should keep notification log ids unique after pending logs are synced', () => {
    const { items } = adminLogs.list({ limit: 1000 });
    const ids = items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('should schedule yearly event reminders for next year once all milestones have passed', () => {
    const now = new Date();
    const past = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
    const occurrence = past.toISOString().slice(0, 10);
    const event: ReminderEventRecord = {
      id: 999,
      userId: 1,
      recipientId: 1,
      recipientNameSnapshot: 'Test',
      title: 'Test yearly',
      eventType: 'BIRTHDAY',
      calendarType: 'SOLAR',
      eventDay: past.getUTCDate(),
      eventMonth: past.getUTCMonth() + 1,
      repeatYearly: true,
      nextOccurrenceSolar: occurrence,
      remindDaysBefore: [3, 1],
      remindTime: '08:00',
      notifyChannels: ['EMAIL'],
      isActive: true,
      createdAt: past.toISOString(),
      updatedAt: past.toISOString(),
    };
    const cycle = app.get(EventScheduleService).getReminderCycle(event);

    expect(cycle.eventDate > occurrence).toBe(true);
    expect(cycle.remindersRemaining).toBe(4);
    expect(cycle.nextMilestone).not.toBeNull();
  });
});

describe('EventsService — sửa giờ nhắc khi mốc đã qua', () => {
  let app: ReminderTestApp;

  beforeEach(async () => {
    jest.useFakeTimers({
      now: vn('2026-11-29T09:00:00'),
      doNotFake: ['nextTick', 'setImmediate'],
    });
    app = await createReminderTestApp();
  });

  afterEach(async () => {
    await app.close();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('should keep past milestones silent and allow future milestones when editing', async () => {
    const events = app.get(EventsService);
    const scheduler = app.get(ReminderSchedulerService);
    const adminLogs = app.get(AdminNotificationLogsService);
    const created = await events.create({
      userId: 5,
      recipientId: 0,
      recipientNameSnapshot: 'Mẹ',
      title: 'Sinh nhật mẹ',
      eventType: 'BIRTHDAY',
      calendarType: 'SOLAR',
      eventDay: 1,
      eventMonth: 12,
      repeatYearly: true,
      remindDaysBefore: [3, 2, 1, 0],
      remindTime: '10:00',
      notifyChannels: ['EMAIL'],
    });

    jest.setSystemTime(vn('2026-11-29T11:00:00'));
    const updatedPastMilestone = await events.update(created.id, {
      remindTime: '08:00',
    });
    expect(updatedPastMilestone.remindTime).toBe('08:00');

    const updated = await events.update(created.id, { notes: 'Thích hoa' });
    expect(updated.remindTime).toBe('08:00');
    expect(updated.remindDaysBefore).toEqual([3, 2, 1, 0]);

    await events.update(created.id, { remindTime: '12:00' });
    jest.setSystemTime(vn('2026-11-29T11:30:00'));
    await scheduler.runScheduledReminderScan();
    const sentLogs = () =>
      adminLogs
        .list({ eventId: created.id, limit: 100 })
        .items.filter((l) => l.sendStatus !== 'PENDING');
    expect(sentLogs()).toHaveLength(0);

    jest.setSystemTime(vn('2026-11-29T12:00:30'));
    await scheduler.runScheduledReminderScan();
    expect(sentLogs().length).toBeGreaterThan(0);
  }, 20000);
});
