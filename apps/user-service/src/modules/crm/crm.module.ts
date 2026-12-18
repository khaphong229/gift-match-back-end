import { Module } from '@nestjs/common';
import { RabbitMqClientService, ResilientHttpService } from '@app/common';
import { MailModule } from '../mail/mail.module';
import { UsersModule } from '../users/users.module';
import { CrmController } from './crm.controller';
import { SubscriptionTierConsumer } from './subscription-tier.consumer';

@Module({
  imports: [UsersModule, MailModule],
  controllers: [CrmController],
  providers: [
    ResilientHttpService,
    RabbitMqClientService,
    SubscriptionTierConsumer,
  ],
  exports: [ResilientHttpService, RabbitMqClientService],
})
export class CrmModule {}
