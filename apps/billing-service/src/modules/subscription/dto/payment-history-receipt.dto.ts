import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AdminEnrichedUserSummaryDto } from '../../../common/utils/user-profile-enrichment.util';
import {
  SUBSCRIPTION_TIERS,
  SubscriptionEntitlementSnapshot,
  SubscriptionTier,
} from '../subscription-entitlement.policy';
import { CheckoutReconciliationInfoDto } from './checkout-subscription.dto';
import {
  MaskedMandateDto,
  SubscriptionPlanFeaturesDto,
  TierSyncStatus,
} from './subscription.dto';

export class GetPaymentHistoryQueryDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Nếu truyền vào thì PHẢI trùng userId trong JWT của chủ tài khoản (chống IDOR).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: 1,
    description: 'Trang hiện tại (bắt đầu từ 1)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    example: 20,
    description: 'Số bản ghi mỗi trang (tối đa 100)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    enum: [
      'PENDING',
      'PAID',
      'PAID_PENDING_SYNC',
      'FAILED',
      'EXPIRED',
      'CANCELLED',
    ],
    example: 'PAID',
    description: 'Lọc theo trạng thái giao dịch thanh toán',
  })
  @IsOptional()
  @IsIn([
    'PENDING',
    'PAID',
    'PAID_PENDING_SYNC',
    'FAILED',
    'EXPIRED',
    'CANCELLED',
  ])
  status?: string;

  @ApiPropertyOptional({
    enum: ['BANK_TRANSFER', 'DIRECT_DEBIT'],
    example: 'BANK_TRANSFER',
    description:
      'Lọc theo phương thức thanh toán (BANK_TRANSFER hoặc DIRECT_DEBIT)',
  })
  @IsOptional()
  @IsIn(['BANK_TRANSFER', 'DIRECT_DEBIT'])
  paymentMethod?: 'BANK_TRANSFER' | 'DIRECT_DEBIT';

  @ApiPropertyOptional({
    enum: ['INITIAL', 'RENEWAL'],
    example: 'INITIAL',
    description:
      'Lọc theo loại giao dịch (INITIAL: đăng ký mới, RENEWAL: gia hạn)',
  })
  @IsOptional()
  @IsIn(['INITIAL', 'RENEWAL'])
  transactionType?: 'INITIAL' | 'RENEWAL';

  @ApiPropertyOptional({
    example: '2026-11-01T00:00:00.000Z',
    description: 'Ngày bắt đầu lọc (ISO 8601 hoặc YYYY-MM-DD)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  fromDate?: string;

  @ApiPropertyOptional({
    example: '2026-11-30T23:59:59.999Z',
    description: 'Ngày kết thúc lọc (ISO 8601 hoặc YYYY-MM-DD)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  toDate?: string;

  @ApiPropertyOptional({
    enum: ['createdAt', 'paidAt', 'amount'],
    example: 'createdAt',
    description: 'Trường sắp xếp thuộc whitelist (createdAt, paidAt, amount)',
  })
  @IsOptional()
  @IsIn(['createdAt', 'paidAt', 'amount'])
  sortBy?: 'createdAt' | 'paidAt' | 'amount';

  @ApiPropertyOptional({
    enum: ['ASC', 'DESC'],
    example: 'DESC',
    description: 'Chiều sắp xếp (ASC hoặc DESC, mặc định DESC)',
  })
  @IsOptional()
  @IsIn(['ASC', 'DESC'])
  sortOrder?: 'ASC' | 'DESC';
}

export class PaymentHistoryItemDto {
  @ApiProperty({ example: '00000000-0000-4000-8000-000000000001' })
  paymentId!: string;

  @ApiProperty({ example: 'GM7123456' })
  orderCode!: string;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: 12, nullable: true })
  subscriptionId!: number | null;

  @ApiProperty({ example: 2 })
  planId!: number;

  @ApiProperty({
    example: 'PLUS_MONTHLY',
    description: 'Mã gói từ snapshot bất biến tại thời điểm giao dịch',
  })
  planCode!: string;

  @ApiProperty({
    example: 'Gói GiftMatch Plus (Tháng)',
    description: 'Tên gói từ snapshot bất biến tại thời điểm giao dịch',
  })
  planName!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
  tier!: SubscriptionTier;

  @ApiProperty({ enum: ['INITIAL', 'RENEWAL'], example: 'INITIAL' })
  transactionType!: string;

  @ApiProperty({
    enum: ['BANK_TRANSFER', 'DIRECT_DEBIT'],
    example: 'BANK_TRANSFER',
  })
  paymentMethod!: 'BANK_TRANSFER' | 'DIRECT_DEBIT';

  @ApiProperty({ example: 'PAYOS' })
  provider!: string;

  @ApiProperty({ example: 'PAYOS-TX-001', nullable: true })
  providerTxId!: string | null;

  @ApiProperty({ example: 53900 })
  amount!: number;

  @ApiPropertyOptional({ example: 49000 })
  originalAmount?: number;

  @ApiPropertyOptional({ example: 0 })
  discountAmount?: number;

  @ApiPropertyOptional({ example: 49000 })
  subtotalAmount?: number;

  @ApiPropertyOptional({ example: 0.1 })
  vatRate?: number;

  @ApiPropertyOptional({ example: 4900 })
  vatAmount?: number;

  @ApiProperty({ example: 53900 })
  amountPaid!: number;

  @ApiProperty({ example: 'VND' })
  currency!: 'VND';

  @ApiProperty({ example: 'PAID' })
  status!: string;

  @ApiProperty({ example: true })
  isVerifiedPaid!: boolean;

  @ApiProperty({
    enum: ['SYNCED', 'PENDING_SYNC', 'NOT_APPLICABLE'],
    example: 'SYNCED',
  })
  tierSyncStatus!: TierSyncStatus;

  @ApiProperty({
    description:
      'Snapshot gói/giá/quyền lợi bất biến tại thời điểm giao dịch (không bị thay đổi khi Admin đổi giá catalog sau này)',
  })
  planSnapshot!: SubscriptionEntitlementSnapshot;

  @ApiProperty({ type: MaskedMandateDto, nullable: true })
  mandate!: MaskedMandateDto | null;

  @ApiProperty({ example: '2026-11-10T08:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-11-10T08:02:00.000Z', nullable: true })
  paidAt!: string | null;

  @ApiProperty({ example: '2026-11-10T08:15:00.000Z', nullable: true })
  expiresAt!: string | null;
}

export class PaymentHistoryResponseDto {
  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 2 })
  total!: number;

  @ApiProperty({ example: 1 })
  totalPages!: number;

  @ApiProperty({
    enum: ['createdAt', 'paidAt', 'amount'],
    example: 'createdAt',
  })
  sortBy!: 'createdAt' | 'paidAt' | 'amount';

  @ApiProperty({ enum: ['ASC', 'DESC'], example: 'DESC' })
  sortOrder!: 'ASC' | 'DESC';

  @ApiProperty({ type: [PaymentHistoryItemDto] })
  items!: PaymentHistoryItemDto[];
}

