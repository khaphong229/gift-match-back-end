import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ResilientHttpService } from '@app/common';
import { ReminderController } from './reminder.controller';

describe('ReminderController (SVC-4 M06 CRUD Events & 4xx Business Rules)', () => {
  let controller: ReminderController;
  let resilientHttp: ResilientHttpService;

  beforeEach(() => {
    resilientHttp = new ResilientHttpService();
    controller = new ReminderController(resilientHttp);
  });

  it('should reject invalid lunar date day > 30 with 400 BadRequestException', async () => {
    await expect(
      controller.createEvent({
        userId: 1,
        recipientId: 1,
        title: 'Lễ hội Vu Lan',
        eventType: 'HOLIDAY',
        calendarType: 'LUNAR',
        eventDay: 31,
        eventMonth: 7,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should reject invalid solar date 30/02 with 400 BadRequestException', async () => {
    await expect(
      controller.createEvent({
        userId: 1,
        recipientId: 1,
        title: 'Kỷ niệm đặc biệt',
        eventType: 'ANNIVERSARY',
        calendarType: 'SOLAR',
        eventDay: 30,
        eventMonth: 2,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should reject non-existing recipient with 404 NotFoundException from SVC-1', async () => {
    jest.spyOn(resilientHttp, 'request').mockRejectedValue({
      status: 404,
      statusCode: 404,
      message: 'Recipient not found',
    });

    await expect(
      controller.createEvent({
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

  it('should create event successfully and populate next occurrence solar date', async () => {
    jest.spyOn(resilientHttp, 'request').mockResolvedValue({
      data: { id: 1, name: 'Chị Lan' },
      telemetry: {
        serviceName: 'user-service',
        attempts: 1,
        durationMs: 4,
        circuitState: 'CLOSED',
      },
    });

    const result = await controller.createEvent({
      userId: 1,
      recipientId: 1,
      recipientRelationship: 'Gia đình',
      title: 'Sinh nhật Chị Lan',
      eventType: 'BIRTHDAY',
      calendarType: 'SOLAR',
      eventDay: 3,
      eventMonth: 10,
      repeatYearly: true,
      remindDaysBefore: [7, 3, 1],
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
    });

    expect(result.id).toBeDefined();
    expect(result.recipientNameSnapshot).toBe('Chị Lan');
    expect(result.recipientRelationship).toBe('Gia đình');
    expect(result.nextOccurrenceSolar).toContain('-10-03');
    expect(result.remindDaysBefore).toEqual([7, 3, 1]);
  });

  it('should list upcoming events sorted by days left ascending', async () => {
    const list = await Promise.resolve(controller.listUpcomingEvents('1'));
    expect(Array.isArray(list)).toBe(true);
    expect(list.length).toBeGreaterThan(0);
    expect(typeof list[0].daysLeft).toBe('number');
    expect(list.every((event) => event.daysLeft! >= 0)).toBe(true);
    expect(
      list.every(
        (event) =>
          event.nextOccurrenceSolar >= new Date().toISOString().slice(0, 10),
      ),
    ).toBe(true);
  });

  it('should update event successfully and recalculate next occurrence solar date', async () => {
    const updated = await controller.updateEvent('1', {
      title: 'Sinh nhật Chị Lan (Đã đổi tên)',
      eventDay: 5,
      eventMonth: 10,
    });

    expect(updated.title).toBe('Sinh nhật Chị Lan (Đã đổi tên)');
    expect(updated.eventDay).toBe(5);
    expect(updated.nextOccurrenceSolar).toContain('-10-05');
  });

  it('should delete event successfully by id', async () => {
    const deleteRes = await Promise.resolve(controller.deleteEvent('2'));
    expect(deleteRes.deleted).toBe(true);
    expect(deleteRes.id).toBe(2);

    expect(() => controller.getEventById('2')).toThrow(NotFoundException);
  });

  it('should list notifications with category filter and unread count', () => {
    const all = controller.listNotifications({ userId: 1 });
    expect(all.items.length).toBeGreaterThan(0);
    expect(all.unreadCount).toBeGreaterThanOrEqual(1);

    const reminderOnly = controller.listNotifications({
      userId: 1,
      category: 'REMINDER' as any,
    });
    expect(reminderOnly.items.every((n) => n.category === 'REMINDER')).toBe(
      true,
    );
  });

  it('should mark a notification as read and mark all as read', () => {
    const unread = controller
      .listNotifications({ userId: 1 })
      .items.find((n) => !n.isRead);
    expect(unread).toBeDefined();

    const readRes = controller.markNotificationAsRead(String(unread!.id), '1');
    expect(readRes.isRead).toBe(true);
    expect(readRes.readAt).toBeDefined();

    const markAllRes = controller.markAllNotificationsAsRead('1');
    expect(markAllRes.success).toBe(true);
    expect(markAllRes.unreadCount).toBe(0);
  });

  it('should reject deleting mandatory security notifications with 400', () => {
    const mandatory = controller
      .listNotifications({ userId: 1 })
      .items.find((n) => n.isMandatory);
    expect(mandatory).toBeDefined();

    expect(() =>
      controller.deleteNotification(String(mandatory!.id), '1'),
    ).toThrow(BadRequestException);
  });

  it('should reject disabling mandatory notifications in settings with 400', () => {
    expect(() =>
      controller.updateNotificationSettings({ accountSecurity: false }, '1'),
    ).toThrow(BadRequestException);

    expect(() =>
      controller.updateNotificationSettings(
        { criticalTransactions: false },
        '1',
      ),
    ).toThrow(BadRequestException);
  });

  it('should update optional notification settings successfully', () => {
    const updated = controller.updateNotificationSettings(
      {
        remindEvent7Days: false,
        promotionsAndVouchers: true,
      },
      '1',
    );

    expect(updated.remindEvent7Days).toBe(false);
    expect(updated.promotionsAndVouchers).toBe(true);
    expect(updated.accountSecurity).toBe(true);
    expect(updated.criticalTransactions).toBe(true);
  });

  describe('Part 3: Web Push, Email Reminder & Admin Notification Logs', () => {
    it('should return VAPID public key for frontend push subscription', () => {
      const res = controller.getVapidPublicKey();
      expect(res.publicKey).toBeDefined();
      expect(typeof res.publicKey).toBe('string');
      expect(res.publicKey.length).toBeGreaterThan(10);
    });

    it('should subscribe and unsubscribe web push endpoint', () => {
      const subRes = controller.subscribePush(
        {
          endpoint:
            'https://updates.push.services.mozilla.com/wpush/v2/test-123',
          keys: {
            p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QT9ScVU7S3wXz...',
            auth: 'tBHItJI5svbpez7KI4CCXg==',
          },
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        },
        '1',
      );
      expect(subRes.success).toBe(true);
      expect(subRes.subscription.endpoint).toContain('test-123');
      expect(subRes.subscription.isActive).toBe(true);

      const unsubRes = controller.unsubscribePush({
        endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/test-123',
      });
      expect(unsubRes.success).toBe(true);
    });

    it('should list admin notification logs with filter and search', () => {
      const logs = controller.listAdminNotificationLogs({
        page: 1,
        limit: 10,
      });
      expect(logs.items.length).toBeGreaterThan(0);
      expect(logs.total).toBeGreaterThanOrEqual(5);

      // Filter by FAILED status
      const failedLogs = controller.listAdminNotificationLogs({
        sendStatus: 'FAILED',
      });
      expect(
        failedLogs.items.every((item) => item.sendStatus === 'FAILED'),
      ).toBe(true);

      // Search by email
      const searchLogs = controller.listAdminNotificationLogs({
        search: 'tranghz',
      });
      expect(searchLogs.items.length).toBeGreaterThan(0);
      expect(
        searchLogs.items.some(
          (item) => item.targetEmail && item.targetEmail.includes('tranghz'),
        ),
      ).toBe(true);
    });

    it(
      'should resend failed notification and increment retryCount',
      async () => {
        const failed = controller
          .listAdminNotificationLogs({ sendStatus: 'FAILED' })
          .items.find((item) => item.sendStatus === 'FAILED');

        expect(failed).toBeDefined();
        const initialRetry = failed!.retryCount ?? 0;

        const resendResult = await controller.resendNotification(
          String(failed!.id),
          { customTargetEmail: 'tranghz@giftmatch.vn' },
        );

        expect(resendResult.success).toBe(true);
        expect(resendResult.log.retryCount).toBe(initialRetry + 1);
        expect(resendResult.log.sendStatus).toBe('SENT');
        expect(resendResult.log.targetEmail).toBe('tranghz@giftmatch.vn');
      },
      20000,
    );

    it(
      'should dispatch test notification to user target email',
      async () => {
        const testResult = await controller.testDispatchNotification({
          targetEmail: 'tranghz@giftmatch.vn',
          channel: 'EMAIL',
          title: 'Thử nghiệm nhắc quà sinh nhật',
          body: 'Email kiểm thử gửi từ Admin Portal tới tranghz@giftmatch.vn',
        });

        expect(testResult.success).toBe(true);
        expect(testResult.log.targetEmail).toBe('tranghz@giftmatch.vn');
        expect(testResult.log.channel).toBe('EMAIL');
        expect(testResult.log.sendStatus).toBe('SENT');
      },
      20000,
    );

    it(
      'should run cron scan and create reminder notifications with fallback if catalog fails',
      async () => {
        jest
          .spyOn(resilientHttp, 'request')
          .mockRejectedValue(new Error('SVC-2 down'));

        const cronResult = await controller.triggerCronScan({ forceAll: true });
        expect(cronResult.success).toBe(true);
        expect(cronResult.scannedEventsCount).toBeGreaterThan(0);
        expect(cronResult.triggeredCount).toBeGreaterThan(0);

        // Verify that the generated notifications used fallback status
        const recentLogs = controller.listAdminNotificationLogs({
          sendStatus: 'SENT_WITH_FALLBACK',
        });
        const fallbackLog = recentLogs.items.find(
          (item) => item.sendStatus === 'SENT_WITH_FALLBACK',
        );
        expect(fallbackLog).toBeDefined();
      },
      60000,
    );
  });
});
