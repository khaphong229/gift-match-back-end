import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Nguồn dữ liệu hợp lệ cho bảng `supported_bank`:
 * - `TINGEE_DIRECT_DEBIT_CERTIFIED`: Được Tingee xác nhận hỗ trợ Direct Debit cho merchant.
 * - `MERCHANT_WHITELIST_CERTIFIED`: Được đối soát từ whitelist Direct Debit chính thức của merchant.
 * - `TEST_ONLY`: Dữ liệu giả lập CHỈ dùng trong môi trường local/test/UAT (bị chặn tuyệt đối ở Production).
 * - `TINGEE_GET_BANKS_VA_UNVERIFIED`: Dữ liệu lấy từ `/v1/get-banks` (danh sách ngân hàng Banking/VA chung) -> CẤM suy diễn sang Direct Debit.
 * - `MANUAL_DRAFT`: Bản nháp nội bộ chưa được Tingee chứng nhận.
 */
export type SupportedBankSource =
  | 'TINGEE_DIRECT_DEBIT_CERTIFIED'
  | 'MERCHANT_WHITELIST_CERTIFIED'
  | 'TEST_ONLY'
  | 'TINGEE_GET_BANKS_VA_UNVERIFIED'
  | 'MANUAL_DRAFT';

export const SUPPORTED_BANK_SOURCES: readonly SupportedBankSource[] =
  Object.freeze([
    'TINGEE_DIRECT_DEBIT_CERTIFIED',
    'MERCHANT_WHITELIST_CERTIFIED',
    'TEST_ONLY',
    'TINGEE_GET_BANKS_VA_UNVERIFIED',
    'MANUAL_DRAFT',
  ]);

/**
 * Các bí danh nhập tay từ Admin UI (ví dụ `MANUAL_ADMIN_ENTRY` khi thêm/bulk ngân hàng rút tiền)
 * được chuẩn hoá an toàn về `'MANUAL_DRAFT'` trong `billing_db.supported_bank` để khớp `chk_supported_bank_source`
 * mà vẫn giữ nguyên cơ chế chặn kích hoạt Direct Debit khi thiếu chứng nhận thật.
 */
export const MANUAL_ADMIN_BANK_SOURCE_ALIASES: readonly string[] =
  Object.freeze([
    'MANUAL_DRAFT',
    'MANUAL_ADMIN_ENTRY',
    'MANUAL_ADMIN',
    'ADMIN_MANUAL',
    'ADMIN_MANUAL_ENTRY',
    'MANUAL_ENTRY',
    'ADMIN_ENTRY',
    'MANUAL',
    'ADMIN',
  ]);

export function normalizeManualAdminBankSourceAlias(value: string): {
  normalized: string;
  rawSourceAlias: string | null;
} {
  const trimmed = value.trim().toUpperCase();
  if (MANUAL_ADMIN_BANK_SOURCE_ALIASES.includes(trimmed)) {
    return {
      normalized: 'MANUAL_DRAFT',
      rawSourceAlias: trimmed !== 'MANUAL_DRAFT' ? trimmed : null,
    };
  }
  return { normalized: trimmed, rawSourceAlias: null };
}

export function isSupportedBankDbSource(
  value: string,
): value is SupportedBankSource {
  return (SUPPORTED_BANK_SOURCES as readonly string[]).includes(value);
}

export const CERTIFIED_PRODUCTION_DIRECT_DEBIT_SOURCES: readonly SupportedBankSource[] =
  Object.freeze([
    'TINGEE_DIRECT_DEBIT_CERTIFIED',
    'MERCHANT_WHITELIST_CERTIFIED',
  ]);

export const FORBIDDEN_VA_INFERENCE_SOURCES: readonly string[] = Object.freeze([
  'TINGEE_GET_BANKS_VA',
  'TINGEE_GET_BANKS_VA_UNVERIFIED',
  'GET_BANKS_VA',
  'GET_BANKS',
  'VIETQR_GENERAL',
  'BANKING_VA',
  'VIRTUAL_ACCOUNT',
]);

export type DirectDebitExistingMandatePolicy =
  | 'PAUSE_RENEWAL_NOTIFY_USER'
  | 'ALLOW_EXISTING_ACTIVE_MANDATES';

