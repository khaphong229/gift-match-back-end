import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { getServiceUrl, ResilientHttpService } from '@app/common';
import { SubscriptionTier } from '../subscription/subscription-entitlement.policy';
import {
  DEFAULT_EXTERNAL_SEED_REFERENCES,
  ExternalUserTierReference,
  SubscriptionService,
} from '../subscription/subscription.service';
import { BillingJobsRepository } from './billing-jobs.repository';
import {
  BillingComprehensiveReconciliationReportDto,
  BillingReconciliationReportQueryDto,
  PaymentVsSubscriptionDriftItemDto,
  Svc1RecipientRewardedDriftItemDto,
  WalletVsLedgerDriftItemDto,
} from './dto/billing-jobs.dto';

export interface ExternalRecipientRewardReference {
  userId: number;
  recipientId: number;
  isCompletionRewarded: boolean;
  source: 'SVC1_HTTP_LIVE' | 'SVC1_SEED_SNAPSHOT';
}

/**
 * Snapshot tham chiếu từ `apps/user-service/src/modules/crm/crm.controller.ts`
 * (`recipients`: `id = 1`, `id = 2` của `userId = 1` có `isCompletionRewarded: true` từ khi khởi tạo trong khi `billing_db.coin_ledger` rỗng).
 * Chỉ dùng để đối soát READ-ONLY khi `SVC-1` offline; tuyệt đối KHÔNG tự động backfill vào DB.
 */
export const DEFAULT_SVC1_RECIPIENT_SEED_REFERENCES: readonly ExternalRecipientRewardReference[] =
  Object.freeze([
    {
      userId: 1,
      recipientId: 1,
      isCompletionRewarded: true,
      source: 'SVC1_SEED_SNAPSHOT',
    },
    {
      userId: 1,
      recipientId: 2,
      isCompletionRewarded: true,
      source: 'SVC1_SEED_SNAPSHOT',
    },
  ]);

function normalizeExternalTier(raw: unknown): SubscriptionTier {
  const s = typeof raw === 'string' ? raw.trim().toUpperCase() : 'FREE';
  if (s === 'PRO') {
    return 'PRO';
  }
  if (s === 'PLUS') {
    return 'PLUS';
  }
  return 'FREE';
}

