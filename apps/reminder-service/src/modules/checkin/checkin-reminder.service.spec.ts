import {
  createReminderTestApp,
  ReminderTestApp,
  vn,
} from '../../testing/reminder-test-app';
import { mockUserDirectoryAndBilling } from '../../testing/user-directory.fixture';
import { AdminNotificationLogsService } from '../admin/admin-notification-logs.service';
import { UserDirectoryService } from '../integrations/user-directory.service';
import { NotificationSettingsService } from '../settings/notification-settings.service';
import { CheckinReminderService } from './checkin-reminder.service';

describe('CheckinReminderService (nhắc điểm danh hằng ngày)', () => {
  let app: ReminderTestApp;
  let checkin: CheckinReminderService;
  let adminLogs: AdminNotificationLogsService;

  const checkinLogs = (userId: number) =>
    adminLogs
      .list({ scope: 'BROADCAST', limit: 1000 })
      .items.filter(
        (l) => l.userId === userId && l.campaign === 'DAILY_CHECKIN',
      );

  beforeEach(async () => {
    jest.useFakeTimers({
      now: vn('2026-11-29T20:00:00'),
      doNotFake: ['nextTick', 'setImmediate'],
    });
    app = await createReminderTestApp();
    mockUserDirectoryAndBilling(app);
    checkin = app.get(CheckinReminderService);
    adminLogs = app.get(AdminNotificationLogsService);
  });

  afterEach(async () => {
    await app.close();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('should remind check-in at 21:00 VN only to users who have not checked in', async () => {
    await app.get(UserDirectoryService).refresh(true);

    await checkin.runDailyCheckinReminder();
    expect(checkinLogs(5)).toHaveLength(0);

    jest.setSystemTime(vn('2026-11-29T21:00:30'));
    await checkin.runDailyCheckinReminder();
    await checkin.runDailyCheckinReminder();

    // user 1 đã điểm danh → không nhắc; user 42 (chỉ có trong user-service) vẫn được nhắc
    expect(checkinLogs(1)).toHaveLength(0);
    const logs = checkinLogs(42);
    expect(logs.map((l) => l.channel).sort()).toEqual([
      'EMAIL',
      'IN_APP',
      'WEB_PUSH',
    ]);
    expect(logs[0]?.scheduledAt).toBe(vn('2026-11-29T21:00:00').toISOString());
    expect(logs.every((l) => l.occurrenceDate === '2026-11-29')).toBe(true);
    expect(logs[0]?.targetEmail).toBe('new.user@giftmatch.vn');
    // Log hàng loạt không trộn vào danh sách nhắc sự kiện của Admin
    expect(adminLogs.list({ limit: 1000 }).items.some((l) => l.campaign)).toBe(
      false,
    );
  });

  it('should follow the check-in time chosen by the user', async () => {
    app
      .get(NotificationSettingsService)
      .update(5, { dailyCheckinRemindTime: '22:30' });
    jest.setSystemTime(vn('2026-11-29T21:00:30'));
    await checkin.runDailyCheckinReminder();
    expect(checkinLogs(5)).toHaveLength(0);

    jest.setSystemTime(vn('2026-11-29T22:30:30'));
    await checkin.runDailyCheckinReminder();
    expect(checkinLogs(5).length).toBeGreaterThan(0);
  });

  it('should not re-send after admin deletes the log', async () => {
    jest.setSystemTime(vn('2026-11-29T21:00:30'));
    await checkin.runDailyCheckinReminder();
    expect(checkinLogs(5).length).toBeGreaterThan(0);
    for (const log of checkinLogs(5)) adminLogs.delete(log.id);
    await checkin.runDailyCheckinReminder();
    expect(checkinLogs(5)).toHaveLength(0);
  });
});
