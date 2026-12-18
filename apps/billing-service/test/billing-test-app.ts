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
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import { BillingHttpModule } from '../src/common/http/billing-http.module';
import { enableExpressRawBodyCapture } from '../src/common/http/raw-body.util';
import {
  SWAGGER_TAG_HEALTH,
  SWAGGER_TAG_SUBSCRIPTION,
  SWAGGER_TAG_WALLET,
} from '../src/common/swagger-tags';
import { BillingConfig } from '../src/config/billing-config.type';
import { buildAppConfig } from '../src/config/app.config';
import { buildCloudinaryConfig } from '../src/config/cloudinary.config';
import { buildDatabaseConfig } from '../src/config/database.config';
import { buildPayosConfig } from '../src/config/payos.config';
import { buildSecurityConfig } from '../src/config/security.config';
import {
  computePayosPayoutSignature,
  computePayosWebhookSignature,
} from '../src/modules/payos/payos-signer';

/**
 * Cô lập môi trường Jest khỏi các biến `BILLING_*` / `PAYOS_*` / `CLOUDINARY_*` / `VIETQR_*` nạp tự động từ `.env`
 * qua `@app/common` (`dotenv/config`), giữ nguyên các cờ opt-in chạy integration test.
 */
const PRESERVED_TEST_ENV_FLAGS = new Set([
  'BILLING_DB_FULL_E2E_TEST',
  'BILLING_MIGRATION_TEST',
  'BILLING_SMOKE_TEST',
]);
for (const key of Object.keys(process.env)) {
  if (
    (key.startsWith('BILLING_') ||
      key.startsWith('PAYOS_') ||
      key.startsWith('CLOUDINARY_') ||
      key.startsWith('VIETQR_') ||
      key.startsWith('BANK_ACCOUNT_VERIFICATION_')) &&
    !PRESERVED_TEST_ENV_FLAGS.has(key)
  ) {
    delete process.env[key];
  }
}

/** Giá trị CHỈ dùng cho test (không phải credential thật). */
if (typeof jest !== 'undefined') {
  jest.setTimeout(120000);
}

export const TEST_JWT_SECRET = 'billing-test-only-jwt-secret-0123456789ab';
export const TEST_MATCHING_TOKEN =
  'billing-test-only-matching-token-0123456789';
export const TEST_USER_SVC_TOKEN =
  'billing-test-only-user-svc-token-0123456789';
export const TEST_CATALOG_SVC_TOKEN =
  'billing-test-only-catalog-svc-token-0123456789';
export const TEST_REMINDER_SVC_TOKEN =
  'billing-test-only-reminder-svc-token-0123456789';
export const TEST_PAYOS_CLIENT_ID = 'billing-test-only-payos-client-01';
export const TEST_PAYOS_API_KEY = 'billing-test-only-payos-api-key-01';
export const TEST_PAYOS_CHECKSUM_KEY =
  'billing-test-only-payos-checksum-key-012345';
export const TEST_PAYOS_PAYOUT_CLIENT_ID =
  'billing-test-only-payos-payout-client-01';
export const TEST_PAYOS_PAYOUT_API_KEY =
  'billing-test-only-payos-payout-api-key-01';
export const TEST_PAYOS_PAYOUT_CHECKSUM_KEY =
  'billing-test-only-payos-payout-checksum-key-012345';

export function signPayosPaymentWebhookRequest(
  data: Record<string, unknown>,
  options?: {
    checksumKey?: string;
    code?: string;
    desc?: string;
    success?: boolean;
  },
): {
  body: Record<string, unknown>;
  rawBody: string;
  signature: string;
  headers: Record<string, string>;
} {
  const signature = computePayosWebhookSignature(
    options?.checksumKey ?? TEST_PAYOS_CHECKSUM_KEY,
    data,
  );
  const body: Record<string, unknown> = {
    code: options?.code ?? '00',
    desc: options?.desc ?? 'success',
    success: options?.success ?? true,
    data,
    signature,
  };
  const rawBody = JSON.stringify(body);
  return {
    body,
    rawBody,
    signature,
    headers: {
      'Content-Type': 'application/json',
    },
  };
}

export function signPayosPayoutWebhookRequest(
  data: Record<string, unknown>,
  options?: {
    checksumKey?: string;
    code?: string;
    desc?: string;
    success?: boolean;
    asHeader?: boolean;
  },
): {
  body: Record<string, unknown>;
  rawBody: string;
  signature: string;
  headers: Record<string, string>;
} {
  const checksumKey = options?.checksumKey ?? TEST_PAYOS_PAYOUT_CHECKSUM_KEY;
  const signature = computePayosPayoutSignature(checksumKey, data);
  const body: Record<string, unknown> = options?.asHeader
    ? {
        code: options?.code ?? '00',
        desc: options?.desc ?? 'success',
        success: options?.success ?? true,
        data,
      }
    : {
        code: options?.code ?? '00',
        desc: options?.desc ?? 'success',
        success: options?.success ?? true,
        data,
        signature,
      };
  const rawBody = JSON.stringify(body);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options?.asHeader ? { 'x-signature': signature } : {}),
  };
  return { body, rawBody, signature, headers };
}

