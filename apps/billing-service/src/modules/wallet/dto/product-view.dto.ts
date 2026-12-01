import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  Allow,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class StartProductViewSessionDto {
  @ApiPropertyOptional({
    example: 1,
    description:
      'ID người dùng bắt đầu xem sản phẩm (nếu gửi phải khớp JWT sub của chính chủ)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiProperty({
    example: 101,
    description:
      'ID sản phẩm trên Catalog Service (lưu scalar, không FK chéo DB)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId: number;

  // Các trường dưới đây được giữ lại qua ValidationPipe để server chủ động từ chối (400 CLIENT_PRODUCT_VIEW_OVERRIDE_FORBIDDEN)
  // nếu client cố tình điều khiển số Coin thưởng hoặc thời gian bắt đầu/đã xem.
  @Allow()
  rewardCoin?: unknown;

  @Allow()
  coinsEarned?: unknown;

  @Allow()
  elapsedSeconds?: unknown;

  @Allow()
  durationSeconds?: unknown;

  @Allow()
  startedAt?: unknown;

  @Allow()
  viewDate?: unknown;
}

export class StartProductViewSessionResponseDto {
  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'UUID phiên xem sản phẩm do server cấp',
  })
  sessionId: string;

  @ApiProperty({ example: 1, description: 'ID người dùng sở hữu phiên xem' })
  userId: number;

  @ApiProperty({ example: 101, description: 'ID sản phẩm đang xem' })
  productId: number;

  @ApiProperty({
    example: '2026-11-10',
    description: 'Ngày nghiệp vụ theo múi giờ chuẩn Asia/Ho_Chi_Minh',
  })
  viewDate: string;

  @ApiProperty({
    example: '2026-11-10T04:00:00.000Z',
    description: 'Thời điểm bắt đầu phiên xem trên server (ISO 8601)',
  })
  startedAt: string;

  @ApiProperty({
    example: '2026-11-10T04:30:00.000Z',
    description: 'Thời điểm hết hạn của phiên xem sản phẩm (ISO 8601)',
  })
  expiresAt: string;

  @ApiProperty({
    example: 30,
    description:
      'Thời lượng lướt tương tác tối thiểu (giây) của lượt hiện tại (lũy tiến: 30s, 40s, 50s, 60s, 70s)',
  })
  minDurationSeconds: number;

  @ApiProperty({
    example: 10,
    description:
      'Số Gift Coin thưởng của lượt hiện tại khi hoàn thành hợp lệ (lũy tiến: 10, 20, 30, 40, 50 xu)',
  })
  rewardCoin: number;

  @ApiProperty({
    example: 5,
    description:
      'Giới hạn số lượt lướt quà nhận xu tối đa mỗi ngày (mặc định 5 lượt/ngày)',
  })
  dailyRewardCap: number;

  @ApiProperty({
    example: 0,
    description: 'Số lượt lướt quà đã nhận thưởng trong ngày hôm nay',
  })
  rewardedTodayCount: number;

  @ApiProperty({
    example: 5,
    description: 'Số lượt lướt quà nhận xu còn lại trong ngày hôm nay',
  })
  remainingDailyRewards: number;

  @ApiProperty({
    example: false,
    description:
      'Sản phẩm này đã được nhận thưởng xem trong ngày hôm nay hay chưa',
  })
  alreadyRewardedForProductToday: boolean;

  @ApiProperty({
    example: true,
    description:
      'Cờ báo cấu hình min=30s/reward=5/day=3 đang ở chế độ tạm (dev/provisional), chưa phải policy sản phẩm chốt cuối cùng',
  })
  isProvisionalPolicy: boolean;
}

export class CompleteProductViewSessionDto {
  @ApiPropertyOptional({
    example: 1,
    description:
      'ID người dùng hoàn thành phiên xem (nếu gửi phải khớp JWT sub của chính chủ)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: 'pv-complete-550e8400-e29b-41d4-a716-446655440000',
    description: 'Khóa chống trùng lặp tùy chọn (mặc định neo theo sessionId)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  idempotencyKey?: string;

  // Giữ lại qua ValidationPipe để từ chối 400 CLIENT_PRODUCT_VIEW_OVERRIDE_FORBIDDEN nếu client gửi thời gian xem hoặc số Coin.
  @Allow()
  rewardCoin?: unknown;

  @Allow()
  coinsEarned?: unknown;

  @Allow()
  elapsedSeconds?: unknown;

  @Allow()
  durationSeconds?: unknown;

  @Allow()
  startedAt?: unknown;

  @Allow()
  completedAt?: unknown;

  @Allow()
  forceReward?: unknown;
}

export class CompleteProductViewSessionResponseDto {
  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'UUID phiên xem sản phẩm đã hoàn tất',
  })
  sessionId: string;

  @ApiProperty({ example: 1, description: 'ID người dùng nhận thưởng' })
  userId: number;

  @ApiProperty({ example: 101, description: 'ID sản phẩm đã xem' })
  productId: number;

  @ApiProperty({
    example: '2026-11-10',
    description: 'Ngày nghiệp vụ của phiên xem (Asia/Ho_Chi_Minh)',
  })
  viewDate: string;

  @ApiProperty({
    example: '2026-11-10T04:00:00.000Z',
    description: 'Thời điểm bắt đầu phiên xem trên server (ISO 8601)',
  })
  startedAt: string;

  @ApiProperty({
    example: '2026-11-10T04:00:35.000Z',
    description: 'Thời điểm hoàn thành phiên xem trên server (ISO 8601)',
  })
  completedAt: string;

  @ApiProperty({
    example: 35,
    description: 'Thời gian đã xem thực tế tính bằng giây trên server',
  })
  elapsedSeconds: number;

  @ApiProperty({
    example: 5,
    description: 'Số Gift Coin được cộng từ phiên xem sản phẩm',
  })
  rewardCoin: number;

  @ApiProperty({
    example: 1,
    description: 'ID bút toán cộng thưởng trên sổ cái (coin_ledger)',
  })
  ledgerId: number;

  @ApiProperty({
    example: 125,
    description: 'Số dư Gift Coin của ví sau khi cộng thưởng',
  })
  balanceAfter: number;

  @ApiProperty({
    example: 1,
    description: 'Tổng số lần đã nhận thưởng xem sản phẩm trong ngày',
  })
  rewardedTodayCount: number;

  @ApiProperty({
    example: 2,
    description: 'Số lượt nhận thưởng xem sản phẩm còn lại trong ngày',
  })
  remainingDailyRewards: number;

  @ApiProperty({
    example: false,
    description:
      'Đánh dấu kết quả trả về từ cơ chế chống thưởng trùng (Replay)',
  })
  idempotentReplay: boolean;
}
