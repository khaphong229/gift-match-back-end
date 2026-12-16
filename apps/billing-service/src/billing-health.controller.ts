import {
  Controller,
  Get,
  HttpStatus,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  CircuitBreakerStatus,
  RabbitMqClientService,
  RabbitMqHealthStatus,
  ResilientHttpService,
} from '@app/common';
import { BillingConfig } from './config/billing-config.type';

export type DatabaseHealthErrorCode =
  | 'DATABASE_NOT_INITIALIZED'
  | 'DATABASE_TIMEOUT'
  | 'DATABASE_QUERY_FAILED'
  | 'DATABASE_NAME_MISMATCH';

export class DatabaseHealthDto {
  @ApiProperty({ enum: ['up', 'down'], example: 'up' })
  status: 'up' | 'down';

  @ApiProperty({ example: 'billing_db' })
  name: string;

  @ApiProperty({ example: 3 })
  latencyMs: number;

  @ApiPropertyOptional({
    enum: [
      'DATABASE_NOT_INITIALIZED',
      'DATABASE_TIMEOUT',
      'DATABASE_QUERY_FAILED',
      'DATABASE_NAME_MISMATCH',
    ],
  })
  errorCode?: DatabaseHealthErrorCode;
}

export class CircuitBreakerHealthDto {
  @ApiProperty({ example: 'user-service' })
  serviceName: string;

  @ApiProperty({ enum: ['CLOSED', 'OPEN', 'HALF_OPEN'], example: 'CLOSED' })
  state: 'CLOSED' | 'OPEN' | 'HALF_OPEN';

  @ApiProperty({ example: 0 })
  failureCount: number;

  @ApiPropertyOptional({ example: '2026-11-08T02:00:00.000Z' })
  openedAt?: string;

  @ApiPropertyOptional({ example: '2026-11-08T02:00:10.000Z' })
  nextAttemptAt?: string;
}

export class BillingHealthResponseDto {
  @ApiProperty({
    enum: ['ok', 'degraded', 'error'],
    example: 'ok',
    description:
      'ok: DB hoạt động; degraded: DB hoạt động nhưng có Circuit Breaker OPEN; error: DB không phản hồi (HTTP 503)',
  })
  status: 'ok' | 'degraded' | 'error';

  @ApiProperty({ example: 'billing-service (SVC-5)' })
  service: string;

  @ApiProperty({ example: 'Phúc' })
  owner: string;

  @ApiProperty({
    example: 'billing_db',
    description: 'Tên DB (không chứa host/credential)',
  })
  database: string;

  @ApiProperty({ type: DatabaseHealthDto })
  checks: { database: DatabaseHealthDto };

  @ApiProperty({ type: [CircuitBreakerHealthDto] })
  circuitBreakers: CircuitBreakerStatus[];

  @ApiPropertyOptional({
    description: 'Trạng thái kết nối RabbitMQ Topic Exchange + DLX',
  })
  rabbitMq?: RabbitMqHealthStatus;

  @ApiProperty({
    example: '2026-11-08T02:00:00.000Z',
    description: 'UTC ISO-8601',
  })
  timestamp: string;
}

class HealthProbeTimeoutError extends Error {
  constructor() {
    super('HEALTH_PROBE_TIMEOUT');
    this.name = 'HealthProbeTimeoutError';
  }
}

function extractCurrentDatabase(rows: unknown): string | null {
  if (!Array.isArray(rows) || rows.length === 0) {
    return null;
  }
  const first: unknown = rows[0];
  if (typeof first === 'object' && first !== null && 'name' in first) {
    const value: unknown = (first as { name: unknown }).name;
    return typeof value === 'string' ? value : null;
  }
  return null;
}

@ApiTags('Health')
@Controller()
export class BillingHealthController {
  private readonly logger = new Logger(BillingHealthController.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly resilientHttp: ResilientHttpService,
    private readonly configService: ConfigService<BillingConfig, true>,
    @Optional() private readonly rabbitMq?: RabbitMqClientService,
  ) {}

  @Get('health')
  @ApiOperation({
    summary:
      'Kiểm tra sức khỏe SVC-5: truy vấn thực tế billing_db và trạng thái Circuit Breaker (không lộ thông tin bí mật)',
  })
  @ApiResponse({ status: HttpStatus.OK, type: BillingHealthResponseDto })
  @ApiResponse({
    status: HttpStatus.SERVICE_UNAVAILABLE,
    description:
      'billing_db không phản hồi (errorCode BILLING_DATABASE_UNAVAILABLE)',
  })
  async health(): Promise<BillingHealthResponseDto> {
    const database = await this.checkDatabase();
    const circuitBreakers = this.resilientHttp.getAllCircuitStatuses();
    const hasOpenCircuit = circuitBreakers.some((c) => c.state === 'OPEN');

    const status: BillingHealthResponseDto['status'] =
      database.status === 'down' ? 'error' : hasOpenCircuit ? 'degraded' : 'ok';

    const body: BillingHealthResponseDto = {
      status,
      service: 'billing-service (SVC-5)',
      owner: 'Phúc',
      database: database.name,
      checks: { database },
      circuitBreakers,
      ...(this.rabbitMq ? { rabbitMq: this.rabbitMq.getStatus() } : {}),
      timestamp: new Date().toISOString(),
    };

    if (status === 'error') {
      throw new ServiceUnavailableException({
        errorCode: 'BILLING_DATABASE_UNAVAILABLE',
        message: 'billing_db hiện không phản hồi.',
        ...body,
      });
    }
    return body;
  }

  private async checkDatabase(): Promise<DatabaseHealthDto> {
    const expectedName = this.configService.get('database', {
      infer: true,
    }).name;
    const timeoutMs = this.configService.get('app', {
      infer: true,
    }).healthDbTimeoutMs;

    if (!this.dataSource.isInitialized) {
      return {
        status: 'down',
        name: expectedName,
        latencyMs: 0,
        errorCode: 'DATABASE_NOT_INITIALIZED',
      };
    }

    const startedAt = Date.now();
    let timer: NodeJS.Timeout | undefined;
    try {
      const probe: Promise<unknown> = this.dataSource.query(
        'SELECT current_database() AS name',
      );
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new HealthProbeTimeoutError()),
          timeoutMs,
        );
      });
      const rows = await Promise.race([probe, timeout]);
      const latencyMs = Date.now() - startedAt;
      const actualName = extractCurrentDatabase(rows);

      if (actualName !== expectedName) {
        this.logger.error(
          'Kết nối DB không trỏ tới database cấu hình cho Billing (DATABASE_NAME_MISMATCH).',
        );
        return {
          status: 'down',
          name: expectedName,
          latencyMs,
          errorCode: 'DATABASE_NAME_MISMATCH',
        };
      }
      return { status: 'up', name: expectedName, latencyMs };
    } catch (error: unknown) {
      const isTimeout = error instanceof HealthProbeTimeoutError;
      this.logger.warn(
        `Health check billing_db thất bại: ${error instanceof Error ? error.name : 'UnknownError'}`,
      );
      return {
        status: 'down',
        name: expectedName,
        latencyMs: Date.now() - startedAt,
        errorCode: isTimeout ? 'DATABASE_TIMEOUT' : 'DATABASE_QUERY_FAILED',
      };
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }
}
