import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  Allow,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const REFERRAL_ELIGIBLE_STAGES = [
  'REGISTERED',
  'FIRST_QUALIFIED_ACTION',
] as const;
export type ReferralEligibleStage = (typeof REFERRAL_ELIGIBLE_STAGES)[number];

export const REFERRAL_RECORD_STATUSES = [
  'PENDING_ELIGIBILITY',
  'REWARDED',
  'POLICY_BLOCKED',
  'REJECTED',
] as const;
export type ReferralRecordStatus = (typeof REFERRAL_RECORD_STATUSES)[number];

export class GetReferralMeQueryDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Tương thích ngược; nếu gửi bắt buộc khớp userId trong JWT (OwnershipGuard)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;
}

export class ReferralPolicySnapshotDto {
  @ApiProperty({ example: 1 })
  configVersion!: number;

  @ApiProperty({ example: false })
  enabled!: boolean;

  @ApiProperty({ example: true })
  policyBlocked!: boolean;

  @ApiProperty({
    example: 'FIRST_QUALIFIED_ACTION',
    enum: ['REGISTERED', 'FIRST_QUALIFIED_ACTION', 'BOTH'],
  })
  eligibleStage!: 'REGISTERED' | 'FIRST_QUALIFIED_ACTION' | 'BOTH';

  @ApiProperty({ example: 50 })
  referrerRewardCoin!: number;

  @ApiProperty({ example: 20 })
  refereeRewardCoin!: number;
}

export class ReferralMeResponseDto {
  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: 'GM000007K9X2' })
  referralCode!: string;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiPropertyOptional({ example: 'GM000001A2B3', nullable: true })
  appliedReferralCode!: string | null;

  @ApiPropertyOptional({ example: 1, nullable: true })
  appliedByReferrerUserId!: number | null;

  @ApiProperty({ example: 3 })
  totalInvitedCount!: number;

  @ApiProperty({ example: 1 })
  rewardedInvitedCount!: number;

  @ApiProperty({ example: 2 })
  pendingInvitedCount!: number;

  @ApiProperty({ example: 50 })
  totalCoinsEarnedFromReferrals!: number;

  @ApiProperty({ type: ReferralPolicySnapshotDto })
  policy!: ReferralPolicySnapshotDto;
}

