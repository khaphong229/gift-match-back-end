import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ResilientHttpService } from '@app/common';
import { BillingController } from './billing.controller';
import { BillingHealthController } from './billing-health.controller';
import appConfig from './config/app.config';
import databaseConfig from './config/database.config';
import securityConfig from './config/security.config';
import { BillingTypeOrmConfigService } from './database/typeorm-config.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [appConfig, databaseConfig, securityConfig],
    }),
    TypeOrmModule.forRootAsync({
      useClass: BillingTypeOrmConfigService,
    }),
  ],
  controllers: [BillingHealthController, BillingController],
  providers: [ResilientHttpService],
})
export class BillingModule {}
