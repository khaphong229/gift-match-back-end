import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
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

export const SMTP_NOT_CONFIGURED_ERROR =
  'SMTP_NOT_CONFIGURED: chưa cấu hình máy chủ gửi mail (SMTP_HOST hoặc MAIL_HOST) nên email KHÔNG được gửi';

/**
 * Kênh EMAIL qua SMTP (nodemailer). Đọc SMTP_* hoặc MAIL_* (xem reminder.config.ts).
 * Chưa cấu hình máy chủ → mọi lần gửi trả `success:false` (log FAILED, admin thấy lý do),
 * không còn giả vờ gửi thành công như trước.
 */
@Injectable()
export class EmailSenderService implements OnModuleInit {
  private readonly logger = new Logger(EmailSenderService.name);
  private readonly transporter: nodemailer.Transporter | null;
  private readonly from: string;
  private readonly host: string | undefined;

  constructor(configService: ConfigService<ReminderConfig, true>) {
    const app = configService.get('app', { infer: true });
    this.from = app.mailFrom;
    this.host = app.smtp.host;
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
      : null;
  }

  onModuleInit(): void {
    if (this.transporter) {
      this.logger.log(
        `[Email] Gửi qua ${this.host} với địa chỉ gửi ${this.from}`,
      );
    } else {
      this.logger.warn(`[Email] ${SMTP_NOT_CONFIGURED_ERROR}`);
    }
  }

  /** Gửi email; không ném lỗi — trả `success:false` + `error` để ghi vào notification_log */
  async send(message: EmailMessage): Promise<EmailSendResult> {
    if (!this.transporter) {
      return { success: false, error: SMTP_NOT_CONFIGURED_ERROR };
    }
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
