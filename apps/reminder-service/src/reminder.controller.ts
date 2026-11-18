import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResilientHttpService } from '@app/common';
import { CreateEventDto } from './dto/create-event.dto';
import { UpdateEventDto } from './dto/update-event.dto';
import {
  calculateNextOccurrenceSolar,
  isValidSolarDate,
  validateLunarDate,
} from './utils/vietnamese-lunar.util';

export interface ReminderEventRecord {
  id: number;
  userId: number;
  recipientId: number;
  recipientNameSnapshot: string;
  recipientRelationship?: string | null;
  title: string;
  eventType: string;
  calendarType: 'SOLAR' | 'LUNAR';
  eventDay: number;
  eventMonth: number;
  eventYear?: number | null;
  isLeapLunarMonth?: boolean;
  repeatYearly: boolean;
  nextOccurrenceSolar: string;
  remindDaysBefore: number[];
  remindTime: string;
  notifyChannels: string[];
  isActive: boolean;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
  daysLeft?: number;
}

@Controller()
export class ReminderHealthController {
  @Get('health')
  @ApiTags('Health')
  @ApiOperation({
    summary: 'Healthcheck chuẩn cho SVC-4 (Reminder & Notification Service)',
  })
  health() {
    return {
      status: 'ok',
      service: 'reminder-service (SVC-4)',
      owner: 'Hòa',
      database: process.env.REMINDER_DATABASE_NAME ?? 'reminder_db',
      timestamp: new Date().toISOString(),
    };
  }
}

@ApiTags('Events & Reminders (M06)')
@Controller({ version: '1' })
export class ReminderController {
  private readonly events: ReminderEventRecord[] = [
    {
      id: 1,
      userId: 1,
      recipientId: 1,
      recipientNameSnapshot: 'Chị Lan',
      recipientRelationship: 'Sếp',
      title: 'Sinh nhật chị Lan',
      eventType: 'BIRTHDAY',
      calendarType: 'SOLAR',
      eventDay: 3,
      eventMonth: 10,
      eventYear: 1985,
      isLeapLunarMonth: false,
      repeatYearly: true,
      nextOccurrenceSolar: '2026-10-03',
      remindDaysBefore: [7, 3, 1],
      remindTime: '08:00',
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
      isActive: true,
      notes: 'Chị thích trà thảo mộc, tránh nước hoa',
      createdAt: '2026-09-01T08:00:00.000Z',
      updatedAt: '2026-09-01T08:00:00.000Z',
    },
    {
      id: 2,
      userId: 1,
      recipientId: 2,
      recipientNameSnapshot: 'Mẹ, chị Hà, cô Mai',
      recipientRelationship: 'Gia đình',
      title: '20/10 · Phụ nữ Việt Nam',
      eventType: 'HOLIDAY',
      calendarType: 'SOLAR',
      eventDay: 20,
      eventMonth: 10,
      repeatYearly: true,
      nextOccurrenceSolar: '2026-10-20',
      remindDaysBefore: [7, 3, 1],
      remindTime: '08:00',
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
      isActive: true,
      notes: 'Tặng hoa hoặc khăn lụa',
      createdAt: '2026-09-01T08:00:00.000Z',
      updatedAt: '2026-09-01T08:00:00.000Z',
    },
    {
      id: 3,
      userId: 1,
      recipientId: 3,
      recipientNameSnapshot: 'Thu Hà (Người yêu)',
      recipientRelationship: 'Người yêu',
      title: 'Kỷ niệm 2 năm yêu',
      eventType: 'ANNIVERSARY',
      calendarType: 'SOLAR',
      eventDay: 25,
      eventMonth: 10,
      eventYear: 2024,
      repeatYearly: true,
      nextOccurrenceSolar: '2026-10-25',
      remindDaysBefore: [7, 3, 1],
      remindTime: '08:00',
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
      isActive: true,
      notes: 'Quà trang sức hoặc bữa tối lãng mạn',
      createdAt: '2026-09-01T08:00:00.000Z',
      updatedAt: '2026-09-01T08:00:00.000Z',
    },
    {
      id: 4,
      userId: 1,
      recipientId: 1,
      recipientNameSnapshot: 'Gia đình',
      recipientRelationship: 'Gia đình',
      title: 'Rằm tháng 9 (Âm lịch)',
      eventType: 'HOLIDAY',
      calendarType: 'LUNAR',
      eventDay: 15,
      eventMonth: 9,
      repeatYearly: true,
      nextOccurrenceSolar: '2026-10-24',
      remindDaysBefore: [3, 1],
      remindTime: '08:00',
      notifyChannels: ['WEB_PUSH'],
      isActive: true,
      notes: 'Chuẩn bị trà sen và bánh',
      createdAt: '2026-09-01T08:00:00.000Z',
      updatedAt: '2026-09-01T08:00:00.000Z',
    },
  ];