export class PaymentReceiptIssuerDto {
  @ApiProperty({ example: 'GiftMatch Platform' })
  name!: string;

  @ApiProperty({ example: 'SVC-5 Billing Service' })
  service!: string;
}

export class PaymentReceiptSnapshotDto {
  @ApiProperty({ example: 2 })
  planId!: number;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode!: string;

  @ApiProperty({ example: 'Gói GiftMatch Plus (Tháng)' })
  planName!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
  tier!: SubscriptionTier;

  @ApiProperty({ example: 49000 })
  price!: number;

  @ApiProperty({ example: 30 })
  billingCycleDays!: number;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ type: SubscriptionPlanFeaturesDto })
  features!: SubscriptionPlanFeaturesDto;
}

export class PaymentReceiptResponseDto {
  @ApiProperty({ example: 'GMRCPT-GM7123456' })
  receiptNumber!: string;

  @ApiProperty({
    enum: ['PAYMENT_CONFIRMATION_RECEIPT'],
    example: 'PAYMENT_CONFIRMATION_RECEIPT',
  })
  documentType!: 'PAYMENT_CONFIRMATION_RECEIPT';

  @ApiProperty({
    example: false,
    description:
      'Luôn là false: biên nhận nội bộ xác nhận thanh toán dịch vụ GiftMatch, KHÔNG tự tuyên bố là hóa đơn điện tử GTGT hợp pháp.',
  })
  isLegalElectronicInvoice!: false;

  @ApiProperty({
    example:
      'Biên nhận xác nhận thanh toán dịch vụ nội bộ trên hệ thống GiftMatch, KHÔNG phải hóa đơn điện tử GTGT hợp pháp theo quy định thuế.',
  })
  legalDisclaimer!: string;

  @ApiProperty({ type: PaymentReceiptIssuerDto })
  issuer!: PaymentReceiptIssuerDto;

  @ApiProperty({ example: '00000000-0000-4000-8000-000000000001' })
  paymentId!: string;

