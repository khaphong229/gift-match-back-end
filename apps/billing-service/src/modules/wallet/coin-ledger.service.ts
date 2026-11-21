import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { EntityManager, QueryFailedError } from 'typeorm';
import type { DbNumericValue } from '../../common/utils/numeric.transformer';
import { normalizeDbNumeric } from '../../common/utils/numeric.transformer';

/** reason_code VARCHAR(40): chữ hoa, số, gạch dưới. */
export const COIN_REASON_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,39}$/;
export const REASON_WELCOME_FREE_BONUS = 'WELCOME_FREE_BONUS';
export const REASON_SUBSCRIPTION_BONUS = 'SUBSCRIPTION_BONUS';
/** Giới hạn một lần thay đổi (an toàn với INT4 và chống nhập sai). */
export const MAX_COIN_CHANGE = 1_000_000_000;
/** coin_balance INT4. */
export const MAX_COIN_BALANCE = 2_147_483_647;

export interface CoinChangeCommand {
  userId: number;
  /** Số nguyên khác 0: dương = cộng, âm = trừ. */
  amount: number;
  reasonCode: string;
  refType?: string | null;
  refId?: string | null;
  idempotencyKey: string;
  description?: string | null;
}

export interface CoinChangeResult {
  /** BIGSERIAL: number nếu an toàn, string nếu vượt 2^53-1 (không làm tròn). */
  ledgerId: DbNumericValue;
  userId: number;
  amount: number;
  balanceAfter: number;
  reasonCode: string;
  refType: string | null;
  refId: string | null;
  idempotencyKey: string;
  description: string | null;
  createdAt: Date;
  /** true = trả lại kết quả của request trước (cùng key, cùng payload), không ghi gì mới. */
  replayed: boolean;
}

export interface LockedWallet {
  userId: number;
  coinBalance: number;
  currentStreak: number;
  lastCheckinDate: string | null;
}

interface LedgerRow {
  id: string | number;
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

interface WalletRow {
  user_id: number;
  coin_balance: number;
  current_streak: number;
  last_checkin_date: string | null;
}

const LEDGER_COLUMNS =
  'id, user_id, amount, balance_after, reason_code, ref_type, ref_id, idempotency_key, description, created_at';

export function pgErrorCode(error: unknown): string | undefined {
  if (error instanceof QueryFailedError) {
    const driverError: unknown = error.driverError;
    if (
      typeof driverError === 'object' &&
      driverError !== null &&
      'code' in driverError
    ) {
      return String((driverError as { code: unknown }).code);
    }
  }
  return undefined;
}

function invalid(errorCode: string, message: string): BadRequestException {
  return new BadRequestException({ errorCode, message });
}

/** Chuẩn hoá + kiểm tra lệnh thay đổi Coin (ném 400 nếu sai). */
export function validateCoinChange(
  command: CoinChangeCommand,
): Required<CoinChangeCommand> {
  const { userId, amount, reasonCode, idempotencyKey } = command;
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw invalid('INVALID_COIN_CHANGE', 'userId phải là số nguyên dương.');
  }
  if (!Number.isSafeInteger(amount) || amount === 0) {
    throw invalid(
      'INVALID_COIN_AMOUNT',
      'Số Coin thay đổi phải là số nguyên khác 0.',
    );
  }
  if (Math.abs(amount) > MAX_COIN_CHANGE) {
    throw invalid(
      'INVALID_COIN_AMOUNT',
      `Số Coin thay đổi vượt giới hạn ${MAX_COIN_CHANGE}.`,
    );
  }
  if (
    typeof reasonCode !== 'string' ||
    !COIN_REASON_CODE_PATTERN.test(reasonCode)
  ) {
    throw invalid(
      'INVALID_COIN_CHANGE',
      'reasonCode không hợp lệ (A-Z, 0-9, _; tối đa 40 ký tự).',
    );
  }
  const key = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
  if (key.length === 0 || key.length > 128) {
    throw invalid(
      'INVALID_IDEMPOTENCY_KEY',
      'idempotencyKey bắt buộc, tối đa 128 ký tự.',
    );
  }
  const refType = command.refType ?? null;
  const refId = command.refId ?? null;
  const description = command.description ?? null;
  if (refType !== null && (refType.length === 0 || refType.length > 40)) {
    throw invalid('INVALID_COIN_CHANGE', 'refType tối đa 40 ký tự.');
  }
  if (refId !== null && refId.length > 64) {
    throw invalid('INVALID_COIN_CHANGE', 'refId tối đa 64 ký tự.');
  }
  if (description !== null && description.length > 255) {
    throw invalid('INVALID_COIN_CHANGE', 'description tối đa 255 ký tự.');
  }
  return {
    userId,
    amount,
    reasonCode,
    refType,
    refId,
    idempotencyKey: key,
    description,
  };
}

