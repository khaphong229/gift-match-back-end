import { BadRequestException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import type { DbNumericValue } from '../../common/utils/numeric.transformer';
import { normalizeDbNumeric } from '../../common/utils/numeric.transformer';
import { COIN_REASON_CODE_PATTERN, pgErrorCode } from './coin-ledger.service';
import {
  LEDGER_MONTH_PATTERN,
  LEDGER_SORT_MAP,
  LedgerSortOption,
  LedgerTypeFilter,
  WALLET_LEDGER_DEFAULT_PAGE,
  WALLET_LEDGER_DEFAULT_PAGE_SIZE,
  WALLET_LEDGER_MAX_PAGE_SIZE,
  WalletLedgerItemDto,
  WalletLedgerQueryDto,
} from './dto/wallet.dto';
import { toLedgerIdContract } from './entities/coin-ledger.entity';

export interface WalletReadModel {
  userId: number;
  coinBalance: number;
  availableCoin: number;
  lockedCoin: number;
  totalCoin: number;
  currentStreak: number;
  lastCheckinDate: string | null;
}

export interface CheckinMonthEntry {
  checkinDate: string;
  streakDay: number;
  coinsEarned: number;
}

/** Bản ghi ledger theo định dạng hợp đồng cũ (`id` number nếu <= 2^53-1, string nếu vượt ngưỡng; `createdAt` ISO UTC). */
export interface LegacyLedgerView {
  id: DbNumericValue;
  userId: number;
  amount: number;
  balanceAfter: number;
  reasonCode: string;
  refId: string | null;
  idempotencyKey: string;
  createdAt: string;
}

interface WalletRow {
  user_id: number;
  coin_balance: number;
  locked_coin?: number;
  available_coin?: number;
  current_streak: number;
  last_checkin_date: string | null;
}

interface LedgerRow {
  id: string | number;
  user_id: number;
  amount: number;
  balance_after: number;
  reason_code: string;
  ref_type?: string | null;
  ref_id: string | null;
  idempotency_key?: string;
  description?: string | null;
  created_at: Date;
}

/** Số ledger gần nhất trả về trong GET /wallet (tránh trả toàn bộ lịch sử). */
export const WALLET_LEDGER_PAGE_SIZE = 100;

/**
 * Chuyển chuỗi tháng `YYYY-MM` (theo múi giờ nghiệp vụ Asia/Ho_Chi_Minh +07:00)
 * sang khoảng nửa mở `[startUtc, endUtc)` để truy vấn index `created_at`.
 */
export function getMonthUtcRange(month: string): {
  startUtc: Date;
  endUtc: Date;
} {
  const match = LEDGER_MONTH_PATTERN.exec(month.trim());
  if (!match) {
    throw new BadRequestException({
      errorCode: 'INVALID_LEDGER_MONTH',
      message: 'month phải theo định dạng YYYY-MM hợp lệ (ví dụ: 2026-11).',
    });
  }
  const year = Number(match[1]);
  const monthNum = Number(match[2]);
  const nextYear = monthNum === 12 ? year + 1 : year;
  const nextMonth = monthNum === 12 ? 1 : monthNum + 1;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return {
    startUtc: new Date(`${year}-${pad(monthNum)}-01T00:00:00.000+07:00`),
    endUtc: new Date(`${nextYear}-${pad(nextMonth)}-01T00:00:00.000+07:00`),
  };
}

/**
 * Ẩn thông tin nội bộ (tên service SVC-x, cụm từ nội bộ, token, chuỗi số tài khoản ngân hàng)
 * trước khi trả `description` của bản ghi ledger ra ngoài cho client.
 */
export function sanitizeLedgerDescription(
  description: string | null | undefined,
): string | null {
  if (description === null || description === undefined) {
    return null;
  }
  const cleaned = description
    .replace(/\s*\(SVC-\d+\)/gi, '')
    .replace(
      /theo yêu cầu service nội bộ/gi,
      'sử dụng tính năng gợi ý quà tặng',
    )
    .replace(/service nội bộ/gi, '')
    .replace(/\b(?:Bearer|Apikey)\s+[A-Za-z0-9._~+/-]+=*/gi, '[REDACTED]')
    .replace(
      /(?:stk|số tài khoản|account|acc|bin)[:\s#-]*\d{6,19}/gi,
      '[REDACTED]',
    )
    .replace(/\b\d{9,19}\b/g, '[REDACTED]')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

const PUBLIC_REF_TYPES = new Set([
  'DAILY_CHECKIN',
  'RECIPIENT',
  'MATCHING',
  'LUCKY_SPIN',
  'PRODUCT_VIEW',
  'SUBSCRIPTION',
  'WITHDRAWAL',
]);

export function sanitizeRefType(
  refType: string | null | undefined,
): string | null {
  if (!refType) {
    return null;
  }
  const normalized = refType.trim().toUpperCase();
  return PUBLIC_REF_TYPES.has(normalized) ? normalized : null;
}

function toWalletReadModel(row: WalletRow): WalletReadModel {
  const totalCoin = Number(row.coin_balance);
  const lockedCoin = Number(row.locked_coin ?? 0);
  const availableCoin =
    row.available_coin !== undefined && row.available_coin !== null
      ? Number(row.available_coin)
      : Math.max(0, totalCoin - lockedCoin);
  return {
    userId: Number(row.user_id),
    coinBalance: totalCoin,
    availableCoin,
    lockedCoin,
    totalCoin,
    currentStreak: Number(row.current_streak),
    lastCheckinDate: row.last_checkin_date,
  };
}

/**
 * Truy vấn ĐỌC cho ví/sổ cái. Không có phương thức nào ghi coin_balance
 * (mọi thay đổi số dư đi qua CoinLedgerService.applyCoinChange).
 */
@Injectable()
export class WalletRepository {
  async findWallet(
    manager: EntityManager,
    userId: number,
  ): Promise<WalletReadModel | null> {
    try {
      const rows: WalletRow[] = await manager.query(
        `SELECT user_id, coin_balance, locked_coin, available_coin, current_streak,
                to_char(last_checkin_date, 'YYYY-MM-DD') AS last_checkin_date
           FROM user_wallet WHERE user_id = $1`,
        [userId],
      );
      if (rows.length === 0) {
        return null;
      }
      return toWalletReadModel(rows[0]);
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      // Chưa chạy migration M002 (chưa có cột locked_coin / available_coin): fallback đọc schema gốc
      const rows: WalletRow[] = await manager.query(
        `SELECT user_id, coin_balance, current_streak,
                to_char(last_checkin_date, 'YYYY-MM-DD') AS last_checkin_date
           FROM user_wallet WHERE user_id = $1`,
        [userId],
      );
      if (rows.length === 0) {
        return null;
      }
      return toWalletReadModel(rows[0]);
    }
  }

  /**
   * Tính số lượt quay Vòng quay may mắn miễn phí còn lại trong ngày (`calendarDate` YYYY-MM-DD)
   * từ gói subscription đang ACTIVE (fallback gói FREE = 1 lượt/ngày) trừ đi số lượt đã quay hôm nay.
   * Thuần đọc (SELECT), không ghi DB.
   */
  async getTodaySpinsLeft(
    manager: EntityManager,
    userId: number,
    calendarDate: string,
  ): Promise<number> {
    const rows: Array<{
      daily_free_spins: number | string | null;
      used_spins: number | string | null;
    }> = await manager.query(
      `SELECT
         COALESCE(
           (
             SELECT (sp.features->>'daily_free_spins')::int
               FROM user_subscription us
               JOIN subscription_plan sp ON sp.id = us.plan_id
              WHERE us.user_id = $1
                AND us.status = 'ACTIVE'
                AND (us.expires_at IS NULL OR us.expires_at > now())
              ORDER BY sp.price DESC, us.id DESC
              LIMIT 1
           ),
           (
             SELECT (sp.features->>'daily_free_spins')::int
               FROM subscription_plan sp
              WHERE sp.code = 'FREE'
              LIMIT 1
           ),
           1
         ) AS daily_free_spins,
         (
           SELECT COUNT(*)::int
             FROM lucky_spin_log lsl
            WHERE lsl.user_id = $1
              AND lsl.spin_date = $2
         ) AS used_spins`,
      [userId, calendarDate],
    );
    const dailyQuota = Number(rows[0]?.daily_free_spins ?? 1);
    const usedToday = Number(rows[0]?.used_spins ?? 0);
    return Math.max(0, dailyQuota - usedToday);
  }

  /** Ledger gần nhất, sắp theo thứ tự ghi (id tăng dần) như hợp đồng cũ. */
  async recentLedgers(
    manager: EntityManager,
    userId: number,
  ): Promise<LegacyLedgerView[]> {
    const rows: LedgerRow[] = await manager.query(
      `SELECT * FROM (
         SELECT id, user_id, amount, balance_after, reason_code, ref_id, idempotency_key, created_at
           FROM coin_ledger WHERE user_id = $1 ORDER BY id DESC LIMIT $2
       ) recent ORDER BY id ASC`,
      [userId, WALLET_LEDGER_PAGE_SIZE],
    );
    return rows.map((row) => ({
      id: normalizeDbNumeric(row.id),
      userId: row.user_id,
      amount: row.amount,
      balanceAfter: row.balance_after,
      reasonCode: row.reason_code,
      refId: row.ref_id,
      idempotencyKey: row.idempotency_key ?? '',
      createdAt: row.created_at.toISOString(),
    }));
  }

  /**
   * Phân trang lịch sử sổ cái cho đúng chủ ví (`userId` đã xác thực từ JWT).
   * Bất biến: chỉ SELECT, tham số hoá 100%, `sort` tra từ whitelist cố định `LEDGER_SORT_MAP`.
   */
  async findOwnerLedgerPage(
    manager: EntityManager,
    userId: number,
    query: WalletLedgerQueryDto,
  ): Promise<{
    items: WalletLedgerItemDto[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    const page = query.page ?? WALLET_LEDGER_DEFAULT_PAGE;
    const pageSize = query.pageSize ?? WALLET_LEDGER_DEFAULT_PAGE_SIZE;
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > WALLET_LEDGER_MAX_PAGE_SIZE
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_LEDGER_PAGINATION',
        message: `page >= 1 và 1 <= pageSize <= ${WALLET_LEDGER_MAX_PAGE_SIZE}.`,
      });
    }

    const sortKey: LedgerSortOption = query.sort ?? 'createdAt:desc';
    if (!Object.prototype.hasOwnProperty.call(LEDGER_SORT_MAP, sortKey)) {
      throw new BadRequestException({
        errorCode: 'INVALID_LEDGER_SORT',
        message: 'Tham số sort không thuộc danh sách cho phép.',
      });
    }
    const orderBySql = LEDGER_SORT_MAP[sortKey];

    const conditions: string[] = ['user_id = $1'];
    const params: unknown[] = [userId];

    const typeFilter: LedgerTypeFilter | undefined = query.type;
    if (typeFilter === 'CREDIT') {
      conditions.push('amount > 0');
    } else if (typeFilter === 'DEBIT') {
      conditions.push('amount < 0');
    } else if (typeFilter !== undefined && typeFilter !== 'ALL') {
      throw new BadRequestException({
        errorCode: 'INVALID_LEDGER_TYPE',
        message: 'type chỉ nhận CREDIT, DEBIT hoặc ALL.',
      });
    }

    if (query.source !== undefined && query.source !== '') {
      const normalizedSource = query.source.trim().toUpperCase();
      if (!COIN_REASON_CODE_PATTERN.test(normalizedSource)) {
        throw new BadRequestException({
          errorCode: 'INVALID_LEDGER_SOURCE',
          message: 'source không hợp lệ.',
        });
      }
      params.push(normalizedSource);
      const idx = params.length;
      conditions.push(`(reason_code = $${idx} OR ref_type = $${idx})`);
    }

    if (query.month !== undefined && query.month !== '') {
      const { startUtc, endUtc } = getMonthUtcRange(query.month);
      params.push(startUtc, endUtc);
      const startIdx = params.length - 1;
      const endIdx = params.length;
      conditions.push(`created_at >= $${startIdx} AND created_at < $${endIdx}`);
    }

    const whereSql = conditions.join(' AND ');
    const countRows: Array<{ total: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS total FROM coin_ledger WHERE ${whereSql}`,
      params,
    );
    const total = Number(countRows[0]?.total ?? 0);

    const offset = (page - 1) * pageSize;
    const pageParams = [...params, pageSize, offset];
    const limitIdx = pageParams.length - 1;
    const offsetIdx = pageParams.length;

    const rows: LedgerRow[] = await manager.query(
      `SELECT id, user_id, amount, balance_after, reason_code, ref_type, ref_id, description, created_at
         FROM coin_ledger
        WHERE ${whereSql}
        ORDER BY ${orderBySql}
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      pageParams,
    );

    const items: WalletLedgerItemDto[] = rows.map((row) => ({
      id: normalizeDbNumeric(row.id),
      userId: Number(row.user_id),
      type: Number(row.amount) > 0 ? 'CREDIT' : 'DEBIT',
      amount: Number(row.amount),
      balanceAfter: Number(row.balance_after),
      source: row.reason_code,
      reasonCode: row.reason_code,
      refType: sanitizeRefType(row.ref_type),
      refId: row.ref_id ?? null,
      description: sanitizeLedgerDescription(row.description),
      createdAt: row.created_at.toISOString(),
    }));

    return { items, total, page, pageSize };
  }

  async hasCheckin(
    manager: EntityManager,
    userId: number,
    calendarDate: string,
  ): Promise<boolean> {
    const rows: Array<{ found: number }> = await manager.query(
      'SELECT 1 AS found FROM daily_checkin WHERE user_id = $1 AND checkin_date = $2',
      [userId, calendarDate],
    );
    return rows.length > 0;
  }

  /**
   * Đọc danh sách các ngày đã điểm danh của người dùng trong khoảng `[startDate, endDate]` (`YYYY-MM-DD`).
   */
  async findMonthCheckins(
    manager: EntityManager,
    userId: number,
    startDate: string,
    endDate: string,
  ): Promise<CheckinMonthEntry[]> {
    const rows: Array<{
      checkin_date: string;
      streak_day: number | string;
      coins_earned: number | string;
    }> = await manager.query(
      `SELECT to_char(checkin_date, 'YYYY-MM-DD') AS checkin_date,
              streak_day,
              coins_earned
         FROM daily_checkin
        WHERE user_id = $1
          AND checkin_date >= $2
          AND checkin_date <= $3
        ORDER BY checkin_date ASC`,
      [userId, startDate, endDate],
    );
    return rows.map((row) => ({
      checkinDate: row.checkin_date,
      streakDay: Number(row.streak_day),
      coinsEarned: Number(row.coins_earned),
    }));
  }

  /**
   * Tổng Coin đã trừ và đã hoàn cho một refId (vd. matching session) của user.
   * Dùng để chặn hoàn vượt số đã trừ. Gọi khi ĐANG giữ khoá ví.
   */
  async debitAndRefundTotals(
    manager: EntityManager,
    userId: number,
    refId: string,
    refundReasonCode: string,
  ): Promise<{ debited: number; refunded: number }> {
    const rows: Array<{ debited: string | number; refunded: string | number }> =
      await manager.query(
        `SELECT COALESCE(-SUM(amount) FILTER (WHERE amount < 0), 0) AS debited,
                COALESCE(SUM(amount) FILTER (WHERE amount > 0 AND reason_code = $3), 0) AS refunded
           FROM coin_ledger WHERE user_id = $1 AND ref_id = $2`,
        [userId, refId, refundReasonCode],
      );
    return {
      debited: Number(rows[0]?.debited ?? 0),
      refunded: Number(rows[0]?.refunded ?? 0),
    };
  }

  /**
   * Tìm bản ghi thưởng hoàn thiện hồ sơ người nhận đã cấp trước đó theo `(userId, reasonCode, refId)`
   * để đảm bảo mỗi cặp `(userId, recipientId)` chỉ nhận +50 Coin đúng 1 lần duy nhất
   * kể cả khi nhận trùng qua nhiều kênh (HTTP retry / RabbitMQ) với idempotencyKey khác nhau.
   */
  async findRecipientCompletionLedger(
    manager: EntityManager,
    userId: number,
    reasonCode: string,
    recipientRefId: string,
  ): Promise<{ ledgerId: number; balanceAfter: number } | null> {
    const rows: Array<{ id: string | number; balance_after: number | string }> =
      await manager.query(
        `SELECT id, balance_after
           FROM coin_ledger
          WHERE user_id = $1
            AND reason_code = $2
            AND ref_id = $3
          ORDER BY id ASC
          LIMIT 1`,
        [userId, reasonCode, recipientRefId],
      );
    if (rows.length === 0) {
      return null;
    }
    return {
      ledgerId: toLedgerIdContract(normalizeDbNumeric(rows[0].id)),
      balanceAfter: Number(rows[0].balance_after),
    };
  }
}
