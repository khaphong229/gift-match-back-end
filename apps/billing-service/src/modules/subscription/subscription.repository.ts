import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { redactAdminSensitiveData } from '../../common/utils/admin-redaction.util';
import {
  getCurrentAuditRequestId,
  sanitizeAuditRequestId,
} from '../../common/utils/audit-request-context.util';
import { isEncryptedMandateSecret } from '../../common/utils/mandate-crypto.util';
import { unwrapReturningRows } from '../../common/utils/typeorm-query.util';
import { pgErrorCode } from '../wallet/coin-ledger.service';
import { CheckoutPaymentLinkDto } from './dto/checkout-subscription.dto';
import { CheckoutPaymentMethod } from './payment-provider.adapter';

export type DirectDebitMandateStatus =
  | 'PENDING'
  | 'ACTIVE'
  | 'REVOKED'
  | 'EXPIRED'
  | 'FAILED'
  | 'UNLINK_UNKNOWN';

export type DirectDebitActivationSource =
  | 'TINGEE_REGISTER_WEBHOOK'
  | 'ADMIN_SYNC'
  | 'MIGRATED';

export type DirectDebitChargeConfirmationState =
  | 'NONE'
  | 'PENDING_CONFIRMATION'
  | 'CONFIRMED'
  | 'DECLINED'
  | 'AWAITING_ACCOUNT_CONFIRMATION'
  | 'PROVIDER_MANAGED'
  | 'CONFIRMED_FOR_CURRENT_CYCLE'
  | 'NOT_APPLICABLE';

export type SubscriptionRenewalAttemptStatus =
  | 'IN_PROGRESS'
  | 'UNCERTAIN_PENDING_RECONCILE'
  | 'SUCCEEDED'
  | 'FAILED_RETRYABLE'
  | 'FAILED_TERMINAL'
  | 'SKIPPED';
import {
  buildPlanEntitlementSnapshot,
  DEFAULT_FREE_PLAN_CATALOG_ITEM,
  mapPlanCodeToTier,
  mapPlanFeaturesToCamelCase,
  SubscriptionEntitlementSnapshot,
  SubscriptionPlanCatalogItem,
} from './subscription-entitlement.policy';
import { CheckoutAppliedVoucherSnapshot } from './voucher-discount.policy';

export interface OwnedVoucherCheckoutRow {
  user_voucher_id: string;
  user_id: number | string;
  voucher_id: string;
  voucher_code_id: string;
  masked_code: string;
  committed_title: string;
  committed_benefit: Record<string, unknown> | null;
  committed_conditions: Record<string, unknown> | null;
  valid_from: Date | string;
  valid_until: Date | string;
  status: string;
  created_at: Date | string;
  code_fingerprint: string;
  code_encrypted: string;
  voucher_source_type: string;
  voucher_conditions: Record<string, unknown> | null;
}

export interface VoucherCampaignLookupRow {
  voucher_id: string;
  voucher_status: string;
  voucher_valid_from: Date | string;
  voucher_valid_until: Date | string;
  code_owner_user_id: number | string | null;
}

export interface PlanRow {
  id: number | string;
  code: string;
  tier?: string | null;
  name: string;
  description: string | null;
  price: number | string;
  billing_cycle_days: number | string;
  trial_days?: number | string | null;
  features: Record<string, unknown> | null;
  is_active: boolean;
  effective_at?: Date | string | null;
  created_by_admin_id?: number | string | null;
  updated_by_admin_id?: number | string | null;
  audit_trail?: unknown[] | null;
  version?: number | string;
  deleted_at?: Date | string | null;
  created_at?: Date | string | null;
  updated_at?: Date | string | null;
}

export interface UserSubscriptionJoinedRow {
  id: number | string;
  user_id: number | string;
  plan_id: number | string;
  status: string;
  started_at: Date | string | null;
  expires_at: Date | string | null;
  auto_renew: boolean;
  next_billing_at: Date | string | null;
  preferred_provider: string | null;
  renewal_metadata: Record<string, unknown> | null;
  cancelled_at: Date | string | null;
  renewal_reminder_sent_at?: Date | string | null;
  renewal_reminder_for_expires_at?: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  plan_code: string;
  plan_name: string;
  plan_description: string | null;
  plan_price: number | string;
  plan_billing_cycle_days: number | string;
  plan_features: Record<string, unknown> | null;
}

export interface PaymentTransactionJoinedRow {
  id: string;
  user_id: number | string;
  subscription_id: number | string | null;
  plan_id: number | string;
  order_code: string;
  payos_order_code?: number | string | null;
  transaction_type: string;
  amount: number | string;
  amount_paid: number | string;
  provider: string;
  provider_tx_id: string | null;
  payment_data: Record<string, unknown> | null;
  plan_snapshot?: Record<string, unknown> | null;
  idempotency_key?: string | null;
  request_fingerprint?: string | null;
  version?: number | string | null;
  expires_at?: Date | string | null;
  status: string;
  paid_at: Date | string | null;
  created_at: Date | string;
  plan_code: string;
  plan_name: string;
  plan_price: number | string;
  plan_billing_cycle_days: number | string;
  plan_features: Record<string, unknown> | null;
}

export interface DirectDebitMandateRecord {
  mandateId: string;
  userId: number;
  provider: string;
  status: string;
  authorizedAt: string | null;
  bankBin?: string | null;
  bankCode?: string | null;
  accountNumber?: string | null;
  accountHolder?: string | null;
}

export interface DirectDebitMandateRow {
  id: string;
  user_id: number | string;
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
  status: DirectDebitMandateStatus;
  activation_source: DirectDebitActivationSource | null;
  requires_account_confirmation_per_charge: boolean;
  charge_confirmation_state: DirectDebitChargeConfirmationState;
  requires_reconciliation: boolean;
  last_reconciliation_error: string | null;
  activated_at: Date | string | null;
  revoked_at: Date | string | null;
  revoke_reason: string | null;
  expires_at: Date | string | null;
  audit_metadata: Record<string, unknown> | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertDirectDebitMandateInput {
  id?: string;
  userId: number;
  provider?: string;
  providerRequestId: string;
  subscriptionId?: string | null;
  encryptedTokenRef?: string | null;
  encryptedPhone: string;
  maskedPhone: string;
  bankBin: string;
  bankCode: string;
  bankName: string;
  maskedAccount?: string | null;
  accountHolderName?: string | null;
  returnUrl: string;
  authorizationUrl?: string | null;
  status?: DirectDebitMandateStatus;
  activationSource?: DirectDebitActivationSource | null;
  requiresAccountConfirmationPerCharge?: boolean;
  chargeConfirmationState?: DirectDebitChargeConfirmationState;
  requiresReconciliation?: boolean;
  lastReconciliationError?: string | null;
  activatedAt?: Date | null;
  revokedAt?: Date | null;
  revokeReason?: string | null;
  expiresAt?: Date | null;
  auditMetadata?: Record<string, unknown>;
  createdAt?: Date;
}

export interface UpdateDirectDebitMandatePatch {
  subscriptionId?: string | null;
  encryptedTokenRef?: string | null;
  maskedAccount?: string | null;
  accountHolderName?: string | null;
  authorizationUrl?: string | null;
  status?: DirectDebitMandateStatus;
  activationSource?: DirectDebitActivationSource | null;
  requiresAccountConfirmationPerCharge?: boolean;
  chargeConfirmationState?: DirectDebitChargeConfirmationState;
  requiresReconciliation?: boolean;
  lastReconciliationError?: string | null;
  activatedAt?: Date | null;
  revokedAt?: Date | null;
  revokeReason?: string | null;
  expiresAt?: Date | null;
  auditMetadata?: Record<string, unknown>;
  updatedAt?: Date;
}

export interface SubscriptionRenewalAttemptRow {
  id: string;
  subscription_id: number | string;
  user_id: number | string;
  plan_id: number | string;
  mandate_id: string;
  billing_period_key: string;
  attempt: number | string;
  provider: string;
  provider_request_id: string;
  provider_tx_id: string | null;
  payment_transaction_id: string | null;
  amount: number | string;
  currency: string;
  price_snapshot: Record<string, unknown> | null;
  status: SubscriptionRenewalAttemptStatus;
  failure_code: string | null;
  failure_message: string | null;
  worker_id: string | null;
  lease_until: Date | string | null;
  next_retry_at: Date | string | null;
  period_start_at: Date | string;
  period_end_at: Date | string;
  completed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertSubscriptionRenewalAttemptInput {
  id?: string;
  subscriptionId: number;
  userId: number;
  planId: number;
  mandateId: string;
  billingPeriodKey: string;
  attempt: number;
  provider?: string;
  providerRequestId: string;
  providerTxId?: string | null;
  paymentTransactionId?: string | null;
  amount: number;
  currency?: string;
  priceSnapshot?: Record<string, unknown>;
  status?: SubscriptionRenewalAttemptStatus;
  failureCode?: string | null;
  failureMessage?: string | null;
  workerId?: string | null;
  leaseUntil?: Date | null;
  nextRetryAt?: Date | null;
  periodStartAt: Date;
  periodEndAt: Date;
  completedAt?: Date | null;
  createdAt?: Date;
}

export interface UpdateSubscriptionRenewalAttemptPatch {
  providerTxId?: string | null;
  paymentTransactionId?: string | null;
  status?: SubscriptionRenewalAttemptStatus;
  failureCode?: string | null;
  failureMessage?: string | null;
  workerId?: string | null;
  leaseUntil?: Date | null;
  nextRetryAt?: Date | null;
  completedAt?: Date | null;
  updatedAt?: Date;
}

export interface SupportedBankRow {
  id: number | string;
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
  display_order: number | string;
  note?: string | null;
  existing_mandate_policy?: string | null;
  version: number | string;
  audit_metadata: Record<string, unknown> | null;
  audit_trail?: unknown[] | null;
  verified_by: string | null;
  created_by: string | null;
  updated_by: string | null;
  deleted_at?: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface UpsertSupportedBankInput {
  bankBin: string;
  bankCode: string;
  bankName: string;
  shortName?: string | null;
  logoUrl?: string | null;
  provider?: string;
  providerSupported: boolean;
  verifiedAt?: Date | string | null;
  source: string;
  enabled: boolean;
  displayOrder?: number;
  version?: number;
  auditMetadata?: Record<string, unknown>;
  verifiedBy?: string | null;
  createdBy?: string | null;
  updatedBy?: string | null;
}

export type InboxMessageStatus =
  | 'RECEIVED'
  | 'PROCESSED'
  | 'IGNORED'
  | 'FAILED'
  | 'DEAD';

export interface InboxMessageRow {
  id: number | string;
  source: string;
  message_id: string;
  message_type: string | null;
  payload_hash: string;
  payload: Record<string, unknown> | null;
  signature_verified: boolean;
  status: InboxMessageStatus;
  attempts: number;
  last_error: string | null;
  received_at: Date | string;
  processed_at: Date | string | null;
}

export type OutboxEventStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'PUBLISHED'
  | 'FAILED'
  | 'DEAD';

export interface OutboxEventRow {
  id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  destination: string;
  payload: Record<string, unknown>;
  headers: Record<string, unknown>;
  dedupe_key: string | null;
  status: OutboxEventStatus;
  attempts: number;
  available_at: Date | string;
  locked_until: Date | string | null;
  last_error: string | null;
  published_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface ReconciliationConflictRecord {
  detectedAt: string;
  reason: string;
  orderCode: string;
  existingStatus: string;
  incomingStatus: string;
  existingProviderTxId: string | null;
  incomingProviderTxId: string | null;
  expectedAmount: number;
  receivedAmount: number | null;
  source: string;
}

export function mapPlanRowToCatalogItem(
  row: PlanRow,
): SubscriptionPlanCatalogItem {
  const code = row.code.trim().toUpperCase();
  const tier = mapPlanCodeToTier(code, row.tier ?? null);
  const price = Number(row.price);
  const billingCycleDays = Number(row.billing_cycle_days);
  return {
    id: Number(row.id),
    code,
    tier,
    name: row.name,
    description: row.description ?? null,
    price,
    currency: 'VND',
    billingCycleDays,
    features: mapPlanFeaturesToCamelCase(row.features, tier),
  };
}

export function toIsoOrNull(
  value: Date | string | null | undefined,
): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function readObjString(
  obj: Record<string, unknown>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function extractMandateRecordFromRow(
  row: UserSubscriptionJoinedRow,
): DirectDebitMandateRecord | null {
  const meta = row.renewal_metadata;
  if (!meta || typeof meta !== 'object') {
    return null;
  }
  const rawMandate =
    typeof meta.mandate === 'object' && meta.mandate !== null
      ? (meta.mandate as Record<string, unknown>)
      : meta;
  const mandateId = readObjString(rawMandate, [
    'mandateId',
    'mandate_id',
    'mandateRef',
    'mandate_ref',
  ]);
  if (!mandateId) {
    return null;
  }
  const provider =
    readObjString(rawMandate, ['provider']) ??
    row.preferred_provider?.trim() ??
    'TINGEE';
  const status =
    readObjString(rawMandate, ['status', 'mandateStatus', 'mandate_status']) ??
    'ACTIVE';
  const authorizedAt = readObjString(rawMandate, [
    'authorizedAt',
    'authorized_at',
    'createdAt',
    'created_at',
  ]);
  const rawPaymentMethod =
    typeof meta.paymentMethod === 'object' && meta.paymentMethod !== null
      ? (meta.paymentMethod as Record<string, unknown>)
      : rawMandate;

  return {
    mandateId,
    userId: Number(row.user_id),
    provider: provider.toUpperCase(),
    status: status.toUpperCase(),
    authorizedAt,
    bankBin:
      readObjString(rawPaymentMethod, ['bankBin', 'bank_bin']) ??
      readObjString(rawMandate, ['bankBin', 'bank_bin']),
    bankCode: readObjString(rawPaymentMethod, ['bankCode', 'bank_code']),
    accountNumber: readObjString(rawPaymentMethod, [
      'accountNumber',
      'account_number',
    ]),
    accountHolder: readObjString(rawPaymentMethod, [
      'accountHolder',
      'account_holder',
    ]),
  };
}

@Injectable()
export class SubscriptionRepository {
  private readonly mandateFixtures = new Map<
    string,
    DirectDebitMandateRecord
  >();
  private readonly fallbackDirectDebitMandates = new Map<
    string,
    DirectDebitMandateRow
  >();
  private readonly fallbackRenewalAttempts = new Map<
    string,
    SubscriptionRenewalAttemptRow
  >();
  private readonly fallbackSupportedBanks = new Map<string, SupportedBankRow>();
  private readonly fallbackInbox = new Map<string, InboxMessageRow>();
  private readonly fallbackOutbox = new Map<string, OutboxEventRow>();
  private nextFallbackMandateSeq = 1;
  private nextFallbackRenewalSeq = 1;
  private nextFallbackSupportedBankId = 1;
  private nextFallbackInboxId = 1;
  private nextFallbackOutboxSeq = 1;

  /**
   * Đăng ký mandate fixture phục vụ kiểm thử / UAT (không chạm schema gốc).
   */
  registerMandateFixture(mandate: DirectDebitMandateRecord): void {
    this.mandateFixtures.set(mandate.mandateId.trim(), {
      ...mandate,
      mandateId: mandate.mandateId.trim(),
      provider: mandate.provider.trim().toUpperCase(),
      status: mandate.status.trim().toUpperCase(),
    });
  }

  clearMandateFixtures(): void {
    this.mandateFixtures.clear();
    this.fallbackDirectDebitMandates.clear();
    this.fallbackRenewalAttempts.clear();
  }

  /**
   * Lấy danh sách gói dịch vụ ĐANG KÍCH HOẠT (`is_active = true`, chưa xoá mềm)
   * sắp xếp theo giá tăng dần (`price ASC, id ASC`).
   * Hỗ trợ cả schema trước và sau migration M003 (`42703` fallback).
   */
  async findActivePlans(
    manager: EntityManager,
  ): Promise<SubscriptionPlanCatalogItem[]> {
    try {
      const rows: PlanRow[] = await manager.query(
        `SELECT id, code, name, description, price, billing_cycle_days, features, is_active
           FROM subscription_plan
          WHERE is_active = true
            AND deleted_at IS NULL
          ORDER BY price ASC, id ASC`,
      );
      return rows.map((row) => mapPlanRowToCatalogItem(row));
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: PlanRow[] = await manager.query(
        `SELECT id, code, name, description, price, billing_cycle_days, features, is_active
           FROM subscription_plan
          WHERE is_active = true
          ORDER BY price ASC, id ASC`,
      );
      return rows.map((row) => mapPlanRowToCatalogItem(row));
    }
  }

  /**
   * Tìm gói dịch vụ đang active theo mã `code` kèm `version` (nếu đã chạy M003).
   */
  async findActivePlanWithVersionByCode(
    manager: EntityManager,
    code: string,
  ): Promise<{ plan: SubscriptionPlanCatalogItem; version: number } | null> {
    const normalizedCode = code.trim().toUpperCase();
    try {
      const rows: PlanRow[] = await manager.query(
        `SELECT id, code, name, description, price, billing_cycle_days, features, is_active, version
           FROM subscription_plan
          WHERE code = $1
            AND is_active = true
            AND deleted_at IS NULL
          LIMIT 1`,
        [normalizedCode],
      );
      if (rows.length === 0) {
        return null;
      }
      const rawVersion = Number(rows[0].version ?? 1);
      return {
        plan: mapPlanRowToCatalogItem(rows[0]),
        version:
          Number.isFinite(rawVersion) && rawVersion >= 1 ? rawVersion : 1,
      };
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: PlanRow[] = await manager.query(
        `SELECT id, code, name, description, price, billing_cycle_days, features, is_active
           FROM subscription_plan
          WHERE code = $1
            AND is_active = true
          LIMIT 1`,
        [normalizedCode],
      );
      if (rows.length === 0) {
        return null;
      }
      return {
        plan: mapPlanRowToCatalogItem(rows[0]),
        version: 1,
      };
    }
  }

  /**
   * Tìm gói dịch vụ đang active theo mã `code` (ví dụ: `FREE`, `PLUS_MONTHLY`, `PRO_YEARLY`).
   */
  async findActivePlanByCode(
    manager: EntityManager,
    code: string,
  ): Promise<SubscriptionPlanCatalogItem | null> {
    const found = await this.findActivePlanWithVersionByCode(manager, code);
    return found ? found.plan : null;
  }

  /**
   * Lấy cấu hình gói `FREE` từ DB; nếu bảng chưa seed gói `FREE` thì trả cấu hình mặc định chuẩn DDL.
   * Tuyệt đối KHÔNG tự ghi vào bảng `user_subscription`.
   */
  async findFreePlanOrDefault(
    manager: EntityManager,
  ): Promise<SubscriptionPlanCatalogItem> {
    const dbFree = await this.findActivePlanByCode(manager, 'FREE');
    return dbFree ?? DEFAULT_FREE_PLAN_CATALOG_ITEM;
  }

  /**
   * Đọc danh sách các bản ghi `user_subscription` của một người dùng (kèm thông tin gói `subscription_plan`).
   */
  async findUserSubscriptions(
    manager: EntityManager,
    userId: number,
  ): Promise<UserSubscriptionJoinedRow[]> {
    return manager.query(
      `SELECT us.id,
              us.user_id,
              us.plan_id,
              us.status,
              us.started_at,
              us.expires_at,
              us.auto_renew,
              us.next_billing_at,
              us.preferred_provider,
              us.renewal_metadata,
              us.cancelled_at,
              us.created_at,
              us.updated_at,
              sp.code AS plan_code,
              sp.name AS plan_name,
              sp.description AS plan_description,
              sp.price AS plan_price,
              sp.billing_cycle_days AS plan_billing_cycle_days,
              sp.features AS plan_features
         FROM user_subscription us
         JOIN subscription_plan sp ON sp.id = us.plan_id
        WHERE us.user_id = $1
        ORDER BY us.id DESC`,
      [userId],
    );
  }

  /**
   * Truy vấn toàn bộ mandate từ `direct_debit_mandate`, `user_subscription.renewal_metadata` và mandate fixtures.
   */
  async findAllMandates(
    manager: EntityManager,
  ): Promise<DirectDebitMandateRecord[]> {
    const allSubs =
      await this.findAllUserSubscriptionsForReconciliation(manager);
    const byId = new Map<string, DirectDebitMandateRecord>();

    const tableMandates = await this.findAllDirectDebitMandates(manager);
    for (const row of tableMandates) {
      byId.set(row.id, {
        mandateId: row.id,
        userId: Number(row.user_id),
        provider: String(row.provider).toUpperCase(),
        status: String(row.status).toUpperCase(),
        authorizedAt: toIsoOrNull(row.activated_at ?? row.created_at),
        bankBin: String(row.bank_bin),
        bankCode: row.bank_code,
        accountNumber: row.masked_account ?? null,
        accountHolder: row.account_holder_name ?? null,
      });
    }

    for (const row of allSubs) {
      const extracted = extractMandateRecordFromRow(row);
      if (extracted && !byId.has(extracted.mandateId)) {
        byId.set(extracted.mandateId, extracted);
      }
    }
    for (const [id, fixture] of this.mandateFixtures.entries()) {
      byId.set(id, fixture);
    }
    return [...byId.values()];
  }

  /**
   * Đọc các giao dịch thanh toán gần nhất của người dùng (hỗ trợ cả trước và sau M003).
   */
  async findUserPaymentTransactions(
    manager: EntityManager,
    userId: number,
  ): Promise<PaymentTransactionJoinedRow[]> {
    try {
      return await manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.plan_snapshot,
                pt.idempotency_key,
                pt.request_fingerprint,
                pt.version,
                pt.expires_at,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE pt.user_id = $1
            AND pt.deleted_at IS NULL
          ORDER BY pt.created_at DESC, pt.id DESC
          LIMIT 20`,
        [userId],
      );
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      return manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE pt.user_id = $1
          ORDER BY pt.created_at DESC, pt.id DESC
          LIMIT 20`,
        [userId],
      );
    }
  }

  /**
   * Đọc toàn bộ giao dịch thanh toán của người dùng để phục vụ phân trang, lọc và sắp xếp lịch sử (`GET /api/v1/payments/history`).
   */
  async findAllUserPaymentTransactions(
    manager: EntityManager,
    userId: number,
  ): Promise<PaymentTransactionJoinedRow[]> {
    try {
      return await manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.plan_snapshot,
                pt.idempotency_key,
                pt.request_fingerprint,
                pt.version,
                pt.expires_at,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE pt.user_id = $1
            AND pt.deleted_at IS NULL
          ORDER BY pt.created_at DESC, pt.id DESC`,
        [userId],
      );
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      return manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE pt.user_id = $1
          ORDER BY pt.created_at DESC, pt.id DESC`,
        [userId],
      );
    }
  }