  private readonly notificationLogs: Array<{
    id: number;
    userId: number;
    eventId: number;
    title: string;
    body: string;
    suggestedProducts: Array<{ id: number; name: string; price: number }>;
    sendStatus: 'SENT' | 'SENT_WITH_FALLBACK' | 'FAILED';
    channel: string;
    isRead: boolean;
    createdAt: string;
  }> = [];

  constructor(private readonly resilientHttp: ResilientHttpService) {
    for (const event of this.events) {
      event.nextOccurrenceSolar = calculateNextOccurrenceSolar(
        event.calendarType,
        event.eventDay,
        event.eventMonth,
        event.eventYear ?? undefined,
        event.isLeapLunarMonth ?? false,
        event.repeatYearly,
      );
    }
  }

  /**
   * Hàm phụ trợ tính số ngày còn lại đến sự kiện
   */
  private computeDaysRemaining(dateSolarStr: string): number {
    const today = new Date();
    const todayMidnight = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
    );
    const [y, m, d] = dateSolarStr.split('-').map(Number);
    const targetMidnight = new Date(y, m - 1, d);
    return Math.ceil(
      (targetMidnight.getTime() - todayMidnight.getTime()) /
        (1000 * 60 * 60 * 24),
    );
  }

  /**
   * Validate ngày Âm / Dương lịch (Rule 4xx bắt buộc)
   */
  private validateCalendarDate(
    calendarType: 'SOLAR' | 'LUNAR',
    day: number,
    month: number,
    year?: number,
    isLeap: boolean = false,
  ) {
    if (calendarType === 'LUNAR') {
      const res = validateLunarDate(day, month, year ?? 2026, isLeap);
      if (!res.isValid) {
        throw new BadRequestException({
          errorCode: 'INVALID_LUNAR_DATE',
          message: res.message,
        });
      }
    } else {
      const valid = isValidSolarDate(day, month, year ?? 2026);
      if (!valid) {
        throw new BadRequestException({
          errorCode: 'INVALID_CALENDAR_DATE',
          message: `Ngày ${day}/${month} Dương lịch không tồn tại (tháng 2 tối đa 28/29 ngày, các tháng khác 30/31 ngày).`,
        });
      }
    }
  }

  @Get('events')
  @ApiOperation({
    summary:
      'M06: Danh sách tất cả sự kiện của người dùng (có thể lọc theo tháng/recipient)',
  })
  listEvents(
    @Query('userId') userId?: string,
    @Query('month') month?: string,
    @Query('recipientId') recipientId?: string,
  ) {
    const uid = userId ? Number(userId) : 1;
    let result = this.events.filter((e) => e.userId === uid);

    if (recipientId) {
      result = result.filter((e) => e.recipientId === Number(recipientId));
    }

    if (month) {
      const m = Number(month);
      result = result.filter((e) => e.eventMonth === m);
    }

    return result.map((e) => ({
      ...e,
      daysLeft: this.computeDaysRemaining(e.nextOccurrenceSolar),
    }));
  }

  @Get('events/upcoming')
  @ApiOperation({
    summary:
      'M06: Danh sách sự kiện sắp tới của người dùng (tính đếm ngược ngày, sắp xếp tăng dần)',
  })
  listUpcomingEvents(@Query('userId') userId?: string) {
    const uid = userId ? Number(userId) : 1;
    const activeEvents = this.events.filter(
      (e) => e.userId === uid && e.isActive,
    );

    return activeEvents
      .map((e) => ({
        ...e,
        daysLeft: this.computeDaysRemaining(e.nextOccurrenceSolar),
      }))
      .sort((a, b) => a.daysLeft - b.daysLeft);
  }

  @Get('events/:id')
  @ApiOperation({ summary: 'M06: Xem chi tiết một sự kiện' })
  getEventById(@Param('id') id: string) {
    const found = this.events.find((e) => e.id === Number(id));
    if (!found) {
      throw new NotFoundException({
        errorCode: 'EVENT_NOT_FOUND',
        message: `Không tìm thấy sự kiện #${id}`,
      });
    }
    return {
      ...found,
      daysLeft: this.computeDaysRemaining(found.nextOccurrenceSolar),
    };
  }

  @Post('events')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M06: Tạo sự kiện mới (Kiểm tra ngày Âm/Dương lịch + Gọi SVC-1 kiểm tra hồ sơ người nhận hợp lệ)',
  })
  async createEvent(@Body() dto: CreateEventDto) {
    // 1. Kiểm tra ngày hợp lệ (Rule 4xx)
    this.validateCalendarDate(
      dto.calendarType,
      dto.eventDay,
      dto.eventMonth,
      dto.eventYear,
      dto.isLeapLunarMonth ?? false,
    );

    // 2. Kiểm tra hồ sơ người nhận (SVC-1) hoặc sử dụng tên snapshot người nhận mới
    const userServiceUrl =
      process.env.USER_SERVICE_URL ?? 'http://localhost:3001';
    let recipientName =
      dto.recipientNameSnapshot ||
      (dto.recipientId ? `Người nhận #${dto.recipientId}` : 'Người nhận');

    const recipientId = dto.recipientId ?? 0;

    if (recipientId > 0) {
      try {
        const recipientRes = await this.resilientHttp.request<{
          id: number;
          name: string;
        }>({
          serviceName: 'user-service',
          url: `${userServiceUrl}/api/v1/recipients/${recipientId}`,
          method: 'GET',
          timeoutMs: 2000,
          maxRetries: 1,
        });

        if (recipientRes?.data?.name) {
          recipientName = recipientRes.data.name;
        }
      } catch (error: unknown) {
        const httpErr = error as { status?: number; statusCode?: number };
        if (httpErr.status === 404 || httpErr.statusCode === 404) {
          throw new NotFoundException({
            errorCode: 'RECIPIENT_NOT_FOUND',
            message: `Không tìm thấy hồ sơ người nhận #${recipientId} tại SVC-1 (user-service).`,
          });
        }
        // Nếu SVC-1 tạm thời bận hoặc tắt, giữ snapshot mặc định để không làm đứt quãng demo
      }
    }

    // 3. Tự động tính ngày Dương lịch diễn ra tiếp theo (nextOccurrenceSolar)
    const nextOccurrenceSolar = calculateNextOccurrenceSolar(
      dto.calendarType,
      dto.eventDay,
      dto.eventMonth,
      dto.eventYear,
      dto.isLeapLunarMonth ?? false,
      dto.repeatYearly ?? true,
    );

    const created: ReminderEventRecord = {
      id: this.events.length + 1,
      userId: dto.userId,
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
      remindDaysBefore: dto.remindDaysBefore ?? [7, 3, 1],
      remindTime: dto.remindTime ?? '08:00',
      notifyChannels: dto.notifyChannels ?? ['WEB_PUSH', 'EMAIL'],
      isActive: true,
      notes: dto.notes ?? null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      daysLeft: this.computeDaysRemaining(nextOccurrenceSolar),
    };

    this.events.push(created);
    return created;
  }

  @Patch('events/:id')
  @ApiOperation({
    summary: 'M06: Cập nhật sự kiện (sửa ngày, mốc nhắc, bật/tắt nhắc)',
  })
  async updateEvent(@Param('id') id: string, @Body() body: UpdateEventDto) {
    const found = this.events.find((e) => e.id === Number(id));
    if (!found) {
      throw new NotFoundException({
        errorCode: 'EVENT_NOT_FOUND',
        message: `Không tìm thấy sự kiện #${id}`,
      });
    }

    const calendarType = body.calendarType ?? found.calendarType;
    const eventDay = body.eventDay ?? found.eventDay;
    const eventMonth = body.eventMonth ?? found.eventMonth;
    const eventYear = body.eventYear ?? found.eventYear ?? undefined;
    const isLeap = body.isLeapLunarMonth ?? found.isLeapLunarMonth ?? false;

    // Validate lại ngày nếu có thay đổi
    if (
      body.calendarType !== undefined ||
      body.eventDay !== undefined ||
      body.eventMonth !== undefined ||
      body.eventYear !== undefined
    ) {
      this.validateCalendarDate(
        calendarType,
        eventDay,
        eventMonth,
        eventYear,
        isLeap,
      );
    }

    // Nếu đổi recipientId, gọi SVC-1 kiểm tra
    if (body.recipientId && body.recipientId !== found.recipientId) {
      const userServiceUrl =
        process.env.USER_SERVICE_URL ?? 'http://localhost:3001';
      try {
        const res = await this.resilientHttp.request<{
          id: number;
          name: string;
        }>({
          serviceName: 'user-service',
          url: `${userServiceUrl}/api/v1/recipients/${body.recipientId}`,
          method: 'GET',
          timeoutMs: 2000,
          maxRetries: 1,
        });
        if (res?.data?.name) {
          found.recipientNameSnapshot = res.data.name;
        }
      } catch (error: unknown) {
        const httpErr = error as { status?: number; statusCode?: number };
        if (httpErr.status === 404 || httpErr.statusCode === 404) {
          throw new NotFoundException({
            errorCode: 'RECIPIENT_NOT_FOUND',
            message: `Không tìm thấy hồ sơ người nhận #${body.recipientId} tại SVC-1.`,
          });
        }
      }
    }

    const repeatYearly = body.repeatYearly ?? found.repeatYearly;
    const nextOccurrenceSolar = calculateNextOccurrenceSolar(
      calendarType,
      eventDay,
      eventMonth,
      eventYear,
      isLeap,
      repeatYearly,
    );

    Object.assign(found, body, {
      nextOccurrenceSolar,
      updatedAt: new Date().toISOString(),
    });
    found.daysLeft = this.computeDaysRemaining(nextOccurrenceSolar);

    return found;
  }

  @Delete('events/:id')
  @ApiOperation({ summary: 'M06: Xóa sự kiện nhắc quà' })
  deleteEvent(@Param('id') id: string) {
    const idx = this.events.findIndex((e) => e.id === Number(id));
    if (idx === -1) {
      throw new NotFoundException({
        errorCode: 'EVENT_NOT_FOUND',
        message: `Không tìm thấy sự kiện #${id}`,
      });
    }
    const [removed] = this.events.splice(idx, 1);
    return { deleted: true, id: removed.id };
  }

  @Post('events/:id/trigger-reminder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M06: Gửi thông báo nhắc quà kèm 3–5 gợi ý quà từ SVC-2 (Có Fallback Graceful Degradation nếu SVC-2 tắt)',
  })
  async triggerReminder(
    @Param('id') id: string,
    @Body()
    body?: { simulateCatalogFail?: boolean; simulateCatalogDelayMs?: number },
  ) {
    const event = this.events.find((e) => e.id === Number(id));
    if (!event) {
      throw new NotFoundException({
        errorCode: 'EVENT_NOT_FOUND',
        message: `Không tìm thấy sự kiện #${id}`,
      });
    }

    const catalogServiceUrl =
      process.env.CATALOG_SERVICE_URL ?? 'http://localhost:3002';
    let suggestedProducts: Array<{ id: number; name: string; price: number }> =
      [];
    let sendStatus: 'SENT' | 'SENT_WITH_FALLBACK' = 'SENT';

    try {
      const res = await this.resilientHttp.request<{
        items: Array<{ id: number; name: string; price: number }>;
      }>({
        serviceName: 'catalog-service',
        url: `${catalogServiceUrl}/api/v1/internal/products/candidates`,
        method: 'POST',
        body: {
          budgetMax: 1500000,
          simulateFail: body?.simulateCatalogFail,
          simulateDelayMs: body?.simulateCatalogDelayMs,
        },
        timeoutMs: 1500,
        maxRetries: 1,
      });
      suggestedProducts = res.data.items.slice(0, 3).map((item) => ({
        id: item.id,
        name: item.name,
        price: item.price,
      }));
    } catch {
      // Graceful Degradation: Nếu SVC-2 bị tắt hoặc quá tải, vẫn gửi thông báo nhắc bình thường
      sendStatus = 'SENT_WITH_FALLBACK';
      suggestedProducts = [];
    }

    const logRecord = {
      id: this.notificationLogs.length + 1,
      userId: event.userId,
      eventId: event.id,
      title: `Sắp đến ${event.title} (${event.recipientNameSnapshot})`,
      body:
        suggestedProducts.length > 0
          ? `Đừng quên chuẩn bị món quà ý nghĩa cho ${event.recipientNameSnapshot}. GiGi đã chọn sẵn ${suggestedProducts.length} gợi ý phù hợp!`
          : `Đừng quên chuẩn bị món quà ý nghĩa cho ${event.recipientNameSnapshot} vào ngày ${event.nextOccurrenceSolar}.`,
      suggestedProducts,
      sendStatus,
      channel: event.notifyChannels[0] ?? 'WEB_PUSH',
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    this.notificationLogs.push(logRecord);
    return logRecord;
  }

  @Get('notifications')
  @ApiOperation({ summary: 'M06: Trung tâm thông báo & lịch sử nhắc hẹn' })
  listNotifications(@Query('userId') userId?: string) {
    const uid = userId ? Number(userId) : 1;
    return this.notificationLogs.filter((n) => n.userId === uid);
  }
}
