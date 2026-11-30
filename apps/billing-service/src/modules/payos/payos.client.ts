import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PayosConfig, PayosSecret } from '../../config/payos-config.type';
import {
  PAYOS_HTTP_TRANSPORT,
  PayosHttpTransport,
} from './payos-http.transport';
import {
  computePayosPaymentRequestSignature,
  computePayosPayoutSignature,
} from './payos-signer';
import { PayosError, PayosTransportError } from './payos.errors';
import {
  NormalizedPayosPayoutState,
  PayosChannel,
  PayosCreatePaymentRequestInput,
  PayosCreatePayoutInput,
  PayosEndpointName,
  PayosEnvelope,
  PayosHttpMethod,
  PayosPaymentInfoData,
  PayosPaymentLinkData,
  PayosPayoutData,
  PayosPayoutInquiryResult,
  PayosPayoutTransactionItem,
} from './payos.types';

export const PAYOS_CLIENT = Symbol('PAYOS_CLIENT');

const PAYOS_SUCCESS_CODES = new Set(['00', '0']);
const MAX_BACKOFF_DELAY_MS = 10000;

interface PayosChannelCredentials {
  clientId: string;
  apiKey: PayosSecret;
  checksumKey: PayosSecret;
}

interface PayosRequestOptions {
  endpoint: PayosEndpointName;
  channel: PayosChannel;
  method: PayosHttpMethod;
  path: string;
  body?: Record<string, unknown> | null;
  extraHeaders?: Record<string, string>;
  /** Chỉ retry khi endpoint an toàn (đọc/đối soát) — không retry tạo lệnh chi hộ hay tạo đơn. */
  safeToRetry: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeStringOrNull(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeNumberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseDateOrNull(value: unknown): Date | null {
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }
  const raw = value.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(raw)
    ? `${raw.replace(' ', 'T')}+07:00`
    : raw;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function normalizePayosPayoutState(
  rawState: unknown,
): NormalizedPayosPayoutState {
  if (typeof rawState !== 'string' || rawState.trim() === '') {
    return 'UNKNOWN';
  }
  const normalized = rawState.trim().toUpperCase();
  if (
    normalized === 'SUCCEEDED' ||
    normalized === 'SUCCESS' ||
    normalized === 'COMPLETED' ||
    normalized === 'PAID'
  ) {
    return 'SUCCEEDED';
  }
  if (
    normalized === 'FAILED' ||
    normalized === 'FAIL' ||
    normalized === 'CANCELLED' ||
    normalized === 'CANCELED' ||
    normalized === 'REJECTED' ||
    normalized === 'ERROR'
  ) {
    return 'FAILED';
  }
  if (
    normalized === 'PROCESSING' ||
    normalized === 'PENDING' ||
    normalized === 'PENDING_APPROVAL' ||
    normalized === 'APPROVED' ||
    normalized === 'PARTIAL' ||
    normalized === 'DRAFTING' ||
    normalized === 'IN_PROGRESS'
  ) {
    return 'PROCESSING';
  }
  return 'UNKNOWN';
}

export function extractNormalizedPayoutFromPayosData(
  payout: PayosPayoutData | Record<string, unknown>,
): PayosPayoutInquiryResult {
  const record = payout as Record<string, unknown>;
  const transactionsRaw = Array.isArray(record.transactions)
    ? (record.transactions as PayosPayoutTransactionItem[])
    : [];
  const firstTx = transactionsRaw[0] ?? null;

  const txState = normalizePayosPayoutState(firstTx?.state);
  const topState = normalizePayosPayoutState(
    record.approvalState ?? record.status,
  );
  const status: NormalizedPayosPayoutState =
    txState !== 'UNKNOWN' ? txState : topState;

  const payoutId =
    normalizeStringOrNull(record.id) ?? normalizeStringOrNull(firstTx?.id);
  const referenceId =
    normalizeStringOrNull(record.referenceId) ??
    normalizeStringOrNull(firstTx?.referenceId);
  const providerTxId =
    normalizeStringOrNull(firstTx?.reference) ??
    normalizeStringOrNull(firstTx?.id) ??
    payoutId;
  const amount = normalizeNumberOrNull(firstTx?.amount ?? record.amount);
  const errorCode =
    normalizeStringOrNull(firstTx?.errorCode) ??
    normalizeStringOrNull(record.errorCode);
  const errorMessage =
    normalizeStringOrNull(firstTx?.errorMessage) ??
    normalizeStringOrNull(record.errorMessage);
  const completedAt =
    status === 'SUCCEEDED' || status === 'FAILED'
      ? (parseDateOrNull(firstTx?.transactionDatetime ?? record.updatedAt) ??
        new Date())
      : null;

  return {
    found: true,
    status,
    payoutId,
    referenceId,
    providerTxId,
    amount,
    errorCode,
    errorMessage,
    completedAt,
    rawPayload: record,
  };
}

@Injectable()
export class PayosClient {
  private readonly logger = new Logger(PayosClient.name);

  constructor(
    private readonly config: PayosConfig,
    @Inject(PAYOS_HTTP_TRANSPORT)
    private readonly transport: PayosHttpTransport,
  ) {}

  get isConfigured(): boolean {
    return this.config.configured;
  }

  get isPayoutConfigured(): boolean {
    return this.config.payoutConfigured;
  }

  get payoutAutoOnApprove(): boolean {
    return this.config.payoutAutoOnApprove;
  }

  get transferContentPrefix(): string {
    return this.config.transferContentPrefix;
  }

  get defaultReturnUrl(): string {
    return this.config.defaultReturnUrl;
  }

  get defaultCancelUrl(): string {
    return this.config.defaultCancelUrl;
  }

  get defaultPayoutCategory(): readonly string[] {
    return this.config.payoutCategory;
  }

  /**
   * Tạo link thanh toán QR động qua payOS API v2 (`POST /v2/payment-requests`).
   */
  async createPaymentRequest(
    input: PayosCreatePaymentRequestInput,
  ): Promise<PayosPaymentLinkData> {
    const creds = this.requireCredentials('PAYMENT', 'createPaymentRequest');
    const description = input.description.trim().slice(0, 25);
    const signature = computePayosPaymentRequestSignature(
      creds.checksumKey.reveal(),
      {
        amount: input.amount,
        cancelUrl: input.cancelUrl,
        description,
        orderCode: input.orderCode,
        returnUrl: input.returnUrl,
      },
    );

    const body: Record<string, unknown> = {
      orderCode: input.orderCode,
      amount: input.amount,
      description,
      cancelUrl: input.cancelUrl,
      returnUrl: input.returnUrl,
      signature,
    };
    if (input.expiredAt !== undefined) {
      body.expiredAt = input.expiredAt;
    }
    if (input.buyerName) {
      body.buyerName = input.buyerName;
    }
    if (input.buyerEmail) {
      body.buyerEmail = input.buyerEmail;
    }
    if (input.buyerPhone) {
      body.buyerPhone = input.buyerPhone;
    }
    if (input.items && input.items.length > 0) {
      body.items = input.items;
    }

    const data = await this.executeRequest<PayosPaymentLinkData>({
      endpoint: 'createPaymentRequest',
      channel: 'PAYMENT',
      method: 'POST',
      path: '/v2/payment-requests',
      body,
      safeToRetry: false,
    });

    if (
      !isPlainRecord(data) ||
      typeof data.checkoutUrl !== 'string' ||
      typeof data.paymentLinkId !== 'string'
    ) {
      throw new PayosError({
        kind: 'INVALID_RESPONSE',
        endpoint: 'createPaymentRequest',
        providerMessage: 'payOS thiếu checkoutUrl hoặc paymentLinkId',
      });
    }

    return data;
  }

  /**
   * Tra cứu trạng thái đơn thanh toán payOS v2 (`GET /v2/payment-requests/{id}`).
   */
  async getPaymentRequest(
    orderCodeOrPaymentLinkId: string | number,
  ): Promise<PayosPaymentInfoData> {
    const encodedId = encodeURIComponent(String(orderCodeOrPaymentLinkId));
    const data = await this.executeRequest<PayosPaymentInfoData>({
      endpoint: 'getPaymentRequest',
      channel: 'PAYMENT',
      method: 'GET',
      path: `/v2/payment-requests/${encodedId}`,
      safeToRetry: true,
    });

    if (!isPlainRecord(data) || typeof data.status !== 'string') {
      throw new PayosError({
        kind: 'INVALID_RESPONSE',
        endpoint: 'getPaymentRequest',
        providerMessage:
          'payOS trả về dữ liệu trạng thái thanh toán không hợp lệ',
      });
    }

    return {
      ...data,
      transactions: Array.isArray(data.transactions) ? data.transactions : [],
    };
  }

  /**
   * Hủy link thanh toán chưa thanh toán trên payOS v2 (`POST /v2/payment-requests/{id}/cancel`).
   */
  async cancelPaymentRequest(
    orderCodeOrPaymentLinkId: string | number,
    cancellationReason?: string,
  ): Promise<PayosPaymentInfoData> {
    const encodedId = encodeURIComponent(String(orderCodeOrPaymentLinkId));
    return this.executeRequest<PayosPaymentInfoData>({
      endpoint: 'cancelPaymentRequest',
      channel: 'PAYMENT',
      method: 'POST',
      path: `/v2/payment-requests/${encodedId}/cancel`,
      body: cancellationReason ? { cancellationReason } : {},
      safeToRetry: false,
    });
  }

  /**
   * Khởi tạo lệnh chi hộ tự động payOS API v1 (`POST /v1/payouts`).
   * Luôn đính kèm `x-idempotency-key` và `x-signature` HMAC-SHA256, tuyệt đối không retry tự động.
   */
  async createPayout(input: PayosCreatePayoutInput): Promise<PayosPayoutData> {
    const creds = this.requireCredentials('PAYOUT', 'createPayout');
    const idempotencyKey = (
      input.idempotencyKey?.trim() ||
      input.referenceId.trim() ||
      randomUUID()
    ).slice(0, 64);

    const payload: Record<string, unknown> = {
      referenceId: input.referenceId.trim(),
      amount: Math.round(input.amount),
      description: input.description.trim().slice(0, 25),
      toBin: input.toBin.trim(),
      toAccountNumber: input.toAccountNumber.trim(),
      category:
        input.category && input.category.length > 0
          ? [...input.category]
          : [...this.config.payoutCategory],
    };

    const signature = computePayosPayoutSignature(
      creds.checksumKey.reveal(),
      payload,
    );

    const data = await this.executeRequest<PayosPayoutData>({
      endpoint: 'createPayout',
      channel: 'PAYOUT',
      method: 'POST',
      path: '/v1/payouts',
      body: payload,
      extraHeaders: {
        'x-idempotency-key': idempotencyKey,
        'x-signature': signature,
      },
      safeToRetry: false,
    });

    if (!isPlainRecord(data)) {
      throw new PayosError({
        kind: 'INVALID_RESPONSE',
        endpoint: 'createPayout',
        providerMessage: 'payOS trả về dữ liệu lệnh chi hộ không hợp lệ',
      });
    }

    return data;
  }

  /**
   * Tra cứu chi tiết lệnh chi hộ theo `payoutId` (`GET /v1/payouts/{id}`).
   */
  async getPayout(payoutId: string): Promise<PayosPayoutData> {
    const encodedId = encodeURIComponent(payoutId.trim());
    return this.executeRequest<PayosPayoutData>({
      endpoint: 'getPayout',
      channel: 'PAYOUT',
      method: 'GET',
      path: `/v1/payouts/${encodedId}`,
      safeToRetry: true,
    });
  }

  /**
   * Tra cứu danh sách lệnh chi hộ theo `referenceId` (`GET /v1/payouts?referenceId=...`).
   */
  async listPayoutsByReferenceId(
    referenceId: string,
  ): Promise<PayosPayoutData[]> {
    const query = new URLSearchParams({
      referenceId: referenceId.trim(),
      limit: '10',
      offset: '0',
    });
    const data = await this.executeRequest<unknown>({
      endpoint: 'listPayouts',
      channel: 'PAYOUT',
      method: 'GET',
      path: `/v1/payouts?${query.toString()}`,
      safeToRetry: true,
    });

    if (Array.isArray(data)) {
      return data.filter((item): item is PayosPayoutData =>
        isPlainRecord(item),
      );
    }
    if (isPlainRecord(data) && Array.isArray(data.payouts)) {
      return data.payouts.filter((item): item is PayosPayoutData =>
        isPlainRecord(item),
      );
    }
    if (isPlainRecord(data) && Array.isArray(data.items)) {
      return data.items.filter((item): item is PayosPayoutData =>
        isPlainRecord(item),
      );
    }
    return [];
  }

  /**
   * Đối soát lệnh chi hộ an toàn (ưu tiên `payoutId`, fallback `referenceId`).
   */
  async inquirePayoutSafely(params: {
    payoutId?: string | null;
    referenceId: string;
  }): Promise<PayosPayoutInquiryResult> {
    const cleanPayoutId = params.payoutId?.trim() || null;
    if (cleanPayoutId) {
      try {
        const payout = await this.getPayout(cleanPayoutId);
        return extractNormalizedPayoutFromPayosData(payout);
      } catch (error: unknown) {
        if (
          !(error instanceof PayosError) ||
          (error.httpStatus !== 404 && error.kind !== 'BUSINESS')
        ) {
          throw error;
        }
      }
    }

    const list = await this.listPayoutsByReferenceId(params.referenceId);
    const matched =
      list.find((item) => item.referenceId === params.referenceId) ??
      list[0] ??
      null;
    if (!matched) {
      return {
        found: false,
        status: 'NOT_FOUND',
        payoutId: cleanPayoutId,
        referenceId: params.referenceId,
        providerTxId: null,
        amount: null,
        errorCode: null,
        errorMessage: null,
        completedAt: null,
        rawPayload: null,
      };
    }

    return extractNormalizedPayoutFromPayosData(matched);
  }

  private requireCredentials(
    channel: PayosChannel,
    endpoint: PayosEndpointName,
  ): PayosChannelCredentials {
    if (channel === 'PAYOUT') {
      if (
        !this.config.payoutConfigured ||
        !this.config.payoutClientId ||
        !this.config.payoutApiKey ||
        !this.config.payoutChecksumKey
      ) {
        throw new PayosError({
          kind: 'NOT_CONFIGURED',
          endpoint,
          providerMessage: 'Kênh chi hộ payOS chưa được cấu hình đầy đủ',
        });
      }
      return {
        clientId: this.config.payoutClientId,
        apiKey: this.config.payoutApiKey,
        checksumKey: this.config.payoutChecksumKey,
      };
    }

    if (
      !this.config.configured ||
      !this.config.clientId ||
      !this.config.apiKey ||
      !this.config.checksumKey
    ) {
      throw new PayosError({
        kind: 'NOT_CONFIGURED',
        endpoint,
        providerMessage: 'Kênh thanh toán payOS chưa được cấu hình đầy đủ',
      });
    }
    return {
      clientId: this.config.clientId,
      apiKey: this.config.apiKey,
      checksumKey: this.config.checksumKey,
    };
  }

  private buildValidatedUrl(path: string, endpoint: PayosEndpointName): string {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const fullUrl = `${this.config.baseUrl}${normalizedPath}`;
    let parsed: URL;
    try {
      parsed = new URL(fullUrl);
    } catch {
      throw new PayosError({
        kind: 'UNSAFE_URL',
        endpoint,
        providerMessage: 'URL gọi payOS không hợp lệ',
      });
    }
    const hostname = parsed.hostname.toLowerCase();
    if (!this.config.allowedHosts.includes(hostname)) {
      throw new PayosError({
        kind: 'UNSAFE_URL',
        endpoint,
        providerMessage: `Hostname payOS "${hostname}" không nằm trong danh sách cho phép`,
      });
    }
    return parsed.toString();
  }

  private async executeRequest<T>(options: PayosRequestOptions): Promise<T> {
    const creds = this.requireCredentials(options.channel, options.endpoint);
    const url = this.buildValidatedUrl(options.path, options.endpoint);
    const bodyText =
      options.body !== undefined && options.body !== null
        ? JSON.stringify(options.body)
        : null;

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'x-client-id': creds.clientId,
      'x-api-key': creds.apiKey.reveal(),
      ...(bodyText !== null ? { 'Content-Type': 'application/json' } : {}),
      ...(options.extraHeaders ?? {}),
    };

    const maxAttempts = options.safeToRetry
      ? Math.max(1, this.config.maxRetries + 1)
      : 1;

    let lastError: PayosError | null = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const response = await this.transport.send({
          method: options.method,
          url,
          headers,
          bodyText,
          timeoutMs: this.config.timeoutMs,
        });
        return this.parseEnvelopeResponse<T>(
          options.endpoint,
          response.status,
          response.bodyText,
          attempt,
        );
      } catch (error: unknown) {
        const payosError = this.normalizeError(
          error,
          options.endpoint,
          attempt,
        );
        lastError = payosError;
        const canRetry =
          options.safeToRetry && payosError.retryable && attempt < maxAttempts;
        if (!canRetry) {
          throw payosError;
        }
        const delayMs = Math.min(
          MAX_BACKOFF_DELAY_MS,
          this.config.retryBaseDelayMs * Math.pow(2, attempt - 1),
        );
        this.logger.warn(
          `payOS ${options.endpoint} lỗi ${payosError.kind} (lần ${attempt}/${maxAttempts}), thử lại sau ${delayMs}ms`,
        );
        await this.sleep(delayMs);
      }
    }

