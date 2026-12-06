import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { pgErrorCode } from '../wallet/coin-ledger.service';
import {
  AdminAuditLogsSortOption,
  AdminPaymentsSortOption,
  AdminReferralsSortOption,
  AdminSubscriptionsSortOption,
  AdminWalletLedgerSortOption,
  AdminWalletsSortOption,
} from './dto/admin-billing-reporting.dto';

const ADMIN_PAYMENTS_SORT_SQL_MAP: Record<AdminPaymentsSortOption, string> = {
  'createdAt:desc': 'pt.created_at DESC, pt.id DESC',
  'createdAt:asc': 'pt.created_at ASC, pt.id ASC',
  'paidAt:desc': 'pt.paid_at DESC NULLS LAST, pt.created_at DESC',
  'paidAt:asc': 'pt.paid_at ASC NULLS LAST, pt.created_at ASC',
  'amount:desc': 'pt.amount DESC, pt.created_at DESC',
  'amount:asc': 'pt.amount ASC, pt.created_at DESC',
};

const ADMIN_SUBSCRIPTIONS_SORT_SQL_MAP: Record<
  AdminSubscriptionsSortOption,
  string
> = {
  'createdAt:desc': 'us.created_at DESC, us.id DESC',
  'createdAt:asc': 'us.created_at ASC, us.id ASC',
  'expiresAt:asc': 'us.expires_at ASC NULLS LAST, us.id DESC',
  'expiresAt:desc': 'us.expires_at DESC NULLS LAST, us.id DESC',
  'updatedAt:desc': 'us.updated_at DESC, us.id DESC',
  'id:desc': 'us.id DESC',
};

const ADMIN_REFERRALS_SORT_SQL_MAP: Record<AdminReferralsSortOption, string> = {
  'createdAt:desc': 'rr.created_at DESC, rr.id DESC',
  'createdAt:asc': 'rr.created_at ASC, rr.id ASC',
  'rewardedAt:desc': 'rr.rewarded_at DESC NULLS LAST, rr.created_at DESC',
  'rewardedAt:asc': 'rr.rewarded_at ASC NULLS LAST, rr.created_at ASC',
  'referrerCoinsRewarded:desc':
    'rr.referrer_coins_rewarded DESC, rr.created_at DESC',
  'referrerCoinsRewarded:asc':
    'rr.referrer_coins_rewarded ASC, rr.created_at DESC',
};

const ADMIN_WALLET_LEDGER_SORT_SQL_MAP: Record<
  AdminWalletLedgerSortOption,
  string
> = {
  'createdAt:desc': 'cl.created_at DESC, cl.id DESC',
  'createdAt:asc': 'cl.created_at ASC, cl.id ASC',
  'id:desc': 'cl.id DESC',
  'id:asc': 'cl.id ASC',
  'amount:desc': 'cl.amount DESC, cl.id DESC',
  'amount:asc': 'cl.amount ASC, cl.id ASC',
};

const ADMIN_AUDIT_LOGS_SORT_SQL_MAP: Record<AdminAuditLogsSortOption, string> =
  {
    'createdAt:desc': 'bal.created_at DESC, bal.id DESC',
    'createdAt:asc': 'bal.created_at ASC, bal.id ASC',
    'id:desc': 'bal.id DESC',
    'id:asc': 'bal.id ASC',
  };

const ADMIN_WALLETS_SORT_SQL_MAP: Record<AdminWalletsSortOption, string> = {
  'updatedAt:desc': 'uw.updated_at DESC, uw.user_id DESC',
  'updatedAt:asc': 'uw.updated_at ASC, uw.user_id ASC',
  'coinBalance:desc': 'uw.coin_balance DESC, uw.user_id DESC',
  'coinBalance:asc': 'uw.coin_balance ASC, uw.user_id ASC',
  'lockedCoin:desc':
    'uw.locked_coin DESC, uw.coin_balance DESC, uw.user_id DESC',
  'userId:asc': 'uw.user_id ASC',
  'userId:desc': 'uw.user_id DESC',
};

export interface DashboardRevenueAggregateRow {
  verified_paid_amount_vnd: string | number;
  verified_paid_count: string | number;
  pending_count: string | number;
  pending_amount_vnd: string | number;
  failed_count: string | number;
  expired_count: string | number;
  initial_paid_amount_vnd: string | number;
  renewal_paid_amount_vnd: string | number;
}

export interface DashboardProviderRevenueRow {
  provider: string;
  paid_count: string | number;
  paid_amount_vnd: string | number;
}

export interface DashboardSubscriptionAggregateRow {
  total_subscriptions: string | number;
  active_count: string | number;
  past_due_count: string | number;
  paid_pending_sync_count: string | number;
  trialing_count: string | number;
  cancelled_count: string | number;
  expired_count: string | number;
  auto_renew_enabled_count: string | number;
}

export interface DashboardPlanSubscriptionRow {
  plan_id: string | number;
  plan_code: string;
  plan_name: string;
  total_count: string | number;
  active_count: string | number;
}

export interface DashboardCoinAggregateRow {
  total_coins_issued: string | number;
  credit_transaction_count: string | number;
  total_coins_spent: string | number;
  debit_transaction_count: string | number;
}

export interface DashboardCoinReasonRow {
  reason_code: string;
  credit_coins: string | number;
  debit_coins: string | number;
  transaction_count: string | number;
}

export interface DashboardWalletSnapshotRow {
  wallet_count: string | number;
  total_coin_balance: string | number;
  total_locked_coin: string | number;
  total_available_coin: string | number;
}

export interface DashboardWithdrawalAggregateRow {
  total_requests: string | number;
  pending_count: string | number;
  pending_coin_amount: string | number;
  pending_net_vnd: string | number;
  approved_count: string | number;
  approved_coin_amount: string | number;
  approved_net_vnd: string | number;
  processing_payout_count: string | number;
  processing_payout_coin_amount: string | number;
  processing_payout_net_vnd: string | number;
  paid_count: string | number;
  paid_coin_amount: string | number;
  paid_net_vnd: string | number;
  rejected_count: string | number;
  auto_rejected_count: string | number;
  rejected_total_coin_amount: string | number;
}

