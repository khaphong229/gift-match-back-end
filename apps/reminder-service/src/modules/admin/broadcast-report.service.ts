import { Injectable } from '@nestjs/common';
import {
  ADMIN_BROADCAST_CATCH_UP_MS,
  ADMIN_BROADCAST_CHANNELS,
  CHECKIN_HISTORY_DAYS,
  DEFAULT_CHECKIN_REMIND_TIME,
  HOLIDAY_HISTORY_DAYS,
} from '../../common/constants/reminder.constants';
import type {
  BroadcastCampaign,
  NotificationRecord,
} from '../../common/types/reminder.types';
import {
  DEFAULT_HOLIDAY_DAYS_BEFORE,
  DEFAULT_HOLIDAY_REMIND_TIME,
  findNationalHoliday,
  getNextHolidayOccurrence,
  NATIONAL_HOLIDAYS,
  type NationalHoliday,
} from '../../common/utils/national-holidays.util';
import { paginate } from '../../common/utils/query.util';
import {
  addDaysToDateStr,
  formatVnDateTime,
  getVnDateStr,
  vnDateTime,
} from '../../common/utils/vn-time.util';
import { NotificationPreferenceService } from '../../core/notification-preference.service';
import { ReminderStore } from '../../core/reminder-store.service';
import { UserDirectoryService } from '../integrations/user-directory.service';
import {
  buildBroadcastRunId,
  filterRunLogs,
  parseBroadcastRunId,
} from './broadcast-run-id.util';
import { QueryBroadcastRecipientsDto } from './dto/admin-notification-log.dto';

type RunStatus = 'COMPLETED' | 'UPCOMING' | 'IN_PROGRESS';
type DeliveryChannel = 'IN_APP' | 'EMAIL' | 'WEB_PUSH';

interface ChannelStats {
  sent: number;
  fallback: number;
  failed: number;
}

export interface BroadcastRunView {
  id: string;
  campaign: BroadcastCampaign;
  title: string;
  holidayKey: string | null;
  giftIdeas: string | null;
  recipientHint: string;
  occurrenceDate: string;
  status: RunStatus;
  scheduleText: string;
  nextSendAt: string | null;
  nextSendAtText: string | null;
  lastScheduledAtText: string;
  targetUsers: number;
  customScheduleUsers: number;
  reachedUsers: number;
  failedUsers: number;
  totalDeliveries: number;
  channels: Record<DeliveryChannel, ChannelStats>;
  lastSentAt: string | null;
  days: Array<{
    date: string;
    daysBefore: number;
    reachedUsers: number;
    isPast: boolean;
    isToday: boolean;
  }>;
}

interface ChannelCell {
  logId: number | null;
  status: NotificationRecord['sendStatus'] | 'NOT_SENT' | 'DISABLED';
  lastError: string | null;
  sentAt: string | null;
}

interface RecipientRow {
  key: string;
  userId: number;
  targetEmail: string | null;
  daysBefore: number;
  remindTime: string | null;
  scheduledAt: string;
  sentAt: string | null;
  channels: Partial<Record<DeliveryChannel, ChannelCell>>;
}

type ReminderState =
  | 'DISABLED'
  | 'FAILED'
  | 'REMINDED'
  | 'SKIPPED_CHECKED_IN'
  | 'PENDING'
  | 'NOT_SENT';

/** Đang chờ gửi lên đầu → quá giờ chưa nhắc / lỗi → đã tắt → đã nhắc / đã điểm danh ở cuối */
const STATE_RANK: Record<ReminderState, number> = {
  PENDING: 0,
  FAILED: 1,
  NOT_SENT: 1,
  DISABLED: 2,
  SKIPPED_CHECKED_IN: 3,
  REMINDED: 3,
};