@Injectable()
export class BillingReconciliationService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly subscriptionService: SubscriptionService,
    private readonly jobsRepo: BillingJobsRepository,
    private readonly resilientHttp: ResilientHttpService,
  ) {}

  /**
   * Tạo báo cáo đối soát toàn diện READ-ONLY (`mutatedDatabase: false`, `autoBackfillPerformed: false`).
   * Phát hiện chính xác:
   * 1) `user_db` PRO (`userId=2`, `PRO/100`) / `SVC-1` (`PLUS/50`) nhưng thiếu bản ghi `user_subscription` trong `billing_db` (`FREE/3`), và các gói `PAID_PENDING_SYNC`.
   * 2) Cờ `isCompletionRewarded: true` bên `SVC-1` nhưng `billing_db.coin_ledger` chưa có bút toán thưởng hoàn thiện hồ sơ người nhận (`SVC1_RECIPIENT_REWARDED_FLAG_LEDGER_EMPTY`).
   * 3) Độ lệch `user_wallet` vs tổng `coin_ledger` (ví dụ seed `user 1 = 120`, `user 2 = 500` nhưng sổ cái trống).
   * 4) Độ lệch `payment_transaction` (`PAID` / `PAID_PENDING_SYNC` / `reconciliationConflicts`) vs `user_subscription`.
   */
  async generateComprehensiveReport(
    query: BillingReconciliationReportQueryDto = {},
    now: Date = new Date(),
  ): Promise<BillingComprehensiveReconciliationReportDto> {
    const shouldProbeSvc1 = query.liveSvc1Probe !== false;
    let svc1LiveProbeStatus:
      | 'REACHABLE'
      | 'UNREACHABLE_FALLBACK_TO_SEED_SNAPSHOT'
      | 'SKIPPED' = 'SKIPPED';

    let externalUserRefs: ExternalUserTierReference[] = [
      ...DEFAULT_EXTERNAL_SEED_REFERENCES,
    ];
    let externalRecipientRefs: ExternalRecipientRewardReference[] = [
      ...DEFAULT_SVC1_RECIPIENT_SEED_REFERENCES,
    ];

    if (shouldProbeSvc1) {
      const liveProbe = await this.probeSvc1ReadOnlyState();
      if (liveProbe.reachable) {
        svc1LiveProbeStatus = 'REACHABLE';
        const userDbOnlyRefs = DEFAULT_EXTERNAL_SEED_REFERENCES.filter(
          (r) => r.source === 'USER_DB_SEED',
        );
        externalUserRefs = [...userDbOnlyRefs, ...liveProbe.userTierRefs];
        externalRecipientRefs = liveProbe.recipientRefs;
      } else {
        svc1LiveProbeStatus = 'UNREACHABLE_FALLBACK_TO_SEED_SNAPSHOT';
      }
    }

    const manager = this.dataSource.manager;

    const [
      subRecon,
      recipientRewardSummaries,
      walletDiscrepancyRows,
      paymentDiscrepancyRows,
    ] = await Promise.all([
      this.subscriptionService.generateSeedReconciliationReport(
        externalUserRefs,
        now,
      ),
      this.jobsRepo.findRecipientRewardLedgerSummaries(manager),
      this.jobsRepo.findWalletVsLedgerDiscrepancies(manager),
      this.jobsRepo.findPaymentsForSubscriptionReconciliation(manager),
    ]);

    const rewardedByUserAndRecipient = new Map<string, number>();
    for (const row of recipientRewardSummaries) {
      const key = `${Number(row.user_id)}:${String(row.ref_id ?? '')}`;
      rewardedByUserAndRecipient.set(
        key,
        (rewardedByUserAndRecipient.get(key) ?? 0) + Number(row.ledger_count),
      );
    }

    const svc1RecipientItems: Svc1RecipientRewardedDriftItemDto[] = [];
    for (const extRec of externalRecipientRefs) {
      if (!extRec.isCompletionRewarded) {
        continue;
      }
      const key = `${extRec.userId}:${extRec.recipientId}`;
      const ledgerCount = rewardedByUserAndRecipient.get(key) ?? 0;
      if (ledgerCount === 0) {
        svc1RecipientItems.push({
          userId: extRec.userId,
          recipientId: extRec.recipientId,
          externalSource: extRec.source,
          svc1IsCompletionRewarded: true,
          billingCoinLedgerHasReward: false,
          billingLedgerCountForRecipient: 0,
          issueCode: 'SVC1_RECIPIENT_REWARDED_FLAG_LEDGER_EMPTY',
          recommendation: `Recipient #${extRec.recipientId} (user #${extRec.userId}) đang gắn cờ isCompletionRewarded=true tại ${extRec.source} nhưng billing_db.coin_ledger không có bút toán thưởng RECIPIENT_COMPLETE. Không tự động cộng bù hay sửa cờ; cần đối soát với chủ sở hữu SVC-1 (Tú).`,
        });
      }
    }

    const walletItems: WalletVsLedgerDriftItemDto[] = walletDiscrepancyRows.map(
      (row) => {
        const userId = Number(row.user_id);
        const walletCoinBalance = Number(row.coin_balance ?? 0);
        const walletAvailableCoin = Number(row.available_coin ?? 0);
        const walletLockedCoin = Number(row.locked_coin ?? 0);
        const ledgerNetSum = Number(row.ledger_net_sum ?? 0);
        const ledgerEntriesCount = Number(row.ledger_entries_count ?? 0);
        const delta = walletCoinBalance - ledgerNetSum;

        let issueCode: WalletVsLedgerDriftItemDto['issueCode'];
        let recommendation: string;
        if (walletAvailableCoin + walletLockedCoin !== walletCoinBalance) {
          issueCode = 'WALLET_AVAILABLE_PLUS_LOCKED_MISMATCH';
          recommendation = `Ví user #${userId} có available_coin (${walletAvailableCoin}) + locked_coin (${walletLockedCoin}) != coin_balance (${walletCoinBalance}); cần kiểm tra các lệnh giữ chỗ rút tiền (reservation).`;
        } else if (ledgerEntriesCount === 0 && walletCoinBalance > 0) {
          issueCode = 'WALLET_UNEXPLAINED_SEED_BALANCE_LEDGER_EMPTY';
          recommendation = `Ví user #${userId} có số dư khởi tạo coin_balance=${walletCoinBalance} nhưng coin_ledger hoàn toàn rỗng (0 bút toán). Không tự backfill; cần quyết định nghiệp vụ trước khi mở đổi thưởng/rút tiền Production.`;
        } else {
          issueCode = 'WALLET_LEDGER_SUM_MISMATCH';
          recommendation = `Ví user #${userId} lệch ${delta} Coin giữa user_wallet.coin_balance (${walletCoinBalance}) và tổng coin_ledger (${ledgerNetSum}). Chỉ báo cáo READ-ONLY để kiểm toán tài chính.`;
        }

        return {
          userId,
          walletCoinBalance,
          walletAvailableCoin,
          walletLockedCoin,
          ledgerNetSum,
          ledgerEntriesCount,
          unexplainedSeedOrDriftDelta: delta,
          issueCode,
          recommendation,
        };
      },
    );

    const paymentItems: PaymentVsSubscriptionDriftItemDto[] = [];
    for (const row of paymentDiscrepancyRows) {
      const paymentStatus = String(row.status ?? '').toUpperCase();
      const expectedAmount = Number(row.amount ?? 0);
      const amountPaid = Number(row.amount_paid ?? 0);
      const subscriptionId =
        row.subscription_id !== null && row.subscription_id !== undefined
          ? Number(row.subscription_id)
          : null;
      const rawData =
        row.payment_data && typeof row.payment_data === 'object'
          ? row.payment_data
          : {};
      const conflictsArr = Array.isArray(rawData.reconciliationConflicts)
        ? rawData.reconciliationConflicts
        : [];

      if (
        (paymentStatus === 'PAID' || paymentStatus === 'PAID_PENDING_SYNC') &&
        subscriptionId === null
      ) {
        paymentItems.push({
          paymentId: row.id,
          orderCode: row.order_code,
          userId: Number(row.user_id),
          paymentStatus,
          expectedAmount,
          amountPaid,
          subscriptionId: null,
          reconciliationConflictsCount: conflictsArr.length,
          issueCode: 'PAID_PAYMENT_MISSING_SUBSCRIPTION',
          recommendation: `Giao dịch ${row.order_code} đã ở trạng thái ${paymentStatus} nhưng chưa gắn subscription_id trong billing_db.`,
        });
      } else if (
        (paymentStatus === 'PAID' || paymentStatus === 'PAID_PENDING_SYNC') &&
        amountPaid !== expectedAmount
      ) {
        paymentItems.push({
          paymentId: row.id,
          orderCode: row.order_code,
          userId: Number(row.user_id),
          paymentStatus,
          expectedAmount,
          amountPaid,
          subscriptionId,
          reconciliationConflictsCount: conflictsArr.length,
          issueCode: 'PAID_PAYMENT_AMOUNT_MISMATCH',
          recommendation: `Giao dịch ${row.order_code} có amount_paid (${amountPaid}) khác amount (${expectedAmount}).`,
        });
      } else if (conflictsArr.length > 0) {
        paymentItems.push({
          paymentId: row.id,
          orderCode: row.order_code,
          userId: Number(row.user_id),
          paymentStatus,
          expectedAmount,
          amountPaid,
          subscriptionId,
          reconciliationConflictsCount: conflictsArr.length,
          issueCode: 'PAYMENT_RECONCILIATION_CONFLICT_RECORDED',
          recommendation: `Giao dịch ${row.order_code} có ${conflictsArr.length} cảnh báo xung đột đối soát trong payment_data.reconciliationConflicts cần Admin kiểm tra.`,
        });
      }
    }

    const totalDiscrepanciesCount =
      subRecon.discrepancies.length +
      svc1RecipientItems.length +
      walletItems.length +
      paymentItems.length;

    return {
      service: 'billing-service (SVC-5)',
      sourceOfTruth: 'billing_db',
      generatedAt: now.toISOString(),
      mutatedDatabase: false,
      autoBackfillPerformed: false,
      svc1LiveProbeAttempted: shouldProbeSvc1,
      svc1LiveProbeStatus,
      totalDiscrepanciesCount,
      sections: {
        userSubscriptionDrift: {
          checkedUsersCount: subRecon.checkedUsersCount,
          discrepanciesCount: subRecon.discrepancies.length,
          items: subRecon.discrepancies,
        },
        svc1RecipientRewardedDrift: {
          checkedRecipientsCount: externalRecipientRefs.length,
          discrepanciesCount: svc1RecipientItems.length,
          items: svc1RecipientItems,
        },
        walletVsCoinLedgerDrift: {
          discrepanciesCount: walletItems.length,
          items: walletItems,
        },
        paymentVsSubscriptionDrift: {
          discrepanciesCount: paymentItems.length,
          items: paymentItems,
        },
      },
    };
  }

  private async probeSvc1ReadOnlyState(): Promise<{
    reachable: boolean;
    userTierRefs: ExternalUserTierReference[];
    recipientRefs: ExternalRecipientRewardReference[];
  }> {
    const baseUrl = getServiceUrl('user-service');
    const userIdsToProbe = [1, 2];
    const userTierRefs: ExternalUserTierReference[] = [];
    const recipientRefs: ExternalRecipientRewardReference[] = [];

    try {
      for (const uid of userIdsToProbe) {
        const userRes = await this.resilientHttp.request<{
          id?: number;
          subscriptionTier?: string;
          maxRecipientsQuota?: number;
        }>({
          serviceName: 'user-service-reconcile-probe',
          url: `${baseUrl}/api/v1/users/${uid}`,
          method: 'GET',
          timeoutMs: 1200,
          maxRetries: 0,
        });
        if (userRes.data && typeof userRes.data === 'object') {
          userTierRefs.push({
            userId: uid,
            source: 'SVC1_CRM_MEMORY',
            tier: normalizeExternalTier(userRes.data.subscriptionTier),
            maxRecipientsQuota: Number(userRes.data.maxRecipientsQuota ?? 3),
          });
        }

        const recRes = await this.resilientHttp.request<
          Array<{
            id?: number;
            userId?: number;
            isCompletionRewarded?: boolean;
          }>
        >({
          serviceName: 'user-service-reconcile-probe',
          url: `${baseUrl}/api/v1/recipients?userId=${uid}`,
          method: 'GET',
          timeoutMs: 1200,
          maxRetries: 0,
        });
        if (Array.isArray(recRes.data)) {
          for (const rec of recRes.data) {
            if (typeof rec.id === 'number') {
              recipientRefs.push({
                userId: Number(rec.userId ?? uid),
                recipientId: rec.id,
                isCompletionRewarded: Boolean(rec.isCompletionRewarded),
                source: 'SVC1_HTTP_LIVE',
              });
            }
          }
        }
      }
      return {
        reachable: true,
        userTierRefs,
        recipientRefs,
      };
    } catch {
      return {
        reachable: false,
        userTierRefs: [],
        recipientRefs: [],
      };
    }
  }
}
