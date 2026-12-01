import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  Allow,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const LUCKY_SPIN_MODES = ['FREE', 'PAID'] as const;
export type LuckySpinMode = (typeof LUCKY_SPIN_MODES)[number];

export const LUCKY_SPIN_REWARD_TYPES = [
  'COIN',
  'EMPTY',
  'NONE',
  'EXTRA_SPIN',
  'VOUCHER',
] as const;
export type LuckySpinRewardType = (typeof LUCKY_SPIN_REWARD_TYPES)[number];

export class LuckySpinPublicSlotDto {
  @ApiProperty({ example: 1, description: 'ID ô thưởng trên vòng quay' })
  slotId: number;

  @ApiProperty({
    example: '+10 Gift Coin',
    description: 'Tên hiển thị của ô thưởng trên vòng quay',
  })
  name: string;

  @ApiProperty({
    enum: LUCKY_SPIN_REWARD_TYPES,
    example: 'COIN',
    description: 'Loại phần thưởng của ô quay',
  })
  rewardType: LuckySpinRewardType;

  @ApiProperty({
    example: 10,
    description: 'Số Gift Coin nhận được nếu trúng ô COIN (0 nếu ô khác)',
  })
  coinAmount: number;

  @ApiProperty({
    example: 0,
    description:
      'Số lượt quay miễn phí cộng thêm trong ngày nếu trúng ô EXTRA_SPIN',
  })
  extraSpins: number;

  @ApiPropertyOptional({
    nullable: true,
    example: null,
    description: 'Mã chiến dịch voucher (nếu ô thưởng là VOUCHER)',
  })
  voucherCampaignCode?: string | null;

  @ApiPropertyOptional({
    example: 45,
    description:
      'Trọng số xác suất của ô quay (chỉ trả về khi chính sách công khai trọng số được bật)',
  })
  probabilityWeight?: number;

  @ApiPropertyOptional({
    example: 45,
    description:
      'Tỉ lệ rơi chuẩn hóa (%) của ô quay trên tổng trọng số các ô đang bật (chỉ trả về khi công khai trọng số)',
  })
  normalizedProbabilityPct?: number;
}

export class LuckySpinConfigResponseDto {
  @ApiProperty({
    example: 1,
    description: 'Phiên bản cấu hình vòng quay đang phát hành (PUBLISHED)',
  })
  configVersion: number;

  @ApiProperty({
    example: 'Vòng quay may mắn GiftMatch v1',
    description: 'Tên cấu hình vòng quay đang phát hành',
  })
  name: string;

  @ApiProperty({
    example: 'PUBLISHED',
    description: 'Trạng thái cấu hình vòng quay',
  })
  status: string;

  @ApiProperty({
    example: true,
    description: 'Cho phép quay miễn phí theo hạn mức gói Subscription',
  })
  freeSpinEnabled: boolean;

  @ApiProperty({
    example: false,
    description:
      'Cho phép quay trả phí bằng Gift Coin (mặc định fail-closed khi chưa bật chính sách)',
  })
  paidSpinEnabled: boolean;

  @ApiProperty({
    example: 20,
    description: 'Chi phí Gift Coin cho mỗi lượt quay trả phí (PAID)',
  })
  paidSpinCostCoin: number;

  @ApiProperty({
    example: 10,
    description:
      'Giới hạn số lượt quay trả phí tối đa mỗi ngày (0 = không giới hạn)',
  })
  dailyPaidSpinLimit: number;

  @ApiProperty({
    example: false,
    description: 'Có công khai trọng số xác suất của từng ô quay hay không',
  })
  weightsExposed: boolean;

  @ApiProperty({
    type: () => [LuckySpinPublicSlotDto],
    description: 'Danh sách các ô phần thưởng đang kích hoạt trên vòng quay',
  })
  slots: LuckySpinPublicSlotDto[];
}

