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
  TINGEE_HEADER_WEBHOOK_TYPE,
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
  TINGEE_URL_VALIDATION_MAX_BODY_BYTES,
  verifyTingeeUrlValidation,
  verifyTingeeWebhook,
} from './webhook-verifiers';

export const LEGACY_MOCK_WEBHOOK_HEADER = 'x-legacy-mock-webhook';
export const TINGEE_HEADER_REQUEST_ID = 'x-request-id';

/**
 * Trust boundary cho webhook Tingee: chỉ chấp nhận callback có chữ ký HMAC-SHA512 hợp lệ.
 * - Không dùng JWT; không tin bất kỳ header định danh nào khác.
 * - Đọc trực tiếp `rawBody` để verify HMAC-SHA512 (`x-signature`, `x-request-timestamp`).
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
    request.billingWebhook = undefined;
    request.billingWebhookUrlValidation = undefined;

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
      ) ?? 'TINGEE';

    const authorization = readHeader(request.headers, 'authorization');
    const tingeeSig = readHeader(request.headers, TINGEE_HEADER_SIGNATURE);
    const tingeeTs = readHeader(request.headers, TINGEE_HEADER_TIMESTAMP);
    const tingeeClientId = readHeader(request.headers, TINGEE_HEADER_CLIENT_ID);
    const tingeeRequestId = readHeader(
      request.headers,
      TINGEE_HEADER_REQUEST_ID,
    );
    const tingeeWebhookType = readHeader(
      request.headers,
      TINGEE_HEADER_WEBHOOK_TYPE,
    );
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
        'Webhook public không chấp nhận JWT USER; bắt buộc chữ ký HMAC-SHA512 của Tingee.',
      );
    }

    // Xử lý challenge xác thực URL webhook của Tingee (`webhook-type: url-validation` / `event: "url-validation"`):
    // Tính `encryptedToken = HMAC-SHA256(webhookSecretToken, plainToken)` và chặn không cho đi vào xử lý giao dịch.
    if (selector === 'TINGEE' || selector === 'AUTO') {
      const queryRecord =
        typeof request.query === 'object' && request.query !== null
          ? (request.query as Record<string, unknown>)
          : null;
      const queryPlainToken =
        typeof queryRecord?.plainToken === 'string'
          ? queryRecord.plainToken
          : undefined;
      const verifySecretToken =
        webhook.tingeeWebhookVerifySecretToken ??
        webhook.tingeeWebhookSecretToken ??
        tingeeCfg?.secretToken ??
        null;

      const urlValidation = verifyTingeeUrlValidation(
        {
          webhookType: tingeeWebhookType,
          queryPlainToken,
        },
        rawBodyText,
        body,
        {
          secretToken: verifySecretToken,
          verifyClientId: webhook.tingeeWebhookVerifyClientId ?? null,
        },
      );

      if (urlValidation.isUrlValidation) {
        if (
          (Number.isFinite(declaredLength) &&
            declaredLength > TINGEE_URL_VALIDATION_MAX_BODY_BYTES) ||
          measuredLength > TINGEE_URL_VALIDATION_MAX_BODY_BYTES
        ) {
          throw authError(
            HttpStatus.PAYLOAD_TOO_LARGE,
            'WEBHOOK_PAYLOAD_TOO_LARGE',
            'Payload xác thực URL webhook vượt quá giới hạn 16 KB của Tingee.',
          );
        }
        if (!urlValidation.ok) {
          this.logger.warn(
            `Từ chối challenge url-validation webhook Tingee: ${urlValidation.reason}`,
          );
          const status =
            urlValidation.reason === 'WEBHOOK_PAYLOAD_INVALID' ||
            urlValidation.reason === 'WEBHOOK_MERCHANT_MISMATCH'
              ? HttpStatus.BAD_REQUEST
              : HttpStatus.UNAUTHORIZED;
          throw authError(
            status,
            urlValidation.reason,
            'Yêu cầu xác thực URL webhook Tingee không hợp lệ.',
          );
        }
        request.billingWebhookUrlValidation = urlValidation.response;
        return true;
      }
    }

    let provider: WebhookProvider | null = null;
    if (
      selector === 'LEGACY_MOCK' ||
      (selector === 'AUTO' &&
        !isProduction &&
        webhook.allowLegacyMockWebhook === true &&
        legacyMockHeader === 'true' &&
        isLoopbackAddress(request.socket?.remoteAddress) &&
        tingeeSig === undefined &&
        tingeeTs === undefined)
    ) {
      provider = 'LEGACY_MOCK';
    } else if (
      selector === 'TINGEE' ||
      (selector === 'AUTO' &&
        (tingeeSig !== undefined || tingeeTs !== undefined))
    ) {
      provider = 'TINGEE';
    }

    if (!provider) {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_SIGNATURE_MISSING',
        'Webhook thiếu chữ ký xác thực HMAC-SHA512 của Tingee.',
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

    const resolvedClientId =
      webhook.tingeeWebhookClientId ?? tingeeCfg?.clientId ?? null;
    const resolvedSecretToken =
      webhook.tingeeWebhookSecretToken ?? tingeeCfg?.secretToken ?? null;

    const result = verifyTingeeWebhook(
      {
        signature: tingeeSig,
        timestamp: tingeeTs,
        clientId: tingeeClientId,
        requestId: tingeeRequestId,
      },
      rawBodyText,
      body,
      {
        configured: Boolean(resolvedClientId && resolvedSecretToken),
        clientId: resolvedClientId,
        secretToken: resolvedSecretToken,
      },
    );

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
        'Webhook không vượt qua xác minh chữ ký Tingee.',
      );
    }

    const now = Date.now();
    const ageSeconds = (now - result.providerTimestamp.getTime()) / 1000;
    const effectiveMaxAgeSeconds = Math.min(webhook.maxAgeSeconds, 300);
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
      provider: 'TINGEE',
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