/**
 * Báo cáo gửi hàng loạt cho Admin (chỉ đọc):
 * - Tổng quan mỗi đợt (điểm danh / ngày lễ / thông báo Admin) — 1 dòng thống kê.
 * - Danh sách người nhận của 1 đợt — mỗi dòng 1 người dùng / 1 ngày nhắc, gộp trạng thái 3 kênh.
 */
@Injectable()
export class BroadcastReportService {
  constructor(
    private readonly store: ReminderStore,
    private readonly preferences: NotificationPreferenceService,
    private readonly userDirectory: UserDirectoryService,
  ) {}

  listRuns() {
    const todayVn = getVnDateStr();
    const nowMs = Date.now();
    const userIds = this.userDirectory.getBroadcastUserIds();

    const checkinUsers = userIds.filter((uid) =>
      this.preferences.isCheckinReminderEnabled(uid),
    );
    const holidayUsers = userIds.filter(
      (uid) => this.preferences.getHolidaySetting(uid).enabled,
    );
    const checkinCustom = checkinUsers.filter(
      (uid) =>
        this.preferences.getCheckinRemindTime(uid) !==
        DEFAULT_CHECKIN_REMIND_TIME,
    ).length;
    const holidayCustom = holidayUsers.filter((uid) => {
      const s = this.preferences.getHolidaySetting(uid);
      return (
        s.remindTime !== DEFAULT_HOLIDAY_REMIND_TIME ||
        s.daysBefore !== DEFAULT_HOLIDAY_DAYS_BEFORE
      );
    }).length;
    const checkinTimes = [
      ...new Set([
        DEFAULT_CHECKIN_REMIND_TIME,
        ...checkinUsers.map((uid) =>
          this.preferences.getCheckinRemindTime(uid),
        ),
      ]),
    ];
    const holidayTimes = [
      ...new Set([
        DEFAULT_HOLIDAY_REMIND_TIME,
        ...holidayUsers.map(
          (uid) => this.preferences.getHolidaySetting(uid).remindTime,
        ),
      ]),
    ];

    const logsByRun = this.groupLogsByRun();
    const runs: BroadcastRunView[] = [];

    const toRun = (params: {
      runId: string;
      campaign: BroadcastCampaign;
      title: string;
      holiday: NationalHoliday | null;
      occurrenceDate: string;
      startDate: string;
      firstSendAt: Date;
      targetUsers: number;
      customScheduleUsers: number;
      scheduleText: string;
      totalDays: number;
      remindTimes: string[];
    }): BroadcastRunView => {
      const summary = summarizeBroadcastLogs(logsByRun.get(params.runId) ?? []);
      const lastSendAt = vnDateTime(
        params.occurrenceDate,
        params.campaign === 'DAILY_CHECKIN'
          ? DEFAULT_CHECKIN_REMIND_TIME
          : DEFAULT_HOLIDAY_REMIND_TIME,
      );
      const status: RunStatus =
        todayVn > params.occurrenceDate
          ? 'COMPLETED'
          : nowMs < params.firstSendAt.getTime()
            ? 'UPCOMING'
            : 'IN_PROGRESS';
      // Lần gửi kế tiếp: giờ hẹn sớm nhất còn ở tương lai (theo giờ từng người dùng cấu hình)
      const futureSendTimes = Array.from({ length: params.totalDays }, (_, i) =>
        addDaysToDateStr(params.startDate, i),
      )
        .flatMap((day) =>
          params.remindTimes.map((time) => vnDateTime(day, time).getTime()),
        )
        .filter((ms) => ms > nowMs);
      const nextSendAt =
        futureSendTimes.length > 0
          ? new Date(Math.min(...futureSendTimes))
          : null;
      const days =
        params.campaign === 'NATIONAL_HOLIDAY'
          ? Array.from({ length: params.totalDays }, (_, i) => {
              const date = addDaysToDateStr(params.startDate, i);
              const daysBefore = params.totalDays - 1 - i;
              return {
                date,
                daysBefore,
                reachedUsers: summary.reachedByDay.get(daysBefore)?.size ?? 0,
                isPast: date < todayVn,
                isToday: date === todayVn,
              };
            })
          : [];
      return {
        id: params.runId,
        campaign: params.campaign,
        title: params.title,
        holidayKey: params.holiday?.key ?? null,
        giftIdeas: params.holiday?.giftIdeas ?? null,
        recipientHint:
          params.holiday?.recipientHint ?? 'Người dùng chưa điểm danh',
        occurrenceDate: params.occurrenceDate,
        status,
        scheduleText: params.scheduleText,
        nextSendAt: nextSendAt?.toISOString() ?? null,
        nextSendAtText: nextSendAt ? formatVnDateTime(nextSendAt) : null,
        lastScheduledAtText: formatVnDateTime(lastSendAt),
        targetUsers: params.targetUsers,
        customScheduleUsers: params.customScheduleUsers,
        reachedUsers: summary.reachedUsers,
        failedUsers: summary.failedUsers,
        totalDeliveries: summary.totalDeliveries,
        channels: summary.channels,
        lastSentAt: summary.lastSentAt,
        days,
      };
    };

    // Điểm danh: 3 ngày gần nhất (hôm nay + 2 ngày trước) và ngày mai để xem trước
    const checkinDates = Array.from(
      { length: CHECKIN_HISTORY_DAYS + 1 },
      (_, i) => addDaysToDateStr(todayVn, 1 - i),
    );
    for (const date of checkinDates) {
      const [, mm, dd] = date.split('-');
      runs.push(
        toRun({
          runId: `DAILY_CHECKIN:${date}`,
          campaign: 'DAILY_CHECKIN',
          title: `Nhắc điểm danh nhận Xu GiGi · ${dd}/${mm}`,
          holiday: null,
          occurrenceDate: date,
          startDate: date,
          firstSendAt: vnDateTime(date, DEFAULT_CHECKIN_REMIND_TIME),
          targetUsers: checkinUsers.length,
          customScheduleUsers: checkinCustom,
          scheduleText: `Hằng ngày lúc ${DEFAULT_CHECKIN_REMIND_TIME} (In-app, Email, Web Push) — chỉ người chưa điểm danh`,
          totalDays: 1,
          remindTimes: checkinTimes,
        }),
      );
    }

    // Ngày lễ: đợt sắp tới + đợt gần nhất đã qua (trong vòng 1 năm) + các đợt đã có log
    const holidayRuns = new Map<
      string,
      { holiday: NationalHoliday; date: string }
    >();
    const oneYearAgo = addDaysToDateStr(todayVn, -HOLIDAY_HISTORY_DAYS);
    for (const holiday of NATIONAL_HOLIDAYS) {
      const next = getNextHolidayOccurrence(holiday, todayVn);
      const previous = getNextHolidayOccurrence(holiday, oneYearAgo);
      for (const date of new Set([next, previous])) {
        holidayRuns.set(`NATIONAL_HOLIDAY:${holiday.key}:${date}`, {
          holiday,
          date,
        });
      }
    }
    for (const runId of logsByRun.keys()) {
      if (!runId.startsWith('NATIONAL_HOLIDAY:') || holidayRuns.has(runId)) {
        continue;
      }
      const [, key, date] = runId.split(':');
      const holiday = key ? findNationalHoliday(key) : undefined;
      if (holiday && date && date >= oneYearAgo) {
        holidayRuns.set(runId, { holiday, date });
      }
    }
    for (const [runId, { holiday, date }] of holidayRuns) {
      const startDate = addDaysToDateStr(date, -DEFAULT_HOLIDAY_DAYS_BEFORE);
      const [, mm, dd] = date.split('-');
      runs.push(
        toRun({
          runId,
          campaign: 'NATIONAL_HOLIDAY',
          title: `${holiday.name} · ${dd}/${mm}/${date.slice(0, 4)}`,
          holiday,
          occurrenceDate: date,
          startDate,
          firstSendAt: vnDateTime(startDate, DEFAULT_HOLIDAY_REMIND_TIME),
          targetUsers: holidayUsers.length,
          customScheduleUsers: holidayCustom,
          scheduleText: `Mỗi ngày 1 lần lúc ${DEFAULT_HOLIDAY_REMIND_TIME}, từ trước ${DEFAULT_HOLIDAY_DAYS_BEFORE} ngày đến đúng ngày (${DEFAULT_HOLIDAY_DAYS_BEFORE + 1} lần)`,
          totalDays: DEFAULT_HOLIDAY_DAYS_BEFORE + 1,
          remindTimes: holidayTimes,
        }),
      );
    }

    // Thông báo Admin đã lên lịch: mỗi lịch 1 đợt
    const adminRunIds = new Set<string>();
    for (const record of this.store.adminBroadcasts.values()) {
      const runId = `ADMIN_CUSTOM:${record.id}`;
      adminRunIds.add(runId);
      const summary = summarizeBroadcastLogs(logsByRun.get(runId) ?? []);
      const scheduledAt = new Date(record.scheduledAt);
      const dueAt = scheduledAt.getTime();
      const status: RunStatus =
        nowMs < dueAt
          ? 'UPCOMING'
          : nowMs - dueAt <= ADMIN_BROADCAST_CATCH_UP_MS &&
              summary.reachedUsers < userIds.length
            ? 'IN_PROGRESS'
            : 'COMPLETED';
      runs.push({
        id: runId,
        campaign: 'ADMIN_CUSTOM',
        title: record.title,
        holidayKey: null,
        giftIdeas: null,
        recipientHint: 'Toàn bộ tài khoản người dùng',
        occurrenceDate: record.date,
        status,
        scheduleText: `Nhắc lúc ${formatVnDateTime(scheduledAt)} qua In-App, Email, Web Push — ${record.body}`,
        nextSendAt: status === 'UPCOMING' ? record.scheduledAt : null,
        nextSendAtText:
          status === 'UPCOMING' ? formatVnDateTime(scheduledAt) : null,
        lastScheduledAtText: formatVnDateTime(scheduledAt),
        targetUsers: Math.max(userIds.length, summary.reachedUsers),
        customScheduleUsers: 0,
        reachedUsers: summary.reachedUsers,
        failedUsers: summary.failedUsers,
        totalDeliveries: summary.totalDeliveries,
        channels: summary.channels,
        lastSentAt: summary.lastSentAt,
        days: [],
      });
    }

    // Đợt Admin đã bị xóa lịch nhưng vẫn còn log
    for (const [runId, logs] of logsByRun) {
      if (
        !runId.startsWith('ADMIN_CUSTOM:') ||
        adminRunIds.has(runId) ||
        logs.length === 0
      ) {
        continue;
      }
      const firstLog = logs[0];
      if (!firstLog) continue;
      const summary = summarizeBroadcastLogs(logs);
      runs.push({
        id: runId,
        campaign: 'ADMIN_CUSTOM',
        title: firstLog.title,
        holidayKey: null,
        giftIdeas: null,
        recipientHint: 'Toàn bộ tài khoản người dùng',
        occurrenceDate: firstLog.occurrenceDate ?? todayVn,
        status: 'COMPLETED',
        scheduleText: 'Gửi ngay qua In-App, Email và Web Push',
        nextSendAt: null,
        nextSendAtText: null,
        lastScheduledAtText: summary.lastSentAt
          ? formatVnDateTime(new Date(summary.lastSentAt))
          : 'Chưa gửi',
        targetUsers: new Set(logs.map((log) => log.userId)).size,
        customScheduleUsers: 0,
        reachedUsers: summary.reachedUsers,
        failedUsers: summary.failedUsers,
        totalDeliveries: summary.totalDeliveries,
        channels: summary.channels,
        lastSentAt: summary.lastSentAt,
        days: [],
      });
    }

    // Đợt còn chờ gửi lên trước (lần gửi kế tiếp gần nhất trước); đợt đã gửi nằm cuối (mới nhất trước)
    const pastReferenceTime = (run: BroadcastRunView) => {
      if (run.lastSentAt) return new Date(run.lastSentAt).getTime();
      const defaultTime =
        run.campaign === 'DAILY_CHECKIN'
          ? DEFAULT_CHECKIN_REMIND_TIME
          : DEFAULT_HOLIDAY_REMIND_TIME;
      return vnDateTime(run.occurrenceDate, defaultTime).getTime();
    };
    runs.sort((a, b) => {
      if (a.nextSendAt && b.nextSendAt) {
        return (
          new Date(a.nextSendAt).getTime() - new Date(b.nextSendAt).getTime()
        );
      }
      if (a.nextSendAt) return -1;
      if (b.nextSendAt) return 1;
      return pastReferenceTime(b) - pastReferenceTime(a);
    });

    return {
      summary: {
        totalUsers: userIds.length,
        checkinEnabledUsers: checkinUsers.length,
        holidayEnabledUsers: holidayUsers.length,
        inProgressRuns: runs.filter((r) => r.status === 'IN_PROGRESS').length,
        upcomingRuns: runs.filter((r) => r.status === 'UPCOMING').length,
      },
      items: runs,
    };
  }

