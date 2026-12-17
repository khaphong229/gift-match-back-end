import { Global, Module } from '@nestjs/common';
import { RabbitMqClientService } from '@app/common';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import { BillingIntegrationRepository } from './billing-integration.repository';
import { BillingMonitoringService } from './billing-monitoring.service';
import { DurableInboxService } from './durable-inbox.service';
import { DurableOutboxService } from './durable-outbox.service';

@Global()
@Module({
  imports: [BillingAuthModule],
  providers: [
    RabbitMqClientService,
    BillingIntegrationRepository,
    BillingMonitoringService,
    DurableInboxService,
    DurableOutboxService,
  ],
  exports: [
    RabbitMqClientService,
    BillingIntegrationRepository,
    BillingMonitoringService,
    DurableInboxService,
    DurableOutboxService,
  ],
})
export class IntegrationModule {}
