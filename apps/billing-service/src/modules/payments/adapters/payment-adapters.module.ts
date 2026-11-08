import { Module } from '@nestjs/common';
import { TingeeModule } from '../../tingee/tingee.module';
import { TingeeDirectDebitAdapter } from './tingee-direct-debit.adapter';
import { TingeePaymentGatewayAdapter } from './tingee-payment-gateway.adapter';

@Module({
  imports: [TingeeModule],
  providers: [TingeePaymentGatewayAdapter, TingeeDirectDebitAdapter],
  exports: [TingeePaymentGatewayAdapter, TingeeDirectDebitAdapter],
})
export class PaymentAdaptersModule {}
