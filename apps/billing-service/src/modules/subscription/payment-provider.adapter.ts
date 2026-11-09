import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ResilientHttpService } from '@app/common';
import { assertSafeOutboundUrl } from '../../common/utils/return-url.util';
import { BillingConfig } from '../../config/billing-config.type';
import { TINGEE_CLIENT, TingeeClient } from '../tingee/tingee.client';

export const CHECKOUT_PAYMENT_METHODS = [
  'BANK_TRANSFER',
  'DIRECT_DEBIT',
] as const;
export type CheckoutPaymentMethod = (typeof CHECKOUT_PAYMENT_METHODS)[number];

export const SUPPORTED_PAYMENT_PROVIDERS = [
  'SEPAY',
  'PAYOS',
  'TINGEE',
] as const;
export type SupportedPaymentProvider =
  (typeof SUPPORTED_PAYMENT_PROVIDERS)[number];

export const PAYMENT_PROVIDER_TRANSPORT = Symbol('PAYMENT_PROVIDER_TRANSPORT');

export interface CreatePaymentLinkRequest {
  orderCode: string;
  userId: number;
  planCode: string;
  amount: number;
  currency: 'VND';
  provider: SupportedPaymentProvider;
  returnUrl: string | null;
  cancelUrl: string | null;
  expiresAt: string;
}

export interface CreatePaymentLinkResult {
  provider: SupportedPaymentProvider;
  providerOrderRef: string;
  checkoutUrl: string;
  qrCodeUrl: string;
  expiresAt: string;
  mode: 'LIVE' | 'UAT_FIXTURE';
}

export interface CreateDirectDebitAttemptRequest {
  orderCode: string;
  userId: number;
  planCode: string;
  amount: number;
  currency: 'VND';
  provider: SupportedPaymentProvider;
  mandateId: string;
  autoRenewConsent: boolean;
}

export interface CreateDirectDebitAttemptResult {
  provider: SupportedPaymentProvider;
  providerAttemptId: string;
  status: 'PENDING';
  attemptNumber: 1;
  mode: 'LIVE' | 'UAT_FIXTURE';
}

export interface ProviderOrderVerifyRequest {
  orderCode: string;
  provider: SupportedPaymentProvider;
  expectedAmount: number;
  providerOrderRef: string | null;
}

export type ProviderVerificationStatus =
  | 'PENDING'
  | 'SUCCESS'
  | 'FAILED'
  | 'EXPIRED'
  | 'UNAVAILABLE';

export interface ProviderOrderVerifyResult {
  provider: SupportedPaymentProvider;
  orderCode: string;
  status: ProviderVerificationStatus;
  verified: boolean;
  providerTxId: string | null;
  amountPaid: number | null;
  paidAt: string | null;
  rawResponse?: Record<string, unknown>;
}

export interface PaymentProviderTransport {
  createPaymentLink(
    req: CreatePaymentLinkRequest,
  ): Promise<CreatePaymentLinkResult>;
  createDirectDebitAttempt(
    req: CreateDirectDebitAttemptRequest,
  ): Promise<CreateDirectDebitAttemptResult>;
  verifyOrderStatus(
    req: ProviderOrderVerifyRequest,
  ): Promise<ProviderOrderVerifyResult>;
}

const DEFAULT_ALLOWED_PROVIDER_HOSTS: readonly string[] = Object.freeze([
  'my.sepay.vn',
  'api.payos.vn',
]);

export function normalizePaymentMethod(
  raw: string | undefined | null,
): CheckoutPaymentMethod {
  if (raw === undefined || raw === null || raw === '') {
    return 'BANK_TRANSFER';
  }
  const normalized = raw.trim().toUpperCase();
  if (normalized === 'BANK_TRANSFER' || normalized === 'DIRECT_DEBIT') {
    return normalized;
  }
  throw new BadRequestException({
    errorCode: 'UNSUPPORTED_PAYMENT_METHOD',
    message:
      'Phương thức thanh toán không hợp lệ. Chỉ chấp nhận BANK_TRANSFER hoặc DIRECT_DEBIT.',
  });
}

export function normalizePaymentProvider(
  raw: string | undefined | null,
): SupportedPaymentProvider {
  if (raw === undefined || raw === null || raw === '') {
    return 'SEPAY';
  }
  const normalized = raw.trim().toUpperCase();
  if (
    normalized === 'SEPAY' ||
    normalized === 'PAYOS' ||
    normalized === 'TINGEE'
  ) {
    return normalized;
  }
  throw new BadRequestException({
    errorCode: 'UNSUPPORTED_PAYMENT_PROVIDER',
    message:
      'Nhà cung cấp thanh toán không hợp lệ. Chỉ hỗ trợ SEPAY, PAYOS hoặc TINGEE.',
  });
}

