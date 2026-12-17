import { Global, Module } from '@nestjs/common';
import { ResilientHttpService } from '@app/common';
import { NotificationPreferenceService } from './notification-preference.service';
import { ReminderStore } from './reminder-store.service';

/** Dùng chung cho mọi module: bộ nhớ làm việc, cấu hình thông báo của user, HTTP client chống sập */
@Global()
@Module({
  providers: [
    ReminderStore,
    NotificationPreferenceService,
    ResilientHttpService,
  ],
  exports: [ReminderStore, NotificationPreferenceService, ResilientHttpService],
})
export class CoreModule {}
