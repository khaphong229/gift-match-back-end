import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { pgErrorCode } from '../wallet/coin-ledger.service';
import {
  CheckoutPaymentLinkDto,
  DirectDebitAttemptDto,
} from './dto/checkout-subscription.dto';
import { CheckoutPaymentMethod } from './payment-provider.adapter';
import {
  buildPlanEntitlementSnapshot,
  DEFAULT_FREE_PLAN_CATALOG_ITEM,
  mapPlanCodeToTier,
  mapPlanFeaturesToCamelCase,
  MaskedMandateView,
  SubscriptionEntitlementSnapshot,
  SubscriptionPlanCatalogItem,
} from './subscription-entitlement.policy';

export interface PlanRow {
  id: number | string;
  code: string;
  name: string;
  description: string | null;
  price: number | string;
  billing_cycle_days: number | string;
  features: Record<string, unknown> | null;
  is_active: boolean;
  version?: number | string;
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
  display_order: number | string;
  version: number | string;
  audit_metadata: Record<string, unknown> | null;
  verified_by: string | null;
  created_by: string | null;
  updated_by: string | null;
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
  const tier = mapPlanCodeToTier(code);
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
    'SEPAY';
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
  private readonly fallbackSupportedBanks = new Map<string, SupportedBankRow>();
  private readonly fallbackInbox = new Map<string, InboxMessageRow>();
  private readonly fallbackOutbox = new Map<string, OutboxEventRow>();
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
   * Truy vấn toàn bộ mandate từ `user_subscription.renewal_metadata` và mandate fixtures.
   */
  async findAllMandates(
    manager: EntityManager,
  ): Promise<DirectDebitMandateRecord[]> {
    const allSubs =
      await this.findAllUserSubscriptionsForReconciliation(manager);
    const byId = new Map<string, DirectDebitMandateRecord>();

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
      orderCode: string;
      provider: string;
      paymentMethod?: CheckoutPaymentMethod;
      qrCodeUrl: string;
      checkoutUrl?: string | null;
      returnUrl?: string | null;
      cancelUrl?: string | null;
      autoRenewConsent?: boolean;
      idempotencyKey?: string | null;
      requestFingerprint?: string | null;
      expiresAt?: Date | null;
      paymentLink?: CheckoutPaymentLinkDto | null;
      directDebitAttempt?: DirectDebitAttemptDto | null;
      mandate?: MaskedMandateView | null;
      createdAt: Date;
    },
  ): Promise<{ id: string; snapshot: SubscriptionEntitlementSnapshot }> {
    const version = Math.max(
      1,
      Math.trunc(params.planVersion ?? params.plan.version ?? 1),
    );
    const snapshot = buildPlanEntitlementSnapshot(
      params.plan,
      params.createdAt,
      version,
    );
    const paymentMethod: CheckoutPaymentMethod =
      params.paymentMethod ?? 'BANK_TRANSFER';
    const autoRenewConsent = Boolean(params.autoRenewConsent);
    const paymentData: Record<string, unknown> = {
      qrCodeUrl: params.qrCodeUrl,
      checkoutUrl: params.checkoutUrl ?? params.qrCodeUrl,
      paymentMethod,
      autoRenewConsent,
      returnUrl: params.returnUrl ?? null,
      cancelUrl: params.cancelUrl ?? null,
      idempotencyKey: params.idempotencyKey ?? null,
      requestFingerprint: params.requestFingerprint ?? null,
      expiresAt: params.expiresAt ? params.expiresAt.toISOString() : null,
      paymentLink: params.paymentLink ?? null,
      directDebitAttempt: params.directDebitAttempt ?? null,
      mandate: params.mandate ?? null,
      planSnapshot: snapshot,
    };

    try {
      const inserted: Array<{ id: string }> = await manager.query(
        `INSERT INTO payment_transaction
           (user_id, plan_id, order_code, transaction_type, amount, amount_paid, provider, payment_data, plan_snapshot, idempotency_key, request_fingerprint, expires_at, version, status, created_at, updated_at)
         VALUES ($1, $2, $3, 'INITIAL', $4, 0, $5, $6::jsonb, $7::jsonb, $8, $9, $10, $11, 'PENDING', $12, $12)
         RETURNING id`,
        [
          params.userId,
          params.plan.id,
          params.orderCode,
          params.plan.price,
          params.provider,
          JSON.stringify(paymentData),
          JSON.stringify(snapshot),
          params.idempotencyKey ?? null,
          params.requestFingerprint ?? null,
          params.expiresAt ?? null,
          version,
          params.createdAt,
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
      const inserted: Array<{ id: string }> = await manager.query(
        `INSERT INTO payment_transaction
           (user_id, plan_id, order_code, transaction_type, amount, amount_paid, provider, payment_data, status, created_at, updated_at)
         VALUES ($1, $2, $3, 'INITIAL', $4, 0, $5, $6::jsonb, 'PENDING', $7, $7)
         RETURNING id`,
        [
          params.userId,
          params.plan.id,
          params.orderCode,
          params.plan.price,
          params.provider,
          JSON.stringify(paymentData),
          params.createdAt,
        ],
      );
      return {
        id: inserted[0]?.id ?? params.orderCode,
        snapshot,
      };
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
      provider: string;
      providerTxId: string | null;
      amountPaid: number;
      paymentStatus: 'PAID' | 'PAID_PENDING_SYNC';
      syncStatus: 'SYNCED' | 'PENDING_SYNC';
      autoRenew?: boolean;
      startedAt: Date;
      expiresAt: Date;
      rawWebhookPayload: Record<string, unknown>;
      entitlementSnapshot: SubscriptionEntitlementSnapshot;
    },
  ): Promise<number> {
    const autoRenew = params.autoRenew ?? true;
    const nextBillingAt = autoRenew ? params.expiresAt : null;
    const renewalMetadata = {
      syncStatus: params.syncStatus,
      entitlementSnapshot: params.entitlementSnapshot,
      lastPaymentId: params.paymentId,
      lastProviderTxId: params.providerTxId,
    };

    const insertedSubs: Array<{ id: number | string }> = await manager.query(
      `INSERT INTO user_subscription
         (user_id, plan_id, status, started_at, expires_at, auto_renew, next_billing_at, preferred_provider, renewal_metadata, created_at, updated_at)
       VALUES ($1, $2, 'ACTIVE', $3, $4, $7, $8, $5, $6::jsonb, $3, $3)
       RETURNING id`,
      [
        params.userId,
        params.planId,
        params.startedAt,
        params.expiresAt,
        params.provider,
        JSON.stringify(renewalMetadata),
        autoRenew,
        nextBillingAt,
      ],
    );
    const subscriptionId = Number(insertedSubs[0]?.id ?? 0);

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
  ): Promise<SupportedBankRow[]> {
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
      return rows.map((r) => ({
        ...r,
        bank_bin: String(r.bank_bin),
      }));
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      return [...this.fallbackSupportedBanks.values()].sort(
        (a, b) =>
          Number(a.display_order) - Number(b.display_order) ||
          a.bank_bin.localeCompare(b.bank_bin),
      );
    }
  }

  /**
   * Tìm bản ghi `supported_bank` theo `bank_bin` (so sánh chính xác chuỗi giữ số 0 đầu).
   */
  async findSupportedBankByBin(
    manager: EntityManager,
    bankBin: string,
  ): Promise<SupportedBankRow | null> {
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
      const found = rows[0];
      return found ? { ...found, bank_bin: String(found.bank_bin) } : null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
      return this.fallbackSupportedBanks.get(bankBin) ?? null;
    }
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
}
