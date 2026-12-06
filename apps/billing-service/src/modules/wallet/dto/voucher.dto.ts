import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { AdminEnrichedUserSummaryDto } from '../../../common/utils/user-profile-enrichment.util';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class VoucherListMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  totalPages!: number;

  @ApiProperty({ example: false })
  hasNext!: boolean;

  @ApiProperty({ example: false })
  hasPrev!: boolean;
}

export const VOUCHER_STATUSES = [
  'DRAFT',
  'ACTIVE',
  'PAUSED',
  'EXPIRED',
  'DISABLED',
] as const;

export type VoucherStatus = (typeof VOUCHER_STATUSES)[number];

export const VOUCHER_SOURCE_TYPES = ['INTERNAL', 'THIRD_PARTY'] as const;

export type VoucherSourceType = (typeof VOUCHER_SOURCE_TYPES)[number];

export const VOUCHER_CODE_MODES = ['MULTI_CODE', 'SINGLE_CODE'] as const;

export type VoucherCodeMode = (typeof VOUCHER_CODE_MODES)[number];

export const VOUCHER_REDEMPTION_STATUSES = [
  'ISSUED',
  'USED',
  'EXPIRED',
  'REVOKED',
] as const;

export type VoucherRedemptionStatus =
  (typeof VOUCHER_REDEMPTION_STATUSES)[number];

export class AdminListVouchersQueryDto {
  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Trang hiện tại (>= 1)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    example: 20,
    default: 20,
    description: 'Số bản ghi mỗi trang (1..100)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    enum: VOUCHER_STATUSES,
    example: 'ACTIVE',
    description: 'Lọc theo trạng thái chương trình voucher',
  })
  @IsOptional()
  @IsString()
  @IsIn(VOUCHER_STATUSES)
  status?: VoucherStatus;

  @ApiPropertyOptional({
    enum: VOUCHER_SOURCE_TYPES,
    example: 'INTERNAL',
    description: 'Lọc theo nguồn phát hành voucher (INTERNAL / THIRD_PARTY)',
  })
  @IsOptional()
  @IsString()
  @IsIn(VOUCHER_SOURCE_TYPES)
  sourceType?: VoucherSourceType;

  @ApiPropertyOptional({
    example: 'Highlands',
    description: 'Tìm kiếm theo tiêu đề, tiền tố mã hoặc tên đối tác',
  })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  search?: string;
}

