import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { redactAdminSensitiveData } from '../../common/utils/admin-redaction.util';
import { getCurrentAuditRequestId } from '../../common/utils/audit-request-context.util';
import { unwrapReturningRows } from '../../common/utils/typeorm-query.util';

export interface BillingJobLockRow {
  job_name: string;
  owner_worker_id: string;
  fence_token: number | string;
  acquired_at: Date | string;
  locked_until: Date | string;
  updated_at: Date | string;
}

export interface PendingPaymentCandidateRow {
  id: string;
  order_code: string;
  user_id: number | string;
  amount: number | string;
  provider: string;
  status: string;
  expires_at: Date | string | null;
  created_at: Date | string;
}

export interface ExpiredStuckMandateRow {
  id: string;
  user_id: number | string;
}

export interface UncertainPayoutWithdrawalRow {
  id: string;
  user_id: number | string;
  coin_amount: number | string;
  net_vnd: number | string;
  status: string;
  updated_at: Date | string;
}

export interface WalletVsLedgerReconRow {
  user_id: number | string;
  coin_balance: number | string;
  available_coin: number | string;
  locked_coin: number | string;
  ledger_net_sum: number | string;
  ledger_entries_count: number | string;
}

export interface RecipientRewardLedgerSummaryRow {
  user_id: number | string;
  ref_id: string | null;
  ledger_count: number | string;
  total_coins: number | string;
}

export interface PaymentVsSubscriptionReconRow {
  id: string;
  order_code: string;
  user_id: number | string;
  status: string;
  amount: number | string;
  amount_paid: number | string;
  subscription_id: number | string | null;
  payment_data: Record<string, unknown> | null;
}

@Injectable()
export class BillingJobsRepository {
  async acquireJobLock(
    manager: EntityManager,
    params: {
      jobName: string;
      workerId: string;
      now: Date;
      lockedUntil: Date;
      metadata?: Record<string, unknown>;
    },
  ): Promise<{ acquired: boolean; fenceToken: number | null }> {
    const rows: BillingJobLockRow[] = await manager.query(
      `/* BILLING_OPS_JOB_LOCK_ACQUIRE */
       INSERT INTO billing_job_lock (
         job_name, owner_worker_id, fence_token, acquired_at, locked_until, metadata, updated_at
       )
       VALUES ($1, $2, 1, $3, $4, $5::jsonb, $3)
       ON CONFLICT (job_name)
       DO UPDATE SET
         owner_worker_id = EXCLUDED.owner_worker_id,
         fence_token = billing_job_lock.fence_token + 1,
         acquired_at = EXCLUDED.acquired_at,
         locked_until = EXCLUDED.locked_until,
         metadata = EXCLUDED.metadata,
         updated_at = EXCLUDED.updated_at
       WHERE billing_job_lock.locked_until <= $3
       RETURNING job_name, owner_worker_id, fence_token, acquired_at, locked_until, updated_at`,
      [
        params.jobName,
        params.workerId,
        params.now,
        params.lockedUntil,
        JSON.stringify(params.metadata ?? {}),
      ],
    );

    if (!rows[0]) {
      return { acquired: false, fenceToken: null };
    }
    return {
      acquired: true,
      fenceToken: Number(rows[0].fence_token),
    };
  }

  async releaseJobLock(
    manager: EntityManager,
    params: {
      jobName: string;
      workerId: string;
      fenceToken: number;
      now: Date;
      lastStatus: string;
    },
  ): Promise<void> {
    await manager.query(
      `/* BILLING_OPS_JOB_LOCK_RELEASE */
       UPDATE billing_job_lock
          SET locked_until = $4,
              last_completed_at = $4,
              last_status = $5,
              updated_at = $4
        WHERE job_name = $1
          AND owner_worker_id = $2
          AND fence_token = $3`,
      [
        params.jobName,
        params.workerId,
        params.fenceToken,
        params.now,
        params.lastStatus,
      ],
    );
  }

  async insertJobExecutionLog(
    manager: EntityManager,
    params: {
      jobName: string;
      workerId: string;
      fenceToken: number | null;
      status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'SKIPPED_LOCK_HELD';
      startedAt: Date;
      finishedAt?: Date | null;
      durationMs?: number | null;
      summary?: Record<string, unknown>;
      errorMessage?: string | null;
    },
  ): Promise<string | null> {
    const requestId = getCurrentAuditRequestId();
    const rows: Array<{ id: string }> = await manager.query(
      `/* BILLING_OPS_JOB_EXEC_INSERT */
       INSERT INTO billing_job_execution_log (
         job_name, worker_id, fence_token, status, started_at, finished_at,
         duration_ms, summary, error_message, request_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
       RETURNING id`,
      [
        params.jobName,
        params.workerId,
        params.fenceToken,
        params.status,
        params.startedAt,
        params.finishedAt ?? null,
        params.durationMs ?? null,
        JSON.stringify(redactAdminSensitiveData(params.summary ?? {})),
        params.errorMessage ? params.errorMessage.slice(0, 1000) : null,
        requestId,
      ],
    );
    return rows[0]?.id ?? null;
  }

