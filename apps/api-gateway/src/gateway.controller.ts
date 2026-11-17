import {
  All,
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtService } from '@nestjs/jwt';
import { Request, Response } from 'express';
import { ResilientHttpService } from '@app/common';

interface RouteTarget {
  prefix: string;
  rewritePrefix?: string;
  serviceName: string;
  baseUrlEnv: string;
  defaultBaseUrl: string;
  requiresJwt: boolean;
  requiresAdmin?: boolean;
}

const ADMIN_PROTECTED_MUTATION_METHODS = new Set([
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);
const PUBLIC_AFFILIATE_CLICK_PATTERN =
  /^\/api\/v1\/products\/[1-9]\d*\/affiliate-click$/;
const DISALLOWED_RAW_PATH_PATTERN = /\\|%2f|%5c|%2e|%00/i;
const RAW_DOT_SEGMENT_PATTERN = /(?:^|\/)\.\.?(?:\/|$)/;
const BEARER_HEADER_PATTERN = /^Bearer\s+(\S+)$/i;

const WEAK_PRODUCTION_JWT_SECRETS = new Set([
  'secret',
  'secret_jwt_giftmatch_mvp',
  'giftmatch_dev_jwt_secret_key',
  'password',
  'admin',
  '123456',
  'changeme',
  'change_me',
]);
const MIN_PRODUCTION_JWT_SECRET_LENGTH = 32;

const SAFE_PASSTHROUGH_HEADERS = [
  'idempotency-key',
  'x-idempotency-key',
  'accept-language',
  'x-custom-lang',
  'x-request-id',
] as const;

const WEBHOOK_PASSTHROUGH_HEADERS = [
  'x-signature',
  'x-request-timestamp',
  'x-client-id',
  'x-legacy-mock-webhook',
] as const;

function parseCanonicalGatewayUrl(originalUrl: string): {
  fullPath: string;
  search: string;
} {
  const rawPath = originalUrl.split('?')[0] ?? '';
  if (
    !rawPath.startsWith('/') ||
    rawPath.includes('//') ||
    DISALLOWED_RAW_PATH_PATTERN.test(rawPath) ||
    RAW_DOT_SEGMENT_PATTERN.test(rawPath)
  ) {
    throw new BadRequestException({
      errorCode: 'INVALID_REQUEST_PATH',
      message:
        'Đường dẫn truy vấn không hợp lệ hoặc chứa ký tự điều hướng bị cấm.',
    });
  }

  let parsed: URL;
  try {
    parsed = new URL(originalUrl, 'http://gateway.internal');
  } catch {
    throw new BadRequestException({
      errorCode: 'INVALID_REQUEST_PATH',
      message: 'Đường dẫn URL gửi tới API Gateway không hợp lệ.',
    });
  }

  if (
    parsed.pathname.includes('//') ||
    DISALLOWED_RAW_PATH_PATTERN.test(parsed.pathname) ||
    RAW_DOT_SEGMENT_PATTERN.test(parsed.pathname)
  ) {
    throw new BadRequestException({
      errorCode: 'INVALID_REQUEST_PATH',
      message:
        'Đường dẫn truy vấn không hợp lệ hoặc chứa ký tự điều hướng bị cấm.',
    });
  }

  const normalizedPath =
    parsed.pathname.length > 1
      ? parsed.pathname.replace(/\/+$/, '')
      : parsed.pathname;

  return {
    fullPath: normalizedPath,
    search: parsed.search,
  };
}

function resolveGatewayJwtSecret(): string {
  const configured = process.env.AUTH_JWT_SECRET?.trim();
  if (process.env.NODE_ENV === 'production') {
    if (
      !configured ||
      configured.length < MIN_PRODUCTION_JWT_SECRET_LENGTH ||
      WEAK_PRODUCTION_JWT_SECRETS.has(configured.toLowerCase())
    ) {
      throw new InternalServerErrorException({
        errorCode: 'GATEWAY_JWT_MISCONFIGURED',
        message:
          'Cấu hình AUTH_JWT_SECRET tại API Gateway thiếu hoặc chưa đủ độ mạnh cho production.',
      });
    }
    return configured;
  }
  return configured || 'secret_jwt_giftmatch_mvp';
}

function extractVerifiedUserId(rawId: unknown): string | null {
  if (typeof rawId === 'number') {
    return Number.isInteger(rawId) && rawId > 0 ? String(rawId) : null;
  }
  if (typeof rawId === 'string') {
    const trimmed = rawId.trim();
    const lowered = trimmed.toLowerCase();
    if (
      trimmed.length > 0 &&
      lowered !== 'null' &&
      lowered !== 'undefined' &&
      lowered !== 'nan'
    ) {
      return trimmed;
    }
  }
  return null;
}

function isAdminRoleClaim(roleClaim: unknown): boolean {
  if (roleClaim === 1 || roleClaim === '1') {
    return true;
  }
  if (typeof roleClaim === 'string') {
    return roleClaim.trim().toUpperCase() === 'ADMIN';
  }
  if (Array.isArray(roleClaim)) {
    return roleClaim.some((item) => isAdminRoleClaim(item));
  }
  if (typeof roleClaim === 'object' && roleClaim !== null) {
    const claim = roleClaim as Record<string, unknown>;
    if (claim.id !== undefined) {
      return claim.id === 1 || claim.id === '1';
    }
    if (typeof claim.name === 'string') {
      return claim.name.trim().toUpperCase() === 'ADMIN';
    }
  }
  return false;
}

function isProtectedCatalogMutation(method: string, fullPath: string): boolean {
  if (!ADMIN_PROTECTED_MUTATION_METHODS.has(method)) {
    return false;
  }
  if (
    fullPath !== '/api/v1/products' &&
    !fullPath.startsWith('/api/v1/products/')
  ) {
    return false;
  }
  if (method === 'POST' && PUBLIC_AFFILIATE_CLICK_PATTERN.test(fullPath)) {
    return false;
  }
  return true;
}

function resolveClientHeader(
  headerValue: string | string[] | undefined,
): string | undefined {
  if (typeof headerValue === 'string' && headerValue.trim().length > 0) {
    return headerValue.trim();
  }
  if (Array.isArray(headerValue) && headerValue.length > 0) {
    const first = headerValue[0]?.trim();
    return first && first.length > 0 ? first : undefined;
  }
  return undefined;
}

@ApiTags('API Gateway (Routing, JWT Policy & Health)')
@Controller()
export class GatewayController {
  private readonly rateLimitBuckets = new Map<
    string,
    { count: number; windowStart: number }
  >();

  private readonly routeTable: RouteTarget[] = [
    // Admin routes (Yêu cầu JWT Admin — Đặt trước các tiền tố ngắn hơn)
    {
      prefix: '/api/v1/admin/products',
      serviceName: 'catalog-service',
      baseUrlEnv: 'CATALOG_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3002',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/tags',
      serviceName: 'catalog-service',
      baseUrlEnv: 'CATALOG_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3002',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/meanings',
      serviceName: 'catalog-service',
      baseUrlEnv: 'CATALOG_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3002',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/discovery',
      serviceName: 'catalog-service',
      baseUrlEnv: 'CATALOG_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3002',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/catalog',
      serviceName: 'catalog-service',
      baseUrlEnv: 'CATALOG_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3002',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/affiliate',
      serviceName: 'catalog-service',
      baseUrlEnv: 'CATALOG_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3002',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/users',
      rewritePrefix: '/api/v1/users',
      serviceName: 'user-service',
      baseUrlEnv: 'USER_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3001',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/matching',
      serviceName: 'matching-service',
      baseUrlEnv: 'MATCHING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3003',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/reminders',
      serviceName: 'reminder-service',
      baseUrlEnv: 'REMINDER_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3004',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/events',
      serviceName: 'reminder-service',
      baseUrlEnv: 'REMINDER_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3004',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/notifications',
      serviceName: 'reminder-service',
      baseUrlEnv: 'REMINDER_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3004',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/billing',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/payments',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/subscriptions',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/subscription-plans',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/direct-debit',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/referrals',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/wallet',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/lucky-spin',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/coin-settings',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/coin-conversion-rules',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/withdrawal-settings',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/withdrawals',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/reward-videos',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/video-reward-settings',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/voucher-redemptions',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/vouchers',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    // Public / User routes
    {
      prefix: '/api/v1/auth',
      serviceName: 'user-service',
      baseUrlEnv: 'USER_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3001',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/users',
      serviceName: 'user-service',
      baseUrlEnv: 'USER_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3001',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/files',
      serviceName: 'user-service',
      baseUrlEnv: 'USER_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3001',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/recipients',
      serviceName: 'user-service',
      baseUrlEnv: 'USER_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3001',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/wishlists',
      serviceName: 'user-service',
      baseUrlEnv: 'USER_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3001',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/products',
      serviceName: 'catalog-service',
      baseUrlEnv: 'CATALOG_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3002',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/discovery',
      serviceName: 'catalog-service',
      baseUrlEnv: 'CATALOG_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3002',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/matching',
      serviceName: 'matching-service',
      baseUrlEnv: 'MATCHING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3003',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/events',
      serviceName: 'reminder-service',
      baseUrlEnv: 'REMINDER_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3004',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/notifications',
      serviceName: 'reminder-service',
      baseUrlEnv: 'REMINDER_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3004',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/subscriptions',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/payments',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/wallet',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/referrals',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/videos',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: false,
    },
    {
      prefix: '/api/v1/vouchers',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: false,
    },
  ];

  constructor(
    private readonly resilientHttp: ResilientHttpService,
    private readonly jwtService: JwtService,
  ) {}

  @Get('health')
  @ApiOperation({
    summary:
      'Kiểm tra trạng thái API Gateway và tổng hợp sức khỏe của 5 Microservices phía sau',
  })
  async health() {
    const services = [
      {
        name: 'user-service',
        url: process.env.USER_SERVICE_URL ?? 'http://localhost:3001',
      },
      {
        name: 'catalog-service',
        url: process.env.CATALOG_SERVICE_URL ?? 'http://localhost:3002',
      },
      {
        name: 'matching-service',
        url: process.env.MATCHING_SERVICE_URL ?? 'http://localhost:3003',
      },
      {
        name: 'reminder-service',
        url: process.env.REMINDER_SERVICE_URL ?? 'http://localhost:3004',
      },
      {
        name: 'billing-service',
        url: process.env.BILLING_SERVICE_URL ?? 'http://localhost:3005',
      },
    ];

    const downstream = await Promise.all(
      services.map(async (svc) => {
        try {
          const res = await this.resilientHttp.request({
            serviceName: svc.name,
            url: `${svc.url}/health`,
            method: 'GET',
            timeoutMs: 1000,
            maxRetries: 0,
          });
          return { service: svc.name, status: 'UP', details: res.data };
        } catch {
          return {
            service: svc.name,
            status: 'DOWN',
            circuit: this.resilientHttp.getCircuitStatus(svc.name),
          };
        }
      }),
    );

    return {
      status: 'ok',
      service: 'api-gateway',
      role: 'Single Entry Point (Routing + JWT Auth Policy + Rate Limit Policy)',
      circuitBreakers: this.resilientHttp.getAllCircuitStatuses(),
      downstreamServices: downstream,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('v1/gateway/routes')
  @ApiOperation({
    summary:
      'Xem bảng định tuyến (Routing Table) từ API Gateway tới 5 Services',
  })
  listRoutes() {
    return this.routeTable.map((r) => ({
      prefix: r.prefix,
      ...(r.rewritePrefix ? { rewritePrefix: r.rewritePrefix } : {}),
      serviceName: r.serviceName,
      targetBaseUrl: process.env[r.baseUrlEnv] ?? r.defaultBaseUrl,
      requiresJwt: r.requiresJwt,
      requiresAdmin: Boolean(r.requiresAdmin),
    }));
  }

  @All('v1/*path')
  @ApiOperation({
    summary:
      'Reverse Proxy chuyển tiếp mọi request /api/v1/* tới đúng Microservice đích',
  })
  async proxyRequest(@Req() req: Request, @Res() res: Response) {
    // 1. Chính sách Rate Limit & chuẩn hóa đường dẫn chống Path Traversal (%2e%2e / ..)
    this.enforceRateLimitPolicy(req.ip ?? 'unknown');

    const { fullPath, search } = parseCanonicalGatewayUrl(req.originalUrl);

    if (
      fullPath === '/api/v1/internal' ||
      fullPath.startsWith('/api/v1/internal/')
    ) {
      res.status(HttpStatus.NOT_FOUND).json({
        errorCode: 'GATEWAY_ROUTE_NOT_FOUND',
        message: `API Gateway không tìm thấy service đích cho đường dẫn '${fullPath}'`,
      });
      return;
    }

    const isAdminNamespace =
      fullPath === '/api/v1/admin' || fullPath.startsWith('/api/v1/admin/');
    const matched = this.routeTable.find(
      (r) => fullPath === r.prefix || fullPath.startsWith(`${r.prefix}/`),
    );

    if (!matched && !isAdminNamespace) {
      res.status(HttpStatus.NOT_FOUND).json({
        errorCode: 'GATEWAY_ROUTE_NOT_FOUND',
        message: `API Gateway không tìm thấy service đích cho đường dẫn '${fullPath}'`,
      });
      return;
    }

    const method = req.method.toUpperCase() as
      | 'GET'
      | 'POST'
      | 'PUT'
      | 'PATCH'
      | 'DELETE'
      | 'HEAD'
      | 'OPTIONS';
    const requiresAdmin =
      isAdminNamespace ||
      Boolean(matched?.requiresAdmin) ||
      isProtectedCatalogMutation(method, fullPath);
    const enforceJwt =
      Boolean(matched?.requiresJwt) ||
      requiresAdmin ||
      process.env.GATEWAY_ENFORCE_JWT === 'true';

    // 2. Chính sách xác thực JWT, phân quyền Admin & chuyển tiếp header an toàn
    const forwardHeaders: Record<string, string> = {};
    const userAgent = resolveClientHeader(req.headers['user-agent']);
    if (userAgent) {
      forwardHeaders['user-agent'] = userAgent;
    }
    const forwardedFor =
      resolveClientHeader(req.headers['x-forwarded-for']) ?? req.ip;
    if (forwardedFor) {
      forwardHeaders['x-forwarded-for'] = forwardedFor;
    }
    for (const headerName of SAFE_PASSTHROUGH_HEADERS) {
      const value = resolveClientHeader(req.headers[headerName]);
      if (value) {
        forwardHeaders[headerName] = value;
      }
    }

    const isPaymentRoute =
      fullPath === '/api/v1/payments' ||
      fullPath.startsWith('/api/v1/payments/');
    const isPaymentWebhookRoute =
      fullPath === '/api/v1/payments/webhook' ||
      fullPath.startsWith('/api/v1/payments/webhook/') ||
      fullPath === '/api/v1/payments/tingee/gateway-webhook' ||
      fullPath.startsWith('/api/v1/payments/tingee/gateway-webhook/');
    if (isPaymentRoute) {
      for (const headerName of WEBHOOK_PASSTHROUGH_HEADERS) {
        const value = resolveClientHeader(req.headers[headerName]);
        if (value) {
          forwardHeaders[headerName] = value;
        }
      }
    }

    const isAuthRefreshRoute =
      fullPath === '/api/v1/auth/refresh' && !enforceJwt;
    const authHeader = resolveClientHeader(req.headers.authorization);
    let verifiedPayload: Record<string, unknown> | null = null;

    if (isAuthRefreshRoute || isPaymentWebhookRoute) {
      if (authHeader) {
        forwardHeaders['authorization'] = authHeader;
      }
    } else if (authHeader) {
      const bearerMatch = BEARER_HEADER_PATTERN.exec(authHeader);
      if (!bearerMatch) {
        if (enforceJwt) {
          throw new UnauthorizedException({
            errorCode: 'GATEWAY_INVALID_JWT',
            message:
              'JWT Token không hợp lệ hoặc đã hết hạn (chặn tại API Gateway).',
          });
        }
      } else {
        const token = bearerMatch[1];
        const secret = resolveGatewayJwtSecret();
        try {
          const payload = this.jwtService.verify<Record<string, unknown>>(
            token,
            {
              secret,
              algorithms: ['HS256'],
            },
          );
          const verifiedUserId = extractVerifiedUserId(payload?.id);
          if (!verifiedUserId) {
            throw new Error('JWT missing valid subject id');
          }
          verifiedPayload = payload;
          forwardHeaders['authorization'] = authHeader;
          forwardHeaders['x-user-id'] = verifiedUserId;
          if (payload?.role !== undefined && payload?.role !== null) {
            forwardHeaders['x-user-role'] = JSON.stringify(payload.role);
          }
        } catch {
          if (enforceJwt) {
            throw new UnauthorizedException({
              errorCode: 'GATEWAY_INVALID_JWT',
              message:
                'JWT Token không hợp lệ hoặc đã hết hạn (chặn tại API Gateway).',
            });
          }
        }
      }
    } else if (enforceJwt) {
      resolveGatewayJwtSecret();
      throw new UnauthorizedException({
        errorCode: 'GATEWAY_MISSING_JWT',
        message: 'Endpoint này yêu cầu Bearer JWT Token tại API Gateway.',
      });
    }

    if (requiresAdmin && !isAdminRoleClaim(verifiedPayload?.role)) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_ADMIN_ONLY',
        message: 'Chức năng này chỉ dành cho Quản trị viên (ADMIN).',
      });
    }

    if (!matched) {
      res.status(HttpStatus.NOT_FOUND).json({
        errorCode: 'GATEWAY_ROUTE_NOT_FOUND',
        message: `API Gateway không tìm thấy service đích cho đường dẫn '${fullPath}'`,
      });
      return;
    }

    // 3. Định tuyến sang Microservice đích thông qua ResilientHttpService
    const targetBaseUrl =
      process.env[matched.baseUrlEnv] ?? matched.defaultBaseUrl;
    const downstreamPath = matched.rewritePrefix
      ? `${matched.rewritePrefix}${fullPath.slice(matched.prefix.length)}`
      : fullPath;
    const targetUrl = `${targetBaseUrl}${downstreamPath}${search}`;

    try {
      const hasBody = ['POST', 'PUT', 'PATCH'].includes(method);
      const rawWebhookBuffer = isPaymentWebhookRoute
        ? (req as Request & { rawBody?: Buffer }).rawBody
        : undefined;

      const result = await this.resilientHttp.request({
        serviceName: matched.serviceName,
        url: targetUrl,
        method,
        body: hasBody && !rawWebhookBuffer ? req.body : undefined,
        rawBody:
          hasBody && rawWebhookBuffer && rawWebhookBuffer.length > 0
            ? rawWebhookBuffer
            : undefined,
        headers: forwardHeaders,
        timeoutMs: Number(process.env.HTTP_TIMEOUT_MS ?? 3000),
        maxRetries: method === 'GET' ? 2 : 0,
      });

      res.setHeader('x-routed-service', matched.serviceName);
      res.setHeader('x-gateway-attempts', String(result.telemetry.attempts));
      res.setHeader(
        'x-gateway-duration-ms',
        String(result.telemetry.durationMs),
      );
      const downstreamStatus = result.status ?? HttpStatus.OK;
      if (
        method === 'HEAD' ||
        downstreamStatus === HttpStatus.NO_CONTENT ||
        downstreamStatus === HttpStatus.RESET_CONTENT
      ) {
        res.status(downstreamStatus).end();
        return;
      }
      res.status(downstreamStatus).json(result.data);
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        res.status(error.getStatus()).json(error.getResponse());
        return;
      }
      res.status(HttpStatus.BAD_GATEWAY).json({
        errorCode: 'GATEWAY_FORWARD_ERROR',
        message: 'Lỗi chuyển tiếp yêu cầu từ API Gateway',
      });
    }
  }

  private enforceRateLimitPolicy(clientIp: string): void {
    const maxPerMinute = Number(process.env.GATEWAY_RATE_LIMIT_PER_MIN ?? 120);
    const now = Date.now();
    if (this.rateLimitBuckets.size >= 1_000) {
      for (const [ipKey, entry] of this.rateLimitBuckets.entries()) {
        if (now - entry.windowStart > 60_000) {
          this.rateLimitBuckets.delete(ipKey);
        }
      }
    }
    const record = this.rateLimitBuckets.get(clientIp);

    if (!record || now - record.windowStart > 60_000) {
      this.rateLimitBuckets.set(clientIp, { count: 1, windowStart: now });
      return;
    }

    record.count += 1;
    if (record.count > maxPerMinute) {
      throw new HttpException(
        {
          errorCode: 'GATEWAY_RATE_LIMIT_EXCEEDED',
          message: `Vượt quá giới hạn ${maxPerMinute} requests/phút tại API Gateway.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
