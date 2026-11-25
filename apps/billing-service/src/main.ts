import { bootstrapMicroservice } from '@app/common';
import { BillingModule } from './billing.module';
import {
  SWAGGER_TAG_HEALTH,
  SWAGGER_TAG_SUBSCRIPTION,
  SWAGGER_TAG_WALLET,
} from './common/swagger-tags';

// Bảo vệ cổng mặc định 3005 của SVC-5 khi file .env dùng chung có APP_PORT=3001 (của SVC-1)
// nhưng chưa khai báo tường minh BILLING_SERVICE_PORT.
if (!process.env.BILLING_SERVICE_PORT?.trim()) {
  process.env.BILLING_SERVICE_PORT = '3005';
}

void bootstrapMicroservice(BillingModule, {
  serviceName: 'BillingService-SVC5',
  title: 'GiftMatch — SVC-5: Billing & Gift Coin Service API',
  description:
    'Microservice M09 (Gói dịch vụ Subscription, Thanh toán tự động Tingee Dynamic VietQR / Payment Gateway / Direct Debit theo Tháng Lịch, Báo cáo & Đối soát) & M10 (Ví Gift Coin, Điểm danh Streak, Vòng quay may mắn, Xem sản phẩm, Video thưởng, Giới thiệu bạn bè, Quy đổi/Rút tiền Chi hộ tự động Tingee Direct Link, Đổi Voucher & Saga nội bộ) — Phụ trách: Phúc (DB: billing_db)',
  defaultPort: 3005,
  portEnvKey: 'BILLING_SERVICE_PORT',
  tags: [
    {
      name: SWAGGER_TAG_SUBSCRIPTION,
      description:
        'M09: Gói dịch vụ, tạo lệnh thanh toán VietQR, Direct Debit, tự phục vụ thuê bao, webhook chữ ký số, quản trị & vận hành đối soát',
    },
    {
      name: SWAGGER_TAG_WALLET,
      description:
        'M10: Ví Gift Coin, điểm danh, vòng quay, xem sản phẩm, video thưởng, giới thiệu, quy đổi/rút tiền, voucher, quản trị & Saga nội bộ (SVC-1/SVC-3)',
    },
    {
      name: SWAGGER_TAG_HEALTH,
      description: 'Kiểm tra trạng thái hoạt động SVC-5 và kết nối billing_db',
    },
  ],
});
