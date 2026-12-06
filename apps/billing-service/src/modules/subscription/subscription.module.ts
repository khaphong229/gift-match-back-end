import { Module, OnModuleInit, Optional } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import { enableExpressRawBodyCapture } from '../../common/http/raw-body.util';
import { PaymentAdaptersModule } from '../payments/adapters/payment-adapters.module';
import {
  CLOUDINARY_HTTP_TRANSPORT,
  FetchCloudinaryHttpTransport,
} from '../wallet/cloudinary/cloudinary-http.transport';
import { CloudinaryVideoService } from '../wallet/cloudinary/cloudinary-video.service';
import { CoinLedgerService } from '../wallet/coin-ledger.service';
import { BillingPaymentProviderAdapter } from './payment-provider.adapter';
import {
  AdminBankController,
  AdminPaymentController,
  AdminSubscriptionPlanController,
  InternalSubscriptionController,
  PaymentWebhookController,
  SubscriptionController,
} from './subscription.controller';
import { SubscriptionRepository } from './subscription.repository';
import { SubscriptionService } from './subscription.service';

/** M09: gói dịch vụ, gói của tôi & entitlement snapshot, checkout QR payOS (BANK_TRANSFER), webhook thanh toán payOS, nhắc gia hạn email trước 3 ngày & tự động hạ gói FREE khi hết hạn. */
@Module({
  imports: [BillingAuthModule, PaymentAdaptersModule],
  controllers: [
    SubscriptionController,
    PaymentWebhookController,
    InternalSubscriptionController,
    AdminPaymentController,
    AdminSubscriptionPlanController,
    AdminBankController,
  ],
  providers: [
    SubscriptionService,
    SubscriptionRepository,
    BillingPaymentProviderAdapter,
    CoinLedgerService,
    {
      provide: CLOUDINARY_HTTP_TRANSPORT,
      useClass: FetchCloudinaryHttpTransport,
    },
    CloudinaryVideoService,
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