  listRecipients(runId: string, query: QueryBroadcastRecipientsDto) {
    const run = parseBroadcastRunId(runId);
    const rows = new Map<string, RecipientRow>();

    // 1. Các lượt đã gửi (gửi lại → giữ bản ghi mới nhất của mỗi kênh)
    for (const l of filterRunLogs(this.store.notificationLogs, runId)) {
      const daysBefore = l.daysBefore ?? 0;
      const key = `${l.userId}:${daysBefore}`;
      const sentAt = l.sentAt ?? l.createdAt;
      const row: RecipientRow = rows.get(key) ?? {
        key,
        userId: l.userId,
        targetEmail: l.targetEmail ?? null,
        daysBefore,
        remindTime: null,
        scheduledAt: l.scheduledAt ?? sentAt,
        sentAt,
        channels: {},
      };
      if (!row.sentAt || sentAt > row.sentAt) row.sentAt = sentAt;
      const channel = l.channel as DeliveryChannel;
      const existing = row.channels[channel];
      if (!existing || !existing.sentAt || sentAt >= existing.sentAt) {
        row.channels[channel] = {
          logId: l.id,
          status: l.sendStatus,
          lastError: l.lastError ?? null,
          sentAt,
        };
      }
      rows.set(key, row);
    }

    // 2. Các lượt theo cấu hình (chưa gửi / sắp gửi / đã tắt)
    const now = Date.now();
    const addConfiguredRow = (params: {
      userId: number;
      daysBefore: number;
      remindTime: string;
      scheduledAt: Date;
      /** Kênh sẽ gửi; mặc định theo cài đặt người dùng, rỗng = người dùng đã tắt loại nhắc này */
      channels?: readonly string[];
    }) => {
      const { userId, daysBefore, remindTime, scheduledAt } = params;
      const key = `${userId}:${daysBefore}`;
      const row: RecipientRow = rows.get(key) ?? {
        key,
        userId,
        targetEmail: this.userDirectory.resolveUserEmail(userId) || null,
        daysBefore,
        remindTime,
        scheduledAt: scheduledAt.toISOString(),
        sentAt: null,
        channels: {},
      };
      row.remindTime = remindTime;
      row.scheduledAt = scheduledAt.toISOString();
      const enabledChannels =
        params.channels ?? this.preferences.getBroadcastChannels(userId);
      for (const channel of ADMIN_BROADCAST_CHANNELS) {
        if (row.channels[channel]) continue;
        const enabled = enabledChannels.includes(channel);
        row.channels[channel] = {
          logId: null,
          status: !enabled
            ? 'DISABLED'
            : scheduledAt.getTime() <= now
              ? 'NOT_SENT'
              : 'PENDING',
          lastError: null,
          sentAt: null,
        };
      }
      rows.set(key, row);
    };

    const userIds = this.userDirectory.getBroadcastUserIds();
    if (run.campaign === 'DAILY_CHECKIN') {
      for (const userId of userIds) {
        const remindTime = this.preferences.getCheckinRemindTime(userId);
        addConfiguredRow({
          userId,
          daysBefore: 0,
          remindTime,
          scheduledAt: vnDateTime(run.occurrenceDate, remindTime),
          channels: this.preferences.isCheckinReminderEnabled(userId)
            ? undefined
            : [],
        });
      }
    } else if (run.campaign === 'NATIONAL_HOLIDAY') {
      for (const userId of userIds) {
        const setting = this.preferences.getHolidaySetting(userId);
        if (!setting.enabled) {
          addConfiguredRow({
            userId,
            daysBefore: 0,
            remindTime: setting.remindTime,
            scheduledAt: vnDateTime(run.occurrenceDate, setting.remindTime),
            channels: [],
          });
          continue;
        }
        for (
          let daysBefore = 0;
          daysBefore <= setting.daysBefore;
          daysBefore++
        ) {
          addConfiguredRow({
            userId,
            daysBefore,
            remindTime: setting.remindTime,
            scheduledAt: vnDateTime(
              run.occurrenceDate,
              setting.remindTime,
              daysBefore,
            ),
          });
        }
      }
    } else {
      // Thông báo Admin: mọi người dùng, đủ 3 kênh, cùng giờ hẹn
      const record = this.store.adminBroadcasts.get(run.broadcastId);
      if (record) {
        for (const userId of userIds) {
          addConfiguredRow({
            userId,
            daysBefore: 0,
            remindTime: record.remindTime,
            scheduledAt: new Date(record.scheduledAt),
            channels: ADMIN_BROADCAST_CHANNELS,
          });
        }
      }
    }

    // 3. Trạng thái tổng hợp của mỗi dòng (gộp 3 kênh)
    const skippedUsers =
      run.campaign === 'DAILY_CHECKIN'
        ? (this.store.checkinSkippedByDate.get(run.occurrenceDate) ??
          new Set<number>())
        : new Set<number>();
    const cellsOf = (r: RecipientRow) => Object.values(r.channels);
    const reminderStateOf = (r: RecipientRow): ReminderState => {
      const activeCells = cellsOf(r).filter((c) => c.status !== 'DISABLED');
      if (activeCells.length === 0) return 'DISABLED';
      if (activeCells.some((c) => c.status === 'FAILED')) return 'FAILED';
      if (
        activeCells.some(
          (c) => c.status === 'SENT' || c.status === 'SENT_WITH_FALLBACK',
        )
      ) {
        return 'REMINDED';
      }
      if (skippedUsers.has(r.userId)) return 'SKIPPED_CHECKED_IN';
      if (activeCells.some((c) => c.status === 'PENDING')) return 'PENDING';
      return 'NOT_SENT';
    };

    let list = [...rows.values()].map((r) => ({
      ...r,
      reminderState: reminderStateOf(r),
    }));

    // 4. Lọc
    if (query.channel && query.channel !== 'ALL') {
      const ch = query.channel as DeliveryChannel;
      list = list.filter(
        (r) => r.channels[ch] && r.channels[ch]?.status !== 'DISABLED',
      );
    }
    if (query.status && query.status !== 'ALL') {
      list = list.filter((r) => {
        const cells = cellsOf(r);
        const activeCells = cells.filter((cell) => cell.status !== 'DISABLED');
        if (query.status === 'FAILED') {
          return cells.some((c) => c.status === 'FAILED');
        }
        if (query.status === 'SENT_WITH_FALLBACK') {
          return cells.some((c) => c.status === 'SENT_WITH_FALLBACK');
        }
        if (query.status === 'NOT_SENT') {
          return (
            r.reminderState === 'NOT_SENT' || r.reminderState === 'PENDING'
          );
        }
        return activeCells.length > 0 && r.reminderState === 'REMINDED';
      });
    }
    if (query.daysBefore !== undefined) {
      list = list.filter((r) => r.daysBefore === Number(query.daysBefore));
    }
    if (query.search && query.search.trim() !== '') {
      const term = query.search.toLowerCase().trim();
      list = list.filter(
        (r) =>
          String(r.userId) === term ||
          (r.targetEmail ?? '').toLowerCase().includes(term),
      );
    }

    // 5. Sắp xếp
    const scheduledMs = (r: RecipientRow) => new Date(r.scheduledAt).getTime();
    const sentMs = (r: RecipientRow) =>
      new Date(r.sentAt ?? r.scheduledAt).getTime();
    list.sort((a, b) => {
      const rank = STATE_RANK[a.reminderState] - STATE_RANK[b.reminderState];
      if (rank !== 0) return rank;
      if (a.reminderState === 'PENDING') {
        return scheduledMs(a) - scheduledMs(b) || a.userId - b.userId;
      }
      if (STATE_RANK[a.reminderState] === 3) {
        return sentMs(b) - sentMs(a) || a.userId - b.userId;
      }
      return (
        Math.abs(scheduledMs(a) - now) - Math.abs(scheduledMs(b) - now) ||
        a.userId - b.userId
      );
    });

    const page = query.page ? Number(query.page) : 1;
    const limit = query.limit ? Number(query.limit) : 20;
    return { runId, ...paginate(list, page, limit) };
  }

