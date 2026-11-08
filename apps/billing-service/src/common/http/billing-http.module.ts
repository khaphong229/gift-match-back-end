import { Global, Module } from '@nestjs/common';
import { ResilientHttpService } from '@app/common';

/**
 * Một instance ResilientHttpService DUY NHẤT cho toàn Billing để trạng thái Circuit Breaker
 * (hiển thị ở GET /health) khớp với các lời gọi thực tế từ SubscriptionModule.
 */
@Global()
@Module({
  providers: [ResilientHttpService],
  exports: [ResilientHttpService],
})
export class BillingHttpModule {}
