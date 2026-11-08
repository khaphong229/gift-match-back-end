import { randomBytes } from 'node:crypto';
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
import { sha256Digest } from '../../config/security.config';
import {
  BILLING_SERVICE_AUTH_KEY,
  ServiceAuthOptions,
} from '../decorators/auth-metadata.decorator';
import { BillingRequest } from './billing-request.type';
import {
  authError,
  constantTimeEqualDigest,
  isLoopbackAddress,
  readHeader,
} from './guard.util';

/** Header đề xuất cho xác thực service-to-service [ĐỀ XUẤT — cần SVC-1/SVC-3 triển khai]. */
export const SERVICE_NAME_HEADER = 'x-internal-service-name';
export const SERVICE_TOKEN_HEADER = 'x-internal-service-token';

/** Digest giả để so sánh hằng thời gian khi tên service không tồn tại. */
const DUMMY_DIGEST = sha256Digest(randomBytes(32).toString('hex'));

/**
 * Xác thực SERVICE cho deduct/refund/recipient events/internal jobs.
 * - Token riêng từng service, so sánh hằng thời gian trên SHA-256.
 * - JWT người dùng KHÔNG đủ quyền gọi endpoint SERVICE.
 * - Cờ legacy: chỉ ngoài production + chỉ loopback + chỉ route cho phép + request không mang JWT/x-user-id.
 */
@Injectable()
export class BillingServiceAuthGuard implements CanActivate {
  private readonly logger = new Logger(BillingServiceAuthGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly configService: ConfigService<BillingConfig, true>,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const options = this.reflector.getAllAndOverride<
      ServiceAuthOptions | undefined
    >(BILLING_SERVICE_AUTH_KEY, [context.getHandler(), context.getClass()]);
    if (!options || options.services.length === 0) {
      throw authError(
        HttpStatus.FORBIDDEN,
        'SERVICE_POLICY_MISSING',
        'Endpoint nội bộ chưa khai báo service được phép.',
      );
    }
    const request = context.switchToHttp().getRequest<BillingRequest>();
    const security = this.configService.get('security', { infer: true });
    const serviceName = readHeader(request.headers, SERVICE_NAME_HEADER);
    const token = readHeader(request.headers, SERVICE_TOKEN_HEADER);

    if (token !== undefined) {
      const entry = security.serviceTokens.find(
        (s) => s.serviceName === serviceName,
      );
      const valid = constantTimeEqualDigest(
        token,
        entry?.tokenDigest ?? DUMMY_DIGEST,
      );
      if (!entry || !valid) {
        this.logger.warn(
          'Từ chối gọi nội bộ: thông tin xác thực service không hợp lệ.',
        );
        throw authError(
          HttpStatus.UNAUTHORIZED,
          'INVALID_SERVICE_CREDENTIALS',
          'Thông tin xác thực service không hợp lệ.',
        );
      }
      if (!options.services.includes(entry.serviceName)) {
        throw authError(
          HttpStatus.FORBIDDEN,
          'SERVICE_NOT_ALLOWED',
          'Service không được phép gọi endpoint này.',
        );
      }
      request.billingPrincipal = {
        kind: 'SERVICE',
        serviceName: entry.serviceName,
        legacy: false,
      };
      return true;
    }

    if (this.isLegacyCallAllowed(request, options)) {
      this.logger.warn(
        `Cho phép gọi nội bộ LEGACY không token tới ${request.method} ${request.path} (chỉ local).`,
      );
      request.billingPrincipal = {
        kind: 'SERVICE',
        serviceName: 'legacy-local',
        legacy: true,
      };
      return true;
    }

    throw authError(
      HttpStatus.UNAUTHORIZED,
      'MISSING_SERVICE_CREDENTIALS',
      'Endpoint nội bộ yêu cầu xác thực service.',
    );
  }

  private isLegacyCallAllowed(
    request: BillingRequest,
    options: ServiceAuthOptions,
  ): boolean {
    const app = this.configService.get('app', { infer: true });
    const security = this.configService.get('security', { infer: true });
    return (
      options.allowLegacyLocal &&
      security.allowLegacyUnauthenticatedServiceCalls &&
      !app.isProduction &&
      isLoopbackAddress(request.socket?.remoteAddress) &&
      readHeader(request.headers, 'authorization') === undefined &&
      readHeader(request.headers, 'x-user-id') === undefined
    );
  }
}
