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
import { extractRawBodyText } from '../http/raw-body.util';
import { BillingRequest, WebhookProvider } from './billing-request.type';
import { authError, isLoopbackAddress, readHeader } from './guard.util';
import {
  sha256Hex,
  verifyPayosPaymentWebhook,
  verifyPayosPayoutWebhook,
} from './webhook-verifiers';

export const LEGACY_MOCK_WEBHOOK_HEADER = 'x-legacy-mock-webhook';
export const PAYOS_SIGNATURE_HEADER = 'x-signature';

/**
 * Trust boundary cho Webhook payOS:
 * - Không chấp nhận Bearer JWT.
 * - Giới hạn kích thước body chống DoS.
 * - Xác minh chữ ký HMAC-SHA256 của payOS bằng `PAYOS_CHECKSUM_KEY` (thanh toán)
 *   hoặc `PAYOS_PAYOUT_CHECKSUM_KEY` (chi hộ).
 * - Dedupe/idempotency theo `eventId` và `payloadHash` thực hiện qua `inbox_message`.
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
    request.billingWebhook = undefined;

    const security = this.configService.get('security', { infer: true });
    const appCfg = this.configService.get('app', { infer: true });
    const payosCfg = this.configService.get('payos', { infer: true });
    const webhook = security.webhook;
    const isProduction =
      appCfg?.isProduction ?? process.env.NODE_ENV === 'production';

    const body: unknown = request.body;
    const rawBodyText = extractRawBodyText(request);

    const declaredLength = Number(
      readHeader(request.headers, 'content-length') ?? NaN,
    );
    const measuredLength = Buffer.byteLength(
      rawBodyText ?? JSON.stringify(body ?? {}),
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
      ) ?? 'PAYOS';

    const authorization = readHeader(request.headers, 'authorization');
    const headerSignature = readHeader(request.headers, PAYOS_SIGNATURE_HEADER);
    const legacyMockHeader = readHeader(
      request.headers,
      LEGACY_MOCK_WEBHOOK_HEADER,
    );

    // Tuyệt đối từ chối nếu caller cố dùng Bearer JWT làm thông tin xác thực webhook
    if (authorization?.toLowerCase().startsWith('bearer ')) {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_JWT_FORBIDDEN',
        'Webhook public không chấp nhận JWT USER; bắt buộc chữ ký HMAC-SHA256 của payOS.',
      );
    }

    let provider: WebhookProvider | null = null;
    if (
      selector === 'LEGACY_MOCK' ||
      (selector === 'AUTO' &&
        !isProduction &&
        webhook.allowLegacyMockWebhook === true &&
        legacyMockHeader === 'true' &&
        isLoopbackAddress(request.socket?.remoteAddress) &&
        headerSignature === undefined &&
        !(
          body &&
          typeof body === 'object' &&
          'signature' in (body as Record<string, unknown>)
        ))
    ) {
      provider = 'LEGACY_MOCK';
    } else if (selector === 'PAYOS_PAYOUT') {
      provider = 'PAYOS_PAYOUT';
    } else if (selector === 'PAYOS' || selector === 'AUTO') {
      provider = 'PAYOS';
    }

    if (!provider) {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_SIGNATURE_MISSING',
        'Webhook thiếu chữ ký xác thực HMAC-SHA256 của payOS.',
      );
    }

    if (provider === 'LEGACY_MOCK') {
      if (
        isProduction ||
        webhook.allowLegacyMockWebhook !== true ||
        !isLoopbackAddress(request.socket?.remoteAddress)
      ) {
        throw authError(
          HttpStatus.UNAUTHORIZED,
          'WEBHOOK_SIGNATURE_MISSING',
          'Legacy mock webhook bị cấm trên Production hoặc ngoài loopback.',
        );
      }
      const now = new Date();
      const serialized = rawBodyText ?? JSON.stringify(body ?? {});
      request.billingWebhook = {
        provider: 'LEGACY_MOCK',
        eventId: null,
        providerTimestamp: now,
        verifiedAt: now,
        rawBodyText: serialized,
        payloadHash: sha256Hex(serialized),
      };
      return true;
    }

    const checksumKey =
      provider === 'PAYOS_PAYOUT'
        ? (webhook.payosPayoutChecksumKey ??
          payosCfg?.payoutChecksumKey ??
          webhook.payosChecksumKey ??
          payosCfg?.checksumKey ??
          null)
        : (webhook.payosChecksumKey ?? payosCfg?.checksumKey ?? null);

    const result =
      provider === 'PAYOS_PAYOUT'
        ? verifyPayosPayoutWebhook(
            rawBodyText,
            body,
            { checksumKey },
            headerSignature,
          )
        : verifyPayosPaymentWebhook(
            rawBodyText,
            body,
            { checksumKey },
            headerSignature,
          );

    if (!result.ok) {
      this.logger.warn(`Từ chối webhook ${provider}: ${result.reason}`);
      const status =
        result.reason === 'WEBHOOK_PAYLOAD_INVALID'
          ? HttpStatus.BAD_REQUEST
          : HttpStatus.UNAUTHORIZED;
      throw authError(
        status,
        result.reason,
        'Webhook không vượt qua xác minh chữ ký payOS.',
      );
    }

    const enforceTimestampWindow =
      isProduction ||
      (process.env.BILLING_WEBHOOK_ENFORCE_TIMESTAMP_WINDOW ?? '')
        .trim()
        .toLowerCase() === 'true';
    const verifiedAt = new Date();
    if (enforceTimestampWindow && result.hasExplicitTimestamp) {
      const ageSeconds =
        (verifiedAt.getTime() - result.providerTimestamp.getTime()) / 1000;
      if (ageSeconds > webhook.maxAgeSeconds) {
        this.logger.warn(
          `Từ chối webhook ${provider}: timestamp quá hạn (${Math.round(ageSeconds)}s > ${webhook.maxAgeSeconds}s).`,
        );
        throw authError(
          HttpStatus.UNAUTHORIZED,
          'WEBHOOK_TIMESTAMP_EXPIRED',
          'Timestamp webhook đã quá hạn cho phép (chống phát lại replay).',
        );
      }
      if (-ageSeconds > webhook.maxFutureSkewSeconds) {
        this.logger.warn(
          `Từ chối webhook ${provider}: timestamp vượt quá độ lệch tương lai (${Math.round(-ageSeconds)}s > ${webhook.maxFutureSkewSeconds}s).`,
        );
        throw authError(
          HttpStatus.UNAUTHORIZED,
          'WEBHOOK_TIMESTAMP_FUTURE_SKEW',
          'Timestamp webhook vượt quá độ lệch thời gian tương lai cho phép.',
        );
      }
    }

    if (result.parsedBody) {
      request.body = result.parsedBody;
    }

    request.billingWebhook = {
      provider,
      eventId: result.eventId,
      providerTimestamp: result.providerTimestamp,
      verifiedAt,
      rawBodyText: result.rawBodyText,
      payloadHash: result.payloadHash,
    };
    return true;
  }
}
