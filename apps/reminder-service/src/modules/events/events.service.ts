import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DEFAULT_DEMO_USER_ID,
  DEFAULT_EVENT_REMIND_TIME,
  DEFAULT_NOTIFY_CHANNELS,
  DEFAULT_REMIND_DAYS_BEFORE,
} from '../../common/constants/reminder.constants';
import type { ReminderEventRecord } from '../../common/types/reminder.types';
import { calculateNextOccurrenceSolar } from '../../common/utils/vietnamese-lunar.util';
import {
  computeDaysRemaining,
  getVnDateStr,
  getVnParts,
  pad2,
  vnDateTime,
} from '../../common/utils/vn-time.util';
import { NotificationPreferenceService } from '../../core/notification-preference.service';
import { ReminderStore } from '../../core/reminder-store.service';
import { RecipientClient } from '../integrations/recipient.client';
import { CreateEventDto } from './dto/create-event.dto';
import { UpdateEventDto } from './dto/update-event.dto';
import { validateCalendarDate } from './event-date.validator';
import { EventScheduleService } from './event-schedule.service';

/** Các field thay đổi sẽ làm đổi lịch nhắc → mốc trước thời điểm đổi không gửi bù */
const SCHEDULE_FIELDS = [
  'calendarType',
  'eventDay',
  'eventMonth',
  'eventYear',
  'isLeapLunarMonth',
  'repeatYearly',
  'remindDaysBefore',
  'remindTime',
  'isActive',
] as const;

/** CRUD sự kiện tặng quà + các rule 4xx của SVC-4 */
@Injectable()
export class EventsService {
  constructor(
    private readonly store: ReminderStore,
    private readonly schedule: EventScheduleService,
    private readonly preferences: NotificationPreferenceService,
    private readonly recipientClient: RecipientClient,
  ) {}

  list(userId?: number, month?: number, recipientId?: number) {
    const uid = userId ?? DEFAULT_DEMO_USER_ID;
    return this.store.events
      .filter((e) => e.userId === uid)
      .filter((e) => recipientId === undefined || e.recipientId === recipientId)
      .filter((e) => month === undefined || e.eventMonth === month)
      .map((e) => this.withDaysLeft(e));
  }

  listUpcoming(userId?: number) {
    const uid = userId ?? DEFAULT_DEMO_USER_ID;
    return this.store.events
      .filter((e) => e.userId === uid && e.isActive)
      .map((e) => this.withDaysLeft(e))
      .sort((a, b) => a.daysLeft - b.daysLeft);
  }

  getById(id: number, userId?: number) {
    return this.withDaysLeft(this.findOrThrow(id, userId));
  }

