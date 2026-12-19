import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { CheckinReminderService } from './checkin-reminder.service';

/** Nhắc điểm danh hằng ngày (chỉ chạy nền, không có controller) */
@Module({
  imports: [IntegrationsModule, DeliveryModule],
  providers: [CheckinReminderService],
  exports: [CheckinReminderService],
})
export class CheckinModule {}
