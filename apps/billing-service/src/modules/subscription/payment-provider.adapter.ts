import { randomUUID } from 'node:crypto';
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
import {
  buildSubscriptionTransferContent,
  extractSubscriptionOrderCodeFromContent,
} from '../../common/utils/transfer-content.util';
import { BillingConfig } from '../../config/billing-config.type';
import { rethrowAsHttp } from '../payments/adapters/tingee-error.mapper';
import { TINGEE_CLIENT, TingeeClient } from '../tingee/tingee.client';
import { formatTingeeRequestTimestamp } from '../tingee/tingee-signer';

export const CHECKOUT_PAYMENT_METHODS = [
  'BANK_TRANSFER',
  'DIRECT_DEBIT',
] as const;
export type CheckoutPaymentMethod = (typeof CHECKOUT_PAYMENT_METHODS)[number];

export const SUPPORTED_PAYMENT_PROVIDERS = ['TINGEE'] as const;
export type SupportedPaymentProvider =
  (typeof SUPPORTED_PAYMENT_PROVIDERS)[number];

export const PAYMENT_PROVIDER_TRANSPORT = Symbol('PAYMENT_PROVIDER_TRANSPORT');

export interface CreatePaymentLinkRequest {
  orderCode: string;
  userId: number;
  planCode: string;
  planName?: string;
  transferContent?: string;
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
  checkoutUrl: string | null;
  qrCodeUrl: string;
  qrCode?: string | null;
  qrCodeImage?: string | null;
  qrAccount?: string | null;
  bankName?: string | null;
  referenceLabelCode?: string | null;
  transferContent?: string;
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
  subscriptionId?: string | null;
  tokenRef?: string | null;
  bankBin?: string | null;
  bankCode?: string | null;
  description?: string;
}

export interface CreateDirectDebitAttemptResult {
  provider: SupportedPaymentProvider;
  providerAttemptId: string;
  status: 'PENDING' | 'SUCCEEDED';
  providerTxId?: string | null;
  requiresReconciliation?: boolean;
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
    return 'TINGEE';
  }
  const normalized = raw.trim().toUpperCase();
  if (normalized === 'TINGEE') {
    return 'TINGEE';
  }
  throw new BadRequestException({
    errorCode: 'UNSUPPORTED_PAYMENT_PROVIDER',
    message:
      'Nhà cung cấp thanh toán không hợp lệ. Hệ thống hiện chỉ hỗ trợ duy nhất cổng thanh toán TINGEE.',
  });
}

/**
 * Chuẩn hoá giá trị `provider` đọc từ bản ghi lịch sử trong DB (tương thích ngược các dòng cũ trước khi chuyển hẳn sang Tingee).
 */
export function normalizeStoredPaymentProvider(
  raw: string | undefined | null,
): SupportedPaymentProvider {
  if (raw && raw.trim().toUpperCase() === 'TINGEE') {
    return 'TINGEE';
  }
  return 'TINGEE';
}

/**
 * Adapter giao tiếp độc quyền với Tingee Open API (`v1`) cho 2 phương thức thanh toán:
 * - `BANK_TRANSFER`: kết hợp Tingee Dynamic VietQR (`POST /v1/generate-viet-qr` để quét QR trực tiếp trong ứng dụng)
 *   và Tingee Payment Gateway (`POST /v1/payment-gateway/create-link` cho `checkoutUrl`).
 * - `DIRECT_DEBIT`: tạo lệnh thu kỳ đầu (`POST /v1/direct-debit/payment-bill`, `attemptNumber = 1`) trên mandate `ACTIVE`.
 *
 * Bảo mật & an toàn môi trường:
 * - Production fail-closed: nếu thiếu credential Tingee thật trên Production, từ chối bằng `503 PAYMENT_PROVIDER_NOT_CONFIGURED`.
 * - Tuyệt đối không tự tạo thanh toán thành công giả (`SUCCESS` giả).
 * - Ở môi trường local/test/UAT khi chưa cấu hình credential thật, dùng fixture Tingee UAT an toàn (luôn khởi tạo `PENDING`).
 */
