import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const BANK_BIN_PATTERN = /^[0-9]{6,12}$/;

export const SUPPORTED_BANK_DB_SOURCES = [
  'VIETQR_DIRECTORY',
  'PAYOS_DIRECTORY',
  'MANUAL_ADMIN_ENTRY',
  'MANUAL_DRAFT',
  'TEST_ONLY',
  // Giữ tương thích đọc dữ liệu lịch sử đã lưu trước khi loại bỏ Tingee Direct Debit
  'TINGEE_DIRECT_DEBIT_CERTIFIED',
  'MERCHANT_WHITELIST_CERTIFIED',
  'TINGEE_GET_BANKS_VA_UNVERIFIED',
] as const;

export type SupportedBankSource = (typeof SUPPORTED_BANK_DB_SOURCES)[number];

export function isSupportedBankDbSource(
  value: string,
): value is SupportedBankSource {
  return (SUPPORTED_BANK_DB_SOURCES as readonly string[]).includes(value);
}

export function normalizeBankBinString(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!BANK_BIN_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed;
}

const LOCAL_BANK_LOGO_PATH_REGEX =
  /^\/api\/v1\/videos\/media\/bank_logo_[A-Za-z0-9_-]{6,80}\.(?:jpg|jpeg|png|webp|svg)$/;

