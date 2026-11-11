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
  TINGEE_HEADER_CLIENT_ID,
  TINGEE_HEADER_SIGNATURE,
  TINGEE_HEADER_TIMESTAMP,
} from '../../modules/tingee/tingee.types';
import {
  BILLING_WEBHOOK_KEY,
  WebhookProviderSelector,
} from '../decorators/auth-metadata.decorator';
import { extractRawBodyText } from '../http/raw-body.util';
import { BillingRequest, WebhookProvider } from './billing-request.type';
import { authError, isLoopbackAddress, readHeader } from './guard.util';
import {
  sha256Hex,
  verifyPayosWebhook,
  verifySepayWebhook,
  verifyTingeeWebhook,
  WebhookVerifyResult,
} from './webhook-verifiers';

export const LEGACY_MOCK_WEBHOOK_HEADER = 'x-legacy-mock-webhook';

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
 * - Với Tingee: đọc trực tiếp `rawBody` để verify HMAC-SHA512 (`x-signature`, `x-request-timestamp`).
 * - Với Legacy mock: chỉ cho phép khi bật cờ local/test ngoài Production và gọi từ loopback.
 * - Giới hạn kích thước body, kiểm tra cửa sổ thời gian theo timestamp provider.
 * - Dedupe/idempotency theo eventId thực hiện ở tầng xử lý thanh toán (`inbox_message`).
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
    const security = this.configService.get('security', { infer: true });
    const appCfg = this.configService.get('app', { infer: true });
    const tingeeCfg = this.configService.get('tingee', { infer: true });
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
      ) ?? 'AUTO';

    const authorization = readHeader(request.headers, 'authorization');
    const tingeeSig = readHeader(request.headers, TINGEE_HEADER_SIGNATURE);
    const tingeeTs = readHeader(request.headers, TINGEE_HEADER_TIMESTAMP);
    const tingeeClientId = readHeader(request.headers, TINGEE_HEADER_CLIENT_ID);
    const legacyMockHeader = readHeader(
      request.headers,
      LEGACY_MOCK_WEBHOOK_HEADER,
    );

    // Tuyệt đối từ chối nếu caller cố dùng Bearer JWT làm thông tin xác thực webhook
    if (authorization?.toLowerCase().startsWith('bearer ')) {
      if (tingeeSig || tingeeTs) {
        throw authError(
          HttpStatus.UNAUTHORIZED,
          'WEBHOOK_JWT_FORBIDDEN',
          'Webhook public không chấp nhận JWT USER.',
        );
      }
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_SIGNATURE_MISSING',
        'Webhook public không chấp nhận JWT USER; bắt buộc chữ ký của provider.',
      );
    }

    let provider: WebhookProvider | null = null;
    if (selector !== 'AUTO') {
      provider = selector;
    } else if (tingeeSig !== undefined || tingeeTs !== undefined) {
      provider = 'TINGEE';
    } else if (authorization?.startsWith('Apikey ')) {
      provider = 'SEPAY';
    } else if (bodyLooksLikePayos(body)) {
      provider = 'PAYOS';
    } else if (
      !isProduction &&
      webhook.allowLegacyMockWebhook === true &&
      legacyMockHeader === 'true' &&
      isLoopbackAddress(request.socket?.remoteAddress)
    ) {
      provider = 'LEGACY_MOCK';
    }

    if (!provider) {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_SIGNATURE_MISSING',
        'Webhook thiếu chữ ký/khoá xác thực của provider.',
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

    let result: WebhookVerifyResult & { parsedBody?: Record<string, unknown> };
    if (provider === 'TINGEE') {
      result = verifyTingeeWebhook(
        {
          signature: tingeeSig,
          timestamp: tingeeTs,
          clientId: tingeeClientId,
        },
        rawBodyText,
        body,
        tingeeCfg,
      );
    } else if (provider === 'SEPAY') {
      result = verifySepayWebhook(
        authorization,
        body,
        webhook.sepayApiKeyDigest,
        rawBodyText,
      );
    } else {
      result = verifyPayosWebhook(body, webhook.payosChecksumKey, rawBodyText);
    }

    if (!result.ok) {
      this.logger.warn(`Từ chối webhook ${provider}: ${result.reason}`);
      const status =
        result.reason === 'WEBHOOK_PAYLOAD_INVALID' ||
        result.reason === 'WEBHOOK_MERCHANT_MISMATCH'
          ? HttpStatus.BAD_REQUEST
          : HttpStatus.UNAUTHORIZED;
      throw authError(
        status,
        result.reason,
        'Webhook không vượt qua xác minh chữ ký.',
      );
    }

    const now = Date.now();
    const ageSeconds = (now - result.providerTimestamp.getTime()) / 1000;
    const effectiveMaxAgeSeconds =
      provider === 'TINGEE'
        ? Math.min(webhook.maxAgeSeconds, 300)
        : webhook.maxAgeSeconds;
    if (ageSeconds > effectiveMaxAgeSeconds) {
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

    if (result.parsedBody) {
      request.body = result.parsedBody;
    }

    request.billingWebhook = {
      provider,
      eventId: result.eventId,
      providerTimestamp: result.providerTimestamp,
      verifiedAt: new Date(now),
      rawBodyText: result.rawBodyText,
      payloadHash: result.payloadHash,
      merchantId: result.merchantId ?? null,
    };
    return true;
  }
}
