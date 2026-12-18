import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CircuitBreakerStatus } from '@app/common';

export const INBOX_EVENT_SOURCES = [
  'TINGEE_GATEWAY_WEBHOOK',
  'TINGEE_DIRECT_DEBIT_WEBHOOK',
  'PAYMENT_WEBHOOK',
  'PAYMENT_RECONCILIATION_JOB',
  'USER_SERVICE_REFERRAL',
  'USER_SERVICE_RECIPIENT',
] as const;
export type InboxEventSource = (typeof INBOX_EVENT_SOURCES)[number] | string;

export const INBOX_EVENT_STATUSES = [
  'RECEIVED',
  'PROCESSING',
  'PROCESSED',
  'IGNORED',
  'FAILED',
  'DEAD',
] as const;
export type DurableInboxStatus = (typeof INBOX_EVENT_STATUSES)[number];

export const OUTBOX_EVENT_STATUSES = [
  'PENDING',
  'PROCESSING',
  'PUBLISHED',
  'FAILED',
  'DEAD',
] as const;
export type DurableOutboxStatus = (typeof OUTBOX_EVENT_STATUSES)[number];

export const FAILED_EVENT_CHANNELS = [
  'INBOX',
  'OUTBOX',
  'EVENT_CONSUMER',
] as const;
export type FailedEventChannel = (typeof FAILED_EVENT_CHANNELS)[number];

export const FAILED_EVENT_CATEGORIES = [
  'NON_RETRYABLE_4XX',
  'MAX_RETRIES_EXCEEDED',
  'POISON_MESSAGE',
  'CONTRACT_NOT_SUPPORTED',
] as const;
export type FailedEventCategory = (typeof FAILED_EVENT_CATEGORIES)[number];

export const FAILED_EVENT_RESOLUTION_STATUSES = [
  'QUARANTINED',
  'REQUEUED',
  'RESOLVED_IGNORED',
] as const;
export type FailedEventResolutionStatus =
  (typeof FAILED_EVENT_RESOLUTION_STATUSES)[number];

export class AdminListFailedEventsQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ enum: FAILED_EVENT_CHANNELS })
  @IsOptional()
  @IsIn(FAILED_EVENT_CHANNELS)
  queueChannel?: FailedEventChannel;

  @ApiPropertyOptional({ enum: FAILED_EVENT_CATEGORIES })
  @IsOptional()
  @IsIn(FAILED_EVENT_CATEGORIES)
  failureCategory?: FailedEventCategory;

  @ApiPropertyOptional({ enum: FAILED_EVENT_RESOLUTION_STATUSES })
  @IsOptional()
  @IsIn(FAILED_EVENT_RESOLUTION_STATUSES)
  resolutionStatus?: FailedEventResolutionStatus;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sourceOrDestination?: string;
}

export class AdminFailedEventItemDto {
  @ApiProperty({ example: '11111111-1111-4111-8111-111111111101' })
  id!: string;

  @ApiProperty({ enum: FAILED_EVENT_CHANNELS })
  queueChannel!: FailedEventChannel;

  @ApiProperty({ example: 'user-service' })
  sourceOrDestination!: string;

  @ApiProperty({ example: 'SVC1_SUBSCRIPTION_TIER_SYNC' })
  eventType!: string;

  @ApiProperty({ example: 'svc1-tier-sync:GM7000001' })
  dedupeKey!: string;

  @ApiPropertyOptional({ nullable: true })
  originRecordId!: string | null;

  @ApiProperty({ type: Object })
  payloadRedacted!: Record<string, unknown>;

  @ApiProperty({ example: 'DOWNSTREAM_4XX_NON_RETRYABLE' })
  errorCode!: string;

  @ApiPropertyOptional({ nullable: true })
  errorMessage!: string | null;

  @ApiPropertyOptional({ nullable: true })
  httpStatus!: number | null;

  @ApiProperty({ example: 1 })
  attempts!: number;

  @ApiProperty({ enum: FAILED_EVENT_CATEGORIES })
  failureCategory!: FailedEventCategory;

  @ApiProperty({ enum: FAILED_EVENT_RESOLUTION_STATUSES })
  resolutionStatus!: FailedEventResolutionStatus;

  @ApiPropertyOptional({ nullable: true })
  requestId!: string | null;

  @ApiProperty()
  quarantinedAt!: string;

  @ApiPropertyOptional({ nullable: true })
  resolvedAt!: string | null;
}

export class AdminFailedEventListResponseDto {
  @ApiProperty({ example: 'billing_db.billing_failed_event_queue' })
  sourceOfTruth!: string;

