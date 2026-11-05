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
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';
import { ResilientHttpService } from '@app/common';

export class CreateEventDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  userId: number;

  @ApiProperty({ example: 1 })
  @IsInt()
  recipientId: number;

  @ApiProperty({ example: 'Sinh nhật Mẹ' })
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiProperty({ example: 'BIRTHDAY' })
  @IsString()
  @IsNotEmpty()
  eventType: string;

  @ApiProperty({ example: 'LUNAR', description: 'SOLAR | LUNAR' })
  @IsString()
  @IsNotEmpty()
  calendarType: 'SOLAR' | 'LUNAR';

  @ApiProperty({ example: 15 })
  @IsInt()
  eventDay: number;

  @ApiProperty({ example: 8 })
  @IsInt()
  eventMonth: number;

  @ApiProperty({ example: [7, 3, 1], required: false })
  @IsOptional()
  @IsArray()
  remindDaysBefore?: number[];

  @ApiProperty({ example: true, required: false })
  @IsOptional()
  @IsBoolean()
  repeatYearly?: boolean;
}

export interface ReminderEventRecord {
  id: number;
  userId: number;
  recipientId: number;
  recipientNameSnapshot: string;
  title: string;
  eventType: string;
  calendarType: 'SOLAR' | 'LUNAR';
  eventDay: number;
  eventMonth: number;
  nextOccurrenceSolar: string;
  remindDaysBefore: number[];
  notifyChannels: string[];
  isActive: boolean;
  createdAt: string;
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
      recipientNameSnapshot: 'Mẹ',
      title: 'Sinh nhật Mẹ (Âm lịch)',
      eventType: 'BIRTHDAY',
      calendarType: 'LUNAR',
      eventDay: 15,
      eventMonth: 10,
      nextOccurrenceSolar: '2026-11-24',
      remindDaysBefore: [7, 3, 1],
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
      isActive: true,
      createdAt: new Date().toISOString(),
    },
  ];

  private readonly notificationLogs: Array<{
    id: number;
    userId: number;
    eventId: number;
    title: string;
    body: string;
    suggestedProducts: Array<{ id: number; name: string; price: number }>;
    sendStatus: 'SENT' | 'SENT_WITH_FALLBACK';
    createdAt: string;
  }> = [];

  constructor(private readonly resilientHttp: ResilientHttpService) {}

  @Get('events/upcoming')
  @ApiOperation({
    summary: 'M06: Danh sách sự kiện sắp tới của người dùng (Dương & Âm lịch)',
  })
  listUpcomingEvents(@Query('userId') userId?: string) {
    const uid = userId ? Number(userId) : 1;
    return this.events.filter((e) => e.userId === uid && e.isActive);
  }

  @Post('events')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M06: Tạo sự kiện nhắc quà (Quy tắc nghiệp vụ 4xx: Kiểm tra ngày Dương/Âm lịch hợp lệ)',
  })
  async createEvent(@Body() dto: CreateEventDto) {
    // Quy tắc nghiệp vụ trả lỗi 4xx có ý nghĩa (Yêu cầu #3)
    if (
      dto.eventMonth < 1 ||
      dto.eventMonth > 12 ||
      dto.eventDay < 1 ||
      dto.eventDay > 31 ||
      (dto.calendarType === 'LUNAR' && dto.eventDay > 30) ||
      (dto.calendarType === 'SOLAR' &&
        dto.eventMonth === 2 &&
        dto.eventDay > 29)
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_CALENDAR_DATE',
        message: `Ngày ${dto.eventDay}/${dto.eventMonth} (${dto.calendarType}) không hợp lệ. Lịch Âm tối đa 30 ngày/tháng, tháng 2 Dương lịch tối đa 29 ngày.`,
      });
    }

    const userServiceUrl =
      process.env.USER_SERVICE_URL ?? 'http://localhost:3001';
    let recipientName = `Người nhận #${dto.recipientId}`;

    try {
      const recipientRes = await this.resilientHttp.request<{ name: string }>({
        serviceName: 'user-service',
        url: `${userServiceUrl}/api/v1/recipients/${dto.recipientId}`,
        method: 'GET',
        timeoutMs: 1500,
        maxRetries: 1,
      });
      recipientName = recipientRes.data.name;
    } catch {
      // Fallback giữ tên mặc định nếu SVC-1 đang bận
    }

    const created: ReminderEventRecord = {
      id: this.events.length + 1,
      userId: dto.userId,
      recipientId: dto.recipientId,
      recipientNameSnapshot: recipientName,
      title: dto.title,
      eventType: dto.eventType,
      calendarType: dto.calendarType,
      eventDay: dto.eventDay,
      eventMonth: dto.eventMonth,
      nextOccurrenceSolar: `2026-${String(dto.eventMonth).padStart(2, '0')}-${String(Math.min(28, dto.eventDay)).padStart(2, '0')}`,
      remindDaysBefore: dto.remindDaysBefore ?? [7, 3, 1],
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    this.events.push(created);
    return created;
  }

  @Patch('events/:id')
  @ApiOperation({
    summary: 'M06: Cập nhật cấu hình lịch nhắc trước 7, 3, 1 ngày',
  })
  updateEvent(
    @Param('id') id: string,
    @Body() body: Partial<CreateEventDto> & { isActive?: boolean },
  ) {
    const found = this.events.find((e) => e.id === Number(id));
    if (!found) {
      throw new NotFoundException({
        errorCode: 'EVENT_NOT_FOUND',
        message: `Không tìm thấy sự kiện #${id}`,
      });
    }
    Object.assign(found, body);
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
      // Graceful Degradation: Nếu SVC-2 (Catalog) bị tắt hoặc quá tải, vẫn gửi thông báo nhắc hẹn thành công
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
