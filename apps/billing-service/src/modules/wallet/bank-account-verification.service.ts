import {
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { TINGEE_CLIENT, TingeeClient } from '../tingee/tingee.client';
import { TingeeError } from '../tingee/tingee.errors';
import {
  BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT,
  BankAccountLookupHttpTransport,
  FetchBankAccountLookupHttpTransport,
} from './bank-account-lookup-http.transport';

export {
  BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT,
  FetchBankAccountLookupHttpTransport,
};
export type {
  BankAccountLookupHttpRequest,
  BankAccountLookupHttpResponse,
  BankAccountLookupHttpTransport,
} from './bank-account-lookup-http.transport';

export type BankAccountInquiryProvider = 'VIETQR_NAPAS' | 'TINGEE_DIRECT_LINK';

export type BankAccountInquiryOutcome =
  | {
      status: 'FOUND';
      provider: BankAccountInquiryProvider;
      accountName: string;
      providerCode: string;
    }
  | {
      status: 'NOT_FOUND';
      provider: BankAccountInquiryProvider;
      providerCode: string | null;
      reason: 'BANK_ACCOUNT_NOT_FOUND';
    };

const VIETQR_LOOKUP_ENDPOINT = 'https://api.vietqr.io/v2/lookup';
const DEFAULT_LOOKUP_TIMEOUT_MS = 10_000;

const ACCOUNT_NOT_FOUND_MESSAGE_PATTERN =
  /not\s*found|does\s*not\s*exist|invalid\s*account|invalid\s*beneficiary|không\s*tìm\s*thấy|không\s*tồn\s*tại|số\s*tài\s*khoản\s*không\s*hợp\s*lệ|tài\s*khoản\s*không\s*hợp\s*lệ|sai\s*số\s*tài\s*khoản/i;

const PROVIDER_UNAVAILABLE_MESSAGE_PATTERN =
  /unauthorized|forbidden|api\s*key|client\s*id|quota|rate\s*limit|too\s*many|maintenance|bảo\s*trì|tạm\s*thời\s*bị\s*dừng|tạm\s*dừng|chưa\s*được\s*kích\s*hoạt|không\s*hỗ\s*trợ|service\s*unavailable|timeout/i;

/**
 * Chuẩn hóa tên chủ tài khoản ngân hàng tiếng Việt sang dạng in hoa không dấu,
 * gộp khoảng trắng và xử lý riêng chữ `Đ`/`đ` để so khớp chính xác với dữ liệu NAPAS/VietQR/Tingee.
 */
export function normalizeBankHolderNameForComparison(raw: string): string {
  return raw
    .replace(/[Đđ]/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,'-]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function resolveTimeoutMs(): number {
  const raw = Number(process.env.VIETQR_LOOKUP_TIMEOUT_MS ?? '');
  if (Number.isFinite(raw) && raw >= 1000 && raw <= 30_000) {
    return Math.trunc(raw);
  }
  return DEFAULT_LOOKUP_TIMEOUT_MS;
}

/**
 * Dịch vụ tra cứu tên chủ tài khoản ngân hàng thực tế qua nhà cung cấp bên thứ ba (fail-closed):
 * - Ưu tiên **VietQR / NAPAS Account Lookup** (`POST https://api.vietqr.io/v2/lookup`) khi cấu hình
 *   `VIETQR_LOOKUP_CLIENT_ID` & `VIETQR_LOOKUP_API_KEY`.
 * - Hỗ trợ **Tingee Direct Link** (`POST /v1/direct-link/financial-utility/validate-charge-account`)
 *   khi tài khoản merchant Tingee được kích hoạt tính năng tra cứu.
 * - Tuyệt đối KHÔNG giả lập `VERIFIED` khi thiếu khóa hoặc provider tạm dừng tính năng.
 */
@Injectable()
export class BankAccountVerificationService {
  private readonly logger = new Logger(BankAccountVerificationService.name);

  constructor(
    @Optional()
    @Inject(TINGEE_CLIENT)
    private readonly tingeeClient?: TingeeClient,
    @Optional()
    @Inject(BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT)
    private readonly lookupTransport?: BankAccountLookupHttpTransport,
  ) {}

  async inquireAccountHolder(input: {
    bankBin: string;
    accountNumber: string;
  }): Promise<BankAccountInquiryOutcome> {
    const providerMode = (
      process.env.BANK_ACCOUNT_VERIFICATION_PROVIDER ?? 'AUTO'
    )
      .trim()
      .toUpperCase();

    const vietQrClientId = (
      process.env.VIETQR_LOOKUP_CLIENT_ID ??
      process.env.VIETQR_CLIENT_ID ??
      ''
    ).trim();
    const vietQrApiKey = (
      process.env.VIETQR_LOOKUP_API_KEY ??
      process.env.VIETQR_API_KEY ??
      ''
    ).trim();
    const isVietQrConfigured =
      vietQrClientId.length > 0 && vietQrApiKey.length > 0;
    const isTingeeConfigured = Boolean(this.tingeeClient?.isConfigured);

    if (providerMode === 'VIETQR') {
      if (!isVietQrConfigured) {
        throw new ServiceUnavailableException({
          errorCode: 'BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED',
          message:
            'Chưa cấu hình VIETQR_LOOKUP_CLIENT_ID và VIETQR_LOOKUP_API_KEY để tra cứu tài khoản ngân hàng qua VietQR/NAPAS.',
        });
      }
      return this.inquireViaVietQr(input, vietQrClientId, vietQrApiKey);
    }

    if (providerMode === 'TINGEE') {
      if (!isTingeeConfigured) {
        throw new ServiceUnavailableException({
          errorCode: 'BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED',
          message:
            'Chưa cấu hình Tingee Open API (TINGEE_CLIENT_ID và TINGEE_SECRET_TOKEN) để tra cứu tài khoản ngân hàng.',
        });
      }
      return this.inquireViaTingee(input);
    }

    if (isVietQrConfigured) {
      return this.inquireViaVietQr(input, vietQrClientId, vietQrApiKey);
    }

    if (isTingeeConfigured) {
      return this.inquireViaTingee(input);
    }

    throw new ServiceUnavailableException({
      errorCode: 'BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED',
      message:
        'Chưa cấu hình cổng tra cứu tài khoản ngân hàng (VietQR/NAPAS hoặc Tingee Direct Link). Vui lòng cấu hình VIETQR_LOOKUP_CLIENT_ID và VIETQR_LOOKUP_API_KEY.',
    });
  }

  private async inquireViaVietQr(
    input: { bankBin: string; accountNumber: string },
    clientId: string,
    apiKey: string,
  ): Promise<BankAccountInquiryOutcome> {
    if (!this.lookupTransport) {
      throw new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message: 'Transport tra cứu VietQR/NAPAS chưa sẵn sàng.',
      });
    }

    const response = await this.lookupTransport.postJson({
      url: VIETQR_LOOKUP_ENDPOINT,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'x-client-id': clientId,
        'x-api-key': apiKey,
      },
      bodyText: JSON.stringify({
        bin: input.bankBin.trim(),
        accountNumber: input.accountNumber.trim(),
      }),
      timeoutMs: resolveTimeoutMs(),
    });

    if (response.status === 401 || response.status === 403) {
      this.logger.warn(
        `VietQR NAPAS lookup từ chối xác thực (HTTP ${response.status}).`,
      );
      throw new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message:
          'Thông tin xác thực VietQR/NAPAS (x-client-id / x-api-key) không hợp lệ hoặc chưa được kích hoạt.',
      });
    }

    if (response.status === 429) {
      this.logger.warn('VietQR NAPAS lookup vượt hạn mức truy vấn (HTTP 429).');
      throw new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message:
          'Cổng tra cứu tài khoản ngân hàng VietQR/NAPAS tạm thời hết hạn mức truy vấn. Vui lòng thử lại sau.',
      });
    }

    if (response.status >= 500) {
      this.logger.warn(
        `VietQR NAPAS lookup trả lỗi máy chủ (HTTP ${response.status}).`,
      );
      throw new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message:
          'Cổng tra cứu tài khoản ngân hàng VietQR/NAPAS đang gặp sự cố. Vui lòng thử lại sau.',
      });
    }

    let parsed: unknown = null;
    try {
      parsed =
        response.bodyText.trim().length > 0
          ? (JSON.parse(response.bodyText) as unknown)
          : null;
    } catch {
      parsed = null;
    }

    if (!isJsonRecord(parsed)) {
      throw new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message:
          'Phản hồi từ cổng tra cứu VietQR/NAPAS không đúng định dạng JSON.',
      });
    }

    const providerCode = readTrimmedString(parsed.code);
    const providerDesc =
      readTrimmedString(parsed.desc) ?? readTrimmedString(parsed.message) ?? '';

    if (providerCode === '00') {
      const data = isJsonRecord(parsed.data) ? parsed.data : null;
      const accountName = data ? readTrimmedString(data.accountName) : null;
      if (accountName !== null) {
        return {
          status: 'FOUND',
          provider: 'VIETQR_NAPAS',
          accountName,
          providerCode,
        };
      }
      return {
        status: 'NOT_FOUND',
        provider: 'VIETQR_NAPAS',
        providerCode,
        reason: 'BANK_ACCOUNT_NOT_FOUND',
      };
    }

    if (
      providerCode === '401' ||
      providerCode === '403' ||
      providerCode === '429' ||
      providerCode === '500' ||
      providerCode === '503' ||
      PROVIDER_UNAVAILABLE_MESSAGE_PATTERN.test(providerDesc)
    ) {
      throw new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message:
          'Cổng tra cứu tài khoản ngân hàng VietQR/NAPAS hiện tạm thời không khả dụng. Vui lòng thử lại sau.',
      });
    }

    return {
      status: 'NOT_FOUND',
      provider: 'VIETQR_NAPAS',
      providerCode,
      reason: 'BANK_ACCOUNT_NOT_FOUND',
    };
  }

  private async inquireViaTingee(input: {
    bankBin: string;
    accountNumber: string;
  }): Promise<BankAccountInquiryOutcome> {
    if (!this.tingeeClient || !this.tingeeClient.isConfigured) {
      throw new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED',
        message:
          'Chưa cấu hình Tingee Open API để xác minh tài khoản ngân hàng.',
      });
    }

    try {
      const result = await this.tingeeClient.directLinkValidateChargeAccount({
        bankBin: input.bankBin.trim(),
        accountNumber: input.accountNumber.trim(),
      });

      if (result.accountName !== null && result.accountName.trim().length > 0) {
        return {
          status: 'FOUND',
          provider: 'TINGEE_DIRECT_LINK',
          accountName: result.accountName.trim(),
          providerCode: result.rawCode,
        };
      }

      throw new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message:
          'Cổng Tingee không trả về tên chủ tài khoản để đối chiếu. Vui lòng cấu hình VietQR/NAPAS Lookup để xác minh chủ tài khoản.',
      });
    } catch (error: unknown) {
      if (error instanceof ServiceUnavailableException) {
        throw error;
      }

      if (error instanceof TingeeError) {
        if (error.kind === 'NOT_CONFIGURED') {
          throw new ServiceUnavailableException({
            errorCode: 'BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED',
            message: 'Chưa cấu hình đầy đủ thông tin xác thực Tingee Open API.',
          });
        }

        const providerMessage = error.providerMessage ?? '';
        if (
          error.kind === 'BUSINESS' &&
          ACCOUNT_NOT_FOUND_MESSAGE_PATTERN.test(providerMessage) &&
          !PROVIDER_UNAVAILABLE_MESSAGE_PATTERN.test(providerMessage)
        ) {
          return {
            status: 'NOT_FOUND',
            provider: 'TINGEE_DIRECT_LINK',
            providerCode: error.providerCode,
            reason: 'BANK_ACCOUNT_NOT_FOUND',
          };
        }

        this.logger.warn(
          `Tingee validate-charge-account không khả dụng (${error.kind}, code=${error.providerCode ?? 'n/a'}).`,
        );

        const isFeaturePaused =
          PROVIDER_UNAVAILABLE_MESSAGE_PATTERN.test(providerMessage);
        throw new ServiceUnavailableException({
          errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
          message: isFeaturePaused
            ? 'Tính năng tra cứu tài khoản trên tài khoản merchant Tingee hiện đang tạm dừng hoạt động. Vui lòng kích hoạt Direct Link với Tingee hoặc cấu hình VIETQR_LOOKUP_CLIENT_ID & VIETQR_LOOKUP_API_KEY để xác minh qua NAPAS/VietQR.'
            : 'Cổng xác minh tài khoản ngân hàng Tingee hiện không khả dụng. Vui lòng thử lại sau hoặc cấu hình VietQR/NAPAS Lookup.',
        });
      }

      throw new ServiceUnavailableException({
        errorCode: 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        message:
          'Không thể kết nối tới cổng xác minh tài khoản ngân hàng lúc này. Vui lòng thử lại sau.',
      });
    }
  }
}
