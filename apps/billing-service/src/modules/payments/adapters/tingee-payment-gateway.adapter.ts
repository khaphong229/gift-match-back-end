import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingConfig } from '../../../config/billing-config.type';
import { TINGEE_CLIENT, TingeeClient } from '../../tingee/tingee.client';
import {
  TingeeGenerateVietQrResult,
  TingeeTransactionResult,
} from '../../tingee/tingee.types';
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

export interface TingeeDynamicVietQrInput {
  amount: number;
  content: string;
  bankName?: string | null;
  bankBin?: string | null;
  accountNumber?: string | null;
}

export interface TingeeGatewayLinkOutput {
  provider: 'TINGEE';
  environment: 'uat' | 'production';
  providerOrderRef: string;
  checkoutUrl: string;
  qrCodeUrl: string | null;
  qrCode?: string | null;
  qrCodeImage?: string | null;
  qrAccount?: string | null;
  bankName?: string | null;
  referenceLabelCode?: string | null;
  transferContent?: string | null;
  /** Tạo link/QR KHÔNG phải thanh toán thành công; đơn vẫn PENDING tới khi có callback/đối soát verified. */
  status: 'PENDING';
}

export interface TingeeDynamicVietQrOutput {
  provider: 'TINGEE';
  environment: 'uat' | 'production';
  qrCode: string | null;
  qrCodeImage: string | null;
  qrAccount: string | null;
  bankName: string | null;
  referenceLabelCode: string | null;
  transferContent: string;
  status: 'PENDING';
}

/**
 * Adapter kênh Tingee Payment Gateway (`POST /v1/payment-gateway/create-link`)
 * kết hợp Dynamic VietQR (`POST /v1/generate-viet-qr`).
 * Fail closed khi thiếu cấu hình; không có fixture/thành công giả.
 */
@Injectable()
export class TingeePaymentGatewayAdapter {
  constructor(
    @Inject(TINGEE_CLIENT) private readonly client: TingeeClient,
    @Optional()
    private readonly configService?: ConfigService<BillingConfig, true>,
  ) {}

  get isConfigured(): boolean {
    return this.client.isConfigured;
  }

  get isDynamicVietQrEnabled(): boolean {
    const vietQrCfg = this.configService?.get('tingee', {
      infer: true,
    })?.vietQr;
    return Boolean(this.client.isConfigured && vietQrCfg?.enabled);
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
        transferContent: input.description,
        status: 'PENDING',
      };
    } catch (error: unknown) {
      return rethrowAsHttp(error);
    }
  }

  async generateDynamicVietQr(
    input: TingeeDynamicVietQrInput,
  ): Promise<TingeeDynamicVietQrOutput> {
    const vietQrCfg = this.configService?.get('tingee', {
      infer: true,
    })?.vietQr;
    const bankName = input.bankName ?? vietQrCfg?.bankName ?? null;
    const bankBin = input.bankBin ?? vietQrCfg?.bankBin ?? null;
    const accountNumber = input.accountNumber ?? vietQrCfg?.accountNumber ?? '';

    try {
      const qrResult: TingeeGenerateVietQrResult =
        await this.client.generateVietQr({
          bankName: bankName ?? undefined,
          bankBin: bankBin ?? undefined,
          accountNumber,
          amount: input.amount,
          content: input.content,
        });
      return {
        provider: 'TINGEE',
        environment: this.client.environment ?? 'uat',
        qrCode: qrResult.qrCode,
        qrCodeImage: qrResult.qrCodeImage,
        qrAccount: qrResult.qrAccount ?? accountNumber,
        bankName,
        referenceLabelCode: qrResult.referenceLabelCode,
        transferContent: input.content,
        status: 'PENDING',
      };
    } catch (error: unknown) {
      return rethrowAsHttp(error);
    }
  }

  async getPaymentLinkStatus(params: {
    requestId: string;
    orderCode: string;
  }): Promise<TingeeTransactionResult> {
    try {
      return await this.client.getGatewayLinkStatus({
        requestId: params.requestId,
        orderId: params.orderCode,
      });
    } catch (error: unknown) {
      return rethrowAsHttp(error);
    }
  }
}
