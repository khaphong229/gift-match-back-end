import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { redactAdminSensitiveData } from '../../common/utils/admin-redaction.util';
import { getCurrentAuditRequestId } from '../../common/utils/audit-request-context.util';
import { unwrapReturningRows } from '../../common/utils/typeorm-query.util';
import {
  DurableInboxStatus,
  DurableOutboxStatus,
  FailedEventCategory,
  FailedEventChannel,
  FailedEventResolutionStatus,
} from './dto/billing-integration.dto';

export interface DurableInboxRow {
  id: number | string;
  source: string;
  message_id: string;
  message_type: string | null;
  payload_hash: string;
  event_fingerprint: string | null;
  payload: Record<string, unknown> | null;
  signature_verified: boolean;
  status: DurableInboxStatus;
  attempts: number;
  max_attempts: number;
  next_retry_at: Date | string | null;
  locked_by: string | null;
  locked_until: Date | string | null;
  last_error: string | null;
  request_id: string | null;
  received_at: Date | string;
  processed_at: Date | string | null;
  updated_at: Date | string;
}

export interface DurableOutboxRow {
  id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  destination: string;
  payload: Record<string, unknown>;
  headers: Record<string, unknown>;
  dedupe_key: string | null;
  status: DurableOutboxStatus;
  attempts: number;
  max_attempts: number;
  available_at: Date | string;
  next_retry_at: Date | string | null;
  locked_by: string | null;
  locked_until: Date | string | null;
  last_status_code: number | null;
  failure_category: string | null;
  last_error: string | null;
  request_id: string | null;
  published_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface FailedEventQueueRow {
  id: string;
  queue_channel: FailedEventChannel;
  source_or_destination: string;
  event_type: string;
  dedupe_key: string;
  origin_record_id: string | null;
  payload_redacted: Record<string, unknown>;
  error_code: string;
  error_message: string | null;
  http_status: number | null;
  attempts: number;
  failure_category: FailedEventCategory;
  resolution_status: FailedEventResolutionStatus;
  request_id: string | null;
  quarantined_at: Date | string;
  resolved_at: Date | string | null;
  resolved_by: string | null;
  resolution_note: string | null;
}

export interface OperationalDbGaugesRow {
  pending_payments_count: number | string;
  paid_payments_count: number | string;
  paid_pending_sync_count: number | string;
  expired_or_failed_payments_count: number | string;
  pending_outbox_count: number | string;
  failed_retryable_outbox_count: number | string;
  dead_outbox_count: number | string;
  published_outbox_count: number | string;
  inbox_processed_count: number | string;
  inbox_failed_or_dead_count: number | string;
  quarantined_failed_events_count: number | string;
  active_job_locks_count: number | string;
}

function pgCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const val = (err as { code?: unknown }).code;
    return typeof val === 'string' ? val : undefined;
  }
  return undefined;
}

@Injectable()
export class BillingIntegrationRepository {
  async findInboxBySourceAndMessageId(
    manager: EntityManager,
    source: string,
    messageId: string,
  ): Promise<DurableInboxRow | null> {
    try {
      const rows: DurableInboxRow[] = await manager.query(
        `/* BILLING_OPS_INBOX_FIND_BY_SOURCE_MSG */
         SELECT id, source, message_id, message_type, payload_hash, event_fingerprint,
                payload, signature_verified, status, attempts, max_attempts, next_retry_at,
                locked_by, locked_until, last_error, request_id, received_at, processed_at, updated_at
           FROM inbox_message
          WHERE source = $1 AND message_id = $2
          LIMIT 1`,
        [source, messageId],
      );
      return rows[0] ?? null;
    } catch (err: unknown) {
      if (pgCode(err) === '42P01' || pgCode(err) === '42703') {
        return null;
      }
      throw err;
    }
  }

