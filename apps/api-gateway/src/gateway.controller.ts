import {
  All,
  Controller,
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
import { ResilientHttpService } from '@app/common';

interface RouteTarget {
  prefix: string;
  serviceName: string;
  baseUrlEnv: string;
  defaultBaseUrl: string;
  requiresJwt: boolean;
}

type GatewayRequest = Request & { rawBody?: Buffer | string };

/**
 * Danh sách trắng header kỹ thuật được phép chuyển tiếp qua API Gateway
 * (tuyệt đối KHÔNG chuyển tiếp `x-user-id`, `x-user-role`, `x-internal-service-*`, `x-legacy-mock-webhook` từ bên ngoài).
 */
const SAFE_PASSTHROUGH_HEADERS = [
  'content-type',
  'range',
  'if-none-match',
  'if-modified-since',
  'webhook-type',
  'x-signature',
  'x-request-timestamp',
  'x-client-id',
  'x-request-id',
  'idempotency-key',
  'x-idempotency-key',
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

@ApiTags('API Gateway (Routing, JWT Policy & Health)')
@Controller()
export class GatewayController {
  private readonly rateLimitBuckets = new Map<
    string,
    { count: number; windowStart: number }
  >();

  private readonly routeTable: RouteTarget[] = [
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
    {
      prefix: '/api/v1/admin',
      serviceName: 'billing-service',
      baseUrlEnv: 'BILLING_SERVICE_URL',
      defaultBaseUrl: 'http://localhost:3005',
      requiresJwt: true,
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
      serviceName: r.serviceName,
      targetBaseUrl: process.env[r.baseUrlEnv] ?? r.defaultBaseUrl,
      requiresJwt: r.requiresJwt,
    }));
  }

  @All('v1/*path')
  @ApiOperation({
    summary:
      'Reverse Proxy chuyển tiếp mọi request /api/v1/* tới đúng Microservice đích',
  })
  async proxyRequest(@Req() req: GatewayRequest, @Res() res: Response) {
    // 1. Chính sách Rate Limit tại Gateway
    this.enforceRateLimitPolicy(req.ip ?? 'unknown');

    const fullPath = req.originalUrl.split('?')[0];
    const matched = this.routeTable.find((r) => fullPath.startsWith(r.prefix));

    if (!matched) {
      res.status(HttpStatus.NOT_FOUND).json({
        errorCode: 'GATEWAY_ROUTE_NOT_FOUND',
        message: `API Gateway không tìm thấy service đích cho đường dẫn '${fullPath}'`,
      });
      return;
    }

    // 2. Chính sách xác thực JWT tại API Gateway (+0.25đ điểm cộng) & bảo toàn header chữ ký Webhook
    const forwardHeaders: Record<string, string> = {};
    for (const headerName of SAFE_PASSTHROUGH_HEADERS) {
      const headerVal = req.headers[headerName];
      if (typeof headerVal === 'string' && headerVal.trim() !== '') {
        forwardHeaders[headerName] = headerVal;
      } else if (Array.isArray(headerVal) && headerVal.length > 0) {
        forwardHeaders[headerName] = headerVal[0];
      }
    }

    const authHeader = req.headers.authorization;
    const enforceJwt =
      matched.requiresJwt || process.env.GATEWAY_ENFORCE_JWT === 'true';
    const isWebhookPath =
      fullPath === '/api/v1/payments/webhook' ||
      fullPath.startsWith('/api/v1/payments/payos/');
    const bearerMatch =
      typeof authHeader === 'string'
        ? /^Bearer\s+(.+)$/i.exec(authHeader.trim())
        : null;

    if (bearerMatch) {
      const token = bearerMatch[1].trim();
      const normalizedAuthHeader = `Bearer ${token}`;
      try {
        const secret =
          process.env.AUTH_JWT_SECRET?.trim() || 'secret_jwt_giftmatch_mvp';
        const payload = this.jwtService.verify<Record<string, unknown>>(token, {
          secret,
        });
        forwardHeaders['authorization'] = normalizedAuthHeader;
        if (payload?.id !== undefined) {
          forwardHeaders['x-user-id'] = String(payload.id);
        }
        if (payload?.role !== undefined) {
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
        // Không âm thầm xóa Authorization trên route requiresJwt=false (như /wallet, /referrals, /auth/refresh):
        // chuyển tiếp nguyên Bearer (không kèm x-user-id/x-user-role) để service đích tự xác minh và trả đúng mã lỗi (JWT_EXPIRED/INVALID_JWT).
        forwardHeaders['authorization'] = normalizedAuthHeader;
      }
    } else if (enforceJwt) {
      throw new UnauthorizedException({
        errorCode: 'GATEWAY_MISSING_JWT',
        message: 'Endpoint này yêu cầu Bearer JWT Token tại API Gateway.',
      });
    } else if (
      isWebhookPath &&
      typeof authHeader === 'string' &&
      authHeader.trim() !== ''
    ) {
      forwardHeaders['authorization'] = authHeader;
    }

    // 3. Định tuyến sang Microservice đích thông qua ResilientHttpService
    const targetBaseUrl =
      process.env[matched.baseUrlEnv] ?? matched.defaultBaseUrl;
    const targetUrl = `${targetBaseUrl}${req.originalUrl}`;

    try {
      const method = req.method.toUpperCase() as
        | 'GET'
        | 'POST'
        | 'PUT'
        | 'PATCH'
        | 'DELETE';
      const contentTypeHeader = (
        forwardHeaders['content-type'] ?? ''
      ).toLowerCase();
      const isMultipart = contentTypeHeader.startsWith('multipart/form-data');
      const isBinaryMediaStream =
        method === 'GET' &&
        (fullPath.startsWith('/api/v1/videos/media/') ||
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
        (Buffer.isBuffer(req.rawBody) || typeof req.rawBody === 'string')
      ) {
        rawBody = req.rawBody;
      }

      const defaultTimeoutMs = Number(process.env.HTTP_TIMEOUT_MS ?? 3000);
      const uploadTimeoutMs = Math.max(
        Number(process.env.HTTP_UPLOAD_TIMEOUT_MS ?? 120000),
        60000,
      );
      const externalProviderTimeoutMs = Math.max(
        Number(process.env.HTTP_EXTERNAL_PROVIDER_TIMEOUT_MS ?? 15000),
        defaultTimeoutMs,
      );
      const isExternalProviderRoute =
        /^\/api\/v\d+\/wallet\/bank-accounts\/(?:lookup|supported-banks|[^/]+\/verify)$/i.test(
          fullPath,
        ) ||
        /^\/api\/v\d+\/subscriptions\/checkout(?:\/[^/]+)?$/i.test(fullPath) ||
        /^\/api\/v\d+\/admin\/withdrawals\/[^/]+\/(?:approve|start-payout)$/i.test(
          fullPath,
        );

      const result = await this.resilientHttp.request({
        serviceName: matched.serviceName,
        url: targetUrl,
        method,
        body: hasBody && !isMultipart ? req.body : undefined,
        rawBody,
        headers: forwardHeaders,
        timeoutMs: isMultipart
          ? uploadTimeoutMs
          : isExternalProviderRoute
            ? externalProviderTimeoutMs
            : targetUrl.includes('/ai/')
              ? 10000
              : defaultTimeoutMs,
        maxRetries:
          isMultipart || isExternalProviderRoute ? 0 : method === 'GET' ? 2 : 1,
      });

      res.setHeader('x-routed-service', matched.serviceName);
      res.setHeader('x-gateway-attempts', String(result.telemetry.attempts));
      res.setHeader(
        'x-gateway-duration-ms',
        String(result.telemetry.durationMs),
      );
      res.status(HttpStatus.OK).json(result.data);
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
