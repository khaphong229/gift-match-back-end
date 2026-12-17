import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ResilientHttpService } from '@app/common';
import {
  CHECKIN_STATUS_BATCH_SIZE,
  HTTP_POLICY,
} from '../../common/constants/reminder.constants';
import {
  errorMessage,
  isRecord,
  unwrapEnvelope,
} from '../../common/utils/type-guards.util';
import type { ReminderConfig } from '../../config/reminder-config.type';
import { internalServiceHeaders } from './internal-headers.util';

/** Client gọi SVC-5 billing-service: ai đã điểm danh hôm nay */
@Injectable()
export class BillingCheckinClient {
  private readonly logger = new Logger(BillingCheckinClient.name);

  constructor(
    private readonly resilientHttp: ResilientHttpService,
    private readonly configService: ConfigService<ReminderConfig, true>,
  ) {}

  /**
   * Danh sách userId đã điểm danh hôm nay (hỏi theo lô 500 người).
   * Trả `null` nếu billing-service không phản hồi (không xác định được) → nơi gọi tự quyết định fallback.
   */
  async fetchCheckedInUserIds(userIds: number[]): Promise<Set<number> | null> {
    const app = this.configService.get('app', { infer: true });
    const result = new Set<number>();
    try {
      for (let i = 0; i < userIds.length; i += CHECKIN_STATUS_BATCH_SIZE) {
        const batch = userIds.slice(i, i + CHECKIN_STATUS_BATCH_SIZE);
        const res = await this.resilientHttp.request<unknown>({
          serviceName: 'billing-service',
          url: `${app.billingServiceUrl}/api/v1/wallet/checkin/today-status`,
          method: 'POST',
          headers: internalServiceHeaders(app.internalServiceToken),
          body: { userIds: batch },
          ...HTTP_POLICY.checkinStatus,
        });
        const body = unwrapEnvelope(res.data);
        const ids =
          isRecord(body) && Array.isArray(body.checkedInUserIds)
            ? (body.checkedInUserIds as unknown[])
            : [];
        for (const id of ids) {
          if (typeof id === 'number') result.add(id);
        }
      }
      return result;
    } catch (err: unknown) {
      this.logger.warn(
        `[Checkin] Không lấy được trạng thái điểm danh từ billing-service: ${errorMessage(err)}`,
      );
      return null;
    }
  }
}
