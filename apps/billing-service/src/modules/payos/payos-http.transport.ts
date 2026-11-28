import { Injectable } from '@nestjs/common';
import { PayosTransportError } from './payos.errors';
import { PayosHttpMethod } from './payos.types';

export const PAYOS_HTTP_TRANSPORT = Symbol('PAYOS_HTTP_TRANSPORT');

export interface PayosHttpRequest {
  method: PayosHttpMethod;
  url: string;
  headers: Record<string, string>;
  bodyText: string | null;
  timeoutMs: number;
}

export interface PayosHttpResponse {
  status: number;
  bodyText: string;
}

export interface PayosHttpTransport {
  send(request: PayosHttpRequest): Promise<PayosHttpResponse>;
}

const MAX_RESPONSE_BYTES = 256 * 1024;

@Injectable()
export class FetchPayosHttpTransport implements PayosHttpTransport {
  async send(request: PayosHttpRequest): Promise<PayosHttpResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs);
    try {
      const response = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.bodyText ?? undefined,
        signal: controller.signal,
        // Không theo redirect nhằm tránh chuyển hướng ra ngoài allowlist.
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
      if (
        controller.signal.aborted ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        throw new PayosTransportError('TIMEOUT');
      }
      throw new PayosTransportError('NETWORK');
    } finally {
      clearTimeout(timer);
    }
  }
}
