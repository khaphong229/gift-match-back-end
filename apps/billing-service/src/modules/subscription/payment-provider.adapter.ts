import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { markPassthroughHttpException } from '@app/common';
import {
  buildSubscriptionTransferContent,
  buildVietQrQuickLinkUrl,
} from '../../common/utils/transfer-content.util';
import { BillingConfig } from '../../config/billing-config.type';
import { mapPayosError } from '../payments/adapters/payos-error.mapper';
import { PayosPaymentGatewayAdapter } from '../payments/adapters/payos-payment-gateway.adapter';

export const CHECKOUT_PAYMENT_METHODS = ['BANK_TRANSFER'] as const;
export type CheckoutPaymentMethod = (typeof CHECKOUT_PAYMENT_METHODS)[number];

export const SUPPORTED_PAYMENT_PROVIDERS = ['PAYOS'] as const;
export type SupportedPaymentProvider =
  (typeof SUPPORTED_PAYMENT_PROVIDERS)[number];

export const PAYMENT_PROVIDER_TRANSPORT = Symbol('PAYMENT_PROVIDER_TRANSPORT');

export interface CreatePaymentLinkRequest {
  orderCode: string;
  payosOrderCode: number;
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
  payosOrderCode: number;
  providerOrderRef: string;
  checkoutUrl: string | null;
  qrCodeUrl: string;
  qrCode?: string | null;
  qrCodeImage?: string | null;
  qrAccount?: string | null;
  accountName?: string | null;
  bankName?: string | null;
  bankBin?: string | null;
  referenceLabelCode?: string | null;
  transferContent?: string;
  expiresAt: string;
  mode: 'LIVE' | 'UAT_FIXTURE';
}

export interface ProviderOrderVerifyRequest {
  orderCode: string;
  payosOrderCode?: number | null;
  provider: string;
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
  provider: string;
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
  verifyOrderStatus(
    req: ProviderOrderVerifyRequest,
  ): Promise<ProviderOrderVerifyResult>;
}

/**
 * Sinh mã đơn hàng số nguyên dương cho payOS API v2 (nhỏ hơn Number.MAX_SAFE_INTEGER và BIGINT PostgreSQL).
 */
export function generatePayosNumericOrderCode(
  nowMs: number = Date.now(),
): number {
  const timePart = String(Math.floor(nowMs)).slice(-9);
  const randPart = String(randomInt(1000, 9999));
  return Number(`${timePart}${randPart}`);
}

export function normalizePaymentMethod(
  raw: string | undefined | null,
): CheckoutPaymentMethod {
  if (raw === undefined || raw === null || raw === '') {
    return 'BANK_TRANSFER';
  }
  const normalized = raw.trim().toUpperCase();
  if (normalized === 'BANK_TRANSFER') {
    return 'BANK_TRANSFER';
  }
  throw new BadRequestException({
    errorCode: 'UNSUPPORTED_PAYMENT_METHOD',
    message:
      'Phương thức thanh toán không hợp lệ. Hệ thống hiện chỉ hỗ trợ thanh toán chuyển khoản QR qua payOS (BANK_TRANSFER).',
  });
}

export function normalizePaymentProvider(
  raw: string | undefined | null,
): SupportedPaymentProvider {
  if (raw === undefined || raw === null || raw === '') {
    return 'PAYOS';
  }
  const normalized = raw.trim().toUpperCase();
  if (normalized === 'PAYOS') {
    return 'PAYOS';
  }
  throw new BadRequestException({
    errorCode: 'UNSUPPORTED_PAYMENT_PROVIDER',
    message:
      'Nhà cung cấp thanh toán không hợp lệ. Hệ thống hiện chỉ hỗ trợ cổng thanh toán PAYOS.',
  });
}

/**
 * Chuẩn hóa tên `provider` đọc từ bản ghi lịch sử trong DB (bảo toàn nguyên vẹn lịch sử PAYOS/TINGEE/SEPAY cũ).
 */
export function normalizeStoredPaymentProvider(
  raw: string | undefined | null,
): string {
  if (raw && raw.trim().length > 0) {
    return raw.trim().toUpperCase();
  }
  return 'PAYOS';
}

/**
 * Adapter giao tiếp với payOS API v2 cho thanh toán QR (`BANK_TRANSFER`):
 * - Tạo link thanh toán QR động (`POST /v2/payment-requests`).
 * - Đối soát trạng thái đơn hàng (`GET /v2/payment-requests/{id}`).
 * - Production fail-closed: nếu thiếu `PAYOS_CLIENT_ID` / `PAYOS_API_KEY` / `PAYOS_CHECKSUM_KEY`, trả `503 PAYMENT_PROVIDER_NOT_CONFIGURED`.
 * - Môi trường local/test chưa cấu hình credential thật sẽ tạo UAT fixture trạng thái `PENDING` (không bao giờ tự đánh dấu `PAID`).
 */
