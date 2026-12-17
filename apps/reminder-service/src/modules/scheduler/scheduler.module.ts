import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { CheckinModule } from '../checkin/checkin.module';
import { EventsModule } from '../events/events.module';
import { HolidaysModule } from '../holidays/holidays.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ReminderSchedulerService } from './reminder-scheduler.service';

/** Bộ quét nền định kỳ — điều phối các module nghiệp vụ, không có controller */
@Module({
  imports: [
    IntegrationsModule,
    EventsModule,
    HolidaysModule,
    CheckinModule,
    AdminModule,
  ],
  providers: [ReminderSchedulerService],
  exports: [ReminderSchedulerService],
})
export class SchedulerModule {}
