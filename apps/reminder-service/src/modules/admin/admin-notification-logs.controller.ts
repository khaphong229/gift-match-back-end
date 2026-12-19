import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { TriggerCronScanDto } from '../events/dto/trigger-reminder.dto';
import { EventReminderService } from '../events/event-reminder.service';
import { AdminNotificationLogsService } from './admin-notification-logs.service';
import {
  QueryAdminNotificationLogDto,
  ResendNotificationDto,
  TestDispatchNotificationDto,
} from './dto/admin-notification-log.dto';

/**
 * /api/v1/admin/notification-logs & /api/v1/admin/events/:id/send-history
 * API Gateway bắt buộc JWT có role admin cho mọi route /admin/*.
 */
@ApiTags('Admin — Notification Logs (M06)')
@Controller({ path: 'admin', version: '1' })
export class AdminNotificationLogsController {
  constructor(
    private readonly logsService: AdminNotificationLogsService,
    private readonly eventReminder: EventReminderService,
  ) {}

  @Get('notification-logs')
  @ApiOperation({
    summary:
      'M06 (Admin): Nhật ký thông báo đa kênh, lọc theo kênh, trạng thái và tìm kiếm email/tiêu đề',
  })
  listAdminNotificationLogs(@Query() query: QueryAdminNotificationLogDto) {
    return this.logsService.list(query);
  }

  @Post('notification-logs/test-dispatch')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M06 (Admin): Gửi thông báo thử nghiệm (Test Dispatch) tới email hoặc Web Push',
  })
  testDispatchNotification(@Body() dto: TestDispatchNotificationDto) {
    return this.logsService.testDispatch(dto);
  }

  @Post('notification-logs/trigger-cron')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M06 (Admin): Kích hoạt quét lịch nhắc quà 7/3/1 ngày thủ công (có thể giả lập catalog-service sập)',
  })
  triggerCronScan(@Body() body: TriggerCronScanDto = {}) {
    return this.eventReminder.triggerCronScan({
      forceAll: body.forceAll,
      simulateFail: body.simulateCatalogFail,
    });
  }

  @Post('notification-logs/:id/resend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M06 (Admin): Gửi lại thông báo bị lỗi (Re-send Failed Notification) tới email của người dùng',
  })
  resendNotification(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ResendNotificationDto = {},
  ) {
    return this.logsService.resend(id, body);
  }

  @Delete('notification-logs/:id')
  @ApiOperation({
    summary:
      'M06 (Admin): Xóa một bản ghi nhật ký (log PENDING của sự kiện sẽ được lên lịch lại tự động)',
  })
  deleteAdminNotificationLog(@Param('id', ParseIntPipe) id: number) {
    return this.logsService.delete(id);
  }

  @Get('events/:id/send-history')
  @ApiOperation({
    summary:
      'M06 (Admin): Nhật ký từng lần gửi (mốc nhắc, kênh, trạng thái, thời điểm gửi) của một sự kiện',
  })
  getEventSendHistory(@Param('id', ParseIntPipe) id: number) {
    return this.logsService.getEventSendHistory(id);
  }
}
