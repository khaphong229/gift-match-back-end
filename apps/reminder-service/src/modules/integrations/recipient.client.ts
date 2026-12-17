import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ResilientHttpService } from '@app/common';
import { HTTP_POLICY } from '../../common/constants/reminder.constants';
import {
  errorMessage,
  extractHttpStatus,
  isRecord,
  unwrapEnvelope,
} from '../../common/utils/type-guards.util';
import type { ReminderConfig } from '../../config/reminder-config.type';
import { ReminderStore } from '../../core/reminder-store.service';
import { internalServiceHeaders } from './internal-headers.util';

/** Client gọi SVC-1 user-service: kiểm tra hồ sơ người nhận quà */
@Injectable()
export class RecipientClient {
  private readonly logger = new Logger(RecipientClient.name);

  constructor(
    private readonly resilientHttp: ResilientHttpService,
    private readonly configService: ConfigService<ReminderConfig, true>,
    private readonly store: ReminderStore,
  ) {}

  /**
   * Lấy tên người nhận hiện tại.
   * - 404 từ user-service → ném 404 RECIPIENT_NOT_FOUND (lỗi nghiệp vụ, không retry).
   * - user-service tắt / timeout → trả `null`, nơi gọi dùng tên snapshot (Graceful Degradation).
   */
  async findRecipientName(recipientId: number): Promise<string | null> {
    const app = this.configService.get('app', { infer: true });
    try {
      const res = await this.resilientHttp.request<unknown>({
        serviceName: 'user-service',
        url: `${app.userServiceUrl}/api/v1/internal/recipients/${recipientId}`,
        method: 'GET',
        headers: internalServiceHeaders(app.internalServiceToken),
        ...HTTP_POLICY.recipientLookup,
      });
      // user-service bọc kết quả trong envelope { success, data: { id, name } }
      const recipient = unwrapEnvelope(res.data);
      return isRecord(recipient) && typeof recipient.name === 'string'
        ? recipient.name
        : null;
    } catch (error: unknown) {
      if (extractHttpStatus(error) === 404) {
        this.store.removeRecipientData(recipientId);
        throw new NotFoundException({
          errorCode: 'RECIPIENT_NOT_FOUND',
          message: `Không tìm thấy hồ sơ người nhận #${recipientId} tại SVC-1 (user-service).`,
        });
      }
      this.logger.warn(
        `[Recipient] user-service không phản hồi khi kiểm tra người nhận #${recipientId}, dùng tên snapshot: ${errorMessage(error)}`,
      );
      return null;
    }
  }
}
