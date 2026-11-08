import { Module } from '@nestjs/common';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import {
  PaymentWebhookController,
  SubscriptionController,
} from './subscription.controller';
import { SubscriptionRepository } from './subscription.repository';
import { SubscriptionService } from './subscription.service';

/** M09: gói dịch vụ, gói của tôi & entitlement snapshot, checkout VietQR, webhook thanh toán. */
@Module({
  imports: [BillingAuthModule],
  controllers: [SubscriptionController, PaymentWebhookController],
  providers: [SubscriptionService, SubscriptionRepository],
  exports: [SubscriptionService, SubscriptionRepository],
})
export class SubscriptionModule {}
