import { Module, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingHealthController } from './billing-health.controller';
import { BillingHttpModule } from './common/http/billing-http.module';
import { enableExpressRawBodyCapture } from './common/http/raw-body.util';
import appConfig from './config/app.config';
import cloudinaryConfig from './config/cloudinary.config';
import databaseConfig from './config/database.config';
import payosConfig from './config/payos.config';
import securityConfig from './config/security.config';
import { BillingTypeOrmConfigService } from './database/typeorm-config.service';
import { AdminReportingModule } from './modules/admin-reporting/admin-billing-reporting.module';
import { IntegrationModule } from './modules/integration/integration.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { PaymentAdaptersModule } from './modules/payments/adapters/payment-adapters.module';
import { SubscriptionModule } from './modules/subscription/subscription.module';
import { WalletModule } from './modules/wallet/wallet.module';

/**
 * Root module SVC-5. Route nghiệp vụ nằm trong feature module:
 * - AdminReportingModule: /api/v1/admin/billing/*, /api/v1/admin/payments, /api/v1/admin/subscriptions, /api/v1/admin/referrals, /api/v1/admin/wallet/ledger
 * - SubscriptionModule: /api/v1/subscriptions/*, /api/v1/payments/payos/webhook, /api/v1/payments/webhook
 * - WalletModule: /api/v1/wallet/*, /api/v1/payments/payos/payout-webhook
 * Health (/health, ngoài /api/v1) đăng ký riêng ở root.
 * PaymentAdaptersModule (payOS) là module nội bộ, không có controller.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [
        appConfig,
        databaseConfig,
        securityConfig,
        payosConfig,
        cloudinaryConfig,
      ],
    }),
    TypeOrmModule.forRootAsync({
      useClass: BillingTypeOrmConfigService,
    }),
    BillingHttpModule,
    PaymentAdaptersModule,
    IntegrationModule,
    AdminReportingModule,
    SubscriptionModule,
    WalletModule,
    JobsModule,
  ],
  controllers: [BillingHealthController],
})
export class BillingModule implements OnModuleInit {
  constructor(@Optional() private readonly httpAdapterHost?: HttpAdapterHost) {}

  onModuleInit(): void {
    enableExpressRawBodyCapture(this.httpAdapterHost?.httpAdapter);
  }
}
