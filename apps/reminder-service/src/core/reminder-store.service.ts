import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  AdminBroadcastRecord,
  BroadcastScheduleChange,
  NotificationRecord,
  PushSubscriptionRecord,
  ReminderEventRecord,
  UserNotificationSettingValues,
} from '../common/types/reminder.types';
import { calculateNextOccurrenceSolar } from '../common/utils/vietnamese-lunar.util';
import type { ReminderConfig } from '../config/reminder-config.type';
import {
  buildSeedEvents,
  buildSeedNotificationLogs,
  buildSeedSettings,
} from './seed/reminder-seed.data';

/** Toàn bộ dữ liệu bền vững của reminder-service (dùng khi nạp từ / ghi xuống reminder_db) */
export interface ReminderStoreSnapshot {
  events: ReminderEventRecord[];
  notificationLogs: NotificationRecord[];
  pushSubscriptions: PushSubscriptionRecord[];
  userSettings: Map<number, UserNotificationSettingValues>;
  broadcastScheduleChangedAt: Map<number, BroadcastScheduleChange>;
  adminBroadcasts: Map<string, AdminBroadcastRecord>;
  deliveredKeys: Set<string>;
}

/**
 * Bộ nhớ làm việc (working set) của reminder-service.
 *
 * Mọi service nghiệp vụ đọc/ghi qua lớp này thay vì giữ field riêng trong controller như trước.
 * - Chế độ `memory`: đây là nơi lưu duy nhất (unit test, demo không có DB).
 * - Chế độ `postgres`: ReminderPersistenceService nạp dữ liệu từ reminder_db lúc khởi động
 *   và ghi phần thay đổi xuống DB sau mỗi request / mỗi nhịp cron (write-behind).
 */
@Injectable()
export class ReminderStore {
  events: ReminderEventRecord[] = [];
  /** Mới nhất ở đầu mảng (unshift) */
  notificationLogs: NotificationRecord[] = [];
  pushSubscriptions: PushSubscriptionRecord[] = [];
  readonly userSettings = new Map<number, UserNotificationSettingValues>();
  /** Thời điểm người dùng đổi giờ nhắc điểm danh / ngày lễ — mốc trước đó không gửi bù */
  readonly broadcastScheduleChangedAt = new Map<
    number,
    BroadcastScheduleChange
  >();
  /** Thông báo hàng loạt do Admin lên lịch */
  readonly adminBroadcasts = new Map<string, AdminBroadcastRecord>();
  /**
   * Sổ ghi khóa idempotency các lượt đã gửi theo lịch (độc lập với nhật ký)
   * → Admin xóa nhật ký không làm bộ quét hiểu nhầm là "chưa gửi" và gửi lại.
   */
  readonly deliveredKeys = new Set<string>();
  /** Người dùng được bỏ qua nhắc điểm danh vì đã điểm danh — theo ngày (YYYY-MM-DD); không cần lưu DB */
  readonly checkinSkippedByDate = new Map<string, Set<number>>();

  private logIdSeq = 0;
  private eventIdSeq = 0;
  private pushIdSeq = 0;

  constructor(configService: ConfigService<ReminderConfig, true>) {
    const app = configService.get('app', { infer: true });
    if (app.seedDemoData) {
      this.loadSeedData();
    }
  }

  /** Nạp dữ liệu demo (tính lại ngày diễn ra kế tiếp theo ngày hiện tại) */
  loadSeedData(): void {
    const events = buildSeedEvents().map((event) => ({
      ...event,
      nextOccurrenceSolar: calculateNextOccurrenceSolar(
        event.calendarType,
        event.eventDay,
        event.eventMonth,
        event.eventYear ?? undefined,
        event.isLeapLunarMonth ?? false,
        event.repeatYearly,
      ),
    }));
    this.replaceAll({
      events,
      notificationLogs: buildSeedNotificationLogs(),
      pushSubscriptions: [],
      userSettings: new Map(buildSeedSettings()),
      broadcastScheduleChangedAt: new Map(),
      adminBroadcasts: new Map(),
      deliveredKeys: new Set(),
    });
  }

