import { Module } from '@nestjs/common';
import { ResilientHttpService } from '@app/common';
import {
  BillingController,
  BillingHealthController,
} from './billing.controller';

@Module({
  controllers: [BillingHealthController, BillingController],
  providers: [ResilientHttpService],
})
export class BillingModule {}
