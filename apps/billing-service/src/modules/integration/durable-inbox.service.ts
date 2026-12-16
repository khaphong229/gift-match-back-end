import { createHash } from 'node:crypto';
import {
  ConflictException,
  HttpException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { RabbitMqClientService } from '@app/common';
import { redactAdminSensitiveData } from '../../common/utils/admin-redaction.util';
import { getCurrentAuditRequestId } from '../../common/utils/audit-request-context.util';
import { BillingStructuredLogger } from '../../common/utils/structured-logger.util';
import { BillingIntegrationRepository } from './billing-integration.repository';
import { BillingMonitoringService } from './billing-monitoring.service';
import {
  AdminFailedEventListResponseDto,
  AdminListFailedEventsQueryDto,
  DurableInboxStatus,
  FailedEventCategory,
  FailedEventChannel,
} from './dto/billing-integration.dto';

const INBOX_RETRY_DELAYS_MS = [15_000, 60_000, 300_000, 900_000] as const;

export function canonicalizeForHash(value: unknown): string {
  if (value === null || value === undefined) {
    return 'null';
  }
  if (typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeForHash(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalizeForHash(v)}`)
    .join(',')}}`;
}

export function sha256HexDigest(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function computeInboxEventFingerprint(
  source: string,
  messageId: string,
  payload: Record<string, unknown>,
): { payloadHash: string; eventFingerprint: string } {
  const canonicalPayload = canonicalizeForHash(payload);
  const payloadHash = sha256HexDigest(canonicalPayload);
  const eventFingerprint = sha256HexDigest(
    `${source.trim().toUpperCase()}|${messageId.trim()}|${payloadHash}`,
  );
  return { payloadHash, eventFingerprint };
}

export function computeInboxNextRetryAt(attempt: number, now: Date): Date {
  const idx = Math.min(
    Math.max(0, attempt - 1),
    INBOX_RETRY_DELAYS_MS.length - 1,
  );
  return new Date(now.getTime() + INBOX_RETRY_DELAYS_MS[idx]);
}

export interface ProcessInboundEventInput<T> {
  source: string;
  messageId: string;
  messageType: string;
  payload: Record<string, unknown>;
  signatureVerified?: boolean;
  maxAttempts?: number;
  now?: Date;
  handler: (manager: EntityManager) => Promise<T>;
}

export interface ProcessInboundEventResult<T> {
  deduplicated: boolean;
  status: DurableInboxStatus;
  inboxId: string | null;
  eventFingerprint: string;
  attempts: number;
  nextRetryAt: string | null;
  result?: T;
}

@Injectable()
export class DurableInboxService {
  private readonly structuredLogger = new BillingStructuredLogger(
    DurableInboxService.name,
  );

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly integrationRepo: BillingIntegrationRepository,
    private readonly monitoring: BillingMonitoringService,
    @Optional() private readonly rabbitMq?: RabbitMqClientService,
  ) {}

  async processInboundEvent<T>(
    input: ProcessInboundEventInput<T>,
  ): Promise<ProcessInboundEventResult<T>> {
    const source = input.source.trim().toUpperCase();
    const messageId = input.messageId.trim();
    const maxAttempts = Math.min(Math.max(input.maxAttempts ?? 4, 1), 10);
    const now = input.now ?? new Date();
    const requestId = getCurrentAuditRequestId();
    const redactedPayload = redactAdminSensitiveData(input.payload);
    const { payloadHash, eventFingerprint } = computeInboxEventFingerprint(
      source,
      messageId,
      redactedPayload,
    );

    const existing = await this.integrationRepo.findInboxBySourceAndMessageId(
      this.dataSource.manager,
      source,
      messageId,
    );

    if (existing) {
      if (
        (existing.event_fingerprint &&
          existing.event_fingerprint !== eventFingerprint) ||
        (existing.payload_hash && existing.payload_hash !== payloadHash)
      ) {
        this.monitoring.increment('inboxFailedTotal');
        this.structuredLogger.warn('INBOX_FINGERPRINT_CONFLICT', {
          source,
          messageId,
          existingStatus: existing.status,
        });
        throw new ConflictException({
          errorCode: 'INBOX_EVENT_FINGERPRINT_CONFLICT',
          message: `Sự kiện inbox (${source}, ${messageId}) đã tồn tại với fingerprint/payload khác.`,
        });
      }

      if (
        existing.status === 'PROCESSED' ||
        existing.status === 'IGNORED' ||
        existing.status === 'DEAD'
      ) {
        this.monitoring.increment('inboxDuplicateTotal');
        this.structuredLogger.info('INBOX_DUPLICATE_SKIPPED', {
          source,
          messageId,
          status: existing.status,
          eventFingerprint,
        });
        return {
          deduplicated: true,
          status: existing.status,
          inboxId: String(existing.id),
          eventFingerprint,
          attempts: Number(existing.attempts ?? 1),
          nextRetryAt: null,
        };
      }
    }

    const existingByFp = await this.integrationRepo.findInboxByFingerprint(
      this.dataSource.manager,
      eventFingerprint,
    );
    if (
      existingByFp &&
      (existingByFp.status === 'PROCESSED' || existingByFp.status === 'IGNORED')
    ) {
      this.monitoring.increment('inboxDuplicateTotal');
      this.structuredLogger.info('INBOX_FINGERPRINT_DUPLICATE_SKIPPED', {
        source,
        messageId,
        eventFingerprint,
      });
      return {
        deduplicated: true,
        status: existingByFp.status,
        inboxId: String(existingByFp.id),
        eventFingerprint,
        attempts: Number(existingByFp.attempts ?? 1),
        nextRetryAt: null,
      };
    }

    const nextAttemptNumber = existing ? Number(existing.attempts ?? 0) + 1 : 1;

    try {
      const txOutcome = await this.dataSource.transaction(async (manager) => {
        const recheck =
          await this.integrationRepo.findInboxBySourceAndMessageId(
            manager,
            source,
            messageId,
          );
        if (
          recheck &&
          (recheck.status === 'PROCESSED' || recheck.status === 'IGNORED')
        ) {
          return {
            deduplicated: true as const,
            inboxRow: recheck,
            handlerResult: undefined,
          };
        }

        const handlerResult = await input.handler(manager);
        const saved = await this.integrationRepo.upsertDurableInboxRecord(
          manager,
          {
            source,
            messageId,
            messageType: input.messageType,
            payloadHash,
            eventFingerprint,
            payload: redactedPayload,
            signatureVerified: Boolean(input.signatureVerified),
            status: 'PROCESSED',
            attempts: nextAttemptNumber,
            maxAttempts,
            nextRetryAt: null,
            lastError: null,
            requestId,
            now,
            processedAt: now,
          },
        );
        return {
          deduplicated: false as const,
          inboxRow: saved,
          handlerResult,
        };
      });

      if (txOutcome.deduplicated) {
        this.monitoring.increment('inboxDuplicateTotal');
        return {
          deduplicated: true,
          status: txOutcome.inboxRow.status,
          inboxId: String(txOutcome.inboxRow.id),
          eventFingerprint,
          attempts: Number(txOutcome.inboxRow.attempts ?? 1),
          nextRetryAt: null,
        };
      }

      this.monitoring.increment('inboxProcessedTotal');
      this.structuredLogger.info('INBOX_EVENT_PROCESSED', {
        source,
        messageId,
        messageType: input.messageType,
        eventFingerprint,
        attempts: nextAttemptNumber,
      });

      return {
        deduplicated: false,
        status: 'PROCESSED',
        inboxId: txOutcome.inboxRow ? String(txOutcome.inboxRow.id) : null,
        eventFingerprint,
        attempts: nextAttemptNumber,
        nextRetryAt: null,
        result: txOutcome.handlerResult,
      };
    } catch (error: unknown) {
      const httpStatus =
        error instanceof HttpException ? error.getStatus() : null;
      const isNonRetryable4xx =
        httpStatus !== null && httpStatus >= 400 && httpStatus < 500;
      const errMessage =
        error instanceof Error ? error.message : 'INBOX_PROCESSING_ERROR';

      if (isNonRetryable4xx || nextAttemptNumber >= maxAttempts) {
        const failureCategory: FailedEventCategory = isNonRetryable4xx
          ? 'NON_RETRYABLE_4XX'
          : 'MAX_RETRIES_EXCEEDED';
        const deadRow = await this.integrationRepo.upsertDurableInboxRecord(
          this.dataSource.manager,
          {
            source,
            messageId,
            messageType: input.messageType,
            payloadHash,
            eventFingerprint,
            payload: redactedPayload,
            signatureVerified: Boolean(input.signatureVerified),
            status: 'DEAD',
            attempts: nextAttemptNumber,
            maxAttempts,
            nextRetryAt: null,
            lastError: errMessage,
            requestId,
            now,
            processedAt: null,
          },
        );
        await this.integrationRepo.upsertFailedEventQueue(
          this.dataSource.manager,
          {
            queueChannel: 'INBOX',
            sourceOrDestination: source,
            eventType: input.messageType,
            dedupeKey: `inbox:${source}:${messageId}`,
            originRecordId: deadRow ? String(deadRow.id) : null,
            payload: redactedPayload,
            errorCode: isNonRetryable4xx
              ? `INBOX_4XX_${httpStatus}`
              : 'INBOX_MAX_RETRIES_EXCEEDED',
            errorMessage: errMessage,
            httpStatus,
            attempts: nextAttemptNumber,
            failureCategory,
            requestId,
            quarantinedAt: now,
          },
        );
        await this.integrationRepo.insertSystemAuditLog(
          this.dataSource.manager,
          {
            actorId: 'DURABLE_INBOX_WORKER',
            action: 'INBOX_EVENT_QUARANTINED',
            entityType: 'INBOX_MESSAGE',
            entityId: `${source}:${messageId}`,
            afterData: {
              status: 'DEAD',
              failureCategory,
              attempts: nextAttemptNumber,
              httpStatus,
            },
            requestId,
            createdAt: now,
          },
        );
        this.monitoring.increment('inboxDeadLetteredTotal');
        this.structuredLogger.error('INBOX_EVENT_DEAD_QUARANTINED', {
          source,
          messageId,
          failureCategory,
          attempts: nextAttemptNumber,
          httpStatus,
          error: errMessage,
        });
      } else {
        const nextRetryAt = computeInboxNextRetryAt(nextAttemptNumber, now);
        await this.integrationRepo.upsertDurableInboxRecord(
          this.dataSource.manager,
          {
            source,
            messageId,
            messageType: input.messageType,
            payloadHash,
            eventFingerprint,
            payload: redactedPayload,
            signatureVerified: Boolean(input.signatureVerified),
            status: 'FAILED',
            attempts: nextAttemptNumber,
            maxAttempts,
            nextRetryAt,
            lastError: errMessage,
            requestId,
            now,
            processedAt: null,
          },
        );
        this.monitoring.increment('inboxFailedTotal');
        this.structuredLogger.warn('INBOX_EVENT_RETRY_SCHEDULED', {
          source,
          messageId,
          attempts: nextAttemptNumber,
          maxAttempts,
          nextRetryAt: nextRetryAt.toISOString(),
          error: errMessage,
        });
      }

      throw error;
    }
  }

  /**
   * Ghi nhận đồng bộ bản ghi `inbox_message` (`PROCESSED`) bên trong transaction nghiệp vụ hiện hành
   * (dùng cho `handleReferralEligibleEvent`, `handleRecipientCompleted`, webhook).
   */
  async recordProcessedInTransaction(
    manager: EntityManager,
    params: {
      source: string;
      messageId: string;
      messageType: string;
      payload: Record<string, unknown>;
      signatureVerified?: boolean;
      replayed?: boolean;
      now?: Date;
    },
  ): Promise<void> {
    const redactedPayload = redactAdminSensitiveData(params.payload);
    const { payloadHash, eventFingerprint } = computeInboxEventFingerprint(
      params.source,
      params.messageId,
      redactedPayload,
    );
    await this.integrationRepo.upsertDurableInboxRecord(manager, {
      source: params.source.trim().toUpperCase(),
      messageId: params.messageId.trim(),
      messageType: params.messageType,
      payloadHash,
      eventFingerprint,
      payload: redactedPayload,
      signatureVerified: Boolean(params.signatureVerified),
      status: 'PROCESSED',
      attempts: 1,
      maxAttempts: 5,
      now: params.now ?? new Date(),
    });
    if (params.replayed) {
      this.monitoring.increment('inboxDuplicateTotal');
    } else {
      this.monitoring.increment('inboxProcessedTotal');
    }
  }

  /**
   * Ghi nhận bền vững sự kiện lỗi poison / không thể phục hồi vào `inbox_message` (`DEAD`)
   * và bảng `billing_failed_event_queue` (Persistent Failed-Event Queue).
   */
  async recordQuarantinedInboundEvent(params: {
    queueChannel?: FailedEventChannel;
    source: string;
    messageId: string;
    messageType: string;
    payload: Record<string, unknown>;
    errorCode: string;
    errorMessage: string;
    failureCategory: FailedEventCategory;
    now?: Date;
  }): Promise<void> {
    const now = params.now ?? new Date();
    const source = params.source.trim().toUpperCase();
    const messageId = params.messageId.trim();
    const redactedPayload = redactAdminSensitiveData(params.payload);
    const { payloadHash, eventFingerprint } = computeInboxEventFingerprint(
      source,
      messageId,
      redactedPayload,
    );

    const deadRow = await this.integrationRepo.upsertDurableInboxRecord(
      this.dataSource.manager,
      {
        source,
        messageId,
        messageType: params.messageType,
        payloadHash,
        eventFingerprint,
        payload: redactedPayload,
        signatureVerified: false,
        status: 'DEAD',
        attempts: 1,
        maxAttempts: 1,
        lastError: params.errorMessage,
        now,
        processedAt: null,
      },
    );

    await this.integrationRepo.upsertFailedEventQueue(this.dataSource.manager, {
      queueChannel: params.queueChannel ?? 'EVENT_CONSUMER',
      sourceOrDestination: source,
      eventType: params.messageType,
      dedupeKey: `${(params.queueChannel ?? 'EVENT_CONSUMER').toLowerCase()}:${source}:${messageId}`,
      originRecordId: deadRow ? String(deadRow.id) : null,
      payload: redactedPayload,
      errorCode: params.errorCode,
      errorMessage: params.errorMessage,
      attempts: 1,
      failureCategory: params.failureCategory,
      quarantinedAt: now,
    });

    this.monitoring.increment('inboxDeadLetteredTotal');
    this.structuredLogger.warn('INBOX_POISON_OR_DEAD_QUARANTINED', {
      source,
      messageId,
      errorCode: params.errorCode,
      failureCategory: params.failureCategory,
    });
  }

  async listFailedEvents(
    query: AdminListFailedEventsQueryDto,
  ): Promise<AdminFailedEventListResponseDto> {
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(Math.max(1, Number(query.limit ?? 20)), 100);
    const offset = (page - 1) * limit;

    const { total, rows } = await this.integrationRepo.listFailedEvents(
      this.dataSource.manager,
      {
        queueChannel: query.queueChannel,
        failureCategory: query.failureCategory,
        resolutionStatus: query.resolutionStatus,
        sourceOrDestination: query.sourceOrDestination,
        limit,
        offset,
      },
    );

    return {
      sourceOfTruth: 'billing_db.billing_failed_event_queue',
      queueTransport: this.rabbitMq?.isConnected()
        ? 'RABBITMQ_DLX_AND_PERSISTENT_TABLE'
        : 'PERSISTENT_FAILED_EVENT_TABLE',
      rabbitMqBrokerConsumerActive: this.rabbitMq?.isConnected() ?? false,
      items: rows.map((row) => ({
        id: row.id,
        queueChannel: row.queue_channel,
        sourceOrDestination: row.source_or_destination,
        eventType: row.event_type,
        dedupeKey: row.dedupe_key,
        originRecordId: row.origin_record_id ?? null,
        payloadRedacted: redactAdminSensitiveData(row.payload_redacted ?? {}),
        errorCode: row.error_code,
        errorMessage: row.error_message ?? null,
        httpStatus:
          row.http_status !== null && row.http_status !== undefined
            ? Number(row.http_status)
            : null,
        attempts: Number(row.attempts ?? 1),
        failureCategory: row.failure_category,
        resolutionStatus: row.resolution_status,
        requestId: row.request_id ?? null,
        quarantinedAt: new Date(row.quarantined_at).toISOString(),
        resolvedAt: row.resolved_at
          ? new Date(row.resolved_at).toISOString()
          : null,
      })),
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    };
  }
}
