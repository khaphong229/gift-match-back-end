import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDefined,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export const CONVERSION_ROUNDING_MODES = ['FLOOR', 'HALF_UP', 'CEIL'] as const;
export type ConversionRoundingMode = (typeof CONVERSION_ROUNDING_MODES)[number];

export const CONVERSION_FEE_TYPES = ['FLAT', 'BPS', 'FLAT_PLUS_BPS'] as const;
export type ConversionFeeType = (typeof CONVERSION_FEE_TYPES)[number];

export const CONVERSION_QUOTE_STATUSES = [
  'ACTIVE',
  'USED',
  'EXPIRED',
  'CANCELLED',
] as const;
export type ConversionQuoteStatus = (typeof CONVERSION_QUOTE_STATUSES)[number];

export const NON_CASHOUT_PROMO_SOURCES = [
  'VIDEO_REWARD',
  'LUCKY_SPIN',
  'DAILY_CHECKIN',
  'PRODUCT_VIEW',
] as const;

export class GetConversionRateQueryDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Tương thích ngược: bỏ trống = lấy theo JWT của chủ ví; truyền userId khác chỉ ADMIN được phép.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;
}

export class ConversionRuleSnapshotDto {
  @ApiProperty({
    example: 1,
    description: 'Phiên bản quy tắc tỷ giá (rateVersion)',
  })
  version!: number;

  @ApiProperty({
    example: 1,
    description: 'Bí danh rateVersion để đồng bộ với quote',
  })
  rateVersion!: number;

  @ApiProperty({ example: 'ACTIVE', enum: ['ACTIVE', 'ARCHIVED', 'DISABLED'] })
  status!: string;

  @ApiProperty({
    example: true,
    description: 'Cờ bật/tắt tra cứu và tạo báo giá quy đổi Coin -> VNĐ',
  })
  enabled!: boolean;

  @ApiProperty({
    example: false,
    description:
      'Chính sách rút tiền mặt từ Coin (mặc định FALSE fail-closed cho tới khi Admin phê duyệt danh sách nguồn Coin được rút)',
  })
  withdrawablePolicyEnabled!: boolean;

  @ApiProperty({
    example: false,
    description:
      'Cờ cho phép rút Coin khuyến mãi/gamification (Điểm danh, Vòng quay, Xem video, Xem sản phẩm)',
  })
  allowPromoCashout!: boolean;

  @ApiProperty({
    type: [String],
    example: [],
    description:
      'Danh sách mã nguồn Coin được phép rút tiền khi withdrawablePolicyEnabled=true (mặc định rỗng; không tự cho rút VIDEO_REWARD/LUCKY_SPIN trừ khi allowPromoCashout=true)',
  })
  allowedWithdrawableSources!: string[];

  @ApiProperty({
    type: [String],
    example: ['VIDEO_REWARD', 'LUCKY_SPIN', 'DAILY_CHECKIN', 'PRODUCT_VIEW'],
    description:
      'Các nguồn thưởng khuyến mãi/gamification bị khóa rút tiền mặt theo mặc định',
  })
  nonCashoutPromoSources!: string[];

  @ApiProperty({
    example: 1,
    description:
      'Mẫu số tỷ giá (coinUnit > 0) trong công thức floor(coinAmount * vndUnit / coinUnit)',
  })
  coinUnit!: number;

  @ApiProperty({
    example: 1000,
    description:
      'Tử số tỷ giá (vndUnit > 0) trong công thức floor(coinAmount * vndUnit / coinUnit)',
  })
  vndUnit!: number;

  @ApiProperty({
    example: 'FLOOR',
    enum: CONVERSION_ROUNDING_MODES,
    description: 'Chế độ làm tròn số nguyên bắt buộc (FLOOR)',
  })
  roundingMode!: ConversionRoundingMode;

  @ApiProperty({
    example: 50,
    description: 'Số lượng Coin tối thiểu mỗi lần quy đổi',
  })
  minCoinAmount!: number;

  @ApiProperty({
    example: 10000,
    description: 'Số lượng Coin tối đa mỗi lần quy đổi',
  })
  maxCoinAmount!: number;

  @ApiProperty({
    example: 'FLAT',
    enum: CONVERSION_FEE_TYPES,
    description: 'Loại phí áp dụng (FLAT, BPS, hoặc FLAT_PLUS_BPS)',
  })
  feeType!: ConversionFeeType;

  @ApiProperty({
    example: 0,
    description: 'Phí cố định tính bằng VNĐ nguyên',
  })
  flatFeeVnd!: number;

  @ApiProperty({
    example: 0,
    description:
      'Phí theo điểm cơ bản (100 bps = 1%, làm tròn xuống số nguyên VNĐ)',
  })
  feeBps!: number;

  @ApiProperty({
    example: 10000,
    description:
      'Số tiền VNĐ thực nhận tối thiểu sau phí (netVnd >= minNetVnd)',
  })
  minNetVnd!: number;