export const DIRECT_DEBIT_EXISTING_MANDATE_POLICIES: readonly DirectDebitExistingMandatePolicy[] =
  Object.freeze([
    'PAUSE_RENEWAL_NOTIFY_USER',
    'ALLOW_EXISTING_ACTIVE_MANDATES',
  ]);

/**
 * Phát hiện mọi nguồn hoặc đường dẫn endpoint thuộc danh sách ngân hàng Banking/VA chung
 * (`GET /v1/get-banks`) — tuyệt đối cấm dùng làm bằng chứng hỗ trợ Direct Debit.
 */
export function isForbiddenBankingVaSourceOrEndpoint(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const normalized = value.trim().toUpperCase();
  if (normalized.length === 0) {
    return false;
  }
  if (FORBIDDEN_VA_INFERENCE_SOURCES.includes(normalized)) {
    return true;
  }
  return (
    normalized.includes('/V1/GET-BANKS') ||
    normalized.includes('GET-BANKS') ||
    normalized.includes('GET_BANKS') ||
    normalized.includes('BANKING_VA') ||
    normalized.includes('VIRTUAL_ACCOUNT')
  );
}

const BANK_BIN_PATTERN = /^[0-9]{6,12}$/;
const PRIVATE_OR_LOCAL_HOST_PATTERN =
  /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1\]?$)/i;

/**
 * Kiểm tra `bank_bin`:
 * - Bắt buộc là `string` (không chấp nhận `number` để tránh mất chữ số `0` ở đầu như `'01201001'`).
 * - Chỉ gồm 6..12 chữ số (`^[0-9]{6,12}$`).
 */
export function isValidBankBin(value: unknown): value is string {
  return typeof value === 'string' && BANK_BIN_PATTERN.test(value);
}

/**
 * Chuẩn hoá và kiểm tra `bank_bin` dạng chuỗi giữ nguyên số `0` ở đầu.
 * Trả về `null` nếu không phải `string` hoặc sai định dạng chữ số.
 */
export function normalizeBankBinString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return BANK_BIN_PATTERN.test(trimmed) ? trimmed : null;
}

/**
 * Kiểm tra `logo_url` của ngân hàng:
 * - Cho phép `null` hoặc `undefined`.
 * - Nếu có giá trị, bắt buộc là URL `https://` hợp lệ, không chứa credentials, không trỏ host nội bộ.
 */
export function isValidBankLogoUrl(logoUrl: unknown): boolean {
  if (logoUrl === null || logoUrl === undefined) {
    return true;
  }
  if (typeof logoUrl !== 'string' || logoUrl.trim().length === 0) {
    return false;
  }
  const trimmed = logoUrl.trim();
  if (trimmed.length > 500) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return false;
  }
  if (PRIVATE_OR_LOCAL_HOST_PATTERN.test(parsed.hostname)) {
    return false;
  }
  return true;
}

/**
 * Kiểm tra nguồn `source` có được phép dùng cho Direct Debit hay không:
 * - Cấm tuyệt đối suy diễn từ `GET /v1/get-banks` (`TINGEE_GET_BANKS_VA*`).
 * - `TEST_ONLY` chỉ được chấp nhận khi `isProduction === false`.
 */
export function isCertifiedDirectDebitSource(
  source: unknown,
  isProduction: boolean,
): boolean {
  if (typeof source !== 'string') {
    return false;
  }
  const normalized = source.trim().toUpperCase();
  if (FORBIDDEN_VA_INFERENCE_SOURCES.includes(normalized)) {
    return false;
  }
  if (
    normalized === 'TINGEE_DIRECT_DEBIT_CERTIFIED' ||
    normalized === 'MERCHANT_WHITELIST_CERTIFIED'
  ) {
    return true;
  }
  if (normalized === 'TEST_ONLY') {
    return !isProduction;
  }
  return false;
}

export interface SupportedBankEligibilityOptions {
  isProduction: boolean;
  merchantWhitelistBins?: readonly string[] | null;
}