@Injectable()
export class BillingPaymentProviderAdapter implements PaymentProviderTransport {
  private readonly logger = new Logger(BillingPaymentProviderAdapter.name);
  private readonly mockVerifications = new Map<
    string,
    ProviderOrderVerifyResult
  >();

  constructor(
    @Optional()
    private readonly configService?: ConfigService<BillingConfig, true>,
    @Optional()
    @Inject(PAYMENT_PROVIDER_TRANSPORT)
    private readonly customTransport?: PaymentProviderTransport,
    @Optional()
    private readonly payosGatewayAdapter?: PayosPaymentGatewayAdapter,
  ) {}

  private isProduction(): boolean {
    const appCfg = this.configService?.get('app', { infer: true });
    if (appCfg) {
      return appCfg.isProduction;
    }
    return process.env.NODE_ENV === 'production';
  }

  /**
   * Đăng ký kết quả đối soát giả lập cho unit/integration test (chỉ ngoài Production).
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

    const payosCfg = this.configService?.get('payos', { infer: true });
    const customTransferContent = req.transferContent?.trim() ?? '';
    // payOS yêu cầu mô tả tối đa 25 ký tự để tương thích mọi ngân hàng VietQR;
    // dùng maxLength=25 từ buildSubscriptionTransferContent để KHÔNG BAO GIỜ cắt cụt orderCode ở cuối.
    const payosDescription =
      customTransferContent.length > 0 && customTransferContent.length <= 25
        ? customTransferContent
        : buildSubscriptionTransferContent({
            prefix: payosCfg?.transferContentPrefix,
            planCode: req.planCode,
            planName: req.planName,
            orderCode: req.orderCode,
            maxLength: 25,
          });

    if (this.payosGatewayAdapter?.isConfigured) {
      try {
        const created = await this.payosGatewayAdapter.createPaymentLink({
          payosOrderCode: req.payosOrderCode,
          orderCode: req.orderCode,
          amount: req.amount,
          description: payosDescription,
          planName: req.planName ?? req.planCode,
          returnUrl: req.returnUrl,
          cancelUrl: req.cancelUrl,
          expiresAt: new Date(req.expiresAt),
        });

        const qrCodeImage = created.qrCodeImage ?? null;
        const qrCodeUrl = qrCodeImage ?? created.checkoutUrl;

        return {
          provider: 'PAYOS',
          payosOrderCode: created.payosOrderCode,
          providerOrderRef: created.paymentLinkId,
          checkoutUrl: created.checkoutUrl,
          qrCodeUrl,
          qrCode: created.qrCode,
          qrCodeImage,
          qrAccount: created.accountNumber,
          accountName: created.accountName,
          bankName: created.bankBin,
          bankBin: created.bankBin,
          referenceLabelCode: req.orderCode,
          transferContent: created.description || payosDescription,
          expiresAt: created.expiresAt,
          mode: 'LIVE',
        };
      } catch (error: unknown) {
        const mapped = mapPayosError(error);
        this.logger.warn(
          `Tạo link thanh toán payOS thất bại cho đơn ${req.orderCode}: ${mapped.errorCode} (${mapped.providerCode ?? 'n/a'})`,
        );
        if (mapped.httpStatus >= 500) {
          throw markPassthroughHttpException(
            new ServiceUnavailableException({
              errorCode: mapped.errorCode,
              message:
                'Không thể khởi tạo mã thanh toán QR payOS lúc này. Vui lòng thử lại sau.',
            }),
          );
        }
        throw new BadRequestException({
          errorCode: mapped.errorCode,
          message:
            mapped.providerMessage ??
            'Yêu cầu khởi tạo thanh toán payOS không hợp lệ.',
        });
      }
    }

    const allowProductionVietQrFallback =
      (process.env.PAYOS_VIETQR_FALLBACK_ENABLED ?? '').trim().toLowerCase() ===
      'true';
    const configuredReceiverAccount = (
      process.env.VIETQR_RECEIVER_ACCOUNT_NUMBER ?? ''
    ).trim();
    const hasRealProductionFallbackAccount =
      configuredReceiverAccount.length >= 6 &&
      configuredReceiverAccount !== '0000123456789';

    if (
      this.isProduction() &&
      (!allowProductionVietQrFallback || !hasRealProductionFallbackAccount)
    ) {
      this.logger.error(
        'Từ chối tạo payment link payOS trên Production do thiếu cấu hình PAYOS_CLIENT_ID / PAYOS_API_KEY / PAYOS_CHECKSUM_KEY hoặc tài khoản nhận VietQR dự phòng không hợp lệ.',
      );
      throw markPassthroughHttpException(
        new ServiceUnavailableException({
          errorCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
          message:
            'Cổng thanh toán PAYOS chưa được cấu hình đầy đủ trên môi trường Production.',
        }),
      );
    }

    if (this.isProduction()) {
      this.logger.warn(
        `Chưa có PAYOS credentials — sử dụng mã VietQR QuickLink dự phòng cho đơn ${req.orderCode} (PAYOS_VIETQR_FALLBACK_ENABLED=true).`,
      );
    }

    const fallbackBin =
      (process.env.VIETQR_RECEIVER_BANK_BIN ?? '970422').trim() || '970422';
    const fallbackAccount =
      (process.env.VIETQR_RECEIVER_ACCOUNT_NUMBER ?? '0000123456789').trim() ||
      '0000123456789';
    const fallbackAccountName =
      (
        process.env.VIETQR_RECEIVER_ACCOUNT_NAME ?? 'GIFTMATCH PAYOS UAT'
      ).trim() || 'GIFTMATCH PAYOS UAT';
    const fallbackBankName =
      (process.env.VIETQR_RECEIVER_BANK_NAME ?? 'MB').trim() || 'MB';
    const checkoutUrl = `https://pay.payos.vn/web/uat-${req.payosOrderCode}`;
    const qrCodeImage = buildVietQrQuickLinkUrl({
      bankCodeOrBin: fallbackBin,
      accountNumber: fallbackAccount,
      amount: req.amount,
      transferContent: payosDescription,
      accountName: fallbackAccountName,
    });
    const qrCode = `00020101021238570010A00000072701270006${fallbackBin}01${String(fallbackAccount.length).padStart(2, '0')}${fallbackAccount}530370454${String(req.amount).length.toString().padStart(2, '0')}${req.amount}5802VN62${String(payosDescription.length + 4).padStart(2, '0')}08${String(payosDescription.length).padStart(2, '0')}${payosDescription}6304PYOS`;

    return {
      provider: 'PAYOS',
      payosOrderCode: req.payosOrderCode,
      providerOrderRef: `payos-uat-link-${req.payosOrderCode}`,
      checkoutUrl,
      qrCodeUrl: qrCodeImage,
      qrCode,
      qrCodeImage,
      qrAccount: fallbackAccount,
      accountName: fallbackAccountName,
      bankName: fallbackBankName,
      bankBin: fallbackBin,
      referenceLabelCode: req.orderCode,
      transferContent: payosDescription,
      expiresAt: req.expiresAt,
      mode: 'UAT_FIXTURE',
    };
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

    const lookupId =
      req.providerOrderRef &&
      !req.providerOrderRef.startsWith('payos-uat-link-')
        ? req.providerOrderRef
        : (req.payosOrderCode ?? null);

    if (
      this.payosGatewayAdapter?.isConfigured &&
      lookupId !== null &&
      String(req.provider).trim().toUpperCase() === 'PAYOS'
    ) {
      try {
        const verified =
          await this.payosGatewayAdapter.verifyPaymentOrder(lookupId);

        if (verified.status === 'SUCCESS') {
          if (verified.amountPaid < req.expectedAmount) {
            return {
              provider: 'PAYOS',
              orderCode: req.orderCode,
              status: 'PENDING',
              verified: false,
              providerTxId: verified.providerTxId,
              amountPaid: verified.amountPaid,
              paidAt: null,
              rawResponse: verified.rawPayload,
            };
          }
          return {
            provider: 'PAYOS',
            orderCode: req.orderCode,
            status: 'SUCCESS',
            verified: true,
            providerTxId: verified.providerTxId,
            amountPaid: verified.amountPaid,
            paidAt: (verified.paidAt ?? new Date()).toISOString(),
            rawResponse: verified.rawPayload,
          };
        }

        if (verified.status === 'EXPIRED') {
          return {
            provider: 'PAYOS',
            orderCode: req.orderCode,
            status: 'EXPIRED',
            verified: true,
            providerTxId: verified.providerTxId,
            amountPaid: verified.amountPaid,
            paidAt: null,
            rawResponse: verified.rawPayload,
          };
        }

        if (verified.status === 'CANCELLED' || verified.status === 'FAILED') {
          return {
            provider: 'PAYOS',
            orderCode: req.orderCode,
            status: 'FAILED',
            verified: true,
            providerTxId: verified.providerTxId,
            amountPaid: verified.amountPaid,
            paidAt: null,
            rawResponse: verified.rawPayload,
          };
        }

        return {
          provider: 'PAYOS',
          orderCode: req.orderCode,
          status: 'PENDING',
          verified: false,
          providerTxId: verified.providerTxId,
          amountPaid: verified.amountPaid,
          paidAt: null,
          rawResponse: verified.rawPayload,
        };
      } catch (error: unknown) {
        const mapped = mapPayosError(error);
        this.logger.warn(
          `Đối soát payOS cho đơn ${req.orderCode} tạm thời không khả dụng: ${mapped.errorCode}`,
        );
        return {
          provider: 'PAYOS',
          orderCode: req.orderCode,
          status: 'UNAVAILABLE',
          verified: false,
          providerTxId: null,
          amountPaid: null,
          paidAt: null,
        };
      }
    }

    return {
      provider: normalizeStoredPaymentProvider(req.provider),
      orderCode: req.orderCode,
      status: 'PENDING',
      verified: false,
      providerTxId: null,
      amountPaid: null,
      paidAt: null,
    };
  }
}
