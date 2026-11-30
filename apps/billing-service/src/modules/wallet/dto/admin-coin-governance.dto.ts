import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Allow, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  CONVERSION_FEE_TYPES,
  CONVERSION_ROUNDING_MODES,
  ConversionFeeType,
  ConversionRoundingMode,
} from './coin-conversion.dto';

export const ADMIN_SETTINGS_VERSION_STATUSES = [
  'ACTIVE',
  'SCHEDULED',
  'ARCHIVED',
] as const;
export type AdminSettingsVersionStatus =
  (typeof ADMIN_SETTINGS_VERSION_STATUSES)[number];

export const ADMIN_REFERRAL_ELIGIBLE_STAGES = [
  'REGISTERED',
  'FIRST_QUALIFIED_ACTION',
  'BOTH',
] as const;
export type AdminReferralEligibleStage =
  (typeof ADMIN_REFERRAL_ELIGIBLE_STAGES)[number];

/**
 * Danh sách nguồn Coin khuyến mãi / gamification mặc định KHÔNG được phép rút tiền mặt
 * (fail-closed trừ khi có phê duyệt chính sách tường minh).
 */
export const FORBIDDEN_PROMO_WITHDRAWABLE_SOURCES = [
  'VIDEO_REWARD',
  'VIDEO_VIEW_REWARD',
  'LUCKY_SPIN',
  'LUCKY_SPIN_REWARD',
  'DAILY_CHECKIN',
  'PRODUCT_VIEW',
  'PRODUCT_VIEW_REWARD',
] as const;

/**
 * Danh sách nguồn Coin hợp lệ có thể được Admin phê duyệt cho rút tiền mặt khi chính sách đã chốt.
 */
export const APPROVED_ELIGIBLE_WITHDRAWABLE_SOURCES = [
  'REFERRAL_REWARD',
  'REFERRAL_REWARD_REFERRER',
  'REFERRAL_REWARD_REFEREE',
  'RECIPIENT_COMPLETE',
  'WITHDRAWABLE_GRANT',
  'ADMIN_GRANT',
  'TOPUP',
  'CASHBACK',
] as const;

export class AdminCheckinSettingsSectionDto {
  @ApiProperty({
    example: true,
    description: 'Bật/tắt điểm danh nhận xu hàng ngày',
  })
  enabled!: boolean;

  @ApiProperty({
    example: 10,
    minimum: 1,
    maximum: 10000,
    description: 'Số Coin cơ bản mỗi ngày cho bậc đầu tiên (1..10000)',
  })
  baseCoins!: number;

  @ApiProperty({
    example: 10,
    minimum: 2,
    maximum: 365,
    description: 'Số ngày liên tiếp mỗi bậc tăng thưởng (mặc định 10 ngày)',
  })
  tierDays!: number;

  @ApiProperty({
    example: 10,
    minimum: 0,
    maximum: 50000,
    description:
      'Số Coin cộng thêm sau mỗi bậc chuỗi ngày liên tiếp (mặc định +10 xu)',
  })
  tierStepCoins!: number;

  @ApiProperty({
    example: 10,
    minimum: 2,
    maximum: 365,
    description:
      'Tương thích ngược cho tierDays — số ngày chuỗi mỗi bậc (2..365)',
  })
  milestoneStreakDays!: number;

  @ApiProperty({
    example: 20,
    minimum: 1,
    maximum: 50000,
    description:
      'Tương thích ngược cho mức xu ở bậc thứ 2 (= baseCoins + tierStepCoins)',
  })
  milestoneCoins!: number;

  @ApiProperty({
    example: 7,
    minimum: 1,
    maximum: 31,
    description: 'Số ngày hiển thị trên bảng lịch thưởng điểm danh (1..31)',
  })
  scheduleDays!: number;
}

export class AdminReferralSettingsSectionDto {
  @ApiProperty({
    example: false,
    description:
      'Bật/tắt cộng thưởng chương trình giới thiệu (mặc định FALSE fail-closed trên production khi chưa duyệt)',
  })
  enabled!: boolean;

  @ApiProperty({
    enum: ADMIN_REFERRAL_ELIGIBLE_STAGES,
    example: 'FIRST_QUALIFIED_ACTION',
    description: 'Mốc sự kiện xác thực từ SVC-1 để cấp thưởng giới thiệu',
  })
  eligibleStage!: AdminReferralEligibleStage;

