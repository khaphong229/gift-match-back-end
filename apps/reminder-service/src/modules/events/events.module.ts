import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { EventReminderService } from './event-reminder.service';
import { EventScheduleService } from './event-schedule.service';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';
import { InternalEventsController } from './internal-events.controller';

/** Sự kiện tặng quà: CRUD, tính mốc nhắc 7/3/1/0 ngày, gửi nhắc theo lịch & thủ công */
@Module({
  imports: [IntegrationsModule, DeliveryModule],
  controllers: [EventsController, InternalEventsController],
  providers: [EventsService, EventScheduleService, EventReminderService],
  exports: [EventScheduleService, EventReminderService],
})
export class EventsModule {}
