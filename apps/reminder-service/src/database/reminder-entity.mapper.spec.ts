import { createDefaultNotificationSettings } from '../common/utils/notification-settings.util';
import {
  buildSeedEvents,
  buildSeedNotificationLogs,
} from '../core/seed/reminder-seed.data';
import {
  eventFromEntity,
  eventToEntity,
  logFromEntity,
  logToEntity,
  settingFromEntity,
  settingToEntity,
} from './reminder-entity.mapper';

/** Bỏ các khóa undefined (DB lưu thành NULL) để so sánh bản ghi trước/sau khi qua DB */
function definedOnly<T extends object>(record: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(record).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

describe('reminder-entity.mapper (RAM ↔ bảng reminder_db)', () => {
  it('should round-trip every seed event through recipient_event without losing data', () => {
    for (const event of buildSeedEvents()) {
      const restored = eventFromEntity(eventToEntity(event));
      expect(restored).toMatchObject(definedOnly(event));
    }
  });

  it('should round-trip every seed notification through notification_log without losing data', () => {
    for (const log of buildSeedNotificationLogs()) {
      const restored = logFromEntity(logToEntity(log));
      expect(restored).toMatchObject(definedOnly(log));
    }
  });

  it('should be stable after a second round-trip so the diff flush does not rewrite rows', () => {
    for (const log of buildSeedNotificationLogs()) {
      const once = logFromEntity(logToEntity(log));
      expect(logFromEntity(logToEntity(once))).toEqual(once);
    }
    for (const event of buildSeedEvents()) {
      const once = eventFromEntity(eventToEntity(event));
      expect(eventFromEntity(eventToEntity(once))).toEqual(once);
    }
  });

  it('should keep user settings and schedule-change timestamps in one row', () => {
    const row = {
      userId: 5,
      settings: {
        ...createDefaultNotificationSettings(),
        channelInApp: false,
        dailyCheckinRemindTime: '22:30',
      },
      changedAt: { checkin: Date.UTC(2026, 10, 29, 3) },
    };
    const restored = settingFromEntity(settingToEntity(row));
    expect(restored.userId).toBe(5);
    expect(restored.settings).toMatchObject(row.settings);
    expect(restored.changedAt.checkin).toBe(row.changedAt.checkin);
  });
});