/** Cùng idempotency key chỉ được coi là "cùng request" khi các trường nghiệp vụ trùng khớp. */
export function isSameCoinChange(
  row: Pick<
    LedgerRow,
    'user_id' | 'amount' | 'reason_code' | 'ref_type' | 'ref_id'
  >,
  command: Required<CoinChangeCommand>,
): boolean {
  return (
    row.user_id === command.userId &&
    row.amount === command.amount &&
    row.reason_code === command.reasonCode &&
    (row.ref_type ?? null) === command.refType &&
    (row.ref_id ?? null) === command.refId
  );
}

function toResult(row: LedgerRow, replayed: boolean): CoinChangeResult {
  return {
    ledgerId: normalizeDbNumeric(row.id),
    userId: row.user_id,
    amount: row.amount,
    balanceAfter: row.balance_after,
    reasonCode: row.reason_code,
    refType: row.ref_type,
    refId: row.ref_id,
    idempotencyKey: row.idempotency_key,
    description: row.description,
    createdAt: row.created_at,
    replayed,
  };
}

/**
 * Sổ cái Coin — ĐIỂM DUY NHẤT được phép thay đổi `user_wallet.coin_balance`.
 *
 * Bất biến:
 * - Mọi thay đổi chạy trong transaction của caller: khoá ví (FOR UPDATE) -> INSERT ledger -> UPDATE ví.
 * - Ví chưa có được tạo 0 Coin (`ON CONFLICT DO NOTHING`), đúng DDL.
 * - Không có ledger amount = 0; số dư không âm; cùng key + cùng payload => replay; khác payload => 409.
 * - Không chạm `locked_coin`/reservation (thuộc module rút tiền). Nếu migration M002 đã chạy, CHECK
 *   `locked_coin <= coin_balance` của DB sẽ chặn tiêu vào phần Coin đang khoá (=> 400 INSUFFICIENT_AVAILABLE_COIN).
 * - Chưa phân loại nguồn Coin / khả năng rút tiền: chính sách chưa chốt, KHÔNG coi mọi Coin là rút được.
 */
@Injectable()
export class CoinLedgerService {
  private assertTransaction(manager: EntityManager): void {
    if (!manager.queryRunner?.isTransactionActive) {
      throw new InternalServerErrorException({
        errorCode: 'COIN_CHANGE_REQUIRES_TRANSACTION',
        message: 'Thay đổi Coin bắt buộc chạy trong transaction.',
      });
    }
  }

  /**
   * Tạo ví nếu chưa có rồi khoá dòng ví cho tới hết transaction.
   * Nếu đây là lần đầu tiên tài khoản khởi tạo ví và gói `FREE` đang cấu hình `bonusCoins > 0`,
   * tự động tặng 1 lần duy nhất (`WELCOME_FREE_BONUS`) ngay trong cùng transaction.
   */
  async lockWallet(
    manager: EntityManager,
    userId: number,
    options?: { skipWelcomeFreeBonus?: boolean },
  ): Promise<LockedWallet> {
    this.assertTransaction(manager);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      throw invalid('INVALID_COIN_CHANGE', 'userId phải là số nguyên dương.');
    }
    const insertedWallet: Array<{ user_id: number }> = await manager.query(
      'INSERT INTO user_wallet (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING RETURNING user_id',
      [userId],
    );
    const wasNewlyCreated = insertedWallet.length > 0;
    const rows: WalletRow[] = await manager.query(
      `SELECT user_id, coin_balance, current_streak,
              to_char(last_checkin_date, 'YYYY-MM-DD') AS last_checkin_date
         FROM user_wallet WHERE user_id = $1 FOR UPDATE`,
      [userId],
    );
    if (rows.length !== 1) {
      throw new InternalServerErrorException({
        errorCode: 'WALLET_LOCK_FAILED',
        message: 'Không khoá được ví.',
      });
    }