  @ApiProperty({
    example: 300,
    description: 'Thời gian sống của báo giá (giây)',
  })
  quoteTtlSeconds!: number;

  @ApiProperty({
    example: '2026-04-20T00:00:00.000Z',
    description: 'Thời điểm bắt đầu có hiệu lực của phiên bản quy tắc tỷ giá',
  })
  effectiveAt!: string;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    description: 'Thời điểm hết hiệu lực của phiên bản quy tắc tỷ giá (nếu có)',
  })
  expiresAt!: string | null;
}

export class ConversionRateResponseDto {
  @ApiProperty({ example: 7, description: 'ID người dùng đang tra cứu' })
  userId!: number;

  @ApiProperty({
    example: 1,
    description: 'Phiên bản quy tắc tỷ giá hiện hành',
  })
  version!: number;

  @ApiProperty({
    example: 1,
    description: 'Bí danh rateVersion của quy tắc hiện hành',
  })
  rateVersion!: number;

  @ApiProperty({
    example: '2026-04-20T00:00:00.000Z',
    description: 'Thời điểm có hiệu lực của quy tắc hiện hành',
  })
  effectiveAt!: string;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    description: 'Thời điểm hết hạn của quy tắc hiện hành (nếu có)',
  })
  expiresAt!: string | null;

  @ApiProperty({ example: true })
  enabled!: boolean;

  @ApiProperty({ example: 1 })
  coinUnit!: number;

  @ApiProperty({ example: 1000 })
  vndUnit!: number;

  @ApiProperty({ example: 'FLOOR', enum: CONVERSION_ROUNDING_MODES })
  roundingMode!: ConversionRoundingMode;

  @ApiProperty({ example: 50 })
  minCoinAmount!: number;

  @ApiProperty({ example: 10000 })
  maxCoinAmount!: number;

  @ApiProperty({ example: 'FLAT', enum: CONVERSION_FEE_TYPES })
  feeType!: ConversionFeeType;

  @ApiProperty({ example: 0 })
  flatFeeVnd!: number;

  @ApiProperty({ example: 0 })
  feeBps!: number;

  @ApiProperty({ example: 10000 })
  minNetVnd!: number;

  @ApiProperty({ example: 300 })
  quoteTtlSeconds!: number;

  @ApiProperty({
    example: false,
    description:
      'Trạng thái mở chính sách rút Coin thành tiền (mặc định FALSE fail-closed khi chưa chốt policy)',
  })
  withdrawablePolicyEnabled!: boolean;

  @ApiProperty({
    example: false,
    description:
      'Cờ cho phép rút Coin khuyến mãi/gamification (Điểm danh, Vòng quay, Xem video, Xem sản phẩm)',
  })
  allowPromoCashout!: boolean;

  @ApiProperty({
    type: [String],
    example: [],
  })
  allowedWithdrawableSources!: string[];

  @ApiProperty({
    type: [String],
    example: ['VIDEO_REWARD', 'LUCKY_SPIN', 'DAILY_CHECKIN', 'PRODUCT_VIEW'],
  })
  nonCashoutPromoSources!: string[];

  @ApiProperty({
    example: 500,
    description: 'Số Coin khả dụng hiện tại trong ví',
  })
  availableCoin!: number;

  @ApiProperty({ example: 0, description: 'Số Coin đang tạm khóa trong ví' })
  lockedCoin!: number;

  @ApiProperty({ example: 500, description: 'Tổng số Coin trong ví' })
  totalCoin!: number;

  @ApiProperty({
    example: 0,
    description:
      'Số dư Coin đủ điều kiện rút tiền theo chính sách hiện hành (bằng 0 khi withdrawablePolicyEnabled=false hoặc Coin đến từ video/spin)',
  })
  withdrawableCoinBalance!: number;

  @ApiProperty({
    example: false,
    description:
      'Người dùng hiện có đủ điều kiện tạo lệnh rút tiền thật hay không',
  })
  withdrawalEligible!: boolean;

  @ApiPropertyOptional({
    example: 'WITHDRAWABLE_POLICY_NOT_ENABLED',
    nullable: true,
    description: 'Mã lý do khóa rút tiền thật khi fail-closed',
  })
  withdrawalBlockedReason!: string | null;

  @ApiProperty({
    type: () => ConversionRuleSnapshotDto,
    description: 'Chi tiết quy tắc tỷ giá hiện hành',
  })
  rule!: ConversionRuleSnapshotDto;
}

