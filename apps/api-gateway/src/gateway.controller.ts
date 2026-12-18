import { randomUUID } from 'node:crypto';
import {
  All,
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  HttpStatus,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtService } from '@nestjs/jwt';
import { Request, Response } from 'express';
import {
  BEARER_HEADER_PATTERN,
  extractVerifiedSubjectId,
  isAdminRoleClaim,
  ResilientHttpService,
  resolveAuthJwtSecret,
} from '@app/common';

type GatewayRequest = Request & { rawBody?: Buffer | string };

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

const SAFE_PASSTHROUGH_HEADERS = [
  'content-type',
  'range',
  'if-none-match',
  'if-modified-since',
  'idempotency-key',
  'x-idempotency-key',
  'accept-language',
  'x-custom-lang',
  'x-request-id',
] as const;

const WEBHOOK_PASSTHROUGH_HEADERS = [
  'webhook-type',
  'x-signature',
  'x-request-timestamp',
  'x-client-id',
] as const;

const BINARY_RESPONSE_PASSTHROUGH_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'cache-control',
  'etag',
  'last-modified',
] as const;

const MAX_GATEWAY_MULTIPART_BYTES = 110 * 1024 * 1024;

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

function isPublicGatewayRoute(method: string, fullPath: string): boolean {
  if (fullPath === '/api/v1/auth' || fullPath.startsWith('/api/v1/auth/')) {
    return fullPath !== '/api/v1/auth/me' && fullPath !== '/api/v1/auth/logout';
  }

  if (
    fullPath === '/api/v1/payments/webhook' ||
    fullPath.startsWith('/api/v1/payments/webhook/') ||
    fullPath.startsWith('/api/v1/payments/payos/') ||
    fullPath.startsWith('/api/v1/payments/tingee/') ||
    fullPath.startsWith('/api/v1/wallet/tingee/')
  ) {
    return true;
  }

  if (method === 'POST' && PUBLIC_AFFILIATE_CLICK_PATTERN.test(fullPath)) {
    return true;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    return false;
  }

  return (
    fullPath.startsWith('/api/v1/files/') ||
    fullPath === '/api/v1/products' ||
    fullPath.startsWith('/api/v1/products/') ||
    fullPath === '/api/v1/discovery' ||
    fullPath.startsWith('/api/v1/discovery/') ||
    fullPath.startsWith('/api/v1/wishlists/public/') ||
    fullPath === '/api/v1/subscriptions/plans' ||
    fullPath === '/api/v1/videos/feed' ||
    fullPath.startsWith('/api/v1/videos/media/') ||
    fullPath === '/api/v1/vouchers' ||
    /^\/api\/v1\/vouchers\/(?!me$)[^/]+$/.test(fullPath) ||
    fullPath === '/api/v1/wallet/lucky-spin/config' ||
    fullPath === '/api/v1/wallet/lucky-spin/rewards' ||
    fullPath === '/api/v1/wallet/bank-accounts/supported-banks' ||
    fullPath === '/api/v1/notifications/holidays' ||
    fullPath === '/api/v1/notifications/push/public-key'
  );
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
    // Tiền tố quản trị cụ thể đặt trước fallback /api/v1/admin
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
      rewritePrefix: '/api/v1/matching/admin',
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
      prefix: '/api/v1/admin/notification-logs',
      serviceName: 'reminder-service',
      baseUrlEnv: 'REMINDER_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3004',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin/broadcasts',
      serviceName: 'reminder-service',
      baseUrlEnv: 'REMINDER_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3004',
      requiresJwt: true,
      requiresAdmin: true,
    },
    {
      prefix: '/api/v1/admin',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
      requiresAdmin: true,
    },
    // Route người dùng & công khai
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
      prefix: '/api/v1/matching/admin',
      serviceName: 'matching-service',
      baseUrlEnv: 'MATCHING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3003',
      requiresJwt: true,
      requiresAdmin: true,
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
      prefix: '/api/v1/videos',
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
  async proxyRequest(@Req() req: GatewayRequest, @Res() res: Response) {
    const requestId =
      resolveClientHeader(req.headers['x-request-id']) ?? randomUUID();
    if (typeof res.setHeader === 'function') {
      res.setHeader('x-request-id', requestId);
    }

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
      (process.env.GATEWAY_ENFORCE_JWT === 'true' &&
        !isPublicGatewayRoute(method, fullPath));

    // Luôn dựng mới forwardHeaders từ whitelist, loại bỏ mọi header danh tính giả mạo từ client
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
    forwardHeaders['x-request-id'] = requestId;

    const isWebhookRoute =
      fullPath === '/api/v1/payments/webhook' ||
      fullPath.startsWith('/api/v1/payments/webhook/') ||
      fullPath.startsWith('/api/v1/payments/payos/') ||
      fullPath.startsWith('/api/v1/payments/tingee/') ||
      fullPath.startsWith('/api/v1/wallet/tingee/');
    const allowWebhookHeaders =
      isWebhookRoute ||
      fullPath === '/api/v1/payments' ||
      fullPath.startsWith('/api/v1/payments/');

    if (allowWebhookHeaders) {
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

    if (isAuthRefreshRoute || isWebhookRoute) {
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
        const secret = resolveAuthJwtSecret();
        try {
          const payload = this.jwtService.verify<Record<string, unknown>>(
            token,
            {
              secret,
              algorithms: ['HS256'],
            },
          );
          const verifiedUserId = extractVerifiedSubjectId(payload?.id);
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
          // Không âm thầm xóa Authorization trên route requiresJwt=false (như /wallet, /referrals):
          // chuyển tiếp nguyên Bearer (không kèm x-user-id/x-user-role) để service đích tự xác minh và trả đúng mã lỗi (JWT_EXPIRED/INVALID_JWT).
          forwardHeaders['authorization'] = `Bearer ${token}`;
        }
      }
    } else if (enforceJwt) {
      resolveAuthJwtSecret();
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

    const targetBaseUrl =
      process.env[matched.baseUrlEnv] ?? matched.defaultBaseUrl;
    const downstreamPath = matched.rewritePrefix
      ? `${matched.rewritePrefix}${fullPath.slice(matched.prefix.length)}`
      : fullPath;
    const targetUrl = `${targetBaseUrl}${downstreamPath}${search}`;

    try {
      const contentTypeHeader = (
        forwardHeaders['content-type'] ?? ''
      ).toLowerCase();
      const isMultipart = contentTypeHeader.startsWith('multipart/form-data');
      const isBinaryMediaStream =
        method === 'GET' &&
        (fullPath.startsWith('/api/v1/videos/media/') ||
          fullPath.startsWith('/api/v1/admin/withdrawals/bills/') ||
          (fullPath.startsWith('/api/v1/files/') &&
            fullPath !== '/api/v1/files/upload'));

      if (isBinaryMediaStream) {
        const binaryResult = await this.resilientHttp.requestBinary({
          serviceName: matched.serviceName,
          url: targetUrl,
          method: 'GET',
          headers: forwardHeaders,
          timeoutMs: Number(process.env.HTTP_MEDIA_TIMEOUT_MS ?? 30000),
          maxRetries: 1,
        });

        for (const h of BINARY_RESPONSE_PASSTHROUGH_HEADERS) {
          const val = binaryResult.headers[h];
          if (val !== undefined) {
            res.setHeader(h, val);
          }
        }
        res.setHeader('x-routed-service', matched.serviceName);
        res.setHeader(
          'x-gateway-attempts',
          String(binaryResult.telemetry.attempts),
        );
        res.setHeader(
          'x-gateway-duration-ms',
          String(binaryResult.telemetry.durationMs),
        );
        res.status(binaryResult.status).send(binaryResult.body);
        return;
      }

      const hasBody = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
      let rawBody: Buffer | string | undefined;
      if (hasBody && isMultipart) {
        rawBody = await this.readMultipartRawBody(
          req,
          MAX_GATEWAY_MULTIPART_BYTES,
        );
      } else if (
        hasBody &&
        isWebhookRoute &&
        (Buffer.isBuffer(req.rawBody) || typeof req.rawBody === 'string') &&
        req.rawBody.length > 0
      ) {
        rawBody = req.rawBody;
      }

      const defaultTimeoutMs = Number(process.env.HTTP_TIMEOUT_MS ?? 3000);
      const authTimeoutMs = Math.max(
        Number(process.env.HTTP_AUTH_TIMEOUT_MS ?? 15000),
        defaultTimeoutMs,
      );
      const reminderTimeoutMs = Math.max(
        Number(process.env.HTTP_REMINDER_TIMEOUT_MS ?? 15000),
        defaultTimeoutMs,
      );
      const matchingTimeoutMs = Math.max(
        Number(process.env.HTTP_MATCHING_TIMEOUT_MS ?? 18000),
        defaultTimeoutMs,
      );
      const uploadTimeoutMs = Math.max(
        Number(process.env.HTTP_UPLOAD_TIMEOUT_MS ?? 120000),
        60000,
      );
      const externalProviderTimeoutMs = Math.max(
        Number(process.env.HTTP_EXTERNAL_PROVIDER_TIMEOUT_MS ?? 15000),
        defaultTimeoutMs,
      );
      const isExternalProviderRoute =
        /^\/api\/v\d+\/auth\/google(?:\/.*)?$/i.test(fullPath) ||
        /^\/api\/v\d+\/admin\/affiliate\/sync$/i.test(fullPath) ||
        /^\/api\/v\d+\/wallet\/bank-accounts\/(?:lookup|supported-banks|[^/]+\/verify)$/i.test(
          fullPath,
        ) ||
        /^\/api\/v\d+\/subscriptions\/checkout(?:\/[^/]+)?$/i.test(fullPath) ||
        /^\/api\/v\d+\/admin\/withdrawals\/[^/]+\/(?:approve|start-payout)$/i.test(
          fullPath,
        );
      const isUserServiceAuthRoute =
        matched.serviceName === 'user-service' &&
        /^\/api\/v\d+\/auth(?:\/|$)/i.test(fullPath);
      const isReminderServiceRoute = matched.serviceName === 'reminder-service';
      const isMatchingServiceRoute =
        matched.serviceName === 'matching-service' ||
        /^\/api\/v\d+\/matching(?:\/|$)/i.test(fullPath);

      const result = await this.resilientHttp.request({
        serviceName: matched.serviceName,
        url: targetUrl,
        method,
        body:
          hasBody && !isMultipart && rawBody === undefined
            ? req.body
            : undefined,
        rawBody,
        headers: forwardHeaders,
        timeoutMs: isMultipart
          ? uploadTimeoutMs
          : isExternalProviderRoute
            ? externalProviderTimeoutMs
            : isUserServiceAuthRoute
              ? authTimeoutMs
              : isReminderServiceRoute
                ? reminderTimeoutMs
                : isMatchingServiceRoute
                  ? matchingTimeoutMs
                  : targetUrl.includes('/ai/')
                    ? 10000
                    : defaultTimeoutMs,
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

  private async readMultipartRawBody(
    req: GatewayRequest,
    maxBytes: number,
  ): Promise<Buffer> {
    if (Buffer.isBuffer(req.rawBody)) {
      if (req.rawBody.length > maxBytes) {
        throw new HttpException(
          {
            errorCode: 'GATEWAY_PAYLOAD_TOO_LARGE',
            message: `Dung lượng tệp tải lên vượt quá giới hạn cho phép (${maxBytes} bytes).`,
          },
          HttpStatus.PAYLOAD_TOO_LARGE,
        );
      }
      return req.rawBody;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;

    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(String(chunk), 'utf8');
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        throw new HttpException(
          {
            errorCode: 'GATEWAY_PAYLOAD_TOO_LARGE',
            message: `Dung lượng tệp tải lên vượt quá giới hạn cho phép (${maxBytes} bytes).`,
          },
          HttpStatus.PAYLOAD_TOO_LARGE,
        );
      }
      chunks.push(buf);
    }

    return Buffer.concat(chunks);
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
