import {
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { toOptionalInt } from '../../common/utils/query.util';
import { QueryNotificationDto } from './dto/query-notification.dto';
import { NotificationsService } from './notifications.service';

/** /api/v1/notifications — trung tâm thông báo In-App của người dùng */
@ApiTags('Notifications (M06)')
@Controller({ path: 'notifications', version: '1' })
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @ApiOperation({
    summary:
      'M06: Danh sách thông báo theo bộ lọc danh mục (Tất cả, Nhắc quà, Coin, Hệ thống) và trạng thái đọc',
  })
  listNotifications(@Query() query: QueryNotificationDto) {
    return this.notificationsService.list(query);
  }

  @Patch('read-all')
  @ApiOperation({
    summary: 'M06: Đánh dấu toàn bộ thông báo của người dùng là đã đọc',
  })
  markAllNotificationsAsRead(@Query('userId') userId?: string) {
    return this.notificationsService.markAllAsRead(toOptionalInt(userId));
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'M06: Đánh dấu một thông báo là đã đọc' })
  markNotificationAsRead(
    @Param('id', ParseIntPipe) id: number,
    @Query('userId') userId?: string,
  ) {
    return this.notificationsService.markAsRead(id, toOptionalInt(userId));
  }

  @Delete(':id')
  @ApiOperation({
    summary:
      'M06: Xóa một thông báo (400 CANNOT_DELETE_MANDATORY_NOTIFICATION nếu là thông báo bảo mật/hệ thống bắt buộc)',
  })
  deleteNotification(
    @Param('id', ParseIntPipe) id: number,
    @Query('userId') userId?: string,
  ) {
    return this.notificationsService.delete(id, toOptionalInt(userId));
  }
}
