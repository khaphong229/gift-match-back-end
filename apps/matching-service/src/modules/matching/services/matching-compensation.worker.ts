import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import { MatchingConfig } from '../../../config/matching-config.type';
import { MatchingSessionEntity } from '../entities/matching-session.entity';

export interface CompensationReconciliationItem {
  sessionId: string;
  userId: number;
  outcome: 'REFUNDED' | 'RETRY_LATER';
  errorMessage?: string;
}

export interface CompensationReconciliationSummary {
  scanned: number;
  refunded: number;
  stillPending: number;
  items: CompensationReconciliationItem[];
}

@Injectable()
export class MatchingCompensationWorker
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(MatchingCompensationWorker.name);
  private pollTimer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(
    @InjectRepository(MatchingSessionEntity)
    private readonly sessionRepo: Repository<MatchingSessionEntity>,
    private readonly resilientHttp: ResilientHttpService,
    private readonly configService: ConfigService<MatchingConfig, true>,
  ) {}

  onModuleInit(): void {
    if (
      process.env.NODE_ENV === 'test' &&
      process.env.MATCHING_ENABLE_COMPENSATION_WORKER_IN_TEST !== 'true'
    ) {
      return;
    }

    const rawPollMs = Number(
      process.env.MATCHING_COMPENSATION_POLL_MS ?? 60000,
    );
    const pollMs =
      Number.isFinite(rawPollMs) && rawPollMs >= 5000 ? rawPollMs : 60000;

    this.pollTimer = setInterval(() => {
      void this.reconcilePendingCompensations().catch((error: unknown) => {
        this.logger.warn(
          `Periodic compensation reconciliation failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
    }, pollMs);
    this.pollTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async reconcilePendingCompensations(
    limit = 20,
  ): Promise<CompensationReconciliationSummary> {
    if (this.isRunning) {
      return { scanned: 0, refunded: 0, stillPending: 0, items: [] };
    }

    this.isRunning = true;
    try {
      const batchLimit = Math.min(Math.max(1, limit), 100);
      const pendingSessions = await this.sessionRepo.find({
        where: { status: 'PENDING_COMPENSATION' },
        order: { updatedAt: 'ASC' },
        take: batchLimit,
      });

      if (pendingSessions.length === 0) {
        return { scanned: 0, refunded: 0, stillPending: 0, items: [] };
      }

      const appConfig = this.configService.get('app', { infer: true });
      const billingUrl = appConfig.billingServiceUrl;
      const headers: Record<string, string> = {
        'x-internal-service-name': 'matching-service',
        ...(appConfig.billingInternalServiceToken
          ? {
              'x-internal-service-token': appConfig.billingInternalServiceToken,
            }
          : {}),
      };

      const items: CompensationReconciliationItem[] = [];
      let refunded = 0;
      let stillPending = 0;

      for (const session of pendingSessions) {
        const idempotencyKey = `refund-saga-match-${session.id}`;
        try {
          await this.resilientHttp.request({
            serviceName: 'billing-service',
            url: `${billingUrl}/api/v1/wallet/refund`,
            method: 'POST',
            headers,
            body: {
              userId: session.userId,
              amount: 10,
              refId: session.id,
              idempotencyKey,
            },
            timeoutMs: appConfig.httpTimeoutMs,
            maxRetries: 1,
          });

          session.status = 'FAILED_COMPENSATED';
          session.errorReason = 'RECONCILED_REFUND_SUCCESS';
          await this.sessionRepo.save(session);

          refunded += 1;
          items.push({
            sessionId: session.id,
            userId: session.userId,
            outcome: 'REFUNDED',
          });
          this.logger.log(
            `[Compensation Reconciled] Refunded 10 Coin for session ${session.id} -> FAILED_COMPENSATED`,
          );
        } catch (error: unknown) {
          const message =
            error instanceof Error ? error.message : 'REFUND_RETRY_FAILED';
          stillPending += 1;
          items.push({
            sessionId: session.id,
            userId: session.userId,
            outcome: 'RETRY_LATER',
            errorMessage: message,
          });
        }
      }

      return {
        scanned: pendingSessions.length,
        refunded,
        stillPending,
        items,
      };
    } finally {
      this.isRunning = false;
    }
  }
}