  async findInboxByFingerprint(
    manager: EntityManager,
    fingerprint: string,
  ): Promise<DurableInboxRow | null> {
    try {
      const rows: DurableInboxRow[] = await manager.query(
        `/* BILLING_OPS_INBOX_FIND_BY_FINGERPRINT */
         SELECT id, source, message_id, message_type, payload_hash, event_fingerprint,
                payload, signature_verified, status, attempts, max_attempts, next_retry_at,
                locked_by, locked_until, last_error, request_id, received_at, processed_at, updated_at
           FROM inbox_message
          WHERE event_fingerprint = $1
          LIMIT 1`,
        [fingerprint],
      );
      return rows[0] ?? null;
    } catch (err: unknown) {
      if (pgCode(err) === '42P01' || pgCode(err) === '42703') {
        return null;
      }
      throw err;
    }
  }

  async upsertDurableInboxRecord(
    manager: EntityManager,
    params: {
      source: string;
      messageId: string;
      messageType: string;
      payloadHash: string;
      eventFingerprint: string;
      payload: Record<string, unknown>;
      signatureVerified: boolean;
      status: DurableInboxStatus;
      attempts: number;
      maxAttempts: number;
      nextRetryAt?: Date | null;
      lockedBy?: string | null;
      lockedUntil?: Date | null;
      lastError?: string | null;
      requestId?: string | null;
      now?: Date;
      processedAt?: Date | null;
    },
  ): Promise<DurableInboxRow | null> {
    const now = params.now ?? new Date();
    const requestId = params.requestId ?? getCurrentAuditRequestId();
    const safePayload = redactAdminSensitiveData(params.payload);
    const processedAt =
      params.processedAt !== undefined
        ? params.processedAt
        : params.status === 'PROCESSED'
          ? now
          : null;

    try {
      const rows: DurableInboxRow[] = await manager.query(
        `/* BILLING_OPS_INBOX_UPSERT */
         INSERT INTO inbox_message (
           source, message_id, message_type, payload_hash, event_fingerprint,
           payload, signature_verified, status, attempts, max_attempts,
           next_retry_at, locked_by, locked_until, last_error, request_id,
           received_at, processed_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $16)
         ON CONFLICT (source, message_id) DO UPDATE
           SET status = EXCLUDED.status,
               attempts = EXCLUDED.attempts,
               max_attempts = EXCLUDED.max_attempts,
               event_fingerprint = COALESCE(inbox_message.event_fingerprint, EXCLUDED.event_fingerprint),
               next_retry_at = EXCLUDED.next_retry_at,
               locked_by = EXCLUDED.locked_by,
               locked_until = EXCLUDED.locked_until,
               last_error = EXCLUDED.last_error,
               request_id = COALESCE(EXCLUDED.request_id, inbox_message.request_id),
               processed_at = COALESCE(EXCLUDED.processed_at, inbox_message.processed_at),
               updated_at = EXCLUDED.updated_at
         RETURNING id, source, message_id, message_type, payload_hash, event_fingerprint,
                   payload, signature_verified, status, attempts, max_attempts, next_retry_at,
                   locked_by, locked_until, last_error, request_id, received_at, processed_at, updated_at`,
        [
          params.source,
          params.messageId,
          params.messageType,
          params.payloadHash,
          params.eventFingerprint,
          JSON.stringify(safePayload),
          params.signatureVerified,
          params.status,
          params.attempts,
          params.maxAttempts,
          params.nextRetryAt ?? null,
          params.lockedBy ?? null,
          params.lockedUntil ?? null,
          params.lastError ? params.lastError.slice(0, 500) : null,
          requestId,
          now,
          processedAt,
        ],
      );
      return rows[0] ?? null;
    } catch (err: unknown) {
      if (pgCode(err) === '42P01' || pgCode(err) === '42703') {
        return null;
      }
      throw err;
    }
  }