/**
 * Adapter giao tiếp với cổng thanh toán (SePay / PayOS) cho 2 phương thức duy nhất:
 * - `BANK_TRANSFER`: tạo payment-link & mã VietQR ở trạng thái `PENDING`.
 * - `DIRECT_DEBIT`: tạo lệnh thu kỳ đầu (`attemptNumber = 1`) trên mandate `ACTIVE` ở trạng thái `PENDING`.
 *
 * Bảo mật & an toàn môi trường:
 * - Production fail-closed: nếu thiếu credential/transport thật trên Production, từ chối bằng `503 PAYMENT_PROVIDER_NOT_CONFIGURED`.
 * - Tuyệt đối không tự tạo thanh toán thành công giả (`SUCCESS` giả).
 * - Ở môi trường local/test/UAT khi chưa có credential thật, dùng fixture transport an toàn (luôn khởi tạo ở trạng thái `PENDING`).
 */
@Injectable()
export class BillingPaymentProviderAdapter implements PaymentProviderTransport {
  private readonly logger = new Logger(BillingPaymentProviderAdapter.name);
  private readonly mockVerifications = new Map<
    string,
    ProviderOrderVerifyResult
  >();

  constructor(
    private readonly resilientHttp: ResilientHttpService,
    @Optional()
    private readonly configService?: ConfigService<BillingConfig, true>,
    @Optional()
    @Inject(PAYMENT_PROVIDER_TRANSPORT)
    private readonly customTransport?: PaymentProviderTransport,
    @Optional()
    @Inject(TINGEE_CLIENT)
    private readonly tingeeClient?: TingeeClient,
  ) {}

  private isProduction(): boolean {
    const appCfg = this.configService?.get('app', { infer: true });
    if (appCfg) {
      return appCfg.isProduction;
    }
    return process.env.NODE_ENV === 'production';
  }

  private resolveLiveProviderEndpoint(
    provider: SupportedPaymentProvider,
  ): { baseUrl: string; apiKey: string } | null {
    const baseUrl =
      provider === 'SEPAY'
        ? process.env.SEPAY_PAYMENT_API_URL?.trim()
        : process.env.PAYOS_PAYMENT_API_URL?.trim();
    const apiKey =
      provider === 'SEPAY'
        ? process.env.SEPAY_MERCHANT_API_KEY?.trim()
        : process.env.PAYOS_API_KEY?.trim();

    if (!baseUrl || !apiKey) {
      return null;
    }
    return { baseUrl, apiKey };
  }

  private resolveAllowedOutboundHosts(): readonly string[] {
    const raw = process.env.BILLING_PROVIDER_OUTBOUND_ALLOWED_HOSTS?.trim();
    if (!raw) {
      return DEFAULT_ALLOWED_PROVIDER_HOSTS;
    }
    const parsed = raw
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter((h) => h.length > 0);
    return parsed.length > 0 ? parsed : DEFAULT_ALLOWED_PROVIDER_HOSTS;
  }

  /**
   * Đăng ký kết quả đối soát giả lập cho kịch bản provider-mock test (chỉ cho phép ngoài Production).
   */
  setMockOrderVerification(
    orderCode: string,
    result: ProviderOrderVerifyResult,
  ): void {
    if (this.isProduction()) {
      throw new Error('Mock order verification is forbidden in production');
    }
    this.mockVerifications.set(orderCode, result);
  }

  clearMockOrderVerifications(): void {
    this.mockVerifications.clear();
  }

