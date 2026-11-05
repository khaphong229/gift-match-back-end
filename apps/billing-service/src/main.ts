import { bootstrapMicroservice } from '@app/common';
import { BillingModule } from './billing.module';

void bootstrapMicroservice(BillingModule, {
  serviceName: 'BillingService-SVC5',
  title: 'GiftMatch — SVC-5: Billing & Gift Coin Service API',
  description:
    'Microservice M09 (Thanh toán gói Subscription VietQR SePay/PayOS) & M10 (Ví Gift Coin, Điểm danh Streak, Idempotent Consumer) — Phụ trách: Phúc (DB: billing_db)',
  defaultPort: 3005,
  portEnvKey: 'BILLING_SERVICE_PORT',
  tags: [
    {
      name: 'Subscriptions, VietQR & Gift Coin Wallet (M09 & M10)',
      description: 'Quản lý gói VIP, thanh toán VietQR và ví Gift Coin',
    },
    { name: 'Health', description: 'Kiểm tra trạng thái hoạt động SVC-5' },
  ],
});
