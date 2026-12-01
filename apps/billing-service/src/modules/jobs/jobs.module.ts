import { Module } from '@nestjs/common';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import { IntegrationModule } from '../integration/integration.module';
import { SubscriptionModule } from '../subscription/subscription.module';
import { WalletModule } from '../wallet/wallet.module';
import { BillingDistributedLockService } from './billing-distributed-lock.service';
import { BillingJobsController } from './billing-jobs.controller';
import { BillingJobsRepository } from './billing-jobs.repository';
import { BillingJobsService } from './billing-jobs.service';
import { BillingReconciliationService } from './billing-reconciliation.service';

@Module({
  imports: [
    BillingAuthModule,
    IntegrationModule,
    SubscriptionModule,
    WalletModule,
  ],
  controllers: [BillingJobsController],
  providers: [
    BillingJobsRepository,
    BillingDistributedLockService,
    BillingReconciliationService,
    BillingJobsService,
  ],
  exports: [
    BillingJobsRepository,
    BillingDistributedLockService,
    BillingReconciliationService,
    BillingJobsService,
  ],
})
export class JobsModule {}