  async createPaymentLink(
    req: CreatePaymentLinkRequest,
  ): Promise<CreatePaymentLinkResult> {
    if (this.customTransport) {
      return this.customTransport.createPaymentLink(req);
    }

    if (req.provider === 'TINGEE' && this.tingeeClient?.isConfigured) {
      const link = await this.tingeeClient.createPaymentLink({
        requestId: req.orderCode,
        orderId: req.orderCode,
        amount: req.amount,
        description: `GiftMatch ${req.planCode} ${req.orderCode}`,
        returnUrl: req.returnUrl ?? undefined,
        cancelUrl: req.cancelUrl ?? undefined,
      });
      const qrCodeUrl =
        link.qrCodeUrl ??
        `https://img.vietqr.io/image/MB-0987654321-compact2.png?amount=${req.amount}&addInfo=${req.orderCode}`;
      return {
        provider: 'TINGEE',
        providerOrderRef: link.providerRef ?? req.orderCode,
        checkoutUrl: link.checkoutUrl,
        qrCodeUrl,
        expiresAt: req.expiresAt,
        mode: 'LIVE',
      };
    }

    const live = this.resolveLiveProviderEndpoint(req.provider);
    if (live) {
      const targetUrl = assertSafeOutboundUrl(
        `${live.baseUrl.replace(/\/+$/, '')}/v1/payment-links`,
        this.resolveAllowedOutboundHosts(),
      );
      const response = await this.resilientHttp.request<{
        providerOrderRef?: string;
        checkoutUrl?: string;
        qrCodeUrl?: string;
        expiresAt?: string;
      }>({
        serviceName: `payment-provider-${req.provider.toLowerCase()}`,
        url: targetUrl.toString(),
        method: 'POST',
        headers: { Authorization: `Bearer ${live.apiKey}` },
        body: {
          orderCode: req.orderCode,
          amount: req.amount,
          currency: req.currency,
          returnUrl: req.returnUrl,
          cancelUrl: req.cancelUrl,
          expiresAt: req.expiresAt,
        },
        timeoutMs: 3000,
        maxRetries: 1,
      });
      const data = response.data ?? {};
      const qrCodeUrl =
        typeof data.qrCodeUrl === 'string' && data.qrCodeUrl.length > 0
          ? data.qrCodeUrl
          : `https://img.vietqr.io/image/MB-0987654321-compact2.png?amount=${req.amount}&addInfo=${req.orderCode}`;
      const checkoutUrl =
        typeof data.checkoutUrl === 'string' && data.checkoutUrl.length > 0
          ? data.checkoutUrl
          : qrCodeUrl;
      return {
        provider: req.provider,
        providerOrderRef:
          typeof data.providerOrderRef === 'string' &&
          data.providerOrderRef.length > 0
            ? data.providerOrderRef
            : `${req.provider.toLowerCase()}-link-${req.orderCode}`,
        checkoutUrl,
        qrCodeUrl,
        expiresAt:
          typeof data.expiresAt === 'string' && data.expiresAt.length > 0
            ? data.expiresAt
            : req.expiresAt,
        mode: 'LIVE',
      };
    }

    if (this.isProduction()) {
      this.logger.error(
        `Từ chối tạo payment-link trên Production do thiếu cấu hình kết nối cho provider ${req.provider}.`,
      );
      throw new ServiceUnavailableException({
        errorCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
        message: `Cổng thanh toán ${req.provider} chưa được cấu hình đầy đủ trên môi trường Production.`,
      });
    }

    const qrCodeUrl = `https://img.vietqr.io/image/MB-0987654321-compact2.png?amount=${req.amount}&addInfo=${req.orderCode}`;
    const checkoutUrl =
      req.provider === 'PAYOS'
        ? `https://pay.payos.vn/web/${req.orderCode}`
        : qrCodeUrl;

    return Promise.resolve({
      provider: req.provider,
      providerOrderRef: `${req.provider.toLowerCase()}-uat-link-${req.orderCode}`,
      checkoutUrl,
      qrCodeUrl,
      expiresAt: req.expiresAt,
      mode: 'UAT_FIXTURE',
    });
  }

  async createDirectDebitAttempt(
    req: CreateDirectDebitAttemptRequest,
  ): Promise<CreateDirectDebitAttemptResult> {
    if (this.customTransport) {
      return this.customTransport.createDirectDebitAttempt(req);
    }

    const live = this.resolveLiveProviderEndpoint(req.provider);
    if (live) {
      const targetUrl = assertSafeOutboundUrl(
        `${live.baseUrl.replace(/\/+$/, '')}/v1/direct-debit/attempts`,
        this.resolveAllowedOutboundHosts(),
      );
      const response = await this.resilientHttp.request<{
        providerAttemptId?: string;
      }>({
        serviceName: `payment-provider-${req.provider.toLowerCase()}`,
        url: targetUrl.toString(),
        method: 'POST',
        headers: { Authorization: `Bearer ${live.apiKey}` },
        body: {
          orderCode: req.orderCode,
          amount: req.amount,
          currency: req.currency,
          mandateId: req.mandateId,
          attemptNumber: 1,
        },
        timeoutMs: 3000,
        maxRetries: 1,
      });
      const providerAttemptId =
        typeof response.data?.providerAttemptId === 'string' &&
        response.data.providerAttemptId.length > 0
          ? response.data.providerAttemptId
          : `${req.provider.toLowerCase()}-dd-${req.orderCode}-1`;
      return {
        provider: req.provider,
        providerAttemptId,
        status: 'PENDING',
        attemptNumber: 1,
        mode: 'LIVE',
      };
    }

    if (this.isProduction()) {
      this.logger.error(
        `Từ chối tạo lệnh thu DIRECT_DEBIT trên Production do thiếu cấu hình kết nối cho provider ${req.provider}.`,
      );
      throw new ServiceUnavailableException({
        errorCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
        message: `Cổng thanh toán ${req.provider} chưa được cấu hình đầy đủ trên môi trường Production.`,
      });
    }

    return Promise.resolve({
      provider: req.provider,
      providerAttemptId: `${req.provider.toLowerCase()}-uat-dd-${req.orderCode}-1`,
      status: 'PENDING',
      attemptNumber: 1,
      mode: 'UAT_FIXTURE',
    });
  }

