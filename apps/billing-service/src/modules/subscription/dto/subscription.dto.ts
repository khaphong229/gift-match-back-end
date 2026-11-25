import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Min } from 'class-validator';
import {
  SUBSCRIPTION_TIERS,
  SubscriptionTier,
} from '../subscription-entitlement.policy';

export class SubscriptionPlanFeaturesDto {
  @ApiProperty({
    example: 50,
    description: 'Số lượng hồ sơ người nhận quà tối đa được phép tạo tại SVC-1',
  })
  maxRecipients: number;

  @ApiProperty({
    example: 3,
    description: 'Số lượt quay Vòng quay may mắn miễn phí mỗi ngày',
  })
  dailyFreeSpins: number;

  @ApiProperty({
    example: 200,
    description: 'Số Gift Coin tặng kèm khi kích hoạt gói',
  })
  bonusCoins: number;

  [key: string]: unknown;
}

export class SubscriptionPlanResponseDto {
  @ApiProperty({ example: 2 })
  id: number;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  code: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
  tier: SubscriptionTier;

  @ApiProperty({ example: 'Gói GiftMatch Plus (Tháng)' })
  name: string;

  @ApiProperty({
    example: 'Mở khóa 50 hồ sơ người nhận & tặng 200 Coin',
    nullable: true,
  })
  description: string | null;

  @ApiProperty({
    example: 49000,
    description: 'Giá gói tính bằng VND (số nguyên)',
  })
  price: number;

  @ApiProperty({ example: 'VND' })
  currency: 'VND';

  @ApiProperty({
    example: 30,
    description: 'Chu kỳ gói tính theo số ngày (30 ngày hoặc 365 ngày)',
  })
  billingCycleDays: number;

  @ApiProperty({ type: SubscriptionPlanFeaturesDto })
  features: SubscriptionPlanFeaturesDto;
}

