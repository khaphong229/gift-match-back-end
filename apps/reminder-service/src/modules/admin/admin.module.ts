import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { EventsModule } from '../events/events.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { AdminBroadcastService } from './admin-broadcast.service';
import { AdminBroadcastsController } from './admin-broadcasts.controller';
import { AdminNotificationLogsController } from './admin-notification-logs.controller';
import { AdminNotificationLogsService } from './admin-notification-logs.service';
import { BroadcastReportService } from './broadcast-report.service';

/** Màn hình quản trị: nhật ký gửi, gửi lại, gửi thử, gửi hàng loạt */
@Module({
  imports: [EventsModule, IntegrationsModule, DeliveryModule],
  controllers: [AdminNotificationLogsController, AdminBroadcastsController],
  providers: [
    AdminNotificationLogsService,
    AdminBroadcastService,
    BroadcastReportService,
  ],
  exports: [AdminBroadcastService],
})
export class AdminModule {}