  @ApiProperty({
    example: 'RABBITMQ_DLX_AND_PERSISTENT_TABLE',
    enum: [
      'PERSISTENT_FAILED_EVENT_TABLE',
      'RABBITMQ_DLX_AND_PERSISTENT_TABLE',
    ],
    description:
      'Hàng đợi lỗi bền vững (PostgreSQL billing_db + RabbitMQ DLX khi broker kết nối)',
  })
  queueTransport!:
    | 'PERSISTENT_FAILED_EVENT_TABLE'
    | 'RABBITMQ_DLX_AND_PERSISTENT_TABLE';

  @ApiProperty({ example: false })
  rabbitMqBrokerConsumerActive!: boolean;

  @ApiProperty({ type: [AdminFailedEventItemDto] })
  items!: AdminFailedEventItemDto[];

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  total!: number;

  @ApiProperty()
  totalPages!: number;
}

export class BillingCountersSnapshotDto {
  @ApiProperty()
  inboxProcessedTotal!: number;

  @ApiProperty()
  inboxDuplicateTotal!: number;

  @ApiProperty()
  inboxFailedTotal!: number;

  @ApiProperty()
  inboxDeadLetteredTotal!: number;

  @ApiProperty()
  outboxPublishedTotal!: number;

  @ApiProperty()
  outboxRetryScheduledTotal!: number;

  @ApiProperty()
  outboxNonRetryable4xxTotal!: number;

  @ApiProperty()
  outboxDeadLetteredTotal!: number;

  @ApiProperty()
  paymentReconciledPaidTotal!: number;

  @ApiProperty()
  paymentReconciledExpiredTotal!: number;

  @ApiProperty()
  paymentReconciliationConflictTotal!: number;

  @ApiProperty()
  jobExecutionsTotal!: number;

  @ApiProperty()
  jobLockSkippedTotal!: number;
}

export class BillingDbGaugesSnapshotDto {
  @ApiProperty()
  pendingPaymentsCount!: number;

  @ApiProperty()
  paidPaymentsCount!: number;

  @ApiProperty()
  paidPendingSyncCount!: number;

  @ApiProperty()
  expiredOrFailedPaymentsCount!: number;

  @ApiProperty()
  pendingOutboxCount!: number;

  @ApiProperty()
  failedRetryableOutboxCount!: number;

  @ApiProperty()
  deadOutboxCount!: number;

  @ApiProperty()
  publishedOutboxCount!: number;

  @ApiProperty()
  inboxProcessedCount!: number;

  @ApiProperty()
  inboxFailedOrDeadCount!: number;

  @ApiProperty()
  quarantinedFailedEventsCount!: number;

  @ApiProperty()
  activeJobLocksCount!: number;
}

export class BillingOperationalMetricsResponseDto {
  @ApiProperty({ example: 'billing-service (SVC-5)' })
  service!: string;

  @ApiProperty({ example: 'billing_db' })
  sourceOfTruth!: string;

  @ApiProperty()
  generatedAt!: string;

  @ApiProperty()
  shuttingDown!: boolean;

  @ApiProperty()
  inFlightJobsCount!: number;

  @ApiProperty({ type: BillingCountersSnapshotDto })
  counters!: BillingCountersSnapshotDto;

  @ApiProperty({ type: BillingDbGaugesSnapshotDto })
  gauges!: BillingDbGaugesSnapshotDto;

  @ApiProperty({ type: [Object] })
  circuitBreakers!: CircuitBreakerStatus[];
}

export class BillingReadinessResponseDto {
  @ApiProperty({ enum: ['ready', 'degraded', 'not_ready'] })
  status!: 'ready' | 'degraded' | 'not_ready';

  @ApiProperty({ example: 'billing-service (SVC-5)' })
  service!: string;

  @ApiProperty({ example: 'billing_db' })
  database!: string;

  @ApiProperty()
  databaseReady!: boolean;

  @ApiProperty()
  databaseLatencyMs!: number;

  @ApiProperty()
  shuttingDown!: boolean;

  @ApiProperty()
  inFlightJobsCount!: number;

  @ApiProperty({
    example: 'RABBITMQ_DLX_AND_PERSISTENT_TABLE',
    enum: [
      'PERSISTENT_FAILED_EVENT_TABLE',
      'RABBITMQ_DLX_AND_PERSISTENT_TABLE',
    ],
  })
  failedEventTransport!:
    | 'PERSISTENT_FAILED_EVENT_TABLE'
    | 'RABBITMQ_DLX_AND_PERSISTENT_TABLE';

  @ApiProperty({ example: false })
  rabbitMqBrokerConsumerActive!: boolean;

  @ApiProperty()
  svc4NotificationContractEnabled!: boolean;

  @ApiProperty()
  pendingOrRetryableOutboxCount!: number;

  @ApiProperty()
  quarantinedFailedEventsCount!: number;

  @ApiProperty({ type: [Object] })
  circuitBreakers!: CircuitBreakerStatus[];

  @ApiProperty()
  checkedAt!: string;
}
