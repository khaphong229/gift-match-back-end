import { Module, OnModuleInit, Optional } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import { enableExpressRawBodyCapture } from '../../common/http/raw-body.util';
import { TingeeModule } from '../tingee/tingee.module';
import { BillingPaymentProviderAdapter } from './payment-provider.adapter';
import {
  PaymentWebhookController,
  SubscriptionController,
} from './subscription.controller';
import { SubscriptionRepository } from './subscription.repository';
import { SubscriptionService } from './subscription.service';

/** M09: gói dịch vụ, gói của tôi & entitlement snapshot, checkout (BANK_TRANSFER / DIRECT_DEBIT), webhook thanh toán. */
@Module({
  imports: [BillingAuthModule, TingeeModule],
  controllers: [SubscriptionController, PaymentWebhookController],
  providers: [
    SubscriptionService,
    SubscriptionRepository,
    BillingPaymentProviderAdapter,
  ],
  exports: [
    SubscriptionService,
    SubscriptionRepository,
    BillingPaymentProviderAdapter,
  ],
})
export class SubscriptionModule implements OnModuleInit {
  constructor(@Optional() private readonly httpAdapterHost?: HttpAdapterHost) {}

  onModuleInit(): void {
    enableExpressRawBodyCapture(this.httpAdapterHost?.httpAdapter);
  }
}
