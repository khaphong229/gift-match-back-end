import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { ResilientHttpService } from '@app/common';
import {
  buildReminderAppConfig,
  buildReminderDatabaseConfig,
} from '../config/reminder.config';
import type { ReminderConfig } from '../config/reminder-config.type';
import { CoreModule } from '../core/core.module';
import { ReminderDatabaseModule } from '../database/reminder-database.module';
import { EmailSenderService } from '../modules/delivery/email-sender.service';
import { AdminModule } from '../modules/admin/admin.module';
import { BillingNotificationsModule } from '../modules/billing-notifications/billing-notifications.module';
import { EventsModule } from '../modules/events/events.module';
import { HealthModule } from '../modules/health/health.module';
import { HolidaysModule } from '../modules/holidays/holidays.module';
import { NotificationsModule } from '../modules/notifications/notifications.module';
import { PushModule } from '../modules/push/push.module';
import { SchedulerModule } from '../modules/scheduler/scheduler.module';
import { SettingsModule } from '../modules/settings/settings.module';

export type HttpResult = Awaited<ReturnType<ResilientHttpService['request']>>;

/** Bọc dữ liệu giả thành kết quả ResilientHttpService */
export function fakeHttpResult(
  data: unknown,
  serviceName = 'test',
): HttpResult {
  return {
    telemetry: {
      serviceName,
      attempts: 1,
      durationMs: 1,
      circuitState: 'CLOSED',
    },
    data,
  } as HttpResult;
}

/** Tạo Date theo giờ Việt Nam: vn('2026-11-29T10:00:00') */
export const vn = (iso: string): Date => new Date(`${iso}+07:00`);

export interface ReminderTestApp {
  moduleRef: TestingModule;
  http: jest.SpyInstance;
  email: jest.SpyInstance;
  get<T>(token: new (...args: never[]) => T): T;
  close(): Promise<void>;
}

/**
 * Dựng toàn bộ reminder-service trong RAM cho unit test:
 * - lưu trữ = memory (không cần Postgres), cron TẮT (test tự gọi từng bước quét)
 * - mọi lời gọi HTTP sang service khác mặc định lỗi "service down" (test tự mock khi cần)
 * - gửi email mặc định thành công (không mở kết nối SMTP)
 */
export async function createReminderTestApp(): Promise<ReminderTestApp> {
  const config: ReminderConfig = {
    app: {
      ...buildReminderAppConfig(process.env),
      storage: 'memory',
      cronEnabled: false,
      seedDemoData: true,
      smtp: { port: 587, secure: false },
    },
    database: buildReminderDatabaseConfig(process.env),
  };

  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        load: [() => config],
      }),
      CoreModule,
      ReminderDatabaseModule.forRoot('memory'),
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
  }).compile();
  await moduleRef.init();

  const http = jest
    .spyOn(moduleRef.get(ResilientHttpService), 'request')
    .mockRejectedValue(new Error('service down'));
  const email = jest
    .spyOn(moduleRef.get(EmailSenderService), 'send')
    .mockResolvedValue({ success: true, messageId: 'test' });

  return {
    moduleRef,
    http,
    email,
    get: <T>(token: new (...args: never[]) => T) => moduleRef.get<T>(token),
    close: () => moduleRef.close(),
  };
}
