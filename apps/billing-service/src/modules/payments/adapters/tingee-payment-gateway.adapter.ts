import { Inject, Injectable } from '@nestjs/common';
import { TINGEE_CLIENT, TingeeClient } from '../../tingee/tingee.client';
import { rethrowAsHttp } from './tingee-error.mapper';

export interface TingeeGatewayLinkInput {
  orderCode: string;
  amount: number;
  description: string;
  returnUrl?: string | null;
  cancelUrl?: string | null;
  /** Mặc định = orderCode ⇒ gửi lại cùng đơn dùng cùng requestId (idempotent phía provider). */
  requestId?: string;
}

export interface TingeeGatewayLinkOutput {
  provider: 'TINGEE';
  environment: 'uat' | 'production';
  providerOrderRef: string;
  checkoutUrl: string;
  qrCodeUrl: string | null;
  /** Tạo link KHÔNG phải thanh toán thành công; đơn vẫn PENDING tới khi có callback/đối soát verified. */
  status: 'PENDING';
}

/**
 * Adapter kênh Tingee Payment Gateway (`POST /v1/payment-gateway/create-link`).
 * Fail closed khi thiếu cấu hình; không có fixture/thành công giả.
 */
@Injectable()
export class TingeePaymentGatewayAdapter {
  constructor(@Inject(TINGEE_CLIENT) private readonly client: TingeeClient) {}

  get isConfigured(): boolean {
    return this.client.isConfigured;
  }

  async createPaymentLink(
    input: TingeeGatewayLinkInput,
  ): Promise<TingeeGatewayLinkOutput> {
    try {
      const result = await this.client.createPaymentLink({
        requestId: input.requestId ?? input.orderCode,
        orderId: input.orderCode,
        amount: input.amount,
        description: input.description,
        returnUrl: input.returnUrl ?? undefined,
        cancelUrl: input.cancelUrl ?? undefined,
      });
      return {
        provider: 'TINGEE',
        environment: this.client.environment ?? 'uat',
        providerOrderRef: result.providerRef ?? input.orderCode,
        checkoutUrl: result.checkoutUrl,
        qrCodeUrl: result.qrCodeUrl,
        status: 'PENDING',
      };
    } catch (error: unknown) {
      return rethrowAsHttp(error);
    }
  }
}