export class CreateConversionQuoteDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Tương thích ngược: nếu gửi phải trùng với userId trong JWT (chống IDOR)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiProperty({
    example: 100,
    description:
      'Số lượng Gift Coin muốn báo giá quy đổi sang VNĐ (bắt buộc là số nguyên dương)',
  })
  @IsDefined({ message: 'coinAmount là bắt buộc.' })
  coinAmount!: number | string;

  @ApiPropertyOptional({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description:
      'Tùy chọn: kiểm tra/đối chiếu lại một quoteId đã cấp (chỉ chủ sở hữu của quoteId mới được phép truy cập; từ chối nếu đã hết hạn)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  quoteId?: string;

  @ApiPropertyOptional({
    example: 'conv-quote-user7-001',
    description: 'Khóa chống trùng lặp tùy chọn (ngoài header Idempotency-Key)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}

export class ConversionQuoteResponseDto {
  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'UUID của báo giá quy đổi',
  })
  quoteId!: string;

  @ApiProperty({
    example: 7,
    description:
      'ID chủ sở hữu báo giá (quote không thể dùng lại cho user khác)',
  })
  ownerUserId!: number;

  @ApiProperty({
    example: 7,
    description: 'Bí danh userId chủ sở hữu báo giá',
  })
  userId!: number;

  @ApiProperty({
    example: 100,
    description: 'Số lượng Coin đưa vào báo giá',
  })
  coinAmount!: number;

  @ApiProperty({
    example: 100000,
    description:
      'Số tiền VNĐ gộp trước phí tính bằng số nguyên: floor(coinAmount * vndUnit / coinUnit)',
  })
  grossVnd!: number;

  @ApiProperty({
    example: 0,
    description: 'Phí quy đổi tính bằng VNĐ nguyên',
  })
  feeVnd!: number;

  @ApiProperty({
    example: 100000,
    description: 'Số tiền VNĐ thực nhận sau phí: grossVnd - feeVnd',
  })
  netVnd!: number;

  @ApiProperty({ example: 1 })
  coinUnit!: number;

  @ApiProperty({ example: 1000 })
  vndUnit!: number;

  @ApiProperty({ example: 'FLOOR', enum: CONVERSION_ROUNDING_MODES })
  roundingMode!: ConversionRoundingMode;

  @ApiProperty({
    example: 1,
    description: 'Phiên bản quy tắc tỷ giá đã dùng để chụp snapshot báo giá',
  })
  rateVersion!: number;

  @ApiProperty({
    example: 1,
    description: 'Bí danh version của quy tắc tỷ giá',
  })
  version!: number;

  @ApiProperty({
    example: '2026-04-20T00:00:00.000Z',
    description: 'Thời điểm có hiệu lực của quy tắc tỷ giá trong snapshot',
  })
  ruleEffectiveAt!: string;

  @ApiProperty({
    example: '2026-04-20T00:05:00.000Z',
    description: 'Thời điểm hết hạn của báo giá (expiresAt)',
  })
  expiresAt!: string;

  @ApiProperty({
    example: 'ACTIVE',
    enum: CONVERSION_QUOTE_STATUSES,
  })
  status!: ConversionQuoteStatus;

  @ApiProperty({
    example: false,
    description:
      'Báo giá tuyệt đối KHÔNG tự khóa Coin trong ví (coinLocked = false)',
  })
  coinLocked!: boolean;

  @ApiProperty({
    example: 0,
    description: 'Số lượng Coin bị khóa bởi thao tác báo giá (luôn bằng 0)',
  })
  lockedCoinDelta!: number;

  @ApiProperty({
    example: false,
    description:
      'Chính sách rút tiền mặt từ Coin hiện có đang bật hay không (fail-closed mặc định FALSE)',
  })
  withdrawablePolicyEnabled!: boolean;

  @ApiProperty({
    example: 0,
    description: 'Số dư Coin đủ điều kiện rút tiền mặt tại thời điểm báo giá',
  })
  withdrawableCoinBalance!: number;

  @ApiProperty({
    example: false,
    description:
      'Cho biết số lượng Coin này có đủ điều kiện thực hiện lệnh rút tiền mặt ngay hay không (fail-closed khi policy chưa mở)',
  })
  withdrawalEligible!: boolean;

  @ApiPropertyOptional({
    example: 'WITHDRAWABLE_POLICY_NOT_ENABLED',
    nullable: true,
    description:
      'Lý do chưa đủ điều kiện rút tiền mặt (nếu withdrawalEligible = false)',
  })
  withdrawalBlockedReason!: string | null;

  @ApiProperty({
    type: () => ConversionRuleSnapshotDto,
    description:
      'Snapshot bất biến của quy tắc tỷ giá tại thời điểm tạo báo giá (không bị ảnh hưởng nếu Admin đổi rule sau đó)',
  })
  ruleSnapshot!: ConversionRuleSnapshotDto;

  @ApiProperty({
    example: false,
    description: 'Cờ đánh dấu phản hồi được trả lại từ Idempotency-Key đã lưu',
  })
  idempotentReplay!: boolean;

  @ApiProperty({
    example: '2026-04-20T00:00:00.000Z',
  })
  createdAt!: string;
}
