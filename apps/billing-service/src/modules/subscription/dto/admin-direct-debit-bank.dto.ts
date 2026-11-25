import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  DIRECT_DEBIT_EXISTING_MANDATE_POLICIES,
  DirectDebitExistingMandatePolicy,
  SupportedBankEligibilityCheck,
  SupportedBankSource,
} from './direct-debit-bank.dto';

export const ADMIN_DIRECT_DEBIT_SYNC_MODES = [
  'CERTIFIED_WHITELIST_IMPORT',
  'TINGEE_PROVIDER_SYNC',
] as const;

export type AdminDirectDebitSyncMode =
  (typeof ADMIN_DIRECT_DEBIT_SYNC_MODES)[number];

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

export class AdminListDirectDebitBanksQueryDto {
  @ApiPropertyOptional({
    example: true,
    description: 'Lọc theo trạng thái Admin bật/tắt (enabled)',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value))
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Lọc theo trạng thái provider hỗ trợ Direct Debit',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value))
  @IsBoolean()
  providerSupported?: boolean;

  @ApiPropertyOptional({
    example: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
    description: 'Lọc theo nguồn chứng nhận ngân hàng',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  source?: string;

  @ApiPropertyOptional({
    example: '01201001',
    description:
      'Tìm kiếm theo bankBin (giữ số 0 đầu), bankCode, bankName, shortName hoặc note',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class AdminCreateDirectDebitBankDto {
  @ApiProperty({
    example: '01201001',
    type: String,
    description:
      'Mã BIN ngân hàng dạng chuỗi 6..12 chữ số (bắt buộc kiểu string để giữ nguyên chữ số 0 ở đầu, từ chối kiểu number)',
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

  @ApiPropertyOptional({
    example: 'Vietcombank',
    nullable: true,
    description: 'Tên thương hiệu ngắn gọn',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  shortName?: string | null;

  @ApiPropertyOptional({
    example: 'https://cdn.tingee.vn/banks/vcb.png',
    nullable: true,
    description: 'URL logo ngân hàng qua HTTPS hợp lệ (chống SSRF)',
  })
  @IsOptional()
  @Allow()
  logoUrl?: string | null;

  @ApiPropertyOptional({
    example: 'TINGEE',
    description: 'Đối tác cổng thanh toán Direct Debit (mặc định TINGEE)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  provider?: string;

  @ApiProperty({
    example: true,
    description:
      'Bằng chứng đối tác hỗ trợ Direct Debit cho merchant (bắt buộc true khi thêm mới)',
  })
  @Allow()
  providerSupported!: unknown;

  @ApiPropertyOptional({
    example: '2026-11-10T08:00:00.000Z',
    nullable: true,
    description:
      'Thời điểm xác nhận hỗ trợ Direct Debit từ Tingee/whitelist (ISO 8601, bắt buộc khi providerSupported=true)',
  })
  @IsOptional()
  @Allow()
  verifiedAt?: string | null;

  @ApiPropertyOptional({
    example: 'tingee-merchant-onboarding-doc-2026-11',
    nullable: true,
    description: 'Người hoặc mã hồ sơ xác minh hỗ trợ Direct Debit',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  verifiedBy?: string | null;

  @ApiProperty({
    example: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
    description:
      'Nguồn chứng nhận Direct Debit (TINGEE_DIRECT_DEBIT_CERTIFIED | MERCHANT_WHITELIST_CERTIFIED | TEST_ONLY ở non-prod; CẤM GET /v1/get-banks Banking/VA)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  source!: string;

  @ApiPropertyOptional({
    example: '/v1/direct-debit/certified-whitelist',
    description:
      'Đường dẫn nguồn đối chiếu (nếu truyền /v1/get-banks sẽ bị từ chối fail-closed)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  sourceEndpoint?: string;

  @ApiPropertyOptional({
    example: false,
    description:
      'Cờ bật cho phép người dùng liên kết mới (mặc định false để an toàn; chỉ được bật khi providerSupported=true và nguồn chứng nhận hợp lệ)',
  })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    example: 10,
    description: 'Thứ tự ưu tiên hiển thị (0..10000, mặc định 100)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10000)
  displayOrder?: number;

  @ApiPropertyOptional({
    example: 'Đã đối chiếu phụ lục hợp đồng Direct Debit Tingee đợt 1',
    nullable: true,
    description: 'Ghi chú quản trị cho bản ghi ngân hàng',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string | null;

  @ApiPropertyOptional({
    enum: DIRECT_DEBIT_EXISTING_MANDATE_POLICIES,
    example: 'PAUSE_RENEWAL_NOTIFY_USER',
    description:
      'Chính sách xử lý các mandate ACTIVE hiện hữu khi ngân hàng bị tắt liên kết mới',
  })
  @IsOptional()
  @IsString()
  @IsIn(DIRECT_DEBIT_EXISTING_MANDATE_POLICIES)
  existingMandatePolicy?: DirectDebitExistingMandatePolicy;

  @ApiPropertyOptional({
    example: 'TINGEE-DD-APPENDIX-2026-11',
    nullable: true,
    description: 'Mã tham chiếu văn bản chứng nhận / phụ lục hợp đồng',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  certificationReference?: string | null;

  @ApiPropertyOptional({
    example: 'admin-add-dd-bank-01201001',
    description: 'Khoá chống tạo trùng bản ghi ngân hàng',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;
}

export class AdminUpdateDirectDebitBankDto {
  @ApiPropertyOptional({
    example: 1,
    description:
      'Phiên bản hiện tại của bản ghi để kiểm tra khoá lạc quan (optimistic locking). Lệch trả 409 SUPPORTED_BANK_VERSION_CONFLICT.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number;

  @ApiPropertyOptional({
    example: 1,
    description: 'Alias của expectedVersion phục vụ khoá lạc quan',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version?: number;

  @ApiPropertyOptional({
    description:
      'Không được phép đổi bankBin của ngân hàng đã tạo (truyền khác giá trị hiện tại sẽ trả 400 BANK_BIN_IMMUTABLE)',
  })
  @IsOptional()
  @Allow()
  bankBin?: unknown;

  @ApiPropertyOptional({
    example: 'VCB',
    description: 'Cập nhật mã viết tắt ngân hàng',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  bankCode?: string;

  @ApiPropertyOptional({
    example: 'Ngân hàng TMCP Ngoại thương Việt Nam',
    description: 'Cập nhật tên đầy đủ ngân hàng',
  })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  bankName?: string;

  @ApiPropertyOptional({
    example: 'Vietcombank',
    nullable: true,
    description: 'Cập nhật tên thương hiệu ngắn gọn',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  shortName?: string | null;

  @ApiPropertyOptional({
    example: 'https://cdn.tingee.vn/banks/vcb.png',
    nullable: true,
    description: 'Cập nhật URL logo HTTPS hợp lệ',
  })
  @IsOptional()
  @Allow()
  logoUrl?: string | null;

  @ApiPropertyOptional({
    example: true,
    description:
      'Cập nhật trạng thái provider hỗ trợ Direct Debit (cần kèm verifiedAt & source hợp lệ)',
  })
  @IsOptional()
  @IsBoolean()
  providerSupported?: boolean;

  @ApiPropertyOptional({
    example: '2026-11-11T09:00:00.000Z',
    nullable: true,
    description: 'Thời điểm xác nhận hỗ trợ Direct Debit (ISO 8601)',
  })
  @IsOptional()
  @Allow()
  verifiedAt?: string | null;

  @ApiPropertyOptional({
    example: 'tingee-cert-2026',
    nullable: true,
    description: 'Người/đơn vị xác minh hỗ trợ Direct Debit',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  verifiedBy?: string | null;

  @ApiPropertyOptional({
    example: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
    description:
      'Cập nhật nguồn chứng nhận Direct Debit (CẤM GET /v1/get-banks Banking/VA)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  source?: string;

  @ApiPropertyOptional({
    example: true,
    description:
      'Bật/tắt cho phép liên kết mới. Chỉ được bật khi providerSupported=true; tắt ngăn liên kết mới nhưng không tự xoá/revoke mandate cũ.',
  })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    example: 1,
    description: 'Điều chỉnh thứ tự ưu tiên hiển thị (0..10000)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10000)
  displayOrder?: number;

  @ApiPropertyOptional({
    example: 'Tạm ngưng liên kết mới để bảo trì cổng ngân hàng phía đối tác',
    nullable: true,
    description: 'Ghi chú quản trị / lý do cập nhật',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string | null;

  @ApiPropertyOptional({
    enum: DIRECT_DEBIT_EXISTING_MANDATE_POLICIES,
    example: 'PAUSE_RENEWAL_NOTIFY_USER',
    description:
      'Chính sách xử lý các mandate ACTIVE hiện hữu khi tắt ngân hàng (PAUSE_RENEWAL_NOTIFY_USER | ALLOW_EXISTING_ACTIVE_MANDATES)',
  })
  @IsOptional()
  @IsString()
  @IsIn(DIRECT_DEBIT_EXISTING_MANDATE_POLICIES)
  existingMandatePolicy?: DirectDebitExistingMandatePolicy;

  @ApiPropertyOptional({
    example: 'TINGEE-DD-APPENDIX-2026-11-REV2',
    nullable: true,
    description: 'Mã tham chiếu chứng nhận cập nhật',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  certificationReference?: string | null;
}

export class AdminSyncDirectDebitBankItemDto {
  @ApiProperty({
    example: '01201001',
    type: String,
    description:
      'Mã BIN ngân hàng dạng chuỗi 6..12 chữ số (giữ nguyên số 0 ở đầu)',
  })
  @Allow()
  bankBin!: unknown;

  @ApiProperty({
    example: 'VCB',
    description: 'Mã viết tắt ngân hàng',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  bankCode!: string;

  @ApiProperty({
    example: 'Ngân hàng TMCP Ngoại thương Việt Nam',
    description: 'Tên đầy đủ ngân hàng',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  bankName!: string;

  @ApiPropertyOptional({
    example: 'Vietcombank',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  shortName?: string | null;

  @ApiPropertyOptional({
    example: 'https://cdn.tingee.vn/banks/vcb.png',
    nullable: true,
  })
  @IsOptional()
  @Allow()
  logoUrl?: string | null;

  @ApiPropertyOptional({
    example: true,
    description:
      'Trạng thái đối tác hỗ trợ Direct Debit (mặc định true cho danh sách chứng nhận; nếu false sẽ đánh dấu ngưng hỗ trợ)',
  })
  @IsOptional()
  @IsBoolean()
  providerSupported?: boolean;

  @ApiPropertyOptional({
    example: '2026-11-10T08:00:00.000Z',
    nullable: true,
    description: 'Thời điểm chứng nhận Direct Debit riêng của dòng này',
  })
  @IsOptional()
  @Allow()
  verifiedAt?: string | null;

  @ApiPropertyOptional({
    example: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
    description:
      'Nguồn chứng nhận riêng của dòng này (CẤM GET /v1/get-banks Banking/VA)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  source?: string;

  @ApiPropertyOptional({
    example: 10,
    description: 'Thứ tự ưu tiên gợi ý cho ngân hàng mới (0..10000)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10000)
  displayOrder?: number;

  @ApiPropertyOptional({
    example: 'Đồng bộ từ phụ lục whitelist Direct Debit tháng 11',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string | null;

  @ApiPropertyOptional({
    description:
      'Cấm truyền enabled=true trong payload sync (Admin bắt buộc bật thủ công từng ngân hàng sau khi rà soát)',
  })
  @IsOptional()
  @Allow()
  enabled?: unknown;
}

export class AdminSyncDirectDebitBanksDto {
  @ApiPropertyOptional({
    enum: ADMIN_DIRECT_DEBIT_SYNC_MODES,
    example: 'CERTIFIED_WHITELIST_IMPORT',
    description:
      'Chế độ đồng bộ: CERTIFIED_WHITELIST_IMPORT (nhập whitelist kiểm chứng) hoặc TINGEE_PROVIDER_SYNC (nguồn Direct Debit riêng của Tingee; CẤM dùng GET /v1/get-banks)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  mode?: string;

  @ApiPropertyOptional({
    example: 'MERCHANT_WHITELIST_CERTIFIED',
    description:
      'Nguồn chứng nhận áp dụng chung cho đợt sync (TINGEE_DIRECT_DEBIT_CERTIFIED | MERCHANT_WHITELIST_CERTIFIED | TEST_ONLY ở non-prod)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  source?: string;

  @ApiPropertyOptional({
    example: '/v1/direct-debit/certified-whitelist',
    description:
      'Đường dẫn/kênh dữ liệu gốc (truyền /v1/get-banks hoặc kênh Banking/VA sẽ bị từ chối 422)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  sourceEndpoint?: string;

  @ApiPropertyOptional({
    example: 'DIRECT_DEBIT',
    description:
      'Kênh nghiệp vụ (chỉ chấp nhận DIRECT_DEBIT, từ chối VA/BANKING)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  channel?: string;

  @ApiPropertyOptional({
    example: '2026-11-10T08:00:00.000Z',
    description:
      'Thời điểm xác minh danh sách Direct Debit với Tingee (ISO 8601)',
  })
  @IsOptional()
  @Allow()
  verifiedAt?: string | null;

  @ApiPropertyOptional({
    example: 'tingee-onboarding-contract-2026',
    description: 'Người/đơn vị xác nhận chứng từ Direct Debit',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  verifiedBy?: string | null;

  @ApiPropertyOptional({
    example: 'TINGEE-DD-WHITELIST-2026-11',
    description:
      'Mã hồ sơ / phụ lục chứng nhận Direct Debit bắt buộc để lưu vết kiểm toán',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  certificationReference?: string | null;

  @ApiPropertyOptional({
    example: 'Nhập danh sách ngân hàng Direct Debit đợt 1 (chưa tự động bật)',
    description: 'Ghi chú kiểm toán cho đợt đồng bộ',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string | null;

  @ApiPropertyOptional({
    type: () => [AdminSyncDirectDebitBankItemDto],
    description:
      'Danh sách ngân hàng Direct Debit đã kiểm chứng (dùng cho mode CERTIFIED_WHITELIST_IMPORT)',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AdminSyncDirectDebitBankItemDto)
  banks?: AdminSyncDirectDebitBankItemDto[];

  @ApiPropertyOptional({
    description:
      'Cờ bị cấm: truyền true sẽ bị từ chối 400 SYNC_AUTO_ENABLE_ALL_FORBIDDEN',
  })
  @IsOptional()
  @Allow()
  autoEnableAll?: unknown;

  @ApiPropertyOptional({
    description:
      'Cờ bị cấm: truyền true sẽ bị từ chối 400 SYNC_AUTO_ENABLE_ALL_FORBIDDEN',
  })
  @IsOptional()
  @Allow()
  enableAll?: unknown;

  @ApiPropertyOptional({
    description:
      'Cờ bị cấm: truyền true sẽ bị từ chối 400 SYNC_AUTO_ENABLE_ALL_FORBIDDEN',
  })
  @IsOptional()
  @Allow()
  autoEnable?: unknown;

  @ApiPropertyOptional({
    example: 'sync-dd-whitelist-2026-11-11-01',
    description: 'Khoá chống chạy trùng đợt sync',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;
}

export class AdminDirectDebitBankAuditEntryDto {
  @ApiProperty({
    example: 'UPDATE',
    enum: [
      'CREATE',
      'UPDATE',
      'SYNC_IMPORT',
      'SYNC_UPDATE',
      'BULK_UPSERT',
      'SOFT_DELETE',
    ],
  })
  action!:
    | 'CREATE'
    | 'UPDATE'
    | 'SYNC_IMPORT'
    | 'SYNC_UPDATE'
    | 'BULK_UPSERT'
    | 'SOFT_DELETE';

  @ApiPropertyOptional({ example: 1, nullable: true })
  fromVersion!: number | null;

  @ApiProperty({ example: 2 })
  toVersion!: number;

  @ApiProperty({ example: 1 })
  actorAdminId!: number;

  @ApiProperty({ example: '2026-11-11T04:00:00.000Z' })
  changedAt!: string;

  @ApiProperty({ type: [String], example: ['enabled', 'note'] })
  changedFields!: string[];

  @ApiPropertyOptional({
    example: 'Bật ngân hàng sau khi nghiệm thu UAT Direct Debit',
    nullable: true,
  })
  note!: string | null;

  @ApiPropertyOptional({ type: Object, nullable: true })
  before!: Record<string, unknown> | null;

  @ApiProperty({ type: Object })
  after!: Record<string, unknown>;

  @ApiPropertyOptional({ type: Object, nullable: true })
  existingMandateImpact!: {
    activeMandateCount: number;
    existingMandatePolicy: DirectDebitExistingMandatePolicy;
    notificationQueuedCount: number;
  } | null;
}

export class AdminDirectDebitBankItemDto {
  @ApiProperty({ example: 1 })
  id!: number;

  @ApiProperty({
    example: '01201001',
    description: 'Mã BIN ngân hàng dạng chuỗi (giữ nguyên chữ số 0 ở đầu)',
  })
  bankBin!: string;

  @ApiProperty({ example: 'VCB' })
  bankCode!: string;

  @ApiProperty({ example: 'Ngân hàng TMCP Ngoại thương Việt Nam' })
  bankName!: string;

  @ApiPropertyOptional({ example: 'Vietcombank', nullable: true })
  shortName!: string | null;

  @ApiPropertyOptional({
    example: 'https://cdn.tingee.vn/banks/vcb.png',
    nullable: true,
  })
  logoUrl!: string | null;

  @ApiProperty({ example: 'TINGEE' })
  provider!: string;

  @ApiProperty({ example: true })
  providerSupported!: boolean;

  @ApiPropertyOptional({
    example: '2026-11-10T08:00:00.000Z',
    nullable: true,
  })
  verifiedAt!: string | null;

  @ApiPropertyOptional({
    example: 'tingee-merchant-onboarding',
    nullable: true,
  })
  verifiedBy!: string | null;

  @ApiProperty({
    example: 'TINGEE_DIRECT_DEBIT_CERTIFIED',
  })
  source!: SupportedBankSource;

  @ApiProperty({ example: false })
  enabled!: boolean;

  @ApiPropertyOptional({
    example: true,
    description:
      'Cờ cho phép người dùng liên kết tài khoản rút xu về ngân hàng này',
  })
  supportsWithdrawal?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Cờ cho phép liên kết uỷ quyền tự động gia hạn Direct Debit',
  })
  supportsAutoRenew?: boolean;

  @ApiProperty({ example: 10 })
  displayOrder!: number;

  @ApiPropertyOptional({
    example: 'Đã đối chiếu phụ lục Direct Debit',
    nullable: true,
  })
  note!: string | null;

  @ApiProperty({
    enum: DIRECT_DEBIT_EXISTING_MANDATE_POLICIES,
    example: 'PAUSE_RENEWAL_NOTIFY_USER',
  })
  existingMandatePolicy!: DirectDebitExistingMandatePolicy;

  @ApiProperty({ example: false })
  eligibleForNewLink!: boolean;

  @ApiProperty({ example: 'ADMIN_DISABLED' })
  eligibilityReasonCode!: SupportedBankEligibilityCheck['reasonCode'];

  @ApiProperty({ example: false })
  isTestFixture!: boolean;

  @ApiProperty({
    example: 0,
    description:
      'Số lượng mandate Direct Debit đang ACTIVE gắn với bankBin này trong billing_db',
  })
  activeMandateCount!: number;

  @ApiProperty({
    example: 0,
    description:
      'Số sự kiện thông báo tới người dùng được xếp hàng (outbox_event) trong thao tác cập nhật vừa thực hiện',
  })
  notificationQueuedCount!: number;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiPropertyOptional({ example: 'admin:1', nullable: true })
  createdBy!: string | null;

  @ApiPropertyOptional({ example: 'admin:1', nullable: true })
  updatedBy!: string | null;

  @ApiProperty({ example: '2026-11-10T08:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-11-10T08:00:00.000Z' })
  updatedAt!: string;

  @ApiProperty({ type: Object })
  auditMetadata!: Record<string, unknown>;

  @ApiProperty({ type: () => [AdminDirectDebitBankAuditEntryDto] })
  auditTrail!: AdminDirectDebitBankAuditEntryDto[];
}

export class AdminDirectDebitBankListResponseDto {
  @ApiProperty({ type: () => [AdminDirectDebitBankItemDto] })
  items!: AdminDirectDebitBankItemDto[];

  @ApiProperty({ example: 2 })
  total!: number;

  @ApiProperty({ example: 1 })
  enabledCount!: number;

  @ApiProperty({ example: 2 })
  providerSupportedCount!: number;

  @ApiProperty({ example: 1 })
  eligibleForNewLinkCount!: number;

  @ApiProperty({ example: 'uat', enum: ['uat', 'production'] })
  environment!: 'uat' | 'production';

  @ApiProperty({ example: true })
  whitelistReady!: boolean;

  @ApiPropertyOptional({ nullable: true })
  providerBlocker!: string | null;
}

export class AdminSyncDirectDebitBanksResponseDto {
  @ApiProperty({
    enum: ADMIN_DIRECT_DEBIT_SYNC_MODES,
    example: 'CERTIFIED_WHITELIST_IMPORT',
  })
  mode!: AdminDirectDebitSyncMode;

  @ApiProperty({ example: 'MERCHANT_WHITELIST_CERTIFIED' })
  source!: SupportedBankSource;

  @ApiProperty({ example: 2 })
  importedCount!: number;

  @ApiProperty({ example: 1 })
  updatedCount!: number;

  @ApiProperty({ example: 0 })
  unchangedCount!: number;

  @ApiProperty({
    example: 0,
    description:
      'Số ngân hàng từng bật bị tự động tắt liên kết mới do provider ngừng hỗ trợ Direct Debit',
  })
  decertifiedDisabledCount!: number;

  @ApiProperty({
    example: false,
    description:
      'Luôn là false: quá trình sync không bao giờ tự động bật toàn bộ ngân hàng',
  })
  autoEnabledAny!: false;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;

  @ApiProperty({ example: '2026-11-11T04:00:00.000Z' })
  syncedAt!: string;

  @ApiProperty({ type: () => [AdminDirectDebitBankItemDto] })
  items!: AdminDirectDebitBankItemDto[];
}

// =============================================================================
// UNIFIED ADMIN BANKS (`/api/v1/admin/banks` — Rút tiền + Tự động gia hạn)
// =============================================================================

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
    description:
      'Lọc theo cờ hỗ trợ tự động gia hạn Direct Debit (supportsAutoRenew)',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value))
  @IsBoolean()
  supportsAutoRenew?: boolean;

  @ApiPropertyOptional({
    example: false,
    description: 'Bao gồm các ngân hàng đã soft-delete (mặc định false)',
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

  @ApiPropertyOptional({
    example: 'Vietcombank',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  shortName?: string | null;

  @ApiPropertyOptional({
    example: 'https://cdn.tingee.vn/banks/vcb.png',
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
    example: false,
    description:
      'Cho phép liên kết Direct Debit tự động gia hạn (mặc định false; nếu bật kèm enabled=true thì bắt buộc có chứng nhận Direct Debit)',
  })
  @IsOptional()
  @IsBoolean()
  supportsAutoRenew?: boolean;

  @ApiPropertyOptional({
    example: true,
    description:
      'Bật/tắt ngân hàng (mặc định true cho ngân hàng chỉ rút tiền, false nếu supportsAutoRenew=true)',
  })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    example: 'TINGEE',
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  provider?: string;

  @ApiPropertyOptional({
    example: false,
    description:
      'Bằng chứng đối tác hỗ trợ Direct Debit (chỉ bắt buộc khi enabled=true & supportsAutoRenew=true)',
  })
  @IsOptional()
  @IsBoolean()
  providerSupported?: boolean;

  @ApiPropertyOptional({
    example: '2026-11-10T08:00:00.000Z',
    nullable: true,
  })
  @IsOptional()
  @Allow()
  verifiedAt?: string | null;

  @ApiPropertyOptional({
    example: 'tingee-merchant-onboarding',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  verifiedBy?: string | null;

  @ApiPropertyOptional({
    example: 'MANUAL_DRAFT',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  source?: string;

  @ApiPropertyOptional({
    example: 10,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10000)
  displayOrder?: number;

  @ApiPropertyOptional({
    example: 'Ngân hàng hỗ trợ rút tiền chi hộ VietQR/Napas247',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string | null;

  @ApiPropertyOptional({
    enum: DIRECT_DEBIT_EXISTING_MANDATE_POLICIES,
    example: 'PAUSE_RENEWAL_NOTIFY_USER',
  })
  @IsOptional()
  @IsString()
  @IsIn(DIRECT_DEBIT_EXISTING_MANDATE_POLICIES)
  existingMandatePolicy?: DirectDebitExistingMandatePolicy;
}

export class AdminUpdateBankDto {
  @ApiPropertyOptional({
    example: 1,
    description:
      'Phiên bản hiện tại của bản ghi để kiểm tra khoá lạc quan (tuỳ chọn; nếu truyền lệch sẽ trả 409 SUPPORTED_BANK_VERSION_CONFLICT)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number;

  @ApiPropertyOptional({
    example: 1,
  })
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
    example: 'https://cdn.tingee.vn/banks/vcb.png',
    nullable: true,
  })
  @IsOptional()
  @Allow()
  logoUrl?: string | null;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  supportsWithdrawal?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  supportsAutoRenew?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  providerSupported?: boolean;

  @ApiPropertyOptional({ example: '2026-11-10T08:00:00.000Z', nullable: true })
  @IsOptional()
  @Allow()
  verifiedAt?: string | null;

  @ApiPropertyOptional({ example: 'tingee-cert-2026', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  verifiedBy?: string | null;

  @ApiPropertyOptional({ example: 'MANUAL_DRAFT' })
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

  @ApiPropertyOptional({
    enum: DIRECT_DEBIT_EXISTING_MANDATE_POLICIES,
    example: 'PAUSE_RENEWAL_NOTIFY_USER',
  })
  @IsOptional()
  @IsString()
  @IsIn(DIRECT_DEBIT_EXISTING_MANDATE_POLICIES)
  existingMandatePolicy?: DirectDebitExistingMandatePolicy;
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

export class AdminBankItemDto extends AdminDirectDebitBankItemDto {
  @ApiProperty({ example: true })
  declare supportsWithdrawal: boolean;

  @ApiProperty({ example: false })
  declare supportsAutoRenew: boolean;

  @ApiPropertyOptional({ example: null, nullable: true })
  deletedAt!: string | null;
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

  @ApiProperty({ example: 1 })
  autoRenewEnabledCount!: number;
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

  @ApiProperty({ example: 1 })
  linkedMandateCount!: number;

  @ApiProperty({ example: 2 })
  linkedUserBankAccountCount!: number;

  @ApiProperty({ example: 0 })
  linkedWithdrawalCount!: number;

  @ApiPropertyOptional({ example: '2026-11-14T10:00:00.000Z', nullable: true })
  deletedAt!: string | null;
}
