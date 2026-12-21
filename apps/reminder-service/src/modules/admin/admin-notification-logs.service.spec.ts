import {
  BadRequestException,
  ConflictException,
  HttpException,
} from '@nestjs/common';
import type { NotificationRecord } from '../../common/types/reminder.types';
import { ReminderStore } from '../../core/reminder-store.service';
import {
  createReminderTestApp,
  ReminderTestApp,
} from '../../testing/reminder-test-app';
import { AdminNotificationLogsService } from './admin-notification-logs.service';

function errorCodeOf(error: unknown): string | undefined {
  if (!(error instanceof HttpException)) return undefined;
  const body = error.getResponse();
  return typeof body === 'object' && body !== null && 'errorCode' in body
    ? String((body as { errorCode: unknown }).errorCode)
    : undefined;
}

describe('AdminNotificationLogsService (nhật ký gửi, gửi lại, gửi thử)', () => {
  let app: ReminderTestApp;
  let adminLogs: AdminNotificationLogsService;

  beforeEach(async () => {
    app = await createReminderTestApp();
    adminLogs = app.get(AdminNotificationLogsService);
  });

  afterEach(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  it('should list admin notification logs with filter and search', () => {
    const logs = adminLogs.list({ page: 1, limit: 10 });
    expect(logs.items.length).toBeGreaterThan(0);
    expect(logs.total).toBeGreaterThanOrEqual(5);

    const failed = adminLogs.list({ sendStatus: 'FAILED' });
    expect(failed.items.every((item) => item.sendStatus === 'FAILED')).toBe(
      true,
    );

    const search = adminLogs.list({ search: 'tranghz' });
    expect(search.items.length).toBeGreaterThan(0);
    expect(
      search.items.some((item) => item.targetEmail?.includes('tranghz')),
    ).toBe(true);
  });

  it('should resend failed notification and increment retryCount', async () => {
    const failed = adminLogs
      .list({ sendStatus: 'FAILED' })
      .items.find((item) => item.sendStatus === 'FAILED');
    expect(failed).toBeDefined();
    const initialRetry = failed!.retryCount ?? 0;

    const result = await adminLogs.resend(failed!.id, {
      customTargetEmail: 'tranghz@giftmatch.vn',
    });

    expect(result.success).toBe(true);
    expect(result.log.retryCount).toBe(initialRetry + 1);
    expect(result.log.sendStatus).toBe('SENT');
    expect(result.log.targetEmail).toBe('tranghz@giftmatch.vn');
  });

  it('should mark resend as FAILED with the SMTP error when the email cannot be sent', async () => {
    app.email.mockResolvedValue({ success: false, error: 'SMTP down' });
    const failed = adminLogs.list({ sendStatus: 'FAILED' }).items[0];
    const result = await adminLogs.resend(failed.id, {});
    expect(result.log.sendStatus).toBe('FAILED');
  });

  it('should refuse to resend a notification that did not fail with 409 NOTIFICATION_NOT_RESENDABLE', async () => {
    const store = app.get(ReminderStore);
    const sent = store.notificationLogs.find((l) => l.sendStatus === 'SENT');
    expect(sent).toBeDefined();
    const before = sent!.retryCount ?? 0;

    const error = await adminLogs.resend(sent!.id, {}).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(errorCodeOf(error)).toBe('NOTIFICATION_NOT_RESENDABLE');
    expect(sent!.retryCount ?? 0).toBe(before);
    expect(app.email).not.toHaveBeenCalled();
  });

  it('should resend the reminder email with the original recipient, event and days left', async () => {
    const store = app.get(ReminderStore);
    const event = store.events[0];
    const failed: NotificationRecord = {
      id: store.nextLogId(),
      userId: event.userId,
      eventId: event.id,
      targetEmail: 'nguoidung@giftmatch.vn',
      channel: 'EMAIL',
      title: 'Còn 7 ngày nữa',
      body: 'Nhắc quà',
      category: 'REMINDER',
      iconType: 'GIGI_REMINDER',
      isMandatory: false,
      sendStatus: 'FAILED',
      retryCount: 0,
      lastError: 'SMTP down',
      isRead: false,
      daysBefore: 7,
      occurrenceDate: '2027-01-20',
      createdAt: new Date().toISOString(),
    };
    store.notificationLogs.unshift(failed);

    await adminLogs.resend(failed.id, {});

    const sentMail = app.email.mock.calls[0][0] as {
      subject: string;
      html: string;
    };
    expect(sentMail.subject).toBe('[GiftMatch Nhắc hẹn] Còn 7 ngày nữa');
    expect(sentMail.html).toContain(event.recipientNameSnapshot);
    expect(sentMail.html).toContain(event.title);
    expect(sentMail.html).toContain('7');
    expect(sentMail.html).not.toContain('[GiftMatch Re-send]');
  });

  it('should require a target email for test dispatch instead of mailing a default inbox', async () => {
    const error = await adminLogs
      .testDispatch({ channel: 'EMAIL', title: 'Thử', body: 'Thử' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(errorCodeOf(error)).toBe('TARGET_EMAIL_REQUIRED');
    expect(app.email).not.toHaveBeenCalled();
  });

  it('should dispatch test notification to user target email', async () => {
    const result = await adminLogs.testDispatch({
      targetEmail: 'tranghz@giftmatch.vn',
      channel: 'EMAIL',
      title: 'Thử nghiệm nhắc quà sinh nhật',
      body: 'Email kiểm thử gửi từ Admin Portal tới tranghz@giftmatch.vn',
    });

    expect(result.success).toBe(true);
    expect(result.log.targetEmail).toBe('tranghz@giftmatch.vn');
    expect(result.log.channel).toBe('EMAIL');
    expect(result.log.sendStatus).toBe('SENT');
    expect(app.email).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'tranghz@giftmatch.vn' }),
    );
  });
});
