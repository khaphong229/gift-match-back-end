import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { BillingConfig } from '../../config/billing-config.type';
import {
  BILLING_WEBHOOK_KEY,
  WebhookProviderSelector,
} from '../decorators/auth-metadata.decorator';
import { BillingRequest, WebhookProvider } from './billing-request.type';
import { authError, readHeader } from './guard.util';
import {
  verifyPayosWebhook,
  verifySepayWebhook,
  WebhookVerifyResult,
} from './webhook-verifiers';

function bodyLooksLikePayos(body: unknown): boolean {
  return (
    typeof body === 'object' &&
    body !== null &&
    'signature' in body &&
    'data' in body
  );
}

/**
 * Trust boundary cho webhook provider: chỉ chấp nhận callback có chữ ký/khoá hợp lệ.
 * - Không dùng JWT; không tin bất kỳ header định danh nào khác.
 * - Giới hạn kích thước body, kiểm tra cửa sổ thời gian theo timestamp provider.
 * - Dedupe/idempotency theo eventId thực hiện ở tầng xử lý thanh toán (inbox_message).
 */
@Injectable()
export class WebhookSignatureGuard implements CanActivate {
  private readonly logger = new Logger(WebhookSignatureGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly configService: ConfigService<BillingConfig, true>,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<BillingRequest>();
    const webhook = this.configService.get('security', { infer: true }).webhook;
    const body: unknown = request.body;

    const declaredLength = Number(
      readHeader(request.headers, 'content-length') ?? NaN,
    );
    const measuredLength = Buffer.byteLength(
      JSON.stringify(body ?? {}),
      'utf8',
    );
    if (
      (Number.isFinite(declaredLength) &&
        declaredLength > webhook.maxBodyBytes) ||
      measuredLength > webhook.maxBodyBytes
    ) {
      throw authError(
        HttpStatus.PAYLOAD_TOO_LARGE,
        'WEBHOOK_PAYLOAD_TOO_LARGE',
        'Payload webhook vượt quá giới hạn cho phép.',
      );
    }

    const selector =
      this.reflector.getAllAndOverride<WebhookProviderSelector | undefined>(
        BILLING_WEBHOOK_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? 'AUTO';
    const authorization = readHeader(request.headers, 'authorization');
    const provider: WebhookProvider | null =
      selector !== 'AUTO'
        ? selector
        : authorization?.startsWith('Apikey ')
          ? 'SEPAY'
          : bodyLooksLikePayos(body)
            ? 'PAYOS'
            : null;

    if (!provider) {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_SIGNATURE_MISSING',
        'Webhook thiếu chữ ký/khoá xác thực của provider.',
      );
    }

    const result: WebhookVerifyResult =
      provider === 'SEPAY'
        ? verifySepayWebhook(authorization, body, webhook.sepayApiKeyDigest)
        : verifyPayosWebhook(body, webhook.payosChecksumKey);

    if (!result.ok) {
      this.logger.warn(`Từ chối webhook ${provider}: ${result.reason}`);
      throw authError(
        result.reason === 'WEBHOOK_PAYLOAD_INVALID'
          ? HttpStatus.BAD_REQUEST
          : HttpStatus.UNAUTHORIZED,
        result.reason,
        'Webhook không vượt qua xác minh chữ ký.',
      );
    }

    const now = Date.now();
    const ageSeconds = (now - result.providerTimestamp.getTime()) / 1000;
    if (ageSeconds > webhook.maxAgeSeconds) {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_EXPIRED',
        'Webhook nằm ngoài cửa sổ thời gian cho phép.',
      );
    }
    if (-ageSeconds > webhook.maxFutureSkewSeconds) {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_TIMESTAMP_IN_FUTURE',
        'Timestamp webhook nằm ở tương lai.',
      );
    }

    request.billingWebhook = {
      provider,
      eventId: result.eventId,
      providerTimestamp: result.providerTimestamp,
      verifiedAt: new Date(now),
    };
    return true;
  }
}
