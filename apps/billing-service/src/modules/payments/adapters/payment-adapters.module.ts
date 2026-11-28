import { Module } from '@nestjs/common';
import { PayosModule } from '../../payos/payos.module';
import { PayosPaymentGatewayAdapter } from './payos-payment-gateway.adapter';
import { PayosPayoutAdapter } from './payos-payout.adapter';

@Module({
  imports: [PayosModule],
  providers: [PayosPaymentGatewayAdapter, PayosPayoutAdapter],
  exports: [PayosModule, PayosPaymentGatewayAdapter, PayosPayoutAdapter],
})
export class PaymentAdaptersModule {}
