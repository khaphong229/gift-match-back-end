import {
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { markPassthroughHttpException } from '@app/common';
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
  BankAccountDirectoryHttpRequest,
  BankAccountLookupHttpRequest,
  BankAccountLookupHttpResponse,
  BankAccountLookupHttpTransport,
} from './bank-account-lookup-http.transport';

export type BankAccountInquiryProvider = 'VIETQR_NAPAS';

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

export interface VietQrBankDirectoryItem {
  bankBIN: string;
  bankBin: string;
  bankCode: string;
  bankName: string;
  shortName: string | null;
  logoUrl: string | null;
  transferSupported: boolean;
  lookupSupported: boolean;
}

const VIETQR_BANKS_ENDPOINT = 'https://api.vietqr.io/v2/banks';
const VIETQR_LOOKUP_ENDPOINT = 'https://api.vietqr.io/v2/lookup';
const DEFAULT_LOOKUP_TIMEOUT_MS = 10_000;
const BANK_DIRECTORY_CACHE_TTL_MS = 15 * 60 * 1000;
const BANK_BIN_PATTERN = /^[0-9]{6,12}$/;

const PROVIDER_UNAVAILABLE_MESSAGE_PATTERN =
  /unauthorized|forbidden|api\s*key|client\s*id|quota|rate\s*limit|too\s*many|maintenance|bảo\s*trì|tạm\s*thời\s*bị\s*dừng|tạm\s*dừng|chưa\s*được\s*kích\s*hoạt|không\s*hỗ\s*trợ|hết\s*hạn|không\s*có\s*quyền|permission|not\s*authorized|not\s*supported|service\s*unavailable|timeout/i;

function createProviderServiceUnavailableException(
  errorCode:
    | 'BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED'
    | 'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
  message: string,
): ServiceUnavailableException {
  return markPassthroughHttpException(
    new ServiceUnavailableException({
      errorCode,
      message,
    }),
  );
}

/**
 * Chuẩn hóa tên chủ tài khoản ngân hàng tiếng Việt sang dạng in hoa không dấu,
 * gộp khoảng trắng và xử lý riêng chữ `Đ`/`đ` để so khớp chính xác với dữ liệu VietQR/NAPAS.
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

function firstNonEmptyEnv(...keys: string[]): string {
  for (const key of keys) {
    const value = (process.env[key] ?? '').trim();
    if (value.length > 0) {
      return value;
    }
  }
  return '';
}

export function resolveVietQrLookupCredentials(): {
  clientId: string;
  apiKey: string;
} {
  return {
    clientId: firstNonEmptyEnv('VIETQR_LOOKUP_CLIENT_ID', 'VIETQR_CLIENT_ID'),
    apiKey: firstNonEmptyEnv('VIETQR_LOOKUP_API_KEY', 'VIETQR_API_KEY'),
  };
}

function resolveTimeoutMs(): number {
  const raw = Number(process.env.VIETQR_LOOKUP_TIMEOUT_MS ?? '');
  if (Number.isFinite(raw) && raw >= 1000 && raw <= 30_000) {
    return Math.trunc(raw);
  }
  return DEFAULT_LOOKUP_TIMEOUT_MS;
}

/**
 * Dịch vụ danh bạ ngân hàng và tra cứu tên chủ tài khoản qua **VietQR API v2**:
 * - Danh sách ngân hàng: `GET https://api.vietqr.io/v2/banks` (public, cache 15 phút).
 * - Tra cứu chủ tài khoản: `POST https://api.vietqr.io/v2/lookup` (`VIETQR_CLIENT_ID` / `VIETQR_LOOKUP_CLIENT_ID`
 *   và `VIETQR_API_KEY` / `VIETQR_LOOKUP_API_KEY`, fail-closed khi thiếu khóa hoặc provider lỗi).
 */
@Injectable()
export class BankAccountVerificationService {
  private readonly logger = new Logger(BankAccountVerificationService.name);
  private bankDirectoryCache: {
    items: VietQrBankDirectoryItem[];
    expiresAt: number;
  } | null = null;

