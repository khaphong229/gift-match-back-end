import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { DbNumericValue } from '../../../common/utils/numeric.transformer';
import {
  COIN_REASON_CODE_PATTERN,
  MAX_COIN_CHANGE,
} from '../coin-ledger.service';

export const WALLET_LEDGER_DEFAULT_PAGE = 1;
export const WALLET_LEDGER_DEFAULT_PAGE_SIZE = 20;
export const WALLET_LEDGER_MAX_PAGE_SIZE = 100;

export const LEDGER_TYPES = ['CREDIT', 'DEBIT', 'ALL'] as const;
export type LedgerTypeFilter = (typeof LEDGER_TYPES)[number];

export const LEDGER_SORT_MAP = Object.freeze({
  'createdAt:desc': 'created_at DESC, id DESC',
  'createdAt:asc': 'created_at ASC, id ASC',
  'amount:desc': 'amount DESC, id DESC',
  'amount:asc': 'amount ASC, id ASC',
  'id:desc': 'id DESC',
  'id:asc': 'id ASC',
  DESC: 'created_at DESC, id DESC',
  ASC: 'created_at ASC, id ASC',
  '-createdAt': 'created_at DESC, id DESC',
  createdAt: 'created_at ASC, id ASC',
  '-amount': 'amount DESC, id DESC',
  amount: 'amount ASC, id ASC',
} as const);

export type LedgerSortOption = keyof typeof LEDGER_SORT_MAP;
export const LEDGER_SORT_OPTIONS = Object.keys(
  LEDGER_SORT_MAP,
) as LedgerSortOption[];

export const LEDGER_MONTH_PATTERN = /^(19\d\d|20\d\d|2100)-(0[1-9]|1[0-2])$/;