  @ApiProperty({ example: 'GM7123456' })
  orderCode!: string;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: 12, nullable: true })
  subscriptionId!: number | null;

  @ApiProperty({ example: 'INITIAL' })
  transactionType!: string;

  @ApiProperty({
    enum: ['BANK_TRANSFER', 'DIRECT_DEBIT'],
    example: 'BANK_TRANSFER',
  })
  paymentMethod!: 'BANK_TRANSFER' | 'DIRECT_DEBIT';

  @ApiProperty({ example: 'PAYOS' })
  provider!: string;

  @ApiProperty({ example: 'PAYOS-TX-001', nullable: true })
  providerTxId!: string | null;

  @ApiProperty({ example: 'VCB', nullable: true })
  maskedBankCode!: string | null;

  @ApiProperty({ example: '****6789', nullable: true })
  maskedAccount!: string | null;

  @ApiProperty({ enum: ['PAID', 'PAID_PENDING_SYNC'], example: 'PAID' })
  status!: 'PAID' | 'PAID_PENDING_SYNC';

  @ApiProperty({ example: 53900 })
  amount!: number;

  @ApiPropertyOptional({ example: 49000 })
  originalAmount?: number;

  @ApiPropertyOptional({ example: 0 })
  discountAmount?: number;

  @ApiPropertyOptional({ example: 49000 })
  subtotalAmount?: number;

  @ApiPropertyOptional({ example: 0.1 })
  vatRate?: number;

  @ApiPropertyOptional({ example: 4900 })
  vatAmount?: number;

  @ApiProperty({ example: 53900 })
  amountPaid!: number;

  @ApiProperty({ example: 'VND' })
  currency!: 'VND';

  @ApiProperty({ example: '2026-11-10T08:02:00.000Z' })
  paidAt!: string;

  @ApiProperty({ example: '2026-11-10T08:02:00.000Z' })
  issuedAt!: string;

  @ApiProperty({
    type: PaymentReceiptSnapshotDto,
    description:
      'Snapshot gói/giá/quyền lợi bất biến tại thời điểm thanh toán (không đổi khi Admin cập nhật giá catalog)',
  })
  planSnapshot!: PaymentReceiptSnapshotDto;
}

export class PaymentStatusQueryDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Nếu truyền vào thì PHẢI trùng userId trong JWT của chủ đơn hàng (chống IDOR).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: true,
    description:
      'Cho phép đối soát an toàn trạng thái với provider nếu giao dịch đang PENDING',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === 'false' || value === false || value === '0') {
      return false;
    }
    if (value === 'true' || value === true || value === '1') {
      return true;
    }
    return value;
  })
  @IsBoolean()
  reconcile?: boolean;

  @ApiPropertyOptional({
    example: 'https://app.giftmatch.vn/billing/return',
    description:
      'returnUrl điều hướng trình duyệt (bắt buộc thuộc allowlist, KHÔNG bao giờ tự cấp trạng thái PAID)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  returnUrl?: string;
}

export class PaymentStatusResponseDto {
  @ApiProperty({ example: '00000000-0000-4000-8000-000000000001' })
  paymentId!: string;

  @ApiProperty({ example: 'GM7123456' })
  orderCode!: string;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: 12, nullable: true })
  subscriptionId!: number | null;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode!: string;

  @ApiProperty({ example: 'Gói GiftMatch Plus (Tháng)' })
  planName!: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
  tier!: SubscriptionTier;

  @ApiProperty({ example: 'INITIAL' })
  transactionType!: string;

  @ApiProperty({
    enum: ['BANK_TRANSFER', 'DIRECT_DEBIT'],
    example: 'BANK_TRANSFER',
  })
  paymentMethod!: 'BANK_TRANSFER' | 'DIRECT_DEBIT';

  @ApiProperty({ example: 'PAYOS' })
  provider!: string;

  @ApiProperty({ example: 'PAYOS-TX-001', nullable: true })
  providerTxId!: string | null;

  @ApiProperty({ example: 53900 })
  amount!: number;

  @ApiPropertyOptional({ example: 49000 })
  originalAmount?: number;

  @ApiPropertyOptional({ example: 0 })
  discountAmount?: number;

  @ApiPropertyOptional({ example: 49000 })
  subtotalAmount?: number;

  @ApiPropertyOptional({ example: 0.1 })
  vatRate?: number;

  @ApiPropertyOptional({ example: 4900 })
  vatAmount?: number;

  @ApiProperty({ example: 53900 })
  amountPaid!: number;

  @ApiProperty({ example: 'VND' })
  currency!: 'VND';

  @ApiProperty({ example: 'PAID' })
  status!: string;

  @ApiProperty({ example: true })
  isVerifiedPaid!: boolean;

  @ApiProperty({ example: true })
  entitlementGranted!: boolean;

  @ApiProperty({
    example: false,
    description:
      'Luôn là false: query/returnUrl trình duyệt không bao giờ cấp quyền PAID nếu DB/provider chưa xác minh.',
  })
  returnUrlGrantsEntitlement!: false;

  @ApiProperty({
    enum: ['SYNCED', 'PENDING_SYNC', 'NOT_APPLICABLE'],
    example: 'SYNCED',
  })
  tierSyncStatus!: TierSyncStatus;

  @ApiProperty({ type: CheckoutReconciliationInfoDto })
  reconciliation!: CheckoutReconciliationInfoDto;

  @ApiProperty({
    description: 'Snapshot bất biến tại thời điểm tạo/xác nhận giao dịch',
  })
  planSnapshot!: SubscriptionEntitlementSnapshot;

  @ApiProperty({ example: '2026-11-10T08:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-11-10T08:02:00.000Z', nullable: true })
  paidAt!: string | null;

  @ApiProperty({ example: '2026-11-10T08:15:00.000Z', nullable: true })
  expiresAt!: string | null;
}

