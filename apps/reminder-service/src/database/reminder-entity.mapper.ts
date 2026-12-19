/**
 * Chuyển đổi 2 chiều giữa domain record (dùng trong service) và entity TypeORM (dòng trong reminder_db).
 * Tách riêng để service nghiệp vụ không phụ thuộc vào ORM.
 */
import type {
  AdminBroadcastRecord,
  BroadcastScheduleChange,
  NotificationRecord,
  PushSubscriptionRecord,
  ReminderEventRecord,
  UserNotificationSettingValues,
} from '../common/types/reminder.types';
import {
  AdminBroadcastEntity,
  NotificationLogEntity,
  PushSubscriptionEntity,
  RecipientEventEntity,
  UserNotificationSettingEntity,
} from './entities';

const toDate = (iso: string | null | undefined): Date | null =>
  iso ? new Date(iso) : null;
const toIso = (date: Date | null | undefined): string | null =>
  date ? new Date(date).toISOString() : null;

// ---------------------------------------------------------------- recipient_event

export function eventToEntity(r: ReminderEventRecord): RecipientEventEntity {
  return Object.assign(new RecipientEventEntity(), {
    id: r.id,
    userId: r.userId,
    userEmail: r.userEmail ?? null,
    recipientId: r.recipientId,
    recipientNameSnapshot: r.recipientNameSnapshot.slice(0, 100),
    recipientRelationship: r.recipientRelationship ?? null,
    title: r.title,
    eventType: r.eventType,
    calendarType: r.calendarType,
    eventDay: r.eventDay,
    eventMonth: r.eventMonth,
    eventYear: r.eventYear ?? null,
    isLeapLunarMonth: r.isLeapLunarMonth ?? false,
    repeatYearly: r.repeatYearly,
    nextOccurrenceSolar: r.nextOccurrenceSolar,
    remindDaysBefore: r.remindDaysBefore,
    remindTime: r.remindTime,
    notifyChannels: r.notifyChannels,
    isActive: r.isActive,
    giftPrepared: r.giftPrepared ?? false,
    notes: r.notes ?? null,
    scheduleChangedAt: toDate(r.scheduleChangedAt),
    createdAt: new Date(r.createdAt),
    updatedAt: new Date(r.updatedAt),
  });
}

export function eventFromEntity(e: RecipientEventEntity): ReminderEventRecord {
  return {
    id: e.id,
    userId: e.userId,
    userEmail: e.userEmail,
    recipientId: e.recipientId,
    recipientNameSnapshot: e.recipientNameSnapshot,
    recipientRelationship: e.recipientRelationship,
    title: e.title,
    eventType: e.eventType,
    calendarType: e.calendarType === 'LUNAR' ? 'LUNAR' : 'SOLAR',
    eventDay: e.eventDay,
    eventMonth: e.eventMonth,
    eventYear: e.eventYear,
    isLeapLunarMonth: e.isLeapLunarMonth,
    repeatYearly: e.repeatYearly,
    nextOccurrenceSolar: e.nextOccurrenceSolar,
    remindDaysBefore: e.remindDaysBefore ?? [],
    remindTime: e.remindTime,
    notifyChannels: e.notifyChannels ?? [],
    isActive: e.isActive,
    giftPrepared: e.giftPrepared ?? false,
    notes: e.notes,
    ...(e.scheduleChangedAt
      ? { scheduleChangedAt: new Date(e.scheduleChangedAt).toISOString() }
      : {}),
    createdAt: new Date(e.createdAt).toISOString(),
    updatedAt: new Date(e.updatedAt).toISOString(),
  };
}

// ---------------------------------------------------------------- notification_log

export function logToEntity(r: NotificationRecord): NotificationLogEntity {
  return Object.assign(new NotificationLogEntity(), {
    id: r.id,
    userId: r.userId,
    eventId: r.eventId ?? null,
    targetEmail: r.targetEmail ?? null,
    campaign: r.campaign ?? null,
    broadcastId: r.broadcastId ?? null,
    holidayKey: r.holidayKey ?? null,
    occurrenceDate: r.occurrenceDate ?? null,
    daysBefore: r.daysBefore ?? null,
    channel: r.channel,
    category: r.category,
    iconType: r.iconType,
    title: r.title,
    body: r.body,
    actionUrl: r.actionUrl ?? null,
    actionLabel: r.actionLabel ?? null,
    isMandatory: r.isMandatory,
    suggestedProducts: r.suggestedProducts ?? null,
    sendStatus: r.sendStatus,
    retryCount: r.retryCount ?? 0,
    lastError: r.lastError ?? null,
    fallbackReason: r.fallbackReason ?? null,
    eventTitle: r.eventTitle ?? null,
    recipientName: r.recipientName ?? null,
    userNote: r.userNote ?? null,
    progress: {
      eventDate: r.eventDate ?? null,
      remindMilestones: r.remindMilestones ?? null,
      remindersRemaining: r.remindersRemaining ?? null,
      totalReminders: r.totalReminders ?? null,
      nextReminderAt: r.nextReminderAt ?? null,
    },
    isRead: r.isRead,
    scheduledAt: toDate(r.scheduledAt),
    sentAt: toDate(r.sentAt),
    readAt: toDate(r.readAt),
    createdAt: new Date(r.createdAt),
  });
}

