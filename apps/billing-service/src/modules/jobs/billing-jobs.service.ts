import { randomUUID } from 'node:crypto';
import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BillingStructuredLogger } from '../../common/utils/structured-logger.util';
import { BillingIntegrationRepository } from '../integration/billing-integration.repository';
import { BillingMonitoringService } from '../integration/billing-monitoring.service';
import { DurableOutboxService } from '../integration/durable-outbox.service';
import { SubscriptionService } from '../subscription/subscription.service';
import { WalletService } from '../wallet/wallet.service';
import { BillingDistributedLockService } from './billing-distributed-lock.service';
import { BillingJobsRepository } from './billing-jobs.repository';
import {
  BillingBackgroundJobName,
  BillingJobRunResponseDto,
  TriggerBillingJobDto,
} from './dto/billing-jobs.dto';

@Injectable()
export class BillingJobsService implements OnModuleInit, OnApplicationShutdown {
  private readonly structuredLogger = new BillingStructuredLogger(
    BillingJobsService.name,
  );
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly inFlightRuns = new Set<Promise<unknown>>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly lockService: BillingDistributedLockService,
    private readonly jobsRepo: BillingJobsRepository,
    private readonly integrationRepo: BillingIntegrationRepository,
    private readonly durableOutbox: DurableOutboxService,
    private readonly monitoring: BillingMonitoringService,
    private readonly subscriptionService: SubscriptionService,
    private readonly walletService: WalletService,
  ) {}

  onModuleInit(): void {
    const rawWorkerFlag =
      process.env.BILLING_BACKGROUND_WORKERS_ENABLED?.trim().toLowerCase();
    const isTestRuntime =
      process.env.NODE_ENV === 'test' ||
      process.env.JEST_WORKER_ID !== undefined;
    const workersEnabled = !isTestRuntime
      ? rawWorkerFlag !== 'false' && rawWorkerFlag !== '0'
      : rawWorkerFlag === 'true';

    if (!workersEnabled) {
      return;
    }

    const parseSafeIntervalMs = (
      raw: string | undefined,
      defaultMs: number,
      minMs: number,
    ): number => {
      if (raw === undefined || raw.trim() === '') {
        return Math.max(minMs, defaultMs);
      }
      const parsed = Number(raw.trim());
      if (!Number.isFinite(parsed) || parsed <= 0) {
        this.structuredLogger.warn('BACKGROUND_JOB_INVALID_INTERVAL_ENV', {
          rawValue: raw,
          fallbackMs: Math.max(minMs, defaultMs),
        });
        return Math.max(minMs, defaultMs);
      }
      return Math.max(minMs, Math.floor(parsed));
    };

    const scheduleSpecs: Array<{
      jobName: BillingBackgroundJobName;
      intervalMs: number;
    }> = [
      {
        jobName: 'OUTBOX_RETRY_SYNC',
        intervalMs: parseSafeIntervalMs(
          process.env.BILLING_OUTBOX_POLL_INTERVAL_MS,
          30_000,
          5_000,
        ),
      },
      {
        jobName: 'PAYMENT_RECONCILIATION',
        intervalMs: parseSafeIntervalMs(
          process.env.BILLING_RECONCILE_POLL_INTERVAL_MS,
          60_000,
          10_000,
        ),
      },
      {
        jobName: 'PAYOUT_RECONCILIATION',
        intervalMs: parseSafeIntervalMs(
          process.env.BILLING_PAYOUT_RECONCILE_POLL_INTERVAL_MS,
          60_000,
          10_000,
        ),
      },
      {
        jobName: 'STUCK_PENDING',
        intervalMs: parseSafeIntervalMs(
          process.env.BILLING_STUCK_PENDING_POLL_INTERVAL_MS,
          120_000,
          15_000,
        ),
      },
      {
        jobName: 'SUBSCRIPTION_RENEWAL_REMINDER',
        intervalMs: parseSafeIntervalMs(
          process.env.BILLING_RENEWAL_REMINDER_POLL_INTERVAL_MS,
          3_600_000,
          60_000,
        ),
      },
      {
        jobName: 'SUBSCRIPTION_EXPIRY_DOWNGRADE',
        intervalMs: parseSafeIntervalMs(
          process.env.BILLING_EXPIRY_DOWNGRADE_POLL_INTERVAL_MS,
          300_000,
          30_000,
        ),
      },
      {
        jobName: 'WITHDRAWAL_AUTO_REJECT',
        intervalMs: parseSafeIntervalMs(
          process.env.BILLING_WITHDRAWAL_AUTO_REJECT_POLL_INTERVAL_MS,
          600_000,
          30_000,
        ),
      },
    ];

    for (const spec of scheduleSpecs) {
      const timer = setInterval(() => {
        if (this.monitoring.isShuttingDown()) {
          return;
        }
        void this.runJob({
          jobName: spec.jobName,
          workerId: `billing-bg-scheduler:${process.pid}`,
        }).catch((err: unknown) => {
          this.structuredLogger.error('BACKGROUND_SCHEDULED_JOB_UNHANDLED', {
            jobName: spec.jobName,
            error: err instanceof Error ? err.message : 'unknown error',
          });
        });
      }, spec.intervalMs);
      timer.unref();
      this.timers.push(timer);
    }

    this.structuredLogger.info('BACKGROUND_WORKERS_STARTED', {
      scheduledJobs: scheduleSpecs.map((s) => s.jobName),
    });
  }

  async onApplicationShutdown(signal?: string): Promise<void> {
    this.monitoring.setShuttingDown(true);
    for (const timer of this.timers) {
      clearInterval(timer);
    }
    this.timers.length = 0;

    const pendingCount = this.inFlightRuns.size;
    this.structuredLogger.info('GRACEFUL_SHUTDOWN_DRAIN_START', {
      signal: signal ?? 'UNKNOWN',
      inFlightJobsCount: pendingCount,
    });

    if (pendingCount > 0) {
      await Promise.allSettled([...this.inFlightRuns]);
    }

    this.structuredLogger.info('GRACEFUL_SHUTDOWN_DRAIN_COMPLETE', {
      signal: signal ?? 'UNKNOWN',
    });
  }

  /**
   * Phục vụ kiểm thử đóng/mở cờ shutdown an toàn trong test suite.
   */
  setShuttingDownForTesting(shuttingDown: boolean): void {
    this.monitoring.setShuttingDown(shuttingDown);
  }

  async runJob(dto: TriggerBillingJobDto): Promise<BillingJobRunResponseDto> {
    const startedDate = new Date();
    const effectiveNow =
      dto.nowIso && !Number.isNaN(new Date(dto.nowIso).getTime())
        ? new Date(dto.nowIso)
        : startedDate;
    const workerId =
      dto.workerId && dto.workerId.trim().length > 0
        ? dto.workerId.trim().slice(0, 120)
        : `billing-job-worker:${process.pid}:${randomUUID().slice(0, 8)}`;
    const limit = Math.min(Math.max(Number(dto.limit ?? 25), 1), 100);
    const leaseDurationSeconds = Math.min(
      Math.max(Number(dto.leaseDurationSeconds ?? 60), 5),
      600,
    );
    const minAgeSeconds = Math.min(
      Math.max(Number(dto.minAgeSeconds ?? 30), 0),
      86_400,
    );

    if (this.monitoring.isShuttingDown()) {
      this.structuredLogger.warn('JOB_SKIPPED_SHUTTING_DOWN', {
        jobName: dto.jobName,
        workerId,
      });
      return {
        jobName: dto.jobName,
        workerId,
        executionStatus: 'SKIPPED_SHUTTING_DOWN',
        fenceToken: null,
        startedAt: startedDate.toISOString(),
        finishedAt: startedDate.toISOString(),
        durationMs: 0,
        summary: {
          reason: 'APPLICATION_SHUTTING_DOWN',
        },
      };
    }

    const runPromise = this.executeTrackedJob({
      jobName: dto.jobName,
      workerId,
      startedDate,
      effectiveNow,
      limit,
      leaseDurationSeconds,
      minAgeSeconds,
    });

    this.inFlightRuns.add(runPromise);
    this.monitoring.incrementInFlightJobs();
    try {
      return await runPromise;
    } finally {
      this.inFlightRuns.delete(runPromise);
      this.monitoring.decrementInFlightJobs();
    }
  }

  private async executeTrackedJob(params: {
    jobName: BillingBackgroundJobName;
    workerId: string;
    startedDate: Date;
    effectiveNow: Date;
    limit: number;
    leaseDurationSeconds: number;
    minAgeSeconds: number;
  }): Promise<BillingJobRunResponseDto> {
    const lockOutcome = await this.lockService.executeWithJobLock({
      jobName: params.jobName,
      workerId: params.workerId,
      leaseDurationSeconds: params.leaseDurationSeconds,
      now: params.effectiveNow,
      metadata: {
        limit: params.limit,
        minAgeSeconds: params.minAgeSeconds,
      },
      work: async (fenceToken) => {
        const execLogId = await this.jobsRepo.insertJobExecutionLog(
          this.dataSource.manager,
          {
            jobName: params.jobName,
            workerId: params.workerId,
            fenceToken,
            status: 'RUNNING',
            startedAt: params.startedDate,
          },
        );

        try {
          const summary = await this.dispatchJobHandler({
            ...params,
            fenceToken,
          });
          const finishedDate = new Date();
          const durationMs = Math.max(
            0,
            finishedDate.getTime() - params.startedDate.getTime(),
          );
          if (execLogId) {
            await this.jobsRepo.completeJobExecutionLog(
              this.dataSource.manager,
              {
                id: execLogId,
                status: 'COMPLETED',
                finishedAt: finishedDate,
                durationMs,
                summary,
              },
            );
          }

          await this.integrationRepo.insertSystemAuditLog(
            this.dataSource.manager,
            {
              actorId: params.workerId,
              action: `JOB_${params.jobName}_COMPLETED`,
              entityType: 'BILLING_BACKGROUND_JOB',
              entityId: params.jobName,
              afterData: summary,
              metadata: {
                fenceToken,
                durationMs,
              },
              createdAt: finishedDate,
            },
          );

          this.monitoring.increment('jobExecutionsTotal');
          this.structuredLogger.info('BILLING_JOB_COMPLETED', {
            jobName: params.jobName,
            workerId: params.workerId,
            fenceToken,
            durationMs,
            summary,
          });

          return {
            finishedDate,
            durationMs,
            summary,
          };
        } catch (error: unknown) {
          const finishedDate = new Date();
          const durationMs = Math.max(
            0,
            finishedDate.getTime() - params.startedDate.getTime(),
          );
          const errMessage =
            error instanceof Error ? error.message : 'Job execution failed';
          if (execLogId) {
            await this.jobsRepo.completeJobExecutionLog(
              this.dataSource.manager,
              {
                id: execLogId,
                status: 'FAILED',
                finishedAt: finishedDate,
                durationMs,
                summary: { error: errMessage },
                errorMessage: errMessage,
              },
            );
          }
          this.structuredLogger.error('BILLING_JOB_FAILED', {
            jobName: params.jobName,
            workerId: params.workerId,
            fenceToken,
            durationMs,
            error: errMessage,
          });
          throw error;
        }
      },
    });

    if (!lockOutcome.acquired) {
      const finishedDate = new Date();
      await this.jobsRepo.insertJobExecutionLog(this.dataSource.manager, {
        jobName: params.jobName,
        workerId: params.workerId,
        fenceToken: null,
        status: 'SKIPPED_LOCK_HELD',
        startedAt: params.startedDate,
        finishedAt: finishedDate,
        durationMs: Math.max(
          0,
          finishedDate.getTime() - params.startedDate.getTime(),
        ),
        summary: { skipReason: lockOutcome.reason },
      });

      return {
        jobName: params.jobName,
        workerId: params.workerId,
        executionStatus: 'SKIPPED_LOCK_HELD',
        fenceToken: null,
        startedAt: params.startedDate.toISOString(),
        finishedAt: finishedDate.toISOString(),
        durationMs: Math.max(
          0,
          finishedDate.getTime() - params.startedDate.getTime(),
        ),
        summary: {
          skipReason: lockOutcome.reason,
        },
      };
    }

    return {
      jobName: params.jobName,
      workerId: params.workerId,
      executionStatus: 'COMPLETED',
      fenceToken: lockOutcome.fenceToken,
      startedAt: params.startedDate.toISOString(),
      finishedAt: lockOutcome.result.finishedDate.toISOString(),
      durationMs: lockOutcome.result.durationMs,
      summary: lockOutcome.result.summary,
    };
  }

  private async dispatchJobHandler(params: {
    jobName: BillingBackgroundJobName;
    workerId: string;
    effectiveNow: Date;
    limit: number;
    leaseDurationSeconds: number;
    minAgeSeconds: number;
    fenceToken: number;
  }): Promise<Record<string, unknown>> {
    switch (params.jobName) {
      case 'SUBSCRIPTION_RENEWAL_REMINDER': {
        const res =
          await this.subscriptionService.runSubscriptionRenewalReminderCycle({
            nowIso: params.effectiveNow.toISOString(),
            limit: params.limit,
          });
        return {
          executedAt: res.executedAt,
          reminderDaysBefore: res.reminderDaysBefore,
          scannedCount: res.scannedCount,
          sentCount: res.sentCount,
          skippedCount: res.skippedCount,
          failedCount: res.failedCount,
        };
      }

      case 'SUBSCRIPTION_EXPIRY_DOWNGRADE': {
        const res =
          await this.subscriptionService.runSubscriptionExpiryDowngradeCycle({
            nowIso: params.effectiveNow.toISOString(),
            limit: params.limit,
          });
        return {
          executedAt: res.executedAt,
          scannedCount: res.scannedCount,
          downgradedCount: res.downgradedCount,
          pendingSyncCount: res.pendingSyncCount,
          skippedCount: res.skippedCount,
          failedCount: res.failedCount,
        };
      }

      case 'SUBSCRIPTION_LIFECYCLE': {
        const res =
          await this.subscriptionService.runSubscriptionLifecycleCycle({
            nowIso: params.effectiveNow.toISOString(),
            limit: params.limit,
          });
        return {
          executedAt: res.executedAt,
          remindersSentCount: res.reminders.sentCount,
          remindersSkippedCount: res.reminders.skippedCount,
          remindersFailedCount: res.reminders.failedCount,
          expiredDowngradedCount: res.expirations.downgradedCount,
          expiredPendingSyncCount: res.expirations.pendingSyncCount,
          expiredFailedCount: res.expirations.failedCount,
        };
      }

      case 'WITHDRAWAL_AUTO_REJECT': {
        const res = await this.walletService.runPendingWithdrawalAutoRejectJob({
          workerId: params.workerId,
          asOf: params.effectiveNow.toISOString(),
          batchSize: params.limit,
          leaseDurationSeconds: params.leaseDurationSeconds,
        });
        return {
          status: res.status,
          policyConfigured: res.policyConfigured,
          candidateCount: res.candidateCount,
          updatedCount: res.updatedCount,
          autoRejectedIds: res.autoRejectedIds,
          skippedRaceOrAlreadyProcessedCount:
            res.skippedRaceOrAlreadyProcessedCount,
          alertsCount: res.alerts.length,
        };
      }

      case 'PAYMENT_RECONCILIATION': {
        return this.executePaymentReconciliationBatch({
          now: params.effectiveNow,
          limit: params.limit,
          minAgeSeconds: params.minAgeSeconds,
          onlyPastExpiresAt: false,
          allowExpirePastDeadline: false,
          sourceJob: 'PAYMENT_RECONCILIATION_JOB',
        });
      }

      case 'PAYOUT_RECONCILIATION': {
        const res = await this.walletService.reconcilePendingPayosPayouts({
          workerId: params.workerId,
          batchSize: params.limit,
          leaseDurationSeconds: params.leaseDurationSeconds,
        });
        return {
          evaluatedAt: res.evaluatedAt,
          configured: res.configured,
          inquiredCount: res.inquiredCount,
          settledPaidCount: res.settledPaidCount,
          failedRefundedCount: res.failedRefundedCount,
          stillProcessingCount: res.stillProcessingCount,
          dispatchedApprovedCount: res.dispatchedApprovedCount,
          errorCount: res.errorCount,
        };
      }

      case 'STUCK_PENDING': {
        const paymentSweep = await this.executePaymentReconciliationBatch({
          now: params.effectiveNow,
          limit: params.limit,
          minAgeSeconds: 0,
          onlyPastExpiresAt: true,
          allowExpirePastDeadline: true,
          sourceJob: 'STUCK_PENDING_JOB',
        });

        const uncertainCutoff = new Date(
          params.effectiveNow.getTime() - 30 * 60 * 1000,
        );
        const uncertainWithdrawals =
          await this.jobsRepo.findUncertainPayoutWithdrawalsForAlert(
            this.dataSource.manager,
            {
              updatedBefore: uncertainCutoff,
              limit: params.limit,
            },
          );

        if (uncertainWithdrawals.length > 0) {
          this.structuredLogger.warn(
            'STUCK_PROCESSING_PAYOUT_MANUAL_REVIEW_ALERT',
            {
              count: uncertainWithdrawals.length,
              withdrawalIds: uncertainWithdrawals.map((w) => w.id),
              note: 'PROCESSING_PAYOUT withdrawals are NEVER auto-unlocked until payOS confirms FAILED/CANCELLED.',
            },
          );
        }

        return {
          ...paymentSweep,
          uncertainProcessingPayoutAlertsCount: uncertainWithdrawals.length,
          uncertainProcessingPayoutIds: uncertainWithdrawals.map((w) => w.id),
        };
      }

      case 'OUTBOX_RETRY_SYNC': {
        const res = await this.durableOutbox.dispatchDueOutboxEvents({
          workerId: params.workerId,
          batchSize: params.limit,
          leaseDurationMs: params.leaseDurationSeconds * 1000,
          now: params.effectiveNow,
        });
        return {
          claimedCount: res.claimedCount,
          publishedCount: res.publishedCount,
          retryScheduledCount: res.retryScheduledCount,
          deadNonRetryable4xxCount: res.deadNonRetryable4xxCount,
          deadMaxRetriesCount: res.deadMaxRetriesCount,
          deadContractUnsupportedCount: res.deadContractUnsupportedCount,
        };
      }
    }
  }

  private async executePaymentReconciliationBatch(params: {
    now: Date;
    limit: number;
    minAgeSeconds: number;
    onlyPastExpiresAt: boolean;
    allowExpirePastDeadline: boolean;
    sourceJob: string;
  }): Promise<Record<string, unknown>> {
    const createdBefore = new Date(
      params.now.getTime() - params.minAgeSeconds * 1000,
    );
    const candidates = await this.jobsRepo.findPendingPaymentsForReconciliation(
      this.dataSource.manager,
      {
        createdBefore,
        onlyPastExpiresAt: params.onlyPastExpiresAt,
        now: params.now,
        limit: params.limit,
      },
    );

    let activatedPaidCount = 0;
    let markedTerminalCount = 0;
    let expiredPastDeadlineCount = 0;
    let keptPendingUnavailableCount = 0;
    let keptPendingNotDueCount = 0;
    let conflictRecordedCount = 0;
    let skippedAlreadyTerminalCount = 0;
    const processedOrderCodes: string[] = [];

    for (const candidate of candidates) {
      if (this.monitoring.isShuttingDown()) {
        break;
      }

      const itemRes =
        await this.subscriptionService.reconcileSinglePendingPayment(
          candidate.order_code,
          {
            sourceJob: params.sourceJob,
            allowExpirePastDeadline: params.allowExpirePastDeadline,
            now: params.now,
          },
        );
      processedOrderCodes.push(candidate.order_code);

      switch (itemRes.outcome) {
        case 'ACTIVATED_PAID':
          activatedPaidCount += 1;
          this.monitoring.increment('paymentReconciledPaidTotal');
          break;
        case 'MARKED_TERMINAL_FROM_PROVIDER':
          markedTerminalCount += 1;
          this.monitoring.increment('paymentReconciledExpiredTotal');
          break;
        case 'EXPIRED_PAST_DEADLINE':
          expiredPastDeadlineCount += 1;
          this.monitoring.increment('paymentReconciledExpiredTotal');
          break;
        case 'KEPT_PENDING_PROVIDER_UNAVAILABLE':
          keptPendingUnavailableCount += 1;
          break;
        case 'CONFLICT_RECORDED':
          conflictRecordedCount += 1;
          this.monitoring.increment('paymentReconciliationConflictTotal');
          break;
        case 'SKIPPED_ALREADY_TERMINAL_OR_PAID':
          skippedAlreadyTerminalCount += 1;
          break;
        default:
          keptPendingNotDueCount += 1;
          break;
      }
    }

    return {
      scannedPendingCount: candidates.length,
      processedCount: processedOrderCodes.length,
      activatedPaidCount,
      markedTerminalCount,
      expiredPastDeadlineCount,
      keptPendingUnavailableCount,
      keptPendingNotDueCount,
      conflictRecordedCount,
      skippedAlreadyTerminalCount,
      processedOrderCodes,
    };
  }
}
