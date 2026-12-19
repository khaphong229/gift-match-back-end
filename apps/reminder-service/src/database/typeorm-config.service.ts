import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModuleOptions, TypeOrmOptionsFactory } from '@nestjs/typeorm';
import type { ReminderConfig } from '../config/reminder-config.type';
import { REMINDER_ENTITIES } from './entities';

/** Kết nối TypeORM tới reminder_db — schema do ensureSchema() quản lý nên synchronize luôn tắt */
@Injectable()
export class ReminderTypeOrmConfigService implements TypeOrmOptionsFactory {
  constructor(
    private readonly configService: ConfigService<ReminderConfig, true>,
  ) {}

  createTypeOrmOptions(): TypeOrmModuleOptions {
    const db = this.configService.get('database', { infer: true });
    return {
      type: 'postgres',
      host: db.host,
      port: db.port,
      username: db.username,
      password: db.password,
      database: db.name,
      entities: REMINDER_ENTITIES,
      synchronize: false,
      logging: db.logging ? ['error', 'warn'] : false,
      retryAttempts: 10,
      retryDelay: 3000,
      extra: {
        max: db.maxConnections,
        ssl: db.sslEnabled
          ? { rejectUnauthorized: db.rejectUnauthorized }
          : false,
      },
    };
  }
}
