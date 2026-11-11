import { Module, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingHealthController } from './billing-health.controller';
import { BillingHttpModule } from './common/http/billing-http.module';
import { enableExpressRawBodyCapture } from './common/http/raw-body.util';
import appConfig from './config/app.config';
import databaseConfig from './config/database.config';
import securityConfig from './config/security.config';
import tingeeConfig from './config/tingee.config';
import { BillingTypeOrmConfigService } from './database/typeorm-config.service';
import { PaymentAdaptersModule } from './modules/payments/adapters/payment-adapters.module';
import { SubscriptionModule } from './modules/subscription/subscription.module';
import { WalletModule } from './modules/wallet/wallet.module';

/**
 * Root module SVC-5. Route nghiệp vụ nằm trong feature module:
 * - SubscriptionModule: /api/v1/subscriptions/*, /api/v1/payments/tingee/gateway-webhook, /api/v1/payments/webhook
 * - WalletModule: /api/v1/wallet/*
 * Health (/health, ngoài /api/v1) đăng ký riêng ở root.
 * PaymentAdaptersModule (Tingee) là module nội bộ, không có controller.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [appConfig, databaseConfig, securityConfig, tingeeConfig],
    }),
    TypeOrmModule.forRootAsync({
      useClass: BillingTypeOrmConfigService,
    }),
    BillingHttpModule,
    PaymentAdaptersModule,
    SubscriptionModule,
    WalletModule,
  ],
  controllers: [BillingHealthController],
})
export class BillingModule implements OnModuleInit {
  constructor(@Optional() private readonly httpAdapterHost?: HttpAdapterHost) {}

  onModuleInit(): void {
    enableExpressRawBodyCapture(this.httpAdapterHost?.httpAdapter);
  }
}
