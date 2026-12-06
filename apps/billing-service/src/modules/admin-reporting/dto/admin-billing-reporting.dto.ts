import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { AdminEnrichedUserSummaryDto } from '../../../common/utils/user-profile-enrichment.util';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { DbNumericValue } from '../../../common/utils/numeric.transformer';

export const ADMIN_PAYMENTS_SORT_WHITELIST = [
  'createdAt:desc',
  'createdAt:asc',
  'paidAt:desc',
  'paidAt:asc',
  'amount:desc',
  'amount:asc',
] as const;
export type AdminPaymentsSortOption =
  (typeof ADMIN_PAYMENTS_SORT_WHITELIST)[number];

export const ADMIN_SUBSCRIPTIONS_SORT_WHITELIST = [
  'createdAt:desc',
  'createdAt:asc',
  'expiresAt:asc',
  'expiresAt:desc',
  'updatedAt:desc',
  'id:desc',
] as const;
export type AdminSubscriptionsSortOption =
  (typeof ADMIN_SUBSCRIPTIONS_SORT_WHITELIST)[number];

export const ADMIN_REFERRALS_SORT_WHITELIST = [
  'createdAt:desc',
  'createdAt:asc',
  'rewardedAt:desc',
  'rewardedAt:asc',
  'referrerCoinsRewarded:desc',
  'referrerCoinsRewarded:asc',
] as const;
export type AdminReferralsSortOption =
  (typeof ADMIN_REFERRALS_SORT_WHITELIST)[number];

export const ADMIN_WALLET_LEDGER_SORT_WHITELIST = [
  'createdAt:desc',
  'createdAt:asc',
  'id:desc',
  'id:asc',
  'amount:desc',
  'amount:asc',
] as const;
export type AdminWalletLedgerSortOption =
  (typeof ADMIN_WALLET_LEDGER_SORT_WHITELIST)[number];

export const ADMIN_WALLETS_SORT_WHITELIST = [
  'updatedAt:desc',
  'updatedAt:asc',
  'coinBalance:desc',
  'coinBalance:asc',
  'lockedCoin:desc',
  'userId:asc',
  'userId:desc',
] as const;
export type AdminWalletsSortOption =
  (typeof ADMIN_WALLETS_SORT_WHITELIST)[number];

export const ADMIN_AUDIT_LOGS_SORT_WHITELIST = [
  'createdAt:desc',
  'createdAt:asc',
  'id:desc',
  'id:asc',
] as const;
export type AdminAuditLogsSortOption =
  (typeof ADMIN_AUDIT_LOGS_SORT_WHITELIST)[number];

export const ADMIN_AUDIT_CATEGORIES = [
  'PLAN',
  'CONFIG',
  'WITHDRAWAL',
  'PAYOUT',
  'REFERRAL',
  'VOUCHER',
  'BANK',
  'LUCKY_SPIN',
  'VIDEO',
] as const;
export type AdminAuditCategory = (typeof ADMIN_AUDIT_CATEGORIES)[number];

function transformOptionalBoolean({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (value === true || value === 'true' || value === '1') {
    return true;
  }
  if (value === false || value === 'false' || value === '0') {
    return false;
  }
  return value;
}

export class AdminReportingPaginationMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 3 })
  totalPages!: number;

  @ApiProperty({ example: true })
  hasNext!: boolean;

  @ApiProperty({ example: false })
  hasPrev!: boolean;

  @ApiProperty({ example: 'createdAt:desc' })
  sort!: string;
}

// =============================================================================
// 1. DASHBOARD DTOs (`GET /api/v1/admin/billing/dashboard`)
// =============================================================================

