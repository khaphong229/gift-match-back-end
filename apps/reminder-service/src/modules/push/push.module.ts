import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { PushController } from './push.controller';
import { PushSubscriptionService } from './push-subscription.service';

/** Quản lý thiết bị nhận Web Push (VAPID) */
@Module({
  imports: [DeliveryModule],
  controllers: [PushController],
  providers: [PushSubscriptionService],
})
export class PushModule {}
