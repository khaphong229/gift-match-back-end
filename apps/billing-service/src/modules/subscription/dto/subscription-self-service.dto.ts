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
  MaskedMandateDto,
  SubscriptionPlanFeaturesDto,
  TierSyncStatus,
} from './subscription.dto';

export class StartSubscriptionTrialDto {
  @ApiPropertyOptional({
    example: 'PLUS_MONTHLY',
    description:
      'Mã gói dùng thử (nếu không truyền sẽ lấy theo cấu hình chính sách BILLING_TRIAL_PLAN_CODE)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  planCode?: string;

  @ApiPropertyOptional({
    example: false,
    description:
      'Mặc định false (không tự động thu phí khi hết hạn trial). Nếu bật true bắt buộc phải có trialAutoRenewConsent=true và mandate DIRECT_DEBIT đang ACTIVE.',
  })
  @IsOptional()
  @IsBoolean()
  autoRenewAfterTrial?: boolean;

  @ApiPropertyOptional({
    example: false,
    description:
      'Xác nhận đồng ý tự động gia hạn trả phí sau khi kết thúc thời gian dùng thử.',
  })
  @IsOptional()
  @IsBoolean()
  trialAutoRenewConsent?: boolean;

  @ApiPropertyOptional({
    example: '00000000-0000-4000-8000-000000000001',
    description:
      'ID mandate Direct Debit (tuỳ chọn, chỉ dùng khi autoRenewAfterTrial=true)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  mandateId?: string;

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

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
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

  @ApiProperty({ example: false })
  trialAutoRenewConsent!: boolean;

  @ApiProperty({ example: null, nullable: true })
  nextBillingAt!: string | null;

  @ApiProperty({ enum: ['NONE', 'DIRECT_DEBIT'], example: 'NONE' })
  paymentMethod!: 'NONE' | 'DIRECT_DEBIT';

  @ApiProperty({ type: MaskedMandateDto, nullable: true })
  mandate!: MaskedMandateDto | null;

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
      'QUOTE để xem trước báo giá/snapshot thay đổi gói; APPLY để áp dụng hoặc lên lịch chuyển gói.',
  })
  @IsOptional()
  @IsIn(['QUOTE', 'APPLY'])
  mode?: 'QUOTE' | 'APPLY';

  @ApiPropertyOptional({
    enum: ['IMMEDIATE', 'NEXT_BILLING_CYCLE'],
    example: 'NEXT_BILLING_CYCLE',
    description:
      'Thời điểm hiệu lực: NEXT_BILLING_CYCLE (cuối kỳ hiện tại) hoặc IMMEDIATE (ngay lập tức, yêu cầu cấu hình chính sách proration nếu nâng cấp).',
  })
  @IsOptional()
  @IsIn(['IMMEDIATE', 'NEXT_BILLING_CYCLE'])
  effectiveMode?: 'IMMEDIATE' | 'NEXT_BILLING_CYCLE';

  @ApiPropertyOptional({
    example: true,
    description:
      'Đồng ý mức giá mới cho chu kỳ gia hạn tiếp theo (nếu gói đang bật auto-renew).',
  })
  @IsOptional()
  @IsBoolean()
  autoRenewConsent?: boolean;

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
  @ApiProperty({ example: 'PLUS_MONTHLY' })
  currentPlanCode!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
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
      'Mặc định true: huỷ gia hạn cuối kỳ nhưng giữ nguyên quyền lợi gói đã trả tiền đến hết expires_at.',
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

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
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

  @ApiProperty({
    example: false,
    description:
      'Huỷ gói chỉ tắt gia hạn kỳ tới, KHÔNG tự ý unlink mandate Direct Debit.',
  })
  mandateUnlinked!: boolean;

  @ApiProperty({ type: SubscriptionPlanFeaturesDto })
  entitlement!: SubscriptionPlanFeaturesDto;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;
}

export class UpdateSubscriptionAutoRenewDto {
  @ApiProperty({
    example: true,
    description: 'Bật (true) hoặc tắt (false) tự động gia hạn chu kỳ tiếp theo',
  })
  @IsBoolean()
  autoRenew!: boolean;

  @ApiPropertyOptional({
    example: true,
    description:
      'Bắt buộc true khi bật autoRenew=true để xác nhận đồng ý thu phí tự động.',
  })
  @IsOptional()
  @IsBoolean()
  autoRenewConsent?: boolean;

  @ApiPropertyOptional({
    example: '00000000-0000-4000-8000-000000000001',
    description: 'ID mandate Direct Debit (tuỳ chọn khi bật autoRenew=true)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  mandateId?: string;
}

export class UpdateSubscriptionAutoRenewResponseDto {
  @ApiProperty({ example: 101 })
  userId!: number;

  @ApiProperty({ example: 12 })
  subscriptionId!: number;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
  tier!: SubscriptionTier;

  @ApiProperty({ example: 'ACTIVE' })
  status!: string;

  @ApiProperty({ example: true })
  autoRenew!: boolean;

  @ApiProperty({ example: true })
  autoRenewConsent!: boolean;

  @ApiProperty({
    enum: ['BANK_TRANSFER', 'DIRECT_DEBIT'],
    example: 'DIRECT_DEBIT',
  })
  paymentMethod!: 'BANK_TRANSFER' | 'DIRECT_DEBIT';

  @ApiProperty({ example: '2026-12-08T06:00:00.000Z', nullable: true })
  nextBillingAt!: string | null;

  @ApiProperty({ example: '2026-12-08T06:00:00.000Z', nullable: true })
  expiresAt!: string | null;

  @ApiProperty({ type: MaskedMandateDto, nullable: true })
  mandate!: MaskedMandateDto | null;

  @ApiProperty({
    example: false,
    description:
      'Tắt auto-renew KHÔNG tự động unlink mandate Direct Debit của người dùng.',
  })
  mandateUnlinked!: boolean;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;
}

export class UpdateSubscriptionPaymentMethodDto {
  @ApiProperty({
    enum: ['BANK_TRANSFER', 'DIRECT_DEBIT'],
    example: 'DIRECT_DEBIT',
    description:
      'Phương thức thanh toán cho kỳ tiếp theo: chỉ chấp nhận BANK_TRANSFER hoặc DIRECT_DEBIT.',
  })
  @IsString()
  @IsNotEmpty()
  paymentMethod!: string;

  @ApiPropertyOptional({
    example: '00000000-0000-4000-8000-000000000001',
    description:
      'ID mandate Direct Debit (tuỳ chọn, sẽ tự chọn mandate ACTIVE của chủ tài khoản nếu không truyền)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  mandateId?: string;

  @ApiPropertyOptional({
    example: true,
    description:
      'Tuỳ chọn bật/tắt auto-renew khi chọn DIRECT_DEBIT (BANK_TRANSFER luôn buộc autoRenew=false)',
  })
  @IsOptional()
  @IsBoolean()
  autoRenew?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Xác nhận đồng ý thu phí tự động khi bật autoRenew=true',
  })
  @IsOptional()
  @IsBoolean()
  autoRenewConsent?: boolean;
}

export class UpdateSubscriptionPaymentMethodResponseDto {
  @ApiProperty({ example: 101 })
  userId!: number;

  @ApiProperty({ example: 12 })
  subscriptionId!: number;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
  tier!: SubscriptionTier;

  @ApiProperty({
    enum: ['BANK_TRANSFER', 'DIRECT_DEBIT'],
    example: 'DIRECT_DEBIT',
  })
  paymentMethod!: 'BANK_TRANSFER' | 'DIRECT_DEBIT';

  @ApiProperty({ example: 'TINGEE' })
  preferredProvider!: string;

  @ApiProperty({ example: true })
  autoRenew!: boolean;

  @ApiProperty({ example: '2026-12-08T06:00:00.000Z', nullable: true })
  nextBillingAt!: string | null;

  @ApiProperty({ example: '2026-12-08T06:00:00.000Z', nullable: true })
  expiresAt!: string | null;

  @ApiProperty({ type: MaskedMandateDto, nullable: true })
  mandate!: MaskedMandateDto | null;

  @ApiProperty({
    example: false,
    description:
      'Đổi phương thức thanh toán kỳ tới sang BANK_TRANSFER KHÔNG tự động unlink mandate Direct Debit.',
  })
  mandateUnlinked!: boolean;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;
}
