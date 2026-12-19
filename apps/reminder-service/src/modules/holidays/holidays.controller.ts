import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { DEFAULT_DEMO_USER_ID } from '../../common/constants/reminder.constants';
import { toOptionalInt } from '../../common/utils/query.util';
import { HolidayReminderService } from './holiday-reminder.service';

/** /api/v1/notifications/holidays — nhắc ngày lễ cả nước */
@ApiTags('National Holidays (M06)')
@Controller({ path: 'notifications/holidays', version: '1' })
export class HolidaysController {
  constructor(private readonly holidayReminder: HolidayReminderService) {}

  @Get()
  @ApiOperation({
    summary:
      'M06: Lịch nhắc ngày lễ & sự kiện đặc biệt cả nước hằng năm (20/11, 20/10, 8/3, Tết...) theo cấu hình của người dùng',
  })
  listNationalHolidays(@Query('userId') userId?: string) {
    return this.holidayReminder.listForUser(
      toOptionalInt(userId) ?? DEFAULT_DEMO_USER_ID,
    );
  }

  @Post(':key/trigger')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M06: Gửi ngay nhắc một ngày lễ kèm gợi ý quà đúng dịp (kiểm thử; 404 HOLIDAY_NOT_FOUND; có Fallback nếu SVC-2 tắt)',
  })
  triggerHolidayReminder(
    @Param('key') key: string,
    @Query('userId') userId?: string,
  ) {
    return this.holidayReminder.triggerNow(
      key,
      toOptionalInt(userId) ?? DEFAULT_DEMO_USER_ID,
    );
  }
}
