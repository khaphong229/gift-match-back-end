import { Global, Module } from '@nestjs/common';
import { RabbitMqClientService, ResilientHttpService } from '@app/common';
import { NotificationPreferenceService } from './notification-preference.service';
import { ReminderStore } from './reminder-store.service';

/** Dùng chung cho mọi module: bộ nhớ làm việc, cấu hình thông báo của user, HTTP client chống sập, RabbitMQ */
@Global()
@Module({
  providers: [
    ReminderStore,
    NotificationPreferenceService,
    ResilientHttpService,
    RabbitMqClientService,
  ],
  exports: [
    ReminderStore,
    NotificationPreferenceService,
    ResilientHttpService,
    RabbitMqClientService,
  ],
})
export class CoreModule {}