    throw (
      lastError ??
      new PayosError({
        kind: 'NETWORK',
        endpoint: options.endpoint,
        attempts: maxAttempts,
      })
    );
  }

  private parseEnvelopeResponse<T>(
    endpoint: PayosEndpointName,
    httpStatus: number,
    bodyText: string,
    attempts: number,
  ): T {
    let parsed: unknown = null;
    if (bodyText.trim() !== '') {
      try {
        parsed = JSON.parse(bodyText);
      } catch {
        if (httpStatus >= 500) {
          throw new PayosError({
            kind: 'HTTP_5XX',
            endpoint,
            httpStatus,
            attempts,
          });
        }
        throw new PayosError({
          kind: 'INVALID_RESPONSE',
          endpoint,
          httpStatus,
          providerMessage: 'Phản hồi payOS không phải JSON hợp lệ',
          attempts,
        });
      }
    }

    const envelope: PayosEnvelope<T> | null = isPlainRecord(parsed)
      ? (parsed as PayosEnvelope<T>)
      : null;

    if (httpStatus >= 500) {
      throw new PayosError({
        kind: 'HTTP_5XX',
        endpoint,
        httpStatus,
        providerCode: envelope?.code ?? null,
        providerMessage: envelope?.desc ?? null,
        attempts,
      });
    }

    if (httpStatus >= 400) {
      throw new PayosError({
        kind: 'HTTP_4XX',
        endpoint,
        httpStatus,
        providerCode: envelope?.code ?? null,
        providerMessage: envelope?.desc ?? null,
        attempts,
      });
    }

    if (!envelope) {
      throw new PayosError({
        kind: 'INVALID_RESPONSE',
        endpoint,
        httpStatus,
        providerMessage: 'Phản hồi payOS rỗng hoặc sai cấu trúc',
        attempts,
      });
    }

    const code =
      typeof envelope.code === 'string' ? envelope.code.trim() : null;
    if (code !== null && !PAYOS_SUCCESS_CODES.has(code)) {
      throw new PayosError({
        kind: 'BUSINESS',
        endpoint,
        httpStatus,
        providerCode: code,
        providerMessage: envelope.desc ?? null,
        attempts,
      });
    }

    if (envelope.data === undefined) {
      throw new PayosError({
        kind: 'INVALID_RESPONSE',
        endpoint,
        httpStatus,
        providerCode: code,
        providerMessage: 'payOS không trả về trường data',
        attempts,
      });
    }

    return envelope.data;
  }

  private normalizeError(
    error: unknown,
    endpoint: PayosEndpointName,
    attempts: number,
  ): PayosError {
    if (error instanceof PayosError) {
      return error.withAttempts(attempts);
    }
    if (error instanceof PayosTransportError) {
      return new PayosError({
        kind: error.kind,
        endpoint,
        attempts,
      });
    }
    return new PayosError({
      kind: 'NETWORK',
      endpoint,
      providerMessage: error instanceof Error ? error.message : 'Unknown error',
      attempts,
    });
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