  @ApiProperty({
    example: 50,
    minimum: 0,
    maximum: 50000,
    description: 'Số Coin thưởng cho người giới thiệu (0..50000)',
  })
  referrerRewardCoin!: number;

  @ApiProperty({
    example: 20,
    minimum: 0,
    maximum: 50000,
    description: 'Số Coin thưởng cho người được giới thiệu (0..50000)',
  })
  refereeRewardCoin!: number;
}

export class AdminLuckySpinSettingsSectionDto {
  @ApiProperty({
    example: true,
    description: 'Cho phép lượt quay miễn phí hàng ngày',
  })
  freeSpinEnabled!: boolean;

  @ApiProperty({
    example: false,
    description:
      'Cho phép mua thêm lượt quay bằng Coin (mặc định FALSE fail-closed)',
  })
  paidSpinEnabled!: boolean;

  @ApiProperty({
    example: 20,
    minimum: 1,
    maximum: 50000,
    description: 'Chi phí Coin cho 1 lượt quay trả phí (1..50000)',
  })
  paidSpinCostCoin!: number;

  @ApiProperty({
    example: 10,
    minimum: 0,
    maximum: 1000,
    description: 'Giới hạn số lượt quay trả phí tối đa mỗi ngày (0..1000)',
  })
  dailyPaidSpinLimit!: number;
}

export class PutAdminCoinSettingsDto {
  @ApiProperty({
    example: 1,
    minimum: 1,
    description:
      'Phiên bản mới nhất hiện tại (bắt buộc để kiểm tra khóa lạc quan chống ghi đè)',
  })
  @Allow()
  expectedVersion!: unknown;

  @ApiPropertyOptional({
    type: AdminCheckinSettingsSectionDto,
    description:
      'Cấu hình điểm danh & chuỗi Streak (nếu bỏ qua sẽ kế thừa từ phiên bản trước)',
  })
  @IsOptional()
  @Allow()
  checkin?: Partial<Record<string, unknown>>;

  @ApiPropertyOptional({
    type: AdminReferralSettingsSectionDto,
    description:
      'Cấu hình chương trình giới thiệu (merge vào /admin/coin-settings, không nhân bản route)',
  })
  @IsOptional()
  @Allow()
  referral?: Partial<Record<string, unknown>>;

  @ApiPropertyOptional({
    type: AdminLuckySpinSettingsSectionDto,
    description:
      'Cấu hình Vòng quay may mắn (bật/tắt lượt quay miễn phí/trả phí và hạn mức)',
  })
  @IsOptional()
  @Allow()
  luckySpin?: Partial<Record<string, unknown>>;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Allow()
  checkinEnabled?: unknown;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @Allow()
  checkinBaseCoins?: unknown;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @Allow()
  checkinTierDays?: unknown;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @Allow()
  checkinTierStepCoins?: unknown;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @Allow()
  checkinMilestoneStreakDays?: unknown;

  @ApiPropertyOptional({ example: 30 })
  @IsOptional()
  @Allow()
  checkinMilestoneCoins?: unknown;

  @ApiPropertyOptional({ example: 7 })
  @IsOptional()
  @Allow()
  checkinScheduleDays?: unknown;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Allow()
  referralEnabled?: unknown;

  @ApiPropertyOptional({
    enum: ADMIN_REFERRAL_ELIGIBLE_STAGES,
    example: 'FIRST_QUALIFIED_ACTION',
  })
  @IsOptional()
  @Allow()
  referralEligibleStage?: unknown;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @Allow()
  referrerRewardCoin?: unknown;

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @Allow()
  refereeRewardCoin?: unknown;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Allow()
  luckySpinFreeEnabled?: unknown;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Allow()
  luckySpinPaidEnabled?: unknown;

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @Allow()
  luckySpinPaidCostCoin?: unknown;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @Allow()
  luckySpinDailyPaidLimit?: unknown;

  @ApiPropertyOptional({
    example: '2026-11-11T10:00:00.000Z',
    description:
      'Thời điểm bắt đầu có hiệu lực (ISO-8601). Nếu ở tương lai sẽ mang trạng thái SCHEDULED và không áp dụng sớm.',
  })
  @IsOptional()
  @Allow()
  effectiveAt?: unknown;