export class AdminCreateVoucherDto {
  @ApiPropertyOptional({
    example: 'GMV',
    default: 'GMV',
    description: 'Tiền tố nhận diện chương trình voucher (2..40 ký tự)',
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(40)
  codePrefix?: string;

  @ApiProperty({
    example: 'Voucher Giảm 50.000đ Quà Tặng Sinh Nhật',
    description: 'Tiêu đề chương trình voucher (3..180 ký tự)',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(180)
  title!: string;

  @ApiPropertyOptional({
    example: 'Áp dụng cho đơn hàng quà tặng từ 200.000đ trên hệ thống.',
    description: 'Mô tả chi tiết chương trình voucher',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    enum: VOUCHER_SOURCE_TYPES,
    example: 'INTERNAL',
    default: 'INTERNAL',
    description:
      'Nguồn phát hành voucher: INTERNAL (nội bộ) hoặc THIRD_PARTY (đối tác bên thứ ba cần giấy phép/hợp đồng thực tế)',
  })
  @IsOptional()
  @IsString()
  @IsIn(VOUCHER_SOURCE_TYPES)
  sourceType?: VoucherSourceType;

  @ApiPropertyOptional({
    enum: VOUCHER_CODE_MODES,
    example: 'MULTI_CODE',
    default: 'MULTI_CODE',
    description:
      'Chế độ mã ưu đãi: MULTI_CODE (nhiều mã riêng biệt, cần nhập kho mã) hoặc SINGLE_CODE (1 mã dùng chung duy nhất cho mọi lượt đổi, không cần nhập kho)',
  })
  @IsOptional()
  @IsString()
  @IsIn(VOUCHER_CODE_MODES)
  codeMode?: VoucherCodeMode;

  @ApiPropertyOptional({
    example: 'GMV-WELCOME-2026',
    description:
      'Mã ưu đãi dùng chung duy nhất (6..64 ký tự chữ/số/gạch ngang, bắt buộc khi codeMode=SINGLE_CODE; được mã hóa AES-256-GCM khi lưu trữ)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  singleCode?: string;

  @ApiPropertyOptional({
    example: 'UrBox / Highlands Coffee',
    description: 'Tên đối tác phát hành (bắt buộc khi sourceType=THIRD_PARTY)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  partnerName?: string;

  @ApiPropertyOptional({
    example: 'LIC-PARTNER-2026-00981',
    description:
      'Mã hợp đồng/cấp phép thực tế của đối tác bên thứ ba (bắt buộc khi sourceType=THIRD_PARTY)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  partnerLicenseRef?: string;

  @ApiProperty({
    example: 100,
    description: 'Số lượng Gift Coin cần để đổi 1 voucher (số nguyên dương)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  costCoin!: number;

  @ApiPropertyOptional({
    example: 50,
    default: 0,
    description:
      'Hạn mức tổng số lượng voucher dự kiến phát hành (>= 0; tồn kho thực tế lấy theo số mã đã import)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  quantity?: number;

  @ApiPropertyOptional({
    example: 2,
    default: 1,
    description: 'Số lượt đổi tối đa cho mỗi người dùng (1..100)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  maxPerUser?: number;

  @ApiProperty({
    example: '2026-04-01T00:00:00.000Z',
    description: 'Thời điểm bắt đầu hiệu lực (ISO 8601)',
  })
  @IsDateString()
  validFrom!: string;

  @ApiProperty({
    example: '2026-12-31T23:59:59.000Z',
    description: 'Thời điểm kết thúc hiệu lực (ISO 8601, phải > validFrom)',
  })
  @IsDateString()
  validUntil!: string;

  @ApiPropertyOptional({
    example: {
      discountType: 'FIXED_VND',
      discountValueVnd: 50000,
      minOrderVnd: 200000,
    },
    description:
      'Quyền lợi cam kết của voucher (lưu snapshot bất biến khi cấp)',
  })
  @IsOptional()
  @IsObject()
  benefit?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: {
      minOrderVnd: 200000,
      applicableCategories: ['BIRTHDAY', 'ANNIVERSARY'],
      nonRefundable: true,
    },
    description:
      'Điều kiện áp dụng cam kết của voucher (không được sửa sau khi đã có người dùng đổi)',
  })
  @IsOptional()
  @IsObject()
  conditions?: Record<string, unknown>;

  @ApiPropertyOptional({
    enum: VOUCHER_STATUSES,
    example: 'DRAFT',
    default: 'DRAFT',
    description: 'Trạng thái khởi tạo của chương trình voucher',
  })
  @IsOptional()
  @IsString()
  @IsIn(VOUCHER_STATUSES)
  status?: VoucherStatus;

  @ApiPropertyOptional({
    example: false,
    description:
      'Cờ thử nghiệm yêu cầu tự sinh mã tự động (bị cấm theo quy tắc: phải import mã thực tế hợp lệ)',
  })
  @IsOptional()
  @IsBoolean()
  autoGenerateCodes?: boolean;

  @ApiPropertyOptional({
    example: 'Khởi tạo chương trình voucher chiến dịch tháng 4.',
    description: 'Lý do tạo chương trình voucher (lưu vào nhật ký audit)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AdminUpdateVoucherDto {
  @ApiPropertyOptional({
    example: 'Voucher Giảm 50.000đ Quà Tặng Sinh Nhật (Cập nhật)',
    description: 'Tiêu đề chương trình voucher (3..180 ký tự)',
  })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(180)
  title?: string;

  @ApiPropertyOptional({
    example: 'Mô tả bổ sung cho chương trình voucher.',
    description:
      'Mô tả chi tiết chương trình voucher (có thể truyền null để xóa)',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({
    example: 'UrBox / Highlands Coffee',
    description:
      'Tên đối tác phát hành (có thể truyền null khi là voucher INTERNAL)',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  partnerName?: string | null;

  @ApiPropertyOptional({
    example: 'LIC-PARTNER-2026-00981',
    description:
      'Mã hợp đồng/cấp phép thực tế của đối tác bên thứ ba (có thể truyền null khi là voucher INTERNAL)',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  partnerLicenseRef?: string | null;

  @ApiPropertyOptional({
    enum: VOUCHER_CODE_MODES,
    example: 'SINGLE_CODE',
    description:
      'Chế độ mã ưu đãi (MULTI_CODE hoặc SINGLE_CODE; bị khóa sau khi đã có người dùng đổi)',
  })
  @IsOptional()
  @IsString()
  @IsIn(VOUCHER_CODE_MODES)
  codeMode?: VoucherCodeMode;

  @ApiPropertyOptional({
    example: 'GMV-WELCOME-2026',
    description:
      'Mã ưu đãi dùng chung mới khi codeMode=SINGLE_CODE (tùy chọn khi chỉnh sửa trước khi có lượt đổi; bị khóa khi issuedCount > 0)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  singleCode?: string;

  @ApiPropertyOptional({
    example: 100,
    description:
      'Số lượng Gift Coin cần để đổi (KHÔNG được sửa nếu voucher đã được cấp cho người dùng)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  costCoin?: number;

  @ApiPropertyOptional({
    example: 100,
    description:
      'Hạn mức tổng số lượng voucher (>= availableQuantity + issuedCount)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  quantity?: number;

  @ApiPropertyOptional({
    example: 2,
    description:
      'Số lượt đổi tối đa mỗi người dùng (không được giảm thấp hơn mức đã cam kết khi đã cấp)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  maxPerUser?: number;

  @ApiPropertyOptional({
    example: '2026-04-01T00:00:00.000Z',
    description:
      'Thời điểm bắt đầu hiệu lực (không được sửa khi voucher đã được cấp)',
  })
  @IsOptional()
  @IsDateString()
  validFrom?: string;

  @ApiPropertyOptional({
    example: '2026-12-31T23:59:59.000Z',
    description:
      'Thời điểm kết thúc hiệu lực (không được rút ngắn khi voucher đã được cấp)',
  })
  @IsOptional()
  @IsDateString()
  validUntil?: string;

  @ApiPropertyOptional({
    description:
      'Quyền lợi cam kết của voucher (KHÔNG được sửa khi voucher đã được cấp)',
  })
  @IsOptional()
  @IsObject()
  benefit?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'Điều kiện áp dụng cam kết của voucher (KHÔNG được sửa khi voucher đã được cấp)',
  })
  @IsOptional()
  @IsObject()
  conditions?: Record<string, unknown>;

  @ApiPropertyOptional({
    enum: VOUCHER_STATUSES,
    example: 'ACTIVE',
    description: 'Trạng thái chương trình voucher',
  })
  @IsOptional()
  @IsString()
  @IsIn(VOUCHER_STATUSES)
  status?: VoucherStatus;

  @ApiPropertyOptional({
    example: 1,
    description:
      'Phiên bản kỳ vọng (optimistic locking chống ghi đè đồng thời)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number;

  @ApiPropertyOptional({
    example: 'Mở bán chương trình voucher sau khi đã import kho mã.',
    description: 'Lý do cập nhật (lưu vào nhật ký audit trước/sau)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AdminImportVoucherCodesDto {
  @ApiPropertyOptional({
    type: [String],
    example: ['GMV2026-8F9A1B2C', 'GMV2026-7D3E4C5A'],
    description:
      'Danh sách mã voucher thực tế cần import (mỗi mã 6..64 ký tự chữ/số/gạch ngang, không trùng lặp)',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  codes?: string[];

  @ApiPropertyOptional({
    example: 'GMV2026-8F9A1B2C\nGMV2026-7D3E4C5A',
    description:
      'Nội dung file CSV/TXT chứa danh sách mã voucher (mỗi dòng hoặc phân tách bằng dấu phẩy 1 mã)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200_000)
  csvContent?: string;

  @ApiPropertyOptional({
    example: 20,
    description:
      'Số lượng mã voucher cần tự động sinh theo quy tắc <CODE_PREFIX>-XXXX-XXXX và nhập thẳng vào kho (1..500; chỉ áp dụng cho voucher MULTI_CODE nội bộ)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  autoGenerateCount?: number;

  @ApiPropertyOptional({
    example: 'BATCH-20260420-01',
    description: 'Mã lô import để đối soát nguồn mã',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  sourceBatchRef?: string;

  @ApiPropertyOptional({
    example: 'LIC-PARTNER-2026-00981',
    description:
      'Mã cấp phép/hợp đồng đối tác xác nhận lô mã hợp pháp (bắt buộc nếu voucher THIRD_PARTY chưa có partnerLicenseRef)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  partnerLicenseRef?: string;

  @ApiPropertyOptional({
    example: 'Import 50 mã đợt 1 từ kho phát hành.',
    description: 'Ghi chú/lý do import mã (lưu vào nhật ký audit)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AdminListVoucherRedemptionsQueryDto {
  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Trang hiện tại (>= 1)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    example: 20,
    default: 20,
    description: 'Số bản ghi mỗi trang (1..100)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    example: '99999999-9999-4999-8999-999999999991',
    description: 'Lọc theo ID chương trình voucher (UUID)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  voucherId?: string;

  @ApiPropertyOptional({
    example: 7,
    description: 'Lọc theo userId của người dùng đã đổi voucher',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    enum: VOUCHER_REDEMPTION_STATUSES,
    example: 'ISSUED',
    description: 'Lọc theo trạng thái lượt đổi/sử dụng voucher',
  })
  @IsOptional()
  @IsString()
  @IsIn(VOUCHER_REDEMPTION_STATUSES)
  status?: VoucherRedemptionStatus;

  @ApiPropertyOptional({
    example: '1B2C',
    description:
      'Tìm kiếm theo 4 ký tự cuối của mã (maskedCode), tiêu đề voucher hoặc mã tham chiếu sử dụng',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class AdminVoucherAuditEntryDto {
  @ApiProperty({ example: 'ADMIN_UPDATED_VOUCHER' })
  action!: string;

  @ApiProperty({ example: 1, nullable: true })
  actorAdminId!: number | null;

  @ApiProperty({ example: 'ADMIN' })
  actorType!: string;

  @ApiProperty({ type: [String], example: ['title', 'status'] })
  changedFields!: string[];

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    nullable: true,
  })
  before!: Record<string, unknown> | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
  })
  after!: Record<string, unknown>;

  @ApiPropertyOptional({
    example: 'Cập nhật trạng thái mở bán',
    nullable: true,
  })
  reason!: string | null;

  @ApiProperty({ example: '2026-04-20T10:00:00.000Z' })
  at!: string;
}

export class AdminVoucherItemDto {
  @ApiProperty({ example: '99999999-9999-4999-8999-999999999991' })
  id!: string;

  @ApiProperty({ example: '99999999-9999-4999-8999-999999999991' })
  voucherId!: string;

  @ApiProperty({ example: 'GMV' })
  codePrefix!: string;

  @ApiProperty({ example: 'Voucher Giảm 50.000đ Quà Tặng Sinh Nhật' })
  title!: string;

  @ApiPropertyOptional({ nullable: true })
  description!: string | null;

  @ApiProperty({ enum: VOUCHER_SOURCE_TYPES, example: 'INTERNAL' })
  sourceType!: VoucherSourceType;

  @ApiProperty({ enum: VOUCHER_CODE_MODES, example: 'MULTI_CODE' })
  codeMode!: VoucherCodeMode;

  @ApiPropertyOptional({
    example: '********2026',
    nullable: true,
    description:
      'Mã dùng chung đã che (masked) khi codeMode=SINGLE_CODE; null khi codeMode=MULTI_CODE',
  })
  singleCodeMasked!: string | null;

  @ApiPropertyOptional({
    example: 'GMV-2026-CHAOMUNG',
    nullable: true,
    description:
      'Mã ưu đãi dùng chung đã giải mã đối với truy vấn danh sách/chi tiết Admin khi codeMode=SINGLE_CODE; null khi codeMode=MULTI_CODE',
  })
  singleCode?: string | null;

  @ApiPropertyOptional({ nullable: true })
  partnerName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  partnerLicenseRef!: string | null;

  @ApiProperty({ example: 100 })
  costCoin!: number;

  @ApiProperty({
    example: 50,
    description:
      'Tổng hạn mức/tồn kho chương trình (đồng bộ với totalQuantity)',
  })
  quantity!: number;

  @ApiProperty({ example: 50 })
  totalQuantity!: number;

  @ApiProperty({
    example: 48,
    description: 'Số lượng mã thực tế đang AVAILABLE có thể cấp phát',
  })
  availableQuantity!: number;

  @ApiProperty({
    example: 2,
    description: 'Số lượng voucher đã cấp phát cho người dùng',
  })
  issuedCount!: number;

  @ApiProperty({
    example: 1,
    description: 'Số lượng voucher đã được đánh dấu sử dụng hoàn tất',
  })
  redeemedCount!: number;

  @ApiProperty({ example: 2 })
  maxPerUser!: number;

  @ApiProperty({ example: '2026-04-01T00:00:00.000Z' })
  validFrom!: string;

  @ApiProperty({ example: '2026-12-31T23:59:59.000Z' })
  validUntil!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
  })
  benefit!: Record<string, unknown>;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
  })
  conditions!: Record<string, unknown>;

  @ApiProperty({ enum: VOUCHER_STATUSES, example: 'ACTIVE' })
  status!: VoucherStatus;

  @ApiProperty({
    example: false,
    description:
      'True khi đã có voucher cấp phát (issuedCount > 0), khóa không cho sửa điều kiện/quyền lợi/giá Coin đã cam kết',
  })
  committedTermsLocked!: boolean;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ type: [AdminVoucherAuditEntryDto] })
  auditTrail!: AdminVoucherAuditEntryDto[];

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;

  @ApiProperty({ example: '2026-04-20T10:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-04-20T10:00:00.000Z' })
  updatedAt!: string;
}

export class AdminVoucherListResponseDto {
  @ApiProperty({ type: [AdminVoucherItemDto] })
  items!: AdminVoucherItemDto[];

  @ApiProperty({ type: VoucherListMetaDto })
  meta!: VoucherListMetaDto;
}

export class AdminVoucherCodeImportResponseDto {
  @ApiProperty({ example: '99999999-9999-4999-8999-999999999991' })
  voucherId!: string;

  @ApiProperty({ example: 10 })
  importedCount!: number;

  @ApiProperty({ example: 10 })
  availableQuantity!: number;

  @ApiProperty({ example: 10 })
  totalQuantity!: number;

  @ApiProperty({ example: 0 })
  issuedCount!: number;

  @ApiProperty({ example: 2 })
  version!: number;

  @ApiProperty({
    type: [String],
    example: ['********1B2C', '********4C5A'],
    description:
      'Danh sách mã đã che (masked) để xác nhận import; tuyệt đối KHÔNG trả mã đầy đủ',
  })
  maskedPreviewCodes!: string[];

  @ApiPropertyOptional({ example: 'BATCH-20260420-01', nullable: true })
  sourceBatchRef!: string | null;

  @ApiProperty({ type: AdminVoucherAuditEntryDto })
  auditEntry!: AdminVoucherAuditEntryDto;
}

export class AdminVoucherRedemptionItemDto {
  @ApiProperty({ example: '88888888-8888-4888-8888-888888888881' })
  id!: string;

  @ApiProperty({ example: '88888888-8888-4888-8888-888888888881' })
  redemptionId!: string;

  @ApiProperty({ example: '77777777-7777-4777-8777-777777777771' })
  userVoucherId!: string;

  @ApiProperty({ example: '99999999-9999-4999-8999-999999999991' })
  voucherId!: string;

  @ApiProperty({ example: '66666666-6666-4666-8666-666666666661' })
  voucherCodeId!: string;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiPropertyOptional({ type: AdminEnrichedUserSummaryDto, nullable: true })
  user?: AdminEnrichedUserSummaryDto | null;

  @ApiPropertyOptional({ example: 'Phúc Mai', nullable: true })
  userFullName?: string | null;

  @ApiPropertyOptional({ example: 'maidinhphuc2005@gmail.com', nullable: true })
  userEmail?: string | null;

  @ApiProperty({ example: 100 })
  costCoin!: number;

  @ApiProperty({
    example: '********1B2C',
    description:
      'Mã voucher đã che (masked); tuyệt đối KHÔNG lộ mã gốc trên dashboard Admin',
  })
  maskedCode!: string;

  @ApiProperty({ example: 'Voucher Giảm 50.000đ Quà Tặng Sinh Nhật' })
  voucherTitleSnapshot!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'Snapshot quyền lợi đã cam kết tại thời điểm đổi voucher',
  })
  benefitSnapshot!: Record<string, unknown>;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      'Snapshot điều kiện áp dụng đã cam kết tại thời điểm đổi voucher',
  })
  conditionsSnapshot!: Record<string, unknown>;

  @ApiProperty({ enum: VOUCHER_REDEMPTION_STATUSES, example: 'ISSUED' })
  status!: VoucherRedemptionStatus;

  @ApiProperty({ example: 'WALLET_EXCHANGE' })
  channel!: string;

  @ApiPropertyOptional({ example: 'ORD-2026-0001', nullable: true })
  orderOrUsageRef!: string | null;

  @ApiProperty({ example: '2026-04-20T10:15:00.000Z' })
  redeemedAt!: string;

  @ApiPropertyOptional({ example: '2026-04-20T12:00:00.000Z', nullable: true })
  usedAt!: string | null;

  @ApiProperty({ example: '2026-04-20T10:15:00.000Z' })
  createdAt!: string;
}

export class AdminVoucherRedemptionListResponseDto {
  @ApiProperty({ type: [AdminVoucherRedemptionItemDto] })
  items!: AdminVoucherRedemptionItemDto[];

  @ApiProperty({ type: VoucherListMetaDto })
  meta!: VoucherListMetaDto;
}

export const USER_VOUCHER_STATUSES = [
  'ISSUED',
  'REDEEMED',
  'EXPIRED',
  'REVOKED',
] as const;

export type UserVoucherStatus = (typeof USER_VOUCHER_STATUSES)[number];

export const USER_VOUCHER_CHANNELS = ['WALLET_EXCHANGE', 'LUCKY_SPIN'] as const;

export type UserVoucherChannel = (typeof USER_VOUCHER_CHANNELS)[number];

function parseOptionalBooleanQuery(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') {
      return true;
    }
    if (normalized === 'false' || normalized === '0') {
      return false;
    }
  }
  return Boolean(value);
}

export class UserListVouchersQueryDto {
  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Trang hiện tại (>= 1)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    example: 20,
    default: 20,
    description: 'Số bản ghi mỗi trang (1..100)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    enum: VOUCHER_SOURCE_TYPES,
    example: 'INTERNAL',
    description: 'Lọc theo nguồn phát hành voucher (INTERNAL / THIRD_PARTY)',
  })
  @IsOptional()
  @IsString()
  @IsIn(VOUCHER_SOURCE_TYPES)
  sourceType?: VoucherSourceType;

  @ApiPropertyOptional({
    example: 500,
    description: 'Lọc các voucher có giá đổi <= maxCostCoin',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxCostCoin?: number;

  @ApiPropertyOptional({
    example: 'Sinh Nhật',
    description: 'Tìm kiếm theo tiêu đề, tiền tố mã hoặc tên đối tác',
  })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  search?: string;

  @ApiPropertyOptional({
    example: false,
    default: false,
    description:
      'Mặc định chỉ trả các voucher còn hàng (availableQuantity > 0); đặt true nếu muốn xem cả voucher tạm hết mã',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    parseOptionalBooleanQuery(value),
  )
  @IsBoolean()
  includeOutOfStock?: boolean;
}

export class UserGetVoucherDetailQueryDto {
  @ApiPropertyOptional({
    example: '77777777-7777-4777-8777-777777777771',
    description:
      'UUID của user_voucher (tùy chọn khi chủ sở hữu muốn kiểm tra hoặc mở mã của một voucher cụ thể đã đổi)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  userVoucherId?: string;

  @ApiPropertyOptional({
    example: false,
    default: false,
    description:
      'Khi đặt true và người gọi là chính chủ sở hữu voucher đã đổi còn hiệu lực, hệ thống giải mã và trả về mã đầy đủ để sử dụng',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    parseOptionalBooleanQuery(value),
  )
  @IsBoolean()
  revealCode?: boolean;
}

export class UserRedeemVoucherDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'ID người dùng (tùy chọn để tương thích ngược; nếu truyền bắt buộc khớp với JWT sub của chính chủ)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: 'redeem-vch-20260420-u7-01',
    description:
      'Khóa chống trùng lặp (Idempotency-Key) tùy chọn trong body hoặc truyền qua header Idempotency-Key',
  })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  idempotencyKey?: string;

  @ApiPropertyOptional({
    example: false,
    description:
      'Cờ kiểm thử nội bộ mô phỏng lỗi phát hành sau bước trừ Coin để xác minh rollback toàn bộ transaction',
  })
  @IsOptional()
  @IsBoolean()
  simulateIssueFailure?: boolean;
}

export class UserListMyVouchersQueryDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'ID người dùng (tùy chọn; bắt buộc khớp với JWT sub của chính chủ để chống IDOR)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Trang hiện tại (>= 1)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    example: 20,
    default: 20,
    description: 'Số bản ghi mỗi trang (1..100)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    enum: USER_VOUCHER_STATUSES,
    example: 'ISSUED',
    description: 'Lọc theo trạng thái voucher của người dùng',
  })
  @IsOptional()
  @IsString()
  @IsIn(USER_VOUCHER_STATUSES)
  status?: UserVoucherStatus;

  @ApiPropertyOptional({
    example: '99999999-9999-4999-8999-999999999991',
    description: 'Lọc theo ID chương trình voucher (UUID)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  voucherId?: string;

  @ApiPropertyOptional({
    enum: USER_VOUCHER_CHANNELS,
    example: 'LUCKY_SPIN',
    description:
      'Lọc theo nguồn nhận voucher (WALLET_EXCHANGE: đã đổi bằng xu, LUCKY_SPIN: trúng thưởng Vòng quay may mắn; bỏ trống để lấy tất cả)',
  })
  @IsOptional()
  @IsString()
  @IsIn(USER_VOUCHER_CHANNELS)
  channel?: UserVoucherChannel;

  @ApiPropertyOptional({
    example: 'Highlands',
    description:
      'Tìm kiếm trong kho voucher của tôi theo tiêu đề, tiền tố mã, tên đối tác hoặc 4 ký tự cuối của mã',
  })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  search?: string;

  @ApiPropertyOptional({
    example: false,
    default: false,
    description:
      'Mặc định danh sách chỉ hiển thị maskedCode (********1B2C); đặt true nếu chính chủ muốn mở mã đầy đủ của các voucher đang ISSUED còn hạn',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    parseOptionalBooleanQuery(value),
  )
  @IsBoolean()
  revealCode?: boolean;
}

export class UserOwnedVoucherItemDto {
  @ApiProperty({ example: '77777777-7777-4777-8777-777777777771' })
  id!: string;

  @ApiProperty({ example: '77777777-7777-4777-8777-777777777771' })
  userVoucherId!: string;

  @ApiPropertyOptional({
    example: '88888888-8888-4888-8888-888888888881',
    nullable: true,
  })
  redemptionId!: string | null;

  @ApiProperty({ example: '99999999-9999-4999-8999-999999999991' })
  voucherId!: string;

  @ApiProperty({ example: '66666666-6666-4666-8666-666666666661' })
  voucherCodeId!: string;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: 'GMV50' })
  codePrefix!: string;

  @ApiProperty({ example: 'Voucher Giảm 50.000đ Quà Tặng Sinh Nhật' })
  title!: string;

  @ApiPropertyOptional({
    example: 'Áp dụng cho đơn hàng quà tặng từ 200.000đ trên hệ thống.',
    nullable: true,
  })
  description?: string | null;

  @ApiPropertyOptional({
    enum: VOUCHER_SOURCE_TYPES,
    example: 'INTERNAL',
  })
  sourceType?: VoucherSourceType;

  @ApiPropertyOptional({
    example: 'GiftMatch Store',
    nullable: true,
  })
  partnerName?: string | null;

  @ApiProperty({ example: 100 })
  costCoinPaid!: number;

  @ApiPropertyOptional({ example: '9001', nullable: true })
  debitLedgerId!: string | null;

  @ApiProperty({
    example: '********1B2C',
    description: 'Mã voucher đã che (luôn hiển thị an toàn)',
  })
  maskedCode!: string;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    description:
      'Mã voucher đầy đủ (chỉ giải mã và trả về khi chính chủ yêu cầu revealCode=true trên voucher còn hiệu lực; mặc định là null)',
  })
  code!: string | null;

  @ApiProperty({ example: false })
  codeRevealed!: boolean;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'Quyền lợi cam kết bất biến tại thời điểm cấp phát',
  })
  benefit!: Record<string, unknown>;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'Điều kiện áp dụng cam kết bất biến tại thời điểm cấp phát',
  })
  conditions!: Record<string, unknown>;

  @ApiProperty({ example: '2026-04-01T00:00:00.000Z' })
  validFrom!: string;

  @ApiProperty({ example: '2026-12-31T23:59:59.000Z' })
  validUntil!: string;

  @ApiProperty({ enum: USER_VOUCHER_STATUSES, example: 'ISSUED' })
  status!: UserVoucherStatus;

  @ApiProperty({ example: 'WALLET_EXCHANGE' })
  channel!: string;

  @ApiPropertyOptional({
    example: 'spin-slot:12',
    nullable: true,
    description:
      'Mã tham chiếu nguồn cấp phát/sử dụng (ví dụ ô thưởng vòng quay may mắn hoặc mã đơn hàng)',
  })
  orderOrUsageRef?: string | null;

  @ApiProperty({ example: '2026-04-20T10:15:00.000Z' })
  issuedAt!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  redeemedAt!: string | null;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;
}

export class PublicVoucherItemDto {
  @ApiProperty({ example: '99999999-9999-4999-8999-999999999991' })
  id!: string;

  @ApiProperty({ example: '99999999-9999-4999-8999-999999999991' })
  voucherId!: string;

  @ApiProperty({ example: 'GMV50' })
  codePrefix!: string;

  @ApiProperty({ example: 'Voucher Giảm 50.000đ Quà Tặng Sinh Nhật' })
  title!: string;

  @ApiPropertyOptional({ nullable: true })
  description!: string | null;

  @ApiProperty({ enum: VOUCHER_SOURCE_TYPES, example: 'INTERNAL' })
  sourceType!: VoucherSourceType;

  @ApiPropertyOptional({ nullable: true })
  partnerName!: string | null;

  @ApiProperty({ example: 100 })
  costCoin!: number;

  @ApiProperty({ example: 48 })
  availableQuantity!: number;

  @ApiProperty({ example: 50 })
  totalQuantity!: number;

  @ApiProperty({ example: 2 })
  maxPerUser!: number;

  @ApiProperty({ example: '2026-04-01T00:00:00.000Z' })
  validFrom!: string;

  @ApiProperty({ example: '2026-12-31T23:59:59.000Z' })
  validUntil!: string;

  @ApiProperty({ type: 'object', additionalProperties: true })
  benefit!: Record<string, unknown>;

  @ApiProperty({ type: 'object', additionalProperties: true })
  conditions!: Record<string, unknown>;

  @ApiProperty({ enum: VOUCHER_STATUSES, example: 'ACTIVE' })
  status!: VoucherStatus;

  @ApiProperty({ example: true })
  inStock!: boolean;

  @ApiProperty({ example: true })
  isRedeemable!: boolean;

  @ApiPropertyOptional({
    example: 0,
    description:
      'Số lượt người dùng hiện tại đã đổi bằng xu (WALLET_EXCHANGE, không tính voucher trúng thưởng Vòng quay may mắn)',
  })
  myRedeemedCount?: number;

  @ApiPropertyOptional({
    example: 2,
    description:
      'Số lượt đổi bằng xu còn lại cho người dùng hiện tại (maxPerUser - myRedeemedCount; voucher trúng vòng quay không trừ hạn mức này)',
  })
  remainingQuotaForMe?: number;

  @ApiPropertyOptional({
    type: () => UserOwnedVoucherItemDto,
    nullable: true,
    description:
      'Thông tin voucher đã đổi của chính chủ (chỉ xuất hiện khi truy vấn theo userVoucherId hoặc revealCode hợp lệ của chính chủ)',
  })
  myVoucher?: UserOwnedVoucherItemDto | null;
}

export class PublicVoucherListResponseDto {
  @ApiProperty({ type: [PublicVoucherItemDto] })
  items!: PublicVoucherItemDto[];

  @ApiProperty({ type: VoucherListMetaDto })
  meta!: VoucherListMetaDto;
}

export class VoucherWalletBalanceSnapshotDto {
  @ApiProperty({ example: 400 })
  availableCoin!: number;

  @ApiProperty({ example: 0 })
  lockedCoin!: number;

  @ApiProperty({ example: 400 })
  totalCoin!: number;
}

export class UserRedeemVoucherResponseDto extends UserOwnedVoucherItemDto {
  @ApiProperty({ type: VoucherWalletBalanceSnapshotDto })
  walletBalance!: VoucherWalletBalanceSnapshotDto;

  @ApiProperty({ example: 47 })
  remainingAvailableQuantity!: number;

  @ApiProperty({ example: 1 })
  userRedeemedCountForVoucher!: number;

  @ApiProperty({ example: 1 })
  remainingUserQuota!: number;
}

export class AdminVoucherCodeStockStatsDto {
  @ApiProperty({
    example: 50,
    description: 'Tổng số mã voucher đã import vào kho voucher_code',
  })
  totalPoolCodes!: number;

  @ApiProperty({
    example: 48,
    description: 'Số mã đang ở trạng thái AVAILABLE sẵn sàng cấp phát',
  })
  availablePoolCodes!: number;

  @ApiProperty({
    example: 2,
    description: 'Số mã đã cấp phát cho người dùng (ISSUED / REDEEMED)',
  })
  assignedPoolCodes!: number;

  @ApiProperty({
    example: 1,
    description: 'Số mã đã sử dụng hoàn tất (REDEEMED)',
  })
  redeemedPoolCodes!: number;

  @ApiProperty({
    example: 0,
    description: 'Số mã đã hết hạn hoặc bị hủy kho (EXPIRED / VOIDED)',
  })
  voidedOrExpiredPoolCodes!: number;

  @ApiProperty({
    example: 48,
    description: 'Số lượng mã còn có thể đổi thực tế',
  })
  remainingQuota!: number;
}

export const VOUCHER_POOL_CODE_STATUSES = [
  'AVAILABLE',
  'ISSUED',
  'REDEEMED',
  'EXPIRED',
  'VOIDED',
] as const;

export type VoucherPoolCodeStatus = (typeof VOUCHER_POOL_CODE_STATUSES)[number];

export class AdminVoucherPoolCodeItemDto {
  @ApiProperty({ example: '66666666-6666-4666-8666-666666666661' })
  id!: string;

  @ApiProperty({
    example: 'GMV-7H8J-9K2M',
    description:
      'Mã voucher đầy đủ trong kho (chỉ giải mã phục vụ Admin kiểm tra chi tiết kho mã chưa dùng / đã dùng)',
  })
  code!: string;

  @ApiProperty({ example: '********9K2M' })
  maskedCode!: string;

  @ApiProperty({ enum: VOUCHER_POOL_CODE_STATUSES, example: 'AVAILABLE' })
  status!: VoucherPoolCodeStatus;

  @ApiProperty({
    example: false,
    description:
      'True khi mã đã được cấp phát hoặc sử dụng (ISSUED / REDEEMED); False khi còn nguyên trong kho chưa dùng (AVAILABLE)',
  })
  isUsed!: boolean;

  @ApiPropertyOptional({ example: 'BATCH-20260420-01', nullable: true })
  sourceBatchRef!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  issuedToUserId!: number | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  issuedAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  redeemedAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  channel!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  orderOrUsageRef!: string | null;

  @ApiProperty({ example: '2026-04-20T10:00:00.000Z' })
  createdAt!: string;
}

export class AdminVoucherDetailDto extends AdminVoucherItemDto {
  @ApiProperty({
    type: AdminVoucherCodeStockStatsDto,
    description:
      'Thống kê tồn kho mã chi tiết theo từng trạng thái trong voucher_code',
  })
  codeStockStats!: AdminVoucherCodeStockStatsDto;

  @ApiProperty({
    type: [AdminVoucherPoolCodeItemDto],
    description:
      'Danh sách chi tiết từng mã trong kho (chưa sử dụng / đã sử dụng) đối với voucher MULTI_CODE',
  })
  poolCodes!: AdminVoucherPoolCodeItemDto[];

  @ApiPropertyOptional({
    example: 'CHAOMUNG',
    nullable: true,
    description:
      'Mã ưu đãi dùng chung (đã giải mã) đối với voucher SINGLE_CODE; null với MULTI_CODE',
  })
  singleCode!: string | null;
}

export class AdminDeleteVoucherDto {
  @ApiPropertyOptional({
    example: 'Ngưng chương trình khuyến mãi hết đợt và thu hồi mã chưa cấp',
    maxLength: 500,
    description:
      'Lý do xóa hoặc vô hiệu hóa chương trình voucher phục vụ kiểm toán',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({
    example: false,
    default: false,
    description:
      'Đặt true để xóa vĩnh viễn voucher cùng kho mã và lịch sử phát hành/đổi (chặn nếu voucher đang gắn ô thưởng Vòng quay may mắn)',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === true || value === 'true' || value === '1') {
      return true;
    }
    if (value === false || value === 'false' || value === '0') {
      return false;
    }
    return value as unknown;
  })
  @IsBoolean()
  permanent?: boolean;
}

export class AdminDeleteVoucherResponseDto {
  @ApiProperty({ example: '99999999-9999-4999-8999-999999999991' })
  voucherId!: string;

  @ApiProperty({
    enum: ['HARD_DELETED', 'SOFT_DISABLED'],
    example: 'SOFT_DISABLED',
    description:
      'HARD_DELETED nếu chưa phát hành cho user nào; SOFT_DISABLED nếu đã có lượt cấp phát/đổi cần giữ lịch sử cam kết',
  })
  deletionMode!: 'HARD_DELETED' | 'SOFT_DISABLED';

  @ApiProperty({ example: 'DISABLED' })
  status!: VoucherStatus | 'DELETED';

  @ApiProperty({ example: 2 })
  issuedCount!: number;

  @ApiProperty({ example: 1 })
  redeemedCount!: number;

  @ApiProperty({
    example: 48,
    description: 'Số mã AVAILABLE chưa cấp đã được dọn hoặc chuyển sang VOIDED',
  })
  archivedUnusedCodeCount!: number;

  @ApiProperty({ example: '2026-04-20T10:30:00.000Z' })
  processedAt!: string;
}

export class UserMyVoucherSummaryDto {
  @ApiProperty({
    example: 5,
    description:
      'Tổng số voucher trong kho của người dùng (bao gồm đã đổi bằng xu và trúng thưởng)',
  })
  totalAll!: number;

  @ApiProperty({
    example: 3,
    description: 'Số voucher đã đổi bằng Gift Coin (channel = WALLET_EXCHANGE)',
  })
  exchangedCount!: number;

  @ApiProperty({
    example: 2,
    description:
      'Số voucher trúng thưởng (channel = LUCKY_SPIN hoặc các kênh thưởng không tốn xu)',
  })
  rewardWonCount!: number;

  @ApiProperty({
    example: 4,
    description:
      'Số voucher đang sẵn sàng sử dụng (status = ISSUED và còn hạn hiệu lực)',
  })
  usableCount!: number;

  @ApiProperty({
    example: 1,
    description: 'Số voucher đã sử dụng (status = REDEEMED)',
  })
  usedCount!: number;

  @ApiProperty({
    example: 0,
    description: 'Số voucher đã hết hạn hiệu lực',
  })
  expiredCount!: number;
}

export class UserMyVoucherListResponseDto {
  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ type: [UserOwnedVoucherItemDto] })
  items!: UserOwnedVoucherItemDto[];

  @ApiProperty({ type: VoucherListMetaDto })
  meta!: VoucherListMetaDto;

  @ApiPropertyOptional({ type: UserMyVoucherSummaryDto })
  summary?: UserMyVoucherSummaryDto;
}
