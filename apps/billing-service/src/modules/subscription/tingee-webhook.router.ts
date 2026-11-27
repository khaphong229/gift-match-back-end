import { BadRequestException, ConflictException } from '@nestjs/common';
import { VerifiedWebhookContext } from '../../common/guards/billing-request.type';
import { TingeeGatewayWebhookResponseDto } from './dto/tingee-gateway-webhook.dto';

export type TingeeWebhookEventType = 'register' | 'transaction';

export type TingeeWebhookEventHandler = (
  payload: Record<string, unknown>,
  webhookCtx: VerifiedWebhookContext | undefined,
) => Promise<TingeeGatewayWebhookResponseDto>;

/**
 * Bộ định tuyến sự kiện Webhook Tingee (`type = 'register' | 'transaction'`).
 * Bất biến an toàn:
 * - Mỗi loại sự kiện (`register`, `transaction`) CHỈ ĐƯỢC ĐĂNG KÝ ĐÚNG 1 HANDLER.
 * - Cấm đăng ký 2 handler cùng xử lý một event type gây xử lý trùng lặp (double activation / double charge).
 */
export class TingeeWebhookRouter {
  private readonly handlers = new Map<
    TingeeWebhookEventType,
    TingeeWebhookEventHandler
  >();

  registerHandler(
    eventType: TingeeWebhookEventType,
    handler: TingeeWebhookEventHandler,
  ): void {
    if (this.handlers.has(eventType)) {
      throw new ConflictException({
        statusCode: 409,
        errorCode: 'DUPLICATE_WEBHOOK_HANDLER_REGISTRATION',
        message: `Loại sự kiện webhook Tingee '${eventType}' đã có handler xử lý; cấm đăng ký 2 handler trùng một event.`,
      });
    }
    this.handlers.set(eventType, handler);
  }

  hasHandler(eventType: TingeeWebhookEventType): boolean {
    return this.handlers.has(eventType);
  }

  getRegisteredHandlerCount(eventType: TingeeWebhookEventType): number {
    return this.handlers.has(eventType) ? 1 : 0;
  }

  getRegisteredEventTypes(): readonly TingeeWebhookEventType[] {
    return Array.from(this.handlers.keys());
  }

  resolveEventType(
    payload: Record<string, unknown>,
    defaultType: TingeeWebhookEventType,
  ): TingeeWebhookEventType {
    const nestedData =
      typeof payload.data === 'object' &&
      payload.data !== null &&
      !Array.isArray(payload.data)
        ? (payload.data as Record<string, unknown>)
        : undefined;
    const nestedPayload =
      typeof payload.payload === 'object' &&
      payload.payload !== null &&
      !Array.isArray(payload.payload)
        ? (payload.payload as Record<string, unknown>)
        : undefined;
    const nested = nestedPayload ?? nestedData;

    const rawTypeCandidate =
      payload.type ??
      payload.eventType ??
      payload.event_type ??
      nested?.type ??
      nested?.eventType ??
      nested?.event_type;

    if (
      typeof rawTypeCandidate === 'string' &&
      rawTypeCandidate.trim() !== ''
    ) {
      const normalized = rawTypeCandidate.trim().toLowerCase();
      if (
        normalized === 'register' ||
        normalized === 'direct_debit_register' ||
        normalized === 'mandate_register' ||
        normalized === 'subscription_register'
      ) {
        return 'register';
      }
      if (
        normalized === 'transaction' ||
        normalized === 'payment' ||
        normalized === 'charge' ||
        normalized === 'direct_debit_transaction'
      ) {
        return 'transaction';
      }
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'UNSUPPORTED_TINGEE_WEBHOOK_EVENT_TYPE',
        message: `Loại sự kiện webhook Tingee '${rawTypeCandidate.trim()}' không được hỗ trợ (chỉ chấp nhận 'register' hoặc 'transaction').`,
      });
    }

    // Nếu không truyền `type` tường minh nhưng có dấu hiệu đặc trưng của register callback
    if (
      defaultType === 'register' ||
      ((typeof payload.subscriptionId === 'string' ||
        typeof payload.tokenRef === 'string' ||
        typeof nested?.subscriptionId === 'string' ||
        typeof nested?.tokenRef === 'string') &&
        payload.orderCode === undefined &&
        payload.transactionId === undefined &&
        nested?.orderCode === undefined &&
        nested?.transactionId === undefined)
    ) {
      return 'register';
    }

    return defaultType;
  }

  async dispatch(
    payload: Record<string, unknown>,
    webhookCtx: VerifiedWebhookContext | undefined,
    defaultType: TingeeWebhookEventType,
  ): Promise<TingeeGatewayWebhookResponseDto> {
    const eventType = this.resolveEventType(payload, defaultType);
    const handler = this.handlers.get(eventType);
    if (!handler) {
      throw new BadRequestException({
        statusCode: 400,
        errorCode: 'TINGEE_WEBHOOK_HANDLER_NOT_FOUND',
        message: `Chưa đăng ký handler cho loại sự kiện webhook '${eventType}'.`,
      });
    }
    return await handler(payload, webhookCtx);
  }
}
