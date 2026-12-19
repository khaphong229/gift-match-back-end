import { setTimeout as delay } from 'node:timers/promises';
import { getRequestId, REQUEST_ID_HEADER } from './logging/request-context';
import {
  GatewayTimeoutException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  DOWNSTREAM_ERROR_PASSTHROUGH_HEADER,
  isPassthroughHttpException,
  markPassthroughHttpException,
} from './business-exception.helper';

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

export interface ResilientBinaryCallResult {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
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
    let lastDownstream5xx: {
      status: number;
      errorCode?: string;
      message?: string;
    } | null = null;

    while (attempt < totalAllowedAttempts) {
      attempt += 1;
      lastDownstream5xx = null;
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

        const hasExplicitContentType = Object.keys(headers).some(
          (k) => k.toLowerCase() === 'content-type',
        );
        const mergedHeaders: Record<string, string> = hasExplicitContentType
          ? { ...headers }
          : { 'content-type': 'application/json', ...headers };
        // Chuyển tiếp mã theo dõi request sang service đích (log tập trung lần theo được cả chuỗi)
        const requestId = getRequestId();
        if (
          requestId &&
          !Object.keys(mergedHeaders).some(
            (k) => k.toLowerCase() === REQUEST_ID_HEADER,
          )
        ) {
          mergedHeaders[REQUEST_ID_HEADER] = requestId;
        }

        const response = await fetch(url, {
          method,
          headers: mergedHeaders,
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

        const isPassthroughError =
          response.status >= 500 &&
          response.headers
            ?.get?.(DOWNSTREAM_ERROR_PASSTHROUGH_HEADER)
            ?.toLowerCase() === 'true';

        // Lỗi nghiệp vụ 4xx hoặc lỗi phụ thuộc bên ngoài 5xx được service đích đánh dấu passthrough:
        // KHÔNG retry và KHÔNG tính là lỗi sập hạ tầng của Circuit Breaker
        if (
          (response.status >= 400 && response.status < 500) ||
          isPassthroughError
        ) {
          const httpError = new HttpException(
            (parsedBody as Record<string, unknown>) ?? {
              errorCode: 'DOWNSTREAM_BUSINESS_ERROR',
              message: `Lỗi nghiệp vụ từ ${serviceName}`,
            },
            response.status,
          );
          if (isPassthroughError) {
            markPassthroughHttpException(httpError);
          }
          throw httpError;
        }

        // Lỗi hạ tầng 5xx từ service đích: kích hoạt retry & tính điểm Circuit Breaker
        if (!response.ok) {
          const bodyRecord =
            typeof parsedBody === 'object' &&
            parsedBody !== null &&
            !Array.isArray(parsedBody)
              ? (parsedBody as Record<string, unknown>)
              : null;
          const downstreamCode =
            typeof bodyRecord?.errorCode === 'string' &&
            bodyRecord.errorCode.trim().length > 0
              ? bodyRecord.errorCode.trim()
              : undefined;
          const downstreamMessage =
            typeof bodyRecord?.message === 'string' &&
            bodyRecord.message.trim().length > 0
              ? bodyRecord.message.trim()
              : undefined;
          lastDownstream5xx = {
            status: response.status,
            errorCode: downstreamCode,
            message: downstreamMessage,
          };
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
        // Nếu là lỗi nghiệp vụ 4xx hoặc lỗi passthrough từ service đích: ném trả ngay lập tức, không retry
        if (error instanceof HttpException) {
          const status = error.getStatus();
          if (
            (status >= 400 && status < 500) ||
            isPassthroughHttpException(error)
          ) {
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

        if (lastDownstream5xx) {
          throw new ServiceUnavailableException({
            errorCode: lastDownstream5xx.errorCode ?? 'DOWNSTREAM_5XX_ERROR',
            message:
              lastDownstream5xx.message ??
              `${serviceName} gặp sự cố xử lý (HTTP ${lastDownstream5xx.status}) sau ${attempt} lần thử.`,
            serviceName,
            downstreamStatus: lastDownstream5xx.status,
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

  /**
   * Chuyển tiếp yêu cầu nhị phân (video/ảnh/stream HTTP Range 200/206) qua Circuit Breaker & Timeout.
   */
  async requestBinary(
    options: ResilientRequestOptions,
  ): Promise<ResilientBinaryCallResult> {
    const {
      serviceName,
      url,
      method = 'GET',
      headers = {},
      timeoutMs = Number(process.env.HTTP_TIMEOUT_MS ?? 30000),
      maxRetries = 1,
      retryDelayMs = Number(process.env.HTTP_RETRY_DELAY_MS ?? 150),
    } = options;

    const startTime = Date.now();
    const circuit = this.getOrCreateCircuit(serviceName);
    this.refreshHalfOpenIfReady(circuit);

    if (circuit.state === 'OPEN') {
      throw new ServiceUnavailableException({
        errorCode: 'CIRCUIT_BREAKER_OPEN',
        message: `Service đích (${serviceName}) đang tạm ngưng phục vụ do lỗi liên tiếp (Circuit Breaker OPEN).`,
        serviceName,
        circuitState: circuit.state,
        durationMs: Date.now() - startTime,
      });
    }

    let attempt = 0;
    const totalAllowedAttempts = Math.max(1, maxRetries + 1);

    while (attempt < totalAllowedAttempts) {
      attempt += 1;
      try {
        const response = await fetch(url, {
          method,
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (response.status >= 400 && response.status < 500) {
          const text = await response.text();
          let parsedBody: Record<string, unknown> = {
            errorCode: 'DOWNSTREAM_BUSINESS_ERROR',
            message: `Lỗi nghiệp vụ từ ${serviceName}`,
          };
          if (text) {
            try {
              const candidate: unknown = JSON.parse(text);
              if (typeof candidate === 'object' && candidate !== null) {
                parsedBody = candidate as Record<string, unknown>;
              }
            } catch {
              parsedBody = { raw: text };
            }
          }
          throw new HttpException(parsedBody, response.status);
        }

        if (response.status >= 500) {
          throw new ServiceUnavailableException({
            errorCode: 'DOWNSTREAM_5XX_ERROR',
            message: `${serviceName} trả lỗi hạ tầng HTTP ${response.status}`,
            status: response.status,
          });
        }

        const arrayBuffer = await response.arrayBuffer();
        const responseHeaders: Record<string, string> = {};
        response.headers.forEach((value, key) => {
          responseHeaders[key.toLowerCase()] = value;
        });

        this.recordSuccess(serviceName);
        return {
          status: response.status,
          headers: responseHeaders,
          body: Buffer.from(arrayBuffer),
          telemetry: {
            serviceName,
            attempts: attempt,
            durationMs: Date.now() - startTime,
            circuitState: this.getOrCreateCircuit(serviceName).state,
          },
        };
      } catch (error: unknown) {
        if (error instanceof HttpException) {
          const status = error.getStatus();
          if (status >= 400 && status < 500) {
            throw error;
          }
        }

        if (attempt < totalAllowedAttempts) {
          await delay(retryDelayMs * attempt);
          continue;
        }

        this.recordFailure(serviceName);
        throw new ServiceUnavailableException({
          errorCode: 'DOWNSTREAM_UNAVAILABLE',
          message: `Không thể tải tài nguyên media từ ${serviceName} sau ${attempt} lần thử.`,
          serviceName,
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