  async enqueueDurableOutboxEvent(
    manager: EntityManager,
    params: {
      aggregateType: string;
      aggregateId: string;
      eventType: string;
      destination: string;
      payload: Record<string, unknown>;
      headers?: Record<string, unknown>;
      dedupeKey: string;
      status?: DurableOutboxStatus;
      attempts?: number;
      maxAttempts?: number;
      availableAt?: Date;
      nextRetryAt?: Date | null;
      lastStatusCode?: number | null;
      failureCategory?: string | null;
      lastError?: string | null;
      requestId?: string | null;
      publishedAt?: Date | null;
      now?: Date;
    },
  ): Promise<DurableOutboxRow> {
    const now = params.now ?? new Date();
    const status = params.status ?? 'PENDING';
    const availableAt = params.availableAt ?? now;
    const requestId = params.requestId ?? getCurrentAuditRequestId();
    const safePayload = redactAdminSensitiveData(params.payload);
    const safeHeaders = redactAdminSensitiveData(params.headers ?? {});
    const publishedAt =
      params.publishedAt !== undefined
        ? params.publishedAt
        : status === 'PUBLISHED'
          ? now
          : null;

    const rows: DurableOutboxRow[] = await manager.query(
      `/* BILLING_OPS_OUTBOX_ENQUEUE */
       INSERT INTO outbox_event (
         aggregate_type, aggregate_id, event_type, destination,
         payload, headers, dedupe_key, status, attempts, max_attempts,
         available_at, next_retry_at, last_status_code, failure_category,
         last_error, request_id, published_at, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $18)
       ON CONFLICT (dedupe_key) DO UPDATE
         SET updated_at = EXCLUDED.updated_at
       RETURNING id, aggregate_type, aggregate_id, event_type, destination,
                 payload, headers, dedupe_key, status, attempts, max_attempts,
                 available_at, next_retry_at, locked_by, locked_until,
                 last_status_code, failure_category, last_error, request_id,
                 published_at, created_at, updated_at`,
      [
        params.aggregateType,
        params.aggregateId,
        params.eventType,
        params.destination,
        JSON.stringify(safePayload),
        JSON.stringify(safeHeaders),
        params.dedupeKey,
        status,
        params.attempts ?? 0,
        params.maxAttempts ?? 5,
        availableAt,
        params.nextRetryAt ?? availableAt,
        params.lastStatusCode ?? null,
        params.failureCategory ?? null,
        params.lastError ? params.lastError.slice(0, 500) : null,
        requestId,
        publishedAt,
        now,
      ],
    );
    return rows[0];
  }

  async claimDueOutboxEvents(
    manager: EntityManager,
    params: {
      workerId: string;
      now: Date;
      leaseDurationMs: number;
      batchSize: number;
    },
  ): Promise<DurableOutboxRow[]> {
    const lockedUntil = new Date(
      params.now.getTime() + Math.max(5_000, params.leaseDurationMs),
    );
    const rawResult: unknown = await manager.query(
      `/* BILLING_OPS_OUTBOX_CLAIM_DUE */
       WITH due AS (
         SELECT id
           FROM outbox_event
          WHERE (
                  status IN ('PENDING', 'FAILED')
                  AND COALESCE(next_retry_at, available_at) <= $1
                  AND (locked_until IS NULL OR locked_until <= $1)
                )
             OR (
                  status = 'PROCESSING'
                  AND (locked_until IS NULL OR locked_until <= $1)
                )
          ORDER BY COALESCE(next_retry_at, available_at) ASC, created_at ASC
          LIMIT $2
          FOR UPDATE SKIP LOCKED
       )
       UPDATE outbox_event oe
          SET status = 'PROCESSING',
              locked_by = $3,
              locked_until = $4,
              updated_at = $1
         FROM due
        WHERE oe.id = due.id
       RETURNING oe.id, oe.aggregate_type, oe.aggregate_id, oe.event_type, oe.destination,
                 oe.payload, oe.headers, oe.dedupe_key, oe.status, oe.attempts,
                 COALESCE(oe.max_attempts, 5) AS max_attempts,
                 oe.available_at, oe.next_retry_at, oe.locked_by, oe.locked_until,
                 oe.last_status_code, oe.failure_category, oe.last_error, oe.request_id,
                 oe.published_at, oe.created_at, oe.updated_at`,
      [params.now, params.batchSize, params.workerId, lockedUntil],
    );
    return unwrapReturningRows<DurableOutboxRow>(rawResult);
  }

