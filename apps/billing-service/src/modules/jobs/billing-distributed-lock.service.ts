import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BillingStructuredLogger } from '../../common/utils/structured-logger.util';
import { BillingMonitoringService } from '../integration/billing-monitoring.service';
import { BillingJobsRepository } from './billing-jobs.repository';

export type DistributedLockExecutionResult<T> =
  | {
      acquired: true;
      fenceToken: number;
      result: T;
    }
  | {
      acquired: false;
      reason: 'IN_PROCESS_LOCK_HELD' | 'DB_LEASE_HELD_BY_ACTIVE_WORKER';
      fenceToken: null;
    };

@Injectable()
export class BillingDistributedLockService {
  private readonly structuredLogger = new BillingStructuredLogger(
    BillingDistributedLockService.name,
  );
  private readonly inProcessActiveJobs = new Set<string>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly jobsRepo: BillingJobsRepository,
    private readonly monitoring: BillingMonitoringService,
  ) {}

  isLockedInProcess(jobName: string): boolean {
    return this.inProcessActiveJobs.has(jobName);
  }

  async executeWithJobLock<T>(params: {
    jobName: string;
    workerId: string;
    leaseDurationSeconds: number;
    now?: Date;
    metadata?: Record<string, unknown>;
    work: (fenceToken: number) => Promise<T>;
  }): Promise<DistributedLockExecutionResult<T>> {
    const normalizedJobName = params.jobName.trim().toUpperCase();
    if (this.inProcessActiveJobs.has(normalizedJobName)) {
      this.monitoring.increment('jobLockSkippedTotal');
      this.structuredLogger.warn('JOB_SKIPPED_IN_PROCESS_LOCK_HELD', {
        jobName: normalizedJobName,
        workerId: params.workerId,
      });
      return {
        acquired: false,
        reason: 'IN_PROCESS_LOCK_HELD',
        fenceToken: null,
      };
    }

    this.inProcessActiveJobs.add(normalizedJobName);
    const acquireTime = params.now ?? new Date();
    const lockedUntil = new Date(
      acquireTime.getTime() + Math.max(5, params.leaseDurationSeconds) * 1000,
    );

    let fenceToken: number | null = null;
    try {
      const dbLease = await this.jobsRepo.acquireJobLock(
        this.dataSource.manager,
        {
          jobName: normalizedJobName,
          workerId: params.workerId,
          now: acquireTime,
          lockedUntil,
          metadata: params.metadata,
        },
      );

      if (!dbLease.acquired || dbLease.fenceToken === null) {
        this.monitoring.increment('jobLockSkippedTotal');
        this.structuredLogger.warn('JOB_SKIPPED_DB_LEASE_HELD', {
          jobName: normalizedJobName,
          workerId: params.workerId,
        });
        return {
          acquired: false,
          reason: 'DB_LEASE_HELD_BY_ACTIVE_WORKER',
          fenceToken: null,
        };
      }

      fenceToken = dbLease.fenceToken;
      let lastStatus = 'COMPLETED';
      try {
        const result = await params.work(fenceToken);
        return {
          acquired: true,
          fenceToken,
          result,
        };
      } catch (error: unknown) {
        lastStatus = 'FAILED';
        throw error;
      } finally {
        const releaseNow = new Date();
        try {
          await this.jobsRepo.releaseJobLock(this.dataSource.manager, {
            jobName: normalizedJobName,
            workerId: params.workerId,
            fenceToken,
            now: releaseNow,
            lastStatus,
          });
        } catch (releaseErr: unknown) {
          this.structuredLogger.error('JOB_LOCK_RELEASE_ERROR', {
            jobName: normalizedJobName,
            workerId: params.workerId,
            fenceToken,
            error:
              releaseErr instanceof Error
                ? releaseErr.message
                : 'release failed',
          });
        }
      }
    } finally {
      this.inProcessActiveJobs.delete(normalizedJobName);
    }
  }
}
