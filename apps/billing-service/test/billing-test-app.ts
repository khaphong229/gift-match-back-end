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
import { BillingConfig } from '../src/config/billing-config.type';
import { buildAppConfig } from '../src/config/app.config';
import { buildDatabaseConfig } from '../src/config/database.config';
import { buildSecurityConfig } from '../src/config/security.config';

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
  });
}

interface SimWalletRow {
  user_id: number;
  coin_balance: number;
  current_streak: number;
  last_checkin_date: string | null;
}

interface SimLedgerRow {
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

interface SimCheckinRow {
  id: number;
  user_id: number;
  checkin_date: string;
  streak_day: number;
  coins_earned: number;
}

interface SimState {
  wallets: Map<number, SimWalletRow>;
  ledgers: SimLedgerRow[];
  checkins: SimCheckinRow[];
  nextLedgerId: number;
  nextCheckinId: number;
}

function cloneState(state: SimState): SimState {
  return {
    wallets: new Map(
      Array.from(state.wallets.entries()).map(([k, v]) => [k, { ...v }]),
    ),
    ledgers: state.ledgers.map((l) => ({ ...l })),
    checkins: state.checkins.map((c) => ({ ...c })),
    nextLedgerId: state.nextLedgerId,
    nextCheckinId: state.nextCheckinId,
  };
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
      current_streak: 2,
      last_checkin_date: null,
    },
    {
      user_id: 2,
      coin_balance: 300,
      current_streak: 0,
      last_checkin_date: null,
    },
  ],
): DataSource {
  let committed: SimState = {
    wallets: new Map(initialWallets.map((w) => [w.user_id, { ...w }])),
    ledgers: [],
    checkins: [],
    nextLedgerId: 1,
    nextCheckinId: 1,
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
            current_streak: 0,
            last_checkin_date: null,
          });
        }
        return Promise.resolve([]);
      }

      if (
        normalized.startsWith('SELECT user_id, coin_balance, current_streak') &&
        normalized.includes('FROM user_wallet')
      ) {
        const userId = Number(params[0]);
        const row = state.wallets.get(userId);
        return Promise.resolve(row ? [{ ...row }] : []);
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
          .sort((a, b) => Number(b.id) - Number(a.id))
          .slice(0, limit)
          .sort((a, b) => Number(a.id) - Number(b.id));
        return Promise.resolve(rows);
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
}

/**
 * Dựng app Nest giống bootstrap thật (prefix `api`, URI versioning, ValidationPipe)
 * nhưng KHÔNG cần DB: chỉ nạp các feature module/controller được chỉ định.
 */
export async function createBillingTestApp(options: {
  imports?: Array<Type<unknown> | DynamicModule>;
  controllers?: Type<unknown>[];
  env?: Record<string, string>;
}): Promise<BillingTestApp> {
  const fakeDataSource = createInMemoryWalletDataSource();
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
  return { app, http: app.get(ResilientHttpService) };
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
