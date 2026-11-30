import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { SubscriptionReconciliationDiscrepancy } from '../../subscription/subscription.service';

export const BILLING_BACKGROUND_JOB_NAMES = [
  'SUBSCRIPTION_RENEWAL_REMINDER',
  'SUBSCRIPTION_EXPIRY_DOWNGRADE',
  'SUBSCRIPTION_LIFECYCLE',
  'WITHDRAWAL_AUTO_REJECT',
  'PAYMENT_RECONCILIATION',
  'PAYOUT_RECONCILIATION',
  'STUCK_PENDING',
  'OUTBOX_RETRY_SYNC',
] as const;

export type BillingBackgroundJobName =
  (typeof BILLING_BACKGROUND_JOB_NAMES)[number];

export type BillingJobExecutionStatus =
  | 'COMPLETED'
  | 'SKIPPED_LOCK_HELD'
  | 'SKIPPED_SHUTTING_DOWN'
  | 'FAILED';

export class TriggerBillingJobDto {
  @ApiProperty({
    enum: BILLING_BACKGROUND_JOB_NAMES,
    example: 'PAYMENT_RECONCILIATION',
    description: 'Tên tác vụ nền Billing cần chạy an toàn có khóa phân tán',
  })
  @IsIn(BILLING_BACKGROUND_JOB_NAMES)
  jobName!: BillingBackgroundJobName;

  @ApiPropertyOptional({
    example: 'admin-manual-worker-1',
    description: 'Định danh worker thực thi',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  workerId?: string;

  @ApiPropertyOptional({
    example: '2026-11-11T10:00:00.000Z',
    description: 'Mốc thời gian kiểm thử/vận hành (ISO-8601)',
  })
  @IsOptional()
  @IsISO8601()
  nowIso?: string;

  @ApiPropertyOptional({
    example: 25,
    minimum: 1,
    maximum: 100,
    default: 25,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 25;

  @ApiPropertyOptional({
    example: 60,
    minimum: 5,
    maximum: 600,
    default: 60,
    description: 'Thời gian giữ lease lock trên billing_job_lock (giây)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(600)
  leaseDurationSeconds?: number = 60;

  @ApiPropertyOptional({
    example: 30,
    minimum: 0,
    maximum: 86400,
    default: 30,
    description:
      'Tuổi tối thiểu của đơn PENDING trước khi job đối soát truy vấn provider (giây)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(86400)
  minAgeSeconds?: number = 30;
}

export class BillingJobRunResponseDto {
  @ApiProperty({ enum: BILLING_BACKGROUND_JOB_NAMES })
  jobName!: BillingBackgroundJobName;

  @ApiProperty({ example: 'billing-job-worker:1234' })
  workerId!: string;

  @ApiProperty({
    enum: ['COMPLETED', 'SKIPPED_LOCK_HELD', 'SKIPPED_SHUTTING_DOWN', 'FAILED'],
  })
  executionStatus!: BillingJobExecutionStatus;

  @ApiProperty({ nullable: true, example: 1 })
  fenceToken!: number | null;

  @ApiProperty()
  startedAt!: string;

  @ApiProperty()
  finishedAt!: string;

  @ApiProperty()
  durationMs!: number;

  @ApiProperty({ type: 'object', additionalProperties: true })
  summary!: Record<string, unknown>;
}

export class BillingReconciliationReportQueryDto {
  @ApiPropertyOptional({
    default: true,
    description:
      'Thử truy vấn READ-ONLY qua HTTP tới SVC-1 (user-service) để đối chiếu trạng thái live; tự động fallback về snapshot seed nếu SVC-1 offline',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'false' || value === false || value === '0') {
      return false;
    }
    if (value === 'true' || value === true || value === '1') {
      return true;
    }
    return undefined;
  })
  @IsBoolean()
  liveSvc1Probe?: boolean = true;
}

export interface Svc1RecipientRewardedDriftItemDto {
  userId: number;
  recipientId: number;
  externalSource: 'SVC1_HTTP_LIVE' | 'SVC1_SEED_SNAPSHOT';
  svc1IsCompletionRewarded: boolean;
  billingCoinLedgerHasReward: boolean;
  billingLedgerCountForRecipient: number;
  issueCode: 'SVC1_RECIPIENT_REWARDED_FLAG_LEDGER_EMPTY';
  recommendation: string;
}

export interface WalletVsLedgerDriftItemDto {
  userId: number;
  walletCoinBalance: number;
  walletAvailableCoin: number;
  walletLockedCoin: number;
  ledgerNetSum: number;
  ledgerEntriesCount: number;
  unexplainedSeedOrDriftDelta: number;
  issueCode:
    | 'WALLET_UNEXPLAINED_SEED_BALANCE_LEDGER_EMPTY'
    | 'WALLET_LEDGER_SUM_MISMATCH'
    | 'WALLET_AVAILABLE_PLUS_LOCKED_MISMATCH';
  recommendation: string;
}

export interface PaymentVsSubscriptionDriftItemDto {
  paymentId: string;
  orderCode: string;
  userId: number;
  paymentStatus: string;
  expectedAmount: number;
  amountPaid: number;
  subscriptionId: number | null;
  reconciliationConflictsCount: number;
  issueCode:
    | 'PAID_PAYMENT_MISSING_SUBSCRIPTION'
    | 'PAID_PAYMENT_AMOUNT_MISMATCH'
    | 'PAYMENT_RECONCILIATION_CONFLICT_RECORDED';
  recommendation: string;
}

export class BillingComprehensiveReconciliationReportDto {
  @ApiProperty({ example: 'billing-service (SVC-5)' })
  service!: string;

  @ApiProperty({ example: 'billing_db' })
  sourceOfTruth!: string;

  @ApiProperty()
  generatedAt!: string;

  @ApiProperty({ example: false })
  mutatedDatabase!: false;

  @ApiProperty({ example: false })
  autoBackfillPerformed!: false;

  @ApiProperty()
  svc1LiveProbeAttempted!: boolean;

  @ApiProperty({
    enum: ['REACHABLE', 'UNREACHABLE_FALLBACK_TO_SEED_SNAPSHOT', 'SKIPPED'],
  })
  svc1LiveProbeStatus!:
    | 'REACHABLE'
    | 'UNREACHABLE_FALLBACK_TO_SEED_SNAPSHOT'
    | 'SKIPPED';

  @ApiProperty()
  totalDiscrepanciesCount!: number;

  @ApiProperty({ type: 'object', additionalProperties: true })
  sections!: {
    userSubscriptionDrift: {
      checkedUsersCount: number;
      discrepanciesCount: number;
      items: SubscriptionReconciliationDiscrepancy[];
    };
    svc1RecipientRewardedDrift: {
      checkedRecipientsCount: number;
      discrepanciesCount: number;
      items: Svc1RecipientRewardedDriftItemDto[];
    };
    walletVsCoinLedgerDrift: {
      discrepanciesCount: number;
      items: WalletVsLedgerDriftItemDto[];
    };
    paymentVsSubscriptionDrift: {
      discrepanciesCount: number;
      items: PaymentVsSubscriptionDriftItemDto[];
    };
  };
}
