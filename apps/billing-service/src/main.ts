import { bootstrapMicroservice } from '@app/common';
import { BillingModule } from './billing.module';
import {
  SWAGGER_TAG_HEALTH,
  SWAGGER_TAG_SUBSCRIPTION,
  SWAGGER_TAG_WALLET,
} from './common/swagger-tags';

void bootstrapMicroservice(BillingModule, {
  serviceName: 'BillingService-SVC5',
  title: 'GiftMatch — SVC-5: Billing & Gift Coin Service API',
  description:
    'Microservice M09 (Thanh toán gói Subscription VietQR SePay/PayOS) & M10 (Ví Gift Coin, Điểm danh Streak, Idempotent Consumer) — Phụ trách: Phúc (DB: billing_db)',
  defaultPort: 3005,
  portEnvKey: 'BILLING_SERVICE_PORT',
  tags: [
    {
      name: SWAGGER_TAG_SUBSCRIPTION,
      description:
        'Gói dịch vụ, tạo lệnh thanh toán VietQR và webhook đã ký của provider',
    },
    {
      name: SWAGGER_TAG_WALLET,
      description:
        'Ví Gift Coin, điểm danh và các endpoint nội bộ cho SVC-1/SVC-3',
    },
    {
      name: SWAGGER_TAG_HEALTH,
      description: 'Kiểm tra trạng thái hoạt động SVC-5',
    },
  ],
});