export class AdminSignedCallbackSummaryDto {
  @ApiProperty({ example: 1 })
  id!: number;

  @ApiProperty({ example: 'TINGEE' })
  source!: string;

  @ApiProperty({ example: 'tingee-gw:GM7123456:TX001' })
  messageId!: string;

  @ApiProperty({ example: 'GATEWAY_WEBHOOK', nullable: true })
  messageType!: string | null;

  @ApiProperty({ example: true })
  signatureVerified!: boolean;

  @ApiProperty({ example: 'PROCESSED' })
  status!: string;

  @ApiProperty({ example: 1 })
  attempts!: number;

  @ApiProperty({ example: null, nullable: true })
  lastError!: string | null;

  @ApiProperty({ example: '2026-11-10T08:02:00.000Z' })
  receivedAt!: string;

  @ApiProperty({ example: '2026-11-10T08:02:01.000Z', nullable: true })
  processedAt!: string | null;

  @ApiProperty({
    description: 'Payload callback đã che (masked) toàn bộ trường nhạy cảm',
  })
  maskedPayload!: Record<string, unknown>;
}

export class AdminOutboxEventSummaryDto {
  @ApiProperty({ example: '00000000-0000-4000-8000-000000000099' })
  id!: string;

  @ApiProperty({ example: 'SVC1_SUBSCRIPTION_TIER_SYNC' })
  eventType!: string;

  @ApiProperty({ example: 'user-service' })
  destination!: string;

  @ApiProperty({ example: 'svc1-tier-sync:GM7123456', nullable: true })
  dedupeKey!: string | null;

  @ApiProperty({ example: 'PUBLISHED' })
  status!: string;

  @ApiProperty({ example: 1 })
  attempts!: number;

  @ApiProperty({ example: null, nullable: true })
  lastError!: string | null;

  @ApiProperty({ example: null, nullable: true })
  nextRetryAt!: string | null;

  @ApiProperty({ example: '2026-11-10T08:02:01.000Z', nullable: true })
  publishedAt!: string | null;

  @ApiProperty({ example: '2026-11-10T08:02:00.000Z' })
  createdAt!: string;
}

export class AdminRenewalAttemptSummaryDto {
  @ApiProperty({ example: '00000000-0000-4000-8000-000000000055' })
  id!: string;

  @ApiProperty({ example: 'sub:12:due:2026-12-08T06:00:00.000Z' })
  billingPeriodKey!: string;

  @ApiProperty({ example: 1 })
  attempt!: number;

  @ApiProperty({ example: 'GMREN-12-A1-20261208-ABC123' })
  providerRequestId!: string;

  @ApiProperty({ example: 'TINGEE-REN-TX-01', nullable: true })
  providerTxId!: string | null;

  @ApiProperty({ example: 49000 })
  amount!: number;

  @ApiProperty({ example: 'SUCCEEDED' })
  status!: string;

  @ApiProperty({ example: null, nullable: true })
  failureCode!: string | null;

  @ApiProperty({ example: null, nullable: true })
  failureMessage!: string | null;

  @ApiProperty({ example: null, nullable: true })
  nextRetryAt!: string | null;

  @ApiProperty({ example: '2026-12-08T06:00:02.000Z', nullable: true })
  completedAt!: string | null;
}

export class AdminLiveCatalogPlanComparisonDto {
  @ApiProperty({ example: 2 })
  planId!: number;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode!: string;

