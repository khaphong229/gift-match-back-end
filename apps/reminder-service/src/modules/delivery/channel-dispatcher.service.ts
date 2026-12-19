import { Injectable } from '@nestjs/common';
import {
  SMTP_FAILED_ERROR,
  WEB_PUSH_GONE_ERROR,
  WEB_PUSH_NO_DEVICE_ERROR,
} from '../../common/constants/reminder.constants';
import type { ChannelDispatchResult } from '../../common/types/reminder.types';
import { EmailSenderService } from './email-sender.service';
import {
  WebPushPayload,
  WebPushSenderService,
  WebPushSendResult,
} from './web-push-sender.service';

export interface ChannelDispatchRequest {
  userId: number;
  channel: string;
  targetEmail: string;
  /** Nội dung Web Push */
  push: WebPushPayload;
  /** Nội dung Email */
  email: { subject: string; html: string };
}

/**
 * Điều phối gửi 1 thông báo qua 1 kênh và quy đổi kết quả về SENT / FAILED + lý do lỗi.
 * IN_APP luôn SENT vì chỉ ghi vào trung tâm thông báo (notification_log).
 */
@Injectable()
export class ChannelDispatcherService {
  constructor(
    private readonly emailSender: EmailSenderService,
    private readonly webPushSender: WebPushSenderService,
  ) {}

  async dispatch(
    request: ChannelDispatchRequest,
  ): Promise<ChannelDispatchResult> {
    if (request.channel === 'EMAIL') {
      const res = await this.emailSender.send({
        to: request.targetEmail,
        subject: request.email.subject,
        html: request.email.html,
      });
      return res.success
        ? { status: 'SENT', lastError: null }
        : { status: 'FAILED', lastError: res.error ?? SMTP_FAILED_ERROR };
    }
    if (request.channel === 'WEB_PUSH') {
      const res = await this.webPushSender.send(
        { userId: request.userId, email: request.targetEmail },
        request.push,
      );
      return res.sent > 0
        ? { status: 'SENT', lastError: null }
        : { status: 'FAILED', lastError: describePushFailure(res) };
    }
    return { status: 'SENT', lastError: null };
  }
}

/** Lý do Web Push thất bại: thiết bị hết hạn hay chưa đăng ký */
export function describePushFailure(res: WebPushSendResult): string {
  return res.failed > 0 ? WEB_PUSH_GONE_ERROR : WEB_PUSH_NO_DEVICE_ERROR;
}
