import { Module } from '@nestjs/common';
import { ChannelDispatcherService } from './channel-dispatcher.service';
import { EmailSenderService } from './email-sender.service';
import { WebPushSenderService } from './web-push-sender.service';

/** Các kênh gửi thông báo: EMAIL (SMTP), WEB_PUSH (VAPID), IN_APP (ghi notification_log) */
@Module({
  providers: [
    EmailSenderService,
    WebPushSenderService,
    ChannelDispatcherService,
  ],
  exports: [EmailSenderService, WebPushSenderService, ChannelDispatcherService],
})
export class DeliveryModule {}