export class ExecuteLuckySpinDto {
  @ApiProperty({
    example: 1,
    description:
      'ID người dùng thực hiện quay thưởng (bắt buộc khớp JWT sub của chính chủ)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId: number;

  @ApiPropertyOptional({
    enum: LUCKY_SPIN_MODES,
    default: 'FREE',
    example: 'FREE',
    description:
      'Chế độ quay thưởng: FREE (dùng lượt miễn phí theo gói) hoặc PAID (trừ Gift Coin khi chính sách bật)',
  })
  @IsOptional()
  @IsIn(LUCKY_SPIN_MODES)
  mode?: LuckySpinMode;

  @ApiPropertyOptional({
    example: 'spin-2026-11-10-u1-001',
    description:
      'Khóa chống trùng lặp (có thể truyền qua body hoặc header Idempotency-Key)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  idempotencyKey?: string;

  // Các trường dưới đây được giữ lại qua ValidationPipe để server chủ động từ chối (400 CLIENT_OUTCOME_OVERRIDE_FORBIDDEN)
  // nếu client cố tình gửi kết quả quay hoặc chọn trước ô trúng thưởng.
  @Allow()
  rewardId?: unknown;

  @Allow()
  slotId?: unknown;

  @Allow()
  coinsWon?: unknown;

  @Allow()
  rewardType?: unknown;

  @Allow()
  coinAmount?: unknown;

  @Allow()
  outcome?: unknown;

  @Allow()
  forceWin?: unknown;
}

export class LuckySpinVoucherRewardDto {
  @ApiProperty({ example: '77777777-7777-4777-8777-777777777771' })
  userVoucherId: string;

  @ApiProperty({ example: '88888888-8888-4888-8888-888888888881' })
  redemptionId: string;

  @ApiProperty({ example: '99999999-9999-4999-8999-999999999991' })
  voucherId: string;

  @ApiProperty({ example: 'VOUCHER_20' })
  codePrefix: string;

  @ApiProperty({ example: 'Voucher Giảm 20% Quà Tặng' })
  title: string;

  @ApiProperty({ example: '********1B2C' })
  maskedCode: string;

  @ApiProperty({ example: '2026-12-31T23:59:59.000Z' })
  validUntil: string;
}

export class ExecuteLuckySpinResponseDto {
  @ApiProperty({ example: 101, description: 'ID bản ghi lịch sử lượt quay' })
  spinLogId: number;

  @ApiProperty({ example: 1, description: 'ID người dùng' })
  userId: number;

  @ApiProperty({
    enum: LUCKY_SPIN_MODES,
    example: 'FREE',
    description: 'Chế độ lượt quay đã thực hiện (FREE hoặc PAID)',
  })
  mode: LuckySpinMode;

  @ApiProperty({
    example: 1,
    description: 'Phiên bản cấu hình vòng quay áp dụng cho lượt quay này',
  })
  configVersion: number;

  @ApiProperty({
    example: '2026-11-10',
    description: 'Ngày quay thưởng theo múi giờ chuẩn Asia/Ho_Chi_Minh',
  })
  spinDate: string;

  @ApiProperty({
    example: 1,
    description: 'ID ô thưởng trúng trên vòng quay (do server quyết định)',
  })
  rewardId: number;

  @ApiProperty({
    example: '+10 Gift Coin',
    description: 'Tên phần thưởng trúng trên vòng quay',
  })
  rewardName: string;

  @ApiProperty({
    enum: LUCKY_SPIN_REWARD_TYPES,
    example: 'COIN',
    description: 'Loại phần thưởng trúng trên vòng quay',
  })
  rewardType: LuckySpinRewardType;

  @ApiProperty({
    example: 0,
    description: 'Số Gift Coin đã trừ cho lượt quay (0 nếu quay FREE)',
  })
  paidCostCoin: number;

  @ApiProperty({
    example: 10,
    description: 'Số Gift Coin nhận thêm từ phần thưởng',
  })
  coinsWon: number;

  @ApiProperty({
    example: 10,
    description:
      'Biến động Gift Coin ròng của lượt quay (coinsWon - paidCostCoin)',
  })
  netCoinDelta: number;

  @ApiProperty({
    example: 0,
    description: 'Số lượt quay miễn phí được cộng thêm nếu trúng EXTRA_SPIN',
  })
  extraSpinsWon: number;

  @ApiProperty({
    example: 130,
    description: 'Tổng số dư Gift Coin sau lượt quay',
  })
  coinBalance: number;

  @ApiProperty({
    example: 0,
    description: 'Số Gift Coin đang tạm giữ',
  })
  lockedCoin: number;

  @ApiProperty({
    example: 130,
    description: 'Số Gift Coin khả dụng sau lượt quay',
  })
  availableCoin: number;

  @ApiProperty({
    example: 3,
    description:
      'Tổng hạn mức lượt quay miễn phí trong ngày hôm nay (gồm gói đăng ký + EXTRA_SPIN thắng trong ngày)',
  })
  dailyFreeSpinsTotal: number;

  @ApiProperty({
    example: 1,
    description: 'Số lượt quay miễn phí đã sử dụng trong ngày hôm nay',
  })
  usedFreeSpinsToday: number;

  @ApiProperty({
    example: 2,
    description: 'Số lượt quay miễn phí còn lại trong ngày hôm nay',
  })
  remainingFreeSpinsToday: number;

  @ApiPropertyOptional({
    nullable: true,
    example: null,
    description: 'ID bút toán trừ phí quay PAID trên sổ cái (nếu có)',
  })
  debitLedgerId: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: '98871',
    description: 'ID bút toán cộng thưởng COIN trên sổ cái (nếu coinsWon > 0)',
  })
  rewardLedgerId: string | null;

  @ApiPropertyOptional({
    type: () => LuckySpinVoucherRewardDto,
    nullable: true,
    description:
      'Thông tin voucher đã cấp phát nguyên tử nếu trúng ô thưởng VOUCHER',
  })
  voucherReward?: LuckySpinVoucherRewardDto | null;

  @ApiPropertyOptional({
    example: false,
    description:
      'Đánh dấu kết quả được trả về từ bộ nhớ chống trùng lặp (Idempotent Replay)',
  })
  idempotentReplay?: boolean;
}

export class GetLuckySpinHistoryQueryDto {
  @ApiProperty({
    example: 1,
    description: 'ID người dùng cần tra cứu lịch sử quay thưởng (chính chủ)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId: number;

  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Trang hiện tại (bắt đầu từ 1)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({
    example: 20,
    default: 20,
    description: 'Số bản ghi mỗi trang (tối đa 100)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({
    enum: LUCKY_SPIN_MODES,
    example: 'FREE',
    description: 'Lọc theo chế độ quay (FREE hoặc PAID)',
  })
  @IsOptional()
  @IsIn(LUCKY_SPIN_MODES)
  mode?: LuckySpinMode;

  @ApiPropertyOptional({
    enum: LUCKY_SPIN_REWARD_TYPES,
    example: 'COIN',
    description: 'Lọc theo loại phần thưởng',
  })
  @IsOptional()
  @IsIn(LUCKY_SPIN_REWARD_TYPES)
  rewardType?: LuckySpinRewardType;

  @ApiPropertyOptional({
    example: '2026-11-01',
    description: 'Lọc từ ngày (YYYY-MM-DD theo múi giờ Việt Nam)',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'fromDate phải đúng định dạng YYYY-MM-DD',
  })
  fromDate?: string;

  @ApiPropertyOptional({
    example: '2026-11-10',
    description: 'Lọc đến ngày (YYYY-MM-DD theo múi giờ Việt Nam)',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'toDate phải đúng định dạng YYYY-MM-DD',
  })
  toDate?: string;
}

export class LuckySpinHistoryItemDto {
  @ApiProperty({ example: 101, description: 'ID lượt quay' })
  spinLogId: number;

  @ApiProperty({ example: '2026-11-10', description: 'Ngày quay (VN)' })
  spinDate: string;

  @ApiProperty({
    enum: LUCKY_SPIN_MODES,
    example: 'FREE',
    description: 'Chế độ quay (FREE hoặc PAID)',
  })
  mode: LuckySpinMode;

  @ApiProperty({
    example: 1,
    description: 'Phiên bản cấu hình vòng quay tại thời điểm quay',
  })
  configVersion: number;

  @ApiPropertyOptional({
    nullable: true,
    example: 1,
    description: 'ID ô phần thưởng trúng',
  })
  rewardId: number | null;

  @ApiProperty({
    example: '+10 Gift Coin',
    description: 'Tên phần thưởng tại thời điểm quay',
  })
  rewardName: string;

  @ApiProperty({
    enum: LUCKY_SPIN_REWARD_TYPES,
    example: 'COIN',
    description: 'Loại phần thưởng trúng',
  })
  rewardType: LuckySpinRewardType;

  @ApiProperty({
    example: 0,
    description: 'Số Gift Coin đã trả cho lượt quay PAID',
  })
  paidCostCoin: number;

  @ApiProperty({
    example: 10,
    description: 'Số Gift Coin nhận được từ lượt quay',
  })
  coinsWon: number;

  @ApiProperty({
    example: 0,
    description: 'Số lượt quay miễn phí nhận thêm từ ô EXTRA_SPIN',
  })
  extraSpinsWon: number;

  @ApiPropertyOptional({
    nullable: true,
    example: null,
    description: 'ID bút toán trừ phí quay PAID trên sổ cái',
  })
  debitLedgerId: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: '98871',
    description: 'ID bút toán cộng thưởng COIN trên sổ cái',
  })
  rewardLedgerId: string | null;

  @ApiProperty({
    example: '2026-11-10T03:00:00.000Z',
    description: 'Thời điểm thực hiện lượt quay (ISO 8601)',
  })
  createdAt: string;
}

export class LuckySpinHistoryQuotaSummaryDto {
  @ApiProperty({ example: '2026-11-10', description: 'Ngày hiện tại (VN)' })
  todayDate: string;

  @ApiProperty({
    example: 1,
    description:
      'Hạn mức lượt quay miễn phí cơ bản theo gói Subscription hiện hành',
  })
  baseDailyFreeSpins: number;

  @ApiProperty({
    example: 0,
    description:
      'Số lượt quay miễn phí thắng thêm trong ngày hôm nay (EXTRA_SPIN)',
  })
  extraFreeSpinsWonToday: number;

  @ApiProperty({
    example: 1,
    description: 'Tổng hạn mức lượt quay miễn phí trong ngày hôm nay',
  })
  totalDailyFreeSpins: number;

  @ApiProperty({
    example: 1,
    description: 'Số lượt quay miễn phí đã dùng trong ngày hôm nay',
  })
  usedFreeSpinsToday: number;

  @ApiProperty({
    example: 0,
    description: 'Số lượt quay miễn phí còn lại trong ngày hôm nay',
  })
  remainingFreeSpinsToday: number;

  @ApiProperty({
    example: 0,
    description: 'Số lượt quay trả phí (PAID) đã thực hiện trong ngày hôm nay',
  })
  usedPaidSpinsToday: number;
}

export class LuckySpinHistoryResponseDto {
  @ApiProperty({ example: 1, description: 'ID người dùng' })
  userId: number;

  @ApiProperty({
    type: () => LuckySpinHistoryQuotaSummaryDto,
    description:
      'Tổng hợp hạn mức lượt quay trong ngày hôm nay (Asia/Ho_Chi_Minh)',
  })
  todayQuota: LuckySpinHistoryQuotaSummaryDto;

  @ApiProperty({
    type: () => [LuckySpinHistoryItemDto],
    description: 'Danh sách lịch sử lượt quay theo trang',
  })
  items: LuckySpinHistoryItemDto[];

  @ApiProperty({ example: 1, description: 'Trang hiện tại' })
  page: number;

  @ApiProperty({ example: 20, description: 'Kích thước trang' })
  limit: number;

  @ApiProperty({ example: 1, description: 'Tổng số lượt quay thỏa bộ lọc' })
  total: number;

  @ApiProperty({ example: 1, description: 'Tổng số trang' })
  totalPages: number;
}
