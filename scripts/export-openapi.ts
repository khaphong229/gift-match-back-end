import 'reflect-metadata';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Type, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import { GatewayController } from '../apps/api-gateway/src/gateway.controller';

import { AuthController } from '../apps/user-service/src/modules/auth/auth.controller';
import { AuthGoogleController } from '../apps/user-service/src/modules/auth/auth-google.controller';
import { CrmController } from '../apps/user-service/src/modules/crm/crm.controller';
import { FilesController } from '../apps/user-service/src/modules/files/files.controller';
import { HomeController } from '../apps/user-service/src/modules/home/home.controller';
import { RecipientGiftsController } from '../apps/user-service/src/modules/recipient-gifts/recipient-gifts.controller';
import { RecipientsController } from '../apps/user-service/src/modules/recipients/recipients.controller';
import { InternalUsersController } from '../apps/user-service/src/modules/users/internal-users.controller';
import { UsersController } from '../apps/user-service/src/modules/users/users.controller';
import { WishlistsController } from '../apps/user-service/src/modules/wishlists/wishlists.controller';

import { CatalogHealthController } from '../apps/catalog-service/src/catalog-health.controller';
import { AdminDiscoveryController } from '../apps/catalog-service/src/modules/discovery/admin-discovery.controller';
import { DiscoveryController } from '../apps/catalog-service/src/modules/discovery/discovery.controller';
import { AdminAffiliateController } from '../apps/catalog-service/src/modules/products/admin-affiliate.controller';
import { AdminProductsController } from '../apps/catalog-service/src/modules/products/admin-products.controller';
import { ProductsController } from '../apps/catalog-service/src/modules/products/products.controller';
import { AdminTaxonomyController } from '../apps/catalog-service/src/modules/taxonomy/admin-taxonomy.controller';
import { TaxonomyController } from '../apps/catalog-service/src/modules/taxonomy/taxonomy.controller';

import { MatchingController } from '../apps/matching-service/src/matching.controller';
import { MatchingHealthController } from '../apps/matching-service/src/modules/health/matching-health.controller';
import { MatchingAdminController } from '../apps/matching-service/src/modules/matching/controllers/matching-admin.controller';

import {
  ReminderController,
  ReminderHealthController,
} from '../apps/reminder-service/src/reminder.controller';
import { ReminderInternalController } from '../apps/reminder-service/src/reminder-internal.controller';

import { BillingHealthController } from '../apps/billing-service/src/billing-health.controller';
import {
  AdminBillingDashboardController,
  AdminPaymentsReportController,
  AdminReferralsReportController,
  AdminSubscriptionsReportController,
  AdminWalletLedgerReportController,
  AdminWalletsReportController,
} from '../apps/billing-service/src/modules/admin-reporting/admin-billing-reporting.controller';
import { BillingJobsController } from '../apps/billing-service/src/modules/jobs/billing-jobs.controller';
import {
  AdminBankController,
  AdminPaymentController,
  AdminSubscriptionPlanController,
  InternalSubscriptionController,
  PaymentWebhookController,
  SubscriptionController,
} from '../apps/billing-service/src/modules/subscription/subscription.controller';
import { AdminCoinGovernanceController } from '../apps/billing-service/src/modules/wallet/admin-coin-governance.controller';
import { AdminLuckySpinController } from '../apps/billing-service/src/modules/wallet/admin-lucky-spin.controller';
import { AdminRewardVideoController } from '../apps/billing-service/src/modules/wallet/admin-reward-video.controller';
import { AdminVoucherController } from '../apps/billing-service/src/modules/wallet/admin-voucher.controller';
import { AdminWithdrawalController } from '../apps/billing-service/src/modules/wallet/admin-withdrawal.controller';
import { PayosPayoutWebhookController } from '../apps/billing-service/src/modules/wallet/payos-payout-webhook.controller';
import { ReferralController } from '../apps/billing-service/src/modules/wallet/referral.controller';
import { RewardVideoController } from '../apps/billing-service/src/modules/wallet/reward-video.controller';
import { VoucherController } from '../apps/billing-service/src/modules/wallet/voucher.controller';
import { WalletController } from '../apps/billing-service/src/modules/wallet/wallet.controller';

interface ServiceSpecConfig {
  fileName: string;
  title: string;
  description: string;
  serverUrl: string;
  controllers: Array<Type<unknown>>;
}