  /** Thay toàn bộ dữ liệu (dùng khi nạp từ DB) và đặt lại bộ đếm id */
  replaceAll(snapshot: ReminderStoreSnapshot): void {
    this.events = snapshot.events;
    this.notificationLogs = snapshot.notificationLogs;
    this.pushSubscriptions = snapshot.pushSubscriptions;
    this.resetMap(this.userSettings, snapshot.userSettings);
    this.resetMap(
      this.broadcastScheduleChangedAt,
      snapshot.broadcastScheduleChangedAt,
    );
    this.resetMap(this.adminBroadcasts, snapshot.adminBroadcasts);
    this.deliveredKeys.clear();
    for (const key of snapshot.deliveredKeys) this.deliveredKeys.add(key);
    this.checkinSkippedByDate.clear();
    this.logIdSeq = Math.max(0, ...this.notificationLogs.map((l) => l.id));
    this.eventIdSeq = Math.max(0, ...this.events.map((e) => e.id));
    this.pushIdSeq = Math.max(0, ...this.pushSubscriptions.map((s) => s.id));
  }

  /** Cấp id tăng dần, không bao giờ trùng (tránh `length + 1` gây trùng khi đã xóa / seed id lớn) */
  nextLogId(): number {
    this.logIdSeq += 1;
    return this.logIdSeq;
  }

  nextEventId(): number {
    this.eventIdSeq += 1;
    return this.eventIdSeq;
  }

  nextPushSubscriptionId(): number {
    this.pushIdSeq += 1;
    return this.pushIdSeq;
  }

  findEvent(id: number): ReminderEventRecord | undefined {
    return this.events.find((e) => e.id === id);
  }

  /** Xóa các log thỏa điều kiện, trả về số log đã xóa */
  removeLogs(predicate: (log: NotificationRecord) => boolean): number {
    const before = this.notificationLogs.length;
    this.notificationLogs = this.notificationLogs.filter(
      (log) => !predicate(log),
    );
    return before - this.notificationLogs.length;
  }

  /** Khi user-service xác nhận tài khoản đã bị xóa, dọn toàn bộ dữ liệu reminder của user. */
  removeUserData(userId: number): number {
    const eventIds = new Set(
      this.events
        .filter((event) => event.userId === userId)
        .map((event) => event.id),
    );
    const eventsBefore = this.events.length;
    const logsBefore = this.notificationLogs.length;

    this.events = this.events.filter((event) => event.userId !== userId);
    this.removeLogs((log) => log.userId === userId);
    this.pushSubscriptions = this.pushSubscriptions.filter(
      (subscription) => subscription.userId !== userId,
    );
    this.userSettings.delete(userId);
    this.broadcastScheduleChangedAt.delete(userId);
    this.checkinSkippedByDate.forEach((userIds) => userIds.delete(userId));

    for (const key of [...this.deliveredKeys]) {
      const eventKeyMatch = /^EVENT:(\d+):/.exec(key);
      if (eventKeyMatch && eventIds.has(Number(eventKeyMatch[1]))) {
        this.deliveredKeys.delete(key);
      }
    }

    return (
      eventsBefore -
      this.events.length +
      (logsBefore - this.notificationLogs.length)
    );
  }

  /** Khi hồ sơ người nhận bị xóa, dọn các sự kiện/log gắn recipientId đó. */
  removeRecipientData(recipientId: number): {
    eventsRemoved: number;
    logsRemoved: number;
  } {
    const eventIds = new Set(
      this.events
        .filter((event) => event.recipientId === recipientId)
        .map((event) => event.id),
    );
    const eventsBefore = this.events.length;
    this.events = this.events.filter(
      (event) => event.recipientId !== recipientId,
    );
    const logsBefore = this.notificationLogs.length;
    this.removeLogs((log) =>
      log.eventId !== null && log.eventId !== undefined
        ? eventIds.has(log.eventId)
        : false,
    );
    for (const key of [...this.deliveredKeys]) {
      const match = /^EVENT:(\d+):/.exec(key);
      if (match && eventIds.has(Number(match[1]))) {
        this.deliveredKeys.delete(key);
      }
    }
    return {
      eventsRemoved: eventsBefore - this.events.length,
      logsRemoved: logsBefore - this.notificationLogs.length,
    };
  }

  /** Thống kê nhanh cho /health */
  stats() {
    return {
      events: this.events.length,
      notificationLogs: this.notificationLogs.length,
      pushSubscriptions: this.pushSubscriptions.length,
      userSettings: this.userSettings.size,
      adminBroadcasts: this.adminBroadcasts.size,
      deliveredKeys: this.deliveredKeys.size,
    };
  }

  private resetMap<K, V>(target: Map<K, V>, source: Map<K, V>): void {
    target.clear();
    for (const [key, value] of source) target.set(key, value);
  }
}
