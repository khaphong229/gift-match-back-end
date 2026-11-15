import {
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable, of } from 'rxjs';
import type { BillingRequest } from './billing-request.type';

/**
 * Trả ngay HTTP 200 `{ plainToken, encryptedToken }` cho challenge `url-validation` của Tingee
 * đã được `WebhookSignatureGuard` xác thực bằng `HMAC-SHA256`, tuyệt đối KHÔNG cho đi vào
 * `ValidationPipe` hay logic xử lý thanh toán / subscription / rút tiền.
 */
@Injectable()
export class WebhookUrlValidationInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<BillingRequest>();
    if (request.billingWebhookUrlValidation) {
      const response = http.getResponse<Response>();
      if (response && typeof response.status === 'function') {
        response.status(HttpStatus.OK);
      }
      return of(request.billingWebhookUrlValidation);
    }
    return next.handle();
  }
}
