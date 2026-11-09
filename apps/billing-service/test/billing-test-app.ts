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
  name: string;
  description: string | null;
  price: number;
  billing_cycle_days: number;
  features: Record<string, unknown>;
  is_active: boolean;
  version?: number;
  deleted_at?: Date | null;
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
  nextLedgerId: number;
  nextCheckinId: number;
  nextSubscriptionId: number;
  nextPaymentSeq: number;
  nextInboxId: number;
  nextOutboxSeq: number;
  nextSupportedBankId: number;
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
    nextLedgerId: state.nextLedgerId,
    nextCheckinId: state.nextCheckinId,
    nextSubscriptionId: state.nextSubscriptionId,
    nextPaymentSeq: state.nextPaymentSeq,
    nextInboxId: state.nextInboxId,
    nextOutboxSeq: state.nextOutboxSeq,
    nextSupportedBankId: state.nextSupportedBankId,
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
    nextLedgerId: initialLedgers.length + 1,
    nextCheckinId: initialCheckins.length + 1,
    nextSubscriptionId: initialSubscriptions.length + 1,
    nextPaymentSeq: initialPayments.length + 1,
    nextInboxId: 1,
    nextOutboxSeq: 1,
    nextSupportedBankId: initialSupportedBanks.length + 1,
  };

  let txLock: Promise<void> = Promise.resolve();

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
        return Promise.resolve([{ daily_free_spins: 1, used_spins: 0 }]);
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

      // --- user_subscription JOIN subscription_plan ---
      if (
        normalized.includes('FROM user_subscription us') &&
        normalized.includes('JOIN subscription_plan sp ON sp.id = us.plan_id')
      ) {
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
          status: 'ACTIVE',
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
        const hasExtendedCols = normalized.includes('idempotency_key');
        const hasPlanSnapshot = normalized.includes('plan_snapshot');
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
