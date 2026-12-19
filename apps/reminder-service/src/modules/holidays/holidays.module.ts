import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { HolidayReminderService } from './holiday-reminder.service';
import { HolidaysController } from './holidays.controller';

/** Nhắc ngày lễ cả nước (gửi hàng loạt theo cấu hình từng người dùng) */
@Module({
  imports: [IntegrationsModule, DeliveryModule],
  controllers: [HolidaysController],
  providers: [HolidayReminderService],
  exports: [HolidayReminderService],
})
export class HolidaysModule {}