  @ApiPropertyOptional({
    example:
      'Điều chỉnh thưởng chuỗi điểm danh và cấu hình giới thiệu tháng 11',
    maxLength: 500,
    description: 'Lý do thay đổi phục vụ kiểm toán bất biến',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeReason?: string;
}

export class AdminCoinSettingsVersionDto {
  @ApiProperty({ example: 1 })
  id!: number;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ enum: ADMIN_SETTINGS_VERSION_STATUSES, example: 'ACTIVE' })
  status!: AdminSettingsVersionStatus;

  @ApiProperty({ type: AdminCheckinSettingsSectionDto })
  checkin!: AdminCheckinSettingsSectionDto;

  @ApiProperty({ type: AdminReferralSettingsSectionDto })
  referral!: AdminReferralSettingsSectionDto;

  @ApiProperty({ type: AdminLuckySpinSettingsSectionDto })
  luckySpin!: AdminLuckySpinSettingsSectionDto;

  @ApiProperty({ example: '2026-04-20T00:00:00.000Z' })
  effectiveAt!: string;

  @ApiPropertyOptional({ example: 1, nullable: true })
  updatedByAdminId!: number | null;

  @ApiPropertyOptional({
    example: 'Điều chỉnh thưởng điểm danh tháng 11',
    nullable: true,
  })
  changeReason!: string | null;

  @ApiProperty({ type: Object })
  auditMetadata!: Record<string, unknown>;

  @ApiProperty({ example: '2026-04-20T00:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-04-20T00:00:00.000Z' })
  updatedAt!: string;
}

export class AdminCoinSettingsResponseDto {
  @ApiProperty({ type: AdminCoinSettingsVersionDto })
  activeSettings!: AdminCoinSettingsVersionDto;

  @ApiProperty({
    example: 1,
    description:
      'Số hiệu version cao nhất hiện tại để truyền vào expectedVersion ở lần ghi kế tiếp',
  })
  latestVersion!: number;

  @ApiProperty({ type: [AdminCoinSettingsVersionDto] })
  scheduledSettings!: AdminCoinSettingsVersionDto[];

  @ApiProperty({ type: [AdminCoinSettingsVersionDto] })
  history!: AdminCoinSettingsVersionDto[];
}

