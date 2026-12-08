import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ResilientHttpService } from '@app/common';
import {
  ReminderController,
  type ReminderEventRecord,
} from './reminder.controller';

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

  it('should keep notification log ids unique after pending logs are synced', () => {
    const { items } = controller.listAdminNotificationLogs({ limit: 1000 });
    const ids = items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('should schedule yearly event reminders for next year once all milestones have passed', () => {
    const now = new Date();
    const past = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
    const occurrence = past.toISOString().slice(0, 10);
    const cycle = controller.getReminderCycle({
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
    });

    expect(cycle.eventDate > occurrence).toBe(true);
    expect(cycle.remindersRemaining).toBe(4);
    expect(cycle.nextMilestone).not.toBeNull();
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

    it('should resend failed notification and increment retryCount', async () => {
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
    }, 20000);

    it('should dispatch test notification to user target email', async () => {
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
    }, 20000);

    it('should run cron scan and create reminder notifications with fallback if catalog fails', async () => {
      jest
        .spyOn(resilientHttp, 'request')
        .mockRejectedValue(new Error('SVC-2 down'));

      const cronResult = await controller.triggerCronScan({ forceAll: true });
      expect(cronResult.success).toBe(true);
      expect(cronResult.scannedEventsCount).toBeGreaterThan(0);
      expect(cronResult.triggeredCount).toBeGreaterThan(0);

      // Verify that the generated notifications used fallback status
      const recentLogs = controller.listAdminNotificationLogs({ limit: 10 });
      const fallbackLog = recentLogs.items.find(
        (item) => item.sendStatus === 'SENT_WITH_FALLBACK',
      );
      expect(fallbackLog).toBeDefined();
    }, 60000);
  });

  describe('Scheduled reminders follow configured time and notification settings', () => {
    const vn = (iso: string) => new Date(`${iso}+07:00`);

    beforeEach(() => {
      jest.useFakeTimers({
        now: vn('2026-11-29T09:00:00'),
        doNotFake: ['nextTick', 'setImmediate'],
      });
      controller = new ReminderController(resilientHttp);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    const createTodayEvent = () =>
      controller.createEvent({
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

    const logsOf = (eventId: number) =>
      controller
        .listAdminNotificationLogs({ eventId, limit: 1000 })
        .items.filter((l) => l.channel === 'EMAIL');

    it('should send exactly at configured time once and then schedule next year', async () => {
      const created = await createTodayEvent();

      const before = logsOf(created.id);
      expect(before).toHaveLength(1);
      expect(before[0]?.sendStatus).toBe('PENDING');
      expect(before[0]?.scheduledAt).toBe(
        vn('2026-11-29T10:00:00').toISOString(),
      );

      jest.setSystemTime(vn('2026-11-29T09:59:00'));
      await controller.runScheduledReminderScan();
      expect(logsOf(created.id).some((l) => l.sendStatus === 'SENT')).toBe(
        false,
      );

      jest.setSystemTime(vn('2026-11-29T10:00:30'));
      await controller.runScheduledReminderScan();
      await controller.runScheduledReminderScan();

      const after = logsOf(created.id);
      expect(after.filter((l) => l.sendStatus === 'SENT')).toHaveLength(1);
      const pending = after.filter((l) => l.sendStatus === 'PENDING');
      expect(pending).toHaveLength(1);
      expect(pending[0]?.scheduledAt?.startsWith('2027-11-')).toBe(true);
    }, 20000);

    it('should remind daily and move next reminder to the following day after each send', async () => {
      const created = await controller.createEvent({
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

      const first = logsOf(created.id).find((l) => l.sendStatus === 'PENDING');
      expect(first?.totalReminders).toBe(4);
      expect(first?.remindersRemaining).toBe(4);
      expect(first?.scheduledAt).toBe(vn('2026-11-29T10:00:00').toISOString());

      jest.setSystemTime(vn('2026-11-29T10:00:30'));
      await controller.runScheduledReminderScan();

      const sent = logsOf(created.id).filter((l) => l.sendStatus === 'SENT');
      expect(sent).toHaveLength(1);
      expect(sent[0]?.daysBefore).toBe(3);
      expect(sent[0]?.remindersRemaining).toBe(3);

      const next = logsOf(created.id).find((l) => l.sendStatus === 'PENDING');
      expect(next?.scheduledAt).toBe(vn('2026-11-30T10:00:00').toISOString());
      expect(next?.daysBefore).toBe(2);
      expect(next?.remindersRemaining).toBe(3);

      const history = controller.getEventSendHistory(String(created.id));
      expect(history.items.map((h) => h.channel).sort()).toEqual([
        'EMAIL',
        'IN_APP',
      ]);
    }, 20000);

    it('should request event gift suggestions from Matching with recipient context', async () => {
      const requestSpy = jest
        .spyOn(resilientHttp, 'request')
        .mockResolvedValue({
          telemetry: {
            serviceName: 'matching-service',
            attempts: 1,
            durationMs: 5,
            circuitState: 'CLOSED',
          },
          data: {
            id: 'matching-session-1',
            recommendations: [
              { productId: 42, productName: 'Trà sen', price: 300000 },
            ],
          },
        } as Awaited<ReturnType<ResilientHttpService['request']>>);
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
      const suggestions = await controller['getEventGiftSuggestions'](event);

      const matchingRequest = requestSpy.mock.calls.find(
        ([request]) => request.serviceName === 'matching-service',
      )?.[0];
      expect(matchingRequest).toEqual(
        expect.objectContaining({
          method: 'POST',
          url: expect.stringContaining('/api/v1/matching/sessions'),
          body: expect.objectContaining({
            userId: 5,
            recipientId: 1,
            relationship: 'PARENT',
            occasionSlug: 'sinh-nhat',
            useCoinBoost: false,
          }),
        }),
      );
      expect(suggestions).toEqual([{ id: 42, name: 'Trà sen', price: 300000 }]);
    });

    it('should apply notification settings immediately when toggled', async () => {
      const created = await createTodayEvent();
      jest.setSystemTime(vn('2026-11-29T10:00:30'));
      await controller.runScheduledReminderScan();

      controller.updateNotificationSettings(
        {
          channelInApp: false,
          giftRecommendations: false,
          remindEvent3Days: false,
        },
        '5',
      );
      expect(controller.listNotifications({ userId: 5 }).items).toHaveLength(0);
      const pending = logsOf(created.id).find(
        (l) => l.sendStatus === 'PENDING',
      );
      expect(pending?.suggestedProducts).toEqual([]);
      expect(pending?.totalReminders).toBe(2);

      controller.updateNotificationSettings(
        {
          channelInApp: true,
          giftRecommendations: true,
          remindEvent3Days: true,
        },
        '5',
      );
      const items = controller.listNotifications({ userId: 5 }).items;
      expect(items.length).toBeGreaterThan(0);
      const restored = logsOf(created.id).find(
        (l) => l.sendStatus === 'PENDING',
      );
      expect(restored?.suggestedProducts).toEqual([]);
      expect(restored?.totalReminders).toBe(4);
    }, 20000);
  });

  describe('National holiday reminders (20/11, 20/10, 8/3, Tết...)', () => {
    const vn = (iso: string) => new Date(`${iso}+07:00`);
    const holidayLogs = (key: string) =>
      controller
        .listAdminNotificationLogs({ scope: 'BROADCAST', limit: 1000 })
        .items.filter((l) => l.holidayKey === key);

    beforeEach(() => {
      jest.useFakeTimers({
        now: vn('2026-11-17T07:59:00'),
        doNotFake: ['nextTick', 'setImmediate'],
      });
      controller = new ReminderController(resilientHttp);
      jest
        .spyOn(resilientHttp, 'request')
        .mockRejectedValue(new Error('catalog-service down'));
      jest
        .spyOn(
          controller as unknown as {
            dispatchEmail: () => Promise<{ success: boolean }>;
          },
          'dispatchEmail',
        )
        .mockResolvedValue({ success: true });
    });

    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    const inAppOf = (key: string) =>
      holidayLogs(key).filter((l) => l.userId === 5 && l.channel === 'IN_APP');

    it('should remind 20/11 once per day at 08:00 from 3 days before to the holiday', async () => {
      await controller.runNationalHolidayReminders();
      expect(holidayLogs('NHA_GIAO_VIET_NAM')).toHaveLength(0);

      for (const day of ['17', '18', '19', '20']) {
        jest.setSystemTime(vn(`2026-11-${day}T07:59:00`));
        await controller.runNationalHolidayReminders();
        jest.setSystemTime(vn(`2026-11-${day}T08:00:30`));
        await controller.runNationalHolidayReminders();
        jest.setSystemTime(vn(`2026-11-${day}T15:00:00`));
        await controller.runNationalHolidayReminders();
      }
      jest.setSystemTime(vn('2026-11-21T08:00:30'));
      await controller.runNationalHolidayReminders();

      const inApp = inAppOf('NHA_GIAO_VIET_NAM');
      expect(inApp.map((l) => l.daysBefore).sort()).toEqual([0, 1, 2, 3]);
      expect(inApp.every((l) => l.occurrenceDate === '2026-11-20')).toBe(true);
      // 1 lượt nhắc/ngày gửi ra nhiều kênh (In-app + Email) vẫn chỉ tính 1 lần → 4 lần trong 4 ngày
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
      const midCycle = controller
        .listNationalHolidays('5')
        .items.find((h) => h.key === 'NHA_GIAO_VIET_NAM');
      expect(midCycle?.totalReminders).toBe(4);
      expect(midCycle?.remindersRemaining).toBe(2);
      expect(midCycle?.remindAt).toBe(vn('2026-11-19T08:00:00').toISOString());

      jest.setSystemTime(vn('2026-11-21T09:00:00'));
      const nextYear = controller
        .listNationalHolidays('5')
        .items.find((h) => h.key === 'NHA_GIAO_VIET_NAM');
      expect(nextYear?.remindAt).toBe(vn('2027-11-17T08:00:00').toISOString());
      expect(nextYear?.remindersRemaining).toBe(4);
    });

    it('should follow configured time and days before for holiday reminders', async () => {
      controller.updateNotificationSettings(
        { specialHolidayRemindTime: '20:00', specialHolidayDaysBefore: 1 },
        '5',
      );

      jest.setSystemTime(vn('2026-11-18T20:00:30'));
      await controller.runNationalHolidayReminders();
      expect(inAppOf('NHA_GIAO_VIET_NAM')).toHaveLength(0);

      jest.setSystemTime(vn('2026-11-19T19:59:00'));
      await controller.runNationalHolidayReminders();
      expect(inAppOf('NHA_GIAO_VIET_NAM')).toHaveLength(0);

      jest.setSystemTime(vn('2026-11-19T20:00:30'));
      await controller.runNationalHolidayReminders();
      jest.setSystemTime(vn('2026-11-20T20:00:30'));
      await controller.runNationalHolidayReminders();
      expect(
        inAppOf('NHA_GIAO_VIET_NAM')
          .map((l) => l.daysBefore)
          .sort(),
      ).toEqual([0, 1]);
    }, 20000);

    it('should skip holiday reminders when the toggle is off', async () => {
      controller.updateNotificationSettings(
        { remindSpecialHolidays: false },
        '5',
      );
      jest.setSystemTime(vn('2026-11-17T08:00:30'));
      await controller.runNationalHolidayReminders();
      expect(holidayLogs('NHA_GIAO_VIET_NAM').some((l) => l.userId === 5)).toBe(
        false,
      );
    });

    it('should attach gift suggestions matching the holiday tags from catalog', async () => {
      jest.spyOn(resilientHttp, 'request').mockResolvedValue({
        telemetry: {
          serviceName: 'catalog-service',
          attempts: 1,
          durationMs: 5,
          circuitState: 'CLOSED',
        },
        data: {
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
      } as Awaited<ReturnType<ResilientHttpService['request']>>);

      const res = await controller.triggerHolidayReminder(
        'NHA_GIAO_VIET_NAM',
        '5',
      );
      const inApp = res.items.find((l) => l.channel === 'IN_APP');
      expect(inApp?.suggestedProducts).toEqual([
        { id: 2, name: 'Trà sen', price: 300000 },
      ]);
      expect(inApp?.sendStatus).toBe('SENT');
    });

    it('should reject unknown holiday key with 404', async () => {
      await expect(
        controller.triggerHolidayReminder('UNKNOWN', '5'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('Daily check-in reminder, event edits and admin broadcasts', () => {
    const vn = (iso: string) => new Date(`${iso}+07:00`);
    type HttpCall = { url: string; body?: unknown };
    let calls: HttpCall[];

    const fakeResult = (data: unknown) =>
      ({
        telemetry: {
          serviceName: 'test',
          attempts: 1,
          durationMs: 1,
          circuitState: 'CLOSED',
        },
        data,
      }) as Awaited<ReturnType<ResilientHttpService['request']>>;

    beforeEach(() => {
      jest.useFakeTimers({
        now: vn('2026-11-29T20:00:00'),
        doNotFake: ['nextTick', 'setImmediate'],
      });
      controller = new ReminderController(resilientHttp);
      calls = [];
      jest.spyOn(resilientHttp, 'request').mockImplementation((options) => {
        calls.push({ url: options.url, body: options.body });
        if (options.url.includes('/internal/users/notification-targets')) {
          return Promise.resolve(
            fakeResult({
              items: [
                { id: 1, email: 'tu.user@giftmatch.vn' },
                { id: 5, email: 'tranghz2003@gmail.com' },
                { id: 42, email: 'new.user@giftmatch.vn' },
              ],
              hasNextPage: false,
            }),
          );
        }
        if (options.url.includes('/wallet/checkin/today-status')) {
          return Promise.resolve(fakeResult({ checkedInUserIds: [1] }));
        }
        return Promise.reject(new Error('service down'));
      });
      jest
        .spyOn(
          controller as unknown as {
            dispatchEmail: () => Promise<{ success: boolean }>;
          },
          'dispatchEmail',
        )
        .mockResolvedValue({ success: true });
    });

    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    const checkinLogs = (userId: number) =>
      controller
        .listAdminNotificationLogs({ scope: 'BROADCAST', limit: 1000 })
        .items.filter(
          (l) => l.userId === userId && l.campaign === 'DAILY_CHECKIN',
        );

    it('should remind check-in at 21:00 VN only to users who have not checked in', async () => {
      await controller.refreshUserDirectory(true);

      await controller.runDailyCheckinReminder();
      expect(checkinLogs(5)).toHaveLength(0);

      jest.setSystemTime(vn('2026-11-29T21:00:30'));
      await controller.runDailyCheckinReminder();
      await controller.runDailyCheckinReminder();

      // user 1 đã điểm danh → không nhắc; user 42 (chỉ có trong user-service) vẫn được nhắc
      expect(checkinLogs(1)).toHaveLength(0);
      const logs = checkinLogs(42);
      expect(logs.map((l) => l.channel).sort()).toEqual([
        'EMAIL',
        'IN_APP',
        'WEB_PUSH',
      ]);
      expect(logs[0]?.scheduledAt).toBe(
        vn('2026-11-29T21:00:00').toISOString(),
      );
      expect(logs.every((l) => l.occurrenceDate === '2026-11-29')).toBe(true);
      expect(logs[0]?.targetEmail).toBe('new.user@giftmatch.vn');
      // Log hàng loạt không trộn vào danh sách nhắc sự kiện của Admin
      expect(
        controller
          .listAdminNotificationLogs({ limit: 1000 })
          .items.some((l) => l.campaign),
      ).toBe(false);
    });

    it('should follow the check-in time chosen by the user', async () => {
      controller.updateNotificationSettings(
        { dailyCheckinRemindTime: '22:30' },
        '5',
      );
      jest.setSystemTime(vn('2026-11-29T21:00:30'));
      await controller.runDailyCheckinReminder();
      expect(checkinLogs(5)).toHaveLength(0);

      jest.setSystemTime(vn('2026-11-29T22:30:30'));
      await controller.runDailyCheckinReminder();
      expect(checkinLogs(5).length).toBeGreaterThan(0);
    });

    it('should not re-send after admin deletes the log', async () => {
      jest.setSystemTime(vn('2026-11-29T21:00:30'));
      await controller.runDailyCheckinReminder();
      const [first] = checkinLogs(5);
      expect(first).toBeDefined();
      for (const log of checkinLogs(5)) {
        controller.deleteAdminNotificationLog(String(log.id));
      }
      await controller.runDailyCheckinReminder();
      expect(checkinLogs(5)).toHaveLength(0);
    });

    it('should summarize broadcast runs and paginate recipients', async () => {
      await controller.refreshUserDirectory(true);
      jest.setSystemTime(vn('2026-11-29T21:00:30'));
      await controller.runDailyCheckinReminder();

      const overview = controller.listBroadcastRuns();
      expect(overview.summary.totalUsers).toBeGreaterThanOrEqual(3);
      const keys = overview.items.map((r) => r.holidayKey);
      expect(keys).toEqual(
        expect.arrayContaining(['GIANG_SINH', 'TET_DUONG_LICH']),
      );
      const checkinRun = overview.items.find(
        (r) => r.id === 'DAILY_CHECKIN:2026-11-29',
      );
      expect(checkinRun?.reachedUsers).toBe(2);
      expect(checkinRun?.channels.IN_APP.sent).toBe(2);

      const page = controller.listBroadcastRecipients(
        'DAILY_CHECKIN:2026-11-29',
        { page: 1, limit: 1 },
      );
      expect(page.total).toBe(3);
      expect(page.items).toHaveLength(1);
      expect(Object.keys(page.items[0]?.channels ?? {}).sort()).toEqual([
        'EMAIL',
        'IN_APP',
        'WEB_PUSH',
      ]);
      const configuredRecipients = controller.listBroadcastRecipients(
        'DAILY_CHECKIN:2026-11-29',
        { page: 1, limit: 20 },
      );
      expect(configuredRecipients.items[0]?.remindTime).toBe('21:00');
      expect(configuredRecipients.items[0]?.scheduledAt).toBe(
        vn('2026-11-29T21:00:00').toISOString(),
      );

      const removed = controller.deleteBroadcastRun('DAILY_CHECKIN:2026-11-29');
      expect(removed.deletedCount).toBeGreaterThan(0);
      expect(() => controller.deleteBroadcastRun('BAD')).toThrow(
        BadRequestException,
      );
    });

    it('should list the latest three days of check-in history plus tomorrow', async () => {
      await controller.refreshUserDirectory(true);
      for (const date of [
        '2026-11-26',
        '2026-11-27',
        '2026-11-28',
        '2026-11-29',
      ]) {
        jest.setSystemTime(vn(`${date}T21:00:30`));
        await controller.runDailyCheckinReminder();
      }

      const checkinRuns = controller
        .listBroadcastRuns()
        .items.filter((run) => run.campaign === 'DAILY_CHECKIN');
      expect(checkinRuns.map((run) => run.occurrenceDate).sort()).toEqual([
        '2026-11-27',
        '2026-11-28',
        '2026-11-29',
        '2026-11-30',
      ]);
      // Đợt còn chờ gửi (ngày mai) đứng trước; trong nhóm đã gửi, hôm nay đứng đầu
      expect(checkinRuns[0]?.occurrenceDate).toBe('2026-11-30');
      expect(checkinRuns[1]?.occurrenceDate).toBe('2026-11-29');
    });

    it('should send admin broadcasts through all three channels and list every recipient', async () => {
      jest.setSystemTime(vn('2026-11-29T09:00:20'));
      await controller.refreshUserDirectory(true);
      const result = await controller.createAdminBroadcast({
        title: 'Thông báo chung',
        body: 'Nội dung gửi tới mọi người',
        date: '2026-11-29',
        remindTime: '09:00',
      });

      expect(result.targetUsers).toBe(3);
      expect(result.totalDeliveries).toBe(9);
      const recipients = controller.listBroadcastRecipients(result.runId, {
        page: 1,
        limit: 20,
      });
      expect(recipients.total).toBe(3);
      expect(Object.keys(recipients.items[0]?.channels ?? {}).sort()).toEqual([
        'EMAIL',
        'IN_APP',
        'WEB_PUSH',
      ]);
      expect(
        controller
          .listBroadcastRuns()
          .items.some((run) => run.id === result.runId),
      ).toBe(true);
    });

    it('should schedule admin broadcasts and send them at the chosen time', async () => {
      jest.setSystemTime(vn('2026-11-29T09:00:00'));
      await controller.refreshUserDirectory(true);
      const result = await controller.createAdminBroadcast({
        title: 'Ưu đãi Giáng sinh',
        body: 'Mô tả ưu đãi',
        date: '2026-11-29',
        remindTime: '10:00',
      });
      expect(result.failedDeliveries).toBe(0);
      const pending = controller.listBroadcastRecipients(result.runId, {
        page: 1,
        limit: 20,
      });
      expect(pending.total).toBe(3);
      expect(pending.items.every((r) => r.reminderState === 'PENDING')).toBe(
        true,
      );
      expect(pending.items[0]?.remindTime).toBe('10:00');

      const upcoming = controller
        .listBroadcastRuns()
        .items.find((run) => run.id === result.runId);
      expect(upcoming?.status).toBe('UPCOMING');

      jest.setSystemTime(vn('2026-11-29T10:00:30'));
      await controller.runAdminBroadcasts();
      await controller.runAdminBroadcasts();
      const sent = controller
        .listBroadcastRuns()
        .items.find((run) => run.id === result.runId);
      expect(sent?.reachedUsers).toBe(3);
      expect(sent?.totalDeliveries).toBe(9);
    });

    it('should reject admin broadcasts scheduled in the past', async () => {
      jest.setSystemTime(vn('2026-11-29T09:00:00'));
      await expect(
        controller.createAdminBroadcast({
          title: 'Cũ',
          body: 'Đã qua',
          date: '2026-11-28',
          remindTime: '09:00',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should keep past milestones silent and only accept future reminder times when editing', async () => {
      jest.setSystemTime(vn('2026-11-29T09:00:00'));
      const created = await controller.createEvent({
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
      await expect(
        controller.updateEvent(String(created.id), { remindTime: '08:00' }),
      ).rejects.toThrow(BadRequestException);

      // Giữ nguyên giờ nhắc, chỉ sửa ghi chú → hợp lệ, cấu hình không đổi
      const updated = await controller.updateEvent(String(created.id), {
        notes: 'Thích hoa',
      });
      expect(updated.remindTime).toBe('10:00');
      expect(updated.remindDaysBefore).toEqual([3, 2, 1, 0]);

      // Đổi sang giờ tương lai → hợp lệ; mốc 10:00 hôm nay (đã qua) không bị gửi bù
      await controller.updateEvent(String(created.id), { remindTime: '12:00' });
      jest.setSystemTime(vn('2026-11-29T11:30:00'));
      await controller.runScheduledReminderScan();
      const sent = controller
        .listAdminNotificationLogs({ eventId: created.id, limit: 100 })
        .items.filter((l) => l.sendStatus !== 'PENDING');
      expect(sent).toHaveLength(0);

      jest.setSystemTime(vn('2026-11-29T12:00:30'));
      await controller.runScheduledReminderScan();
      const sentAfter = controller
        .listAdminNotificationLogs({ eventId: created.id, limit: 100 })
        .items.filter((l) => l.sendStatus !== 'PENDING');
      expect(sentAfter.length).toBeGreaterThan(0);
    }, 20000);
  });
});
