import { Inject, Injectable } from '@nestjs/common';
import {
  extractNormalizedPayoutFromPayosData,
  PAYOS_CLIENT,
  PayosClient,
} from '../../payos/payos.client';
import {
  NormalizedPayosPayoutState,
  PayosPayoutInquiryResult,
} from '../../payos/payos.types';

export interface InitiatePayosPayoutInput {
  referenceId: string;
  idempotencyKey: string;
  amountVnd: number;
  bankBin: string;
  accountNumber: string;
  description: string;
  category?: readonly string[];
}

export interface InitiatePayosPayoutResult {
  provider: 'PAYOS';
  status: NormalizedPayosPayoutState;
  payoutId: string | null;
  referenceId: string;
  providerTxId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  completedAt: Date | null;
  rawPayload: Record<string, unknown>;
}

@Injectable()
export class PayosPayoutAdapter {
  constructor(
    @Inject(PAYOS_CLIENT) private readonly payosClient: PayosClient,
  ) {}

  get isConfigured(): boolean {
    return this.payosClient.isPayoutConfigured;
  }

  get autoDispatchOnApprove(): boolean {
    return this.payosClient.payoutAutoOnApprove;
  }

  async createPayout(
    input: InitiatePayosPayoutInput,
  ): Promise<InitiatePayosPayoutResult> {
    const payout = await this.payosClient.createPayout({
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      amount: Math.round(input.amountVnd),
      toBin: input.bankBin.trim(),
      toAccountNumber: input.accountNumber.trim(),
      description: input.description.trim().slice(0, 25),
      category: input.category ?? this.payosClient.defaultPayoutCategory,
    });

    const normalized = extractNormalizedPayoutFromPayosData(payout);
    return {
      provider: 'PAYOS',
      status:
        normalized.status === 'UNKNOWN' ? 'PROCESSING' : normalized.status,
      payoutId: normalized.payoutId,
      referenceId: normalized.referenceId ?? input.referenceId,
      providerTxId: normalized.providerTxId ?? normalized.payoutId,
      errorCode: normalized.errorCode,
      errorMessage: normalized.errorMessage,
      completedAt: normalized.completedAt,
      rawPayload:
        normalized.rawPayload ?? (payout as unknown as Record<string, unknown>),
    };
  }

  async inquirePayout(params: {
    payoutId?: string | null;
    referenceId: string;
  }): Promise<PayosPayoutInquiryResult> {
    return this.payosClient.inquirePayoutSafely(params);
  }
}