  /**
   * Tìm giao dịch checkout theo `(user_id, idempotency_key)` để chống tạo đơn trùng lặp.
   */
  async findPaymentByIdempotencyKey(
    manager: EntityManager,
    userId: number,
    idempotencyKey: string,
  ): Promise<PaymentTransactionJoinedRow | null> {
    try {
      const rows: PaymentTransactionJoinedRow[] = await manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.plan_snapshot,
                pt.idempotency_key,
                pt.request_fingerprint,
                pt.version,
                pt.expires_at,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE pt.user_id = $1 AND pt.idempotency_key = $2
            AND pt.deleted_at IS NULL
          LIMIT 1`,
        [userId, idempotencyKey],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const userRows = await this.findUserPaymentTransactions(manager, userId);
      return (
        userRows.find(
          (row) =>
            row.idempotency_key === idempotencyKey ||
            (typeof row.payment_data === 'object' &&
              row.payment_data !== null &&
              row.payment_data.idempotencyKey === idempotencyKey),
        ) ?? null
      );
    }
  }

  /**
   * Tạo bản ghi `payment_transaction` ở trạng thái `PENDING` kèm `plan_snapshot`,
   * `idempotency_key`, `request_fingerprint`, `expires_at`, `version` (nếu đã chạy M003).
   */
  async createPendingPaymentTransaction(
    manager: EntityManager,
    params: {
      userId: number;
      plan: SubscriptionPlanCatalogItem;
      planVersion?: number;
      amount?: number;
      originalAmount?: number;
      discountAmount?: number;
      subtotalAmount?: number;
      vatRate?: number;
      vatAmount?: number;
      appliedVoucher?: CheckoutAppliedVoucherSnapshot | null;
      orderCode: string;
      payosOrderCode?: number | null;
      transactionType?: 'INITIAL' | 'RENEWAL';
      provider: string;
      paymentMethod?: CheckoutPaymentMethod;
      qrCodeUrl: string;
      qrCode?: string | null;
      qrCodeImage?: string | null;
      qrAccount?: string | null;
      accountName?: string | null;
      bankName?: string | null;
      bankBin?: string | null;
      referenceLabelCode?: string | null;
      transferContent?: string | null;
      checkoutUrl?: string | null;
      returnUrl?: string | null;
      cancelUrl?: string | null;
      idempotencyKey?: string | null;
      requestFingerprint?: string | null;
      expiresAt?: Date | null;
      paymentLink?: CheckoutPaymentLinkDto | null;
      createdAt: Date;
    },
  ): Promise<{ id: string; snapshot: SubscriptionEntitlementSnapshot }> {
    const version = Math.max(
      1,
      Math.trunc(params.planVersion ?? params.plan.version ?? 1),
    );
    const payableAmount =
      typeof params.amount === 'number' && Number.isFinite(params.amount)
        ? Math.max(0, Math.round(params.amount))
        : params.plan.price;
    const originalAmount =
      typeof params.originalAmount === 'number' &&
      Number.isFinite(params.originalAmount)
        ? Math.max(0, Math.round(params.originalAmount))
        : params.plan.price;
    const discountAmount =
      typeof params.discountAmount === 'number' &&
      Number.isFinite(params.discountAmount)
        ? Math.max(0, Math.round(params.discountAmount))
        : Math.max(0, originalAmount - payableAmount);
    const subtotalAmount =
      typeof params.subtotalAmount === 'number' &&
      Number.isFinite(params.subtotalAmount)
        ? Math.max(0, Math.round(params.subtotalAmount))
        : Math.max(0, originalAmount - discountAmount);
    const vatRate =
      typeof params.vatRate === 'number' &&
      Number.isFinite(params.vatRate) &&
      params.vatRate >= 0 &&
      params.vatRate <= 1
        ? params.vatRate
        : 0;
    const vatAmount =
      typeof params.vatAmount === 'number' && Number.isFinite(params.vatAmount)
        ? Math.max(0, Math.round(params.vatAmount))
        : 0;
    const snapshot = buildPlanEntitlementSnapshot(
      params.plan,
      params.createdAt,
      version,
    );
    snapshot.amount = payableAmount;
    const paymentMethod: CheckoutPaymentMethod =
      params.paymentMethod ?? 'BANK_TRANSFER';
    const transactionType = params.transactionType ?? 'INITIAL';
    const payosOrderCode =
      typeof params.payosOrderCode === 'number' &&
      Number.isSafeInteger(params.payosOrderCode) &&
      params.payosOrderCode > 0
        ? params.payosOrderCode
        : null;
    const paymentData: Record<string, unknown> = {
      payosOrderCode,
      qrCodeUrl: params.qrCodeUrl,
      qrCode: params.qrCode ?? null,
      qrCodeImage: params.qrCodeImage ?? null,
      qrAccount: params.qrAccount ?? null,
      accountName: params.accountName ?? null,
      bankName: params.bankName ?? null,
      bankBin: params.bankBin ?? null,
      referenceLabelCode: params.referenceLabelCode ?? null,
      transferContent: params.transferContent ?? null,
      checkoutUrl: params.checkoutUrl ?? params.qrCodeUrl,
      paymentMethod,
      autoRenewConsent: false,
      returnUrl: params.returnUrl ?? null,
      cancelUrl: params.cancelUrl ?? null,
      idempotencyKey: params.idempotencyKey ?? null,
      requestFingerprint: params.requestFingerprint ?? null,
      expiresAt: params.expiresAt ? params.expiresAt.toISOString() : null,
      paymentLink: params.paymentLink ?? null,
      originalAmount,
      discountAmount,
      subtotalAmount,
      vatRate,
      vatAmount,
      appliedVoucher: params.appliedVoucher ?? null,
      planSnapshot: snapshot,
    };

    try {
      const inserted: Array<{ id: string }> = await manager.query(
        `INSERT INTO payment_transaction
           (user_id, plan_id, order_code, payos_order_code, transaction_type, amount, amount_paid, provider, payment_data, plan_snapshot, idempotency_key, request_fingerprint, expires_at, version, status, created_at, updated_at)
         VALUES ($1, $2, $3, $13, $14, $4, 0, $5, $6::jsonb, $7::jsonb, $8, $9, $10, $11, 'PENDING', $12, $12)
         RETURNING id`,
        [
          params.userId,
          params.plan.id,
          params.orderCode,
          payableAmount,
          params.provider,
          JSON.stringify(paymentData),
          JSON.stringify(snapshot),
          params.idempotencyKey ?? null,
          params.requestFingerprint ?? null,
          params.expiresAt ?? null,
          version,
          params.createdAt,
          payosOrderCode,
          transactionType,
        ],
      );
      return {
        id: inserted[0]?.id ?? params.orderCode,
        snapshot,
      };
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      try {
        const inserted: Array<{ id: string }> = await manager.query(
          `INSERT INTO payment_transaction
             (user_id, plan_id, order_code, transaction_type, amount, amount_paid, provider, payment_data, plan_snapshot, idempotency_key, request_fingerprint, expires_at, version, status, created_at, updated_at)
           VALUES ($1, $2, $3, $13, $4, 0, $5, $6::jsonb, $7::jsonb, $8, $9, $10, $11, 'PENDING', $12, $12)
           RETURNING id`,
          [
            params.userId,
            params.plan.id,
            params.orderCode,
            payableAmount,
            params.provider,
            JSON.stringify(paymentData),
            JSON.stringify(snapshot),
            params.idempotencyKey ?? null,
            params.requestFingerprint ?? null,
            params.expiresAt ?? null,
            version,
            params.createdAt,
            transactionType,
          ],
        );
        return {
          id: inserted[0]?.id ?? params.orderCode,
          snapshot,
        };
      } catch (innerError: unknown) {
        if (pgErrorCode(innerError) !== '42703') {
          throw innerError;
        }
        const inserted: Array<{ id: string }> = await manager.query(
          `INSERT INTO payment_transaction
             (user_id, plan_id, order_code, transaction_type, amount, amount_paid, provider, payment_data, status, created_at, updated_at)
           VALUES ($1, $2, $3, $8, $4, 0, $5, $6::jsonb, 'PENDING', $7, $7)
           RETURNING id`,
          [
            params.userId,
            params.plan.id,
            params.orderCode,
            payableAmount,
            params.provider,
            JSON.stringify(paymentData),
            params.createdAt,
            transactionType,
          ],
        );
        return {
          id: inserted[0]?.id ?? params.orderCode,
          snapshot,
        };
      }
    }
  }

  async findPaymentByProviderTxId(
    manager: EntityManager,
    providerTxId: string,
  ): Promise<PaymentTransactionJoinedRow | null> {
    const rows: PaymentTransactionJoinedRow[] = await manager.query(
      `SELECT pt.id,
              pt.user_id,
              pt.subscription_id,
              pt.plan_id,
              pt.order_code,
              pt.transaction_type,
              pt.amount,
              pt.amount_paid,
              pt.provider,
              pt.provider_tx_id,
              pt.payment_data,
              pt.status,
              pt.paid_at,
              pt.created_at,
              sp.code AS plan_code,
              sp.name AS plan_name,
              sp.price AS plan_price,
              sp.billing_cycle_days AS plan_billing_cycle_days,
              sp.features AS plan_features
         FROM payment_transaction pt
         JOIN subscription_plan sp ON sp.id = pt.plan_id
        WHERE pt.provider_tx_id = $1
        LIMIT 1`,
      [providerTxId],
    );
    return rows[0] ?? null;
  }

  async findPaymentByOrderCode(
    manager: EntityManager,
    orderCode: string,
  ): Promise<PaymentTransactionJoinedRow | null> {
    try {
      const rows: PaymentTransactionJoinedRow[] = await manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.plan_snapshot,
                pt.idempotency_key,
                pt.request_fingerprint,
                pt.version,
                pt.expires_at,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE pt.order_code = $1
            AND pt.deleted_at IS NULL
          LIMIT 1`,
        [orderCode],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: PaymentTransactionJoinedRow[] = await manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE pt.order_code = $1
          LIMIT 1`,
        [orderCode],
      );
      return rows[0] ?? null;
    }
  }

  /**
   * Tìm giao dịch theo `orderCode` hoặc UUID `id` (phục vụ `GET /api/v1/subscriptions/checkout/:orderId`).
   */
  async findPaymentByOrderIdOrCode(
    manager: EntityManager,
    orderIdOrCode: string,
  ): Promise<PaymentTransactionJoinedRow | null> {
    const trimmed = orderIdOrCode.trim();
    try {
      const rows: PaymentTransactionJoinedRow[] = await manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.plan_snapshot,
                pt.idempotency_key,
                pt.request_fingerprint,
                pt.version,
                pt.expires_at,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE (pt.order_code = $1 OR pt.id::text = $1)
            AND pt.deleted_at IS NULL
          LIMIT 1`,
        [trimmed],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: PaymentTransactionJoinedRow[] = await manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE (pt.order_code = $1 OR pt.id::text = $1)
          LIMIT 1`,
        [trimmed],
      );
      return rows[0] ?? null;
    }
  }

  /**
   * Kích hoạt gói `user_subscription` và cập nhật trạng thái `payment_transaction` (`PAID` hoặc `PAID_PENDING_SYNC`).
   */
  async recordWebhookSubscriptionActivation(
    manager: EntityManager,
    params: {
      paymentId: string;
      userId: number;
      planId: number;
      existingSubscriptionId?: number | null;
      provider: string;
      providerTxId: string | null;
      amountPaid: number;
      paymentStatus: 'PAID' | 'PAID_PENDING_SYNC';
      syncStatus: 'SYNCED' | 'PENDING_SYNC';
      billingAnchorDay?: number | null;
      startedAt: Date;
      expiresAt: Date;
      rawWebhookPayload: Record<string, unknown>;
      entitlementSnapshot: SubscriptionEntitlementSnapshot;
    },
  ): Promise<number> {
    const renewalMetadata: Record<string, unknown> = {
      syncStatus: params.syncStatus,
      entitlementSnapshot: params.entitlementSnapshot,
      lastPaymentId: params.paymentId,
      lastProviderTxId: params.providerTxId,
      renewalMode: 'MANUAL_QR_EMAIL_REMINDER',
      ...(typeof params.billingAnchorDay === 'number'
        ? { billingAnchorDay: params.billingAnchorDay }
        : {}),
    };

    let subscriptionId = 0;
    if (
      typeof params.existingSubscriptionId === 'number' &&
      params.existingSubscriptionId > 0
    ) {
      try {
        await manager.query(
          `UPDATE user_subscription
              SET plan_id = $2,
                  status = 'ACTIVE',
                  expires_at = $3,
                  auto_renew = false,
                  next_billing_at = NULL,
                  preferred_provider = $4,
                  cancelled_at = NULL,
                  renewal_reminder_sent_at = NULL,
                  renewal_reminder_for_expires_at = NULL,
                  renewal_metadata = COALESCE(renewal_metadata, '{}'::jsonb) || $5::jsonb,
                  updated_at = $6
            WHERE id = $1 AND user_id = $7`,
          [
            params.existingSubscriptionId,
            params.planId,
            params.expiresAt,
            params.provider,
            JSON.stringify(renewalMetadata),
            params.startedAt,
            params.userId,
          ],
        );
      } catch (error: unknown) {
        if (pgErrorCode(error) !== '42703') {
          throw error;
        }
        await manager.query(
          `UPDATE user_subscription
              SET plan_id = $2,
                  status = 'ACTIVE',
                  expires_at = $3,
                  auto_renew = false,
                  next_billing_at = NULL,
                  preferred_provider = $4,
                  cancelled_at = NULL,
                  renewal_metadata = COALESCE(renewal_metadata, '{}'::jsonb) || $5::jsonb,
                  updated_at = $6
            WHERE id = $1 AND user_id = $7`,
          [
            params.existingSubscriptionId,
            params.planId,
            params.expiresAt,
            params.provider,
            JSON.stringify(renewalMetadata),
            params.startedAt,
            params.userId,
          ],
        );
      }
      subscriptionId = params.existingSubscriptionId;
    } else {
      const insertedSubs: Array<{ id: number | string }> = await manager.query(
        `INSERT INTO user_subscription
           (user_id, plan_id, status, started_at, expires_at, auto_renew, next_billing_at, preferred_provider, renewal_metadata, created_at, updated_at)
         VALUES ($1, $2, 'ACTIVE', $3, $4, false, NULL, $5, $6::jsonb, $3, $3)
         RETURNING id`,
        [
          params.userId,
          params.planId,
          params.startedAt,
          params.expiresAt,
          params.provider,
          JSON.stringify(renewalMetadata),
        ],
      );
      subscriptionId = Number(insertedSubs[0]?.id ?? 0);
    }

    await manager.query(
      `UPDATE payment_transaction
          SET subscription_id = $2,
              amount_paid = $3,
              provider_tx_id = $4,
              status = $5,
              paid_at = $6,
              raw_webhook_payload = $7::jsonb,
              updated_at = $6
        WHERE id = $1`,
      [
        params.paymentId,
        subscriptionId,
        params.amountPaid,
        params.providerTxId,
        params.paymentStatus,
        params.startedAt,
        JSON.stringify(params.rawWebhookPayload),
      ],
    );

    return subscriptionId;
  }

  /**
   * Cập nhật trạng thái kết thúc không thành công (`FAILED` / `EXPIRED` / `CANCELLED`) khi đơn còn `PENDING`.
   */
  async updatePaymentTerminalStatus(
    manager: EntityManager,
    paymentId: string,
    status: 'FAILED' | 'EXPIRED' | 'CANCELLED',
    updatedAt: Date = new Date(),
  ): Promise<void> {
    await manager.query(
      `UPDATE payment_transaction
          SET status = $2,
              updated_at = $3
        WHERE id = $1 AND status = 'PENDING'`,
      [paymentId, status, updatedAt],
    );
  }

  /**
   * Tìm và khoá dòng `payment_transaction` (`FOR UPDATE`) theo `order_code` bên trong transaction
   * để chống race condition khi nhiều callback đến đồng thời.
   */
  async findPaymentByOrderCodeForUpdate(
    manager: EntityManager,
    orderCode: string,
  ): Promise<PaymentTransactionJoinedRow | null> {
    try {
      const rows: PaymentTransactionJoinedRow[] = await manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.plan_snapshot,
                pt.idempotency_key,
                pt.request_fingerprint,
                pt.version,
                pt.expires_at,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE pt.order_code = $1
            AND pt.deleted_at IS NULL
          LIMIT 1
          FOR UPDATE OF pt`,
        [orderCode],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: PaymentTransactionJoinedRow[] = await manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE pt.order_code = $1
          LIMIT 1
          FOR UPDATE OF pt`,
        [orderCode],
      );
      return rows[0] ?? null;
    }
  }

  /**
   * Lưu trạng thái mâu thuẫn (vd: callback EXPIRED/CANCELLED/FAILED đến trễ sau khi đơn đã PAID,
   * hoặc lệch số tiền/providerTxId) vào `payment_data.reconciliationConflicts` để phục vụ đối soát.
   * TUYỆT ĐỐI KHÔNG đảo ngược trạng thái `PAID` / `PAID_PENDING_SYNC` hay thu hồi quyền subscription.
   */
  async recordPaymentReconciliationConflict(
    manager: EntityManager,
    paymentId: string,
    conflict: ReconciliationConflictRecord,
    updatedAt: Date = new Date(),
  ): Promise<void> {
    await manager.query(
      `UPDATE payment_transaction
          SET payment_data = jsonb_set(
                COALESCE(payment_data, '{}'::jsonb),
                '{reconciliationConflicts}',
                COALESCE(payment_data->'reconciliationConflicts', '[]'::jsonb) || $2::jsonb,
                true
              ),
              updated_at = $3
        WHERE id = $1`,
      [paymentId, JSON.stringify([conflict]), updatedAt],
    );
  }

  /**
   * Cập nhật trạng thái đồng bộ `PAID` + `SYNCED` sau khi gửi sự kiện sang SVC-1 thành công.
   */
  async markPaymentAndSubscriptionSynced(
    manager: EntityManager,
    paymentId: string,
    subscriptionId: number | null,
    syncedAt: Date = new Date(),
  ): Promise<void> {
    await manager.query(
      `UPDATE payment_transaction
          SET status = 'PAID',
              updated_at = $2
        WHERE id = $1 AND status = 'PAID_PENDING_SYNC'`,
      [paymentId, syncedAt],
    );
    if (subscriptionId !== null) {
      await manager.query(
        `UPDATE user_subscription
            SET renewal_metadata = jsonb_set(
                  COALESCE(renewal_metadata, '{}'::jsonb),
                  '{syncStatus}',
                  '"SYNCED"'::jsonb,
                  true
                ),
                updated_at = $2
          WHERE id = $1`,
        [subscriptionId, syncedAt],
      );
    }
  }

  async findInboxMessage(
    manager: EntityManager,
    source: string,
    messageId: string,
  ): Promise<InboxMessageRow | null> {
    try {
      const rows: InboxMessageRow[] = await manager.query(
        `SELECT id, source, message_id, message_type, payload_hash, payload,
                signature_verified, status, attempts, last_error, received_at, processed_at
           FROM inbox_message
          WHERE source = $1 AND message_id = $2
          LIMIT 1`,
        [source, messageId],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      return this.fallbackInbox.get(`${source}:${messageId}`) ?? null;
    }
  }

  async upsertInboxMessage(
    manager: EntityManager,
    params: {
      source: string;
      messageId: string;
      messageType: string;
      payloadHash: string;
      payload: Record<string, unknown>;
      signatureVerified: boolean;
      status: InboxMessageStatus;
      attempts?: number;
      lastError?: string | null;
      receivedAt?: Date;
      processedAt?: Date | null;
    },
  ): Promise<InboxMessageRow> {
    const now = params.receivedAt ?? new Date();
    const processedAt =
      params.processedAt !== undefined
        ? params.processedAt
        : params.status === 'PROCESSED'
          ? now
          : null;
    try {
      const rows: InboxMessageRow[] = await manager.query(
        `INSERT INTO inbox_message
           (source, message_id, message_type, payload_hash, payload, signature_verified, status, attempts, last_error, received_at, processed_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (source, message_id) DO UPDATE
            SET status = EXCLUDED.status,
                attempts = inbox_message.attempts + 1,
                last_error = COALESCE(EXCLUDED.last_error, inbox_message.last_error),
                processed_at = COALESCE(EXCLUDED.processed_at, inbox_message.processed_at)
         RETURNING id, source, message_id, message_type, payload_hash, payload,
                   signature_verified, status, attempts, last_error, received_at, processed_at`,
        [
          params.source,
          params.messageId,
          params.messageType,
          params.payloadHash,
          JSON.stringify(params.payload),
          params.signatureVerified,
          params.status,
          params.attempts ?? 1,
          params.lastError ?? null,
          now,
          processedAt,
        ],
      );
      return rows[0];
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      const key = `${params.source}:${params.messageId}`;
      const existing = this.fallbackInbox.get(key);
      const row: InboxMessageRow = existing
        ? {
            ...existing,
            status: params.status,
            attempts: existing.attempts + 1,
            last_error: params.lastError ?? existing.last_error,
            processed_at: processedAt ?? existing.processed_at,
          }
        : {
            id: this.nextFallbackInboxId++,
            source: params.source,
            message_id: params.messageId,
            message_type: params.messageType,
            payload_hash: params.payloadHash,
            payload: { ...params.payload },
            signature_verified: params.signatureVerified,
            status: params.status,
            attempts: params.attempts ?? 1,
            last_error: params.lastError ?? null,
            received_at: now,
            processed_at: processedAt,
          };
      this.fallbackInbox.set(key, row);
      return row;
    }
  }

  async insertOutboxEvent(
    manager: EntityManager,
    params: {
      aggregateType: string;
      aggregateId: string;
      eventType: string;
      destination: string;
      payload: Record<string, unknown>;
      headers?: Record<string, unknown>;
      dedupeKey: string;
      status?: OutboxEventStatus;
      lastError?: string | null;
      publishedAt?: Date | null;
      createdAt?: Date;
    },
  ): Promise<OutboxEventRow> {
    const now = params.createdAt ?? new Date();
    const status = params.status ?? 'PENDING';
    const publishedAt =
      params.publishedAt !== undefined
        ? params.publishedAt
        : status === 'PUBLISHED'
          ? now
          : null;
    try {
      const rows: OutboxEventRow[] = await manager.query(
        `INSERT INTO outbox_event
           (aggregate_type, aggregate_id, event_type, destination, payload, headers, dedupe_key, status, attempts, available_at, last_error, published_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9, $10, $11, $12, $10, $10)
         ON CONFLICT (dedupe_key) DO UPDATE
            SET updated_at = EXCLUDED.updated_at
         RETURNING id, aggregate_type, aggregate_id, event_type, destination, payload, headers,
                   dedupe_key, status, attempts, available_at, locked_until, last_error, published_at, created_at, updated_at`,
        [
          params.aggregateType,
          params.aggregateId,
          params.eventType,
          params.destination,
          JSON.stringify(params.payload),
          JSON.stringify(params.headers ?? {}),
          params.dedupeKey,
          status,
          status === 'PUBLISHED' || status === 'FAILED' ? 1 : 0,
          now,
          params.lastError ?? null,
          publishedAt,
        ],
      );
      return rows[0];
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      const existing = this.fallbackOutbox.get(params.dedupeKey);
      if (existing) {
        return existing;
      }
      const row: OutboxEventRow = {
        id: `00000000-0000-4000-9000-${String(this.nextFallbackOutboxSeq++).padStart(12, '0')}`,
        aggregate_type: params.aggregateType,
        aggregate_id: params.aggregateId,
        event_type: params.eventType,
        destination: params.destination,
        payload: { ...params.payload },
        headers: { ...(params.headers ?? {}) },
        dedupe_key: params.dedupeKey,
        status,
        attempts: status === 'PUBLISHED' || status === 'FAILED' ? 1 : 0,
        available_at: now,
        locked_until: null,
        last_error: params.lastError ?? null,
        published_at: publishedAt,
        created_at: now,
        updated_at: now,
      };
      this.fallbackOutbox.set(params.dedupeKey, row);
      return row;
    }
  }

  async updateOutboxEventStatus(
    manager: EntityManager,
    dedupeKey: string,
    params: {
      status: OutboxEventStatus;
      lastError?: string | null;
      publishedAt?: Date | null;
      updatedAt?: Date;
    },
  ): Promise<void> {
    const now = params.updatedAt ?? new Date();
    const publishedAt =
      params.publishedAt !== undefined
        ? params.publishedAt
        : params.status === 'PUBLISHED'
          ? now
          : null;
    try {
      await manager.query(
        `UPDATE outbox_event
            SET status = $2,
                attempts = attempts + 1,
                last_error = $3,
                published_at = COALESCE($4, published_at),
                updated_at = $5
          WHERE dedupe_key = $1`,
        [dedupeKey, params.status, params.lastError ?? null, publishedAt, now],
      );
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      const existing = this.fallbackOutbox.get(dedupeKey);
      if (existing) {
        existing.status = params.status;
        existing.attempts += 1;
        existing.last_error = params.lastError ?? null;
        existing.published_at = publishedAt ?? existing.published_at;
        existing.updated_at = now;
      }
    }
  }

  async findOutboxEvents(manager: EntityManager): Promise<OutboxEventRow[]> {
    try {
      return await manager.query(
        `SELECT id, aggregate_type, aggregate_id, event_type, destination, payload, headers,
                dedupe_key, status, attempts, available_at, locked_until, last_error, published_at, created_at, updated_at
           FROM outbox_event
          ORDER BY created_at ASC`,
      );
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      return [...this.fallbackOutbox.values()];
    }
  }

  async findAllInboxMessages(
    manager: EntityManager,
  ): Promise<InboxMessageRow[]> {
    try {
      return await manager.query(
        `SELECT id, source, message_id, message_type, payload_hash, payload,
                signature_verified, status, attempts, last_error, received_at, processed_at
           FROM inbox_message
          ORDER BY id ASC`,
      );
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      return [...this.fallbackInbox.values()];
    }
  }

  /**
   * Truy vấn toàn bộ `user_subscription` trong `billing_db` để phục vụ báo cáo đối soát (read-only).
   */
  async findAllUserSubscriptionsForReconciliation(
    manager: EntityManager,
  ): Promise<UserSubscriptionJoinedRow[]> {
    return manager.query(
      `SELECT us.id,
              us.user_id,
              us.plan_id,
              us.status,
              us.started_at,
              us.expires_at,
              us.auto_renew,
              us.next_billing_at,
              us.preferred_provider,
              us.renewal_metadata,
              us.cancelled_at,
              us.created_at,
              us.updated_at,
              sp.code AS plan_code,
              sp.name AS plan_name,
              sp.description AS plan_description,
              sp.price AS plan_price,
              sp.billing_cycle_days AS plan_billing_cycle_days,
              sp.features AS plan_features
         FROM user_subscription us
         JOIN subscription_plan sp ON sp.id = us.plan_id
        ORDER BY us.user_id ASC, us.id DESC`,
    );
  }

  /**
   * Đọc toàn bộ bản ghi `supported_bank` (sắp xếp `display_order ASC, bank_bin ASC`),
   * giữ nguyên `bank_bin` dạng chuỗi (không ép kiểu số để không mất chữ số `0` ở đầu).
   */
  async findAllSupportedBanks(
    manager: EntityManager,
    options?: { includeDeleted?: boolean },
  ): Promise<SupportedBankRow[]> {
    const includeDeleted = Boolean(options?.includeDeleted);
    const filterRows = (rows: SupportedBankRow[]): SupportedBankRow[] =>
      rows
        .filter(
          (r) =>
            includeDeleted ||
            r.deleted_at === null ||
            r.deleted_at === undefined,
        )
        .map((r) => ({
          ...r,
          bank_bin: String(r.bank_bin),
        }));

    try {
      const rows: SupportedBankRow[] = await manager.query(
        `SELECT id,
                bank_bin,
                bank_code,
                bank_name,
                short_name,
                logo_url,
                provider,
                provider_supported,
                verified_at,
                source,
                enabled,
                supports_withdrawal,
                supports_auto_renew,
                display_order,
                note,
                existing_mandate_policy,
                version,
                audit_metadata,
                audit_trail,
                verified_by,
                created_by,
                updated_by,
                deleted_at,
                created_at,
                updated_at
           FROM supported_bank
          ORDER BY display_order ASC, bank_bin ASC`,
      );
      return filterRows(rows);
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42703') {
        try {
          const midRows: SupportedBankRow[] = await manager.query(
            `SELECT id,
                    bank_bin,
                    bank_code,
                    bank_name,
                    short_name,
                    logo_url,
                    provider,
                    provider_supported,
                    verified_at,
                    source,
                    enabled,
                    display_order,
                    note,
                    existing_mandate_policy,
                    version,
                    audit_metadata,
                    audit_trail,
                    verified_by,
                    created_by,
                    updated_by,
                    created_at,
                    updated_at
               FROM supported_bank
              ORDER BY display_order ASC, bank_bin ASC`,
          );
          return filterRows(midRows);
        } catch (innerError: unknown) {
          if (pgErrorCode(innerError) !== '42703') {
            throw innerError;
          }
          const legacyRows: SupportedBankRow[] = await manager.query(
            `SELECT id,
                    bank_bin,
                    bank_code,
                    bank_name,
                    short_name,
                    logo_url,
                    provider,
                    provider_supported,
                    verified_at,
                    source,
                    enabled,
                    display_order,
                    version,
                    audit_metadata,
                    verified_by,
                    created_by,
                    updated_by,
                    created_at,
                    updated_at
               FROM supported_bank
              ORDER BY display_order ASC, bank_bin ASC`,
          );
          return filterRows(legacyRows);
        }
      }
      if (code !== '42P01') {
        throw error;
      }
      return filterRows(
        [...this.fallbackSupportedBanks.values()].sort(
          (a, b) =>
            Number(a.display_order) - Number(b.display_order) ||
            a.bank_bin.localeCompare(b.bank_bin),
        ),
      );
    }
  }

  /**
   * Tìm bản ghi `supported_bank` theo `bank_bin` (so sánh chính xác chuỗi giữ số 0 đầu).
   */
  async findSupportedBankByBin(
    manager: EntityManager,
    bankBin: string,
    options?: { includeDeleted?: boolean },
  ): Promise<SupportedBankRow | null> {
    const includeDeleted = Boolean(options?.includeDeleted);
    const normalizeFound = (
      found: SupportedBankRow | undefined,
    ): SupportedBankRow | null => {
      if (!found) {
        return null;
      }
      if (
        !includeDeleted &&
        found.deleted_at !== null &&
        found.deleted_at !== undefined
      ) {
        return null;
      }
      return { ...found, bank_bin: String(found.bank_bin) };
    };

    try {
      const rows: SupportedBankRow[] = await manager.query(
        `SELECT id,
                bank_bin,
                bank_code,
                bank_name,
                short_name,
                logo_url,
                provider,
                provider_supported,
                verified_at,
                source,
                enabled,
                supports_withdrawal,
                supports_auto_renew,
                display_order,
                note,
                existing_mandate_policy,
                version,
                audit_metadata,
                audit_trail,
                verified_by,
                created_by,
                updated_by,
                deleted_at,
                created_at,
                updated_at
           FROM supported_bank
          WHERE bank_bin = $1
          LIMIT 1`,
        [bankBin],
      );
      return normalizeFound(rows[0]);
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42703') {
        try {
          const midRows: SupportedBankRow[] = await manager.query(
            `SELECT id,
                    bank_bin,
                    bank_code,
                    bank_name,
                    short_name,
                    logo_url,
                    provider,
                    provider_supported,
                    verified_at,
                    source,
                    enabled,
                    display_order,
                    note,
                    existing_mandate_policy,
                    version,
                    audit_metadata,
                    audit_trail,
                    verified_by,
                    created_by,
                    updated_by,
                    created_at,
                    updated_at
               FROM supported_bank
              WHERE bank_bin = $1
              LIMIT 1`,
            [bankBin],
          );
          return normalizeFound(midRows[0]);
        } catch (innerError: unknown) {
          if (pgErrorCode(innerError) !== '42703') {
            throw innerError;
          }
          const legacyRows: SupportedBankRow[] = await manager.query(
            `SELECT id,
                    bank_bin,
                    bank_code,
                    bank_name,
                    short_name,
                    logo_url,
                    provider,
                    provider_supported,
                    verified_at,
                    source,
                    enabled,
                    display_order,
                    version,
                    audit_metadata,
                    verified_by,
                    created_by,
                    updated_by,
                    created_at,
                    updated_at
               FROM supported_bank
              WHERE bank_bin = $1
              LIMIT 1`,
            [bankBin],
          );
          return normalizeFound(legacyRows[0]);
        }
      }
      if (code !== '42P01') {
        throw error;
      }
      return normalizeFound(this.fallbackSupportedBanks.get(bankBin));
    }
  }

  /**
   * Tìm bản ghi `supported_bank` theo `id` số nguyên (dành cho Admin CRUD).
   */
  async findSupportedBankById(
    manager: EntityManager,
    id: number,
    options?: { includeDeleted?: boolean },
  ): Promise<SupportedBankRow | null> {
    const includeDeleted = Boolean(options?.includeDeleted);
    const normalizeFound = (
      found: SupportedBankRow | undefined,
    ): SupportedBankRow | null => {
      if (!found) {
        return null;
      }
      if (
        !includeDeleted &&
        found.deleted_at !== null &&
        found.deleted_at !== undefined
      ) {
        return null;
      }
      return { ...found, bank_bin: String(found.bank_bin) };
    };

    try {
      const rows: SupportedBankRow[] = await manager.query(
        `SELECT id,
                bank_bin,
                bank_code,
                bank_name,
                short_name,
                logo_url,
                provider,
                provider_supported,
                verified_at,
                source,
                enabled,
                supports_withdrawal,
                supports_auto_renew,
                display_order,
                note,
                existing_mandate_policy,
                version,
                audit_metadata,
                audit_trail,
                verified_by,
                created_by,
                updated_by,
                deleted_at,
                created_at,
                updated_at
           FROM supported_bank
          WHERE id = $1
          LIMIT 1`,
        [id],
      );
      return normalizeFound(rows[0]);
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42703') {
        const midRows: SupportedBankRow[] = await manager.query(
          `SELECT id,
                  bank_bin,
                  bank_code,
                  bank_name,
                  short_name,
                  logo_url,
                  provider,
                  provider_supported,
                  verified_at,
                  source,
                  enabled,
                  display_order,
                  note,
                  existing_mandate_policy,
                  version,
                  audit_metadata,
                  audit_trail,
                  verified_by,
                  created_by,
                  updated_by,
                  created_at,
                  updated_at
             FROM supported_bank
            WHERE id = $1
            LIMIT 1`,
          [id],
        );
        return normalizeFound(midRows[0]);
      }
      if (code !== '42P01') {
        throw error;
      }
      const found = [...this.fallbackSupportedBanks.values()].find(
        (b) => Number(b.id) === id,
      );
      return normalizeFound(found);
    }
  }

  /**
   * Tạo mới bản ghi `supported_bank` bởi Admin (`POST /admin/direct-debit/banks`, `/sync` hoặc `/admin/banks`).
   */
  async insertAdminSupportedBank(
    manager: EntityManager,
    params: {
      bankBin: string;
      bankCode: string;
      bankName: string;
      shortName: string | null;
      logoUrl: string | null;
      provider: string;
      providerSupported: boolean;
      verifiedAt: Date | null;
      source: string;
      enabled: boolean;
      supportsWithdrawal?: boolean;
      supportsAutoRenew?: boolean;
      displayOrder: number;
      note: string | null;
      existingMandatePolicy: string;
      auditMetadata: Record<string, unknown>;
      auditTrail: unknown[];
      verifiedBy: string | null;
      createdBy: string;
      updatedBy: string;
      now: Date;
    },
  ): Promise<SupportedBankRow> {
    const supportsWithdrawal = params.supportsWithdrawal ?? true;
    const supportsAutoRenew =
      params.supportsAutoRenew ??
      Boolean(params.providerSupported && params.verifiedAt);

    try {
      const rows: SupportedBankRow[] = await manager.query(
        `INSERT INTO supported_bank
           (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported,
            verified_at, source, enabled, supports_withdrawal, supports_auto_renew,
            display_order, note, existing_mandate_policy,
            version, audit_metadata, audit_trail, verified_by, created_by, updated_by, deleted_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7,
                 $8, $9, $10, $11, $12,
                 $13, $14, $15,
                 1, $16::jsonb, $17::jsonb, $18, $19, $20, NULL, $21, $21)
         RETURNING id, bank_bin, bank_code, bank_name, short_name, logo_url, provider,
                   provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew,
                   display_order, note, existing_mandate_policy, version, audit_metadata, audit_trail,
                   verified_by, created_by, updated_by, deleted_at, created_at, updated_at`,
        [
          params.bankBin,
          params.bankCode,
          params.bankName,
          params.shortName,
          params.logoUrl,
          params.provider,
          params.providerSupported,
          params.verifiedAt,
          params.source,
          params.enabled,
          supportsWithdrawal,
          supportsAutoRenew,
          params.displayOrder,
          params.note,
          params.existingMandatePolicy,
          JSON.stringify(params.auditMetadata),
          JSON.stringify(params.auditTrail),
          params.verifiedBy,
          params.createdBy,
          params.updatedBy,
          params.now,
        ],
      );
      return {
        ...rows[0],
        bank_bin: String(rows[0].bank_bin),
      };
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: SupportedBankRow[] = await manager.query(
        `INSERT INTO supported_bank
           (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported,
            verified_at, source, enabled, display_order, note, existing_mandate_policy,
            version, audit_metadata, audit_trail, verified_by, created_by, updated_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7,
                 $8, $9, $10, $11, $12, $13,
                 1, $14::jsonb, $15::jsonb, $16, $17, $18, $19, $19)
         RETURNING id, bank_bin, bank_code, bank_name, short_name, logo_url, provider,
                   provider_supported, verified_at, source, enabled, display_order, note,
                   existing_mandate_policy, version, audit_metadata, audit_trail,
                   verified_by, created_by, updated_by, created_at, updated_at`,
        [
          params.bankBin,
          params.bankCode,
          params.bankName,
          params.shortName,
          params.logoUrl,
          params.provider,
          params.providerSupported,
          params.verifiedAt,
          params.source,
          params.enabled,
          params.displayOrder,
          params.note,
          params.existingMandatePolicy,
          JSON.stringify(params.auditMetadata),
          JSON.stringify(params.auditTrail),
          params.verifiedBy,
          params.createdBy,
          params.updatedBy,
          params.now,
        ],
      );
      return {
        ...rows[0],
        bank_bin: String(rows[0].bank_bin),
        supports_withdrawal: supportsWithdrawal,
        supports_auto_renew: supportsAutoRenew,
        deleted_at: null,
      };
    }
  }

  /**
   * Cập nhật bản ghi `supported_bank` với khoá lạc quan `WHERE id = $1 AND version = $2`.
   * Trả `null` nếu không khớp `expectedVersion` (stale version / concurrent update).
   */
  async updateAdminSupportedBankWithVersion(
    manager: EntityManager,
    params: {
      id: number;
      expectedVersion: number;
      bankCode: string;
      bankName: string;
      shortName: string | null;
      logoUrl: string | null;
      provider: string;
      providerSupported: boolean;
      verifiedAt: Date | null;
      source: string;
      enabled: boolean;
      supportsWithdrawal?: boolean;
      supportsAutoRenew?: boolean;
      deletedAt?: Date | null;
      displayOrder: number;
      note: string | null;
      existingMandatePolicy: string;
      auditMetadata: Record<string, unknown>;
      auditTrail: unknown[];
      verifiedBy: string | null;
      updatedBy: string;
      now: Date;
    },
  ): Promise<SupportedBankRow | null> {
    const supportsWithdrawal = params.supportsWithdrawal ?? true;
    const supportsAutoRenew =
      params.supportsAutoRenew ??
      Boolean(params.providerSupported && params.verifiedAt);
    const deletedAt = params.deletedAt === undefined ? null : params.deletedAt;

    try {
      const rows = unwrapReturningRows<SupportedBankRow>(
        await manager.query(
          `UPDATE supported_bank
            SET bank_code = $3,
                bank_name = $4,
                short_name = $5,
                logo_url = $6,
                provider = $7,
                provider_supported = $8,
                verified_at = $9,
                source = $10,
                enabled = $11,
                supports_withdrawal = $12,
                supports_auto_renew = $13,
                display_order = $14,
                note = $15,
                existing_mandate_policy = $16,
                audit_metadata = $17::jsonb,
                audit_trail = $18::jsonb,
                verified_by = $19,
                updated_by = $20,
                deleted_at = $21,
                version = version + 1,
                updated_at = $22
          WHERE id = $1
            AND version = $2
          RETURNING id, bank_bin, bank_code, bank_name, short_name, logo_url, provider,
                    provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew,
                    display_order, note, existing_mandate_policy, version, audit_metadata, audit_trail,
                    verified_by, created_by, updated_by, deleted_at, created_at, updated_at`,
          [
            params.id,
            params.expectedVersion,
            params.bankCode,
            params.bankName,
            params.shortName,
            params.logoUrl,
            params.provider,
            params.providerSupported,
            params.verifiedAt,
            params.source,
            params.enabled,
            supportsWithdrawal,
            supportsAutoRenew,
            params.displayOrder,
            params.note,
            params.existingMandatePolicy,
            JSON.stringify(params.auditMetadata),
            JSON.stringify(params.auditTrail),
            params.verifiedBy,
            params.updatedBy,
            deletedAt,
            params.now,
          ],
        ),
      );
      const updated = rows[0];
      return updated
        ? { ...updated, bank_bin: String(updated.bank_bin) }
        : null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows = unwrapReturningRows<SupportedBankRow>(
        await manager.query(
          `UPDATE supported_bank
            SET bank_code = $3,
                bank_name = $4,
                short_name = $5,
                logo_url = $6,
                provider = $7,
                provider_supported = $8,
                verified_at = $9,
                source = $10,
                enabled = $11,
                display_order = $12,
                note = $13,
                existing_mandate_policy = $14,
                audit_metadata = $15::jsonb,
                audit_trail = $16::jsonb,
                verified_by = $17,
                updated_by = $18,
                version = version + 1,
                updated_at = $19
          WHERE id = $1
            AND version = $2
          RETURNING id, bank_bin, bank_code, bank_name, short_name, logo_url, provider,
                    provider_supported, verified_at, source, enabled, display_order, note,
                    existing_mandate_policy, version, audit_metadata, audit_trail,
                    verified_by, created_by, updated_by, created_at, updated_at`,
          [
            params.id,
            params.expectedVersion,
            params.bankCode,
            params.bankName,
            params.shortName,
            params.logoUrl,
            params.provider,
            params.providerSupported,
            params.verifiedAt,
            params.source,
            params.enabled,
            params.displayOrder,
            params.note,
            params.existingMandatePolicy,
            JSON.stringify(params.auditMetadata),
            JSON.stringify(params.auditTrail),
            params.verifiedBy,
            params.updatedBy,
            params.now,
          ],
        ),
      );
      const updated = rows[0];
      return updated
        ? {
            ...updated,
            bank_bin: String(updated.bank_bin),
            supports_withdrawal: supportsWithdrawal,
            supports_auto_renew: supportsAutoRenew,
            deleted_at: deletedAt,
          }
        : null;
    }
  }

  /**
   * Đếm số bản ghi liên kết với ngân hàng (`direct_debit_mandate`, `user_bank_account`, `coin_withdrawal_request`)
   * trước khi quyết định hard-delete hay soft-delete (`deleted_at = now(), enabled = false`).
   */
  async countSupportedBankReferences(
    manager: EntityManager,
    bankBin: string,
    bankCode: string,
  ): Promise<{
    linkedMandateCount: number;
    linkedUserBankAccountCount: number;
    linkedWithdrawalCount: number;
  }> {
    const normalizedCode = bankCode.trim().toUpperCase();
    const inActiveTransaction = Boolean(
      manager.queryRunner?.isTransactionActive,
    );

    const runSavepointSafeCount = async (
      savepointName: string,
      sql: string,
      params: unknown[],
      onMissingRelation?: () => number,
    ): Promise<number> => {
      if (inActiveTransaction) {
        await manager.query(`SAVEPOINT ${savepointName}`);
      }
      try {
        const rows: Array<{ cnt: number | string }> = await manager.query(
          sql,
          params,
        );
        if (inActiveTransaction) {
          await manager.query(`RELEASE SAVEPOINT ${savepointName}`);
        }
        return Number(rows[0]?.cnt ?? 0);
      } catch (error: unknown) {
        if (inActiveTransaction) {
          await manager.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
          await manager.query(`RELEASE SAVEPOINT ${savepointName}`);
        }
        if (pgErrorCode(error) === '42P01') {
          return onMissingRelation ? onMissingRelation() : 0;
        }
        throw error;
      }
    };

    const linkedMandateCount = await runSavepointSafeCount(
      'sp_count_bank_mandates',
      `SELECT COUNT(*)::int AS cnt
         FROM direct_debit_mandate
        WHERE bank_bin = $1`,
      [bankBin],
      () =>
        [...this.fallbackDirectDebitMandates.values()].filter(
          (m) => String(m.bank_bin) === bankBin,
        ).length,
    );

    const linkedUserBankAccountCount = await runSavepointSafeCount(
      'sp_count_bank_user_accounts',
      `SELECT COUNT(*)::int AS cnt
         FROM user_bank_account
        WHERE bank_bin = $1`,
      [bankBin],
    );

    const linkedWithdrawalCount = await runSavepointSafeCount(
      'sp_count_bank_withdrawals',
      `SELECT COUNT(*)::int AS cnt
         FROM coin_withdrawal_request
        WHERE COALESCE(bank_account_snapshot->>'bankBin', bank_account_snapshot->>'bankBIN', '') = $1
           OR UPPER(COALESCE(bank_account_snapshot->>'bankCode', '')) = $2`,
      [bankBin, normalizedCode],
    );

    return {
      linkedMandateCount,
      linkedUserBankAccountCount,
      linkedWithdrawalCount,
    };
  }

  async hardDeleteSupportedBank(
    manager: EntityManager,
    id: number,
  ): Promise<void> {
    await manager.query(
      `DELETE FROM supported_bank
        WHERE id = $1`,
      [id],
    );
  }

  /**
   * Thêm mới hoặc cập nhật bản ghi `supported_bank` (hỗ trợ cả DB thật và in-memory fallback khi chưa chạy M006).
   */
  async upsertSupportedBank(
    manager: EntityManager,
    input: UpsertSupportedBankInput,
  ): Promise<SupportedBankRow> {
    const now = new Date();
    const verifiedAt =
      input.verifiedAt === undefined
        ? input.providerSupported
          ? now
          : null
        : input.verifiedAt;
    const displayOrder = input.displayOrder ?? 100;
    const version = Math.max(1, Math.trunc(input.version ?? 1));
    const provider = (input.provider ?? 'TINGEE').trim().toUpperCase();
    const auditMetadata = input.auditMetadata ?? {};

    try {
      const rows: SupportedBankRow[] = await manager.query(
        `INSERT INTO supported_bank
           (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported,
            verified_at, source, enabled, display_order, version, audit_metadata,
            verified_by, created_by, updated_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15, $16, $17, $17)
         ON CONFLICT (bank_bin) DO UPDATE
            SET bank_code = EXCLUDED.bank_code,
                bank_name = EXCLUDED.bank_name,
                short_name = EXCLUDED.short_name,
                logo_url = EXCLUDED.logo_url,
                provider = EXCLUDED.provider,
                provider_supported = EXCLUDED.provider_supported,
                verified_at = EXCLUDED.verified_at,
                source = EXCLUDED.source,
                enabled = EXCLUDED.enabled,
                display_order = EXCLUDED.display_order,
                version = supported_bank.version + 1,
                audit_metadata = EXCLUDED.audit_metadata,
                verified_by = EXCLUDED.verified_by,
                updated_by = EXCLUDED.updated_by,
                updated_at = EXCLUDED.updated_at
         RETURNING id, bank_bin, bank_code, bank_name, short_name, logo_url, provider,
                   provider_supported, verified_at, source, enabled, display_order, version,
                   audit_metadata, verified_by, created_by, updated_by, created_at, updated_at`,
        [
          input.bankBin,
          input.bankCode,
          input.bankName,
          input.shortName ?? null,
          input.logoUrl ?? null,
          provider,
          input.providerSupported,
          verifiedAt,
          input.source,
          input.enabled,
          displayOrder,
          version,
          JSON.stringify(auditMetadata),
          input.verifiedBy ?? null,
          input.createdBy ?? null,
          input.updatedBy ?? null,
          now,
        ],
      );
      return {
        ...rows[0],
        bank_bin: String(rows[0].bank_bin),
      };
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      const existing = this.fallbackSupportedBanks.get(input.bankBin);
      const row: SupportedBankRow = {
        id: existing ? existing.id : this.nextFallbackSupportedBankId++,
        bank_bin: String(input.bankBin),
        bank_code: input.bankCode,
        bank_name: input.bankName,
        short_name: input.shortName ?? null,
        logo_url: input.logoUrl ?? null,
        provider,
        provider_supported: input.providerSupported,
        verified_at: verifiedAt,
        source: input.source,
        enabled: input.enabled,
        display_order: displayOrder,
        version: existing ? Number(existing.version) + 1 : version,
        audit_metadata: { ...auditMetadata },
        verified_by: input.verifiedBy ?? null,
        created_by: existing ? existing.created_by : (input.createdBy ?? null),
        updated_by: input.updatedBy ?? null,
        created_at: existing ? existing.created_at : now,
        updated_at: now,
      };
      this.fallbackSupportedBanks.set(row.bank_bin, row);
      return row;
    }
  }

  /**
   * Xoá toàn bộ dữ liệu `supported_bank` trong bộ nhớ đệm fallback (phục vụ test).
   */
  clearSupportedBankFixtures(): void {
    this.fallbackSupportedBanks.clear();
  }

  private normalizeMandateRow(
    row: DirectDebitMandateRow,
  ): DirectDebitMandateRow {
    return {
      ...row,
      user_id: Number(row.user_id),
      bank_bin: String(row.bank_bin),
      requires_account_confirmation_per_charge: Boolean(
        row.requires_account_confirmation_per_charge,
      ),
      requires_reconciliation: Boolean(row.requires_reconciliation),
    };
  }

  /**
   * Đọc toàn bộ bản ghi `direct_debit_mandate` (hỗ trợ cả DB thật và in-memory fallback khi chưa chạy M007).
   */
  async findAllDirectDebitMandates(
    manager: EntityManager,
  ): Promise<DirectDebitMandateRow[]> {
    try {
      const rows: DirectDebitMandateRow[] = await manager.query(
        `SELECT id, user_id, provider, provider_request_id, subscription_id,
                encrypted_token_ref, encrypted_phone, masked_phone,
                bank_bin, bank_code, bank_name, masked_account, account_holder_name,
                return_url, authorization_url, status, activation_source,
                requires_account_confirmation_per_charge, charge_confirmation_state,
                requires_reconciliation, last_reconciliation_error,
                activated_at, revoked_at, revoke_reason, expires_at,
                audit_metadata, created_at, updated_at
           FROM direct_debit_mandate
          ORDER BY updated_at DESC, created_at DESC`,
      );
      return rows.map((r) => this.normalizeMandateRow(r));
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      return [...this.fallbackDirectDebitMandates.values()].sort(
        (a, b) =>
          new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
      );
    }
  }

  async findDirectDebitMandateById(
    manager: EntityManager,
    mandateId: string,
  ): Promise<DirectDebitMandateRow | null> {
    try {
      const rows: DirectDebitMandateRow[] = await manager.query(
        `SELECT id, user_id, provider, provider_request_id, subscription_id,
                encrypted_token_ref, encrypted_phone, masked_phone,
                bank_bin, bank_code, bank_name, masked_account, account_holder_name,
                return_url, authorization_url, status, activation_source,
                requires_account_confirmation_per_charge, charge_confirmation_state,
                requires_reconciliation, last_reconciliation_error,
                activated_at, revoked_at, revoke_reason, expires_at,
                audit_metadata, created_at, updated_at
           FROM direct_debit_mandate
          WHERE id = $1
          LIMIT 1`,
        [mandateId],
      );
      return rows[0] ? this.normalizeMandateRow(rows[0]) : null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      return this.fallbackDirectDebitMandates.get(mandateId) ?? null;
    }
  }

  async findDirectDebitMandateByProviderRequestId(
    manager: EntityManager,
    provider: string,
    providerRequestId: string,
  ): Promise<DirectDebitMandateRow | null> {
    const normalizedProvider = provider.trim().toUpperCase();
    const normalizedReqId = providerRequestId.trim();
    try {
      const rows: DirectDebitMandateRow[] = await manager.query(
        `SELECT id, user_id, provider, provider_request_id, subscription_id,
                encrypted_token_ref, encrypted_phone, masked_phone,
                bank_bin, bank_code, bank_name, masked_account, account_holder_name,
                return_url, authorization_url, status, activation_source,
                requires_account_confirmation_per_charge, charge_confirmation_state,
                requires_reconciliation, last_reconciliation_error,
                activated_at, revoked_at, revoke_reason, expires_at,
                audit_metadata, created_at, updated_at
           FROM direct_debit_mandate
          WHERE provider = $1 AND provider_request_id = $2
          LIMIT 1`,
        [normalizedProvider, normalizedReqId],
      );
      return rows[0] ? this.normalizeMandateRow(rows[0]) : null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      for (const row of this.fallbackDirectDebitMandates.values()) {
        if (
          row.provider.toUpperCase() === normalizedProvider &&
          row.provider_request_id === normalizedReqId
        ) {
          return row;
        }
      }
      return null;
    }
  }

  async findDirectDebitMandateBySubscriptionId(
    manager: EntityManager,
    provider: string,
    subscriptionId: string,
  ): Promise<DirectDebitMandateRow | null> {
    const normalizedProvider = provider.trim().toUpperCase();
    const normalizedSubId = subscriptionId.trim();
    try {
      const rows: DirectDebitMandateRow[] = await manager.query(
        `SELECT id, user_id, provider, provider_request_id, subscription_id,
                encrypted_token_ref, encrypted_phone, masked_phone,
                bank_bin, bank_code, bank_name, masked_account, account_holder_name,
                return_url, authorization_url, status, activation_source,
                requires_account_confirmation_per_charge, charge_confirmation_state,
                requires_reconciliation, last_reconciliation_error,
                activated_at, revoked_at, revoke_reason, expires_at,
                audit_metadata, created_at, updated_at
           FROM direct_debit_mandate
          WHERE provider = $1 AND subscription_id = $2
          LIMIT 1`,
        [normalizedProvider, normalizedSubId],
      );
      return rows[0] ? this.normalizeMandateRow(rows[0]) : null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      for (const row of this.fallbackDirectDebitMandates.values()) {
        if (
          row.provider.toUpperCase() === normalizedProvider &&
          row.subscription_id === normalizedSubId
        ) {
          return row;
        }
      }
      return null;
    }
  }

  async findUserDirectDebitMandates(
    manager: EntityManager,
    userId: number,
  ): Promise<DirectDebitMandateRow[]> {
    try {
      const rows: DirectDebitMandateRow[] = await manager.query(
        `SELECT id, user_id, provider, provider_request_id, subscription_id,
                encrypted_token_ref, encrypted_phone, masked_phone,
                bank_bin, bank_code, bank_name, masked_account, account_holder_name,
                return_url, authorization_url, status, activation_source,
                requires_account_confirmation_per_charge, charge_confirmation_state,
                requires_reconciliation, last_reconciliation_error,
                activated_at, revoked_at, revoke_reason, expires_at,
                audit_metadata, created_at, updated_at
           FROM direct_debit_mandate
          WHERE user_id = $1
          ORDER BY updated_at DESC, created_at DESC`,
        [userId],
      );
      return rows.map((r) => this.normalizeMandateRow(r));
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      return [...this.fallbackDirectDebitMandates.values()]
        .filter((r) => Number(r.user_id) === userId)
        .sort(
          (a, b) =>
            new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
        );
    }
  }

  async insertDirectDebitMandate(
    manager: EntityManager,
    input: InsertDirectDebitMandateInput,
  ): Promise<DirectDebitMandateRow> {
    if (!isEncryptedMandateSecret(input.encryptedPhone)) {
      throw new Error('PLAINTEXT_PHONE_AT_REST_FORBIDDEN');
    }
    if (
      input.encryptedTokenRef !== undefined &&
      input.encryptedTokenRef !== null &&
      !isEncryptedMandateSecret(input.encryptedTokenRef)
    ) {
      throw new Error('PLAINTEXT_TOKEN_REF_AT_REST_FORBIDDEN');
    }

    const now = input.createdAt ?? new Date();
    const provider = (input.provider ?? 'TINGEE').trim().toUpperCase();
    const status: DirectDebitMandateStatus = input.status ?? 'PENDING';
    const requiresConfirmation =
      input.requiresAccountConfirmationPerCharge ?? true;
    const chargeConfirmationState: DirectDebitChargeConfirmationState =
      input.chargeConfirmationState ??
      (requiresConfirmation
        ? 'AWAITING_ACCOUNT_CONFIRMATION'
        : 'PROVIDER_MANAGED');
    const requiresReconciliation = input.requiresReconciliation ?? false;
    const auditMetadata = input.auditMetadata ?? {};
    const generatedId =
      input.id ??
      `00000000-0000-4000-8000-${String(this.nextFallbackMandateSeq++).padStart(12, '0')}`;

    try {
      const rows: DirectDebitMandateRow[] = await manager.query(
        `INSERT INTO direct_debit_mandate
           (id, user_id, provider, provider_request_id, subscription_id,
            encrypted_token_ref, encrypted_phone, masked_phone,
            bank_bin, bank_code, bank_name, masked_account, account_holder_name,
            return_url, authorization_url, status, activation_source,
            requires_account_confirmation_per_charge, charge_confirmation_state,
            requires_reconciliation, last_reconciliation_error,
            activated_at, revoked_at, revoke_reason, expires_at,
            audit_metadata, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                 $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25,
                 $26::jsonb, $27, $27)
         RETURNING id, user_id, provider, provider_request_id, subscription_id,
                   encrypted_token_ref, encrypted_phone, masked_phone,
                   bank_bin, bank_code, bank_name, masked_account, account_holder_name,
                   return_url, authorization_url, status, activation_source,
                   requires_account_confirmation_per_charge, charge_confirmation_state,
                   requires_reconciliation, last_reconciliation_error,
                   activated_at, revoked_at, revoke_reason, expires_at,
                   audit_metadata, created_at, updated_at`,
        [
          generatedId,
          input.userId,
          provider,
          input.providerRequestId,
          input.subscriptionId ?? null,
          input.encryptedTokenRef ?? null,
          input.encryptedPhone,
          input.maskedPhone,
          String(input.bankBin),
          input.bankCode,
          input.bankName,
          input.maskedAccount ?? null,
          input.accountHolderName ?? null,
          input.returnUrl,
          input.authorizationUrl ?? null,
          status,
          input.activationSource ?? null,
          requiresConfirmation,
          chargeConfirmationState,
          requiresReconciliation,
          input.lastReconciliationError ?? null,
          input.activatedAt ?? null,
          input.revokedAt ?? null,
          input.revokeReason ?? null,
          input.expiresAt ?? null,
          JSON.stringify(auditMetadata),
          now,
        ],
      );
      return this.normalizeMandateRow(rows[0]);
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      const row: DirectDebitMandateRow = {
        id: generatedId,
        user_id: input.userId,
        provider,
        provider_request_id: input.providerRequestId,
        subscription_id: input.subscriptionId ?? null,
        encrypted_token_ref: input.encryptedTokenRef ?? null,
        encrypted_phone: input.encryptedPhone,
        masked_phone: input.maskedPhone,
        bank_bin: String(input.bankBin),
        bank_code: input.bankCode,
        bank_name: input.bankName,
        masked_account: input.maskedAccount ?? null,
        account_holder_name: input.accountHolderName ?? null,
        return_url: input.returnUrl,
        authorization_url: input.authorizationUrl ?? null,
        status,
        activation_source: input.activationSource ?? null,
        requires_account_confirmation_per_charge: requiresConfirmation,
        charge_confirmation_state: chargeConfirmationState,
        requires_reconciliation: requiresReconciliation,
        last_reconciliation_error: input.lastReconciliationError ?? null,
        activated_at: input.activatedAt ?? null,
        revoked_at: input.revokedAt ?? null,
        revoke_reason: input.revokeReason ?? null,
        expires_at: input.expiresAt ?? null,
        audit_metadata: { ...auditMetadata },
        created_at: now,
        updated_at: now,
      };
      this.fallbackDirectDebitMandates.set(row.id, row);
      return row;
    }
  }

  async updateDirectDebitMandate(
    manager: EntityManager,
    mandateId: string,
    patch: UpdateDirectDebitMandatePatch,
  ): Promise<DirectDebitMandateRow | null> {
    if (
      patch.encryptedTokenRef !== undefined &&
      patch.encryptedTokenRef !== null &&
      !isEncryptedMandateSecret(patch.encryptedTokenRef)
    ) {
      throw new Error('PLAINTEXT_TOKEN_REF_AT_REST_FORBIDDEN');
    }

    const existing = await this.findDirectDebitMandateById(manager, mandateId);
    if (!existing) {
      return null;
    }

    const now = patch.updatedAt ?? new Date();
    const merged: DirectDebitMandateRow = {
      ...existing,
      subscription_id:
        patch.subscriptionId !== undefined
          ? patch.subscriptionId
          : existing.subscription_id,
      encrypted_token_ref:
        patch.encryptedTokenRef !== undefined
          ? patch.encryptedTokenRef
          : existing.encrypted_token_ref,
      masked_account:
        patch.maskedAccount !== undefined
          ? patch.maskedAccount
          : existing.masked_account,
      account_holder_name:
        patch.accountHolderName !== undefined
          ? patch.accountHolderName
          : existing.account_holder_name,
      authorization_url:
        patch.authorizationUrl !== undefined
          ? patch.authorizationUrl
          : existing.authorization_url,
      status: patch.status !== undefined ? patch.status : existing.status,
      activation_source:
        patch.activationSource !== undefined
          ? patch.activationSource
          : existing.activation_source,
      requires_account_confirmation_per_charge:
        patch.requiresAccountConfirmationPerCharge !== undefined
          ? patch.requiresAccountConfirmationPerCharge
          : existing.requires_account_confirmation_per_charge,
      charge_confirmation_state:
        patch.chargeConfirmationState !== undefined
          ? patch.chargeConfirmationState
          : existing.charge_confirmation_state,
      requires_reconciliation:
        patch.requiresReconciliation !== undefined
          ? patch.requiresReconciliation
          : existing.requires_reconciliation,
      last_reconciliation_error:
        patch.lastReconciliationError !== undefined
          ? patch.lastReconciliationError
          : existing.last_reconciliation_error,
      activated_at:
        patch.activatedAt !== undefined
          ? patch.activatedAt
          : existing.activated_at,
      revoked_at:
        patch.revokedAt !== undefined ? patch.revokedAt : existing.revoked_at,
      revoke_reason:
        patch.revokeReason !== undefined
          ? patch.revokeReason
          : existing.revoke_reason,
      expires_at:
        patch.expiresAt !== undefined ? patch.expiresAt : existing.expires_at,
      audit_metadata:
        patch.auditMetadata !== undefined
          ? { ...(existing.audit_metadata ?? {}), ...patch.auditMetadata }
          : existing.audit_metadata,
      updated_at: now,
    };

    try {
      const rows = unwrapReturningRows<DirectDebitMandateRow>(
        await manager.query(
          `UPDATE direct_debit_mandate
            SET subscription_id = $2,
                encrypted_token_ref = $3,
                masked_account = $4,
                account_holder_name = $5,
                authorization_url = $6,
                status = $7,
                activation_source = $8,
                requires_account_confirmation_per_charge = $9,
                charge_confirmation_state = $10,
                requires_reconciliation = $11,
                last_reconciliation_error = $12,
                activated_at = $13,
                revoked_at = $14,
                revoke_reason = $15,
                expires_at = $16,
                audit_metadata = $17::jsonb,
                updated_at = $18
          WHERE id = $1
          RETURNING id, user_id, provider, provider_request_id, subscription_id,
                    encrypted_token_ref, encrypted_phone, masked_phone,
                    bank_bin, bank_code, bank_name, masked_account, account_holder_name,
                    return_url, authorization_url, status, activation_source,
                    requires_account_confirmation_per_charge, charge_confirmation_state,
                    requires_reconciliation, last_reconciliation_error,
                    activated_at, revoked_at, revoke_reason, expires_at,
                    audit_metadata, created_at, updated_at`,
          [
            mandateId,
            merged.subscription_id,
            merged.encrypted_token_ref,
            merged.masked_account,
            merged.account_holder_name,
            merged.authorization_url,
            merged.status,
            merged.activation_source,
            merged.requires_account_confirmation_per_charge,
            merged.charge_confirmation_state,
            merged.requires_reconciliation,
            merged.last_reconciliation_error,
            merged.activated_at,
            merged.revoked_at,
            merged.revoke_reason,
            merged.expires_at,
            JSON.stringify(merged.audit_metadata ?? {}),
            now,
          ],
        ),
      );
      return rows[0] ? this.normalizeMandateRow(rows[0]) : merged;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      this.fallbackDirectDebitMandates.set(mandateId, merged);
      return merged;
    }
  }

  /**
   * Khi huỷ liên kết Direct Debit (`unlink`), tắt `auto_renew = false` và cập nhật trạng thái mandate
   * trong `renewal_metadata`, nhưng TUYỆT ĐỐI KHÔNG XOÁ hay thu hồi thời hạn gói đã thanh toán (`status = 'ACTIVE'`, `expires_at` giữ nguyên).
   */
  async disableUserSubscriptionAutoRenewForMandate(
    manager: EntityManager,
    userId: number,
    mandateId: string,
    mandateStatus: 'REVOKED' | 'UNLINK_UNKNOWN',
    reason: string,
    updatedAt: Date,
  ): Promise<{
    autoRenewDisabled: boolean;
    subscriptionExpiresAt: string | null;
  }> {
    const userSubs = await this.findUserSubscriptions(manager, userId);
    const activeSubs = userSubs.filter(
      (sub) => String(sub.status).toUpperCase() === 'ACTIVE',
    );
    if (activeSubs.length === 0) {
      if (this.mandateFixtures.has(mandateId)) {
        const fixture = this.mandateFixtures.get(mandateId);
        if (fixture && fixture.userId === userId) {
          this.mandateFixtures.set(mandateId, {
            ...fixture,
            status: mandateStatus,
          });
        }
      }
      return { autoRenewDisabled: true, subscriptionExpiresAt: null };
    }

    const latestActive = activeSubs[0];
    const currentMeta =
      latestActive.renewal_metadata &&
      typeof latestActive.renewal_metadata === 'object'
        ? { ...latestActive.renewal_metadata }
        : {};
    const currentMandateMeta =
      typeof currentMeta.mandate === 'object' && currentMeta.mandate !== null
        ? { ...(currentMeta.mandate as Record<string, unknown>) }
        : {};

    const nextRenewalMetadata: Record<string, unknown> = {
      ...currentMeta,
      mandate: {
        ...currentMandateMeta,
        mandateId,
        status: mandateStatus,
        revokedAt: updatedAt.toISOString(),
        revokeReason: reason,
      },
      autoRenewUnlinkedAt: updatedAt.toISOString(),
      autoRenewUnlinkReason: reason,
    };

    await manager.query(
      `UPDATE user_subscription
          SET auto_renew = false,
              next_billing_at = NULL,
              renewal_metadata = $2::jsonb,
              updated_at = $3
        WHERE id = $1 AND user_id = $4`,
      [latestActive.id, JSON.stringify(nextRenewalMetadata), updatedAt, userId],
    );

    if (this.mandateFixtures.has(mandateId)) {
      const fixture = this.mandateFixtures.get(mandateId);
      if (fixture && fixture.userId === userId) {
        this.mandateFixtures.set(mandateId, {
          ...fixture,
          status: mandateStatus,
        });
      }
    }

    return {
      autoRenewDisabled: true,
      subscriptionExpiresAt: toIsoOrNull(latestActive.expires_at),
    };
  }

  private normalizeRenewalAttemptRow(
    row: SubscriptionRenewalAttemptRow,
  ): SubscriptionRenewalAttemptRow {
    return {
      ...row,
      subscription_id: Number(row.subscription_id),
      user_id: Number(row.user_id),
      plan_id: Number(row.plan_id),
      attempt: Number(row.attempt),
      amount: Number(row.amount),
    };
  }

  /**
   * Khoá dòng `user_subscription` (`FOR UPDATE`) để đảm bảo chỉ 1 worker xử lý gia hạn cho gói đó tại một thời điểm.
   */
  async lockSubscriptionForRenewal(
    manager: EntityManager,
    subscriptionId: number,
  ): Promise<UserSubscriptionJoinedRow | null> {
    const rows: UserSubscriptionJoinedRow[] = await manager.query(
      `SELECT us.id,
              us.user_id,
              us.plan_id,
              us.status,
              us.started_at,
              us.expires_at,
              us.auto_renew,
              us.next_billing_at,
              us.preferred_provider,
              us.renewal_metadata,
              us.cancelled_at,
              us.created_at,
              us.updated_at,
              sp.code AS plan_code,
              sp.name AS plan_name,
              sp.description AS plan_description,
              sp.price AS plan_price,
              sp.billing_cycle_days AS plan_billing_cycle_days,
              sp.features AS plan_features
         FROM user_subscription us
         JOIN subscription_plan sp ON sp.id = us.plan_id
        WHERE us.id = $1
        FOR UPDATE`,
      [subscriptionId],
    );
    return rows[0] ?? null;
  }

  async findRenewalAttemptsByPeriod(
    manager: EntityManager,
    subscriptionId: number,
    billingPeriodKey: string,
  ): Promise<SubscriptionRenewalAttemptRow[]> {
    try {
      const rows: SubscriptionRenewalAttemptRow[] = await manager.query(
        `SELECT id, subscription_id, user_id, plan_id, mandate_id, billing_period_key,
                attempt, provider, provider_request_id, provider_tx_id, payment_transaction_id,
                amount, currency, price_snapshot, status, failure_code, failure_message,
                worker_id, lease_until, next_retry_at, period_start_at, period_end_at,
                completed_at, created_at, updated_at
           FROM subscription_renewal_attempt
          WHERE subscription_id = $1 AND billing_period_key = $2
          ORDER BY attempt ASC`,
        [subscriptionId, billingPeriodKey],
      );
      return rows.map((r) => this.normalizeRenewalAttemptRow(r));
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      return [...this.fallbackRenewalAttempts.values()]
        .filter(
          (r) =>
            Number(r.subscription_id) === subscriptionId &&
            r.billing_period_key === billingPeriodKey,
        )
        .sort((a, b) => Number(a.attempt) - Number(b.attempt));
    }
  }

  async findAllRenewalAttemptsForSubscription(
    manager: EntityManager,
    subscriptionId: number,
  ): Promise<SubscriptionRenewalAttemptRow[]> {
    try {
      const rows: SubscriptionRenewalAttemptRow[] = await manager.query(
        `SELECT id, subscription_id, user_id, plan_id, mandate_id, billing_period_key,
                attempt, provider, provider_request_id, provider_tx_id, payment_transaction_id,
                amount, currency, price_snapshot, status, failure_code, failure_message,
                worker_id, lease_until, next_retry_at, period_start_at, period_end_at,
                completed_at, created_at, updated_at
           FROM subscription_renewal_attempt
          WHERE subscription_id = $1
          ORDER BY created_at ASC, attempt ASC`,
        [subscriptionId],
      );
      return rows.map((r) => this.normalizeRenewalAttemptRow(r));
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      return [...this.fallbackRenewalAttempts.values()]
        .filter((r) => Number(r.subscription_id) === subscriptionId)
        .sort((a, b) => Number(a.attempt) - Number(b.attempt));
    }
  }

  async insertRenewalAttempt(
    manager: EntityManager,
    input: InsertSubscriptionRenewalAttemptInput,
  ): Promise<SubscriptionRenewalAttemptRow> {
    const now = input.createdAt ?? new Date();
    const provider = (input.provider ?? 'TINGEE').trim().toUpperCase();
    const currency = (input.currency ?? 'VND').trim().toUpperCase();
    const status: SubscriptionRenewalAttemptStatus =
      input.status ?? 'IN_PROGRESS';
    const priceSnapshot = input.priceSnapshot ?? {};
    const generatedId =
      input.id ??
      `00000000-0000-4000-8500-${String(this.nextFallbackRenewalSeq++).padStart(12, '0')}`;

    try {
      const rows: SubscriptionRenewalAttemptRow[] = await manager.query(
        `INSERT INTO subscription_renewal_attempt
           (id, subscription_id, user_id, plan_id, mandate_id, billing_period_key,
            attempt, provider, provider_request_id, provider_tx_id, payment_transaction_id,
            amount, currency, price_snapshot, status, failure_code, failure_message,
            worker_id, lease_until, next_retry_at, period_start_at, period_end_at,
            completed_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb,
                 $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $24)
         RETURNING id, subscription_id, user_id, plan_id, mandate_id, billing_period_key,
                   attempt, provider, provider_request_id, provider_tx_id, payment_transaction_id,
                   amount, currency, price_snapshot, status, failure_code, failure_message,
                   worker_id, lease_until, next_retry_at, period_start_at, period_end_at,
                   completed_at, created_at, updated_at`,
        [
          generatedId,
          input.subscriptionId,
          input.userId,
          input.planId,
          input.mandateId,
          input.billingPeriodKey,
          input.attempt,
          provider,
          input.providerRequestId,
          input.providerTxId ?? null,
          input.paymentTransactionId ?? null,
          input.amount,
          currency,
          JSON.stringify(priceSnapshot),
          status,
          input.failureCode ?? null,
          input.failureMessage ?? null,
          input.workerId ?? null,
          input.leaseUntil ?? null,
          input.nextRetryAt ?? null,
          input.periodStartAt,
          input.periodEndAt,
          input.completedAt ?? null,
          now,
        ],
      );
      return this.normalizeRenewalAttemptRow(rows[0]);
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      for (const existing of this.fallbackRenewalAttempts.values()) {
        if (
          Number(existing.subscription_id) === input.subscriptionId &&
          existing.billing_period_key === input.billingPeriodKey &&
          Number(existing.attempt) === input.attempt
        ) {
          throw Object.assign(
            new Error(
              'duplicate key value violates unique constraint uq_sub_renewal_period_attempt',
            ),
            { code: '23505' },
          );
        }
        if (
          existing.provider.toUpperCase() === provider &&
          existing.provider_request_id === input.providerRequestId
        ) {
          throw Object.assign(
            new Error(
              'duplicate key value violates unique constraint uq_sub_renewal_provider_request_id',
            ),
            { code: '23505' },
          );
        }
        if (
          status === 'SUCCEEDED' &&
          existing.status === 'SUCCEEDED' &&
          Number(existing.subscription_id) === input.subscriptionId &&
          existing.billing_period_key === input.billingPeriodKey
        ) {
          throw Object.assign(
            new Error(
              'duplicate key value violates unique constraint uq_sub_renewal_one_success_per_period',
            ),
            { code: '23505' },
          );
        }
        if (
          (status === 'IN_PROGRESS' ||
            status === 'UNCERTAIN_PENDING_RECONCILE') &&
          (existing.status === 'IN_PROGRESS' ||
            existing.status === 'UNCERTAIN_PENDING_RECONCILE') &&
          Number(existing.subscription_id) === input.subscriptionId &&
          existing.billing_period_key === input.billingPeriodKey
        ) {
          throw Object.assign(
            new Error(
              'duplicate key value violates unique constraint uq_sub_renewal_one_active_in_progress_per_period',
            ),
            { code: '23505' },
          );
        }
      }
      const row: SubscriptionRenewalAttemptRow = {
        id: generatedId,
        subscription_id: input.subscriptionId,
        user_id: input.userId,
        plan_id: input.planId,
        mandate_id: input.mandateId,
        billing_period_key: input.billingPeriodKey,
        attempt: input.attempt,
        provider,
        provider_request_id: input.providerRequestId,
        provider_tx_id: input.providerTxId ?? null,
        payment_transaction_id: input.paymentTransactionId ?? null,
        amount: input.amount,
        currency,
        price_snapshot: { ...priceSnapshot },
        status,
        failure_code: input.failureCode ?? null,
        failure_message: input.failureMessage ?? null,
        worker_id: input.workerId ?? null,
        lease_until: input.leaseUntil ?? null,
        next_retry_at: input.nextRetryAt ?? null,
        period_start_at: input.periodStartAt,
        period_end_at: input.periodEndAt,
        completed_at: input.completedAt ?? null,
        created_at: now,
        updated_at: now,
      };
      this.fallbackRenewalAttempts.set(row.id, row);
      return row;
    }
  }

  async updateRenewalAttempt(
    manager: EntityManager,
    attemptId: string,
    patch: UpdateSubscriptionRenewalAttemptPatch,
  ): Promise<SubscriptionRenewalAttemptRow | null> {
    const now = patch.updatedAt ?? new Date();
    try {
      const rows = unwrapReturningRows<SubscriptionRenewalAttemptRow>(
        await manager.query(
          `UPDATE subscription_renewal_attempt
            SET provider_tx_id = COALESCE($2, provider_tx_id),
                payment_transaction_id = COALESCE($3, payment_transaction_id),
                status = COALESCE($4, status),
                failure_code = $5,
                failure_message = $6,
                worker_id = COALESCE($7, worker_id),
                lease_until = $8,
                next_retry_at = $9,
                completed_at = COALESCE($10, completed_at),
                updated_at = $11
          WHERE id = $1
          RETURNING id, subscription_id, user_id, plan_id, mandate_id, billing_period_key,
                    attempt, provider, provider_request_id, provider_tx_id, payment_transaction_id,
                    amount, currency, price_snapshot, status, failure_code, failure_message,
                    worker_id, lease_until, next_retry_at, period_start_at, period_end_at,
                    completed_at, created_at, updated_at`,
          [
            attemptId,
            patch.providerTxId ?? null,
            patch.paymentTransactionId ?? null,
            patch.status ?? null,
            patch.failureCode ?? null,
            patch.failureMessage ?? null,
            patch.workerId ?? null,
            patch.leaseUntil ?? null,
            patch.nextRetryAt ?? null,
            patch.completedAt ?? null,
            now,
          ],
        ),
      );
      return rows[0] ? this.normalizeRenewalAttemptRow(rows[0]) : null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      const existing = this.fallbackRenewalAttempts.get(attemptId);
      if (!existing) {
        return null;
      }
      const updated: SubscriptionRenewalAttemptRow = {
        ...existing,
        provider_tx_id:
          patch.providerTxId !== undefined
            ? patch.providerTxId
            : existing.provider_tx_id,
        payment_transaction_id:
          patch.paymentTransactionId !== undefined
            ? patch.paymentTransactionId
            : existing.payment_transaction_id,
        status: patch.status !== undefined ? patch.status : existing.status,
        failure_code:
          patch.failureCode !== undefined
            ? patch.failureCode
            : existing.failure_code,
        failure_message:
          patch.failureMessage !== undefined
            ? patch.failureMessage
            : existing.failure_message,
        worker_id:
          patch.workerId !== undefined ? patch.workerId : existing.worker_id,
        lease_until:
          patch.leaseUntil !== undefined
            ? patch.leaseUntil
            : existing.lease_until,
        next_retry_at:
          patch.nextRetryAt !== undefined
            ? patch.nextRetryAt
            : existing.next_retry_at,
        completed_at:
          patch.completedAt !== undefined
            ? patch.completedAt
            : existing.completed_at,
        updated_at: now,
      };
      this.fallbackRenewalAttempts.set(attemptId, updated);
      return updated;
    }
  }

  async updateSubscriptionAfterRenewal(
    manager: EntityManager,
    subscriptionId: number,
    patch: {
      status: string;
      expiresAt: Date | null;
      nextBillingAt: Date | null;
      renewalMetadata: Record<string, unknown>;
      updatedAt: Date;
    },
  ): Promise<void> {
    await manager.query(
      `UPDATE user_subscription
          SET status = $2,
              expires_at = $3,
              next_billing_at = $4,
              renewal_metadata = $5::jsonb,
              updated_at = $6
        WHERE id = $1`,
      [
        subscriptionId,
        patch.status,
        patch.expiresAt,
        patch.nextBillingAt,
        JSON.stringify(patch.renewalMetadata),
        patch.updatedAt,
      ],
    );
  }

  /**
   * Tạo bản ghi `user_subscription` cho gói dùng thử (trial) đã qua kiểm tra chính sách & điều kiện.
   */
  async insertTrialSubscription(
    manager: EntityManager,
    params: {
      userId: number;
      planId: number;
      status: 'ACTIVE' | 'PAID_PENDING_SYNC';
      startedAt: Date;
      expiresAt: Date;
      autoRenew: boolean;
      nextBillingAt: Date | null;
      preferredProvider: string;
      renewalMetadata: Record<string, unknown>;
    },
  ): Promise<number> {
    const insertedSubs: Array<{ id: number | string }> = await manager.query(
      `INSERT INTO user_subscription
         (user_id, plan_id, status, started_at, expires_at, auto_renew, next_billing_at, preferred_provider, renewal_metadata, created_at, updated_at)
       VALUES ($1, $2, $9, $3, $4, $7, $8, $5, $6::jsonb, $3, $3)
       RETURNING id`,
      [
        params.userId,
        params.planId,
        params.startedAt,
        params.expiresAt,
        params.preferredProvider,
        JSON.stringify(params.renewalMetadata),
        params.autoRenew,
        params.nextBillingAt,
        params.status,
      ],
    );
    return Number(insertedSubs[0]?.id ?? 0);
  }

  /**
   * Cập nhật cấu hình self-service (`status`, `auto_renew`, `next_billing_at`, `preferred_provider`, `cancelled_at`, `renewal_metadata`)
   * của gói `user_subscription` thuộc đúng chủ tài khoản (`user_id`).
   */
  async updateSubscriptionSelfService(
    manager: EntityManager,
    params: {
      subscriptionId: number;
      userId: number;
      status: string;
      autoRenew: boolean;
      nextBillingAt: Date | null;
      preferredProvider: string | null;
      cancelledAt: Date | null;
      renewalMetadata: Record<string, unknown>;
      updatedAt: Date;
    },
  ): Promise<void> {
    await manager.query(
      `UPDATE user_subscription
          SET status = $2,
              auto_renew = $3,
              next_billing_at = $4,
              preferred_provider = $5,
              cancelled_at = $6,
              renewal_metadata = $7::jsonb,
              updated_at = $8
        WHERE id = $1 AND user_id = $9`,
      [
        params.subscriptionId,
        params.status,
        params.autoRenew,
        params.nextBillingAt,
        params.preferredProvider,
        params.cancelledAt,
        JSON.stringify(params.renewalMetadata),
        params.updatedAt,
        params.userId,
      ],
    );
  }

  async insertCompletedRenewalPaymentTransaction(
    manager: EntityManager,
    params: {
      userId: number;
      subscriptionId: number;
      plan: SubscriptionPlanCatalogItem;
      orderCode: string;
      amount: number;
      provider: string;
      providerTxId: string | null;
      status: 'PAID' | 'PAID_PENDING_SYNC';
      paymentData: Record<string, unknown>;
      paidAt: Date;
    },
  ): Promise<string> {
    const snapshot = buildPlanEntitlementSnapshot(
      params.plan,
      params.paidAt,
      params.plan.version ?? 1,
    );
    try {
      const rows: Array<{ id: string }> = await manager.query(
        `INSERT INTO payment_transaction
           (user_id, subscription_id, plan_id, order_code, transaction_type, amount, amount_paid,
            provider, provider_tx_id, payment_data, plan_snapshot, status, paid_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'RENEWAL', $5, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $11, $11)
         RETURNING id`,
        [
          params.userId,
          params.subscriptionId,
          params.plan.id,
          params.orderCode,
          params.amount,
          params.provider,
          params.providerTxId,
          JSON.stringify({ ...params.paymentData, planSnapshot: snapshot }),
          JSON.stringify(snapshot),
          params.status,
          params.paidAt,
        ],
      );
      return rows[0]?.id ?? params.orderCode;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: Array<{ id: string }> = await manager.query(
        `INSERT INTO payment_transaction
           (user_id, subscription_id, plan_id, order_code, transaction_type, amount, amount_paid,
            provider, provider_tx_id, payment_data, status, paid_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'RENEWAL', $5, $5, $6, $7, $8::jsonb, $9, $10, $10, $10)
         RETURNING id`,
        [
          params.userId,
          params.subscriptionId,
          params.plan.id,
          params.orderCode,
          params.amount,
          params.provider,
          params.providerTxId,
          JSON.stringify(
            params.paymentData
              ? { ...params.paymentData, planSnapshot: snapshot }
              : { planSnapshot: snapshot },
          ),
          params.status,
          params.paidAt,
        ],
      );
      return rows[0]?.id ?? params.orderCode;
    }
  }

  /**
   * Đọc toàn bộ danh mục gói Subscription phục vụ Admin (`GET /api/v1/admin/subscription-plans`),
   * bao gồm cả gói đang tắt (`is_active = false`), kèm `version`, `effective_at`, `trial_days`, `audit_trail`.
   */
  async findAllAdminPlans(manager: EntityManager): Promise<PlanRow[]> {
    try {
      return await manager.query(
        `SELECT id, code, tier, name, description, price, billing_cycle_days,
                trial_days, features, is_active, effective_at,
                created_by_admin_id, updated_by_admin_id, audit_trail,
                version, deleted_at, created_at, updated_at
           FROM subscription_plan
          WHERE deleted_at IS NULL
          ORDER BY price ASC, id ASC`,
      );
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      return manager.query(
        `SELECT id, code, name, description, price, billing_cycle_days, features, is_active, created_at
           FROM subscription_plan
          ORDER BY price ASC, id ASC`,
      );
    }
  }

  /**
   * Tìm gói Subscription theo `id` phục vụ Admin (`PATCH /api/v1/admin/subscription-plans/:id`).
   */
  async findAdminPlanById(
    manager: EntityManager,
    planId: number,
  ): Promise<PlanRow | null> {
    try {
      const rows: PlanRow[] = await manager.query(
        `SELECT id, code, tier, name, description, price, billing_cycle_days,
                trial_days, features, is_active, effective_at,
                created_by_admin_id, updated_by_admin_id, audit_trail,
                version, deleted_at, created_at, updated_at
           FROM subscription_plan
          WHERE id = $1
            AND deleted_at IS NULL
          LIMIT 1`,
        [planId],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: PlanRow[] = await manager.query(
        `SELECT id, code, name, description, price, billing_cycle_days, features, is_active, created_at
           FROM subscription_plan
          WHERE id = $1
          LIMIT 1`,
        [planId],
      );
      return rows[0] ?? null;
    }
  }

  /**
   * Tìm gói Subscription theo `code` (không phân biệt hoa/thường) phục vụ Admin chống trùng mã.
   */
  async findAdminPlanByCode(
    manager: EntityManager,
    code: string,
  ): Promise<PlanRow | null> {
    const normalizedCode = code.trim().toUpperCase();
    try {
      const rows: PlanRow[] = await manager.query(
        `SELECT id, code, tier, name, description, price, billing_cycle_days,
                trial_days, features, is_active, effective_at,
                created_by_admin_id, updated_by_admin_id, audit_trail,
                version, deleted_at, created_at, updated_at
           FROM subscription_plan
          WHERE UPPER(btrim(code)) = $1
            AND deleted_at IS NULL
          LIMIT 1`,
        [normalizedCode],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: PlanRow[] = await manager.query(
        `SELECT id, code, name, description, price, billing_cycle_days, features, is_active, created_at
           FROM subscription_plan
          WHERE UPPER(btrim(code)) = $1
          LIMIT 1`,
        [normalizedCode],
      );
      return rows[0] ?? null;
    }
  }

  /**
   * Thêm mới gói Subscription bởi Admin (`POST /api/v1/admin/subscription-plans`).
   */
  async insertAdminSubscriptionPlan(
    manager: EntityManager,
    params: {
      code: string;
      tier: string;
      name: string;
      description: string | null;
      priceVnd: number;
      billingCycleDays: number;
      trialDays: number;
      features: Record<string, unknown>;
      isActive: boolean;
      effectiveAt: Date;
      createdByAdminId: number;
      auditTrail: unknown[];
      now: Date;
    },
  ): Promise<PlanRow> {
    try {
      const rows: PlanRow[] = await manager.query(
        `INSERT INTO subscription_plan
           (code, tier, name, description, price, billing_cycle_days, trial_days,
            features, is_active, effective_at, created_by_admin_id, updated_by_admin_id,
            audit_trail, version, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $11, $12::jsonb, 1, $13, $13)
         RETURNING id, code, tier, name, description, price, billing_cycle_days,
                   trial_days, features, is_active, effective_at,
                   created_by_admin_id, updated_by_admin_id, audit_trail,
                   version, deleted_at, created_at, updated_at`,
        [
          params.code,
          params.tier,
          params.name,
          params.description,
          params.priceVnd,
          params.billingCycleDays,
          params.trialDays,
          JSON.stringify(params.features),
          params.isActive,
          params.effectiveAt,
          params.createdByAdminId,
          JSON.stringify(params.auditTrail),
          params.now,
        ],
      );
      return rows[0];
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: PlanRow[] = await manager.query(
        `INSERT INTO subscription_plan
           (code, name, description, price, billing_cycle_days, features, is_active, created_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
         RETURNING id, code, name, description, price, billing_cycle_days, features, is_active, created_at`,
        [
          params.code,
          params.name,
          params.description,
          params.priceVnd,
          params.billingCycleDays,
          JSON.stringify(params.features),
          params.isActive,
          params.now,
        ],
      );
      return {
        ...rows[0],
        tier: params.tier,
        trial_days: params.trialDays,
        effective_at: params.effectiveAt,
        created_by_admin_id: params.createdByAdminId,
        updated_by_admin_id: params.createdByAdminId,
        audit_trail: params.auditTrail,
        version: 1,
        updated_at: params.now,
      };
    }
  }

  /**
   * Cập nhật gói Subscription có khóa lạc quan (`WHERE id = $1 AND version = $2`)
   * phục vụ `PATCH /api/v1/admin/subscription-plans/:id`.
   */
  async updateAdminSubscriptionPlanWithVersion(
    manager: EntityManager,
    params: {
      id: number;
      expectedVersion: number;
      tier: string;
      name: string;
      description: string | null;
      priceVnd: number;
      billingCycleDays: number;
      trialDays: number;
      features: Record<string, unknown>;
      isActive: boolean;
      effectiveAt: Date;
      updatedByAdminId: number;
      auditTrail: unknown[];
      now: Date;
    },
  ): Promise<PlanRow | null> {
    const rows = unwrapReturningRows<PlanRow>(
      await manager.query(
        `UPDATE subscription_plan
          SET tier = $3,
              name = $4,
              description = $5,
              price = $6,
              billing_cycle_days = $7,
              trial_days = $8,
              features = $9::jsonb,
              is_active = $10,
              effective_at = $11,
              updated_by_admin_id = $12,
              audit_trail = $13::jsonb,
              version = version + 1,
              updated_at = $14
        WHERE id = $1
          AND version = $2
          AND deleted_at IS NULL
        RETURNING id, code, tier, name, description, price, billing_cycle_days,
                  trial_days, features, is_active, effective_at,
                  created_by_admin_id, updated_by_admin_id, audit_trail,
                  version, deleted_at, created_at, updated_at`,
        [
          params.id,
          params.expectedVersion,
          params.tier,
          params.name,
          params.description,
          params.priceVnd,
          params.billingCycleDays,
          params.trialDays,
          JSON.stringify(params.features),
          params.isActive,
          params.effectiveAt,
          params.updatedByAdminId,
          JSON.stringify(params.auditTrail),
          params.now,
        ],
      ),
    );
    return rows[0] ?? null;
  }

  /**
   * Ghi log kiểm toán bất biến vào bảng `billing_audit_log` (M005) khi Admin thay đổi gói Subscription / ngân hàng Direct Debit.
   */
  async insertBillingAuditLog(
    manager: EntityManager,
    params: {
      actorType: string;
      actorId: string;
      requestId?: string | null;
      action: string;
      entityType: string;
      entityId: string;
      beforeData: Record<string, unknown> | null;
      afterData: Record<string, unknown>;
      metadata: Record<string, unknown>;
      now: Date;
    },
  ): Promise<void> {
    const resolvedRequestId =
      sanitizeAuditRequestId(params.requestId) ??
      sanitizeAuditRequestId(params.metadata?.requestId) ??
      getCurrentAuditRequestId();
    const redactedBefore = params.beforeData
      ? redactAdminSensitiveData(params.beforeData)
      : null;
    const redactedAfter = redactAdminSensitiveData(params.afterData);
    const redactedMeta = redactAdminSensitiveData(params.metadata);

    try {
      await manager.query(
        `INSERT INTO billing_audit_log
           (actor_type, actor_id, action, entity_type, entity_id, request_id, before_data, after_data, metadata, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10)`,
        [
          params.actorType,
          params.actorId,
          params.action,
          params.entityType,
          params.entityId,
          resolvedRequestId,
          redactedBefore ? JSON.stringify(redactedBefore) : null,
          JSON.stringify(redactedAfter),
          JSON.stringify(redactedMeta),
          params.now,
        ],
      );
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42P01' || code === '42703') {
        return;
      }
      throw error;
    }
  }

  /**
   * Lấy toàn bộ voucher thuộc sở hữu của `userId` (kèm `voucher_code` & `voucher`) để kiểm tra
   * hoặc khóa `FOR UPDATE` khi áp dụng mã giảm giá vào luồng checkout Subscription.
   */
  async findUserOwnedVouchersForCheckout(
    manager: EntityManager,
    userId: number,
    forUpdate = false,
  ): Promise<OwnedVoucherCheckoutRow[]> {
    const lockClause = forUpdate ? ' FOR UPDATE OF uv, vc' : '';
    try {
      const rows: OwnedVoucherCheckoutRow[] = await manager.query(
        `/* CHECKOUT_OWNED_VOUCHERS */
         SELECT uv.id AS user_voucher_id,
                uv.user_id,
                uv.voucher_id,
                uv.voucher_code_id,
                uv.masked_code,
                uv.committed_title,
                uv.committed_benefit,
                uv.committed_conditions,
                uv.valid_from,
                uv.valid_until,
                uv.status,
                uv.created_at,
                vc.code_fingerprint,
                vc.code_encrypted,
                v.source_type AS voucher_source_type,
                v.conditions AS voucher_conditions
           FROM user_voucher uv
           JOIN voucher_code vc ON vc.id = uv.voucher_code_id
           JOIN voucher v ON v.id = uv.voucher_id
          WHERE uv.user_id = $1
          ORDER BY uv.valid_until ASC, uv.created_at ASC${lockClause}`,
        [userId],
      );
      return rows;
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42P01' || code === '42703') {
        return [];
      }
      throw error;
    }
  }

  /**
   * Tra cứu metadata chiến dịch/mã theo HMAC fingerprint (không lộ mã gốc) để phân biệt lỗi
   * `VOUCHER_NOT_ACTIVE` vs `VOUCHER_NOT_OWNED` vs `VOUCHER_NOT_FOUND` khi user chưa sở hữu voucher.
   */
  async findVoucherCampaignOrCodeByFingerprint(
    manager: EntityManager,
    codeFingerprint: string,
  ): Promise<VoucherCampaignLookupRow | null> {
    try {
      const rows: VoucherCampaignLookupRow[] = await manager.query(
        `/* CHECKOUT_VOUCHER_CAMPAIGN_LOOKUP */
         SELECT v.id AS voucher_id,
                v.status AS voucher_status,
                v.valid_from AS voucher_valid_from,
                v.valid_until AS voucher_valid_until,
                vc.issued_to_user_id AS code_owner_user_id
           FROM voucher_code vc
           JOIN voucher v ON v.id = vc.voucher_id
          WHERE vc.code_fingerprint = $1
         UNION ALL
         SELECT v.id AS voucher_id,
                v.status AS voucher_status,
                v.valid_from AS voucher_valid_from,
                v.valid_until AS voucher_valid_until,
                NULL::int AS code_owner_user_id
           FROM voucher v
          WHERE v.conditions -> '__voucherCodePolicy' ->> 'singleCodeFingerprint' = $1
          LIMIT 1`,
        [codeFingerprint],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42P01' || code === '42703') {
        return null;
      }
      throw error;
    }
  }

  /**
   * Đánh dấu voucher đã sử dụng nguyên tử (idempotent) ngay khi thanh toán đơn Subscription được xác minh.
   * Chỉ cập nhật nếu `user_voucher.status = 'ISSUED'` để tránh cộng trùng `voucher.redeemed_count`.
   */
  async markOwnedVoucherRedeemedForCheckout(
    manager: EntityManager,
    params: {
      userVoucherId: string;
      voucherId: string;
      voucherCodeId: string;
      orderCode: string;
      now: Date;
    },
  ): Promise<boolean> {
    try {
      const rawUpdated: unknown = await manager.query(
        `/* CHECKOUT_MARK_USER_VOUCHER_REDEEMED */
         UPDATE user_voucher
            SET status = 'REDEEMED',
                redeemed_at = $2,
                version = version + 1,
                updated_at = $2
          WHERE id = $1
            AND status = 'ISSUED'
         RETURNING id`,
        [params.userVoucherId, params.now],
      );
      const updatedRows = unwrapReturningRows<{ id: string }>(rawUpdated);
      if (updatedRows.length === 0) {
        return false;
      }

      await manager.query(
        `/* CHECKOUT_MARK_VOUCHER_CODE_REDEEMED */
         UPDATE voucher_code
            SET status = 'REDEEMED',
                redeemed_at = $2,
                version = version + 1,
                updated_at = $2
          WHERE id = $1
            AND status = 'ISSUED'`,
        [params.voucherCodeId, params.now],
      );

      await manager.query(
        `/* CHECKOUT_MARK_VOUCHER_REDEMPTION_USED */
         UPDATE voucher_redemption
            SET status = 'USED',
                used_at = $2,
                order_or_usage_ref = $3,
                version = version + 1,
                updated_at = $2
          WHERE user_voucher_id = $1
            AND status = 'ISSUED'`,
        [params.userVoucherId, params.now, params.orderCode],
      );

      await manager.query(
        `/* CHECKOUT_INCREMENT_VOUCHER_REDEEMED_COUNT */
         UPDATE voucher
            SET redeemed_count = LEAST(issued_count, redeemed_count + 1),
                version = version + 1,
                updated_at = $2
          WHERE id = $1`,
        [params.voucherId, params.now],
      );

      return true;
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42P01' || code === '42703') {
        return false;
      }
      throw error;
    }
  }

  /**
   * Tìm giao dịch theo mã đơn số nguyên payOS (`payos_order_code` hoặc fallback `payment_data->>'payosOrderCode'`).
   */
  async findPaymentByPayosOrderCode(
    manager: EntityManager,
    payosOrderCode: number,
  ): Promise<PaymentTransactionJoinedRow | null> {
    try {
      const rows: PaymentTransactionJoinedRow[] = await manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.payos_order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.plan_snapshot,
                pt.idempotency_key,
                pt.request_fingerprint,
                pt.version,
                pt.expires_at,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE (pt.payos_order_code = $1 OR (pt.payment_data->>'payosOrderCode') = $2)
            AND pt.deleted_at IS NULL
          LIMIT 1`,
        [payosOrderCode, String(payosOrderCode)],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: PaymentTransactionJoinedRow[] = await manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE (pt.payment_data->>'payosOrderCode') = $1
          LIMIT 1`,
        [String(payosOrderCode)],
      );
      return rows[0] ?? null;
    }
  }

  /**
   * Tìm và khoá dòng `payment_transaction` (`FOR UPDATE`) theo `payos_order_code`.
   */
  async findPaymentByPayosOrderCodeForUpdate(
    manager: EntityManager,
    payosOrderCode: number,
  ): Promise<PaymentTransactionJoinedRow | null> {
    try {
      const rows: PaymentTransactionJoinedRow[] = await manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.payos_order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.plan_snapshot,
                pt.idempotency_key,
                pt.request_fingerprint,
                pt.version,
                pt.expires_at,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE (pt.payos_order_code = $1 OR (pt.payment_data->>'payosOrderCode') = $2)
            AND pt.deleted_at IS NULL
          LIMIT 1
          FOR UPDATE OF pt`,
        [payosOrderCode, String(payosOrderCode)],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: PaymentTransactionJoinedRow[] = await manager.query(
        `SELECT pt.id,
                pt.user_id,
                pt.subscription_id,
                pt.plan_id,
                pt.order_code,
                pt.transaction_type,
                pt.amount,
                pt.amount_paid,
                pt.provider,
                pt.provider_tx_id,
                pt.payment_data,
                pt.status,
                pt.paid_at,
                pt.created_at,
                sp.code AS plan_code,
                sp.name AS plan_name,
                sp.price AS plan_price,
                sp.billing_cycle_days AS plan_billing_cycle_days,
                sp.features AS plan_features
           FROM payment_transaction pt
           JOIN subscription_plan sp ON sp.id = pt.plan_id
          WHERE (pt.payment_data->>'payosOrderCode') = $1
          LIMIT 1
          FOR UPDATE OF pt`,
        [String(payosOrderCode)],
      );
      return rows[0] ?? null;
    }
  }

  /**
   * Tìm các gói trả phí đang hiệu lực sắp hết hạn trong cửa sổ nhắc nhở (mặc định 3 ngày) và chưa gửi nhắc cho chu kỳ `expires_at` này.
   */
  async findActivePaidSubscriptionsExpiringWithinWindow(
    manager: EntityManager,
    params: {
      now: Date;
      windowEnd: Date;
      userId?: number | null;
      subscriptionId?: number | null;
      limit: number;
    },
  ): Promise<UserSubscriptionJoinedRow[]> {
    const allSubs =
      await this.findAllUserSubscriptionsForReconciliation(manager);
    const filtered = allSubs.filter((row) => {
      const status = String(row.status ?? '')
        .trim()
        .toUpperCase();
      if (status !== 'ACTIVE' && status !== 'PAID_PENDING_SYNC') {
        return false;
      }
      const planCode = String(row.plan_code ?? '')
        .trim()
        .toUpperCase();
      if (planCode === 'FREE') {
        return false;
      }
      if (params.userId && Number(row.user_id) !== params.userId) {
        return false;
      }
      if (params.subscriptionId && Number(row.id) !== params.subscriptionId) {
        return false;
      }
      if (!row.expires_at) {
        return false;
      }
      const expiresDate =
        row.expires_at instanceof Date
          ? row.expires_at
          : new Date(row.expires_at);
      if (Number.isNaN(expiresDate.getTime())) {
        return false;
      }
      return (
        expiresDate.getTime() > params.now.getTime() &&
        expiresDate.getTime() <= params.windowEnd.getTime()
      );
    });
    return filtered.slice(0, Math.max(1, params.limit));
  }

  /**
   * Ghi nhận đã gửi email nhắc gia hạn cho đúng chu kỳ `expiresAt` (chống gửi email trùng lặp).
   */
  async markSubscriptionRenewalReminderSent(
    manager: EntityManager,
    params: {
      subscriptionId: number;
      expiresAt: Date;
      sentAt: Date;
      renewalMetadata: Record<string, unknown>;
    },
  ): Promise<void> {
    try {
      await manager.query(
        `UPDATE user_subscription
            SET renewal_reminder_sent_at = $2,
                renewal_reminder_for_expires_at = $3,
                renewal_metadata = $4::jsonb,
                updated_at = $2
          WHERE id = $1`,
        [
          params.subscriptionId,
          params.sentAt,
          params.expiresAt,
          JSON.stringify(params.renewalMetadata),
        ],
      );
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      await manager.query(
        `UPDATE user_subscription
            SET renewal_metadata = $3::jsonb,
                updated_at = $2
          WHERE id = $1`,
        [
          params.subscriptionId,
          params.sentAt,
          JSON.stringify(params.renewalMetadata),
        ],
      );
    }
  }

  /**
   * Tìm các gói trả phí đang hiệu lực nhưng đã quá hạn `expires_at <= now` để tự động chuyển về gói FREE.
   */
  async findExpiredActivePaidSubscriptions(
    manager: EntityManager,
    params: {
      now: Date;
      userId?: number | null;
      subscriptionId?: number | null;
      limit: number;
    },
  ): Promise<UserSubscriptionJoinedRow[]> {
    const allSubs =
      await this.findAllUserSubscriptionsForReconciliation(manager);
    const filtered = allSubs.filter((row) => {
      const status = String(row.status ?? '')
        .trim()
        .toUpperCase();
      if (status !== 'ACTIVE' && status !== 'PAID_PENDING_SYNC') {
        return false;
      }
      const planCode = String(row.plan_code ?? '')
        .trim()
        .toUpperCase();
      if (planCode === 'FREE') {
        return false;
      }
      if (params.userId && Number(row.user_id) !== params.userId) {
        return false;
      }
      if (params.subscriptionId && Number(row.id) !== params.subscriptionId) {
        return false;
      }
      if (!row.expires_at) {
        return false;
      }
      const expiresDate =
        row.expires_at instanceof Date
          ? row.expires_at
          : new Date(row.expires_at);
      if (Number.isNaN(expiresDate.getTime())) {
        return false;
      }
      return expiresDate.getTime() <= params.now.getTime();
    });
    return filtered.slice(0, Math.max(1, params.limit));
  }

  /**
   * Đánh dấu gói đã hết hạn (`EXPIRED`), tắt mọi trường gia hạn tự động và lưu dấu vết hạ về FREE.
   */
  async markSubscriptionExpiredAndDowngraded(
    manager: EntityManager,
    params: {
      subscriptionId: number;
      now: Date;
      renewalMetadata: Record<string, unknown>;
    },
  ): Promise<boolean> {
    const rawResult: unknown = await manager.query(
      `UPDATE user_subscription
          SET status = 'EXPIRED',
              auto_renew = false,
              next_billing_at = NULL,
              renewal_metadata = $3::jsonb,
              updated_at = $2
        WHERE id = $1
          AND status IN ('ACTIVE', 'PAID_PENDING_SYNC')
          AND expires_at IS NOT NULL
          AND expires_at <= $2
       RETURNING id`,
      [
        params.subscriptionId,
        params.now,
        JSON.stringify(params.renewalMetadata),
      ],
    );
    const rows = unwrapReturningRows<{ id: number | string }>(rawResult);
    return rows.length > 0;
  }
}
