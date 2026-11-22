import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  Allow,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { LUCKY_SPIN_MODES, LuckySpinMode } from './lucky-spin.dto';

export const ADMIN_LUCKY_SPIN_STATUSES = [
  'DRAFT',
  'PUBLISHED',
  'ARCHIVED',
] as const;
export type AdminLuckySpinConfigStatus =
  (typeof ADMIN_LUCKY_SPIN_STATUSES)[number];

export const ADMIN_LUCKY_SPIN_REWARD_TYPES = [
  'COIN',
  'VOUCHER',
  'EXTRA_SPIN',
  'NONE',
] as const;
export type AdminLuckySpinRewardType =
  (typeof ADMIN_LUCKY_SPIN_REWARD_TYPES)[number];

export const ADMIN_STATISTICS_REWARD_TYPES = [
  'COIN',
  'VOUCHER',
  'EXTRA_SPIN',
  'NONE',
  'EMPTY',
] as const;
export type AdminStatisticsRewardType =
  (typeof ADMIN_STATISTICS_REWARD_TYPES)[number];

export class GetAdminLuckySpinConfigQueryDto {
  @ApiPropertyOptional({
    example: 1,
    description:
      'Tùy chọn lọc chi tiết một phiên bản configVersion cụ thể để đối chiếu lịch sử',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  configVersion?: number;
}

export class GetAdminLuckySpinRewardsQueryDto {
  @ApiPropertyOptional({
    example: 2,
    description:
      'Phiên bản cấu hình cần xem danh sách ô thưởng (mặc định ưu tiên DRAFT hiện tại, nếu không có thì lấy PUBLISHED)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  configVersion?: number;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description: 'Bao gồm cả các ô thưởng đang tắt tạm thời (isActive=false)',
  })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  includeInactive?: boolean;
}

export class PutAdminLuckySpinConfigDto {
  @ApiPropertyOptional({
    example: 2,
    description:
      'Phiên bản mục tiêu (nếu gửi phiên bản đang PUBLISHED/ARCHIVED sẽ bị từ chối 409 LUCKY_SPIN_PUBLISHED_IMMUTABLE)',
  })
  @Allow()
  configVersion?: unknown;

  @ApiPropertyOptional({
    example: 2,
    description:
      'Khóa lạc quan cho bản nháp DRAFT hiện tại (nếu truyền vào phải khớp version của DRAFT)',
  })
  @Allow()
  expectedVersion?: unknown;

  @ApiPropertyOptional({
    example: 'Vòng Quay May Mắn Mùa Lễ Hội v2',
    description: 'Tên cấu hình vòng quay (tối đa 150 ký tự)',
  })
  @Allow()
  name?: unknown;

  @ApiPropertyOptional({
    example: 'Vòng Quay May Mắn Mùa Lễ Hội v2',
    description: 'Bí danh tương thích cho trường name',
  })
  @Allow()
  title?: unknown;

  @ApiPropertyOptional({
    deprecated: true,
    example: 1,
    description:
      'Đã ngừng cấu hình tại vòng quay (số lượt quay miễn phí/ngày lấy trực tiếp từ Gói đăng ký subscription_plan)',
  })
  @Allow()
  dailyFreeSpins?: unknown;

  @ApiPropertyOptional({
    example: true,
    description: 'Bật/tắt chế độ quay miễn phí hằng ngày',
  })
  @Allow()
  freeSpinEnabled?: unknown;

  @ApiPropertyOptional({
    deprecated: true,
    example: false,
    description:
      'Không hỗ trợ quay bằng xu (gửi true sẽ bị từ chối 403 PAID_SPIN_POLICY_NOT_ENABLED)',
  })
  @Allow()
  paidSpinEnabled?: unknown;

  @ApiPropertyOptional({
    deprecated: true,
    example: 20,
    description: 'Đã ngừng sử dụng do hệ thống không cho phép quay bằng xu',
  })
  @Allow()
  paidSpinCostCoin?: unknown;

  @ApiPropertyOptional({
    deprecated: true,
    example: 0,
    description: 'Đã ngừng sử dụng do hệ thống không cho phép quay bằng xu',
  })
  @Allow()
  dailyPaidSpinLimit?: unknown;

  @ApiPropertyOptional({
    example: false,
    description: 'Có công khai trọng số xác suất ra API công khai hay không',
  })
  @Allow()
  exposeWeightsPublicly?: unknown;

  @ApiPropertyOptional({
    example: false,
    description: 'Bí danh tương thích cho exposeWeightsPublicly',
  })
  @Allow()
  weightsExposed?: unknown;

  @ApiPropertyOptional({
    example: '2026-11-11T00:00:00.000Z',
    description:
      'Thời điểm bắt đầu có hiệu lực sau khi phát hành (ISO-8601 TIMESTAMPTZ)',
  })
  @Allow()
  effectiveAt?: unknown;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description:
      'Khi khởi tạo bản nháp DRAFT mới từ chưa có nháp, có sao chép danh sách ô thưởng của bản PUBLISHED hiện hành sang DRAFT hay không',
  })
  @Allow()
  clonePublishedSlots?: unknown;