export class AdminBillingDashboardQueryDto {
  @ApiPropertyOptional({
    example: '2026-11-01',
    description:
      'Mốc thời gian bắt đầu (YYYY-MM-DD theo Asia/Ho_Chi_Minh hoặc ISO-8601 UTC)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  from?: string;

  @ApiPropertyOptional({
    example: '2026-11-01',
    description: 'Bí danh của from (YYYY-MM-DD hoặc ISO-8601)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  fromDate?: string;

  @ApiPropertyOptional({
    example: '2026-11-30',
    description:
      'Mốc thời gian kết thúc (YYYY-MM-DD theo Asia/Ho_Chi_Minh hoặc ISO-8601 UTC)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  to?: string;

  @ApiPropertyOptional({
    example: '2026-11-30',
    description: 'Bí danh của to (YYYY-MM-DD hoặc ISO-8601)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  toDate?: string;

  @ApiPropertyOptional({
    example: false,
    description:
      'Tùy chọn gọi HTTP sang SVC-1 (user-service) kèm Circuit Breaker & fallback an toàn; tuyệt đối không JOIN chéo DB.',
  })
  @IsOptional()
  @Transform(transformOptionalBoolean)
  @IsBoolean()
  includeCrossServiceUserSummary?: boolean;
}

export class DashboardProviderRevenueBreakdownDto {
  @ApiProperty({ example: 'TINGEE' })
  provider!: string;

  @ApiProperty({ example: 10 })
  paidCount!: number;

  @ApiProperty({ example: 490000 })
  paidAmountVnd!: number;
}

export class DashboardPlanSubscriptionBreakdownDto {
  @ApiProperty({ example: 2 })
  planId!: number;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode!: string;

  @ApiProperty({ example: 'Gói GiftMatch Plus (Tháng)' })
  planName!: string;

  @ApiProperty({ example: 12 })
  totalCount!: number;

  @ApiProperty({ example: 9 })
  activeCount!: number;
}

export class DashboardCoinReasonBreakdownDto {
  @ApiProperty({ example: 'DAILY_CHECKIN' })
  reasonCode!: string;

  @ApiProperty({ example: 120 })
  creditCoins!: number;

  @ApiProperty({ example: 0 })
  debitCoins!: number;

  @ApiProperty({ example: 12 })
  transactionCount!: number;
}

export class AdminBillingDashboardResponseDto {
  @ApiProperty({ example: 'billing_db' })
  sourceOfTruth!: 'billing_db';

  @ApiProperty({ example: '2026-11-11T09:00:00.000Z' })
  generatedAt!: string;

  @ApiProperty()
  timeFilter!: {
    from: string | null;
    to: string | null;
    timeZone: string;
  };

  @ApiProperty()
  revenue!: {
    sourceOfTruth: 'billing_db.payment_transaction';
    currency: 'VND';
    verifiedPaidAmountVnd: number;
    verifiedPaidCount: number;
    pendingCount: number;
    pendingAmountVnd: number;
    failedCount: number;
    expiredCount: number;
    initialPaidAmountVnd: number;
    renewalPaidAmountVnd: number;
    byProvider: DashboardProviderRevenueBreakdownDto[];
  };

  @ApiProperty()
  subscriptions!: {
    sourceOfTruth: 'billing_db.user_subscription';
    totalSubscriptions: number;
    activeCount: number;
    pastDueCount: number;
    paidPendingSyncCount: number;
    trialingCount: number;
    cancelledCount: number;
    expiredCount: number;
    autoRenewEnabledCount: number;
    byPlan: DashboardPlanSubscriptionBreakdownDto[];
  };

  @ApiProperty()
  coins!: {
    sourceOfTruth: 'billing_db.coin_ledger';
    totalCoinsIssued: number;
    creditTransactionCount: number;
    totalCoinsSpent: number;
    debitTransactionCount: number;
    netCoinDelta: number;
    byReasonCode: DashboardCoinReasonBreakdownDto[];
    walletSnapshot: {
      sourceOfTruth: 'billing_db.user_wallet';
      walletCount: number;
      totalCoinBalance: number;
      totalLockedCoin: number;
      totalAvailableCoin: number;
    };
  };

  @ApiProperty()
  withdrawals!: {
    sourceOfTruth: 'billing_db.coin_withdrawal_request';
    totalRequests: number;
    pendingCount: number;
    pendingCoinAmount: number;
    pendingNetVnd: number;
    approvedCount: number;
    approvedCoinAmount: number;
    approvedNetVnd: number;
    processingPayoutCount: number;
    processingPayoutCoinAmount: number;
    processingPayoutNetVnd: number;
    paidCount: number;
    paidCoinAmount: number;
    paidNetVnd: number;
    rejectedCount: number;
    autoRejectedCount: number;
    rejectedTotalCoinAmount: number;
  };

  @ApiProperty()
  voucherRedemptions!: {
    sourceOfTruth: 'billing_db.voucher_redemption';
    totalRedemptions: number;
    issuedCount: number;
    usedCount: number;
    walletExchangeCount: number;
    luckySpinCount: number;
    totalCoinsSpent: number;
  };

  @ApiProperty()
  referrals!: {
    sourceOfTruth: 'billing_db.referral_reward_record';
    totalRecords: number;
    rewardedCount: number;
    pendingEligibilityCount: number;
    policyBlockedCount: number;
    totalReferrerCoinsRewarded: number;
    totalRefereeCoinsRewarded: number;
  };

  @ApiProperty()
  crossServiceSummary!: {
    enabled: boolean;
    status: 'NOT_REQUESTED' | 'OK' | 'FALLBACK_UNAVAILABLE';
    fallbackUsed: boolean;
    sourceOfTruth: 'billing_db' | 'user-service_api';
    data: Record<string, unknown> | null;
    note: string;
  };
}

// =============================================================================
// 2. ADMIN PAYMENTS LIST (`GET /api/v1/admin/payments`)
// =============================================================================

export class AdminListPaymentsQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ example: 7 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({ example: 'PAID' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string;

  @ApiPropertyOptional({ example: 'TINGEE' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  provider?: string;

  @ApiPropertyOptional({ example: 'INITIAL' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  transactionType?: string;

  @ApiPropertyOptional({ example: 'BANK_TRANSFER' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  paymentMethod?: string;

  @ApiPropertyOptional({ example: 'PLUS_MONTHLY' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  planCode?: string;

  @ApiPropertyOptional({
    description: 'Tìm kiếm theo orderCode hoặc providerTxId',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  fromDate?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  to?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  toDate?: string;

  @ApiPropertyOptional({
    enum: ADMIN_PAYMENTS_SORT_WHITELIST,
    default: 'createdAt:desc',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sort?: string;
}

export class AdminPaymentListItemDto {
  @ApiProperty({ example: '00000000-0000-4000-8000-000000000001' })
  paymentId!: string;

  @ApiProperty({ example: 'GM7123456' })
  orderCode!: string;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiPropertyOptional({ type: AdminEnrichedUserSummaryDto, nullable: true })
  user?: AdminEnrichedUserSummaryDto | null;

  @ApiPropertyOptional({ example: 'Phúc Mai', nullable: true })
  userFullName?: string | null;

  @ApiPropertyOptional({ example: 'maidinhphuc2005@gmail.com', nullable: true })
  userEmail?: string | null;

  @ApiProperty({ example: 12, nullable: true })
  subscriptionId!: number | null;

  @ApiProperty({ example: 2 })
  planId!: number;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode!: string;

  @ApiProperty({ example: 'Gói GiftMatch Plus (Tháng)' })
  planName!: string;

  @ApiProperty({ example: 'INITIAL' })
  transactionType!: string;

  @ApiProperty({ example: 'BANK_TRANSFER' })
  paymentMethod!: 'BANK_TRANSFER' | 'DIRECT_DEBIT';

  @ApiProperty({ example: 'TINGEE' })
  provider!: string;

  @ApiProperty({ example: 'TINGEE-TX-001', nullable: true })
  providerTxId!: string | null;

  @ApiProperty({ example: 'PAID' })
  status!: string;

  @ApiProperty({ example: true })
  isVerifiedPaid!: boolean;

  @ApiProperty({ example: 49000 })
  amount!: number;

  @ApiProperty({ example: 49000 })
  amountPaid!: number;

  @ApiProperty({ example: 'VND' })
  currency!: 'VND';

  @ApiProperty({ nullable: true })
  planSnapshot!: Record<string, unknown> | null;

  @ApiProperty({
    description:
      'Metadata giao dịch đã lọc sạch tokenRef, STK đầy đủ, SĐT thô và webhook secret',
  })
  paymentMetadataMasked!: Record<string, unknown>;

  @ApiProperty({ example: '2026-11-10T08:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-11-10T08:02:00.000Z', nullable: true })
  paidAt!: string | null;

  @ApiProperty({ example: '2026-11-10T08:15:00.000Z', nullable: true })
  expiresAt!: string | null;

  @ApiProperty({ example: '2026-11-10T08:02:00.000Z' })
  updatedAt!: string;
}

export class AdminPaymentListResponseDto {
  @ApiProperty({ example: 'billing_db.payment_transaction' })
  sourceOfTruth!: 'billing_db.payment_transaction';

  @ApiProperty({ type: [AdminPaymentListItemDto] })
  items!: AdminPaymentListItemDto[];

  @ApiProperty({ type: AdminReportingPaginationMetaDto })
  meta!: AdminReportingPaginationMetaDto;
}

// =============================================================================
// 3. ADMIN SUBSCRIPTIONS LIST (`GET /api/v1/admin/subscriptions`)
// =============================================================================

export class AdminListSubscriptionsQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ example: 7 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({ example: 'ACTIVE' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string;

  @ApiPropertyOptional({ example: 'PLUS_MONTHLY' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  planCode?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Transform(transformOptionalBoolean)
  @IsBoolean()
  autoRenew?: boolean;

  @ApiPropertyOptional({ example: 'TINGEE' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  preferredProvider?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  fromDate?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  to?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  toDate?: string;

  @ApiPropertyOptional({
    enum: ADMIN_SUBSCRIPTIONS_SORT_WHITELIST,
    default: 'createdAt:desc',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sort?: string;
}

export class AdminSubscriptionMandateMaskedSummaryDto {
  @ApiProperty({ example: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' })
  mandateId!: string;

  @ApiProperty({ example: 'TINGEE' })
  provider!: string;

  @ApiProperty({ example: 'ACTIVE' })
  status!: string;

  @ApiProperty({ example: '970436' })
  bankBin!: string;

  @ApiProperty({ example: 'VCB' })
  bankCode!: string;

  @ApiProperty({ example: 'Vietcombank' })
  bankName!: string;

  @ApiProperty({ example: '****6789', nullable: true })
  maskedAccount!: string | null;

  @ApiProperty({ example: '******789' })
  maskedPhone!: string;
}

export class AdminSubscriptionListItemDto {
  @ApiProperty({ example: 1 })
  subscriptionId!: number;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiPropertyOptional({ type: AdminEnrichedUserSummaryDto, nullable: true })
  user?: AdminEnrichedUserSummaryDto | null;

  @ApiPropertyOptional({ example: 'Phúc Mai', nullable: true })
  userFullName?: string | null;

  @ApiPropertyOptional({ example: 'maidinhphuc2005@gmail.com', nullable: true })
  userEmail?: string | null;

  @ApiProperty({ example: 2 })
  planId!: number;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode!: string;

  @ApiProperty({ example: 'Gói GiftMatch Plus (Tháng)' })
  planName!: string;

  @ApiProperty({ example: 49000 })
  planPriceVnd!: number;

  @ApiProperty({ example: 30 })
  billingCycleDays!: number;

  @ApiProperty({ example: 'ACTIVE' })
  status!: string;

  @ApiProperty({ example: true })
  autoRenew!: boolean;

  @ApiProperty({ example: 'TINGEE', nullable: true })
  preferredProvider!: string | null;

  @ApiProperty({ example: '2026-11-01T00:00:00.000Z', nullable: true })
  startedAt!: string | null;

  @ApiProperty({ example: '2026-12-01T00:00:00.000Z', nullable: true })
  expiresAt!: string | null;

  @ApiProperty({ example: '2026-12-01T00:00:00.000Z', nullable: true })
  nextBillingAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  cancelledAt!: string | null;

  @ApiProperty({
    type: AdminSubscriptionMandateMaskedSummaryDto,
    nullable: true,
    description:
      'Chỉ chứa trường đã che (maskedAccount, maskedPhone); tuyệt đối không chứa tokenRef hay encrypted_token_ref.',
  })
  mandateSummary!: AdminSubscriptionMandateMaskedSummaryDto | null;

  @ApiProperty({ nullable: true })
  renewalMetadataMasked!: Record<string, unknown> | null;

  @ApiProperty({ example: '2026-11-01T00:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-11-01T00:00:00.000Z' })
  updatedAt!: string;
}

export class AdminSubscriptionListResponseDto {
  @ApiProperty({ example: 'billing_db.user_subscription' })
  sourceOfTruth!: 'billing_db.user_subscription';

  @ApiProperty({ type: [AdminSubscriptionListItemDto] })
  items!: AdminSubscriptionListItemDto[];

  @ApiProperty({ type: AdminReportingPaginationMetaDto })
  meta!: AdminReportingPaginationMetaDto;
}

// =============================================================================
// 4. ADMIN REFERRALS LIST (`GET /api/v1/admin/referrals`)
// =============================================================================

export class AdminListReferralsQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  referrerUserId?: number;

  @ApiPropertyOptional({ example: 7 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  referredUserId?: number;

  @ApiPropertyOptional({ example: 'GMREF001' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  referralCode?: string;

  @ApiPropertyOptional({
    example: 'phuc',
    description:
      'Tìm kiếm tự do theo mã giới thiệu, họ tên hoặc email người giới thiệu / người được mời',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ example: 'REWARDED' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string;

  @ApiPropertyOptional({ example: 'FIRST_QUALIFIED_ACTION' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  rewardStage?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  fromDate?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  to?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  toDate?: string;

  @ApiPropertyOptional({
    enum: ADMIN_REFERRALS_SORT_WHITELIST,
    default: 'createdAt:desc',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sort?: string;
}

export class AdminReferralUserSummaryDto {
  @ApiProperty({ example: 1 })
  userId!: number;

  @ApiProperty({ example: 'referrer@example.com', nullable: true })
  email!: string | null;

  @ApiProperty({ example: 'Nguyễn Văn A', nullable: true })
  fullName!: string | null;
}

export class AdminReferralListItemDto {
  @ApiProperty({ example: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' })
  id!: string;

  @ApiProperty({ example: 1 })
  referrerUserId!: number;

  @ApiProperty({ example: 7 })
  referredUserId!: number;

  @ApiPropertyOptional({
    type: AdminReferralUserSummaryDto,
    nullable: true,
    description:
      'Thông tin người giới thiệu làm giàu qua HTTP từ SVC-1 (null nếu SVC-1 không phản hồi)',
  })
  referrerUser!: AdminReferralUserSummaryDto | null;

  @ApiPropertyOptional({
    type: AdminReferralUserSummaryDto,
    nullable: true,
    description:
      'Thông tin người được giới thiệu làm giàu qua HTTP từ SVC-1 (null nếu SVC-1 không phản hồi)',
  })
  referredUser!: AdminReferralUserSummaryDto | null;

  @ApiPropertyOptional({ example: 'referrer@example.com', nullable: true })
  referrerEmail!: string | null;

  @ApiPropertyOptional({ example: 'Nguyễn Văn A', nullable: true })
  referrerFullName!: string | null;

  @ApiPropertyOptional({ example: 'referee@example.com', nullable: true })
  referredEmail!: string | null;

  @ApiPropertyOptional({ example: 'Trần Thị B', nullable: true })
  referredFullName!: string | null;

  @ApiProperty({ example: 'GMREF001' })
  referralCode!: string;

  @ApiProperty({ example: 'FIRST_QUALIFIED_ACTION' })
  rewardStage!: string;

  @ApiProperty({ example: 'REWARDED' })
  status!: string;

  @ApiProperty({ example: 'user-service' })
  sourceService!: string;

  @ApiProperty({ example: 2 })
  configVersion!: number;

  @ApiProperty({ example: 50 })
  referrerCoinsRewarded!: number;

  @ApiProperty({ example: 20 })
  refereeCoinsRewarded!: number;

  @ApiProperty({ example: '101', nullable: true })
  referrerLedgerId!: string | null;

  @ApiProperty({ example: '102', nullable: true })
  refereeLedgerId!: string | null;

  @ApiProperty()
  rewardSnapshot!: Record<string, unknown>;

  @ApiProperty({ example: '2026-11-10T09:00:00.000Z', nullable: true })
  qualifiedAt!: string | null;

  @ApiProperty({ example: '2026-11-10T09:00:01.000Z', nullable: true })
  rewardedAt!: string | null;

  @ApiProperty({ example: '2026-11-10T08:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-11-10T09:00:01.000Z' })
  updatedAt!: string;
}

export class AdminReferralListResponseDto {
  @ApiProperty({ example: 'billing_db.referral_reward_record' })
  sourceOfTruth!: 'billing_db.referral_reward_record';

  @ApiProperty()
  summary!: {
    totalRecords: number;
    rewardedCount: number;
    pendingEligibilityCount: number;
    policyBlockedCount: number;
    totalReferrerCoinsRewarded: number;
    totalRefereeCoinsRewarded: number;
  };

  @ApiProperty({ type: [AdminReferralListItemDto] })
  items!: AdminReferralListItemDto[];

  @ApiProperty({ type: AdminReportingPaginationMetaDto })
  meta!: AdminReportingPaginationMetaDto;
}

// =============================================================================
// 5. ADMIN WALLET LEDGER READ-ONLY (`GET /api/v1/admin/wallet/ledger`)
// =============================================================================

export class AdminListWalletLedgerQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ example: 7 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({ enum: ['ALL', 'CREDIT', 'DEBIT'], example: 'ALL' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  type?: string;

  @ApiPropertyOptional({ example: 'DAILY_CHECKIN' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  reasonCode?: string;

  @ApiPropertyOptional({
    example: 'DAILY_CHECKIN',
    description: 'Bí danh của reasonCode',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  source?: string;

  @ApiPropertyOptional({ example: 'WITHDRAWAL' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  refType?: string;

  @ApiPropertyOptional({ example: '99999999-9999-4999-8999-999999999991' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  refId?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  fromDate?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  to?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  toDate?: string;

  @ApiPropertyOptional({
    enum: ADMIN_WALLET_LEDGER_SORT_WHITELIST,
    default: 'createdAt:desc',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sort?: string;
}

export class AdminWalletLedgerItemDto {
  @ApiProperty({ example: 101 })
  id!: DbNumericValue;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiPropertyOptional({ type: AdminEnrichedUserSummaryDto, nullable: true })
  user?: AdminEnrichedUserSummaryDto | null;

  @ApiPropertyOptional({ example: 'Phúc Mai', nullable: true })
  userFullName?: string | null;

  @ApiPropertyOptional({ example: 'maidinhphuc2005@gmail.com', nullable: true })
  userEmail?: string | null;

  @ApiProperty({ enum: ['CREDIT', 'DEBIT'], example: 'CREDIT' })
  type!: 'CREDIT' | 'DEBIT';

  @ApiProperty({ example: 50 })
  amount!: number;

  @ApiProperty({ example: 170 })
  balanceAfter!: number;

  @ApiProperty({ example: 'DAILY_CHECKIN' })
  reasonCode!: string;

  @ApiProperty({ example: 'DAILY_CHECKIN' })
  source!: string;

  @ApiProperty({ example: 'DAILY_CHECKIN', nullable: true })
  refType!: string | null;

  @ApiProperty({ example: 'checkin:7:2026-11-10', nullable: true })
  refId!: string | null;

  @ApiProperty({ example: 'Điểm danh hằng ngày', nullable: true })
  description!: string | null;

  @ApiProperty({ example: '2026-11-10T08:00:00.000Z' })
  createdAt!: string;
}

export class AdminWalletLedgerListResponseDto {
  @ApiProperty({ example: 'billing_db.coin_ledger' })
  sourceOfTruth!: 'billing_db.coin_ledger';

  @ApiProperty({
    example: true,
    description:
      'Sổ cái Coin đã ghi là bất biến (append-only); không có API sửa/xóa bản ghi sổ cái.',
  })
  immutable!: true;

  @ApiProperty({ type: [AdminWalletLedgerItemDto] })
  items!: AdminWalletLedgerItemDto[];

  @ApiProperty({ type: AdminReportingPaginationMetaDto })
  meta!: AdminReportingPaginationMetaDto;
}

// =============================================================================
// 6. ADMIN AUDIT LOGS (`GET /api/v1/admin/billing/audit-logs`)
// =============================================================================

export class AdminListBillingAuditLogsQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ example: 'ADMIN' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  actorType?: string;

  @ApiPropertyOptional({ example: '1' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  actorId?: string;

  @ApiPropertyOptional({ example: 'SUBSCRIPTION_PLAN_CREATED' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  action?: string;

  @ApiPropertyOptional({ example: 'SUBSCRIPTION_PLAN' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  entityType?: string;

  @ApiPropertyOptional({
    example: 'SUBSCRIPTION_PLAN',
    description: 'Bí danh của entityType',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  resourceType?: string;

  @ApiPropertyOptional({ example: '4' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  entityId?: string;

  @ApiPropertyOptional({
    example: '4',
    description: 'Bí danh của entityId',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  resourceId?: string;

  @ApiPropertyOptional({ example: 'req-admin-plan-001' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  requestId?: string;

  @ApiPropertyOptional({
    enum: ADMIN_AUDIT_CATEGORIES,
    description:
      'Bộ lọc nhóm nghiệp vụ tiện dụng: PLAN, CONFIG, WITHDRAWAL, PAYOUT, REFERRAL, VOUCHER, BANK, LUCKY_SPIN, VIDEO',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  category?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  fromDate?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  to?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  toDate?: string;

  @ApiPropertyOptional({
    enum: ADMIN_AUDIT_LOGS_SORT_WHITELIST,
    default: 'createdAt:desc',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sort?: string;
}

export class AdminBillingAuditLogItemDto {
  @ApiProperty({ example: 1 })
  id!: DbNumericValue;

  @ApiProperty({ example: 'ADMIN' })
  actorType!: string;

  @ApiProperty({ example: '1', nullable: true })
  actorId!: string | null;

  @ApiProperty({ example: 'SUBSCRIPTION_PLAN_CREATED' })
  action!: string;

  @ApiProperty({ example: 'SUBSCRIPTION_PLAN' })
  entityType!: string;

  @ApiProperty({ example: '4' })
  entityId!: string;

  @ApiProperty({ example: 'SUBSCRIPTION_PLAN:4' })
  resource!: string;

  @ApiProperty({ example: 'req-admin-plan-001', nullable: true })
  requestId!: string | null;

  @ApiProperty({ nullable: true })
  beforeData!: Record<string, unknown> | null;

  @ApiProperty({ nullable: true })
  afterData!: Record<string, unknown> | null;

  @ApiProperty()
  metadata!: Record<string, unknown>;

  @ApiProperty({ example: '2026-11-11T08:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ example: '2026-11-11T08:00:00.000Z' })
  createdAt!: string;
}

export class AdminBillingAuditLogListResponseDto {
  @ApiProperty({ example: 'billing_db.billing_audit_log' })
  sourceOfTruth!: 'billing_db.billing_audit_log';

  @ApiProperty({
    example: true,
    description:
      'Bảng billing_audit_log là append-only có trigger chặn UPDATE/DELETE/TRUNCATE.',
  })
  immutable!: true;

  @ApiProperty({ type: [AdminBillingAuditLogItemDto] })
  items!: AdminBillingAuditLogItemDto[];

  @ApiProperty({ type: AdminReportingPaginationMetaDto })
  meta!: AdminReportingPaginationMetaDto;
}

// =============================================================================
// 7. ADMIN WALLETS SUMMARY LIST (`GET /api/v1/admin/wallets`)
// =============================================================================

export class AdminListWalletsQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ example: 7 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: 100,
    minimum: 0,
    description: 'Lọc các ví có coinBalance >= minBalance',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minBalance?: number;

  @ApiPropertyOptional({
    example: true,
    description: 'Lọc các ví đang có xu bị khóa chờ rút (lockedCoin > 0)',
  })
  @IsOptional()
  @Transform(transformOptionalBoolean)
  @IsBoolean()
  hasLockedCoin?: boolean;

  @ApiPropertyOptional({
    enum: ADMIN_WALLETS_SORT_WHITELIST,
    default: 'updatedAt:desc',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sort?: string;
}

export class AdminWalletSummaryItemDto {
  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiPropertyOptional({ type: AdminEnrichedUserSummaryDto, nullable: true })
  user?: AdminEnrichedUserSummaryDto | null;

  @ApiPropertyOptional({ example: 'Phúc Mai', nullable: true })
  userFullName?: string | null;

  @ApiPropertyOptional({ example: 'maidinhphuc2005@gmail.com', nullable: true })
  userEmail?: string | null;

  @ApiProperty({ example: 520 })
  coinBalance!: number;

  @ApiProperty({ example: 420 })
  availableCoin!: number;

  @ApiProperty({ example: 100 })
  lockedCoin!: number;

  @ApiProperty({ example: 800 })
  totalEarned!: number;

  @ApiProperty({ example: 280 })
  totalSpent!: number;

  @ApiProperty({ example: 15 })
  transactionCount!: number;

  @ApiProperty({ example: 3 })
  currentStreak!: number;

  @ApiProperty({ example: '2026-11-14', nullable: true })
  lastCheckinDate!: string | null;

  @ApiProperty({ example: '2026-11-14T08:00:00.000Z' })
  updatedAt!: string;
}

export class AdminWalletListResponseDto {
  @ApiProperty({ example: 'billing_db.user_wallet' })
  sourceOfTruth!: 'billing_db.user_wallet';

  @ApiProperty({ type: [AdminWalletSummaryItemDto] })
  items!: AdminWalletSummaryItemDto[];

  @ApiProperty({ type: AdminReportingPaginationMetaDto })
  meta!: AdminReportingPaginationMetaDto;
}