export class ApplyReferralCodeDto {
  @ApiPropertyOptional({
    example: 8,
    description:
      'Tương thích ngược; nếu gửi bắt buộc khớp userId trong JWT (OwnershipGuard)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiProperty({
    example: 'GM000007K9X2',
    description: 'Mã giới thiệu của người mời (6..32 ký tự chữ hoa/số)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  referralCode!: string;

  @Allow()
  eligible?: unknown;

  @Allow()
  isEligible?: unknown;

  @Allow()
  eventId?: unknown;

  @Allow()
  rewardStage?: unknown;

  @Allow()
  stage?: unknown;

  @Allow()
  coinsEarned?: unknown;

  @Allow()
  referrerRewardCoin?: unknown;

  @Allow()
  refereeRewardCoin?: unknown;

  @Allow()
  grantNow?: unknown;

  @Allow()
  forceGrant?: unknown;

  @Allow()
  forceReward?: unknown;

  @Allow()
  verifiedByUserService?: unknown;

  @Allow()
  registeredAt?: unknown;
}

export class ApplyReferralCodeResponseDto {
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  recordId!: string;

  @ApiProperty({ example: 8 })
  referredUserId!: number;

  @ApiProperty({ example: 7 })
  referrerUserId!: number;

  @ApiProperty({ example: 'GM000007K9X2' })
  referralCode!: string;

  @ApiProperty({ example: 'APPLIED', enum: ['APPLIED', 'REGISTERED'] })
  rewardStage!: 'APPLIED' | 'REGISTERED';

  @ApiProperty({
    example: 'PENDING_ELIGIBILITY',
    enum: ['PENDING_ELIGIBILITY', 'REWARDED'],
  })
  status!: 'PENDING_ELIGIBILITY' | 'REWARDED';

  @ApiProperty({
    example: 0,
    description:
      'Số Coin được cộng ngay cho người được mời (0 nếu đang chờ sự kiện đủ điều kiện; >0 nếu SVC-1 đã xác minh tài khoản hoạt động với mốc REGISTERED)',
  })
  coinsGrantedNow!: number;

  @ApiProperty({
    example:
      'Đã ghi nhận mã giới thiệu; phần thưởng sẽ được xét duyệt khi nhận sự kiện đủ điều kiện xác thực từ User Service (SVC-1).',
  })
  message!: string;

  @ApiProperty({ example: '2026-11-10T09:00:00.000Z' })
  createdAt!: string;
}

export class GetReferralHistoryQueryDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Tương thích ngược; nếu gửi bắt buộc khớp userId trong JWT (OwnershipGuard)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({ example: 1, default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ example: 20, default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;

  @ApiPropertyOptional({
    enum: REFERRAL_RECORD_STATUSES,
    description: 'Lọc theo trạng thái bản ghi giới thiệu',
  })
  @IsOptional()
  @IsString()
  @IsIn(REFERRAL_RECORD_STATUSES)
  status?: ReferralRecordStatus;
}

export class ReferralHistoryItemDto {
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  recordId!: string;

  @ApiProperty({ example: 'REFERRER', enum: ['REFERRER', 'REFEREE'] })
  role!: 'REFERRER' | 'REFEREE';

  @ApiProperty({ example: 7 })
  referrerUserId!: number;

  @ApiProperty({ example: 8 })
  referredUserId!: number;

  @ApiProperty({ example: 'GM000007K9X2' })
  referralCode!: string;

  @ApiProperty({ example: 'FIRST_QUALIFIED_ACTION' })
  rewardStage!: string;

  @ApiProperty({ example: 'REWARDED', enum: REFERRAL_RECORD_STATUSES })
  status!: string;

  @ApiProperty({ example: 50 })
  coinsEarned!: number;

  @ApiProperty({ example: 50 })
  referrerCoinsRewarded!: number;

  @ApiProperty({ example: 20 })
  refereeCoinsRewarded!: number;

  @ApiProperty({ example: 1 })
  configVersion!: number;

  @ApiProperty({ type: Object })
  rewardSnapshot!: Record<string, unknown>;

  @ApiPropertyOptional({ example: '2026-11-10T09:05:00.000Z', nullable: true })
  qualifiedAt!: string | null;

  @ApiPropertyOptional({ example: '2026-11-10T09:05:00.000Z', nullable: true })
  rewardedAt!: string | null;

  @ApiProperty({ example: '2026-11-10T09:00:00.000Z' })
  createdAt!: string;
}

export class ReferralHistoryPaginationMetaDto {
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

export class ReferralHistoryResponseDto {
  @ApiProperty({ type: [ReferralHistoryItemDto] })
  items!: ReferralHistoryItemDto[];

  @ApiProperty({ type: ReferralHistoryPaginationMetaDto })
  meta!: ReferralHistoryPaginationMetaDto;
}

export class ReferralEligibleEventDto {
  @ApiProperty({
    example: 'evt-ref-20261110-u8-first-qualified',
    description: 'Mã sự kiện bất biến từ SVC-1 (dùng để chống xử lý trùng lặp)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  eventId!: string;

  @ApiProperty({
    example: 8,
    description: 'ID người dùng được giới thiệu (referee)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  referredUserId!: number;

  @ApiPropertyOptional({
    example: 7,
    description:
      'ID người giới thiệu (nếu SVC-1 gửi trực tiếp; hoặc tra cứu từ bản ghi APPLIED / referralCode)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  referrerUserId?: number;

  @ApiPropertyOptional({
    example: 'GM000007K9X2',
    description: 'Mã giới thiệu (tùy chọn nếu đã áp mã trước đó)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  referralCode?: string;

  @ApiProperty({
    example: 'FIRST_QUALIFIED_ACTION',
    enum: REFERRAL_ELIGIBLE_STAGES,
    description: 'Mốc sự kiện đủ điều kiện do SVC-1 xác nhận',
  })
  @IsString()
  @IsIn(REFERRAL_ELIGIBLE_STAGES)
  stage!: ReferralEligibleStage;

  @ApiPropertyOptional({
    example: '2026-11-10T09:05:00.000Z',
    description: 'Thời điểm phát sinh sự kiện tại SVC-1 (ISO-8601)',
  })
  @IsOptional()
  @IsString()
  occurredAt?: string;
}

export class ReferralEligibleEventResponseDto {
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  recordId!: string;

  @ApiProperty({ example: 'evt-ref-20261110-u8-first-qualified' })
  eventId!: string;

  @ApiProperty({ example: 7 })
  referrerUserId!: number;

  @ApiProperty({ example: 8 })
  referredUserId!: number;

  @ApiProperty({ example: 'GM000007K9X2' })
  referralCode!: string;

  @ApiProperty({
    example: 'FIRST_QUALIFIED_ACTION',
    enum: REFERRAL_ELIGIBLE_STAGES,
  })
  stage!: ReferralEligibleStage;

  @ApiProperty({
    example: 'REWARDED',
    enum: ['REWARDED', 'POLICY_BLOCKED', 'STAGE_NOT_ELIGIBLE_FOR_REWARD'],
  })
  status!: 'REWARDED' | 'POLICY_BLOCKED' | 'STAGE_NOT_ELIGIBLE_FOR_REWARD';

  @ApiProperty({ example: false })
  policyBlocked!: boolean;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;

  @ApiProperty({ example: 1 })
  configVersion!: number;

  @ApiProperty({ example: 50 })
  referrerCoinsGranted!: number;

  @ApiProperty({ example: 20 })
  refereeCoinsGranted!: number;

  @ApiPropertyOptional({ example: 101, nullable: true })
  referrerLedgerId!: number | string | null;

  @ApiPropertyOptional({ example: 102, nullable: true })
  refereeLedgerId!: number | string | null;

  @ApiPropertyOptional({ example: '2026-11-10T09:05:00.000Z', nullable: true })
  rewardedAt!: string | null;
}
