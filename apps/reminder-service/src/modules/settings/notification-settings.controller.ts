import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { DEFAULT_DEMO_USER_ID } from '../../common/constants/reminder.constants';
import { toOptionalInt } from '../../common/utils/query.util';
import { UpdateNotificationSettingDto } from './dto/update-notification-setting.dto';
import { NotificationSettingsService } from './notification-settings.service';

/** /api/v1/notifications/settings — cấu hình nhận thông báo */
@ApiTags('Notification Settings (M06)')
@Controller({ path: 'notifications/settings', version: '1' })
export class NotificationSettingsController {
  constructor(private readonly settingsService: NotificationSettingsService) {}

  @Get()
  @ApiOperation({
    summary:
      'M06: Lấy cấu hình bật/tắt nhận thông báo của người dùng (Bắt buộc vs Tùy chọn)',
  })
  getNotificationSettings(@Query('userId') userId?: string) {
    return this.settingsService.get(
      toOptionalInt(userId) ?? DEFAULT_DEMO_USER_ID,
    );
  }

  @Put()
  @ApiOperation({
    summary:
      'M06: Cập nhật cấu hình thông báo tùy chọn (400 CANNOT_DISABLE_MANDATORY_NOTIFICATION nếu cố tắt thông báo bắt buộc)',
  })
  updateNotificationSettings(
    @Body() dto: UpdateNotificationSettingDto,
    @Query('userId') userId?: string,
  ) {
    return this.settingsService.update(
      toOptionalInt(userId) ?? DEFAULT_DEMO_USER_ID,
      dto,
    );
  }
}
