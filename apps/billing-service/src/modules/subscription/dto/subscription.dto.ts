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

  @ApiProperty({ example: 'PRO_MONTHLY' })
  code: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PRO' })
  tier: SubscriptionTier;

  @ApiProperty({ example: 'Gói GiftMatch Pro (Tháng)' })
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
  @ApiProperty({ example: 'PAYOS' })
  provider: string;

  @ApiProperty({ example: 'BANK_TRANSFER_QR' })
  type: string;

  @ApiProperty({ example: 'MB', nullable: true })
  bankCode: string | null;

  @ApiProperty({ example: '******4321', nullable: true })
  maskedAccount: string | null;

  @ApiProperty({ example: 'NGUYEN VAN A', nullable: true })
  accountHolder: string | null;
}

/** Giữ kiểu DTO tương thích cho dữ liệu lịch sử cũ (luôn trả null cho luồng hiện tại). */
export class MaskedMandateDto {
  @ApiProperty({ example: '********7654' })
  mandateIdMasked: string;

  @ApiProperty({ example: 'TINGEE' })
  provider: string;

  @ApiProperty({ example: 'REVOKED' })
  status: string;

  @ApiProperty({ example: '2026-11-08T06:00:00.000Z', nullable: true })
  authorizedAt: string | null;
}

export class SubscriptionEntitlementViewDto {
  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PRO' })
  tier: SubscriptionTier;

  @ApiProperty({ example: 'PRO_MONTHLY' })
  planCode: string;

  @ApiProperty({ example: 'Gói GiftMatch Pro (Tháng)' })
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

  @ApiProperty({ example: 'PRO_MONTHLY' })
  planCode: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PRO' })
  tier: SubscriptionTier;

  @ApiProperty({ example: 49000 })
  amount: number;

  @ApiProperty({ example: 'PAYOS' })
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
    example: 'PRO_MONTHLY',
    description:
      'Mã gói đang hiệu lực thực tế (nếu mới chỉ tạo lệnh thanh toán PENDING thì vẫn là FREE)',
  })
  planCode: string;

  @ApiProperty({ example: 'Gói GiftMatch Pro (Tháng)' })
  planName: string;

  @ApiProperty({
    enum: SUBSCRIPTION_TIERS,
    example: 'PRO',
    description:
      'Cấp dịch vụ đang hiệu lực thực tế (FREE / PLUS / PRO). Khi hết hạn mà chưa gia hạn QR sẽ tự động chuyển về FREE.',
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

  @ApiProperty({ example: false })
  isDefaultFree: boolean;

  @ApiProperty({ example: true })
  hasActiveEntitlement: boolean;

  @ApiProperty({ example: true })
  isPaidEntitlement: boolean;

  @ApiProperty({
    enum: ['SYNCED', 'PENDING_SYNC', 'NOT_APPLICABLE'],
    example: 'SYNCED',
  })
  syncStatus: TierSyncStatus;

  @ApiProperty({ type: SubscriptionPeriodDto })
  period: SubscriptionPeriodDto;

  @ApiProperty({ example: '2026-11-08T06:00:00.000Z', nullable: true })
  startedAt: string | null;

  @ApiProperty({ example: '2026-12-08T06:00:00.000Z', nullable: true })
  expiresAt: string | null;

  @ApiProperty({ example: null, nullable: true })
  nextBillingAt: string | null;

  @ApiProperty({ example: null, nullable: true })
  cancelledAt: string | null;

  @ApiProperty({
    example: false,
    description:
      'Luôn là false: GiftMatch không còn trích nợ tự động; người dùng nhận email nhắc trước 3 ngày và chủ động thanh toán QR để gia hạn.',
  })
  autoRenew: boolean;

  @ApiProperty({
    example: 'MANUAL_QR_EMAIL_REMINDER',
    description:
      'Cơ chế gia hạn hiện hành (nhắc email trước 3 ngày, gia hạn thủ công qua QR payOS).',
  })
  renewalMode: 'MANUAL_QR_EMAIL_REMINDER';

  @ApiPropertyOptional({
    example: 3,
    description: 'Số ngày trước khi hết hạn hệ thống gửi email nhắc gia hạn.',
  })
  renewalReminderDaysBefore?: number;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    description:
      'Thời điểm hệ thống đã gửi email nhắc gia hạn cho chu kỳ hiện tại.',
  })
  renewalReminderSentAt?: string | null;

  @ApiPropertyOptional({
    example: 14,
    nullable: true,
    description: 'Số ngày còn lại cho đến khi gói hết hạn.',
  })
  daysUntilExpiry?: number | null;

  @ApiPropertyOptional({
    example: false,
    description:
      'Chỉ true khi gói trả phí trước đó đã hết hạn và người dùng có thể bấm gia hạn lại qua QR payOS.',
  })
  canRenew?: boolean;

  @ApiPropertyOptional({
    example: 'PRO_MONTHLY',
    nullable: true,
    description:
      'Mã gói trả phí gần nhất đã hết hạn để hiển thị nút gia hạn lại (null khi gói vẫn đang hoạt động hoặc chưa từng mua gói trả phí).',
  })
  lastExpiredPlanCode?: string | null;

  @ApiProperty({ example: 'PAYOS', nullable: true })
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
      'Thông tin giao dịch đang chờ thanh toán QR (PENDING), tách biệt rõ với active entitlement hiện tại',
  })
  pendingPayment: PendingPaymentSummaryDto | null;
}