  /**
   * Tạo sự kiện:
   * 1. Rule 4xx: ngày Âm/Dương lịch phải tồn tại (400 INVALID_CALENDAR_DATE).
   * 2. Gọi SVC-1 kiểm tra người nhận (404 RECIPIENT_NOT_FOUND; SVC-1 sập → dùng tên snapshot).
   *    3. Cho phép một người nhận có nhiều sự kiện trong cùng một ngày.
   * 4. Tính ngày Dương lịch diễn ra kế tiếp và lên lịch PENDING.
   */
  async create(dto: CreateEventDto): Promise<ReminderEventRecord> {
    validateCalendarDate(
      dto.calendarType,
      dto.eventDay,
      dto.eventMonth,
      dto.eventYear,
      dto.isLeapLunarMonth ?? false,
    );

    if (dto.notifyChannels !== undefined && dto.notifyChannels.length === 0) {
      throw new BadRequestException({
        errorCode: 'VALIDATION_ERROR',
        message: 'Phải chọn ít nhất một kênh nhận nhắc.',
      });
    }

    const recipientId = dto.recipientId ?? 0;
    let recipientName =
      dto.recipientNameSnapshot ||
      (dto.recipientId ? `Người nhận #${dto.recipientId}` : 'Người nhận');
    if (recipientId > 0) {
      recipientName =
        (await this.recipientClient.findRecipientName(recipientId)) ??
        recipientName;
    }

    const nextOccurrenceSolar = calculateNextOccurrenceSolar(
      dto.calendarType,
      dto.eventDay,
      dto.eventMonth,
      dto.eventYear,
      dto.isLeapLunarMonth ?? false,
      dto.repeatYearly ?? true,
    );
    const notifyChannels =
      dto.notifyChannels && dto.notifyChannels.length > 0
        ? dto.notifyChannels
        : DEFAULT_NOTIFY_CHANNELS;
    if (notifyChannels.length === 0) {
      throw new BadRequestException({
        errorCode: 'VALIDATION_ERROR',
        message: 'Phải chọn ít nhất một kênh nhận nhắc.',
      });
    }
    if (dto.remindTime) {
      this.assertCreateRemindTimeInFuture(dto, nextOccurrenceSolar);
    }

    this.assertNotDuplicate({
      userId: dto.userId,
      recipientId,
      eventType: dto.eventType,
      eventDay: dto.eventDay,
      eventMonth: dto.eventMonth,
      title: dto.title,
    });

    const nowIso = new Date().toISOString();
    const created: ReminderEventRecord = {
      id: this.store.nextEventId(),
      userId: dto.userId,
      userEmail: dto.userEmail ?? null,
      recipientId,
      recipientNameSnapshot: recipientName,
      recipientRelationship: dto.recipientRelationship ?? null,
      title: dto.title,
      eventType: dto.eventType,
      calendarType: dto.calendarType,
      eventDay: dto.eventDay,
      eventMonth: dto.eventMonth,
      eventYear: dto.eventYear ?? null,
      isLeapLunarMonth: dto.isLeapLunarMonth ?? false,
      repeatYearly: dto.repeatYearly ?? true,
      nextOccurrenceSolar,
      remindDaysBefore: dto.remindDaysBefore ?? DEFAULT_REMIND_DAYS_BEFORE,
      remindTime: dto.remindTime ?? DEFAULT_EVENT_REMIND_TIME,
      notifyChannels,
      isActive: true,
      giftPrepared: dto.giftPrepared ?? false,
      notes: dto.notes ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.store.events.push(created);
    this.schedule.ensureUpcomingPendingLogs();
    return this.withDaysLeft(created);
  }

  /** Cập nhật sự kiện; đổi giờ nhắc trong ngày có mốc nhắc thì giờ mới phải ở tương lai */
  async update(
    id: number,
    body: UpdateEventDto,
    userId?: number,
  ): Promise<ReminderEventRecord> {
    const found = this.findOrThrow(id, userId);

    const calendarType = body.calendarType ?? found.calendarType;
    const eventDay = body.eventDay ?? found.eventDay;
    const eventMonth = body.eventMonth ?? found.eventMonth;
    const eventYear = body.eventYear ?? found.eventYear ?? undefined;
    const isLeap = body.isLeapLunarMonth ?? found.isLeapLunarMonth ?? false;

    const dateChanged =
      body.calendarType !== undefined ||
      body.eventDay !== undefined ||
      body.eventMonth !== undefined ||
      body.eventYear !== undefined;
    if (dateChanged) {
      validateCalendarDate(
        calendarType,
        eventDay,
        eventMonth,
        eventYear,
        isLeap,
      );
    }

    // Đổi người nhận → hỏi SVC-1 lấy tên mới (404 nếu không tồn tại)
    let recipientNameSnapshot = found.recipientNameSnapshot;
    if (body.recipientId && body.recipientId !== found.recipientId) {
      recipientNameSnapshot =
        (await this.recipientClient.findRecipientName(body.recipientId)) ??
        recipientNameSnapshot;
    }
    recipientNameSnapshot = body.recipientNameSnapshot ?? recipientNameSnapshot;

    const repeatYearly = body.repeatYearly ?? found.repeatYearly;
    const nextOccurrenceSolar = calculateNextOccurrenceSolar(
      calendarType,
      eventDay,
      eventMonth,
      eventYear,
      isLeap,
      repeatYearly,
    );

    const scheduleChanged = SCHEDULE_FIELDS.some(
      (field) =>
        body[field] !== undefined &&
        JSON.stringify(body[field]) !== JSON.stringify(found[field]),
    );

    this.assertNotDuplicate(
      {
        userId: found.userId,
        recipientId: body.recipientId ?? found.recipientId,
        eventType: body.eventType ?? found.eventType,
        eventDay,
        eventMonth,
        title: body.title ?? found.title,
      },
      found.id,
    );

    if (body.remindTime !== undefined && body.remindTime !== found.remindTime) {
      this.assertRemindTimeInFuture(found, body, nextOccurrenceSolar);
    }

    const nowIso = new Date().toISOString();
    Object.assign(found, body, {
      recipientNameSnapshot,
      nextOccurrenceSolar,
      updatedAt: nowIso,
      // Mốc nhắc có giờ hẹn trước thời điểm đổi lịch → coi như đã qua, không nhắc nữa
      ...(scheduleChanged ? { scheduleChangedAt: nowIso } : {}),
    });

    // Xóa PENDING cũ của sự kiện và tái tạo theo cấu hình mới
    this.store.removeLogs(
      (l) => l.eventId === found.id && l.sendStatus === 'PENDING',
    );
    this.schedule.ensureUpcomingPendingLogs();
    return this.withDaysLeft(found);
  }

  delete(id: number, userId?: number) {
    if (userId !== undefined) {
      this.findOrThrow(id, userId);
    }
    const idx = this.store.events.findIndex((e) => e.id === id);
    if (idx === -1) throw this.notFound(id);
    const [removed] = this.store.events.splice(idx, 1);
    this.store.removeLogs(
      (l) => l.eventId === removed.id && l.sendStatus === 'PENDING',
    );
    // Giống ràng buộc DB `ON DELETE SET NULL`: log đã gửi vẫn giữ lại làm lịch sử
    for (const log of this.store.notificationLogs) {
      if (log.eventId === removed.id) log.eventId = null;
    }
    return { deleted: true, id: removed.id };
  }

  /** Rule 4xx: hôm nay có mốc nhắc thì giờ nhắc mới phải sau thời điểm hiện tại */
  private assertRemindTimeInFuture(
    found: ReminderEventRecord,
    body: UpdateEventDto,
    nextOccurrenceSolar: string,
  ): void {
    if (!body.remindTime) return;
    const preview = {
      ...found,
      ...body,
      nextOccurrenceSolar,
    } as ReminderEventRecord;
    if (!preview.isActive) return;
    const remindTime = body.remindTime;

    const hasFutureMilestone = this.preferences
      .getEffectiveMilestones(preview)
      .some(
        (daysBefore) =>
          vnDateTime(nextOccurrenceSolar, remindTime, daysBefore).getTime() >
          Date.now(),
      );

    if (nextOccurrenceSolar === getVnDateStr() && !hasFutureMilestone) {
      const now = getVnParts();
      throw new BadRequestException({
        errorCode: 'REMIND_TIME_IN_PAST',
        message: `Hôm nay có lịch nhắc, giờ nhắc mới phải sau ${pad2(now.hours)}:${pad2(now.minutes)}. Vui lòng chọn giờ trong tương lai.`,
      });
    }
  }

  /** Khi tạo sự kiện diễn ra hôm nay, giờ nhắc phải lớn hơn giờ hiện tại. */
  private assertCreateRemindTimeInFuture(
    dto: CreateEventDto,
    nextOccurrenceSolar: string,
  ): void {
    if (nextOccurrenceSolar !== getVnDateStr()) return;
    if (!dto.remindTime) return;
    const preview: ReminderEventRecord = {
      id: 0,
      userId: dto.userId,
      recipientId: dto.recipientId ?? 0,
      recipientNameSnapshot: dto.recipientNameSnapshot ?? '',
      title: dto.title,
      eventType: dto.eventType,
      calendarType: dto.calendarType,
      eventDay: dto.eventDay,
      eventMonth: dto.eventMonth,
      repeatYearly: dto.repeatYearly ?? true,
      nextOccurrenceSolar,
      remindDaysBefore: dto.remindDaysBefore ?? DEFAULT_REMIND_DAYS_BEFORE,
      remindTime: dto.remindTime,
      notifyChannels: dto.notifyChannels ?? DEFAULT_NOTIFY_CHANNELS,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const hasMilestoneToday = this.preferences
      .getEffectiveMilestones(preview)
      .includes(computeDaysRemaining(nextOccurrenceSolar));
    if (!hasMilestoneToday) return;
    const reminderTime = vnDateTime(getVnDateStr(), dto.remindTime);
    if (reminderTime.getTime() <= Date.now()) {
      const now = getVnParts();
      throw new BadRequestException({
        errorCode: 'REMIND_TIME_IN_PAST',
        message: `Giờ nhắc hôm nay đã qua. Vui lòng chọn giờ sau ${pad2(now.hours)}:${pad2(now.minutes)}.`,
      });
    }
  }

  /**
   * 409 DUPLICATE_EVENT: khớp đúng unique index uq_recipient_event_duplicate của reminder_db
   * (cùng user, cùng người nhận > 0, cùng loại, cùng ngày/tháng, cùng tên). Không chặn ở đây thì
   * RAM nhận bản trùng nhưng ghi DB lỗi mãi và sự kiện mất khi khởi động lại.
   * Cùng người nhận, cùng ngày nhưng KHÁC tên vẫn được phép.
   */
  private assertNotDuplicate(
    candidate: Pick<
      ReminderEventRecord,
      | 'userId'
      | 'recipientId'
      | 'eventType'
      | 'eventDay'
      | 'eventMonth'
      | 'title'
    >,
    ignoreId?: number,
  ): void {
    if (candidate.recipientId <= 0) return;
    const duplicate = this.store.events.find(
      (e) =>
        e.id !== ignoreId &&
        e.userId === candidate.userId &&
        e.recipientId === candidate.recipientId &&
        e.eventType === candidate.eventType &&
        e.eventDay === candidate.eventDay &&
        e.eventMonth === candidate.eventMonth &&
        e.title === candidate.title,
    );
    if (duplicate) {
      throw new ConflictException({
        errorCode: 'DUPLICATE_EVENT',
        message: `Người nhận này đã có sự kiện "${candidate.title}" vào ngày ${candidate.eventDay}/${candidate.eventMonth} (sự kiện #${duplicate.id}).`,
        existingEventId: duplicate.id,
      });
    }
  }

  private findOrThrow(id: number, userId?: number): ReminderEventRecord {
    const found = this.store.findEvent(id);
    if (!found || (userId !== undefined && found.userId !== userId)) {
      throw this.notFound(id);
    }
    return found;
  }

  private notFound(id: number): NotFoundException {
    return new NotFoundException({
      errorCode: 'EVENT_NOT_FOUND',
      message: `Không tìm thấy sự kiện #${id}`,
    });
  }

  private withDaysLeft(
    event: ReminderEventRecord,
  ): ReminderEventRecord & { daysLeft: number } {
    return {
      ...event,
      daysLeft: computeDaysRemaining(event.nextOccurrenceSolar),
    };
  }
}
