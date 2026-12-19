import { Module } from '@nestjs/common';
import { RabbitMqClientService, ResilientHttpService } from '@app/common';
import { BillingNotificationConsumer } from './billing-notification.consumer';
import {
  ReminderController,
  ReminderHealthController,
} from './reminder.controller';
import { ReminderInternalController } from './reminder-internal.controller';
import { ReminderPersistenceService } from './reminder-persistence.service';

@Module({
  controllers: [
    ReminderHealthController,
    ReminderInternalController,
    ReminderController,
  ],
  providers: [
    ResilientHttpService,
    RabbitMqClientService,
    ReminderPersistenceService,
    BillingNotificationConsumer,
  ],
})
export class ReminderModule {}