    let currentBalance = rows[0].coin_balance;
    if (wasNewlyCreated && !options?.skipWelcomeFreeBonus) {
      const freeBonusCoins = await this.readFreePlanWelcomeBonusCoins(manager);
      if (
        freeBonusCoins > 0 &&
        currentBalance + freeBonusCoins <= MAX_COIN_BALANCE
      ) {
        const welcomeKey = `welcome-free-bonus:${userId}`;
        const nextBalance = currentBalance + freeBonusCoins;
        const bonusInserted: LedgerRow[] = await manager.query(
          `INSERT INTO coin_ledger
             (user_id, amount, balance_after, reason_code, ref_type, ref_id, idempotency_key, description)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (idempotency_key) DO NOTHING
           RETURNING ${LEDGER_COLUMNS}`,
          [
            userId,
            freeBonusCoins,
            nextBalance,
            REASON_WELCOME_FREE_BONUS,
            'SUBSCRIPTION_PLAN',
            'FREE',
            welcomeKey,
            `Thưởng ${freeBonusCoins} Coin chào mừng gói Miễn Phí (FREE)`,
          ],
        );
        if (bonusInserted.length > 0) {
          await manager.query(
            'UPDATE user_wallet SET coin_balance = $2, updated_at = now() WHERE user_id = $1',
            [userId, nextBalance],
          );
          currentBalance = nextBalance;
        }
      }
    }

