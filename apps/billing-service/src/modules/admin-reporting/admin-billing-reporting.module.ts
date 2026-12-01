import { Module } from '@nestjs/common';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import {
  AdminBillingDashboardController,
  AdminPaymentsReportController,
  AdminReferralsReportController,
  AdminSubscriptionsReportController,
  AdminWalletLedgerReportController,
  AdminWalletsReportController,
} from './admin-billing-reporting.controller';
import { AdminBillingReportingRepository } from './admin-billing-reporting.repository';
import { AdminBillingReportingService } from './admin-billing-reporting.service';

@Module({
  imports: [BillingAuthModule],
  controllers: [
    AdminBillingDashboardController,
    AdminPaymentsReportController,
    AdminSubscriptionsReportController,
    AdminReferralsReportController,
    AdminWalletsReportController,
    AdminWalletLedgerReportController,
  ],
  providers: [AdminBillingReportingService, AdminBillingReportingRepository],
  exports: [AdminBillingReportingService, AdminBillingReportingRepository],
})
export class AdminReportingModule {}
