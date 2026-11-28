import { Inject, Injectable } from '@nestjs/common';
import { buildVietQrQuickLinkUrl } from '../../../common/utils/transfer-content.util';
import { PAYOS_CLIENT, PayosClient } from '../../payos/payos.client';
import { PayosPaymentInfoData } from '../../payos/payos.types';

export interface CreatePayosCheckoutLinkInput {
  payosOrderCode: number;
  orderCode: string;
  amount: number;
  description: string;
  planName: string;
  returnUrl?: string | null;
  cancelUrl?: string | null;
  expiresAt: Date;
}

export interface CreatePayosCheckoutLinkResult {
  provider: 'PAYOS';
  payosOrderCode: number;
  paymentLinkId: string;
  checkoutUrl: string;
  qrCode: string;
  qrCodeImage: string | null;
  bankBin: string;
  accountNumber: string;
  accountName: string;
  amount: number;
  description: string;
  currency: string;
  status: string;
  expiresAt: string;
}

export type PayosReconciliationStatus =
  | 'SUCCESS'
  | 'PENDING'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'FAILED';

export interface PayosPaymentVerificationResult {
  status: PayosReconciliationStatus;
  rawStatus: string;
  payosOrderCode: number;
  paymentLinkId: string;
  amount: number;
  amountPaid: number;
  amountRemaining: number;
  providerTxId: string | null;
  paidAt: Date | null;
  rawPayload: Record<string, unknown>;
}

function parsePayosTxDate(value: string | undefined | null): Date | null {
  if (!value || value.trim() === '') {
    return null;
  }
  const raw = value.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(raw)
    ? `${raw.replace(' ', 'T')}+07:00`
    : raw;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function mapPayosPaymentStatus(
  info: PayosPaymentInfoData,
): PayosReconciliationStatus {
  const normalized = String(info.status ?? '')
    .trim()
    .toUpperCase();
  if (normalized === 'PAID') {
    return 'SUCCESS';
  }
  if (normalized === 'EXPIRED') {
    return 'EXPIRED';
  }
  if (normalized === 'CANCELLED' || normalized === 'CANCELED') {
    return 'CANCELLED';
  }
  if (normalized === 'FAILED') {
    return 'FAILED';
  }
  return 'PENDING';
}

@Injectable()
export class PayosPaymentGatewayAdapter {
  constructor(
    @Inject(PAYOS_CLIENT) private readonly payosClient: PayosClient,
  ) {}

  get isConfigured(): boolean {
    return this.payosClient.isConfigured;
  }

  get transferContentPrefix(): string {
    return this.payosClient.transferContentPrefix;
  }

  async createPaymentLink(
    input: CreatePayosCheckoutLinkInput,
  ): Promise<CreatePayosCheckoutLinkResult> {
    const returnUrl =
      input.returnUrl?.trim() || this.payosClient.defaultReturnUrl;
    const cancelUrl =
      input.cancelUrl?.trim() || this.payosClient.defaultCancelUrl;
    const expiredAtUnix = Math.floor(input.expiresAt.getTime() / 1000);
    const description = input.description.trim().slice(0, 25);

    const data = await this.payosClient.createPaymentRequest({
      orderCode: input.payosOrderCode,
      amount: Math.round(input.amount),
      description,
      returnUrl,
      cancelUrl,
      expiredAt: expiredAtUnix,
      items: [
        {
          name: input.planName.trim().slice(0, 100),
          quantity: 1,
          price: Math.round(input.amount),
        },
      ],
    });

    const qrCodeImage =
      data.bin && data.accountNumber
        ? buildVietQrQuickLinkUrl({
            bankCodeOrBin: data.bin,
            accountNumber: data.accountNumber,
            amount: data.amount,
            transferContent: data.description || description,
            accountName: data.accountName || null,
          })
        : null;

    return {
      provider: 'PAYOS',
      payosOrderCode: data.orderCode,
      paymentLinkId: data.paymentLinkId,
      checkoutUrl: data.checkoutUrl,
      qrCode: data.qrCode,
      qrCodeImage,
      bankBin: data.bin,
      accountNumber: data.accountNumber,
      accountName: data.accountName,
      amount: data.amount,
      description: data.description || description,
      currency: data.currency || 'VND',
      status: data.status || 'PENDING',
      expiresAt: input.expiresAt.toISOString(),
    };
  }

  async verifyPaymentOrder(
    orderCodeOrPaymentLinkId: string | number,
  ): Promise<PayosPaymentVerificationResult> {
    const info = await this.payosClient.getPaymentRequest(
      orderCodeOrPaymentLinkId,
    );
    const status = mapPayosPaymentStatus(info);
    const latestTx = info.transactions[info.transactions.length - 1] ?? null;

    return {
      status,
      rawStatus: String(info.status ?? 'PENDING')
        .trim()
        .toUpperCase(),
      payosOrderCode: info.orderCode,
      paymentLinkId: info.id,
      amount: Math.round(Number(info.amount ?? 0)),
      amountPaid: Math.round(Number(info.amountPaid ?? 0)),
      amountRemaining: Math.round(Number(info.amountRemaining ?? 0)),
      providerTxId: latestTx?.reference?.trim() || info.id || null,
      paidAt:
        status === 'SUCCESS'
          ? (parsePayosTxDate(latestTx?.transactionDateTime) ?? new Date())
          : null,
      rawPayload: info as unknown as Record<string, unknown>,
    };
  }

  async cancelPaymentOrder(
    orderCodeOrPaymentLinkId: string | number,
    reason?: string,
  ): Promise<void> {
    await this.payosClient.cancelPaymentRequest(
      orderCodeOrPaymentLinkId,
      reason,
    );
  }
}