  async completeJobExecutionLog(
    manager: EntityManager,
    params: {
      id: string;
      status: 'COMPLETED' | 'FAILED';
      finishedAt: Date;
      durationMs: number;
      summary: Record<string, unknown>;
      errorMessage?: string | null;
    },
  ): Promise<void> {
    await manager.query(
      `/* BILLING_OPS_JOB_EXEC_FINISH */
       UPDATE billing_job_execution_log
          SET status = $2,
              finished_at = $3,
              duration_ms = $4,
              summary = $5::jsonb,
              error_message = $6
        WHERE id = $1::uuid`,
      [
        params.id,
        params.status,
        params.finishedAt,
        params.durationMs,
        JSON.stringify(redactAdminSensitiveData(params.summary)),
        params.errorMessage ? params.errorMessage.slice(0, 1000) : null,
      ],
    );
  }

  async findPendingPaymentsForReconciliation(
    manager: EntityManager,
    params: {
      createdBefore: Date;
      onlyPastExpiresAt: boolean;
      now: Date;
      limit: number;
    },
  ): Promise<PendingPaymentCandidateRow[]> {
    return manager.query(
      `/* BILLING_OPS_FIND_PENDING_PAYMENTS_FOR_RECONCILE */
       SELECT id, order_code, user_id, amount, provider, status, expires_at, created_at
         FROM payment_transaction
        WHERE status = 'PENDING'
          AND deleted_at IS NULL
          AND created_at <= $1
          AND ($2::boolean = FALSE OR (expires_at IS NOT NULL AND expires_at <= $3))
        ORDER BY created_at ASC
        LIMIT $4`,
      [
        params.createdBefore,
        params.onlyPastExpiresAt,
        params.now,
        params.limit,
      ],
    );
  }

  async expireStuckPendingMandates(
    manager: EntityManager,
    now: Date,
  ): Promise<ExpiredStuckMandateRow[]> {
    const rawResult: unknown = await manager.query(
      `/* BILLING_OPS_EXPIRE_STUCK_PENDING_MANDATES */
       UPDATE direct_debit_mandate
          SET status = 'EXPIRED',
              last_reconciliation_error = COALESCE(last_reconciliation_error, 'EXPIRED_BY_STUCK_PENDING_JOB'),
              updated_at = $1
        WHERE status = 'PENDING'
          AND expires_at IS NOT NULL
          AND expires_at <= $1
        RETURNING id, user_id`,
      [now],
    );
    return unwrapReturningRows<ExpiredStuckMandateRow>(rawResult);
  }

  async findUncertainPayoutWithdrawalsForAlert(
    manager: EntityManager,
    params: { updatedBefore: Date; limit: number },
  ): Promise<UncertainPayoutWithdrawalRow[]> {
    return manager.query(
      `/* BILLING_OPS_FIND_UNCERTAIN_PAYOUT_WITHDRAWALS */
       SELECT id, user_id, coin_amount, net_vnd, status, updated_at
         FROM coin_withdrawal_request
        WHERE status = 'PROCESSING_PAYOUT'
          AND updated_at <= $1
        ORDER BY updated_at ASC
        LIMIT $2`,
      [params.updatedBefore, params.limit],
    );
  }

  async findWalletVsLedgerDiscrepancies(
    manager: EntityManager,
  ): Promise<WalletVsLedgerReconRow[]> {
    return manager.query(
      `/* BILLING_OPS_RECONCILE_WALLET_VS_LEDGER */
       SELECT w.user_id,
              w.coin_balance,
              COALESCE(w.available_coin, w.coin_balance) AS available_coin,
              COALESCE(w.locked_coin, 0) AS locked_coin,
              COALESCE(l.ledger_net_sum, 0) AS ledger_net_sum,
              COALESCE(l.ledger_entries_count, 0) AS ledger_entries_count
         FROM user_wallet w
         LEFT JOIN (
           SELECT user_id,
                  COALESCE(SUM(amount), 0)::bigint AS ledger_net_sum,
                  COUNT(*)::int AS ledger_entries_count
             FROM coin_ledger
            GROUP BY user_id
         ) l ON l.user_id = w.user_id
        WHERE w.coin_balance <> COALESCE(l.ledger_net_sum, 0)
           OR (COALESCE(w.available_coin, w.coin_balance) + COALESCE(w.locked_coin, 0)) <> w.coin_balance
        ORDER BY w.user_id ASC`,
    );
  }

  async findRecipientRewardLedgerSummaries(
    manager: EntityManager,
  ): Promise<RecipientRewardLedgerSummaryRow[]> {
    return manager.query(
      `/* BILLING_OPS_RECONCILE_RECIPIENT_REWARDS */
       SELECT user_id,
              ref_id,
              COUNT(*)::int AS ledger_count,
              COALESCE(SUM(amount), 0)::bigint AS total_coins
         FROM coin_ledger
        WHERE reason_code IN ('RECIPIENT_COMPLETE', 'RECIPIENT_PROFILE_COMPLETED')
        GROUP BY user_id, ref_id`,
    );
  }

  async findPaymentsForSubscriptionReconciliation(
    manager: EntityManager,
  ): Promise<PaymentVsSubscriptionReconRow[]> {
    return manager.query(
      `/* BILLING_OPS_RECONCILE_PAYMENT_VS_SUBSCRIPTION */
       SELECT id,
              order_code,
              user_id,
              status,
              amount,
              amount_paid,
              subscription_id,
              payment_data
         FROM payment_transaction
        WHERE deleted_at IS NULL
          AND (
            status IN ('PAID', 'PAID_PENDING_SYNC')
            OR (payment_data IS NOT NULL AND payment_data ? 'reconciliationConflicts')
          )
        ORDER BY created_at DESC
        LIMIT 200`,
    );
  }
}