const SERVICES: ServiceSpecConfig[] = [
  {
    fileName: 'api-gateway.openapi.json',
    title: 'GiftMatch — API Gateway (Single Entry Point)',
    description:
      'Điểm vào duy nhất (Port 8080): Reverse proxy /api/v1/* tới 5 Microservices, ép JWT (GATEWAY_ENFORCE_JWT), Rate Limit 120 req/phút/IP, chặn /api/v1/internal/* và gắn x-request-id.',
    serverUrl: 'http://localhost:8080',
    controllers: [GatewayController],
  },
  {
    fileName: 'user-service.openapi.json',
    title: 'GiftMatch — SVC-1: User & CRM Service API',
    description:
      'Auth/OTP/Google OAuth, Hồ sơ người nhận (FREE tối đa 3 người nhận), Wishlist & Public Share, RabbitMQ Idempotent Consumer đồng bộ subscription_tier (DB: user_db).',
    serverUrl: 'http://localhost:3001',
    controllers: [
      HomeController,
      AuthController,
      AuthGoogleController,
      UsersController,
      InternalUsersController,
      RecipientsController,
      RecipientGiftsController,
      WishlistsController,
      CrmController,
      FilesController,
    ],
  },
  {
    fileName: 'catalog-service.openapi.json',
    title: 'GiftMatch — SVC-2: Catalog & Discovery Service API',
    description:
      'Discovery Home, Catalog Products/Tags/Meanings, Admin CRUD & CSV Import, Affiliate Clicks và Internal Candidates API (DB: catalog_db).',
    serverUrl: 'http://localhost:3002',
    controllers: [
      CatalogHealthController,
      ProductsController,
      AdminProductsController,
      AdminAffiliateController,
      DiscoveryController,
      AdminDiscoveryController,
      TaxonomyController,
      AdminTaxonomyController,
    ],
  },
  {
    fileName: 'matching-service.openapi.json',
    title: 'GiftMatch — SVC-3: Gift Matching Service API',
    description:
      'AI Intent Parse, Luồng Saga 4 services + Compensation hoàn 10 Coin, Matching Engine + MMR + GiGi AI Re-rank, và Background Compensation Reconciliation Worker (DB: matching_db).',
    serverUrl: 'http://localhost:3003',
    controllers: [
      MatchingHealthController,
      MatchingController,
      MatchingAdminController,
    ],
  },
  {
    fileName: 'reminder-service.openapi.json',
    title: 'GiftMatch — SVC-4: Reminder & Notification Service API',
    description:
      'Sự kiện Dương/Âm lịch, Nhắc lịch kèm gợi ý quà + Graceful Degradation SENT_WITH_FALLBACK, Web Push, Admin Broadcast và RabbitMQ Idempotent Consumer (DB: reminder_db).',
    serverUrl: 'http://localhost:3004',
    controllers: [
      ReminderHealthController,
      ReminderInternalController,
      ReminderController,
    ],
  },
  {
    fileName: 'billing-service.openapi.json',
    title: 'GiftMatch — SVC-5: Billing & Gift Coin Service API',
    description:
      'Subscription PayOS + VietQR, Ví Coin Ledger (FOR UPDATE + idempotency_key), Điểm danh, Lucky Spin, Reward Video (Admin-only upload), và Durable Outbox -> RabbitMQ Topic Exchange + DLX (DB: billing_db).',
    serverUrl: 'http://localhost:3005',
    controllers: [
      BillingHealthController,
      SubscriptionController,
      PaymentWebhookController,
      InternalSubscriptionController,
      AdminPaymentController,
      AdminSubscriptionPlanController,
      AdminBankController,
      WalletController,
      RewardVideoController,
      AdminRewardVideoController,
      ReferralController,
      VoucherController,
      AdminVoucherController,
      AdminCoinGovernanceController,
      AdminLuckySpinController,
      AdminWithdrawalController,
      PayosPayoutWebhookController,
      BillingJobsController,
      AdminBillingDashboardController,
      AdminPaymentsReportController,
      AdminSubscriptionsReportController,
      AdminReferralsReportController,
      AdminWalletsReportController,
      AdminWalletLedgerReportController,
    ],
  },
];

async function exportAllSpecs(): Promise<void> {
  const outDir = path.resolve(__dirname, '../docs/openapi');
  fs.mkdirSync(outDir, { recursive: true });

  for (const svc of SERVICES) {
    const createMockProxy = (): Record<string, unknown> =>
      new Proxy(
        {},
        {
          get: (_target, prop) => {
            if (prop === 'then') return undefined;
            return () => Promise.resolve(null);
          },
        },
      );

    const moduleRef = await Test.createTestingModule({
      controllers: svc.controllers,
    })
      .useMocker(() => createMockProxy())
      .compile();

    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api', {
      exclude: ['/', '/health'],
    });
    app.enableVersioning({
      type: VersioningType.URI,
    });
    await app.init();

    const swaggerConfig = new DocumentBuilder()
      .setTitle(svc.title)
      .setDescription(svc.description)
      .setVersion('1.1.0')
      .addServer(svc.serverUrl)
      .addBearerAuth({
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Nhập JWT Access Token',
      })
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    const outPath = path.join(outDir, svc.fileName);
    fs.writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');

    const pathCount = Object.keys(document.paths ?? {}).length;
    console.log(`Exported ${svc.fileName}: ${pathCount} paths`);

    await app.close();
  }
}

void exportAllSpecs()
  .then(() => {
    process.exit(0);
  })
  .catch((error: unknown) => {
    console.error('Failed to export OpenAPI specs:', error);
    process.exit(1);
  });
