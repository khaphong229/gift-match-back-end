import { Module } from '@nestjs/common';
import { TingeeModule } from '../../tingee/tingee.module';
import { TingeeDirectDebitAdapter } from './tingee-direct-debit.adapter';
import { TingeePaymentGatewayAdapter } from './tingee-payment-gateway.adapter';
import { TingeePayoutAdapter } from './tingee-payout.adapter';

@Module({
  imports: [TingeeModule],
  providers: [
    TingeePaymentGatewayAdapter,
    TingeeDirectDebitAdapter,
    TingeePayoutAdapter,
  ],
  exports: [
    TingeePaymentGatewayAdapter,
    TingeeDirectDebitAdapter,
    TingeePayoutAdapter,
  ],
})
export class PaymentAdaptersModule {}
