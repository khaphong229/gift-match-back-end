import { BadRequestException } from '@nestjs/common';
import {
  createReminderTestApp,
  ReminderTestApp,
} from '../../testing/reminder-test-app';
import { NotificationCategoryFilter } from './dto/query-notification.dto';
import { NotificationSettingsService } from '../settings/notification-settings.service';
import { NotificationsService } from './notifications.service';

describe('NotificationsService & NotificationSettingsService', () => {
  let app: ReminderTestApp;
  let notifications: NotificationsService;
  let settings: NotificationSettingsService;

  beforeEach(async () => {
    app = await createReminderTestApp();
    notifications = app.get(NotificationsService);
    settings = app.get(NotificationSettingsService);
  });

  afterEach(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  it('should list notifications with category filter and unread count', () => {
    const all = notifications.list({ userId: 1 });
    expect(all.items.length).toBeGreaterThan(0);
    expect(all.unreadCount).toBeGreaterThanOrEqual(1);

    const reminderOnly = notifications.list({
      userId: 1,
      category: NotificationCategoryFilter.REMINDER,
    });
    expect(reminderOnly.items.every((n) => n.category === 'REMINDER')).toBe(
      true,
    );
  });

  it('should mark a notification as read and mark all as read', () => {
    const unread = notifications
      .list({ userId: 1 })
      .items.find((n) => !n.isRead);
    expect(unread).toBeDefined();

    const readRes = notifications.markAsRead(unread!.id, 1);
    expect(readRes.isRead).toBe(true);
    expect(readRes.readAt).toBeDefined();

    const markAllRes = notifications.markAllAsRead(1);
    expect(markAllRes.success).toBe(true);
    expect(markAllRes.unreadCount).toBe(0);
  });

  it('should reject deleting mandatory security notifications with 400', () => {
    const mandatory = notifications
      .list({ userId: 1 })
      .items.find((n) => n.isMandatory);
    expect(mandatory).toBeDefined();
    expect(() => notifications.delete(mandatory!.id, 1)).toThrow(
      BadRequestException,
    );
  });

  it('should reject disabling mandatory notifications in settings with 400', () => {
    expect(() => settings.update(1, { accountSecurity: false })).toThrow(
      BadRequestException,
    );
    expect(() => settings.update(1, { criticalTransactions: false })).toThrow(
      BadRequestException,
    );
  });

  it('should update optional notification settings successfully', () => {
    const updated = settings.update(1, {
      remindEvent7Days: false,
      promotionsAndVouchers: true,
    });

    expect(updated.remindEvent7Days).toBe(false);
    expect(updated.promotionsAndVouchers).toBe(true);
    expect(updated.accountSecurity).toBe(true);
    expect(updated.criticalTransactions).toBe(true);
  });
});
