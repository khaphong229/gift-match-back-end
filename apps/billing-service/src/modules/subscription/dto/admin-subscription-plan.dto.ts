import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  SUBSCRIPTION_TIERS,
  SubscriptionTier,
} from '../subscription-entitlement.policy';
import { SubscriptionPlanFeaturesDto } from './subscription.dto';

export const ADMIN_BILLING_CYCLES = ['MONTHLY', 'YEARLY'] as const;
export type AdminBillingCycle = (typeof ADMIN_BILLING_CYCLES)[number];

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

export class AdminListSubscriptionPlansQueryDto {
  @ApiPropertyOptional({
    example: true,
    description:
      'Bao gồm cả các gói đang tắt (isActive=false). Mặc định true cho Admin.',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value))
  @IsBoolean()
  includeInactive?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Lọc theo trạng thái kích hoạt (true / false)',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value))
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    enum: SUBSCRIPTION_TIERS,
    example: 'PLUS',
    description: 'Lọc theo cấp dịch vụ (FREE / PLUS / PRO)',
  })
  @IsOptional()
  @IsString()
  @IsIn(SUBSCRIPTION_TIERS)
  tier?: SubscriptionTier;

  @ApiPropertyOptional({
    example: 'PLUS',
    description: 'Tìm kiếm theo mã gói (code) hoặc tên gói (name)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class AdminCreateSubscriptionPlanDto {
  @ApiProperty({
    example: 'PLUS_QUARTERLY',
    description:
      'Mã định danh gói duy nhất (UPPER_SNAKE_CASE, ví dụ: FREE, PLUS_MONTHLY, PRO_YEARLY, PLUS_QUARTERLY)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  code!: string;

  @ApiPropertyOptional({
    enum: SUBSCRIPTION_TIERS,
    example: 'PLUS',
    description:
      'Cấp dịch vụ ánh xạ sang SVC-1 (FREE / PLUS / PRO). Với mã chuẩn FREE/PLUS_MONTHLY/PRO_YEARLY bắt buộc giữ đúng ánh xạ tương ứng.',
  })
  @IsOptional()
  @IsString()
  @IsIn(SUBSCRIPTION_TIERS)
  tier?: SubscriptionTier;

  @ApiProperty({
    example: 'Gói GiftMatch Plus (Quý)',
    description: 'Tên hiển thị của gói dịch vụ',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({
    example: 'Mở khóa 50 hồ sơ người nhận trong 90 ngày & tặng 600 Coin',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ApiPropertyOptional({
    example: 129000,
    description:
      'Giá gói tính bằng VND (số nguyên không âm; FREE = 0, gói trả phí > 0)',
  })
  @IsOptional()
  @IsInt({ message: 'priceVnd phải là số nguyên VND chính xác.' })
  @Min(0)
  @Max(100_000_000)
  priceVnd?: number;

  @ApiPropertyOptional({
    example: 129000,
    description:
      'Alias của priceVnd (số nguyên VND không âm; nếu truyền cả hai phải khớp nhau)',
  })
  @IsOptional()
  @IsInt({ message: 'price phải là số nguyên VND chính xác.' })
  @Min(0)
  @Max(100_000_000)
  price?: number;

  @ApiPropertyOptional({
    enum: ADMIN_BILLING_CYCLES,
    example: 'MONTHLY',
    nullable: true,
    description:
      'Chu kỳ gói Pro trả phí: MONTHLY (30 ngày) hoặc YEARLY (365 ngày); gói FREE cho phép truyền billingCycleDays tuỳ chỉnh (1..3650)',
  })
  @IsOptional()
  @IsString()
  @IsIn(ADMIN_BILLING_CYCLES)
  billingCycle?: AdminBillingCycle | null;

  @ApiPropertyOptional({
    example: 30,
    description: 'Chu kỳ gói tính theo số ngày (PRO chỉ nhận 30 hoặc 365 ngày)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  billingCycleDays?: number;

  @ApiPropertyOptional({
    example: 90,
    description: 'Alias của billingCycleDays (> 0)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  periodDays?: number;

  @ApiPropertyOptional({
    example: 90,
    description: 'Alias của billingCycleDays (> 0)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  period?: number;

  @ApiPropertyOptional({
    example: 7,
    description: 'Số ngày dùng thử miễn phí của gói (số nguyên 0..365)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  trialDays?: number;

  @ApiPropertyOptional({
    example: { maxRecipients: 50, dailyFreeSpins: 3, bonusCoins: 600 },
    description:
      'Cấu hình quyền lợi của gói (maxRecipients, dailyFreeSpins, bonusCoins và các cờ mở rộng)',
  })
  @IsOptional()
  @IsObject()
  benefits?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: { maxRecipients: 50, dailyFreeSpins: 3, bonusCoins: 600 },
    description: 'Alias của benefits',
  })
  @IsOptional()
  @IsObject()
  features?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: '2026-11-15T00:00:00.000Z',
    description: 'Thời điểm bắt đầu áp dụng cấu hình gói (ISO 8601)',
  })
  @IsOptional()
  @IsString()
  effectiveAt?: string;

  @ApiPropertyOptional({
    example: true,
    description:
      'Trạng thái kích hoạt gói (mặc định true; không cho phép trùng danh tính gói active cùng tier + chu kỳ)',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    example: 'Ra mắt gói Plus theo quý dịp cuối năm',
    description: 'Lý do tạo gói mới phục vụ audit trail',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({
    example: 'admin-create-plan-plus-q4-2026',
    description: 'Khoá chống tạo trùng gói dịch vụ',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;
}

export class AdminUpdateSubscriptionPlanDto {
  @ApiPropertyOptional({
    example: 1,
    description:
      'Phiên bản hiện tại của gói để kiểm tra khóa lạc quan (optimistic locking). Nếu lệch trả 409 SUBSCRIPTION_PLAN_VERSION_CONFLICT.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number;

  @ApiPropertyOptional({
    example: 1,
    description: 'Alias của expectedVersion phục vụ optimistic locking',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version?: number;

  @ApiPropertyOptional({
    enum: SUBSCRIPTION_TIERS,
    example: 'PLUS',
    description:
      'Cấp dịch vụ ánh xạ sang SVC-1 (FREE / PLUS / PRO). Không được phá vỡ ánh xạ của FREE/PLUS_MONTHLY/PRO_YEARLY.',
  })
  @IsOptional()
  @IsString()
  @IsIn(SUBSCRIPTION_TIERS)
  tier?: SubscriptionTier;

  @ApiPropertyOptional({
    example: 'Gói GiftMatch Plus (Tháng - Giá mới)',
    description: 'Tên hiển thị mới của gói dịch vụ',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    example: 'Mở khóa 60 hồ sơ người nhận & tặng 250 Coin',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ApiPropertyOptional({
    example: 79000,
    description:
      'Giá gói mới tính bằng VND (số nguyên không âm; chỉ áp dụng cho đơn checkout mới, không sửa snapshot đơn cũ)',
  })
  @IsOptional()
  @IsInt({ message: 'priceVnd phải là số nguyên VND chính xác.' })
  @Min(0)
  @Max(100_000_000)
  priceVnd?: number;

  @ApiPropertyOptional({
    example: 79000,
    description: 'Alias của priceVnd (số nguyên VND không âm)',
  })
  @IsOptional()
  @IsInt({ message: 'price phải là số nguyên VND chính xác.' })
  @Min(0)
  @Max(100_000_000)
  price?: number;

  @ApiPropertyOptional({
    enum: ADMIN_BILLING_CYCLES,
    example: 'MONTHLY',
    nullable: true,
    description:
      'Chu kỳ gói Pro trả phí: MONTHLY (30 ngày) hoặc YEARLY (365 ngày); gói FREE cho phép truyền billingCycleDays tuỳ chỉnh (1..3650)',
  })
  @IsOptional()
  @IsString()
  @IsIn(ADMIN_BILLING_CYCLES)
  billingCycle?: AdminBillingCycle | null;

  @ApiPropertyOptional({
    example: 30,
    description: 'Chu kỳ gói tính theo số ngày (PRO chỉ nhận 30 hoặc 365 ngày)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  billingCycleDays?: number;

  @ApiPropertyOptional({
    example: 30,
    description: 'Alias của billingCycleDays (> 0)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  periodDays?: number;

  @ApiPropertyOptional({
    example: 30,
    description: 'Alias của billingCycleDays (> 0)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  period?: number;

  @ApiPropertyOptional({
    example: 7,
    description: 'Số ngày dùng thử miễn phí (0..365)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  trialDays?: number;

  @ApiPropertyOptional({
    example: { maxRecipients: 60, dailyFreeSpins: 4, bonusCoins: 250 },
    description: 'Cập nhật cấu hình quyền lợi cho các đơn đăng ký mới',
  })
  @IsOptional()
  @IsObject()
  benefits?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: { maxRecipients: 60, dailyFreeSpins: 4, bonusCoins: 250 },
    description: 'Alias của benefits',
  })
  @IsOptional()
  @IsObject()
  features?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: '2026-12-01T00:00:00.000Z',
    description:
      'Thời điểm hiệu lực của phiên bản giá/quyền lợi mới (ISO 8601)',
  })
  @IsOptional()
  @IsString()
  effectiveAt?: string;

  @ApiPropertyOptional({
    example: true,
    description: 'Bật/tắt gói dịch vụ (không được tắt gói FREE mặc định)',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    example: 1,
    description:
      'Khôi phục an toàn (rollback) cấu hình gói về một version lịch sử đã lưu trong auditTrail và tăng version mới.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  rollbackToVersion?: number;

  @ApiPropertyOptional({
    example: 'Điều chỉnh giá gói Plus từ kỳ tháng 12/2026',
    description: 'Lý do cập nhật cấu hình gói phục vụ audit',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AdminSubscriptionPlanAuditEntryDto {
  @ApiProperty({ enum: ['CREATE', 'UPDATE', 'ROLLBACK'], example: 'UPDATE' })
  action!: 'CREATE' | 'UPDATE' | 'ROLLBACK';

  @ApiProperty({ example: 1, nullable: true })
  fromVersion!: number | null;

  @ApiProperty({ example: 2 })
  toVersion!: number;

  @ApiProperty({ example: 1 })
  actorAdminId!: number;

  @ApiProperty({ example: '2026-11-11T01:00:00.000Z' })
  at!: string;

  @ApiProperty({ example: '2026-12-01T00:00:00.000Z' })
  effectiveAt!: string;

  @ApiProperty({
    example: 'Điều chỉnh giá gói Plus từ kỳ tháng 12/2026',
    nullable: true,
  })
  reason!: string | null;

  @ApiProperty({ type: [String], example: ['priceVnd', 'effectiveAt'] })
  changedFields!: string[];

  @ApiProperty({ type: Object, nullable: true })
  before!: Record<string, unknown> | null;

  @ApiProperty({ type: Object })
  after!: Record<string, unknown>;

  @ApiProperty({
    example:
      'PRESERVE_EXISTING_SNAPSHOT_AND_REQUIRE_RECONSENT_ON_PRICE_INCREASE',
  })
  autoRenewConsentPolicy!: string;
}

export class AdminSubscriptionPlanSvc1MappingDto {
  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
  svc1Tier!: SubscriptionTier;

  @ApiProperty({ example: 50 })
  maxRecipientsQuota!: number;

  @ApiProperty({ example: true })
  canonicalSeedCode!: boolean;
}

export class AdminSubscriptionPlanPriceProtectionDto {
  @ApiProperty({ example: true })
  historicalSnapshotsImmutable!: boolean;

  @ApiProperty({ example: true })
  requiresUserConsentOnPriceIncrease!: boolean;
}

export class AdminSubscriptionPlanItemDto {
  @ApiProperty({ example: 2 })
  id!: number;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  code!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
  tier!: SubscriptionTier;

  @ApiProperty({ example: 'Gói GiftMatch Plus (Tháng)' })
  name!: string;

  @ApiProperty({
    example: 'Mở khóa 50 hồ sơ người nhận & tặng 200 Coin',
    nullable: true,
  })
  description!: string | null;

  @ApiProperty({
    example: 49000,
    description: 'Giá gói hiện hành tính bằng VND (số nguyên)',
  })
  price!: number;

  @ApiProperty({
    example: 49000,
    description: 'Giá gói hiện hành tính bằng VND (số nguyên)',
  })
  priceVnd!: number;

  @ApiProperty({ example: 'VND' })
  currency!: 'VND';

  @ApiPropertyOptional({
    enum: ADMIN_BILLING_CYCLES,
    example: 'MONTHLY',
    nullable: true,
    description: 'Chu kỳ chuẩn hóa (MONTHLY = 30 ngày, YEARLY = 365 ngày)',
  })
  billingCycle?: AdminBillingCycle | null;

  @ApiProperty({ example: 30 })
  billingCycleDays!: number;

  @ApiProperty({ example: 30 })
  periodDays!: number;

  @ApiProperty({ example: 0 })
  trialDays!: number;

  @ApiProperty({ type: SubscriptionPlanFeaturesDto })
  benefits!: SubscriptionPlanFeaturesDto;

  @ApiProperty({ type: SubscriptionPlanFeaturesDto })
  features!: SubscriptionPlanFeaturesDto;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiProperty({ example: '2026-11-11T00:00:00.000Z' })
  effectiveAt!: string;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ type: AdminSubscriptionPlanSvc1MappingDto })
  svc1TierMapping!: AdminSubscriptionPlanSvc1MappingDto;

  @ApiProperty({ type: AdminSubscriptionPlanPriceProtectionDto })
  autoRenewPriceProtection!: AdminSubscriptionPlanPriceProtectionDto;

  @ApiProperty({ example: 1, nullable: true })
  createdByAdminId!: number | null;

  @ApiProperty({ example: 1, nullable: true })
  updatedByAdminId!: number | null;

  @ApiProperty({ type: [AdminSubscriptionPlanAuditEntryDto] })
  auditTrail!: AdminSubscriptionPlanAuditEntryDto[];

  @ApiProperty({ example: '2026-11-01T00:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-11-11T00:00:00.000Z' })
  updatedAt!: string;
}

export class AdminSubscriptionPlanListResponseDto {
  @ApiProperty({ type: [AdminSubscriptionPlanItemDto] })
  items!: AdminSubscriptionPlanItemDto[];

  @ApiProperty({ example: 3 })
  total!: number;

  @ApiProperty({ example: 3 })
  activeCount!: number;

  @ApiProperty({ example: 0 })
  inactiveCount!: number;
}