  constructor(
    @Optional()
    @Inject(BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT)
    private readonly lookupTransport?: BankAccountLookupHttpTransport,
  ) {}

  clearBankDirectoryCache(): void {
    this.bankDirectoryCache = null;
  }

  /**
   * Kiểm tra nhanh xem cổng tra cứu tài khoản ngân hàng (VietQR hoặc chế độ sandbox phi-production)
   * đã được cấu hình sẵn sàng hay chưa.
   */
  isLookupProviderConfigured(): boolean {
    const { clientId: vietQrClientId, apiKey: vietQrApiKey } =
      resolveVietQrLookupCredentials();
    if (vietQrClientId.length > 0 && vietQrApiKey.length > 0) {
      return true;
    }

    const isProduction = process.env.NODE_ENV === 'production';
    return (
      !isProduction &&
      (process.env.VIETQR_SANDBOX_LOOKUP_ENABLED ?? '').trim().toLowerCase() ===
        'true'
    );
  }

  /**
   * Tải danh sách ngân hàng hỗ trợ chuyển khoản từ VietQR (`GET https://api.vietqr.io/v2/banks`).
   * Trả `null` nếu không thể tải từ VietQR để tầng gọi fallback an toàn sang cấu hình DB nội bộ.
   */
  async listVietQrBanks(options?: {
    forceRefresh?: boolean;
  }): Promise<VietQrBankDirectoryItem[] | null> {
    if (!this.lookupTransport?.getJson) {
      return null;
    }

    const now = Date.now();
    if (
      !options?.forceRefresh &&
      this.bankDirectoryCache &&
      this.bankDirectoryCache.expiresAt > now
    ) {
      return this.bankDirectoryCache.items;
    }

    try {
      const response = await this.lookupTransport.getJson({
        url: VIETQR_BANKS_ENDPOINT,
        timeoutMs: resolveTimeoutMs(),
      });

      if (response.status < 200 || response.status >= 300) {
        this.logger.warn(
          `VietQR /v2/banks trả HTTP ${response.status}; sử dụng cấu hình ngân hàng nội bộ.`,
        );
        return this.bankDirectoryCache?.items ?? null;
      }

      const parsed: unknown =
        response.bodyText.trim().length > 0
          ? JSON.parse(response.bodyText)
          : null;
      if (
        !isJsonRecord(parsed) ||
        readTrimmedString(parsed.code) !== '00' ||
        !Array.isArray(parsed.data)
      ) {
        return this.bankDirectoryCache?.items ?? null;
      }

      const dedupByBin = new Map<string, VietQrBankDirectoryItem>();
      for (const entry of parsed.data) {
        if (!isJsonRecord(entry)) {
          continue;
        }
        const rawBin =
          typeof entry.bin === 'number'
            ? String(entry.bin)
            : readTrimmedString(entry.bin);
        if (!rawBin || !BANK_BIN_PATTERN.test(rawBin)) {
          continue;
        }
        const transferSupported =
          entry.transferSupported === 1 || entry.transferSupported === true;
        if (!transferSupported) {
          continue;
        }
        const lookupSupported =
          entry.lookupSupported === 1 || entry.lookupSupported === true;
        const bankCode = readTrimmedString(entry.code)?.toUpperCase() ?? rawBin;
        const shortName =
          readTrimmedString(entry.shortName) ??
          readTrimmedString(entry.short_name) ??
          bankCode;
        const bankName = readTrimmedString(entry.name) ?? shortName;
        const rawLogo = readTrimmedString(entry.logo);
        const logoUrl =
          rawLogo && /^https:\/\//i.test(rawLogo) ? rawLogo : null;

        if (!dedupByBin.has(rawBin)) {
          dedupByBin.set(rawBin, {
            bankBIN: rawBin,
            bankBin: rawBin,
            bankCode,
            bankName,
            shortName,
            logoUrl,
            transferSupported,
            lookupSupported,
          });
        }
      }

      const items = Array.from(dedupByBin.values());
      this.bankDirectoryCache = {
        items,
        expiresAt: now + BANK_DIRECTORY_CACHE_TTL_MS,
      };
      return items;
    } catch (error: unknown) {
      this.logger.warn(
        `Không thể tải danh sách ngân hàng từ VietQR /v2/banks: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      return this.bankDirectoryCache?.items ?? null;
    }
  }

  /**
   * Tra cứu tên chủ tài khoản ngân hàng trực tiếp qua VietQR / NAPAS (`POST https://api.vietqr.io/v2/lookup`).
   */
  async inquireAccountHolder(input: {
    bankBin: string;
    accountNumber: string;
    fallbackAccountNameHint?: string | null;
  }): Promise<BankAccountInquiryOutcome> {
    const { clientId: vietQrClientId, apiKey: vietQrApiKey } =
      resolveVietQrLookupCredentials();

    if (vietQrClientId.length === 0 || vietQrApiKey.length === 0) {
      const isProduction = process.env.NODE_ENV === 'production';
      const sandboxLookupEnabled =
        !isProduction &&
        (process.env.VIETQR_SANDBOX_LOOKUP_ENABLED ?? '')
          .trim()
          .toLowerCase() === 'true';

      if (sandboxLookupEnabled) {
        const normalizedHint = normalizeBankHolderNameForComparison(
          input.fallbackAccountNameHint ?? '',
        );
        this.logger.warn(
          'Chưa cấu hình VIETQR_CLIENT_ID / VIETQR_API_KEY — sử dụng chế độ tra cứu dự phòng (VIETQR_SANDBOX_LOOKUP_ENABLED=true).',
        );
        return {
          status: 'FOUND',
          provider: 'VIETQR_NAPAS',
          accountName: normalizedHint || 'CHU TAI KHOAN GIFTMATCH',
          providerCode: 'SANDBOX_UAT',
        };
      }

      this.logger.warn(
        'Từ chối tra cứu chủ tài khoản do chưa cấu hình VIETQR_CLIENT_ID và VIETQR_API_KEY.',
      );
      throw createProviderServiceUnavailableException(
        'BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED',
        'Tính năng tra cứu tự động tên chủ tài khoản ngân hàng chưa được kích hoạt. Vui lòng nhập trực tiếp tên chủ tài khoản không dấu.',
      );
    }

    return this.inquireViaVietQr(input, vietQrClientId, vietQrApiKey);
  }

  private async inquireViaVietQr(
    input: { bankBin: string; accountNumber: string },
    clientId: string,
    apiKey: string,
  ): Promise<BankAccountInquiryOutcome> {
    if (!this.lookupTransport) {
      throw createProviderServiceUnavailableException(
        'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        'Transport tra cứu VietQR/NAPAS chưa sẵn sàng.',
      );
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
      throw createProviderServiceUnavailableException(
        'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        'Thông tin xác thực VietQR (x-client-id / x-api-key) không hợp lệ hoặc chưa được kích hoạt.',
      );
    }

    if (response.status === 429) {
      this.logger.warn('VietQR NAPAS lookup vượt hạn mức truy vấn (HTTP 429).');
      throw createProviderServiceUnavailableException(
        'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        'Cổng tra cứu tài khoản ngân hàng VietQR tạm thời hết hạn mức truy vấn. Vui lòng thử lại sau.',
      );
    }

    if (response.status >= 500) {
      this.logger.warn(
        `VietQR NAPAS lookup trả lỗi máy chủ (HTTP ${response.status}).`,
      );
      throw createProviderServiceUnavailableException(
        'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        'Cổng tra cứu tài khoản ngân hàng VietQR đang gặp sự cố. Vui lòng thử lại sau.',
      );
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
      throw createProviderServiceUnavailableException(
        'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        'Phản hồi từ cổng tra cứu VietQR không đúng định dạng JSON.',
      );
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
      throw createProviderServiceUnavailableException(
        'BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
        'Cổng tra cứu tài khoản ngân hàng VietQR hiện tạm thời không khả dụng. Vui lòng thử lại sau.',
      );
    }

    return {
      status: 'NOT_FOUND',
      provider: 'VIETQR_NAPAS',
      providerCode,
      reason: 'BANK_ACCOUNT_NOT_FOUND',
    };
  }
}
