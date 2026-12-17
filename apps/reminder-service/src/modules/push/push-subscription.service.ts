import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { PushSubscriptionRecord } from '../../common/types/reminder.types';
import { NotificationPreferenceService } from '../../core/notification-preference.service';
import { ReminderStore } from '../../core/reminder-store.service';
import { WebPushSenderService } from '../delivery/web-push-sender.service';
import {
  SubscribePushDto,
  UnsubscribePushDto,
} from './dto/push-subscription.dto';

/** Đăng ký / hủy thiết bị nhận Web Push của trình duyệt */
@Injectable()
export class PushSubscriptionService {
  constructor(
    private readonly store: ReminderStore,
    private readonly preferences: NotificationPreferenceService,
    private readonly webPushSender: WebPushSenderService,
  ) {}

  getPublicKey() {
    return { publicKey: this.webPushSender.vapidPublicKey };
  }

  listActive(userId: number) {
    return {
      success: true,
      subscriptions: this.store.pushSubscriptions.filter(
        (s) => s.userId === userId && s.isActive,
      ),
    };
  }

  /**
   * Lưu subscription; endpoint đã bị push service từ chối vĩnh viễn → 410 PUSH_SUBSCRIPTION_GONE
   * để Frontend tạo subscription mới thay vì kích hoạt lại endpoint chết.
   */
  subscribe(dto: SubscribePushDto, userId: number, emailQuery?: string) {
    const existing = this.store.pushSubscriptions.find(
      (s) => s.endpoint === dto.endpoint,
    );
    if (existing?.goneAt) {
      throw new HttpException(
        {
          errorCode: 'PUSH_SUBSCRIPTION_GONE',
          message:
            'Web Push subscription của thiết bị đã hết hạn, vui lòng đăng ký lại',
        },
        HttpStatus.GONE,
      );
    }

    const userEmail =
      (dto.email || emailQuery || '').toLowerCase().trim() || null;
    const nowIso = new Date().toISOString();

    if (existing) {
      Object.assign(existing, {
        userId,
        userEmail: userEmail ?? existing.userEmail,
        p256dhKey: dto.keys.p256dh,
        authKey: dto.keys.auth,
        userAgent: dto.userAgent ?? existing.userAgent,
        isActive: true,
        updatedAt: nowIso,
      });
      this.preferences.enableWebPush(userId);
      return {
        success: true,
        message: 'Cập nhật đăng ký Web Push thành công',
        subscription: existing,
      };
    }

    const newSub: PushSubscriptionRecord = {
      id: this.store.nextPushSubscriptionId(),
      userId,
      userEmail,
      endpoint: dto.endpoint,
      p256dhKey: dto.keys.p256dh,
      authKey: dto.keys.auth,
      userAgent: dto.userAgent ?? null,
      isActive: true,
      goneAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.store.pushSubscriptions.push(newSub);
    this.preferences.enableWebPush(userId);
    return {
      success: true,
      message: 'Đăng ký nhận Web Push thành công',
      subscription: newSub,
    };
  }

  unsubscribe(dto: UnsubscribePushDto) {
    const sub = this.store.pushSubscriptions.find(
      (s) => s.endpoint === dto.endpoint,
    );
    if (sub) {
      sub.isActive = false;
      sub.updatedAt = new Date().toISOString();
      this.preferences.disableWebPush(sub.userId);
    }
    return { success: true, message: 'Hủy đăng ký Web Push thành công' };
  }
}
