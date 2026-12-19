import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { errorMessage, isRecord } from '../../common/utils/type-guards.util';
import type { ReminderConfig } from '../../config/reminder-config.type';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
}

export interface EmailSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

/**
 * Kênh EMAIL qua SMTP (nodemailer).
 * Không cấu hình SMTP_HOST → dùng jsonTransport (không gửi thật) để dev/test không cần mail server.
 * Docker compose dùng MailDev (http://localhost:1080) làm SMTP giả để xem email.
 */
@Injectable()
export class EmailSenderService {
  private readonly logger = new Logger(EmailSenderService.name);
  private readonly transporter: nodemailer.Transporter;
  private readonly from: string;

  constructor(configService: ConfigService<ReminderConfig, true>) {
    const app = configService.get('app', { infer: true });
    this.from = app.mailFrom;
    this.transporter = app.smtp.host
      ? nodemailer.createTransport({
          host: app.smtp.host,
          port: app.smtp.port,
          secure: app.smtp.secure,
          connectionTimeout: 5000,
          greetingTimeout: 5000,
          socketTimeout: 8000,
          auth: { user: app.smtp.user, pass: app.smtp.pass },
        })
      : nodemailer.createTransport({
          jsonTransport: true,
        } as unknown as nodemailer.TransportOptions);
  }

  /** Gửi email; không ném lỗi — trả `success:false` + `error` để ghi vào notification_log */
  async send(message: EmailMessage): Promise<EmailSendResult> {
    try {
      const info: unknown = await this.transporter.sendMail({
        from: this.from,
        to: message.to,
        subject: message.subject,
        html: message.html,
      });
      const messageId =
        isRecord(info) && typeof info.messageId === 'string'
          ? info.messageId
          : 'mock-msg-id';
      return { success: true, messageId };
    } catch (err: unknown) {
      const error = errorMessage(err) || 'Lỗi gửi email không xác định';
      this.logger.warn(`[Email] Gửi tới ${message.to} thất bại: ${error}`);
      return { success: false, error };
    }
  }
}