export interface SupportedBankEligibilityCheck {
  eligible: boolean;
  reasonCode:
    | 'ELIGIBLE'
    | 'INVALID_BANK_BIN'
    | 'INVALID_LOGO_URL'
    | 'VA_SOURCE_INFERENCE_FORBIDDEN'
    | 'TEST_FIXTURE_FORBIDDEN_IN_PRODUCTION'
    | 'UNCERTIFIED_SOURCE'
    | 'PROVIDER_NOT_SUPPORTED'
    | 'MISSING_VERIFIED_AT'
    | 'ADMIN_DISABLED'
    | 'NOT_IN_MERCHANT_WHITELIST';
}

/**
 * Đánh giá một dòng `supported_bank` có đủ điều kiện hiển thị & sử dụng cho Direct Debit hay không.
 * Fail-closed ở mọi bước kiểm tra.
 */
export function evaluateSupportedBankEligibility(
  row: {
    bank_bin: unknown;
    logo_url?: unknown;
    provider_supported: unknown;
    verified_at: unknown;
    source: unknown;
    enabled: unknown;
    supports_auto_renew?: unknown;
    deleted_at?: unknown;
  },
  options: SupportedBankEligibilityOptions,
): SupportedBankEligibilityCheck {
  if (row.deleted_at !== null && row.deleted_at !== undefined) {
    return { eligible: false, reasonCode: 'ADMIN_DISABLED' };
  }
  if (!isValidBankBin(row.bank_bin)) {
    return { eligible: false, reasonCode: 'INVALID_BANK_BIN' };
  }
  if (!isValidBankLogoUrl(row.logo_url)) {
    return { eligible: false, reasonCode: 'INVALID_LOGO_URL' };
  }
  if (row.supports_auto_renew === false) {
    return { eligible: false, reasonCode: 'ADMIN_DISABLED' };
  }
  const normalizedSource =
    typeof row.source === 'string' ? row.source.trim().toUpperCase() : '';
  if (FORBIDDEN_VA_INFERENCE_SOURCES.includes(normalizedSource)) {
    return { eligible: false, reasonCode: 'VA_SOURCE_INFERENCE_FORBIDDEN' };
  }
  if (normalizedSource === 'TEST_ONLY' && options.isProduction) {
    return {
      eligible: false,
      reasonCode: 'TEST_FIXTURE_FORBIDDEN_IN_PRODUCTION',
    };
  }
  if (!isCertifiedDirectDebitSource(normalizedSource, options.isProduction)) {
    return { eligible: false, reasonCode: 'UNCERTIFIED_SOURCE' };
  }
  if (row.provider_supported !== true) {
    return { eligible: false, reasonCode: 'PROVIDER_NOT_SUPPORTED' };
  }
  if (
    row.verified_at === null ||
    row.verified_at === undefined ||
    String(row.verified_at).trim() === ''
  ) {
    return { eligible: false, reasonCode: 'MISSING_VERIFIED_AT' };
  }
  if (row.enabled !== true) {
    return { eligible: false, reasonCode: 'ADMIN_DISABLED' };
  }
  if (
    Array.isArray(options.merchantWhitelistBins) &&
    options.merchantWhitelistBins.length > 0 &&
    !options.merchantWhitelistBins.includes(row.bank_bin)
  ) {
    return { eligible: false, reasonCode: 'NOT_IN_MERCHANT_WHITELIST' };
  }
  return { eligible: true, reasonCode: 'ELIGIBLE' };
}

export class DirectDebitBankAuditDto {
  @ApiPropertyOptional({
    example: 'tingee-merchant-onboarding',
    nullable: true,
    description: 'Người/hệ thống xác minh chứng nhận Direct Debit với Tingee',
  })
  verifiedBy!: string | null;

  @ApiPropertyOptional({
    example: 'admin-billing',
    nullable: true,
    description: 'Người cập nhật cấu hình ngân hàng gần nhất',
  })
  updatedBy!: string | null;

  @ApiProperty({
    example: '2026-11-09T06:00:00.000Z',
    description: 'Thời điểm cập nhật bản ghi gần nhất (ISO-8601)',
  })
  updatedAt!: string;
}

export class DirectDebitSupportedBankItemDto {
  @ApiProperty({
    example: '01201001',
    description:
      'Mã BIN ngân hàng dạng chuỗi (giữ nguyên chữ số 0 ở đầu, không ép kiểu số nguyên)',
  })
  bankBin!: string;

