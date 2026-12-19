import { Module } from '@nestjs/common';
import { ReminderHealthController } from './reminder-health.controller';

@Module({ controllers: [ReminderHealthController] })
export class HealthModule {}
