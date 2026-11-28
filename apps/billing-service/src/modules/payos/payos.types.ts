export type PayosHttpMethod = 'GET' | 'POST';

export type PayosEndpointName =
  | 'createPaymentRequest'
  | 'getPaymentRequest'
  | 'cancelPaymentRequest'
  | 'createPayout'
  | 'getPayout'
  | 'listPayouts';

export type PayosChannel = 'PAYMENT' | 'PAYOUT';

export interface PayosEnvelope<T = unknown> {
  code?: string;
  desc?: string;
  data?: T;
  signature?: string;
}

export interface PayosCreatePaymentItem {
  name: string;
  quantity: number;
  price: number;
}

export interface PayosCreatePaymentRequestInput {
  orderCode: number;
  amount: number;
  description: string;
  cancelUrl: string;
  returnUrl: string;
  expiredAt?: number;
  buyerName?: string;
  buyerEmail?: string;
  buyerPhone?: string;
  items?: PayosCreatePaymentItem[];
}

export interface PayosPaymentLinkData {
  bin: string;
  accountNumber: string;
  accountName: string;
  amount: number;
  description: string;
  orderCode: number;
  currency: string;
  paymentLinkId: string;
  status: string;
  checkoutUrl: string;
  qrCode: string;
  expiredAt?: number | null;
}

export interface PayosPaymentTransactionItem {
  reference: string;
  amount: number;
  accountNumber?: string;
  description?: string;
  transactionDateTime?: string;
  virtualAccountName?: string | null;
  virtualAccountNumber?: string | null;
  counterAccountBankId?: string | null;
  counterAccountBankName?: string | null;
  counterAccountName?: string | null;
  counterAccountNumber?: string | null;
}

export interface PayosPaymentInfoData {
  id: string;
  orderCode: number;
  amount: number;
  amountPaid: number;
  amountRemaining: number;
  status: 'PENDING' | 'PAID' | 'PROCESSING' | 'CANCELLED' | 'EXPIRED' | string;
  createdAt?: string;
  canceledAt?: string | null;
  cancellationReason?: string | null;
  transactions: PayosPaymentTransactionItem[];
}

export interface PayosCreatePayoutInput {
  referenceId: string;
  amount: number;
  description: string;
  toBin: string;
  toAccountNumber: string;
  category?: readonly string[];
  idempotencyKey?: string;
}

export interface PayosPayoutTransactionItem {
  id?: string;
  referenceId?: string;
  amount?: number;
  description?: string;
  toBin?: string;
  toAccountNumber?: string;
  toAccountName?: string | null;
  reference?: string | null;
  transactionDatetime?: string | null;
  errorMessage?: string | null;
  errorCode?: string | null;
  state?: string;
}

export interface PayosPayoutData {
  id: string;
  referenceId: string;
  approvalState?: string;
  status?: string;
  category?: string[];
  createdAt?: string;
  transactions?: PayosPayoutTransactionItem[];
}

export type NormalizedPayosPayoutState =
  | 'SUCCEEDED'
  | 'FAILED'
  | 'PROCESSING'
  | 'NOT_FOUND'
  | 'UNKNOWN';

export interface PayosPayoutInquiryResult {
  found: boolean;
  status: NormalizedPayosPayoutState;
  payoutId: string | null;
  referenceId: string | null;
  providerTxId: string | null;
  amount: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  completedAt: Date | null;
  rawPayload: Record<string, unknown> | null;
}

export interface PayosPaymentWebhookData {
  orderCode: number;
  amount: number;
  description: string;
  accountNumber: string;
  reference: string;
  transactionDateTime: string;
  currency: string;
  paymentLinkId: string;
  code: string;
  desc: string;
  counterAccountBankId?: string | null;
  counterAccountBankName?: string | null;
  counterAccountName?: string | null;
  counterAccountNumber?: string | null;
  virtualAccountName?: string | null;
  virtualAccountNumber?: string | null;
}

export interface PayosPaymentWebhookPayload {
  code?: string;
  desc?: string;
  success?: boolean;
  data?: PayosPaymentWebhookData & Record<string, unknown>;
  signature?: string;
}
