import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { TINGEE_CLIENT, TingeeClient } from '../../tingee/tingee.client';
import {
  TingeeDeleteSubscriptionResult,
  TingeePaymentBillRequest,
  TingeeRegisterRequest,
  TingeeRegisterResult,
  TingeeSafeChargeResult,
  TingeeSubscriptionStatusQuery,
  TingeeSubscriptionStatusResult,
  TingeeTransactionResult,
  TingeeTransactionStatusQuery,
  TingeeDeleteSubscriptionRequest,
} from '../../tingee/tingee.types';
import { rethrowAsHttp } from './tingee-error.mapper';

export interface TingeeCertifiedDirectDebitBankFeedItem {
  bankBin: string;
  bankCode: string;
  bankName: string;
  shortName?: string | null;
  logoUrl?: string | null;
  providerSupported: boolean;
  verifiedAt: string;
  source?: string;
  sourceEndpoint?: string;
  channel?: string;
  certificationReference?: string | null;
}

/**
 * Adapter kênh Tingee Direct Debit (`/v1/direct-debit/*`).
 * - `chargeSafely`: một lệnh payment-bill duy nhất; kết quả mơ hồ ⇒ đối soát trước, không charge mù.
 * - Chỉ trạng thái `SUCCESS` tường minh (và đúng số tiền) mới được coi là đã thu.
 */
@Injectable()
export class TingeeDirectDebitAdapter {
  constructor(@Inject(TINGEE_CLIENT) private readonly client: TingeeClient) {}

  get isConfigured(): boolean {
    return this.client.isConfigured;
  }

  /**
   * Lấy danh sách ngân hàng Direct Debit được chứng nhận riêng cho merchant từ Tingee (nếu Tingee cấp feed chuyên biệt).
   * - TUYỆT ĐỐI KHÔNG gọi `GET /v1/get-banks` của kênh Banking/VA vì danh sách đó không phải bằng chứng hỗ trợ Direct Debit.
   * - Mặc định fail-closed khi Tingee Open API v1 chưa công bố endpoint catalog Direct Debit riêng cho merchant,
   *   hướng dẫn Admin sử dụng chế độ `CERTIFIED_WHITELIST_IMPORT` kèm chứng từ xác nhận.
   */
  fetchCertifiedDirectDebitBanks(): Promise<
    TingeeCertifiedDirectDebitBankFeedItem[]
  > {
    return Promise.reject(
      new ServiceUnavailableException({
        errorCode: 'TINGEE_DIRECT_DEBIT_SYNC_SOURCE_UNAVAILABLE',
        message:
          'Tingee Open API v1 chưa cung cấp endpoint đồng bộ tự động danh sách ngân hàng Direct Debit có chứng nhận riêng cho merchant (hệ thống tuyệt đối không dùng GET /v1/get-banks của Banking/VA). Vui lòng dùng mode CERTIFIED_WHITELIST_IMPORT kèm chứng từ xác minh.',
      }),
    );
  }

  async registerMandate(
    req: TingeeRegisterRequest,
  ): Promise<TingeeRegisterResult> {
    try {
      return await this.client.registerDirectDebit(req);
    } catch (error: unknown) {
      return rethrowAsHttp(error);
    }
  }

  async chargeSafely(
    req: TingeePaymentBillRequest,
  ): Promise<TingeeSafeChargeResult> {
    try {
      return await this.client.chargePaymentBillSafely(req);
    } catch (error: unknown) {
      return rethrowAsHttp(error);
    }
  }

  async getSubscriptionStatus(
    query: TingeeSubscriptionStatusQuery,
  ): Promise<TingeeSubscriptionStatusResult> {
    try {
      return await this.client.getSubscriptionStatus(query);
    } catch (error: unknown) {
      return rethrowAsHttp(error);
    }
  }

  async getTransactionStatus(
    query: TingeeTransactionStatusQuery,
  ): Promise<TingeeTransactionResult> {
    try {
      return await this.client.getTransactionStatus(query);
    } catch (error: unknown) {
      return rethrowAsHttp(error);
    }
  }

  async cancelMandate(
    req: TingeeDeleteSubscriptionRequest,
  ): Promise<TingeeDeleteSubscriptionResult> {
    try {
      return await this.client.deleteSubscription(req);
    } catch (error: unknown) {
      return rethrowAsHttp(error);
    }
  }
}
