import { timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { BillingConfig } from '../../config/billing-config.type';
import { sha256Digest } from '../../config/security.config';
import { RecipientCompletedEventDto } from './dto/wallet.dto';
import { RecipientCompletedResult, WalletService } from './wallet.service';

export interface RecipientCompletedBrokerMessage {
  messageId?: string;
  routingKey?: string;
  /** Định danh service phát sự kiện (bắt buộc là 'user-service'). */
  sourceService?: string;
  /** Token xác thực nội bộ của user-service. */
  serviceToken?: string;
  payload: unknown;
}

export type BrokerDisposition =
  | {
      action: 'ACK';
      result: RecipientCompletedResult;
    }
  | {
      action: 'DEAD_LETTER';
      errorCode: string;
      reason: string;
      result?: RecipientCompletedResult;
    };

function safeDigestEquals(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

/**
 * Adapter tiêu thụ sự kiện `recipient.profile.completed` từ Message Broker (RabbitMQ)
 * dùng chung lõi idempotent + khoá dòng `FOR UPDATE` với HTTP endpoint `POST /api/v1/wallet/events/recipient-completed`.
 *
 * Lưu ý: Gói `@nestjs/microservices` / `amqplib` chưa có trong `package.json` (READ ONLY),
 * nên transport kết nối broker thật được đánh dấu EXTERNAL BLOCKED; adapter này sẵn sàng gắn vào
 * consumer channel ngay khi hạ tầng broker được cấu hình.
 */
@Injectable()
export class RecipientCompletedConsumerAdapter {
  constructor(
    private readonly walletService: WalletService,
    @Optional()
    private readonly configService?: ConfigService<BillingConfig, true>,
  ) {}

  private verifyBrokerSource(message: RecipientCompletedBrokerMessage): void {
    const security = this.configService?.get('security', { infer: true });
    const appConfig = this.configService?.get('app', { infer: true });
    const isProduction =
      appConfig?.isProduction ?? process.env.NODE_ENV === 'production';

    if (message.sourceService !== 'user-service') {
      throw new BadRequestException({
        errorCode: 'UNTRUSTED_EVENT_SOURCE',
        message:
          'Chỉ chấp nhận sự kiện hoàn thiện hồ sơ từ user-service (SVC-1).',
      });
    }

    const expectedEntry = security?.serviceTokens?.find(
      (entry) => entry.serviceName === 'user-service',
    );
    const providedToken = message.serviceToken?.trim() ?? '';

    if (!providedToken) {
      if (!isProduction && security?.allowLegacyUnauthenticatedServiceCalls) {
        return;
      }
      throw new BadRequestException({
        errorCode: 'MISSING_EVENT_SERVICE_TOKEN',
        message: 'Thiếu token xác thực nội bộ của user-service trên message.',
      });
    }

    if (
      !expectedEntry ||
      !safeDigestEquals(sha256Digest(providedToken), expectedEntry.tokenDigest)
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_EVENT_SERVICE_TOKEN',
        message: 'Token xác thực của message không hợp lệ.',
      });
    }
  }

  async consume(
    message: RecipientCompletedBrokerMessage,
  ): Promise<BrokerDisposition> {
    try {
      this.verifyBrokerSource(message);
    } catch (error: unknown) {
      const response =
        error instanceof BadRequestException
          ? (error.getResponse() as { errorCode?: string; message?: string })
          : undefined;
      return {
        action: 'DEAD_LETTER',
        errorCode: response?.errorCode ?? 'UNTRUSTED_EVENT_SOURCE',
        reason: response?.message ?? 'Nguồn phát sự kiện không tin cậy.',
      };
    }

    if (typeof message.payload !== 'object' || message.payload === null) {
      return {
        action: 'DEAD_LETTER',
        errorCode: 'INVALID_EVENT_PAYLOAD',
        reason: 'Payload sự kiện không phải object hợp lệ.',
      };
    }

    const dto = plainToInstance(RecipientCompletedEventDto, message.payload);
    const errors = validateSync(dto, {
      whitelist: true,
      forbidNonWhitelisted: false,
    });
    if (errors.length > 0) {
      return {
        action: 'DEAD_LETTER',
        errorCode: 'INVALID_EVENT_PAYLOAD',
        reason: errors
          .flatMap((e) => Object.values(e.constraints ?? {}))
          .join('; '),
      };
    }

    try {
      const result = await this.walletService.handleRecipientCompleted(dto);
      if (result.status === 'ROUTED_TO_DLQ') {
        return {
          action: 'DEAD_LETTER',
          errorCode: 'POISON_MESSAGE_ROUTED_TO_DLQ',
          reason: 'Message đánh dấu simulatePoisonMessage được chuyển vào DLQ.',
          result,
        };
      }
      return {
        action: 'ACK',
        result,
      };
    } catch (error: unknown) {
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException
      ) {
        const res = error.getResponse() as {
          errorCode?: string;
          message?: string;
        };
        return {
          action: 'DEAD_LETTER',
          errorCode: res?.errorCode ?? 'UNRECOVERABLE_EVENT_ERROR',
          reason: res?.message ?? error.message,
        };
      }
      throw error;
    }
  }
}
