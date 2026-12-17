import { NotFoundException } from '@nestjs/common';
import {
  createReminderTestApp,
  fakeHttpResult,
  ReminderTestApp,
  vn,
} from '../../testing/reminder-test-app';
import { AdminNotificationLogsService } from '../admin/admin-notification-logs.service';
import { NotificationSettingsService } from '../settings/notification-settings.service';
import { HolidayReminderService } from './holiday-reminder.service';

describe('HolidayReminderService (20/11, 20/10, 8/3, Tết...)', () => {
  let app: ReminderTestApp;
  let holidays: HolidayReminderService;
  let settings: NotificationSettingsService;

  const holidayLogs = (key: string) =>
    app
      .get(AdminNotificationLogsService)
      .list({ scope: 'BROADCAST', limit: 1000 })
      .items.filter((l) => l.holidayKey === key);
  const inAppOf = (key: string) =>
    holidayLogs(key).filter((l) => l.userId === 5 && l.channel === 'IN_APP');

  beforeEach(async () => {
    jest.useFakeTimers({
      now: vn('2026-11-17T07:59:00'),
      doNotFake: ['nextTick', 'setImmediate'],
    });
    app = await createReminderTestApp();
    app.http.mockRejectedValue(new Error('catalog-service down'));
    holidays = app.get(HolidayReminderService);
    settings = app.get(NotificationSettingsService);
  });

  afterEach(async () => {
    await app.close();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('should remind 20/11 once per day at 08:00 from 3 days before to the holiday', async () => {
    await holidays.runNationalHolidayReminders();
    expect(holidayLogs('NHA_GIAO_VIET_NAM')).toHaveLength(0);

    for (const day of ['17', '18', '19', '20']) {
      for (const time of ['07:59:00', '08:00:30', '15:00:00']) {
        jest.setSystemTime(vn(`2026-11-${day}T${time}`));
        await holidays.runNationalHolidayReminders();
      }
    }
    jest.setSystemTime(vn('2026-11-21T08:00:30'));
    await holidays.runNationalHolidayReminders();

    const inApp = inAppOf('NHA_GIAO_VIET_NAM');
    expect(inApp.map((l) => l.daysBefore).sort()).toEqual([0, 1, 2, 3]);
    expect(inApp.every((l) => l.occurrenceDate === '2026-11-20')).toBe(true);
    const allChannels = holidayLogs('NHA_GIAO_VIET_NAM').filter(
      (l) => l.userId === 5,
    );
    expect(new Set(allChannels.map((l) => l.channel))).toEqual(
      new Set(['IN_APP', 'EMAIL']),
    );
    expect(new Set(allChannels.map((l) => l.daysBefore)).size).toBe(4);
    expect(inApp[0]?.title).toContain('Nhà giáo');
    expect(inApp[0]?.actionUrl?.startsWith('/goi-y-qua?q=')).toBe(true);
    expect(inApp[0]?.fallbackReason).not.toBeNull();
  }, 20000);

  it('should report remaining reminders and move to next year after the holiday', () => {
    jest.setSystemTime(vn('2026-11-18T09:00:00'));
    const midCycle = holidays
      .listForUser(5)
      .items.find((h) => h.key === 'NHA_GIAO_VIET_NAM');
    expect(midCycle?.totalReminders).toBe(4);
    expect(midCycle?.remindersRemaining).toBe(2);
    expect(midCycle?.remindAt).toBe(vn('2026-11-19T08:00:00').toISOString());

    jest.setSystemTime(vn('2026-11-21T09:00:00'));
    const nextYear = holidays
      .listForUser(5)
      .items.find((h) => h.key === 'NHA_GIAO_VIET_NAM');
    expect(nextYear?.remindAt).toBe(vn('2027-11-17T08:00:00').toISOString());
    expect(nextYear?.remindersRemaining).toBe(4);
  });

  it('should follow configured time and days before for holiday reminders', async () => {
    settings.update(5, {
      specialHolidayRemindTime: '20:00',
      specialHolidayDaysBefore: 1,
    });

    jest.setSystemTime(vn('2026-11-18T20:00:30'));
    await holidays.runNationalHolidayReminders();
    expect(inAppOf('NHA_GIAO_VIET_NAM')).toHaveLength(0);

    jest.setSystemTime(vn('2026-11-19T19:59:00'));
    await holidays.runNationalHolidayReminders();
    expect(inAppOf('NHA_GIAO_VIET_NAM')).toHaveLength(0);

    jest.setSystemTime(vn('2026-11-19T20:00:30'));
    await holidays.runNationalHolidayReminders();
    jest.setSystemTime(vn('2026-11-20T20:00:30'));
    await holidays.runNationalHolidayReminders();
    expect(
      inAppOf('NHA_GIAO_VIET_NAM')
        .map((l) => l.daysBefore)
        .sort(),
    ).toEqual([0, 1]);
  }, 20000);

  it('should skip holiday reminders when the toggle is off', async () => {
    settings.update(5, { remindSpecialHolidays: false });
    jest.setSystemTime(vn('2026-11-17T08:00:30'));
    await holidays.runNationalHolidayReminders();
    expect(holidayLogs('NHA_GIAO_VIET_NAM').some((l) => l.userId === 5)).toBe(
      false,
    );
  });

  it('should attach gift suggestions matching the holiday tags from catalog', async () => {
    app.http.mockResolvedValue(
      fakeHttpResult(
        {
          items: [
            { id: 1, name: 'Đồ chơi', price: 100000, tagSlugs: ['tre-em'] },
            {
              id: 2,
              name: 'Trà sen',
              price: 300000,
              tagSlugs: ['tra-thao-moc'],
            },
          ],
        },
        'catalog-service',
      ),
    );

    const res = await holidays.triggerNow('NHA_GIAO_VIET_NAM', 5);
    const inApp = res.items.find((l) => l.channel === 'IN_APP');
    expect(inApp?.suggestedProducts).toEqual([
      { id: 2, name: 'Trà sen', price: 300000 },
    ]);
    expect(inApp?.sendStatus).toBe('SENT');
  });

  it('should reject unknown holiday key with 404', async () => {
    await expect(holidays.triggerNow('UNKNOWN', 5)).rejects.toThrow(
      NotFoundException,
    );
  });
});