  @ApiProperty({
    example: 'VCB',
    description: 'Mã viết tắt ngân hàng',
  })
  bankCode!: string;

  @ApiProperty({
    example: 'Ngân hàng TMCP Ngoại thương Việt Nam',
    description: 'Tên đầy đủ của ngân hàng',
  })
  bankName!: string;

  @ApiPropertyOptional({
    example: 'Vietcombank',
    nullable: true,
    description: 'Tên thương hiệu ngắn gọn',
  })
  shortName!: string | null;

  @ApiPropertyOptional({
    example: 'https://cdn.tingee.vn/banks/vcb.png',
    nullable: true,
    description: 'URL logo ngân hàng qua HTTPS đã kiểm tra hợp lệ',
  })
  logoUrl!: string | null;

  @ApiProperty({
    example: 'TINGEE',
    description: 'Đối tác cổng thanh toán chứng nhận Direct Debit',
  })
  provider!: string;

  @ApiProperty({
    example: true,
    description:
      'Cờ xác nhận Tingee hỗ trợ Direct Debit cho merchant (luôn true trong danh sách trả về)',
  })
  providerSupported!: true;

  @ApiProperty({
    example: '2026-11-09T06:00:00.000Z',
    description: 'Thời điểm xác nhận hỗ trợ Direct Debit với Tingee (ISO-8601)',
  })
  verifiedAt!: string;

  @ApiProperty({
    example: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
    enum: [
      'TINGEE_DIRECT_DEBIT_CERTIFIED',
      'MERCHANT_WHITELIST_CERTIFIED',
      'TEST_ONLY',
    ],
    description:
      'Nguồn chứng nhận Direct Debit (tuyệt đối không suy từ /v1/get-banks)',
  })
  source!: SupportedBankSource;

  @ApiProperty({
    example: true,
    description: 'Cờ admin bật hiển thị ngân hàng (luôn true khi trả về)',
  })
  enabled!: true;

  @ApiProperty({
    example: 1,
    description: 'Thứ tự ưu tiên hiển thị trên giao diện',
  })
  displayOrder!: number;

  @ApiProperty({
    example: 1,
    description: 'Phiên bản cấu hình bản ghi ngân hàng',
  })
  version!: number;

  @ApiProperty({
    example: false,
    description:
      'Đánh dấu bản ghi fixture chỉ phục vụ kiểm thử (`source = TEST_ONLY`)',
  })
  isTestFixture!: boolean;

  @ApiProperty({
    type: () => DirectDebitBankAuditDto,
    description: 'Thông tin đối soát & audit cấu hình ngân hàng',
  })
  audit!: DirectDebitBankAuditDto;
}

export class DirectDebitSupportedBanksResponseDto {
  @ApiProperty({
    type: () => [DirectDebitSupportedBankItemDto],
    description:
      'Danh sách ngân hàng Direct Debit đã được Tingee chứng nhận cho merchant và được admin bật',
  })
  banks!: DirectDebitSupportedBankItemDto[];

  @ApiProperty({
    example: 0,
    description: 'Tổng số ngân hàng đủ điều kiện trả về',
  })
  total!: number;

  @ApiProperty({
    example: 'TINGEE',
    description: 'Nhà cung cấp dịch vụ Direct Debit',
  })
  provider!: 'TINGEE';

  @ApiProperty({
    example: 'uat',
    enum: ['uat', 'production'],
    description: 'Môi trường Tingee hiện tại',
  })
  environment!: 'uat' | 'production';

  @ApiProperty({
    example: false,
    description:
      'True khi merchant đã có ít nhất một ngân hàng Direct Debit được chứng nhận hợp lệ',
  })
  whitelistReady!: boolean;

  @ApiPropertyOptional({
    example:
      'BLOCKED_MISSING_TINGEE_DIRECT_DEBIT_WHITELIST: Chưa có danh sách ngân hàng Direct Debit được Tingee chứng nhận cho merchant. Hệ thống không suy diễn từ GET /v1/get-banks và không tạo dữ liệu giả Production.',
    nullable: true,
    description:
      'Thông báo blocker khi chưa có whitelist ngân hàng Direct Debit thật từ Tingee',
  })
  providerBlocker!: string | null;
}
