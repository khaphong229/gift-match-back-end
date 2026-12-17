import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module';
import { NotificationSettingsController } from './notification-settings.controller';
import { NotificationSettingsService } from './notification-settings.service';

/** Cấu hình nhận thông báo; đổi cấu hình → lên lịch lại PENDING của sự kiện (cần EventsModule) */
@Module({
  imports: [EventsModule],
  controllers: [NotificationSettingsController],
  providers: [NotificationSettingsService],
})
export class SettingsModule {}
