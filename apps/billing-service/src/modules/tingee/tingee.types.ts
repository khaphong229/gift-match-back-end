/**
 * Endpoint Tingee Open API v1 (theo tài liệu chính thức Tingee Open API).
 * Tách rõ 2 kênh:
 * - GATEWAY: tạo link thanh toán (chuyển khoản / VietQR).
 * - DIRECT_DEBIT: đăng ký ủy quyền trích nợ, thu tiền theo hóa đơn, tra cứu, hủy.
 */
export type TingeeChannel = 'GATEWAY' | 'DIRECT_DEBIT';
export type TingeeHttpMethod = 'GET' | 'POST' | 'DELETE';

export interface TingeeEndpointSpec {
  readonly channel: TingeeChannel;
  readonly method: TingeeHttpMethod;
  readonly path: string;
  /** true nếu gửi lại cùng request không thể gây trừ tiền/ tạo nghĩa vụ mới. */
  readonly safeToRetry: boolean;
}

export const TINGEE_ENDPOINTS = {
  gatewayCreateLink: {
    channel: 'GATEWAY',
    method: 'POST',
    path: '/v1/payment-gateway/create-link',
    // Tạo link không trừ tiền; gửi lại cùng requestId/orderId.
    safeToRetry: true,
  },
  directDebitRegister: {
    channel: 'DIRECT_DEBIT',
    method: 'POST',
    path: '/v1/direct-debit/register',
    // Tạo ủy quyền ⇒ không retry mù, đối soát bằng get-subscription-status.
    safeToRetry: false,
  },
  directDebitPaymentBill: {
    channel: 'DIRECT_DEBIT',
    method: 'POST',
    path: '/v1/direct-debit/payment-bill',
    // TRỪ TIỀN ⇒ tuyệt đối không retry mù; bắt buộc đối soát trước.
    safeToRetry: false,
  },
  directDebitSubscriptionStatus: {
    channel: 'DIRECT_DEBIT',
    method: 'GET',
    path: '/v1/direct-debit/get-subscription-status',
    safeToRetry: true,
  },
  directDebitTransactionStatus: {
    channel: 'DIRECT_DEBIT',
    method: 'GET',
    path: '/v1/direct-debit/get-transaction-status',
    safeToRetry: true,
  },
  directDebitDeleteSubscription: {
    channel: 'DIRECT_DEBIT',
    method: 'DELETE',
    path: '/v1/direct-debit/delete-subscription',
    safeToRetry: false,
  },
} as const satisfies Record<string, TingeeEndpointSpec>;

export type TingeeEndpointName = keyof typeof TINGEE_ENDPOINTS;

/** Mã thành công nghiệp vụ của Tingee (HTTP 200 KHÔNG đồng nghĩa thành công). */
export const TINGEE_SUCCESS_CODE = '00';

export const TINGEE_HEADER_CLIENT_ID = 'x-client-id';
export const TINGEE_HEADER_TIMESTAMP = 'x-request-timestamp';
export const TINGEE_HEADER_SIGNATURE = 'x-signature';

/** Envelope chuẩn: `{ code, message, data }`. */
export interface TingeeEnvelope<T> {
  code: string;
  message: string;
  data: T;
}

// ---------- Gateway ----------
export interface TingeeCreateLinkRequest {
  requestId: string;
  orderId: string;
  amount: number;
  description: string;
  returnUrl?: string;
  cancelUrl?: string;
}

export interface TingeeCreateLinkResult {
  checkoutUrl: string;
  qrCodeUrl: string | null;
  providerRef: string | null;
  rawCode: string;
}

// ---------- Direct Debit ----------
export interface TingeeRegisterRequest {
  requestId: string;
  partnerCode?: string;
  serviceProviderName?: string;
  customerId: string;
  description?: string;
  returnUrl?: string;
}

export interface TingeeRegisterResult {
  subscriptionId: string | null;
  confirmId: string | null;
  redirectUrl: string | null;
  rawCode: string;
}

export interface TingeePaymentBillRequest {
  requestId: string;
  subscriptionId: string;
  tokenRef: string;
  amount: number;
  description: string;
  partnerCode?: string;
  serviceProviderName?: string;
  returnUrl?: string;
}

export type TingeeTransactionStatus =
  | 'SUCCESS'
  | 'PENDING'
  | 'FAILED'
  | 'UNKNOWN';

export interface TingeeTransactionResult {
  transactionId: string | null;
  requestId: string | null;
  status: TingeeTransactionStatus;
  providerStatus: string | null;
  amount: number | null;
  rawCode: string;
}

export interface TingeeSubscriptionStatusQuery {
  requestId: string;
  subscriptionId: string;
  tokenRef?: string;
}

export type TingeeSubscriptionStatus =
  | 'ACTIVE'
  | 'PENDING'
  | 'INACTIVE'
  | 'UNKNOWN';

export interface TingeeSubscriptionStatusResult {
  subscriptionId: string | null;
  status: TingeeSubscriptionStatus;
  providerStatus: string | null;
  rawCode: string;
}

export interface TingeeTransactionStatusQuery {
  requestId: string;
  subscriptionId?: string;
  tokenRef?: string;
  transactionId?: string;
}

export interface TingeeDeleteSubscriptionRequest {
  requestId: string;
  subscriptionId: string;
  tokenRef?: string;
}

export interface TingeeDeleteSubscriptionResult {
  deleted: boolean;
  rawCode: string;
}

/** Kết quả thu tiền an toàn (không bao giờ tạo lệnh trừ tiền thứ hai mù quáng). */
export interface TingeeSafeChargeResult {
  outcome: 'ACCEPTED' | 'RECONCILED' | 'UNKNOWN';
  transaction: TingeeTransactionResult | null;
  /** true ⇒ không được tạo charge mới cho kỳ này cho tới khi đối soát xong. */
  requiresReconciliation: boolean;
  reconcileAttempted: boolean;
}
