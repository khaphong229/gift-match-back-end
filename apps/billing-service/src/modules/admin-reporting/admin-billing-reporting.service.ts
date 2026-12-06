import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { getServiceUrl, ResilientHttpService } from '@app/common';
import {
  maskAccountDigits,
  maskPhoneDigits,
  redactAdminSensitiveData,
  redactAdminText,
} from '../../common/utils/admin-redaction.util';
import { BILLING_CALENDAR_TIME_ZONE } from '../../common/utils/date.util';
import { normalizeDbNumeric } from '../../common/utils/numeric.transformer';
import { resolveAdminUsersViaHttp } from '../../common/utils/user-profile-enrichment.util';
import { BillingConfig } from '../../config/billing-config.type';
import { sanitizeLedgerDescription } from '../wallet/wallet.repository';
import {
  AdminBillingReportingRepository,
  AdminSubscriptionMandateMaskedRow,
} from './admin-billing-reporting.repository';
import {
  ADMIN_AUDIT_CATEGORIES,
  ADMIN_AUDIT_LOGS_SORT_WHITELIST,
  ADMIN_PAYMENTS_SORT_WHITELIST,
  ADMIN_REFERRALS_SORT_WHITELIST,
  ADMIN_SUBSCRIPTIONS_SORT_WHITELIST,
  ADMIN_WALLET_LEDGER_SORT_WHITELIST,
  ADMIN_WALLETS_SORT_WHITELIST,
  AdminAuditCategory,
  AdminBillingAuditLogItemDto,
  AdminBillingAuditLogListResponseDto,
  AdminBillingDashboardQueryDto,
  AdminBillingDashboardResponseDto,
  AdminListBillingAuditLogsQueryDto,
  AdminListPaymentsQueryDto,
  AdminListReferralsQueryDto,
  AdminListSubscriptionsQueryDto,
  AdminListWalletLedgerQueryDto,
  AdminListWalletsQueryDto,
  AdminPaymentListItemDto,
  AdminPaymentListResponseDto,
  AdminReferralListItemDto,
  AdminReferralListResponseDto,
  AdminReportingPaginationMetaDto,
  AdminSubscriptionListItemDto,
  AdminSubscriptionListResponseDto,
  AdminSubscriptionMandateMaskedSummaryDto,
  AdminWalletLedgerItemDto,
  AdminWalletLedgerListResponseDto,
  AdminWalletListResponseDto,
  AdminWalletSummaryItemDto,
} from './dto/admin-billing-reporting.dto';

const CALENDAR_DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const AUDIT_CATEGORY_ENTITY_TYPES: Record<AdminAuditCategory, string[]> = {
  PLAN: ['SUBSCRIPTION_PLAN'],
  BANK: ['SUPPORTED_BANK'],
  CONFIG: [
    'COIN_SETTINGS',
    'COIN_CONVERSION_RULE',
    'WITHDRAWAL_SETTINGS',
    'VIDEO_REWARD_SETTINGS',
    'REFERRAL_REWARD_CONFIG',
    'LUCKY_SPIN_CONFIG',
    'LUCKY_SPIN_REWARD',
  ],
  WITHDRAWAL: ['COIN_WITHDRAWAL_REQUEST', 'WITHDRAWAL_SETTINGS'],
  PAYOUT: ['COIN_PAYOUT_TRANSACTION'],
  REFERRAL: ['REFERRAL_REWARD_CONFIG', 'REFERRAL_REWARD_RECORD'],
  VOUCHER: ['VOUCHER', 'VOUCHER_CODE'],
  LUCKY_SPIN: ['LUCKY_SPIN_CONFIG', 'LUCKY_SPIN_REWARD'],
  VIDEO: ['REWARD_VIDEO', 'VIDEO_REWARD_SETTINGS'],
};

