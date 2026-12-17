import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { toOptionalInt } from '../../common/utils/query.util';
import { CreateEventDto } from './dto/create-event.dto';
import { TriggerReminderDto } from './dto/trigger-reminder.dto';
import { UpdateEventDto } from './dto/update-event.dto';
import { EventReminderService } from './event-reminder.service';
import { EventsService } from './events.service';

/** /api/v1/events — CRUD sự kiện tặng quà & gửi nhắc thủ công */
@ApiTags('Events (M06)')
@Controller({ path: 'events', version: '1' })
export class EventsController {
  constructor(
    private readonly eventsService: EventsService,
    private readonly eventReminder: EventReminderService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'M06: Danh sách tất cả sự kiện của người dùng (có thể lọc theo tháng/recipient)',
  })
  listEvents(
    @Query('userId') userId?: string,
    @Query('month') month?: string,
    @Query('recipientId') recipientId?: string,
  ) {
    return this.eventsService.list(
      toOptionalInt(userId),
      toOptionalInt(month),
      toOptionalInt(recipientId),
    );
  }

  /** Khai báo TRƯỚC `:id` để Nest không hiểu "upcoming" là id */
  @Get('upcoming')
  @ApiOperation({
    summary:
      'M06: Danh sách sự kiện sắp tới của người dùng (tính đếm ngược ngày, sắp xếp tăng dần)',
  })
  listUpcomingEvents(@Query('userId') userId?: string) {
    return this.eventsService.listUpcoming(toOptionalInt(userId));
  }

  @Get(':id')
  @ApiOperation({ summary: 'M06: Xem chi tiết một sự kiện' })
  getEventById(
    @Param('id', ParseIntPipe) id: number,
    @Query('userId') userId?: string,
  ) {
    return this.eventsService.getById(
      id,
      userId ? toOptionalInt(userId) : undefined,
    );
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M06: Tạo sự kiện mới (400 INVALID_CALENDAR_DATE nếu ngày Âm/Dương lịch không tồn tại, 404 RECIPIENT_NOT_FOUND từ SVC-1, 409 DUPLICATE_EVENT)',
  })
  createEvent(@Body() dto: CreateEventDto) {
    return this.eventsService.create(dto);
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'M06: Cập nhật sự kiện (sửa ngày, mốc nhắc, bật/tắt nhắc) — 400 REMIND_TIME_IN_PAST nếu giờ nhắc mới đã qua',
  })
  updateEvent(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateEventDto,
    @Query('userId') userId?: string,
  ) {
    return this.eventsService.update(
      id,
      body,
      userId ? toOptionalInt(userId) : undefined,
    );
  }

  @Delete(':id')
  @ApiOperation({ summary: 'M06: Xóa sự kiện nhắc quà' })
  deleteEvent(
    @Param('id', ParseIntPipe) id: number,
    @Query('userId') userId?: string,
  ) {
    return this.eventsService.delete(
      id,
      userId ? toOptionalInt(userId) : undefined,
    );
  }

  @Post(':id/trigger-reminder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M06: Gửi nhắc quà ngay kèm 3 gợi ý từ SVC-2 (catalog sập/timeout → vẫn gửi với SENT_WITH_FALLBACK)',
  })
  triggerReminder(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: TriggerReminderDto = {},
  ) {
    return this.eventReminder.triggerManualReminder(id, {
      simulateFail: body.simulateCatalogFail,
      simulateDelayMs: body.simulateCatalogDelayMs,
    });
  }
}