export class CreateAdminCoinConversionRuleDto {
  @ApiProperty({
    example: 1,
    minimum: 1,
    description:
      'Phiên bản quy tắc tỷ giá mới nhất hiện tại (bắt buộc để chống ghi đè đồng thời)',
  })
  @Allow()
  expectedVersion!: unknown;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description: 'Trạng thái bật/tắt quy tắc tỷ giá này',
  })
  @IsOptional()
  @Allow()
  enabled?: unknown;

  @ApiProperty({
    example: 1,
    description:
      'Mẫu số tỷ giá số nguyên dương (coinUnit > 0, không chấp nhận số thực)',
  })
  @Allow()
  coinUnit!: unknown;

  @ApiProperty({
    example: 1000,
    description:
      'Tử số tỷ giá số nguyên dương (vndUnit > 0, không chấp nhận số thực)',
  })
  @Allow()
  vndUnit!: unknown;

  @ApiPropertyOptional({
    enum: CONVERSION_ROUNDING_MODES,
    default: 'FLOOR',
    example: 'FLOOR',
    description:
      'Chế độ làm tròn số nguyên tường minh (FLOOR | HALF_UP | CEIL)',
  })
  @IsOptional()
  @Allow()
  roundingMode?: unknown;

  @ApiProperty({
    example: 50,
    description: 'Số lượng Coin quy đổi tối thiểu (> 0)',
  })
  @Allow()
  minCoinAmount!: unknown;

  @ApiProperty({
    example: 10000,
    description:
      'Số lượng Coin quy đổi tối đa (>= minCoinAmount, kiểm tra chống tràn số)',
  })
  @Allow()
  maxCoinAmount!: unknown;

  @ApiPropertyOptional({
    enum: CONVERSION_FEE_TYPES,
    default: 'FLAT',
    example: 'FLAT',
    description: 'Loại phí quy đổi (FLAT | BPS | FLAT_PLUS_BPS)',
  })
  @IsOptional()
  @Allow()
  feeType?: unknown;

  @ApiPropertyOptional({
    example: 0,
    default: 0,
    description: 'Phí cố định VNĐ số nguyên không âm',
  })
  @IsOptional()
  @Allow()
  flatFeeVnd?: unknown;

  @ApiPropertyOptional({
    example: 0,
    default: 0,
    description: 'Phí theo điểm cơ bản (0..10000 bps)',
  })
  @IsOptional()
  @Allow()
  feeBps?: unknown;

  @ApiPropertyOptional({
    example: 10000,
    default: 10000,
    description: 'Số tiền VNĐ thực nhận tối thiểu sau phí (>= 0)',
  })
  @IsOptional()
  @Allow()
  minNetVnd?: unknown;

  @ApiPropertyOptional({
    example: 300,
    default: 300,
    description: 'Thời gian sống của báo giá quy đổi (30..86400 giây)',
  })
  @IsOptional()
  @Allow()
  quoteTtlSeconds?: unknown;

  @ApiPropertyOptional({
    example: false,
    default: false,
    description:
      'Chính sách cho phép rút Coin thành tiền mặt (mặc định FALSE fail-closed khi chưa phê duyệt)',
  })
  @IsOptional()
  @Allow()
  withdrawablePolicyEnabled?: unknown;

  @ApiPropertyOptional({
    example: false,
    default: false,
    description:
      'Cho phép rút xu khuyến mãi/gamification (Điểm danh, Vòng quay may mắn, Xem video, Xem sản phẩm) thành tiền mặt',
  })
  @IsOptional()
  @Allow()
  allowPromoCashout?: unknown;

  @ApiPropertyOptional({
    type: [String],
    example: [...APPROVED_ELIGIBLE_WITHDRAWABLE_SOURCES],
    description:
      'Danh sách mã nguồn Coin được phép rút tiền (nếu bỏ trống khi withdrawablePolicyEnabled=true sẽ kế thừa danh sách đã duyệt hoặc mặc định dùng APPROVED_ELIGIBLE_WITHDRAWABLE_SOURCES; bật allowPromoCashout=true sẽ tự động gộp thêm nhóm nguồn khuyến mãi)',
  })
  @IsOptional()
  @Allow()
  allowedWithdrawableSources?: unknown;

  @ApiPropertyOptional({
    example: '2026-11-12T00:00:00.000Z',
    description:
      'Thời điểm bắt đầu khoảng hiệu lực [effectiveAt, expiresAt) (ISO-8601)',
  })
  @IsOptional()
  @Allow()
  effectiveAt?: unknown;

  @ApiPropertyOptional({
    example: '2026-12-12T00:00:00.000Z',
    nullable: true,
    description:
      'Thời điểm kết thúc khoảng hiệu lực [effectiveAt, expiresAt) (phải > effectiveAt)',
  })
  @IsOptional()
  @Allow()
  expiresAt?: unknown;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description:
      'Nếu quy tắc ACTIVE hiện hành chưa có expiresAt (open-ended) và effectiveAt mới > effectiveAt cũ, tự động đóng expiresAt cũ tại mốc effectiveAt mới; nếu false hoặc khoảng mới chồng lấn quy tắc có biên cố định sẽ trả 409 CONVERSION_RULE_EFFECTIVE_INTERVAL_OVERLAP',
  })
  @IsOptional()
  @Allow()
  supersedeOpenEndedActive?: unknown;

  @ApiPropertyOptional({
    example: 'Ban hành quy tắc tỷ giá mới áp dụng từ 12/11/2026',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeReason?: string;
}

export class AdminCoinConversionRuleItemDto {
  @ApiProperty({ example: 1 })
  id!: number;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ example: 1 })
  rateVersion!: number;

  @ApiProperty({
    enum: ['ACTIVE', 'SCHEDULED', 'ARCHIVED', 'DISABLED'],
    example: 'ACTIVE',
  })
  status!: string;

  @ApiProperty({ example: true })
  enabled!: boolean;

  @ApiProperty({ example: 1 })
  coinUnit!: number;

  @ApiProperty({ example: 1000 })
  vndUnit!: number;

  @ApiProperty({ enum: CONVERSION_ROUNDING_MODES, example: 'FLOOR' })
  roundingMode!: ConversionRoundingMode;

  @ApiProperty({ example: 50 })
  minCoinAmount!: number;

  @ApiProperty({ example: 10000 })
  maxCoinAmount!: number;

  @ApiProperty({ enum: CONVERSION_FEE_TYPES, example: 'FLAT' })
  feeType!: ConversionFeeType;

  @ApiProperty({ example: 0 })
  flatFeeVnd!: number;

  @ApiProperty({ example: 0 })
  feeBps!: number;

  @ApiProperty({ example: 10000 })
  minNetVnd!: number;

  @ApiProperty({ example: 300 })
  quoteTtlSeconds!: number;

  @ApiProperty({ example: false })
  withdrawablePolicyEnabled!: boolean;

  @ApiProperty({ example: false })
  allowPromoCashout!: boolean;

  @ApiProperty({ type: [String], example: [] })
  allowedWithdrawableSources!: string[];

  @ApiProperty({ example: '2026-04-20T00:00:00.000Z' })
  effectiveAt!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  expiresAt!: string | null;

  @ApiPropertyOptional({ example: 1, nullable: true })
  updatedByAdminId!: number | null;

  @ApiPropertyOptional({ example: 'Default v1 rule', nullable: true })
  changeReason!: string | null;

  @ApiProperty({ type: Object })
  auditMetadata!: Record<string, unknown>;

  @ApiProperty({ example: '2026-04-20T00:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-04-20T00:00:00.000Z' })
  updatedAt!: string;
}

