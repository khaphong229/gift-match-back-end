import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingConfig } from '../../config/billing-config.type';
import { PAYOS_CLIENT, PayosClient } from './payos.client';
import {
  FetchPayosHttpTransport,
  PAYOS_HTTP_TRANSPORT,
  PayosHttpTransport,
} from './payos-http.transport';

/**
 * Module nội bộ tích hợp payOS (Thanh toán QR v2 & Chi hộ Payout v1).
 */
@Module({
  providers: [
    { provide: PAYOS_HTTP_TRANSPORT, useClass: FetchPayosHttpTransport },
    {
      provide: PAYOS_CLIENT,
      inject: [ConfigService, PAYOS_HTTP_TRANSPORT],
      useFactory: (
        configService: ConfigService<BillingConfig, true>,
        transport: PayosHttpTransport,
      ): PayosClient =>
        new PayosClient(configService.get('payos', { infer: true }), transport),
    },
  ],
  exports: [PAYOS_CLIENT],
})
export class PayosModule {}
