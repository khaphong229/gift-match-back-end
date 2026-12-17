import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import { BillingNotificationConsumer } from './billing-notification.consumer';

export class InternalBillingNotificationDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId!: number;

  @IsOptional()
  @IsString()
  notificationType?: string;

  @IsString()
  title!: string;

  @IsString()
  body!: string;

  @IsOptional()
  @IsString()
  actionUrl?: string;

  @IsOptional()
  @IsString()
  actionLabel?: string;
}

const ALLOWED_CALLERS = new Set(['billing-service']);

@ApiTags('Internal Notifications')
@Controller({ path: 'internal/notifications', version: '1' })
export class ReminderInternalController {
  constructor(
    private readonly billingNotificationConsumer: BillingNotificationConsumer,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'API nội bộ cho SVC-5 (Billing): tiếp nhận thông báo gói thành viên / giao dịch khi fallback HTTP hoặc gửi trực tiếp',
  })
  async receiveInternalNotification(
    @Body() body: InternalBillingNotificationDto,
    @Headers('x-internal-service-name') serviceName?: string,
    @Headers('x-internal-service-token') serviceToken?: string,
    @Headers('x-idempotency-key') idempotencyKey?: string,
    @Headers('x-request-id') requestId?: string,
  ) {
    const expectedToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    const isAllowedCaller =
      serviceName !== undefined && ALLOWED_CALLERS.has(serviceName);
    const isTokenValid = !expectedToken || serviceToken === expectedToken;
    if (!isAllowedCaller || !isTokenValid) {
      throw new ForbiddenException({
        errorCode: 'INTERNAL_SERVICE_ONLY',
        message: 'Endpoint chỉ dành cho service nội bộ được cấp quyền.',
      });
    }

    const dedupeKey =
      idempotencyKey?.trim() ||
      `http-notify:${body.userId}:${body.notificationType ?? 'BILLING'}:${Date.now()}`;

    return this.billingNotificationConsumer.handleEvent({
      eventId: dedupeKey,
      eventType: 'SVC4_BILLING_NOTIFICATION',
      dedupeKey,
      correlationId: requestId ?? null,
      occurredAt: new Date().toISOString(),
      payload: {
        userId: body.userId,
        notificationType: body.notificationType,
        title: body.title,
        body: body.body,
        actionUrl: body.actionUrl,
        actionLabel: body.actionLabel,
      },
    });
  }
}