export class AdminCoinConversionRuleListResponseDto {
  @ApiPropertyOptional({ type: AdminCoinConversionRuleItemDto, nullable: true })
  activeRule!: AdminCoinConversionRuleItemDto | null;

  @ApiProperty({ example: 1 })
  latestVersion!: number;

  @ApiProperty({ type: [AdminCoinConversionRuleItemDto] })
  items!: AdminCoinConversionRuleItemDto[];

  @ApiProperty({ type: [AdminCoinConversionRuleItemDto] })
  history!: AdminCoinConversionRuleItemDto[];
}

export class PutAdminWithdrawalSettingsDto {
  @ApiProperty({
    example: 1,
    minimum: 1,
    description:
      'Phiên bản mới nhất hiện tại của cấu hình rút tiền (bắt buộc để kiểm tra khóa lạc quan)',
  })
  @Allow()
  expectedVersion!: unknown;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description: 'Bật hoặc tạm dừng toàn bộ tiếp nhận yêu cầu rút tiền mới',
  })
  @IsOptional()
  @Allow()
  enabled?: unknown;

  @ApiProperty({
    example: 50,
    minimum: 1,
    description: 'Số lượng Coin tối thiểu mỗi lệnh rút (> 0)',
  })
  @Allow()
  minCoinAmount!: unknown;

  @ApiProperty({
    example: 10000,
    minimum: 1,
    maximum: 1000000000,
    description: 'Số lượng Coin tối đa mỗi lệnh rút (>= minCoinAmount)',
  })
  @Allow()
  maxCoinAmount!: unknown;

  @ApiPropertyOptional({
    example: 50000,
    description: 'Tổng số Coin rút tối đa trong một ngày (>= maxCoinAmount)',
  })
  @IsOptional()
  @Allow()
  dailyMaxCoin?: unknown;

  @ApiPropertyOptional({
    example: 10,
    minimum: 1,
    maximum: 1000,
    description: 'Số lần tạo yêu cầu rút tiền tối đa trong một ngày (1..1000)',
  })
  @IsOptional()
  @Allow()
  dailyMaxCount?: unknown;

  @ApiProperty({
    example: 300,
    minimum: 0,
    maximum: 604800,
    description:
      'Thời gian chờ tối thiểu giữa hai lệnh rút tiền liên tiếp (0..604800 giây)',
  })
  @Allow()
  cooldownSeconds!: unknown;

  @ApiProperty({
    example: false,
    description: 'Bật/tắt tự động từ chối lệnh rút tiền PENDING quá hạn',
  })
  @Allow()
  autoRejectEnabled!: unknown;

  @ApiPropertyOptional({
    example: 48,
    nullable: true,
    description:
      'Số giờ chờ tối đa trước khi tự động từ chối lệnh PENDING (1..720 giờ; bắt buộc khi autoRejectEnabled=true)',
  })
  @IsOptional()
  @Allow()
  pendingAutoRejectAfterHours?: unknown;

  @ApiPropertyOptional({
    example: false,
    default: false,
    description:
      'Chính sách rút tiền mặt từ Coin (fail-closed mặc định FALSE; trên production yêu cầu BILLING_WITHDRAWAL_POLICY_APPROVED=true)',
  })
  @IsOptional()
  @Allow()
  withdrawablePolicyEnabled?: unknown;

  @ApiPropertyOptional({
    example: false,
    default: false,
    description:
      'Cho phép rút xu khuyến mãi/gamification (Điểm danh, Vòng quay may mắn, Xem video, Xem sản phẩm) thành tiền mặt',
  })
  @IsOptional()
  @Allow()
  allowPromoCashout?: unknown;

  @ApiPropertyOptional({
    type: [String],
    example: [...APPROVED_ELIGIBLE_WITHDRAWABLE_SOURCES],
    description:
      'Danh sách mã nguồn Coin được phép rút tiền (nếu bỏ trống khi withdrawablePolicyEnabled=true sẽ kế thừa danh sách đã duyệt hoặc mặc định dùng APPROVED_ELIGIBLE_WITHDRAWABLE_SOURCES; bật allowPromoCashout=true sẽ tự động gộp thêm nhóm nguồn khuyến mãi)',
  })
  @IsOptional()
  @Allow()
  allowedWithdrawableSources?: unknown;

  @ApiPropertyOptional({
    example: '2026-11-11T10:00:00.000Z',
    description: 'Thời điểm bắt đầu có hiệu lực (ISO-8601)',
  })
  @IsOptional()
  @Allow()
  effectiveAt?: unknown;

  @ApiPropertyOptional({
    example: 'Cập nhật hạn mức rút Coin, cooldown và auto-reject PENDING',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeReason?: string;
}

export class AdminWithdrawalSettingsVersionDto {
  @ApiProperty({ example: 1 })
  id!: number;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ enum: ADMIN_SETTINGS_VERSION_STATUSES, example: 'ACTIVE' })
  status!: AdminSettingsVersionStatus;

  @ApiProperty({ example: true })
  enabled!: boolean;

  @ApiProperty({ example: false })
  withdrawablePolicyEnabled!: boolean;

  @ApiProperty({ example: false })
  allowPromoCashout!: boolean;

  @ApiProperty({ type: [String], example: [] })
  allowedWithdrawableSources!: string[];

  @ApiProperty({
    type: [String],
    example: [...FORBIDDEN_PROMO_WITHDRAWABLE_SOURCES],
  })
  nonCashoutPromoSources!: string[];

  @ApiProperty({ example: 50 })
  minCoinAmount!: number;

  @ApiProperty({ example: 10000 })
  maxCoinAmount!: number;

  @ApiProperty({ example: 50000 })
  dailyMaxCoin!: number;

  @ApiProperty({ example: 10 })
  dailyMaxCount!: number;

  @ApiProperty({ example: 0 })
  cooldownSeconds!: number;

  @ApiProperty({ example: false })
  autoRejectEnabled!: boolean;

  @ApiPropertyOptional({ example: null, nullable: true })
  pendingAutoRejectAfterHours!: number | null;

  @ApiProperty({ example: '2026-04-20T00:00:00.000Z' })
  effectiveAt!: string;

  @ApiPropertyOptional({ example: 1, nullable: true })
  updatedByAdminId!: number | null;

  @ApiPropertyOptional({
    example: 'Default v1 withdrawal settings',
    nullable: true,
  })
  changeReason!: string | null;

  @ApiProperty({ type: Object })
  auditMetadata!: Record<string, unknown>;

  @ApiProperty({ example: '2026-04-20T00:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-04-20T00:00:00.000Z' })
  updatedAt!: string;
}

export class AdminWithdrawalSettingsResponseDto {
  @ApiProperty({ type: AdminWithdrawalSettingsVersionDto })
  activeSettings!: AdminWithdrawalSettingsVersionDto;

  @ApiProperty({ example: 1 })
  latestVersion!: number;

  @ApiProperty({ type: [AdminWithdrawalSettingsVersionDto] })
  scheduledSettings!: AdminWithdrawalSettingsVersionDto[];

  @ApiProperty({ type: [AdminWithdrawalSettingsVersionDto] })
  history!: AdminWithdrawalSettingsVersionDto[];
}