    return {
      userId: rows[0].user_id,
      coinBalance: currentBalance,
      currentStreak: rows[0].current_streak,
      lastCheckinDate: rows[0].last_checkin_date,
    };
  }

  private async readFreePlanWelcomeBonusCoins(
    manager: EntityManager,
  ): Promise<number> {
    const planRows: Array<{ features?: unknown }> = await manager.query(
      `SELECT id, code, name, description, price, billing_cycle_days, features, is_active
         FROM subscription_plan
        WHERE code = $1`,
      ['FREE'],
    );
    const rawFeatures = planRows[0]?.features;
    let parsed: Record<string, unknown> | null = null;
    if (typeof rawFeatures === 'string') {
      try {
        const decoded: unknown = JSON.parse(rawFeatures);
        if (typeof decoded === 'object' && decoded !== null) {
          parsed = decoded as Record<string, unknown>;
        }
      } catch {
        parsed = null;
      }
    } else if (typeof rawFeatures === 'object' && rawFeatures !== null) {
      parsed = rawFeatures as Record<string, unknown>;
    }
    const rawBonus = parsed?.bonus_coins ?? parsed?.bonusCoins ?? 0;
    const bonus = Number(rawBonus);
    return Number.isSafeInteger(bonus) && bonus > 0 && bonus <= MAX_COIN_CHANGE
      ? bonus
      : 0;
  }

  /**
   * Tra cứu bút toán sổ cái theo `idempotency_key` để trả kết quả Replay mà không phụ thuộc
   * cấu hình mức thưởng lũy tiến đã thay đổi ở các lượt tiếp theo.
   */
  async findByIdempotencyKey(
    manager: EntityManager,
    idempotencyKey: string,
  ): Promise<CoinChangeResult | null> {
    const trimmed = idempotencyKey.trim();
    if (!trimmed) {
      return null;
    }
    const rows: LedgerRow[] = await manager.query(
      `SELECT ${LEDGER_COLUMNS} FROM coin_ledger WHERE idempotency_key = $1`,
      [trimmed],
    );
    if (rows.length === 0) {
      return null;
    }
    return toResult(rows[0], true);
  }

  /**
   * Nếu idempotency key đã tồn tại: trả kết quả replay (cùng payload) hoặc ném 409 (khác payload).
   * Trả null nếu key chưa dùng. Nên gọi SAU lockWallet để tuần tự hoá retry đồng thời.
   */
  async findReplay(
    manager: EntityManager,
    command: CoinChangeCommand,
  ): Promise<CoinChangeResult | null> {
    const normalized = validateCoinChange(command);
    const rows: LedgerRow[] = await manager.query(
      `SELECT ${LEDGER_COLUMNS} FROM coin_ledger WHERE idempotency_key = $1`,
      [normalized.idempotencyKey],
    );
    if (rows.length === 0) {
      return null;
    }
    return this.replayOrConflict(rows[0], normalized);
  }

  async applyCoinChange(
    manager: EntityManager,
    command: CoinChangeCommand,
  ): Promise<CoinChangeResult> {
    this.assertTransaction(manager);
    const normalized = validateCoinChange(command);
    const wallet = await this.lockWallet(manager, normalized.userId, {
      skipWelcomeFreeBonus: normalized.reasonCode === REASON_SUBSCRIPTION_BONUS,
    });

    const replay = await this.findReplay(manager, normalized);
    if (replay) {
      return replay;
    }

    const balanceAfter = wallet.coinBalance + normalized.amount;
    if (balanceAfter < 0) {
      throw new BadRequestException({
        errorCode: 'INSUFFICIENT_COIN_BALANCE',
        message: `Số dư Gift Coin không đủ (Hiện có: ${wallet.coinBalance}, Cần: ${-normalized.amount}).`,
        coinBalance: wallet.coinBalance,
        requiredAmount: -normalized.amount,
      });
    }
    if (balanceAfter > MAX_COIN_BALANCE) {
      throw invalid(
        'COIN_BALANCE_LIMIT_EXCEEDED',
        'Số dư Coin vượt giới hạn cho phép.',
      );
    }

    const inserted: LedgerRow[] = await manager.query(
      `INSERT INTO coin_ledger
         (user_id, amount, balance_after, reason_code, ref_type, ref_id, idempotency_key, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING ${LEDGER_COLUMNS}`,
      [
        normalized.userId,
        normalized.amount,
        balanceAfter,
        normalized.reasonCode,
        normalized.refType,
        normalized.refId,
        normalized.idempotencyKey,
        normalized.description,
      ],
    );
    if (inserted.length === 0) {
      // Một transaction khác (khoá ví khác) vừa ghi cùng key: xử lý như replay/conflict, không ghi đè.
      const raced = await this.findReplay(manager, normalized);
      if (!raced) {
        throw new InternalServerErrorException({
          errorCode: 'COIN_LEDGER_CONFLICT_UNRESOLVED',
          message: 'Không xác định được kết quả ghi sổ cái.',
        });
      }
      return raced;
    }

    try {
      await manager.query(
        'UPDATE user_wallet SET coin_balance = $2, updated_at = now() WHERE user_id = $1',
        [normalized.userId, balanceAfter],
      );
    } catch (error: unknown) {
      if (pgErrorCode(error) === '23514') {
        throw new BadRequestException({
          errorCode: 'INSUFFICIENT_AVAILABLE_COIN',
          message: 'Số Coin khả dụng không đủ (một phần Coin đang bị khoá).',
        });
      }
      throw error;
    }

    return toResult(inserted[0], false);
  }

  private replayOrConflict(
    row: LedgerRow,
    command: Required<CoinChangeCommand>,
  ): CoinChangeResult {
    if (!isSameCoinChange(row, command)) {
      throw new ConflictException({
        errorCode: 'IDEMPOTENCY_KEY_REUSED',
        message: 'idempotencyKey đã được dùng cho một thay đổi Coin khác.',
      });
    }
    return toResult(row, true);
  }
}