  @ApiPropertyOptional({
    example: 'Điều chỉnh hạn mức quay miễn phí mùa lễ hội',
    description: 'Lý do thay đổi cấu hình để ghi nhận kiểm toán',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeReason?: string;
}

export class CreateAdminLuckySpinRewardDto {
  @ApiPropertyOptional({
    example: 2,
    description:
      'Phiên bản bản nháp DRAFT cần thêm ô thưởng (nếu trỏ tới PUBLISHED/ARCHIVED sẽ bị từ chối 409 LUCKY_SPIN_PUBLISHED_IMMUTABLE)',
  })
  @Allow()
  configVersion?: unknown;

  @ApiPropertyOptional({
    example: '+30 Gift Coin',
    description: 'Tên hiển thị của ô thưởng trên vòng quay',
  })
  @Allow()
  name?: unknown;

  @ApiPropertyOptional({
    example: '+30 Gift Coin',
    description: 'Bí danh tương thích cho trường name (cột label)',
  })
  @Allow()
  label?: unknown;

  @ApiProperty({
    enum: ADMIN_LUCKY_SPIN_REWARD_TYPES,
    example: 'COIN',
    description: 'Loại phần thưởng: COIN | VOUCHER | EXTRA_SPIN | NONE',
  })
  @Allow()
  rewardType!: unknown;

  @ApiPropertyOptional({
    example: 25,
    description: 'Trọng số xác suất dương (> 0, tối đa 999.99)',
  })
  @Allow()
  probabilityWeight?: unknown;

  @ApiPropertyOptional({
    example: 25,
    description: 'Bí danh tương thích cho probabilityWeight (> 0)',
  })
  @Allow()
  weight?: unknown;

  @ApiPropertyOptional({
    example: 25,
    description:
      'Tỉ lệ rơi mục tiêu (%) từ > 0 đến <= 100. Khi truyền vào, hệ thống tự động cân đối lại trọng số các ô đang bật khác để tổng tỉ lệ rơi đúng bằng 100%',
  })
  @Allow()
  targetProbabilityPct?: unknown;

  @ApiPropertyOptional({
    example: 25,
    description: 'Bí danh tương thích cho targetProbabilityPct (> 0..100)',
  })
  @Allow()
  probabilityPct?: unknown;

  @ApiPropertyOptional({
    example: true,
    default: false,
    description:
      'Nếu true và hiện chưa có bản nháp DRAFT đang mở, tự động khởi tạo bản nháp DRAFT mới sao chép từ phiên bản PUBLISHED hiện hành trước khi thêm ô quà',
  })
  @Allow()
  autoCreateDraft?: unknown;

  @ApiPropertyOptional({
    example: 30,
    description:
      'Số Gift Coin thưởng nguyên dương (> 0 nếu rewardType=COIN, bắt buộc = 0 với các loại khác)',
  })
  @Allow()
  coinAmount?: unknown;

  @ApiPropertyOptional({
    example: 0,
    description:
      'Số lượt quay cộng thêm nguyên dương (> 0 nếu rewardType=EXTRA_SPIN, bắt buộc = 0 với các loại khác)',
  })
  @Allow()
  extraSpins?: unknown;

  @ApiPropertyOptional({
    example: 0,
    description: 'Bí danh tương thích cho extraSpins',
  })
  @Allow()
  extraSpinCount?: unknown;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    description:
      'UUID chương trình voucher đang ACTIVE & còn mã khả dụng trong kho (dùng khi rewardType=VOUCHER)',
  })
  @Allow()
  voucherId?: unknown;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    description:
      'Mã codePrefix hoặc UUID chương trình voucher đang ACTIVE & còn kho khả dụng (dùng khi rewardType=VOUCHER)',
  })
  @Allow()
  voucherCampaignCode?: unknown;

  @ApiPropertyOptional({
    example: 1,
    default: 0,
    description: 'Thứ tự sắp xếp hiển thị của ô thưởng trên vòng quay',
  })
  @Allow()
  sortOrder?: unknown;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description: 'Trạng thái kích hoạt của ô thưởng trong bản nháp DRAFT',
  })
  @Allow()
  isActive?: unknown;
}

