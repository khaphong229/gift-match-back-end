import { Logger } from '@nestjs/common';
import { TingeeConfig } from '../../config/tingee-config.type';
import { TingeeError, TingeeTransportError } from './tingee.errors';
import { TingeeHttpTransport } from './tingee-http.transport';
import { TingeeDirectDebitSigner, TingeeGatewaySigner } from './tingee-signer';
import {
  TINGEE_ENDPOINTS,
  TINGEE_SUCCESS_CODE,
  TingeeBankTransactionItem,
  TingeeCreateLinkRequest,
  TingeeCreateLinkResult,
  TingeeDeleteSubscriptionRequest,
  TingeeDeleteSubscriptionResult,
  TingeeDirectLinkCreateTransferRequest,
  TingeeDirectLinkInquiryRequest,
  TingeeDirectLinkTransferResult,
  TingeeEndpointName,
  TingeeEnvelope,
  TingeeGatewayLinkStatusRequest,
  TingeeGenerateVietQrRequest,
  TingeeGenerateVietQrResult,
  TingeePaymentBillRequest,
  TingeePayoutStatus,
  TingeeRegisterRequest,
  TingeeRegisterResult,
  TingeeSafeChargeResult,
  TingeeSafePayoutResult,
  TingeeSubscriptionStatus,
  TingeeSubscriptionStatusQuery,
  TingeeSubscriptionStatusResult,
  TingeeTransactionPagingRequest,
  TingeeTransactionPagingResult,
  TingeeTransactionResult,
  TingeeTransactionStatus,
  TingeeTransactionStatusQuery,
  TingeeValidateChargeAccountRequest,
  TingeeValidateChargeAccountResult,
} from './tingee.types';

export const TINGEE_CLIENT = Symbol('TINGEE_CLIENT');

export interface TingeeClientOptions {
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  logger?: Pick<Logger, 'warn' | 'error' | 'log'>;
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(obj: JsonObject, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
  }
  return null;
}

function readNumber(obj: JsonObject, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())) {
      return Number(value.trim());
    }
  }
  return null;
}