  private groupLogsByRun(): Map<string, NotificationRecord[]> {
    const logsByRun = new Map<string, NotificationRecord[]>();
    for (const l of this.store.notificationLogs) {
      if (l.sendStatus === 'PENDING') continue;
      const runId = buildBroadcastRunId(l);
      if (!runId) continue;
      const list = logsByRun.get(runId) ?? [];
      list.push(l);
      logsByRun.set(runId, list);
    }
    return logsByRun;
  }
}

/** Thống kê gọn 1 đợt gửi: số người đã nhận, số người lỗi, số lượt theo kênh & trạng thái */
function summarizeBroadcastLogs(logs: NotificationRecord[]) {
  const emptyStats = (): ChannelStats => ({ sent: 0, fallback: 0, failed: 0 });
  const channels: Record<DeliveryChannel, ChannelStats> = {
    IN_APP: emptyStats(),
    EMAIL: emptyStats(),
    WEB_PUSH: emptyStats(),
  };
  const reached = new Set<number>();
  const failedUsers = new Set<number>();
  const reachedByDay = new Map<number, Set<number>>();
  let lastSentAt: string | null = null;
  for (const l of logs) {
    reached.add(l.userId);
    const stats = channels[l.channel as DeliveryChannel];
    if (stats) {
      if (l.sendStatus === 'FAILED') stats.failed += 1;
      else if (l.sendStatus === 'SENT_WITH_FALLBACK') stats.fallback += 1;
      else stats.sent += 1;
    }
    if (l.sendStatus === 'FAILED') failedUsers.add(l.userId);
    const day = l.daysBefore ?? 0;
    const dayUsers = reachedByDay.get(day) ?? new Set<number>();
    dayUsers.add(l.userId);
    reachedByDay.set(day, dayUsers);
    const sentAt = l.sentAt ?? l.createdAt;
    if (!lastSentAt || sentAt > lastSentAt) lastSentAt = sentAt;
  }
  return {
    reachedUsers: reached.size,
    failedUsers: failedUsers.size,
    totalDeliveries: logs.length,
    channels,
    reachedByDay,
    lastSentAt,
  };
}