export class UpdateAdminLuckySpinRewardDto {
  @ApiPropertyOptional({
    example: 2,
    description:
      'Nếu gửi kèm configVersion, bắt buộc phải khớp phiên bản DRAFT của ô thưởng',
  })
  @Allow()
  configVersion?: unknown;

  @ApiPropertyOptional({ example: '+40 Gift Coin' })
  @Allow()
  name?: unknown;

  @ApiPropertyOptional({ example: '+40 Gift Coin' })
  @Allow()
  label?: unknown;

  @ApiPropertyOptional({ enum: ADMIN_LUCKY_SPIN_REWARD_TYPES })
  @Allow()
  rewardType?: unknown;

  @ApiPropertyOptional({ example: 30 })
  @Allow()
  probabilityWeight?: unknown;

  @ApiPropertyOptional({ example: 30 })
  @Allow()
  weight?: unknown;

  @ApiPropertyOptional({
    example: 30,
    description:
      'Tỉ lệ rơi mục tiêu (%) từ > 0 đến <= 100. Khi truyền vào, hệ thống tự động cân đối lại trọng số các ô đang bật khác để tổng tỉ lệ rơi đúng bằng 100%',
  })
  @Allow()
  targetProbabilityPct?: unknown;

  @ApiPropertyOptional({
    example: 30,
    description: 'Bí danh tương thích cho targetProbabilityPct (> 0..100)',
  })
  @Allow()
  probabilityPct?: unknown;

  @ApiPropertyOptional({
    example: true,
    default: false,
    description:
      'Nếu true và ô thưởng thuộc phiên bản PUBLISHED hiện hành (chưa có DRAFT hoặc đã có DRAFT sao chép), tự động tạo/ánh xạ sang bản nháp DRAFT để cập nhật an toàn',
  })
  @Allow()
  autoCreateDraft?: unknown;

  @ApiPropertyOptional({ example: 40 })
  @Allow()
  coinAmount?: unknown;

  @ApiPropertyOptional({ example: 0 })
  @Allow()
  extraSpins?: unknown;

  @ApiPropertyOptional({ example: 0 })
  @Allow()
  extraSpinCount?: unknown;

  @ApiPropertyOptional({ nullable: true })
  @Allow()
  voucherId?: unknown;

  @ApiPropertyOptional({ nullable: true })
  @Allow()
  voucherCampaignCode?: unknown;

  @ApiPropertyOptional({ example: 2 })
  @Allow()
  sortOrder?: unknown;

  @ApiPropertyOptional({ example: true })
  @Allow()
  isActive?: unknown;
}

