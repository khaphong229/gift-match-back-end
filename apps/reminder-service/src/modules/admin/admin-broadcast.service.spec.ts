import { BadRequestException } from '@nestjs/common';
import {
  createReminderTestApp,
  ReminderTestApp,
  vn,
} from '../../testing/reminder-test-app';
import { mockUserDirectoryAndBilling } from '../../testing/user-directory.fixture';
import { CheckinReminderService } from '../checkin/checkin-reminder.service';
import { UserDirectoryService } from '../integrations/user-directory.service';
import { AdminBroadcastService } from './admin-broadcast.service';
import { BroadcastReportService } from './broadcast-report.service';

describe('AdminBroadcastService & BroadcastReportService (gửi hàng loạt)', () => {
  let app: ReminderTestApp;
  let broadcasts: AdminBroadcastService;
  let report: BroadcastReportService;
  let checkin: CheckinReminderService;

  beforeEach(async () => {
    jest.useFakeTimers({
      now: vn('2026-11-29T20:00:00'),
      doNotFake: ['nextTick', 'setImmediate'],
    });
    app = await createReminderTestApp();
    mockUserDirectoryAndBilling(app);
    broadcasts = app.get(AdminBroadcastService);
    report = app.get(BroadcastReportService);
    checkin = app.get(CheckinReminderService);
    await app.get(UserDirectoryService).refresh(true);
  });

  afterEach(async () => {
    await app.close();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('should summarize broadcast runs and paginate recipients', async () => {
    jest.setSystemTime(vn('2026-11-29T21:00:30'));
    await checkin.runDailyCheckinReminder();

    const overview = report.listRuns();
    expect(overview.summary.totalUsers).toBeGreaterThanOrEqual(3);
    expect(overview.items.map((r) => r.holidayKey)).toEqual(
      expect.arrayContaining(['GIANG_SINH', 'TET_DUONG_LICH']),
    );
    const checkinRun = overview.items.find(
      (r) => r.id === 'DAILY_CHECKIN:2026-11-29',
    );
    expect(checkinRun?.reachedUsers).toBe(2);
    expect(checkinRun?.channels.IN_APP.sent).toBe(2);

    const page = report.listRecipients('DAILY_CHECKIN:2026-11-29', {
      page: 1,
      limit: 1,
    });
    expect(page.total).toBe(3);
    expect(page.items).toHaveLength(1);
    expect(Object.keys(page.items[0]?.channels ?? {}).sort()).toEqual([
      'EMAIL',
      'IN_APP',
      'WEB_PUSH',
    ]);
    const all = report.listRecipients('DAILY_CHECKIN:2026-11-29', {
      page: 1,
      limit: 20,
    });
    expect(all.items[0]?.remindTime).toBe('21:00');
    expect(all.items[0]?.scheduledAt).toBe(
      vn('2026-11-29T21:00:00').toISOString(),
    );

    expect(
      broadcasts.deleteRun('DAILY_CHECKIN:2026-11-29').deletedCount,
    ).toBeGreaterThan(0);
    expect(() => broadcasts.deleteRun('BAD')).toThrow(BadRequestException);
  });

  it('should list the latest three days of check-in history plus tomorrow', async () => {
    for (const date of [
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
    ]) {
      jest.setSystemTime(vn(`${date}T21:00:30`));
      await checkin.runDailyCheckinReminder();
    }

    const runs = report
      .listRuns()
      .items.filter((run) => run.campaign === 'DAILY_CHECKIN');
    expect(runs.map((run) => run.occurrenceDate).sort()).toEqual([
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
    ]);
    // Đợt còn chờ gửi (ngày mai) đứng trước; trong nhóm đã gửi, hôm nay đứng đầu
    expect(runs[0]?.occurrenceDate).toBe('2026-11-30');
    expect(runs[1]?.occurrenceDate).toBe('2026-11-29');
  });

  it('should send admin broadcasts through all three channels and list every recipient', async () => {
    jest.setSystemTime(vn('2026-11-29T09:00:20'));
    const result = await broadcasts.create({
      title: 'Thông báo chung',
      body: 'Nội dung gửi tới mọi người',
      date: '2026-11-29',
      remindTime: '09:00',
    });

    expect(result.targetUsers).toBe(3);
    expect(result.totalDeliveries).toBe(9);
    const recipients = report.listRecipients(result.runId, {
      page: 1,
      limit: 20,
    });
    expect(recipients.total).toBe(3);
    expect(Object.keys(recipients.items[0]?.channels ?? {}).sort()).toEqual([
      'EMAIL',
      'IN_APP',
      'WEB_PUSH',
    ]);
    expect(report.listRuns().items.some((run) => run.id === result.runId)).toBe(
      true,
    );
  });

  it('should schedule admin broadcasts and send them at the chosen time', async () => {
    jest.setSystemTime(vn('2026-11-29T09:00:00'));
    const result = await broadcasts.create({
      title: 'Ưu đãi Giáng sinh',
      body: 'Mô tả ưu đãi',
      date: '2026-11-29',
      remindTime: '10:00',
    });
    expect(result.failedDeliveries).toBe(0);
    const pending = report.listRecipients(result.runId, { page: 1, limit: 20 });
    expect(pending.total).toBe(3);
    expect(pending.items.every((r) => r.reminderState === 'PENDING')).toBe(
      true,
    );
    expect(pending.items[0]?.remindTime).toBe('10:00');
    expect(
      report.listRuns().items.find((r) => r.id === result.runId)?.status,
    ).toBe('UPCOMING');

    jest.setSystemTime(vn('2026-11-29T10:00:30'));
    await broadcasts.runDueBroadcasts();
    await broadcasts.runDueBroadcasts();
    const sent = report.listRuns().items.find((run) => run.id === result.runId);
    expect(sent?.reachedUsers).toBe(3);
    expect(sent?.totalDeliveries).toBe(9);
  });

  it('should reject admin broadcasts scheduled in the past', async () => {
    jest.setSystemTime(vn('2026-11-29T09:00:00'));
    await expect(
      broadcasts.create({
        title: 'Cũ',
        body: 'Đã qua',
        date: '2026-11-28',
        remindTime: '09:00',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
