import { Module } from '@nestjs/common';
import { ResilientHttpService } from '@app/common';
import {
  ReminderController,
  ReminderHealthController,
} from './reminder.controller';
import { ReminderPersistenceService } from './reminder-persistence.service';

@Module({
  controllers: [ReminderHealthController, ReminderController],
  providers: [ResilientHttpService, ReminderPersistenceService],
})
export class ReminderModule {}
