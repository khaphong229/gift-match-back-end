import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';
import {
  buildReminderAppConfig,
  reminderAppConfig,
  reminderDatabaseConfig,
} from './config/reminder.config';
import { CoreModule } from './core/core.module';
import { PersistAfterRequestInterceptor } from './core/persist-after-request.interceptor';
import { ReminderDatabaseModule } from './database/reminder-database.module';
import { AdminModule } from './modules/admin/admin.module';
import { BillingNotificationsModule } from './modules/billing-notifications/billing-notifications.module';
import { EventsModule } from './modules/events/events.module';
import { HealthModule } from './modules/health/health.module';
import { HolidaysModule } from './modules/holidays/holidays.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PushModule } from './modules/push/push.module';
import { SchedulerModule } from './modules/scheduler/scheduler.module';
import { SettingsModule } from './modules/settings/settings.module';

/**
 * SVC-4 Reminder & Notification Service — module gốc, chỉ lắp ghép:
 * cấu hình → lõi dùng chung → lưu trữ (Postgres/RAM) → các module nghiệp vụ → bộ quét nền.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [reminderAppConfig, reminderDatabaseConfig],
    }),
    CoreModule,
    ReminderDatabaseModule.forRoot(buildReminderAppConfig(process.env).storage),
    EventsModule,
    NotificationsModule,
    SettingsModule,
    HolidaysModule,
    PushModule,
    AdminModule,
    BillingNotificationsModule,
    SchedulerModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: PersistAfterRequestInterceptor },
  ],
})
export class ReminderModule {}
