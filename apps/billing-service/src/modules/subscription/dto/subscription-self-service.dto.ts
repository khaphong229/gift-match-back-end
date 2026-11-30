import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  SUBSCRIPTION_TIERS,
  SubscriptionTier,
} from '../subscription-entitlement.policy';
import {
  SubscriptionPlanFeaturesDto,
  TierSyncStatus,
} from './subscription.dto';

export class StartSubscriptionTrialDto {
  @ApiPropertyOptional({
    example: 'PRO_MONTHLY',
    description:
      'Mã gói dùng thử (nếu không truyền sẽ lấy theo cấu hình chính sách BILLING_TRIAL_PLAN_CODE)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  planCode?: string;

  @ApiPropertyOptional({
    example: 'trial-user-101-20261110',
    description: 'Khoá chống gọi trùng kích hoạt gói dùng thử',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}

export class SubscriptionTrialResponseDto {
  @ApiProperty({ example: 101 })
  userId!: number;

  @ApiProperty({ example: 12 })
  subscriptionId!: number;

  @ApiProperty({ example: 'PRO_MONTHLY' })
  planCode!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PRO' })
  tier!: SubscriptionTier;

  @ApiProperty({
    enum: ['ACTIVE', 'PAID_PENDING_SYNC'],
    example: 'ACTIVE',
  })
  status!: 'ACTIVE' | 'PAID_PENDING_SYNC';

  @ApiProperty({ example: true })
  isTrial!: boolean;

  @ApiProperty({ example: 7 })
  trialDays!: number;

  @ApiProperty({ example: '2026-11-10T08:00:00.000Z' })
  startedAt!: string;

  @ApiProperty({ example: '2026-11-17T08:00:00.000Z' })
  expiresAt!: string;

  @ApiProperty({ example: false })
  autoRenew!: boolean;

  @ApiProperty({ example: null, nullable: true })
  nextBillingAt!: string | null;

  @ApiProperty({ enum: ['NONE'], example: 'NONE' })
  paymentMethod!: 'NONE';

  @ApiProperty({ type: SubscriptionPlanFeaturesDto })
  entitlement!: SubscriptionPlanFeaturesDto;

  @ApiProperty({
    enum: ['SYNCED', 'PENDING_SYNC', 'NOT_APPLICABLE'],
    example: 'SYNCED',
  })
  tierSyncStatus!: TierSyncStatus;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;
}

export class ChangeSubscriptionPlanDto {
  @ApiProperty({
    example: 'PRO_YEARLY',
    description: 'Mã gói đích muốn chuyển sang (phải tồn tại và đang active)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  targetPlanCode!: string;

  @ApiPropertyOptional({
    enum: ['QUOTE', 'APPLY'],
    example: 'APPLY',
    description:
      'QUOTE để xem trước báo giá/snapshot thay đổi gói; APPLY để lên lịch hoặc áp dụng đổi gói.',
  })
  @IsOptional()
  @IsIn(['QUOTE', 'APPLY'])
  mode?: 'QUOTE' | 'APPLY';

  @ApiPropertyOptional({
    enum: ['IMMEDIATE', 'NEXT_BILLING_CYCLE'],
    example: 'NEXT_BILLING_CYCLE',
    description:
      'Thời điểm hiệu lực: NEXT_BILLING_CYCLE (cuối kỳ hiện tại) hoặc IMMEDIATE.',
  })
  @IsOptional()
  @IsIn(['IMMEDIATE', 'NEXT_BILLING_CYCLE'])
  effectiveMode?: 'IMMEDIATE' | 'NEXT_BILLING_CYCLE';

  @ApiPropertyOptional({
    example: 'change-plan-101-pro-20261110',
    description: 'Khoá idempotency chống gửi trùng yêu cầu đổi gói',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}

export class SubscriptionPlanChangeQuoteDto {
  @ApiProperty({ example: 'PRO_MONTHLY' })
  currentPlanCode!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PRO' })
  currentTier!: SubscriptionTier;

  @ApiProperty({ example: 'PRO_YEARLY' })
  targetPlanCode!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PRO' })
  targetTier!: SubscriptionTier;

  @ApiProperty({ enum: ['UPGRADE', 'DOWNGRADE'], example: 'UPGRADE' })
  changeDirection!: 'UPGRADE' | 'DOWNGRADE';

  @ApiProperty({ example: 49000 })
  currentPrice!: number;

  @ApiProperty({ example: 499000 })
  targetPrice!: number;

  @ApiProperty({ example: 450000 })
  priceDelta!: number;

  @ApiProperty({ example: 'VND' })
  currency!: 'VND';

  @ApiProperty({ example: 22 })
  remainingDays!: number;

  @ApiProperty({
    enum: ['IMMEDIATE', 'NEXT_BILLING_CYCLE'],
    example: 'NEXT_BILLING_CYCLE',
  })
  effectiveMode!: 'IMMEDIATE' | 'NEXT_BILLING_CYCLE';

  @ApiProperty({ example: '2026-12-08T06:00:00.000Z' })
  effectiveAt!: string;

  @ApiProperty({ example: false })
  requiresProrationCharge!: boolean;

  @ApiProperty({ example: false })
  prorationPolicyConfigured!: boolean;

  @ApiProperty({ type: SubscriptionPlanFeaturesDto })
  currentEntitlement!: SubscriptionPlanFeaturesDto;

  @ApiProperty({ type: SubscriptionPlanFeaturesDto })
  targetEntitlement!: SubscriptionPlanFeaturesDto;
}

export class ChangeSubscriptionPlanResponseDto {
  @ApiProperty({ example: 101 })
  userId!: number;

  @ApiProperty({ example: 12 })
  subscriptionId!: number;

  @ApiProperty({
    enum: ['QUOTE_ONLY', 'SCHEDULED_AT_PERIOD_END'],
    example: 'SCHEDULED_AT_PERIOD_END',
  })
  status!: 'QUOTE_ONLY' | 'SCHEDULED_AT_PERIOD_END';

  @ApiProperty({ type: SubscriptionPlanChangeQuoteDto })
  quote!: SubscriptionPlanChangeQuoteDto;

  @ApiProperty({ example: '2026-12-08T06:00:00.000Z', nullable: true })
  currentExpiresAt!: string | null;

  @ApiProperty({ example: '2026-12-08T06:00:00.000Z', nullable: true })
  entitlementPreservedUntil!: string | null;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;
}

export class CancelSubscriptionDto {
  @ApiPropertyOptional({
    example: true,
    description:
      'Mặc định true: kết thúc gói cuối kỳ nhưng giữ nguyên quyền lợi đã thanh toán đến hết expires_at.',
  })
  @IsOptional()
  @IsBoolean()
  cancelAtPeriodEnd?: boolean;

  @ApiPropertyOptional({
    example: 'Tạm ngưng sử dụng sau kỳ này',
    description: 'Lý do huỷ gói (tuỳ chọn, phục vụ đối soát)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  reason?: string;
}

export class CancelSubscriptionResponseDto {
  @ApiProperty({ example: 101 })
  userId!: number;

  @ApiProperty({ example: 12 })
  subscriptionId!: number;

  @ApiProperty({ example: 'PRO_MONTHLY' })
  planCode!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PRO' })
  tier!: SubscriptionTier;

  @ApiProperty({
    enum: ['ACTIVE', 'PAID_PENDING_SYNC'],
    example: 'ACTIVE',
    description:
      'Vẫn giữ ACTIVE cho tới hết expires_at để bảo toàn quyền lợi kỳ đã thanh toán.',
  })
  status!: string;

  @ApiProperty({ example: true })
  cancelAtPeriodEnd!: boolean;

  @ApiProperty({ example: '2026-11-10T08:00:00.000Z' })
  cancelledAt!: string;

  @ApiProperty({ example: '2026-12-08T06:00:00.000Z', nullable: true })
  expiresAt!: string | null;

  @ApiProperty({ example: '2026-12-08T06:00:00.000Z', nullable: true })
  entitlementPreservedUntil!: string | null;

  @ApiProperty({ example: true })
  hasActiveEntitlement!: boolean;

  @ApiProperty({ example: false })
  autoRenew!: boolean;

  @ApiProperty({ example: null, nullable: true })
  nextBillingAt!: string | null;

  @ApiProperty({ type: SubscriptionPlanFeaturesDto })
  entitlement!: SubscriptionPlanFeaturesDto;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;
}