  @ApiProperty({ example: 'Gói GiftMatch Plus (Tháng)' })
  planName!: string;

  @ApiProperty({ example: 59000 })
  currentCatalogPrice!: number;

  @ApiProperty({ example: 49000 })
  snapshotPrice!: number;

  @ApiProperty({ example: true })
  priceChangedSinceSnapshot!: boolean;
}

export class AdminPaymentDetailResponseDto {
  @ApiProperty({ example: '00000000-0000-4000-8000-000000000001' })
  paymentId!: string;

  @ApiProperty({ example: 'GM7123456' })
  orderCode!: string;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiPropertyOptional({
    type: AdminEnrichedUserSummaryDto,
    nullable: true,
    description:
      'Thông tin tên thật & email người dùng làm giàu qua HTTP sang user-service (null nếu SVC-1 tạm gián đoạn)',
  })
  user?: AdminEnrichedUserSummaryDto | null;

  @ApiPropertyOptional({ example: 'Phúc Mai', nullable: true })
  userFullName?: string | null;

  @ApiPropertyOptional({ example: 'maidinhphuc2005@gmail.com', nullable: true })
  userEmail?: string | null;

  @ApiProperty({ example: 12, nullable: true })
  subscriptionId!: number | null;

  @ApiProperty({ example: 'INITIAL' })
  transactionType!: string;

  @ApiProperty({
    enum: ['BANK_TRANSFER', 'DIRECT_DEBIT'],
    example: 'BANK_TRANSFER',
  })
  paymentMethod!: 'BANK_TRANSFER' | 'DIRECT_DEBIT';

  @ApiProperty({ example: 'PAYOS' })
  provider!: string;

  @ApiProperty({ example: 'PAYOS-TX-001', nullable: true })
  providerTxId!: string | null;

  @ApiProperty({ example: 'PAID' })
  status!: string;

  @ApiProperty({ example: true })
  isVerifiedPaid!: boolean;

  @ApiProperty({ example: 53900 })
  amount!: number;

  @ApiPropertyOptional({ example: 49000 })
  originalAmount?: number;

  @ApiPropertyOptional({ example: 0 })
  discountAmount?: number;

  @ApiPropertyOptional({ example: 49000 })
  subtotalAmount?: number;

  @ApiPropertyOptional({ example: 0.1 })
  vatRate?: number;

  @ApiPropertyOptional({ example: 4900 })
  vatAmount?: number;

  @ApiProperty({ example: 53900 })
  amountPaid!: number;

  @ApiProperty({ example: 'VND' })
  currency!: 'VND';

  @ApiProperty({ example: 'idem-chk-001', nullable: true })
  idempotencyKey!: string | null;

  @ApiProperty({ example: 'a1b2c3d4...', nullable: true })
  requestFingerprint!: string | null;

  @ApiProperty({
    description:
      'Snapshot bất biến của gói/giá/quyền lợi tại thời điểm giao dịch',
  })
  planSnapshot!: SubscriptionEntitlementSnapshot;

  @ApiProperty({ type: AdminLiveCatalogPlanComparisonDto })
  liveCatalogPlan!: AdminLiveCatalogPlanComparisonDto;

  @ApiProperty({
    description:
      'Trạng thái đồng bộ SVC-1 và danh sách sự kiện Outbox liên quan',
  })
  svc1Sync!: {
    tierSyncStatus: TierSyncStatus;
    outboxEvents: AdminOutboxEventSummaryDto[];
  };

  @ApiProperty({ type: [AdminSignedCallbackSummaryDto] })
  signedCallbacks!: AdminSignedCallbackSummaryDto[];

  @ApiProperty({ type: [AdminRenewalAttemptSummaryDto] })
  renewalAttempts!: AdminRenewalAttemptSummaryDto[];

  @ApiProperty({ type: [Object] })
  reconciliationConflicts!: unknown[];

  @ApiProperty({
    description:
      'Dữ liệu audit đã che (masked) toàn bộ secret/tokenRef/số tài khoản đầy đủ',
  })
  auditMetadataMasked!: Record<string, unknown>;

  @ApiProperty({ example: '2026-11-10T08:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-11-10T08:02:00.000Z', nullable: true })
  paidAt!: string | null;

  @ApiProperty({ example: '2026-11-10T08:15:00.000Z', nullable: true })
  expiresAt!: string | null;

  @ApiPropertyOptional({
    example: 'billing_db.payment_transaction',
    description:
      'Bảng dữ liệu nguồn sự thật (Source of Truth) trong billing_db',
  })
  sourceOfTruth?: string;
}
