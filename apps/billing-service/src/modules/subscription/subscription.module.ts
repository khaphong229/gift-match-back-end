import { Module, OnModuleInit, Optional } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import { enableExpressRawBodyCapture } from '../../common/http/raw-body.util';
import { PaymentAdaptersModule } from '../payments/adapters/payment-adapters.module';
import { TingeeModule } from '../tingee/tingee.module';
import { CoinLedgerService } from '../wallet/coin-ledger.service';
import { BillingPaymentProviderAdapter } from './payment-provider.adapter';
import {
  AdminBankController,
  AdminDirectDebitBankController,
  AdminPaymentController,
  AdminSubscriptionPlanController,
  InternalSubscriptionController,
  PaymentWebhookController,
  SubscriptionController,
} from './subscription.controller';
import { SubscriptionRepository } from './subscription.repository';
import { SubscriptionService } from './subscription.service';

/** M09: gói dịch vụ, gói của tôi & entitlement snapshot, checkout (BANK_TRANSFER / DIRECT_DEBIT), webhook thanh toán & auto-renew nội bộ. */
@Module({
  imports: [BillingAuthModule, TingeeModule, PaymentAdaptersModule],
  controllers: [
    SubscriptionController,
    PaymentWebhookController,
    InternalSubscriptionController,
    AdminPaymentController,
    AdminSubscriptionPlanController,
    AdminDirectDebitBankController,
    AdminBankController,
  ],
  providers: [
    SubscriptionService,
    SubscriptionRepository,
    BillingPaymentProviderAdapter,
    CoinLedgerService,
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
