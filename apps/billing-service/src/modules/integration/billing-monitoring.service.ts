import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RabbitMqClientService, ResilientHttpService } from '@app/common';
import { BillingConfig } from '../../config/billing-config.type';
import { BillingIntegrationRepository } from './billing-integration.repository';
import {
  BillingCountersSnapshotDto,
  BillingOperationalMetricsResponseDto,
  BillingReadinessResponseDto,
} from './dto/billing-integration.dto';

export type BillingCounterKey = keyof BillingCountersSnapshotDto;

@Injectable()
export class BillingMonitoringService {
  private readonly counters: BillingCountersSnapshotDto = {
    inboxProcessedTotal: 0,
    inboxDuplicateTotal: 0,
    inboxFailedTotal: 0,
    inboxDeadLetteredTotal: 0,
    outboxPublishedTotal: 0,
    outboxRetryScheduledTotal: 0,
    outboxNonRetryable4xxTotal: 0,
    outboxDeadLetteredTotal: 0,
    paymentReconciledPaidTotal: 0,
    paymentReconciledExpiredTotal: 0,
    paymentReconciliationConflictTotal: 0,
    jobExecutionsTotal: 0,
    jobLockSkippedTotal: 0,
  };

  private shuttingDown = false;
  private inFlightJobsCount = 0;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly integrationRepo: BillingIntegrationRepository,
    private readonly resilientHttp: ResilientHttpService,
    private readonly configService: ConfigService<BillingConfig, true>,
    @Optional() private readonly rabbitMq?: RabbitMqClientService,
  ) {}

  increment(counter: BillingCounterKey, delta = 1): void {
    this.counters[counter] += delta;
  }

  getCountersSnapshot(): BillingCountersSnapshotDto {
    return { ...this.counters };
  }

  setShuttingDown(value: boolean): void {
    this.shuttingDown = value;
  }

  isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  incrementInFlightJobs(): void {
    this.inFlightJobsCount += 1;
  }

  decrementInFlightJobs(): void {
    this.inFlightJobsCount = Math.max(0, this.inFlightJobsCount - 1);
  }

  getInFlightJobsCount(): number {
    return this.inFlightJobsCount;
  }

  isSvc4NotificationContractEnabled(): boolean {
    return (
      process.env.BILLING_SVC4_NOTIFICATION_CONTRACT_ENABLED?.trim().toLowerCase() ===
      'true'
    );
  }

  async getMetricsSnapshot(
    now: Date = new Date(),
  ): Promise<BillingOperationalMetricsResponseDto> {
    const rawGauges = await this.integrationRepo.getOperationalDbGauges(
      this.dataSource.manager,
      now,
    );

    return {
      service: 'billing-service (SVC-5)',
      sourceOfTruth: 'billing_db',
      generatedAt: now.toISOString(),
      shuttingDown: this.shuttingDown,
      inFlightJobsCount: this.inFlightJobsCount,
      counters: this.getCountersSnapshot(),
      gauges: {
        pendingPaymentsCount: Number(rawGauges.pending_payments_count ?? 0),
        paidPaymentsCount: Number(rawGauges.paid_payments_count ?? 0),
        paidPendingSyncCount: Number(rawGauges.paid_pending_sync_count ?? 0),
        expiredOrFailedPaymentsCount: Number(
          rawGauges.expired_or_failed_payments_count ?? 0,
        ),
        pendingOutboxCount: Number(rawGauges.pending_outbox_count ?? 0),
        failedRetryableOutboxCount: Number(
          rawGauges.failed_retryable_outbox_count ?? 0,
        ),
        deadOutboxCount: Number(rawGauges.dead_outbox_count ?? 0),
        publishedOutboxCount: Number(rawGauges.published_outbox_count ?? 0),
        inboxProcessedCount: Number(rawGauges.inbox_processed_count ?? 0),
        inboxFailedOrDeadCount: Number(
          rawGauges.inbox_failed_or_dead_count ?? 0,
        ),
        quarantinedFailedEventsCount: Number(
          rawGauges.quarantined_failed_events_count ?? 0,
        ),
        activeJobLocksCount: Number(rawGauges.active_job_locks_count ?? 0),
      },
      circuitBreakers: this.resilientHttp.getAllCircuitStatuses(),
    };
  }

  async getReadinessReport(
    now: Date = new Date(),
  ): Promise<BillingReadinessResponseDto> {
    const expectedDbName =
      this.configService.get('database', { infer: true })?.name ?? 'billing_db';
    const circuitBreakers = this.resilientHttp.getAllCircuitStatuses();
    const hasOpenCircuit = circuitBreakers.some((cb) => cb.state === 'OPEN');

    const startedAt = Date.now();
    let databaseReady = false;
    let pendingOrRetryableOutboxCount = 0;
    let quarantinedFailedEventsCount = 0;

    try {
      const dbProbeRows: unknown = await this.dataSource.manager.query(
        'SELECT current_database() AS name',
      );
      const actualName =
        Array.isArray(dbProbeRows) &&
        dbProbeRows.length > 0 &&
        typeof dbProbeRows[0] === 'object' &&
        dbProbeRows[0] !== null &&
        'name' in dbProbeRows[0]
          ? String((dbProbeRows[0] as { name: unknown }).name)
          : expectedDbName;

      databaseReady = actualName === expectedDbName;

      if (databaseReady) {
        const gauges = await this.integrationRepo.getOperationalDbGauges(
          this.dataSource.manager,
          now,
        );
        pendingOrRetryableOutboxCount =
          Number(gauges.pending_outbox_count ?? 0) +
          Number(gauges.failed_retryable_outbox_count ?? 0);
        quarantinedFailedEventsCount = Number(
          gauges.quarantined_failed_events_count ?? 0,
        );
      }
    } catch {
      databaseReady = false;
    }

    const databaseLatencyMs = Date.now() - startedAt;
    const status: BillingReadinessResponseDto['status'] =
      !databaseReady || this.shuttingDown
        ? 'not_ready'
        : hasOpenCircuit || quarantinedFailedEventsCount > 0
          ? 'degraded'
          : 'ready';

    return {
      status,
      service: 'billing-service (SVC-5)',
      database: expectedDbName,
      databaseReady,
      databaseLatencyMs,
      shuttingDown: this.shuttingDown,
      inFlightJobsCount: this.inFlightJobsCount,
      failedEventTransport: this.rabbitMq?.isConnected()
        ? 'RABBITMQ_DLX_AND_PERSISTENT_TABLE'
        : 'PERSISTENT_FAILED_EVENT_TABLE',
      rabbitMqBrokerConsumerActive: this.rabbitMq?.isConnected() ?? false,
      svc4NotificationContractEnabled: this.isSvc4NotificationContractEnabled(),
      pendingOrRetryableOutboxCount,
      quarantinedFailedEventsCount,
      circuitBreakers,
      checkedAt: now.toISOString(),
    };
  }
}