function toIsoOrNull(val: Date | string | null | undefined): string | null {
  if (val === null || val === undefined) {
    return null;
  }
  const date = val instanceof Date ? val : new Date(val);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

@Injectable()
export class AdminBillingReportingService {
  private readonly logger = new Logger(AdminBillingReportingService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly reportingRepository: AdminBillingReportingRepository,
    @Optional() private readonly httpService?: ResilientHttpService,
    @Optional()
    private readonly configService?: ConfigService<BillingConfig, true>,
  ) {}

  async getDashboard(
    query: AdminBillingDashboardQueryDto = {},
  ): Promise<AdminBillingDashboardResponseDto> {
    const { fromUtc, toUtc } = this.parseDateRange(
      query.from ?? query.fromDate,
      query.to ?? query.toDate,
    );

    const [agg, crossServiceSummary] = await Promise.all([
      this.reportingRepository.getDashboardAggregates(this.dataSource.manager, {
        fromUtc,
        toUtc,
      }),
      this.resolveOptionalCrossServiceSummary(
        Boolean(query.includeCrossServiceUserSummary),
      ),
    ]);

    const totalCoinsIssued = Math.max(
      0,
      Number(agg.coins.total_coins_issued ?? 0),
    );
    const totalCoinsSpent = Math.max(
      0,
      Number(agg.coins.total_coins_spent ?? 0),
    );
    const timeZone =
      this.configService?.get('app', { infer: true })?.calendarTimeZone ??
      BILLING_CALENDAR_TIME_ZONE;

    return {
      sourceOfTruth: 'billing_db',
      generatedAt: new Date().toISOString(),
      timeFilter: {
        from: fromUtc ? fromUtc.toISOString() : null,
        to: toUtc ? toUtc.toISOString() : null,
        timeZone,
      },
      revenue: {
        sourceOfTruth: 'billing_db.payment_transaction',
        currency: 'VND',
        verifiedPaidAmountVnd: Math.max(
          0,
          Math.round(Number(agg.revenue.verified_paid_amount_vnd ?? 0)),
        ),
        verifiedPaidCount: Math.max(
          0,
          Number(agg.revenue.verified_paid_count ?? 0),
        ),
        pendingCount: Math.max(0, Number(agg.revenue.pending_count ?? 0)),
        pendingAmountVnd: Math.max(
          0,
          Math.round(Number(agg.revenue.pending_amount_vnd ?? 0)),
        ),
        failedCount: Math.max(0, Number(agg.revenue.failed_count ?? 0)),
        expiredCount: Math.max(0, Number(agg.revenue.expired_count ?? 0)),
        initialPaidAmountVnd: Math.max(
          0,
          Math.round(Number(agg.revenue.initial_paid_amount_vnd ?? 0)),
        ),
        renewalPaidAmountVnd: Math.max(
          0,
          Math.round(Number(agg.revenue.renewal_paid_amount_vnd ?? 0)),
        ),
        byProvider: agg.revenueByProvider.map((row) => ({
          provider: String(row.provider),
          paidCount: Math.max(0, Number(row.paid_count ?? 0)),
          paidAmountVnd: Math.max(
            0,
            Math.round(Number(row.paid_amount_vnd ?? 0)),
          ),
        })),
      },
      subscriptions: {
        sourceOfTruth: 'billing_db.user_subscription',
        totalSubscriptions: Math.max(
          0,
          Number(agg.subscriptions.total_subscriptions ?? 0),
        ),
        activeCount: Math.max(0, Number(agg.subscriptions.active_count ?? 0)),
        pastDueCount: Math.max(
          0,
          Number(agg.subscriptions.past_due_count ?? 0),
        ),
        paidPendingSyncCount: Math.max(
          0,
          Number(agg.subscriptions.paid_pending_sync_count ?? 0),
        ),
        trialingCount: Math.max(
          0,
          Number(agg.subscriptions.trialing_count ?? 0),
        ),
        cancelledCount: Math.max(
          0,
          Number(agg.subscriptions.cancelled_count ?? 0),
        ),
        expiredCount: Math.max(0, Number(agg.subscriptions.expired_count ?? 0)),
        autoRenewEnabledCount: Math.max(
          0,
          Number(agg.subscriptions.auto_renew_enabled_count ?? 0),
        ),
        byPlan: agg.subscriptionsByPlan.map((row) => ({
          planId: Number(row.plan_id),
          planCode: String(row.plan_code).trim().toUpperCase(),
          planName: String(row.plan_name),
          totalCount: Math.max(0, Number(row.total_count ?? 0)),
          activeCount: Math.max(0, Number(row.active_count ?? 0)),
        })),
      },
      coins: {
        sourceOfTruth: 'billing_db.coin_ledger',
        totalCoinsIssued,
        creditTransactionCount: Math.max(
          0,
          Number(agg.coins.credit_transaction_count ?? 0),
        ),
        totalCoinsSpent,
        debitTransactionCount: Math.max(
          0,
          Number(agg.coins.debit_transaction_count ?? 0),
        ),
        netCoinDelta: totalCoinsIssued - totalCoinsSpent,
        byReasonCode: agg.coinsByReason.map((row) => ({
          reasonCode: String(row.reason_code),
          creditCoins: Math.max(0, Number(row.credit_coins ?? 0)),
          debitCoins: Math.max(0, Number(row.debit_coins ?? 0)),
          transactionCount: Math.max(0, Number(row.transaction_count ?? 0)),
        })),
        walletSnapshot: {
          sourceOfTruth: 'billing_db.user_wallet',
          walletCount: Math.max(
            0,
            Number(agg.walletSnapshot.wallet_count ?? 0),
          ),
          totalCoinBalance: Math.max(
            0,
            Number(agg.walletSnapshot.total_coin_balance ?? 0),
          ),
          totalLockedCoin: Math.max(
            0,
            Number(agg.walletSnapshot.total_locked_coin ?? 0),
          ),
          totalAvailableCoin: Math.max(
            0,
            Number(agg.walletSnapshot.total_available_coin ?? 0),
          ),
        },
      },
      withdrawals: {
        sourceOfTruth: 'billing_db.coin_withdrawal_request',
        totalRequests: Math.max(0, Number(agg.withdrawals.total_requests ?? 0)),
        pendingCount: Math.max(0, Number(agg.withdrawals.pending_count ?? 0)),
        pendingCoinAmount: Math.max(
          0,
          Number(agg.withdrawals.pending_coin_amount ?? 0),
        ),
        pendingNetVnd: Math.max(
          0,
          Math.round(Number(agg.withdrawals.pending_net_vnd ?? 0)),
        ),
        approvedCount: Math.max(0, Number(agg.withdrawals.approved_count ?? 0)),
        approvedCoinAmount: Math.max(
          0,
          Number(agg.withdrawals.approved_coin_amount ?? 0),
        ),
        approvedNetVnd: Math.max(
          0,
          Math.round(Number(agg.withdrawals.approved_net_vnd ?? 0)),
        ),
        processingPayoutCount: Math.max(
          0,
          Number(agg.withdrawals.processing_payout_count ?? 0),
        ),
        processingPayoutCoinAmount: Math.max(
          0,
          Number(agg.withdrawals.processing_payout_coin_amount ?? 0),
        ),
        processingPayoutNetVnd: Math.max(
          0,
          Math.round(Number(agg.withdrawals.processing_payout_net_vnd ?? 0)),
        ),
        paidCount: Math.max(0, Number(agg.withdrawals.paid_count ?? 0)),
        paidCoinAmount: Math.max(
          0,
          Number(agg.withdrawals.paid_coin_amount ?? 0),
        ),
        paidNetVnd: Math.max(
          0,
          Math.round(Number(agg.withdrawals.paid_net_vnd ?? 0)),
        ),
        rejectedCount: Math.max(0, Number(agg.withdrawals.rejected_count ?? 0)),
        autoRejectedCount: Math.max(
          0,
          Number(agg.withdrawals.auto_rejected_count ?? 0),
        ),
        rejectedTotalCoinAmount: Math.max(
          0,
          Number(agg.withdrawals.rejected_total_coin_amount ?? 0),
        ),
      },
      voucherRedemptions: {
        sourceOfTruth: 'billing_db.voucher_redemption',
        totalRedemptions: Math.max(
          0,
          Number(agg.voucherRedemptions.total_redemptions ?? 0),
        ),
        issuedCount: Math.max(
          0,
          Number(agg.voucherRedemptions.issued_count ?? 0),
        ),
        usedCount: Math.max(0, Number(agg.voucherRedemptions.used_count ?? 0)),
        walletExchangeCount: Math.max(
          0,
          Number(agg.voucherRedemptions.wallet_exchange_count ?? 0),
        ),
        luckySpinCount: Math.max(
          0,
          Number(agg.voucherRedemptions.lucky_spin_count ?? 0),
        ),
        totalCoinsSpent: Math.max(
          0,
          Number(agg.voucherRedemptions.total_coins_spent ?? 0),
        ),
      },
      referrals: {
        sourceOfTruth: 'billing_db.referral_reward_record',
        totalRecords: Math.max(0, Number(agg.referrals.total_records ?? 0)),
        rewardedCount: Math.max(0, Number(agg.referrals.rewarded_count ?? 0)),
        pendingEligibilityCount: Math.max(
          0,
          Number(agg.referrals.pending_eligibility_count ?? 0),
        ),
        policyBlockedCount: Math.max(
          0,
          Number(agg.referrals.policy_blocked_count ?? 0),
        ),
        totalReferrerCoinsRewarded: Math.max(
          0,
          Number(agg.referrals.total_referrer_coins_rewarded ?? 0),
        ),
        totalRefereeCoinsRewarded: Math.max(
          0,
          Number(agg.referrals.total_referee_coins_rewarded ?? 0),
        ),
      },
      crossServiceSummary,
    };
  }

  async listAdminPayments(
    query: AdminListPaymentsQueryDto = {},
    authorizationHeader?: string,
  ): Promise<AdminPaymentListResponseDto> {
    const page = this.normalizePage(query.page);
    const limit = this.normalizeLimit(query.limit);
    const sort = this.assertWhitelistedSort(
      query.sort,
      ADMIN_PAYMENTS_SORT_WHITELIST,
      'createdAt:desc',
    );
    const { fromUtc, toUtc } = this.parseDateRange(
      query.from ?? query.fromDate,
      query.to ?? query.toDate,
    );

    const searchFilter = this.normalizeTrimmedFilter(query.search);
    const baseFilter = {
      userId:
        query.userId !== undefined && Number(query.userId) > 0
          ? Number(query.userId)
          : null,
      status: this.normalizeUpperFilter(query.status),
      provider: this.normalizeUpperFilter(query.provider),
      transactionType: this.normalizeUpperFilter(query.transactionType),
      paymentMethod: this.normalizeUpperFilter(query.paymentMethod),
      planCode: this.normalizeUpperFilter(query.planCode),
      fromUtc,
      toUtc,
      sort,
    };

    const { rows, total } =
      await this.reportingRepository.findAdminPaymentsPage(
        this.dataSource.manager,
        {
          ...baseFilter,
          search: searchFilter,
          page,
          limit,
        },
      );

    const mapPaymentRow = (
      row: (typeof rows)[number],
      userMap: Awaited<ReturnType<typeof resolveAdminUsersViaHttp>>,
    ): AdminPaymentListItemDto => {
      const paymentData =
        row.payment_data && typeof row.payment_data === 'object'
          ? row.payment_data
          : {};
      const txType = String(row.transaction_type ?? 'INITIAL')
        .trim()
        .toUpperCase();
      const rawMethod =
        typeof paymentData.paymentMethod === 'string'
          ? paymentData.paymentMethod.trim().toUpperCase()
          : 'BANK_TRANSFER';
      const paymentMethod: 'BANK_TRANSFER' | 'DIRECT_DEBIT' =
        rawMethod === 'DIRECT_DEBIT' ? 'DIRECT_DEBIT' : 'BANK_TRANSFER';
      const normalizedStatus = String(row.status ?? 'PENDING')
        .trim()
        .toUpperCase();
      const isVerifiedPaid =
        normalizedStatus === 'PAID' || normalizedStatus === 'PAID_PENDING_SYNC';
      const userId = Number(row.user_id);
      const user = userMap.get(userId) ?? null;

      return {
        paymentId: row.id,
        orderCode: row.order_code,
        userId,
        user,
        userFullName: user?.fullName ?? null,
        userEmail: user?.email ?? null,
        subscriptionId:
          row.subscription_id !== null && row.subscription_id !== undefined
            ? Number(row.subscription_id)
            : null,
        planId: Number(row.plan_id),
        planCode: String(row.plan_code).trim().toUpperCase(),
        planName: String(row.plan_name),
        transactionType: txType,
        paymentMethod,
        provider: String(row.provider ?? 'PAYOS')
          .trim()
          .toUpperCase(),
        providerTxId: row.provider_tx_id ?? null,
        status: normalizedStatus,
        isVerifiedPaid,
        amount: Math.round(Number(row.amount)),
        amountPaid: Math.round(Number(row.amount_paid)),
        currency: 'VND',
        planSnapshot: row.plan_snapshot
          ? redactAdminSensitiveData(row.plan_snapshot)
          : null,
        paymentMetadataMasked: redactAdminSensitiveData(paymentData),
        createdAt: toIsoOrNull(row.created_at) ?? new Date().toISOString(),
        paidAt: toIsoOrNull(row.paid_at),
        expiresAt:
          toIsoOrNull(row.expires_at) ??
          (typeof paymentData.expiresAt === 'string'
            ? paymentData.expiresAt
            : null),
        updatedAt:
          toIsoOrNull(row.updated_at) ??
          toIsoOrNull(row.created_at) ??
          new Date().toISOString(),
      };
    };

    if (searchFilter && total === 0) {
      const { rows: candidateRows } =
        await this.reportingRepository.findAdminPaymentsPage(
          this.dataSource.manager,
          {
            ...baseFilter,
            search: null,
            page: 1,
            limit: 1000,
          },
        );
      if (candidateRows.length > 0) {
        const candidateUserMap = await resolveAdminUsersViaHttp(
          this.httpService,
          candidateRows.map((row) => Number(row.user_id)),
          authorizationHeader,
          this.logger,
          'AdminPayments',
        );
        const needle = searchFilter.toLowerCase();
        const matchedItems = candidateRows
          .map((row) => mapPaymentRow(row, candidateUserMap))
          .filter(
            (item) =>
              (item.userFullName?.toLowerCase().includes(needle) ?? false) ||
              (item.userEmail?.toLowerCase().includes(needle) ?? false),
          );
        const offset = (page - 1) * limit;
        return {
          sourceOfTruth: 'billing_db.payment_transaction',
          items: matchedItems.slice(offset, offset + limit),
          meta: this.buildPaginationMeta(
            page,
            limit,
            matchedItems.length,
            sort,
          ),
        };
      }
    }

    const userMap = await resolveAdminUsersViaHttp(
      this.httpService,
      rows.map((row) => Number(row.user_id)),
      authorizationHeader,
      this.logger,
      'AdminPayments',
    );

    const items: AdminPaymentListItemDto[] = rows.map((row) =>
      mapPaymentRow(row, userMap),
    );

    return {
      sourceOfTruth: 'billing_db.payment_transaction',
      items,
      meta: this.buildPaginationMeta(page, limit, total, sort),
    };
  }

  async listAdminSubscriptions(
    query: AdminListSubscriptionsQueryDto = {},
    authorizationHeader?: string,
  ): Promise<AdminSubscriptionListResponseDto> {
    const page = this.normalizePage(query.page);
    const limit = this.normalizeLimit(query.limit);
    const sort = this.assertWhitelistedSort(
      query.sort,
      ADMIN_SUBSCRIPTIONS_SORT_WHITELIST,
      'createdAt:desc',
    );
    const { fromUtc, toUtc } = this.parseDateRange(
      query.from ?? query.fromDate,
      query.to ?? query.toDate,
    );

    const { rows, mandates, total } =
      await this.reportingRepository.findAdminSubscriptionsPage(
        this.dataSource.manager,
        {
          userId:
            query.userId !== undefined && Number(query.userId) > 0
              ? Number(query.userId)
              : null,
          status: this.normalizeUpperFilter(query.status),
          planCode: this.normalizeUpperFilter(query.planCode),
          autoRenew:
            typeof query.autoRenew === 'boolean' ? query.autoRenew : null,
          preferredProvider: this.normalizeUpperFilter(query.preferredProvider),
          fromUtc,
          toUtc,
          sort,
          page,
          limit,
        },
      );

    const userMap = await resolveAdminUsersViaHttp(
      this.httpService,
      rows.map((row) => Number(row.user_id)),
      authorizationHeader,
      this.logger,
      'AdminSubscriptions',
    );

    const items: AdminSubscriptionListItemDto[] = rows.map((row) => {
      const subId = Number(row.id);
      const userId = Number(row.user_id);
      const user = userMap.get(userId) ?? null;
      const matchedMandate = this.selectMandateForSubscription(
        mandates,
        subId,
        userId,
        row.renewal_metadata,
      );

      return {
        subscriptionId: subId,
        userId,
        user,
        userFullName: user?.fullName ?? null,
        userEmail: user?.email ?? null,
        planId: Number(row.plan_id),
        planCode: String(row.plan_code).trim().toUpperCase(),
        planName: String(row.plan_name),
        planPriceVnd: Math.round(Number(row.plan_price)),
        billingCycleDays: Number(row.plan_billing_cycle_days),
        status: String(row.status).trim().toUpperCase(),
        autoRenew: Boolean(row.auto_renew),
        preferredProvider: row.preferred_provider
          ? String(row.preferred_provider).trim().toUpperCase()
          : null,
        startedAt: toIsoOrNull(row.started_at),
        expiresAt: toIsoOrNull(row.expires_at),
        nextBillingAt: toIsoOrNull(row.next_billing_at),
        cancelledAt: toIsoOrNull(row.cancelled_at),
        mandateSummary: matchedMandate
          ? this.mapMaskedMandateSummary(matchedMandate)
          : null,
        renewalMetadataMasked: row.renewal_metadata
          ? redactAdminSensitiveData(row.renewal_metadata)
          : null,
        createdAt: toIsoOrNull(row.created_at) ?? new Date().toISOString(),
        updatedAt:
          toIsoOrNull(row.updated_at) ??
          toIsoOrNull(row.created_at) ??
          new Date().toISOString(),
      };
    });

    return {
      sourceOfTruth: 'billing_db.user_subscription',
      items,
      meta: this.buildPaginationMeta(page, limit, total, sort),
    };
  }

  async listAdminReferrals(
    query: AdminListReferralsQueryDto = {},
    authorizationHeader?: string,
  ): Promise<AdminReferralListResponseDto> {
    const page = this.normalizePage(query.page);
    const limit = this.normalizeLimit(query.limit);
    const sort = this.assertWhitelistedSort(
      query.sort,
      ADMIN_REFERRALS_SORT_WHITELIST,
      'createdAt:desc',
    );
    const { fromUtc, toUtc } = this.parseDateRange(
      query.from ?? query.fromDate,
      query.to ?? query.toDate,
    );
    const searchFilter = this.normalizeTrimmedFilter(query.search);

    const { summary, rows, total } =
      await this.reportingRepository.findAdminReferralsPage(
        this.dataSource.manager,
        {
          referrerUserId:
            query.referrerUserId !== undefined &&
            Number(query.referrerUserId) > 0
              ? Number(query.referrerUserId)
              : null,
          referredUserId:
            query.referredUserId !== undefined &&
            Number(query.referredUserId) > 0
              ? Number(query.referredUserId)
              : null,
          referralCode: this.normalizeUpperFilter(query.referralCode),
          status: this.normalizeUpperFilter(query.status),
          rewardStage: this.normalizeUpperFilter(query.rewardStage),
          fromUtc,
          toUtc,
          sort,
          page: searchFilter ? 1 : page,
          limit: searchFilter ? 1000 : limit,
        },
      );

    const userMap = await resolveAdminUsersViaHttp(
      this.httpService,
      rows.flatMap((row) => [
        Number(row.referrer_user_id),
        Number(row.referred_user_id),
      ]),
      authorizationHeader,
      this.logger,
      'AdminReferrals',
    );

    const allItems: AdminReferralListItemDto[] = rows.map((row) => {
      const referrerUserId = Number(row.referrer_user_id);
      const referredUserId = Number(row.referred_user_id);
      const referrerUser = userMap.get(referrerUserId) ?? null;
      const referredUser = userMap.get(referredUserId) ?? null;

      return {
        id: row.id,
        referrerUserId,
        referredUserId,
        referrerUser,
        referredUser,
        referrerEmail: referrerUser?.email ?? null,
        referrerFullName: referrerUser?.fullName ?? null,
        referredEmail: referredUser?.email ?? null,
        referredFullName: referredUser?.fullName ?? null,
        referralCode: String(row.referral_code),
        rewardStage: String(row.reward_stage),
        status: String(row.status),
        sourceService: String(row.source_service),
        configVersion: Number(row.config_version ?? 1),
        referrerCoinsRewarded: Math.max(
          0,
          Number(row.referrer_coins_rewarded ?? 0),
        ),
        refereeCoinsRewarded: Math.max(
          0,
          Number(row.referee_coins_rewarded ?? 0),
        ),
        referrerLedgerId:
          row.referrer_ledger_id !== null &&
          row.referrer_ledger_id !== undefined
            ? String(row.referrer_ledger_id)
            : null,
        refereeLedgerId:
          row.referee_ledger_id !== null && row.referee_ledger_id !== undefined
            ? String(row.referee_ledger_id)
            : null,
        rewardSnapshot: row.reward_snapshot
          ? redactAdminSensitiveData(row.reward_snapshot)
          : {},
        qualifiedAt: toIsoOrNull(row.qualified_at),
        rewardedAt: toIsoOrNull(row.rewarded_at),
        createdAt: toIsoOrNull(row.created_at) ?? new Date().toISOString(),
        updatedAt:
          toIsoOrNull(row.updated_at) ??
          toIsoOrNull(row.created_at) ??
          new Date().toISOString(),
      };
    });

    let items = allItems;
    let effectiveTotal = total;
    if (searchFilter) {
      const needle = searchFilter.toLowerCase();
      const filtered = allItems.filter(
        (item) =>
          item.referralCode.toLowerCase().includes(needle) ||
          (item.referrerFullName ?? '').toLowerCase().includes(needle) ||
          (item.referrerEmail ?? '').toLowerCase().includes(needle) ||
          (item.referredFullName ?? '').toLowerCase().includes(needle) ||
          (item.referredEmail ?? '').toLowerCase().includes(needle) ||
          String(item.referrerUserId) === searchFilter ||
          String(item.referredUserId) === searchFilter,
      );
      effectiveTotal = filtered.length;
      const start = (page - 1) * limit;
      items = filtered.slice(start, start + limit);
    }

    return {
      sourceOfTruth: 'billing_db.referral_reward_record',
      summary: {
        totalRecords: Math.max(0, Number(summary.total_records ?? 0)),
        rewardedCount: Math.max(0, Number(summary.rewarded_count ?? 0)),
        pendingEligibilityCount: Math.max(
          0,
          Number(summary.pending_eligibility_count ?? 0),
        ),
        policyBlockedCount: Math.max(
          0,
          Number(summary.policy_blocked_count ?? 0),
        ),
        totalReferrerCoinsRewarded: Math.max(
          0,
          Number(summary.total_referrer_coins_rewarded ?? 0),
        ),
        totalRefereeCoinsRewarded: Math.max(
          0,
          Number(summary.total_referee_coins_rewarded ?? 0),
        ),
      },
      items,
      meta: this.buildPaginationMeta(page, limit, effectiveTotal, sort),
    };
  }

  async listAdminWallets(
    query: AdminListWalletsQueryDto = {},
    authorizationHeader?: string,
  ): Promise<AdminWalletListResponseDto> {
    const page = this.normalizePage(query.page);
    const limit = this.normalizeLimit(query.limit);
    const sort = this.assertWhitelistedSort(
      query.sort,
      ADMIN_WALLETS_SORT_WHITELIST,
      'updatedAt:desc',
    );

    const { rows, ledgerAggregates, total } =
      await this.reportingRepository.findAdminWalletsPage(
        this.dataSource.manager,
        {
          userId:
            query.userId !== undefined && Number(query.userId) > 0
              ? Number(query.userId)
              : null,
          minBalance:
            query.minBalance !== undefined && Number(query.minBalance) >= 0
              ? Number(query.minBalance)
              : null,
          hasLockedCoin:
            typeof query.hasLockedCoin === 'boolean'
              ? query.hasLockedCoin
              : null,
          sort,
          page,
          limit,
        },
      );

    const userMap = await resolveAdminUsersViaHttp(
      this.httpService,
      rows.map((row) => Number(row.user_id)),
      authorizationHeader,
      this.logger,
      'AdminWallets',
    );

    const items: AdminWalletSummaryItemDto[] = rows.map((row) => {
      const userId = Number(row.user_id);
      const user = userMap.get(userId) ?? null;
      const coinBalance = Math.max(0, Number(row.coin_balance ?? 0));
      const lockedCoin = Math.max(0, Number(row.locked_coin ?? 0));
      const availableCoin =
        row.available_coin !== null && row.available_coin !== undefined
          ? Math.max(0, Number(row.available_coin))
          : Math.max(0, coinBalance - lockedCoin);
      const ledgerAgg = ledgerAggregates.get(userId);
      const lastCheckinRaw = row.last_checkin_date;
      let lastCheckinDate: string | null = null;
      if (typeof lastCheckinRaw === 'string' && lastCheckinRaw.trim()) {
        lastCheckinDate = lastCheckinRaw.trim().slice(0, 10);
      } else if (lastCheckinRaw instanceof Date) {
        lastCheckinDate = lastCheckinRaw.toISOString().slice(0, 10);
      }

      return {
        userId,
        user,
        userFullName: user?.fullName ?? null,
        userEmail: user?.email ?? null,
        coinBalance,
        availableCoin,
        lockedCoin,
        totalEarned: Math.max(0, Number(ledgerAgg?.total_earned ?? 0)),
        totalSpent: Math.max(0, Number(ledgerAgg?.total_spent ?? 0)),
        transactionCount: Math.max(
          0,
          Number(ledgerAgg?.transaction_count ?? 0),
        ),
        currentStreak: Math.max(0, Number(row.current_streak ?? 0)),
        lastCheckinDate,
        updatedAt: toIsoOrNull(row.updated_at) ?? new Date().toISOString(),
      };
    });

    return {
      sourceOfTruth: 'billing_db.user_wallet',
      items,
      meta: this.buildPaginationMeta(page, limit, total, sort),
    };
  }

  async listAdminWalletLedger(
    query: AdminListWalletLedgerQueryDto = {},
    authorizationHeader?: string,
  ): Promise<AdminWalletLedgerListResponseDto> {
    const page = this.normalizePage(query.page);
    const limit = this.normalizeLimit(query.limit);
    const sort = this.assertWhitelistedSort(
      query.sort,
      ADMIN_WALLET_LEDGER_SORT_WHITELIST,
      'createdAt:desc',
    );
    const { fromUtc, toUtc } = this.parseDateRange(
      query.from ?? query.fromDate,
      query.to ?? query.toDate,
    );

    let ledgerTypeFilter: 'CREDIT' | 'DEBIT' | null = null;
    if (query.type !== undefined && query.type.trim().length > 0) {
      const normalizedType = query.type.trim().toUpperCase();
      if (normalizedType === 'CREDIT' || normalizedType === 'DEBIT') {
        ledgerTypeFilter = normalizedType;
      } else if (normalizedType !== 'ALL') {
        throw new BadRequestException({
          errorCode: 'INVALID_LEDGER_TYPE',
          message: 'Tham số type chỉ chấp nhận ALL, CREDIT hoặc DEBIT.',
        });
      }
    }

    const reasonFilter = this.normalizeUpperFilter(
      query.reasonCode ?? query.source,
    );

    const { rows, total } =
      await this.reportingRepository.findAdminWalletLedgerPage(
        this.dataSource.manager,
        {
          userId:
            query.userId !== undefined && Number(query.userId) > 0
              ? Number(query.userId)
              : null,
          type: ledgerTypeFilter,
          reasonCode: reasonFilter,
          refType: this.normalizeUpperFilter(query.refType),
          refId: this.normalizeTrimmedFilter(query.refId),
          fromUtc,
          toUtc,
          sort,
          page,
          limit,
        },
      );

    const userMap = await resolveAdminUsersViaHttp(
      this.httpService,
      rows.map((row) => Number(row.user_id)),
      authorizationHeader,
      this.logger,
      'AdminWalletLedger',
    );

    const items: AdminWalletLedgerItemDto[] = rows.map((row) => {
      const userId = Number(row.user_id);
      const user = userMap.get(userId) ?? null;
      const numericAmount = Number(row.amount);
      const cleanedDesc = sanitizeLedgerDescription(row.description);
      return {
        id: normalizeDbNumeric(row.id),
        userId,
        user,
        userFullName: user?.fullName ?? null,
        userEmail: user?.email ?? null,
        type: numericAmount > 0 ? 'CREDIT' : 'DEBIT',
        amount: numericAmount,
        balanceAfter: Number(row.balance_after),
        reasonCode: String(row.reason_code),
        source: String(row.reason_code),
        refType: row.ref_type
          ? String(row.ref_type).trim().toUpperCase()
          : null,
        refId: row.ref_id ? redactAdminText(String(row.ref_id)) : null,
        description: cleanedDesc ? redactAdminText(cleanedDesc) : null,
        createdAt: toIsoOrNull(row.created_at) ?? new Date().toISOString(),
      };
    });

    return {
      sourceOfTruth: 'billing_db.coin_ledger',
      immutable: true,
      items,
      meta: this.buildPaginationMeta(page, limit, total, sort),
    };
  }

  async listAdminBillingAuditLogs(
    query: AdminListBillingAuditLogsQueryDto = {},
  ): Promise<AdminBillingAuditLogListResponseDto> {
    const page = this.normalizePage(query.page);
    const limit = this.normalizeLimit(query.limit);
    const sort = this.assertWhitelistedSort(
      query.sort,
      ADMIN_AUDIT_LOGS_SORT_WHITELIST,
      'createdAt:desc',
    );
    const { fromUtc, toUtc } = this.parseDateRange(
      query.from ?? query.fromDate,
      query.to ?? query.toDate,
    );

    let categoryEntityTypes: string[] | null = null;
    if (query.category !== undefined && query.category.trim().length > 0) {
      const upperCategory = query.category.trim().toUpperCase();
      if (
        !(ADMIN_AUDIT_CATEGORIES as readonly string[]).includes(upperCategory)
      ) {
        throw new BadRequestException({
          errorCode: 'INVALID_AUDIT_CATEGORY',
          message: `category không hợp lệ. Chỉ chấp nhận: ${ADMIN_AUDIT_CATEGORIES.join(', ')}.`,
          allowedCategories: [...ADMIN_AUDIT_CATEGORIES],
        });
      }
      categoryEntityTypes =
        AUDIT_CATEGORY_ENTITY_TYPES[upperCategory as AdminAuditCategory];
    }

    const { rows, total } =
      await this.reportingRepository.findAdminBillingAuditLogsPage(
        this.dataSource.manager,
        {
          actorType: this.normalizeUpperFilter(query.actorType),
          actorId: this.normalizeTrimmedFilter(query.actorId),
          action: this.normalizeUpperFilter(query.action),
          entityType: this.normalizeUpperFilter(
            query.entityType ?? query.resourceType,
          ),
          entityId: this.normalizeTrimmedFilter(
            query.entityId ?? query.resourceId,
          ),
          requestId: this.normalizeTrimmedFilter(query.requestId),
          categoryEntityTypes,
          fromUtc,
          toUtc,
          sort,
          page,
          limit,
        },
      );

    const items: AdminBillingAuditLogItemDto[] = rows.map((row) => {
      const entityType = String(row.entity_type);
      const entityId = String(row.entity_id);
      const createdAt = toIsoOrNull(row.created_at) ?? new Date().toISOString();
      const metadataObj =
        row.metadata && typeof row.metadata === 'object'
          ? redactAdminSensitiveData(row.metadata)
          : {};
      const resolvedRequestId =
        row.request_id ??
        (typeof metadataObj.requestId === 'string'
          ? metadataObj.requestId
          : null);

      return {
        id: normalizeDbNumeric(row.id),
        actorType: String(row.actor_type),
        actorId: row.actor_id !== null ? String(row.actor_id) : null,
        action: String(row.action),
        entityType,
        entityId,
        resource: `${entityType}:${entityId}`,
        requestId: resolvedRequestId,
        beforeData: row.before_data
          ? redactAdminSensitiveData(row.before_data)
          : null,
        afterData: row.after_data
          ? redactAdminSensitiveData(row.after_data)
          : null,
        metadata: metadataObj,
        timestamp: createdAt,
        createdAt,
      };
    });

    return {
      sourceOfTruth: 'billing_db.billing_audit_log',
      immutable: true,
      items,
      meta: this.buildPaginationMeta(page, limit, total, sort),
    };
  }

  private async resolveOptionalCrossServiceSummary(
    requested: boolean,
  ): Promise<AdminBillingDashboardResponseDto['crossServiceSummary']> {
    if (!requested) {
      return {
        enabled: false,
        status: 'NOT_REQUESTED',
        fallbackUsed: false,
        sourceOfTruth: 'billing_db',
        data: null,
        note: 'Dashboard sử dụng trực tiếp dữ liệu từ billing_db (không SQL JOIN chéo database).',
      };
    }

    if (!this.httpService) {
      return {
        enabled: true,
        status: 'FALLBACK_UNAVAILABLE',
        fallbackUsed: true,
        sourceOfTruth: 'billing_db',
        data: null,
        note: 'ResilientHttpService không khả dụng; giữ nguyên số liệu chuẩn từ billing_db.',
      };
    }

    try {
      const baseUrl = getServiceUrl('user-service').replace(/\/+$/, '');
      const result = await this.httpService.request<Record<string, unknown>>({
        serviceName: 'user-service',
        url: `${baseUrl}/health`,
        method: 'GET',
        timeoutMs: 800,
        maxRetries: 0,
      });
      return {
        enabled: true,
        status: 'OK',
        fallbackUsed: false,
        sourceOfTruth: 'user-service_api',
        data: redactAdminSensitiveData(result.data ?? {}),
        note: 'Đã truy vấn trạng thái dịch vụ SVC-1 qua ResilientHttpService (không SQL JOIN chéo DB).',
      };
    } catch (error: unknown) {
      const reason =
        error instanceof Error ? error.message : 'SVC-1 unreachable';
      this.logger.warn(
        `[AdminBillingDashboard] Cross-service user-service summary fallback activated: ${reason}`,
      );
      return {
        enabled: true,
        status: 'FALLBACK_UNAVAILABLE',
        fallbackUsed: true,
        sourceOfTruth: 'billing_db',
        data: null,
        note: 'SVC-1 tạm thời không phản hồi; áp dụng fallback an toàn từ billing_db để không làm gián đoạn Dashboard.',
      };
    }
  }

  private selectMandateForSubscription(
    mandates: AdminSubscriptionMandateMaskedRow[],
    subscriptionId: number,
    userId: number,
    renewalMetadata: Record<string, unknown> | null,
  ): AdminSubscriptionMandateMaskedRow | null {
    const preferredMandateId =
      renewalMetadata && typeof renewalMetadata.mandateId === 'string'
        ? renewalMetadata.mandateId.trim()
        : null;
    if (preferredMandateId) {
      const byMetaId = mandates.find(
        (m) => m.id === preferredMandateId && Number(m.user_id) === userId,
      );
      if (byMetaId) {
        return byMetaId;
      }
    }
    const bySubId = mandates.find(
      (m) =>
        m.subscription_id !== null &&
        String(m.subscription_id) === String(subscriptionId) &&
        Number(m.user_id) === userId,
    );
    if (bySubId) {
      return bySubId;
    }
    return mandates.find((m) => Number(m.user_id) === userId) ?? null;
  }

  private mapMaskedMandateSummary(
    row: AdminSubscriptionMandateMaskedRow,
  ): AdminSubscriptionMandateMaskedSummaryDto {
    return {
      mandateId: row.id,
      provider: String(row.provider).trim().toUpperCase(),
      status: String(row.status).trim().toUpperCase(),
      bankBin: String(row.bank_bin),
      bankCode: String(row.bank_code),
      bankName: String(row.bank_name),
      maskedAccount: row.masked_account
        ? maskAccountDigits(row.masked_account)
        : null,
      maskedPhone: maskPhoneDigits(row.masked_phone),
    };
  }

  private normalizePage(rawPage?: number): number {
    if (rawPage === undefined || rawPage === null) {
      return 1;
    }
    return Math.max(1, Math.trunc(Number(rawPage)));
  }

  private normalizeLimit(rawLimit?: number): number {
    if (rawLimit === undefined || rawLimit === null) {
      return 20;
    }
    return Math.min(100, Math.max(1, Math.trunc(Number(rawLimit))));
  }

  private normalizeUpperFilter(raw?: string): string | null {
    if (typeof raw !== 'string') {
      return null;
    }
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed.toUpperCase() : null;
  }

  private normalizeTrimmedFilter(raw?: string): string | null {
    if (typeof raw !== 'string') {
      return null;
    }
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private assertWhitelistedSort<T extends string>(
    rawSort: string | undefined,
    whitelist: readonly T[],
    defaultSort: T,
  ): T {
    if (rawSort === undefined || rawSort === null || rawSort.trim() === '') {
      return defaultSort;
    }
    const trimmed = rawSort.trim();
    const matched = whitelist.find(
      (candidate) => candidate.toLowerCase() === trimmed.toLowerCase(),
    );
    if (!matched) {
      throw new BadRequestException({
        errorCode: 'INVALID_SORT_OPTION',
        message: `Tham số sort '${trimmed}' không nằm trong danh sách cho phép (${whitelist.join(', ')}).`,
        allowedSorts: [...whitelist],
      });
    }
    return matched;
  }

  private parseDateRange(
    rawFrom?: string,
    rawTo?: string,
  ): { fromUtc: Date | null; toUtc: Date | null } {
    const fromUtc = this.parseSingleDateBound(rawFrom, 'START', 'from');
    const toUtc = this.parseSingleDateBound(rawTo, 'END', 'to');

    if (fromUtc && toUtc && fromUtc.getTime() > toUtc.getTime()) {
      throw new BadRequestException({
        errorCode: 'INVALID_DATE_RANGE',
        message:
          'Mốc thời gian bắt đầu (from) không được lớn hơn kết thúc (to).',
        from: fromUtc.toISOString(),
        to: toUtc.toISOString(),
      });
    }

    return { fromUtc, toUtc };
  }

  private parseSingleDateBound(
    raw: string | undefined,
    bound: 'START' | 'END',
    fieldName: string,
  ): Date | null {
    if (raw === undefined || raw === null) {
      return null;
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return null;
    }

    const calMatch = CALENDAR_DATE_ONLY_PATTERN.exec(trimmed);
    if (calMatch) {
      const year = Number(calMatch[1]);
      const month = Number(calMatch[2]);
      const day = Number(calMatch[3]);
      const checkUtc = new Date(Date.UTC(year, month - 1, day));
      if (
        checkUtc.getUTCFullYear() !== year ||
        checkUtc.getUTCMonth() + 1 !== month ||
        checkUtc.getUTCDate() !== day
      ) {
        throw new BadRequestException({
          errorCode: 'INVALID_DATE_FILTER',
          message: `Giá trị ngày '${trimmed}' của '${fieldName}' không tồn tại trên lịch.`,
        });
      }
      const suffix =
        bound === 'START' ? 'T00:00:00.000+07:00' : 'T23:59:59.999+07:00';
      return new Date(`${trimmed}${suffix}`);
    }

    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException({
        errorCode: 'INVALID_DATE_FILTER',
        message: `Tham số '${fieldName}' phải theo định dạng YYYY-MM-DD hoặc ISO-8601 hợp lệ.`,
      });
    }
    return parsed;
  }

  private buildPaginationMeta(
    page: number,
    limit: number,
    total: number,
    sort: string,
  ): AdminReportingPaginationMetaDto {
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    return {
      page,
      limit,
      total,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1 && totalPages > 0,
      sort,
    };
  }
}