/** Query cho `GET /api/v1/subscriptions/me` (nếu truyền `userId` phải trùng JWT `sub`). */
export class SubscriptionMeQueryDto {
  @ApiPropertyOptional({
    example: 1,
    description:
      'Tương thích ngược: nếu truyền vào thì PHẢI trùng userId trong JWT của chủ tài khoản (chống IDOR).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;
}

export class SubscriptionPeriodDto {
  @ApiProperty({ example: '2026-11-08T06:00:00.000Z', nullable: true })
  startedAt: string | null;

  @ApiProperty({ example: '2026-12-08T06:00:00.000Z', nullable: true })
  expiresAt: string | null;

  @ApiProperty({ example: 30 })
  billingCycleDays: number;
}

export class MaskedPaymentMethodDto {
  @ApiProperty({ example: 'TINGEE' })
  provider: string;

  @ApiProperty({ example: 'BANK_TRANSFER_VIETQR' })
  type: string;

  @ApiProperty({ example: 'MB', nullable: true })
  bankCode: string | null;

  @ApiProperty({ example: '******4321', nullable: true })
  maskedAccount: string | null;

  @ApiProperty({ example: 'NGUYEN VAN A', nullable: true })
  accountHolder: string | null;
}

export class MaskedMandateDto {
  @ApiProperty({ example: '********7654' })
  mandateIdMasked: string;

  @ApiProperty({ example: 'TINGEE' })
  provider: string;

  @ApiProperty({ example: 'ACTIVE' })
  status: string;

  @ApiProperty({ example: '2026-11-08T06:00:00.000Z', nullable: true })
  authorizedAt: string | null;
}

export class SubscriptionEntitlementViewDto {
  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
  tier: SubscriptionTier;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode: string;

  @ApiProperty({ example: 'Gói GiftMatch Plus (Tháng)' })
  planName: string;

  @ApiProperty({ example: 50 })
  maxRecipients: number;

  @ApiProperty({ example: 3 })
  dailyFreeSpins: number;

  @ApiProperty({ example: 200 })
  bonusCoins: number;

  @ApiProperty({ type: SubscriptionPlanFeaturesDto })
  features: SubscriptionPlanFeaturesDto;

  @ApiProperty({ example: true })
  isActive: boolean;

  @ApiProperty({ example: true })
  isPaid: boolean;

  @ApiProperty({
    enum: ['DEFAULT_FREE', 'SUBSCRIPTION_DB', 'PAYMENT_SNAPSHOT'],
    example: 'SUBSCRIPTION_DB',
  })
  source: 'DEFAULT_FREE' | 'SUBSCRIPTION_DB' | 'PAYMENT_SNAPSHOT';
}

export class PendingPaymentSummaryDto {
  @ApiProperty({ example: 'GM7123456' })
  orderCode: string;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
  tier: SubscriptionTier;

  @ApiProperty({ example: 49000 })
  amount: number;

  @ApiProperty({ example: 'TINGEE' })
  provider: string;

  @ApiProperty({ enum: ['PENDING'], example: 'PENDING' })
  status: 'PENDING';

  @ApiProperty({ example: '2026-11-08T06:00:00.000Z' })
  createdAt: string;

  @ApiProperty({ example: '2026-11-08T06:15:00.000Z', nullable: true })
  expiresAt: string | null;
}

export type SubscriptionMeStatus =
  | 'FREE'
  | 'ACTIVE'
  | 'PENDING_PAYMENT'
  | 'PAID_PENDING_SYNC'
  | 'CANCELLED'
  | 'EXPIRED';

export type TierSyncStatus = 'SYNCED' | 'PENDING_SYNC' | 'NOT_APPLICABLE';

export class SubscriptionMeResponseDto {
  @ApiProperty({ example: 7 })
  userId: number;

  @ApiProperty({ example: 1, nullable: true })
  subscriptionId: number | null;

  @ApiProperty({
    example: 'PLUS_MONTHLY',
    description:
      'Mã gói đang hiệu lực thực tế (nếu mới chỉ tạo lệnh thanh toán PENDING thì vẫn là FREE)',
  })
  planCode: string;

  @ApiProperty({ example: 'Gói GiftMatch Plus (Tháng)' })
  planName: string;

  @ApiProperty({
    enum: SUBSCRIPTION_TIERS,
    example: 'PLUS',
    description:
      'Cấp dịch vụ đang hiệu lực thực tế (FREE / PLUS / PRO). Giao dịch PENDING chưa thanh toán không nâng cấp tier.',
  })
  tier: SubscriptionTier;

  @ApiProperty({
    enum: [
      'FREE',
      'ACTIVE',
      'PENDING_PAYMENT',
      'PAID_PENDING_SYNC',
      'CANCELLED',
      'EXPIRED',
    ],
    example: 'ACTIVE',
  })
  status: SubscriptionMeStatus;

  @ApiProperty({
    example: false,
    description:
      'true nếu người dùng đang ở gói FREE mặc định (không tự tạo dòng paid subscription trong DB)',
  })
  isDefaultFree: boolean;

  @ApiProperty({ example: true })
  hasActiveEntitlement: boolean;

  @ApiProperty({
    example: true,
    description:
      'true khi đang có quyền lợi gói trả phí còn hạn (ACTIVE hoặc PAID_PENDING_SYNC)',
  })
  isPaidEntitlement: boolean;

  @ApiProperty({
    enum: ['SYNCED', 'PENDING_SYNC', 'NOT_APPLICABLE'],
    example: 'SYNCED',
    description:
      'Trạng thái đồng bộ hạn mức sang SVC-1 (PENDING_SYNC khi đã thanh toán và kích hoạt tại Billing nhưng SVC-1 tạm thời chưa phản hồi)',
  })
  syncStatus: TierSyncStatus;

  @ApiProperty({ type: SubscriptionPeriodDto })
  period: SubscriptionPeriodDto;

  @ApiProperty({ example: '2026-11-08T06:00:00.000Z', nullable: true })
  startedAt: string | null;

  @ApiProperty({ example: '2026-12-08T06:00:00.000Z', nullable: true })
  expiresAt: string | null;

  @ApiProperty({ example: '2026-12-08T06:00:00.000Z', nullable: true })
  nextBillingAt: string | null;

  @ApiProperty({ example: null, nullable: true })
  cancelledAt: string | null;

  @ApiProperty({ example: true })
  autoRenew: boolean;

  @ApiProperty({ example: 'TINGEE', nullable: true })
  preferredProvider: string | null;

  @ApiProperty({ type: MaskedPaymentMethodDto, nullable: true })
  paymentMethod: MaskedPaymentMethodDto | null;

  @ApiProperty({ type: MaskedMandateDto, nullable: true })
  mandate: MaskedMandateDto | null;

  @ApiProperty({ type: SubscriptionEntitlementViewDto })
  entitlement: SubscriptionEntitlementViewDto;

  @ApiProperty({
    type: PendingPaymentSummaryDto,
    nullable: true,
    description:
      'Thông tin giao dịch đang chờ thanh toán (PENDING), tách biệt rõ với active entitlement hiện tại',
  })
  pendingPayment: PendingPaymentSummaryDto | null;
}