  async verifyOrderStatus(
    req: ProviderOrderVerifyRequest,
  ): Promise<ProviderOrderVerifyResult> {
    if (this.customTransport) {
      return this.customTransport.verifyOrderStatus(req);
    }

    if (!this.isProduction()) {
      const mocked = this.mockVerifications.get(req.orderCode);
      if (mocked) {
        return mocked;
      }
    }

    if (req.provider === 'TINGEE' && this.tingeeClient?.isConfigured) {
      try {
        const tx = await this.tingeeClient.getTransactionStatus({
          requestId: req.orderCode,
          transactionId: req.providerOrderRef ?? undefined,
        });
        const status: ProviderVerificationStatus =
          tx.status === 'SUCCESS'
            ? 'SUCCESS'
            : tx.status === 'FAILED'
              ? 'FAILED'
              : 'PENDING';
        const amountPaid = tx.amount ?? null;
        const verified =
          status === 'SUCCESS' &&
          typeof tx.transactionId === 'string' &&
          tx.transactionId.trim().length > 0 &&
          amountPaid !== null &&
          amountPaid === req.expectedAmount;
        return {
          provider: 'TINGEE',
          orderCode: req.orderCode,
          status,
          verified,
          providerTxId: tx.transactionId,
          amountPaid,
          paidAt: verified ? new Date().toISOString() : null,
          rawResponse: {
            code: tx.rawCode,
            transactionId: tx.transactionId,
            requestId: tx.requestId,
            providerStatus: tx.providerStatus,
            amount: tx.amount,
          },
        };
      } catch (error: unknown) {
        this.logger.warn(
          `Không thể đối soát tức thời đơn ${req.orderCode} với Tingee: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
        return {
          provider: 'TINGEE',
          orderCode: req.orderCode,
          status: 'UNAVAILABLE',
          verified: false,
          providerTxId: null,
          amountPaid: null,
          paidAt: null,
        };
      }
    }

    const live = this.resolveLiveProviderEndpoint(req.provider);
    if (live) {
      try {
        const targetUrl = assertSafeOutboundUrl(
          `${live.baseUrl.replace(/\/+$/, '')}/v1/orders/${encodeURIComponent(req.orderCode)}`,
          this.resolveAllowedOutboundHosts(),
        );
        const response = await this.resilientHttp.request<{
          status?: string;
          verified?: boolean;
          providerTxId?: string;
          amountPaid?: number;
          paidAt?: string;
        }>({
          serviceName: `payment-provider-${req.provider.toLowerCase()}`,
          url: targetUrl.toString(),
          method: 'GET',
          headers: { Authorization: `Bearer ${live.apiKey}` },
          timeoutMs: 2500,
          maxRetries: 1,
        });
        const data = response.data ?? {};
        const rawStatus = (data.status ?? 'PENDING').trim().toUpperCase();
        const status: ProviderVerificationStatus =
          rawStatus === 'SUCCESS' || rawStatus === 'PAID'
            ? 'SUCCESS'
            : rawStatus === 'FAILED'
              ? 'FAILED'
              : rawStatus === 'EXPIRED'
                ? 'EXPIRED'
                : 'PENDING';
        const amountPaid =
          typeof data.amountPaid === 'number' &&
          Number.isFinite(data.amountPaid)
            ? data.amountPaid
            : null;
        const verified =
          Boolean(data.verified) &&
          status === 'SUCCESS' &&
          typeof data.providerTxId === 'string' &&
          data.providerTxId.trim().length > 0 &&
          amountPaid !== null &&
          amountPaid >= req.expectedAmount;

        return {
          provider: req.provider,
          orderCode: req.orderCode,
          status,
          verified,
          providerTxId:
            typeof data.providerTxId === 'string' ? data.providerTxId : null,
          amountPaid,
          paidAt: typeof data.paidAt === 'string' ? data.paidAt : null,
          rawResponse: data as Record<string, unknown>,
        };
      } catch (error: unknown) {
        this.logger.warn(
          `Không thể đối soát tức thời đơn ${req.orderCode} với provider ${req.provider}: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
        return {
          provider: req.provider,
          orderCode: req.orderCode,
          status: 'UNAVAILABLE',
          verified: false,
          providerTxId: null,
          amountPaid: null,
          paidAt: null,
        };
      }
    }

    // Khi chưa cấu hình live endpoint: tuyệt đối không tạo fake SUCCESS
    return Promise.resolve({
      provider: req.provider,
      orderCode: req.orderCode,
      status: 'PENDING',
      verified: false,
      providerTxId: null,
      amountPaid: null,
      paidAt: null,
    });
  }
}
