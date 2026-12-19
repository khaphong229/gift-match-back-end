import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ResilientHttpService } from '@app/common';
import {
  HTTP_POLICY,
  USER_DIRECTORY_MAX_PAGES,
  USER_DIRECTORY_PAGE_SIZE,
  USER_DIRECTORY_TTL_MS,
} from '../../common/constants/reminder.constants';
import {
  errorMessage,
  isRecord,
  unwrapEnvelope,
} from '../../common/utils/type-guards.util';
import type { ReminderConfig } from '../../config/reminder-config.type';
import { ReminderStore } from '../../core/reminder-store.service';
import { internalServiceHeaders } from './internal-headers.util';

/**
 * Danh bạ người dùng (SVC-1 user-service): userId → email.
 * Dùng để biết gửi email cho ai và gửi thông báo hàng loạt cho những người dùng nào.
 */
@Injectable()
export class UserDirectoryService {
  private readonly logger = new Logger(UserDirectoryService.name);
  private readonly directory = new Map<number, string | null>();
  private fetchedAt = 0;

  constructor(
    private readonly resilientHttp: ResilientHttpService,
    private readonly configService: ConfigService<ReminderConfig, true>,
    private readonly store: ReminderStore,
  ) {}

  /**
   * Đồng bộ danh sách người dùng từ user-service (5 phút / lần, phân trang).
   * user-service tắt → giữ danh bạ cũ + người dùng đã biết (Graceful Degradation).
   */
  async refresh(force = false): Promise<void> {
    if (!force && Date.now() - this.fetchedAt < USER_DIRECTORY_TTL_MS) {
      return;
    }
    this.fetchedAt = Date.now();
    const app = this.configService.get('app', { infer: true });
    const activeUserIds = new Set<number>();
    let syncCompleted = true;
    try {
      for (let page = 1; page <= USER_DIRECTORY_MAX_PAGES; page++) {
        const res = await this.resilientHttp.request<unknown>({
          serviceName: 'user-service',
          url: `${app.userServiceUrl}/api/v1/internal/users/notification-targets?page=${page}&limit=${USER_DIRECTORY_PAGE_SIZE}`,
          method: 'GET',
          headers: internalServiceHeaders(app.internalServiceToken),
          ...HTTP_POLICY.userDirectory,
        });
        const body = unwrapEnvelope(res.data);
        const items =
          isRecord(body) && Array.isArray(body.items)
            ? (body.items as unknown[])
            : [];
        for (const item of items) {
          if (!isRecord(item) || typeof item.id !== 'number') continue;
          activeUserIds.add(item.id);
          this.directory.set(
            item.id,
            typeof item.email === 'string' ? item.email : null,
          );
        }
        const hasNextPage = isRecord(body) && body.hasNextPage === true;
        if (!hasNextPage || items.length === 0) break;
      }
    } catch (err: unknown) {
      syncCompleted = false;
      this.logger.warn(
        `[UserDirectory] Không đồng bộ được danh sách người dùng từ user-service: ${errorMessage(err)}`,
      );
    }

    // Chỉ dọn dữ liệu khi đồng bộ thành công hoàn toàn.
    // Khi user-service timeout/lỗi, giữ dữ liệu để không xóa nhầm do mất kết nối.
    if (syncCompleted) {
      const knownUserIds = new Set([
        ...this.directory.keys(),
        ...this.store.events.map((event) => event.userId),
        ...this.store.notificationLogs.map((log) => log.userId),
        ...this.store.pushSubscriptions.map(
          (subscription) => subscription.userId,
        ),
        ...this.store.userSettings.keys(),
      ]);

      for (const userId of knownUserIds) {
        if (activeUserIds.has(userId)) continue;
        const removed = this.store.removeUserData(userId);
        this.directory.delete(userId);
        if (removed > 0) {
          this.logger.warn(
            `[UserDirectory] User #${userId} không còn tồn tại ở user-service: đã xóa ${removed} dữ liệu nhắc/notification.`,
          );
        }
      }
    }
  }

  /** Người nhận thông báo hàng loạt: danh bạ user-service + người dùng reminder-service đã biết */
  getBroadcastUserIds(): number[] {
    return [
      ...new Set([
        ...this.directory.keys(),
        ...this.store.userSettings.keys(),
        ...this.store.events.map((e) => e.userId),
        ...this.store.pushSubscriptions.map((s) => s.userId),
      ]),
    ].sort((a, b) => a - b);
  }

  /** Tìm email người dùng: danh bạ → thiết bị push → sự kiện → tài khoản demo */
  resolveUserEmail(userId: number, fallback?: string): string {
    const directoryEmail = this.directory.get(userId);
    if (directoryEmail) return directoryEmail;
    const sub = this.store.pushSubscriptions.find(
      (s) => s.userId === userId && s.userEmail,
    );
    if (sub?.userEmail) return sub.userEmail;
    const event = this.store.events.find(
      (e) => e.userId === userId && e.userEmail,
    );
    if (event?.userEmail) return event.userEmail;
    if (userId === 5) return 'tranghz2003@gmail.com';
    if (userId === 1) return 'tu.user@giftmatch.vn';
    if (userId === 2) return 'admin@giftmatch.vn';
    return fallback || 'tranghz2003@gmail.com';
  }
}
