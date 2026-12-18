import { Module } from '@nestjs/common';
import { BillingNotificationConsumer } from './billing-notification.consumer';
import { BillingNotificationsController } from './billing-notifications.controller';

/** Nhận thông báo từ SVC-5 (Billing) qua RabbitMQ / HTTP nội bộ và đưa vào hộp thông báo */
@Module({
  controllers: [BillingNotificationsController],
  providers: [BillingNotificationConsumer],
})
export class BillingNotificationsModule {}