  async markOutboxPublished(
    manager: EntityManager,
    params: {
      id: string;
      attempts: number;
      statusCode: number;
      publishedAt: Date;
    },
  ): Promise<void> {
    await manager.query(
      `/* BILLING_OPS_OUTBOX_MARK_PUBLISHED */
       UPDATE outbox_event
          SET status = 'PUBLISHED',
              attempts = $2,
              last_status_code = $3,
              failure_category = NULL,
              last_error = NULL,
              next_retry_at = NULL,
              locked_by = NULL,
              locked_until = NULL,
              published_at = $4,
              updated_at = $4
        WHERE id = $1`,
      [params.id, params.attempts, params.statusCode, params.publishedAt],
    );
  }

  async markOutboxRetryScheduled(
    manager: EntityManager,
    params: {
      id: string;
      attempts: number;
      nextRetryAt: Date;
      statusCode: number | null;
      failureCategory: string;
      errorMessage: string;
      now: Date;
    },
  ): Promise<void> {
    await manager.query(
      `/* BILLING_OPS_OUTBOX_MARK_RETRY */
       UPDATE outbox_event
          SET status = 'FAILED',
              attempts = $2,
              available_at = $3,
              next_retry_at = $3,
              last_status_code = $4,
              failure_category = $5,
              last_error = $6,
              locked_by = NULL,
              locked_until = NULL,
              updated_at = $7
        WHERE id = $1`,
      [
        params.id,
        params.attempts,
        params.nextRetryAt,
        params.statusCode,
        params.failureCategory,
        params.errorMessage.slice(0, 500),
        params.now,
      ],
    );
  }

  async markOutboxDead(
    manager: EntityManager,
    params: {
      id: string;
      attempts: number;
      statusCode: number | null;
      failureCategory: FailedEventCategory;
      errorMessage: string;
      now: Date;
    },
  ): Promise<void> {
    await manager.query(
      `/* BILLING_OPS_OUTBOX_MARK_DEAD */
       UPDATE outbox_event
          SET status = 'DEAD',
              attempts = $2,
              next_retry_at = NULL,
              last_status_code = $3,
              failure_category = $4,
              last_error = $5,
              locked_by = NULL,
              locked_until = NULL,
              updated_at = $6
        WHERE id = $1`,
      [
        params.id,
        params.attempts,
        params.statusCode,
        params.failureCategory,
        params.errorMessage.slice(0, 500),
        params.now,
      ],
    );
  }

  async markPaymentAndSubscriptionSyncedFromOutbox(
    manager: EntityManager,
    params: {
      paymentId: string | null;
      orderCode: string | null;
      subscriptionId: number | null;
      syncedAt: Date;
    },
  ): Promise<void> {
    if (params.paymentId) {
      await manager.query(
        `/* BILLING_OPS_MARK_PAYMENT_SYNCED_BY_ID */
         UPDATE payment_transaction
            SET status = 'PAID',
                updated_at = $2
          WHERE id = $1 AND status = 'PAID_PENDING_SYNC'`,
        [params.paymentId, params.syncedAt],
      );
    } else if (params.orderCode) {
      await manager.query(
        `/* BILLING_OPS_MARK_PAYMENT_SYNCED_BY_ORDER */
         UPDATE payment_transaction
            SET status = 'PAID',
                updated_at = $2
          WHERE order_code = $1 AND status = 'PAID_PENDING_SYNC'`,
        [params.orderCode, params.syncedAt],
      );
    }

    if (
      params.subscriptionId !== null &&
      Number.isInteger(params.subscriptionId) &&
      params.subscriptionId > 0
    ) {
      await manager.query(
        `/* BILLING_OPS_MARK_SUB_SYNCED_BY_ID */
         UPDATE user_subscription
            SET renewal_metadata = jsonb_set(
                  COALESCE(renewal_metadata, '{}'::jsonb),
                  '{syncStatus}',
                  '"SYNCED"'::jsonb,
                  true
                ),
                updated_at = $2
          WHERE id = $1`,
        [params.subscriptionId, params.syncedAt],
      );
    }
  }

