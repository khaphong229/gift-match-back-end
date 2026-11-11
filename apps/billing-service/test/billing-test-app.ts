import {
  DynamicModule,
  INestApplication,
  Module,
  Type,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import { BillingHttpModule } from '../src/common/http/billing-http.module';
import { enableExpressRawBodyCapture } from '../src/common/http/raw-body.util';
import { BillingConfig } from '../src/config/billing-config.type';
import { buildAppConfig } from '../src/config/app.config';
import { buildDatabaseConfig } from '../src/config/database.config';
import { buildSecurityConfig } from '../src/config/security.config';
import { buildTingeeConfig } from '../src/config/tingee.config';

/** Giá trị CHỈ dùng cho test (không phải credential thật). */
export const TEST_JWT_SECRET = 'billing-test-only-jwt-secret-0123456789ab';
export const TEST_MATCHING_TOKEN =
  'billing-test-only-matching-token-0123456789';
export const TEST_USER_SVC_TOKEN =
  'billing-test-only-user-svc-token-0123456789';
export const TEST_SEPAY_KEY = 'billing-test-only-sepay-key-0123456789';
export const TEST_PAYOS_KEY = 'billing-test-only-payos-checksum-0123456789';

export const MATCHING_SERVICE_HEADERS = {
  'x-internal-service-name': 'matching-service',
  'x-internal-service-token': TEST_MATCHING_TOKEN,
};
export const USER_SERVICE_HEADERS = {
  'x-internal-service-name': 'user-service',
  'x-internal-service-token': TEST_USER_SVC_TOKEN,
};

export function buildTestConfig(
  extraEnv: Record<string, string> = {},
): ConfigService<BillingConfig, true> {
  const env: Record<string, string> = {
    NODE_ENV: 'test',
    DATABASE_HOST: 'localhost',
    DATABASE_USERNAME: 'billing_test_user',
    DATABASE_PASSWORD: 'billing-test-only-db-password',
    AUTH_JWT_SECRET: TEST_JWT_SECRET,
    BILLING_INTERNAL_SERVICE_TOKENS: `matching-service:${TEST_MATCHING_TOKEN},user-service:${TEST_USER_SVC_TOKEN}`,
    SEPAY_WEBHOOK_API_KEY: TEST_SEPAY_KEY,
    PAYOS_CHECKSUM_KEY: TEST_PAYOS_KEY,
    ...extraEnv,
  };
  return new ConfigService<BillingConfig, true>({
    app: buildAppConfig(env),
    database: buildDatabaseConfig(env),
    security: buildSecurityConfig(env),
    tingee: buildTingeeConfig(env),
  });
}

export interface SimWalletRow {
  user_id: number;
  coin_balance: number;
  locked_coin?: number;
  available_coin?: number;
  current_streak: number;
  last_checkin_date: string | null;
}

export interface SimLedgerRow {
  id: string;
  user_id: number;
  amount: number;
  balance_after: number;
  reason_code: string;
  ref_type: string | null;
  ref_id: string | null;
  idempotency_key: string;
  description: string | null;
  created_at: Date;
}

export interface SimCheckinRow {
  id: number;
  user_id: number;
  checkin_date: string;
  streak_day: number;
  coins_earned: number;
}

export interface SimPlanRow {
  id: number;
  code: string;
  tier?: string | null;
  name: string;
  description: string | null;
  price: number;
  billing_cycle_days: number;
  trial_days?: number;
  features: Record<string, unknown>;
  is_active: boolean;
  effective_at?: Date | string | null;
  created_by_admin_id?: number | null;
  updated_by_admin_id?: number | null;
  audit_trail?: unknown[];
  version?: number;
  deleted_at?: Date | null;
  created_at?: Date;
  updated_at?: Date;
}

export interface SimUserSubscriptionRow {
  id: number;
  user_id: number;
  plan_id: number;
  status: string;
  started_at: Date | null;
  expires_at: Date | null;
  auto_renew: boolean;
  next_billing_at: Date | null;
  preferred_provider: string | null;
  renewal_metadata: Record<string, unknown> | null;
  cancelled_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface SimPaymentTransactionRow {
  id: string;
  user_id: number;
  subscription_id: number | null;
  plan_id: number;
  order_code: string;
  transaction_type: string;
  amount: number;
  amount_paid: number;
  provider: string;
  provider_tx_id: string | null;
  payment_data: Record<string, unknown> | null;
  plan_snapshot: Record<string, unknown> | null;
  idempotency_key?: string | null;
  request_fingerprint?: string | null;
  version?: number;
  expires_at: Date | null;
  status: string;
  paid_at: Date | null;
  raw_webhook_payload: Record<string, unknown> | null;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export const DEFAULT_SIM_PLANS: SimPlanRow[] = [
  {
    id: 1,
    code: 'FREE',
    name: 'Gói Miễn Phí',
    description: 'Tối đa 3 hồ sơ người nhận quà',
    price: 0,
    billing_cycle_days: 30,
    features: { max_recipients: 3, daily_free_spins: 1, bonus_coins: 0 },
    is_active: true,
    deleted_at: null,
  },
  {
    id: 2,
    code: 'PLUS_MONTHLY',
    name: 'Gói GiftMatch Plus (Tháng)',
    description: 'Mở khóa 50 hồ sơ người nhận & tặng 200 Coin',
    price: 49000,
    billing_cycle_days: 30,
    features: { max_recipients: 50, daily_free_spins: 3, bonus_coins: 200 },
    is_active: true,
    deleted_at: null,
  },
  {
    id: 3,
    code: 'PRO_YEARLY',
    name: 'Gói GiftMatch VIP Pro (Năm)',
    description: 'Mở khóa 100 hồ sơ người nhận & tặng 1000 Coin',
    price: 399000,
    billing_cycle_days: 365,
    features: { max_recipients: 100, daily_free_spins: 5, bonus_coins: 1000 },
    is_active: true,
    deleted_at: null,
  },
];

export interface SimInboxMessageRow {
  id: number;
  source: string;
  message_id: string;
  message_type: string | null;
  payload_hash: string;
  payload: Record<string, unknown> | null;
  signature_verified: boolean;
  status: string;
  attempts: number;
  last_error: string | null;
  received_at: Date;
  processed_at: Date | null;
}

export interface SimOutboxEventRow {
  id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  destination: string;
  payload: Record<string, unknown>;
  headers: Record<string, unknown>;
  dedupe_key: string | null;
  status: string;
  attempts: number;
  available_at: Date;
  locked_until: Date | null;
  last_error: string | null;
  published_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface SimSupportedBankRow {
  id: number;
  bank_bin: string;
  bank_code: string;
  bank_name: string;
  short_name: string | null;
  logo_url: string | null;
  provider: string;
  provider_supported: boolean;
  verified_at: Date | string | null;
  source: string;
  enabled: boolean;
  display_order: number;
  version: number;
  audit_metadata: Record<string, unknown> | null;
  verified_by: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface SimDirectDebitMandateRow {
  id: string;
  user_id: number;
  provider: string;
  provider_request_id: string;
  subscription_id: string | null;
  encrypted_token_ref: string | null;
  encrypted_phone: string;
  masked_phone: string;
  bank_bin: string;
  bank_code: string;
  bank_name: string;
  masked_account: string | null;
  account_holder_name: string | null;
  return_url: string;
  authorization_url: string | null;
  status: string;
  activation_source: string | null;
  requires_account_confirmation_per_charge: boolean;
  charge_confirmation_state: string;
  requires_reconciliation: boolean;
  last_reconciliation_error: string | null;
  activated_at: Date | null;
  revoked_at: Date | null;
  revoke_reason: string | null;
  expires_at: Date | null;
  audit_metadata: Record<string, unknown> | null;
  created_at: Date;
  updated_at: Date;
}

export interface SimSubscriptionRenewalAttemptRow {
  id: string;
  subscription_id: number;
  user_id: number;
  plan_id: number;
  mandate_id: string;
  billing_period_key: string;
  attempt: number;
  provider: string;
  provider_request_id: string;
  provider_tx_id: string | null;
  payment_transaction_id: string | null;
  amount: number;
  currency: string;
  price_snapshot: Record<string, unknown> | null;
  status: string;
  failure_code: string | null;
  failure_message: string | null;
  worker_id: string | null;
  lease_until: Date | null;
  next_retry_at: Date | null;
  period_start_at: Date;
  period_end_at: Date;
  completed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface SimLuckySpinConfigRow {
  id: number;
  version: number;
  name: string;
  status: string;
  free_spin_enabled: boolean;
  paid_spin_enabled: boolean;
  paid_spin_cost_coin: number;
  daily_paid_spin_limit: number;
  expose_weights_publicly: boolean;
  slots_snapshot: unknown;
}

export interface SimLuckySpinRewardRow {
  id: number;
  config_version: number;
  name: string;
  reward_type: string;
  coin_amount: number;
  extra_spins: number;
  voucher_campaign_code: string | null;
  probability_weight: number;
  is_active: boolean;
  slot_metadata: Record<string, unknown> | null;
}

export interface SimLuckySpinLogRow {
  id: number;
  user_id: number;
  spin_date: string;
  spin_mode: string;
  config_version: number;
  reward_id: number | null;
  reward_type: string;
  paid_cost_coin: number;
  coins_won: number;
  extra_spins_won: number;
  idempotency_key: string | null;
  request_fingerprint: string | null;
  debit_ledger_id: string | null;
  reward_ledger_id: string | null;
  reward_snapshot: Record<string, unknown> | null;
  created_at: Date;
}

export interface SimProductViewSessionRow {
  id: string;
  user_id: number;
  product_id: number;
  view_date: string;
  started_at: Date;
  completed_at: Date | null;
  is_rewarded: boolean;
}

export interface SimRewardVideoRow {
  id: string;
  title: string;
  description: string | null;
  video_url: string;
  thumbnail_url: string;
  duration_seconds: number;
  aspect_ratio: string;
  display_order: number;
  status: string;
  version: number;
  created_by_admin_id: number | null;
  updated_by_admin_id: number | null;
  published_at: Date | null;
  paused_at: Date | null;
  unpublished_at: Date | null;
  audit_metadata: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

export interface SimVideoRewardSettingsRow {
  id: number;
  version: number;
  status: string;
  enabled: boolean;
  coin_per_view: number;
  min_watch_seconds: number;
  max_coin_per_day: number;
  repeat_reward_allowed: boolean;
  effective_at: Date;
  updated_by_admin_id: number | null;
  change_reason: string | null;
  audit_metadata: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

export interface SimRewardVideoSessionRow {
  id: string;
  user_id: number;
  video_id: string;
  watch_date: string;
  settings_version: number;
  video_version: number;
  reward_snapshot: Record<string, unknown>;
  started_at: Date;
  last_heartbeat_at: Date | null;
  watched_seconds: number;
  completed_at: Date | null;
  status: string;
  is_rewarded: boolean;
  coins_rewarded: number;
  reward_ledger_id: string | null;
  idempotency_key: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface SimReferralRewardConfigRow {
  id: number;
  version: number;
  status: string;
  enabled: boolean;
  eligible_stage: string;
  referrer_reward_coin: number;
  referee_reward_coin: number;
  effective_at: Date;
  updated_by_admin_id: number | null;
  change_reason: string | null;
  audit_metadata: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

export interface SimReferralCodeMappingRow {
  user_id: number;
  referral_code: string;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface SimReferralRewardRecordRow {
  id: string;
  referrer_user_id: number;
  referred_user_id: number;
  referral_code: string;
  reward_stage: string;
  event_id: string | null;
  source_service: string;
  config_version: number;
  reward_snapshot: Record<string, unknown>;
  status: string;
  referrer_coins_rewarded: number;
  referee_coins_rewarded: number;
  referrer_ledger_id: string | null;
  referee_ledger_id: string | null;
  idempotency_key: string | null;
  qualified_at: Date | null;
  rewarded_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface SimCoinConversionRuleRow {
  id: number;
  version: number;
  status: string;
  enabled: boolean;
  withdrawable_policy_enabled: boolean;
  allowed_withdrawable_sources: string[];
  coin_unit: number;
  vnd_unit: number;
  rounding_mode: string;
  min_coin_amount: number;
  max_coin_amount: number;
  fee_type: string;
  flat_fee_vnd: number;
  fee_bps: number;
  min_net_vnd: number;
  quote_ttl_seconds: number;
  auto_reject_enabled: boolean;
  pending_auto_reject_after_hours: number | null;
  effective_at: Date;
  expires_at: Date | null;
  updated_by_admin_id: number | null;
  change_reason: string | null;
  audit_metadata: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

export interface SimCoinConversionQuoteRow {
  id: string;
  user_id: number;
  rate_version: number;
  coin_amount: number;
  coin_unit: number;
  vnd_unit: number;
  rounding_mode: string;
  gross_vnd: number;
  fee_vnd: number;
  net_vnd: number;
  withdrawable_eligible: boolean;
  withdrawable_coin_balance: number;
  rule_effective_at: Date;
  rule_snapshot: Record<string, unknown>;
  status: string;
  idempotency_key: string | null;
  request_fingerprint: string | null;
  used_at: Date | null;
  used_by_withdrawal_id: string | null;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
}

export interface SimUserBankAccountRow {
  id: string;
  user_id: number;
  bank_bin: string;
  bank_name: string;
  account_name: string;
  account_number_encrypted: string;
  account_number_hash: string;
  account_last4: string;
  masked_account: string;
  is_verified: boolean;
  verification_status: string;
  verified_at: Date | null;
  status: string;
  disabled_at: Date | null;
  disable_reason: string | null;
  idempotency_key: string | null;
  audit_metadata: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

export interface SimCoinReservationRow {
  id: string;
  user_id: number;
  amount: number;
  status: string;
  purpose: string;
  ref_type: string | null;
  ref_id: string | null;
  idempotency_key: string;
  request_fingerprint: string | null;
  capture_ledger_id: string | null;
  expires_at: Date | null;
  captured_at: Date | null;
  released_at: Date | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface SimCoinWithdrawalRequestRow {
  id: string;
  user_id: number;
  quote_id: string;
  bank_account_id: string;
  reservation_id: string;
  coin_amount: number;
  rate_version: number;
  coin_unit: number;
  vnd_unit: number;
  gross_vnd: number;
  fee_vnd: number;
  net_vnd: number;
  status: string;
  bank_account_snapshot: Record<string, unknown>;
  quote_snapshot: Record<string, unknown>;
  timeline: Array<Record<string, unknown>>;
  reject_reason: string | null;
  reviewed_by_admin_id: number | null;
  reviewed_at: Date | null;
  completed_at: Date | null;
  paid_at: Date | null;
  pending_expire_at: Date | null;
  bank_transfer_reference: string | null;
  payout_evidence: Record<string, unknown> | null;
  capture_ledger_id: string | null;
  idempotency_key: string | null;
  request_fingerprint: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface SimWithdrawalAutoRejectJobLeaseRow {
  job_name: string;
  worker_id: string | null;
  lease_until: Date | null;
  last_run_at: Date | null;
  last_updated_count: number;
  last_error_count: number;
  version: number;
  updated_at: Date;
}

export interface SimCoinPayoutTransactionRow {
  id: string;
  withdrawal_id: string;
  user_id: number;
  provider: string;
  provider_tx_id: string | null;
  amount_vnd: number;
  status: string;
  beneficiary_snapshot: Record<string, unknown>;
  provider_payload: Record<string, unknown> | null;
  error_code: string | null;
  error_message: string | null;
  idempotency_key: string | null;
  initiated_at: Date | null;
  completed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface SimVoucherRow {
  id: string;
  code_prefix: string;
  title: string;
  description: string | null;
  partner_name: string | null;
  source_type: string;
  partner_license_ref: string | null;
  cost_coin: number;
  benefit_snapshot: Record<string, unknown>;
  conditions: Record<string, unknown>;
  total_quantity: number;
  available_quantity: number;
  issued_count: number;
  redeemed_count: number;
  max_per_user: number;
  valid_from: Date;
  valid_until: Date;
  status: string;
  created_by_admin_id: number | null;
  updated_by_admin_id: number | null;
  idempotency_key: string | null;
  audit_trail: Array<Record<string, unknown>>;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface SimVoucherCodeRow {
  id: string;
  voucher_id: string;
  code_fingerprint: string;
  code_encrypted: string;
  masked_code: string;
  code_last4: string;
  source_batch_ref: string | null;
  status: string;
  issued_to_user_id: number | null;
  issued_at: Date | null;
  redeemed_at: Date | null;
  imported_by_admin_id: number;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface SimUserVoucherRow {
  id: string;
  user_id: number;
  voucher_id: string;
  voucher_code_id: string;
  cost_coin_paid: number;
  debit_ledger_id: string | null;
  masked_code: string;
  committed_title: string;
  committed_benefit: Record<string, unknown>;
  committed_conditions: Record<string, unknown>;
  valid_from: Date;
  valid_until: Date;
  status: string;
  issued_at: Date;
  redeemed_at: Date | null;
  idempotency_key: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface SimVoucherRedemptionRow {
  id: string;
  user_voucher_id: string;
  voucher_id: string;
  voucher_code_id: string;
  user_id: number;
  cost_coin: number;
  debit_ledger_id: string | null;
  masked_code: string;
  voucher_title_snapshot: string;
  benefit_snapshot: Record<string, unknown>;
  conditions_snapshot: Record<string, unknown>;
  status: string;
  channel: string;
  order_or_usage_ref: string | null;
  redeemed_at: Date;
  used_at: Date | null;
  idempotency_key: string | null;
  audit_metadata: Record<string, unknown>;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const DEFAULT_SIM_COIN_CONVERSION_RULES: SimCoinConversionRuleRow[] = [
  {
    id: 1,
    version: 1,
    status: 'ACTIVE',
    enabled: true,
    withdrawable_policy_enabled: false,
    allowed_withdrawable_sources: [],
    coin_unit: 1,
    vnd_unit: 1000,
    rounding_mode: 'FLOOR',
    min_coin_amount: 50,
    max_coin_amount: 10000,
    fee_type: 'FLAT',
    flat_fee_vnd: 0,
    fee_bps: 0,
    min_net_vnd: 10000,
    quote_ttl_seconds: 300,
    auto_reject_enabled: false,
    pending_auto_reject_after_hours: null,
    effective_at: new Date('2026-04-20T00:00:00.000Z'),
    expires_at: null,
    updated_by_admin_id: null,
    change_reason:
      'Default v1 coin conversion rule (quote/read enabled, withdrawable_policy_enabled=false fail-closed)',
    audit_metadata: {
      seededBy: '1794096000013-BillingCoinConversionRuleAndQuote',
    },
    created_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_at: new Date('2026-04-20T00:00:00.000Z'),
  },
];

const DEFAULT_SIM_REFERRAL_REWARD_CONFIGS: SimReferralRewardConfigRow[] = [
  {
    id: 1,
    version: 1,
    status: 'ACTIVE',
    enabled: false,
    eligible_stage: 'FIRST_QUALIFIED_ACTION',
    referrer_reward_coin: 50,
    referee_reward_coin: 20,
    effective_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_by_admin_id: null,
    change_reason:
      'Default v1 fail-closed referral reward settings (POLICY_BLOCKED until approved)',
    audit_metadata: {
      seededBy: '1794096000012-BillingReferralAndRewardRecord',
    },
    created_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_at: new Date('2026-04-20T00:00:00.000Z'),
  },
];

const DEFAULT_SIM_VIDEO_REWARD_SETTINGS: SimVideoRewardSettingsRow[] = [
  {
    id: 1,
    version: 1,
    status: 'ACTIVE',
    enabled: false,
    coin_per_view: 10,
    min_watch_seconds: 15,
    max_coin_per_day: 50,
    repeat_reward_allowed: false,
    effective_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_by_admin_id: null,
    change_reason:
      'Default v1 fail-closed video reward settings (production disabled by default)',
    audit_metadata: { seededBy: '1794096000011-BillingRewardVideoAndSettings' },
    created_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_at: new Date('2026-04-20T00:00:00.000Z'),
  },
];

const DEFAULT_SIM_SPIN_CONFIGS: SimLuckySpinConfigRow[] = [
  {
    id: 1,
    version: 1,
    name: 'Vòng quay may mắn GiftMatch v1',
    status: 'PUBLISHED',
    free_spin_enabled: true,
    paid_spin_enabled: false,
    paid_spin_cost_coin: 20,
    daily_paid_spin_limit: 10,
    expose_weights_publicly: false,
    slots_snapshot: [],
  },
];

const DEFAULT_SIM_SPIN_REWARDS: SimLuckySpinRewardRow[] = [
  {
    id: 1,
    config_version: 1,
    name: '+10 Gift Coin',
    reward_type: 'COIN',
    coin_amount: 10,
    extra_spins: 0,
    voucher_campaign_code: null,
    probability_weight: 45,
    is_active: true,
    slot_metadata: null,
  },
  {
    id: 2,
    config_version: 1,
    name: '+20 Gift Coin',
    reward_type: 'COIN',
    coin_amount: 20,
    extra_spins: 0,
    voucher_campaign_code: null,
    probability_weight: 25,
    is_active: true,
    slot_metadata: null,
  },
  {
    id: 3,
    config_version: 1,
    name: '+50 Gift Coin',
    reward_type: 'COIN',
    coin_amount: 50,
    extra_spins: 0,
    voucher_campaign_code: null,
    probability_weight: 10,
    is_active: true,
    slot_metadata: null,
  },
  {
    id: 4,
    config_version: 1,
    name: 'Chúc bạn may mắn lần sau',
    reward_type: 'EMPTY',
    coin_amount: 0,
    extra_spins: 0,
    voucher_campaign_code: null,
    probability_weight: 20,
    is_active: true,
    slot_metadata: null,
  },
];

interface SimState {
  wallets: Map<number, SimWalletRow>;
  ledgers: SimLedgerRow[];
  checkins: SimCheckinRow[];
  plans: SimPlanRow[];
  subscriptions: SimUserSubscriptionRow[];
  payments: SimPaymentTransactionRow[];
  inboxMessages: SimInboxMessageRow[];
  outboxEvents: SimOutboxEventRow[];
  supportedBanks: SimSupportedBankRow[];
  directDebitMandates: SimDirectDebitMandateRow[];
  renewalAttempts: SimSubscriptionRenewalAttemptRow[];
  spinConfigs: SimLuckySpinConfigRow[];
  spinRewards: SimLuckySpinRewardRow[];
  spinLogs: SimLuckySpinLogRow[];
  productViewSessions: SimProductViewSessionRow[];
  rewardVideos: SimRewardVideoRow[];
  videoRewardSettings: SimVideoRewardSettingsRow[];
  rewardVideoSessions: SimRewardVideoSessionRow[];
  referralConfigs: SimReferralRewardConfigRow[];
  referralCodeMappings: SimReferralCodeMappingRow[];
  referralRecords: SimReferralRewardRecordRow[];
  conversionRules: SimCoinConversionRuleRow[];
  conversionQuotes: SimCoinConversionQuoteRow[];
  bankAccounts: SimUserBankAccountRow[];
  coinReservations: SimCoinReservationRow[];
  withdrawalRequests: SimCoinWithdrawalRequestRow[];
  payoutTransactions: SimCoinPayoutTransactionRow[];
  withdrawalAutoRejectJobLeases: SimWithdrawalAutoRejectJobLeaseRow[];
  vouchers: SimVoucherRow[];
  voucherCodes: SimVoucherCodeRow[];
  userVouchers: SimUserVoucherRow[];
  voucherRedemptions: SimVoucherRedemptionRow[];
  nextLedgerId: number;
  nextCheckinId: number;
  nextSubscriptionId: number;
  nextPaymentSeq: number;
  nextInboxId: number;
  nextOutboxSeq: number;
  nextSupportedBankId: number;
  nextSpinLogId: number;
  nextVideoRewardSettingsId: number;
}

function cloneState(state: SimState): SimState {
  return {
    wallets: new Map(
      Array.from(state.wallets.entries()).map(([k, v]) => [k, { ...v }]),
    ),
    ledgers: state.ledgers.map((l) => ({ ...l })),
    checkins: state.checkins.map((c) => ({ ...c })),
    plans: state.plans.map((p) => ({ ...p, features: { ...p.features } })),
    subscriptions: state.subscriptions.map((s) => ({
      ...s,
      renewal_metadata: s.renewal_metadata ? { ...s.renewal_metadata } : null,
    })),
    payments: state.payments.map((pt) => ({
      ...pt,
      payment_data: pt.payment_data ? { ...pt.payment_data } : null,
      plan_snapshot: pt.plan_snapshot ? { ...pt.plan_snapshot } : null,
      raw_webhook_payload: pt.raw_webhook_payload
        ? { ...pt.raw_webhook_payload }
        : null,
    })),
    inboxMessages: state.inboxMessages.map((im) => ({
      ...im,
      payload: im.payload ? { ...im.payload } : null,
    })),
    outboxEvents: state.outboxEvents.map((oe) => ({
      ...oe,
      payload: { ...oe.payload },
      headers: { ...oe.headers },
    })),
    supportedBanks: state.supportedBanks.map((sb) => ({
      ...sb,
      bank_bin: String(sb.bank_bin),
      audit_metadata: sb.audit_metadata ? { ...sb.audit_metadata } : null,
    })),
    directDebitMandates: state.directDebitMandates.map((ddm) => ({
      ...ddm,
      bank_bin: String(ddm.bank_bin),
      audit_metadata: ddm.audit_metadata ? { ...ddm.audit_metadata } : null,
    })),
    renewalAttempts: state.renewalAttempts.map((ra) => ({
      ...ra,
      price_snapshot: ra.price_snapshot ? { ...ra.price_snapshot } : null,
    })),
    spinConfigs: state.spinConfigs.map((sc) => ({ ...sc })),
    spinRewards: state.spinRewards.map((sr) => ({
      ...sr,
      slot_metadata: sr.slot_metadata ? { ...sr.slot_metadata } : null,
    })),
    spinLogs: state.spinLogs.map((sl) => ({
      ...sl,
      reward_snapshot: sl.reward_snapshot ? { ...sl.reward_snapshot } : null,
    })),
    productViewSessions: state.productViewSessions.map((pvs) => ({ ...pvs })),
    rewardVideos: state.rewardVideos.map((rv) => ({
      ...rv,
      audit_metadata: { ...rv.audit_metadata },
    })),
    videoRewardSettings: state.videoRewardSettings.map((vrs) => ({
      ...vrs,
      audit_metadata: { ...vrs.audit_metadata },
    })),
    rewardVideoSessions: state.rewardVideoSessions.map((rvs) => ({
      ...rvs,
      reward_snapshot: { ...rvs.reward_snapshot },
    })),
    referralConfigs: state.referralConfigs.map((rc) => ({
      ...rc,
      audit_metadata: { ...rc.audit_metadata },
    })),
    referralCodeMappings: state.referralCodeMappings.map((rcm) => ({
      ...rcm,
    })),
    referralRecords: state.referralRecords.map((rr) => ({
      ...rr,
      reward_snapshot: { ...rr.reward_snapshot },
    })),
    conversionRules: state.conversionRules.map((cr) => ({
      ...cr,
      allowed_withdrawable_sources: [...cr.allowed_withdrawable_sources],
      audit_metadata: { ...cr.audit_metadata },
    })),
    conversionQuotes: state.conversionQuotes.map((cq) => ({
      ...cq,
      rule_snapshot: { ...cq.rule_snapshot },
    })),
    bankAccounts: state.bankAccounts.map((ba) => ({
      ...ba,
      bank_bin: String(ba.bank_bin),
      audit_metadata: { ...ba.audit_metadata },
    })),
    coinReservations: state.coinReservations.map((cr) => ({ ...cr })),
    withdrawalRequests: state.withdrawalRequests.map((wr) => ({
      ...wr,
      bank_account_snapshot: { ...wr.bank_account_snapshot },
      quote_snapshot: { ...wr.quote_snapshot },
      payout_evidence: wr.payout_evidence ? { ...wr.payout_evidence } : null,
      timeline: wr.timeline.map((t) => ({ ...t })),
    })),
    payoutTransactions: state.payoutTransactions.map((pt) => ({
      ...pt,
      beneficiary_snapshot: { ...pt.beneficiary_snapshot },
      provider_payload: pt.provider_payload ? { ...pt.provider_payload } : null,
    })),
    withdrawalAutoRejectJobLeases: state.withdrawalAutoRejectJobLeases.map(
      (jl) => ({
        ...jl,
      }),
    ),
    vouchers: state.vouchers.map((v) => ({
      ...v,
      benefit_snapshot: { ...v.benefit_snapshot },
      conditions: { ...v.conditions },
      audit_trail: v.audit_trail.map((a) => ({ ...a })),
    })),
    voucherCodes: state.voucherCodes.map((vc) => ({ ...vc })),
    userVouchers: state.userVouchers.map((uv) => ({
      ...uv,
      committed_benefit: { ...uv.committed_benefit },
      committed_conditions: { ...uv.committed_conditions },
    })),
    voucherRedemptions: state.voucherRedemptions.map((vr) => ({
      ...vr,
      benefit_snapshot: { ...vr.benefit_snapshot },
      conditions_snapshot: { ...vr.conditions_snapshot },
      audit_metadata: { ...vr.audit_metadata },
    })),
    nextLedgerId: state.nextLedgerId,
    nextCheckinId: state.nextCheckinId,
    nextSubscriptionId: state.nextSubscriptionId,
    nextPaymentSeq: state.nextPaymentSeq,
    nextInboxId: state.nextInboxId,
    nextOutboxSeq: state.nextOutboxSeq,
    nextSupportedBankId: state.nextSupportedBankId,
    nextSpinLogId: state.nextSpinLogId,
    nextVideoRewardSettingsId: state.nextVideoRewardSettingsId,
  };
}

function filterLedgerRows(
  ledgers: SimLedgerRow[],
  normalizedSql: string,
  params: unknown[],
): SimLedgerRow[] {
  const userId = Number(params[0]);
  let rows = ledgers.filter((l) => l.user_id === userId);

  if (normalizedSql.includes('amount > 0')) {
    rows = rows.filter((l) => l.amount > 0);
  } else if (normalizedSql.includes('amount < 0')) {
    rows = rows.filter((l) => l.amount < 0);
  }

  const sourceMatch = /\(reason_code = \$(\d+) OR ref_type = \$\1\)/.exec(
    normalizedSql,
  );
  if (sourceMatch) {
    const sourceVal = String(params[Number(sourceMatch[1]) - 1]);
    rows = rows.filter(
      (l) => l.reason_code === sourceVal || l.ref_type === sourceVal,
    );
  }

  const monthMatch = /created_at >= \$(\d+) AND created_at < \$(\d+)/.exec(
    normalizedSql,
  );
  if (monthMatch) {
    const startUtc = params[Number(monthMatch[1]) - 1] as Date;
    const endUtc = params[Number(monthMatch[2]) - 1] as Date;
    rows = rows.filter(
      (l) =>
        l.created_at.getTime() >= startUtc.getTime() &&
        l.created_at.getTime() < endUtc.getTime(),
    );
  }

  return rows;
}

function sortLedgerRows(
  rows: SimLedgerRow[],
  normalizedSql: string,
): SimLedgerRow[] {
  const sorted = rows.slice();
  if (normalizedSql.includes('ORDER BY created_at ASC, id ASC')) {
    return sorted.sort(
      (a, b) =>
        a.created_at.getTime() - b.created_at.getTime() ||
        Number(BigInt(a.id) - BigInt(b.id)),
    );
  }
  if (normalizedSql.includes('ORDER BY amount DESC, id DESC')) {
    return sorted.sort(
      (a, b) => b.amount - a.amount || Number(BigInt(b.id) - BigInt(a.id)),
    );
  }
  if (normalizedSql.includes('ORDER BY amount ASC, id ASC')) {
    return sorted.sort(
      (a, b) => a.amount - b.amount || Number(BigInt(a.id) - BigInt(b.id)),
    );
  }
  if (normalizedSql.includes('ORDER BY id ASC')) {
    return sorted.sort((a, b) => Number(BigInt(a.id) - BigInt(b.id)));
  }
  if (normalizedSql.includes('ORDER BY id DESC')) {
    return sorted.sort((a, b) => Number(BigInt(b.id) - BigInt(a.id)));
  }
  return sorted.sort(
    (a, b) =>
      b.created_at.getTime() - a.created_at.getTime() ||
      Number(BigInt(b.id) - BigInt(a.id)),
  );
}

/**
 * In-memory DataSource mô phỏng chính xác SQL của `CoinLedgerService` + `WalletRepository`
 * (khoá tuần tự transaction, commit/rollback nguyên tử, ví mới 0 Coin) cho unit/e2e test không cần DB.
 */
export function createInMemoryWalletDataSource(
  initialWallets: SimWalletRow[] = [
    {
      user_id: 1,
      coin_balance: 120,
      locked_coin: 0,
      available_coin: 120,
      current_streak: 2,
      last_checkin_date: null,
    },
    {
      user_id: 2,
      coin_balance: 300,
      locked_coin: 0,
      available_coin: 300,
      current_streak: 0,
      last_checkin_date: null,
    },
  ],
  initialLedgers: SimLedgerRow[] = [],
  initialCheckins: SimCheckinRow[] = [],
  initialPlans: SimPlanRow[] = DEFAULT_SIM_PLANS,
  initialSubscriptions: SimUserSubscriptionRow[] = [],
  initialPayments: SimPaymentTransactionRow[] = [],
  initialSupportedBanks: SimSupportedBankRow[] = [],
  initialDirectDebitMandates: SimDirectDebitMandateRow[] = [],
): DataSource {
  let committed: SimState = {
    wallets: new Map(initialWallets.map((w) => [w.user_id, { ...w }])),
    ledgers: initialLedgers.map((l) => ({ ...l })),
    checkins: initialCheckins.map((c) => ({ ...c })),
    plans: initialPlans.map((p) => ({ ...p, features: { ...p.features } })),
    subscriptions: initialSubscriptions.map((s) => ({
      ...s,
      renewal_metadata: s.renewal_metadata ? { ...s.renewal_metadata } : null,
    })),
    payments: initialPayments.map((pt) => ({
      ...pt,
      payment_data: pt.payment_data ? { ...pt.payment_data } : null,
      plan_snapshot: pt.plan_snapshot ? { ...pt.plan_snapshot } : null,
      raw_webhook_payload: pt.raw_webhook_payload
        ? { ...pt.raw_webhook_payload }
        : null,
    })),
    inboxMessages: [],
    outboxEvents: [],
    supportedBanks: initialSupportedBanks.map((sb) => ({
      ...sb,
      bank_bin: String(sb.bank_bin),
      audit_metadata: sb.audit_metadata ? { ...sb.audit_metadata } : null,
    })),
    directDebitMandates: initialDirectDebitMandates.map((ddm) => ({
      ...ddm,
      bank_bin: String(ddm.bank_bin),
      audit_metadata: ddm.audit_metadata ? { ...ddm.audit_metadata } : null,
    })),
    renewalAttempts: [],
    spinConfigs: DEFAULT_SIM_SPIN_CONFIGS.map((sc) => ({ ...sc })),
    spinRewards: DEFAULT_SIM_SPIN_REWARDS.map((sr) => ({
      ...sr,
      slot_metadata: sr.slot_metadata ? { ...sr.slot_metadata } : null,
    })),
    spinLogs: [],
    productViewSessions: [],
    rewardVideos: [],
    videoRewardSettings: DEFAULT_SIM_VIDEO_REWARD_SETTINGS.map((vrs) => ({
      ...vrs,
      audit_metadata: { ...vrs.audit_metadata },
    })),
    rewardVideoSessions: [],
    referralConfigs: DEFAULT_SIM_REFERRAL_REWARD_CONFIGS.map((rc) => ({
      ...rc,
      audit_metadata: { ...rc.audit_metadata },
    })),
    referralCodeMappings: [],
    referralRecords: [],
    conversionRules: DEFAULT_SIM_COIN_CONVERSION_RULES.map((cr) => ({
      ...cr,
      allowed_withdrawable_sources: [...cr.allowed_withdrawable_sources],
      audit_metadata: { ...cr.audit_metadata },
    })),
    conversionQuotes: [],
    bankAccounts: [],
    coinReservations: [],
    withdrawalRequests: [],
    payoutTransactions: [],
    withdrawalAutoRejectJobLeases: [],
    vouchers: [],
    voucherCodes: [],
    userVouchers: [],
    voucherRedemptions: [],
    nextLedgerId: initialLedgers.length + 1,
    nextCheckinId: initialCheckins.length + 1,
    nextSubscriptionId: initialSubscriptions.length + 1,
    nextPaymentSeq: initialPayments.length + 1,
    nextInboxId: 1,
    nextOutboxSeq: 1,
    nextSupportedBankId: initialSupportedBanks.length + 1,
    nextSpinLogId: 1,
    nextVideoRewardSettingsId: 2,
  };

  let txLock: Promise<void> = Promise.resolve();

  const computeBaseDailyFreeSpins = (
    state: SimState,
    userId: number,
  ): number => {
    const nowMs = Date.now();
    const activeSubs = state.subscriptions
      .filter(
        (s) =>
          s.user_id === userId &&
          s.status === 'ACTIVE' &&
          (s.expires_at === null || s.expires_at.getTime() > nowMs),
      )
      .map((s) => ({
        sub: s,
        plan: state.plans.find((p) => p.id === s.plan_id),
      }))
      .filter((item) => item.plan !== undefined)
      .sort(
        (a, b) =>
          (b.plan?.price ?? 0) - (a.plan?.price ?? 0) || b.sub.id - a.sub.id,
      );

    if (activeSubs.length > 0 && activeSubs[0].plan) {
      const val = Number(activeSubs[0].plan.features.daily_free_spins);
      if (Number.isFinite(val) && val >= 0) {
        return val;
      }
    }
    const freePlan = state.plans.find((p) => p.code === 'FREE');
    const fallbackVal = Number(freePlan?.features.daily_free_spins ?? 1);
    return Number.isFinite(fallbackVal) && fallbackVal >= 0 ? fallbackVal : 1;
  };

  const buildManager = (
    state: SimState,
    inTransaction: boolean,
  ): EntityManager => {
    const query = (sql: string, params: unknown[] = []): Promise<unknown[]> => {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (normalized.startsWith('INSERT INTO user_wallet')) {
        const userId = Number(params[0]);
        if (!state.wallets.has(userId)) {
          state.wallets.set(userId, {
            user_id: userId,
            coin_balance: 0,
            locked_coin: 0,
            available_coin: 0,
            current_streak: 0,
            last_checkin_date: null,
          });
        }
        return Promise.resolve([]);
      }

      if (
        normalized.startsWith('SELECT user_id, coin_balance') &&
        normalized.includes('FROM user_wallet')
      ) {
        const userId = Number(params[0]);
        const row = state.wallets.get(userId);
        if (!row) {
          return Promise.resolve([]);
        }
        const locked = row.locked_coin ?? 0;
        const available = row.available_coin ?? row.coin_balance - locked;
        return Promise.resolve([
          {
            ...row,
            locked_coin: locked,
            available_coin: available,
          },
        ]);
      }

      if (
        normalized.includes('AS daily_free_spins') &&
        normalized.includes('AS used_spins')
      ) {
        const userId = Number(params[0]);
        const spinDate = String(params[1]);
        const baseFreeSpins = computeBaseDailyFreeSpins(state, userId);
        const extraWonToday = state.spinLogs
          .filter((l) => l.user_id === userId && l.spin_date === spinDate)
          .reduce((sum, l) => sum + (l.extra_spins_won ?? 0), 0);
        const usedFreeToday = state.spinLogs.filter(
          (l) =>
            l.user_id === userId &&
            l.spin_date === spinDate &&
            (l.spin_mode ?? 'FREE') === 'FREE',
        ).length;
        return Promise.resolve([
          {
            daily_free_spins: baseFreeSpins + extraWonToday,
            used_spins: usedFreeToday,
          },
        ]);
      }

      if (
        normalized.includes('AS base_daily_free_spins') &&
        normalized.includes('AS extra_free_spins_won_today')
      ) {
        const userId = Number(params[0]);
        const spinDate = String(params[1]);
        const baseDailyFreeSpins = computeBaseDailyFreeSpins(state, userId);
        const extraFreeSpinsWonToday = state.spinLogs
          .filter((l) => l.user_id === userId && l.spin_date === spinDate)
          .reduce((sum, l) => sum + (l.extra_spins_won ?? 0), 0);
        const usedFreeSpinsToday = state.spinLogs.filter(
          (l) =>
            l.user_id === userId &&
            l.spin_date === spinDate &&
            (l.spin_mode ?? 'FREE') === 'FREE',
        ).length;
        const usedPaidSpinsToday = state.spinLogs.filter(
          (l) =>
            l.user_id === userId &&
            l.spin_date === spinDate &&
            l.spin_mode === 'PAID',
        ).length;
        return Promise.resolve([
          {
            base_daily_free_spins: baseDailyFreeSpins,
            extra_free_spins_won_today: extraFreeSpinsWonToday,
            used_free_spins_today: usedFreeSpinsToday,
            used_paid_spins_today: usedPaidSpinsToday,
          },
        ]);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM lucky_spin_config') &&
        normalized.includes("WHERE status = 'PUBLISHED'")
      ) {
        const published = state.spinConfigs
          .filter((sc) => sc.status === 'PUBLISHED')
          .sort((a, b) => b.version - a.version);
        return Promise.resolve(published[0] ? [{ ...published[0] }] : []);
      }

      if (normalized.startsWith('UPDATE lucky_spin_config')) {
        for (const sc of state.spinConfigs) {
          if (normalized.includes('SET paid_spin_enabled = $1')) {
            sc.paid_spin_enabled = Boolean(params[0]);
            if (params[1] !== undefined) {
              sc.paid_spin_cost_coin = Number(params[1]);
            }
            if (params[2] !== undefined) {
              sc.daily_paid_spin_limit = Number(params[2]);
            }
          }
          if (normalized.includes('SET expose_weights_publicly = $1')) {
            sc.expose_weights_publicly = Boolean(params[0]);
          }
          if (normalized.includes('SET free_spin_enabled = $1')) {
            sc.free_spin_enabled = Boolean(params[0]);
          }
        }
        return Promise.resolve([]);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM lucky_spin_reward') &&
        normalized.includes('WHERE is_active = TRUE')
      ) {
        let rows = state.spinRewards.filter((sr) => sr.is_active);
        if (normalized.includes('AND config_version = $1')) {
          const ver = Number(params[0]);
          rows = rows.filter((sr) => sr.config_version === ver);
        }
        rows = rows.slice().sort((a, b) => a.id - b.id);
        return Promise.resolve(rows.map((r) => ({ ...r })));
      }

      if (normalized.startsWith('UPDATE lucky_spin_reward')) {
        if (normalized.includes('SET is_active = FALSE')) {
          for (const sr of state.spinRewards) {
            sr.is_active = false;
          }
        }
        return Promise.resolve([]);
      }

      if (normalized.startsWith('INSERT INTO lucky_spin_reward')) {
        const nextId =
          state.spinRewards.reduce((max, r) => Math.max(max, r.id), 0) + 1;
        const row: SimLuckySpinRewardRow = {
          id: nextId,
          config_version: Number(params[0] ?? 1),
          name: String(params[1]),
          reward_type: String(params[2]),
          coin_amount: Number(params[3] ?? 0),
          extra_spins: Number(params[4] ?? 0),
          voucher_campaign_code: (params[5] as string | null) ?? null,
          probability_weight: Number(params[6] ?? 100),
          is_active: params[7] !== undefined ? Boolean(params[7]) : true,
          slot_metadata: null,
        };
        state.spinRewards.push(row);
        return Promise.resolve([{ ...row }]);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM lucky_spin_log lsl') &&
        normalized.includes(
          'WHERE lsl.user_id = $1 AND lsl.idempotency_key = $2',
        )
      ) {
        const userId = Number(params[0]);
        const key = String(params[1]);
        const found = state.spinLogs.find(
          (l) => l.user_id === userId && l.idempotency_key === key,
        );
        if (!found) {
          return Promise.resolve([]);
        }
        const reward = state.spinRewards.find((r) => r.id === found.reward_id);
        return Promise.resolve([
          {
            ...found,
            reward_name: reward?.name ?? null,
          },
        ]);
      }

      if (normalized.startsWith('INSERT INTO lucky_spin_log')) {
        const userId = Number(params[0]);
        const spinDate = String(params[1]);
        const spinMode = String(params[2]);
        const configVersion = Number(params[3]);
        const rewardId = params[4] !== null ? Number(params[4]) : null;
        const rewardType = String(params[5]);
        const paidCostCoin = Number(params[6]);
        const coinsWon = Number(params[7]);
        const extraSpinsWon = Number(params[8]);
        const idempotencyKey = (params[9] as string | null) ?? null;
        const requestFingerprint = (params[10] as string | null) ?? null;
        const debitLedgerId = (params[11] as string | null) ?? null;
        const rewardLedgerId = (params[12] as string | null) ?? null;
        const rewardSnapshot =
          typeof params[13] === 'string'
            ? (JSON.parse(params[13]) as Record<string, unknown>)
            : ((params[13] as Record<string, unknown> | null) ?? null);

        if (
          idempotencyKey &&
          state.spinLogs.some(
            (l) => l.user_id === userId && l.idempotency_key === idempotencyKey,
          )
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_lucky_spin_log_user_idempotency"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        const row: SimLuckySpinLogRow = {
          id: state.nextSpinLogId,
          user_id: userId,
          spin_date: spinDate,
          spin_mode: spinMode,
          config_version: configVersion,
          reward_id: rewardId,
          reward_type: rewardType,
          paid_cost_coin: paidCostCoin,
          coins_won: coinsWon,
          extra_spins_won: extraSpinsWon,
          idempotency_key: idempotencyKey,
          request_fingerprint: requestFingerprint,
          debit_ledger_id: debitLedgerId,
          reward_ledger_id: rewardLedgerId,
          reward_snapshot: rewardSnapshot,
          created_at: new Date(),
        };
        state.nextSpinLogId += 1;
        state.spinLogs.push(row);
        return Promise.resolve([{ id: row.id, created_at: row.created_at }]);
      }

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS total FROM lucky_spin_log lsl',
        ) ||
        (normalized.startsWith('SELECT lsl.id, lsl.user_id') &&
          normalized.includes('FROM lucky_spin_log lsl'))
      ) {
        const userId = Number(params[0]);
        let rows = state.spinLogs.filter((l) => l.user_id === userId);

        const modeMatch = /COALESCE\(lsl\.spin_mode, 'FREE'\) = \$(\d+)/.exec(
          normalized,
        );
        if (modeMatch) {
          const modeVal = String(params[Number(modeMatch[1]) - 1]);
          rows = rows.filter((l) => (l.spin_mode ?? 'FREE') === modeVal);
        }

        const typeMatch = /COALESCE\(lsl\.reward_type, 'COIN'\) = \$(\d+)/.exec(
          normalized,
        );
        if (typeMatch) {
          const typeVal = String(params[Number(typeMatch[1]) - 1]);
          rows = rows.filter((l) => (l.reward_type ?? 'COIN') === typeVal);
        }

        const fromMatch = /lsl\.spin_date >= \$(\d+)/.exec(normalized);
        if (fromMatch) {
          const fromVal = String(params[Number(fromMatch[1]) - 1]);
          rows = rows.filter((l) => l.spin_date >= fromVal);
        }

        const toMatch = /lsl\.spin_date <= \$(\d+)/.exec(normalized);
        if (toMatch) {
          const toVal = String(params[Number(toMatch[1]) - 1]);
          rows = rows.filter((l) => l.spin_date <= toVal);
        }

        if (normalized.startsWith('SELECT COUNT(*)::int AS total')) {
          return Promise.resolve([{ total: rows.length }]);
        }

        const sorted = rows
          .slice()
          .sort(
            (a, b) =>
              b.created_at.getTime() - a.created_at.getTime() || b.id - a.id,
          );
        const limit = Number(params[params.length - 2] ?? 20);
        const offset = Number(params[params.length - 1] ?? 0);
        const paged = sorted.slice(offset, offset + limit).map((l) => {
          const reward = state.spinRewards.find((r) => r.id === l.reward_id);
          return {
            ...l,
            reward_name: reward?.name ?? null,
          };
        });
        return Promise.resolve(paged);
      }

      if (normalized.startsWith('INSERT INTO product_view_session')) {
        const row: SimProductViewSessionRow = {
          id: String(params[0]),
          user_id: Number(params[1]),
          product_id: Number(params[2]),
          view_date: String(params[3]),
          started_at:
            params[4] instanceof Date
              ? params[4]
              : new Date(String(params[4] ?? Date.now())),
          completed_at: null,
          is_rewarded: false,
        };
        state.productViewSessions.push(row);
        return Promise.resolve([{ ...row }]);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM product_view_session') &&
        normalized.includes('WHERE id = $1')
      ) {
        const sessionId = String(params[0]);
        const found = state.productViewSessions.find((s) => s.id === sessionId);
        return Promise.resolve(found ? [{ ...found }] : []);
      }

      if (
        normalized.includes('AS rewarded_today_count') &&
        normalized.includes('AS product_rewarded_today_count')
      ) {
        const userId = Number(params[0]);
        const productId = Number(params[1]);
        const viewDate = String(params[2]);
        const rewardedTodayCount = state.productViewSessions.filter(
          (s) =>
            s.user_id === userId && s.view_date === viewDate && s.is_rewarded,
        ).length;
        const productRewardedTodayCount = state.productViewSessions.filter(
          (s) =>
            s.user_id === userId &&
            s.product_id === productId &&
            s.view_date === viewDate &&
            s.is_rewarded,
        ).length;
        return Promise.resolve([
          {
            rewarded_today_count: rewardedTodayCount,
            product_rewarded_today_count: productRewardedTodayCount,
          },
        ]);
      }

      if (normalized.startsWith('UPDATE product_view_session')) {
        if (
          normalized.includes('SET completed_at = $2') &&
          normalized.includes('is_rewarded = TRUE')
        ) {
          const sessionId = String(params[0]);
          const completedAt =
            params[1] instanceof Date
              ? params[1]
              : new Date(String(params[1] ?? Date.now()));
          const target = state.productViewSessions.find(
            (s) => s.id === sessionId && !s.is_rewarded,
          );
          if (!target) {
            return Promise.resolve([]);
          }
          // Mô phỏng partial unique index uq_product_view_session_rewarded_once_per_day
          if (
            state.productViewSessions.some(
              (s) =>
                s.id !== target.id &&
                s.user_id === target.user_id &&
                s.product_id === target.product_id &&
                s.view_date === target.view_date &&
                s.is_rewarded,
            )
          ) {
            const dupErr = new Error(
              'duplicate key value violates unique constraint "uq_product_view_session_rewarded_once_per_day"',
            ) as Error & { code?: string };
            dupErr.code = '23505';
            return Promise.reject(dupErr);
          }
          target.completed_at = completedAt;
          target.is_rewarded = true;
          return Promise.resolve([{ id: target.id }]);
        }

        if (normalized.includes('SET started_at = $1')) {
          const startedAt =
            params[0] instanceof Date ? params[0] : new Date(String(params[0]));
          if (normalized.includes('view_date = $2')) {
            const viewDate = String(params[1]);
            const sessionId = String(params[2]);
            const target = state.productViewSessions.find(
              (s) => s.id === sessionId,
            );
            if (target) {
              target.started_at = startedAt;
              target.view_date = viewDate;
            }
          } else {
            const sessionId = String(params[1]);
            const target = state.productViewSessions.find(
              (s) => s.id === sessionId,
            );
            if (target) {
              target.started_at = startedAt;
            }
          }
          return Promise.resolve([]);
        }
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM product_view_session') &&
        normalized.includes('WHERE id = $1')
      ) {
        const sessionId = String(params[0]);
        const found = state.productViewSessions.find((s) => s.id === sessionId);
        return Promise.resolve(found ? [{ ...found }] : []);
      }

      if (
        normalized.includes('AS rewarded_today_count') &&
        normalized.includes('AS product_rewarded_today_count')
      ) {
        const userId = Number(params[0]);
        const productId = Number(params[1]);
        const viewDate = String(params[2]);
        const rewardedTodayCount = state.productViewSessions.filter(
          (s) =>
            s.user_id === userId && s.view_date === viewDate && s.is_rewarded,
        ).length;
        const productRewardedTodayCount = state.productViewSessions.filter(
          (s) =>
            s.user_id === userId &&
            s.product_id === productId &&
            s.view_date === viewDate &&
            s.is_rewarded,
        ).length;
        return Promise.resolve([
          {
            rewarded_today_count: rewardedTodayCount,
            product_rewarded_today_count: productRewardedTodayCount,
          },
        ]);
      }

      if (normalized.startsWith('UPDATE product_view_session')) {
        if (
          normalized.includes('SET completed_at = $2') &&
          normalized.includes('is_rewarded = TRUE')
        ) {
          const sessionId = String(params[0]);
          const completedAt =
            params[1] instanceof Date
              ? params[1]
              : new Date(String(params[1] ?? Date.now()));
          const target = state.productViewSessions.find(
            (s) => s.id === sessionId && !s.is_rewarded,
          );
          if (!target) {
            return Promise.resolve([]);
          }
          // Mô phỏng partial unique index uq_product_view_session_rewarded_once_per_day
          if (
            state.productViewSessions.some(
              (s) =>
                s.id !== target.id &&
                s.user_id === target.user_id &&
                s.product_id === target.product_id &&
                s.view_date === target.view_date &&
                s.is_rewarded,
            )
          ) {
            const dupErr = new Error(
              'duplicate key value violates unique constraint "uq_product_view_session_rewarded_once_per_day"',
            ) as Error & { code?: string };
            dupErr.code = '23505';
            return Promise.reject(dupErr);
          }
          target.completed_at = completedAt;
          target.is_rewarded = true;
          return Promise.resolve([{ id: target.id }]);
        }

        if (normalized.includes('SET started_at = $1')) {
          const startedAt =
            params[0] instanceof Date ? params[0] : new Date(String(params[0]));
          if (normalized.includes('view_date = $2')) {
            const viewDate = String(params[1]);
            const sessionId = String(params[2]);
            const target = state.productViewSessions.find(
              (s) => s.id === sessionId,
            );
            if (target) {
              target.started_at = startedAt;
              target.view_date = viewDate;
            }
          } else {
            const sessionId = String(params[1]);
            const target = state.productViewSessions.find(
              (s) => s.id === sessionId,
            );
            if (target) {
              target.started_at = startedAt;
            }
          }
          return Promise.resolve([]);
        }
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM coin_ledger WHERE idempotency_key = $1')
      ) {
        const key = String(params[0]);
        const found = state.ledgers.find((l) => l.idempotency_key === key);
        return Promise.resolve(found ? [{ ...found }] : []);
      }

      if (normalized.startsWith('INSERT INTO coin_ledger')) {
        const key = String(params[6]);
        if (state.ledgers.some((l) => l.idempotency_key === key)) {
          return Promise.resolve([]);
        }
        const row: SimLedgerRow = {
          id: String(state.nextLedgerId),
          user_id: Number(params[0]),
          amount: Number(params[1]),
          balance_after: Number(params[2]),
          reason_code: String(params[3]),
          ref_type: (params[4] as string | null) ?? null,
          ref_id: (params[5] as string | null) ?? null,
          idempotency_key: key,
          description: (params[7] as string | null) ?? null,
          created_at: new Date(),
        };
        state.nextLedgerId += 1;
        state.ledgers.push(row);
        return Promise.resolve([{ ...row }]);
      }

      if (normalized.startsWith('UPDATE user_wallet SET coin_balance = $2')) {
        const userId = Number(params[0]);
        const balanceAfter = Number(params[1]);
        const row = state.wallets.get(userId);
        if (row) {
          row.coin_balance = balanceAfter;
          row.available_coin = balanceAfter - (row.locked_coin ?? 0);
        }
        return Promise.resolve([]);
      }

      if (
        normalized.startsWith(
          'UPDATE user_wallet SET current_streak = $2, last_checkin_date = $3',
        )
      ) {
        const userId = Number(params[0]);
        const row = state.wallets.get(userId);
        if (row) {
          row.current_streak = Number(params[1]);
          row.last_checkin_date = String(params[2]);
        }
        return Promise.resolve([]);
      }

      if (
        normalized.startsWith(
          'SELECT 1 AS found FROM daily_checkin WHERE user_id = $1 AND checkin_date = $2',
        )
      ) {
        const userId = Number(params[0]);
        const date = String(params[1]);
        const exists = state.checkins.some(
          (c) => c.user_id === userId && c.checkin_date === date,
        );
        return Promise.resolve(exists ? [{ found: 1 }] : []);
      }

      if (
        normalized.includes(
          "SELECT to_char(checkin_date, 'YYYY-MM-DD') AS checkin_date, streak_day, coins_earned FROM daily_checkin",
        )
      ) {
        const userId = Number(params[0]);
        const startDate = String(params[1]);
        const endDate = String(params[2]);
        const rows = state.checkins
          .filter(
            (c) =>
              c.user_id === userId &&
              c.checkin_date >= startDate &&
              c.checkin_date <= endDate,
          )
          .slice()
          .sort((a, b) => a.checkin_date.localeCompare(b.checkin_date));
        return Promise.resolve(rows);
      }

      if (normalized.startsWith('INSERT INTO daily_checkin')) {
        const userId = Number(params[0]);
        const date = String(params[1]);
        if (
          state.checkins.some(
            (c) => c.user_id === userId && c.checkin_date === date,
          )
        ) {
          return Promise.resolve([]);
        }
        const row: SimCheckinRow = {
          id: state.nextCheckinId,
          user_id: userId,
          checkin_date: date,
          streak_day: Number(params[2]),
          coins_earned: Number(params[3]),
        };
        state.nextCheckinId += 1;
        state.checkins.push(row);
        return Promise.resolve([{ id: row.id }]);
      }

      if (
        normalized.includes(
          'FROM coin_ledger WHERE user_id = $1 ORDER BY id DESC LIMIT $2',
        )
      ) {
        const userId = Number(params[0]);
        const limit = Number(params[1]);
        const rows = state.ledgers
          .filter((l) => l.user_id === userId)
          .slice()
          .sort((a, b) => Number(BigInt(b.id) - BigInt(a.id)))
          .slice(0, limit)
          .sort((a, b) => Number(BigInt(a.id) - BigInt(b.id)));
        return Promise.resolve(rows);
      }

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS total FROM coin_ledger WHERE',
        )
      ) {
        const filtered = filterLedgerRows(state.ledgers, normalized, params);
        return Promise.resolve([{ total: filtered.length }]);
      }

      if (
        normalized.startsWith(
          'SELECT id, user_id, amount, balance_after, reason_code, ref_type, ref_id, description, created_at FROM coin_ledger WHERE',
        )
      ) {
        const filtered = filterLedgerRows(state.ledgers, normalized, params);
        const sorted = sortLedgerRows(filtered, normalized);
        const limit = Number(params[params.length - 2]);
        const offset = Number(params[params.length - 1]);
        return Promise.resolve(sorted.slice(offset, offset + limit));
      }

      if (
        normalized.startsWith(
          'SELECT id, balance_after FROM coin_ledger WHERE user_id = $1 AND reason_code = $2 AND ref_id = $3 ORDER BY id ASC LIMIT 1',
        )
      ) {
        const userId = Number(params[0]);
        const reasonCode = String(params[1]);
        const refId = String(params[2]);
        const found = state.ledgers
          .filter(
            (l) =>
              l.user_id === userId &&
              l.reason_code === reasonCode &&
              l.ref_id === refId,
          )
          .slice()
          .sort((a, b) => Number(BigInt(a.id) - BigInt(b.id)))[0];
        return Promise.resolve(
          found ? [{ id: found.id, balance_after: found.balance_after }] : [],
        );
      }

      if (
        normalized.includes('COALESCE(-SUM(amount) FILTER') &&
        normalized.includes('FROM coin_ledger')
      ) {
        const userId = Number(params[0]);
        const refId = String(params[1]);
        const refundReason = String(params[2]);
        const matching = state.ledgers.filter(
          (l) => l.user_id === userId && l.ref_id === refId,
        );
        const debited = matching
          .filter((l) => l.amount < 0)
          .reduce((sum, l) => sum + -l.amount, 0);
        const refunded = matching
          .filter((l) => l.amount > 0 && l.reason_code === refundReason)
          .reduce((sum, l) => sum + l.amount, 0);
        return Promise.resolve([
          { debited: String(debited), refunded: String(refunded) },
        ]);
      }

      // --- subscription_plan ---
      if (
        normalized.startsWith(
          'SELECT id, code, tier, name, description, price, billing_cycle_days',
        ) &&
        normalized.includes('FROM subscription_plan')
      ) {
        const formatAdminPlanRow = (p: SimPlanRow) => ({
          ...p,
          tier: p.tier ?? null,
          trial_days: p.trial_days ?? 0,
          effective_at:
            p.effective_at ??
            p.created_at ??
            new Date('2026-11-01T00:00:00.000Z'),
          created_by_admin_id: p.created_by_admin_id ?? null,
          updated_by_admin_id: p.updated_by_admin_id ?? null,
          audit_trail: Array.isArray(p.audit_trail) ? [...p.audit_trail] : [],
          version: p.version ?? 1,
          deleted_at: p.deleted_at ?? null,
          created_at: p.created_at ?? new Date('2026-11-01T00:00:00.000Z'),
          updated_at:
            p.updated_at ??
            p.created_at ??
            new Date('2026-11-01T00:00:00.000Z'),
          features: { ...p.features },
        });

        if (normalized.includes('WHERE id = $1')) {
          const planId = Number(params[0]);
          const found = state.plans.find(
            (p) =>
              p.id === planId &&
              (p.deleted_at === null || p.deleted_at === undefined),
          );
          return Promise.resolve(found ? [formatAdminPlanRow(found)] : []);
        }
        if (normalized.includes('WHERE UPPER(btrim(code)) = $1')) {
          const code = String(params[0]).trim().toUpperCase();
          const found = state.plans.find(
            (p) =>
              p.code.trim().toUpperCase() === code &&
              (p.deleted_at === null || p.deleted_at === undefined),
          );
          return Promise.resolve(found ? [formatAdminPlanRow(found)] : []);
        }
        const allRows = state.plans
          .filter((p) => p.deleted_at === null || p.deleted_at === undefined)
          .slice()
          .sort((a, b) => a.price - b.price || a.id - b.id)
          .map(formatAdminPlanRow);
        return Promise.resolve(allRows);
      }

      if (
        normalized.startsWith(
          'SELECT id, code, name, description, price, billing_cycle_days, features, is_active',
        ) &&
        normalized.includes('FROM subscription_plan')
      ) {
        if (normalized.includes('WHERE code = $1')) {
          const code = String(params[0]).trim().toUpperCase();
          const found = state.plans.find(
            (p) =>
              p.code.toUpperCase() === code &&
              p.is_active &&
              (p.deleted_at === null || p.deleted_at === undefined),
          );
          return Promise.resolve(
            found
              ? [
                  {
                    ...found,
                    version: found.version ?? 1,
                    features: { ...found.features },
                  },
                ]
              : [],
          );
        }
        const activeRows = state.plans
          .filter(
            (p) =>
              p.is_active &&
              (p.deleted_at === null || p.deleted_at === undefined),
          )
          .slice()
          .sort((a, b) => a.price - b.price || a.id - b.id)
          .map((p) => ({
            ...p,
            version: p.version ?? 1,
            features: { ...p.features },
          }));
        return Promise.resolve(activeRows);
      }

      if (normalized.startsWith('INSERT INTO subscription_plan')) {
        const nextId =
          state.plans.reduce((max, p) => Math.max(max, p.id), 0) + 1;
        const code = String(params[0]).trim().toUpperCase();
        if (
          state.plans.some(
            (p) =>
              p.code.trim().toUpperCase() === code &&
              (p.deleted_at === null || p.deleted_at === undefined),
          )
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "subscription_plan_code_key"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }
        const now =
          params[12] instanceof Date
            ? params[12]
            : new Date(String(params[12] ?? Date.now()));
        const effectiveAt =
          params[9] instanceof Date
            ? params[9]
            : new Date(String(params[9] ?? now.toISOString()));
        const rawFeatures = params[7];
        const parsedFeatures =
          typeof rawFeatures === 'string'
            ? (JSON.parse(rawFeatures) as Record<string, unknown>)
            : { ...((rawFeatures as Record<string, unknown>) ?? {}) };
        const rawAudit = params[11];
        const parsedAudit =
          typeof rawAudit === 'string'
            ? (JSON.parse(rawAudit) as unknown[])
            : Array.isArray(rawAudit)
              ? [...rawAudit]
              : [];

        const newPlan: SimPlanRow = {
          id: nextId,
          code,
          tier: params[1] ? String(params[1]) : null,
          name: String(params[2]),
          description:
            params[3] !== null && params[3] !== undefined
              ? String(params[3])
              : null,
          price: Number(params[4]),
          billing_cycle_days: Number(params[5]),
          trial_days: Number(params[6] ?? 0),
          features: parsedFeatures,
          is_active: Boolean(params[8]),
          effective_at: effectiveAt,
          created_by_admin_id:
            params[10] !== null && params[10] !== undefined
              ? Number(params[10])
              : null,
          updated_by_admin_id:
            params[10] !== null && params[10] !== undefined
              ? Number(params[10])
              : null,
          audit_trail: parsedAudit,
          version: 1,
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        state.plans.push(newPlan);
        return Promise.resolve([
          {
            ...newPlan,
            features: { ...newPlan.features },
            audit_trail: [...(newPlan.audit_trail ?? [])],
          },
        ]);
      }

      if (normalized.startsWith('UPDATE subscription_plan')) {
        if (
          normalized.includes('WHERE id = $1 AND version = $2') &&
          normalized.includes('SET tier = $3')
        ) {
          const planId = Number(params[0]);
          const expectedVersion = Number(params[1]);
          const found = state.plans.find(
            (p) =>
              p.id === planId &&
              (p.deleted_at === null || p.deleted_at === undefined) &&
              (p.version ?? 1) === expectedVersion,
          );
          if (!found) {
            return Promise.resolve([]);
          }
          const rawFeatures = params[8];
          const parsedFeatures =
            typeof rawFeatures === 'string'
              ? (JSON.parse(rawFeatures) as Record<string, unknown>)
              : { ...((rawFeatures as Record<string, unknown>) ?? {}) };
          const rawAudit = params[12];
          const parsedAudit =
            typeof rawAudit === 'string'
              ? (JSON.parse(rawAudit) as unknown[])
              : Array.isArray(rawAudit)
                ? [...rawAudit]
                : [];
          const effectiveAt =
            params[10] instanceof Date
              ? params[10]
              : new Date(String(params[10] ?? Date.now()));
          const now =
            params[13] instanceof Date
              ? params[13]
              : new Date(String(params[13] ?? Date.now()));

          found.tier = params[2] ? String(params[2]) : found.tier;
          found.name = String(params[3]);
          found.description =
            params[4] !== null && params[4] !== undefined
              ? String(params[4])
              : null;
          found.price = Number(params[5]);
          found.billing_cycle_days = Number(params[6]);
          found.trial_days = Number(params[7] ?? 0);
          found.features = parsedFeatures;
          found.is_active = Boolean(params[9]);
          found.effective_at = effectiveAt;
          found.updated_by_admin_id =
            params[11] !== null && params[11] !== undefined
              ? Number(params[11])
              : null;
          found.audit_trail = parsedAudit;
          found.version = (found.version ?? 1) + 1;
          found.updated_at = now;

          return Promise.resolve([
            {
              ...found,
              created_at:
                found.created_at ?? new Date('2026-11-01T00:00:00.000Z'),
              features: { ...found.features },
              audit_trail: [...(found.audit_trail ?? [])],
            },
          ]);
        }

        const codeOrId = params[0];
        const found = state.plans.find(
          (p) =>
            p.code.toUpperCase() === String(codeOrId).trim().toUpperCase() ||
            p.id === Number(codeOrId),
        );
        if (found) {
          if (params[1] !== undefined && params[1] !== null) {
            found.price = Number(params[1]);
          }
          if (params[2] !== undefined && params[2] !== null) {
            found.features =
              typeof params[2] === 'string'
                ? (JSON.parse(params[2]) as Record<string, unknown>)
                : { ...(params[2] as Record<string, unknown>) };
          }
          if (params[3] !== undefined && params[3] !== null) {
            found.name = String(params[3]);
          }
          found.version = (found.version ?? 1) + 1;
        }
        return Promise.resolve([]);
      }

      if (normalized.startsWith('INSERT INTO billing_audit_log')) {
        return Promise.resolve([]);
      }

      // --- user_subscription JOIN subscription_plan ---
      if (
        normalized.includes('FROM user_subscription us') &&
        normalized.includes('JOIN subscription_plan sp ON sp.id = us.plan_id')
      ) {
        if (normalized.includes('WHERE us.id = $1')) {
          const subId = Number(params[0]);
          const found = state.subscriptions.find((s) => s.id === subId);
          if (!found) {
            return Promise.resolve([]);
          }
          const plan = state.plans.find((p) => p.id === found.plan_id);
          if (!plan) {
            return Promise.resolve([]);
          }
          return Promise.resolve([
            {
              ...found,
              plan_code: plan.code,
              plan_name: plan.name,
              plan_description: plan.description,
              plan_price: plan.price,
              plan_billing_cycle_days: plan.billing_cycle_days,
              plan_features: { ...plan.features },
            },
          ]);
        }
        const hasUserFilter = normalized.includes('WHERE us.user_id = $1');
        const userId = hasUserFilter ? Number(params[0]) : null;
        const filtered = state.subscriptions
          .filter((s) => (userId === null ? true : s.user_id === userId))
          .slice()
          .sort((a, b) =>
            userId === null
              ? a.user_id - b.user_id || b.id - a.id
              : b.id - a.id,
          )
          .flatMap((s) => {
            const plan = state.plans.find((p) => p.id === s.plan_id);
            if (!plan) {
              return [];
            }
            return [
              {
                ...s,
                plan_code: plan.code,
                plan_name: plan.name,
                plan_description: plan.description,
                plan_price: plan.price,
                plan_billing_cycle_days: plan.billing_cycle_days,
                plan_features: { ...plan.features },
              },
            ];
          });
        return Promise.resolve(filtered);
      }

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS count FROM user_subscription WHERE user_id = $1',
        )
      ) {
        const userId = Number(params[0]);
        const count = state.subscriptions.filter(
          (s) => s.user_id === userId,
        ).length;
        return Promise.resolve([{ count }]);
      }

      if (normalized.startsWith('INSERT INTO user_subscription')) {
        const id = state.nextSubscriptionId;
        state.nextSubscriptionId += 1;
        const rawMeta = params[5];
        const parsedMeta =
          typeof rawMeta === 'string'
            ? (JSON.parse(rawMeta) as Record<string, unknown>)
            : ((rawMeta as Record<string, unknown> | null) ?? null);
        const startedAt =
          params[2] instanceof Date
            ? params[2]
            : params[2]
              ? new Date(String(params[2]))
              : new Date();
        const expiresAt =
          params[3] instanceof Date
            ? params[3]
            : params[3]
              ? new Date(String(params[3]))
              : null;
        const autoRenew =
          params.length >= 7 && typeof params[6] === 'boolean'
            ? params[6]
            : true;
        const nextBillingAt =
          params.length >= 8
            ? params[7] instanceof Date
              ? params[7]
              : params[7]
                ? new Date(String(params[7]))
                : null
            : autoRenew
              ? expiresAt
              : null;
        const row: SimUserSubscriptionRow = {
          id,
          user_id: Number(params[0]),
          plan_id: Number(params[1]),
          status:
            params.length >= 9 && typeof params[8] === 'string'
              ? String(params[8])
              : 'ACTIVE',
          started_at: startedAt,
          expires_at: expiresAt,
          auto_renew: autoRenew,
          next_billing_at: nextBillingAt,
          preferred_provider: params[4] ? String(params[4]) : 'SEPAY',
          renewal_metadata: parsedMeta,
          cancelled_at: null,
          created_at: startedAt,
          updated_at: startedAt,
        };
        state.subscriptions.push(row);
        return Promise.resolve([{ id }]);
      }

      if (
        normalized.startsWith(
          'UPDATE user_subscription SET status = $2, auto_renew = $3, next_billing_at = $4, preferred_provider = $5, cancelled_at = $6, renewal_metadata = $7::jsonb, updated_at = $8 WHERE id = $1 AND user_id = $9',
        )
      ) {
        const subId = Number(params[0]);
        const userId = Number(params[8]);
        const target = state.subscriptions.find(
          (s) => s.id === subId && s.user_id === userId,
        );
        if (target) {
          target.status = String(params[1]);
          target.auto_renew = Boolean(params[2]);
          target.next_billing_at =
            params[3] instanceof Date
              ? params[3]
              : params[3]
                ? new Date(String(params[3]))
                : null;
          target.preferred_provider =
            params[4] !== null && params[4] !== undefined
              ? String(params[4])
              : null;
          target.cancelled_at =
            params[5] instanceof Date
              ? params[5]
              : params[5]
                ? new Date(String(params[5]))
                : null;
          const rawMeta = params[6];
          target.renewal_metadata =
            typeof rawMeta === 'string'
              ? (JSON.parse(rawMeta) as Record<string, unknown>)
              : ((rawMeta as Record<string, unknown> | null) ?? null);
          target.updated_at =
            params[7] instanceof Date
              ? params[7]
              : new Date(String(params[7] ?? Date.now()));
        }
        return Promise.resolve([]);
      }

      if (
        normalized.startsWith('UPDATE user_subscription SET auto_renew = false')
      ) {
        const subId = Number(params[0]);
        const rawMeta = params[1];
        const parsedMeta =
          typeof rawMeta === 'string'
            ? (JSON.parse(rawMeta) as Record<string, unknown>)
            : ((rawMeta as Record<string, unknown> | null) ?? null);
        const updatedAt =
          params[2] instanceof Date
            ? params[2]
            : new Date(String(params[2] ?? Date.now()));
        const userId = Number(params[3]);
        const target = state.subscriptions.find(
          (s) => s.id === subId && s.user_id === userId,
        );
        if (target) {
          target.auto_renew = false;
          target.next_billing_at = null;
          target.renewal_metadata = parsedMeta;
          target.updated_at = updatedAt;
        }
        return Promise.resolve([]);
      }

      if (
        normalized.startsWith(
          'UPDATE user_subscription SET status = $2, expires_at = $3, next_billing_at = $4',
        )
      ) {
        const subId = Number(params[0]);
        const target = state.subscriptions.find((s) => s.id === subId);
        if (target) {
          target.status = String(params[1]);
          target.expires_at =
            params[2] instanceof Date
              ? params[2]
              : params[2]
                ? new Date(String(params[2]))
                : null;
          target.next_billing_at =
            params[3] instanceof Date
              ? params[3]
              : params[3]
                ? new Date(String(params[3]))
                : null;
          const rawMeta = params[4];
          target.renewal_metadata =
            typeof rawMeta === 'string'
              ? (JSON.parse(rawMeta) as Record<string, unknown>)
              : ((rawMeta as Record<string, unknown> | null) ?? null);
          target.updated_at =
            params[5] instanceof Date
              ? params[5]
              : new Date(String(params[5] ?? Date.now()));
        }
        return Promise.resolve([]);
      }

      // --- payment_transaction JOIN subscription_plan ---
      if (
        normalized.includes('FROM payment_transaction pt') &&
        normalized.includes('JOIN subscription_plan sp ON sp.id = pt.plan_id')
      ) {
        let rows = state.payments.filter(
          (pt) => pt.deleted_at === null || pt.deleted_at === undefined,
        );
        if (
          normalized.includes(
            'WHERE pt.user_id = $1 AND pt.idempotency_key = $2',
          )
        ) {
          const userId = Number(params[0]);
          const idemKey = String(params[1]);
          rows = rows.filter(
            (pt) => pt.user_id === userId && pt.idempotency_key === idemKey,
          );
        } else if (normalized.includes('WHERE pt.user_id = $1')) {
          const userId = Number(params[0]);
          rows = rows.filter((pt) => pt.user_id === userId);
        } else if (normalized.includes('WHERE pt.provider_tx_id = $1')) {
          const providerTxId = String(params[0]);
          rows = rows.filter((pt) => pt.provider_tx_id === providerTxId);
        } else if (
          normalized.includes('WHERE (pt.order_code = $1 OR pt.id::text = $1)')
        ) {
          const idOrCode = String(params[0]);
          rows = rows.filter(
            (pt) => pt.order_code === idOrCode || pt.id === idOrCode,
          );
        } else if (normalized.includes('WHERE pt.order_code = $1')) {
          const orderCode = String(params[0]);
          rows = rows.filter((pt) => pt.order_code === orderCode);
        }
        const joined = rows
          .slice()
          .sort(
            (a, b) =>
              b.created_at.getTime() - a.created_at.getTime() ||
              b.id.localeCompare(a.id),
          )
          .flatMap((pt) => {
            const plan = state.plans.find((p) => p.id === pt.plan_id);
            if (!plan) {
              return [];
            }
            return [
              {
                ...pt,
                plan_code: plan.code,
                plan_name: plan.name,
                plan_price: plan.price,
                plan_billing_cycle_days: plan.billing_cycle_days,
                plan_features: { ...plan.features },
              },
            ];
          });
        return Promise.resolve(joined);
      }

      if (normalized.startsWith('INSERT INTO payment_transaction')) {
        const id = `00000000-0000-4000-8000-${String(state.nextPaymentSeq).padStart(12, '0')}`;
        state.nextPaymentSeq += 1;
        const parseJsonParam = (
          val: unknown,
        ): Record<string, unknown> | null => {
          if (typeof val === 'string') {
            return JSON.parse(val) as Record<string, unknown>;
          }
          if (typeof val === 'object' && val !== null) {
            return val as Record<string, unknown>;
          }
          return null;
        };

        if (normalized.includes("'RENEWAL'")) {
          const paidAt =
            params[10] instanceof Date
              ? params[10]
              : params[9] instanceof Date
                ? params[9]
                : new Date();
          const row: SimPaymentTransactionRow = {
            id,
            user_id: Number(params[0]),
            subscription_id:
              params[1] !== null && params[1] !== undefined
                ? Number(params[1])
                : null,
            plan_id: Number(params[2]),
            order_code: String(params[3]),
            transaction_type: 'RENEWAL',
            amount: Number(params[4]),
            amount_paid: Number(params[4]),
            provider: String(params[5]),
            provider_tx_id:
              params[6] !== null && params[6] !== undefined
                ? String(params[6])
                : null,
            payment_data: parseJsonParam(params[7]),
            plan_snapshot: normalized.includes('plan_snapshot')
              ? parseJsonParam(params[8])
              : null,
            idempotency_key: null,
            request_fingerprint: null,
            version: 1,
            expires_at: null,
            status: String(
              normalized.includes('plan_snapshot') ? params[9] : params[8],
            ),
            paid_at: paidAt,
            raw_webhook_payload: null,
            deleted_at: null,
            created_at: paidAt,
            updated_at: paidAt,
          };
          state.payments.push(row);
          return Promise.resolve([{ id }]);
        }

        const hasExtendedCols = normalized.includes('idempotency_key');
        const hasPlanSnapshot = normalized.includes('plan_snapshot');

        const userId = Number(params[0]);
        const idempotencyKey = hasExtendedCols
          ? params[7] !== null && params[7] !== undefined
            ? String(params[7])
            : null
          : null;
        if (
          idempotencyKey !== null &&
          state.payments.some(
            (pt) =>
              pt.user_id === userId && pt.idempotency_key === idempotencyKey,
          )
        ) {
          const err = new Error(
            'duplicate key value violates unique constraint "uq_payment_transaction_user_idempotency"',
          ) as Error & { code: string };
          err.code = '23505';
          return Promise.reject(err);
        }

        const requestFingerprint = hasExtendedCols
          ? params[8] !== null && params[8] !== undefined
            ? String(params[8])
            : null
          : null;
        const expiresAt = hasExtendedCols
          ? params[9] instanceof Date
            ? params[9]
            : params[9]
              ? new Date(String(params[9]))
              : null
          : null;
        const version = hasExtendedCols ? Number(params[10] ?? 1) : 1;
        const createdAtParam = hasExtendedCols
          ? params[11]
          : hasPlanSnapshot
            ? params[7]
            : params[6];
        const createdAt =
          createdAtParam instanceof Date ? createdAtParam : new Date();

        const row: SimPaymentTransactionRow = {
          id,
          user_id: userId,
          subscription_id: null,
          plan_id: Number(params[1]),
          order_code: String(params[2]),
          transaction_type: 'INITIAL',
          amount: Number(params[3]),
          amount_paid: 0,
          provider: String(params[4]),
          provider_tx_id: null,
          payment_data: parseJsonParam(params[5]),
          plan_snapshot: hasPlanSnapshot ? parseJsonParam(params[6]) : null,
          idempotency_key: idempotencyKey,
          request_fingerprint: requestFingerprint,
          version,
          expires_at: expiresAt,
          status: 'PENDING',
          paid_at: null,
          raw_webhook_payload: null,
          deleted_at: null,
          created_at: createdAt,
          updated_at: createdAt,
        };
        state.payments.push(row);
        return Promise.resolve([{ id }]);
      }

      if (normalized.startsWith('UPDATE payment_transaction')) {
        const id = String(params[0]);
        const found = state.payments.find((pt) => pt.id === id);
        if (found) {
          if (normalized.includes("WHERE id = $1 AND status = 'PENDING'")) {
            if (found.status === 'PENDING') {
              found.status = String(params[1]);
              found.updated_at =
                params[2] instanceof Date
                  ? params[2]
                  : new Date(String(params[2]));
            }
          } else if (
            normalized.includes(
              "WHERE id = $1 AND status = 'PAID_PENDING_SYNC'",
            )
          ) {
            if (found.status === 'PAID_PENDING_SYNC') {
              found.status = 'PAID';
              found.updated_at =
                params[1] instanceof Date
                  ? params[1]
                  : new Date(String(params[1]));
            }
          } else if (normalized.includes('reconciliationConflicts')) {
            const rawAppend = params[1];
            const parsedAppend =
              typeof rawAppend === 'string'
                ? (JSON.parse(rawAppend) as unknown[])
                : Array.isArray(rawAppend)
                  ? rawAppend
                  : [];
            const currentData =
              found.payment_data && typeof found.payment_data === 'object'
                ? { ...found.payment_data }
                : {};
            const existingConflicts = Array.isArray(
              currentData.reconciliationConflicts,
            )
              ? [...(currentData.reconciliationConflicts as unknown[])]
              : [];
            currentData.reconciliationConflicts = [
              ...existingConflicts,
              ...parsedAppend,
            ];
            found.payment_data = currentData;
            found.updated_at =
              params[2] instanceof Date
                ? params[2]
                : new Date(String(params[2]));
          } else {
            const incomingProviderTxId =
              params[3] !== null && params[3] !== undefined
                ? String(params[3])
                : null;
            if (
              incomingProviderTxId !== null &&
              state.payments.some(
                (other) =>
                  other.id !== id &&
                  other.provider_tx_id === incomingProviderTxId,
              )
            ) {
              const err = new Error(
                'duplicate key value violates unique constraint "uq_payment_transaction_provider_tx_id"',
              ) as Error & { code: string };
              err.code = '23505';
              return Promise.reject(err);
            }
            found.subscription_id = Number(params[1]);
            found.amount_paid = Number(params[2]);
            found.provider_tx_id = incomingProviderTxId;
            found.status = String(params[4]);
            found.paid_at =
              params[5] instanceof Date
                ? params[5]
                : new Date(String(params[5]));
            found.raw_webhook_payload =
              typeof params[6] === 'string'
                ? (JSON.parse(params[6]) as Record<string, unknown>)
                : ((params[6] as Record<string, unknown> | null) ?? null);
            found.updated_at = found.paid_at;
          }
        }
        return Promise.resolve([]);
      }

      if (normalized.startsWith('UPDATE user_subscription')) {
        const id = Number(params[0]);
        const foundSub = state.subscriptions.find((s) => s.id === id);
        if (foundSub && normalized.includes('{syncStatus}')) {
          const meta =
            foundSub.renewal_metadata &&
            typeof foundSub.renewal_metadata === 'object'
              ? { ...foundSub.renewal_metadata }
              : {};
          meta.syncStatus = 'SYNCED';
          foundSub.renewal_metadata = meta;
          foundSub.updated_at =
            params[1] instanceof Date ? params[1] : new Date(String(params[1]));
        }
        return Promise.resolve([]);
      }

      // --- inbox_message ---
      if (normalized.includes('FROM inbox_message')) {
        if (normalized.includes('WHERE source = $1 AND message_id = $2')) {
          const source = String(params[0]);
          const messageId = String(params[1]);
          const found = state.inboxMessages.find(
            (m) => m.source === source && m.message_id === messageId,
          );
          return Promise.resolve(found ? [{ ...found }] : []);
        }
        const sorted = state.inboxMessages.slice().sort((a, b) => a.id - b.id);
        return Promise.resolve(sorted);
      }

      if (normalized.startsWith('INSERT INTO inbox_message')) {
        const source = String(params[0]);
        const messageId = String(params[1]);
        const messageType =
          params[2] !== null && params[2] !== undefined
            ? String(params[2])
            : null;
        const payloadHash = String(params[3]);
        const payload =
          typeof params[4] === 'string'
            ? (JSON.parse(params[4]) as Record<string, unknown>)
            : ((params[4] as Record<string, unknown> | null) ?? null);
        const signatureVerified = Boolean(params[5]);
        const status = String(params[6]);
        const attempts = Number(params[7] ?? 1);
        const lastError =
          params[8] !== null && params[8] !== undefined
            ? String(params[8])
            : null;
        const receivedAt =
          params[9] instanceof Date ? params[9] : new Date(String(params[9]));
        const processedAt =
          params[10] instanceof Date
            ? params[10]
            : params[10]
              ? new Date(String(params[10]))
              : null;

        const existing = state.inboxMessages.find(
          (m) => m.source === source && m.message_id === messageId,
        );
        if (existing) {
          existing.status = status;
          existing.attempts += 1;
          existing.last_error = lastError ?? existing.last_error;
          existing.processed_at = processedAt ?? existing.processed_at;
          return Promise.resolve([{ ...existing }]);
        }
        const row: SimInboxMessageRow = {
          id: state.nextInboxId++,
          source,
          message_id: messageId,
          message_type: messageType,
          payload_hash: payloadHash,
          payload,
          signature_verified: signatureVerified,
          status,
          attempts,
          last_error: lastError,
          received_at: receivedAt,
          processed_at: processedAt,
        };
        state.inboxMessages.push(row);
        return Promise.resolve([{ ...row }]);
      }

      // --- outbox_event ---
      if (normalized.includes('FROM outbox_event')) {
        const sorted = state.outboxEvents
          .slice()
          .sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
        return Promise.resolve(sorted);
      }

      if (normalized.startsWith('INSERT INTO outbox_event')) {
        const aggregateType = String(params[0]);
        const aggregateId = String(params[1]);
        const eventType = String(params[2]);
        const destination = String(params[3]);
        const payload =
          typeof params[4] === 'string'
            ? (JSON.parse(params[4]) as Record<string, unknown>)
            : ((params[4] as Record<string, unknown>) ?? {});
        const headers =
          typeof params[5] === 'string'
            ? (JSON.parse(params[5]) as Record<string, unknown>)
            : ((params[5] as Record<string, unknown>) ?? {});
        const dedupeKey =
          params[6] !== null && params[6] !== undefined
            ? String(params[6])
            : null;
        const status = String(params[7]);
        const attempts = Number(params[8] ?? 0);
        const now =
          params[9] instanceof Date ? params[9] : new Date(String(params[9]));
        const lastError =
          params[10] !== null && params[10] !== undefined
            ? String(params[10])
            : null;
        const publishedAt =
          params[11] instanceof Date
            ? params[11]
            : params[11]
              ? new Date(String(params[11]))
              : null;

        if (dedupeKey) {
          const existing = state.outboxEvents.find(
            (e) => e.dedupe_key === dedupeKey,
          );
          if (existing) {
            existing.updated_at = now;
            return Promise.resolve([{ ...existing }]);
          }
        }

        const row: SimOutboxEventRow = {
          id: `00000000-0000-4000-9000-${String(state.nextOutboxSeq++).padStart(12, '0')}`,
          aggregate_type: aggregateType,
          aggregate_id: aggregateId,
          event_type: eventType,
          destination,
          payload,
          headers,
          dedupe_key: dedupeKey,
          status,
          attempts,
          available_at: now,
          locked_until: null,
          last_error: lastError,
          published_at: publishedAt,
          created_at: now,
          updated_at: now,
        };
        state.outboxEvents.push(row);
        return Promise.resolve([{ ...row }]);
      }

      if (normalized.startsWith('UPDATE outbox_event')) {
        const dedupeKey = String(params[0]);
        const found = state.outboxEvents.find(
          (e) => e.dedupe_key === dedupeKey,
        );
        if (found) {
          found.status = String(params[1]);
          found.attempts += 1;
          found.last_error =
            params[2] !== null && params[2] !== undefined
              ? String(params[2])
              : null;
          if (params[3] instanceof Date) {
            found.published_at = params[3];
          } else if (typeof params[3] === 'string' && params[3]) {
            found.published_at = new Date(params[3]);
          }
          found.updated_at =
            params[4] instanceof Date ? params[4] : new Date(String(params[4]));
        }
        return Promise.resolve([]);
      }

      // --- supported_bank ---
      if (normalized.includes('FROM supported_bank')) {
        if (normalized.includes('WHERE bank_bin = $1')) {
          const bankBin = String(params[0]);
          const found = state.supportedBanks.find(
            (b) => b.bank_bin === bankBin,
          );
          return Promise.resolve(
            found ? [{ ...found, bank_bin: String(found.bank_bin) }] : [],
          );
        }
        const sorted = state.supportedBanks
          .slice()
          .sort(
            (a, b) =>
              a.display_order - b.display_order ||
              a.bank_bin.localeCompare(b.bank_bin),
          )
          .map((b) => ({ ...b, bank_bin: String(b.bank_bin) }));
        return Promise.resolve(sorted);
      }

      if (normalized.startsWith('INSERT INTO supported_bank')) {
        const bankBin = String(params[0]);
        const bankCode = String(params[1]);
        const bankName = String(params[2]);
        const shortName =
          params[3] !== null && params[3] !== undefined
            ? String(params[3])
            : null;
        const logoUrl =
          params[4] !== null && params[4] !== undefined
            ? String(params[4])
            : null;
        const provider = String(params[5] ?? 'TINGEE');
        const providerSupported = Boolean(params[6]);
        const verifiedAt =
          params[7] instanceof Date
            ? params[7]
            : params[7] !== null && params[7] !== undefined
              ? String(params[7])
              : null;
        const source = String(params[8]);
        const enabled = Boolean(params[9]);
        const displayOrder = Number(params[10] ?? 100);
        const version = Number(params[11] ?? 1);
        const auditMetadata =
          typeof params[12] === 'string'
            ? (JSON.parse(params[12]) as Record<string, unknown>)
            : ((params[12] as Record<string, unknown> | null) ?? {});
        const verifiedBy =
          params[13] !== null && params[13] !== undefined
            ? String(params[13])
            : null;
        const createdBy =
          params[14] !== null && params[14] !== undefined
            ? String(params[14])
            : null;
        const updatedBy =
          params[15] !== null && params[15] !== undefined
            ? String(params[15])
            : null;
        const now =
          params[16] instanceof Date
            ? params[16]
            : new Date(String(params[16] ?? Date.now()));

        const existing = state.supportedBanks.find(
          (b) => b.bank_bin === bankBin,
        );
        if (existing) {
          existing.bank_code = bankCode;
          existing.bank_name = bankName;
          existing.short_name = shortName;
          existing.logo_url = logoUrl;
          existing.provider = provider;
          existing.provider_supported = providerSupported;
          existing.verified_at = verifiedAt;
          existing.source = source;
          existing.enabled = enabled;
          existing.display_order = displayOrder;
          existing.version += 1;
          existing.audit_metadata = auditMetadata;
          existing.verified_by = verifiedBy;
          existing.updated_by = updatedBy;
          existing.updated_at = now;
          return Promise.resolve([
            { ...existing, bank_bin: String(existing.bank_bin) },
          ]);
        }

        const row: SimSupportedBankRow = {
          id: state.nextSupportedBankId++,
          bank_bin: bankBin,
          bank_code: bankCode,
          bank_name: bankName,
          short_name: shortName,
          logo_url: logoUrl,
          provider,
          provider_supported: providerSupported,
          verified_at: verifiedAt,
          source,
          enabled,
          display_order: displayOrder,
          version,
          audit_metadata: auditMetadata,
          verified_by: verifiedBy,
          created_by: createdBy,
          updated_by: updatedBy,
          created_at: now,
          updated_at: now,
        };
        state.supportedBanks.push(row);
        return Promise.resolve([{ ...row, bank_bin: String(row.bank_bin) }]);
      }

      // --- direct_debit_mandate ---
      if (normalized.includes('FROM direct_debit_mandate')) {
        if (normalized.includes('WHERE id = $1')) {
          const mandateId = String(params[0]);
          const found = state.directDebitMandates.find(
            (m) => m.id === mandateId,
          );
          return Promise.resolve(
            found ? [{ ...found, bank_bin: String(found.bank_bin) }] : [],
          );
        }
        if (
          normalized.includes(
            'WHERE provider = $1 AND provider_request_id = $2',
          )
        ) {
          const provider = String(params[0]).trim().toUpperCase();
          const reqId = String(params[1]).trim();
          const found = state.directDebitMandates.find(
            (m) =>
              m.provider.toUpperCase() === provider &&
              m.provider_request_id === reqId,
          );
          return Promise.resolve(
            found ? [{ ...found, bank_bin: String(found.bank_bin) }] : [],
          );
        }
        if (
          normalized.includes('WHERE provider = $1 AND subscription_id = $2')
        ) {
          const provider = String(params[0]).trim().toUpperCase();
          const subId = String(params[1]).trim();
          const found = state.directDebitMandates.find(
            (m) =>
              m.provider.toUpperCase() === provider &&
              m.subscription_id === subId,
          );
          return Promise.resolve(
            found ? [{ ...found, bank_bin: String(found.bank_bin) }] : [],
          );
        }
        if (normalized.includes('WHERE user_id = $1')) {
          const userId = Number(params[0]);
          const rows = state.directDebitMandates
            .filter((m) => m.user_id === userId)
            .slice()
            .sort(
              (a, b) =>
                b.updated_at.getTime() - a.updated_at.getTime() ||
                b.created_at.getTime() - a.created_at.getTime(),
            )
            .map((m) => ({ ...m, bank_bin: String(m.bank_bin) }));
          return Promise.resolve(rows);
        }
        const sorted = state.directDebitMandates
          .slice()
          .sort(
            (a, b) =>
              b.updated_at.getTime() - a.updated_at.getTime() ||
              b.created_at.getTime() - a.created_at.getTime(),
          )
          .map((m) => ({ ...m, bank_bin: String(m.bank_bin) }));
        return Promise.resolve(sorted);
      }

      if (normalized.startsWith('INSERT INTO direct_debit_mandate')) {
        const id = String(params[0]);
        const userId = Number(params[1]);
        const provider = String(params[2] ?? 'TINGEE').toUpperCase();
        const providerRequestId = String(params[3]);
        const subscriptionId =
          params[4] !== null && params[4] !== undefined
            ? String(params[4])
            : null;
        const encryptedTokenRef =
          params[5] !== null && params[5] !== undefined
            ? String(params[5])
            : null;
        const encryptedPhone = String(params[6]);
        if (
          !encryptedPhone.startsWith('enc:v1:') ||
          (encryptedTokenRef !== null &&
            !encryptedTokenRef.startsWith('enc:v1:'))
        ) {
          return Promise.reject(
            Object.assign(
              new Error(
                'new row violates check constraint chk_dd_mandate_encrypted',
              ),
              { code: '23514' },
            ),
          );
        }
        if (
          state.directDebitMandates.some(
            (m) =>
              m.provider.toUpperCase() === provider &&
              m.provider_request_id === providerRequestId,
          )
        ) {
          return Promise.reject(
            Object.assign(
              new Error(
                'duplicate key value violates unique constraint uq_dd_mandate_provider_request_id',
              ),
              { code: '23505' },
            ),
          );
        }
        const now =
          params[26] instanceof Date
            ? params[26]
            : new Date(String(params[26] ?? Date.now()));
        const row: SimDirectDebitMandateRow = {
          id,
          user_id: userId,
          provider,
          provider_request_id: providerRequestId,
          subscription_id: subscriptionId,
          encrypted_token_ref: encryptedTokenRef,
          encrypted_phone: encryptedPhone,
          masked_phone: String(params[7]),
          bank_bin: String(params[8]),
          bank_code: String(params[9]),
          bank_name: String(params[10]),
          masked_account:
            params[11] !== null && params[11] !== undefined
              ? String(params[11])
              : null,
          account_holder_name:
            params[12] !== null && params[12] !== undefined
              ? String(params[12])
              : null,
          return_url: String(params[13]),
          authorization_url:
            params[14] !== null && params[14] !== undefined
              ? String(params[14])
              : null,
          status: String(params[15] ?? 'PENDING'),
          activation_source:
            params[16] !== null && params[16] !== undefined
              ? String(params[16])
              : null,
          requires_account_confirmation_per_charge: Boolean(params[17]),
          charge_confirmation_state: String(
            params[18] ?? 'AWAITING_ACCOUNT_CONFIRMATION',
          ),
          requires_reconciliation: Boolean(params[19]),
          last_reconciliation_error:
            params[20] !== null && params[20] !== undefined
              ? String(params[20])
              : null,
          activated_at:
            params[21] instanceof Date
              ? params[21]
              : params[21]
                ? new Date(String(params[21]))
                : null,
          revoked_at:
            params[22] instanceof Date
              ? params[22]
              : params[22]
                ? new Date(String(params[22]))
                : null,
          revoke_reason:
            params[23] !== null && params[23] !== undefined
              ? String(params[23])
              : null,
          expires_at:
            params[24] instanceof Date
              ? params[24]
              : params[24]
                ? new Date(String(params[24]))
                : null,
          audit_metadata:
            typeof params[25] === 'string'
              ? (JSON.parse(params[25]) as Record<string, unknown>)
              : ((params[25] as Record<string, unknown> | null) ?? {}),
          created_at: now,
          updated_at: now,
        };
        state.directDebitMandates.push(row);
        return Promise.resolve([{ ...row, bank_bin: String(row.bank_bin) }]);
      }

      if (normalized.startsWith('UPDATE direct_debit_mandate')) {
        const mandateId = String(params[0]);
        const target = state.directDebitMandates.find(
          (m) => m.id === mandateId,
        );
        if (!target) {
          return Promise.resolve([]);
        }
        const encryptedTokenRef =
          params[2] !== null && params[2] !== undefined
            ? String(params[2])
            : null;
        if (
          encryptedTokenRef !== null &&
          !encryptedTokenRef.startsWith('enc:v1:')
        ) {
          return Promise.reject(
            Object.assign(
              new Error(
                'new row violates check constraint chk_dd_mandate_encrypted_token_ref',
              ),
              { code: '23514' },
            ),
          );
        }
        target.subscription_id =
          params[1] !== null && params[1] !== undefined
            ? String(params[1])
            : null;
        target.encrypted_token_ref = encryptedTokenRef;
        target.masked_account =
          params[3] !== null && params[3] !== undefined
            ? String(params[3])
            : null;
        target.account_holder_name =
          params[4] !== null && params[4] !== undefined
            ? String(params[4])
            : null;
        target.authorization_url =
          params[5] !== null && params[5] !== undefined
            ? String(params[5])
            : null;
        target.status = String(params[6]);
        target.activation_source =
          params[7] !== null && params[7] !== undefined
            ? String(params[7])
            : null;
        target.requires_account_confirmation_per_charge = Boolean(params[8]);
        target.charge_confirmation_state = String(params[9]);
        target.requires_reconciliation = Boolean(params[10]);
        target.last_reconciliation_error =
          params[11] !== null && params[11] !== undefined
            ? String(params[11])
            : null;
        target.activated_at =
          params[12] instanceof Date
            ? params[12]
            : params[12]
              ? new Date(String(params[12]))
              : null;
        target.revoked_at =
          params[13] instanceof Date
            ? params[13]
            : params[13]
              ? new Date(String(params[13]))
              : null;
        target.revoke_reason =
          params[14] !== null && params[14] !== undefined
            ? String(params[14])
            : null;
        target.expires_at =
          params[15] instanceof Date
            ? params[15]
            : params[15]
              ? new Date(String(params[15]))
              : null;
        target.audit_metadata =
          typeof params[16] === 'string'
            ? (JSON.parse(params[16]) as Record<string, unknown>)
            : ((params[16] as Record<string, unknown> | null) ?? {});
        target.updated_at =
          params[17] instanceof Date
            ? params[17]
            : new Date(String(params[17] ?? Date.now()));
        return Promise.resolve([
          { ...target, bank_bin: String(target.bank_bin) },
        ]);
      }

      // --- subscription_renewal_attempt ---
      if (normalized.includes('FROM subscription_renewal_attempt')) {
        if (
          normalized.includes(
            'WHERE subscription_id = $1 AND billing_period_key = $2',
          )
        ) {
          const subId = Number(params[0]);
          const periodKey = String(params[1]);
          const rows = state.renewalAttempts
            .filter(
              (r) =>
                r.subscription_id === subId &&
                r.billing_period_key === periodKey,
            )
            .slice()
            .sort((a, b) => a.attempt - b.attempt);
          return Promise.resolve(rows.map((r) => ({ ...r })));
        }
        if (normalized.includes('WHERE subscription_id = $1')) {
          const subId = Number(params[0]);
          const rows = state.renewalAttempts
            .filter((r) => r.subscription_id === subId)
            .slice()
            .sort(
              (a, b) =>
                a.created_at.getTime() - b.created_at.getTime() ||
                a.attempt - b.attempt,
            );
          return Promise.resolve(rows.map((r) => ({ ...r })));
        }
        return Promise.resolve(state.renewalAttempts.map((r) => ({ ...r })));
      }

      if (normalized.startsWith('INSERT INTO subscription_renewal_attempt')) {
        const id = String(params[0]);
        const subId = Number(params[1]);
        const userId = Number(params[2]);
        const planId = Number(params[3]);
        const mandateId = String(params[4]);
        const periodKey = String(params[5]);
        const attempt = Number(params[6]);
        const provider = String(params[7] ?? 'TINGEE').toUpperCase();
        const providerRequestId = String(params[8]);
        const status = String(params[14] ?? 'IN_PROGRESS');

        for (const existing of state.renewalAttempts) {
          if (
            existing.subscription_id === subId &&
            existing.billing_period_key === periodKey &&
            existing.attempt === attempt
          ) {
            return Promise.reject(
              Object.assign(
                new Error(
                  'duplicate key value violates unique constraint uq_sub_renewal_period_attempt',
                ),
                { code: '23505' },
              ),
            );
          }
          if (
            existing.provider.toUpperCase() === provider &&
            existing.provider_request_id === providerRequestId
          ) {
            return Promise.reject(
              Object.assign(
                new Error(
                  'duplicate key value violates unique constraint uq_sub_renewal_provider_request_id',
                ),
                { code: '23505' },
              ),
            );
          }
          if (
            status === 'SUCCEEDED' &&
            existing.status === 'SUCCEEDED' &&
            existing.subscription_id === subId &&
            existing.billing_period_key === periodKey
          ) {
            return Promise.reject(
              Object.assign(
                new Error(
                  'duplicate key value violates unique constraint uq_sub_renewal_one_success_per_period',
                ),
                { code: '23505' },
              ),
            );
          }
          if (
            (status === 'IN_PROGRESS' ||
              status === 'UNCERTAIN_PENDING_RECONCILE') &&
            (existing.status === 'IN_PROGRESS' ||
              existing.status === 'UNCERTAIN_PENDING_RECONCILE') &&
            existing.subscription_id === subId &&
            existing.billing_period_key === periodKey
          ) {
            return Promise.reject(
              Object.assign(
                new Error(
                  'duplicate key value violates unique constraint uq_sub_renewal_one_active_in_progress_per_period',
                ),
                { code: '23505' },
              ),
            );
          }
        }

        const now =
          params[23] instanceof Date
            ? params[23]
            : new Date(String(params[23] ?? Date.now()));
        const row: SimSubscriptionRenewalAttemptRow = {
          id,
          subscription_id: subId,
          user_id: userId,
          plan_id: planId,
          mandate_id: mandateId,
          billing_period_key: periodKey,
          attempt,
          provider,
          provider_request_id: providerRequestId,
          provider_tx_id:
            params[9] !== null && params[9] !== undefined
              ? String(params[9])
              : null,
          payment_transaction_id:
            params[10] !== null && params[10] !== undefined
              ? String(params[10])
              : null,
          amount: Number(params[11]),
          currency: String(params[12] ?? 'VND'),
          price_snapshot:
            typeof params[13] === 'string'
              ? (JSON.parse(params[13]) as Record<string, unknown>)
              : ((params[13] as Record<string, unknown> | null) ?? {}),
          status,
          failure_code:
            params[15] !== null && params[15] !== undefined
              ? String(params[15])
              : null,
          failure_message:
            params[16] !== null && params[16] !== undefined
              ? String(params[16])
              : null,
          worker_id:
            params[17] !== null && params[17] !== undefined
              ? String(params[17])
              : null,
          lease_until:
            params[18] instanceof Date
              ? params[18]
              : params[18]
                ? new Date(String(params[18]))
                : null,
          next_retry_at:
            params[19] instanceof Date
              ? params[19]
              : params[19]
                ? new Date(String(params[19]))
                : null,
          period_start_at:
            params[20] instanceof Date
              ? params[20]
              : new Date(String(params[20])),
          period_end_at:
            params[21] instanceof Date
              ? params[21]
              : new Date(String(params[21])),
          completed_at:
            params[22] instanceof Date
              ? params[22]
              : params[22]
                ? new Date(String(params[22]))
                : null,
          created_at: now,
          updated_at: now,
        };
        state.renewalAttempts.push(row);
        return Promise.resolve([{ ...row }]);
      }

      if (normalized.startsWith('UPDATE subscription_renewal_attempt')) {
        const attemptId = String(params[0]);
        const target = state.renewalAttempts.find((r) => r.id === attemptId);
        if (!target) {
          return Promise.resolve([]);
        }
        const nextStatus =
          params[3] !== null && params[3] !== undefined
            ? String(params[3])
            : target.status;
        if (nextStatus === 'SUCCEEDED' && target.status !== 'SUCCEEDED') {
          const alreadySucceeded = state.renewalAttempts.some(
            (r) =>
              r.id !== attemptId &&
              r.subscription_id === target.subscription_id &&
              r.billing_period_key === target.billing_period_key &&
              r.status === 'SUCCEEDED',
          );
          if (alreadySucceeded) {
            return Promise.reject(
              Object.assign(
                new Error(
                  'duplicate key value violates unique constraint uq_sub_renewal_one_success_per_period',
                ),
                { code: '23505' },
              ),
            );
          }
        }
        if (params[1] !== null && params[1] !== undefined) {
          target.provider_tx_id = String(params[1]);
        }
        if (params[2] !== null && params[2] !== undefined) {
          target.payment_transaction_id = String(params[2]);
        }
        target.status = nextStatus;
        target.failure_code =
          params[4] !== null && params[4] !== undefined
            ? String(params[4])
            : null;
        target.failure_message =
          params[5] !== null && params[5] !== undefined
            ? String(params[5])
            : null;
        if (params[6] !== null && params[6] !== undefined) {
          target.worker_id = String(params[6]);
        }
        target.lease_until =
          params[7] instanceof Date
            ? params[7]
            : params[7]
              ? new Date(String(params[7]))
              : null;
        target.next_retry_at =
          params[8] instanceof Date
            ? params[8]
            : params[8]
              ? new Date(String(params[8]))
              : null;
        if (params[9] instanceof Date) {
          target.completed_at = params[9];
        } else if (params[9]) {
          target.completed_at = new Date(String(params[9]));
        }
        target.updated_at =
          params[10] instanceof Date
            ? params[10]
            : new Date(String(params[10] ?? Date.now()));
        return Promise.resolve([{ ...target }]);
      }

      // --- reward_video ---
      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS total FROM reward_video rv',
        )
      ) {
        const statusFilter =
          params[0] !== null && params[0] !== undefined
            ? String(params[0])
            : null;
        const searchLike =
          params[1] !== null && params[1] !== undefined
            ? String(params[1]).replace(/^%|%$/g, '').toLowerCase()
            : null;
        const filtered = state.rewardVideos.filter((rv) => {
          if (statusFilter && rv.status !== statusFilter) {
            return false;
          }
          if (searchLike && !rv.title.toLowerCase().includes(searchLike)) {
            return false;
          }
          return true;
        });
        return Promise.resolve([{ total: filtered.length }]);
      }

      if (normalized.includes('FROM reward_video rv')) {
        if (normalized.includes("WHERE rv.status = 'PUBLISHED'")) {
          const limit = Number(params[0] ?? 11);
          const offset = Number(params[1] ?? 0);
          const rows = state.rewardVideos
            .filter((rv) => rv.status === 'PUBLISHED')
            .slice()
            .sort(
              (a, b) =>
                a.display_order - b.display_order ||
                b.created_at.getTime() - a.created_at.getTime() ||
                b.id.localeCompare(a.id),
            )
            .slice(offset, offset + limit)
            .map((rv) => ({
              ...rv,
              audit_metadata: { ...rv.audit_metadata },
            }));
          return Promise.resolve(rows);
        }

        const statusFilter =
          params[0] !== null && params[0] !== undefined
            ? String(params[0])
            : null;
        const searchLike =
          params[1] !== null && params[1] !== undefined
            ? String(params[1]).replace(/^%|%$/g, '').toLowerCase()
            : null;
        const limit = Number(params[2] ?? 20);
        const offset = Number(params[3] ?? 0);
        const rows = state.rewardVideos
          .filter((rv) => {
            if (statusFilter && rv.status !== statusFilter) {
              return false;
            }
            if (searchLike && !rv.title.toLowerCase().includes(searchLike)) {
              return false;
            }
            return true;
          })
          .slice()
          .sort(
            (a, b) =>
              a.display_order - b.display_order ||
              b.created_at.getTime() - a.created_at.getTime() ||
              b.id.localeCompare(a.id),
          )
          .slice(offset, offset + limit)
          .map((rv) => ({
            ...rv,
            audit_metadata: { ...rv.audit_metadata },
          }));
        return Promise.resolve(rows);
      }

      if (
        normalized.includes('FROM reward_video WHERE id = $1') ||
        (normalized.includes('FROM reward_video') &&
          !normalized.includes('reward_video_session') &&
          normalized.includes('WHERE id = $1'))
      ) {
        const videoId = String(params[0]);
        const found = state.rewardVideos.find((rv) => rv.id === videoId);
        return Promise.resolve(
          found
            ? [
                {
                  ...found,
                  audit_metadata: { ...found.audit_metadata },
                },
              ]
            : [],
        );
      }

      if (
        normalized.startsWith('INSERT INTO reward_video ') ||
        normalized.startsWith('INSERT INTO reward_video(')
      ) {
        const now =
          params[14] instanceof Date
            ? params[14]
            : new Date(String(params[14] ?? Date.now()));
        const row: SimRewardVideoRow = {
          id: String(params[0]),
          title: String(params[1]),
          description:
            params[2] !== null && params[2] !== undefined
              ? String(params[2])
              : null,
          video_url: String(params[3]),
          thumbnail_url: String(params[4]),
          duration_seconds: Number(params[5]),
          aspect_ratio: String(params[6] ?? '9:16'),
          display_order: Number(params[7] ?? 0),
          status: String(params[8] ?? 'DRAFT'),
          version: 1,
          created_by_admin_id:
            params[9] !== null && params[9] !== undefined
              ? Number(params[9])
              : null,
          updated_by_admin_id:
            params[9] !== null && params[9] !== undefined
              ? Number(params[9])
              : null,
          published_at:
            params[10] instanceof Date
              ? params[10]
              : params[10]
                ? new Date(String(params[10]))
                : null,
          paused_at:
            params[11] instanceof Date
              ? params[11]
              : params[11]
                ? new Date(String(params[11]))
                : null,
          unpublished_at:
            params[12] instanceof Date
              ? params[12]
              : params[12]
                ? new Date(String(params[12]))
                : null,
          audit_metadata:
            typeof params[13] === 'string'
              ? (JSON.parse(params[13]) as Record<string, unknown>)
              : ((params[13] as Record<string, unknown> | null) ?? {}),
          created_at: now,
          updated_at: now,
        };
        state.rewardVideos.push(row);
        return Promise.resolve([
          { ...row, audit_metadata: { ...row.audit_metadata } },
        ]);
      }

      if (normalized.startsWith('UPDATE reward_video ')) {
        const videoId = String(params[0]);
        const expectedVersion = Number(params[1]);
        const target = state.rewardVideos.find(
          (rv) => rv.id === videoId && rv.version === expectedVersion,
        );
        if (!target) {
          return Promise.resolve([]);
        }
        target.title = String(params[2]);
        target.description =
          params[3] !== null && params[3] !== undefined
            ? String(params[3])
            : null;
        target.video_url = String(params[4]);
        target.thumbnail_url = String(params[5]);
        target.duration_seconds = Number(params[6]);
        target.aspect_ratio = String(params[7] ?? '9:16');
        target.display_order = Number(params[8] ?? 0);
        target.status = String(params[9]);
        target.version += 1;
        target.updated_by_admin_id =
          params[10] !== null && params[10] !== undefined
            ? Number(params[10])
            : null;
        target.published_at =
          params[11] instanceof Date
            ? params[11]
            : params[11]
              ? new Date(String(params[11]))
              : null;
        target.paused_at =
          params[12] instanceof Date
            ? params[12]
            : params[12]
              ? new Date(String(params[12]))
              : null;
        target.unpublished_at =
          params[13] instanceof Date
            ? params[13]
            : params[13]
              ? new Date(String(params[13]))
              : null;
        target.audit_metadata =
          typeof params[14] === 'string'
            ? (JSON.parse(params[14]) as Record<string, unknown>)
            : ((params[14] as Record<string, unknown> | null) ?? {});
        target.updated_at =
          params[15] instanceof Date
            ? params[15]
            : new Date(String(params[15] ?? Date.now()));
        return Promise.resolve([
          { ...target, audit_metadata: { ...target.audit_metadata } },
        ]);
      }

      // --- reward_video_session ---
      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS total FROM reward_video_session rvs WHERE rvs.video_id = $1',
        )
      ) {
        const videoId = String(params[0]);
        const count = state.rewardVideoSessions.filter(
          (s) => s.video_id === videoId,
        ).length;
        return Promise.resolve([{ total: count }]);
      }

      if (
        normalized.includes('AS earned_today') &&
        normalized.includes('AS rewarded_sessions_today') &&
        normalized.includes('FROM reward_video_session rvs')
      ) {
        const userId = Number(params[0]);
        const videoId =
          params[1] !== null && params[1] !== undefined
            ? String(params[1])
            : null;
        const watchDate = String(params[2]);
        const userRewardedToday = state.rewardVideoSessions.filter(
          (s) =>
            s.user_id === userId && s.watch_date === watchDate && s.is_rewarded,
        );
        const earnedToday = userRewardedToday.reduce(
          (sum, s) => sum + Number(s.coins_rewarded ?? 0),
          0,
        );
        const rewardedSessionsToday = userRewardedToday.length;
        const videoRewardedTodayCount = videoId
          ? userRewardedToday.filter((s) => s.video_id === videoId).length
          : 0;
        return Promise.resolve([
          {
            earned_today: earnedToday,
            rewarded_sessions_today: rewardedSessionsToday,
            video_rewarded_today_count: videoRewardedTodayCount,
          },
        ]);
      }

      if (normalized.startsWith('INSERT INTO reward_video_session')) {
        const now =
          params[7] instanceof Date
            ? params[7]
            : new Date(String(params[7] ?? Date.now()));
        const row: SimRewardVideoSessionRow = {
          id: String(params[0]),
          user_id: Number(params[1]),
          video_id: String(params[2]),
          watch_date: String(params[3]),
          settings_version: Number(params[4] ?? 1),
          video_version: Number(params[5] ?? 1),
          reward_snapshot:
            typeof params[6] === 'string'
              ? (JSON.parse(params[6]) as Record<string, unknown>)
              : ((params[6] as Record<string, unknown> | null) ?? {}),
          started_at: now,
          last_heartbeat_at: null,
          watched_seconds: 0,
          completed_at: null,
          status: String(params[8] ?? 'STARTED'),
          is_rewarded: false,
          coins_rewarded: 0,
          reward_ledger_id: null,
          idempotency_key: null,
          created_at: now,
          updated_at: now,
        };
        state.rewardVideoSessions.push(row);
        return Promise.resolve([
          { ...row, reward_snapshot: { ...row.reward_snapshot } },
        ]);
      }

      if (normalized.startsWith('UPDATE reward_video_session')) {
        if (normalized.includes('SET watched_seconds = $2')) {
          const sessionId = String(params[0]);
          const watchedSeconds = Number(params[1]);
          const lastHeartbeatAt =
            params[2] instanceof Date
              ? params[2]
              : new Date(String(params[2] ?? Date.now()));
          const rewardSnapshot =
            typeof params[3] === 'string'
              ? (JSON.parse(params[3]) as Record<string, unknown>)
              : ((params[3] as Record<string, unknown> | null) ?? {});
          const target = state.rewardVideoSessions.find(
            (s) => s.id === sessionId && !s.is_rewarded,
          );
          if (!target) {
            return Promise.resolve([]);
          }
          target.watched_seconds = watchedSeconds;
          target.last_heartbeat_at = lastHeartbeatAt;
          target.reward_snapshot = rewardSnapshot;
          target.updated_at = lastHeartbeatAt;
          return Promise.resolve([
            { ...target, reward_snapshot: { ...target.reward_snapshot } },
          ]);
        }

        if (
          normalized.includes("SET status = 'COMPLETED'") &&
          normalized.includes('is_rewarded = TRUE')
        ) {
          const sessionId = String(params[0]);
          const coinsRewarded = Number(params[1]);
          const rewardLedgerId =
            params[2] !== null && params[2] !== undefined
              ? String(params[2])
              : null;
          const idempotencyKey =
            params[3] !== null && params[3] !== undefined
              ? String(params[3])
              : null;
          const completedAt =
            params[4] instanceof Date
              ? params[4]
              : new Date(String(params[4] ?? Date.now()));
          const target = state.rewardVideoSessions.find(
            (s) => s.id === sessionId && !s.is_rewarded,
          );
          if (!target) {
            return Promise.resolve([]);
          }
          if (
            idempotencyKey &&
            state.rewardVideoSessions.some(
              (s) =>
                s.id !== target.id &&
                s.user_id === target.user_id &&
                s.idempotency_key === idempotencyKey,
            )
          ) {
            const dupErr = new Error(
              'duplicate key value violates unique constraint "uq_reward_video_session_idempotency"',
            ) as Error & { code?: string };
            dupErr.code = '23505';
            return Promise.reject(dupErr);
          }
          target.status = 'COMPLETED';
          target.is_rewarded = true;
          target.coins_rewarded = coinsRewarded;
          target.reward_ledger_id = rewardLedgerId;
          target.idempotency_key = idempotencyKey;
          target.completed_at = completedAt;
          target.updated_at = completedAt;
          return Promise.resolve([{ id: target.id }]);
        }

        if (normalized.includes('SET started_at = $1')) {
          const startedAt =
            params[0] instanceof Date ? params[0] : new Date(String(params[0]));
          if (normalized.includes('watched_seconds = $2')) {
            const watchedSeconds = Number(params[1]);
            const sessionId = String(params[2]);
            const target = state.rewardVideoSessions.find(
              (s) => s.id === sessionId,
            );
            if (target) {
              target.started_at = startedAt;
              target.watched_seconds = watchedSeconds;
              target.last_heartbeat_at = startedAt;
            }
          } else {
            const sessionId = String(params[1]);
            const target = state.rewardVideoSessions.find(
              (s) => s.id === sessionId,
            );
            if (target) {
              target.started_at = startedAt;
            }
          }
          return Promise.resolve([]);
        }
      }

      if (normalized.includes('FROM reward_video_session')) {
        if (normalized.includes('WHERE id = $1')) {
          const sessionId = String(params[0]);
          const found = state.rewardVideoSessions.find(
            (s) => s.id === sessionId,
          );
          return Promise.resolve(
            found
              ? [{ ...found, reward_snapshot: { ...found.reward_snapshot } }]
              : [],
          );
        }
        return Promise.resolve(
          state.rewardVideoSessions.map((s) => ({
            ...s,
            reward_snapshot: { ...s.reward_snapshot },
          })),
        );
      }

      // --- video_reward_settings ---
      if (normalized.includes('FROM video_reward_settings')) {
        if (normalized.includes("WHERE status = 'ACTIVE'")) {
          const active = state.videoRewardSettings
            .filter((s) => s.status === 'ACTIVE')
            .slice()
            .sort((a, b) => b.version - a.version || b.id - a.id)[0];
          return Promise.resolve(
            active
              ? [{ ...active, audit_metadata: { ...active.audit_metadata } }]
              : [],
          );
        }
        const limit = Number(params[0] ?? 20);
        const rows = state.videoRewardSettings
          .slice()
          .sort((a, b) => b.version - a.version || b.id - a.id)
          .slice(0, limit)
          .map((s) => ({
            ...s,
            audit_metadata: { ...s.audit_metadata },
          }));
        return Promise.resolve(rows);
      }

      if (
        normalized.startsWith(
          "UPDATE video_reward_settings SET status = 'ARCHIVED'",
        )
      ) {
        const now =
          params[0] instanceof Date
            ? params[0]
            : new Date(String(params[0] ?? Date.now()));
        for (const row of state.videoRewardSettings) {
          if (row.status === 'ACTIVE') {
            row.status = 'ARCHIVED';
            row.updated_at = now;
          }
        }
        return Promise.resolve([]);
      }

      if (normalized.startsWith('INSERT INTO video_reward_settings')) {
        const version = Number(params[0]);
        if (state.videoRewardSettings.some((s) => s.version === version)) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_video_reward_settings_version"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }
        if (state.videoRewardSettings.some((s) => s.status === 'ACTIVE')) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_video_reward_settings_single_active"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }
        const now =
          params[10] instanceof Date
            ? params[10]
            : new Date(String(params[10] ?? Date.now()));
        const row: SimVideoRewardSettingsRow = {
          id: state.nextVideoRewardSettingsId,
          version,
          status: 'ACTIVE',
          enabled: Boolean(params[1]),
          coin_per_view: Number(params[2]),
          min_watch_seconds: Number(params[3]),
          max_coin_per_day: Number(params[4]),
          repeat_reward_allowed: Boolean(params[5]),
          effective_at:
            params[6] instanceof Date
              ? params[6]
              : new Date(String(params[6] ?? now)),
          updated_by_admin_id:
            params[7] !== null && params[7] !== undefined
              ? Number(params[7])
              : null,
          change_reason:
            params[8] !== null && params[8] !== undefined
              ? String(params[8])
              : null,
          audit_metadata:
            typeof params[9] === 'string'
              ? (JSON.parse(params[9]) as Record<string, unknown>)
              : ((params[9] as Record<string, unknown> | null) ?? {}),
          created_at: now,
          updated_at: now,
        };
        state.nextVideoRewardSettingsId += 1;
        state.videoRewardSettings.push(row);
        return Promise.resolve([
          { ...row, audit_metadata: { ...row.audit_metadata } },
        ]);
      }

      // --- referral_reward_config ---
      if (normalized.includes('FROM referral_reward_config')) {
        const active = state.referralConfigs
          .filter((rc) => rc.status === 'ACTIVE')
          .slice()
          .sort((a, b) => b.version - a.version || b.id - a.id)[0];
        return Promise.resolve(
          active
            ? [{ ...active, audit_metadata: { ...active.audit_metadata } }]
            : [],
        );
      }

      // --- referral_code_mapping ---
      if (normalized.includes('FROM referral_code_mapping')) {
        if (normalized.includes('WHERE user_id = $1')) {
          const userId = Number(params[0]);
          const found = state.referralCodeMappings.find(
            (m) => m.user_id === userId,
          );
          return Promise.resolve(found ? [{ ...found }] : []);
        }
        if (normalized.includes('WHERE referral_code = $1')) {
          const code = String(params[0]);
          const found = state.referralCodeMappings.find(
            (m) => m.referral_code === code,
          );
          return Promise.resolve(found ? [{ ...found }] : []);
        }
      }

      if (normalized.startsWith('INSERT INTO referral_code_mapping')) {
        const userId = Number(params[0]);
        const referralCode = String(params[1]);
        const now =
          params[2] instanceof Date
            ? params[2]
            : new Date(String(params[2] ?? Date.now()));
        const existingByUser = state.referralCodeMappings.find(
          (m) => m.user_id === userId,
        );
        if (existingByUser) {
          return Promise.resolve([{ ...existingByUser }]);
        }
        if (
          state.referralCodeMappings.some(
            (m) => m.referral_code === referralCode && m.user_id !== userId,
          )
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "referral_code_mapping_referral_code_key"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }
        const row: SimReferralCodeMappingRow = {
          user_id: userId,
          referral_code: referralCode,
          is_active: true,
          created_at: now,
          updated_at: now,
        };
        state.referralCodeMappings.push(row);
        return Promise.resolve([{ ...row }]);
      }

      // --- referral_reward_record ---
      if (
        normalized.includes('AS total_invited_count') &&
        normalized.includes('FROM referral_reward_record rrr')
      ) {
        const userId = Number(params[0]);
        const asReferrer = state.referralRecords.filter(
          (r) => r.referrer_user_id === userId,
        );
        const distinctInvited = new Set(
          asReferrer.map((r) => r.referred_user_id),
        );
        const rewardedInvited = new Set(
          asReferrer
            .filter((r) => r.status === 'REWARDED')
            .map((r) => r.referred_user_id),
        );
        const pendingInvited = new Set(
          asReferrer
            .filter(
              (r) =>
                (r.status === 'PENDING_ELIGIBILITY' ||
                  r.status === 'POLICY_BLOCKED') &&
                !rewardedInvited.has(r.referred_user_id),
            )
            .map((r) => r.referred_user_id),
        );
        const coinsAsReferrer = asReferrer
          .filter((r) => r.status === 'REWARDED')
          .reduce((sum, r) => sum + Number(r.referrer_coins_rewarded ?? 0), 0);
        const coinsAsReferee = state.referralRecords
          .filter(
            (r) => r.referred_user_id === userId && r.status === 'REWARDED',
          )
          .reduce((sum, r) => sum + Number(r.referee_coins_rewarded ?? 0), 0);
        return Promise.resolve([
          {
            total_invited_count: distinctInvited.size,
            rewarded_invited_count: rewardedInvited.size,
            pending_invited_count: pendingInvited.size,
            total_coins_earned: coinsAsReferrer + coinsAsReferee,
          },
        ]);
      }

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS total FROM referral_reward_record rrr',
        )
      ) {
        const userId = Number(params[0]);
        const statusFilter =
          params[1] !== null && params[1] !== undefined
            ? String(params[1])
            : null;
        const filtered = state.referralRecords.filter((r) => {
          if (r.referrer_user_id !== userId && r.referred_user_id !== userId) {
            return false;
          }
          if (statusFilter && r.status !== statusFilter) {
            return false;
          }
          return true;
        });
        return Promise.resolve([{ total: filtered.length }]);
      }

      if (normalized.includes('FROM referral_reward_record')) {
        if (normalized.includes('WHERE event_id = $1')) {
          const eventId = String(params[0]);
          const found = state.referralRecords.find(
            (r) => r.event_id === eventId,
          );
          return Promise.resolve(
            found
              ? [{ ...found, reward_snapshot: { ...found.reward_snapshot } }]
              : [],
          );
        }
        if (
          normalized.includes(
            'WHERE referred_user_id = $1 AND reward_stage = $2',
          )
        ) {
          const referredUserId = Number(params[0]);
          const rewardStage = String(params[1]);
          const found = state.referralRecords.find(
            (r) =>
              r.referred_user_id === referredUserId &&
              r.reward_stage === rewardStage,
          );
          return Promise.resolve(
            found
              ? [{ ...found, reward_snapshot: { ...found.reward_snapshot } }]
              : [],
          );
        }
        if (normalized.includes('WHERE referred_user_id = $1')) {
          const referredUserId = Number(params[0]);
          const rows = state.referralRecords
            .filter((r) => r.referred_user_id === referredUserId)
            .slice()
            .sort((a, b) => a.created_at.getTime() - b.created_at.getTime())
            .map((r) => ({
              ...r,
              reward_snapshot: { ...r.reward_snapshot },
            }));
          return Promise.resolve(rows);
        }
        const userId = Number(params[0]);
        const statusFilter =
          params[1] !== null && params[1] !== undefined
            ? String(params[1])
            : null;
        const limit = Number(params[2] ?? 20);
        const offset = Number(params[3] ?? 0);
        const rows = state.referralRecords
          .filter((r) => {
            if (
              r.referrer_user_id !== userId &&
              r.referred_user_id !== userId
            ) {
              return false;
            }
            if (statusFilter && r.status !== statusFilter) {
              return false;
            }
            return true;
          })
          .slice()
          .sort(
            (a, b) =>
              b.created_at.getTime() - a.created_at.getTime() ||
              b.id.localeCompare(a.id),
          )
          .slice(offset, offset + limit)
          .map((r) => ({
            ...r,
            reward_snapshot: { ...r.reward_snapshot },
          }));
        return Promise.resolve(rows);
      }

      if (normalized.startsWith('INSERT INTO referral_reward_record')) {
        const id = String(params[0]);
        const referrerUserId = Number(params[1]);
        const referredUserId = Number(params[2]);
        const referralCode = String(params[3]);
        const rewardStage = String(params[4]);
        const eventId =
          params[5] !== null && params[5] !== undefined
            ? String(params[5])
            : null;
        const sourceService = String(params[6] ?? 'user-service');
        const configVersion = Number(params[7] ?? 1);
        const rewardSnapshot =
          typeof params[8] === 'string'
            ? (JSON.parse(params[8]) as Record<string, unknown>)
            : ((params[8] as Record<string, unknown> | null) ?? {});
        const status = String(params[9] ?? 'PENDING_ELIGIBILITY');
        const referrerCoinsRewarded = Number(params[10] ?? 0);
        const refereeCoinsRewarded = Number(params[11] ?? 0);
        const referrerLedgerId =
          params[12] !== null && params[12] !== undefined
            ? String(params[12])
            : null;
        const refereeLedgerId =
          params[13] !== null && params[13] !== undefined
            ? String(params[13])
            : null;
        const idempotencyKey =
          params[14] !== null && params[14] !== undefined
            ? String(params[14])
            : null;
        const qualifiedAt =
          params[15] instanceof Date
            ? params[15]
            : params[15]
              ? new Date(String(params[15]))
              : null;
        const rewardedAt =
          params[16] instanceof Date
            ? params[16]
            : params[16]
              ? new Date(String(params[16]))
              : null;
        const now =
          params[17] instanceof Date
            ? params[17]
            : new Date(String(params[17] ?? Date.now()));

        if (referrerUserId === referredUserId) {
          const chkErr = new Error(
            'new row for relation "referral_reward_record" violates check constraint "chk_referral_reward_no_self_referral"',
          ) as Error & { code?: string };
          chkErr.code = '23514';
          return Promise.reject(chkErr);
        }

        if (
          eventId &&
          state.referralRecords.some((r) => r.event_id === eventId)
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_referral_reward_event_id"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        if (
          state.referralRecords.some(
            (r) =>
              r.referred_user_id === referredUserId &&
              r.reward_stage === rewardStage,
          )
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_referral_reward_referred_stage"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        const row: SimReferralRewardRecordRow = {
          id,
          referrer_user_id: referrerUserId,
          referred_user_id: referredUserId,
          referral_code: referralCode,
          reward_stage: rewardStage,
          event_id: eventId,
          source_service: sourceService,
          config_version: configVersion,
          reward_snapshot: rewardSnapshot,
          status,
          referrer_coins_rewarded: referrerCoinsRewarded,
          referee_coins_rewarded: refereeCoinsRewarded,
          referrer_ledger_id: referrerLedgerId,
          referee_ledger_id: refereeLedgerId,
          idempotency_key: idempotencyKey,
          qualified_at: qualifiedAt,
          rewarded_at: rewardedAt,
          created_at: now,
          updated_at: now,
        };
        state.referralRecords.push(row);
        return Promise.resolve([
          { ...row, reward_snapshot: { ...row.reward_snapshot } },
        ]);
      }

      // --- coin_conversion_rule & coin_conversion_quote (Prompt 26) ---
      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM coin_conversion_rule') &&
        normalized.includes("WHERE status = 'ACTIVE'")
      ) {
        const active = state.conversionRules
          .filter((r) => r.status === 'ACTIVE')
          .sort((a, b) => b.version - a.version);
        return Promise.resolve(
          active[0]
            ? [
                {
                  ...active[0],
                  allowed_withdrawable_sources: [
                    ...active[0].allowed_withdrawable_sources,
                  ],
                  audit_metadata: { ...active[0].audit_metadata },
                },
              ]
            : [],
        );
      }

      if (normalized.startsWith('UPDATE coin_conversion_rule')) {
        for (const cr of state.conversionRules) {
          if (normalized.includes('SET coin_unit = $1, vnd_unit = $2')) {
            cr.coin_unit = Number(params[0]);
            cr.vnd_unit = Number(params[1]);
            if (params[2] !== undefined) {
              cr.fee_type = String(params[2]);
            }
            if (params[3] !== undefined) {
              cr.flat_fee_vnd = Number(params[3]);
            }
            if (params[4] !== undefined) {
              cr.fee_bps = Number(params[4]);
            }
            if (params[5] !== undefined) {
              cr.version = Number(params[5]);
            }
            if (params[6] !== undefined) {
              cr.effective_at =
                params[6] instanceof Date
                  ? params[6]
                  : new Date(String(params[6]));
            }
          }
          if (
            normalized.includes(
              'SET withdrawable_policy_enabled = $1, allowed_withdrawable_sources = $2',
            )
          ) {
            cr.withdrawable_policy_enabled = Boolean(params[0]);
            const rawSources = params[1];
            if (Array.isArray(rawSources)) {
              cr.allowed_withdrawable_sources = rawSources.map((s) =>
                String(s),
              );
            } else if (typeof rawSources === 'string') {
              try {
                const parsed = JSON.parse(rawSources) as unknown;
                cr.allowed_withdrawable_sources = Array.isArray(parsed)
                  ? parsed.map((s) => String(s))
                  : [];
              } catch {
                cr.allowed_withdrawable_sources = [];
              }
            }
          }
          if (normalized.includes('SET expires_at = $1')) {
            cr.expires_at =
              params[0] instanceof Date
                ? params[0]
                : params[0]
                  ? new Date(String(params[0]))
                  : null;
          }
          if (normalized.includes('SET enabled = $1')) {
            cr.enabled = Boolean(params[0]);
          }
          if (
            normalized.includes(
              'SET auto_reject_enabled = $1, pending_auto_reject_after_hours = $2',
            )
          ) {
            cr.auto_reject_enabled = Boolean(params[0]);
            cr.pending_auto_reject_after_hours =
              params[1] !== null && params[1] !== undefined
                ? Number(params[1])
                : null;
            if (params[2] !== undefined && params[2] !== null) {
              cr.version = Number(params[2]);
            }
          }
        }
        return Promise.resolve([]);
      }

      if (
        normalized.includes(
          'SELECT COALESCE(SUM(cl.amount), 0)::bigint AS eligible_credits FROM coin_ledger cl',
        )
      ) {
        const userId = Number(params[0]);
        const allowedSources = Array.isArray(params[1])
          ? params[1].map((s) => String(s).toUpperCase())
          : [];
        const sum = state.ledgers
          .filter(
            (l) =>
              l.user_id === userId &&
              l.amount > 0 &&
              allowedSources.includes(String(l.reason_code).toUpperCase()),
          )
          .reduce((acc, l) => acc + l.amount, 0);
        return Promise.resolve([{ eligible_credits: sum }]);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM coin_conversion_quote') &&
        normalized.includes('WHERE id = $1')
      ) {
        const quoteId = String(params[0]);
        const found = state.conversionQuotes.find((q) => q.id === quoteId);
        return Promise.resolve(
          found
            ? [{ ...found, rule_snapshot: { ...found.rule_snapshot } }]
            : [],
        );
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM coin_conversion_quote') &&
        normalized.includes('WHERE user_id = $1 AND idempotency_key = $2')
      ) {
        const userId = Number(params[0]);
        const idemKey = String(params[1]);
        const found = state.conversionQuotes.find(
          (q) => q.user_id === userId && q.idempotency_key === idemKey,
        );
        return Promise.resolve(
          found
            ? [{ ...found, rule_snapshot: { ...found.rule_snapshot } }]
            : [],
        );
      }

      if (normalized.startsWith('UPDATE coin_conversion_quote')) {
        const quoteId = String(params[0]);
        const found = state.conversionQuotes.find((q) => q.id === quoteId);
        if (!found) {
          return Promise.resolve([]);
        }
        if (
          normalized.includes("SET status = 'USED'") &&
          normalized.includes("AND status = 'ACTIVE'")
        ) {
          if (found.status !== 'ACTIVE') {
            return Promise.resolve([]);
          }
          const usedAt =
            params[1] instanceof Date
              ? params[1]
              : new Date(String(params[1] ?? Date.now()));
          found.status = 'USED';
          found.used_at = usedAt;
          found.used_by_withdrawal_id =
            params[2] !== null && params[2] !== undefined
              ? String(params[2])
              : null;
          found.updated_at = usedAt;
          return Promise.resolve([
            { ...found, rule_snapshot: { ...found.rule_snapshot } },
          ]);
        }
        if (normalized.includes('SET expires_at = $2')) {
          found.expires_at =
            params[1] instanceof Date ? params[1] : new Date(String(params[1]));
        }
        if (normalized.includes('SET status = $2')) {
          found.status = String(params[1]);
        }
        return Promise.resolve([
          { ...found, rule_snapshot: { ...found.rule_snapshot } },
        ]);
      }

      if (normalized.startsWith('INSERT INTO coin_conversion_quote')) {
        const id = String(params[0]);
        const userId = Number(params[1]);
        const rateVersion = Number(params[2]);
        const coinAmount = Number(params[3]);
        const coinUnit = Number(params[4]);
        const vndUnit = Number(params[5]);
        const roundingMode = String(params[6] ?? 'FLOOR');
        const grossVnd = Number(params[7]);
        const feeVnd = Number(params[8]);
        const netVnd = Number(params[9]);
        const withdrawableEligible = Boolean(params[10]);
        const withdrawableCoinBalance = Number(params[11] ?? 0);
        const ruleEffectiveAt =
          params[12] instanceof Date
            ? params[12]
            : new Date(String(params[12] ?? Date.now()));
        const ruleSnapshot =
          typeof params[13] === 'string'
            ? (JSON.parse(params[13]) as Record<string, unknown>)
            : ((params[13] as Record<string, unknown> | null) ?? {});
        const status = String(params[14] ?? 'ACTIVE');
        const idempotencyKey =
          params[15] !== null && params[15] !== undefined
            ? String(params[15])
            : null;
        const requestFingerprint =
          params[16] !== null && params[16] !== undefined
            ? String(params[16])
            : null;
        const expiresAt =
          params[17] instanceof Date
            ? params[17]
            : new Date(String(params[17] ?? Date.now()));
        const now =
          params[18] instanceof Date
            ? params[18]
            : new Date(String(params[18] ?? Date.now()));

        if (
          idempotencyKey &&
          state.conversionQuotes.some(
            (q) => q.user_id === userId && q.idempotency_key === idempotencyKey,
          )
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_coin_conversion_quote_user_idem"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        const row: SimCoinConversionQuoteRow = {
          id,
          user_id: userId,
          rate_version: rateVersion,
          coin_amount: coinAmount,
          coin_unit: coinUnit,
          vnd_unit: vndUnit,
          rounding_mode: roundingMode,
          gross_vnd: grossVnd,
          fee_vnd: feeVnd,
          net_vnd: netVnd,
          withdrawable_eligible: withdrawableEligible,
          withdrawable_coin_balance: withdrawableCoinBalance,
          rule_effective_at: ruleEffectiveAt,
          rule_snapshot: ruleSnapshot,
          status,
          idempotency_key: idempotencyKey,
          request_fingerprint: requestFingerprint,
          used_at: null,
          used_by_withdrawal_id: null,
          expires_at: expiresAt,
          created_at: now,
          updated_at: now,
        };
        state.conversionQuotes.push(row);
        return Promise.resolve([
          { ...row, rule_snapshot: { ...row.rule_snapshot } },
        ]);
      }

      // --- user_bank_account (Prompt 27) ---
      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS total FROM user_bank_account',
        )
      ) {
        const userId = Number(params[0]);
        const count = state.bankAccounts.filter(
          (ba) => ba.user_id === userId && ba.disabled_at === null,
        ).length;
        return Promise.resolve([{ total: count }]);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM user_bank_account') &&
        normalized.includes(
          'WHERE user_id = $1 AND ($2::boolean = TRUE OR disabled_at IS NULL)',
        )
      ) {
        const userId = Number(params[0]);
        const includeDisabled = Boolean(params[1]);
        const rows = state.bankAccounts
          .filter(
            (ba) =>
              ba.user_id === userId &&
              (includeDisabled || ba.disabled_at === null),
          )
          .slice()
          .sort(
            (a, b) =>
              b.created_at.getTime() - a.created_at.getTime() ||
              b.id.localeCompare(a.id),
          )
          .map((ba) => ({
            ...ba,
            bank_bin: String(ba.bank_bin),
            audit_metadata: { ...ba.audit_metadata },
          }));
        return Promise.resolve(rows);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM user_bank_account') &&
        normalized.includes('WHERE id = $1')
      ) {
        const id = String(params[0]);
        const found = state.bankAccounts.find((ba) => ba.id === id);
        return Promise.resolve(
          found
            ? [
                {
                  ...found,
                  bank_bin: String(found.bank_bin),
                  audit_metadata: { ...found.audit_metadata },
                },
              ]
            : [],
        );
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM user_bank_account') &&
        normalized.includes(
          'WHERE user_id = $1 AND bank_bin = $2 AND account_number_hash = $3 AND disabled_at IS NULL',
        )
      ) {
        const userId = Number(params[0]);
        const bankBin = String(params[1]);
        const accountHash = String(params[2]);
        const found = state.bankAccounts.find(
          (ba) =>
            ba.user_id === userId &&
            ba.bank_bin === bankBin &&
            ba.account_number_hash === accountHash &&
            ba.disabled_at === null,
        );
        return Promise.resolve(
          found
            ? [
                {
                  ...found,
                  bank_bin: String(found.bank_bin),
                  audit_metadata: { ...found.audit_metadata },
                },
              ]
            : [],
        );
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM user_bank_account') &&
        normalized.includes('WHERE user_id = $1 AND idempotency_key = $2')
      ) {
        const userId = Number(params[0]);
        const idemKey = String(params[1]);
        const found = state.bankAccounts.find(
          (ba) => ba.user_id === userId && ba.idempotency_key === idemKey,
        );
        return Promise.resolve(
          found
            ? [
                {
                  ...found,
                  bank_bin: String(found.bank_bin),
                  audit_metadata: { ...found.audit_metadata },
                },
              ]
            : [],
        );
      }

      if (normalized.startsWith('INSERT INTO user_bank_account')) {
        const id = String(params[0]);
        const userId = Number(params[1]);
        const bankBin = String(params[2]);
        const bankName = String(params[3]);
        const accountName = String(params[4]);
        const accountNumberEncrypted = String(params[5]);
        const accountNumberHash = String(params[6]);
        const accountLast4 = String(params[7]);
        const maskedAccount = String(params[8]);
        const idempotencyKey =
          params[9] !== null && params[9] !== undefined
            ? String(params[9])
            : null;
        const auditMetadata =
          typeof params[10] === 'string'
            ? (JSON.parse(params[10]) as Record<string, unknown>)
            : ((params[10] as Record<string, unknown> | null) ?? {});
        const now =
          params[11] instanceof Date
            ? params[11]
            : new Date(String(params[11] ?? Date.now()));

        if (
          !/^enc:v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/i.test(
            accountNumberEncrypted,
          )
        ) {
          const chkErr = new Error(
            'new row for relation "user_bank_account" violates check constraint "chk_user_bank_account_encrypted_format"',
          ) as Error & { code?: string };
          chkErr.code = '23514';
          return Promise.reject(chkErr);
        }

        if (
          state.bankAccounts.some(
            (ba) =>
              ba.user_id === userId &&
              ba.bank_bin === bankBin &&
              ba.account_number_hash === accountNumberHash &&
              ba.disabled_at === null,
          )
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_user_bank_account_active_dedupe"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        if (
          idempotencyKey &&
          state.bankAccounts.some(
            (ba) =>
              ba.user_id === userId && ba.idempotency_key === idempotencyKey,
          )
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_user_bank_account_user_idem"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        const row: SimUserBankAccountRow = {
          id,
          user_id: userId,
          bank_bin: bankBin,
          bank_name: bankName,
          account_name: accountName,
          account_number_encrypted: accountNumberEncrypted,
          account_number_hash: accountNumberHash,
          account_last4: accountLast4,
          masked_account: maskedAccount,
          is_verified: false,
          verification_status: 'UNVERIFIED',
          verified_at: null,
          status: 'ACTIVE',
          disabled_at: null,
          disable_reason: null,
          idempotency_key: idempotencyKey,
          audit_metadata: auditMetadata,
          created_at: now,
          updated_at: now,
        };
        state.bankAccounts.push(row);
        return Promise.resolve([
          {
            ...row,
            bank_bin: String(row.bank_bin),
            audit_metadata: { ...row.audit_metadata },
          },
        ]);
      }

      if (normalized.startsWith('UPDATE user_bank_account')) {
        const id = String(params[0]);
        const userId = Number(params[1]);
        const now =
          params[2] instanceof Date
            ? params[2]
            : new Date(String(params[2] ?? Date.now()));
        const disableReason =
          params[3] !== null && params[3] !== undefined
            ? String(params[3])
            : null;
        const found = state.bankAccounts.find(
          (ba) => ba.id === id && ba.user_id === userId,
        );
        if (!found) {
          return Promise.resolve([]);
        }
        found.status = 'DISABLED';
        if (!found.disabled_at) {
          found.disabled_at = now;
        }
        if (disableReason) {
          found.disable_reason = disableReason;
        }
        found.updated_at = now;
        return Promise.resolve([
          {
            ...found,
            bank_bin: String(found.bank_bin),
            audit_metadata: { ...found.audit_metadata },
          },
        ]);
      }

      // --- coin_reservation & coin_withdrawal_request (Prompt 28 & 29) ---
      if (
        normalized.startsWith(
          'UPDATE user_wallet SET locked_coin = locked_coin + $2',
        )
      ) {
        const userId = Number(params[0]);
        const lockAmount = Number(params[1]);
        const row = state.wallets.get(userId);
        if (!row) {
          return Promise.resolve([]);
        }
        const currentLocked = row.locked_coin ?? 0;
        const currentAvailable = row.coin_balance - currentLocked;
        if (lockAmount <= 0 || currentAvailable < lockAmount) {
          return Promise.resolve([]);
        }
        row.locked_coin = currentLocked + lockAmount;
        row.available_coin = row.coin_balance - row.locked_coin;
        return Promise.resolve([
          {
            coin_balance: row.coin_balance,
            locked_coin: row.locked_coin,
            available_coin: row.available_coin,
          },
        ]);
      }

      if (
        normalized.startsWith(
          'UPDATE user_wallet SET locked_coin = locked_coin - $2',
        )
      ) {
        const userId = Number(params[0]);
        const unlockAmount = Number(params[1]);
        const row = state.wallets.get(userId);
        if (!row) {
          return Promise.resolve([]);
        }
        const currentLocked = row.locked_coin ?? 0;
        if (unlockAmount <= 0 || currentLocked < unlockAmount) {
          return Promise.resolve([]);
        }
        row.locked_coin = currentLocked - unlockAmount;
        row.available_coin = row.coin_balance - row.locked_coin;
        return Promise.resolve([
          {
            coin_balance: row.coin_balance,
            locked_coin: row.locked_coin,
            available_coin: row.available_coin,
          },
        ]);
      }

      if (
        normalized.startsWith(
          'UPDATE user_wallet SET coin_balance = coin_balance - $2, locked_coin = locked_coin - $2',
        )
      ) {
        const userId = Number(params[0]);
        const captureAmount = Number(params[1]);
        const row = state.wallets.get(userId);
        if (!row) {
          return Promise.resolve([]);
        }
        const currentLocked = row.locked_coin ?? 0;
        if (
          captureAmount <= 0 ||
          currentLocked < captureAmount ||
          row.coin_balance < captureAmount
        ) {
          return Promise.resolve([]);
        }
        row.coin_balance -= captureAmount;
        row.locked_coin = currentLocked - captureAmount;
        row.available_coin = row.coin_balance - row.locked_coin;
        return Promise.resolve([
          {
            coin_balance: row.coin_balance,
            locked_coin: row.locked_coin,
            available_coin: row.available_coin,
          },
        ]);
      }

      if (normalized.startsWith('INSERT INTO coin_reservation')) {
        const id = String(params[0]);
        const userId = Number(params[1]);
        const amount = Number(params[2]);
        const refId =
          params[3] !== null && params[3] !== undefined
            ? String(params[3])
            : null;
        const idempotencyKey = String(params[4]);
        const requestFingerprint =
          params[5] !== null && params[5] !== undefined
            ? String(params[5])
            : null;
        const now =
          params[6] instanceof Date
            ? params[6]
            : new Date(String(params[6] ?? Date.now()));

        if (
          state.coinReservations.some(
            (r) => r.idempotency_key === idempotencyKey,
          )
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_coin_reservation_idempotency_key"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        const row: SimCoinReservationRow = {
          id,
          user_id: userId,
          amount,
          status: 'ACTIVE',
          purpose: 'COIN_WITHDRAWAL',
          ref_type: 'WITHDRAWAL_REQUEST',
          ref_id: refId,
          idempotency_key: idempotencyKey,
          request_fingerprint: requestFingerprint,
          capture_ledger_id: null,
          expires_at: null,
          captured_at: null,
          released_at: null,
          version: 1,
          created_at: now,
          updated_at: now,
        };
        state.coinReservations.push(row);
        return Promise.resolve([{ ...row }]);
      }

      if (normalized.startsWith('UPDATE coin_reservation')) {
        const id = String(params[0]);
        if (normalized.includes('SET status = $2 WHERE id = $1')) {
          const target = state.coinReservations.find((r) => r.id === id);
          if (!target) {
            return Promise.resolve([]);
          }
          target.status = String(params[1]);
          target.version += 1;
          target.updated_at = new Date();
          return Promise.resolve([{ ...target }]);
        }
        const found = state.coinReservations.find(
          (r) => r.id === id && r.status === 'ACTIVE',
        );
        if (!found) {
          return Promise.resolve([]);
        }
        if (normalized.includes("SET status = 'RELEASED'")) {
          const now =
            params[1] instanceof Date
              ? params[1]
              : new Date(String(params[1] ?? Date.now()));
          found.status = 'RELEASED';
          found.released_at = now;
          found.version += 1;
          found.updated_at = now;
          return Promise.resolve([{ ...found }]);
        }
        if (normalized.includes("SET status = 'CAPTURED'")) {
          const captureLedgerId =
            params[1] !== null && params[1] !== undefined
              ? String(params[1])
              : null;
          const now =
            params[2] instanceof Date
              ? params[2]
              : new Date(String(params[2] ?? Date.now()));
          found.status = 'CAPTURED';
          found.capture_ledger_id = captureLedgerId;
          found.captured_at = now;
          found.version += 1;
          found.updated_at = now;
          return Promise.resolve([{ ...found }]);
        }
        return Promise.resolve([]);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM coin_reservation')
      ) {
        if (normalized.includes('WHERE id = $1')) {
          const id = String(params[0]);
          const found = state.coinReservations.find((r) => r.id === id);
          return Promise.resolve(found ? [{ ...found }] : []);
        }
        if (normalized.includes('WHERE user_id = $1')) {
          const userId = Number(params[0]);
          return Promise.resolve(
            state.coinReservations
              .filter((r) => r.user_id === userId)
              .map((r) => ({ ...r })),
          );
        }
        return Promise.resolve(state.coinReservations.map((r) => ({ ...r })));
      }

      if (
        normalized.includes(
          'SELECT COALESCE(SUM(cwr.coin_amount), 0)::bigint AS committed_coins FROM coin_withdrawal_request cwr',
        )
      ) {
        const userId = Number(params[0]);
        const activeStatuses = new Set([
          'PENDING',
          'APPROVED',
          'PROCESSING_PAYOUT',
          'PAID',
        ]);
        const sum = state.withdrawalRequests
          .filter((w) => w.user_id === userId && activeStatuses.has(w.status))
          .reduce((acc, w) => acc + Number(w.coin_amount), 0);
        return Promise.resolve([{ committed_coins: sum }]);
      }

      if (
        normalized.includes('AS total_coin_today') &&
        normalized.includes('AS count_today') &&
        normalized.includes('FROM coin_withdrawal_request cwr')
      ) {
        const userId = Number(params[0]);
        const dayStartUtc =
          params[1] instanceof Date
            ? params[1]
            : new Date(String(params[1] ?? 0));
        const excludedStatuses = new Set([
          'REJECTED',
          'AUTO_REJECTED',
          'FAILED',
          'CANCELLED',
        ]);
        const userRows = state.withdrawalRequests.filter(
          (w) => w.user_id === userId,
        );
        const todayActive = userRows.filter(
          (w) =>
            w.created_at.getTime() >= dayStartUtc.getTime() &&
            !excludedStatuses.has(w.status),
        );
        const totalCoinToday = todayActive.reduce(
          (acc, w) => acc + Number(w.coin_amount),
          0,
        );
        const lastCreatedAt =
          userRows.length > 0
            ? new Date(Math.max(...userRows.map((w) => w.created_at.getTime())))
            : null;
        return Promise.resolve([
          {
            total_coin_today: totalCoinToday,
            count_today: todayActive.length,
            last_created_at: lastCreatedAt,
          },
        ]);
      }

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS total FROM coin_withdrawal_request cwr',
        )
      ) {
        if (normalized.includes('WHERE ($1::varchar IS NULL OR cwr.status')) {
          const statusFilter =
            params[0] !== null && params[0] !== undefined
              ? String(params[0])
              : null;
          const userIdFilter =
            params[1] !== null && params[1] !== undefined
              ? Number(params[1])
              : null;
          const searchFilter =
            params[2] !== null && params[2] !== undefined
              ? String(params[2]).toLowerCase()
              : null;
          const count = state.withdrawalRequests.filter((w) => {
            if (statusFilter !== null && w.status !== statusFilter) {
              return false;
            }
            if (userIdFilter !== null && w.user_id !== userIdFilter) {
              return false;
            }
            if (searchFilter !== null) {
              const idMatch = w.id.toLowerCase().includes(searchFilter);
              const refMatch = (w.bank_transfer_reference ?? '')
                .toLowerCase()
                .includes(searchFilter);
              if (!idMatch && !refMatch) {
                return false;
              }
            }
            return true;
          }).length;
          return Promise.resolve([{ total: count }]);
        }

        const userId = Number(params[0]);
        const statusFilter =
          params[1] !== null && params[1] !== undefined
            ? String(params[1])
            : null;
        const count = state.withdrawalRequests.filter(
          (w) =>
            w.user_id === userId &&
            (statusFilter === null || w.status === statusFilter),
        ).length;
        return Promise.resolve([{ total: count }]);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM coin_withdrawal_request')
      ) {
        if (
          normalized.includes("WHERE cwr.status = 'PENDING'") &&
          normalized.includes('cwr.pending_expire_at')
        ) {
          const now =
            params[0] instanceof Date
              ? params[0]
              : new Date(String(params[0] ?? Date.now()));
          const cutoffAt =
            params[1] instanceof Date
              ? params[1]
              : params[1] !== null && params[1] !== undefined
                ? new Date(String(params[1]))
                : null;
          const limit = Number(params[2] ?? 50);
          const rows = state.withdrawalRequests
            .filter((w) => {
              if (w.status !== 'PENDING') {
                return false;
              }
              if (
                w.pending_expire_at !== null &&
                w.pending_expire_at.getTime() <= now.getTime()
              ) {
                return true;
              }
              if (
                w.pending_expire_at === null &&
                cutoffAt !== null &&
                w.created_at.getTime() <= cutoffAt.getTime()
              ) {
                return true;
              }
              return false;
            })
            .slice()
            .sort(
              (a, b) =>
                a.created_at.getTime() - b.created_at.getTime() ||
                a.id.localeCompare(b.id),
            )
            .slice(0, limit)
            .map((w) => ({
              ...w,
              bank_account_snapshot: { ...w.bank_account_snapshot },
              quote_snapshot: { ...w.quote_snapshot },
              payout_evidence: w.payout_evidence
                ? { ...w.payout_evidence }
                : null,
              timeline: w.timeline.map((t) => ({ ...t })),
            }));
          return Promise.resolve(rows);
        }

        if (
          normalized.includes('WHERE user_id = $1 AND idempotency_key = $2')
        ) {
          const userId = Number(params[0]);
          const idemKey = String(params[1]);
          const found = state.withdrawalRequests.find(
            (w) => w.user_id === userId && w.idempotency_key === idemKey,
          );
          return Promise.resolve(
            found
              ? [
                  {
                    ...found,
                    bank_account_snapshot: { ...found.bank_account_snapshot },
                    quote_snapshot: { ...found.quote_snapshot },
                    payout_evidence: found.payout_evidence
                      ? { ...found.payout_evidence }
                      : null,
                    timeline: found.timeline.map((t) => ({ ...t })),
                  },
                ]
              : [],
          );
        }

        if (normalized.includes('WHERE quote_id = $1')) {
          const quoteId = String(params[0]);
          const found = state.withdrawalRequests.find(
            (w) => w.quote_id === quoteId,
          );
          return Promise.resolve(
            found
              ? [
                  {
                    ...found,
                    bank_account_snapshot: { ...found.bank_account_snapshot },
                    quote_snapshot: { ...found.quote_snapshot },
                    payout_evidence: found.payout_evidence
                      ? { ...found.payout_evidence }
                      : null,
                    timeline: found.timeline.map((t) => ({ ...t })),
                  },
                ]
              : [],
          );
        }

        if (normalized.includes('WHERE bank_transfer_reference = $1')) {
          const transferRef = String(params[0]);
          const found = state.withdrawalRequests.find(
            (w) => w.bank_transfer_reference === transferRef,
          );
          return Promise.resolve(
            found
              ? [
                  {
                    ...found,
                    bank_account_snapshot: { ...found.bank_account_snapshot },
                    quote_snapshot: { ...found.quote_snapshot },
                    payout_evidence: found.payout_evidence
                      ? { ...found.payout_evidence }
                      : null,
                    timeline: found.timeline.map((t) => ({ ...t })),
                  },
                ]
              : [],
          );
        }

        if (normalized.includes('WHERE id = $1')) {
          const id = String(params[0]);
          const found = state.withdrawalRequests.find((w) => w.id === id);
          return Promise.resolve(
            found
              ? [
                  {
                    ...found,
                    bank_account_snapshot: { ...found.bank_account_snapshot },
                    quote_snapshot: { ...found.quote_snapshot },
                    payout_evidence: found.payout_evidence
                      ? { ...found.payout_evidence }
                      : null,
                    timeline: found.timeline.map((t) => ({ ...t })),
                  },
                ]
              : [],
          );
        }

        if (normalized.includes('WHERE ($1::varchar IS NULL OR cwr.status')) {
          const statusFilter =
            params[0] !== null && params[0] !== undefined
              ? String(params[0])
              : null;
          const userIdFilter =
            params[1] !== null && params[1] !== undefined
              ? Number(params[1])
              : null;
          const searchFilter =
            params[2] !== null && params[2] !== undefined
              ? String(params[2]).toLowerCase()
              : null;
          const limit = Number(params[3] ?? 20);
          const offset = Number(params[4] ?? 0);
          const rows = state.withdrawalRequests
            .filter((w) => {
              if (statusFilter !== null && w.status !== statusFilter) {
                return false;
              }
              if (userIdFilter !== null && w.user_id !== userIdFilter) {
                return false;
              }
              if (searchFilter !== null) {
                const idMatch = w.id.toLowerCase().includes(searchFilter);
                const refMatch = (w.bank_transfer_reference ?? '')
                  .toLowerCase()
                  .includes(searchFilter);
                if (!idMatch && !refMatch) {
                  return false;
                }
              }
              return true;
            })
            .slice()
            .sort(
              (a, b) =>
                b.created_at.getTime() - a.created_at.getTime() ||
                b.id.localeCompare(a.id),
            )
            .slice(offset, offset + limit)
            .map((w) => ({
              ...w,
              bank_account_snapshot: { ...w.bank_account_snapshot },
              quote_snapshot: { ...w.quote_snapshot },
              payout_evidence: w.payout_evidence
                ? { ...w.payout_evidence }
                : null,
              timeline: w.timeline.map((t) => ({ ...t })),
            }));
          return Promise.resolve(rows);
        }

        const userId = Number(params[0]);
        const statusFilter =
          params[1] !== null && params[1] !== undefined
            ? String(params[1])
            : null;
        const limit = Number(params[2] ?? 20);
        const offset = Number(params[3] ?? 0);
        const rows = state.withdrawalRequests
          .filter(
            (w) =>
              w.user_id === userId &&
              (statusFilter === null || w.status === statusFilter),
          )
          .slice()
          .sort(
            (a, b) =>
              b.created_at.getTime() - a.created_at.getTime() ||
              b.id.localeCompare(a.id),
          )
          .slice(offset, offset + limit)
          .map((w) => ({
            ...w,
            bank_account_snapshot: { ...w.bank_account_snapshot },
            quote_snapshot: { ...w.quote_snapshot },
            payout_evidence: w.payout_evidence
              ? { ...w.payout_evidence }
              : null,
            timeline: w.timeline.map((t) => ({ ...t })),
          }));
        return Promise.resolve(rows);
      }

      if (normalized.startsWith('INSERT INTO coin_withdrawal_request')) {
        const id = String(params[0]);
        const userId = Number(params[1]);
        const quoteId = String(params[2]);
        const bankAccountId = String(params[3]);
        const reservationId = String(params[4]);
        const coinAmount = Number(params[5]);
        const rateVersion = Number(params[6]);
        const coinUnit = Number(params[7]);
        const vndUnit = Number(params[8]);
        const grossVnd = Number(params[9]);
        const feeVnd = Number(params[10]);
        const netVnd = Number(params[11]);
        const bankAccountSnapshot =
          typeof params[12] === 'string'
            ? (JSON.parse(params[12]) as Record<string, unknown>)
            : ((params[12] as Record<string, unknown> | null) ?? {});
        const quoteSnapshot =
          typeof params[13] === 'string'
            ? (JSON.parse(params[13]) as Record<string, unknown>)
            : ((params[13] as Record<string, unknown> | null) ?? {});
        const timeline =
          typeof params[14] === 'string'
            ? (JSON.parse(params[14]) as Array<Record<string, unknown>>)
            : Array.isArray(params[14])
              ? (params[14] as Array<Record<string, unknown>>)
              : [];
        const pendingExpireAt =
          params[15] instanceof Date
            ? params[15]
            : params[15] !== null && params[15] !== undefined
              ? new Date(String(params[15]))
              : null;
        const idempotencyKey =
          params[16] !== null && params[16] !== undefined
            ? String(params[16])
            : null;
        const requestFingerprint =
          params[17] !== null && params[17] !== undefined
            ? String(params[17])
            : null;
        const now =
          params[18] instanceof Date
            ? params[18]
            : new Date(String(params[18] ?? Date.now()));

        if (state.withdrawalRequests.some((w) => w.quote_id === quoteId)) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_coin_withdrawal_request_quote"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        if (
          idempotencyKey &&
          state.withdrawalRequests.some(
            (w) => w.user_id === userId && w.idempotency_key === idempotencyKey,
          )
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_coin_withdrawal_request_user_idem"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        const row: SimCoinWithdrawalRequestRow = {
          id,
          user_id: userId,
          quote_id: quoteId,
          bank_account_id: bankAccountId,
          reservation_id: reservationId,
          coin_amount: coinAmount,
          rate_version: rateVersion,
          coin_unit: coinUnit,
          vnd_unit: vndUnit,
          gross_vnd: grossVnd,
          fee_vnd: feeVnd,
          net_vnd: netVnd,
          status: 'PENDING',
          bank_account_snapshot: bankAccountSnapshot,
          quote_snapshot: quoteSnapshot,
          timeline,
          reject_reason: null,
          reviewed_by_admin_id: null,
          reviewed_at: null,
          completed_at: null,
          paid_at: null,
          pending_expire_at: pendingExpireAt,
          bank_transfer_reference: null,
          payout_evidence: null,
          capture_ledger_id: null,
          idempotency_key: idempotencyKey,
          request_fingerprint: requestFingerprint,
          version: 1,
          created_at: now,
          updated_at: now,
        };
        state.withdrawalRequests.push(row);
        return Promise.resolve([
          {
            ...row,
            bank_account_snapshot: { ...row.bank_account_snapshot },
            quote_snapshot: { ...row.quote_snapshot },
            timeline: row.timeline.map((t) => ({ ...t })),
          },
        ]);
      }

      if (normalized.startsWith('UPDATE coin_withdrawal_request')) {
        if (
          normalized.includes('WHERE id = $1 AND status = $2 AND version = $3')
        ) {
          const id = String(params[0]);
          const fromStatus = String(params[1]);
          const expectedVersion = Number(params[2]);
          const toStatus = String(params[3]);
          const timeline =
            typeof params[4] === 'string'
              ? (JSON.parse(params[4]) as Array<Record<string, unknown>>)
              : Array.isArray(params[4])
                ? (params[4] as Array<Record<string, unknown>>)
                : [];
          const rejectReason =
            params[5] !== null && params[5] !== undefined
              ? String(params[5])
              : null;
          const reviewedByAdminId =
            params[6] !== null && params[6] !== undefined
              ? Number(params[6])
              : null;
          const reviewedAt =
            params[7] instanceof Date
              ? params[7]
              : params[7]
                ? new Date(String(params[7]))
                : null;
          const completedAt =
            params[8] instanceof Date
              ? params[8]
              : params[8]
                ? new Date(String(params[8]))
                : null;
          const paidAt =
            params[9] instanceof Date
              ? params[9]
              : params[9]
                ? new Date(String(params[9]))
                : null;
          const bankTransferReference =
            params[10] !== null && params[10] !== undefined
              ? String(params[10])
              : null;
          const payoutEvidence =
            typeof params[11] === 'string'
              ? (JSON.parse(params[11]) as Record<string, unknown>)
              : ((params[11] as Record<string, unknown> | null) ?? null);
          const captureLedgerId =
            params[12] !== null && params[12] !== undefined
              ? String(params[12])
              : null;
          const now =
            params[13] instanceof Date
              ? params[13]
              : new Date(String(params[13] ?? Date.now()));

          const target = state.withdrawalRequests.find(
            (w) =>
              w.id === id &&
              w.status === fromStatus &&
              w.version === expectedVersion,
          );
          if (!target) {
            return Promise.resolve([]);
          }

          if (
            bankTransferReference &&
            state.withdrawalRequests.some(
              (w) =>
                w.id !== id &&
                w.bank_transfer_reference === bankTransferReference,
            )
          ) {
            const dupErr = new Error(
              'duplicate key value violates unique constraint "uq_coin_withdrawal_request_transfer_ref"',
            ) as Error & { code?: string };
            dupErr.code = '23505';
            return Promise.reject(dupErr);
          }

          target.status = toStatus;
          target.timeline = timeline;
          target.reject_reason = rejectReason;
          target.reviewed_by_admin_id = reviewedByAdminId;
          target.reviewed_at = reviewedAt;
          target.completed_at = completedAt;
          target.paid_at = paidAt;
          target.bank_transfer_reference = bankTransferReference;
          target.payout_evidence = payoutEvidence;
          target.capture_ledger_id = captureLedgerId;
          target.version += 1;
          target.updated_at = now;

          return Promise.resolve([
            {
              ...target,
              bank_account_snapshot: { ...target.bank_account_snapshot },
              quote_snapshot: { ...target.quote_snapshot },
              payout_evidence: target.payout_evidence
                ? { ...target.payout_evidence }
                : null,
              timeline: target.timeline.map((t) => ({ ...t })),
            },
          ]);
        }

        if (normalized.includes('SET pending_expire_at = $2')) {
          const id = String(params[0]);
          const target = state.withdrawalRequests.find((w) => w.id === id);
          if (!target) {
            return Promise.resolve([]);
          }
          target.pending_expire_at =
            params[1] instanceof Date
              ? params[1]
              : params[1] !== null && params[1] !== undefined
                ? new Date(String(params[1]))
                : null;
          if (
            normalized.includes('created_at = $3') &&
            params[2] !== undefined
          ) {
            target.created_at =
              params[2] instanceof Date
                ? params[2]
                : new Date(String(params[2]));
          }
          return Promise.resolve([{ ...target }]);
        }

        if (normalized.includes('SET pending_expire_at = $2')) {
          const id = String(params[0]);
          const target = state.withdrawalRequests.find((w) => w.id === id);
          if (!target) {
            return Promise.resolve([]);
          }
          target.pending_expire_at =
            params[1] instanceof Date
              ? params[1]
              : params[1] !== null && params[1] !== undefined
                ? new Date(String(params[1]))
                : null;
          if (
            normalized.includes('created_at = $3') &&
            params[2] !== undefined
          ) {
            target.created_at =
              params[2] instanceof Date
                ? params[2]
                : new Date(String(params[2]));
          }
          return Promise.resolve([{ ...target }]);
        }

        return Promise.resolve([]);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM withdrawal_auto_reject_job_lease')
      ) {
        const jobName = String(params[0]);
        const found = state.withdrawalAutoRejectJobLeases.find(
          (l) => l.job_name === jobName,
        );
        return Promise.resolve(found ? [{ ...found }] : []);
      }

      if (
        normalized.startsWith('INSERT INTO withdrawal_auto_reject_job_lease')
      ) {
        const jobName = String(params[0]);
        const workerId = String(params[1]);
        const leaseUntil =
          params[2] instanceof Date
            ? params[2]
            : new Date(String(params[2] ?? Date.now()));
        const now =
          params[3] instanceof Date
            ? params[3]
            : new Date(String(params[3] ?? Date.now()));
        const existing = state.withdrawalAutoRejectJobLeases.find(
          (l) => l.job_name === jobName,
        );
        if (existing) {
          return Promise.resolve([]);
        }
        const row: SimWithdrawalAutoRejectJobLeaseRow = {
          job_name: jobName,
          worker_id: workerId,
          lease_until: leaseUntil,
          last_run_at: now,
          last_updated_count: 0,
          last_error_count: 0,
          version: 1,
          updated_at: now,
        };
        state.withdrawalAutoRejectJobLeases.push(row);
        return Promise.resolve([
          { job_name: row.job_name, worker_id: row.worker_id },
        ]);
      }

      if (normalized.startsWith('UPDATE withdrawal_auto_reject_job_lease')) {
        if (normalized.includes('WHERE job_name = $1 AND version = $5')) {
          const jobName = String(params[0]);
          const workerId = String(params[1]);
          const leaseUntil =
            params[2] instanceof Date
              ? params[2]
              : new Date(String(params[2] ?? Date.now()));
          const now =
            params[3] instanceof Date
              ? params[3]
              : new Date(String(params[3] ?? Date.now()));
          const expectedVersion = Number(params[4]);
          const target = state.withdrawalAutoRejectJobLeases.find(
            (l) => l.job_name === jobName && l.version === expectedVersion,
          );
          if (!target) {
            return Promise.resolve([]);
          }
          target.worker_id = workerId;
          target.lease_until = leaseUntil;
          target.last_run_at = now;
          target.version += 1;
          target.updated_at = now;
          return Promise.resolve([
            { job_name: target.job_name, worker_id: target.worker_id },
          ]);
        }

        if (normalized.includes('WHERE job_name = $1 AND worker_id = $2')) {
          const jobName = String(params[0]);
          const workerId = String(params[1]);
          const now =
            params[2] instanceof Date
              ? params[2]
              : new Date(String(params[2] ?? Date.now()));
          const updatedCount = Number(params[3] ?? 0);
          const errorCount = Number(params[4] ?? 0);
          const target = state.withdrawalAutoRejectJobLeases.find(
            (l) => l.job_name === jobName && l.worker_id === workerId,
          );
          if (!target) {
            return Promise.resolve([]);
          }
          target.lease_until = now;
          target.last_run_at = now;
          target.last_updated_count = updatedCount;
          target.last_error_count = errorCount;
          target.version += 1;
          target.updated_at = now;
          return Promise.resolve([{ ...target }]);
        }

        return Promise.resolve([]);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM coin_payout_transaction')
      ) {
        if (normalized.includes('WHERE withdrawal_id = $1')) {
          const withdrawalId = String(params[0]);
          const rows = state.payoutTransactions
            .filter((pt) => pt.withdrawal_id === withdrawalId)
            .slice()
            .sort(
              (a, b) =>
                b.created_at.getTime() - a.created_at.getTime() ||
                b.id.localeCompare(a.id),
            );
          return Promise.resolve(
            rows[0]
              ? [
                  {
                    ...rows[0],
                    beneficiary_snapshot: { ...rows[0].beneficiary_snapshot },
                    provider_payload: rows[0].provider_payload
                      ? { ...rows[0].provider_payload }
                      : null,
                  },
                ]
              : [],
          );
        }
        return Promise.resolve(
          state.payoutTransactions.map((pt) => ({
            ...pt,
            beneficiary_snapshot: { ...pt.beneficiary_snapshot },
            provider_payload: pt.provider_payload
              ? { ...pt.provider_payload }
              : null,
          })),
        );
      }

      if (normalized.startsWith('INSERT INTO coin_payout_transaction')) {
        const id = String(params[0]);
        const withdrawalId = String(params[1]);
        const userId = Number(params[2]);
        const provider = String(params[3]);
        const providerTxId =
          params[4] !== null && params[4] !== undefined
            ? String(params[4])
            : null;
        const amountVnd = Number(params[5]);
        const status = String(params[6]);
        const beneficiarySnapshot =
          typeof params[7] === 'string'
            ? (JSON.parse(params[7]) as Record<string, unknown>)
            : ((params[7] as Record<string, unknown> | null) ?? {});
        const providerPayload =
          typeof params[8] === 'string'
            ? (JSON.parse(params[8]) as Record<string, unknown>)
            : ((params[8] as Record<string, unknown> | null) ?? null);
        const errorCode =
          params[9] !== null && params[9] !== undefined
            ? String(params[9])
            : null;
        const errorMessage =
          params[10] !== null && params[10] !== undefined
            ? String(params[10])
            : null;
        const idempotencyKey =
          params[11] !== null && params[11] !== undefined
            ? String(params[11])
            : null;
        const initiatedAt =
          params[12] instanceof Date
            ? params[12]
            : params[12]
              ? new Date(String(params[12]))
              : null;
        const completedAt =
          params[13] instanceof Date
            ? params[13]
            : params[13]
              ? new Date(String(params[13]))
              : null;
        const now =
          params[14] instanceof Date
            ? params[14]
            : new Date(String(params[14] ?? Date.now()));

        if (
          providerTxId &&
          state.payoutTransactions.some(
            (pt) => pt.provider_tx_id === providerTxId,
          )
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_coin_payout_transaction_provider_tx"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        const row: SimCoinPayoutTransactionRow = {
          id,
          withdrawal_id: withdrawalId,
          user_id: userId,
          provider,
          provider_tx_id: providerTxId,
          amount_vnd: amountVnd,
          status,
          beneficiary_snapshot: beneficiarySnapshot,
          provider_payload: providerPayload,
          error_code: errorCode,
          error_message: errorMessage,
          idempotency_key: idempotencyKey,
          initiated_at: initiatedAt,
          completed_at: completedAt,
          created_at: now,
          updated_at: now,
        };
        state.payoutTransactions.push(row);
        return Promise.resolve([
          {
            ...row,
            beneficiary_snapshot: { ...row.beneficiary_snapshot },
            provider_payload: row.provider_payload
              ? { ...row.provider_payload }
              : null,
          },
        ]);
      }

      if (normalized.startsWith('UPDATE coin_payout_transaction')) {
        const id = String(params[0]);
        const target = state.payoutTransactions.find((pt) => pt.id === id);
        if (!target) {
          return Promise.resolve([]);
        }
        const provider = String(params[1]);
        const providerTxId =
          params[2] !== null && params[2] !== undefined
            ? String(params[2])
            : null;
        const status = String(params[3]);
        const beneficiarySnapshot =
          typeof params[4] === 'string'
            ? (JSON.parse(params[4]) as Record<string, unknown>)
            : ((params[4] as Record<string, unknown> | null) ?? {});
        const providerPayload =
          typeof params[5] === 'string'
            ? (JSON.parse(params[5]) as Record<string, unknown>)
            : ((params[5] as Record<string, unknown> | null) ?? null);
        const errorCode =
          params[6] !== null && params[6] !== undefined
            ? String(params[6])
            : null;
        const errorMessage =
          params[7] !== null && params[7] !== undefined
            ? String(params[7])
            : null;
        const completedAt =
          params[8] instanceof Date
            ? params[8]
            : params[8]
              ? new Date(String(params[8]))
              : null;
        const now =
          params[9] instanceof Date
            ? params[9]
            : new Date(String(params[9] ?? Date.now()));

        if (
          providerTxId &&
          state.payoutTransactions.some(
            (pt) => pt.id !== id && pt.provider_tx_id === providerTxId,
          )
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_coin_payout_transaction_provider_tx"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        target.provider = provider;
        target.provider_tx_id = providerTxId;
        target.status = status;
        target.beneficiary_snapshot = beneficiarySnapshot;
        target.provider_payload = providerPayload;
        target.error_code = errorCode;
        target.error_message = errorMessage;
        target.completed_at = completedAt;
        target.updated_at = now;

        return Promise.resolve([
          {
            ...target,
            beneficiary_snapshot: { ...target.beneficiary_snapshot },
            provider_payload: target.provider_payload
              ? { ...target.provider_payload }
              : null,
          },
        ]);
      }

      if (
        normalized.startsWith('SELECT COUNT(*)::int AS total FROM voucher v')
      ) {
        if (normalized.includes("WHERE v.status = 'ACTIVE'")) {
          const now =
            params[0] instanceof Date
              ? params[0]
              : new Date(String(params[0] ?? Date.now()));
          const includeOutOfStock = Boolean(params[1]);
          const sourceTypeFilter =
            params[2] !== null && params[2] !== undefined
              ? String(params[2])
              : null;
          const maxCostCoinFilter =
            params[3] !== null && params[3] !== undefined
              ? Number(params[3])
              : null;
          const searchFilter =
            params[4] !== null && params[4] !== undefined
              ? String(params[4]).toLowerCase()
              : null;

          const count = state.vouchers.filter((v) => {
            if (v.status !== 'ACTIVE') {
              return false;
            }
            if (
              v.valid_from.getTime() > now.getTime() ||
              v.valid_until.getTime() <= now.getTime()
            ) {
              return false;
            }
            if (!includeOutOfStock && v.available_quantity <= 0) {
              return false;
            }
            if (
              sourceTypeFilter !== null &&
              v.source_type !== sourceTypeFilter
            ) {
              return false;
            }
            if (maxCostCoinFilter !== null && v.cost_coin > maxCostCoinFilter) {
              return false;
            }
            if (searchFilter !== null) {
              const titleMatch = v.title.toLowerCase().includes(searchFilter);
              const prefixMatch = v.code_prefix
                .toLowerCase()
                .includes(searchFilter);
              const partnerMatch = (v.partner_name ?? '')
                .toLowerCase()
                .includes(searchFilter);
              if (!titleMatch && !prefixMatch && !partnerMatch) {
                return false;
              }
            }
            return true;
          }).length;
          return Promise.resolve([{ total: count }]);
        }

        const statusFilter =
          params[0] !== null && params[0] !== undefined
            ? String(params[0])
            : null;
        const sourceTypeFilter =
          params[1] !== null && params[1] !== undefined
            ? String(params[1])
            : null;
        const searchFilter =
          params[2] !== null && params[2] !== undefined
            ? String(params[2]).toLowerCase()
            : null;
        const count = state.vouchers.filter((v) => {
          if (statusFilter !== null && v.status !== statusFilter) {
            return false;
          }
          if (sourceTypeFilter !== null && v.source_type !== sourceTypeFilter) {
            return false;
          }
          if (searchFilter !== null) {
            const titleMatch = v.title.toLowerCase().includes(searchFilter);
            const prefixMatch = v.code_prefix
              .toLowerCase()
              .includes(searchFilter);
            const partnerMatch = (v.partner_name ?? '')
              .toLowerCase()
              .includes(searchFilter);
            if (!titleMatch && !prefixMatch && !partnerMatch) {
              return false;
            }
          }
          return true;
        }).length;
        return Promise.resolve([{ total: count }]);
      }

      if (
        normalized.startsWith('SELECT') &&
        (normalized.includes('FROM voucher v') ||
          normalized.includes('FROM voucher WHERE'))
      ) {
        if (normalized.includes('WHERE UPPER(code_prefix) = UPPER($1)')) {
          const codeOrId = String(params[0] ?? '').trim();
          const codeUpper = codeOrId.toUpperCase();
          const matches = state.vouchers
            .filter(
              (v) =>
                v.code_prefix.toUpperCase() === codeUpper ||
                v.id.toLowerCase() === codeOrId.toLowerCase(),
            )
            .slice()
            .sort((a, b) => {
              const aActive = a.status === 'ACTIVE' ? 0 : 1;
              const bActive = b.status === 'ACTIVE' ? 0 : 1;
              if (aActive !== bActive) {
                return aActive - bActive;
              }
              if (b.available_quantity !== a.available_quantity) {
                return b.available_quantity - a.available_quantity;
              }
              return b.created_at.getTime() - a.created_at.getTime();
            });
          const found = matches[0];
          return Promise.resolve(
            found
              ? [
                  {
                    ...found,
                    benefit_snapshot: { ...found.benefit_snapshot },
                    conditions: { ...found.conditions },
                    audit_trail: found.audit_trail.map((a) => ({ ...a })),
                  },
                ]
              : [],
          );
        }

        if (normalized.includes("WHERE v.status = 'ACTIVE'")) {
          const now =
            params[0] instanceof Date
              ? params[0]
              : new Date(String(params[0] ?? Date.now()));
          const includeOutOfStock = Boolean(params[1]);
          const sourceTypeFilter =
            params[2] !== null && params[2] !== undefined
              ? String(params[2])
              : null;
          const maxCostCoinFilter =
            params[3] !== null && params[3] !== undefined
              ? Number(params[3])
              : null;
          const searchFilter =
            params[4] !== null && params[4] !== undefined
              ? String(params[4]).toLowerCase()
              : null;
          const limit = Number(params[5] ?? 20);
          const offset = Number(params[6] ?? 0);

          const rows = state.vouchers
            .filter((v) => {
              if (v.status !== 'ACTIVE') {
                return false;
              }
              if (
                v.valid_from.getTime() > now.getTime() ||
                v.valid_until.getTime() <= now.getTime()
              ) {
                return false;
              }
              if (!includeOutOfStock && v.available_quantity <= 0) {
                return false;
              }
              if (
                sourceTypeFilter !== null &&
                v.source_type !== sourceTypeFilter
              ) {
                return false;
              }
              if (
                maxCostCoinFilter !== null &&
                v.cost_coin > maxCostCoinFilter
              ) {
                return false;
              }
              if (searchFilter !== null) {
                const titleMatch = v.title.toLowerCase().includes(searchFilter);
                const prefixMatch = v.code_prefix
                  .toLowerCase()
                  .includes(searchFilter);
                const partnerMatch = (v.partner_name ?? '')
                  .toLowerCase()
                  .includes(searchFilter);
                if (!titleMatch && !prefixMatch && !partnerMatch) {
                  return false;
                }
              }
              return true;
            })
            .slice()
            .sort(
              (a, b) =>
                b.created_at.getTime() - a.created_at.getTime() ||
                b.id.localeCompare(a.id),
            )
            .slice(offset, offset + limit)
            .map((v) => ({
              ...v,
              benefit_snapshot: { ...v.benefit_snapshot },
              conditions: { ...v.conditions },
              audit_trail: v.audit_trail.map((a) => ({ ...a })),
            }));
          return Promise.resolve(rows);
        }

        if (normalized.includes('WHERE idempotency_key = $1')) {
          const idemKey = String(params[0]);
          const found = state.vouchers.find(
            (v) => v.idempotency_key === idemKey,
          );
          return Promise.resolve(
            found
              ? [
                  {
                    ...found,
                    benefit_snapshot: { ...found.benefit_snapshot },
                    conditions: { ...found.conditions },
                    audit_trail: found.audit_trail.map((a) => ({ ...a })),
                  },
                ]
              : [],
          );
        }

        if (normalized.includes('WHERE id = $1')) {
          const id = String(params[0]);
          const found = state.vouchers.find(
            (v) => v.id.toLowerCase() === id.toLowerCase(),
          );
          return Promise.resolve(
            found
              ? [
                  {
                    ...found,
                    benefit_snapshot: { ...found.benefit_snapshot },
                    conditions: { ...found.conditions },
                    audit_trail: found.audit_trail.map((a) => ({ ...a })),
                  },
                ]
              : [],
          );
        }

        const statusFilter =
          params[0] !== null && params[0] !== undefined
            ? String(params[0])
            : null;
        const sourceTypeFilter =
          params[1] !== null && params[1] !== undefined
            ? String(params[1])
            : null;
        const searchFilter =
          params[2] !== null && params[2] !== undefined
            ? String(params[2]).toLowerCase()
            : null;
        const limit = Number(params[3] ?? 20);
        const offset = Number(params[4] ?? 0);
        const rows = state.vouchers
          .filter((v) => {
            if (statusFilter !== null && v.status !== statusFilter) {
              return false;
            }
            if (
              sourceTypeFilter !== null &&
              v.source_type !== sourceTypeFilter
            ) {
              return false;
            }
            if (searchFilter !== null) {
              const titleMatch = v.title.toLowerCase().includes(searchFilter);
              const prefixMatch = v.code_prefix
                .toLowerCase()
                .includes(searchFilter);
              const partnerMatch = (v.partner_name ?? '')
                .toLowerCase()
                .includes(searchFilter);
              if (!titleMatch && !prefixMatch && !partnerMatch) {
                return false;
              }
            }
            return true;
          })
          .slice()
          .sort(
            (a, b) =>
              b.created_at.getTime() - a.created_at.getTime() ||
              b.id.localeCompare(a.id),
          )
          .slice(offset, offset + limit)
          .map((v) => ({
            ...v,
            benefit_snapshot: { ...v.benefit_snapshot },
            conditions: { ...v.conditions },
            audit_trail: v.audit_trail.map((a) => ({ ...a })),
          }));
        return Promise.resolve(rows);
      }

      if (normalized.startsWith('INSERT INTO voucher (')) {
        const id = String(params[0]);
        const codePrefix = String(params[1]);
        const title = String(params[2]);
        const description =
          params[3] !== null && params[3] !== undefined
            ? String(params[3])
            : null;
        const partnerName =
          params[4] !== null && params[4] !== undefined
            ? String(params[4])
            : null;
        const sourceType = String(params[5]);
        const partnerLicenseRef =
          params[6] !== null && params[6] !== undefined
            ? String(params[6])
            : null;
        const costCoin = Number(params[7]);
        const benefitSnapshot =
          typeof params[8] === 'string'
            ? (JSON.parse(params[8]) as Record<string, unknown>)
            : ((params[8] as Record<string, unknown> | null) ?? {});
        const conditions =
          typeof params[9] === 'string'
            ? (JSON.parse(params[9]) as Record<string, unknown>)
            : ((params[9] as Record<string, unknown> | null) ?? {});
        const totalQuantity = Number(params[10] ?? 0);
        const availableQuantity = Number(params[11] ?? 0);
        const maxPerUser = Number(params[12] ?? 1);
        const validFrom =
          params[13] instanceof Date
            ? params[13]
            : new Date(String(params[13]));
        const validUntil =
          params[14] instanceof Date
            ? params[14]
            : new Date(String(params[14]));
        const status = String(params[15] ?? 'DRAFT');
        const adminId =
          params[16] !== null && params[16] !== undefined
            ? Number(params[16])
            : null;
        const idempotencyKey =
          params[17] !== null && params[17] !== undefined
            ? String(params[17])
            : null;
        const auditTrail =
          typeof params[18] === 'string'
            ? (JSON.parse(params[18]) as Array<Record<string, unknown>>)
            : Array.isArray(params[18])
              ? (params[18] as Array<Record<string, unknown>>)
              : [];
        const now =
          params[19] instanceof Date
            ? params[19]
            : new Date(String(params[19] ?? Date.now()));

        if (
          idempotencyKey &&
          state.vouchers.some((v) => v.idempotency_key === idempotencyKey)
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_voucher_admin_idempotency"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        const row: SimVoucherRow = {
          id,
          code_prefix: codePrefix,
          title,
          description,
          partner_name: partnerName,
          source_type: sourceType,
          partner_license_ref: partnerLicenseRef,
          cost_coin: costCoin,
          benefit_snapshot: benefitSnapshot,
          conditions,
          total_quantity: totalQuantity,
          available_quantity: availableQuantity,
          issued_count: 0,
          redeemed_count: 0,
          max_per_user: maxPerUser,
          valid_from: validFrom,
          valid_until: validUntil,
          status,
          created_by_admin_id: adminId,
          updated_by_admin_id: adminId,
          idempotency_key: idempotencyKey,
          audit_trail: auditTrail,
          version: 1,
          created_at: now,
          updated_at: now,
        };
        state.vouchers.push(row);
        return Promise.resolve([
          {
            ...row,
            benefit_snapshot: { ...row.benefit_snapshot },
            conditions: { ...row.conditions },
            audit_trail: row.audit_trail.map((a) => ({ ...a })),
          },
        ]);
      }

      if (normalized.startsWith('UPDATE voucher ')) {
        if (
          normalized.includes('SET available_quantity = available_quantity - 1')
        ) {
          const id = String(params[0]);
          const expectedVersion = Number(params[1]);
          const now =
            params[2] instanceof Date
              ? params[2]
              : new Date(String(params[2] ?? Date.now()));
          const target = state.vouchers.find(
            (v) =>
              v.id.toLowerCase() === id.toLowerCase() &&
              v.version === expectedVersion &&
              v.available_quantity > 0,
          );
          if (!target) {
            return Promise.resolve([]);
          }
          target.available_quantity -= 1;
          target.issued_count += 1;
          target.version += 1;
          target.updated_at = now;
          return Promise.resolve([
            {
              ...target,
              benefit_snapshot: { ...target.benefit_snapshot },
              conditions: { ...target.conditions },
              audit_trail: target.audit_trail.map((a) => ({ ...a })),
            },
          ]);
        }

        if (normalized.includes('WHERE id = $1 AND version = $2')) {
          const id = String(params[0]);
          const expectedVersion = Number(params[1]);
          const target = state.vouchers.find(
            (v) => v.id === id && v.version === expectedVersion,
          );
          if (!target) {
            return Promise.resolve([]);
          }
          target.title = String(params[2]);
          target.description =
            params[3] !== null && params[3] !== undefined
              ? String(params[3])
              : null;
          target.partner_name =
            params[4] !== null && params[4] !== undefined
              ? String(params[4])
              : null;
          target.partner_license_ref =
            params[5] !== null && params[5] !== undefined
              ? String(params[5])
              : null;
          target.cost_coin = Number(params[6]);
          target.benefit_snapshot =
            typeof params[7] === 'string'
              ? (JSON.parse(params[7]) as Record<string, unknown>)
              : ((params[7] as Record<string, unknown> | null) ?? {});
          target.conditions =
            typeof params[8] === 'string'
              ? (JSON.parse(params[8]) as Record<string, unknown>)
              : ((params[8] as Record<string, unknown> | null) ?? {});
          target.total_quantity = Number(params[9]);
          target.available_quantity = Number(params[10]);
          target.max_per_user = Number(params[11]);
          target.valid_from =
            params[12] instanceof Date
              ? params[12]
              : new Date(String(params[12]));
          target.valid_until =
            params[13] instanceof Date
              ? params[13]
              : new Date(String(params[13]));
          target.status = String(params[14]);
          target.updated_by_admin_id =
            params[15] !== null && params[15] !== undefined
              ? Number(params[15])
              : null;
          target.audit_trail =
            typeof params[16] === 'string'
              ? (JSON.parse(params[16]) as Array<Record<string, unknown>>)
              : Array.isArray(params[16])
                ? (params[16] as Array<Record<string, unknown>>)
                : [];
          target.version += 1;
          target.updated_at =
            params[17] instanceof Date
              ? params[17]
              : new Date(String(params[17] ?? Date.now()));

          return Promise.resolve([
            {
              ...target,
              benefit_snapshot: { ...target.benefit_snapshot },
              conditions: { ...target.conditions },
              audit_trail: target.audit_trail.map((a) => ({ ...a })),
            },
          ]);
        }

        if (normalized.includes('SET issued_count = $2')) {
          const id = String(params[0]);
          const target = state.vouchers.find((v) => v.id === id);
          if (!target) {
            return Promise.resolve([]);
          }
          target.issued_count = Number(params[1]);
          if (params[2] !== undefined) {
            target.available_quantity = Number(params[2]);
          }
          if (params[3] !== undefined) {
            target.redeemed_count = Number(params[3]);
          }
          return Promise.resolve([{ ...target }]);
        }

        return Promise.resolve([]);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM voucher_code')
      ) {
        if (
          normalized.includes('WHERE code_fingerprint = ANY($1::varchar[])')
        ) {
          const fingerprints = Array.isArray(params[0])
            ? params[0].map((f) => String(f))
            : [];
          const fpSet = new Set(fingerprints);
          return Promise.resolve(
            state.voucherCodes
              .filter((vc) => fpSet.has(vc.code_fingerprint))
              .map((vc) => ({ ...vc })),
          );
        }
        if (
          normalized.includes("WHERE voucher_id = $1 AND status = 'AVAILABLE'")
        ) {
          const voucherId = String(params[0]);
          const available = state.voucherCodes
            .filter(
              (vc) =>
                vc.voucher_id.toLowerCase() === voucherId.toLowerCase() &&
                vc.status === 'AVAILABLE',
            )
            .slice()
            .sort(
              (a, b) =>
                a.created_at.getTime() - b.created_at.getTime() ||
                a.id.localeCompare(b.id),
            );
          return Promise.resolve(available[0] ? [{ ...available[0] }] : []);
        }
        if (normalized.includes('WHERE id = $1')) {
          const id = String(params[0]);
          const found = state.voucherCodes.find(
            (vc) => vc.id.toLowerCase() === id.toLowerCase(),
          );
          return Promise.resolve(found ? [{ ...found }] : []);
        }
        if (normalized.includes('WHERE voucher_id = $1')) {
          const voucherId = String(params[0]);
          return Promise.resolve(
            state.voucherCodes
              .filter((vc) => vc.voucher_id === voucherId)
              .map((vc) => ({ ...vc })),
          );
        }
        return Promise.resolve(state.voucherCodes.map((vc) => ({ ...vc })));
      }

      if (normalized.startsWith('UPDATE voucher_code')) {
        if (
          normalized.includes(
            "WHERE id = $1 AND status = 'AVAILABLE' AND version = $2",
          )
        ) {
          const id = String(params[0]);
          const expectedVersion = Number(params[1]);
          const userId = Number(params[2]);
          const now =
            params[3] instanceof Date
              ? params[3]
              : new Date(String(params[3] ?? Date.now()));
          const target = state.voucherCodes.find(
            (vc) =>
              vc.id.toLowerCase() === id.toLowerCase() &&
              vc.status === 'AVAILABLE' &&
              vc.version === expectedVersion,
          );
          if (!target) {
            return Promise.resolve([]);
          }
          target.status = 'ISSUED';
          target.issued_to_user_id = userId;
          target.issued_at = now;
          target.version += 1;
          target.updated_at = now;
          return Promise.resolve([{ ...target }]);
        }
        return Promise.resolve([]);
      }

      if (normalized.startsWith('INSERT INTO voucher_code')) {
        const id = String(params[0]);
        const voucherId = String(params[1]);
        const codeFingerprint = String(params[2]);
        const codeEncrypted = String(params[3]);
        const maskedCode = String(params[4]);
        const codeLast4 = String(params[5]);
        const sourceBatchRef =
          params[6] !== null && params[6] !== undefined
            ? String(params[6])
            : null;
        const importedByAdminId = Number(params[7]);
        const now =
          params[8] instanceof Date
            ? params[8]
            : new Date(String(params[8] ?? Date.now()));

        if (
          state.voucherCodes.some(
            (vc) => vc.code_fingerprint === codeFingerprint,
          )
        ) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "uq_voucher_code_fingerprint"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        const row: SimVoucherCodeRow = {
          id,
          voucher_id: voucherId,
          code_fingerprint: codeFingerprint,
          code_encrypted: codeEncrypted,
          masked_code: maskedCode,
          code_last4: codeLast4,
          source_batch_ref: sourceBatchRef,
          status: 'AVAILABLE',
          issued_to_user_id: null,
          issued_at: null,
          redeemed_at: null,
          imported_by_admin_id: importedByAdminId,
          version: 1,
          created_at: now,
          updated_at: now,
        };
        state.voucherCodes.push(row);
        return Promise.resolve([{ ...row }]);
      }

      if (
        normalized.startsWith('SELECT COUNT(*)::int AS count FROM user_voucher')
      ) {
        const userId = Number(params[0]);
        const voucherId = String(params[1] ?? '').toLowerCase();
        const count = state.userVouchers.filter(
          (uv) =>
            uv.user_id === userId &&
            uv.voucher_id.toLowerCase() === voucherId &&
            uv.status !== 'REVOKED',
        ).length;
        return Promise.resolve([{ count }]);
      }

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS total FROM user_voucher uv',
        )
      ) {
        const userId = Number(params[0]);
        const statusFilter =
          params[1] !== null && params[1] !== undefined
            ? String(params[1])
            : null;
        const voucherIdFilter =
          params[2] !== null && params[2] !== undefined
            ? String(params[2]).toLowerCase()
            : null;
        const total = state.userVouchers.filter((uv) => {
          if (uv.user_id !== userId) {
            return false;
          }
          if (statusFilter !== null && uv.status !== statusFilter) {
            return false;
          }
          if (
            voucherIdFilter !== null &&
            uv.voucher_id.toLowerCase() !== voucherIdFilter
          ) {
            return false;
          }
          return true;
        }).length;
        return Promise.resolve([{ total }]);
      }

      if (
        normalized.startsWith('SELECT') &&
        (normalized.includes('FROM user_voucher uv') ||
          normalized.includes('FROM user_voucher WHERE'))
      ) {
        if (
          normalized.includes('WHERE user_id = $1 AND idempotency_key = $2')
        ) {
          const userId = Number(params[0]);
          const idemKey = String(params[1]);
          const found = state.userVouchers.find(
            (uv) => uv.user_id === userId && uv.idempotency_key === idemKey,
          );
          return Promise.resolve(
            found
              ? [
                  {
                    ...found,
                    committed_benefit: { ...found.committed_benefit },
                    committed_conditions: { ...found.committed_conditions },
                  },
                ]
              : [],
          );
        }

        if (normalized.includes('WHERE id = $1')) {
          const id = String(params[0]).toLowerCase();
          const found = state.userVouchers.find(
            (uv) => uv.id.toLowerCase() === id,
          );
          return Promise.resolve(
            found
              ? [
                  {
                    ...found,
                    committed_benefit: { ...found.committed_benefit },
                    committed_conditions: { ...found.committed_conditions },
                  },
                ]
              : [],
          );
        }

        if (normalized.includes('WHERE user_id = $1 AND voucher_id = $2')) {
          const userId = Number(params[0]);
          const voucherId = String(params[1]).toLowerCase();
          const rows = state.userVouchers
            .filter(
              (uv) =>
                uv.user_id === userId &&
                uv.voucher_id.toLowerCase() === voucherId,
            )
            .slice()
            .sort(
              (a, b) =>
                b.created_at.getTime() - a.created_at.getTime() ||
                b.id.localeCompare(a.id),
            )
            .map((uv) => ({
              ...uv,
              committed_benefit: { ...uv.committed_benefit },
              committed_conditions: { ...uv.committed_conditions },
            }));
          return Promise.resolve(rows);
        }

        const userId = Number(params[0]);
        const statusFilter =
          params[1] !== null && params[1] !== undefined
            ? String(params[1])
            : null;
        const voucherIdFilter =
          params[2] !== null && params[2] !== undefined
            ? String(params[2]).toLowerCase()
            : null;
        const limit = Number(params[3] ?? 20);
        const offset = Number(params[4] ?? 0);

        const rows = state.userVouchers
          .filter((uv) => {
            if (uv.user_id !== userId) {
              return false;
            }
            if (statusFilter !== null && uv.status !== statusFilter) {
              return false;
            }
            if (
              voucherIdFilter !== null &&
              uv.voucher_id.toLowerCase() !== voucherIdFilter
            ) {
              return false;
            }
            return true;
          })
          .slice()
          .sort(
            (a, b) =>
              b.created_at.getTime() - a.created_at.getTime() ||
              b.id.localeCompare(a.id),
          )
          .slice(offset, offset + limit)
          .map((uv) => ({
            ...uv,
            committed_benefit: { ...uv.committed_benefit },
            committed_conditions: { ...uv.committed_conditions },
          }));
        return Promise.resolve(rows);
      }

      if (normalized.startsWith('INSERT INTO user_voucher')) {
        const id = String(params[0]);
        const userId = Number(params[1]);
        const voucherId = String(params[2]);
        const voucherCodeId = String(params[3]);
        const costCoinPaid = Number(params[4]);
        const debitLedgerId =
          params[5] !== null && params[5] !== undefined
            ? String(params[5])
            : null;
        const maskedCode = String(params[6]);
        const committedTitle = String(params[7]);
        const committedBenefit =
          typeof params[8] === 'string'
            ? (JSON.parse(params[8]) as Record<string, unknown>)
            : ((params[8] as Record<string, unknown> | null) ?? {});
        const committedConditions =
          typeof params[9] === 'string'
            ? (JSON.parse(params[9]) as Record<string, unknown>)
            : ((params[9] as Record<string, unknown> | null) ?? {});
        const validFrom =
          params[10] instanceof Date
            ? params[10]
            : new Date(String(params[10] ?? Date.now()));
        const validUntil =
          params[11] instanceof Date
            ? params[11]
            : new Date(String(params[11] ?? Date.now() + 86400_000));
        const status = String(params[12] ?? 'ISSUED');
        const now =
          params[13] instanceof Date
            ? params[13]
            : new Date(String(params[13] ?? Date.now()));
        const idempotencyKey =
          params[14] !== null && params[14] !== undefined
            ? String(params[14])
            : null;

        const row: SimUserVoucherRow = {
          id,
          user_id: userId,
          voucher_id: voucherId,
          voucher_code_id: voucherCodeId,
          cost_coin_paid: costCoinPaid,
          debit_ledger_id: debitLedgerId,
          masked_code: maskedCode,
          committed_title: committedTitle,
          committed_benefit: committedBenefit,
          committed_conditions: committedConditions,
          valid_from: validFrom,
          valid_until: validUntil,
          status,
          issued_at: now,
          redeemed_at: status === 'REDEEMED' ? now : null,
          idempotency_key: idempotencyKey,
          version: 1,
          created_at: now,
          updated_at: now,
        };
        state.userVouchers.push(row);
        return Promise.resolve([{ ...row }]);
      }

      if (normalized.startsWith('INSERT INTO voucher_redemption')) {
        const id = String(params[0]);
        const userVoucherId = String(params[1]);
        const voucherId = String(params[2]);
        const voucherCodeId = String(params[3]);
        const userId = Number(params[4]);
        const costCoin = Number(params[5]);
        const debitLedgerId =
          params[6] !== null && params[6] !== undefined
            ? String(params[6])
            : null;
        const maskedCode = String(params[7]);
        const voucherTitleSnapshot = String(params[8]);
        const benefitSnapshot =
          typeof params[9] === 'string'
            ? (JSON.parse(params[9]) as Record<string, unknown>)
            : ((params[9] as Record<string, unknown> | null) ?? {});
        const conditionsSnapshot =
          typeof params[10] === 'string'
            ? (JSON.parse(params[10]) as Record<string, unknown>)
            : ((params[10] as Record<string, unknown> | null) ?? {});
        const status = String(params[11] ?? 'ISSUED');
        const channel = String(params[12] ?? 'WALLET_EXCHANGE');
        const orderOrUsageRef =
          params[13] !== null && params[13] !== undefined
            ? String(params[13])
            : null;
        const now =
          params[14] instanceof Date
            ? params[14]
            : new Date(String(params[14] ?? Date.now()));
        const idempotencyKey =
          params[15] !== null && params[15] !== undefined
            ? String(params[15])
            : null;
        const auditMetadata =
          typeof params[16] === 'string'
            ? (JSON.parse(params[16]) as Record<string, unknown>)
            : ((params[16] as Record<string, unknown> | null) ?? {});

        const row: SimVoucherRedemptionRow = {
          id,
          user_voucher_id: userVoucherId,
          voucher_id: voucherId,
          voucher_code_id: voucherCodeId,
          user_id: userId,
          cost_coin: costCoin,
          debit_ledger_id: debitLedgerId,
          masked_code: maskedCode,
          voucher_title_snapshot: voucherTitleSnapshot,
          benefit_snapshot: benefitSnapshot,
          conditions_snapshot: conditionsSnapshot,
          status,
          channel,
          order_or_usage_ref: orderOrUsageRef,
          redeemed_at: now,
          used_at: status === 'USED' ? now : null,
          idempotency_key: idempotencyKey,
          audit_metadata: auditMetadata,
          version: 1,
          created_at: now,
          updated_at: now,
        };
        state.voucherRedemptions.push(row);
        return Promise.resolve([{ ...row }]);
      }

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS total FROM voucher_redemption vr',
        )
      ) {
        const voucherIdFilter =
          params[0] !== null && params[0] !== undefined
            ? String(params[0])
            : null;
        const userIdFilter =
          params[1] !== null && params[1] !== undefined
            ? Number(params[1])
            : null;
        const statusFilter =
          params[2] !== null && params[2] !== undefined
            ? String(params[2])
            : null;
        const searchFilter =
          params[3] !== null && params[3] !== undefined
            ? String(params[3]).toLowerCase()
            : null;

        const count = state.voucherRedemptions.filter((vr) => {
          if (voucherIdFilter !== null && vr.voucher_id !== voucherIdFilter) {
            return false;
          }
          if (userIdFilter !== null && vr.user_id !== userIdFilter) {
            return false;
          }
          if (statusFilter !== null && vr.status !== statusFilter) {
            return false;
          }
          if (searchFilter !== null) {
            const maskedMatch = vr.masked_code
              .toLowerCase()
              .includes(searchFilter);
            const titleMatch = vr.voucher_title_snapshot
              .toLowerCase()
              .includes(searchFilter);
            const refMatch = (vr.order_or_usage_ref ?? '')
              .toLowerCase()
              .includes(searchFilter);
            if (!maskedMatch && !titleMatch && !refMatch) {
              return false;
            }
          }
          return true;
        }).length;
        return Promise.resolve([{ total: count }]);
      }

      if (
        normalized.startsWith('SELECT') &&
        (normalized.includes('FROM voucher_redemption vr') ||
          normalized.includes('FROM voucher_redemption WHERE'))
      ) {
        if (normalized.includes('WHERE user_voucher_id = $1')) {
          const userVoucherId = String(params[0]).toLowerCase();
          const found = state.voucherRedemptions.find(
            (vr) => vr.user_voucher_id.toLowerCase() === userVoucherId,
          );
          return Promise.resolve(
            found
              ? [
                  {
                    ...found,
                    benefit_snapshot: { ...found.benefit_snapshot },
                    conditions_snapshot: { ...found.conditions_snapshot },
                    audit_metadata: { ...found.audit_metadata },
                  },
                ]
              : [],
          );
        }

        const voucherIdFilter =
          params[0] !== null && params[0] !== undefined
            ? String(params[0])
            : null;
        const userIdFilter =
          params[1] !== null && params[1] !== undefined
            ? Number(params[1])
            : null;
        const statusFilter =
          params[2] !== null && params[2] !== undefined
            ? String(params[2])
            : null;
        const searchFilter =
          params[3] !== null && params[3] !== undefined
            ? String(params[3]).toLowerCase()
            : null;
        const limit = Number(params[4] ?? 20);
        const offset = Number(params[5] ?? 0);

        const rows = state.voucherRedemptions
          .filter((vr) => {
            if (voucherIdFilter !== null && vr.voucher_id !== voucherIdFilter) {
              return false;
            }
            if (userIdFilter !== null && vr.user_id !== userIdFilter) {
              return false;
            }
            if (statusFilter !== null && vr.status !== statusFilter) {
              return false;
            }
            if (searchFilter !== null) {
              const maskedMatch = vr.masked_code
                .toLowerCase()
                .includes(searchFilter);
              const titleMatch = vr.voucher_title_snapshot
                .toLowerCase()
                .includes(searchFilter);
              const refMatch = (vr.order_or_usage_ref ?? '')
                .toLowerCase()
                .includes(searchFilter);
              if (!maskedMatch && !titleMatch && !refMatch) {
                return false;
              }
            }
            return true;
          })
          .slice()
          .sort(
            (a, b) =>
              b.redeemed_at.getTime() - a.redeemed_at.getTime() ||
              b.id.localeCompare(a.id),
          )
          .slice(offset, offset + limit)
          .map((vr) => ({
            ...vr,
            benefit_snapshot: { ...vr.benefit_snapshot },
            conditions_snapshot: { ...vr.conditions_snapshot },
            audit_metadata: { ...vr.audit_metadata },
          }));
        return Promise.resolve(rows);
      }

      return Promise.reject(new Error(`Unsupported test SQL: ${normalized}`));
    };

    return {
      queryRunner: { isTransactionActive: inTransaction },
      query,
    } as unknown as EntityManager;
  };

  const dataSource = {
    get manager(): EntityManager {
      return buildManager(committed, false);
    },
    transaction: async <T>(
      isolationOrWork: string | ((entityManager: EntityManager) => Promise<T>),
      maybeWork?: (entityManager: EntityManager) => Promise<T>,
    ): Promise<T> => {
      const work =
        typeof isolationOrWork === 'function' ? isolationOrWork : maybeWork!;
      let release!: () => void;
      const prev = txLock;
      txLock = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      const working = cloneState(committed);
      try {
        const result = await work(buildManager(working, true));
        committed = working;
        return result;
      } finally {
        release();
      }
    },
  };

  return dataSource as unknown as DataSource;
}

@Module({})
class TestConfigModule {}

export interface BillingTestApp {
  app: INestApplication;
  http: ResilientHttpService;
  dataSource: DataSource;
}

/**
 * Dựng app Nest giống bootstrap thật (prefix `api`, URI versioning, ValidationPipe)
 * nhưng KHÔNG cần DB: chỉ nạp các feature module/controller được chỉ định.
 */
export async function createBillingTestApp(options: {
  imports?: Array<Type<unknown> | DynamicModule>;
  controllers?: Type<unknown>[];
  env?: Record<string, string>;
  dataSource?: DataSource;
}): Promise<BillingTestApp> {
  const fakeDataSource = options.dataSource ?? createInMemoryWalletDataSource();
  const configModule: DynamicModule = {
    module: TestConfigModule,
    global: true,
    providers: [
      { provide: ConfigService, useValue: buildTestConfig(options.env) },
      { provide: DataSource, useValue: fakeDataSource },
      { provide: getDataSourceToken(), useValue: fakeDataSource },
    ],
    exports: [ConfigService, DataSource, getDataSourceToken()],
  };
  const moduleRef = await Test.createTestingModule({
    imports: [configModule, BillingHttpModule, ...(options.imports ?? [])],
    controllers: options.controllers ?? [],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api', { exclude: ['/', '/health'] });
  app.enableVersioning({ type: VersioningType.URI });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: false,
    }),
  );
  await app.init();
  enableExpressRawBodyCapture(app.getHttpAdapter());
  return {
    app,
    http: app.get(ResilientHttpService),
    dataSource: fakeDataSource,
  };
}

const jwt = new JwtService({});

export function bearer(
  payload: Record<string, unknown>,
  secret: string = TEST_JWT_SECRET,
): string {
  return `Bearer ${jwt.sign(payload, { secret, expiresIn: 900, algorithm: 'HS256' })}`;
}

export const USER_7 = { id: 7, role: { id: 2 }, sessionId: 1 };
export const ADMIN_1 = { id: 1, role: { id: 1 }, sessionId: 2 };

/** "YYYY-MM-DD HH:mm:ss" theo giờ Việt Nam (định dạng timestamp SePay/PayOS). */
export function vietnamNow(offsetSeconds = 0): string {
  return new Date(Date.now() + offsetSeconds * 1000 + 7 * 3600 * 1000)
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');
}
