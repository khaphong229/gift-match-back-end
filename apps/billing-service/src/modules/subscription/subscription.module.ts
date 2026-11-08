import { Module } from '@nestjs/common';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import {
  PaymentWebhookController,
  SubscriptionController,
} from './subscription.controller';
import { SubscriptionService } from './subscription.service';

/** M09: gói dịch vụ, checkout VietQR, webhook thanh toán. */
@Module({
  imports: [BillingAuthModule],
  controllers: [SubscriptionController, PaymentWebhookController],
  providers: [SubscriptionService],
  exports: [SubscriptionService],
})
export class SubscriptionModule {}