  async upsertFailedEventQueue(
    manager: EntityManager,
    params: {
      queueChannel: FailedEventChannel;
      sourceOrDestination: string;
      eventType: string;
      dedupeKey: string;
      originRecordId?: string | null;
      payload: Record<string, unknown>;
      errorCode: string;
      errorMessage?: string | null;
      httpStatus?: number | null;
      attempts: number;
      failureCategory: FailedEventCategory;
      requestId?: string | null;
      quarantinedAt?: Date;
    },
  ): Promise<FailedEventQueueRow | null> {
    const now = params.quarantinedAt ?? new Date();
    const requestId = params.requestId ?? getCurrentAuditRequestId();
    const safePayload = redactAdminSensitiveData(params.payload);

    try {
      const rows: FailedEventQueueRow[] = await manager.query(
        `/* BILLING_OPS_FAILED_EVENT_UPSERT */
         INSERT INTO billing_failed_event_queue (
           queue_channel, source_or_destination, event_type, dedupe_key,
           origin_record_id, payload_redacted, error_code, error_message,
           http_status, attempts, failure_category, resolution_status,
           request_id, quarantined_at
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, 'QUARANTINED', $12, $13)
         ON CONFLICT (dedupe_key) DO UPDATE
           SET attempts = EXCLUDED.attempts,
               error_code = EXCLUDED.error_code,
               error_message = EXCLUDED.error_message,
               http_status = EXCLUDED.http_status,
               failure_category = EXCLUDED.failure_category,
               payload_redacted = EXCLUDED.payload_redacted,
               quarantined_at = EXCLUDED.quarantined_at
         RETURNING id, queue_channel, source_or_destination, event_type, dedupe_key,
                   origin_record_id, payload_redacted, error_code, error_message,
                   http_status, attempts, failure_category, resolution_status,
                   request_id, quarantined_at, resolved_at, resolved_by, resolution_note`,
        [
          params.queueChannel,
          params.sourceOrDestination,
          params.eventType,
          params.dedupeKey,
          params.originRecordId ?? null,
          JSON.stringify(safePayload),
          params.errorCode,
          params.errorMessage ? params.errorMessage.slice(0, 500) : null,
          params.httpStatus ?? null,
          Math.max(1, params.attempts),
          params.failureCategory,
          requestId,
          now,
        ],
      );
      return rows[0] ?? null;
    } catch (err: unknown) {
      if (pgCode(err) === '42P01' || pgCode(err) === '42703') {
        return null;
      }
      throw err;
    }
  }