export class PublishAdminLuckySpinDto {
  @ApiPropertyOptional({
    example: 2,
    description:
      'Phiên bản DRAFT kỳ vọng cần phát hành (chống phát hành nhầm khi có Admin khác vừa publish)',
  })
  @Allow()
  configVersion?: unknown;

  @ApiPropertyOptional({
    example: 2,
    description: 'Bí danh khóa lạc quan cho configVersion của bản DRAFT',
  })
  @Allow()
  expectedDraftVersion?: unknown;

  @ApiPropertyOptional({
    example: '2026-11-11T00:00:00.000Z',
    description:
      'Ghi đè thời điểm bắt đầu có hiệu lực (effectiveAt ISO-8601) ngay lúc phát hành nếu cần',
  })
  @Allow()
  effectiveAt?: unknown;

  @ApiPropertyOptional({
    example:
      'Phát hành chính thức Vòng quay may mắn v2 sau kiểm duyệt kho thưởng',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeReason?: string;
}

export class GetAdminLuckySpinStatisticsQueryDto {
  @ApiPropertyOptional({
    example: '2026-11-01',
    description: 'Từ ngày (YYYY-MM-DD theo múi giờ Asia/Ho_Chi_Minh)',
  })
  @Allow()
  fromDate?: string;

  @ApiPropertyOptional({
    example: '2026-11-30',
    description: 'Đến ngày (YYYY-MM-DD theo múi giờ Asia/Ho_Chi_Minh)',
  })
  @Allow()
  toDate?: string;

  @ApiPropertyOptional({
    example: 2,
    description: 'Lọc theo phiên bản cấu hình configVersion',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  configVersion?: number;

  @ApiPropertyOptional({
    enum: LUCKY_SPIN_MODES,
    description: 'Lọc theo chế độ quay (FREE hoặc PAID)',
  })
  @IsOptional()
  @IsIn(LUCKY_SPIN_MODES)
  mode?: LuckySpinMode;

  @ApiPropertyOptional({
    enum: ADMIN_STATISTICS_REWARD_TYPES,
    description: 'Lọc theo loại phần thưởng trúng',
  })
  @IsOptional()
  @IsIn(ADMIN_STATISTICS_REWARD_TYPES)
  rewardType?: AdminStatisticsRewardType;

  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Trang hiện tại của bảng phân rã theo ngày (bắt đầu từ 1)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({
    example: 20,
    default: 20,
    description: 'Số dòng mỗi trang (1..100)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

export class AdminLuckySpinRewardSlotDto {
  @ApiProperty({ example: 5 })
  id!: number;

  @ApiProperty({ example: 5 })
  slotId!: number;

  @ApiProperty({ example: 2 })
  configVersion!: number;

  @ApiProperty({ example: '+30 Gift Coin' })
  name!: string;

  @ApiProperty({ example: '+30 Gift Coin' })
  label!: string;

  @ApiProperty({ example: 'COIN' })
  rewardType!: string;

  @ApiProperty({ example: 30 })
  coinAmount!: number;

  @ApiProperty({ example: 0 })
  extraSpins!: number;

  @ApiPropertyOptional({ nullable: true, example: null })
  voucherId!: string | null;

  @ApiPropertyOptional({ nullable: true, example: null })
  voucherCampaignCode!: string | null;

  @ApiProperty({ example: 25 })
  probabilityWeight!: number;

  @ApiProperty({
    example: 25,
    description:
      'Xác suất chuẩn hóa (%) của ô thưởng trên tổng trọng số các ô đang bật trong cùng phiên bản',
  })
  normalizedProbabilityPct!: number;

  @ApiProperty({ example: 1 })
  sortOrder!: number;

  @ApiProperty({ example: true })
  isActive!: boolean;
}

export class AdminLuckySpinConfigVersionDto {
  @ApiProperty({ example: 2 })
  id!: number;

  @ApiProperty({ example: 2 })
  configVersion!: number;

  @ApiProperty({ example: 'Vòng Quay May Mắn Mùa Lễ Hội v2' })
  name!: string;

  @ApiProperty({ enum: ADMIN_LUCKY_SPIN_STATUSES, example: 'DRAFT' })
  status!: AdminLuckySpinConfigStatus;

  @ApiProperty({ example: 2 })
  dailyFreeSpins!: number;

  @ApiProperty({ example: true })
  freeSpinEnabled!: boolean;

  @ApiProperty({ example: false })
  paidSpinEnabled!: boolean;

  @ApiProperty({ example: 20 })
  paidSpinCostCoin!: number;

  @ApiProperty({ example: 10 })
  dailyPaidSpinLimit!: number;

  @ApiProperty({ example: false })
  exposeWeightsPublicly!: boolean;

  @ApiProperty({ example: '2026-11-11T00:00:00.000Z' })
  effectiveAt!: string;

  @ApiPropertyOptional({ nullable: true })
  publishedAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  createdByAdminId!: number | null;

  @ApiPropertyOptional({ nullable: true })
  updatedByAdminId!: number | null;

  @ApiPropertyOptional({ nullable: true })
  publishedByAdminId!: number | null;

  @ApiPropertyOptional({ nullable: true })
  changeReason!: string | null;

  @ApiProperty({ example: 100 })
  totalActiveWeight!: number;

  @ApiProperty({
    example: 100,
    description:
      'Tổng tỉ lệ rơi chuẩn hóa (%) của toàn bộ các ô thưởng đang kích hoạt (100 khi có ít nhất 1 ô active, 0 khi trống)',
  })
  totalNormalizedPct!: number;

  @ApiProperty({ type: () => [AdminLuckySpinRewardSlotDto] })
  slots!: AdminLuckySpinRewardSlotDto[];

  @ApiProperty({ example: '2026-11-11T00:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-11-11T00:00:00.000Z' })
  updatedAt!: string;
}

export class AdminLuckySpinConfigOverviewResponseDto {
  @ApiPropertyOptional({
    type: () => AdminLuckySpinConfigVersionDto,
    nullable: true,
  })
  publishedConfig!: AdminLuckySpinConfigVersionDto | null;

  @ApiPropertyOptional({
    type: () => AdminLuckySpinConfigVersionDto,
    nullable: true,
  })
  draftConfig!: AdminLuckySpinConfigVersionDto | null;

  @ApiPropertyOptional({
    type: () => AdminLuckySpinConfigVersionDto,
    nullable: true,
  })
  selectedConfig!: AdminLuckySpinConfigVersionDto | null;

  @ApiProperty({ type: () => [AdminLuckySpinConfigVersionDto] })
  history!: AdminLuckySpinConfigVersionDto[];

  @ApiProperty({
    type: () => [AdminLuckySpinConfigVersionDto],
    description:
      'Toàn bộ vòng quay bản nháp DRAFT đang chuẩn bị song song (sắp xếp configVersion DESC)',
  })
  draftConfigs!: AdminLuckySpinConfigVersionDto[];

  @ApiProperty({
    example: 4,
    description:
      'Số vòng quay bản nháp DRAFT tối đa được phép tồn tại cùng lúc',
  })
  maxDraftWheels!: number;

  @ApiProperty({
    example: 100,
    description:
      'Tổng tỉ lệ rơi (%) tối đa của các ô thưởng đang bật trong 1 vòng quay',
  })
  maxTotalProbabilityPct!: number;
}

export class DeleteAdminLuckySpinRewardQueryDto {
  @ApiPropertyOptional({
    example: true,
    default: false,
    description:
      'Nếu true và ô thưởng thuộc phiên bản PUBLISHED hiện hành (chưa có DRAFT hoặc đã có DRAFT sao chép), tự động tạo/ánh xạ sang bản nháp DRAFT để xóa an toàn',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === true || value === 'true' || value === '1') {
      return true;
    }
    if (value === false || value === 'false' || value === '0') {
      return false;
    }
    return value;
  })
  @IsBoolean()
  autoCreateDraft?: boolean;
}

export class AdminLuckySpinRewardMutationResponseDto extends AdminLuckySpinRewardSlotDto {
  @ApiProperty({ example: 100 })
  totalActiveWeight!: number;

  @ApiProperty({ example: 100 })
  totalNormalizedPct!: number;

  @ApiProperty({ example: false })
  autoCreatedDraft!: boolean;

  @ApiProperty({
    type: () => [AdminLuckySpinRewardSlotDto],
    description:
      'Danh sách đầy đủ tất cả ô phần thưởng sau khi thêm/sửa kèm tỉ lệ rơi chuẩn hóa (%) đã được tính lại đồng bộ',
  })
  slots!: AdminLuckySpinRewardSlotDto[];
}

export class AdminLuckySpinRewardListResponseDto {
  @ApiProperty({ example: 2 })
  configVersion!: number;

  @ApiProperty({ enum: ADMIN_LUCKY_SPIN_STATUSES, example: 'DRAFT' })
  configStatus!: AdminLuckySpinConfigStatus;

  @ApiProperty({ example: 100 })
  totalActiveWeight!: number;

  @ApiProperty({ example: 100 })
  totalNormalizedPct!: number;

  @ApiProperty({ type: () => [AdminLuckySpinRewardSlotDto] })
  items!: AdminLuckySpinRewardSlotDto[];

  @ApiProperty({ type: () => [AdminLuckySpinRewardSlotDto] })
  slots!: AdminLuckySpinRewardSlotDto[];
}

export class DeleteAdminLuckySpinRewardResponseDto {
  @ApiProperty({ example: true })
  deleted!: boolean;

  @ApiProperty({ example: 5 })
  deletedRewardId!: number;

  @ApiProperty({ example: 2 })
  configVersion!: number;

  @ApiProperty({ example: 75 })
  remainingActiveWeight!: number;

  @ApiProperty({ example: 75 })
  totalActiveWeight!: number;

  @ApiProperty({ example: 100 })
  totalNormalizedPct!: number;

  @ApiProperty({ example: false })
  autoCreatedDraft!: boolean;

  @ApiProperty({
    type: () => [AdminLuckySpinRewardSlotDto],
    description:
      'Danh sách đầy đủ các ô phần thưởng còn lại kèm tỉ lệ rơi chuẩn hóa (%) đã được tính lại đồng bộ',
  })
  slots!: AdminLuckySpinRewardSlotDto[];
}

export class PublishAdminLuckySpinResponseDto {
  @ApiProperty({ type: () => AdminLuckySpinConfigVersionDto })
  publishedConfig!: AdminLuckySpinConfigVersionDto;

  @ApiPropertyOptional({ example: 1, nullable: true })
  archivedConfigVersion!: number | null;
}

export class AdminLuckySpinStatsSummaryDto {
  @ApiProperty({ example: 120 })
  totalSpins!: number;

  @ApiProperty({ example: 45 })
  uniqueUsers!: number;

  @ApiProperty({ example: 100 })
  freeSpinsCount!: number;

  @ApiProperty({ example: 20 })
  paidSpinsCount!: number;

  @ApiProperty({ example: 1850 })
  totalCoinsRewarded!: number;

  @ApiProperty({ example: 400 })
  totalPaidSpinCoinsCollected!: number;

  @ApiProperty({ example: 1450 })
  netCoinEmission!: number;

  @ApiProperty({ example: 12 })
  totalExtraSpinsGranted!: number;

  @ApiProperty({ example: 5 })
  totalVouchersIssued!: number;

  @ApiProperty({ example: 28 })
  totalNoneOutcomes!: number;
}

export class AdminLuckySpinRewardTypeBreakdownDto {
  @ApiProperty({ example: 'COIN' })
  rewardType!: string;

  @ApiProperty({ example: 75 })
  spinCount!: number;

  @ApiProperty({ example: 62.5 })
  sharePct!: number;

  @ApiProperty({ example: 1850 })
  coinsRewarded!: number;

  @ApiProperty({ example: 0 })
  extraSpinsGranted!: number;
}

export class AdminLuckySpinSlotBreakdownDto {
  @ApiProperty({ example: 2 })
  configVersion!: number;

  @ApiPropertyOptional({ example: 5, nullable: true })
  rewardId!: number | null;

  @ApiProperty({ example: '+30 Gift Coin' })
  rewardName!: string;

  @ApiProperty({ example: 'COIN' })
  rewardType!: string;

  @ApiProperty({ example: 50 })
  spinCount!: number;

  @ApiProperty({ example: 41.67 })
  empiricalSharePct!: number;

  @ApiProperty({ example: 1500 })
  coinsRewarded!: number;

  @ApiProperty({ example: 0 })
  extraSpinsGranted!: number;
}

export class AdminLuckySpinDailyStatsItemDto {
  @ApiProperty({ example: '2026-11-11' })
  spinDate!: string;

  @ApiProperty({ example: 60 })
  totalSpins!: number;

  @ApiProperty({ example: 25 })
  uniqueUsers!: number;

  @ApiProperty({ example: 50 })
  freeSpinsCount!: number;

  @ApiProperty({ example: 10 })
  paidSpinsCount!: number;

  @ApiProperty({ example: 920 })
  coinsRewarded!: number;

  @ApiProperty({ example: 200 })
  paidSpinCoinsCollected!: number;

  @ApiProperty({ example: 720 })
  netCoinEmission!: number;

  @ApiProperty({ example: 6 })
  extraSpinsGranted!: number;

  @ApiProperty({ example: 2 })
  vouchersIssued!: number;

  @ApiProperty({ example: 14 })
  noneOutcomes!: number;
}

export class AdminLuckySpinPaginationMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 2 })
  total!: number;

  @ApiProperty({ example: 1 })
  totalPages!: number;

  @ApiProperty({ example: false })
  hasNext!: boolean;

  @ApiProperty({ example: false })
  hasPrev!: boolean;
}

export class AdminLuckySpinStatisticsResponseDto {
  @ApiProperty({ type: Object })
  filters!: {
    fromDate: string | null;
    toDate: string | null;
    configVersion: number | null;
    mode: LuckySpinMode | null;
    rewardType: AdminStatisticsRewardType | null;
  };

  @ApiProperty({ type: () => AdminLuckySpinStatsSummaryDto })
  summary!: AdminLuckySpinStatsSummaryDto;

  @ApiProperty({ type: () => [AdminLuckySpinRewardTypeBreakdownDto] })
  byRewardType!: AdminLuckySpinRewardTypeBreakdownDto[];

  @ApiProperty({ type: () => [AdminLuckySpinSlotBreakdownDto] })
  bySlot!: AdminLuckySpinSlotBreakdownDto[];

  @ApiProperty({ type: () => [AdminLuckySpinDailyStatsItemDto] })
  items!: AdminLuckySpinDailyStatsItemDto[];

  @ApiProperty({ type: () => AdminLuckySpinPaginationMetaDto })
  meta!: AdminLuckySpinPaginationMetaDto;
}

/** Số vòng quay bản nháp `DRAFT` tối đa được chuẩn bị song song (ngoài vòng quay đang `PUBLISHED`). */
export const MAX_LUCKY_SPIN_DRAFT_WHEELS = 4;

/** Tổng tỉ lệ rơi (%) tối đa của toàn bộ ô thưởng đang bật trong 1 vòng quay. */
export const MAX_LUCKY_SPIN_TOTAL_PROBABILITY_PCT = 100;

/** Số ô thưởng tối đa khi khởi tạo trọn vẹn 1 vòng quay mới. */
export const MAX_LUCKY_SPIN_WHEEL_SLOTS = 20;

export class CreateAdminLuckySpinWheelSlotDto {
  @ApiProperty({
    example: '+10 Gift Coin',
    description: 'Tên hiển thị của ô thưởng (tối đa 100 ký tự)',
  })
  @Allow()
  name!: unknown;

  @ApiProperty({
    enum: ADMIN_LUCKY_SPIN_REWARD_TYPES,
    example: 'COIN',
    description: 'Loại phần thưởng: COIN | VOUCHER | EXTRA_SPIN | NONE',
  })
  @Allow()
  rewardType!: unknown;

  @ApiProperty({
    example: 45,
    description:
      'Tỉ lệ rơi (%) của ô thưởng: > 0 đến <= 100, tối đa 2 chữ số thập phân. Tổng tỉ lệ các ô đang bật không được vượt quá 100%',
  })
  @Allow()
  probabilityPct!: unknown;

  @ApiPropertyOptional({
    example: 10,
    description: 'Số Gift Coin (> 0 nếu rewardType=COIN, = 0 với loại khác)',
  })
  @Allow()
  coinAmount?: unknown;

  @ApiPropertyOptional({
    example: 0,
    description:
      'Số lượt quay cộng thêm (> 0 nếu rewardType=EXTRA_SPIN, = 0 với loại khác)',
  })
  @Allow()
  extraSpins?: unknown;

  @ApiPropertyOptional({ nullable: true, example: null })
  @Allow()
  voucherId?: unknown;

  @ApiPropertyOptional({ nullable: true, example: null })
  @Allow()
  voucherCampaignCode?: unknown;

  @ApiPropertyOptional({
    example: 0,
    description: 'Thứ tự hiển thị (mặc định theo vị trí trong mảng)',
  })
  @Allow()
  sortOrder?: unknown;

  @ApiPropertyOptional({ example: true, default: true })
  @Allow()
  isActive?: unknown;
}

export class CreateAdminLuckySpinWheelDto {
  @ApiProperty({
    example: 'Vòng quay Giáng Sinh 2026',
    description: 'Tên vòng quay (bắt buộc, tối đa 150 ký tự)',
  })
  @Allow()
  name!: unknown;

  @ApiPropertyOptional({
    deprecated: true,
    example: 1,
    description:
      'Đã ngừng cấu hình tại vòng quay (số lượt quay miễn phí/ngày lấy trực tiếp từ Gói đăng ký)',
  })
  @Allow()
  dailyFreeSpins?: unknown;

  @ApiPropertyOptional({ example: true })
  @Allow()
  freeSpinEnabled?: unknown;

  @ApiPropertyOptional({
    deprecated: true,
    example: false,
    description:
      'Không hỗ trợ quay bằng xu (gửi true sẽ bị từ chối 403 PAID_SPIN_POLICY_NOT_ENABLED)',
  })
  @Allow()
  paidSpinEnabled?: unknown;

  @ApiPropertyOptional({ deprecated: true, example: 20 })
  @Allow()
  paidSpinCostCoin?: unknown;

  @ApiPropertyOptional({ deprecated: true, example: 0 })
  @Allow()
  dailyPaidSpinLimit?: unknown;

  @ApiPropertyOptional({ example: false })
  @Allow()
  exposeWeightsPublicly?: unknown;

  @ApiPropertyOptional({ example: '2026-12-01T00:00:00.000Z' })
  @Allow()
  effectiveAt?: unknown;

  @ApiProperty({
    type: () => [CreateAdminLuckySpinWheelSlotDto],
    description: `Toàn bộ ô thưởng của vòng quay (1..${MAX_LUCKY_SPIN_WHEEL_SLOTS} ô). Tổng probabilityPct của các ô đang bật phải <= ${MAX_LUCKY_SPIN_TOTAL_PROBABILITY_PCT}%`,
  })
  @Allow()
  slots!: unknown;

  @ApiPropertyOptional({ example: 'Chuẩn bị vòng quay mùa Giáng Sinh' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeReason?: string;
}

export class DeleteAdminLuckySpinWheelResponseDto {
  @ApiProperty({ example: true })
  deleted!: boolean;

  @ApiProperty({ example: 3 })
  configVersion!: number;

  @ApiProperty({ example: 4 })
  deletedSlotsCount!: number;
}
