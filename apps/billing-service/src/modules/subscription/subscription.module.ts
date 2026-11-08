import { Module } from '@nestjs/common';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import { BillingPaymentProviderAdapter } from './payment-provider.adapter';
import {
  PaymentWebhookController,
  SubscriptionController,
} from './subscription.controller';
import { SubscriptionRepository } from './subscription.repository';
import { SubscriptionService } from './subscription.service';

/** M09: gói dịch vụ, gói của tôi & entitlement snapshot, checkout (BANK_TRANSFER / DIRECT_DEBIT), webhook thanh toán. */
@Module({
  imports: [BillingAuthModule],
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
export class SubscriptionModule {}
