import { setTimeout as delay } from 'node:timers/promises';
import {
  GatewayTimeoutException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerStatus {
  serviceName: string;
  state: CircuitState;
  failureCount: number;
  openedAt?: string;
  nextAttemptAt?: string;
}

export interface ResilientRequestOptions {
  serviceName: string;
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';
  body?: unknown;
  /** Body thô chuyển tiếp nguyên vẹn byte/UTF-8 (dùng cho proxy webhook ký số qua Gateway). */
  rawBody?: string | Buffer | Uint8Array;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
}

export interface ResilientCallResult<T> {
  status?: number;
  data: T;
  telemetry: {
    serviceName: string;
    attempts: number;
    durationMs: number;
    circuitState: CircuitState;
  };
}

interface CircuitRecord {
  state: CircuitState;
  failureCount: number;
  openedAt: number | null;
}

@Injectable()
export class ResilientHttpService {
  private readonly logger = new Logger(ResilientHttpService.name);
  private readonly circuits = new Map<string, CircuitRecord>();
  private readonly failureThreshold = Number(
    process.env.CB_FAILURE_THRESHOLD ?? 3,
  );
  private readonly resetTimeoutMs = Number(
    process.env.CB_RESET_TIMEOUT_MS ?? 10000,
  );

  getCircuitStatus(serviceName: string): CircuitBreakerStatus {
    const record = this.getOrCreateCircuit(serviceName);
    this.refreshHalfOpenIfReady(record);
    return {
      serviceName,
      state: record.state,
      failureCount: record.failureCount,
      openedAt: record.openedAt
        ? new Date(record.openedAt).toISOString()
        : undefined,
      nextAttemptAt: record.openedAt
        ? new Date(record.openedAt + this.resetTimeoutMs).toISOString()
        : undefined,
    };
  }

  getAllCircuitStatuses(): CircuitBreakerStatus[] {
    return Array.from(this.circuits.keys()).map((name) =>
      this.getCircuitStatus(name),
    );
  }

  resetCircuit(serviceName: string): void {
    this.circuits.set(serviceName, {
      state: 'CLOSED',
      failureCount: 0,
      openedAt: null,
    });
  }

  async request<T = unknown>(
    options: ResilientRequestOptions,
  ): Promise<ResilientCallResult<T>> {
    const {
      serviceName,
      url,
      method = 'GET',
      body,
      rawBody,
      headers = {},
      timeoutMs = Number(process.env.HTTP_TIMEOUT_MS ?? 2000),
      maxRetries = Number(process.env.HTTP_MAX_RETRIES ?? 2),
      retryDelayMs = Number(process.env.HTTP_RETRY_DELAY_MS ?? 150),
    } = options;

    const startTime = Date.now();
    const circuit = this.getOrCreateCircuit(serviceName);
    this.refreshHalfOpenIfReady(circuit);

    if (circuit.state === 'OPEN') {
      const durationMs = Date.now() - startTime;
      throw new ServiceUnavailableException({
        errorCode: 'CIRCUIT_BREAKER_OPEN',
        message: `Service đích (${serviceName}) đang tạm ngưng phục vụ do lỗi liên tiếp (Circuit Breaker OPEN). Vui lòng thử lại sau.`,
        serviceName,
        circuitState: circuit.state,
        durationMs,
      });
    }

    let attempt = 0;
    const totalAllowedAttempts = Math.max(1, maxRetries + 1);

    while (attempt < totalAllowedAttempts) {
      attempt += 1;
      try {
        const wireBody: BodyInit | undefined =
          rawBody !== undefined
            ? typeof rawBody === 'string'
              ? rawBody
              : ((Buffer.isBuffer(rawBody)
                  ? rawBody
                  : Buffer.from(rawBody)) as unknown as BodyInit)
            : body !== undefined
              ? JSON.stringify(body)
              : undefined;

        const response = await fetch(url, {
          method,
          headers: {
            'content-type': 'application/json',
            ...headers,
          },
          body: wireBody,
          signal: AbortSignal.timeout(timeoutMs),
        });

        const text = await response.text();
        let parsedBody: unknown = null;
        if (text) {
          try {
            parsedBody = JSON.parse(text);
          } catch {
            parsedBody = { raw: text };
          }
        }

        // Lỗi nghiệp vụ 4xx: KHÔNG retry và KHÔNG tính là lỗi sập hạ tầng của Circuit Breaker
        if (response.status >= 400 && response.status < 500) {
          throw new HttpException(
            (parsedBody as Record<string, unknown>) ?? {
              errorCode: 'DOWNSTREAM_BUSINESS_ERROR',
              message: `Lỗi nghiệp vụ từ ${serviceName}`,
            },
            response.status,
          );
        }

        // Lỗi hạ tầng 5xx từ service đích: kích hoạt retry & tính điểm Circuit Breaker
        if (!response.ok) {
          throw new ServiceUnavailableException({
            errorCode: 'DOWNSTREAM_5XX_ERROR',
            message: `${serviceName} trả lỗi hạ tầng HTTP ${response.status}`,
            status: response.status,
            details: parsedBody,
          });
        }

        // Thành công -> đóng Circuit Breaker về CLOSED
        this.recordSuccess(serviceName);
        return {
          status: response.status,
          data: parsedBody as T,
          telemetry: {
            serviceName,
            attempts: attempt,
            durationMs: Date.now() - startTime,
            circuitState: this.getOrCreateCircuit(serviceName).state,
          },
        };
      } catch (error: unknown) {
        // Nếu là lỗi nghiệp vụ 4xx (HttpException 400..499): ném trả ngay lập tức, không retry
        if (error instanceof HttpException) {
          const status = error.getStatus();
          if (status >= 400 && status < 500) {
            throw error;
          }
        }

        const errName = error instanceof Error ? error.name : '';
        const errMessage =
          error instanceof Error ? error.message : 'NETWORK_ERROR';
        const isTimeout =
          errName === 'TimeoutError' ||
          errName === 'AbortError' ||
          errMessage.includes('timed out') ||
          errMessage.includes('aborted');

        this.logger.warn(
          `[${serviceName}] Lần gọi ${attempt}/${totalAllowedAttempts} tới ${url} thất bại (${isTimeout ? 'TIMEOUT' : errMessage})`,
        );

        if (attempt < totalAllowedAttempts) {
          const backoff = retryDelayMs * attempt;
          await delay(backoff);
          continue;
        }

        // Đã hết số lần retry -> ghi nhận thất bại vào Circuit Breaker
        this.recordFailure(serviceName);
        const durationMs = Date.now() - startTime;
        const currentState = this.getOrCreateCircuit(serviceName).state;

        if (isTimeout) {
          throw new GatewayTimeoutException({
            errorCode: 'DOWNSTREAM_TIMEOUT',
            message: `Gọi liên service tới ${serviceName} vượt quá thời gian chờ (${timeoutMs}ms) sau ${attempt} lần thử.`,
            serviceName,
            attempts: attempt,
            durationMs,
            circuitState: currentState,
          });
        }

        throw new ServiceUnavailableException({
          errorCode: 'DOWNSTREAM_UNAVAILABLE',
          message: `Không thể kết nối tới ${serviceName} sau ${attempt} lần thử.`,
          serviceName,
          attempts: attempt,
          durationMs,
          circuitState: currentState,
        });
      }
    }

    throw new ServiceUnavailableException({
      errorCode: 'DOWNSTREAM_UNAVAILABLE',
      serviceName,
    });
  }

  private getOrCreateCircuit(serviceName: string): CircuitRecord {
    let record = this.circuits.get(serviceName);
    if (!record) {
      record = { state: 'CLOSED', failureCount: 0, openedAt: null };
      this.circuits.set(serviceName, record);
    }
    return record;
  }

  private refreshHalfOpenIfReady(record: CircuitRecord): void {
    if (
      record.state === 'OPEN' &&
      record.openedAt !== null &&
      Date.now() - record.openedAt >= this.resetTimeoutMs
    ) {
      record.state = 'HALF_OPEN';
    }
  }

  private recordSuccess(serviceName: string): void {
    const record = this.getOrCreateCircuit(serviceName);
    record.state = 'CLOSED';
    record.failureCount = 0;
    record.openedAt = null;
  }

  private recordFailure(serviceName: string): void {
    const record = this.getOrCreateCircuit(serviceName);
    record.failureCount += 1;
    if (record.failureCount >= this.failureThreshold) {
      record.state = 'OPEN';
      record.openedAt = Date.now();
    }
  }
}
