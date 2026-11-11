import { Global, Module } from '@nestjs/common';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import { BillingIntegrationRepository } from './billing-integration.repository';
import { BillingMonitoringService } from './billing-monitoring.service';
import { DurableInboxService } from './durable-inbox.service';
import { DurableOutboxService } from './durable-outbox.service';

@Global()
@Module({
  imports: [BillingAuthModule],
  providers: [
    BillingIntegrationRepository,
    BillingMonitoringService,
    DurableInboxService,
    DurableOutboxService,
  ],
  exports: [
    BillingIntegrationRepository,
    BillingMonitoringService,
    DurableInboxService,
    DurableOutboxService,
  ],
})
export class IntegrationModule {}
