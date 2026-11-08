import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { pgErrorCode } from '../wallet/coin-ledger.service';
import {
  buildPlanEntitlementSnapshot,
  DEFAULT_FREE_PLAN_CATALOG_ITEM,
  mapPlanCodeToTier,
  mapPlanFeaturesToCamelCase,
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

@Injectable()
export class SubscriptionRepository {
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
   * Tìm gói dịch vụ đang active theo mã `code` (ví dụ: `FREE`, `PLUS_MONTHLY`, `PRO_YEARLY`).
   */
  async findActivePlanByCode(
    manager: EntityManager,
    code: string,
  ): Promise<SubscriptionPlanCatalogItem | null> {
    const normalizedCode = code.trim().toUpperCase();
    try {
      const rows: PlanRow[] = await manager.query(
        `SELECT id, code, name, description, price, billing_cycle_days, features, is_active
           FROM subscription_plan
          WHERE code = $1
            AND is_active = true
            AND deleted_at IS NULL
          LIMIT 1`,
        [normalizedCode],
      );
      return rows.length > 0 ? mapPlanRowToCatalogItem(rows[0]) : null;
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
      return rows.length > 0 ? mapPlanRowToCatalogItem(rows[0]) : null;
    }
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
   * Tạo bản ghi `payment_transaction` ở trạng thái `PENDING` kèm `plan_snapshot` (nếu đã chạy M003).
   */
  async createPendingPaymentTransaction(
    manager: EntityManager,
    params: {
      userId: number;
      plan: SubscriptionPlanCatalogItem;
      orderCode: string;
      provider: string;
      qrCodeUrl: string;
      createdAt: Date;
    },
  ): Promise<SubscriptionEntitlementSnapshot> {
    const snapshot = buildPlanEntitlementSnapshot(
      params.plan,
      params.createdAt,
    );
    const paymentData = {
      qrCodeUrl: params.qrCodeUrl,
      planSnapshot: snapshot,
    };

    try {
      await manager.query(
        `INSERT INTO payment_transaction
           (user_id, plan_id, order_code, transaction_type, amount, amount_paid, provider, payment_data, plan_snapshot, status, created_at, updated_at)
         VALUES ($1, $2, $3, 'INITIAL', $4, 0, $5, $6::jsonb, $7::jsonb, 'PENDING', $8, $8)`,
        [
          params.userId,
          params.plan.id,
          params.orderCode,
          params.plan.price,
          params.provider,
          JSON.stringify(paymentData),
          JSON.stringify(snapshot),
          params.createdAt,
        ],
      );
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      await manager.query(
        `INSERT INTO payment_transaction
           (user_id, plan_id, order_code, transaction_type, amount, amount_paid, provider, payment_data, status, created_at, updated_at)
         VALUES ($1, $2, $3, 'INITIAL', $4, 0, $5, $6::jsonb, 'PENDING', $7, $7)`,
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
    }
    return snapshot;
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
      startedAt: Date;
      expiresAt: Date;
      rawWebhookPayload: Record<string, unknown>;
      entitlementSnapshot: SubscriptionEntitlementSnapshot;
    },
  ): Promise<number> {
    const renewalMetadata = {
      syncStatus: params.syncStatus,
      entitlementSnapshot: params.entitlementSnapshot,
      lastPaymentId: params.paymentId,
      lastProviderTxId: params.providerTxId,
    };

    const insertedSubs: Array<{ id: number | string }> = await manager.query(
      `INSERT INTO user_subscription
         (user_id, plan_id, status, started_at, expires_at, auto_renew, next_billing_at, preferred_provider, renewal_metadata, created_at, updated_at)
       VALUES ($1, $2, 'ACTIVE', $3, $4, true, $4, $5, $6::jsonb, $3, $3)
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
