import { Injectable } from '@nestjs/common';
import { TingeeTransportError } from './tingee.errors';
import { TingeeHttpMethod } from './tingee.types';

export const TINGEE_HTTP_TRANSPORT = Symbol('TINGEE_HTTP_TRANSPORT');

export interface TingeeHttpRequest {
  method: TingeeHttpMethod;
  url: string;
  headers: Record<string, string>;
  bodyText: string | null;
  timeoutMs: number;
}

export interface TingeeHttpResponse {
  status: number;
  bodyText: string;
}

/**
 * Transport HTTP thô cho Tingee. Unit test thay bằng mock; production dùng fetch.
 * Ném `TingeeTransportError` khi không có HTTP response (timeout / lỗi mạng).
 */
export interface TingeeHttpTransport {
  send(request: TingeeHttpRequest): Promise<TingeeHttpResponse>;
}

const MAX_RESPONSE_BYTES = 256 * 1024;

@Injectable()
export class FetchTingeeHttpTransport implements TingeeHttpTransport {
  async send(request: TingeeHttpRequest): Promise<TingeeHttpResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs);
    try {
      const response = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.bodyText ?? undefined,
        signal: controller.signal,
        // Không theo redirect: tránh bị chuyển hướng ra host ngoài allowlist.
        redirect: 'error',
      });
      const bodyText = await response.text();
      return {
        status: response.status,
        bodyText:
          bodyText.length > MAX_RESPONSE_BYTES
            ? bodyText.slice(0, MAX_RESPONSE_BYTES)
            : bodyText,
      };
    } catch (error: unknown) {
      if (controller.signal.aborted) {
        throw new TingeeTransportError('TIMEOUT');
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new TingeeTransportError('TIMEOUT');
      }
      throw new TingeeTransportError('NETWORK');
    } finally {
      clearTimeout(timer);
    }
  }
}
