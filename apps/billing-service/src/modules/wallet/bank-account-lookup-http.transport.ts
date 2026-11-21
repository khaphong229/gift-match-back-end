import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export const BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT = Symbol(
  'BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT',
);

export interface BankAccountLookupHttpRequest {
  url: string;
  headers: Record<string, string>;
  bodyText: string;
  timeoutMs: number;
}

export interface BankAccountLookupHttpResponse {
  status: number;
  bodyText: string;
}

export interface BankAccountLookupHttpTransport {
  postJson(
    request: BankAccountLookupHttpRequest,
  ): Promise<BankAccountLookupHttpResponse>;
}

const ALLOWED_VIETQR_LOOKUP_HOST = 'api.vietqr.io';
const MAX_LOOKUP_RESPONSE_BYTES = 64 * 1024;

/**
 * Transport HTTPS chống SSRF chỉ cho phép gọi `https://api.vietqr.io` cho nghiệp vụ tra cứu tài khoản NAPAS.
 */
@Injectable()
export class FetchBankAccountLookupHttpTransport implements BankAccountLookupHttpTransport {
  async postJson(
    request: BankAccountLookupHttpRequest,
  ): Promise<BankAccountLookupHttpResponse> {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(request.url);
    } catch {
      throw new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message: 'Endpoint tra cứu tài khoản ngân hàng không hợp lệ.',
      });
    }

    if (
      parsedUrl.protocol !== 'https:' ||
      parsedUrl.hostname.toLowerCase() !== ALLOWED_VIETQR_LOOKUP_HOST
    ) {
      throw new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message:
          'Chỉ cho phép kết nối HTTPS tới api.vietqr.io để tra cứu NAPAS.',
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs);
    try {
      const response = await fetch(parsedUrl.toString(), {
        method: 'POST',
        headers: request.headers,
        body: request.bodyText,
        signal: controller.signal,
        redirect: 'error',
      });
      const bodyText = await response.text();
      return {
        status: response.status,
        bodyText:
          bodyText.length > MAX_LOOKUP_RESPONSE_BYTES
            ? bodyText.slice(0, MAX_LOOKUP_RESPONSE_BYTES)
            : bodyText,
      };
    } catch (error: unknown) {
      if (
        controller.signal.aborted ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        throw new ServiceUnavailableException({
          errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
          message:
            'Quá thời gian chờ phản hồi từ cổng tra cứu tài khoản ngân hàng. Vui lòng thử lại sau.',
        });
      }
      throw new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message:
          'Không thể kết nối tới cổng tra cứu tài khoản ngân hàng lúc này. Vui lòng thử lại sau.',
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
