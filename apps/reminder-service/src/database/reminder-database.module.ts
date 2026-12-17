import { DynamicModule, Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { ReminderStorageMode } from '../config/reminder-config.type';
import { REMINDER_ENTITIES } from './entities';
import { PostgresReminderPersistence } from './postgres-reminder-persistence.service';
import {
  InMemoryReminderPersistence,
  ReminderPersistence,
} from './reminder-persistence';
import { ReminderTypeOrmConfigService } from './typeorm-config.service';

/**
 * Chọn cơ chế lưu trữ lúc khởi động (biến môi trường REMINDER_STORAGE):
 * - postgres (mặc định khi chạy thật): kết nối reminder_db, nạp + ghi dữ liệu bền vững.
 * - memory (mặc định khi chạy Jest): không cần DB, dữ liệu mất khi tắt service.
 */
@Global()
@Module({})
export class ReminderDatabaseModule {
  static forRoot(storage: ReminderStorageMode): DynamicModule {
    if (storage === 'memory') {
      return {
        module: ReminderDatabaseModule,
        providers: [
          {
            provide: ReminderPersistence,
            useClass: InMemoryReminderPersistence,
          },
        ],
        exports: [ReminderPersistence],
      };
    }

    return {
      module: ReminderDatabaseModule,
      imports: [
        TypeOrmModule.forRootAsync({ useClass: ReminderTypeOrmConfigService }),
        TypeOrmModule.forFeature(REMINDER_ENTITIES),
      ],
      providers: [
        PostgresReminderPersistence,
        {
          provide: ReminderPersistence,
          useExisting: PostgresReminderPersistence,
        },
      ],
      exports: [ReminderPersistence],
    };
  }
}