  async listFailedEvents(
    manager: EntityManager,
    filters: {
      queueChannel?: FailedEventChannel;
      failureCategory?: FailedEventCategory;
      resolutionStatus?: FailedEventResolutionStatus;
      sourceOrDestination?: string;
      limit: number;
      offset: number;
    },
  ): Promise<{ total: number; rows: FailedEventQueueRow[] }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.queueChannel) {
      params.push(filters.queueChannel);
      conditions.push(`queue_channel = $${params.length}`);
    }
    if (filters.failureCategory) {
      params.push(filters.failureCategory);
      conditions.push(`failure_category = $${params.length}`);
    }
    if (filters.resolutionStatus) {
      params.push(filters.resolutionStatus);
      conditions.push(`resolution_status = $${params.length}`);
    }
    if (filters.sourceOrDestination) {
      params.push(filters.sourceOrDestination.trim());
      conditions.push(`source_or_destination = $${params.length}`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRows: Array<{ total: number | string }> = await manager.query(
      `/* BILLING_OPS_FAILED_EVENT_COUNT */
       SELECT COUNT(*)::int AS total
         FROM billing_failed_event_queue
         ${whereClause}`,
      params,
    );
    const total = Number(countRows[0]?.total ?? 0);

    const listParams = [...params, filters.limit, filters.offset];
    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;

    const rows: FailedEventQueueRow[] = await manager.query(
      `/* BILLING_OPS_FAILED_EVENT_LIST */
       SELECT id, queue_channel, source_or_destination, event_type, dedupe_key,
              origin_record_id, payload_redacted, error_code, error_message,
              http_status, attempts, failure_category, resolution_status,
              request_id, quarantined_at, resolved_at, resolved_by, resolution_note
         FROM billing_failed_event_queue
         ${whereClause}
        ORDER BY quarantined_at DESC, id DESC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      listParams,
    );

    return { total, rows };
  }

  async getOperationalDbGauges(
    manager: EntityManager,
    now: Date = new Date(),
  ): Promise<OperationalDbGaugesRow> {
    const rows: OperationalDbGaugesRow[] = await manager.query(
      `/* BILLING_OPS_METRICS_GAUGES */
       SELECT
         (SELECT COUNT(*)::int FROM payment_transaction WHERE deleted_at IS NULL AND status = 'PENDING') AS pending_payments_count,
         (SELECT COUNT(*)::int FROM payment_transaction WHERE deleted_at IS NULL AND status = 'PAID') AS paid_payments_count,
         (SELECT COUNT(*)::int FROM payment_transaction WHERE deleted_at IS NULL AND status = 'PAID_PENDING_SYNC') AS paid_pending_sync_count,
         (SELECT COUNT(*)::int FROM payment_transaction WHERE deleted_at IS NULL AND status IN ('FAILED', 'EXPIRED', 'CANCELLED')) AS expired_or_failed_payments_count,
         (SELECT COUNT(*)::int FROM outbox_event WHERE status = 'PENDING') AS pending_outbox_count,
         (SELECT COUNT(*)::int FROM outbox_event WHERE status = 'FAILED') AS failed_retryable_outbox_count,
         (SELECT COUNT(*)::int FROM outbox_event WHERE status = 'DEAD') AS dead_outbox_count,
         (SELECT COUNT(*)::int FROM outbox_event WHERE status = 'PUBLISHED') AS published_outbox_count,
         (SELECT COUNT(*)::int FROM inbox_message WHERE status = 'PROCESSED') AS inbox_processed_count,
         (SELECT COUNT(*)::int FROM inbox_message WHERE status IN ('FAILED', 'DEAD')) AS inbox_failed_or_dead_count,
         (SELECT COUNT(*)::int FROM billing_failed_event_queue WHERE resolution_status = 'QUARANTINED') AS quarantined_failed_events_count,
         (SELECT COUNT(*)::int FROM billing_job_lock WHERE locked_until > $1) AS active_job_locks_count`,
      [now],
    );
    return (
      rows[0] ?? {
        pending_payments_count: 0,
        paid_payments_count: 0,
        paid_pending_sync_count: 0,
        expired_or_failed_payments_count: 0,
        pending_outbox_count: 0,
        failed_retryable_outbox_count: 0,
        dead_outbox_count: 0,
        published_outbox_count: 0,
        inbox_processed_count: 0,
        inbox_failed_or_dead_count: 0,
        quarantined_failed_events_count: 0,
        active_job_locks_count: 0,
      }
    );
  }

  async insertSystemAuditLog(
    manager: EntityManager,
    params: {
      actorId: string;
      action: string;
      entityType: string;
      entityId: string;
      beforeData?: Record<string, unknown> | null;
      afterData?: Record<string, unknown> | null;
      metadata?: Record<string, unknown>;
      requestId?: string | null;
      createdAt?: Date;
    },
  ): Promise<void> {
    const now = params.createdAt ?? new Date();
    const requestId = params.requestId ?? getCurrentAuditRequestId();
    const safeBefore = params.beforeData
      ? redactAdminSensitiveData(params.beforeData)
      : null;
    const safeAfter = params.afterData
      ? redactAdminSensitiveData(params.afterData)
      : null;
    const safeMeta = redactAdminSensitiveData(params.metadata ?? {});

    try {
      await manager.query(
        `/* BILLING_OPS_AUDIT_LOG_INSERT */
         INSERT INTO billing_audit_log
           (actor_type, actor_id, action, entity_type, entity_id, request_id, before_data, after_data, metadata, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10)`,
        [
          'SYSTEM',
          params.actorId,
          params.action,
          params.entityType,
          params.entityId,
          requestId,
          safeBefore ? JSON.stringify(safeBefore) : null,
          safeAfter ? JSON.stringify(safeAfter) : null,
          JSON.stringify(safeMeta),
          now,
        ],
      );
    } catch (err: unknown) {
      if (pgCode(err) !== '42P01' && pgCode(err) !== '42703') {
        throw err;
      }
    }
  }
}
