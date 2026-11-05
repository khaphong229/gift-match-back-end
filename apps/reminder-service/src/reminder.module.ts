import { Module } from '@nestjs/common';
import { ResilientHttpService } from '@app/common';
import {
  ReminderController,
  ReminderHealthController,
} from './reminder.controller';

@Module({
  controllers: [ReminderHealthController, ReminderController],
  providers: [ResilientHttpService],
})
export class ReminderModule {}
