import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as webpush from 'web-push';
import { isRecord } from '../../common/utils/type-guards.util';
import type { ReminderConfig } from '../../config/reminder-config.type';
import { ReminderStore } from '../../core/reminder-store.service';

export type WebPushTarget = number | { userId?: number; email?: string };

export interface WebPushPayload {
  title: string;
  body: string;
  url?: string;
  icon?: string;
  notificationId?: number;
}

export interface WebPushSendResult {
  sent: number;
  failed: number;
  lastStatusCode?: number;
}

/** Push service trả các mã này → subscription chết vĩnh viễn (404/410 hết hạn, 403 sai VAPID) */
const PERMANENT_FAILURE_CODES = new Set([403, 404, 410]);

/** Kênh WEB_PUSH theo chuẩn VAPID (thư viện web-push) */
@Injectable()
export class WebPushSenderService {
  private readonly logger = new Logger(WebPushSenderService.name);
  readonly vapidPublicKey: string;

  constructor(
    configService: ConfigService<ReminderConfig, true>,
    private readonly store: ReminderStore,
  ) {
    const { vapid } = configService.get('app', { infer: true });
    this.vapidPublicKey = vapid.publicKey;
    try {
      webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
    } catch {
      this.logger.warn(
        '[WebPush] Khóa VAPID không hợp lệ — kênh Web Push sẽ luôn FAILED',
      );
    }
  }

  /** Gửi tới các thiết bị đang hoạt động của người dùng (ưu tiên khớp email, sau đó userId) */
  async send(
    target: WebPushTarget,
    payload: WebPushPayload,
  ): Promise<WebPushSendResult> {
    const targetUserId = typeof target === 'number' ? target : target.userId;
    const targetEmail =
      typeof target === 'object' && target.email
        ? target.email.toLowerCase().trim()
        : undefined;

    let subs = this.store.pushSubscriptions.filter((s) => {
      if (!s.isActive) return false;
      if (targetEmail && s.userEmail) {
        return s.userEmail.toLowerCase().trim() === targetEmail;
      }
      if (targetUserId) return s.userId === targetUserId;
      return false;
    });

    // Môi trường demo 1 thiết bị: chưa khớp người dùng thì gửi tới các thiết bị đang hoạt động
    if (
      subs.length === 0 &&
      this.store.pushSubscriptions.some((s) => s.isActive)
    ) {
      subs = this.store.pushSubscriptions.filter((s) => s.isActive);
    }
    if (subs.length === 0) return { sent: 0, failed: 0 };

    let sent = 0;
    let failed = 0;
    let lastStatusCode: number | undefined;
    for (const sub of subs) {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dhKey, auth: sub.authKey },
          },
          JSON.stringify(payload),
          { timeout: 5000 },
        );
        sent += 1;
      } catch (err: unknown) {
        failed += 1;
        const statusCode =
          isRecord(err) && typeof err.statusCode === 'number'
            ? err.statusCode
            : undefined;
        const message =
          isRecord(err) && typeof err.message === 'string' ? err.message : '';
        const body =
          isRecord(err) && typeof err.body === 'string' ? err.body : '';
        this.logger.error(
          `[WebPush] sendNotification failed: ${statusCode} ${message} - body: ${body}`,
        );
        lastStatusCode = statusCode;
        if (
          statusCode !== undefined &&
          PERMANENT_FAILURE_CODES.has(statusCode)
        ) {
          const nowIso = new Date().toISOString();
          sub.isActive = false;
          sub.goneAt = nowIso;
          sub.updatedAt = nowIso;
        }
      }
    }
    return { sent, failed, lastStatusCode };
  }
}
