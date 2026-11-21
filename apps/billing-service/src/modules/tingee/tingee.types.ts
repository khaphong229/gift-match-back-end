/**
 * Endpoint Tingee Open API v1 (theo tài liệu chính thức Tingee Open API).
 * Tách rõ 3 kênh:
 * - GATEWAY: tạo link thanh toán & sinh mã Dynamic VietQR.
 * - DIRECT_DEBIT: đăng ký ủy quyền trích nợ, thu tiền theo hóa đơn, tra cứu, hủy.
 * - PAYOUT: chi hộ tự động Direct Link (chuyển khoản ngân hàng 24/7 & truy vấn trạng thái).
 */
export type TingeeChannel = 'GATEWAY' | 'DIRECT_DEBIT' | 'PAYOUT';
export type TingeeHttpMethod = 'GET' | 'POST' | 'DELETE';

export interface TingeeEndpointSpec {
  readonly channel: TingeeChannel;
  readonly method: TingeeHttpMethod;
  readonly path: string;
  /** true nếu gửi lại cùng request không thể gây trừ tiền / chuyển tiền lần 2. */
  readonly safeToRetry: boolean;
}

export const TINGEE_ENDPOINTS = {
  generateVietQr: {
    channel: 'GATEWAY',
    method: 'POST',
    path: '/v1/generate-viet-qr',
    // Sinh mã QR động chỉ đọc/tạo chuỗi QR, không trừ tiền.
    safeToRetry: true,
  },
  transactionGetPaging: {
    channel: 'GATEWAY',
    method: 'POST',
    path: '/v1/transaction/get-paging',
    // Chỉ đọc danh sách giao dịch ngân hàng để đối soát VietQR.
    safeToRetry: true,
  },
  gatewayCreateLink: {
    channel: 'GATEWAY',
    method: 'POST',
    path: '/v1/payment-gateway/create-link',
    // Tạo link không trừ tiền; gửi lại cùng requestId/orderId.
    safeToRetry: true,
  },
  gatewayGetLinkStatus: {
    channel: 'GATEWAY',
    method: 'POST',
    path: '/v1/payment-gateway/get-link-status',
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
  directLinkCreateTransfer: {
    channel: 'PAYOUT',
    method: 'POST',
    path: '/v1/direct-link/create-transfer',
    // CHI HỘ CHUYỂN TIỀN THẬT ⇒ tuyệt đối không retry mù; bắt buộc đối soát transaction-inquiry!
    safeToRetry: false,
  },
  directLinkTransactionInquiry: {
    channel: 'PAYOUT',
    method: 'POST',
    path: '/v1/direct-link/transaction-inquiry',
    safeToRetry: true,
  },
  directLinkValidateChargeAccount: {
    channel: 'PAYOUT',
    method: 'POST',
    path: '/v1/direct-link/financial-utility/validate-charge-account',
    // Chỉ tra cứu/xác thực thông tin tài khoản ngân hàng, không chuyển tiền.
    safeToRetry: true,
  },
} as const satisfies Record<string, TingeeEndpointSpec>;

export type TingeeEndpointName = keyof typeof TINGEE_ENDPOINTS;

/** Mã thành công nghiệp vụ của Tingee (HTTP 200 KHÔNG đồng nghĩa thành công). */
export const TINGEE_SUCCESS_CODE = '00';

export const TINGEE_HEADER_CLIENT_ID = 'x-client-id';
export const TINGEE_HEADER_TIMESTAMP = 'x-request-timestamp';
export const TINGEE_HEADER_SIGNATURE = 'x-signature';
export const TINGEE_HEADER_REQUEST_ID = 'x-request-id';
export const TINGEE_HEADER_WEBHOOK_TYPE = 'webhook-type';
export const TINGEE_WEBHOOK_TYPE_URL_VALIDATION = 'url-validation';

/** Phản hồi chuẩn cho challenge xác thực URL webhook Tingee (`HMAC-SHA256` hex). */
export interface TingeeUrlValidationResponse {
  plainToken: string;
  encryptedToken: string;
}

/** Envelope chuẩn: `{ code, message, data }`. */
export interface TingeeEnvelope<T> {
  code: string;
  message: string;
  data: T;
}

// ---------- Dynamic VietQR & Gateway ----------
export interface TingeeGenerateVietQrRequest {
  requestId?: string;
  bankName?: string;
  bankBin?: string;
  accountNumber: string;
  amount: number;
  content: string;
}

export interface TingeeGenerateVietQrResult {
  qrCode: string | null;
  qrCodeImage: string | null;
  qrAccount: string | null;
  referenceLabelCode: string | null;
  rawCode: string;
}

export interface TingeeTransactionPagingRequest {
  startTime: string;
  endTime: string;
  filter?: string;
  bankBin?: string;
  bankName?: string;
  accountNumber?: string;
  vaAccountNumbers?: string[];
  maxResultCount?: number;
  skipCount?: number;
}

export interface TingeeBankTransactionItem {
  transactionId: string | null;
  code: string | null;
  amount: number | null;
  type: string | null;
  content: string | null;
  currency: string | null;
  accountNumber: string | null;
  vaAccountNumber: string | null;
  bankBin: string | null;
  transactionDate: string | null;
}

export interface TingeeTransactionPagingResult {
  totalCount: number;
  items: TingeeBankTransactionItem[];
  rawCode: string;
}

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

export interface TingeeGatewayLinkStatusRequest {
  requestId: string;
  orderId: string;
}

// ---------- Direct Debit ----------
export interface TingeeRegisterRequest {
  requestId: string;
  bankBin?: string;
  phone?: string;
  accountName?: string;
  email?: string;
  returnUrl?: string;
  isSandbox?: boolean;
  /** Trường tương thích ngược với unit tests legacy. */
  partnerCode?: string;
  serviceProviderName?: string;
  customerId?: string;
  description?: string;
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
  returnUrl?: string;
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

// ---------- Direct Link (Chi hộ / Payout) ----------
export type TingeePayoutStatus =
  | 'SUCCEEDED'
  | 'PROCESSING'
  | 'FAILED'
  | 'UNKNOWN';

export interface TingeeDirectLinkCreateTransferRequest {
  requestId: string;
  bankBin: string;
  debitAccountNumber: string;
  beneficiaryBankBin: string;
  beneficiaryAccountNumber: string;
  beneficiaryAccountName: string;
  amount: number;
  content: string;
}

export interface TingeeDirectLinkInquiryRequest {
  requestId: string;
  originalRequestId: string;
  bankBin: string;
  debitAccountNumber: string;
  transactionId?: string | null;
}

export interface TingeeDirectLinkTransferResult {
  requestId: string;
  transactionId: string | null;
  status: TingeePayoutStatus;
  providerStatus: string | null;
  amount: number | null;
  rawCode: string;
}

/** Kết quả chi hộ an toàn (không bao giờ gửi lại create-transfer khi lỗi mạng/timeout). */
export interface TingeeSafePayoutResult {
  outcome: 'ACCEPTED' | 'RECONCILED' | 'UNKNOWN';
  transfer: TingeeDirectLinkTransferResult | null;
  requiresReconciliation: boolean;
  reconcileAttempted: boolean;
}

export interface TingeeValidateChargeAccountRequest {
  bankBin: string;
  accountNumber: string;
  cif?: string;
}

export interface TingeeValidateChargeAccountResult {
  accountName: string | null;
  bankBin: string | null;
  rawCode: string;
  rawMessage: string;
}
