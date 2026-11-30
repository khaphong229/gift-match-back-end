import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { markPassthroughHttpException } from '@app/common';

export const BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT = Symbol(
  'BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT',
);

export interface BankAccountLookupHttpRequest {
  url: string;
  headers: Record<string, string>;
  bodyText: string;
  timeoutMs: number;
}

export interface BankAccountDirectoryHttpRequest {
  url: string;
  headers?: Record<string, string>;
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
  getJson?(
    request: BankAccountDirectoryHttpRequest,
  ): Promise<BankAccountLookupHttpResponse>;
}

const ALLOWED_VIETQR_HOST = 'api.vietqr.io';
const MAX_LOOKUP_RESPONSE_BYTES = 64 * 1024;
const MAX_BANKS_RESPONSE_BYTES = 512 * 1024;

function assertAllowedVietQrUrl(rawUrl: string): URL {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw markPassthroughHttpException(
      new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message: 'Endpoint VietQR không hợp lệ.',
      }),
    );
  }

  if (
    parsedUrl.protocol !== 'https:' ||
    parsedUrl.hostname.toLowerCase() !== ALLOWED_VIETQR_HOST
  ) {
    throw markPassthroughHttpException(
      new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message: 'Chỉ cho phép kết nối HTTPS tới api.vietqr.io.',
      }),
    );
  }

  return parsedUrl;
}

/**
 * Transport HTTPS chống SSRF chỉ cho phép gọi `https://api.vietqr.io`
 * phục vụ lấy danh sách ngân hàng (`GET /v2/banks`) và tra cứu chủ tài khoản (`POST /v2/lookup`).
 */
@Injectable()
export class FetchBankAccountLookupHttpTransport implements BankAccountLookupHttpTransport {
  async getJson(
    request: BankAccountDirectoryHttpRequest,
  ): Promise<BankAccountLookupHttpResponse> {
    const parsedUrl = assertAllowedVietQrUrl(request.url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs);
    try {
      const response = await fetch(parsedUrl.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(request.headers ?? {}),
        },
        signal: controller.signal,
        redirect: 'error',
      });
      const bodyText = await response.text();
      return {
        status: response.status,
        bodyText:
          bodyText.length > MAX_BANKS_RESPONSE_BYTES
            ? bodyText.slice(0, MAX_BANKS_RESPONSE_BYTES)
            : bodyText,
      };
    } catch (error: unknown) {
      if (
        controller.signal.aborted ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        throw markPassthroughHttpException(
          new ServiceUnavailableException({
            errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
            message:
              'Quá thời gian chờ tải danh sách ngân hàng từ VietQR. Vui lòng thử lại sau.',
          }),
        );
      }
      throw markPassthroughHttpException(
        new ServiceUnavailableException({
          errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
          message:
            'Không thể kết nối tới cổng VietQR để tải danh sách ngân hàng lúc này.',
        }),
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async postJson(
    request: BankAccountLookupHttpRequest,
  ): Promise<BankAccountLookupHttpResponse> {
    const parsedUrl = assertAllowedVietQrUrl(request.url);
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
        throw markPassthroughHttpException(
          new ServiceUnavailableException({
            errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
            message:
              'Quá thời gian chờ phản hồi từ cổng tra cứu tài khoản ngân hàng VietQR. Vui lòng thử lại sau.',
          }),
        );
      }
      throw markPassthroughHttpException(
        new ServiceUnavailableException({
          errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
          message:
            'Không thể kết nối tới cổng tra cứu tài khoản ngân hàng VietQR lúc này. Vui lòng thử lại sau.',
        }),
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
