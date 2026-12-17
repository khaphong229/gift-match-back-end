import { HttpException, Injectable, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  getServiceUrl,
  RABBITMQ_ROUTING_KEYS,
  RabbitMqClientService,
  ResilientHttpService,
} from '@app/common';
import { getCurrentAuditRequestId } from '../../common/utils/audit-request-context.util';
import { BillingStructuredLogger } from '../../common/utils/structured-logger.util';
import {
  BillingIntegrationRepository,
  DurableOutboxRow,
} from './billing-integration.repository';
import { BillingMonitoringService } from './billing-monitoring.service';

export const OUTBOX_RETRY_SCHEDULE_MS = [
  30_000, 120_000, 600_000, 1_800_000,
] as const;

export function computeOutboxBackoffMs(attempt: number): number {
  const index = Math.min(
    Math.max(0, attempt - 1),
    OUTBOX_RETRY_SCHEDULE_MS.length - 1,
  );
  return OUTBOX_RETRY_SCHEDULE_MS[index];
}

export interface OutboxDispatchItemResult {
  id: string;
  dedupeKey: string | null;
  eventType: string;
  destination: string;
  outcome:
    | 'PUBLISHED'
    | 'RETRY_SCHEDULED_5XX'
    | 'DEAD_NON_RETRYABLE_4XX'
    | 'DEAD_MAX_RETRIES_EXCEEDED'
    | 'DEAD_CONTRACT_NOT_SUPPORTED';
  attempts: number;
  httpStatus: number | null;
  nextRetryAt: string | null;
  errorMessage: string | null;
}

export interface OutboxDispatchBatchResult {
  workerId: string;
  executedAt: string;
  claimedCount: number;
  publishedCount: number;
  retryScheduledCount: number;
  deadNonRetryable4xxCount: number;
  deadMaxRetriesCount: number;
  deadContractUnsupportedCount: number;
  items: OutboxDispatchItemResult[];
}

