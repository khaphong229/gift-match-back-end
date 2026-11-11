import {
  PaymentTransactionEntity,
  SubscriptionPlanEntity,
  UserSubscriptionEntity,
} from './subscription/entities';
import {
  CoinLedgerEntity,
  DailyCheckinEntity,
  LuckySpinLogEntity,
  LuckySpinRewardEntity,
  ProductViewSessionEntity,
  UserWalletEntity,
} from './wallet/entities';

/**
 * Danh sách đầy đủ 9 entity thuộc billing_db (DDL init-multi-db.sql dòng 437–571).
 */
export const BILLING_ENTITIES = [
  SubscriptionPlanEntity,
  UserSubscriptionEntity,
  PaymentTransactionEntity,
  UserWalletEntity,
  CoinLedgerEntity,
  DailyCheckinEntity,
  ProductViewSessionEntity,
  LuckySpinRewardEntity,
  LuckySpinLogEntity,
] as const;
