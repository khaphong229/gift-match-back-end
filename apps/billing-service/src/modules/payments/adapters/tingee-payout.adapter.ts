import {
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingConfig } from '../../../config/billing-config.type';
import { TINGEE_CLIENT, TingeeClient } from '../../tingee/tingee.client';
import {
  TingeeDirectLinkTransferResult,
  TingeeSafePayoutResult,
} from '../../tingee/tingee.types';
import { rethrowAsHttp } from './tingee-error.mapper';

export interface TingeePayoutTransferInput {
  requestId: string;
  beneficiaryBankBin: string;
  beneficiaryAccountNumber: string;
  beneficiaryAccountName: string;
  amountVnd: number;
  content: string;
}

export interface TingeePayoutInquiryInput {
  inquiryRequestId: string;
  originalRequestId: string;
  transactionId?: string | null;
}

/**
 * Adapter kênh Chi hộ tự động Tingee Direct Link:
 * - `POST /v1/direct-link/create-transfer` (`safeToRetry: false` — tuyệt đối không gửi trùng khi timeout).
 * - `POST /v1/direct-link/transaction-inquiry` (`safeToRetry: true` — đối soát trạng thái giao dịch).
 * Không bao giờ ghi log hoặc trả về số tài khoản nguồn/đích dạng plaintext.
 */
@Injectable()
export class TingeePayoutAdapter {
  constructor(
    @Inject(TINGEE_CLIENT) private readonly client: TingeeClient,
    @Optional()
    private readonly configService?: ConfigService<BillingConfig, true>,
  ) {}

  get isConfigured(): boolean {
    const tingeeCfg = this.configService?.get('tingee', { infer: true });
    return Boolean(
      this.client.isConfigured &&
      tingeeCfg?.payout.enabled === true &&
      tingeeCfg.payout.bankBin !== null &&
      tingeeCfg.payout.debitAccountNumber !== null,
    );
  }

  get autoDispatchOnApprove(): boolean {
    const tingeeCfg = this.configService?.get('tingee', { infer: true });
    return tingeeCfg?.payout.autoDispatchOnApprove ?? true;
  }

  private resolveSourceAccount(): {
    bankBin: string;
    debitAccountNumber: string;
  } {
    const tingeeCfg = this.configService?.get('tingee', { infer: true });
    const bankBin = tingeeCfg?.payout.bankBin ?? null;
    const debitSecret = tingeeCfg?.payout.debitAccountNumber ?? null;
    if (
      !this.client.isConfigured ||
      !tingeeCfg?.payout.enabled ||
      bankBin === null ||
      debitSecret === null
    ) {
      throw new ServiceUnavailableException({
        errorCode: 'TINGEE_PAYOUT_NOT_CONFIGURED',
        message:
          'Kênh chi hộ tự động Tingee Direct Link chưa được cấu hình hoặc đang tạm tắt.',
      });
    }
    return {
      bankBin,
      debitAccountNumber: debitSecret.reveal(),
    };
  }

  async initiateTransferSafely(
    input: TingeePayoutTransferInput,
  ): Promise<TingeeSafePayoutResult> {
    const source = this.resolveSourceAccount();
    try {
      return await this.client.transferSafely({
        requestId: input.requestId,
        bankBin: source.bankBin,
        debitAccountNumber: source.debitAccountNumber,
        beneficiaryBankBin: input.beneficiaryBankBin,
        beneficiaryAccountNumber: input.beneficiaryAccountNumber,
        beneficiaryAccountName: input.beneficiaryAccountName,
        amount: input.amountVnd,
        content: input.content,
      });
    } catch (error: unknown) {
      return rethrowAsHttp(error);
    }
  }

  async inquireTransferStatus(
    input: TingeePayoutInquiryInput,
  ): Promise<TingeeDirectLinkTransferResult> {
    const source = this.resolveSourceAccount();
    try {
      return await this.client.directLinkTransactionInquiry({
        requestId: input.inquiryRequestId,
        originalRequestId: input.originalRequestId,
        bankBin: source.bankBin,
        debitAccountNumber: source.debitAccountNumber,
        transactionId: input.transactionId,
      });
    } catch (error: unknown) {
      return rethrowAsHttp(error);
    }
  }
}
