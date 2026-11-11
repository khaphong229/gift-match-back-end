import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export type SubscriptionRenewalAttemptStatus =
  | 'IN_PROGRESS'
  | 'UNCERTAIN_PENDING_RECONCILE'
  | 'SUCCEEDED'
  | 'FAILED_RETRYABLE'
  | 'FAILED_TERMINAL'
  | 'SKIPPED';

export type SubscriptionRenewalOutcome =
  | 'RENEWED_SUCCESS'
  | 'RECONCILED_SUCCESS'
  | 'UNCERTAIN_PENDING_RECONCILE'
  | 'FAILED_RETRYABLE'
  | 'FAILED_TERMINAL'
  | 'SKIPPED_NOT_DUE'
  | 'SKIPPED_AUTO_RENEW_DISABLED'
  | 'SKIPPED_CANCELED_OR_INACTIVE'
  | 'SKIPPED_MANDATE_NOT_ACTIVE'
  | 'SKIPPED_TRIAL_WITHOUT_CONSENT'
  | 'SKIPPED_PRICE_INCREASE_RECONSENT_REQUIRED'
  | 'SKIPPED_LOCKED_OR_ALREADY_PROCESSED'
  | 'SKIPPED_MAX_ATTEMPTS_EXHAUSTED'
  | 'SKIPPED_BACKOFF_NOT_ELAPSED'
  | 'SKIPPED_INELIGIBLE';

export class TriggerSubscriptionRenewalDto {
  @ApiPropertyOptional({
    example: 501,
    description:
      'Chỉ định ID gói thuê bao cụ thể cần chạy chu kỳ gia hạn (nếu bỏ trống sẽ quét toàn bộ các gói đến hạn next_billing_at <= now).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  subscriptionId?: number;

  @ApiPropertyOptional({
    example: 7,
    description: 'Lọc theo userId cần kiểm tra gia hạn (tuỳ chọn).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: 50,
    description: 'Số lượng tối đa các gói thuê bao cần xử lý trong một chu kỳ.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;

  @ApiPropertyOptional({
    example: 'renewal-worker-01',
    description:
      'Định danh worker thực thi để giữ lease/lock chống trùng giữa nhiều instance.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  workerId?: string;

  @ApiPropertyOptional({
    example: '2026-12-09T10:00:00.000Z',
    description:
      'Mốc thời gian giả lập (clock-safe) phục vụ kiểm thử UAT/test ngoài Production.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  nowIso?: string;
}

export class SubscriptionRenewalItemResultDto {
  @ApiProperty({ example: 501 })
  subscriptionId!: number;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: 'PLUS' })
  planCode!: string;

  @ApiProperty({ example: 'sub:501:due:2026-12-09T10:00:00.000Z' })
  billingPeriodKey!: string;

  @ApiProperty({ example: 1 })
  attempt!: number;

  @ApiProperty({
    example: 'RENEWED_SUCCESS',
  })
  outcome!: SubscriptionRenewalOutcome;

  @ApiProperty({
    example: 'SUCCEEDED',
  })
  status!: SubscriptionRenewalAttemptStatus;

  @ApiPropertyOptional({
    example: 'GMREN-501-A1-20261209-ABCDEF',
    nullable: true,
  })
  providerRequestId!: string | null;

  @ApiPropertyOptional({
    example: 'TINGEE-REN-123456',
    nullable: true,
  })
  providerTxId!: string | null;

  @ApiPropertyOptional({
    example: '8a0f9d12-3456-4789-a012-3456789abcde',
    nullable: true,
  })
  paymentTransactionId!: string | null;

  @ApiPropertyOptional({
    example: '2027-01-08T10:00:00.000Z',
    nullable: true,
  })
  newExpiresAt!: string | null;

  @ApiPropertyOptional({
    example: '2027-01-08T10:00:00.000Z',
    nullable: true,
  })
  nextBillingAt!: string | null;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
  })
  nextRetryAt!: string | null;

  @ApiProperty({
    example: 'SYNCED',
    enum: ['SYNCED', 'PENDING_SYNC', 'NOT_APPLICABLE'],
  })
  tierSyncStatus!: 'SYNCED' | 'PENDING_SYNC' | 'NOT_APPLICABLE';

  @ApiPropertyOptional({ example: null, nullable: true })
  reasonCode!: string | null;
}

export class TriggerSubscriptionRenewalResponseDto {
  @ApiProperty({ example: '2026-12-09T10:00:00.000Z' })
  executedAt!: string;

  @ApiProperty({ example: 'renewal-worker-01' })
  workerId!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  testRenewalHoursApplied!: number | null;

  @ApiProperty({ example: 1 })
  scannedCount!: number;

  @ApiProperty({ example: 1 })
  renewedCount!: number;

  @ApiProperty({ example: 0 })
  reconciledSuccessCount!: number;

  @ApiProperty({ example: 0 })
  uncertainCount!: number;

  @ApiProperty({ example: 0 })
  failedRetryableCount!: number;

  @ApiProperty({ example: 0 })
  failedTerminalCount!: number;

  @ApiProperty({ example: 0 })
  skippedCount!: number;

  @ApiProperty({ type: [SubscriptionRenewalItemResultDto] })
  items!: SubscriptionRenewalItemResultDto[];
}
