import {
  createReminderTestApp,
  ReminderTestApp,
} from '../../testing/reminder-test-app';
import { AdminNotificationLogsService } from './admin-notification-logs.service';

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