@Injectable()
export class BillingPaymentProviderAdapter implements PaymentProviderTransport {
  private readonly logger = new Logger(BillingPaymentProviderAdapter.name);
  private readonly mockVerifications = new Map<
    string,
    ProviderOrderVerifyResult
  >();

  constructor(
    private readonly _resilientHttp: ResilientHttpService,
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

  private resolveProviderHttpsUrl(raw: string | null): string | undefined {
    if (!raw || raw.trim().length === 0) {
      return undefined;
    }
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:') {
        return parsed.toString();
      }
      if (parsed.protocol === 'http:') {
        const secCfg = this.configService?.get('security', { infer: true });
        const publicHttpsHost = (secCfg?.returnUrlAllowedHosts ?? []).find(
          (host) =>
            !host.startsWith('localhost') &&
            !host.startsWith('127.0.0.1') &&
            !host.startsWith('[::1]'),
        );
        if (publicHttpsHost) {
          return `https://${publicHttpsHost}${parsed.pathname}${parsed.search}`;
        }
        return `https://${parsed.host}${parsed.pathname}${parsed.search}`;
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  async createPaymentLink(
    req: CreatePaymentLinkRequest,
  ): Promise<CreatePaymentLinkResult> {
    if (this.customTransport) {
      return this.customTransport.createPaymentLink(req);
    }

    const tingeeCfg = this.configService?.get('tingee', { infer: true });
    const transferContent =
      req.transferContent && req.transferContent.trim().length > 0
        ? req.transferContent.trim()
        : buildSubscriptionTransferContent({
            prefix: tingeeCfg?.vietQr.transferContentPrefix,
            planCode: req.planCode,
            planName: req.planName,
            orderCode: req.orderCode,
          });

    if (this.tingeeClient?.isConfigured) {
      const hasVietQr = Boolean(
        tingeeCfg?.vietQr.enabled &&
        tingeeCfg.vietQr.accountNumber &&
        typeof this.tingeeClient.generateVietQr === 'function',
      );
      const bankName: string | null = tingeeCfg?.vietQr.bankName ?? null;
      const safeReturnUrl = this.resolveProviderHttpsUrl(req.returnUrl);
      const safeCancelUrl = this.resolveProviderHttpsUrl(req.cancelUrl);

      if (hasVietQr && tingeeCfg?.vietQr.accountNumber) {
        let vietQr;
        try {
          vietQr = await this.tingeeClient.generateVietQr({
            requestId: randomUUID(),
            bankName: tingeeCfg.vietQr.bankName ?? undefined,
            bankBin: tingeeCfg.vietQr.bankBin ?? undefined,
            accountNumber: tingeeCfg.vietQr.accountNumber,
            amount: req.amount,
            content: transferContent,
          });
        } catch (error: unknown) {
          return rethrowAsHttp(error);
        }

        let checkoutUrl: string | null = null;
        let providerOrderRef = vietQr.referenceLabelCode ?? req.orderCode;
        let fallbackLinkQrUrl: string | null = null;

        if (typeof this.tingeeClient.createPaymentLink === 'function') {
          try {
            const link = await this.tingeeClient.createPaymentLink({
              requestId: randomUUID(),
              orderId: req.orderCode,
              amount: req.amount,
              description: transferContent,
              returnUrl: safeReturnUrl,
              cancelUrl: safeCancelUrl,
            });
            checkoutUrl = link.checkoutUrl;
            providerOrderRef = link.providerRef ?? providerOrderRef;
            fallbackLinkQrUrl = link.qrCodeUrl;
          } catch (error: unknown) {
            this.logger.warn(
              `Bỏ qua Payment Gateway link cho đơn VietQR ${req.orderCode} vì generate-viet-qr đã thành công: ${error instanceof Error ? error.message : 'unknown error'}`,
            );
          }
        }

        const qrCodeImage = vietQr.qrCodeImage ?? fallbackLinkQrUrl ?? null;
        const qrCodeUrl = qrCodeImage ?? checkoutUrl ?? '';
        return {
          provider: 'TINGEE',
          providerOrderRef,
          checkoutUrl,
          qrCodeUrl,
          qrCode: vietQr.qrCode,
          qrCodeImage,
          qrAccount: vietQr.qrAccount ?? tingeeCfg.vietQr.accountNumber,
          bankName,
          referenceLabelCode: vietQr.referenceLabelCode ?? req.orderCode,
          transferContent,
          expiresAt: req.expiresAt,
          mode: 'LIVE',
        };
      }

      try {
        const link = await this.tingeeClient.createPaymentLink({
          requestId: req.orderCode,
          orderId: req.orderCode,
          amount: req.amount,
          description: transferContent,
          returnUrl: safeReturnUrl,
          cancelUrl: safeCancelUrl,
        });
        const qrCodeImage = link.qrCodeUrl ?? null;
        const qrCodeUrl = qrCodeImage ?? link.checkoutUrl;
        return {
          provider: 'TINGEE',
          providerOrderRef: link.providerRef ?? req.orderCode,
          checkoutUrl: link.checkoutUrl,
          qrCodeUrl,
          qrCode: null,
          qrCodeImage,
          qrAccount: null,
          bankName,
          referenceLabelCode: null,
          transferContent,
          expiresAt: req.expiresAt,
          mode: 'LIVE',
        };
      } catch (error: unknown) {
        return rethrowAsHttp(error);
      }
    }

    if (this.isProduction()) {
      this.logger.error(
        'Từ chối tạo payment-link/VietQR trên Production do thiếu cấu hình kết nối Tingee.',
      );
      throw new ServiceUnavailableException({
        errorCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
        message:
          'Cổng thanh toán TINGEE chưa được cấu hình đầy đủ trên môi trường Production.',
      });
    }

    const checkoutUrl = `https://uat-checkout.tingee.vn/pay/${req.orderCode}?amount=${req.amount}`;
    const qrCodeUrl = `https://uat-qr.tingee.vn/vietqr/${req.orderCode}.png?amount=${req.amount}&content=${encodeURIComponent(transferContent)}`;
    const qrCode = `00020101021238570010A000000727012700069704220113VQR${req.orderCode}530370454${String(req.amount).length.toString().padStart(2, '0')}${req.amount}5802VN62${String(transferContent.length + 4).padStart(2, '0')}08${String(transferContent.length).padStart(2, '0')}${transferContent}6304TING`;

    return Promise.resolve({
      provider: 'TINGEE',
      providerOrderRef: `tingee-uat-link-${req.orderCode}`,
      checkoutUrl,
      qrCodeUrl,
      qrCode,
      qrCodeImage: qrCodeUrl,
      qrAccount: `VQR${req.orderCode}`,
      bankName: tingeeCfg?.vietQr.bankName ?? 'MB',
      referenceLabelCode: req.orderCode,
      transferContent,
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

    if (
      this.tingeeClient?.isConfigured &&
      typeof this.tingeeClient.chargePaymentBillSafely === 'function' &&
      req.subscriptionId &&
      req.tokenRef
    ) {
      const description =
        req.description && req.description.trim().length > 0
          ? req.description.trim()
          : buildSubscriptionTransferContent({
              planCode: req.planCode,
              orderCode: req.orderCode,
            });

      let safeCharge;
      try {
        safeCharge = await this.tingeeClient.chargePaymentBillSafely({
          requestId: randomUUID(),
          subscriptionId: req.subscriptionId,
          tokenRef: req.tokenRef,
          amount: req.amount,
          description,
          partnerCode: 'one-pay',
          serviceProviderName: 'GiftMatch',
        });
      } catch (error: unknown) {
        return rethrowAsHttp(error);
      }

      const txStatus = safeCharge.transaction?.status ?? 'UNKNOWN';
      const txId = safeCharge.transaction?.transactionId ?? null;

      if (txStatus === 'FAILED' && !safeCharge.requiresReconciliation) {
        throw new BadRequestException({
          errorCode: 'DIRECT_DEBIT_INITIAL_CHARGE_DECLINED',
          message:
            'Ngân hàng/Tingee đã từ chối lệnh trích nợ kỳ đầu trên tài khoản liên kết.',
        });
      }

      if (
        txStatus === 'SUCCESS' &&
        !safeCharge.requiresReconciliation &&
        (safeCharge.transaction?.amount === null ||
          safeCharge.transaction?.amount === undefined ||
          safeCharge.transaction.amount === req.amount)
      ) {
        const resolvedTxId = txId ?? `TINGEE-DD-${req.orderCode}`;
        return {
          provider: 'TINGEE',
          providerAttemptId: resolvedTxId,
          status: 'SUCCEEDED',
          providerTxId: resolvedTxId,
          requiresReconciliation: false,
          attemptNumber: 1,
          mode: 'LIVE',
        };
      }

      return {
        provider: 'TINGEE',
        providerAttemptId: txId ?? `tingee-dd-${req.orderCode}-1`,
        status: 'PENDING',
        providerTxId: txId,
        requiresReconciliation: safeCharge.requiresReconciliation,
        attemptNumber: 1,
        mode: 'LIVE',
      };
    }

    if (this.isProduction()) {
      this.logger.error(
        'Từ chối tạo lệnh thu DIRECT_DEBIT trên Production do thiếu cấu hình kết nối Tingee hoặc thiếu thông tin uỷ quyền đã xác thực.',
      );
      throw new ServiceUnavailableException({
        errorCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
        message:
          'Cổng thanh toán TINGEE Direct Debit chưa được cấu hình đầy đủ trên môi trường Production.',
      });
    }

    return Promise.resolve({
      provider: 'TINGEE',
      providerAttemptId: `tingee-uat-dd-${req.orderCode}-1`,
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

    if (this.tingeeClient?.isConfigured) {
      const tingeeCfg = this.configService?.get('tingee', { infer: true });
      try {
        if (
          tingeeCfg?.vietQr.enabled &&
          typeof this.tingeeClient.getTransactionPaging === 'function'
        ) {
          try {
            const now = new Date();
            const start = new Date(now.getTime() - 24 * 60 * 60 * 1000);
            const paging = await this.tingeeClient.getTransactionPaging({
              bankName: tingeeCfg.vietQr.bankName ?? undefined,
              bankBin: tingeeCfg.vietQr.bankBin ?? undefined,
              accountNumber: tingeeCfg.vietQr.accountNumber ?? undefined,
              filter: req.orderCode,
              startTime: formatTingeeRequestTimestamp(start).slice(0, 14),
              endTime: formatTingeeRequestTimestamp(now).slice(0, 14),
              maxResultCount: 20,
              skipCount: 0,
            });
            const expectedOrderUpper = req.orderCode.trim().toUpperCase();
            const matchedTx = paging.items.find((item) => {
              const txType = (item.type ?? '').trim().toLowerCase();
              if (
                txType === 'debit' ||
                txType === 'out' ||
                txType === 'withdraw'
              ) {
                return false;
              }
              const extractedCode = item.content
                ? extractSubscriptionOrderCodeFromContent(item.content)
                : null;
              if (
                extractedCode === null ||
                extractedCode.toUpperCase() !== expectedOrderUpper
              ) {
                return false;
              }
              return (
                item.amount !== null &&
                item.amount === req.expectedAmount &&
                Boolean(
                  (item.transactionId &&
                    item.transactionId.trim().length > 0) ||
                  (item.code && item.code.trim().length > 0),
                )
              );
            });
            if (matchedTx) {
              const providerTxId =
                matchedTx.transactionId?.trim() ||
                matchedTx.code?.trim() ||
                null;
              return {
                provider: 'TINGEE',
                orderCode: req.orderCode,
                status: 'SUCCESS',
                verified: providerTxId !== null,
                providerTxId,
                amountPaid: matchedTx.amount,
                paidAt: new Date().toISOString(),
                rawResponse: {
                  code: paging.rawCode,
                  transactionId: providerTxId,
                  transactionDate: matchedTx.transactionDate,
                  amount: matchedTx.amount,
                  reconciledVia: 'TINGEE_TRANSACTION_PAGING',
                },
              };
            }
            return {
              provider: 'TINGEE',
              orderCode: req.orderCode,
              status: 'PENDING',
              verified: true,
              providerTxId: null,
              amountPaid: null,
              paidAt: null,
            };
          } catch {
            // Nếu tra cứu lịch sử giao dịch VietQR lỗi/không khả dụng, fallback sang gateway link / transaction status
          }
        }

        if (typeof this.tingeeClient.getGatewayLinkStatus === 'function') {
          try {
            const linkStatus = await this.tingeeClient.getGatewayLinkStatus({
              requestId: req.orderCode,
              orderId: req.orderCode,
            });
            const upperProviderStatus = (linkStatus.providerStatus ?? '')
              .trim()
              .toUpperCase();
            if (
              linkStatus.status === 'SUCCESS' ||
              linkStatus.status === 'FAILED'
            ) {
              const mappedStatus: ProviderVerificationStatus =
                linkStatus.status === 'SUCCESS'
                  ? 'SUCCESS'
                  : upperProviderStatus === 'EXPIRED' ||
                      upperProviderStatus === 'TIMEOUT'
                    ? 'EXPIRED'
                    : 'FAILED';
              const amountPaid = linkStatus.amount ?? null;
              const verified =
                mappedStatus === 'SUCCESS'
                  ? typeof linkStatus.transactionId === 'string' &&
                    linkStatus.transactionId.trim().length > 0 &&
                    amountPaid !== null &&
                    amountPaid === req.expectedAmount
                  : true;
              return {
                provider: 'TINGEE',
                orderCode: req.orderCode,
                status: mappedStatus,
                verified,
                providerTxId: linkStatus.transactionId,
                amountPaid,
                paidAt:
                  mappedStatus === 'SUCCESS' && verified
                    ? new Date().toISOString()
                    : null,
                rawResponse: {
                  code: linkStatus.rawCode,
                  orderId: req.orderCode,
                  transactionId: linkStatus.transactionId,
                  providerStatus: linkStatus.providerStatus,
                  amount: linkStatus.amount,
                },
              };
            }
          } catch {
            // Nếu đơn thanh toán qua VietQR/Direct Debit không nằm trên gateway link, fallback sang getTransactionStatus
          }
        }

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
          status === 'SUCCESS'
            ? typeof tx.transactionId === 'string' &&
              tx.transactionId.trim().length > 0 &&
              amountPaid !== null &&
              amountPaid === req.expectedAmount
            : status === 'FAILED' || status === 'PENDING';
        return {
          provider: 'TINGEE',
          orderCode: req.orderCode,
          status,
          verified: status === 'SUCCESS' ? verified : true,
          providerTxId: tx.transactionId,
          amountPaid,
          paidAt:
            status === 'SUCCESS' && verified ? new Date().toISOString() : null,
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

    // Khi chưa cấu hình live endpoint: tuyệt đối không tạo fake SUCCESS
    return Promise.resolve({
      provider: 'TINGEE',
      orderCode: req.orderCode,
      status: 'PENDING',
      verified: false,
      providerTxId: null,
      amountPaid: null,
      paidAt: null,
    });
  }
}
