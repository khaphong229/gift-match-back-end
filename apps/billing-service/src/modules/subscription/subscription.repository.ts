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
  bankCode?: string | null;
  accountNumber?: string | null;
  accountHolder?: string | null;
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
   * Cập nhật trạng thái kết thúc không thành công (`FAILED` / `EXPIRED`) khi đối soát với provider.
   */
  async updatePaymentTerminalStatus(
    manager: EntityManager,
    paymentId: string,
    status: 'FAILED' | 'EXPIRED',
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
}