export const MATCHING_SERVICE_HEADERS = {
  'x-internal-service-name': 'matching-service',
  'x-internal-service-token': TEST_MATCHING_TOKEN,
};
export const USER_SERVICE_HEADERS = {
  'x-internal-service-name': 'user-service',
  'x-internal-service-token': TEST_USER_SVC_TOKEN,
};
export const CATALOG_SERVICE_HEADERS = {
  'x-internal-service-name': 'catalog-service',
  'x-internal-service-token': TEST_CATALOG_SVC_TOKEN,
};
export const REMINDER_SERVICE_HEADERS = {
  'x-internal-service-name': 'reminder-service',
  'x-internal-service-token': TEST_REMINDER_SVC_TOKEN,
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
    BILLING_INTERNAL_SERVICE_TOKENS: [
      `matching-service:${TEST_MATCHING_TOKEN}`,
      `user-service:${TEST_USER_SVC_TOKEN}`,
      `catalog-service:${TEST_CATALOG_SVC_TOKEN}`,
      `reminder-service:${TEST_REMINDER_SVC_TOKEN}`,
    ].join(','),
    PAYOS_CHECKSUM_KEY:
      'PAYOS_CHECKSUM_KEY' in extraEnv
        ? extraEnv.PAYOS_CHECKSUM_KEY
        : TEST_PAYOS_CHECKSUM_KEY,
    PAYOS_PAYOUT_CHECKSUM_KEY:
      'PAYOS_PAYOUT_CHECKSUM_KEY' in extraEnv
        ? extraEnv.PAYOS_PAYOUT_CHECKSUM_KEY
        : TEST_PAYOS_PAYOUT_CHECKSUM_KEY,
    ...extraEnv,
  };
  return new ConfigService<BillingConfig, true>({
    app: buildAppConfig(env),
    database: buildDatabaseConfig(env),
    security: buildSecurityConfig(env),
    payos: buildPayosConfig(env),
    cloudinary: buildCloudinaryConfig(env),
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
  renewal_reminder_sent_at?: Date | null;
  renewal_reminder_for_expires_at?: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface SimPaymentTransactionRow {
  id: string;
  user_id: number;
  subscription_id: number | null;
  plan_id: number;
  order_code: string;
  payos_order_code?: number | null;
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
  event_fingerprint?: string | null;
  payload: Record<string, unknown> | null;
  signature_verified: boolean;
  status: string;
  attempts: number;
  max_attempts?: number;
  next_retry_at?: Date | null;
  locked_by?: string | null;
  locked_until?: Date | null;
  last_error: string | null;
  request_id?: string | null;
  received_at: Date;
  processed_at: Date | null;
  updated_at?: Date;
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
  max_attempts?: number;
  available_at: Date;
  next_retry_at?: Date | null;
  locked_by?: string | null;
  locked_until: Date | null;
  last_status_code?: number | null;
  failure_category?: string | null;
  last_error: string | null;
  request_id?: string | null;
  published_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface SimFailedEventQueueRow {
  id: string;
  queue_channel: string;
  source_or_destination: string;
  event_type: string;
  dedupe_key: string;
  origin_record_id: string | null;
  payload_redacted: Record<string, unknown>;
  error_code: string;
  error_message: string | null;
  http_status: number | null;
  attempts: number;
  failure_category: string;
  resolution_status: string;
  request_id: string | null;
  quarantined_at: Date;
  resolved_at: Date | null;
  resolved_by: string | null;
  resolution_note: string | null;
}

export interface SimBillingJobLockRow {
  job_name: string;
  owner_worker_id: string;
  fence_token: number;
  acquired_at: Date;
  locked_until: Date;
  last_completed_at: Date | null;
  last_status: string | null;
  metadata: Record<string, unknown>;
  updated_at: Date;
}

export interface SimBillingJobExecutionLogRow {
  id: string;
  job_name: string;
  worker_id: string;
  fence_token: number | null;
  status: string;
  started_at: Date;
  finished_at: Date | null;
  duration_ms: number | null;
  summary: Record<string, unknown>;
  error_message: string | null;
  request_id: string | null;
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
  supports_withdrawal?: boolean;
  supports_auto_renew?: boolean;
  display_order: number;
  note?: string | null;
  existing_mandate_policy?: string | null;
  version: number;
  audit_metadata: Record<string, unknown> | null;
  audit_trail?: unknown[] | null;
  verified_by: string | null;
  created_by: string | null;
  updated_by: string | null;
  deleted_at?: Date | string | null;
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
  title?: string;
  name: string;
  status: string;
  daily_free_spins: number;
  free_spin_enabled: boolean;
  paid_spin_enabled: boolean;
  paid_spin_cost_coin: number;
  daily_paid_spin_limit: number;
  expose_weights_publicly: boolean;
  slots_snapshot: unknown;
  effective_at: Date;
  published_at: Date | null;
  published_by: string | null;
  created_by_admin_id: number | null;
  updated_by_admin_id: number | null;
  published_by_admin_id: number | null;
  change_reason: string | null;
  audit_trail: Array<Record<string, unknown>>;
  deleted_at?: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface SimLuckySpinRewardRow {
  id: number;
  config_version: number;
  label?: string;
  name: string;
  reward_type: string;
  coin_amount: number;
  extra_spins: number;
  voucher_id: string | null;
  voucher_campaign_code: string | null;
  probability_weight: number;
  sort_order: number;
  is_active: boolean;
  slot_metadata: Record<string, unknown> | null;
  created_at: Date;
  updated_at: Date;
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
  reward_coin?: number | null;
  cloudinary_public_id?: string | null;
  status: string;
  version: number;
  created_by_admin_id: number | null;
  updated_by_admin_id: number | null;
  published_at: Date | null;
  paused_at: Date | null;
  unpublished_at: Date | null;
  deleted_at?: Date | null;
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

export interface SimCoinSettingsRow {
  id: number;
  version: number;
  status: string;
  checkin_enabled: boolean;
  checkin_base_coins: number;
  checkin_milestone_streak_days: number;
  checkin_milestone_coins: number;
  checkin_schedule_days: number;
  referral_enabled: boolean;
  referral_eligible_stage: string;
  referral_referrer_reward_coin: number;
  referral_referee_reward_coin: number;
  lucky_spin_free_enabled: boolean;
  lucky_spin_paid_enabled: boolean;
  lucky_spin_paid_cost_coin: number;
  lucky_spin_daily_paid_limit: number;
  effective_at: Date;
  updated_by_admin_id: number | null;
  change_reason: string | null;
  audit_metadata: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

export interface SimWithdrawalSettingsRow {
  id: number;
  version: number;
  status: string;
  enabled: boolean;
  withdrawable_policy_enabled: boolean;
  allowed_withdrawable_sources: string[];
  min_coin_amount: number;
  max_coin_amount: number;
  daily_max_coin: number;
  daily_max_count: number;
  cooldown_seconds: number;
  auto_reject_enabled: boolean;
  pending_auto_reject_after_hours: number | null;
  effective_at: Date;
  updated_by_admin_id: number | null;
  change_reason: string | null;
  audit_metadata: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

export interface SimBillingAuditLogRow {
  id: number;
  actor_type: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  request_id?: string | null;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  metadata: Record<string, unknown>;
  created_at: Date;
}

const DEFAULT_SIM_COIN_SETTINGS: SimCoinSettingsRow[] = [
  {
    id: 1,
    version: 1,
    status: 'ACTIVE',
    checkin_enabled: true,
    checkin_base_coins: 10,
    checkin_milestone_streak_days: 7,
    checkin_milestone_coins: 30,
    checkin_schedule_days: 7,
    referral_enabled: false,
    referral_eligible_stage: 'FIRST_QUALIFIED_ACTION',
    referral_referrer_reward_coin: 50,
    referral_referee_reward_coin: 20,
    lucky_spin_free_enabled: true,
    lucky_spin_paid_enabled: false,
    lucky_spin_paid_cost_coin: 20,
    lucky_spin_daily_paid_limit: 10,
    effective_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_by_admin_id: null,
    change_reason:
      'Default v1 coin settings (legacy check-in preserved, referral & paid spin fail-closed)',
    audit_metadata: { source: 'migration_seed', provisionalPolicy: true },
    created_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_at: new Date('2026-04-20T00:00:00.000Z'),
  },
];

const DEFAULT_SIM_WITHDRAWAL_SETTINGS: SimWithdrawalSettingsRow[] = [
  {
    id: 1,
    version: 1,
    status: 'ACTIVE',
    enabled: true,
    withdrawable_policy_enabled: false,
    allowed_withdrawable_sources: [],
    min_coin_amount: 50,
    max_coin_amount: 10000,
    daily_max_coin: 50000,
    daily_max_count: 10,
    cooldown_seconds: 0,
    auto_reject_enabled: false,
    pending_auto_reject_after_hours: null,
    effective_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_by_admin_id: null,
    change_reason:
      'Default v1 fail-closed withdrawal settings (withdrawable_policy_enabled=false until approved)',
    audit_metadata: { source: 'migration_seed', provisionalPolicy: true },
    created_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_at: new Date('2026-04-20T00:00:00.000Z'),
  },
];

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
    title: 'Vòng quay may mắn GiftMatch v1',
    name: 'Vòng quay may mắn GiftMatch v1',
    status: 'PUBLISHED',
    daily_free_spins: 1,
    free_spin_enabled: true,
    paid_spin_enabled: false,
    paid_spin_cost_coin: 20,
    daily_paid_spin_limit: 10,
    expose_weights_publicly: false,
    slots_snapshot: [],
    effective_at: new Date('2026-04-20T00:00:00.000Z'),
    published_at: new Date('2026-04-20T00:00:00.000Z'),
    published_by: 'SYSTEM_SEED',
    created_by_admin_id: null,
    updated_by_admin_id: null,
    published_by_admin_id: null,
    change_reason: 'Initial seeded configuration v1',
    audit_trail: [],
    created_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_at: new Date('2026-04-20T00:00:00.000Z'),
  },
];

const DEFAULT_SIM_SPIN_REWARDS: SimLuckySpinRewardRow[] = [
  {
    id: 1,
    config_version: 1,
    label: '+10 Gift Coin',
    name: '+10 Gift Coin',
    reward_type: 'COIN',
    coin_amount: 10,
    extra_spins: 0,
    voucher_id: null,
    voucher_campaign_code: null,
    probability_weight: 45,
    sort_order: 0,
    is_active: true,
    slot_metadata: null,
    created_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_at: new Date('2026-04-20T00:00:00.000Z'),
  },
  {
    id: 2,
    config_version: 1,
    label: '+20 Gift Coin',
    name: '+20 Gift Coin',
    reward_type: 'COIN',
    coin_amount: 20,
    extra_spins: 0,
    voucher_id: null,
    voucher_campaign_code: null,
    probability_weight: 25,
    sort_order: 1,
    is_active: true,
    slot_metadata: null,
    created_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_at: new Date('2026-04-20T00:00:00.000Z'),
  },
  {
    id: 3,
    config_version: 1,
    label: '+50 Gift Coin',
    name: '+50 Gift Coin',
    reward_type: 'COIN',
    coin_amount: 50,
    extra_spins: 0,
    voucher_id: null,
    voucher_campaign_code: null,
    probability_weight: 10,
    sort_order: 2,
    is_active: true,
    slot_metadata: null,
    created_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_at: new Date('2026-04-20T00:00:00.000Z'),
  },
  {
    id: 4,
    config_version: 1,
    label: 'Chúc bạn may mắn lần sau',
    name: 'Chúc bạn may mắn lần sau',
    reward_type: 'EMPTY',
    coin_amount: 0,
    extra_spins: 0,
    voucher_id: null,
    voucher_campaign_code: null,
    probability_weight: 20,
    sort_order: 3,
    is_active: true,
    slot_metadata: null,
    created_at: new Date('2026-04-20T00:00:00.000Z'),
    updated_at: new Date('2026-04-20T00:00:00.000Z'),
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
  coinSettings: SimCoinSettingsRow[];
  withdrawalSettings: SimWithdrawalSettingsRow[];
  auditLogs: SimBillingAuditLogRow[];
  failedEventQueue: SimFailedEventQueueRow[];
  jobLocks: SimBillingJobLockRow[];
  jobExecutionLogs: SimBillingJobExecutionLogRow[];
  nextLedgerId: number;
  nextCheckinId: number;
  nextSubscriptionId: number;
  nextPaymentSeq: number;
  nextInboxId: number;
  nextOutboxSeq: number;
  nextSupportedBankId: number;
  nextSpinLogId: number;
  nextVideoRewardSettingsId: number;
  nextCoinSettingsId: number;
  nextWithdrawalSettingsId: number;
  nextConversionRuleId: number;
  nextAuditLogId: number;
  nextFailedEventSeq: number;
  nextJobExecSeq: number;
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
      audit_trail: Array.isArray(sb.audit_trail)
        ? sb.audit_trail.map((entry) =>
            typeof entry === 'object' && entry !== null
              ? { ...(entry as Record<string, unknown>) }
              : entry,
          )
        : (sb.audit_trail ?? null),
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
    spinConfigs: state.spinConfigs.map((sc) => ({
      ...sc,
      slots_snapshot: Array.isArray(sc.slots_snapshot)
        ? sc.slots_snapshot.map((item) =>
            item && typeof item === 'object'
              ? { ...(item as Record<string, unknown>) }
              : item,
          )
        : sc.slots_snapshot,
      audit_trail: Array.isArray(sc.audit_trail)
        ? sc.audit_trail.map((entry) => ({ ...entry }))
        : [],
    })),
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
    coinSettings: state.coinSettings.map((cs) => ({
      ...cs,
      audit_metadata: { ...cs.audit_metadata },
    })),
    withdrawalSettings: state.withdrawalSettings.map((ws) => ({
      ...ws,
      allowed_withdrawable_sources: [...ws.allowed_withdrawable_sources],
      audit_metadata: { ...ws.audit_metadata },
    })),
    auditLogs: state.auditLogs.map((al) => ({
      ...al,
      before_data: al.before_data ? { ...al.before_data } : null,
      after_data: al.after_data ? { ...al.after_data } : null,
      metadata: { ...al.metadata },
    })),
    failedEventQueue: state.failedEventQueue.map((fe) => ({
      ...fe,
      payload_redacted: { ...fe.payload_redacted },
    })),
    jobLocks: state.jobLocks.map((jl) => ({
      ...jl,
      metadata: { ...jl.metadata },
    })),
    jobExecutionLogs: state.jobExecutionLogs.map((jel) => ({
      ...jel,
      summary: { ...jel.summary },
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
    nextCoinSettingsId: state.nextCoinSettingsId,
    nextWithdrawalSettingsId: state.nextWithdrawalSettingsId,
    nextConversionRuleId: state.nextConversionRuleId,
    nextAuditLogId: state.nextAuditLogId,
    nextFailedEventSeq: state.nextFailedEventSeq,
    nextJobExecSeq: state.nextJobExecSeq,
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

function toOptDate(val: unknown): Date | null {
  if (val === null || val === undefined) {
    return null;
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val;
  }
  const d = new Date(String(val));
  return Number.isNaN(d.getTime()) ? null : d;
}

function inDateRange(
  ts: Date | null | undefined,
  fromUtc: Date | null,
  toUtc: Date | null,
): boolean {
  if (!ts) {
    return fromUtc === null && toUtc === null;
  }
  const ms = ts.getTime();
  if (fromUtc !== null && ms < fromUtc.getTime()) {
    return false;
  }
  if (toUtc !== null && ms > toUtc.getTime()) {
    return false;
  }
  return true;
}

function parseSimJsonObj(val: unknown): Record<string, unknown> {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return { ...(val as Record<string, unknown>) };
  }
  if (typeof val === 'string' && val.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(val);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function executeBillingOpsQuery(
  state: SimState,
  normalized: string,
  params: unknown[],
): Promise<unknown[]> | null {
  if (normalized === 'SELECT current_database() AS name') {
    return Promise.resolve([{ name: 'billing_db' }]);
  }

  if (!normalized.startsWith('/* BILLING_OPS_')) {
    return null;
  }

  if (normalized.startsWith('/* BILLING_OPS_INBOX_FIND_BY_SOURCE_MSG */')) {
    const source = String(params[0] ?? '');
    const messageId = String(params[1] ?? '');
    const found = state.inboxMessages.find(
      (im) => im.source === source && im.message_id === messageId,
    );
    return Promise.resolve(found ? [{ ...found }] : []);
  }

  if (normalized.startsWith('/* BILLING_OPS_INBOX_FIND_BY_FINGERPRINT */')) {
    const fp = String(params[0] ?? '');
    const found = state.inboxMessages.find((im) => im.event_fingerprint === fp);
    return Promise.resolve(found ? [{ ...found }] : []);
  }

  if (normalized.startsWith('/* BILLING_OPS_INBOX_UPSERT */')) {
    const source = String(params[0] ?? '');
    const messageId = String(params[1] ?? '');
    const messageType =
      params[2] !== null && params[2] !== undefined ? String(params[2]) : null;
    const payloadHash = String(params[3] ?? '');
    const eventFingerprint =
      params[4] !== null && params[4] !== undefined ? String(params[4]) : null;
    const payload = parseSimJsonObj(params[5]);
    const signatureVerified = Boolean(params[6]);
    const status = String(params[7] ?? 'PROCESSED');
    const attempts = Number(params[8] ?? 1);
    const maxAttempts = Number(params[9] ?? 5);
    const nextRetryAt = toOptDate(params[10]);
    const lockedBy =
      params[11] !== null && params[11] !== undefined
        ? String(params[11])
        : null;
    const lockedUntil = toOptDate(params[12]);
    const lastError =
      params[13] !== null && params[13] !== undefined
        ? String(params[13])
        : null;
    const requestId =
      params[14] !== null && params[14] !== undefined
        ? String(params[14])
        : null;
    const now = toOptDate(params[15]) ?? new Date();
    const processedAt = toOptDate(params[16]);

    if (eventFingerprint) {
      const conflictByFp = state.inboxMessages.find(
        (im) =>
          im.event_fingerprint === eventFingerprint &&
          (im.source !== source || im.message_id !== messageId),
      );
      if (conflictByFp) {
        const err = Object.assign(
          new Error(
            'duplicate key value violates unique constraint "uq_inbox_message_event_fingerprint"',
          ),
          { code: '23505' },
        );
        return Promise.reject(err);
      }
    }

    const existing = state.inboxMessages.find(
      (im) => im.source === source && im.message_id === messageId,
    );
    if (existing) {
      existing.status = status;
      existing.attempts = attempts;
      existing.max_attempts = maxAttempts;
      existing.event_fingerprint =
        existing.event_fingerprint ?? eventFingerprint;
      existing.next_retry_at = nextRetryAt;
      existing.locked_by = lockedBy;
      existing.locked_until = lockedUntil;
      existing.last_error = lastError;
      existing.request_id = requestId ?? existing.request_id ?? null;
      existing.processed_at = processedAt ?? existing.processed_at;
      existing.updated_at = now;
      return Promise.resolve([{ ...existing }]);
    }

    const row: SimInboxMessageRow = {
      id: state.nextInboxId++,
      source,
      message_id: messageId,
      message_type: messageType,
      payload_hash: payloadHash,
      event_fingerprint: eventFingerprint,
      payload,
      signature_verified: signatureVerified,
      status,
      attempts,
      max_attempts: maxAttempts,
      next_retry_at: nextRetryAt,
      locked_by: lockedBy,
      locked_until: lockedUntil,
      last_error: lastError,
      request_id: requestId,
      received_at: now,
      processed_at: processedAt,
      updated_at: now,
    };
    state.inboxMessages.push(row);
    return Promise.resolve([{ ...row }]);
  }

  if (normalized.startsWith('/* BILLING_OPS_OUTBOX_ENQUEUE */')) {
    const aggregateType = String(params[0] ?? '');
    const aggregateId = String(params[1] ?? '');
    const eventType = String(params[2] ?? '');
    const destination = String(params[3] ?? '');
    const payload = parseSimJsonObj(params[4]);
    const headers = parseSimJsonObj(params[5]);
    const dedupeKey = String(params[6] ?? '');
    const status = String(params[7] ?? 'PENDING');
    const attempts = Number(params[8] ?? 0);
    const maxAttempts = Number(params[9] ?? 5);
    const availableAt = toOptDate(params[10]) ?? new Date();
    const nextRetryAt = toOptDate(params[11]) ?? availableAt;
    const lastStatusCode =
      params[12] !== null && params[12] !== undefined
        ? Number(params[12])
        : null;
    const failureCategory =
      params[13] !== null && params[13] !== undefined
        ? String(params[13])
        : null;
    const lastError =
      params[14] !== null && params[14] !== undefined
        ? String(params[14])
        : null;
    const requestId =
      params[15] !== null && params[15] !== undefined
        ? String(params[15])
        : null;
    const publishedAt = toOptDate(params[16]);
    const now = toOptDate(params[17]) ?? new Date();

    const existing = state.outboxEvents.find(
      (oe) => oe.dedupe_key === dedupeKey,
    );
    if (existing) {
      existing.updated_at = now;
      return Promise.resolve([
        {
          ...existing,
          max_attempts: existing.max_attempts ?? 5,
        },
      ]);
    }

    const seq = String(state.nextOutboxSeq++).padStart(12, '0');
    const row: SimOutboxEventRow = {
      id: `00000000-0000-4000-8000-${seq}`,
      aggregate_type: aggregateType,
      aggregate_id: aggregateId,
      event_type: eventType,
      destination,
      payload,
      headers,
      dedupe_key: dedupeKey,
      status,
      attempts,
      max_attempts: maxAttempts,
      available_at: availableAt,
      next_retry_at: nextRetryAt,
      locked_by: null,
      locked_until: null,
      last_status_code: lastStatusCode,
      failure_category: failureCategory,
      last_error: lastError,
      request_id: requestId,
      published_at: publishedAt,
      created_at: now,
      updated_at: now,
    };
    state.outboxEvents.push(row);
    return Promise.resolve([{ ...row }]);
  }

  if (normalized.startsWith('/* BILLING_OPS_OUTBOX_CLAIM_DUE */')) {
    const now = toOptDate(params[0]) ?? new Date();
    const batchSize = Number(params[1] ?? 20);
    const workerId = String(params[2] ?? 'worker');
    const lockedUntil = toOptDate(params[3]) ?? new Date(now.getTime() + 30000);

    const due = state.outboxEvents
      .filter((oe) => {
        const leaseExpired =
          oe.locked_until === null ||
          oe.locked_until.getTime() <= now.getTime();
        if (!leaseExpired) {
          return false;
        }
        if (oe.status === 'PROCESSING') {
          return true;
        }
        if (oe.status !== 'PENDING' && oe.status !== 'FAILED') {
          return false;
        }
        const dueAt = oe.next_retry_at ?? oe.available_at;
        return dueAt.getTime() <= now.getTime();
      })
      .sort((a, b) => {
        const da = (a.next_retry_at ?? a.available_at).getTime();
        const db = (b.next_retry_at ?? b.available_at).getTime();
        return da - db || a.created_at.getTime() - b.created_at.getTime();
      })
      .slice(0, batchSize);

    const claimed = due.map((oe) => {
      oe.status = 'PROCESSING';
      oe.locked_by = workerId;
      oe.locked_until = lockedUntil;
      oe.updated_at = now;
      return {
        ...oe,
        max_attempts: oe.max_attempts ?? 5,
        payload: { ...oe.payload },
        headers: { ...oe.headers },
      };
    });
    return Promise.resolve(claimed);
  }

  if (normalized.startsWith('/* BILLING_OPS_OUTBOX_MARK_PUBLISHED */')) {
    const id = String(params[0] ?? '');
    const attempts = Number(params[1] ?? 1);
    const statusCode = Number(params[2] ?? 200);
    const publishedAt = toOptDate(params[3]) ?? new Date();
    const target = state.outboxEvents.find((oe) => oe.id === id);
    if (target) {
      target.status = 'PUBLISHED';
      target.attempts = attempts;
      target.last_status_code = statusCode;
      target.failure_category = null;
      target.last_error = null;
      target.next_retry_at = null;
      target.locked_by = null;
      target.locked_until = null;
      target.published_at = publishedAt;
      target.updated_at = publishedAt;
    }
    return Promise.resolve([]);
  }

  if (normalized.startsWith('/* BILLING_OPS_OUTBOX_MARK_RETRY */')) {
    const id = String(params[0] ?? '');
    const attempts = Number(params[1] ?? 1);
    const nextRetryAt = toOptDate(params[2]) ?? new Date();
    const statusCode =
      params[3] !== null && params[3] !== undefined ? Number(params[3]) : null;
    const failureCategory = String(params[4] ?? 'RETRYABLE_5XX_OR_NETWORK');
    const errorMessage = String(params[5] ?? '');
    const now = toOptDate(params[6]) ?? new Date();
    const target = state.outboxEvents.find((oe) => oe.id === id);
    if (target) {
      target.status = 'FAILED';
      target.attempts = attempts;
      target.available_at = nextRetryAt;
      target.next_retry_at = nextRetryAt;
      target.last_status_code = statusCode;
      target.failure_category = failureCategory;
      target.last_error = errorMessage;
      target.locked_by = null;
      target.locked_until = null;
      target.updated_at = now;
    }
    return Promise.resolve([]);
  }

  if (normalized.startsWith('/* BILLING_OPS_OUTBOX_MARK_DEAD */')) {
    const id = String(params[0] ?? '');
    const attempts = Number(params[1] ?? 1);
    const statusCode =
      params[2] !== null && params[2] !== undefined ? Number(params[2]) : null;
    const failureCategory = String(params[3] ?? 'MAX_RETRIES_EXCEEDED');
    const errorMessage = String(params[4] ?? '');
    const now = toOptDate(params[5]) ?? new Date();
    const target = state.outboxEvents.find((oe) => oe.id === id);
    if (target) {
      target.status = 'DEAD';
      target.attempts = attempts;
      target.next_retry_at = null;
      target.last_status_code = statusCode;
      target.failure_category = failureCategory;
      target.last_error = errorMessage;
      target.locked_by = null;
      target.locked_until = null;
      target.updated_at = now;
    }
    return Promise.resolve([]);
  }

  if (normalized.startsWith('/* BILLING_OPS_MARK_PAYMENT_SYNCED_BY_ID */')) {
    const paymentId = String(params[0] ?? '');
    const target = state.payments.find(
      (pt) => pt.id === paymentId && pt.status === 'PAID_PENDING_SYNC',
    );
    if (target) {
      target.status = 'PAID';
    }
    return Promise.resolve([]);
  }

  if (normalized.startsWith('/* BILLING_OPS_MARK_PAYMENT_SYNCED_BY_ORDER */')) {
    const orderCode = String(params[0] ?? '');
    const target = state.payments.find(
      (pt) => pt.order_code === orderCode && pt.status === 'PAID_PENDING_SYNC',
    );
    if (target) {
      target.status = 'PAID';
    }
    return Promise.resolve([]);
  }

  if (normalized.startsWith('/* BILLING_OPS_MARK_SUB_SYNCED_BY_ID */')) {
    const subId = Number(params[0] ?? 0);
    const syncedAt = toOptDate(params[1]) ?? new Date();
    const target = state.subscriptions.find((s) => s.id === subId);
    if (target) {
      target.renewal_metadata = {
        ...(target.renewal_metadata ?? {}),
        syncStatus: 'SYNCED',
      };
      target.updated_at = syncedAt;
    }
    return Promise.resolve([]);
  }

  if (normalized.startsWith('/* BILLING_OPS_FAILED_EVENT_UPSERT */')) {
    const queueChannel = String(params[0] ?? 'EVENT_CONSUMER');
    const sourceOrDestination = String(params[1] ?? '');
    const eventType = String(params[2] ?? '');
    const dedupeKey = String(params[3] ?? '');
    const originRecordId =
      params[4] !== null && params[4] !== undefined ? String(params[4]) : null;
    const payloadRedacted = parseSimJsonObj(params[5]);
    const errorCode = String(params[6] ?? 'FAILED_EVENT');
    const errorMessage =
      params[7] !== null && params[7] !== undefined ? String(params[7]) : null;
    const httpStatus =
      params[8] !== null && params[8] !== undefined ? Number(params[8]) : null;
    const attempts = Number(params[9] ?? 1);
    const failureCategory = String(params[10] ?? 'MAX_RETRIES_EXCEEDED');
    const requestId =
      params[11] !== null && params[11] !== undefined
        ? String(params[11])
        : null;
    const quarantinedAt = toOptDate(params[12]) ?? new Date();

    const existing = state.failedEventQueue.find(
      (fe) => fe.dedupe_key === dedupeKey,
    );
    if (existing) {
      existing.attempts = attempts;
      existing.error_code = errorCode;
      existing.error_message = errorMessage;
      existing.http_status = httpStatus;
      existing.failure_category = failureCategory;
      existing.payload_redacted = payloadRedacted;
      existing.quarantined_at = quarantinedAt;
      return Promise.resolve([{ ...existing }]);
    }

    const seq = String(state.nextFailedEventSeq++).padStart(12, '0');
    const row: SimFailedEventQueueRow = {
      id: `10000000-0000-4000-8000-${seq}`,
      queue_channel: queueChannel,
      source_or_destination: sourceOrDestination,
      event_type: eventType,
      dedupe_key: dedupeKey,
      origin_record_id: originRecordId,
      payload_redacted: payloadRedacted,
      error_code: errorCode,
      error_message: errorMessage,
      http_status: httpStatus,
      attempts,
      failure_category: failureCategory,
      resolution_status: 'QUARANTINED',
      request_id: requestId,
      quarantined_at: quarantinedAt,
      resolved_at: null,
      resolved_by: null,
      resolution_note: null,
    };
    state.failedEventQueue.push(row);
    return Promise.resolve([{ ...row }]);
  }

  if (
    normalized.startsWith('/* BILLING_OPS_FAILED_EVENT_COUNT */') ||
    normalized.startsWith('/* BILLING_OPS_FAILED_EVENT_LIST */')
  ) {
    let rows = state.failedEventQueue.slice();
    const qcMatch = /queue_channel = \$(\d+)/.exec(normalized);
    if (qcMatch) {
      const val = String(params[Number(qcMatch[1]) - 1] ?? '');
      rows = rows.filter((r) => r.queue_channel === val);
    }
    const fcMatch = /failure_category = \$(\d+)/.exec(normalized);
    if (fcMatch) {
      const val = String(params[Number(fcMatch[1]) - 1] ?? '');
      rows = rows.filter((r) => r.failure_category === val);
    }
    const rsMatch = /resolution_status = \$(\d+)/.exec(normalized);
    if (rsMatch) {
      const val = String(params[Number(rsMatch[1]) - 1] ?? '');
      rows = rows.filter((r) => r.resolution_status === val);
    }
    const sdMatch = /source_or_destination = \$(\d+)/.exec(normalized);
    if (sdMatch) {
      const val = String(params[Number(sdMatch[1]) - 1] ?? '');
      rows = rows.filter((r) => r.source_or_destination === val);
    }

    if (normalized.startsWith('/* BILLING_OPS_FAILED_EVENT_COUNT */')) {
      return Promise.resolve([{ total: rows.length }]);
    }

    rows.sort(
      (a, b) =>
        b.quarantined_at.getTime() - a.quarantined_at.getTime() ||
        b.id.localeCompare(a.id),
    );
    const limit = Number(params[params.length - 2] ?? 20);
    const offset = Number(params[params.length - 1] ?? 0);
    return Promise.resolve(
      rows.slice(offset, offset + limit).map((r) => ({
        ...r,
        payload_redacted: { ...r.payload_redacted },
      })),
    );
  }

  if (normalized.startsWith('/* BILLING_OPS_METRICS_GAUGES */')) {
    const now = toOptDate(params[0]) ?? new Date();
    const activePayments = state.payments.filter(
      (pt) => pt.deleted_at === null,
    );
    return Promise.resolve([
      {
        pending_payments_count: activePayments.filter(
          (pt) => pt.status === 'PENDING',
        ).length,
        paid_payments_count: activePayments.filter((pt) => pt.status === 'PAID')
          .length,
        paid_pending_sync_count: activePayments.filter(
          (pt) => pt.status === 'PAID_PENDING_SYNC',
        ).length,
        expired_or_failed_payments_count: activePayments.filter(
          (pt) =>
            pt.status === 'FAILED' ||
            pt.status === 'EXPIRED' ||
            pt.status === 'CANCELLED',
        ).length,
        pending_outbox_count: state.outboxEvents.filter(
          (oe) => oe.status === 'PENDING',
        ).length,
        failed_retryable_outbox_count: state.outboxEvents.filter(
          (oe) => oe.status === 'FAILED',
        ).length,
        dead_outbox_count: state.outboxEvents.filter(
          (oe) => oe.status === 'DEAD',
        ).length,
        published_outbox_count: state.outboxEvents.filter(
          (oe) => oe.status === 'PUBLISHED',
        ).length,
        inbox_processed_count: state.inboxMessages.filter(
          (im) => im.status === 'PROCESSED',
        ).length,
        inbox_failed_or_dead_count: state.inboxMessages.filter(
          (im) => im.status === 'FAILED' || im.status === 'DEAD',
        ).length,
        quarantined_failed_events_count: state.failedEventQueue.filter(
          (fe) => fe.resolution_status === 'QUARANTINED',
        ).length,
        active_job_locks_count: state.jobLocks.filter(
          (jl) => jl.locked_until.getTime() > now.getTime(),
        ).length,
      },
    ]);
  }

  if (normalized.startsWith('/* BILLING_OPS_AUDIT_LOG_INSERT */')) {
    const row: SimBillingAuditLogRow = {
      id: state.nextAuditLogId++,
      actor_type: String(params[0] ?? 'SYSTEM'),
      actor_id:
        params[1] !== null && params[1] !== undefined
          ? String(params[1])
          : null,
      action: String(params[2] ?? ''),
      entity_type: String(params[3] ?? ''),
      entity_id: String(params[4] ?? ''),
      request_id:
        params[5] !== null && params[5] !== undefined
          ? String(params[5])
          : null,
      before_data:
        params[6] !== null && params[6] !== undefined
          ? parseSimJsonObj(params[6])
          : null,
      after_data:
        params[7] !== null && params[7] !== undefined
          ? parseSimJsonObj(params[7])
          : null,
      metadata: parseSimJsonObj(params[8]),
      created_at: toOptDate(params[9]) ?? new Date(),
    };
    state.auditLogs.push(row);
    return Promise.resolve([]);
  }

  if (normalized.startsWith('/* BILLING_OPS_JOB_LOCK_ACQUIRE */')) {
    const jobName = String(params[0] ?? '');
    const workerId = String(params[1] ?? '');
    const now = toOptDate(params[2]) ?? new Date();
    const lockedUntil = toOptDate(params[3]) ?? new Date(now.getTime() + 60000);
    const metadata = parseSimJsonObj(params[4]);

    const existing = state.jobLocks.find((jl) => jl.job_name === jobName);
    if (!existing) {
      const created: SimBillingJobLockRow = {
        job_name: jobName,
        owner_worker_id: workerId,
        fence_token: 1,
        acquired_at: now,
        locked_until: lockedUntil,
        last_completed_at: null,
        last_status: null,
        metadata,
        updated_at: now,
      };
      state.jobLocks.push(created);
      return Promise.resolve([{ ...created }]);
    }

    if (existing.locked_until.getTime() <= now.getTime()) {
      existing.owner_worker_id = workerId;
      existing.fence_token += 1;
      existing.acquired_at = now;
      existing.locked_until = lockedUntil;
      existing.metadata = metadata;
      existing.updated_at = now;
      return Promise.resolve([{ ...existing }]);
    }

    return Promise.resolve([]);
  }

  if (normalized.startsWith('/* BILLING_OPS_JOB_LOCK_RELEASE */')) {
    const jobName = String(params[0] ?? '');
    const workerId = String(params[1] ?? '');
    const fenceToken = Number(params[2] ?? 0);
    const now = toOptDate(params[3]) ?? new Date();
    const lastStatus = String(params[4] ?? 'COMPLETED');

    const existing = state.jobLocks.find(
      (jl) =>
        jl.job_name === jobName &&
        jl.owner_worker_id === workerId &&
        jl.fence_token === fenceToken,
    );
    if (existing) {
      existing.locked_until = now;
      existing.last_completed_at = now;
      existing.last_status = lastStatus;
      existing.updated_at = now;
    }
    return Promise.resolve([]);
  }

  if (normalized.startsWith('/* BILLING_OPS_JOB_EXEC_INSERT */')) {
    const seq = String(state.nextJobExecSeq++).padStart(12, '0');
    const row: SimBillingJobExecutionLogRow = {
      id: `20000000-0000-4000-8000-${seq}`,
      job_name: String(params[0] ?? ''),
      worker_id: String(params[1] ?? ''),
      fence_token:
        params[2] !== null && params[2] !== undefined
          ? Number(params[2])
          : null,
      status: String(params[3] ?? 'RUNNING'),
      started_at: toOptDate(params[4]) ?? new Date(),
      finished_at: toOptDate(params[5]),
      duration_ms:
        params[6] !== null && params[6] !== undefined
          ? Number(params[6])
          : null,
      summary: parseSimJsonObj(params[7]),
      error_message:
        params[8] !== null && params[8] !== undefined
          ? String(params[8])
          : null,
      request_id:
        params[9] !== null && params[9] !== undefined
          ? String(params[9])
          : null,
    };
    state.jobExecutionLogs.push(row);
    return Promise.resolve([{ id: row.id }]);
  }

  if (normalized.startsWith('/* BILLING_OPS_JOB_EXEC_FINISH */')) {
    const id = String(params[0] ?? '');
    const target = state.jobExecutionLogs.find((jel) => jel.id === id);
    if (target) {
      target.status = String(params[1] ?? 'COMPLETED');
      target.finished_at = toOptDate(params[2]) ?? new Date();
      target.duration_ms = Number(params[3] ?? 0);
      target.summary = parseSimJsonObj(params[4]);
      target.error_message =
        params[5] !== null && params[5] !== undefined
          ? String(params[5])
          : null;
    }
    return Promise.resolve([]);
  }

  if (
    normalized.startsWith(
      '/* BILLING_OPS_FIND_PENDING_PAYMENTS_FOR_RECONCILE */',
    )
  ) {
    const createdBefore = toOptDate(params[0]) ?? new Date();
    const onlyPastExpiresAt = Boolean(params[1]);
    const now = toOptDate(params[2]) ?? new Date();
    const limit = Number(params[3] ?? 25);

    const rows = state.payments
      .filter((pt) => {
        if (pt.deleted_at !== null || pt.status !== 'PENDING') {
          return false;
        }
        if (pt.created_at.getTime() > createdBefore.getTime()) {
          return false;
        }
        if (onlyPastExpiresAt) {
          if (
            pt.expires_at === null ||
            pt.expires_at.getTime() > now.getTime()
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => a.created_at.getTime() - b.created_at.getTime())
      .slice(0, limit)
      .map((pt) => ({
        id: pt.id,
        order_code: pt.order_code,
        user_id: pt.user_id,
        amount: pt.amount,
        provider: pt.provider,
        status: pt.status,
        expires_at: pt.expires_at,
        created_at: pt.created_at,
      }));
    return Promise.resolve(rows);
  }

  if (
    normalized.startsWith('/* BILLING_OPS_EXPIRE_STUCK_PENDING_MANDATES */')
  ) {
    const now = toOptDate(params[0]) ?? new Date();
    const expired: Array<{ id: string; user_id: number }> = [];
    for (const ddm of state.directDebitMandates) {
      if (
        ddm.status === 'PENDING' &&
        ddm.expires_at !== null &&
        ddm.expires_at.getTime() <= now.getTime()
      ) {
        ddm.status = 'EXPIRED';
        ddm.updated_at = now;
        expired.push({ id: ddm.id, user_id: ddm.user_id });
      }
    }
    return Promise.resolve(expired);
  }

  if (
    normalized.startsWith('/* BILLING_OPS_FIND_UNCERTAIN_PAYOUT_WITHDRAWALS */')
  ) {
    const updatedBefore = toOptDate(params[0]) ?? new Date();
    const limit = Number(params[1] ?? 25);
    const rows = state.withdrawalRequests
      .filter(
        (wr) =>
          wr.status === 'PROCESSING_PAYOUT' &&
          wr.updated_at.getTime() <= updatedBefore.getTime(),
      )
      .sort((a, b) => a.updated_at.getTime() - b.updated_at.getTime())
      .slice(0, limit)
      .map((wr) => ({
        id: wr.id,
        user_id: wr.user_id,
        coin_amount: wr.coin_amount,
        net_vnd: wr.net_vnd,
        status: wr.status,
        updated_at: wr.updated_at,
      }));
    return Promise.resolve(rows);
  }

  if (normalized.startsWith('/* BILLING_OPS_RECONCILE_WALLET_VS_LEDGER */')) {
    const rows: Array<Record<string, unknown>> = [];
    const sortedWallets = Array.from(state.wallets.values()).sort(
      (a, b) => a.user_id - b.user_id,
    );
    for (const w of sortedWallets) {
      const userLedgers = state.ledgers.filter((l) => l.user_id === w.user_id);
      const ledgerNetSum = userLedgers.reduce((s, l) => s + l.amount, 0);
      const availableCoin = w.available_coin ?? w.coin_balance;
      const lockedCoin = w.locked_coin ?? 0;
      if (
        w.coin_balance !== ledgerNetSum ||
        availableCoin + lockedCoin !== w.coin_balance
      ) {
        rows.push({
          user_id: w.user_id,
          coin_balance: w.coin_balance,
          available_coin: availableCoin,
          locked_coin: lockedCoin,
          ledger_net_sum: ledgerNetSum,
          ledger_entries_count: userLedgers.length,
        });
      }
    }
    return Promise.resolve(rows);
  }

  if (normalized.startsWith('/* BILLING_OPS_RECONCILE_RECIPIENT_REWARDS */')) {
    const grouped = new Map<
      string,
      {
        user_id: number;
        ref_id: string | null;
        ledger_count: number;
        total_coins: number;
      }
    >();
    for (const l of state.ledgers) {
      if (
        l.reason_code === 'RECIPIENT_COMPLETE' ||
        l.reason_code === 'RECIPIENT_PROFILE_COMPLETED'
      ) {
        const key = `${l.user_id}:${l.ref_id ?? ''}`;
        const cur = grouped.get(key) ?? {
          user_id: l.user_id,
          ref_id: l.ref_id ?? null,
          ledger_count: 0,
          total_coins: 0,
        };
        cur.ledger_count += 1;
        cur.total_coins += l.amount;
        grouped.set(key, cur);
      }
    }
    return Promise.resolve(Array.from(grouped.values()));
  }

  if (
    normalized.startsWith('/* BILLING_OPS_RECONCILE_PAYMENT_VS_SUBSCRIPTION */')
  ) {
    const rows = state.payments
      .filter((pt) => {
        if (pt.deleted_at !== null) {
          return false;
        }
        const hasConflicts = Boolean(
          pt.payment_data &&
          Array.isArray(pt.payment_data.reconciliationConflicts) &&
          pt.payment_data.reconciliationConflicts.length > 0,
        );
        return (
          pt.status === 'PAID' ||
          pt.status === 'PAID_PENDING_SYNC' ||
          hasConflicts
        );
      })
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .slice(0, 200)
      .map((pt) => ({
        id: pt.id,
        order_code: pt.order_code,
        user_id: pt.user_id,
        status: pt.status,
        amount: pt.amount,
        amount_paid: pt.amount_paid,
        subscription_id: pt.subscription_id,
        payment_data: pt.payment_data ? { ...pt.payment_data } : null,
      }));
    return Promise.resolve(rows);
  }

  return null;
}

function executeAdminReportQuery(
  state: SimState,
  normalized: string,
  params: unknown[],
): Promise<unknown[]> | null {
  if (normalized.startsWith('/* TEST_SEED_AUDIT_LOG */')) {
    const payload = params[0] as SimBillingAuditLogRow;
    const row: SimBillingAuditLogRow = {
      ...payload,
      id: payload.id ?? state.nextAuditLogId++,
      created_at:
        payload.created_at instanceof Date
          ? payload.created_at
          : new Date(String(payload.created_at)),
    };
    state.auditLogs.push(row);
    return Promise.resolve([row]);
  }

  if (normalized.startsWith('/* TEST_SEED_REFERRAL_RECORD */')) {
    const payload = params[0] as SimReferralRewardRecordRow;
    state.referralRecords.push({ ...payload });
    return Promise.resolve([payload]);
  }

  if (normalized.startsWith('/* TEST_SEED_VOUCHER_REDEMPTION */')) {
    const payload = params[0] as SimVoucherRedemptionRow;
    state.voucherRedemptions.push({ ...payload });
    return Promise.resolve([payload]);
  }

  if (normalized.startsWith('/* TEST_SEED_WITHDRAWAL_REQUEST */')) {
    const payload = params[0] as SimCoinWithdrawalRequestRow;
    state.withdrawalRequests.push({ ...payload });
    return Promise.resolve([payload]);
  }

  if (!normalized.startsWith('/* ADMIN_REPORT_')) {
    return null;
  }

  if (normalized.startsWith('/* ADMIN_REPORT_DASHBOARD_REVENUE */')) {
    const fromUtc = toOptDate(params[0]);
    const toUtc = toOptDate(params[1]);
    const filtered = state.payments.filter(
      (pt) =>
        pt.deleted_at === null &&
        inDateRange(pt.paid_at ?? pt.created_at, fromUtc, toUtc),
    );
    const paidRows = filtered.filter(
      (pt) => pt.status === 'PAID' || pt.status === 'PAID_PENDING_SYNC',
    );
    const paidAmt = (pt: SimPaymentTransactionRow): number =>
      pt.amount_paid > 0 ? pt.amount_paid : pt.amount;
    const verifiedPaidAmountVnd = paidRows.reduce(
      (sum, pt) => sum + paidAmt(pt),
      0,
    );
    const initialPaidAmountVnd = paidRows
      .filter(
        (pt) => (pt.transaction_type ?? 'INITIAL').toUpperCase() === 'INITIAL',
      )
      .reduce((sum, pt) => sum + paidAmt(pt), 0);
    const renewalPaidAmountVnd = paidRows
      .filter((pt) => (pt.transaction_type ?? '').toUpperCase() === 'RENEWAL')
      .reduce((sum, pt) => sum + paidAmt(pt), 0);
    const pendingRows = filtered.filter((pt) => pt.status === 'PENDING');
    return Promise.resolve([
      {
        verified_paid_amount_vnd: verifiedPaidAmountVnd,
        verified_paid_count: paidRows.length,
        pending_count: pendingRows.length,
        pending_amount_vnd: pendingRows.reduce((s, pt) => s + pt.amount, 0),
        failed_count: filtered.filter(
          (pt) => pt.status === 'FAILED' || pt.status === 'CANCELLED',
        ).length,
        expired_count: filtered.filter((pt) => pt.status === 'EXPIRED').length,
        initial_paid_amount_vnd: initialPaidAmountVnd,
        renewal_paid_amount_vnd: renewalPaidAmountVnd,
      },
    ]);
  }

  if (
    normalized.startsWith('/* ADMIN_REPORT_DASHBOARD_REVENUE_BY_PROVIDER */')
  ) {
    const fromUtc = toOptDate(params[0]);
    const toUtc = toOptDate(params[1]);
    const paidRows = state.payments.filter(
      (pt) =>
        pt.deleted_at === null &&
        (pt.status === 'PAID' || pt.status === 'PAID_PENDING_SYNC') &&
        inDateRange(pt.paid_at ?? pt.created_at, fromUtc, toUtc),
    );
    const map = new Map<
      string,
      { paid_count: number; paid_amount_vnd: number }
    >();
    for (const pt of paidRows) {
      const prov = (pt.provider ?? 'UNKNOWN').toUpperCase();
      const cur = map.get(prov) ?? { paid_count: 0, paid_amount_vnd: 0 };
      cur.paid_count += 1;
      cur.paid_amount_vnd += pt.amount_paid > 0 ? pt.amount_paid : pt.amount;
      map.set(prov, cur);
    }
    const rows = Array.from(map.entries())
      .map(([provider, v]) => ({ provider, ...v }))
      .sort(
        (a, b) =>
          b.paid_amount_vnd - a.paid_amount_vnd ||
          a.provider.localeCompare(b.provider),
      );
    return Promise.resolve(rows);
  }

  if (normalized.startsWith('/* ADMIN_REPORT_DASHBOARD_SUBSCRIPTIONS */')) {
    const fromUtc = toOptDate(params[0]);
    const toUtc = toOptDate(params[1]);
    const filtered = state.subscriptions.filter((us) =>
      inDateRange(us.created_at, fromUtc, toUtc),
    );
    return Promise.resolve([
      {
        total_subscriptions: filtered.length,
        active_count: filtered.filter((s) => s.status === 'ACTIVE').length,
        past_due_count: filtered.filter((s) => s.status === 'PAST_DUE').length,
        paid_pending_sync_count: filtered.filter(
          (s) => s.status === 'PAID_PENDING_SYNC',
        ).length,
        trialing_count: filtered.filter((s) => s.status === 'TRIALING').length,
        cancelled_count: filtered.filter((s) => s.status === 'CANCELLED')
          .length,
        expired_count: filtered.filter((s) => s.status === 'EXPIRED').length,
        auto_renew_enabled_count: filtered.filter((s) => Boolean(s.auto_renew))
          .length,
      },
    ]);
  }

  if (
    normalized.startsWith('/* ADMIN_REPORT_DASHBOARD_SUBSCRIPTIONS_BY_PLAN */')
  ) {
    const fromUtc = toOptDate(params[0]);
    const toUtc = toOptDate(params[1]);
    const filtered = state.subscriptions.filter((us) =>
      inDateRange(us.created_at, fromUtc, toUtc),
    );
    const map = new Map<
      number,
      {
        plan_id: number;
        plan_code: string;
        plan_name: string;
        total_count: number;
        active_count: number;
      }
    >();
    for (const us of filtered) {
      const plan = state.plans.find((p) => p.id === us.plan_id);
      if (!plan) {
        continue;
      }
      const cur = map.get(plan.id) ?? {
        plan_id: plan.id,
        plan_code: plan.code,
        plan_name: plan.name,
        total_count: 0,
        active_count: 0,
      };
      cur.total_count += 1;
      if (us.status === 'ACTIVE') {
        cur.active_count += 1;
      }
      map.set(plan.id, cur);
    }
    const rows = Array.from(map.values()).sort(
      (a, b) =>
        b.active_count - a.active_count ||
        b.total_count - a.total_count ||
        a.plan_id - b.plan_id,
    );
    return Promise.resolve(rows);
  }

  if (normalized.startsWith('/* ADMIN_REPORT_DASHBOARD_COINS */')) {
    const fromUtc = toOptDate(params[0]);
    const toUtc = toOptDate(params[1]);
    const filtered = state.ledgers.filter((cl) =>
      inDateRange(cl.created_at, fromUtc, toUtc),
    );
    const credits = filtered.filter((cl) => cl.amount > 0);
    const debits = filtered.filter((cl) => cl.amount < 0);
    return Promise.resolve([
      {
        total_coins_issued: credits.reduce((s, cl) => s + cl.amount, 0),
        credit_transaction_count: credits.length,
        total_coins_spent: debits.reduce((s, cl) => s + -cl.amount, 0),
        debit_transaction_count: debits.length,
      },
    ]);
  }

  if (normalized.startsWith('/* ADMIN_REPORT_DASHBOARD_COINS_BY_REASON */')) {
    const fromUtc = toOptDate(params[0]);
    const toUtc = toOptDate(params[1]);
    const filtered = state.ledgers.filter((cl) =>
      inDateRange(cl.created_at, fromUtc, toUtc),
    );
    const map = new Map<
      string,
      {
        reason_code: string;
        credit_coins: number;
        debit_coins: number;
        transaction_count: number;
      }
    >();
    for (const cl of filtered) {
      const cur = map.get(cl.reason_code) ?? {
        reason_code: cl.reason_code,
        credit_coins: 0,
        debit_coins: 0,
        transaction_count: 0,
      };
      if (cl.amount > 0) {
        cur.credit_coins += cl.amount;
      } else if (cl.amount < 0) {
        cur.debit_coins += -cl.amount;
      }
      cur.transaction_count += 1;
      map.set(cl.reason_code, cur);
    }
    const rows = Array.from(map.values()).sort(
      (a, b) =>
        b.transaction_count - a.transaction_count ||
        a.reason_code.localeCompare(b.reason_code),
    );
    return Promise.resolve(rows);
  }

  if (normalized.startsWith('/* ADMIN_REPORT_DASHBOARD_WALLET_SNAPSHOT */')) {
    const walletList = Array.from(state.wallets.values());
    let totalBalance = 0;
    let totalLocked = 0;
    let totalAvailable = 0;
    for (const w of walletList) {
      const bal = w.coin_balance;
      const locked = w.locked_coin ?? 0;
      const avail = w.available_coin ?? Math.max(0, bal - locked);
      totalBalance += bal;
      totalLocked += locked;
      totalAvailable += avail;
    }
    return Promise.resolve([
      {
        wallet_count: walletList.length,
        total_coin_balance: totalBalance,
        total_locked_coin: totalLocked,
        total_available_coin: totalAvailable,
      },
    ]);
  }

  if (normalized.startsWith('/* ADMIN_REPORT_DASHBOARD_WITHDRAWALS */')) {
    const fromUtc = toOptDate(params[0]);
    const toUtc = toOptDate(params[1]);
    const filtered = state.withdrawalRequests.filter((w) =>
      inDateRange(w.created_at, fromUtc, toUtc),
    );
    const byStatus = (st: string): SimCoinWithdrawalRequestRow[] =>
      filtered.filter((w) => w.status === st);
    const sumCoin = (list: SimCoinWithdrawalRequestRow[]): number =>
      list.reduce((s, w) => s + w.coin_amount, 0);
    const sumNet = (list: SimCoinWithdrawalRequestRow[]): number =>
      list.reduce((s, w) => s + w.net_vnd, 0);

    const pending = byStatus('PENDING');
    const approved = byStatus('APPROVED');
    const proc = byStatus('PROCESSING_PAYOUT');
    const paid = byStatus('PAID');
    const rejected = byStatus('REJECTED');
    const autoRejected = byStatus('AUTO_REJECTED');

    return Promise.resolve([
      {
        total_requests: filtered.length,
        pending_count: pending.length,
        pending_coin_amount: sumCoin(pending),
        pending_net_vnd: sumNet(pending),
        approved_count: approved.length,
        approved_coin_amount: sumCoin(approved),
        approved_net_vnd: sumNet(approved),
        processing_payout_count: proc.length,
        processing_payout_coin_amount: sumCoin(proc),
        processing_payout_net_vnd: sumNet(proc),
        paid_count: paid.length,
        paid_coin_amount: sumCoin(paid),
        paid_net_vnd: sumNet(paid),
        rejected_count: rejected.length,
        auto_rejected_count: autoRejected.length,
        rejected_total_coin_amount: sumCoin(rejected) + sumCoin(autoRejected),
      },
    ]);
  }

  if (
    normalized.startsWith('/* ADMIN_REPORT_DASHBOARD_VOUCHER_REDEMPTIONS */')
  ) {
    const fromUtc = toOptDate(params[0]);
    const toUtc = toOptDate(params[1]);
    const filtered = state.voucherRedemptions.filter((vr) =>
      inDateRange(vr.redeemed_at, fromUtc, toUtc),
    );
    return Promise.resolve([
      {
        total_redemptions: filtered.length,
        issued_count: filtered.filter((vr) => vr.status === 'ISSUED').length,
        used_count: filtered.filter((vr) => vr.status === 'USED').length,
        wallet_exchange_count: filtered.filter(
          (vr) => vr.channel === 'WALLET_EXCHANGE',
        ).length,
        lucky_spin_count: filtered.filter((vr) => vr.channel === 'LUCKY_SPIN')
          .length,
        total_coins_spent: filtered.reduce((s, vr) => s + vr.cost_coin, 0),
      },
    ]);
  }

  if (normalized.startsWith('/* ADMIN_REPORT_DASHBOARD_REFERRALS */')) {
    const fromUtc = toOptDate(params[0]);
    const toUtc = toOptDate(params[1]);
    const filtered = state.referralRecords.filter((rr) =>
      inDateRange(rr.created_at, fromUtc, toUtc),
    );
    const rewarded = filtered.filter((rr) => rr.status === 'REWARDED');
    return Promise.resolve([
      {
        total_records: filtered.length,
        rewarded_count: rewarded.length,
        pending_eligibility_count: filtered.filter(
          (rr) => rr.status === 'PENDING_ELIGIBILITY',
        ).length,
        policy_blocked_count: filtered.filter(
          (rr) => rr.status === 'POLICY_BLOCKED',
        ).length,
        total_referrer_coins_rewarded: rewarded.reduce(
          (s, rr) => s + rr.referrer_coins_rewarded,
          0,
        ),
        total_referee_coins_rewarded: rewarded.reduce(
          (s, rr) => s + rr.referee_coins_rewarded,
          0,
        ),
      },
    ]);
  }

  if (
    normalized.startsWith('/* ADMIN_REPORT_PAYMENTS_COUNT */') ||
    normalized.startsWith('/* ADMIN_REPORT_PAYMENTS_PAGE */')
  ) {
    const userId = params[0] !== null ? Number(params[0]) : null;
    const status = params[1] !== null ? String(params[1]).toUpperCase() : null;
    const provider =
      params[2] !== null ? String(params[2]).toUpperCase() : null;
    const txType = params[3] !== null ? String(params[3]).toUpperCase() : null;
    const payMethod =
      params[4] !== null ? String(params[4]).toUpperCase() : null;
    const planCode =
      params[5] !== null ? String(params[5]).toUpperCase() : null;
    const search = params[6] !== null ? String(params[6]).toLowerCase() : null;
    const fromUtc = toOptDate(params[7]);
    const toUtc = toOptDate(params[8]);

    const joined = state.payments.flatMap((pt) => {
      if (pt.deleted_at !== null) {
        return [];
      }
      const plan = state.plans.find((p) => p.id === pt.plan_id);
      if (!plan) {
        return [];
      }
      if (userId !== null && pt.user_id !== userId) {
        return [];
      }
      if (status !== null && pt.status.toUpperCase() !== status) {
        return [];
      }
      if (provider !== null && pt.provider.toUpperCase() !== provider) {
        return [];
      }
      const rowTxType = (pt.transaction_type ?? 'INITIAL').toUpperCase();
      if (txType !== null && rowTxType !== txType) {
        return [];
      }
      const rawMethod =
        pt.payment_data && typeof pt.payment_data.paymentMethod === 'string'
          ? pt.payment_data.paymentMethod.toUpperCase()
          : rowTxType === 'RENEWAL'
            ? 'DIRECT_DEBIT'
            : 'BANK_TRANSFER';
      if (payMethod !== null && rawMethod !== payMethod) {
        return [];
      }
      if (planCode !== null && plan.code.toUpperCase() !== planCode) {
        return [];
      }
      if (search !== null) {
        const orderMatch = pt.order_code.toLowerCase().includes(search);
        const providerTxMatch = (pt.provider_tx_id ?? '')
          .toLowerCase()
          .includes(search);
        const paymentIdMatch = pt.id.toLowerCase().includes(search);
        const planCodeMatch = plan.code.toLowerCase().includes(search);
        const planNameMatch = plan.name.toLowerCase().includes(search);
        const normalizedUserSearch = search.trim().replace(/^#+/, '');
        const userIdMatch =
          normalizedUserSearch.length > 0 &&
          String(pt.user_id) === normalizedUserSearch;
        if (
          !orderMatch &&
          !providerTxMatch &&
          !paymentIdMatch &&
          !planCodeMatch &&
          !planNameMatch &&
          !userIdMatch
        ) {
          return [];
        }
      }
      if (!inDateRange(pt.created_at, fromUtc, toUtc)) {
        return [];
      }
      return [
        {
          id: pt.id,
          user_id: pt.user_id,
          subscription_id: pt.subscription_id,
          plan_id: pt.plan_id,
          plan_code: plan.code,
          plan_name: plan.name,
          order_code: pt.order_code,
          transaction_type: pt.transaction_type,
          amount: pt.amount,
          amount_paid: pt.amount_paid,
          provider: pt.provider,
          provider_tx_id: pt.provider_tx_id,
          payment_data: pt.payment_data ? { ...pt.payment_data } : null,
          plan_snapshot: pt.plan_snapshot ? { ...pt.plan_snapshot } : null,
          status: pt.status,
          paid_at: pt.paid_at,
          expires_at: pt.expires_at,
          created_at: pt.created_at,
          updated_at: pt.updated_at,
        },
      ];
    });

    if (normalized.startsWith('/* ADMIN_REPORT_PAYMENTS_COUNT */')) {
      return Promise.resolve([{ total: joined.length }]);
    }

    const sorted = joined.slice().sort((a, b) => {
      if (normalized.includes('ORDER BY pt.created_at ASC')) {
        return (
          a.created_at.getTime() - b.created_at.getTime() ||
          a.id.localeCompare(b.id)
        );
      }
      if (normalized.includes('ORDER BY pt.paid_at DESC')) {
        if (a.paid_at === null && b.paid_at === null) {
          return b.created_at.getTime() - a.created_at.getTime();
        }
        if (a.paid_at === null) {
          return 1;
        }
        if (b.paid_at === null) {
          return -1;
        }
        return (
          b.paid_at.getTime() - a.paid_at.getTime() ||
          b.created_at.getTime() - a.created_at.getTime()
        );
      }
      if (normalized.includes('ORDER BY pt.paid_at ASC')) {
        if (a.paid_at === null && b.paid_at === null) {
          return a.created_at.getTime() - b.created_at.getTime();
        }
        if (a.paid_at === null) {
          return 1;
        }
        if (b.paid_at === null) {
          return -1;
        }
        return (
          a.paid_at.getTime() - b.paid_at.getTime() ||
          a.created_at.getTime() - b.created_at.getTime()
        );
      }
      if (normalized.includes('ORDER BY pt.amount DESC')) {
        return (
          b.amount - a.amount || b.created_at.getTime() - a.created_at.getTime()
        );
      }
      if (normalized.includes('ORDER BY pt.amount ASC')) {
        return (
          a.amount - b.amount || b.created_at.getTime() - a.created_at.getTime()
        );
      }
      return (
        b.created_at.getTime() - a.created_at.getTime() ||
        b.id.localeCompare(a.id)
      );
    });

    const limit = Number(params[9] ?? 20);
    const offset = Number(params[10] ?? 0);
    return Promise.resolve(sorted.slice(offset, offset + limit));
  }

  if (
    normalized.startsWith('/* ADMIN_REPORT_SUBSCRIPTIONS_COUNT */') ||
    normalized.startsWith('/* ADMIN_REPORT_SUBSCRIPTIONS_PAGE */')
  ) {
    const userId = params[0] !== null ? Number(params[0]) : null;
    const status = params[1] !== null ? String(params[1]).toUpperCase() : null;
    const planCode =
      params[2] !== null ? String(params[2]).toUpperCase() : null;
    const autoRenew =
      params[3] !== null && params[3] !== undefined ? Boolean(params[3]) : null;
    const prefProv =
      params[4] !== null ? String(params[4]).toUpperCase() : null;
    const fromUtc = toOptDate(params[5]);
    const toUtc = toOptDate(params[6]);

    const joined = state.subscriptions.flatMap((us) => {
      const plan = state.plans.find((p) => p.id === us.plan_id);
      if (!plan) {
        return [];
      }
      if (userId !== null && us.user_id !== userId) {
        return [];
      }
      if (status !== null && us.status.toUpperCase() !== status) {
        return [];
      }
      if (planCode !== null && plan.code.toUpperCase() !== planCode) {
        return [];
      }
      if (autoRenew !== null && Boolean(us.auto_renew) !== autoRenew) {
        return [];
      }
      if (
        prefProv !== null &&
        (us.preferred_provider ?? '').toUpperCase() !== prefProv
      ) {
        return [];
      }
      if (!inDateRange(us.created_at, fromUtc, toUtc)) {
        return [];
      }
      return [
        {
          id: us.id,
          user_id: us.user_id,
          plan_id: us.plan_id,
          plan_code: plan.code,
          plan_name: plan.name,
          plan_price: plan.price,
          plan_billing_cycle_days: plan.billing_cycle_days,
          status: us.status,
          auto_renew: us.auto_renew,
          preferred_provider: us.preferred_provider,
          started_at: us.started_at,
          expires_at: us.expires_at,
          next_billing_at: us.next_billing_at,
          cancelled_at: us.cancelled_at,
          renewal_metadata: us.renewal_metadata
            ? { ...us.renewal_metadata }
            : null,
          created_at: us.created_at,
          updated_at: us.updated_at,
        },
      ];
    });

    if (normalized.startsWith('/* ADMIN_REPORT_SUBSCRIPTIONS_COUNT */')) {
      return Promise.resolve([{ total: joined.length }]);
    }

    const sorted = joined.slice().sort((a, b) => {
      if (normalized.includes('ORDER BY us.created_at ASC')) {
        return a.created_at.getTime() - b.created_at.getTime() || a.id - b.id;
      }
      if (normalized.includes('ORDER BY us.expires_at ASC')) {
        if (a.expires_at === null && b.expires_at === null) {
          return b.id - a.id;
        }
        if (a.expires_at === null) {
          return 1;
        }
        if (b.expires_at === null) {
          return -1;
        }
        return a.expires_at.getTime() - b.expires_at.getTime() || b.id - a.id;
      }
      if (normalized.includes('ORDER BY us.expires_at DESC')) {
        if (a.expires_at === null && b.expires_at === null) {
          return b.id - a.id;
        }
        if (a.expires_at === null) {
          return 1;
        }
        if (b.expires_at === null) {
          return -1;
        }
        return b.expires_at.getTime() - a.expires_at.getTime() || b.id - a.id;
      }
      if (normalized.includes('ORDER BY us.updated_at DESC')) {
        return b.updated_at.getTime() - a.updated_at.getTime() || b.id - a.id;
      }
      if (normalized.includes('ORDER BY us.id DESC')) {
        return b.id - a.id;
      }
      return b.created_at.getTime() - a.created_at.getTime() || b.id - a.id;
    });

    const limit = Number(params[7] ?? 20);
    const offset = Number(params[8] ?? 0);
    return Promise.resolve(sorted.slice(offset, offset + limit));
  }

  if (normalized.startsWith('/* ADMIN_REPORT_SUBSCRIPTION_MANDATES */')) {
    const userIds = Array.isArray(params[0])
      ? (params[0] as unknown[]).map((v) => Number(v))
      : [];
    const rows = state.directDebitMandates
      .filter((m) => userIds.includes(m.user_id))
      .slice()
      .sort((a, b) => {
        const ra = a.status === 'ACTIVE' ? 0 : 1;
        const rb = b.status === 'ACTIVE' ? 0 : 1;
        return ra - rb || b.updated_at.getTime() - a.updated_at.getTime();
      })
      .map((m) => ({
        id: m.id,
        user_id: m.user_id,
        subscription_id: m.subscription_id,
        provider: m.provider,
        status: m.status,
        bank_bin: m.bank_bin,
        bank_code: m.bank_code,
        bank_name: m.bank_name,
        masked_account: m.masked_account,
        masked_phone: m.masked_phone,
        updated_at: m.updated_at,
      }));
    return Promise.resolve(rows);
  }

  if (
    normalized.startsWith('/* ADMIN_REPORT_REFERRALS_SUMMARY */') ||
    normalized.startsWith('/* ADMIN_REPORT_REFERRALS_PAGE */')
  ) {
    const referrerUserId = params[0] !== null ? Number(params[0]) : null;
    const referredUserId = params[1] !== null ? Number(params[1]) : null;
    const referralCode =
      params[2] !== null ? String(params[2]).toUpperCase() : null;
    const status = params[3] !== null ? String(params[3]).toUpperCase() : null;
    const rewardStage =
      params[4] !== null ? String(params[4]).toUpperCase() : null;
    const fromUtc = toOptDate(params[5]);
    const toUtc = toOptDate(params[6]);

    const filtered = state.referralRecords.filter((rr) => {
      if (referrerUserId !== null && rr.referrer_user_id !== referrerUserId) {
        return false;
      }
      if (referredUserId !== null && rr.referred_user_id !== referredUserId) {
        return false;
      }
      if (
        referralCode !== null &&
        rr.referral_code.toUpperCase() !== referralCode
      ) {
        return false;
      }
      if (status !== null && rr.status.toUpperCase() !== status) {
        return false;
      }
      if (
        rewardStage !== null &&
        rr.reward_stage.toUpperCase() !== rewardStage
      ) {
        return false;
      }
      return inDateRange(rr.created_at, fromUtc, toUtc);
    });

    if (normalized.startsWith('/* ADMIN_REPORT_REFERRALS_SUMMARY */')) {
      const rewarded = filtered.filter((rr) => rr.status === 'REWARDED');
      return Promise.resolve([
        {
          total_records: filtered.length,
          rewarded_count: rewarded.length,
          pending_eligibility_count: filtered.filter(
            (rr) => rr.status === 'PENDING_ELIGIBILITY',
          ).length,
          policy_blocked_count: filtered.filter(
            (rr) => rr.status === 'POLICY_BLOCKED',
          ).length,
          total_referrer_coins_rewarded: rewarded.reduce(
            (s, rr) => s + rr.referrer_coins_rewarded,
            0,
          ),
          total_referee_coins_rewarded: rewarded.reduce(
            (s, rr) => s + rr.referee_coins_rewarded,
            0,
          ),
        },
      ]);
    }

    const sorted = filtered.slice().sort((a, b) => {
      if (normalized.includes('ORDER BY rr.created_at ASC')) {
        return (
          a.created_at.getTime() - b.created_at.getTime() ||
          a.id.localeCompare(b.id)
        );
      }
      if (normalized.includes('ORDER BY rr.rewarded_at DESC')) {
        if (a.rewarded_at === null && b.rewarded_at === null) {
          return b.created_at.getTime() - a.created_at.getTime();
        }
        if (a.rewarded_at === null) {
          return 1;
        }
        if (b.rewarded_at === null) {
          return -1;
        }
        return (
          b.rewarded_at.getTime() - a.rewarded_at.getTime() ||
          b.created_at.getTime() - a.created_at.getTime()
        );
      }
      if (normalized.includes('ORDER BY rr.rewarded_at ASC')) {
        if (a.rewarded_at === null && b.rewarded_at === null) {
          return a.created_at.getTime() - b.created_at.getTime();
        }
        if (a.rewarded_at === null) {
          return 1;
        }
        if (b.rewarded_at === null) {
          return -1;
        }
        return (
          a.rewarded_at.getTime() - b.rewarded_at.getTime() ||
          a.created_at.getTime() - b.created_at.getTime()
        );
      }
      if (normalized.includes('ORDER BY rr.referrer_coins_rewarded DESC')) {
        return (
          b.referrer_coins_rewarded - a.referrer_coins_rewarded ||
          b.created_at.getTime() - a.created_at.getTime()
        );
      }
      if (normalized.includes('ORDER BY rr.referrer_coins_rewarded ASC')) {
        return (
          a.referrer_coins_rewarded - b.referrer_coins_rewarded ||
          b.created_at.getTime() - a.created_at.getTime()
        );
      }
      return (
        b.created_at.getTime() - a.created_at.getTime() ||
        b.id.localeCompare(a.id)
      );
    });

    const limit = Number(params[7] ?? 20);
    const offset = Number(params[8] ?? 0);
    return Promise.resolve(
      sorted.slice(offset, offset + limit).map((rr) => ({
        ...rr,
        reward_snapshot: { ...rr.reward_snapshot },
      })),
    );
  }

  if (
    normalized.startsWith('/* ADMIN_REPORT_WALLET_LEDGER_COUNT */') ||
    normalized.startsWith('/* ADMIN_REPORT_WALLET_LEDGER_PAGE */')
  ) {
    const userId = params[0] !== null ? Number(params[0]) : null;
    const type = params[1] !== null ? String(params[1]).toUpperCase() : null;
    const reasonCode =
      params[2] !== null ? String(params[2]).toUpperCase() : null;
    const refType = params[3] !== null ? String(params[3]).toUpperCase() : null;
    const refId = params[4] !== null ? String(params[4]) : null;
    const fromUtc = toOptDate(params[5]);
    const toUtc = toOptDate(params[6]);

    const filtered = state.ledgers.filter((cl) => {
      if (userId !== null && cl.user_id !== userId) {
        return false;
      }
      if (type === 'CREDIT' && !(cl.amount > 0)) {
        return false;
      }
      if (type === 'DEBIT' && !(cl.amount < 0)) {
        return false;
      }
      if (reasonCode !== null && cl.reason_code.toUpperCase() !== reasonCode) {
        return false;
      }
      if (refType !== null && (cl.ref_type ?? '').toUpperCase() !== refType) {
        return false;
      }
      if (refId !== null && cl.ref_id !== refId) {
        return false;
      }
      return inDateRange(cl.created_at, fromUtc, toUtc);
    });

    if (normalized.startsWith('/* ADMIN_REPORT_WALLET_LEDGER_COUNT */')) {
      return Promise.resolve([{ total: filtered.length }]);
    }

    const sorted = filtered.slice().sort((a, b) => {
      if (normalized.includes('ORDER BY cl.created_at ASC')) {
        return (
          a.created_at.getTime() - b.created_at.getTime() ||
          Number(BigInt(a.id) - BigInt(b.id))
        );
      }
      if (normalized.includes('ORDER BY cl.id DESC')) {
        return Number(BigInt(b.id) - BigInt(a.id));
      }
      if (normalized.includes('ORDER BY cl.id ASC')) {
        return Number(BigInt(a.id) - BigInt(b.id));
      }
      if (normalized.includes('ORDER BY cl.amount DESC')) {
        return b.amount - a.amount || Number(BigInt(b.id) - BigInt(a.id));
      }
      if (normalized.includes('ORDER BY cl.amount ASC')) {
        return a.amount - b.amount || Number(BigInt(a.id) - BigInt(b.id));
      }
      return (
        b.created_at.getTime() - a.created_at.getTime() ||
        Number(BigInt(b.id) - BigInt(a.id))
      );
    });

    const limit = Number(params[7] ?? 20);
    const offset = Number(params[8] ?? 0);
    return Promise.resolve(sorted.slice(offset, offset + limit));
  }

  if (
    normalized.startsWith('/* ADMIN_REPORT_AUDIT_LOGS_COUNT */') ||
    normalized.startsWith('/* ADMIN_REPORT_AUDIT_LOGS_PAGE */')
  ) {
    const actorType =
      params[0] !== null ? String(params[0]).toUpperCase() : null;
    const actorId = params[1] !== null ? String(params[1]) : null;
    const action = params[2] !== null ? String(params[2]).toUpperCase() : null;
    const entityType =
      params[3] !== null ? String(params[3]).toUpperCase() : null;
    const entityId = params[4] !== null ? String(params[4]) : null;
    const requestId = params[5] !== null ? String(params[5]) : null;
    const categoryTypes = Array.isArray(params[6])
      ? (params[6] as unknown[]).map((v) => String(v).toUpperCase())
      : null;
    const fromUtc = toOptDate(params[7]);
    const toUtc = toOptDate(params[8]);

    const filtered = state.auditLogs.filter((bal) => {
      if (actorType !== null && bal.actor_type.toUpperCase() !== actorType) {
        return false;
      }
      if (actorId !== null && bal.actor_id !== actorId) {
        return false;
      }
      if (action !== null && bal.action.toUpperCase() !== action) {
        return false;
      }
      if (entityType !== null && bal.entity_type.toUpperCase() !== entityType) {
        return false;
      }
      if (entityId !== null && bal.entity_id !== entityId) {
        return false;
      }
      if (requestId !== null && (bal.request_id ?? null) !== requestId) {
        return false;
      }
      if (
        categoryTypes !== null &&
        !categoryTypes.includes(bal.entity_type.toUpperCase())
      ) {
        return false;
      }
      return inDateRange(bal.created_at, fromUtc, toUtc);
    });

    if (normalized.startsWith('/* ADMIN_REPORT_AUDIT_LOGS_COUNT */')) {
      return Promise.resolve([{ total: filtered.length }]);
    }

    const sorted = filtered.slice().sort((a, b) => {
      if (normalized.includes('ORDER BY bal.created_at ASC')) {
        return a.created_at.getTime() - b.created_at.getTime() || a.id - b.id;
      }
      if (normalized.includes('ORDER BY bal.id DESC')) {
        return b.id - a.id;
      }
      if (normalized.includes('ORDER BY bal.id ASC')) {
        return a.id - b.id;
      }
      return b.created_at.getTime() - a.created_at.getTime() || b.id - a.id;
    });

    const limit = Number(params[9] ?? 20);
    const offset = Number(params[10] ?? 0);
    return Promise.resolve(
      sorted.slice(offset, offset + limit).map((bal) => ({
        ...bal,
        request_id: bal.request_id ?? null,
        before_data: bal.before_data ? { ...bal.before_data } : null,
        after_data: bal.after_data ? { ...bal.after_data } : null,
        metadata: { ...bal.metadata },
      })),
    );
  }

  if (
    normalized.startsWith('/* ADMIN_REPORT_WALLETS_COUNT */') ||
    normalized.startsWith('/* ADMIN_REPORT_WALLETS_PAGE */')
  ) {
    const userIdFilter =
      params[0] !== null && params[0] !== undefined ? Number(params[0]) : null;
    const minBalanceFilter =
      params[1] !== null && params[1] !== undefined ? Number(params[1]) : null;
    const hasLockedFilter =
      params[2] !== null && params[2] !== undefined ? Boolean(params[2]) : null;

    const latestWalletUpdatedAt = (uid: number): Date => {
      let latestMs = Date.UTC(2026, 0, 1, 0, 0, 0);
      for (const cl of state.ledgers) {
        if (cl.user_id === uid && cl.created_at.getTime() > latestMs) {
          latestMs = cl.created_at.getTime();
        }
      }
      return new Date(latestMs);
    };

    const filtered = [...state.wallets.values()].filter((uw) => {
      if (userIdFilter !== null && uw.user_id !== userIdFilter) {
        return false;
      }
      if (minBalanceFilter !== null && uw.coin_balance < minBalanceFilter) {
        return false;
      }
      const locked = uw.locked_coin ?? 0;
      if (hasLockedFilter === true && locked <= 0) {
        return false;
      }
      if (hasLockedFilter === false && locked !== 0) {
        return false;
      }
      return true;
    });

    if (normalized.startsWith('/* ADMIN_REPORT_WALLETS_COUNT */')) {
      return Promise.resolve([{ total: filtered.length }]);
    }

    const enriched = filtered.map((uw) => {
      const locked = uw.locked_coin ?? 0;
      const available =
        uw.available_coin ?? Math.max(0, uw.coin_balance - locked);
      return {
        user_id: uw.user_id,
        coin_balance: uw.coin_balance,
        locked_coin: locked,
        available_coin: available,
        current_streak: uw.current_streak,
        last_checkin_date: uw.last_checkin_date,
        updated_at: latestWalletUpdatedAt(uw.user_id),
      };
    });

    enriched.sort((a, b) => {
      if (normalized.includes('ORDER BY uw.coin_balance ASC')) {
        return a.coin_balance - b.coin_balance || a.user_id - b.user_id;
      }
      if (normalized.includes('ORDER BY uw.locked_coin DESC')) {
        return (
          b.locked_coin - a.locked_coin ||
          b.coin_balance - a.coin_balance ||
          b.user_id - a.user_id
        );
      }
      if (normalized.includes('ORDER BY uw.updated_at DESC')) {
        return (
          b.updated_at.getTime() - a.updated_at.getTime() ||
          b.user_id - a.user_id
        );
      }
      if (normalized.includes('ORDER BY uw.user_id ASC')) {
        return a.user_id - b.user_id;
      }
      return b.coin_balance - a.coin_balance || b.user_id - a.user_id;
    });

    const limit = Number(params[3] ?? 20);
    const offset = Number(params[4] ?? 0);
    return Promise.resolve(enriched.slice(offset, offset + limit));
  }

  if (normalized.startsWith('/* ADMIN_REPORT_WALLETS_LEDGER_AGG */')) {
    const userIds = Array.isArray(params[0])
      ? new Set((params[0] as unknown[]).map((v) => Number(v)))
      : new Set<number>();
    const aggMap = new Map<
      number,
      {
        user_id: number;
        total_earned: number;
        total_spent: number;
        transaction_count: number;
      }
    >();
    for (const cl of state.ledgers) {
      if (!userIds.has(cl.user_id)) {
        continue;
      }
      const cur = aggMap.get(cl.user_id) ?? {
        user_id: cl.user_id,
        total_earned: 0,
        total_spent: 0,
        transaction_count: 0,
      };
      if (cl.amount > 0) {
        cur.total_earned += cl.amount;
      } else if (cl.amount < 0) {
        cur.total_spent += -cl.amount;
      }
      cur.transaction_count += 1;
      aggMap.set(cl.user_id, cur);
    }
    return Promise.resolve([...aggMap.values()]);
  }

  return null;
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
    spinConfigs: DEFAULT_SIM_SPIN_CONFIGS.map((sc) => ({
      ...sc,
      slots_snapshot: Array.isArray(sc.slots_snapshot)
        ? sc.slots_snapshot.map((item) =>
            item && typeof item === 'object'
              ? { ...(item as Record<string, unknown>) }
              : item,
          )
        : sc.slots_snapshot,
      audit_trail: Array.isArray(sc.audit_trail)
        ? sc.audit_trail.map((entry) => ({ ...entry }))
        : [],
    })),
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
    coinSettings: DEFAULT_SIM_COIN_SETTINGS.map((cs) => ({
      ...cs,
      audit_metadata: { ...cs.audit_metadata },
    })),
    withdrawalSettings: DEFAULT_SIM_WITHDRAWAL_SETTINGS.map((ws) => ({
      ...ws,
      allowed_withdrawable_sources: [...ws.allowed_withdrawable_sources],
      audit_metadata: { ...ws.audit_metadata },
    })),
    auditLogs: [],
    failedEventQueue: [],
    jobLocks: [],
    jobExecutionLogs: [],
    nextLedgerId: initialLedgers.length + 1,
    nextCheckinId: initialCheckins.length + 1,
    nextSubscriptionId: initialSubscriptions.length + 1,
    nextPaymentSeq: initialPayments.length + 1,
    nextInboxId: 1,
    nextOutboxSeq: 1,
    nextSupportedBankId: initialSupportedBanks.length + 1,
    nextSpinLogId: 1,
    nextVideoRewardSettingsId: 2,
    nextCoinSettingsId: 2,
    nextWithdrawalSettingsId: 2,
    nextConversionRuleId: 2,
    nextAuditLogId: 1,
    nextFailedEventSeq: 1,
    nextJobExecSeq: 1,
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

    const extractPlanDailyFreeSpins = (
      features: Record<string, unknown> | undefined | null,
    ): number | null => {
      if (!features || typeof features !== 'object') {
        return null;
      }
      const raw = features.daily_free_spins ?? features.dailyFreeSpins;
      if (raw === undefined || raw === null) {
        return null;
      }
      const num = Number(raw);
      return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : null;
    };

    if (activeSubs.length > 0 && activeSubs[0].plan) {
      const val = extractPlanDailyFreeSpins(activeSubs[0].plan.features);
      if (val !== null) {
        return val;
      }
    }

    const freePlan = state.plans.find((p) => p.code === 'FREE');
    const freePlanSpins = extractPlanDailyFreeSpins(freePlan?.features);
    return freePlanSpins ?? 1;
  };

  const cloneSpinConfigRow = (
    sc: SimLuckySpinConfigRow,
  ): SimLuckySpinConfigRow => ({
    ...sc,
    title: sc.title ?? sc.name,
    slots_snapshot: Array.isArray(sc.slots_snapshot)
      ? sc.slots_snapshot.map((item) =>
          item && typeof item === 'object'
            ? { ...(item as Record<string, unknown>) }
            : item,
        )
      : sc.slots_snapshot,
    audit_trail: Array.isArray(sc.audit_trail)
      ? sc.audit_trail.map((entry) => ({ ...entry }))
      : [],
  });

  const cloneSpinRewardRow = (
    sr: SimLuckySpinRewardRow,
  ): SimLuckySpinRewardRow => ({
    ...sr,
    label: sr.label ?? sr.name,
    slot_metadata: sr.slot_metadata ? { ...sr.slot_metadata } : null,
  });

  const buildManager = (
    state: SimState,
    inTransaction: boolean,
  ): EntityManager => {
    const query = (sql: string, params: unknown[] = []): Promise<unknown[]> => {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      const billingOpsResult = executeBillingOpsQuery(
        state,
        normalized,
        params,
      );
      if (billingOpsResult !== null) {
        return billingOpsResult;
      }

      const adminReportResult = executeAdminReportQuery(
        state,
        normalized,
        params,
      );
      if (adminReportResult !== null) {
        return adminReportResult;
      }

      if (normalized.startsWith('INSERT INTO user_wallet')) {
        const userId = Number(params[0]);
        let wasInserted = false;
        if (!state.wallets.has(userId)) {
          wasInserted = true;
          state.wallets.set(userId, {
            user_id: userId,
            coin_balance: 0,
            locked_coin: 0,
            available_coin: 0,
            current_streak: 0,
            last_checkin_date: null,
          });
        }
        if (normalized.includes('RETURNING user_id')) {
          return Promise.resolve(wasInserted ? [{ user_id: userId }] : []);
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
        normalized.startsWith(
          'SELECT COUNT(*)::int AS count FROM lucky_spin_log',
        ) &&
        normalized.includes('WHERE config_version = $1')
      ) {
        const ver = Number(params[0]);
        const slotIds = new Set(
          state.spinRewards
            .filter((sr) => sr.config_version === ver)
            .map((sr) => sr.id),
        );
        const count = state.spinLogs.filter(
          (l) =>
            l.config_version === ver ||
            (l.reward_id !== null && slotIds.has(l.reward_id)),
        ).length;
        return Promise.resolve([{ count }]);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM lucky_spin_config')
      ) {
        if (
          normalized.startsWith(
            'SELECT COUNT(*)::int AS count FROM lucky_spin_config WHERE version <> $1',
          )
        ) {
          const ver = Number(params[0]);
          const count = state.spinConfigs.filter(
            (sc) => sc.version !== ver,
          ).length;
          return Promise.resolve([{ count }]);
        }

        if (
          normalized.includes(
            "(status = 'ARCHIVED' AND published_at IS NOT NULL)",
          )
        ) {
          const cutoff =
            params[0] instanceof Date
              ? params[0]
              : new Date(String(params[0] ?? Date.now()));
          const effective = state.spinConfigs
            .filter(
              (sc) =>
                !sc.deleted_at &&
                (sc.status === 'PUBLISHED' ||
                  (sc.status === 'ARCHIVED' && sc.published_at !== null)) &&
                sc.effective_at.getTime() <= cutoff.getTime(),
            )
            .slice()
            .sort((a, b) => {
              const rankA = a.status === 'PUBLISHED' ? 0 : 1;
              const rankB = b.status === 'PUBLISHED' ? 0 : 1;
              return rankA - rankB || b.version - a.version || b.id - a.id;
            });
          return Promise.resolve(
            effective[0] ? [cloneSpinConfigRow(effective[0])] : [],
          );
        }

        if (normalized.includes("WHERE status = 'DRAFT'")) {
          const drafts = state.spinConfigs
            .filter((sc) => !sc.deleted_at && sc.status === 'DRAFT')
            .slice()
            .sort((a, b) => b.version - a.version || b.id - a.id);
          return Promise.resolve(
            drafts[0] ? [cloneSpinConfigRow(drafts[0])] : [],
          );
        }

        if (normalized.includes("WHERE status = 'PUBLISHED'")) {
          const published = state.spinConfigs
            .filter((sc) => !sc.deleted_at && sc.status === 'PUBLISHED')
            .slice()
            .sort((a, b) => b.version - a.version || b.id - a.id);
          return Promise.resolve(
            published[0] ? [cloneSpinConfigRow(published[0])] : [],
          );
        }

        if (normalized.includes('WHERE version = $1')) {
          const ver = Number(params[0]);
          const requireNotDeleted = normalized.includes('deleted_at IS NULL');
          const found = state.spinConfigs.find(
            (sc) =>
              sc.version === ver && (!requireNotDeleted || !sc.deleted_at),
          );
          return Promise.resolve(found ? [cloneSpinConfigRow(found)] : []);
        }

        const requireNotDeleted = normalized.includes(
          'WHERE deleted_at IS NULL',
        );
        const allSorted = state.spinConfigs
          .filter((sc) => !requireNotDeleted || !sc.deleted_at)
          .slice()
          .sort((a, b) => b.version - a.version || b.id - a.id)
          .map(cloneSpinConfigRow);
        return Promise.resolve(allSorted);
      }

      if (normalized.startsWith('INSERT INTO lucky_spin_config')) {
        const version = Number(params[0]);
        if (state.spinConfigs.some((sc) => sc.version === version)) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "lucky_spin_config_version_key"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }

        const nextId =
          state.spinConfigs.reduce((max, sc) => Math.max(max, sc.id), 0) + 1;
        const name = String(params[1]);
        const effectiveAt =
          params[8] instanceof Date
            ? params[8]
            : new Date(String(params[8] ?? Date.now()));
        const adminId =
          params[9] !== null && params[9] !== undefined
            ? Number(params[9])
            : null;
        const changeReason =
          params[10] !== null && params[10] !== undefined
            ? String(params[10])
            : null;
        const auditTrail: Array<Record<string, unknown>> =
          typeof params[11] === 'string'
            ? (JSON.parse(params[11]) as Array<Record<string, unknown>>)
            : Array.isArray(params[11])
              ? (params[11] as Array<Record<string, unknown>>)
              : [];
        const now =
          params[12] instanceof Date
            ? params[12]
            : new Date(String(params[12] ?? Date.now()));

        const row: SimLuckySpinConfigRow = {
          id: nextId,
          version,
          title: name,
          name,
          status: 'DRAFT',
          daily_free_spins: Number(params[2]),
          free_spin_enabled: Boolean(params[3]),
          paid_spin_enabled: Boolean(params[4]),
          paid_spin_cost_coin: Number(params[5]),
          daily_paid_spin_limit: Number(params[6]),
          expose_weights_publicly: Boolean(params[7]),
          slots_snapshot: [],
          effective_at: effectiveAt,
          published_at: null,
          published_by: null,
          created_by_admin_id: adminId,
          updated_by_admin_id: adminId,
          published_by_admin_id: null,
          change_reason: changeReason,
          audit_trail: auditTrail,
          created_at: now,
          updated_at: now,
        };
        state.spinConfigs.push(row);
        return Promise.resolve([cloneSpinConfigRow(row)]);
      }

      if (normalized.startsWith('DELETE FROM lucky_spin_config')) {
        const version = Number(params[0]);
        const idx = state.spinConfigs.findIndex(
          (sc) => sc.version === version && sc.status === 'DRAFT',
        );
        if (idx === -1) {
          return Promise.resolve([]);
        }
        const [removed] = state.spinConfigs.splice(idx, 1);
        return Promise.resolve([{ version: removed.version }]);
      }

      if (normalized.startsWith('UPDATE lucky_spin_config')) {
        if (
          normalized.includes("SET status = 'ARCHIVED', deleted_at = $2") &&
          normalized.includes('WHERE version = $1')
        ) {
          const version = Number(params[0]);
          const now =
            params[1] instanceof Date
              ? params[1]
              : new Date(String(params[1] ?? Date.now()));
          const adminId =
            params[2] !== null && params[2] !== undefined
              ? Number(params[2])
              : null;
          const target = state.spinConfigs.find(
            (sc) => sc.version === version && !sc.deleted_at,
          );
          if (!target) {
            return Promise.resolve([]);
          }
          target.status = 'ARCHIVED';
          target.deleted_at = now;
          target.updated_by_admin_id = adminId;
          target.updated_at = now;
          return Promise.resolve([{ version: target.version }]);
        }

        if (
          normalized.includes("SET status = 'ARCHIVED'") &&
          normalized.includes("WHERE status = 'PUBLISHED'")
        ) {
          const now =
            params[0] instanceof Date
              ? params[0]
              : new Date(String(params[0] ?? Date.now()));
          const archived: Array<{ version: number }> = [];
          for (const sc of state.spinConfigs) {
            if (sc.status === 'PUBLISHED') {
              sc.status = 'ARCHIVED';
              sc.updated_at = now;
              archived.push({ version: sc.version });
            }
          }
          return Promise.resolve(archived);
        }

        if (
          normalized.includes("SET status = 'PUBLISHED'") &&
          normalized.includes("WHERE version = $1 AND status = 'DRAFT'")
        ) {
          const version = Number(params[0]);
          const target = state.spinConfigs.find(
            (sc) => sc.version === version && sc.status === 'DRAFT',
          );
          if (!target) {
            return Promise.resolve([]);
          }
          if (
            state.spinConfigs.some(
              (sc) => sc.id !== target.id && sc.status === 'PUBLISHED',
            )
          ) {
            const dupErr = new Error(
              'duplicate key value violates unique constraint "uq_lucky_spin_config_single_published"',
            ) as Error & { code?: string };
            dupErr.code = '23505';
            return Promise.reject(dupErr);
          }

          const slotsSnapshot =
            typeof params[1] === 'string'
              ? (JSON.parse(params[1]) as unknown)
              : params[1];
          const effectiveAt =
            params[2] instanceof Date
              ? params[2]
              : new Date(String(params[2] ?? Date.now()));
          const now =
            params[3] instanceof Date
              ? params[3]
              : new Date(String(params[3] ?? Date.now()));
          const publishedBy =
            params[4] !== null && params[4] !== undefined
              ? String(params[4])
              : null;
          const adminId =
            params[5] !== null && params[5] !== undefined
              ? Number(params[5])
              : null;
          const changeReason =
            params[6] !== null && params[6] !== undefined
              ? String(params[6])
              : null;
          const auditTrail: Array<Record<string, unknown>> =
            typeof params[7] === 'string'
              ? (JSON.parse(params[7]) as Array<Record<string, unknown>>)
              : Array.isArray(params[7])
                ? (params[7] as Array<Record<string, unknown>>)
                : [];

          target.status = 'PUBLISHED';
          target.slots_snapshot = slotsSnapshot;
          target.effective_at = effectiveAt;
          target.published_at = now;
          target.published_by = publishedBy;
          target.published_by_admin_id = adminId;
          target.updated_by_admin_id = adminId;
          target.change_reason = changeReason;
          target.audit_trail = auditTrail;
          target.updated_at = now;
          return Promise.resolve([cloneSpinConfigRow(target)]);
        }

        if (normalized.includes("WHERE version = $1 AND status = 'DRAFT'")) {
          const version = Number(params[0]);
          const target = state.spinConfigs.find(
            (sc) => sc.version === version && sc.status === 'DRAFT',
          );
          if (!target) {
            return Promise.resolve([]);
          }
          const name = String(params[1]);
          const effectiveAt =
            params[8] instanceof Date
              ? params[8]
              : new Date(String(params[8] ?? Date.now()));
          const adminId =
            params[9] !== null && params[9] !== undefined
              ? Number(params[9])
              : null;
          const changeReason =
            params[10] !== null && params[10] !== undefined
              ? String(params[10])
              : null;
          const auditTrail: Array<Record<string, unknown>> =
            typeof params[11] === 'string'
              ? (JSON.parse(params[11]) as Array<Record<string, unknown>>)
              : Array.isArray(params[11])
                ? (params[11] as Array<Record<string, unknown>>)
                : [];
          const now =
            params[12] instanceof Date
              ? params[12]
              : new Date(String(params[12] ?? Date.now()));

          target.title = name;
          target.name = name;
          target.daily_free_spins = Number(params[2]);
          target.free_spin_enabled = Boolean(params[3]);
          target.paid_spin_enabled = Boolean(params[4]);
          target.paid_spin_cost_coin = Number(params[5]);
          target.daily_paid_spin_limit = Number(params[6]);
          target.expose_weights_publicly = Boolean(params[7]);
          target.effective_at = effectiveAt;
          target.updated_by_admin_id = adminId;
          target.change_reason = changeReason;
          target.audit_trail = auditTrail;
          target.updated_at = now;
          return Promise.resolve([cloneSpinConfigRow(target)]);
        }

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
        normalized.startsWith(
          'SELECT COUNT(*)::int AS count FROM lucky_spin_reward WHERE voucher_id = $1',
        )
      ) {
        const voucherId = String(params[0] ?? '').toLowerCase();
        const count = state.spinRewards.filter(
          (sr) => (sr.voucher_id ?? '').toLowerCase() === voucherId,
        ).length;
        return Promise.resolve([{ count }]);
      }

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS count FROM lucky_spin_reward r LEFT JOIN lucky_spin_config c',
        )
      ) {
        const voucherId = String(params[0] ?? '').toLowerCase();
        const count = state.spinRewards.filter((sr) => {
          if ((sr.voucher_id ?? '').toLowerCase() !== voucherId) {
            return false;
          }
          if (!sr.is_active) {
            return false;
          }
          const cfg = state.spinConfigs.find(
            (c) => c.version === sr.config_version,
          );
          if (!cfg) {
            return true;
          }
          return (
            !cfg.deleted_at &&
            (cfg.status === 'PUBLISHED' || cfg.status === 'DRAFT')
          );
        }).length;
        return Promise.resolve([{ count }]);
      }

      if (
        normalized.startsWith('UPDATE lucky_spin_reward SET voucher_id = NULL')
      ) {
        const voucherId = String(params[0] ?? '').toLowerCase();
        const fallbackCode = String(params[1] ?? 'ARCHIVED_VOUCHER');
        const now =
          params[2] instanceof Date
            ? params[2]
            : new Date(String(params[2] ?? Date.now()));
        const updated: Array<{ id: number }> = [];
        for (const sr of state.spinRewards) {
          if ((sr.voucher_id ?? '').toLowerCase() === voucherId) {
            sr.voucher_id = null;
            if (
              !sr.voucher_campaign_code ||
              sr.voucher_campaign_code.trim().length === 0
            ) {
              sr.voucher_campaign_code = fallbackCode;
            }
            sr.updated_at = now;
            updated.push({ id: sr.id });
          }
        }
        return Promise.resolve(updated);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM lucky_spin_reward')
      ) {
        if (normalized.includes('WHERE id = $1')) {
          const id = Number(params[0]);
          const found = state.spinRewards.find((sr) => sr.id === id);
          return Promise.resolve(found ? [cloneSpinRewardRow(found)] : []);
        }

        if (
          normalized.includes(
            'WHERE config_version = $1 AND ($2::boolean = TRUE OR is_active = TRUE)',
          )
        ) {
          const ver = Number(params[0]);
          const includeInactive = Boolean(params[1]);
          const rows = state.spinRewards
            .filter(
              (sr) =>
                sr.config_version === ver && (includeInactive || sr.is_active),
            )
            .slice()
            .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
            .map(cloneSpinRewardRow);
          return Promise.resolve(rows);
        }

        if (normalized.includes('WHERE is_active = TRUE')) {
          let rows = state.spinRewards.filter((sr) => sr.is_active);
          if (normalized.includes('AND config_version = $1')) {
            const ver = Number(params[0]);
            rows = rows.filter((sr) => sr.config_version === ver);
          }
          rows = rows
            .slice()
            .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
          return Promise.resolve(rows.map(cloneSpinRewardRow));
        }
      }

      if (normalized.startsWith('UPDATE lucky_spin_reward')) {
        if (normalized.includes('WHERE id = $1 AND config_version = $2')) {
          const id = Number(params[0]);
          const configVersion = Number(params[1]);
          const target = state.spinRewards.find(
            (sr) => sr.id === id && sr.config_version === configVersion,
          );
          if (!target) {
            return Promise.resolve([]);
          }
          const name = String(params[2]);
          const slotMetadata =
            typeof params[11] === 'string'
              ? (JSON.parse(params[11]) as Record<string, unknown>)
              : ((params[11] as Record<string, unknown> | null) ?? null);
          const now =
            params[12] instanceof Date
              ? params[12]
              : new Date(String(params[12] ?? Date.now()));

          target.label = name;
          target.name = name;
          target.reward_type = String(params[3]);
          target.coin_amount = Number(params[4]);
          target.extra_spins = Number(params[5]);
          target.voucher_id =
            params[6] !== null && params[6] !== undefined
              ? String(params[6])
              : null;
          target.voucher_campaign_code =
            params[7] !== null && params[7] !== undefined
              ? String(params[7])
              : null;
          target.probability_weight = Number(params[8]);
          target.sort_order = Number(params[9]);
          target.is_active = Boolean(params[10]);
          target.slot_metadata = slotMetadata;
          target.updated_at = now;
          return Promise.resolve([cloneSpinRewardRow(target)]);
        }

        if (normalized.includes('SET is_active = FALSE')) {
          if (normalized.includes('WHERE config_version = $1')) {
            const configVersion = Number(params[0]);
            const now =
              params[1] instanceof Date
                ? params[1]
                : new Date(String(params[1] ?? Date.now()));
            const matched: Array<{ id: number }> = [];
            for (const sr of state.spinRewards) {
              if (sr.config_version === configVersion) {
                sr.is_active = false;
                sr.updated_at = now;
                matched.push({ id: sr.id });
              }
            }
            return Promise.resolve(matched);
          }
          for (const sr of state.spinRewards) {
            sr.is_active = false;
          }
        }
        return Promise.resolve([]);
      }

      if (normalized.startsWith('DELETE FROM lucky_spin_reward')) {
        if (normalized.includes('WHERE config_version = $1 AND EXISTS')) {
          const configVersion = Number(params[0]);
          const isDraft = state.spinConfigs.some(
            (sc) =>
              !sc.deleted_at &&
              sc.version === configVersion &&
              sc.status === 'DRAFT',
          );
          if (!isDraft) {
            return Promise.resolve([]);
          }
          const removed = state.spinRewards.filter(
            (sr) => sr.config_version === configVersion,
          );
          state.spinRewards = state.spinRewards.filter(
            (sr) => sr.config_version !== configVersion,
          );
          return Promise.resolve(removed.map((sr) => ({ id: sr.id })));
        }
        if (
          normalized.startsWith(
            'DELETE FROM lucky_spin_reward WHERE config_version = $1',
          )
        ) {
          const configVersion = Number(params[0]);
          const removed = state.spinRewards.filter(
            (sr) => sr.config_version === configVersion,
          );
          state.spinRewards = state.spinRewards.filter(
            (sr) => sr.config_version !== configVersion,
          );
          return Promise.resolve(removed.map((sr) => ({ id: sr.id })));
        }
        const id = Number(params[0]);
        const configVersion = Number(params[1]);
        const idx = state.spinRewards.findIndex(
          (sr) => sr.id === id && sr.config_version === configVersion,
        );
        if (idx === -1) {
          return Promise.resolve([]);
        }
        const [removed] = state.spinRewards.splice(idx, 1);
        return Promise.resolve([{ id: removed.id }]);
      }

      if (normalized.startsWith('INSERT INTO lucky_spin_reward')) {
        const nextId =
          state.spinRewards.reduce((max, r) => Math.max(max, r.id), 0) + 1;
        if (normalized.includes('voucher_id')) {
          const name = String(params[1]);
          const slotMetadata =
            typeof params[10] === 'string'
              ? (JSON.parse(params[10]) as Record<string, unknown>)
              : ((params[10] as Record<string, unknown> | null) ?? null);
          const now =
            params[11] instanceof Date
              ? params[11]
              : new Date(String(params[11] ?? Date.now()));
          const row: SimLuckySpinRewardRow = {
            id: nextId,
            config_version: Number(params[0]),
            label: name,
            name,
            reward_type: String(params[2]),
            coin_amount: Number(params[3] ?? 0),
            extra_spins: Number(params[4] ?? 0),
            voucher_id:
              params[5] !== null && params[5] !== undefined
                ? String(params[5])
                : null,
            voucher_campaign_code:
              params[6] !== null && params[6] !== undefined
                ? String(params[6])
                : null,
            probability_weight: Number(params[7]),
            sort_order: Number(params[8] ?? 0),
            is_active: Boolean(params[9] ?? true),
            slot_metadata: slotMetadata,
            created_at: now,
            updated_at: now,
          };
          state.spinRewards.push(row);
          return Promise.resolve([cloneSpinRewardRow(row)]);
        }

        const now = new Date();
        const name = String(params[1]);
        const row: SimLuckySpinRewardRow = {
          id: nextId,
          config_version: Number(params[0] ?? 1),
          label: name,
          name,
          reward_type: String(params[2]),
          coin_amount: Number(params[3] ?? 0),
          extra_spins: Number(params[4] ?? 0),
          voucher_id: null,
          voucher_campaign_code: (params[5] as string | null) ?? null,
          probability_weight: Number(params[6] ?? 100),
          sort_order: nextId,
          is_active: params[7] !== undefined ? Boolean(params[7]) : true,
          slot_metadata: null,
          created_at: now,
          updated_at: now,
        };
        state.spinRewards.push(row);
        return Promise.resolve([cloneSpinRewardRow(row)]);
      }

      if (normalized.startsWith('UPDATE lucky_spin_log')) {
        if (normalized.includes('SET spin_date = $1 WHERE id = $2')) {
          const newDate = String(params[0]);
          const id = Number(params[1]);
          const found = state.spinLogs.find((l) => l.id === id);
          if (found) {
            found.spin_date = newDate;
          }
          return Promise.resolve(found ? [{ id: found.id }] : []);
        }
      }

      if (normalized.includes('/* ADMIN_LUCKY_SPIN_STATS_')) {
        let rows = state.spinLogs.slice();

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

        const verMatch = /COALESCE\(lsl\.config_version, 1\) = \$(\d+)/.exec(
          normalized,
        );
        if (verMatch) {
          const verVal = Number(params[Number(verMatch[1]) - 1]);
          rows = rows.filter((l) => (l.config_version ?? 1) === verVal);
        }

        const modeMatch = /COALESCE\(lsl\.spin_mode, 'FREE'\) = \$(\d+)/.exec(
          normalized,
        );
        if (modeMatch) {
          const modeVal = String(params[Number(modeMatch[1]) - 1]);
          rows = rows.filter((l) => (l.spin_mode ?? 'FREE') === modeVal);
        }

        const whereTail = normalized.split('WHERE 1 = 1')[1] ?? '';
        if (
          whereTail.includes(
            "COALESCE(lsl.reward_type, 'EMPTY') IN ('NONE', 'EMPTY')",
          )
        ) {
          rows = rows.filter((l) =>
            ['NONE', 'EMPTY'].includes(l.reward_type ?? 'EMPTY'),
          );
        } else {
          const typeMatch =
            /COALESCE\(lsl\.reward_type, 'EMPTY'\) = \$(\d+)/.exec(whereTail);
          if (typeMatch) {
            const typeVal = String(params[Number(typeMatch[1]) - 1]);
            rows = rows.filter((l) => (l.reward_type ?? 'EMPTY') === typeVal);
          }
        }

        if (normalized.includes('/* ADMIN_LUCKY_SPIN_STATS_SUMMARY */')) {
          const uniqueUsers = new Set(rows.map((l) => l.user_id)).size;
          const freeSpinsCount = rows.filter(
            (l) => (l.spin_mode ?? 'FREE') === 'FREE',
          ).length;
          const paidSpinsCount = rows.filter(
            (l) => l.spin_mode === 'PAID',
          ).length;
          const totalCoinsRewarded = rows.reduce(
            (sum, l) => sum + Number(l.coins_won ?? 0),
            0,
          );
          const totalPaidSpinCoinsCollected = rows.reduce(
            (sum, l) => sum + Number(l.paid_cost_coin ?? 0),
            0,
          );
          const totalExtraSpinsGranted = rows.reduce(
            (sum, l) => sum + Number(l.extra_spins_won ?? 0),
            0,
          );
          const totalVouchersIssued = rows.filter(
            (l) => l.reward_type === 'VOUCHER',
          ).length;
          const totalNoneOutcomes = rows.filter((l) =>
            ['NONE', 'EMPTY'].includes(l.reward_type ?? 'EMPTY'),
          ).length;
          return Promise.resolve([
            {
              total_spins: rows.length,
              unique_users: uniqueUsers,
              free_spins_count: freeSpinsCount,
              paid_spins_count: paidSpinsCount,
              total_coins_rewarded: totalCoinsRewarded,
              total_paid_spin_coins_collected: totalPaidSpinCoinsCollected,
              total_extra_spins_granted: totalExtraSpinsGranted,
              total_vouchers_issued: totalVouchersIssued,
              total_none_outcomes: totalNoneOutcomes,
            },
          ]);
        }

        if (normalized.includes('/* ADMIN_LUCKY_SPIN_STATS_BY_TYPE */')) {
          const grouped = new Map<
            string,
            {
              reward_type: string;
              spin_count: number;
              coins_rewarded: number;
              extra_spins_granted: number;
            }
          >();
          for (const l of rows) {
            const rt = l.reward_type ?? 'EMPTY';
            const curr = grouped.get(rt) ?? {
              reward_type: rt,
              spin_count: 0,
              coins_rewarded: 0,
              extra_spins_granted: 0,
            };
            curr.spin_count += 1;
            curr.coins_rewarded += Number(l.coins_won ?? 0);
            curr.extra_spins_granted += Number(l.extra_spins_won ?? 0);
            grouped.set(rt, curr);
          }
          const result = Array.from(grouped.values()).sort(
            (a, b) =>
              b.spin_count - a.spin_count ||
              a.reward_type.localeCompare(b.reward_type),
          );
          return Promise.resolve(result);
        }

        if (normalized.includes('/* ADMIN_LUCKY_SPIN_STATS_BY_SLOT */')) {
          const grouped = new Map<
            string,
            {
              config_version: number;
              reward_id: number | null;
              reward_name: string;
              reward_type: string;
              spin_count: number;
              coins_rewarded: number;
              extra_spins_granted: number;
            }
          >();
          for (const l of rows) {
            const cfgVer = Number(l.config_version ?? 1);
            const rewardId = l.reward_id ?? null;
            const rt = l.reward_type ?? 'EMPTY';
            const key = `${cfgVer}:${rewardId ?? 'null'}:${rt}`;
            const snapshotName =
              l.reward_snapshot && typeof l.reward_snapshot.name === 'string'
                ? l.reward_snapshot.name
                : null;
            const slotRow =
              rewardId !== null
                ? state.spinRewards.find((r) => r.id === rewardId)
                : undefined;
            const resolvedName = snapshotName ?? slotRow?.name ?? 'Ô thưởng';
            const curr = grouped.get(key) ?? {
              config_version: cfgVer,
              reward_id: rewardId,
              reward_name: resolvedName,
              reward_type: rt,
              spin_count: 0,
              coins_rewarded: 0,
              extra_spins_granted: 0,
            };
            curr.spin_count += 1;
            curr.coins_rewarded += Number(l.coins_won ?? 0);
            curr.extra_spins_granted += Number(l.extra_spins_won ?? 0);
            grouped.set(key, curr);
          }
          const result = Array.from(grouped.values()).sort(
            (a, b) =>
              b.config_version - a.config_version ||
              b.spin_count - a.spin_count ||
              (a.reward_id ?? Number.MAX_SAFE_INTEGER) -
                (b.reward_id ?? Number.MAX_SAFE_INTEGER),
          );
          return Promise.resolve(result);
        }

        if (normalized.includes('/* ADMIN_LUCKY_SPIN_STATS_DAYS_COUNT */')) {
          const uniqueDays = new Set(rows.map((l) => l.spin_date)).size;
          return Promise.resolve([{ total_days: uniqueDays }]);
        }

        if (normalized.includes('/* ADMIN_LUCKY_SPIN_STATS_DAILY_PAGE */')) {
          const byDay = new Map<string, SimLuckySpinLogRow[]>();
          for (const l of rows) {
            const bucket = byDay.get(l.spin_date) ?? [];
            bucket.push(l);
            byDay.set(l.spin_date, bucket);
          }
          const sortedDays = Array.from(byDay.entries()).sort((a, b) =>
            b[0].localeCompare(a[0]),
          );
          const limit = Number(params[params.length - 2] ?? 20);
          const offset = Number(params[params.length - 1] ?? 0);
          const paged = sortedDays
            .slice(offset, offset + limit)
            .map(([spinDate, dayRows]) => ({
              spin_date: spinDate,
              total_spins: dayRows.length,
              unique_users: new Set(dayRows.map((l) => l.user_id)).size,
              free_spins_count: dayRows.filter(
                (l) => (l.spin_mode ?? 'FREE') === 'FREE',
              ).length,
              paid_spins_count: dayRows.filter((l) => l.spin_mode === 'PAID')
                .length,
              coins_rewarded: dayRows.reduce(
                (sum, l) => sum + Number(l.coins_won ?? 0),
                0,
              ),
              paid_spin_coins_collected: dayRows.reduce(
                (sum, l) => sum + Number(l.paid_cost_coin ?? 0),
                0,
              ),
              extra_spins_granted: dayRows.reduce(
                (sum, l) => sum + Number(l.extra_spins_won ?? 0),
                0,
              ),
              vouchers_issued: dayRows.filter(
                (l) => l.reward_type === 'VOUCHER',
              ).length,
              none_outcomes: dayRows.filter((l) =>
                ['NONE', 'EMPTY'].includes(l.reward_type ?? 'EMPTY'),
              ).length,
            }));
          return Promise.resolve(paged);
        }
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
        const parseJsonObj = (val: unknown): Record<string, unknown> | null => {
          if (val === null || val === undefined) {
            return null;
          }
          if (typeof val === 'string') {
            try {
              const parsed = JSON.parse(val) as unknown;
              return parsed &&
                typeof parsed === 'object' &&
                !Array.isArray(parsed)
                ? (parsed as Record<string, unknown>)
                : { value: parsed };
            } catch {
              return { raw: val };
            }
          }
          if (typeof val === 'object' && !Array.isArray(val)) {
            return { ...(val as Record<string, unknown>) };
          }
          return { value: val };
        };

        const hasRequestIdCol = normalized.includes('request_id');
        const requestIdVal = hasRequestIdCol
          ? params[5] !== null && params[5] !== undefined
            ? String(params[5])
            : null
          : null;
        const beforeIdx = hasRequestIdCol ? 6 : 5;
        const afterIdx = hasRequestIdCol ? 7 : 6;
        const metaIdx = hasRequestIdCol ? 8 : 7;
        const createdIdx = hasRequestIdCol ? 9 : 8;
        const createdRaw = params[createdIdx];

        const row: SimBillingAuditLogRow = {
          id: state.nextAuditLogId++,
          actor_type: String(params[0] ?? 'ADMIN'),
          actor_id:
            params[1] !== null && params[1] !== undefined
              ? String(params[1])
              : null,
          action: String(params[2] ?? 'UNKNOWN'),
          entity_type: String(params[3] ?? 'UNKNOWN'),
          entity_id: String(params[4] ?? ''),
          request_id: requestIdVal,
          before_data: parseJsonObj(params[beforeIdx]),
          after_data: parseJsonObj(params[afterIdx]),
          metadata: parseJsonObj(params[metaIdx]) ?? {},
          created_at:
            createdRaw instanceof Date
              ? createdRaw
              : createdRaw
                ? new Date(String(createdRaw))
                : new Date(),
        };
        state.auditLogs.push(row);
        return Promise.resolve([{ ...row }]);
      }

      if (normalized.includes('FROM billing_audit_log')) {
        let rows = state.auditLogs.slice();
        if (normalized.includes('WHERE entity_type = $1')) {
          const entityType = String(params[0]);
          rows = rows.filter((r) => r.entity_type === entityType);
        }
        rows.sort((a, b) => b.id - a.id);
        return Promise.resolve(
          rows.map((r) => ({
            ...r,
            before_data: r.before_data ? { ...r.before_data } : null,
            after_data: r.after_data ? { ...r.after_data } : null,
            metadata: { ...r.metadata },
          })),
        );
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
            : false;
        const nextBillingAt =
          params.length >= 8
            ? params[7] instanceof Date
              ? params[7]
              : params[7]
                ? new Date(String(params[7]))
                : null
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
          preferred_provider: params[4] ? String(params[4]) : 'PAYOS',
          renewal_metadata: parsedMeta,
          cancelled_at: null,
          renewal_reminder_sent_at: null,
          renewal_reminder_for_expires_at: null,
          created_at: startedAt,
          updated_at: startedAt,
        };
        state.subscriptions.push(row);
        return Promise.resolve([{ id }]);
      }

      if (
        normalized.startsWith(
          "UPDATE user_subscription SET plan_id = $2, status = 'ACTIVE', expires_at = $3",
        )
      ) {
        const subId = Number(params[0]);
        const userId = Number(params[6]);
        const target = state.subscriptions.find(
          (s) => s.id === subId && s.user_id === userId,
        );
        if (target) {
          target.plan_id = Number(params[1]);
          target.status = 'ACTIVE';
          target.expires_at =
            params[2] instanceof Date
              ? params[2]
              : params[2]
                ? new Date(String(params[2]))
                : null;
          target.auto_renew = false;
          target.next_billing_at = null;
          target.preferred_provider = params[3] ? String(params[3]) : 'PAYOS';
          target.cancelled_at = null;
          target.renewal_reminder_sent_at = null;
          target.renewal_reminder_for_expires_at = null;
          const rawMeta = params[4];
          const parsedMeta =
            typeof rawMeta === 'string'
              ? (JSON.parse(rawMeta) as Record<string, unknown>)
              : ((rawMeta as Record<string, unknown> | null) ?? {});
          target.renewal_metadata = {
            ...(target.renewal_metadata ?? {}),
            ...parsedMeta,
          };
          target.updated_at =
            params[5] instanceof Date
              ? params[5]
              : new Date(String(params[5] ?? Date.now()));
        }
        return Promise.resolve([]);
      }

      if (
        normalized.startsWith(
          'UPDATE user_subscription SET renewal_reminder_sent_at = $2, renewal_reminder_for_expires_at = $3',
        )
      ) {
        const subId = Number(params[0]);
        const target = state.subscriptions.find((s) => s.id === subId);
        if (target) {
          const sentAt =
            params[1] instanceof Date
              ? params[1]
              : new Date(String(params[1] ?? Date.now()));
          const forExpiresAt =
            params[2] instanceof Date
              ? params[2]
              : params[2]
                ? new Date(String(params[2]))
                : null;
          const rawMeta = params[3];
          target.renewal_reminder_sent_at = sentAt;
          target.renewal_reminder_for_expires_at = forExpiresAt;
          target.renewal_metadata =
            typeof rawMeta === 'string'
              ? (JSON.parse(rawMeta) as Record<string, unknown>)
              : ((rawMeta as Record<string, unknown> | null) ?? null);
          target.updated_at = sentAt;
        }
        return Promise.resolve([]);
      }

      if (
        normalized.startsWith("UPDATE user_subscription SET status = 'EXPIRED'")
      ) {
        const subId = Number(params[0]);
        const now =
          params[1] instanceof Date
            ? params[1]
            : new Date(String(params[1] ?? Date.now()));
        const rawMeta = params[2];
        const target = state.subscriptions.find(
          (s) =>
            s.id === subId &&
            (s.status === 'ACTIVE' || s.status === 'PAID_PENDING_SYNC') &&
            s.expires_at !== null &&
            s.expires_at.getTime() <= now.getTime(),
        );
        if (!target) {
          return Promise.resolve([]);
        }
        target.status = 'EXPIRED';
        target.auto_renew = false;
        target.next_billing_at = null;
        target.renewal_metadata =
          typeof rawMeta === 'string'
            ? (JSON.parse(rawMeta) as Record<string, unknown>)
            : ((rawMeta as Record<string, unknown> | null) ?? null);
        target.updated_at = now;
        return Promise.resolve([{ id: target.id }]);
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
        } else if (normalized.includes('pt.payos_order_code = $1')) {
          const numericOrderCode = Number(params[0]);
          const strOrderCode = String(params[1] ?? params[0]);
          rows = rows.filter(
            (pt) =>
              (pt.payos_order_code !== null &&
                pt.payos_order_code !== undefined &&
                Number(pt.payos_order_code) === numericOrderCode) ||
              String(pt.payment_data?.payosOrderCode ?? '') === strOrderCode,
          );
        } else if (
          normalized.includes("(pt.payment_data->>'payosOrderCode') = $1")
        ) {
          const strOrderCode = String(params[0]);
          rows = rows.filter(
            (pt) =>
              String(pt.payment_data?.payosOrderCode ?? '') === strOrderCode,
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
        const hasPayosOrderCode = normalized.includes('payos_order_code');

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

        const payosOrderCode =
          hasPayosOrderCode && params[12] !== null && params[12] !== undefined
            ? Number(params[12])
            : null;
        const txTypeRaw = hasPayosOrderCode
          ? params[13]
          : hasExtendedCols
            ? params[12]
            : params[7];
        const transactionType =
          typeof txTypeRaw === 'string' && txTypeRaw.trim() !== ''
            ? txTypeRaw.trim().toUpperCase()
            : 'INITIAL';
        const row: SimPaymentTransactionRow = {
          id,
          user_id: userId,
          subscription_id: null,
          plan_id: Number(params[1]),
          order_code: String(params[2]),
          payos_order_code: payosOrderCode,
          transaction_type: transactionType,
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
        } else if (
          foundSub &&
          normalized.includes(
            'SET started_at = $2, expires_at = $3, next_billing_at = $3',
          )
        ) {
          foundSub.started_at =
            params[1] instanceof Date ? params[1] : new Date(String(params[1]));
          const nextDue =
            params[2] instanceof Date ? params[2] : new Date(String(params[2]));
          foundSub.expires_at = nextDue;
          foundSub.next_billing_at = nextDue;
          if (params[3] !== undefined && params[3] !== null) {
            const incomingMeta =
              typeof params[3] === 'string'
                ? (JSON.parse(params[3]) as Record<string, unknown>)
                : (params[3] as Record<string, unknown>);
            foundSub.renewal_metadata = {
              ...(foundSub.renewal_metadata ?? {}),
              ...incomingMeta,
            };
          }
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
      const mapSimSupportedBankOut = (b: SimSupportedBankRow) => ({
        ...b,
        bank_bin: String(b.bank_bin),
        supports_withdrawal: b.supports_withdrawal ?? true,
        supports_auto_renew:
          b.supports_auto_renew ??
          Boolean(b.provider_supported && b.verified_at),
        deleted_at: b.deleted_at ?? null,
      });

      if (
        normalized.startsWith('SELECT ') &&
        normalized.includes('FROM supported_bank')
      ) {
        const excludeDeleted = normalized.includes('deleted_at IS NULL');
        const visibleBanks = excludeDeleted
          ? state.supportedBanks.filter(
              (b) => b.deleted_at === null || b.deleted_at === undefined,
            )
          : state.supportedBanks;

        if (normalized.includes('WHERE id = $1')) {
          const bankId = Number(params[0]);
          const found = visibleBanks.find((b) => b.id === bankId);
          return Promise.resolve(found ? [mapSimSupportedBankOut(found)] : []);
        }
        if (normalized.includes('WHERE bank_bin = $1')) {
          const bankBin = String(params[0]);
          const found = visibleBanks.find((b) => b.bank_bin === bankBin);
          return Promise.resolve(found ? [mapSimSupportedBankOut(found)] : []);
        }
        const sorted = visibleBanks
          .slice()
          .sort(
            (a, b) =>
              a.display_order - b.display_order ||
              a.bank_bin.localeCompare(b.bank_bin),
          )
          .map(mapSimSupportedBankOut);
        return Promise.resolve(sorted);
      }

      if (normalized.startsWith('INSERT INTO supported_bank')) {
        const assertSimSupportedBankConstraints = (candidate: {
          source: string;
          provider_supported: boolean;
          verified_at: Date | string | null;
          existing_mandate_policy?: string | null;
        }): Error | null => {
          const allowedSources = new Set([
            'VIETQR_DIRECTORY',
            'MANUAL_ADMIN_ENTRY',
            'NAPAS_DIRECTORY',
            'TINGEE_DIRECT_DEBIT_CERTIFIED',
            'MERCHANT_WHITELIST_CERTIFIED',
            'TEST_ONLY',
            'TINGEE_GET_BANKS_VA_UNVERIFIED',
            'MANUAL_DRAFT',
          ]);
          if (!allowedSources.has(candidate.source)) {
            const err = new Error(
              'new row for relation "supported_bank" violates check constraint "chk_supported_bank_source"',
            ) as Error & { code?: string };
            err.code = '23514';
            return err;
          }
          if (candidate.provider_supported && !candidate.verified_at) {
            const err = new Error(
              'new row for relation "supported_bank" violates check constraint "chk_supported_bank_certified_requires_verified_at"',
            ) as Error & { code?: string };
            err.code = '23514';
            return err;
          }
          if (
            candidate.existing_mandate_policy ===
              'ALLOW_EXISTING_ACTIVE_MANDATES' &&
            (!candidate.provider_supported || !candidate.verified_at)
          ) {
            const err = new Error(
              'new row for relation "supported_bank" violates check constraint "chk_supported_bank_grandfather_requires_support"',
            ) as Error & { code?: string };
            err.code = '23514';
            return err;
          }
          return null;
        };

        if (normalized.includes('supports_withdrawal')) {
          const bankBin = String(params[0]);
          if (state.supportedBanks.some((b) => b.bank_bin === bankBin)) {
            const dupErr = new Error(
              'duplicate key value violates unique constraint "uq_supported_bank_bin"',
            ) as Error & { code?: string };
            dupErr.code = '23505';
            return Promise.reject(dupErr);
          }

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
          const provider = String(params[5] ?? 'VIETQR');
          const providerSupported = Boolean(params[6]);
          const verifiedAt =
            params[7] instanceof Date
              ? params[7]
              : params[7] !== null && params[7] !== undefined
                ? String(params[7])
                : null;
          const source = String(params[8]);
          const enabled = Boolean(params[9]);
          const supportsWithdrawal = Boolean(params[10]);
          const supportsAutoRenew = Boolean(params[11]);
          const displayOrder = Number(params[12] ?? 100);
          const note =
            params[13] !== null && params[13] !== undefined
              ? String(params[13])
              : null;
          const existingMandatePolicy = String(
            params[14] ?? 'PAUSE_RENEWAL_NOTIFY_USER',
          );
          const auditMetadata =
            typeof params[15] === 'string'
              ? (JSON.parse(params[15]) as Record<string, unknown>)
              : ((params[15] as Record<string, unknown> | null) ?? {});
          const auditTrail =
            typeof params[16] === 'string'
              ? (JSON.parse(params[16]) as unknown[])
              : Array.isArray(params[16])
                ? [...params[16]]
                : [];
          const verifiedBy =
            params[17] !== null && params[17] !== undefined
              ? String(params[17])
              : null;
          const createdBy =
            params[18] !== null && params[18] !== undefined
              ? String(params[18])
              : null;
          const updatedBy =
            params[19] !== null && params[19] !== undefined
              ? String(params[19])
              : null;
          const now =
            params[20] instanceof Date
              ? params[20]
              : new Date(String(params[20] ?? Date.now()));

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
            supports_withdrawal: supportsWithdrawal,
            supports_auto_renew: supportsAutoRenew,
            display_order: displayOrder,
            note,
            existing_mandate_policy: existingMandatePolicy,
            version: 1,
            audit_metadata: auditMetadata,
            audit_trail: auditTrail,
            verified_by: verifiedBy,
            created_by: createdBy,
            updated_by: updatedBy,
            deleted_at: null,
            created_at: now,
            updated_at: now,
          };
          const constraintErr = assertSimSupportedBankConstraints(row);
          if (constraintErr) {
            return Promise.reject(constraintErr);
          }
          state.supportedBanks.push(row);
          return Promise.resolve([mapSimSupportedBankOut(row)]);
        }

        if (normalized.includes('existing_mandate_policy')) {
          const bankBin = String(params[0]);
          if (state.supportedBanks.some((b) => b.bank_bin === bankBin)) {
            const dupErr = new Error(
              'duplicate key value violates unique constraint "uq_supported_bank_bin"',
            ) as Error & { code?: string };
            dupErr.code = '23505';
            return Promise.reject(dupErr);
          }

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
          const provider = String(params[5] ?? 'VIETQR');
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
          const note =
            params[11] !== null && params[11] !== undefined
              ? String(params[11])
              : null;
          const existingMandatePolicy = String(
            params[12] ?? 'PAUSE_RENEWAL_NOTIFY_USER',
          );
          const auditMetadata =
            typeof params[13] === 'string'
              ? (JSON.parse(params[13]) as Record<string, unknown>)
              : ((params[13] as Record<string, unknown> | null) ?? {});
          const auditTrail =
            typeof params[14] === 'string'
              ? (JSON.parse(params[14]) as unknown[])
              : Array.isArray(params[14])
                ? [...params[14]]
                : [];
          const verifiedBy =
            params[15] !== null && params[15] !== undefined
              ? String(params[15])
              : null;
          const createdBy =
            params[16] !== null && params[16] !== undefined
              ? String(params[16])
              : null;
          const updatedBy =
            params[17] !== null && params[17] !== undefined
              ? String(params[17])
              : null;
          const now =
            params[18] instanceof Date
              ? params[18]
              : new Date(String(params[18] ?? Date.now()));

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
            supports_withdrawal: true,
            supports_auto_renew: Boolean(providerSupported && verifiedAt),
            display_order: displayOrder,
            note,
            existing_mandate_policy: existingMandatePolicy,
            version: 1,
            audit_metadata: auditMetadata,
            audit_trail: auditTrail,
            verified_by: verifiedBy,
            created_by: createdBy,
            updated_by: updatedBy,
            deleted_at: null,
            created_at: now,
            updated_at: now,
          };
          const constraintErr = assertSimSupportedBankConstraints(row);
          if (constraintErr) {
            return Promise.reject(constraintErr);
          }
          state.supportedBanks.push(row);
          return Promise.resolve([mapSimSupportedBankOut(row)]);
        }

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
        const provider = String(params[5] ?? 'VIETQR');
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
          existing.supports_withdrawal = existing.supports_withdrawal ?? true;
          existing.supports_auto_renew = Boolean(
            providerSupported && verifiedAt,
          );
          existing.deleted_at = null;
          existing.display_order = displayOrder;
          existing.version += 1;
          existing.audit_metadata = auditMetadata;
          existing.verified_by = verifiedBy;
          existing.updated_by = updatedBy;
          existing.updated_at = now;
          return Promise.resolve([mapSimSupportedBankOut(existing)]);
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
          supports_withdrawal: true,
          supports_auto_renew: Boolean(providerSupported && verifiedAt),
          display_order: displayOrder,
          note: null,
          existing_mandate_policy: 'PAUSE_RENEWAL_NOTIFY_USER',
          version,
          audit_metadata: auditMetadata,
          audit_trail: [],
          verified_by: verifiedBy,
          created_by: createdBy,
          updated_by: updatedBy,
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        state.supportedBanks.push(row);
        return Promise.resolve([mapSimSupportedBankOut(row)]);
      }

      if (normalized.startsWith('UPDATE supported_bank')) {
        if (normalized.includes('WHERE id = $1 AND version = $2')) {
          const bankId = Number(params[0]);
          const expectedVersion = Number(params[1]);
          const target = state.supportedBanks.find(
            (b) => b.id === bankId && (b.version ?? 1) === expectedVersion,
          );
          if (!target) {
            return Promise.resolve([]);
          }
          target.bank_code = String(params[2]);
          target.bank_name = String(params[3]);
          target.short_name =
            params[4] !== null && params[4] !== undefined
              ? String(params[4])
              : null;
          target.logo_url =
            params[5] !== null && params[5] !== undefined
              ? String(params[5])
              : null;
          target.provider = String(params[6] ?? 'VIETQR');
          target.provider_supported = Boolean(params[7]);
          target.verified_at =
            params[8] instanceof Date
              ? params[8]
              : params[8] !== null && params[8] !== undefined
                ? String(params[8])
                : null;
          target.source = String(params[9]);
          target.enabled = Boolean(params[10]);

          if (normalized.includes('supports_withdrawal = $12')) {
            target.supports_withdrawal = Boolean(params[11]);
            target.supports_auto_renew = Boolean(params[12]);
            target.display_order = Number(params[13] ?? 100);
            target.note =
              params[14] !== null && params[14] !== undefined
                ? String(params[14])
                : null;
            target.existing_mandate_policy = String(
              params[15] ?? 'PAUSE_RENEWAL_NOTIFY_USER',
            );
            target.audit_metadata =
              typeof params[16] === 'string'
                ? (JSON.parse(params[16]) as Record<string, unknown>)
                : ((params[16] as Record<string, unknown> | null) ?? {});
            target.audit_trail =
              typeof params[17] === 'string'
                ? (JSON.parse(params[17]) as unknown[])
                : Array.isArray(params[17])
                  ? [...params[17]]
                  : [];
            target.verified_by =
              params[18] !== null && params[18] !== undefined
                ? String(params[18])
                : null;
            target.updated_by =
              params[19] !== null && params[19] !== undefined
                ? String(params[19])
                : null;
            target.deleted_at =
              params[20] instanceof Date
                ? params[20]
                : params[20] !== null && params[20] !== undefined
                  ? new Date(String(params[20]))
                  : null;
            target.version = (target.version ?? 1) + 1;
            target.updated_at =
              params[21] instanceof Date
                ? params[21]
                : new Date(String(params[21] ?? Date.now()));
          } else {
            target.display_order = Number(params[11] ?? 100);
            target.note =
              params[12] !== null && params[12] !== undefined
                ? String(params[12])
                : null;
            target.existing_mandate_policy = String(
              params[13] ?? 'PAUSE_RENEWAL_NOTIFY_USER',
            );
            target.audit_metadata =
              typeof params[14] === 'string'
                ? (JSON.parse(params[14]) as Record<string, unknown>)
                : ((params[14] as Record<string, unknown> | null) ?? {});
            target.audit_trail =
              typeof params[15] === 'string'
                ? (JSON.parse(params[15]) as unknown[])
                : Array.isArray(params[15])
                  ? [...params[15]]
                  : [];
            target.verified_by =
              params[16] !== null && params[16] !== undefined
                ? String(params[16])
                : null;
            target.updated_by =
              params[17] !== null && params[17] !== undefined
                ? String(params[17])
                : null;
            target.version = (target.version ?? 1) + 1;
            target.updated_at =
              params[18] instanceof Date
                ? params[18]
                : new Date(String(params[18] ?? Date.now()));
          }

          return Promise.resolve([mapSimSupportedBankOut(target)]);
        }
        return Promise.resolve([]);
      }

      if (normalized.startsWith('DELETE FROM supported_bank')) {
        const bankId = Number(params[0]);
        const idx = state.supportedBanks.findIndex((b) => b.id === bankId);
        if (idx >= 0) {
          state.supportedBanks.splice(idx, 1);
          return Promise.resolve([{ id: bankId }]);
        }
        return Promise.resolve([]);
      }

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS cnt FROM direct_debit_mandate WHERE bank_bin = $1',
        )
      ) {
        const bankBin = String(params[0]);
        const cnt = state.directDebitMandates.filter(
          (m) => String(m.bank_bin) === bankBin,
        ).length;
        return Promise.resolve([{ cnt }]);
      }

      if (
        normalized.startsWith('SAVEPOINT ') ||
        normalized.startsWith('RELEASE SAVEPOINT ') ||
        normalized.startsWith('ROLLBACK TO SAVEPOINT ')
      ) {
        return Promise.resolve([]);
      }

      if (
        normalized.includes('FROM user_bank_account') &&
        normalized.includes('bank_code')
      ) {
        const colErr = new Error(
          'column "bank_code" does not exist',
        ) as Error & { code?: string };
        colErr.code = '42703';
        return Promise.reject(colErr);
      }

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS cnt FROM user_bank_account WHERE bank_bin = $1',
        )
      ) {
        const bankBin = String(params[0]);
        const cnt = state.bankAccounts.filter(
          (ba) => String(ba.bank_bin) === bankBin,
        ).length;
        return Promise.resolve([{ cnt }]);
      }

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS cnt FROM coin_withdrawal_request WHERE',
        ) &&
        normalized.includes('bank_account_snapshot')
      ) {
        const bankBin = String(params[0]);
        const bankCode = String(params[1] ?? '')
          .trim()
          .toUpperCase();
        const cnt = state.withdrawalRequests.filter((w) => {
          const snap = w.bank_account_snapshot ?? {};
          const snapBin =
            typeof snap.bankBin === 'string' && snap.bankBin.trim() !== ''
              ? snap.bankBin.trim()
              : typeof snap.bankBIN === 'string'
                ? snap.bankBIN.trim()
                : '';
          const snapCode =
            typeof snap.bankCode === 'string'
              ? snap.bankCode.trim().toUpperCase()
              : '';
          return (
            snapBin === bankBin ||
            (bankCode.length > 0 && snapCode === bankCode)
          );
        }).length;
        return Promise.resolve([{ cnt }]);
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
        const provider = String(params[2] ?? 'LEGACY').toUpperCase();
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
        const provider = String(params[7] ?? 'PAYOS').toUpperCase();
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
      const mapSimRewardVideoOut = (rv: SimRewardVideoRow) => ({
        ...rv,
        reward_coin: rv.reward_coin ?? null,
        cloudinary_public_id: rv.cloudinary_public_id ?? null,
        deleted_at: rv.deleted_at ?? null,
        audit_metadata: { ...rv.audit_metadata },
      });

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS total FROM reward_video rv',
        )
      ) {
        const excludeDeleted = normalized.includes('deleted_at IS NULL');
        const statusFilter =
          params[0] !== null && params[0] !== undefined
            ? String(params[0])
            : null;
        const searchLike =
          params[1] !== null && params[1] !== undefined
            ? String(params[1]).replace(/^%|%$/g, '').toLowerCase()
            : null;
        const filtered = state.rewardVideos.filter((rv) => {
          if (excludeDeleted && rv.deleted_at) {
            return false;
          }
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
        const excludeDeleted = normalized.includes('deleted_at IS NULL');
        if (normalized.includes("WHERE rv.status = 'PUBLISHED'")) {
          const limit = Number(params[0] ?? 11);
          const offset = Number(params[1] ?? 0);
          const rows = state.rewardVideos
            .filter(
              (rv) =>
                rv.status === 'PUBLISHED' &&
                (!excludeDeleted || !rv.deleted_at),
            )
            .slice()
            .sort(
              (a, b) =>
                a.display_order - b.display_order ||
                b.created_at.getTime() - a.created_at.getTime() ||
                b.id.localeCompare(a.id),
            )
            .slice(offset, offset + limit)
            .map(mapSimRewardVideoOut);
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
            if (excludeDeleted && rv.deleted_at) {
              return false;
            }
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
          .map(mapSimRewardVideoOut);
        return Promise.resolve(rows);
      }

      if (
        normalized.includes('FROM reward_video WHERE id = $1') ||
        (normalized.includes('FROM reward_video') &&
          !normalized.includes('reward_video_session') &&
          normalized.includes('WHERE id = $1'))
      ) {
        const excludeDeleted = normalized.includes('deleted_at IS NULL');
        const videoId = String(params[0]);
        const found = state.rewardVideos.find(
          (rv) => rv.id === videoId && (!excludeDeleted || !rv.deleted_at),
        );
        return Promise.resolve(found ? [mapSimRewardVideoOut(found)] : []);
      }

      if (
        normalized.startsWith('INSERT INTO reward_video ') ||
        normalized.startsWith('INSERT INTO reward_video(')
      ) {
        if (normalized.includes('reward_coin')) {
          const now =
            params[16] instanceof Date
              ? params[16]
              : new Date(String(params[16] ?? Date.now()));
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
            reward_coin:
              params[8] !== null && params[8] !== undefined
                ? Number(params[8])
                : null,
            cloudinary_public_id:
              params[9] !== null && params[9] !== undefined
                ? String(params[9])
                : null,
            status: String(params[10] ?? 'DRAFT'),
            version: 1,
            created_by_admin_id:
              params[11] !== null && params[11] !== undefined
                ? Number(params[11])
                : null,
            updated_by_admin_id:
              params[11] !== null && params[11] !== undefined
                ? Number(params[11])
                : null,
            published_at:
              params[12] instanceof Date
                ? params[12]
                : params[12]
                  ? new Date(String(params[12]))
                  : null,
            paused_at:
              params[13] instanceof Date
                ? params[13]
                : params[13]
                  ? new Date(String(params[13]))
                  : null,
            unpublished_at:
              params[14] instanceof Date
                ? params[14]
                : params[14]
                  ? new Date(String(params[14]))
                  : null,
            deleted_at: null,
            audit_metadata:
              typeof params[15] === 'string'
                ? (JSON.parse(params[15]) as Record<string, unknown>)
                : ((params[15] as Record<string, unknown> | null) ?? {}),
            created_at: now,
            updated_at: now,
          };
          state.rewardVideos.push(row);
          return Promise.resolve([mapSimRewardVideoOut(row)]);
        }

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
          reward_coin: null,
          cloudinary_public_id: null,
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
          deleted_at: null,
          audit_metadata:
            typeof params[13] === 'string'
              ? (JSON.parse(params[13]) as Record<string, unknown>)
              : ((params[13] as Record<string, unknown> | null) ?? {}),
          created_at: now,
          updated_at: now,
        };
        state.rewardVideos.push(row);
        return Promise.resolve([mapSimRewardVideoOut(row)]);
      }

      if (normalized.startsWith('UPDATE reward_video ')) {
        if (
          normalized.includes("SET status = 'UNPUBLISHED'") &&
          normalized.includes('deleted_at = $4')
        ) {
          const videoId = String(params[0]);
          const target = state.rewardVideos.find(
            (rv) => rv.id === videoId && !rv.deleted_at,
          );
          if (!target) {
            return Promise.resolve([]);
          }
          const now =
            params[3] instanceof Date
              ? params[3]
              : new Date(String(params[3] ?? Date.now()));
          target.status = 'UNPUBLISHED';
          target.unpublished_at = target.unpublished_at ?? now;
          target.deleted_at = now;
          target.version += 1;
          target.updated_by_admin_id =
            params[1] !== null && params[1] !== undefined
              ? Number(params[1])
              : null;
          target.audit_metadata =
            typeof params[2] === 'string'
              ? (JSON.parse(params[2]) as Record<string, unknown>)
              : ((params[2] as Record<string, unknown> | null) ?? {});
          target.updated_at = now;
          return Promise.resolve([mapSimRewardVideoOut(target)]);
        }

        const videoId = String(params[0]);
        const expectedVersion = Number(params[1]);
        const excludeDeleted = normalized.includes('deleted_at IS NULL');
        const target = state.rewardVideos.find(
          (rv) =>
            rv.id === videoId &&
            rv.version === expectedVersion &&
            (!excludeDeleted || !rv.deleted_at),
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

        if (normalized.includes('reward_coin = $10')) {
          target.reward_coin =
            params[9] !== null && params[9] !== undefined
              ? Number(params[9])
              : null;
          target.cloudinary_public_id =
            params[10] !== null && params[10] !== undefined
              ? String(params[10])
              : null;
          target.status = String(params[11]);
          target.version += 1;
          target.updated_by_admin_id =
            params[12] !== null && params[12] !== undefined
              ? Number(params[12])
              : null;
          target.published_at =
            params[13] instanceof Date
              ? params[13]
              : params[13]
                ? new Date(String(params[13]))
                : null;
          target.paused_at =
            params[14] instanceof Date
              ? params[14]
              : params[14]
                ? new Date(String(params[14]))
                : null;
          target.unpublished_at =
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
        } else {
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
        }

        return Promise.resolve([mapSimRewardVideoOut(target)]);
      }

      if (normalized.startsWith('DELETE FROM reward_video')) {
        const videoId = String(params[0]);
        if (state.rewardVideoSessions.some((s) => s.video_id === videoId)) {
          return Promise.resolve([]);
        }
        const idx = state.rewardVideos.findIndex((rv) => rv.id === videoId);
        if (idx < 0) {
          return Promise.resolve([]);
        }
        state.rewardVideos.splice(idx, 1);
        return Promise.resolve([{ id: videoId }]);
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
        normalized.startsWith(
          'SELECT DISTINCT rvs.video_id::text AS video_id FROM reward_video_session rvs',
        )
      ) {
        const userId = Number(params[0]);
        const hasWatchDateFilter = normalized.includes('rvs.watch_date = $2');
        const watchDate = hasWatchDateFilter ? String(params[1]) : null;
        const videoIdSet = new Set(
          params.slice(hasWatchDateFilter ? 2 : 1).map((v) => String(v)),
        );
        const distinctIds = new Set<string>();
        for (const s of state.rewardVideoSessions) {
          if (
            s.user_id === userId &&
            s.is_rewarded &&
            (watchDate === null || s.watch_date === watchDate) &&
            videoIdSet.has(s.video_id)
          ) {
            distinctIds.add(s.video_id);
          }
        }
        return Promise.resolve(
          [...distinctIds].map((vid) => ({ video_id: vid })),
        );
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
        const videoRewardedLifetimeCount = videoId
          ? state.rewardVideoSessions.filter(
              (s) =>
                s.user_id === userId && s.video_id === videoId && s.is_rewarded,
            ).length
          : 0;
        return Promise.resolve([
          {
            earned_today: earnedToday,
            rewarded_sessions_today: rewardedSessionsToday,
            video_rewarded_today_count: videoRewardedTodayCount,
            video_rewarded_lifetime_count: videoRewardedLifetimeCount,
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
          if (
            state.rewardVideoSessions.some(
              (s) =>
                s.id !== target.id &&
                s.user_id === target.user_id &&
                s.video_id === target.video_id &&
                s.watch_date === target.watch_date &&
                s.is_rewarded,
            )
          ) {
            const dupErr = new Error(
              'duplicate key value violates unique constraint "uq_reward_video_session_once_per_user_video_day"',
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
        if (normalized.includes('SET watch_date = $1 WHERE id = $2')) {
          const watchDate = String(params[0]);
          const sessionId = String(params[1]);
          const target = state.rewardVideoSessions.find(
            (s) => s.id === sessionId,
          );
          if (target) {
            target.watch_date = watchDate;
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
        if (normalized.includes('WHERE effective_at <= $1')) {
          const nowCutoff =
            params[0] instanceof Date
              ? params[0]
              : new Date(String(params[0] ?? Date.now()));
          const effective = state.videoRewardSettings
            .filter((s) => s.effective_at.getTime() <= nowCutoff.getTime())
            .slice()
            .sort((a, b) => b.version - a.version || b.id - a.id)[0];
          return Promise.resolve(
            effective
              ? [
                  {
                    ...effective,
                    audit_metadata: { ...effective.audit_metadata },
                  },
                ]
              : [],
          );
        }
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
        if (normalized.includes('AND version = $2')) {
          const expectedVer = Number(params[1]);
          const matched: Array<{ id: number }> = [];
          for (const row of state.videoRewardSettings) {
            if (row.status === 'ACTIVE' && row.version === expectedVer) {
              row.status = 'ARCHIVED';
              row.updated_at = now;
              matched.push({ id: row.id });
            }
          }
          return Promise.resolve(matched);
        }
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

      // --- coin_conversion_rule & coin_conversion_quote (Prompt 26 & Prompt 35) ---
      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM coin_conversion_rule')
      ) {
        if (
          normalized.includes("WHERE status IN ('ACTIVE', 'SCHEDULED')") &&
          normalized.includes('effective_at <= $1')
        ) {
          const nowCutoff =
            params[0] instanceof Date
              ? params[0]
              : new Date(String(params[0] ?? Date.now()));
          const matched = state.conversionRules
            .filter(
              (r) =>
                (r.status === 'ACTIVE' || r.status === 'SCHEDULED') &&
                r.effective_at.getTime() <= nowCutoff.getTime() &&
                (r.expires_at === null ||
                  r.expires_at.getTime() > nowCutoff.getTime()),
            )
            .slice()
            .sort(
              (a, b) =>
                b.effective_at.getTime() - a.effective_at.getTime() ||
                b.version - a.version,
            );
          return Promise.resolve(
            matched[0]
              ? [
                  {
                    ...matched[0],
                    allowed_withdrawable_sources: [
                      ...matched[0].allowed_withdrawable_sources,
                    ],
                    audit_metadata: { ...matched[0].audit_metadata },
                  },
                ]
              : [],
          );
        }

        if (normalized.includes("WHERE status = 'ACTIVE'")) {
          const active = state.conversionRules
            .filter((r) => r.status === 'ACTIVE')
            .slice()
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

        const limit =
          normalized.includes('LIMIT $1') && params[0] !== undefined
            ? Number(params[0])
            : state.conversionRules.length;
        const rows = state.conversionRules
          .slice()
          .sort((a, b) => b.version - a.version || b.id - a.id)
          .slice(0, Math.max(0, limit))
          .map((r) => ({
            ...r,
            allowed_withdrawable_sources: [...r.allowed_withdrawable_sources],
            audit_metadata: { ...r.audit_metadata },
          }));
        return Promise.resolve(rows);
      }

      if (normalized.startsWith('UPDATE coin_conversion_rule')) {
        if (
          normalized.includes(
            'SET expires_at = $2, status = $3, updated_at = $4 WHERE id = $1 AND expires_at IS NULL',
          )
        ) {
          const targetId = Number(params[0]);
          const nextExpires =
            params[1] instanceof Date ? params[1] : new Date(String(params[1]));
          const nextStatus = String(params[2]);
          const now =
            params[3] instanceof Date
              ? params[3]
              : new Date(String(params[3] ?? Date.now()));
          const found = state.conversionRules.find(
            (r) => r.id === targetId && r.expires_at === null,
          );
          if (found) {
            if (nextExpires.getTime() <= found.effective_at.getTime()) {
              const chkErr = new Error(
                'new row for relation "coin_conversion_rule" violates check constraint "chk_coin_conversion_rule_expiry"',
              ) as Error & { code?: string };
              chkErr.code = '23514';
              return Promise.reject(chkErr);
            }
            found.expires_at = nextExpires;
            found.status = nextStatus;
            found.updated_at = now;
          }
          return Promise.resolve([]);
        }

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

      if (normalized.startsWith('INSERT INTO coin_conversion_rule')) {
        const version = Number(params[0]);
        if (state.conversionRules.some((r) => r.version === version)) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "coin_conversion_rule_version_key"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }
        const effectiveAt =
          params[17] instanceof Date
            ? params[17]
            : new Date(String(params[17] ?? Date.now()));
        const expiresAt =
          params[18] instanceof Date
            ? params[18]
            : params[18]
              ? new Date(String(params[18]))
              : null;
        if (expiresAt && expiresAt.getTime() <= effectiveAt.getTime()) {
          const chkErr = new Error(
            'new row for relation "coin_conversion_rule" violates check constraint "chk_coin_conversion_rule_expiry"',
          ) as Error & { code?: string };
          chkErr.code = '23514';
          return Promise.reject(chkErr);
        }
        const parsedSources: string[] =
          typeof params[4] === 'string'
            ? (JSON.parse(params[4]) as string[])
            : Array.isArray(params[4])
              ? params[4].map((s) => String(s))
              : [];
        const auditMetadata: Record<string, unknown> =
          typeof params[21] === 'string'
            ? (JSON.parse(params[21]) as Record<string, unknown>)
            : ((params[21] as Record<string, unknown> | null) ?? {});
        const now =
          params[22] instanceof Date
            ? params[22]
            : new Date(String(params[22] ?? Date.now()));

        const nextId = Math.max(
          state.nextConversionRuleId,
          state.conversionRules.reduce((m, r) => Math.max(m, r.id), 0) + 1,
        );
        state.nextConversionRuleId = nextId + 1;

        const row: SimCoinConversionRuleRow = {
          id: nextId,
          version,
          status: String(params[1]),
          enabled: Boolean(params[2]),
          withdrawable_policy_enabled: Boolean(params[3]),
          allowed_withdrawable_sources: parsedSources,
          coin_unit: Number(params[5]),
          vnd_unit: Number(params[6]),
          rounding_mode: String(params[7]),
          min_coin_amount: Number(params[8]),
          max_coin_amount: Number(params[9]),
          fee_type: String(params[10]),
          flat_fee_vnd: Number(params[11]),
          fee_bps: Number(params[12]),
          min_net_vnd: Number(params[13]),
          quote_ttl_seconds: Number(params[14]),
          auto_reject_enabled: Boolean(params[15]),
          pending_auto_reject_after_hours:
            params[16] !== null && params[16] !== undefined
              ? Number(params[16])
              : null,
          effective_at: effectiveAt,
          expires_at: expiresAt,
          updated_by_admin_id:
            params[19] !== null && params[19] !== undefined
              ? Number(params[19])
              : null,
          change_reason:
            params[20] !== null && params[20] !== undefined
              ? String(params[20])
              : null,
          audit_metadata: auditMetadata,
          created_at: now,
          updated_at: now,
        };
        state.conversionRules.push(row);
        return Promise.resolve([
          {
            ...row,
            allowed_withdrawable_sources: [...row.allowed_withdrawable_sources],
            audit_metadata: { ...row.audit_metadata },
          },
        ]);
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
        const isVerified = params.length > 12 ? Boolean(params[12]) : false;
        const verificationStatus =
          params.length > 13 && typeof params[13] === 'string'
            ? (params[13] as SimUserBankAccountRow['verification_status'])
            : 'UNVERIFIED';
        const verifiedAt =
          params.length > 14 && params[14] !== null && params[14] !== undefined
            ? params[14] instanceof Date
              ? params[14]
              : new Date(String(params[14]))
            : null;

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
          is_verified: isVerified,
          verification_status: verificationStatus,
          verified_at: verifiedAt,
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

      if (normalized.startsWith('UPDATE user_bank_account SET is_verified =')) {
        const id = String(params[0]);
        const userId = Number(params[1]);
        const isVerified = Boolean(params[2]);
        const verificationStatus = String(params[3] ?? 'UNVERIFIED');
        const verifiedAt =
          params[4] === null || params[4] === undefined
            ? null
            : params[4] instanceof Date
              ? params[4]
              : new Date(String(params[4]));
        let patch: Record<string, unknown> = {};
        if (typeof params[5] === 'string' && params[5].trim().length > 0) {
          try {
            const parsed: unknown = JSON.parse(params[5]);
            if (typeof parsed === 'object' && parsed !== null) {
              patch = parsed as Record<string, unknown>;
            }
          } catch {
            patch = {};
          }
        }
        const now =
          params[6] instanceof Date
            ? params[6]
            : new Date(String(params[6] ?? Date.now()));
        const found = state.bankAccounts.find(
          (ba) =>
            ba.id === id &&
            ba.user_id === userId &&
            ba.status === 'ACTIVE' &&
            ba.disabled_at === null,
        );
        if (!found) {
          return Promise.resolve([]);
        }
        if (isVerified && verifiedAt === null) {
          const err = new Error(
            'new row for relation "user_bank_account" violates check constraint "chk_user_bank_account_verified_timestamp"',
          ) as Error & { code?: string };
          err.code = '23514';
          return Promise.reject(err);
        }
        found.is_verified = isVerified;
        found.verification_status = verificationStatus;
        found.verified_at = verifiedAt;
        found.audit_metadata = {
          ...(found.audit_metadata ?? {}),
          ...patch,
        };
        found.updated_at = now;
        return Promise.resolve([
          {
            ...found,
            bank_bin: String(found.bank_bin),
            audit_metadata: { ...found.audit_metadata },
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

      if (normalized.startsWith('DELETE FROM user_bank_account')) {
        const id = String(params[0]);
        const userId = Number(params[1]);
        const index = state.bankAccounts.findIndex(
          (ba) => ba.id === id && ba.user_id === userId,
        );
        if (index === -1) {
          return Promise.resolve([]);
        }
        const [removed] = state.bankAccounts.splice(index, 1);
        return Promise.resolve([
          {
            ...removed,
            bank_bin: String(removed.bank_bin),
            audit_metadata: { ...removed.audit_metadata },
          },
        ]);
      }

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS cnt FROM coin_withdrawal_request WHERE bank_account_id = $1',
        )
      ) {
        const bankAccountId = String(params[0]);
        const userId = Number(params[1]);
        const activeStatuses = new Set([
          'PENDING',
          'APPROVED',
          'PROCESSING_PAYOUT',
        ]);
        const cnt = state.withdrawalRequests.filter(
          (w) =>
            w.bank_account_id === bankAccountId &&
            w.user_id === userId &&
            activeStatuses.has(w.status),
        ).length;
        return Promise.resolve([{ cnt }]);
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
        if (
          normalized.includes("WHERE provider = 'PAYOS'") &&
          normalized.includes(
            "status IN ('PROCESSING', 'UNCERTAIN_PENDING_RECONCILE')",
          )
        ) {
          const limit = Number(params[0] ?? 50);
          const rows = state.payoutTransactions
            .filter(
              (pt) =>
                String(pt.provider ?? '').toUpperCase() === 'PAYOS' &&
                (String(pt.status ?? '').toUpperCase() === 'PROCESSING' ||
                  String(pt.status ?? '').toUpperCase() ===
                    'UNCERTAIN_PENDING_RECONCILE'),
            )
            .slice()
            .sort(
              (a, b) =>
                a.created_at.getTime() - b.created_at.getTime() ||
                a.id.localeCompare(b.id),
            )
            .slice(0, Math.max(1, limit))
            .map((pt) => ({
              ...pt,
              beneficiary_snapshot: { ...pt.beneficiary_snapshot },
              provider_payload: pt.provider_payload
                ? { ...pt.provider_payload }
                : null,
            }));
          return Promise.resolve(rows);
        }
        if (normalized.includes("WHERE provider = 'PAYOS'")) {
          const rows = state.payoutTransactions
            .filter((pt) => String(pt.provider ?? '').toUpperCase() === 'PAYOS')
            .slice()
            .sort(
              (a, b) =>
                b.created_at.getTime() - a.created_at.getTime() ||
                b.id.localeCompare(a.id),
            )
            .slice(0, 200)
            .map((pt) => ({
              ...pt,
              beneficiary_snapshot: { ...pt.beneficiary_snapshot },
              provider_payload: pt.provider_payload
                ? { ...pt.provider_payload }
                : null,
            }));
          return Promise.resolve(rows);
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

        if (
          idempotencyKey &&
          state.payoutTransactions.some(
            (pt) => pt.idempotency_key === idempotencyKey,
          )
        ) {
          const dupIdemErr = new Error(
            'duplicate key value violates unique constraint "uq_coin_payout_transaction_idempotency_key"',
          ) as Error & { code?: string };
          dupIdemErr.code = '23505';
          return Promise.reject(dupIdemErr);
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

        const nextIdempotencyKey =
          params[10] !== null && params[10] !== undefined
            ? String(params[10])
            : target.idempotency_key;
        const nextInitiatedAt =
          params[11] instanceof Date
            ? params[11]
            : params[11]
              ? new Date(String(params[11]))
              : target.initiated_at;

        if (
          nextIdempotencyKey &&
          state.payoutTransactions.some(
            (pt) => pt.id !== id && pt.idempotency_key === nextIdempotencyKey,
          )
        ) {
          const dupIdemErr = new Error(
            'duplicate key value violates unique constraint "uq_coin_payout_transaction_idempotency_key"',
          ) as Error & { code?: string };
          dupIdemErr.code = '23505';
          return Promise.reject(dupIdemErr);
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
        target.idempotency_key = nextIdempotencyKey;
        target.initiated_at = nextInitiatedAt;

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

        if (normalized.includes('SET available_quantity = $2 WHERE id = $1')) {
          const id = String(params[0]);
          const target = state.vouchers.find((v) => v.id === id);
          if (!target) {
            return Promise.resolve([]);
          }
          target.available_quantity = Number(params[1]);
          return Promise.resolve([{ id: target.id }]);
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

      if (normalized.startsWith('DELETE FROM voucher WHERE id = $1')) {
        const voucherId = String(params[0]).toLowerCase();
        const removed: Array<{ id: string }> = [];
        for (let i = state.vouchers.length - 1; i >= 0; i -= 1) {
          if (state.vouchers[i].id.toLowerCase() === voucherId) {
            removed.push({ id: state.vouchers[i].id });
            state.vouchers.splice(i, 1);
          }
        }
        return Promise.resolve(removed);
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
          if (normalized.includes('COUNT(*)')) {
            return Promise.resolve([{ count: available.length }]);
          }
          return Promise.resolve(available[0] ? [{ ...available[0] }] : []);
        }
        if (normalized.includes('WHERE id = $1')) {
          const id = String(params[0]);
          const found = state.voucherCodes.find(
            (vc) => vc.id.toLowerCase() === id.toLowerCase(),
          );
          return Promise.resolve(found ? [{ ...found }] : []);
        }
        if (
          normalized.includes('WHERE voucher_id = $1') &&
          normalized.includes('GROUP BY status')
        ) {
          const voucherId = String(params[0]).toLowerCase();
          const countsByStatus = new Map<string, number>();
          for (const vc of state.voucherCodes) {
            if (vc.voucher_id.toLowerCase() === voucherId) {
              countsByStatus.set(
                vc.status,
                (countsByStatus.get(vc.status) ?? 0) + 1,
              );
            }
          }
          return Promise.resolve(
            Array.from(countsByStatus.entries()).map(([status, count]) => ({
              status,
              count,
            })),
          );
        }
        if (normalized.includes('WHERE voucher_id = $1')) {
          const voucherId = String(params[0]).toLowerCase();
          return Promise.resolve(
            state.voucherCodes
              .filter((vc) => vc.voucher_id.toLowerCase() === voucherId)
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
        if (
          normalized.includes("SET status = 'VOIDED'") &&
          normalized.includes("WHERE voucher_id = $1 AND status = 'AVAILABLE'")
        ) {
          const voucherId = String(params[0]).toLowerCase();
          const now =
            params[1] instanceof Date
              ? params[1]
              : new Date(String(params[1] ?? Date.now()));
          const updated: Array<{ id: string }> = [];
          for (const vc of state.voucherCodes) {
            if (
              vc.voucher_id.toLowerCase() === voucherId &&
              vc.status === 'AVAILABLE'
            ) {
              vc.status = 'VOIDED';
              vc.version += 1;
              vc.updated_at = now;
              updated.push({ id: vc.id });
            }
          }
          return Promise.resolve(updated);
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
        normalized.startsWith(
          'DELETE FROM voucher_redemption WHERE voucher_id = $1',
        )
      ) {
        const voucherId = String(params[0]).toLowerCase();
        const removed: Array<{ id: string }> = [];
        for (let i = state.voucherRedemptions.length - 1; i >= 0; i -= 1) {
          if (
            state.voucherRedemptions[i].voucher_id.toLowerCase() === voucherId
          ) {
            removed.push({ id: state.voucherRedemptions[i].id });
            state.voucherRedemptions.splice(i, 1);
          }
        }
        return Promise.resolve(removed);
      }

      if (
        normalized.startsWith('DELETE FROM user_voucher WHERE voucher_id = $1')
      ) {
        const voucherId = String(params[0]).toLowerCase();
        const removed: Array<{ id: string }> = [];
        for (let i = state.userVouchers.length - 1; i >= 0; i -= 1) {
          if (state.userVouchers[i].voucher_id.toLowerCase() === voucherId) {
            removed.push({ id: state.userVouchers[i].id });
            state.userVouchers.splice(i, 1);
          }
        }
        return Promise.resolve(removed);
      }

      if (
        normalized.startsWith('DELETE FROM voucher_code WHERE voucher_id = $1')
      ) {
        const voucherId = String(params[0]).toLowerCase();
        const removed: Array<{ id: string }> = [];
        for (let i = state.voucherCodes.length - 1; i >= 0; i -= 1) {
          if (state.voucherCodes[i].voucher_id.toLowerCase() === voucherId) {
            removed.push({ id: state.voucherCodes[i].id });
            state.voucherCodes.splice(i, 1);
          }
        }
        return Promise.resolve(removed);
      }

      if (
        normalized.startsWith('SELECT COUNT(*)::int AS count FROM user_voucher')
      ) {
        if (
          normalized.includes('WHERE voucher_id = $1') &&
          !normalized.includes('user_id')
        ) {
          const voucherId = String(params[0] ?? '').toLowerCase();
          const count = state.userVouchers.filter(
            (uv) => uv.voucher_id.toLowerCase() === voucherId,
          ).length;
          return Promise.resolve([{ count }]);
        }
        const userId = Number(params[0]);
        const voucherId = String(params[1] ?? '').toLowerCase();
        const walletExchangeOnly = normalized.includes("= 'WALLET_EXCHANGE'");
        const count = state.userVouchers.filter((uv) => {
          if (
            uv.user_id !== userId ||
            uv.voucher_id.toLowerCase() !== voucherId ||
            uv.status === 'REVOKED'
          ) {
            return false;
          }
          if (!walletExchangeOnly) {
            return true;
          }
          const redemption = state.voucherRedemptions.find(
            (vr) => vr.user_voucher_id.toLowerCase() === uv.id.toLowerCase(),
          );
          const channel =
            redemption?.channel && redemption.channel.trim().length > 0
              ? redemption.channel.trim().toUpperCase()
              : uv.cost_coin_paid === 0 &&
                  String(uv.idempotency_key ?? '').startsWith('spin-voucher:')
                ? 'LUCKY_SPIN'
                : 'WALLET_EXCHANGE';
          return channel === 'WALLET_EXCHANGE';
        }).length;
        return Promise.resolve([{ count }]);
      }

      if (
        normalized.startsWith(
          'SELECT COUNT(*)::int AS count FROM voucher_redemption WHERE voucher_id = $1',
        )
      ) {
        const voucherId = String(params[0] ?? '').toLowerCase();
        const count = state.voucherRedemptions.filter(
          (vr) => vr.voucher_id.toLowerCase() === voucherId,
        ).length;
        return Promise.resolve([{ count }]);
      }

      if (normalized.startsWith('/* CHECKOUT_OWNED_VOUCHERS */')) {
        const userId = Number(params[0]);
        const joined = state.userVouchers
          .filter((uv) => uv.user_id === userId)
          .slice()
          .sort(
            (a, b) =>
              a.valid_until.getTime() - b.valid_until.getTime() ||
              a.created_at.getTime() - b.created_at.getTime(),
          )
          .flatMap((uv) => {
            const vc = state.voucherCodes.find(
              (c) => c.id.toLowerCase() === uv.voucher_code_id.toLowerCase(),
            );
            const v = state.vouchers.find(
              (item) => item.id.toLowerCase() === uv.voucher_id.toLowerCase(),
            );
            if (!vc || !v) {
              return [];
            }
            return [
              {
                user_voucher_id: uv.id,
                user_id: uv.user_id,
                voucher_id: uv.voucher_id,
                voucher_code_id: uv.voucher_code_id,
                masked_code: uv.masked_code,
                committed_title: uv.committed_title,
                committed_benefit: { ...uv.committed_benefit },
                committed_conditions: { ...uv.committed_conditions },
                valid_from: uv.valid_from,
                valid_until: uv.valid_until,
                status: uv.status,
                created_at: uv.created_at,
                code_fingerprint: vc.code_fingerprint,
                code_encrypted: vc.code_encrypted,
                voucher_source_type: v.source_type,
                voucher_conditions: { ...v.conditions },
              },
            ];
          });
        return Promise.resolve(joined);
      }

      if (normalized.startsWith('/* CHECKOUT_VOUCHER_CAMPAIGN_LOOKUP */')) {
        const codeFingerprint = String(params[0]);
        const matchedCode = state.voucherCodes.find(
          (vc) => vc.code_fingerprint === codeFingerprint,
        );
        if (matchedCode) {
          const campaign = state.vouchers.find(
            (v) => v.id.toLowerCase() === matchedCode.voucher_id.toLowerCase(),
          );
          if (campaign) {
            return Promise.resolve([
              {
                voucher_id: campaign.id,
                voucher_status: campaign.status,
                voucher_valid_from: campaign.valid_from,
                voucher_valid_until: campaign.valid_until,
                code_owner_user_id: matchedCode.issued_to_user_id,
              },
            ]);
          }
        }
        const matchedSingle = state.vouchers.find((v) => {
          const policy =
            v.conditions &&
            typeof v.conditions === 'object' &&
            !Array.isArray(v.conditions)
              ? (v.conditions.__voucherCodePolicy as
                  | Record<string, unknown>
                  | undefined)
              : undefined;
          return (
            policy !== undefined &&
            typeof policy === 'object' &&
            policy.singleCodeFingerprint === codeFingerprint
          );
        });
        if (matchedSingle) {
          return Promise.resolve([
            {
              voucher_id: matchedSingle.id,
              voucher_status: matchedSingle.status,
              voucher_valid_from: matchedSingle.valid_from,
              voucher_valid_until: matchedSingle.valid_until,
              code_owner_user_id: null,
            },
          ]);
        }
        return Promise.resolve([]);
      }

      if (normalized.startsWith('/* CHECKOUT_MARK_USER_VOUCHER_REDEEMED */')) {
        const id = String(params[0]).toLowerCase();
        const now =
          params[1] instanceof Date
            ? params[1]
            : new Date(String(params[1] ?? Date.now()));
        const target = state.userVouchers.find(
          (uv) => uv.id.toLowerCase() === id && uv.status === 'ISSUED',
        );
        if (!target) {
          return Promise.resolve([]);
        }
        target.status = 'REDEEMED';
        target.redeemed_at = now;
        target.version += 1;
        target.updated_at = now;
        return Promise.resolve([{ id: target.id }]);
      }

      if (normalized.startsWith('/* CHECKOUT_MARK_VOUCHER_CODE_REDEEMED */')) {
        const id = String(params[0]).toLowerCase();
        const now =
          params[1] instanceof Date
            ? params[1]
            : new Date(String(params[1] ?? Date.now()));
        const target = state.voucherCodes.find(
          (vc) => vc.id.toLowerCase() === id && vc.status === 'ISSUED',
        );
        if (target) {
          target.status = 'REDEEMED';
          target.redeemed_at = now;
          target.version += 1;
          target.updated_at = now;
        }
        return Promise.resolve([]);
      }

      if (
        normalized.startsWith('/* CHECKOUT_MARK_VOUCHER_REDEMPTION_USED */')
      ) {
        const userVoucherId = String(params[0]).toLowerCase();
        const now =
          params[1] instanceof Date
            ? params[1]
            : new Date(String(params[1] ?? Date.now()));
        const orderCode = String(params[2]);
        const target = state.voucherRedemptions.find(
          (vr) =>
            vr.user_voucher_id.toLowerCase() === userVoucherId &&
            vr.status === 'ISSUED',
        );
        if (target) {
          target.status = 'USED';
          target.used_at = now;
          target.order_or_usage_ref = orderCode;
          target.version += 1;
          target.updated_at = now;
        }
        return Promise.resolve([]);
      }

      if (
        normalized.startsWith('/* CHECKOUT_INCREMENT_VOUCHER_REDEEMED_COUNT */')
      ) {
        const voucherId = String(params[0]).toLowerCase();
        const now =
          params[1] instanceof Date
            ? params[1]
            : new Date(String(params[1] ?? Date.now()));
        const target = state.vouchers.find(
          (v) => v.id.toLowerCase() === voucherId,
        );
        if (target) {
          target.redeemed_count = Math.min(
            target.issued_count,
            target.redeemed_count + 1,
          );
          target.version += 1;
          target.updated_at = now;
        }
        return Promise.resolve([]);
      }

      if (normalized.startsWith('/* USER_VOUCHER_VAULT_SUMMARY */')) {
        const userId = Number(params[0]);
        const now =
          params[1] instanceof Date
            ? params[1]
            : params[1]
              ? new Date(String(params[1]))
              : new Date();
        const owned = state.userVouchers.filter((uv) => uv.user_id === userId);
        let exchangedCount = 0;
        let rewardWonCount = 0;
        let usableCount = 0;
        let usedCount = 0;
        let expiredCount = 0;

        for (const uv of owned) {
          const redemption = state.voucherRedemptions.find(
            (vr) => vr.user_voucher_id.toLowerCase() === uv.id.toLowerCase(),
          );
          const channel =
            redemption?.channel && redemption.channel.trim().length > 0
              ? redemption.channel.trim().toUpperCase()
              : uv.cost_coin_paid === 0 &&
                  String(uv.idempotency_key ?? '').startsWith('spin-voucher:')
                ? 'LUCKY_SPIN'
                : 'WALLET_EXCHANGE';
          if (channel === 'WALLET_EXCHANGE') {
            exchangedCount += 1;
          } else {
            rewardWonCount += 1;
          }
          const isExpiredByTime =
            uv.status === 'ISSUED' && uv.valid_until.getTime() <= now.getTime();
          if (uv.status === 'ISSUED' && !isExpiredByTime) {
            usableCount += 1;
          } else if (uv.status === 'REDEEMED') {
            usedCount += 1;
          } else if (uv.status === 'EXPIRED' || isExpiredByTime) {
            expiredCount += 1;
          }
        }

        return Promise.resolve([
          {
            total_all: owned.length,
            exchanged_count: exchangedCount,
            reward_won_count: rewardWonCount,
            usable_count: usableCount,
            used_count: usedCount,
            expired_count: expiredCount,
          },
        ]);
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
        const channelFilter =
          params[3] !== null && params[3] !== undefined
            ? String(params[3]).toUpperCase()
            : null;
        const searchFilter =
          params[4] !== null && params[4] !== undefined
            ? String(params[4]).toLowerCase()
            : null;
        const now =
          params[5] instanceof Date
            ? params[5]
            : params[5]
              ? new Date(String(params[5]))
              : new Date();
        const total = state.userVouchers.filter((uv) => {
          if (uv.user_id !== userId) {
            return false;
          }
          if (statusFilter !== null) {
            const isExpiredByTime =
              uv.status === 'ISSUED' &&
              uv.valid_until.getTime() <= now.getTime();
            if (statusFilter === 'ISSUED') {
              if (uv.status !== 'ISSUED' || isExpiredByTime) {
                return false;
              }
            } else if (statusFilter === 'EXPIRED') {
              if (uv.status !== 'EXPIRED' && !isExpiredByTime) {
                return false;
              }
            } else if (uv.status !== statusFilter) {
              return false;
            }
          }
          if (
            voucherIdFilter !== null &&
            uv.voucher_id.toLowerCase() !== voucherIdFilter
          ) {
            return false;
          }
          if (channelFilter !== null) {
            const redemption = state.voucherRedemptions.find(
              (vr) => vr.user_voucher_id.toLowerCase() === uv.id.toLowerCase(),
            );
            const resolvedChannel =
              redemption?.channel && redemption.channel.trim().length > 0
                ? redemption.channel.trim().toUpperCase()
                : uv.cost_coin_paid === 0 &&
                    String(uv.idempotency_key ?? '').startsWith('spin-voucher:')
                  ? 'LUCKY_SPIN'
                  : 'WALLET_EXCHANGE';
            if (resolvedChannel !== channelFilter) {
              return false;
            }
          }
          if (searchFilter !== null) {
            const voucher = state.vouchers.find(
              (v) => v.id.toLowerCase() === uv.voucher_id.toLowerCase(),
            );
            const hay = [
              uv.committed_title,
              voucher?.code_prefix ?? '',
              voucher?.partner_name ?? '',
              uv.masked_code,
            ]
              .join(' ')
              .toLowerCase();
            if (!hay.includes(searchFilter)) {
              return false;
            }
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
        const channelFilter =
          params[3] !== null && params[3] !== undefined
            ? String(params[3]).toUpperCase()
            : null;
        const searchFilter =
          params[4] !== null && params[4] !== undefined
            ? String(params[4]).toLowerCase()
            : null;
        const now =
          params[5] instanceof Date
            ? params[5]
            : params[5]
              ? new Date(String(params[5]))
              : new Date();
        const limit = Number(params[6] ?? 20);
        const offset = Number(params[7] ?? 0);

        const rows = state.userVouchers
          .filter((uv) => {
            if (uv.user_id !== userId) {
              return false;
            }
            if (statusFilter !== null) {
              const isExpiredByTime =
                uv.status === 'ISSUED' &&
                uv.valid_until.getTime() <= now.getTime();
              if (statusFilter === 'ISSUED') {
                if (uv.status !== 'ISSUED' || isExpiredByTime) {
                  return false;
                }
              } else if (statusFilter === 'EXPIRED') {
                if (uv.status !== 'EXPIRED' && !isExpiredByTime) {
                  return false;
                }
              } else if (uv.status !== statusFilter) {
                return false;
              }
            }
            if (
              voucherIdFilter !== null &&
              uv.voucher_id.toLowerCase() !== voucherIdFilter
            ) {
              return false;
            }
            if (channelFilter !== null) {
              const redemption = state.voucherRedemptions.find(
                (vr) =>
                  vr.user_voucher_id.toLowerCase() === uv.id.toLowerCase(),
              );
              const resolvedChannel =
                redemption?.channel && redemption.channel.trim().length > 0
                  ? redemption.channel.trim().toUpperCase()
                  : uv.cost_coin_paid === 0 &&
                      String(uv.idempotency_key ?? '').startsWith(
                        'spin-voucher:',
                      )
                    ? 'LUCKY_SPIN'
                    : 'WALLET_EXCHANGE';
              if (resolvedChannel !== channelFilter) {
                return false;
              }
            }
            if (searchFilter !== null) {
              const voucher = state.vouchers.find(
                (v) => v.id.toLowerCase() === uv.voucher_id.toLowerCase(),
              );
              const hay = [
                uv.committed_title,
                voucher?.code_prefix ?? '',
                voucher?.partner_name ?? '',
                uv.masked_code,
              ]
                .join(' ')
                .toLowerCase();
              if (!hay.includes(searchFilter)) {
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

      // --- coin_settings & withdrawal_settings (Prompt 35) ---
      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM coin_settings')
      ) {
        if (normalized.includes('WHERE effective_at <= $1')) {
          const nowCutoff =
            params[0] instanceof Date
              ? params[0]
              : new Date(String(params[0] ?? Date.now()));
          const effective = state.coinSettings
            .filter((cs) => cs.effective_at.getTime() <= nowCutoff.getTime())
            .slice()
            .sort(
              (a, b) =>
                b.effective_at.getTime() - a.effective_at.getTime() ||
                b.version - a.version ||
                b.id - a.id,
            )[0];
          return Promise.resolve(
            effective
              ? [
                  {
                    ...effective,
                    audit_metadata: { ...effective.audit_metadata },
                  },
                ]
              : [],
          );
        }

        const limit =
          normalized.includes('LIMIT $1') && params[0] !== undefined
            ? Number(params[0])
            : normalized.includes('LIMIT 1')
              ? 1
              : state.coinSettings.length;
        const rows = state.coinSettings
          .slice()
          .sort((a, b) => b.version - a.version || b.id - a.id)
          .slice(0, Math.max(0, limit))
          .map((cs) => ({
            ...cs,
            audit_metadata: { ...cs.audit_metadata },
          }));
        return Promise.resolve(rows);
      }

      if (
        normalized.startsWith("UPDATE coin_settings SET status = 'ARCHIVED'")
      ) {
        const now =
          params[0] instanceof Date
            ? params[0]
            : new Date(String(params[0] ?? Date.now()));
        for (const row of state.coinSettings) {
          if (
            row.status === 'ACTIVE' ||
            (row.status === 'SCHEDULED' &&
              row.effective_at.getTime() <= now.getTime())
          ) {
            row.status = 'ARCHIVED';
            row.updated_at = now;
          }
        }
        return Promise.resolve([]);
      }

      if (normalized.startsWith('INSERT INTO coin_settings')) {
        const version = Number(params[0]);
        if (state.coinSettings.some((cs) => cs.version === version)) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "coin_settings_version_key"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }
        const effectiveAt =
          params[15] instanceof Date
            ? params[15]
            : new Date(String(params[15] ?? Date.now()));
        const auditMetadata: Record<string, unknown> =
          typeof params[18] === 'string'
            ? (JSON.parse(params[18]) as Record<string, unknown>)
            : ((params[18] as Record<string, unknown> | null) ?? {});
        const now =
          params[19] instanceof Date
            ? params[19]
            : new Date(String(params[19] ?? Date.now()));

        const row: SimCoinSettingsRow = {
          id: state.nextCoinSettingsId++,
          version,
          status: String(params[1]),
          checkin_enabled: Boolean(params[2]),
          checkin_base_coins: Number(params[3]),
          checkin_milestone_streak_days: Number(params[4]),
          checkin_milestone_coins: Number(params[5]),
          checkin_schedule_days: Number(params[6]),
          referral_enabled: Boolean(params[7]),
          referral_eligible_stage: String(params[8]),
          referral_referrer_reward_coin: Number(params[9]),
          referral_referee_reward_coin: Number(params[10]),
          lucky_spin_free_enabled: Boolean(params[11]),
          lucky_spin_paid_enabled: Boolean(params[12]),
          lucky_spin_paid_cost_coin: Number(params[13]),
          lucky_spin_daily_paid_limit: Number(params[14]),
          effective_at: effectiveAt,
          updated_by_admin_id:
            params[16] !== null && params[16] !== undefined
              ? Number(params[16])
              : null,
          change_reason:
            params[17] !== null && params[17] !== undefined
              ? String(params[17])
              : null,
          audit_metadata: auditMetadata,
          created_at: now,
          updated_at: now,
        };
        state.coinSettings.push(row);
        return Promise.resolve([
          { ...row, audit_metadata: { ...row.audit_metadata } },
        ]);
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM withdrawal_settings')
      ) {
        if (normalized.includes('WHERE effective_at <= $1')) {
          const nowCutoff =
            params[0] instanceof Date
              ? params[0]
              : new Date(String(params[0] ?? Date.now()));
          const effective = state.withdrawalSettings
            .filter((ws) => ws.effective_at.getTime() <= nowCutoff.getTime())
            .slice()
            .sort(
              (a, b) =>
                b.effective_at.getTime() - a.effective_at.getTime() ||
                b.version - a.version ||
                b.id - a.id,
            )[0];
          return Promise.resolve(
            effective
              ? [
                  {
                    ...effective,
                    allowed_withdrawable_sources: [
                      ...effective.allowed_withdrawable_sources,
                    ],
                    audit_metadata: { ...effective.audit_metadata },
                  },
                ]
              : [],
          );
        }

        const limit =
          normalized.includes('LIMIT $1') && params[0] !== undefined
            ? Number(params[0])
            : normalized.includes('LIMIT 1')
              ? 1
              : state.withdrawalSettings.length;
        const rows = state.withdrawalSettings
          .slice()
          .sort((a, b) => b.version - a.version || b.id - a.id)
          .slice(0, Math.max(0, limit))
          .map((ws) => ({
            ...ws,
            allowed_withdrawable_sources: [...ws.allowed_withdrawable_sources],
            audit_metadata: { ...ws.audit_metadata },
          }));
        return Promise.resolve(rows);
      }

      if (
        normalized.startsWith(
          "UPDATE withdrawal_settings SET status = 'ARCHIVED'",
        )
      ) {
        const now =
          params[0] instanceof Date
            ? params[0]
            : new Date(String(params[0] ?? Date.now()));
        for (const row of state.withdrawalSettings) {
          if (
            row.status === 'ACTIVE' ||
            (row.status === 'SCHEDULED' &&
              row.effective_at.getTime() <= now.getTime())
          ) {
            row.status = 'ARCHIVED';
            row.updated_at = now;
          }
        }
        return Promise.resolve([]);
      }

      if (normalized.startsWith('INSERT INTO withdrawal_settings')) {
        const version = Number(params[0]);
        if (state.withdrawalSettings.some((ws) => ws.version === version)) {
          const dupErr = new Error(
            'duplicate key value violates unique constraint "withdrawal_settings_version_key"',
          ) as Error & { code?: string };
          dupErr.code = '23505';
          return Promise.reject(dupErr);
        }
        const parsedSources: string[] =
          typeof params[4] === 'string'
            ? (JSON.parse(params[4]) as string[])
            : Array.isArray(params[4])
              ? params[4].map((s) => String(s))
              : [];
        const effectiveAt =
          params[12] instanceof Date
            ? params[12]
            : new Date(String(params[12] ?? Date.now()));
        const auditMetadata: Record<string, unknown> =
          typeof params[15] === 'string'
            ? (JSON.parse(params[15]) as Record<string, unknown>)
            : ((params[15] as Record<string, unknown> | null) ?? {});
        const now =
          params[16] instanceof Date
            ? params[16]
            : new Date(String(params[16] ?? Date.now()));

        const row: SimWithdrawalSettingsRow = {
          id: state.nextWithdrawalSettingsId++,
          version,
          status: String(params[1]),
          enabled: Boolean(params[2]),
          withdrawable_policy_enabled: Boolean(params[3]),
          allowed_withdrawable_sources: parsedSources,
          min_coin_amount: Number(params[5]),
          max_coin_amount: Number(params[6]),
          daily_max_coin: Number(params[7]),
          daily_max_count: Number(params[8]),
          cooldown_seconds: Number(params[9]),
          auto_reject_enabled: Boolean(params[10]),
          pending_auto_reject_after_hours:
            params[11] !== null && params[11] !== undefined
              ? Number(params[11])
              : null,
          effective_at: effectiveAt,
          updated_by_admin_id:
            params[13] !== null && params[13] !== undefined
              ? Number(params[13])
              : null,
          change_reason:
            params[14] !== null && params[14] !== undefined
              ? String(params[14])
              : null,
          audit_metadata: auditMetadata,
          created_at: now,
          updated_at: now,
        };
        state.withdrawalSettings.push(row);
        return Promise.resolve([
          {
            ...row,
            allowed_withdrawable_sources: [...row.allowed_withdrawable_sources],
            audit_metadata: { ...row.audit_metadata },
          },
        ]);
      }

      return Promise.reject(new Error(`Unsupported test SQL: ${normalized}`));
    };

    return {
      queryRunner: { isTransactionActive: inTransaction },
      query,
    } as unknown as EntityManager;
  };

  const dataSource = {
    isInitialized: true,
    query: (sql: string, params?: unknown[]): Promise<unknown> =>
      buildManager(committed, false).query(sql, params),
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
  overrides?: Array<{ token: unknown; value: unknown }>;
  enableSwagger?: boolean;
  enableShutdownHooks?: boolean;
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
  const builder = Test.createTestingModule({
    imports: [configModule, BillingHttpModule, ...(options.imports ?? [])],
    controllers: options.controllers ?? [],
  });
  for (const override of options.overrides ?? []) {
    builder.overrideProvider(override.token).useValue(override.value);
  }
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication();
  if (options.enableShutdownHooks) {
    app.enableShutdownHooks();
  }
  app.setGlobalPrefix('api', { exclude: ['/', '/health'] });
  app.enableVersioning({ type: VersioningType.URI });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: false,
    }),
  );
  if (options.enableSwagger) {
    const swaggerBuilder = new DocumentBuilder()
      .setTitle('GiftMatch — SVC-5: Billing & Gift Coin Service API')
      .setDescription(
        'Microservice M09 (Thanh toán gói Subscription QR payOS & Nhắc gia hạn email) & M10 (Ví Gift Coin, Tra cứu VietQR & Chi hộ tự động payOS)',
      )
      .setVersion('1.0.0')
      .addBearerAuth({
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Nhập JWT Access Token',
      })
      .addTag(SWAGGER_TAG_SUBSCRIPTION, 'Gói dịch vụ và cổng thanh toán')
      .addTag(SWAGGER_TAG_WALLET, 'Ví Gift Coin và nhiệm vụ nhận thưởng')
      .addTag(SWAGGER_TAG_HEALTH, 'Kiểm tra trạng thái hoạt động SVC-5');
    const document = SwaggerModule.createDocument(app, swaggerBuilder.build());
    SwaggerModule.setup('docs', app, document, {
      customSiteTitle:
        'GiftMatch — SVC-5: Billing & Gift Coin Service API — OpenAPI Docs',
      jsonDocumentUrl: 'docs/json',
      yamlDocumentUrl: 'docs/yaml',
    });
  }
  await app.init();
  enableExpressRawBodyCapture(app.getHttpAdapter());
  await app.listen(0, '127.0.0.1');
  const httpServer = app.getHttpServer() as { unref?: () => void };
  if (typeof httpServer.unref === 'function') {
    httpServer.unref();
  }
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

/** "YYYY-MM-DD HH:mm:ss" theo giờ Việt Nam (UTC+7). */
export function vietnamNow(offsetSeconds = 0): string {
  return new Date(Date.now() + offsetSeconds * 1000 + 7 * 3600 * 1000)
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');
}