export function logFromEntity(e: NotificationLogEntity): NotificationRecord {
  const progress = e.progress ?? {};
  return {
    id: e.id,
    userId: e.userId,
    eventId: e.eventId,
    targetEmail: e.targetEmail,
    campaign: (e.campaign as NotificationRecord['campaign']) ?? null,
    broadcastId: e.broadcastId,
    holidayKey: e.holidayKey,
    occurrenceDate: e.occurrenceDate,
    daysBefore: e.daysBefore,
    channel: e.channel,
    category: e.category as NotificationRecord['category'],
    iconType: e.iconType as NotificationRecord['iconType'],
    title: e.title,
    body: e.body,
    actionUrl: e.actionUrl,
    actionLabel: e.actionLabel,
    isMandatory: e.isMandatory,
    ...(e.suggestedProducts ? { suggestedProducts: e.suggestedProducts } : {}),
    sendStatus: e.sendStatus as NotificationRecord['sendStatus'],
    retryCount: e.retryCount,
    lastError: e.lastError,
    fallbackReason: e.fallbackReason,
    eventTitle: e.eventTitle,
    recipientName: e.recipientName,
    userNote: e.userNote,
    eventDate: progress.eventDate ?? null,
    remindMilestones: progress.remindMilestones ?? null,
    remindersRemaining: progress.remindersRemaining ?? null,
    totalReminders: progress.totalReminders ?? null,
    nextReminderAt: progress.nextReminderAt ?? null,
    isRead: e.isRead,
    scheduledAt: toIso(e.scheduledAt),
    sentAt: toIso(e.sentAt),
    readAt: toIso(e.readAt),
    createdAt: new Date(e.createdAt).toISOString(),
  };
}

// ---------------------------------------------------------------- push_subscription

export function pushToEntity(
  r: PushSubscriptionRecord,
): PushSubscriptionEntity {
  return Object.assign(new PushSubscriptionEntity(), {
    id: r.id,
    userId: r.userId,
    userEmail: r.userEmail ?? null,
    endpoint: r.endpoint,
    p256dhKey: r.p256dhKey,
    authKey: r.authKey,
    userAgent: r.userAgent ?? null,
    isActive: r.isActive,
    goneAt: toDate(r.goneAt),
    createdAt: new Date(r.createdAt),
    updatedAt: new Date(r.updatedAt),
  });
}

export function pushFromEntity(
  e: PushSubscriptionEntity,
): PushSubscriptionRecord {
  return {
    id: e.id,
    userId: e.userId,
    userEmail: e.userEmail,
    endpoint: e.endpoint,
    p256dhKey: e.p256dhKey,
    authKey: e.authKey,
    userAgent: e.userAgent,
    isActive: e.isActive,
    goneAt: toIso(e.goneAt),
    createdAt: new Date(e.createdAt).toISOString(),
    updatedAt: new Date(e.updatedAt).toISOString(),
  };
}

// ---------------------------------------------------------------- user_notification_setting

export interface SettingRow {
  userId: number;
  settings: UserNotificationSettingValues;
  changedAt: BroadcastScheduleChange;
}

export function settingToEntity(
  row: SettingRow,
): UserNotificationSettingEntity {
  return Object.assign(new UserNotificationSettingEntity(), {
    userId: row.userId,
    ...row.settings,
    checkinChangedAt:
      row.changedAt.checkin !== undefined
        ? new Date(row.changedAt.checkin)
        : null,
    holidayChangedAt:
      row.changedAt.holiday !== undefined
        ? new Date(row.changedAt.holiday)
        : null,
    updatedAt: new Date(),
  });
}

export function settingFromEntity(
  e: UserNotificationSettingEntity,
): SettingRow {
  const changedAt: BroadcastScheduleChange = {};
  if (e.checkinChangedAt)
    changedAt.checkin = new Date(e.checkinChangedAt).getTime();
  if (e.holidayChangedAt)
    changedAt.holiday = new Date(e.holidayChangedAt).getTime();
  return {
    userId: e.userId,
    changedAt,
    settings: {
      accountSecurity: e.accountSecurity,
      criticalTransactions: e.criticalTransactions,
      remindEvent7Days: e.remindEvent7Days,
      remindEvent3Days: e.remindEvent3Days,
      remindEvent1Day: e.remindEvent1Day,
      remindEventSameDay: e.remindEventSameDay,
      giftRecommendations: e.giftRecommendations,
      priceDropAlerts: e.priceDropAlerts,
      promotionsAndVouchers: e.promotionsAndVouchers,
      dailyCheckinReminder: e.dailyCheckinReminder,
      dailyCheckinRemindTime: e.dailyCheckinRemindTime,
      luckySpinReminder: e.luckySpinReminder,
      remindSpecialHolidays: e.remindSpecialHolidays,
      specialHolidayRemindTime: e.specialHolidayRemindTime,
      specialHolidayDaysBefore: e.specialHolidayDaysBefore,
      channelWebPush: e.channelWebPush,
      channelEmail: e.channelEmail,
      channelInApp: e.channelInApp,
    },
  };
}

// ---------------------------------------------------------------- admin_broadcast

export function broadcastToEntity(
  r: AdminBroadcastRecord,
): AdminBroadcastEntity {
  return Object.assign(new AdminBroadcastEntity(), {
    id: r.id,
    title: r.title,
    body: r.body,
    date: r.date,
    remindTime: r.remindTime,
    scheduledAt: new Date(r.scheduledAt),
    createdAt: new Date(r.createdAt),
  });
}

export function broadcastFromEntity(
  e: AdminBroadcastEntity,
): AdminBroadcastRecord {
  return {
    id: e.id,
    title: e.title,
    body: e.body,
    date: e.date,
    remindTime: e.remindTime,
    scheduledAt: new Date(e.scheduledAt).toISOString(),
    createdAt: new Date(e.createdAt).toISOString(),
  };
}