export function isValidBankLogoUrl(raw: unknown): boolean {
  if (raw === null || raw === undefined || raw === '') {
    return true;
  }
  if (typeof raw !== 'string') {
    return false;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 500) {
    return false;
  }
  if (LOCAL_BANK_LOGO_PATH_REGEX.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return true;
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
      LOCAL_BANK_LOGO_PATH_REGEX.test(parsed.pathname)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function parseOptionalBoolean(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') {
    return true;
  }
  if (normalized === 'false' || normalized === '0') {
    return false;
  }
  return undefined;
}

export class AdminBankAuditEntryDto {
  @ApiProperty({ example: 2 })
  version!: number;

  @ApiProperty({
    example: 'UPDATED',
    enum: ['CREATED', 'UPDATED', 'ENABLED', 'DISABLED', 'DELETED'],
  })
  action!: 'CREATED' | 'UPDATED' | 'ENABLED' | 'DISABLED' | 'DELETED';

  @ApiProperty({ example: 'admin:1' })
  actor!: string;

  @ApiProperty({ example: '2026-11-27T08:00:00.000Z' })
  at!: string;

  @ApiPropertyOptional({
    example: 'Cập nhật cấu hình ngân hàng',
    nullable: true,
  })
  note!: string | null;

  @ApiPropertyOptional({ type: Object, nullable: true })
  before!: Record<string, unknown> | null;

  @ApiPropertyOptional({ type: Object, nullable: true })
  after!: Record<string, unknown> | null;
}

export class AdminListBanksQueryDto {
  @ApiPropertyOptional({
    example: true,
    description: 'Lọc theo trạng thái bật/tắt ngân hàng (enabled)',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value))
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Lọc theo cờ hỗ trợ rút tiền (supportsWithdrawal)',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value))
  @IsBoolean()
  supportsWithdrawal?: boolean;

  @ApiPropertyOptional({
    example: false,
    description: 'Bao gồm các ngân hàng đã xóa mềm (mặc định false)',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value))
  @IsBoolean()
  includeDeleted?: boolean;

  @ApiPropertyOptional({
    example: 'VCB',
    description:
      'Tìm kiếm theo bankBin, bankCode, bankName, shortName hoặc note',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class AdminCreateBankDto {
  @ApiProperty({
    example: '970436',
    type: String,
    description:
      'Mã BIN ngân hàng dạng chuỗi 6..12 chữ số (giữ nguyên chữ số 0 ở đầu, không chấp nhận kiểu number)',
  })
  @Allow()
  bankBin!: unknown;

  @ApiProperty({
    example: 'VCB',
    description: 'Mã viết tắt ngân hàng (1..40 ký tự)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  bankCode!: string;

  @ApiProperty({
    example: 'Ngân hàng TMCP Ngoại thương Việt Nam',
    description: 'Tên đầy đủ của ngân hàng',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  bankName!: string;

  @ApiPropertyOptional({ example: 'Vietcombank', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  shortName?: string | null;

  @ApiPropertyOptional({
    example: 'https://api.vietqr.io/img/VCB.png',
    nullable: true,
    description: 'URL logo ngân hàng qua HTTPS hợp lệ',
  })
  @IsOptional()
  @Allow()
  logoUrl?: string | null;

  @ApiPropertyOptional({
    example: true,
    description:
      'Cho phép người dùng rút tiền về ngân hàng này (mặc định true)',
  })
  @IsOptional()
  @IsBoolean()
  supportsWithdrawal?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Bật/tắt hiển thị ngân hàng (mặc định true)',
  })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ example: 'VIETQR' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  provider?: string;

  @ApiPropertyOptional({ example: 'MANUAL_ADMIN_ENTRY' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  source?: string;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10000)
  displayOrder?: number;

  @ApiPropertyOptional({
    example: 'Ngân hàng hỗ trợ chi hộ tự động payOS / VietQR',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class AdminUpdateBankDto {
  @ApiPropertyOptional({
    example: 1,
    description:
      'Phiên bản hiện tại để kiểm tra khoá lạc quan (lệch trả 409 SUPPORTED_BANK_VERSION_CONFLICT)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version?: number;

  @ApiPropertyOptional({
    description: 'Không được phép đổi bankBin của ngân hàng đã tạo',
  })
  @IsOptional()
  @Allow()
  bankBin?: unknown;

  @ApiPropertyOptional({ example: 'VCB' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  bankCode?: string;

  @ApiPropertyOptional({ example: 'Ngân hàng TMCP Ngoại thương Việt Nam' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  bankName?: string;

  @ApiPropertyOptional({ example: 'Vietcombank', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  shortName?: string | null;

  @ApiPropertyOptional({
    example: 'https://api.vietqr.io/img/VCB.png',
    nullable: true,
  })
  @IsOptional()
  @Allow()
  logoUrl?: string | null;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  supportsWithdrawal?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ example: 'VIETQR' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  provider?: string;

  @ApiPropertyOptional({ example: 'MANUAL_ADMIN_ENTRY' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  source?: string;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10000)
  displayOrder?: number;

  @ApiPropertyOptional({
    example: 'Cập nhật cấu hình ngân hàng',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class AdminBulkUpsertBanksDto {
  @ApiProperty({
    type: () => [AdminCreateBankDto],
    description:
      'Danh sách ngân hàng cần thêm mới hoặc cập nhật hàng loạt theo bankBin (1..200 mục)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => AdminCreateBankDto)
  banks!: AdminCreateBankDto[];
}

export class AdminBankItemDto {
  @ApiProperty({ example: 1 })
  id!: number;

  @ApiProperty({ example: '970436' })
  bankBin!: string;

  @ApiProperty({ example: 'VCB' })
  bankCode!: string;

  @ApiProperty({ example: 'Ngân hàng TMCP Ngoại thương Việt Nam' })
  bankName!: string;

  @ApiPropertyOptional({ example: 'Vietcombank', nullable: true })
  shortName!: string | null;

  @ApiPropertyOptional({
    example: 'https://api.vietqr.io/img/VCB.png',
    nullable: true,
  })
  logoUrl!: string | null;

  @ApiProperty({ example: 'VIETQR' })
  provider!: string;

  @ApiProperty({ example: 'VIETQR_DIRECTORY' })
  source!: string;

  @ApiProperty({ example: true })
  enabled!: boolean;

  @ApiProperty({ example: true })
  supportsWithdrawal!: boolean;

  @ApiProperty({ example: 10 })
  displayOrder!: number;

  @ApiPropertyOptional({ example: null, nullable: true })
  note!: string | null;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiPropertyOptional({ example: 'admin:1', nullable: true })
  createdBy!: string | null;

  @ApiPropertyOptional({ example: 'admin:1', nullable: true })
  updatedBy!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  deletedAt!: string | null;

  @ApiProperty({ example: '2026-11-27T08:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-11-27T08:00:00.000Z' })
  updatedAt!: string;

  @ApiProperty({ type: Object })
  auditMetadata!: Record<string, unknown>;

  @ApiProperty({ type: () => [AdminBankAuditEntryDto] })
  auditTrail!: AdminBankAuditEntryDto[];
}

export class AdminBankListResponseDto {
  @ApiProperty({ type: () => [AdminBankItemDto] })
  items!: AdminBankItemDto[];

  @ApiProperty({ example: 2 })
  total!: number;

  @ApiProperty({ example: 2 })
  enabledCount!: number;

  @ApiProperty({ example: 2 })
  withdrawalEnabledCount!: number;
}

export class AdminBulkUpsertBanksResponseDto {
  @ApiProperty({ example: 2 })
  totalProcessed!: number;

  @ApiProperty({ example: 1 })
  createdCount!: number;

  @ApiProperty({ example: 1 })
  updatedCount!: number;

  @ApiProperty({ type: () => [AdminBankItemDto] })
  items!: AdminBankItemDto[];
}

export class AdminDeleteBankResponseDto {
  @ApiProperty({ example: 1 })
  id!: number;

  @ApiProperty({ example: '970436' })
  bankBin!: string;

  @ApiProperty({ example: 'VCB' })
  bankCode!: string;

  @ApiProperty({
    enum: ['HARD_DELETED', 'SOFT_DELETED'],
    example: 'SOFT_DELETED',
  })
  deletionMode!: 'HARD_DELETED' | 'SOFT_DELETED';

  @ApiProperty({ example: 2 })
  linkedUserBankAccountCount!: number;

  @ApiProperty({ example: 0 })
  linkedWithdrawalCount!: number;

  @ApiPropertyOptional({ example: '2026-11-27T10:00:00.000Z', nullable: true })
  deletedAt!: string | null;
}

export class UploadAdminBankLogoResponseDto {
  @ApiProperty({
    example:
      'https://res.cloudinary.com/demo/image/upload/v1/bank-logos/vcb.png',
    description:
      'URL ảnh logo ngân hàng sau khi tải lên Cloudinary / Local fallback',
  })
  logoUrl!: string;

  @ApiProperty({
    example: 'giftmatch/reward-videos/bank-logos/vcb',
    description:
      'Mã định danh tài nguyên trên Cloudinary hoặc local:<filename>',
  })
  cloudinaryPublicId!: string;

  @ApiProperty({ example: 24576 })
  bytes!: number;

  @ApiProperty({ example: 'png' })
  format!: string;

  @ApiProperty({ enum: ['CLOUDINARY', 'LOCAL'], example: 'CLOUDINARY' })
  storageDriver!: 'CLOUDINARY' | 'LOCAL';
}