@Injectable()
export class DurableOutboxService {
  private readonly structuredLogger = new BillingStructuredLogger(
    DurableOutboxService.name,
  );

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly integrationRepo: BillingIntegrationRepository,
    private readonly resilientHttp: ResilientHttpService,
    private readonly monitoring: BillingMonitoringService,
    @Optional() private readonly rabbitMq?: RabbitMqClientService,
  ) {}

  async enqueueSvc1TierSyncInTransaction(
    manager: EntityManager,
    params: {
      subscriptionId: number;
      paymentId?: string | null;
      orderCode: string;
      userId: number;
      tier: 'FREE' | 'PLUS' | 'PRO';
      maxRecipientsQuota: number;
      maxAttempts?: number;
      now?: Date;
    },
  ): Promise<DurableOutboxRow> {
    const requestId = getCurrentAuditRequestId();
    const dedupeKey = `svc1-tier-sync:${params.orderCode}`;
    return this.integrationRepo.enqueueDurableOutboxEvent(manager, {
      aggregateType: 'USER_SUBSCRIPTION',
      aggregateId: String(params.subscriptionId),
      eventType: 'SVC1_SUBSCRIPTION_TIER_SYNC',
      destination: 'user-service',
      dedupeKey,
      maxAttempts: params.maxAttempts ?? 4,
      requestId,
      now: params.now ?? new Date(),
      headers: {
        'x-idempotency-key': dedupeKey,
        ...(requestId ? { 'x-request-id': requestId } : {}),
      },
      payload: {
        orderCode: params.orderCode,
        paymentId: params.paymentId ?? null,
        subscriptionId: params.subscriptionId,
        userId: params.userId,
        tier: params.tier,
        maxRecipientsQuota: params.maxRecipientsQuota,
      },
    });
  }

  async enqueueSvc4NotificationInTransaction(
    manager: EntityManager,
    params: {
      aggregateType: string;
      aggregateId: string;
      dedupeKey: string;
      userId: number;
      notificationType: string;
      title: string;
      body: string;
      maxAttempts?: number;
      now?: Date;
    },
  ): Promise<{
    enqueued: boolean;
    contractSupported: boolean;
    outboxRow: DurableOutboxRow | null;
  }> {
    if (!this.monitoring.isSvc4NotificationContractEnabled()) {
      this.structuredLogger.info('OUTBOX_SVC4_SKIPPED_CONTRACT_DISABLED', {
        dedupeKey: params.dedupeKey,
        userId: params.userId,
        notificationType: params.notificationType,
      });
      return {
        enqueued: false,
        contractSupported: false,
        outboxRow: null,
      };
    }

    const requestId = getCurrentAuditRequestId();
    const row = await this.integrationRepo.enqueueDurableOutboxEvent(manager, {
      aggregateType: params.aggregateType,
      aggregateId: params.aggregateId,
      eventType: 'SVC4_BILLING_NOTIFICATION',
      destination: 'reminder-service',
      dedupeKey: params.dedupeKey,
      maxAttempts: params.maxAttempts ?? 4,
      requestId,
      now: params.now ?? new Date(),
      headers: {
        'x-idempotency-key': params.dedupeKey,
        ...(requestId ? { 'x-request-id': requestId } : {}),
      },
      payload: {
        userId: params.userId,
        notificationType: params.notificationType,
        title: params.title,
        body: params.body,
      },
    });

    return {
      enqueued: true,
      contractSupported: true,
      outboxRow: row,
    };
  }

  /**
   * Worker phát đi các sự kiện `outbox_event` đến hạn (`PENDING` / `FAILED` với `next_retry_at <= now`):
   * - Dùng `ResilientHttpService` cho mọi HTTP liên service (`maxRetries: 1`, `timeoutMs: 1500`).
   * - Lỗi `4xx`: KHÔNG retry ở cả HTTP client lẫn Outbox Worker, không tăng Circuit Breaker; chuyển ngay sang `DEAD` + `billing_failed_event_queue` (`NON_RETRYABLE_4XX`) + ghi `billing_audit_log`.
   * - Lỗi `5xx` / timeout / mạng: retry hữu hạn theo lịch `OUTBOX_RETRY_SCHEDULE_MS` với `next_retry_at`; vượt `max_attempts` chuyển sang `DEAD` + `billing_failed_event_queue` (`MAX_RETRIES_EXCEEDED`) + ghi `billing_audit_log`.
   */
  async dispatchDueOutboxEvents(options?: {
    workerId?: string;
    batchSize?: number;
    leaseDurationMs?: number;
    now?: Date;
  }): Promise<OutboxDispatchBatchResult> {
    const now = options?.now ?? new Date();
    const workerId =
      options?.workerId?.trim() || `billing-outbox-worker-${process.pid}`;
    const batchSize = Math.min(Math.max(options?.batchSize ?? 25, 1), 100);
    const leaseDurationMs = Math.max(options?.leaseDurationMs ?? 60_000, 5_000);

    const claimed = await this.dataSource.transaction((manager) =>
      this.integrationRepo.claimDueOutboxEvents(manager, {
        workerId,
        now,
        leaseDurationMs,
        batchSize,
      }),
    );

    const items: OutboxDispatchItemResult[] = [];
    let publishedCount = 0;
    let retryScheduledCount = 0;
    let deadNonRetryable4xxCount = 0;
    let deadMaxRetriesCount = 0;
    let deadContractUnsupportedCount = 0;

    for (const event of claimed) {
      const itemResult = await this.dispatchSingleClaimedEvent(event, now);
      items.push(itemResult);
      switch (itemResult.outcome) {
        case 'PUBLISHED':
          publishedCount += 1;
          break;
        case 'RETRY_SCHEDULED_5XX':
          retryScheduledCount += 1;
          break;
        case 'DEAD_NON_RETRYABLE_4XX':
          deadNonRetryable4xxCount += 1;
          break;
        case 'DEAD_MAX_RETRIES_EXCEEDED':
          deadMaxRetriesCount += 1;
          break;
        case 'DEAD_CONTRACT_NOT_SUPPORTED':
          deadContractUnsupportedCount += 1;
          break;
      }
    }

    return {
      workerId,
      executedAt: now.toISOString(),
      claimedCount: claimed.length,
      publishedCount,
      retryScheduledCount,
      deadNonRetryable4xxCount,
      deadMaxRetriesCount,
      deadContractUnsupportedCount,
      items,
    };
  }

  private async dispatchSingleClaimedEvent(
    event: DurableOutboxRow,
    now: Date,
  ): Promise<OutboxDispatchItemResult> {
    const currentAttempts = Math.max(0, Number(event.attempts ?? 0));
    const nextAttempt = currentAttempts + 1;
    const maxAttempts = Math.max(1, Number(event.max_attempts ?? 4));
    const requestId = event.request_id ?? getCurrentAuditRequestId();
    const dedupeKey = event.dedupe_key ?? `outbox:${event.id}`;

    // Kiểm tra hợp đồng đích trước khi gọi mạng
    if (
      (event.destination === 'reminder-service' ||
        event.event_type === 'SVC4_BILLING_NOTIFICATION') &&
      !this.monitoring.isSvc4NotificationContractEnabled()
    ) {
      const msg =
        'SVC-4 (reminder-service) chưa công bố endpoint internal notification; tạm giữ ở trạng thái CONTRACT_NOT_SUPPORTED.';
      await this.dataSource.transaction(async (manager) => {
        await this.integrationRepo.markOutboxDead(manager, {
          id: event.id,
          attempts: nextAttempt,
          statusCode: null,
          failureCategory: 'CONTRACT_NOT_SUPPORTED',
          errorMessage: msg,
          now,
        });
        await this.integrationRepo.upsertFailedEventQueue(manager, {
          queueChannel: 'OUTBOX',
          sourceOrDestination: event.destination,
          eventType: event.event_type,
          dedupeKey,
          originRecordId: event.id,
          payload: event.payload,
          errorCode: 'SVC4_NOTIFICATION_CONTRACT_NOT_SUPPORTED',
          errorMessage: msg,
          attempts: nextAttempt,
          failureCategory: 'CONTRACT_NOT_SUPPORTED',
          requestId,
          quarantinedAt: now,
        });
        await this.integrationRepo.insertSystemAuditLog(manager, {
          actorId: 'DURABLE_OUTBOX_WORKER',
          action: 'OUTBOX_EVENT_DEAD_CONTRACT_UNSUPPORTED',
          entityType: 'OUTBOX_EVENT',
          entityId: event.id,
          afterData: {
            destination: event.destination,
            eventType: event.event_type,
            dedupeKey,
            failureCategory: 'CONTRACT_NOT_SUPPORTED',
          },
          requestId,
          createdAt: now,
        });
      });
      this.monitoring.increment('outboxDeadLetteredTotal');
      return {
        id: event.id,
        dedupeKey: event.dedupe_key,
        eventType: event.event_type,
        destination: event.destination,
        outcome: 'DEAD_CONTRACT_NOT_SUPPORTED',
        attempts: nextAttempt,
        httpStatus: null,
        nextRetryAt: null,
        errorMessage: msg,
      };
    }

    try {
      const publishedViaBroker = await this.tryPublishViaRabbitMq(
        event,
        dedupeKey,
        requestId,
        now,
      );
      if (!publishedViaBroker) {
        await this.performDownstreamHttpCall(event, dedupeKey, requestId);
      }

      await this.dataSource.transaction(async (manager) => {
        await this.integrationRepo.markOutboxPublished(manager, {
          id: event.id,
          attempts: nextAttempt,
          statusCode: 200,
          publishedAt: now,
        });

        if (event.event_type === 'SVC1_SUBSCRIPTION_TIER_SYNC') {
          const rawPaymentId =
            typeof event.payload.paymentId === 'string'
              ? event.payload.paymentId
              : null;
          const rawOrderCode =
            typeof event.payload.orderCode === 'string'
              ? event.payload.orderCode
              : null;
          const rawSubId =
            event.payload.subscriptionId !== undefined &&
            event.payload.subscriptionId !== null
              ? Number(event.payload.subscriptionId)
              : Number(event.aggregate_id);
          await this.integrationRepo.markPaymentAndSubscriptionSyncedFromOutbox(
            manager,
            {
              paymentId: rawPaymentId,
              orderCode: rawOrderCode,
              subscriptionId: Number.isFinite(rawSubId) ? rawSubId : null,
              syncedAt: now,
            },
          );
        }
      });

      this.monitoring.increment('outboxPublishedTotal');
      this.structuredLogger.info(
        'OUTBOX_EVENT_PUBLISHED',
        {
          outboxId: event.id,
          dedupeKey,
          eventType: event.event_type,
          destination: event.destination,
          attempts: nextAttempt,
        },
        { requestId },
      );

      return {
        id: event.id,
        dedupeKey: event.dedupe_key,
        eventType: event.event_type,
        destination: event.destination,
        outcome: 'PUBLISHED',
        attempts: nextAttempt,
        httpStatus: 200,
        nextRetryAt: null,
        errorMessage: null,
      };
    } catch (error: unknown) {
      const extractedStatus = this.extractHttpStatus(error);
      const isNonRetryable4xx =
        extractedStatus !== null &&
        extractedStatus >= 400 &&
        extractedStatus < 500;
      const errorMessage =
        error instanceof Error ? error.message : 'OUTBOX_DISPATCH_FAILED';

      if (isNonRetryable4xx) {
        await this.dataSource.transaction(async (manager) => {
          await this.integrationRepo.markOutboxDead(manager, {
            id: event.id,
            attempts: nextAttempt,
            statusCode: extractedStatus,
            failureCategory: 'NON_RETRYABLE_4XX',
            errorMessage,
            now,
          });
          await this.integrationRepo.upsertFailedEventQueue(manager, {
            queueChannel: 'OUTBOX',
            sourceOrDestination: event.destination,
            eventType: event.event_type,
            dedupeKey,
            originRecordId: event.id,
            payload: event.payload,
            errorCode: `DOWNSTREAM_4XX_${extractedStatus}`,
            errorMessage,
            httpStatus: extractedStatus,
            attempts: nextAttempt,
            failureCategory: 'NON_RETRYABLE_4XX',
            requestId,
            quarantinedAt: now,
          });
          await this.integrationRepo.insertSystemAuditLog(manager, {
            actorId: 'DURABLE_OUTBOX_WORKER',
            action: 'OUTBOX_EVENT_DEAD_NON_RETRYABLE_4XX',
            entityType: 'OUTBOX_EVENT',
            entityId: event.id,
            afterData: {
              dedupeKey,
              destination: event.destination,
              httpStatus: extractedStatus,
              attempts: nextAttempt,
              failureCategory: 'NON_RETRYABLE_4XX',
            },
            requestId,
            createdAt: now,
          });
        });

        this.monitoring.increment('outboxNonRetryable4xxTotal');
        this.monitoring.increment('outboxDeadLetteredTotal');
        this.structuredLogger.error(
          'OUTBOX_EVENT_DEAD_4XX_NO_RETRY',
          {
            outboxId: event.id,
            dedupeKey,
            destination: event.destination,
            httpStatus: extractedStatus,
            attempts: nextAttempt,
            error: errorMessage,
          },
          { requestId },
        );

        return {
          id: event.id,
          dedupeKey: event.dedupe_key,
          eventType: event.event_type,
          destination: event.destination,
          outcome: 'DEAD_NON_RETRYABLE_4XX',
          attempts: nextAttempt,
          httpStatus: extractedStatus,
          nextRetryAt: null,
          errorMessage,
        };
      }

      if (nextAttempt >= maxAttempts) {
        await this.dataSource.transaction(async (manager) => {
          await this.integrationRepo.markOutboxDead(manager, {
            id: event.id,
            attempts: nextAttempt,
            statusCode: extractedStatus ?? 503,
            failureCategory: 'MAX_RETRIES_EXCEEDED',
            errorMessage,
            now,
          });
          await this.integrationRepo.upsertFailedEventQueue(manager, {
            queueChannel: 'OUTBOX',
            sourceOrDestination: event.destination,
            eventType: event.event_type,
            dedupeKey,
            originRecordId: event.id,
            payload: event.payload,
            errorCode: 'OUTBOX_MAX_RETRIES_EXCEEDED',
            errorMessage,
            httpStatus: extractedStatus ?? 503,
            attempts: nextAttempt,
            failureCategory: 'MAX_RETRIES_EXCEEDED',
            requestId,
            quarantinedAt: now,
          });
          await this.integrationRepo.insertSystemAuditLog(manager, {
            actorId: 'DURABLE_OUTBOX_WORKER',
            action: 'OUTBOX_EVENT_DEAD_MAX_RETRIES',
            entityType: 'OUTBOX_EVENT',
            entityId: event.id,
            afterData: {
              dedupeKey,
              destination: event.destination,
              attempts: nextAttempt,
              maxAttempts,
              failureCategory: 'MAX_RETRIES_EXCEEDED',
            },
            requestId,
            createdAt: now,
          });
        });

        this.monitoring.increment('outboxDeadLetteredTotal');
        this.structuredLogger.error(
          'OUTBOX_EVENT_DEAD_MAX_RETRIES',
          {
            outboxId: event.id,
            dedupeKey,
            destination: event.destination,
            attempts: nextAttempt,
            maxAttempts,
            error: errorMessage,
          },
          { requestId },
        );

        return {
          id: event.id,
          dedupeKey: event.dedupe_key,
          eventType: event.event_type,
          destination: event.destination,
          outcome: 'DEAD_MAX_RETRIES_EXCEEDED',
          attempts: nextAttempt,
          httpStatus: extractedStatus ?? 503,
          nextRetryAt: null,
          errorMessage,
        };
      }

      const backoffMs = computeOutboxBackoffMs(nextAttempt);
      const nextRetryAt = new Date(now.getTime() + backoffMs);

      await this.dataSource.transaction(async (manager) => {
        await this.integrationRepo.markOutboxRetryScheduled(manager, {
          id: event.id,
          attempts: nextAttempt,
          nextRetryAt,
          statusCode: extractedStatus ?? 503,
          failureCategory: 'TRANSIENT_5XX_OR_NETWORK',
          errorMessage,
          now,
        });
        await this.integrationRepo.insertSystemAuditLog(manager, {
          actorId: 'DURABLE_OUTBOX_WORKER',
          action: 'OUTBOX_EVENT_RETRY_SCHEDULED',
          entityType: 'OUTBOX_EVENT',
          entityId: event.id,
          afterData: {
            dedupeKey,
            destination: event.destination,
            attempts: nextAttempt,
            maxAttempts,
            nextRetryAt: nextRetryAt.toISOString(),
          },
          requestId,
          createdAt: now,
        });
      });

      this.monitoring.increment('outboxRetryScheduledTotal');
      this.structuredLogger.warn(
        'OUTBOX_EVENT_RETRY_SCHEDULED_5XX',
        {
          outboxId: event.id,
          dedupeKey,
          destination: event.destination,
          attempts: nextAttempt,
          maxAttempts,
          nextRetryAt: nextRetryAt.toISOString(),
          error: errorMessage,
        },
        { requestId },
      );

      return {
        id: event.id,
        dedupeKey: event.dedupe_key,
        eventType: event.event_type,
        destination: event.destination,
        outcome: 'RETRY_SCHEDULED_5XX',
        attempts: nextAttempt,
        httpStatus: extractedStatus ?? 503,
        nextRetryAt: nextRetryAt.toISOString(),
        errorMessage,
      };
    }
  }

  private async tryPublishViaRabbitMq(
    event: DurableOutboxRow,
    dedupeKey: string,
    requestId: string | null,
    now: Date,
  ): Promise<boolean> {
    if (!this.rabbitMq?.isConnected()) {
      return false;
    }

    let routingKey: string | null = null;
    if (
      event.event_type === 'SVC1_SUBSCRIPTION_TIER_SYNC' ||
      event.destination === 'user-service'
    ) {
      routingKey = RABBITMQ_ROUTING_KEYS.SUBSCRIPTION_TIER_SYNC;
    } else if (
      event.event_type === 'SVC4_BILLING_NOTIFICATION' ||
      event.destination === 'reminder-service'
    ) {
      routingKey = RABBITMQ_ROUTING_KEYS.BILLING_NOTIFICATION;
    }

    if (!routingKey) {
      return false;
    }

    return this.rabbitMq.publish(routingKey, {
      eventId: String(event.id),
      eventType: event.event_type,
      dedupeKey,
      correlationId: requestId,
      occurredAt: now.toISOString(),
      payload: event.payload,
    });
  }

  private async performDownstreamHttpCall(
    event: DurableOutboxRow,
    dedupeKey: string,
    requestId: string | null,
  ): Promise<void> {
    const outboundToken = process.env.BILLING_OUTBOUND_SERVICE_TOKEN?.trim();
    const commonHeaders: Record<string, string> = {
      'x-internal-service-name': 'billing-service',
      'x-idempotency-key': dedupeKey,
      ...(requestId ? { 'x-request-id': requestId } : {}),
      ...(outboundToken ? { 'x-internal-service-token': outboundToken } : {}),
    };

    if (
      event.event_type === 'SVC1_SUBSCRIPTION_TIER_SYNC' ||
      event.destination === 'user-service'
    ) {
      const userId = Number(event.payload.userId);
      const tier = String(event.payload.tier ?? 'FREE') as
        | 'FREE'
        | 'PLUS'
        | 'PRO';
      const maxRecipientsQuota = Number(event.payload.maxRecipientsQuota ?? 3);
      const baseUrl = getServiceUrl('user-service');

      await this.resilientHttp.request({
        serviceName: 'user-service',
        url: `${baseUrl}/api/v1/internal/users/${userId}/subscription-tier`,
        method: 'PATCH',
        headers: commonHeaders,
        body: {
          tier,
          maxRecipientsQuota,
        },
        timeoutMs: 1500,
        maxRetries: 1,
        retryDelayMs: 50,
      });
      return;
    }

    if (
      event.event_type === 'SVC4_BILLING_NOTIFICATION' ||
      event.destination === 'reminder-service'
    ) {
      const baseUrl = getServiceUrl('reminder-service');
      const notifyPath =
        process.env.BILLING_SVC4_NOTIFICATION_PATH?.trim() ||
        '/api/v1/internal/notifications';

      await this.resilientHttp.request({
        serviceName: 'reminder-service',
        url: `${baseUrl}${notifyPath}`,
        method: 'POST',
        headers: commonHeaders,
        body: event.payload,
        timeoutMs: 1500,
        maxRetries: 1,
        retryDelayMs: 50,
      });
      return;
    }

    throw new HttpException(
      {
        errorCode: 'UNSUPPORTED_OUTBOX_DESTINATION',
        message: `Đích outbox '${event.destination}' (${event.event_type}) không được hỗ trợ.`,
      },
      422,
    );
  }

  private extractHttpStatus(error: unknown): number | null {
    if (error instanceof HttpException) {
      const status = error.getStatus();
      const response = error.getResponse();
      if (
        typeof response === 'object' &&
        response !== null &&
        'status' in response &&
        typeof (response as { status?: unknown }).status === 'number'
      ) {
        return (response as { status: number }).status;
      }
      return status;
    }
    return null;
  }
}
