import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingHealthController } from './billing-health.controller';
import { BillingHttpModule } from './common/http/billing-http.module';
import appConfig from './config/app.config';
import databaseConfig from './config/database.config';
import securityConfig from './config/security.config';
import { BillingTypeOrmConfigService } from './database/typeorm-config.service';
import { SubscriptionModule } from './modules/subscription/subscription.module';
import { WalletModule } from './modules/wallet/wallet.module';

/**
 * Root module SVC-5. Route nghiệp vụ nằm trong feature module:
 * - SubscriptionModule: /api/v1/subscriptions/*, /api/v1/payments/webhook
 * - WalletModule: /api/v1/wallet/*
 * Health (/health, ngoài /api/v1) đăng ký riêng ở root.
 */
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
    BillingHttpModule,
    SubscriptionModule,
    WalletModule,
  ],
  controllers: [BillingHealthController],
})
export class BillingModule {}