/** Query phân trang & lọc lịch sử sổ cái (`GET /api/v1/wallet/ledger`). */
export class WalletLedgerQueryDto {
  @ApiPropertyOptional({
    example: 1,
    description:
      'Tương thích ngược: nếu truyền vào thì PHẢI trùng userId trong JWT của chủ ví (chống IDOR).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: 1,
    default: WALLET_LEDGER_DEFAULT_PAGE,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number = WALLET_LEDGER_DEFAULT_PAGE;

  @ApiPropertyOptional({
    example: 20,
    default: WALLET_LEDGER_DEFAULT_PAGE_SIZE,
    minimum: 1,
    maximum: WALLET_LEDGER_MAX_PAGE_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(WALLET_LEDGER_MAX_PAGE_SIZE)
  pageSize?: number = WALLET_LEDGER_DEFAULT_PAGE_SIZE;

  @ApiPropertyOptional({
    enum: LEDGER_TYPES,
    example: 'CREDIT',
    description:
      'Lọc chiều biến động: CREDIT (cộng Coin), DEBIT (trừ Coin), ALL',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @IsIn(LEDGER_TYPES)
  type?: LedgerTypeFilter;

  @ApiPropertyOptional({
    example: 'DAILY_CHECKIN',
    description:
      'Lọc theo nguồn biến động (reason_code / ref_type, ví dụ: DAILY_CHECKIN, MATCHING_DEDUCT, RECIPIENT_COMPLETE)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(COIN_REASON_CODE_PATTERN)
  source?: string;

  @ApiPropertyOptional({
    example: '2026-11',
    description: 'Lọc theo tháng dương lịch giờ Việt Nam (YYYY-MM)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Matches(LEDGER_MONTH_PATTERN)
  month?: string;

  @ApiPropertyOptional({
    enum: LEDGER_SORT_OPTIONS,
    default: 'createdAt:desc',
    example: 'createdAt:desc',
    description:
      'Sắp xếp theo whitelist (createdAt:desc, createdAt:asc, amount:desc, amount:asc, id:desc, id:asc)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsIn(LEDGER_SORT_OPTIONS)
  sort?: LedgerSortOption = 'createdAt:desc';
}

/** Bản ghi ledger nhúng trong `GET /api/v1/wallet` (giữ tương thích ngược, bảo toàn độ chính xác BIGSERIAL). */
export class LegacyLedgerViewDto {
  @ApiProperty({
    oneOf: [
      { type: 'number', example: 1 },
      { type: 'string', example: '9007199254740993' },
    ],
  })
  id: DbNumericValue;

  @ApiProperty({ example: 1 })
  userId: number;

  @ApiProperty({ example: 10 })
  amount: number;

  @ApiProperty({ example: 130 })
  balanceAfter: number;

  @ApiProperty({ example: 'DAILY_CHECKIN' })
  reasonCode: string;

  @ApiProperty({ example: '2026-11-08', nullable: true })
  refId: string | null;

  @ApiProperty({ example: 'checkin-1-2026-11-08' })
  idempotencyKey: string;

  @ApiProperty({ example: '2026-11-08T05:00:00.000Z' })
  createdAt: string;
}

/** Response chuẩn cho `GET /api/v1/wallet` (hỗ trợ cả trước & sau migration M002). */
export class WalletResponseDto {
  @ApiProperty({ example: 1 })
  userId: number;

  @ApiProperty({
    example: 120,
    description: 'Tổng số dư Coin (giữ tương thích ngược, bằng totalCoin)',
  })
  coinBalance: number;

  @ApiProperty({
    example: 120,
    description: 'Số Coin khả dụng (totalCoin - lockedCoin)',
  })
  availableCoin: number;

  @ApiProperty({
    example: 0,
    description:
      'Số Coin đang tạm khoá chờ xử lý (0 nếu chưa có giao dịch khoá hoặc chưa chạy M002)',
  })
  lockedCoin: number;

  @ApiProperty({
    example: 120,
    description: 'Tổng số dư Coin trong ví (availableCoin + lockedCoin)',
  })
  totalCoin: number;

  @ApiProperty({ example: 2 })
  currentStreak: number;

  @ApiProperty({ example: '2026-11-08', nullable: true })
  lastCheckinDate: string | null;

  @ApiProperty({
    example: false,
    description: 'Đã điểm danh trong ngày hôm nay (Asia/Ho_Chi_Minh) hay chưa',
  })
  todayCheckedIn: boolean;

  @ApiProperty({
    example: 1,
    description:
      'Số lượt quay Vòng quay may mắn miễn phí còn lại trong ngày hôm nay',
  })
  todaySpinsLeft: number;

  @ApiProperty({ type: [LegacyLedgerViewDto] })
  ledgers: LegacyLedgerViewDto[];

  @ApiProperty({ example: 0 })
  deadLetterQueueCount: number;
}

/** Bản ghi lịch sử sổ cái trả về từ `GET /api/v1/wallet/ledger` (đã ẩn thông tin nội bộ). */
export class WalletLedgerItemDto {
  @ApiProperty({
    oneOf: [
      { type: 'number', example: 1 },
      { type: 'string', example: '9007199254740993' },
    ],
    description:
      'ID bản ghi BIGSERIAL (number nếu <= 2^53-1, string nếu vượt ngưỡng để bảo toàn độ chính xác)',
  })
  id: DbNumericValue;

  @ApiProperty({ example: 1 })
  userId: number;

  @ApiProperty({ enum: ['CREDIT', 'DEBIT'], example: 'CREDIT' })
  type: 'CREDIT' | 'DEBIT';

  @ApiProperty({ example: 10 })
  amount: number;

  @ApiProperty({ example: 130 })
  balanceAfter: number;

  @ApiProperty({ example: 'DAILY_CHECKIN' })
  source: string;

  @ApiProperty({ example: 'DAILY_CHECKIN' })
  reasonCode: string;

  @ApiProperty({ example: 'DAILY_CHECKIN', nullable: true })
  refType: string | null;

  @ApiProperty({ example: '2026-11-08', nullable: true })
  refId: string | null;

  @ApiProperty({
    example: 'Điểm danh ngày 2026-11-08 (chuỗi 3)',
    nullable: true,
  })
  description: string | null;

  @ApiProperty({ example: '2026-11-08T05:00:00.000Z' })
  createdAt: string;
}

export class WalletLedgerPageMetaDto {
  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  pageSize: number;

  @ApiProperty({ example: 1 })
  total: number;

  @ApiProperty({ example: 1 })
  totalPages: number;

  @ApiProperty({ example: false })
  hasNextPage: boolean;
}

export class WalletLedgerPageResponseDto {
  @ApiProperty({ example: 1 })
  userId: number;

  @ApiProperty({ type: [WalletLedgerItemDto] })
  items: WalletLedgerItemDto[];

  @ApiProperty({
    type: [WalletLedgerItemDto],
    description: 'Tương thích envelope phân trang { data, hasNextPage }',
  })
  data: WalletLedgerItemDto[];

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  pageSize: number;

  @ApiProperty({ example: 1 })
  total: number;

  @ApiProperty({ example: 1 })
  totalPages: number;

  @ApiProperty({ example: false })
  hasNextPage: boolean;

  @ApiProperty({ type: WalletLedgerPageMetaDto })
  meta: WalletLedgerPageMetaDto;
}

/** Body SVC-3 (matching-service) gửi khi trừ Coin cho Coin Boost — giữ nguyên hợp đồng cũ. */
export class WalletDeductDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  userId: number;

  @ApiProperty({ example: 10, description: 'Số Coin cần trừ (số nguyên > 0)' })
  @IsInt()
  @Min(1)
  @Max(MAX_COIN_CHANGE)
  amount: number;

  @ApiProperty({
    example: 'MATCHING_DEDUCT',
    description: 'A-Z, 0-9, _ (tối đa 40 ký tự)',
  })
  @IsString()
  @Matches(COIN_REASON_CODE_PATTERN)
  reasonCode: string;

  @ApiProperty({ example: 'ms-12345' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  refId: string;

  @ApiProperty({ example: 'idem-key-001' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  idempotencyKey: string;
}

/** Body SVC-3 gửi khi hoàn Coin (Saga compensation): `{ userId, amount, refId, idempotencyKey }`. */
export class WalletRefundDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  userId: number;

  @ApiProperty({ example: 10, description: 'Số Coin hoàn lại (> 0)' })
  @IsInt()
  @Min(1)
  @Max(MAX_COIN_CHANGE)
  amount: number;

  @ApiProperty({ example: 'ms-12345' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  refId: string;

  @ApiProperty({ example: 'refund-saga-match-ms-12345' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  idempotencyKey: string;
}

export class WalletDeductResponseDto {
  @ApiProperty({ example: 1 })
  ledgerId: number;

  @ApiProperty({ example: 110 })
  balanceAfter: number;

  @ApiProperty({ example: false })
  idempotentReplay: boolean;
}

export class WalletRefundResponseDto {
  @ApiProperty({ example: 2 })
  ledgerId: number;

  @ApiProperty({ example: 120 })
  balanceAfter: number;

  @ApiPropertyOptional({
    example: true,
    description: 'Có mặt (true) ở lần hoàn Coin đầu tiên của Saga compensation',
  })
  compensated?: true;

  @ApiPropertyOptional({
    example: true,
    description:
      'Có mặt (true) khi request hoàn Coin được replay theo idempotencyKey',
  })
  idempotentReplay?: true;
}

/** Body điểm danh: `userId` chỉ để tương thích ngược, nếu gửi phải trùng JWT. Tuyệt đối không nhận số Coin từ FE. */
export class WalletCheckinDto {
  @ApiPropertyOptional({
    example: 1,
    description: 'Tương thích ngược: nếu gửi thì PHẢI trùng userId trong JWT.',
  })
  @IsOptional()
  @IsInt()
  userId?: number;
}

/** Query xem trạng thái điểm danh & lịch theo tháng (`GET /api/v1/wallet/checkin/status`). */
export class CheckinStatusQueryDto {
  @ApiPropertyOptional({
    example: 1,
    description:
      'Tương thích ngược: nếu truyền vào thì PHẢI trùng userId trong JWT của chủ ví (chống IDOR).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: '2026-11',
    description:
      'Tháng lịch cần xem theo múi giờ Asia/Ho_Chi_Minh (YYYY-MM; bỏ trống = tháng hiện tại)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Matches(LEDGER_MONTH_PATTERN)
  month?: string;
}

export class CheckinRewardScheduleItemDto {
  @ApiProperty({ example: 8 })
  streakDay: number;

  @ApiProperty({ example: 10 })
  coins: number;

  @ApiProperty({ example: true })
  checkedIn: boolean;

  @ApiProperty({ example: true })
  isCurrent: boolean;

  @ApiProperty({ example: false })
  isNext: boolean;
}

export class CheckinRewardPolicyDto {
  @ApiProperty({ example: 'tiered-10d-v2' })
  version: string;

  @ApiProperty({
    example: 10,
    description: 'Mức xu nhận mỗi ngày trong 10 ngày đầu',
  })
  baseCoins: number;

  @ApiProperty({
    example: 10,
    description: 'Số ngày liên tiếp mỗi bậc thưởng (10 ngày)',
  })
  tierDays: number;

  @ApiProperty({
    example: 10,
    description:
      'Số xu cộng thêm cho mỗi lần nhận sau mỗi chu kỳ 10 ngày liên tiếp',
  })
  tierStepCoins: number;

  @ApiProperty({ example: 10 })
  milestoneStreakDays: number;

  @ApiProperty({ example: 20 })
  milestoneCoins: number;

  @ApiProperty({
    example: 8,
    description:
      'Ngày bắt đầu của khung lịch hiển thị hiện tại (ví dụ: qua ngày 7 sẽ hiển thị từ ngày 8)',
  })
  windowStartDay: number;

  @ApiProperty({
    example: 14,
    description: 'Ngày kết thúc của khung lịch hiển thị hiện tại',
  })
  windowEndDay: number;

  @ApiProperty({ type: [CheckinRewardScheduleItemDto] })
  schedule: CheckinRewardScheduleItemDto[];
}

export class CheckinCalendarDayDto {
  @ApiProperty({ example: '2026-11-08' })
  date: string;

  @ApiProperty({ example: true })
  checkedIn: boolean;

  @ApiProperty({ example: 3, nullable: true })
  streakDay: number | null;

  @ApiProperty({ example: 10, nullable: true })
  coinsEarned: number | null;
}

export class CheckinStatusResponseDto {
  @ApiProperty({ example: 1 })
  userId: number;

  @ApiProperty({ example: '2026-11-08' })
  today: string;

  @ApiProperty({ example: 'Asia/Ho_Chi_Minh' })
  timezone: string;

  @ApiProperty({ example: false })
  todayCheckedIn: boolean;

  @ApiProperty({ example: '2026-11-07', nullable: true })
  lastCheckinDate: string | null;

  @ApiProperty({
    example: 2,
    description: 'Chuỗi Streak đang lưu trên bảng user_wallet',
  })
  storedStreak: number;

  @ApiProperty({
    example: 2,
    description:
      'Chuỗi Streak hiệu lực tính đến hôm nay (về 0 nếu đã bỏ lỡ ngày hôm qua)',
  })
  currentStreak: number;

  @ApiProperty({
    example: 3,
    description: 'Mốc ngày Streak của lần điểm danh kế tiếp',
  })
  nextStreakDay: number;

  @ApiProperty({
    example: false,
    description:
      'true nếu người dùng đã bỏ lỡ >= 1 ngày làm đứt chuỗi trước đó',
  })
  streakBroken: boolean;

  @ApiProperty({
    example: 10,
    description:
      'Số Coin nhận được của ngày hôm nay (đã nhận nếu todayCheckedIn=true, hoặc sẽ nhận nếu điểm danh hôm nay)',
  })
  todayRewardCoins: number;

  @ApiProperty({ type: CheckinRewardPolicyDto })
  rewardPolicy: CheckinRewardPolicyDto;

  @ApiProperty({ example: '2026-11' })
  month: string;

  @ApiProperty({ type: [String], example: ['2026-11-06', '2026-11-07'] })
  checkedInDates: string[];

  @ApiProperty({ type: [CheckinCalendarDayDto] })
  calendar: CheckinCalendarDayDto[];
}

export class CheckinResponseDto {
  @ApiProperty({ example: 1 })
  userId: number;

  @ApiProperty({ example: 10 })
  coinsEarned: number;

  @ApiProperty({ example: 7 })
  currentStreak: number;

  @ApiProperty({ example: 8 })
  nextStreakDay: number;

  @ApiProperty({ example: 10 })
  nextRewardCoins: number;

  @ApiProperty({ example: false })
  wasReset: boolean;

  @ApiProperty({ example: 8 })
  windowStartDay: number;

  @ApiProperty({ example: 14 })
  windowEndDay: number;

  @ApiProperty({ type: [CheckinRewardScheduleItemDto] })
  schedule: CheckinRewardScheduleItemDto[];

  @ApiProperty({ example: 130 })
  coinBalance: number;

  @ApiProperty({ type: LegacyLedgerViewDto })
  ledger: LegacyLedgerViewDto;
}

/** Sự kiện SVC-1 (user-service) khi hồ sơ người nhận đạt độ hoàn thiện >= 80%. */
export class RecipientCompletedEventDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  userId: number;

  @ApiProperty({ example: 10 })
  @IsInt()
  @Min(1)
  recipientId: number;

  @ApiProperty({ example: 'recipient-complete-1-10' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  idempotencyKey: string;

  @ApiPropertyOptional({
    example: false,
    description: 'Cờ demo: đẩy message vào DLQ thay vì xử lý.',
  })
  @IsOptional()
  @IsBoolean()
  simulatePoisonMessage?: boolean;
}

export class RecipientCompletedResponseDto {
  @ApiProperty({
    enum: [
      'REWARDED_50_COINS',
      'IGNORED_DUPLICATE_IDEMPOTENT',
      'ROUTED_TO_DLQ',
    ],
    example: 'REWARDED_50_COINS',
  })
  status:
    | 'REWARDED_50_COINS'
    | 'IGNORED_DUPLICATE_IDEMPOTENT'
    | 'ROUTED_TO_DLQ';

  @ApiPropertyOptional({
    example: 1,
    description:
      'ID bản ghi ledger (có mặt khi status = REWARDED_50_COINS hoặc IGNORED_DUPLICATE_IDEMPOTENT)',
  })
  ledgerId?: number;

  @ApiPropertyOptional({
    example: 170,
    description:
      'Số dư Coin sau giao dịch (có mặt khi status = REWARDED_50_COINS hoặc IGNORED_DUPLICATE_IDEMPOTENT)',
  })
  balanceAfter?: number;

  @ApiPropertyOptional({
    example: 1,
    description:
      'Kích thước hàng đợi DLQ demo (chỉ có mặt khi status = ROUTED_TO_DLQ ở môi trường non-prod)',
  })
  dlqSize?: number;
}

export class CheckinTodayStatusBatchDto {
  @ApiProperty({
    example: [1, 2, 5],
    description:
      'Danh sách userId cần kiểm tra đã điểm danh hôm nay chưa (tối đa 1000 / lần, Asia/Ho_Chi_Minh)',
    type: [Number],
  })
  @IsArray()
  @ArrayMaxSize(1000)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  userIds: number[];
}

export class CheckinTodayStatusBatchResponseDto {
  @ApiProperty({
    example: '2026-11-29',
    description: 'Ngày điểm danh (giờ VN)',
  })
  date: string;

  @ApiProperty({
    example: [1, 5],
    type: [Number],
    description: 'Các userId trong danh sách đã điểm danh hôm nay',
  })
  checkedInUserIds: number[];
}