function isHttpsUrl(value: string | null): value is string {
  if (value === null) {
    return false;
  }
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const DATA_IMAGE_BASE64_PATTERN =
  /^data:image\/(?:png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;
const RAW_PNG_BASE64_PATTERN = /^iVBORw[A-Za-z0-9+/=]+$/;

function normalizeQrImageSource(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const trimmed = value.trim();
  if (isHttpsUrl(trimmed) || DATA_IMAGE_BASE64_PATTERN.test(trimmed)) {
    return trimmed;
  }
  if (RAW_PNG_BASE64_PATTERN.test(trimmed)) {
    return `data:image/png;base64,${trimmed}`;
  }
  return null;
}

const SUCCESS_TX = new Set([
  'SUCCESS',
  'SUCCEEDED',
  'SUCCESSFUL',
  'COMPLETED',
  'PAID',
  'POSTED',
]);
const FAILED_TX = new Set([
  'FAILED',
  'FAIL',
  'FAILURE',
  'REJECTED',
  'CANCELLED',
  'CANCELED',
  'EXPIRED',
  'ERROR',
]);
const PENDING_TX = new Set([
  'PENDING',
  'PROCESSING',
  'IN_PROGRESS',
  'INIT',
  'INITIATED',
  'WAITING',
  'CREATED',
]);

const SUCCEEDED_PAYOUT = new Set([
  'POSTED',
  'SUCCESS',
  'SUCCEEDED',
  'COMPLETED',
  'SETTLED',
]);
const PROCESSING_PAYOUT = new Set([
  'INIT',
  'INITIATED',
  'PENDING',
  'PENDING_APPROVAL',
  'REQUEST_APPROVAL',
  'APPROVED',
  'PROCESSING',
  'IN_PROGRESS',
  'WAITING',
]);
const FAILED_PAYOUT = new Set([
  'REJECTED',
  'FAILED',
  'FAIL',
  'FAILURE',
  'CANCELLED',
  'CANCELED',
  'ERROR',
]);

/**
 * Chuẩn hóa trạng thái giao dịch. CHỈ trạng thái thành công tường minh mới là `SUCCESS`;
 * giá trị lạ ⇒ `UNKNOWN` (không bao giờ suy ra thành công).
 */
export function mapTingeeTransactionStatus(
  raw: string | null,
): TingeeTransactionStatus {
  if (raw === null) {
    return 'UNKNOWN';
  }
  const normalized = raw.trim().toUpperCase();
  if (SUCCESS_TX.has(normalized)) return 'SUCCESS';
  if (FAILED_TX.has(normalized)) return 'FAILED';
  if (PENDING_TX.has(normalized)) return 'PENDING';
  return 'UNKNOWN';
}

/**
 * Chuẩn hóa trạng thái giao dịch Chi hộ Direct Link của Tingee.
 */
export function mapTingeePayoutStatus(raw: string | null): TingeePayoutStatus {
  if (raw === null) {
    return 'UNKNOWN';
  }
  const normalized = raw.trim().toUpperCase();
  if (SUCCEEDED_PAYOUT.has(normalized)) return 'SUCCEEDED';
  if (PROCESSING_PAYOUT.has(normalized)) return 'PROCESSING';
  if (FAILED_PAYOUT.has(normalized)) return 'FAILED';
  return 'UNKNOWN';
}

export function mapTingeeSubscriptionStatus(
  raw: string | null,
): TingeeSubscriptionStatus {
  if (raw === null) {
    return 'UNKNOWN';
  }
  const normalized = raw.trim().toUpperCase();
  if (['ACTIVE', 'ACTIVATED', 'CONFIRMED', 'REGISTERED'].includes(normalized)) {
    return 'ACTIVE';
  }
  if (
    ['PENDING', 'WAITING', 'WAITING_CONFIRM', 'PROCESSING'].includes(normalized)
  ) {
    return 'PENDING';
  }
  if (
    [
      'INACTIVE',
      'CANCELLED',
      'CANCELED',
      'DELETED',
      'EXPIRED',
      'REJECTED',
      'FAILED',
    ].includes(normalized)
  ) {
    return 'INACTIVE';
  }
  return 'UNKNOWN';
}

function assertNonEmpty(value: string | undefined, field: string): void {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Tingee request thiếu ${field}`);
  }
}

function assertPositiveAmount(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error('Tingee amount phải là số nguyên VND dương');
  }
}

/**
 * Client Tingee Open API v1.
 * - Ký HMAC-SHA512 riêng từng kênh, timestamp mới mỗi lần gửi.
 * - HTTP 200 chỉ là thành công khi `code === "00"`.
 * - Retry bounded (mũ lũy thừa) chỉ cho lỗi mạng/timeout/5xx trên endpoint an toàn (`safeToRetry: true`).
 * - `payment-bill` và `direct-link/create-transfer` KHÔNG BAO GIỜ retry mù: kết quả mơ hồ ⇒ đối soát trước.
 * - Không log header/secret/chữ ký/tokenRef/số tài khoản nguồn/URL có query.
 */
export class TingeeClient {
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly logger: Pick<Logger, 'warn' | 'error' | 'log'>;
  private readonly gatewaySigner: TingeeGatewaySigner | null;
  private readonly directDebitSigner: TingeeDirectDebitSigner | null;

  constructor(
    private readonly config: TingeeConfig | undefined,
    private readonly transport: TingeeHttpTransport,
    options: TingeeClientOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.sleep =
      options.sleep ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    this.logger = options.logger ?? new Logger(TingeeClient.name);
    const clientId = config?.configured === true ? config.clientId : null;
    const secret = config?.configured === true ? config.secretToken : null;
    this.gatewaySigner =
      clientId !== null && secret !== null
        ? new TingeeGatewaySigner(clientId, secret)
        : null;
    this.directDebitSigner =
      clientId !== null && secret !== null
        ? new TingeeDirectDebitSigner(clientId, secret)
        : null;
  }

  get isConfigured(): boolean {
    return this.gatewaySigner !== null && this.directDebitSigner !== null;
  }

  get environment(): 'uat' | 'production' | null {
    return this.config?.environment ?? null;
  }

  // ------------------------------------------------ Dynamic VietQR & Gateway

  /**
   * Sinh mã Dynamic VietQR trực tiếp qua `POST /v1/generate-viet-qr` để hiển thị quét QR ngay trên App.
   */
  async generateVietQr(
    req: TingeeGenerateVietQrRequest,
  ): Promise<TingeeGenerateVietQrResult> {
    assertNonEmpty(req.accountNumber, 'accountNumber');
    assertNonEmpty(req.content, 'content');
    if (
      (typeof req.bankName !== 'string' || req.bankName.trim() === '') &&
      (typeof req.bankBin !== 'string' || req.bankBin.trim() === '')
    ) {
      throw new Error('Tingee generateVietQr thiếu bankName hoặc bankBin');
    }
    assertPositiveAmount(req.amount);

    const payload: Record<string, unknown> = {
      accountNumber: req.accountNumber.trim(),
      amount: req.amount,
      content: req.content.trim(),
    };
    if (typeof req.bankName === 'string' && req.bankName.trim() !== '') {
      payload.bankName = req.bankName.trim();
    }
    if (typeof req.bankBin === 'string' && req.bankBin.trim() !== '') {
      payload.bankBin = req.bankBin.trim();
    }

    const envelope = await this.call('generateVietQr', payload);
    const data = isObject(envelope.data) ? envelope.data : {};
    const qrCode = readString(data, 'qrCode', 'emvQr', 'qrData');
    const rawQrImage = readString(
      data,
      'qrCodeImage',
      'qrImage',
      'qrCodeUrl',
      'qrUrl',
    );
    const qrCodeImage = normalizeQrImageSource(rawQrImage);
    const qrAccount = readString(
      data,
      'qrAccount',
      'vaAccountNumber',
      'accountNumber',
    );
    const referenceLabelCode = readString(
      data,
      'referenceLabelCode',
      'referenceCode',
    );

    if (qrCode === null && qrCodeImage === null) {
      throw new TingeeError({
        kind: 'INVALID_RESPONSE',
        endpoint: 'generateVietQr',
        httpStatus: 200,
        providerCode: envelope.code,
      });
    }

    return {
      qrCode,
      qrCodeImage,
      qrAccount,
      referenceLabelCode,
      rawCode: envelope.code,
    };
  }

  async createPaymentLink(
    req: TingeeCreateLinkRequest,
  ): Promise<TingeeCreateLinkResult> {
    assertNonEmpty(req.requestId, 'requestId');
    assertNonEmpty(req.orderId, 'orderId');
    assertPositiveAmount(req.amount);
    const envelope = await this.call('gatewayCreateLink', {
      requestId: req.requestId,
      orderId: req.orderId,
      amount: req.amount,
      description: req.description,
      returnUrl: req.returnUrl,
      cancelUrl: req.cancelUrl,
    });
    const data = envelope.data;
    let checkoutUrl: string | null = null;
    let qrCodeUrl: string | null = null;
    let providerRef: string | null = null;
    if (typeof data === 'string') {
      checkoutUrl = data.trim();
    } else if (isObject(data)) {
      checkoutUrl = readString(
        data,
        'checkoutUrl',
        'paymentUrl',
        'url',
        'link',
      );
      qrCodeUrl = readString(data, 'qrCodeUrl', 'qrCode', 'qrUrl');
      providerRef = readString(data, 'paymentId', 'id', 'transactionId');
    }
    if (!isHttpsUrl(checkoutUrl)) {
      throw new TingeeError({
        kind: 'INVALID_RESPONSE',
        endpoint: 'gatewayCreateLink',
        httpStatus: 200,
        providerCode: envelope.code,
      });
    }
    return { checkoutUrl, qrCodeUrl, providerRef, rawCode: envelope.code };
  }

  async getGatewayLinkStatus(
    req: TingeeGatewayLinkStatusRequest,
  ): Promise<TingeeTransactionResult> {
    assertNonEmpty(req.requestId, 'requestId');
    assertNonEmpty(req.orderId, 'orderId');
    const envelope = await this.call('gatewayGetLinkStatus', {
      requestId: req.requestId,
      orderId: req.orderId,
    });
    return this.toTransaction(envelope, req.requestId);
  }

  /**
   * Tra cứu lịch sử giao dịch ngân hàng qua `POST /v1/transaction/get-paging` để đối soát VietQR.
   */
  async getTransactionPaging(
    req: TingeeTransactionPagingRequest,
  ): Promise<TingeeTransactionPagingResult> {
    assertNonEmpty(req.startTime, 'startTime');
    assertNonEmpty(req.endTime, 'endTime');
    const payload: Record<string, unknown> = {
      startTime: req.startTime.trim(),
      endTime: req.endTime.trim(),
      maxResultCount: req.maxResultCount ?? 20,
      skipCount: req.skipCount ?? 0,
    };
    if (typeof req.filter === 'string' && req.filter.trim() !== '') {
      payload.filter = req.filter.trim();
    }
    if (typeof req.bankBin === 'string' && req.bankBin.trim() !== '') {
      payload.bankBin = req.bankBin.trim();
    }
    if (typeof req.bankName === 'string' && req.bankName.trim() !== '') {
      payload.bankName = req.bankName.trim();
    }
    if (
      typeof req.accountNumber === 'string' &&
      req.accountNumber.trim() !== ''
    ) {
      payload.accountNumber = req.accountNumber.trim();
    }
    if (
      Array.isArray(req.vaAccountNumbers) &&
      req.vaAccountNumbers.length > 0
    ) {
      payload.vaAccountNumbers = req.vaAccountNumbers;
    }

    const envelope = await this.call('transactionGetPaging', payload);
    const data = isObject(envelope.data) ? envelope.data : {};
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const items: TingeeBankTransactionItem[] = rawItems
      .filter((entry): entry is JsonObject => isObject(entry))
      .map((entry) => ({
        transactionId: readString(entry, 'transactionId', 'id'),
        code: readString(entry, 'code', 'transactionCode'),
        amount: readNumber(entry, 'amount'),
        type: readString(entry, 'type'),
        content: readString(entry, 'content', 'description'),
        currency: readString(entry, 'currency'),
        accountNumber: readString(entry, 'accountNumber'),
        vaAccountNumber: readString(entry, 'vaAccountNumber'),
        bankBin: readString(entry, 'bankBin'),
        transactionDate: readString(entry, 'transactionDate'),
      }));

    return {
      totalCount: readNumber(data, 'totalCount') ?? items.length,
      items,
      rawCode: envelope.code,
    };
  }

  // ------------------------------------------------------------- Direct Debit

  async registerDirectDebit(
    req: TingeeRegisterRequest,
  ): Promise<TingeeRegisterResult> {
    assertNonEmpty(req.requestId, 'requestId');
    const payload: Record<string, unknown> = {
      requestId: req.requestId.trim(),
      bankBin: req.bankBin,
      phone: req.phone,
      accountName: req.accountName,
      email: req.email,
      returnUrl: req.returnUrl,
      isSandbox: req.isSandbox,
      partnerCode: req.partnerCode,
      serviceProviderName: req.serviceProviderName,
      customerId: req.customerId,
      description: req.description,
    };
    const envelope = await this.call('directDebitRegister', payload);
    if (typeof envelope.data === 'string') {
      const trimmedUrl = envelope.data.trim();
      return {
        subscriptionId: null,
        confirmId: null,
        redirectUrl: isHttpsUrl(trimmedUrl) ? trimmedUrl : null,
        rawCode: envelope.code,
      };
    }
    const data = isObject(envelope.data) ? envelope.data : {};
    const redirectUrl = readString(
      data,
      'redirectUrl',
      'confirmUrl',
      'url',
      'authorizationUrl',
    );
    return {
      subscriptionId: readString(data, 'subscriptionId'),
      confirmId: readString(data, 'confirmId'),
      redirectUrl: isHttpsUrl(redirectUrl) ? redirectUrl : null,
      rawCode: envelope.code,
    };
  }

  /** Gửi đúng MỘT lệnh payment-bill (không retry). Dùng `chargePaymentBillSafely` cho luồng thu. */
  async paymentBill(
    req: TingeePaymentBillRequest,
  ): Promise<TingeeTransactionResult> {
    assertNonEmpty(req.requestId, 'requestId');
    assertNonEmpty(req.subscriptionId, 'subscriptionId');
    assertNonEmpty(req.tokenRef, 'tokenRef');
    assertPositiveAmount(req.amount);
    const envelope = await this.call('directDebitPaymentBill', {
      requestId: req.requestId,
      subscriptionId: req.subscriptionId,
      tokenRef: req.tokenRef,
      amount: req.amount,
      description: req.description,
      partnerCode: req.partnerCode,
      serviceProviderName: req.serviceProviderName,
      returnUrl: req.returnUrl,
    });
    return this.toTransaction(envelope, req.requestId);
  }

  async getSubscriptionStatus(
    query: TingeeSubscriptionStatusQuery,
  ): Promise<TingeeSubscriptionStatusResult> {
    assertNonEmpty(query.requestId, 'requestId');
    assertNonEmpty(query.subscriptionId, 'subscriptionId');
    const envelope = await this.call('directDebitSubscriptionStatus', {
      requestId: query.requestId,
      subscriptionId: query.subscriptionId,
      tokenRef: query.tokenRef,
    });
    const data = isObject(envelope.data) ? envelope.data : {};
    const providerStatus = readString(data, 'status', 'subscriptionStatus');
    return {
      subscriptionId: readString(data, 'subscriptionId'),
      status: mapTingeeSubscriptionStatus(providerStatus),
      providerStatus,
      rawCode: envelope.code,
    };
  }

  async getTransactionStatus(
    query: TingeeTransactionStatusQuery,
  ): Promise<TingeeTransactionResult> {
    assertNonEmpty(query.requestId, 'requestId');
    const envelope = await this.call('directDebitTransactionStatus', {
      requestId: query.requestId,
      transactionId: query.transactionId,
      subscriptionId: query.subscriptionId,
      tokenRef: query.tokenRef,
    });
    return this.toTransaction(envelope, query.requestId);
  }

  async deleteSubscription(
    req: TingeeDeleteSubscriptionRequest,
  ): Promise<TingeeDeleteSubscriptionResult> {
    assertNonEmpty(req.requestId, 'requestId');
    assertNonEmpty(req.subscriptionId, 'subscriptionId');
    const envelope = await this.call('directDebitDeleteSubscription', {
      requestId: req.requestId,
      subscriptionId: req.subscriptionId,
      tokenRef: req.tokenRef,
      returnUrl: req.returnUrl,
    });
    return { deleted: true, rawCode: envelope.code };
  }

  /**
   * Thu tiền an toàn:
   * 1. Gửi payment-bill đúng 1 lần.
   * 2. Lỗi xác định (4xx / business) ⇒ ném lỗi (provider đã từ chối, chưa trừ tiền).
   * 3. Lỗi mơ hồ (timeout/mạng/5xx/body sai) ⇒ đối soát `get-transaction-status` theo requestId
   *    TRƯỚC mọi retry. Không bao giờ tự gửi payment-bill lần 2.
   * 4. Đối soát không được ⇒ `UNKNOWN` + `requiresReconciliation=true` (chặn charge mới cho kỳ).
   */
  async chargePaymentBillSafely(
    req: TingeePaymentBillRequest,
  ): Promise<TingeeSafeChargeResult> {
    try {
      const tx = this.guardAmount(await this.paymentBill(req), req.amount);
      return {
        outcome: 'ACCEPTED',
        transaction: tx,
        requiresReconciliation:
          tx.status === 'PENDING' || tx.status === 'UNKNOWN',
        reconcileAttempted: false,
      };
    } catch (error: unknown) {
      if (!(error instanceof TingeeError) || !error.outcomeUnknown) {
        throw error;
      }
      this.logger.warn(
        `Tingee payment-bill requestId=${req.requestId} kết quả mơ hồ (${error.kind}); đối soát trước khi retry.`,
      );
    }

    try {
      const reconciled = this.guardAmount(
        await this.getTransactionStatus({
          requestId: req.requestId,
          subscriptionId: req.subscriptionId,
          tokenRef: req.tokenRef,
        }),
        req.amount,
      );
      return {
        outcome: 'RECONCILED',
        transaction: reconciled,
        requiresReconciliation:
          reconciled.status === 'PENDING' || reconciled.status === 'UNKNOWN',
        reconcileAttempted: true,
      };
    } catch (error: unknown) {
      this.logger.error(
        `Tingee đối soát requestId=${req.requestId} thất bại (${error instanceof TingeeError ? error.kind : 'UNEXPECTED'}); chặn charge mới cho tới khi đối soát xong.`,
      );
      return {
        outcome: 'UNKNOWN',
        transaction: null,
        requiresReconciliation: true,
        reconcileAttempted: true,
      };
    }
  }

  // ------------------------------------------------ Direct Link (Chi hộ Payout)

  /**
   * Gửi đúng MỘT lệnh chi hộ Direct Link (`POST /v1/direct-link/create-transfer`, `safeToRetry = false`).
   * Luồng nghiệp vụ nên gọi `transferSafely` để tự động đối soát khi lỗi mạng/timeout.
   */
  async directLinkCreateTransfer(
    req: TingeeDirectLinkCreateTransferRequest,
  ): Promise<TingeeDirectLinkTransferResult> {
    assertNonEmpty(req.requestId, 'requestId');
    assertNonEmpty(req.bankBin, 'bankBin');
    assertNonEmpty(req.debitAccountNumber, 'debitAccountNumber');
    assertNonEmpty(req.beneficiaryBankBin, 'beneficiaryBankBin');
    assertNonEmpty(req.beneficiaryAccountNumber, 'beneficiaryAccountNumber');
    assertNonEmpty(req.beneficiaryAccountName, 'beneficiaryAccountName');
    assertNonEmpty(req.content, 'content');
    assertPositiveAmount(req.amount);

    const envelope = await this.call('directLinkCreateTransfer', {
      requestId: req.requestId.trim(),
      bankBin: req.bankBin.trim(),
      debitAccountNumber: req.debitAccountNumber.trim(),
      beneficiaryBankBin: req.beneficiaryBankBin.trim(),
      accountNumber: req.beneficiaryAccountNumber.trim(),
      accountName: req.beneficiaryAccountName.trim(),
      amount: req.amount,
      content: req.content.trim(),
      transferList: [
        {
          requestId: req.requestId.trim(),
          bankBin: req.beneficiaryBankBin.trim(),
          accountNumber: req.beneficiaryAccountNumber.trim(),
          accountName: req.beneficiaryAccountName.trim(),
          amount: req.amount,
          content: req.content.trim(),
        },
      ],
    });
    return this.toDirectLinkTransfer(envelope, req.requestId);
  }

  /**
   * Truy vấn trạng thái giao dịch chi hộ Direct Link (`POST /v1/direct-link/transaction-inquiry`, `safeToRetry = true`).
   */
  async directLinkTransactionInquiry(
    req: TingeeDirectLinkInquiryRequest,
  ): Promise<TingeeDirectLinkTransferResult> {
    assertNonEmpty(req.requestId, 'requestId');
    assertNonEmpty(req.originalRequestId, 'originalRequestId');
    assertNonEmpty(req.bankBin, 'bankBin');
    assertNonEmpty(req.debitAccountNumber, 'debitAccountNumber');

    const payload: Record<string, unknown> = {
      requestId: req.requestId.trim(),
      originalRequestId: req.originalRequestId.trim(),
      referenceRequestId: req.originalRequestId.trim(),
      bankBin: req.bankBin.trim(),
      debitAccountNumber: req.debitAccountNumber.trim(),
    };
    if (
      typeof req.transactionId === 'string' &&
      req.transactionId.trim() !== ''
    ) {
      payload.transactionId = req.transactionId.trim();
    }

    const envelope = await this.call('directLinkTransactionInquiry', payload);
    return this.toDirectLinkTransfer(envelope, req.originalRequestId);
  }

  /**
   * Tra cứu / xác thực thông tin tài khoản ngân hàng qua Tingee Direct Link
   * (`POST /v1/direct-link/financial-utility/validate-charge-account`, `safeToRetry = true`).
   * Tuyệt đối không ghi log số tài khoản plaintext.
   */
  async directLinkValidateChargeAccount(
    req: TingeeValidateChargeAccountRequest,
  ): Promise<TingeeValidateChargeAccountResult> {
    assertNonEmpty(req.bankBin, 'bankBin');
    assertNonEmpty(req.accountNumber, 'accountNumber');

    const payload: Record<string, unknown> = {
      bankBin: req.bankBin.trim(),
      accountNumber: req.accountNumber.trim(),
    };
    if (typeof req.cif === 'string' && req.cif.trim() !== '') {
      payload.cif = req.cif.trim();
    }

    const envelope = await this.call(
      'directLinkValidateChargeAccount',
      payload,
    );
    let accountName: string | null = null;
    let responseBankBin: string | null = null;

    if (typeof envelope.data === 'string' && envelope.data.trim() !== '') {
      accountName = envelope.data.trim();
    } else if (isObject(envelope.data)) {
      accountName = readString(
        envelope.data,
        'accountName',
        'accountHolderName',
        'beneficiaryAccountName',
        'ownerName',
        'customerName',
        'fullName',
        'name',
      );
      responseBankBin = readString(envelope.data, 'bankBin', 'bankBIN', 'bin');
    }

    return {
      accountName,
      bankBin: responseBankBin ?? req.bankBin.trim(),
      rawCode: envelope.code,
      rawMessage: envelope.message,
    };
  }

  /**
   * Chi hộ an toàn:
   * 1. Gửi `create-transfer` đúng 1 lần duy nhất.
   * 2. Lỗi xác định (`BUSINESS` / `HTTP_4XX`) ⇒ ném lỗi (chưa trích nợ tài khoản nguồn).
   * 3. Lỗi mơ hồ (`TIMEOUT` / `NETWORK` / `HTTP_5XX` / `INVALID_RESPONSE`) ⇒ TUYỆT ĐỐI KHÔNG gửi lại `create-transfer`,
   *    chuyển sang truy vấn `transaction-inquiry` ngay để xác minh kết quả.
   */
  async transferSafely(
    req: TingeeDirectLinkCreateTransferRequest,
  ): Promise<TingeeSafePayoutResult> {
    try {
      const transfer = this.guardPayoutAmount(
        await this.directLinkCreateTransfer(req),
        req.amount,
      );
      return {
        outcome: 'ACCEPTED',
        transfer,
        requiresReconciliation:
          transfer.status === 'PROCESSING' || transfer.status === 'UNKNOWN',
        reconcileAttempted: false,
      };
    } catch (error: unknown) {
      if (!(error instanceof TingeeError) || !error.outcomeUnknown) {
        throw error;
      }
      this.logger.warn(
        `Tingee create-transfer requestId=${req.requestId} kết quả mơ hồ (${error.kind}); chuyển sang transaction-inquiry (không gọi lại create-transfer).`,
      );
    }

    try {
      const reconciled = this.guardPayoutAmount(
        await this.directLinkTransactionInquiry({
          requestId: `${req.requestId}_inq`,
          originalRequestId: req.requestId,
          bankBin: req.bankBin,
          debitAccountNumber: req.debitAccountNumber,
        }),
        req.amount,
      );
      return {
        outcome: 'RECONCILED',
        transfer: reconciled,
        requiresReconciliation:
          reconciled.status === 'PROCESSING' || reconciled.status === 'UNKNOWN',
        reconcileAttempted: true,
      };
    } catch (error: unknown) {
      this.logger.error(
        `Tingee đối soát chi hộ requestId=${req.requestId} thất bại (${error instanceof TingeeError ? error.kind : 'UNEXPECTED'}); giữ trạng thái chờ đối soát nền.`,
      );
      return {
        outcome: 'UNKNOWN',
        transfer: null,
        requiresReconciliation: true,
        reconcileAttempted: true,
      };
    }
  }

  // ---------------------------------------------------------------- internals

  /** Xóa secret/client id/tài khoản nguồn nếu provider vô tình echo lại trong message. */
  private scrub(text: string): string {
    let result = text;
    const secret = this.config?.secretToken?.reveal() ?? null;
    const debitAcc = this.config?.payout?.debitAccountNumber?.reveal() ?? null;
    for (const sensitive of [secret, debitAcc, this.config?.clientId ?? null]) {
      if (sensitive !== null && sensitive.length > 0) {
        result = result.split(sensitive).join('[REDACTED]');
      }
    }
    return result;
  }

  private guardAmount(
    tx: TingeeTransactionResult,
    expectedAmount: number,
  ): TingeeTransactionResult {
    if (tx.amount !== null && tx.amount !== expectedAmount) {
      this.logger.error(
        `Tingee giao dịch requestId=${tx.requestId ?? 'n/a'} lệch số tiền; không chấp nhận là SUCCESS.`,
      );
      return { ...tx, status: 'UNKNOWN' };
    }
    return tx;
  }

  private guardPayoutAmount(
    tx: TingeeDirectLinkTransferResult,
    expectedAmount: number,
  ): TingeeDirectLinkTransferResult {
    if (tx.amount !== null && tx.amount !== expectedAmount) {
      this.logger.error(
        `Tingee chi hộ requestId=${tx.requestId} lệch số tiền; giữ trạng thái UNKNOWN để kiểm tra đối soát.`,
      );
      return { ...tx, status: 'UNKNOWN' };
    }
    return tx;
  }

  private toTransaction(
    envelope: TingeeEnvelope<unknown>,
    requestId: string,
  ): TingeeTransactionResult {
    const data = isObject(envelope.data) ? envelope.data : {};
    const providerStatus = readString(
      data,
      'status',
      'transactionStatus',
      'paymentStatus',
    );
    return {
      transactionId: readString(data, 'transactionId', 'transactionCode', 'id'),
      requestId: readString(data, 'requestId', 'orderId') ?? requestId,
      status: mapTingeeTransactionStatus(providerStatus),
      providerStatus,
      amount: readNumber(data, 'amount', 'paidAmount'),
      rawCode: envelope.code,
    };
  }

  private toDirectLinkTransfer(
    envelope: TingeeEnvelope<unknown>,
    fallbackRequestId: string,
  ): TingeeDirectLinkTransferResult {
    const rawData = isObject(envelope.data) ? envelope.data : {};
    const listCandidate = Array.isArray(rawData.transferList)
      ? rawData.transferList[0]
      : Array.isArray(rawData.records)
        ? rawData.records[0]
        : null;
    const item = isObject(listCandidate) ? listCandidate : rawData;
    const providerStatus =
      readString(item, 'status', 'transferStatus', 'transactionStatus') ??
      readString(rawData, 'status', 'transferStatus', 'transactionStatus');
    const transactionId =
      readString(item, 'transactionId', 'transactionCode', 'ftCode', 'id') ??
      readString(rawData, 'transactionId', 'transactionCode', 'ftCode', 'id');
    const requestId =
      readString(item, 'requestId', 'originalRequestId') ??
      readString(rawData, 'requestId', 'originalRequestId') ??
      fallbackRequestId;
    const amount = readNumber(item, 'amount') ?? readNumber(rawData, 'amount');

    return {
      requestId,
      transactionId,
      status: mapTingeePayoutStatus(providerStatus),
      providerStatus,
      amount,
      rawCode: envelope.code,
    };
  }

  private buildUrl(
    name: TingeeEndpointName,
    query: Record<string, unknown> | null,
  ): string {
    const config = this.config;
    if (!config) {
      throw new TingeeError({ kind: 'NOT_CONFIGURED', endpoint: name });
    }
    const url = new URL(TINGEE_ENDPOINTS[name].path, config.baseUrl);
    if (
      url.protocol !== 'https:' ||
      !config.allowedHosts.includes(url.hostname.toLowerCase())
    ) {
      throw new TingeeError({ kind: 'UNSAFE_URL', endpoint: name });
    }
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null) {
          url.searchParams.set(key, String(value));
        }
      }
    }
    return url.toString();
  }

  private async call(
    name: TingeeEndpointName,
    payload: Record<string, unknown>,
  ): Promise<TingeeEnvelope<unknown>> {
    const spec = TINGEE_ENDPOINTS[name];
    const signer =
      spec.channel === 'DIRECT_DEBIT'
        ? this.directDebitSigner
        : this.gatewaySigner;
    if (!this.config || signer === null) {
      throw new TingeeError({ kind: 'NOT_CONFIGURED', endpoint: name });
    }
    const isGet = spec.method === 'GET';
    const url = this.buildUrl(name, isGet ? payload : null);
    const maxAttempts = spec.safeToRetry ? 1 + this.config.maxRetries : 1;

    let attempt = 0;
    for (;;) {
      attempt += 1;
      // Ký lại mỗi lần gửi ⇒ timestamp mới, không replay chữ ký cũ.
      const signed = signer.sign({
        method: spec.method,
        body: isGet ? null : payload,
        now: this.now(),
      });
      try {
        const response = await this.sendOnce(
          name,
          url,
          signed.headers,
          signed.bodyText,
        );
        return this.parseEnvelope(name, response.status, response.bodyText);
      } catch (error: unknown) {
        const tingeeError =
          error instanceof TingeeError
            ? error
            : new TingeeError({ kind: 'NETWORK', endpoint: name });
        if (tingeeError.retryable && attempt < maxAttempts) {
          const delay = this.config.retryBaseDelayMs * 2 ** (attempt - 1);
          this.logger.warn(
            `Tingee ${name} lỗi ${tingeeError.kind} lần ${attempt}/${maxAttempts}; thử lại sau ${delay}ms.`,
          );
          await this.sleep(delay);
          continue;
        }
        throw tingeeError.withAttempts(attempt);
      }
    }
  }

  private async sendOnce(
    name: TingeeEndpointName,
    url: string,
    headers: Record<string, string>,
    bodyText: string | null,
  ): Promise<{ status: number; bodyText: string }> {
    try {
      return await this.transport.send({
        method: TINGEE_ENDPOINTS[name].method,
        url,
        headers,
        bodyText,
        timeoutMs: this.config?.timeoutMs ?? 10000,
      });
    } catch (error: unknown) {
      const kind =
        error instanceof TingeeTransportError ? error.kind : 'NETWORK';
      throw new TingeeError({ kind, endpoint: name });
    }
  }

  private parseEnvelope(
    name: TingeeEndpointName,
    status: number,
    bodyText: string,
  ): TingeeEnvelope<unknown> {
    let parsed: unknown = null;
    try {
      parsed =
        bodyText.trim() === '' ? null : (JSON.parse(bodyText) as unknown);
    } catch {
      parsed = null;
    }
    const body = isObject(parsed) ? parsed : null;
    const code =
      body !== null && typeof body.code === 'string' ? body.code : null;
    const message =
      body !== null && typeof body.message === 'string'
        ? this.scrub(body.message)
        : null;

    if (status >= 500) {
      throw new TingeeError({
        kind: 'HTTP_5XX',
        endpoint: name,
        httpStatus: status,
        providerCode: code,
        providerMessage: message,
      });
    }
    if (status >= 400) {
      throw new TingeeError({
        kind: 'HTTP_4XX',
        endpoint: name,
        httpStatus: status,
        providerCode: code,
        providerMessage: message,
      });
    }
    if (status < 200 || status >= 300 || body === null || code === null) {
      throw new TingeeError({
        kind: 'INVALID_RESPONSE',
        endpoint: name,
        httpStatus: status,
      });
    }
    if (code !== TINGEE_SUCCESS_CODE) {
      throw new TingeeError({
        kind: 'BUSINESS',
        endpoint: name,
        httpStatus: status,
        providerCode: code,
        providerMessage: message,
      });
    }
    return {
      code,
      message: message ?? '',
      data: body.data,
    };
  }
}
