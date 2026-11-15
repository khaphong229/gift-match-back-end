import { BadGatewayException, Injectable } from '@nestjs/common';

export const CLOUDINARY_HTTP_TRANSPORT = Symbol('CLOUDINARY_HTTP_TRANSPORT');

export interface CloudinaryHttpRequest {
  url: string;
  formData: FormData;
  timeoutMs: number;
}

export interface CloudinaryHttpResponse {
  status: number;
  bodyText: string;
}

export interface CloudinaryHttpTransport {
  postMultipart(
    request: CloudinaryHttpRequest,
  ): Promise<CloudinaryHttpResponse>;
}

const ALLOWED_CLOUDINARY_API_HOST = 'api.cloudinary.com';
const MAX_CLOUDINARY_RESPONSE_BYTES = 256 * 1024;

@Injectable()
export class FetchCloudinaryHttpTransport implements CloudinaryHttpTransport {
  async postMultipart(
    request: CloudinaryHttpRequest,
  ): Promise<CloudinaryHttpResponse> {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(request.url);
    } catch {
      throw new BadGatewayException({
        errorCode: 'CLOUDINARY_INVALID_ENDPOINT',
        message: 'Endpoint Cloudinary không hợp lệ.',
      });
    }

    if (
      parsedUrl.protocol !== 'https:' ||
      parsedUrl.hostname.toLowerCase() !== ALLOWED_CLOUDINARY_API_HOST
    ) {
      throw new BadGatewayException({
        errorCode: 'CLOUDINARY_UNTRUSTED_HOST',
        message: 'Chỉ cho phép kết nối HTTPS tới api.cloudinary.com.',
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs);
    try {
      const response = await fetch(parsedUrl.toString(), {
        method: 'POST',
        body: request.formData,
        signal: controller.signal,
        redirect: 'error',
      });
      const bodyText = await response.text();
      return {
        status: response.status,
        bodyText:
          bodyText.length > MAX_CLOUDINARY_RESPONSE_BYTES
            ? bodyText.slice(0, MAX_CLOUDINARY_RESPONSE_BYTES)
            : bodyText,
      };
    } catch (error: unknown) {
      if (
        controller.signal.aborted ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        throw new BadGatewayException({
          errorCode: 'CLOUDINARY_UPLOAD_TIMEOUT',
          message: 'Quá thời gian chờ phản hồi từ Cloudinary.',
        });
      }
      throw new BadGatewayException({
        errorCode: 'CLOUDINARY_NETWORK_ERROR',
        message: 'Không thể kết nối tới dịch vụ Cloudinary.',
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