export interface DashboardVoucherRedemptionAggregateRow {
  total_redemptions: string | number;
  issued_count: string | number;
  used_count: string | number;
  wallet_exchange_count: string | number;
  lucky_spin_count: string | number;
  total_coins_spent: string | number;
}

export interface DashboardReferralAggregateRow {
  total_records: string | number;
  rewarded_count: string | number;
  pending_eligibility_count: string | number;
  policy_blocked_count: string | number;
  total_referrer_coins_rewarded: string | number;
  total_referee_coins_rewarded: string | number;
}

export interface AdminPaymentRow {
  id: string;
  user_id: number | string;
  subscription_id: number | string | null;
  plan_id: number | string;
  plan_code: string;
  plan_name: string;
  order_code: string;
  transaction_type: string;
  amount: number | string;
  amount_paid: number | string;
  provider: string;
  provider_tx_id: string | null;
  payment_data: Record<string, unknown> | null;
  plan_snapshot: Record<string, unknown> | null;
  status: string;
  paid_at: Date | string | null;
  expires_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface AdminSubscriptionRow {
  id: number | string;
  user_id: number | string;
  plan_id: number | string;
  plan_code: string;
  plan_name: string;
  plan_price: number | string;
  plan_billing_cycle_days: number | string;
  status: string;
  auto_renew: boolean;
  preferred_provider: string | null;
  started_at: Date | string | null;
  expires_at: Date | string | null;
  next_billing_at: Date | string | null;
  cancelled_at: Date | string | null;
  renewal_metadata: Record<string, unknown> | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface AdminSubscriptionMandateMaskedRow {
  id: string;
  user_id: number | string;
  subscription_id: string | null;
  provider: string;
  status: string;
  bank_bin: string;
  bank_code: string;
  bank_name: string;
  masked_account: string | null;
  masked_phone: string;
  updated_at: Date | string;
}

export interface AdminReferralRow {
  id: string;
  referrer_user_id: number | string;
  referred_user_id: number | string;
  referral_code: string;
  reward_stage: string;
  source_service: string;
  config_version: number | string;
  reward_snapshot: Record<string, unknown> | null;
  status: string;
  referrer_coins_rewarded: number | string;
  referee_coins_rewarded: number | string;
  referrer_ledger_id: number | string | null;
  referee_ledger_id: number | string | null;
  qualified_at: Date | string | null;
  rewarded_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface AdminWalletLedgerRow {
  id: number | string;
  user_id: number | string;
  amount: number | string;
  balance_after: number | string;
  reason_code: string;
  ref_type: string | null;
  ref_id: string | null;
  description: string | null;
  created_at: Date | string;
}

export interface AdminBillingAuditLogRow {
  id: number | string;
  actor_type: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  request_id: string | null;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  created_at: Date | string;
}

export interface AdminWalletSummaryRow {
  user_id: number | string;
  coin_balance: number | string;
  locked_coin: number | string;
  available_coin: number | string;
  current_streak: number | string;
  last_checkin_date: string | Date | null;
  updated_at: Date | string;
}

export interface AdminWalletLedgerUserAggregateRow {
  user_id: number | string;
  total_earned: number | string;
  total_spent: number | string;
  transaction_count: number | string;
}

/**
 * Repository thuần ĐỌC (Read-Only) trên `billing_db` cho Admin Dashboard, List Endpoints & Audit Logs (Prompt 37).
 * Nghiêm cấm JOIN chéo DB sang SVC-1..4 và nghiêm cấm cung cấp hàm sửa/xóa `coin_ledger` hoặc `billing_audit_log`.
 */
@Injectable()
export class AdminBillingReportingRepository {
  async getDashboardAggregates(
    manager: EntityManager,
    filter: { fromUtc: Date | null; toUtc: Date | null },
  ): Promise<{
    revenue: DashboardRevenueAggregateRow;
    revenueByProvider: DashboardProviderRevenueRow[];
    subscriptions: DashboardSubscriptionAggregateRow;
    subscriptionsByPlan: DashboardPlanSubscriptionRow[];
    coins: DashboardCoinAggregateRow;
    coinsByReason: DashboardCoinReasonRow[];
    walletSnapshot: DashboardWalletSnapshotRow;
    withdrawals: DashboardWithdrawalAggregateRow;
    voucherRedemptions: DashboardVoucherRedemptionAggregateRow;
    referrals: DashboardReferralAggregateRow;
  }> {
    const timeParams = [filter.fromUtc, filter.toUtc];

    const [
      revenueRows,
      revenueByProvider,
      subscriptionRows,
      subscriptionsByPlan,
      coinRows,
      coinsByReason,
      walletSnapshot,
      withdrawals,
      voucherRedemptions,
      referrals,
    ] = await Promise.all([
      manager.query<DashboardRevenueAggregateRow[]>(
        `/* ADMIN_REPORT_DASHBOARD_REVENUE */
         SELECT COALESCE(SUM(CASE WHEN pt.amount_paid > 0 THEN pt.amount_paid ELSE pt.amount END)
                  FILTER (WHERE pt.status IN ('PAID', 'PAID_PENDING_SYNC')), 0) AS verified_paid_amount_vnd,
                COUNT(*) FILTER (WHERE pt.status IN ('PAID', 'PAID_PENDING_SYNC'))::int AS verified_paid_count,
                COUNT(*) FILTER (WHERE pt.status = 'PENDING')::int AS pending_count,
                COALESCE(SUM(pt.amount) FILTER (WHERE pt.status = 'PENDING'), 0) AS pending_amount_vnd,
                COUNT(*) FILTER (WHERE pt.status IN ('FAILED', 'CANCELLED'))::int AS failed_count,
                COUNT(*) FILTER (WHERE pt.status = 'EXPIRED')::int AS expired_count,
                COALESCE(SUM(CASE WHEN pt.amount_paid > 0 THEN pt.amount_paid ELSE pt.amount END)
                  FILTER (WHERE pt.status IN ('PAID', 'PAID_PENDING_SYNC') AND COALESCE(UPPER(pt.transaction_type), 'INITIAL') = 'INITIAL'), 0) AS initial_paid_amount_vnd,
                COALESCE(SUM(CASE WHEN pt.amount_paid > 0 THEN pt.amount_paid ELSE pt.amount END)
                  FILTER (WHERE pt.status IN ('PAID', 'PAID_PENDING_SYNC') AND UPPER(pt.transaction_type) = 'RENEWAL'), 0) AS renewal_paid_amount_vnd
           FROM payment_transaction pt
          WHERE pt.deleted_at IS NULL
            AND ($1::timestamptz IS NULL OR COALESCE(pt.paid_at, pt.created_at) >= $1)
            AND ($2::timestamptz IS NULL OR COALESCE(pt.paid_at, pt.created_at) <= $2)`,
        timeParams,
      ),
      manager.query<DashboardProviderRevenueRow[]>(
        `/* ADMIN_REPORT_DASHBOARD_REVENUE_BY_PROVIDER */
         SELECT UPPER(COALESCE(pt.provider, 'UNKNOWN')) AS provider,
                COUNT(*)::int AS paid_count,
                COALESCE(SUM(CASE WHEN pt.amount_paid > 0 THEN pt.amount_paid ELSE pt.amount END), 0) AS paid_amount_vnd
           FROM payment_transaction pt
          WHERE pt.deleted_at IS NULL
            AND pt.status IN ('PAID', 'PAID_PENDING_SYNC')
            AND ($1::timestamptz IS NULL OR COALESCE(pt.paid_at, pt.created_at) >= $1)
            AND ($2::timestamptz IS NULL OR COALESCE(pt.paid_at, pt.created_at) <= $2)
          GROUP BY UPPER(COALESCE(pt.provider, 'UNKNOWN'))
          ORDER BY paid_amount_vnd DESC, provider ASC`,
        timeParams,
      ),
      manager.query<DashboardSubscriptionAggregateRow[]>(
        `/* ADMIN_REPORT_DASHBOARD_SUBSCRIPTIONS */
         SELECT COUNT(*)::int AS total_subscriptions,
                COUNT(*) FILTER (WHERE us.status = 'ACTIVE')::int AS active_count,
                COUNT(*) FILTER (WHERE us.status = 'PAST_DUE')::int AS past_due_count,
                COUNT(*) FILTER (WHERE us.status = 'PAID_PENDING_SYNC')::int AS paid_pending_sync_count,
                COUNT(*) FILTER (WHERE us.status = 'TRIALING')::int AS trialing_count,
                COUNT(*) FILTER (WHERE us.status = 'CANCELLED')::int AS cancelled_count,
                COUNT(*) FILTER (WHERE us.status = 'EXPIRED')::int AS expired_count,
                COUNT(*) FILTER (WHERE us.auto_renew = TRUE)::int AS auto_renew_enabled_count
           FROM user_subscription us
          WHERE ($1::timestamptz IS NULL OR us.created_at >= $1)
            AND ($2::timestamptz IS NULL OR us.created_at <= $2)`,
        timeParams,
      ),
      manager.query<DashboardPlanSubscriptionRow[]>(
        `/* ADMIN_REPORT_DASHBOARD_SUBSCRIPTIONS_BY_PLAN */
         SELECT sp.id AS plan_id,
                sp.code AS plan_code,
                sp.name AS plan_name,
                COUNT(us.id)::int AS total_count,
                COUNT(us.id) FILTER (WHERE us.status = 'ACTIVE')::int AS active_count
           FROM user_subscription us
           JOIN subscription_plan sp ON sp.id = us.plan_id
          WHERE ($1::timestamptz IS NULL OR us.created_at >= $1)
            AND ($2::timestamptz IS NULL OR us.created_at <= $2)
          GROUP BY sp.id, sp.code, sp.name
          ORDER BY active_count DESC, total_count DESC, sp.id ASC`,
        timeParams,
      ),
      manager.query<DashboardCoinAggregateRow[]>(
        `/* ADMIN_REPORT_DASHBOARD_COINS */
         SELECT COALESCE(SUM(cl.amount) FILTER (WHERE cl.amount > 0), 0) AS total_coins_issued,
                COUNT(*) FILTER (WHERE cl.amount > 0)::int AS credit_transaction_count,
                COALESCE(SUM(-cl.amount) FILTER (WHERE cl.amount < 0), 0) AS total_coins_spent,
                COUNT(*) FILTER (WHERE cl.amount < 0)::int AS debit_transaction_count
           FROM coin_ledger cl
          WHERE ($1::timestamptz IS NULL OR cl.created_at >= $1)
            AND ($2::timestamptz IS NULL OR cl.created_at <= $2)`,
        timeParams,
      ),
      manager.query<DashboardCoinReasonRow[]>(
        `/* ADMIN_REPORT_DASHBOARD_COINS_BY_REASON */
         SELECT cl.reason_code,
                COALESCE(SUM(cl.amount) FILTER (WHERE cl.amount > 0), 0) AS credit_coins,
                COALESCE(SUM(-cl.amount) FILTER (WHERE cl.amount < 0), 0) AS debit_coins,
                COUNT(*)::int AS transaction_count
           FROM coin_ledger cl
          WHERE ($1::timestamptz IS NULL OR cl.created_at >= $1)
            AND ($2::timestamptz IS NULL OR cl.created_at <= $2)
          GROUP BY cl.reason_code
          ORDER BY transaction_count DESC, cl.reason_code ASC`,
        timeParams,
      ),
      this.queryWalletSnapshotSafe(manager),
      this.queryWithdrawalAggregatesSafe(manager, timeParams),
      this.queryVoucherRedemptionAggregatesSafe(manager, timeParams),
      this.queryReferralAggregatesSafe(manager, timeParams),
    ]);

    return {
      revenue: revenueRows[0] ?? {
        verified_paid_amount_vnd: 0,
        verified_paid_count: 0,
        pending_count: 0,
        pending_amount_vnd: 0,
        failed_count: 0,
        expired_count: 0,
        initial_paid_amount_vnd: 0,
        renewal_paid_amount_vnd: 0,
      },
      revenueByProvider,
      subscriptions: subscriptionRows[0] ?? {
        total_subscriptions: 0,
        active_count: 0,
        past_due_count: 0,
        paid_pending_sync_count: 0,
        trialing_count: 0,
        cancelled_count: 0,
        expired_count: 0,
        auto_renew_enabled_count: 0,
      },
      subscriptionsByPlan,
      coins: coinRows[0] ?? {
        total_coins_issued: 0,
        credit_transaction_count: 0,
        total_coins_spent: 0,
        debit_transaction_count: 0,
      },
      coinsByReason,
      walletSnapshot,
      withdrawals,
      voucherRedemptions,
      referrals,
    };
  }

  private async queryWalletSnapshotSafe(
    manager: EntityManager,
  ): Promise<DashboardWalletSnapshotRow> {
    try {
      const rows = await manager.query<DashboardWalletSnapshotRow[]>(
        `/* ADMIN_REPORT_DASHBOARD_WALLET_SNAPSHOT */
         SELECT COUNT(*)::int AS wallet_count,
                COALESCE(SUM(uw.coin_balance), 0) AS total_coin_balance,
                COALESCE(SUM(uw.locked_coin), 0) AS total_locked_coin,
                COALESCE(SUM(uw.available_coin), 0) AS total_available_coin
           FROM user_wallet uw`,
      );
      return (
        rows[0] ?? {
          wallet_count: 0,
          total_coin_balance: 0,
          total_locked_coin: 0,
          total_available_coin: 0,
        }
      );
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows = await manager.query<
        Array<{
          wallet_count: string | number;
          total_coin_balance: string | number;
        }>
      >(
        `SELECT COUNT(*)::int AS wallet_count,
                COALESCE(SUM(uw.coin_balance), 0) AS total_coin_balance
           FROM user_wallet uw`,
      );
      const totalBalance = Number(rows[0]?.total_coin_balance ?? 0);
      return {
        wallet_count: Number(rows[0]?.wallet_count ?? 0),
        total_coin_balance: totalBalance,
        total_locked_coin: 0,
        total_available_coin: totalBalance,
      };
    }
  }

  private async queryWithdrawalAggregatesSafe(
    manager: EntityManager,
    timeParams: Array<Date | null>,
  ): Promise<DashboardWithdrawalAggregateRow> {
    const empty: DashboardWithdrawalAggregateRow = {
      total_requests: 0,
      pending_count: 0,
      pending_coin_amount: 0,
      pending_net_vnd: 0,
      approved_count: 0,
      approved_coin_amount: 0,
      approved_net_vnd: 0,
      processing_payout_count: 0,
      processing_payout_coin_amount: 0,
      processing_payout_net_vnd: 0,
      paid_count: 0,
      paid_coin_amount: 0,
      paid_net_vnd: 0,
      rejected_count: 0,
      auto_rejected_count: 0,
      rejected_total_coin_amount: 0,
    };
    try {
      const rows = await manager.query<DashboardWithdrawalAggregateRow[]>(
        `/* ADMIN_REPORT_DASHBOARD_WITHDRAWALS */
         SELECT COUNT(*)::int AS total_requests,
                COUNT(*) FILTER (WHERE cwr.status = 'PENDING')::int AS pending_count,
                COALESCE(SUM(cwr.coin_amount) FILTER (WHERE cwr.status = 'PENDING'), 0) AS pending_coin_amount,
                COALESCE(SUM(cwr.net_vnd) FILTER (WHERE cwr.status = 'PENDING'), 0) AS pending_net_vnd,
                COUNT(*) FILTER (WHERE cwr.status = 'APPROVED')::int AS approved_count,
                COALESCE(SUM(cwr.coin_amount) FILTER (WHERE cwr.status = 'APPROVED'), 0) AS approved_coin_amount,
                COALESCE(SUM(cwr.net_vnd) FILTER (WHERE cwr.status = 'APPROVED'), 0) AS approved_net_vnd,
                COUNT(*) FILTER (WHERE cwr.status = 'PROCESSING_PAYOUT')::int AS processing_payout_count,
                COALESCE(SUM(cwr.coin_amount) FILTER (WHERE cwr.status = 'PROCESSING_PAYOUT'), 0) AS processing_payout_coin_amount,
                COALESCE(SUM(cwr.net_vnd) FILTER (WHERE cwr.status = 'PROCESSING_PAYOUT'), 0) AS processing_payout_net_vnd,
                COUNT(*) FILTER (WHERE cwr.status = 'PAID')::int AS paid_count,
                COALESCE(SUM(cwr.coin_amount) FILTER (WHERE cwr.status = 'PAID'), 0) AS paid_coin_amount,
                COALESCE(SUM(cwr.net_vnd) FILTER (WHERE cwr.status = 'PAID'), 0) AS paid_net_vnd,
                COUNT(*) FILTER (WHERE cwr.status = 'REJECTED')::int AS rejected_count,
                COUNT(*) FILTER (WHERE cwr.status = 'AUTO_REJECTED')::int AS auto_rejected_count,
                COALESCE(SUM(cwr.coin_amount) FILTER (WHERE cwr.status IN ('REJECTED', 'AUTO_REJECTED')), 0) AS rejected_total_coin_amount
           FROM coin_withdrawal_request cwr
          WHERE ($1::timestamptz IS NULL OR cwr.created_at >= $1)
            AND ($2::timestamptz IS NULL OR cwr.created_at <= $2)`,
        timeParams,
      );
      return rows[0] ?? empty;
    } catch (error: unknown) {
      if (pgErrorCode(error) === '42P01') {
        return empty;
      }
      throw error;
    }
  }

  private async queryVoucherRedemptionAggregatesSafe(
    manager: EntityManager,
    timeParams: Array<Date | null>,
  ): Promise<DashboardVoucherRedemptionAggregateRow> {
    const empty: DashboardVoucherRedemptionAggregateRow = {
      total_redemptions: 0,
      issued_count: 0,
      used_count: 0,
      wallet_exchange_count: 0,
      lucky_spin_count: 0,
      total_coins_spent: 0,
    };
    try {
      const rows = await manager.query<
        DashboardVoucherRedemptionAggregateRow[]
      >(
        `/* ADMIN_REPORT_DASHBOARD_VOUCHER_REDEMPTIONS */
         SELECT COUNT(*)::int AS total_redemptions,
                COUNT(*) FILTER (WHERE vr.status = 'ISSUED')::int AS issued_count,
                COUNT(*) FILTER (WHERE vr.status = 'USED')::int AS used_count,
                COUNT(*) FILTER (WHERE vr.channel = 'WALLET_EXCHANGE')::int AS wallet_exchange_count,
                COUNT(*) FILTER (WHERE vr.channel = 'LUCKY_SPIN')::int AS lucky_spin_count,
                COALESCE(SUM(vr.cost_coin), 0) AS total_coins_spent
           FROM voucher_redemption vr
          WHERE ($1::timestamptz IS NULL OR vr.redeemed_at >= $1)
            AND ($2::timestamptz IS NULL OR vr.redeemed_at <= $2)`,
        timeParams,
      );
      return rows[0] ?? empty;
    } catch (error: unknown) {
      if (pgErrorCode(error) === '42P01') {
        return empty;
      }
      throw error;
    }
  }

  private async queryReferralAggregatesSafe(
    manager: EntityManager,
    timeParams: Array<Date | null>,
  ): Promise<DashboardReferralAggregateRow> {
    const empty: DashboardReferralAggregateRow = {
      total_records: 0,
      rewarded_count: 0,
      pending_eligibility_count: 0,
      policy_blocked_count: 0,
      total_referrer_coins_rewarded: 0,
      total_referee_coins_rewarded: 0,
    };
    try {
      const rows = await manager.query<DashboardReferralAggregateRow[]>(
        `/* ADMIN_REPORT_DASHBOARD_REFERRALS */
         SELECT COUNT(*)::int AS total_records,
                COUNT(*) FILTER (WHERE rr.status = 'REWARDED')::int AS rewarded_count,
                COUNT(*) FILTER (WHERE rr.status = 'PENDING_ELIGIBILITY')::int AS pending_eligibility_count,
                COUNT(*) FILTER (WHERE rr.status = 'POLICY_BLOCKED')::int AS policy_blocked_count,
                COALESCE(SUM(rr.referrer_coins_rewarded) FILTER (WHERE rr.status = 'REWARDED'), 0) AS total_referrer_coins_rewarded,
                COALESCE(SUM(rr.referee_coins_rewarded) FILTER (WHERE rr.status = 'REWARDED'), 0) AS total_referee_coins_rewarded
           FROM referral_reward_record rr
          WHERE ($1::timestamptz IS NULL OR rr.created_at >= $1)
            AND ($2::timestamptz IS NULL OR rr.created_at <= $2)`,
        timeParams,
      );
      return rows[0] ?? empty;
    } catch (error: unknown) {
      if (pgErrorCode(error) === '42P01') {
        return empty;
      }
      throw error;
    }
  }

  async findAdminPaymentsPage(
    manager: EntityManager,
    filter: {
      userId: number | null;
      status: string | null;
      provider: string | null;
      transactionType: string | null;
      paymentMethod: string | null;
      planCode: string | null;
      search: string | null;
      fromUtc: Date | null;
      toUtc: Date | null;
      sort: AdminPaymentsSortOption;
      page: number;
      limit: number;
    },
  ): Promise<{ rows: AdminPaymentRow[]; total: number }> {
    const baseParams = [
      filter.userId,
      filter.status,
      filter.provider,
      filter.transactionType,
      filter.paymentMethod,
      filter.planCode,
      filter.search,
      filter.fromUtc,
      filter.toUtc,
    ];
    const orderBySql = ADMIN_PAYMENTS_SORT_SQL_MAP[filter.sort];
    const offset = (filter.page - 1) * filter.limit;

    const whereClause = `
      pt.deleted_at IS NULL
      AND ($1::int IS NULL OR pt.user_id = $1)
      AND ($2::text IS NULL OR UPPER(pt.status) = $2)
      AND ($3::text IS NULL OR UPPER(pt.provider) = $3)
      AND ($4::text IS NULL OR UPPER(COALESCE(pt.transaction_type, 'INITIAL')) = $4)
      AND (
            $5::text IS NULL
            OR UPPER(
                 COALESCE(
                   pt.payment_data->>'paymentMethod',
                   CASE WHEN UPPER(COALESCE(pt.transaction_type, 'INITIAL')) = 'RENEWAL' THEN 'DIRECT_DEBIT' ELSE 'BANK_TRANSFER' END
                 )
               ) = $5
          )
      AND ($6::text IS NULL OR UPPER(sp.code) = $6)
      AND (
            $7::text IS NULL
            OR LOWER(pt.order_code) LIKE '%' || LOWER($7) || '%'
            OR LOWER(COALESCE(pt.provider_tx_id, '')) LIKE '%' || LOWER($7) || '%'
            OR LOWER(pt.id::text) LIKE '%' || LOWER($7) || '%'
            OR LOWER(sp.code) LIKE '%' || LOWER($7) || '%'
            OR LOWER(COALESCE(sp.name, '')) LIKE '%' || LOWER($7) || '%'
            OR pt.user_id::text = LTRIM(TRIM($7), '#')
          )
      AND ($8::timestamptz IS NULL OR pt.created_at >= $8)
      AND ($9::timestamptz IS NULL OR pt.created_at <= $9)
    `;

    const [countRows, rows] = await Promise.all([
      manager.query<Array<{ total: number | string }>>(
        `/* ADMIN_REPORT_PAYMENTS_COUNT */
         SELECT COUNT(*)::int AS total
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE ${whereClause}`,
        baseParams,
      ),
      manager.query<AdminPaymentRow[]>(
        `/* ADMIN_REPORT_PAYMENTS_PAGE */
         SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                sp.code AS plan_code,
                sp.name AS plan_name,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.plan_snapshot,
                pt.status,
                pt.paid_at,
                pt.expires_at,
                pt.created_at,
                pt.updated_at
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE ${whereClause}
          ORDER BY ${orderBySql}
          LIMIT $10 OFFSET $11`,
        [...baseParams, filter.limit, offset],
      ),
    ]);

    return {
      rows,
      total: Number(countRows[0]?.total ?? 0),
    };
  }

  async findAdminSubscriptionsPage(
    manager: EntityManager,
    filter: {
      userId: number | null;
      status: string | null;
      planCode: string | null;
      autoRenew: boolean | null;
      preferredProvider: string | null;
      fromUtc: Date | null;
      toUtc: Date | null;
      sort: AdminSubscriptionsSortOption;
      page: number;
      limit: number;
    },
  ): Promise<{
    rows: AdminSubscriptionRow[];
    mandates: AdminSubscriptionMandateMaskedRow[];
    total: number;
  }> {
    const baseParams = [
      filter.userId,
      filter.status,
      filter.planCode,
      filter.autoRenew,
      filter.preferredProvider,
      filter.fromUtc,
      filter.toUtc,
    ];
    const orderBySql = ADMIN_SUBSCRIPTIONS_SORT_SQL_MAP[filter.sort];
    const offset = (filter.page - 1) * filter.limit;

    const whereClause = `
      ($1::int IS NULL OR us.user_id = $1)
      AND ($2::text IS NULL OR UPPER(us.status) = $2)
      AND ($3::text IS NULL OR UPPER(sp.code) = $3)
      AND ($4::boolean IS NULL OR us.auto_renew = $4)
      AND ($5::text IS NULL OR UPPER(COALESCE(us.preferred_provider, '')) = $5)
      AND ($6::timestamptz IS NULL OR us.created_at >= $6)
      AND ($7::timestamptz IS NULL OR us.created_at <= $7)
    `;

    const [countRows, rows] = await Promise.all([
      manager.query<Array<{ total: number | string }>>(
        `/* ADMIN_REPORT_SUBSCRIPTIONS_COUNT */
         SELECT COUNT(*)::int AS total
           FROM user_subscription us
           JOIN subscription_plan sp ON sp.id = us.plan_id
          WHERE ${whereClause}`,
        baseParams,
      ),
      manager.query<AdminSubscriptionRow[]>(
        `/* ADMIN_REPORT_SUBSCRIPTIONS_PAGE */
         SELECT us.id,
                us.user_id,
                us.plan_id,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                us.status,
                us.auto_renew,
                us.preferred_provider,
                us.started_at,
                us.expires_at,
                us.next_billing_at,
                us.cancelled_at,
                us.renewal_metadata,
                us.created_at,
                us.updated_at
           FROM user_subscription us
           JOIN subscription_plan sp ON sp.id = us.plan_id
          WHERE ${whereClause}
          ORDER BY ${orderBySql}
          LIMIT $8 OFFSET $9`,
        [...baseParams, filter.limit, offset],
      ),
    ]);

    const userIds = Array.from(
      new Set(rows.map((r) => Number(r.user_id)).filter((id) => id > 0)),
    );
    let mandates: AdminSubscriptionMandateMaskedRow[] = [];
    if (userIds.length > 0) {
      try {
        mandates = await manager.query<AdminSubscriptionMandateMaskedRow[]>(
          `/* ADMIN_REPORT_SUBSCRIPTION_MANDATES */
           SELECT ddm.id,
                  ddm.user_id,
                  ddm.subscription_id,
                  ddm.provider,
                  ddm.status,
                  ddm.bank_bin,
                  ddm.bank_code,
                  ddm.bank_name,
                  ddm.masked_account,
                  ddm.masked_phone,
                  ddm.updated_at
             FROM direct_debit_mandate ddm
            WHERE ddm.user_id = ANY($1::int[])
            ORDER BY CASE WHEN ddm.status = 'ACTIVE' THEN 0 ELSE 1 END ASC,
                     ddm.updated_at DESC`,
          [userIds],
        );
      } catch (error: unknown) {
        if (pgErrorCode(error) !== '42P01') {
          throw error;
        }
      }
    }

    return {
      rows,
      mandates,
      total: Number(countRows[0]?.total ?? 0),
    };
  }

  async findAdminReferralsPage(
    manager: EntityManager,
    filter: {
      referrerUserId: number | null;
      referredUserId: number | null;
      referralCode: string | null;
      status: string | null;
      rewardStage: string | null;
      fromUtc: Date | null;
      toUtc: Date | null;
      sort: AdminReferralsSortOption;
      page: number;
      limit: number;
    },
  ): Promise<{
    summary: DashboardReferralAggregateRow;
    rows: AdminReferralRow[];
    total: number;
  }> {
    const emptySummary: DashboardReferralAggregateRow = {
      total_records: 0,
      rewarded_count: 0,
      pending_eligibility_count: 0,
      policy_blocked_count: 0,
      total_referrer_coins_rewarded: 0,
      total_referee_coins_rewarded: 0,
    };

    const baseParams = [
      filter.referrerUserId,
      filter.referredUserId,
      filter.referralCode,
      filter.status,
      filter.rewardStage,
      filter.fromUtc,
      filter.toUtc,
    ];
    const orderBySql = ADMIN_REFERRALS_SORT_SQL_MAP[filter.sort];
    const offset = (filter.page - 1) * filter.limit;

    const whereClause = `
      ($1::int IS NULL OR rr.referrer_user_id = $1)
      AND ($2::int IS NULL OR rr.referred_user_id = $2)
      AND ($3::text IS NULL OR UPPER(rr.referral_code) = $3)
      AND ($4::text IS NULL OR UPPER(rr.status) = $4)
      AND ($5::text IS NULL OR UPPER(rr.reward_stage) = $5)
      AND ($6::timestamptz IS NULL OR rr.created_at >= $6)
      AND ($7::timestamptz IS NULL OR rr.created_at <= $7)
    `;

    try {
      const [summaryRows, rows] = await Promise.all([
        manager.query<DashboardReferralAggregateRow[]>(
          `/* ADMIN_REPORT_REFERRALS_SUMMARY */
           SELECT COUNT(*)::int AS total_records,
                  COUNT(*) FILTER (WHERE rr.status = 'REWARDED')::int AS rewarded_count,
                  COUNT(*) FILTER (WHERE rr.status = 'PENDING_ELIGIBILITY')::int AS pending_eligibility_count,
                  COUNT(*) FILTER (WHERE rr.status = 'POLICY_BLOCKED')::int AS policy_blocked_count,
                  COALESCE(SUM(rr.referrer_coins_rewarded) FILTER (WHERE rr.status = 'REWARDED'), 0) AS total_referrer_coins_rewarded,
                  COALESCE(SUM(rr.referee_coins_rewarded) FILTER (WHERE rr.status = 'REWARDED'), 0) AS total_referee_coins_rewarded
             FROM referral_reward_record rr
            WHERE ${whereClause}`,
          baseParams,
        ),
        manager.query<AdminReferralRow[]>(
          `/* ADMIN_REPORT_REFERRALS_PAGE */
           SELECT rr.id,
                  rr.referrer_user_id,
                  rr.referred_user_id,
                  rr.referral_code,
                  rr.reward_stage,
                  rr.source_service,
                  rr.config_version,
                  rr.reward_snapshot,
                  rr.status,
                  rr.referrer_coins_rewarded,
                  rr.referee_coins_rewarded,
                  rr.referrer_ledger_id,
                  rr.referee_ledger_id,
                  rr.qualified_at,
                  rr.rewarded_at,
                  rr.created_at,
                  rr.updated_at
             FROM referral_reward_record rr
            WHERE ${whereClause}
            ORDER BY ${orderBySql}
            LIMIT $8 OFFSET $9`,
          [...baseParams, filter.limit, offset],
        ),
      ]);

      const summary = summaryRows[0] ?? emptySummary;
      return {
        summary,
        rows,
        total: Number(summary.total_records ?? 0),
      };
    } catch (error: unknown) {
      if (pgErrorCode(error) === '42P01') {
        return { summary: emptySummary, rows: [], total: 0 };
      }
      throw error;
    }
  }

  async findAdminWalletLedgerPage(
    manager: EntityManager,
    filter: {
      userId: number | null;
      type: 'CREDIT' | 'DEBIT' | null;
      reasonCode: string | null;
      refType: string | null;
      refId: string | null;
      fromUtc: Date | null;
      toUtc: Date | null;
      sort: AdminWalletLedgerSortOption;
      page: number;
      limit: number;
    },
  ): Promise<{ rows: AdminWalletLedgerRow[]; total: number }> {
    const baseParams = [
      filter.userId,
      filter.type,
      filter.reasonCode,
      filter.refType,
      filter.refId,
      filter.fromUtc,
      filter.toUtc,
    ];
    const orderBySql = ADMIN_WALLET_LEDGER_SORT_SQL_MAP[filter.sort];
    const offset = (filter.page - 1) * filter.limit;

    const whereClause = `
      ($1::int IS NULL OR cl.user_id = $1)
      AND (
            $2::text IS NULL
            OR ($2 = 'CREDIT' AND cl.amount > 0)
            OR ($2 = 'DEBIT' AND cl.amount < 0)
          )
      AND ($3::text IS NULL OR UPPER(cl.reason_code) = $3)
      AND ($4::text IS NULL OR UPPER(COALESCE(cl.ref_type, '')) = $4)
      AND ($5::text IS NULL OR cl.ref_id = $5)
      AND ($6::timestamptz IS NULL OR cl.created_at >= $6)
      AND ($7::timestamptz IS NULL OR cl.created_at <= $7)
    `;

    const [countRows, rows] = await Promise.all([
      manager.query<Array<{ total: number | string }>>(
        `/* ADMIN_REPORT_WALLET_LEDGER_COUNT */
         SELECT COUNT(*)::int AS total
           FROM coin_ledger cl
          WHERE ${whereClause}`,
        baseParams,
      ),
      manager.query<AdminWalletLedgerRow[]>(
        `/* ADMIN_REPORT_WALLET_LEDGER_PAGE */
         SELECT cl.id,
                cl.user_id,
                cl.amount,
                cl.balance_after,
                cl.reason_code,
                cl.ref_type,
                cl.ref_id,
                cl.description,
                cl.created_at
           FROM coin_ledger cl
          WHERE ${whereClause}
          ORDER BY ${orderBySql}
          LIMIT $8 OFFSET $9`,
        [...baseParams, filter.limit, offset],
      ),
    ]);

    return {
      rows,
      total: Number(countRows[0]?.total ?? 0),
    };
  }

  async findAdminBillingAuditLogsPage(
    manager: EntityManager,
    filter: {
      actorType: string | null;
      actorId: string | null;
      action: string | null;
      entityType: string | null;
      entityId: string | null;
      requestId: string | null;
      categoryEntityTypes: string[] | null;
      fromUtc: Date | null;
      toUtc: Date | null;
      sort: AdminAuditLogsSortOption;
      page: number;
      limit: number;
    },
  ): Promise<{ rows: AdminBillingAuditLogRow[]; total: number }> {
    const baseParams = [
      filter.actorType,
      filter.actorId,
      filter.action,
      filter.entityType,
      filter.entityId,
      filter.requestId,
      filter.categoryEntityTypes,
      filter.fromUtc,
      filter.toUtc,
    ];
    const orderBySql = ADMIN_AUDIT_LOGS_SORT_SQL_MAP[filter.sort];
    const offset = (filter.page - 1) * filter.limit;

    const whereClause = `
      ($1::text IS NULL OR UPPER(bal.actor_type) = $1)
      AND ($2::text IS NULL OR bal.actor_id = $2)
      AND ($3::text IS NULL OR UPPER(bal.action) = $3)
      AND ($4::text IS NULL OR UPPER(bal.entity_type) = $4)
      AND ($5::text IS NULL OR bal.entity_id = $5)
      AND ($6::text IS NULL OR bal.request_id = $6)
      AND ($7::text[] IS NULL OR UPPER(bal.entity_type) = ANY($7::text[]))
      AND ($8::timestamptz IS NULL OR bal.created_at >= $8)
      AND ($9::timestamptz IS NULL OR bal.created_at <= $9)
    `;

    try {
      const [countRows, rows] = await Promise.all([
        manager.query<Array<{ total: number | string }>>(
          `/* ADMIN_REPORT_AUDIT_LOGS_COUNT */
           SELECT COUNT(*)::int AS total
             FROM billing_audit_log bal
            WHERE ${whereClause}`,
          baseParams,
        ),
        manager.query<AdminBillingAuditLogRow[]>(
          `/* ADMIN_REPORT_AUDIT_LOGS_PAGE */
           SELECT bal.id,
                  bal.actor_type,
                  bal.actor_id,
                  bal.action,
                  bal.entity_type,
                  bal.entity_id,
                  bal.request_id,
                  bal.before_data,
                  bal.after_data,
                  bal.metadata,
                  bal.created_at
             FROM billing_audit_log bal
            WHERE ${whereClause}
            ORDER BY ${orderBySql}
            LIMIT $10 OFFSET $11`,
          [...baseParams, filter.limit, offset],
        ),
      ]);

      return {
        rows,
        total: Number(countRows[0]?.total ?? 0),
      };
    } catch (error: unknown) {
      if (pgErrorCode(error) === '42P01') {
        return { rows: [], total: 0 };
      }
      throw error;
    }
  }

  async findAdminWalletsPage(
    manager: EntityManager,
    filter: {
      userId: number | null;
      minBalance: number | null;
      hasLockedCoin: boolean | null;
      sort: AdminWalletsSortOption;
      page: number;
      limit: number;
    },
  ): Promise<{
    rows: AdminWalletSummaryRow[];
    ledgerAggregates: Map<number, AdminWalletLedgerUserAggregateRow>;
    total: number;
  }> {
    const baseParams = [filter.userId, filter.minBalance, filter.hasLockedCoin];
    const orderBySql = ADMIN_WALLETS_SORT_SQL_MAP[filter.sort];
    const offset = (filter.page - 1) * filter.limit;

    let rows: AdminWalletSummaryRow[] = [];
    let total = 0;

    try {
      const whereClause = `
        ($1::int IS NULL OR uw.user_id = $1)
        AND ($2::int IS NULL OR uw.coin_balance >= $2)
        AND (
          $3::boolean IS NULL
          OR ($3 = TRUE AND uw.locked_coin > 0)
          OR ($3 = FALSE AND uw.locked_coin = 0)
        )
      `;
      const [countRows, pageRows] = await Promise.all([
        manager.query<Array<{ total: number | string }>>(
          `/* ADMIN_REPORT_WALLETS_COUNT */
           SELECT COUNT(*)::int AS total
             FROM user_wallet uw
            WHERE ${whereClause}`,
          baseParams,
        ),
        manager.query<AdminWalletSummaryRow[]>(
          `/* ADMIN_REPORT_WALLETS_PAGE */
           SELECT uw.user_id,
                  uw.coin_balance,
                  uw.locked_coin,
                  uw.available_coin,
                  uw.current_streak,
                  uw.last_checkin_date,
                  uw.updated_at
             FROM user_wallet uw
            WHERE ${whereClause}
            ORDER BY ${orderBySql}
            LIMIT $4 OFFSET $5`,
          [...baseParams, filter.limit, offset],
        ),
      ]);
      rows = pageRows;
      total = Number(countRows[0]?.total ?? 0);
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const fallbackOrderSql =
        filter.sort === 'lockedCoin:desc'
          ? 'uw.coin_balance DESC, uw.user_id DESC'
          : orderBySql;
      const fallbackWhere = `
        ($1::int IS NULL OR uw.user_id = $1)
        AND ($2::int IS NULL OR uw.coin_balance >= $2)
        AND ($3::boolean IS NULL OR $3 = FALSE)
      `;
      const [countRows, pageRows] = await Promise.all([
        manager.query<Array<{ total: number | string }>>(
          `SELECT COUNT(*)::int AS total
             FROM user_wallet uw
            WHERE ${fallbackWhere}`,
          baseParams,
        ),
        manager.query<
          Array<{
            user_id: number | string;
            coin_balance: number | string;
            current_streak: number | string;
            last_checkin_date: string | Date | null;
            updated_at: Date | string;
          }>
        >(
          `SELECT uw.user_id,
                  uw.coin_balance,
                  uw.current_streak,
                  uw.last_checkin_date,
                  uw.updated_at
             FROM user_wallet uw
            WHERE ${fallbackWhere}
            ORDER BY ${fallbackOrderSql}
            LIMIT $4 OFFSET $5`,
          [...baseParams, filter.limit, offset],
        ),
      ]);
      rows = pageRows.map((r) => ({
        user_id: r.user_id,
        coin_balance: r.coin_balance,
        locked_coin: 0,
        available_coin: r.coin_balance,
        current_streak: r.current_streak,
        last_checkin_date: r.last_checkin_date,
        updated_at: r.updated_at,
      }));
      total = Number(countRows[0]?.total ?? 0);
    }

    const ledgerAggregates = new Map<
      number,
      AdminWalletLedgerUserAggregateRow
    >();
    const userIds = Array.from(
      new Set(rows.map((r) => Number(r.user_id)).filter((id) => id > 0)),
    );
    if (userIds.length > 0) {
      const aggRows = await manager.query<AdminWalletLedgerUserAggregateRow[]>(
        `/* ADMIN_REPORT_WALLETS_LEDGER_AGG */
         SELECT cl.user_id,
                COALESCE(SUM(cl.amount) FILTER (WHERE cl.amount > 0), 0) AS total_earned,
                COALESCE(SUM(-cl.amount) FILTER (WHERE cl.amount < 0), 0) AS total_spent,
                COUNT(*)::int AS transaction_count
           FROM coin_ledger cl
          WHERE cl.user_id = ANY($1::int[])
          GROUP BY cl.user_id`,
        [userIds],
      );
      for (const agg of aggRows) {
        ledgerAggregates.set(Number(agg.user_id), agg);
      }
    }

    return {
      rows,
      ledgerAggregates,
      total,
    };
  }
}
