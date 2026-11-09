import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingConfig } from '../../config/billing-config.type';
import { TINGEE_CLIENT, TingeeClient } from './tingee.client';
import {
  FetchTingeeHttpTransport,
  TINGEE_HTTP_TRANSPORT,
  TingeeHttpTransport,
} from './tingee-http.transport';

/**
 * Module nội bộ Tingee (không có controller ⇒ không thêm route HTTP).
 */
@Module({
  providers: [
    { provide: TINGEE_HTTP_TRANSPORT, useClass: FetchTingeeHttpTransport },
    {
      provide: TINGEE_CLIENT,
      inject: [ConfigService, TINGEE_HTTP_TRANSPORT],
      useFactory: (
        configService: ConfigService<BillingConfig, true>,
        transport: TingeeHttpTransport,
      ): TingeeClient =>
        new TingeeClient(
          configService.get('tingee', { infer: true }),
          transport,
        ),
    },
  ],
  exports: [TINGEE_CLIENT],
})
export class TingeeModule {}
