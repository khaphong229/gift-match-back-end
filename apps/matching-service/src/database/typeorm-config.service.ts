import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModuleOptions, TypeOrmOptionsFactory } from '@nestjs/typeorm';
import { MatchingConfig } from '../config/matching-config.type';

@Injectable()
export class MatchingTypeOrmConfigService implements TypeOrmOptionsFactory {
  constructor(
    private readonly configService: ConfigService<MatchingConfig, true>,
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
      synchronize: db.synchronize,
      autoLoadEntities: true,
      logging: db.logging ? ['error', 'warn'] : false,
      extra: {
        max: db.maxConnections,
        ssl: db.sslEnabled
          ? {
              rejectUnauthorized: db.rejectUnauthorized,
              ca: db.ca,
              key: db.key,
              cert: db.cert,
            }
          : false,
      },
    };
  }
}
