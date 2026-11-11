import { Inject, Injectable } from '@nestjs/common';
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
