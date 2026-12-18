import { BadRequestException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { redactAdminSensitiveData } from '../../common/utils/admin-redaction.util';
import {
  getCurrentAuditRequestId,
  sanitizeAuditRequestId,
} from '../../common/utils/audit-request-context.util';
import type { DbNumericValue } from '../../common/utils/numeric.transformer';
import { normalizeDbNumeric } from '../../common/utils/numeric.transformer';
import { unwrapReturningRows } from '../../common/utils/typeorm-query.util';
import { COIN_REASON_CODE_PATTERN, pgErrorCode } from './coin-ledger.service';
import {
  GetLuckySpinHistoryQueryDto,
  LuckySpinHistoryItemDto,
  LuckySpinMode,
  LuckySpinRewardType,
} from './dto/lucky-spin.dto';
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
  private async queryReturning<T>(
    manager: EntityManager,
    sql: string,
    parameters?: unknown[],
  ): Promise<T[]> {
    const raw: unknown = await manager.query(sql, parameters);
    return unwrapReturningRows<T>(raw);
  }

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

  async findFreePlanBonusCoins(manager: EntityManager): Promise<number> {
    try {
      const rows: Array<{ features?: unknown }> = await manager.query(
        `SELECT id, code, name, description, price, billing_cycle_days, features, is_active
           FROM subscription_plan
          WHERE code = $1`,
        ['FREE'],
      );
      const rawFeatures = rows[0]?.features;
      const parsed =
        typeof rawFeatures === 'string'
          ? (JSON.parse(rawFeatures) as Record<string, unknown>)
          : typeof rawFeatures === 'object' && rawFeatures !== null
            ? (rawFeatures as Record<string, unknown>)
            : null;
      const bonus = Number(parsed?.bonus_coins ?? parsed?.bonusCoins ?? 0);
      return Number.isSafeInteger(bonus) && bonus > 0 ? bonus : 0;
    } catch {
      return 0;
    }
  }

  /**
   * Tính số lượt quay Vòng quay may mắn miễn phí còn lại trong ngày (`calendarDate` YYYY-MM-DD)
   * từ gói subscription đang ACTIVE kết hợp cấu hình `lucky_spin_config.daily_free_spins` đã phát hành
   * (fallback gói FREE = 1 lượt/ngày) trừ đi số lượt đã quay hôm nay.
   * Thuần đọc (SELECT), không ghi DB.
   */
  async getTodaySpinsLeft(
    manager: EntityManager,
    userId: number,
    calendarDate: string,
  ): Promise<number> {
    try {
      const rows: Array<{
        daily_free_spins: number | string | null;
        used_spins: number | string | null;
      }> = await manager.query(
        `SELECT
           (
             CASE
               WHEN (
                 SELECT COALESCE(
                          (sp.features->>'daily_free_spins')::int,
                          (sp.features->>'dailyFreeSpins')::int
                        )
                   FROM user_subscription us
                   JOIN subscription_plan sp ON sp.id = us.plan_id
                  WHERE us.user_id = $1
                    AND us.status = 'ACTIVE'
                    AND (us.expires_at IS NULL OR us.expires_at > now())
                  ORDER BY sp.price DESC, us.id DESC
                  LIMIT 1
               ) IS NOT NULL THEN GREATEST(
                 (
                   SELECT COALESCE(
                            (sp.features->>'daily_free_spins')::int,
                            (sp.features->>'dailyFreeSpins')::int
                          )
                     FROM user_subscription us
                     JOIN subscription_plan sp ON sp.id = us.plan_id
                    WHERE us.user_id = $1
                      AND us.status = 'ACTIVE'
                      AND (us.expires_at IS NULL OR us.expires_at > now())
                    ORDER BY sp.price DESC, us.id DESC
                    LIMIT 1
                 ),
                 COALESCE(
                   (
                     SELECT lsc.daily_free_spins
                       FROM lucky_spin_config lsc
                      WHERE (
                              lsc.status = 'PUBLISHED'
                              OR (lsc.status = 'ARCHIVED' AND lsc.published_at IS NOT NULL)
                            )
                        AND COALESCE(lsc.effective_at, lsc.created_at, now()) <= now()
                      ORDER BY CASE WHEN lsc.status = 'PUBLISHED' THEN 0 ELSE 1 END ASC,
                               lsc.version DESC
                      LIMIT 1
                   ),
                   1
                 )
               )
               WHEN (
                 SELECT (lsc.version > 1 OR lsc.daily_free_spins <> 1)
                   FROM lucky_spin_config lsc
                  WHERE (
                          lsc.status = 'PUBLISHED'
                          OR (lsc.status = 'ARCHIVED' AND lsc.published_at IS NOT NULL)
                        )
                    AND COALESCE(lsc.effective_at, lsc.created_at, now()) <= now()
                  ORDER BY CASE WHEN lsc.status = 'PUBLISHED' THEN 0 ELSE 1 END ASC,
                           lsc.version DESC
                  LIMIT 1
               ) IS TRUE THEN
                 CASE
                   WHEN COALESCE(
                     (
                       SELECT sp.version
                         FROM subscription_plan sp
                        WHERE sp.code = 'FREE'
                        LIMIT 1
                     ),
                     1
                   ) > 1 THEN GREATEST(
                     COALESCE(
                       (
                         SELECT lsc.daily_free_spins
                           FROM lucky_spin_config lsc
                          WHERE (
                                  lsc.status = 'PUBLISHED'
                                  OR (lsc.status = 'ARCHIVED' AND lsc.published_at IS NOT NULL)
                                )
                            AND COALESCE(lsc.effective_at, lsc.created_at, now()) <= now()
                          ORDER BY CASE WHEN lsc.status = 'PUBLISHED' THEN 0 ELSE 1 END ASC,
                                   lsc.version DESC
                          LIMIT 1
                       ),
                       0
                     ),
                     COALESCE(
                       (
                         SELECT COALESCE(
                                  (sp.features->>'daily_free_spins')::int,
                                  (sp.features->>'dailyFreeSpins')::int
                                )
                           FROM subscription_plan sp
                          WHERE sp.code = 'FREE'
                          LIMIT 1
                       ),
                       1
                     )
                   )
                   ELSE COALESCE(
                     (
                       SELECT lsc.daily_free_spins
                         FROM lucky_spin_config lsc
                        WHERE (
                                lsc.status = 'PUBLISHED'
                                OR (lsc.status = 'ARCHIVED' AND lsc.published_at IS NOT NULL)
                              )
                          AND COALESCE(lsc.effective_at, lsc.created_at, now()) <= now()
                        ORDER BY CASE WHEN lsc.status = 'PUBLISHED' THEN 0 ELSE 1 END ASC,
                                 lsc.version DESC
                        LIMIT 1
                     ),
                     1
                   )
                 END
               ELSE COALESCE(
                 (
                   SELECT COALESCE(
                            (sp.features->>'daily_free_spins')::int,
                            (sp.features->>'dailyFreeSpins')::int
                          )
                     FROM subscription_plan sp
                    WHERE sp.code = 'FREE'
                    LIMIT 1
                 ),
                 (
                   SELECT lsc.daily_free_spins
                     FROM lucky_spin_config lsc
                    WHERE (
                            lsc.status = 'PUBLISHED'
                            OR (lsc.status = 'ARCHIVED' AND lsc.published_at IS NOT NULL)
                          )
                      AND COALESCE(lsc.effective_at, lsc.created_at, now()) <= now()
                    ORDER BY CASE WHEN lsc.status = 'PUBLISHED' THEN 0 ELSE 1 END ASC,
                             lsc.version DESC
                    LIMIT 1
                 ),
                 1
               )
             END
             + COALESCE(
               (
                 SELECT SUM(COALESCE(lsl.extra_spins_won, 0))::int
                   FROM lucky_spin_log lsl
                  WHERE lsl.user_id = $1
                    AND lsl.spin_date = $2
               ),
               0
             )
           ) AS daily_free_spins,
           (
             SELECT COUNT(*)::int
               FROM lucky_spin_log lsl
              WHERE lsl.user_id = $1
                AND lsl.spin_date = $2
                AND COALESCE(lsl.spin_mode, 'FREE') = 'FREE'
           ) AS used_spins`,
        [userId, calendarDate],
      );
      const dailyQuota = Number(rows[0]?.daily_free_spins ?? 1);
      const usedToday = Number(rows[0]?.used_spins ?? 0);
      return Math.max(0, dailyQuota - usedToday);
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code !== '42703' && code !== '42P01') {
        throw error;
      }
      const rows: Array<{
        daily_free_spins: number | string | null;
        used_spins: number | string | null;
      }> = await manager.query(
        `SELECT
           COALESCE(
             (
               SELECT COALESCE(
                        (sp.features->>'daily_free_spins')::int,
                        (sp.features->>'dailyFreeSpins')::int
                      )
                 FROM user_subscription us
                 JOIN subscription_plan sp ON sp.id = us.plan_id
                WHERE us.user_id = $1
                  AND us.status = 'ACTIVE'
                  AND (us.expires_at IS NULL OR us.expires_at > now())
                ORDER BY sp.price DESC, us.id DESC
                LIMIT 1
             ),
             (
               SELECT COALESCE(
                        (sp.features->>'daily_free_spins')::int,
                        (sp.features->>'dailyFreeSpins')::int
                      )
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

  /** Các userId (trong danh sách) đã điểm danh vào ngày `calendarDate` */
  async findCheckedInUserIds(
    manager: EntityManager,
    userIds: number[],
    calendarDate: string,
  ): Promise<number[]> {
    if (userIds.length === 0) return [];
    const rows: Array<{ user_id: number | string }> = await manager.query(
      'SELECT DISTINCT user_id FROM daily_checkin WHERE checkin_date = $1 AND user_id = ANY($2::int[])',
      [calendarDate, userIds],
    );
    return rows.map((r) => Number(r.user_id));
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

  /**
   * Đọc cấu hình vòng quay đang phát hành có hiệu lực (`status = 'PUBLISHED'`, hoặc bản `ARCHIVED` đã phát hành
   * gần nhất nếu bản `PUBLISHED` hiện tại đang đặt lịch `effective_at` trong tương lai).
   * Tuyệt đối KHÔNG bao giờ trả về bản `DRAFT`.
   */
  async findPublishedLuckySpinConfig(
    manager: EntityManager,
    now: Date = new Date(),
  ): Promise<LuckySpinConfigRow | null> {
    try {
      const rows: LuckySpinConfigRow[] = await manager.query(
        `SELECT id,
                version,
                title,
                COALESCE(name, title) AS name,
                status,
                daily_free_spins,
                free_spin_enabled,
                paid_spin_enabled,
                paid_spin_cost_coin,
                daily_paid_spin_limit,
                expose_weights_publicly,
                slots_snapshot,
                effective_at,
                published_at,
                published_by,
                created_by_admin_id,
                updated_by_admin_id,
                published_by_admin_id,
                change_reason,
                audit_trail,
                deleted_at,
                created_at,
                updated_at
           FROM lucky_spin_config
          WHERE deleted_at IS NULL
            AND (
                  status = 'PUBLISHED'
                  OR (status = 'ARCHIVED' AND published_at IS NOT NULL)
                )
            AND COALESCE(effective_at, created_at, now()) <= $1
          ORDER BY CASE WHEN status = 'PUBLISHED' THEN 0 ELSE 1 END ASC,
                   version DESC
          LIMIT 1`,
        [now],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42P01') {
        return null;
      }
      if (code !== '42703') {
        throw error;
      }
      try {
        const rows: LuckySpinConfigRow[] = await manager.query(
          `SELECT id,
                  version,
                  COALESCE(title, 'Vòng quay may mắn GiftMatch v1') AS name,
                  status,
                  free_spin_enabled,
                  paid_spin_enabled,
                  paid_spin_cost_coin,
                  daily_paid_spin_limit,
                  expose_weights_publicly,
                  slots_snapshot
             FROM lucky_spin_config
            WHERE status = 'PUBLISHED'
            ORDER BY version DESC
            LIMIT 1`,
        );
        return rows[0] ?? null;
      } catch (fallbackErr: unknown) {
        if (pgErrorCode(fallbackErr) === '42P01') {
          return null;
        }
        throw fallbackErr;
      }
    }
  }

  /**
   * Đọc danh sách các ô phần thưởng đang active từ `lucky_spin_reward`.
   * Với `configVersion > 1`, chỉ đọc đúng phiên bản đó (không bao giờ rơi sang version khác).
   * Tương thích ngược nếu chưa chạy migration M010/M021.
   */
  async findActiveLuckySpinRewards(
    manager: EntityManager,
    configVersion?: number,
  ): Promise<LuckySpinRewardRow[]> {
    try {
      if (configVersion !== undefined) {
        const rows: LuckySpinRewardRow[] = await manager.query(
          `SELECT id,
                  config_version,
                  label,
                  COALESCE(name, label) AS name,
                  reward_type,
                  coin_amount,
                  extra_spins,
                  voucher_id,
                  voucher_campaign_code,
                  probability_weight,
                  sort_order,
                  is_active,
                  slot_metadata,
                  created_at,
                  updated_at
             FROM lucky_spin_reward
            WHERE is_active = TRUE
              AND config_version = $1
            ORDER BY sort_order ASC, id ASC`,
          [configVersion],
        );
        if (rows.length > 0 || configVersion > 1) {
          return rows;
        }
      }
      return await manager.query(
        `SELECT id,
                config_version,
                label,
                COALESCE(name, label) AS name,
                reward_type,
                coin_amount,
                extra_spins,
                voucher_id,
                voucher_campaign_code,
                probability_weight,
                sort_order,
                is_active,
                slot_metadata,
                created_at,
                updated_at
           FROM lucky_spin_reward
          WHERE is_active = TRUE
          ORDER BY sort_order ASC, id ASC`,
      );
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      try {
        if (configVersion !== undefined) {
          const rows: LuckySpinRewardRow[] = await manager.query(
            `SELECT id,
                    config_version,
                    COALESCE(label, 'Ô thưởng') AS name,
                    reward_type,
                    coin_amount,
                    extra_spins,
                    voucher_campaign_code,
                    probability_weight,
                    is_active,
                    slot_metadata
               FROM lucky_spin_reward
              WHERE is_active = TRUE
                AND config_version = $1
              ORDER BY id ASC`,
            [configVersion],
          );
          if (rows.length > 0 || configVersion > 1) {
            return rows;
          }
        }
        return await manager.query(
          `SELECT id,
                  config_version,
                  COALESCE(label, 'Ô thưởng') AS name,
                  reward_type,
                  coin_amount,
                  extra_spins,
                  voucher_campaign_code,
                  probability_weight,
                  is_active,
                  slot_metadata
             FROM lucky_spin_reward
            WHERE is_active = TRUE
            ORDER BY id ASC`,
        );
      } catch (fallbackErr: unknown) {
        if (pgErrorCode(fallbackErr) !== '42703') {
          throw fallbackErr;
        }
        return await manager.query(
          `SELECT id,
                  COALESCE(label, 'Ô thưởng') AS name,
                  reward_type,
                  coin_amount,
                  probability_weight,
                  is_active
             FROM lucky_spin_reward
            WHERE is_active = TRUE
            ORDER BY id ASC`,
        );
      }
    }
  }

  /**
   * Thống kê hạn mức và số lượt quay trong ngày (`calendarDate` YYYY-MM-DD, giờ Việt Nam)
   * của người dùng cho cả chế độ FREE và PAID.
   */
  async getLuckySpinDailyQuotaStats(
    manager: EntityManager,
    userId: number,
    calendarDate: string,
  ): Promise<LuckySpinDailyQuotaStats> {
    try {
      const rows: Array<{
        base_daily_free_spins: number | string | null;
        extra_free_spins_won_today: number | string | null;
        used_free_spins_today: number | string | null;
        used_paid_spins_today: number | string | null;
      }> = await manager.query(
        `SELECT
           GREATEST(
             0,
             COALESCE(
               (
                 SELECT COALESCE(
                          (sp.features->>'daily_free_spins')::int,
                          (sp.features->>'dailyFreeSpins')::int
                        )
                   FROM user_subscription us
                   JOIN subscription_plan sp ON sp.id = us.plan_id
                  WHERE us.user_id = $1
                    AND us.status = 'ACTIVE'
                    AND (us.expires_at IS NULL OR us.expires_at > now())
                  ORDER BY sp.price DESC, us.id DESC
                  LIMIT 1
               ),
               (
                 SELECT COALESCE(
                          (sp.features->>'daily_free_spins')::int,
                          (sp.features->>'dailyFreeSpins')::int
                        )
                   FROM subscription_plan sp
                  WHERE sp.code = 'FREE'
                  LIMIT 1
               ),
               1
             )
           ) AS base_daily_free_spins,
           COALESCE(
             (
               SELECT SUM(COALESCE(lsl.extra_spins_won, 0))::int
                 FROM lucky_spin_log lsl
                WHERE lsl.user_id = $1
                  AND lsl.spin_date = $2
             ),
             0
           ) AS extra_free_spins_won_today,
           (
             SELECT COUNT(*)::int
               FROM lucky_spin_log lsl
              WHERE lsl.user_id = $1
                AND lsl.spin_date = $2
                AND COALESCE(lsl.spin_mode, 'FREE') = 'FREE'
           ) AS used_free_spins_today,
           (
             SELECT COUNT(*)::int
               FROM lucky_spin_log lsl
              WHERE lsl.user_id = $1
                AND lsl.spin_date = $2
                AND lsl.spin_mode = 'PAID'
           ) AS used_paid_spins_today`,
        [userId, calendarDate],
      );
      const baseDailyFreeSpins = Math.max(
        0,
        Number(rows[0]?.base_daily_free_spins ?? 1),
      );
      const extraFreeSpinsWonToday = Math.max(
        0,
        Number(rows[0]?.extra_free_spins_won_today ?? 0),
      );
      const usedFreeSpinsToday = Math.max(
        0,
        Number(rows[0]?.used_free_spins_today ?? 0),
      );
      const usedPaidSpinsToday = Math.max(
        0,
        Number(rows[0]?.used_paid_spins_today ?? 0),
      );
      return {
        baseDailyFreeSpins,
        extraFreeSpinsWonToday,
        usedFreeSpinsToday,
        usedPaidSpinsToday,
      };
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code !== '42703' && code !== '42P01') {
        throw error;
      }
      const spinsLeft = await this.getTodaySpinsLeft(
        manager,
        userId,
        calendarDate,
      );
      return {
        baseDailyFreeSpins: Math.max(1, spinsLeft),
        extraFreeSpinsWonToday: 0,
        usedFreeSpinsToday: 0,
        usedPaidSpinsToday: 0,
      };
    }
  }

  /**
   * Tìm lịch sử lượt quay theo `(user_id, idempotency_key)` để phục vụ Idempotent Replay.
   */
  async findSpinLogByIdempotencyKey(
    manager: EntityManager,
    userId: number,
    idempotencyKey: string,
  ): Promise<LuckySpinLogRow | null> {
    const rows: LuckySpinLogRow[] = await manager.query(
      `SELECT lsl.id,
              lsl.user_id,
              to_char(lsl.spin_date, 'YYYY-MM-DD') AS spin_date,
              lsl.spin_mode,
              lsl.config_version,
              lsl.reward_id,
              lsl.reward_type,
              lsl.paid_cost_coin,
              lsl.coins_won,
              lsl.extra_spins_won,
              lsl.idempotency_key,
              lsl.request_fingerprint,
              lsl.debit_ledger_id,
              lsl.reward_ledger_id,
              lsl.reward_snapshot,
              lsl.created_at,
              lsr.name AS reward_name
         FROM lucky_spin_log lsl
         LEFT JOIN lucky_spin_reward lsr ON lsr.id = lsl.reward_id
        WHERE lsl.user_id = $1
          AND lsl.idempotency_key = $2
        LIMIT 1`,
      [userId, idempotencyKey],
    );
    return rows[0] ?? null;
  }

  /**
   * Ghi nhận bản ghi lượt quay Vòng quay may mắn vào `lucky_spin_log`.
   */
  async insertLuckySpinLog(
    manager: EntityManager,
    input: InsertLuckySpinLogInput,
  ): Promise<{ id: number; createdAt: Date }> {
    const rows: Array<{ id: number | string; created_at: Date }> =
      await manager.query(
        `INSERT INTO lucky_spin_log (
           user_id,
           spin_date,
           spin_mode,
           config_version,
           reward_id,
           reward_type,
           paid_cost_coin,
           coins_won,
           extra_spins_won,
           idempotency_key,
           request_fingerprint,
           debit_ledger_id,
           reward_ledger_id,
           reward_snapshot
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb)
         RETURNING id, created_at`,
        [
          input.userId,
          input.spinDate,
          input.spinMode,
          input.configVersion,
          input.rewardId,
          input.rewardType,
          input.paidCostCoin,
          input.coinsWon,
          input.extraSpinsWon,
          input.idempotencyKey,
          input.requestFingerprint,
          input.debitLedgerId,
          input.rewardLedgerId,
          JSON.stringify(input.rewardSnapshot),
        ],
      );
    return {
      id: Number(rows[0].id),
      createdAt:
        rows[0].created_at instanceof Date
          ? rows[0].created_at
          : new Date(rows[0].created_at),
    };
  }

  /**
   * Truy vấn lịch sử quay thưởng có phân trang cho chính chủ (`userId`).
   */
  async findOwnerSpinHistoryPage(
    manager: EntityManager,
    userId: number,
    query: GetLuckySpinHistoryQueryDto,
  ): Promise<{
    items: LuckySpinHistoryItemDto[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const conditions: string[] = ['lsl.user_id = $1'];
    const params: unknown[] = [userId];

    if (query.mode) {
      params.push(query.mode);
      conditions.push(`COALESCE(lsl.spin_mode, 'FREE') = $${params.length}`);
    }
    if (query.rewardType) {
      params.push(query.rewardType);
      conditions.push(`COALESCE(lsl.reward_type, 'COIN') = $${params.length}`);
    }
    if (query.fromDate) {
      params.push(query.fromDate);
      conditions.push(`lsl.spin_date >= $${params.length}`);
    }
    if (query.toDate) {
      params.push(query.toDate);
      conditions.push(`lsl.spin_date <= $${params.length}`);
    }

    const whereSql = conditions.join(' AND ');
    const countRows: Array<{ total: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS total
         FROM lucky_spin_log lsl
        WHERE ${whereSql}`,
      params,
    );
    const total = Number(countRows[0]?.total ?? 0);

    const offset = (page - 1) * limit;
    const pageParams = [...params, limit, offset];
    const limitIdx = pageParams.length - 1;
    const offsetIdx = pageParams.length;

    const rows: LuckySpinLogRow[] = await manager.query(
      `SELECT lsl.id,
              lsl.user_id,
              to_char(lsl.spin_date, 'YYYY-MM-DD') AS spin_date,
              lsl.spin_mode,
              lsl.config_version,
              lsl.reward_id,
              lsl.reward_type,
              lsl.paid_cost_coin,
              lsl.coins_won,
              lsl.extra_spins_won,
              lsl.debit_ledger_id,
              lsl.reward_ledger_id,
              lsl.reward_snapshot,
              lsl.created_at,
              lsr.name AS reward_name
         FROM lucky_spin_log lsl
         LEFT JOIN lucky_spin_reward lsr ON lsr.id = lsl.reward_id
        WHERE ${whereSql}
        ORDER BY lsl.created_at DESC, lsl.id DESC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      pageParams,
    );

    const items: LuckySpinHistoryItemDto[] = rows.map((row) => {
      const snapshotName =
        row.reward_snapshot && typeof row.reward_snapshot.name === 'string'
          ? row.reward_snapshot.name
          : null;
      return {
        spinLogId: Number(row.id),
        spinDate: row.spin_date,
        mode: (row.spin_mode ?? 'FREE') as LuckySpinMode,
        configVersion: Number(row.config_version ?? 1),
        rewardId: row.reward_id !== null ? Number(row.reward_id) : null,
        rewardName:
          snapshotName ??
          row.reward_name ??
          (Number(row.coins_won) > 0
            ? `+${Number(row.coins_won)} Gift Coin`
            : 'Chúc bạn may mắn lần sau'),
        rewardType: (row.reward_type ??
          (Number(row.coins_won) > 0
            ? 'COIN'
            : 'EMPTY')) as LuckySpinRewardType,
        paidCostCoin: Number(row.paid_cost_coin ?? 0),
        coinsWon: Number(row.coins_won ?? 0),
        extraSpinsWon: Number(row.extra_spins_won ?? 0),
        debitLedgerId:
          row.debit_ledger_id !== null && row.debit_ledger_id !== undefined
            ? String(row.debit_ledger_id)
            : null,
        rewardLedgerId:
          row.reward_ledger_id !== null && row.reward_ledger_id !== undefined
            ? String(row.reward_ledger_id)
            : null,
        createdAt:
          row.created_at instanceof Date
            ? row.created_at.toISOString()
            : new Date(row.created_at).toISOString(),
      };
    });

    return { items, total, page, limit };
  }

  /**
   * Tạo phiên xem sản phẩm mới trong `product_view_session`.
   */
  async insertProductViewSession(
    manager: EntityManager,
    input: {
      id: string;
      userId: number;
      productId: number;
      viewDate: string;
      startedAt: Date;
    },
  ): Promise<ProductViewSessionRow> {
    const rows: ProductViewSessionRow[] = await manager.query(
      `INSERT INTO product_view_session (
         id,
         user_id,
         product_id,
         view_date,
         started_at,
         completed_at,
         is_rewarded
       )
       VALUES ($1, $2, $3, $4, $5, NULL, FALSE)
       RETURNING id,
                 user_id,
                 product_id,
                 to_char(view_date, 'YYYY-MM-DD') AS view_date,
                 started_at,
                 completed_at,
                 is_rewarded`,
      [
        input.id,
        input.userId,
        input.productId,
        input.viewDate,
        input.startedAt,
      ],
    );
    return rows[0];
  }

  /**
   * Đọc và khóa dòng `product_view_session` (`FOR UPDATE`) khi hoàn thành phiên xem.
   */
  async findProductViewSessionByIdForUpdate(
    manager: EntityManager,
    sessionId: string,
  ): Promise<ProductViewSessionRow | null> {
    const rows: ProductViewSessionRow[] = await manager.query(
      `SELECT id,
              user_id,
              product_id,
              to_char(view_date, 'YYYY-MM-DD') AS view_date,
              started_at,
              completed_at,
              is_rewarded
         FROM product_view_session
        WHERE id = $1
          FOR UPDATE`,
      [sessionId],
    );
    return rows[0] ?? null;
  }

  /**
   * Thống kê số lần đã nhận thưởng xem sản phẩm trong ngày (`viewDate`) của `userId`
   * và kiểm tra riêng cho `productId`.
   */
  async getProductViewDailyQuotaStats(
    manager: EntityManager,
    userId: number,
    productId: number,
    viewDate: string,
  ): Promise<{
    rewardedTodayCount: number;
    alreadyRewardedForProductToday: boolean;
  }> {
    const rows: Array<{
      rewarded_today_count: number | string | null;
      product_rewarded_today_count: number | string | null;
    }> = await manager.query(
      `SELECT
         (
           SELECT COUNT(*)::int
             FROM product_view_session pvs
            WHERE pvs.user_id = $1
              AND pvs.view_date = $3
              AND pvs.is_rewarded = TRUE
         ) AS rewarded_today_count,
         (
           SELECT COUNT(*)::int
             FROM product_view_session pvs
            WHERE pvs.user_id = $1
              AND pvs.product_id = $2
              AND pvs.view_date = $3
              AND pvs.is_rewarded = TRUE
         ) AS product_rewarded_today_count`,
      [userId, productId, viewDate],
    );
    const rewardedTodayCount = Math.max(
      0,
      Number(rows[0]?.rewarded_today_count ?? 0),
    );
    const productRewardedCount = Math.max(
      0,
      Number(rows[0]?.product_rewarded_today_count ?? 0),
    );
    return {
      rewardedTodayCount,
      alreadyRewardedForProductToday: productRewardedCount > 0,
    };
  }

  /**
   * Đánh dấu phiên xem sản phẩm đã hoàn thành và nhận thưởng (`is_rewarded = TRUE`).
   */
  async markProductViewSessionRewarded(
    manager: EntityManager,
    sessionId: string,
    completedAt: Date,
  ): Promise<boolean> {
    const rows = await this.queryReturning<{ id: string }>(
      manager,
      `UPDATE product_view_session
          SET completed_at = $2,
              is_rewarded = TRUE
        WHERE id = $1
          AND is_rewarded = FALSE
      RETURNING id`,
      [sessionId, completedAt],
    );
    return rows.length > 0;
  }

  /**
   * Danh sách video thưởng cho Admin có lọc theo status/search và phân trang (ẩn các video đã soft-delete).
   */
  async findAdminRewardVideosPage(
    manager: EntityManager,
    filters: {
      page: number;
      limit: number;
      status?: string;
      search?: string;
    },
  ): Promise<{ rows: RewardVideoRow[]; total: number }> {
    const offset = (filters.page - 1) * filters.limit;
    const statusParam = filters.status ?? null;
    const searchParam =
      filters.search && filters.search.trim().length > 0
        ? `%${filters.search.trim().toLowerCase()}%`
        : null;

    try {
      const countRows: Array<{ total: number | string }> = await manager.query(
        `SELECT COUNT(*)::int AS total
           FROM reward_video rv
          WHERE rv.deleted_at IS NULL
            AND ($1::varchar IS NULL OR rv.status = $1)
            AND (
              $2::varchar IS NULL
              OR LOWER(rv.title) LIKE $2
              OR LOWER(COALESCE(rv.description, '')) LIKE $2
              OR LOWER(rv.id::text) LIKE $2
            )`,
        [statusParam, searchParam],
      );

      const rows: RewardVideoRow[] = await manager.query(
        `SELECT rv.id,
                rv.title,
                rv.description,
                rv.video_url,
                rv.thumbnail_url,
                rv.duration_seconds,
                rv.aspect_ratio,
                rv.display_order,
                rv.reward_coin,
                rv.cloudinary_public_id,
                rv.status,
                rv.version,
                rv.created_by_admin_id,
                rv.updated_by_admin_id,
                rv.published_at,
                rv.paused_at,
                rv.unpublished_at,
                rv.deleted_at,
                rv.audit_metadata,
                rv.created_at,
                rv.updated_at
           FROM reward_video rv
          WHERE rv.deleted_at IS NULL
            AND ($1::varchar IS NULL OR rv.status = $1)
            AND (
              $2::varchar IS NULL
              OR LOWER(rv.title) LIKE $2
              OR LOWER(COALESCE(rv.description, '')) LIKE $2
              OR LOWER(rv.id::text) LIKE $2
            )
          ORDER BY rv.display_order ASC, rv.created_at DESC, rv.id DESC
          LIMIT $3 OFFSET $4`,
        [statusParam, searchParam, filters.limit, offset],
      );

      return {
        rows,
        total: Number(countRows[0]?.total ?? 0),
      };
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const countRows: Array<{ total: number | string }> = await manager.query(
        `SELECT COUNT(*)::int AS total
           FROM reward_video rv
          WHERE ($1::varchar IS NULL OR rv.status = $1)
            AND (
              $2::varchar IS NULL
              OR LOWER(rv.title) LIKE $2
              OR LOWER(COALESCE(rv.description, '')) LIKE $2
              OR LOWER(rv.id::text) LIKE $2
            )`,
        [statusParam, searchParam],
      );

      const rows: RewardVideoRow[] = await manager.query(
        `SELECT rv.id,
                rv.title,
                rv.description,
                rv.video_url,
                rv.thumbnail_url,
                rv.duration_seconds,
                rv.aspect_ratio,
                rv.display_order,
                rv.status,
                rv.version,
                rv.created_by_admin_id,
                rv.updated_by_admin_id,
                rv.published_at,
                rv.paused_at,
                rv.unpublished_at,
                rv.audit_metadata,
                rv.created_at,
                rv.updated_at
           FROM reward_video rv
          WHERE ($1::varchar IS NULL OR rv.status = $1)
            AND (
              $2::varchar IS NULL
              OR LOWER(rv.title) LIKE $2
              OR LOWER(COALESCE(rv.description, '')) LIKE $2
              OR LOWER(rv.id::text) LIKE $2
            )
          ORDER BY rv.display_order ASC, rv.created_at DESC, rv.id DESC
          LIMIT $3 OFFSET $4`,
        [statusParam, searchParam, filters.limit, offset],
      );

      return {
        rows,
        total: Number(countRows[0]?.total ?? 0),
      };
    }
  }

  /**
   * Tạo mới bản ghi `reward_video`.
   */
  async insertRewardVideo(
    manager: EntityManager,
    input: InsertRewardVideoInput,
  ): Promise<RewardVideoRow> {
    try {
      const rows: RewardVideoRow[] = await manager.query(
        `INSERT INTO reward_video (
           id,
           title,
           description,
           video_url,
           thumbnail_url,
           duration_seconds,
           aspect_ratio,
           display_order,
           reward_coin,
           cloudinary_public_id,
           status,
           version,
           created_by_admin_id,
           updated_by_admin_id,
           published_at,
           paused_at,
           unpublished_at,
           audit_metadata,
           created_at,
           updated_at
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12, $12, $13, $14, $15, $16::jsonb, $17, $17
         )
         RETURNING id,
                   title,
                   description,
                   video_url,
                   thumbnail_url,
                   duration_seconds,
                   aspect_ratio,
                   display_order,
                   reward_coin,
                   cloudinary_public_id,
                   status,
                   version,
                   created_by_admin_id,
                   updated_by_admin_id,
                   published_at,
                   paused_at,
                   unpublished_at,
                   deleted_at,
                   audit_metadata,
                   created_at,
                   updated_at`,
        [
          input.id,
          input.title,
          input.description,
          input.videoUrl,
          input.thumbnailUrl,
          input.durationSeconds,
          input.aspectRatio,
          input.displayOrder,
          input.rewardCoin,
          input.cloudinaryPublicId,
          input.status,
          input.adminUserId,
          input.publishedAt,
          input.pausedAt,
          input.unpublishedAt,
          JSON.stringify(input.auditMetadata),
          input.now,
        ],
      );
      return rows[0];
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: RewardVideoRow[] = await manager.query(
        `INSERT INTO reward_video (
           id,
           title,
           description,
           video_url,
           thumbnail_url,
           duration_seconds,
           aspect_ratio,
           display_order,
           status,
           version,
           created_by_admin_id,
           updated_by_admin_id,
           published_at,
           paused_at,
           unpublished_at,
           audit_metadata,
           created_at,
           updated_at
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, 1, $10, $10, $11, $12, $13, $14::jsonb, $15, $15
         )
         RETURNING id,
                   title,
                   description,
                   video_url,
                   thumbnail_url,
                   duration_seconds,
                   aspect_ratio,
                   display_order,
                   status,
                   version,
                   created_by_admin_id,
                   updated_by_admin_id,
                   published_at,
                   paused_at,
                   unpublished_at,
                   audit_metadata,
                   created_at,
                   updated_at`,
        [
          input.id,
          input.title,
          input.description,
          input.videoUrl,
          input.thumbnailUrl,
          input.durationSeconds,
          input.aspectRatio,
          input.displayOrder,
          input.status,
          input.adminUserId,
          input.publishedAt,
          input.pausedAt,
          input.unpublishedAt,
          JSON.stringify(input.auditMetadata),
          input.now,
        ],
      );
      return {
        ...rows[0],
        reward_coin: input.rewardCoin,
        cloudinary_public_id: input.cloudinaryPublicId,
        deleted_at: null,
      };
    }
  }

  /**
   * Đọc và khóa dòng `reward_video` (`FOR UPDATE`, bỏ qua dòng đã soft-delete).
   */
  async findRewardVideoByIdForUpdate(
    manager: EntityManager,
    videoId: string,
  ): Promise<RewardVideoRow | null> {
    try {
      const rows: RewardVideoRow[] = await manager.query(
        `SELECT id,
                title,
                description,
                video_url,
                thumbnail_url,
                duration_seconds,
                aspect_ratio,
                display_order,
                reward_coin,
                cloudinary_public_id,
                status,
                version,
                created_by_admin_id,
                updated_by_admin_id,
                published_at,
                paused_at,
                unpublished_at,
                deleted_at,
                audit_metadata,
                created_at,
                updated_at
           FROM reward_video
          WHERE id = $1
            AND deleted_at IS NULL
            FOR UPDATE`,
        [videoId],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: RewardVideoRow[] = await manager.query(
        `SELECT id,
                title,
                description,
                video_url,
                thumbnail_url,
                duration_seconds,
                aspect_ratio,
                display_order,
                status,
                version,
                created_by_admin_id,
                updated_by_admin_id,
                published_at,
                paused_at,
                unpublished_at,
                audit_metadata,
                created_at,
                updated_at
           FROM reward_video
          WHERE id = $1
            FOR UPDATE`,
        [videoId],
      );
      return rows[0] ?? null;
    }
  }

  /**
   * Cập nhật `reward_video` với kiểm tra `version` để chống ghi đè đồng thời.
   */
  async updateRewardVideo(
    manager: EntityManager,
    input: UpdateRewardVideoInput,
  ): Promise<RewardVideoRow | null> {
    try {
      const rows = await this.queryReturning<RewardVideoRow>(
        manager,
        `UPDATE reward_video
            SET title = $3,
                description = $4,
                video_url = $5,
                thumbnail_url = $6,
                duration_seconds = $7,
                aspect_ratio = $8,
                display_order = $9,
                reward_coin = $10,
                cloudinary_public_id = $11,
                status = $12,
                version = version + 1,
                updated_by_admin_id = $13,
                published_at = $14,
                paused_at = $15,
                unpublished_at = $16,
                audit_metadata = $17::jsonb,
                updated_at = $18
          WHERE id = $1
            AND version = $2
            AND deleted_at IS NULL
        RETURNING id,
                  title,
                  description,
                  video_url,
                  thumbnail_url,
                  duration_seconds,
                  aspect_ratio,
                  display_order,
                  reward_coin,
                  cloudinary_public_id,
                  status,
                  version,
                  created_by_admin_id,
                  updated_by_admin_id,
                  published_at,
                  paused_at,
                  unpublished_at,
                  deleted_at,
                  audit_metadata,
                  created_at,
                  updated_at`,
        [
          input.id,
          input.expectedVersion,
          input.title,
          input.description,
          input.videoUrl,
          input.thumbnailUrl,
          input.durationSeconds,
          input.aspectRatio,
          input.displayOrder,
          input.rewardCoin,
          input.cloudinaryPublicId,
          input.status,
          input.adminUserId,
          input.publishedAt,
          input.pausedAt,
          input.unpublishedAt,
          JSON.stringify(input.auditMetadata),
          input.now,
        ],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows = await this.queryReturning<RewardVideoRow>(
        manager,
        `UPDATE reward_video
            SET title = $3,
                description = $4,
                video_url = $5,
                thumbnail_url = $6,
                duration_seconds = $7,
                aspect_ratio = $8,
                display_order = $9,
                status = $10,
                version = version + 1,
                updated_by_admin_id = $11,
                published_at = $12,
                paused_at = $13,
                unpublished_at = $14,
                audit_metadata = $15::jsonb,
                updated_at = $16
          WHERE id = $1
            AND version = $2
        RETURNING id,
                  title,
                  description,
                  video_url,
                  thumbnail_url,
                  duration_seconds,
                  aspect_ratio,
                  display_order,
                  status,
                  version,
                  created_by_admin_id,
                  updated_by_admin_id,
                  published_at,
                  paused_at,
                  unpublished_at,
                  audit_metadata,
                  created_at,
                  updated_at`,
        [
          input.id,
          input.expectedVersion,
          input.title,
          input.description,
          input.videoUrl,
          input.thumbnailUrl,
          input.durationSeconds,
          input.aspectRatio,
          input.displayOrder,
          input.status,
          input.adminUserId,
          input.publishedAt,
          input.pausedAt,
          input.unpublishedAt,
          JSON.stringify(input.auditMetadata),
          input.now,
        ],
      );
      if (!rows[0]) {
        return null;
      }
      return {
        ...rows[0],
        reward_coin: input.rewardCoin,
        cloudinary_public_id: input.cloudinaryPublicId,
        deleted_at: null,
      };
    }
  }

  /**
   * Soft-delete `reward_video` (`deleted_at = now`, `status = 'UNPUBLISHED'`) khi đã phát sinh phiên xem lịch sử.
   */
  async softDeleteRewardVideo(
    manager: EntityManager,
    input: {
      id: string;
      adminUserId: number;
      auditMetadata: Record<string, unknown>;
      now: Date;
    },
  ): Promise<RewardVideoRow | null> {
    try {
      const rows = await this.queryReturning<RewardVideoRow>(
        manager,
        `UPDATE reward_video
            SET status = 'UNPUBLISHED',
                unpublished_at = COALESCE(unpublished_at, $4),
                deleted_at = $4,
                version = version + 1,
                updated_by_admin_id = $2,
                audit_metadata = $3::jsonb,
                updated_at = $4
          WHERE id = $1
            AND deleted_at IS NULL
        RETURNING id,
                  title,
                  description,
                  video_url,
                  thumbnail_url,
                  duration_seconds,
                  aspect_ratio,
                  display_order,
                  reward_coin,
                  cloudinary_public_id,
                  status,
                  version,
                  created_by_admin_id,
                  updated_by_admin_id,
                  published_at,
                  paused_at,
                  unpublished_at,
                  deleted_at,
                  audit_metadata,
                  created_at,
                  updated_at`,
        [
          input.id,
          input.adminUserId,
          JSON.stringify(input.auditMetadata),
          input.now,
        ],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows = await this.queryReturning<RewardVideoRow>(
        manager,
        `UPDATE reward_video
            SET status = 'UNPUBLISHED',
                unpublished_at = COALESCE(unpublished_at, $4),
                version = version + 1,
                updated_by_admin_id = $2,
                audit_metadata = $3::jsonb,
                updated_at = $4
          WHERE id = $1
        RETURNING id,
                  title,
                  description,
                  video_url,
                  thumbnail_url,
                  duration_seconds,
                  aspect_ratio,
                  display_order,
                  status,
                  version,
                  created_by_admin_id,
                  updated_by_admin_id,
                  published_at,
                  paused_at,
                  unpublished_at,
                  audit_metadata,
                  created_at,
                  updated_at`,
        [
          input.id,
          input.adminUserId,
          JSON.stringify(input.auditMetadata),
          input.now,
        ],
      );
      return rows[0] ? { ...rows[0], deleted_at: input.now } : null;
    }
  }

  /**
   * Xóa cứng `reward_video` khi chưa phát sinh bất kỳ `reward_video_session` nào.
   */
  async hardDeleteRewardVideo(
    manager: EntityManager,
    videoId: string,
  ): Promise<boolean> {
    const rows = await this.queryReturning<{ id: string }>(
      manager,
      `DELETE FROM reward_video
        WHERE id = $1
          AND NOT EXISTS (
            SELECT 1
              FROM reward_video_session rvs
             WHERE rvs.video_id = $1
          )
      RETURNING id`,
      [videoId],
    );
    return rows.length > 0;
  }

  /**
   * Đếm số phiên xem (`reward_video_session`) đã khởi tạo của một video (để xác nhận giữ nguyên snapshot).
   */
  async countRewardVideoSessionsForVideo(
    manager: EntityManager,
    videoId: string,
  ): Promise<number> {
    const rows: Array<{ total: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS total
         FROM reward_video_session rvs
        WHERE rvs.video_id = $1`,
      [videoId],
    );
    return Math.max(0, Number(rows[0]?.total ?? 0));
  }

  /**
   * Lấy cấu hình `video_reward_settings` đang `ACTIVE` (hoặc khóa `FOR UPDATE` nếu `forUpdate = true`).
   */
  async findActiveVideoRewardSettings(
    manager: EntityManager,
    forUpdate = false,
  ): Promise<VideoRewardSettingsRow | null> {
    const lockClause = forUpdate ? 'FOR UPDATE' : '';
    const rows: VideoRewardSettingsRow[] = await manager.query(
      `SELECT id,
              version,
              status,
              enabled,
              coin_per_view,
              min_watch_seconds,
              max_coin_per_day,
              repeat_reward_allowed,
              effective_at,
              updated_by_admin_id,
              change_reason,
              audit_metadata,
              created_at,
              updated_at
         FROM video_reward_settings
        WHERE status = 'ACTIVE'
        ORDER BY version DESC, id DESC
        LIMIT 1
        ${lockClause}`,
    );
    return rows[0] ?? null;
  }

  /**
   * Lấy lịch sử phiên bản `video_reward_settings` theo thứ tự `version DESC`.
   */
  async findVideoRewardSettingsHistory(
    manager: EntityManager,
    limit = 20,
  ): Promise<VideoRewardSettingsRow[]> {
    const rows: VideoRewardSettingsRow[] = await manager.query(
      `SELECT id,
              version,
              status,
              enabled,
              coin_per_view,
              min_watch_seconds,
              max_coin_per_day,
              repeat_reward_allowed,
              effective_at,
              updated_by_admin_id,
              change_reason,
              audit_metadata,
              created_at,
              updated_at
         FROM video_reward_settings
        ORDER BY version DESC, id DESC
        LIMIT $1`,
      [limit],
    );
    return rows;
  }

  /**
   * Chuyển trạng thái cấu hình `ACTIVE` hiện tại sang `ARCHIVED` trước khi tạo version mới.
   * Nếu truyền `expectedVersion`, thực hiện khóa lạc quan nguyên tử (`WHERE status = 'ACTIVE' AND version = $2`).
   */
  async archiveActiveVideoRewardSettings(
    manager: EntityManager,
    now: Date,
    expectedVersion?: number,
  ): Promise<boolean> {
    if (expectedVersion !== undefined) {
      const rows = await this.queryReturning<{ id: number | string }>(
        manager,
        `UPDATE video_reward_settings
            SET status = 'ARCHIVED',
                updated_at = $1
          WHERE status = 'ACTIVE'
            AND version = $2
        RETURNING id`,
        [now, expectedVersion],
      );
      return rows.length > 0;
    }

    await manager.query(
      `UPDATE video_reward_settings
          SET status = 'ARCHIVED',
              updated_at = $1
        WHERE status = 'ACTIVE'`,
      [now],
    );
    return true;
  }

  /**
   * Đọc phiên bản `video_reward_settings` đã đến thời điểm có hiệu lực (`effective_at <= now`)
   * theo thứ tự `version DESC, id DESC` (đảm bảo phiên bản đặt lịch tương lai không áp dụng sớm).
   */
  async findEffectiveVideoRewardSettingsAt(
    manager: EntityManager,
    now: Date,
  ): Promise<VideoRewardSettingsRow | null> {
    try {
      const rows: VideoRewardSettingsRow[] = await manager.query(
        `SELECT id,
                version,
                status,
                enabled,
                coin_per_view,
                min_watch_seconds,
                max_coin_per_day,
                repeat_reward_allowed,
                effective_at,
                updated_by_admin_id,
                change_reason,
                audit_metadata,
                created_at,
                updated_at
           FROM video_reward_settings
          WHERE effective_at <= $1
          ORDER BY version DESC, id DESC
          LIMIT 1`,
        [now],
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
   * Tạo mới một phiên bản cấu hình `video_reward_settings` với `status = 'ACTIVE'`.
   */
  async insertVideoRewardSettingsVersion(
    manager: EntityManager,
    input: InsertVideoRewardSettingsInput,
  ): Promise<VideoRewardSettingsRow> {
    const rows: VideoRewardSettingsRow[] = await manager.query(
      `INSERT INTO video_reward_settings (
         version,
         status,
         enabled,
         coin_per_view,
         min_watch_seconds,
         max_coin_per_day,
         repeat_reward_allowed,
         effective_at,
         updated_by_admin_id,
         change_reason,
         audit_metadata,
         created_at,
         updated_at
       )
       VALUES (
         $1, 'ACTIVE', $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $11
       )
       RETURNING id,
                 version,
                 status,
                 enabled,
                 coin_per_view,
                 min_watch_seconds,
                 max_coin_per_day,
                 repeat_reward_allowed,
                 effective_at,
                 updated_by_admin_id,
                 change_reason,
                 audit_metadata,
                 created_at,
                 updated_at`,
      [
        input.version,
        input.enabled,
        input.coinPerView,
        input.minWatchSeconds,
        input.maxCoinPerDay,
        input.repeatRewardAllowed,
        input.effectiveAt,
        input.updatedByAdminId,
        input.changeReason,
        JSON.stringify(input.auditMetadata),
        input.now,
      ],
    );
    return rows[0];
  }

  /**
   * Lấy danh sách video thưởng đang `PUBLISHED` (và chưa bị soft-delete) cho User Feed theo `LIMIT / OFFSET` cursor.
   * Luôn lấy `limit + 1` dòng để xác định `hasMore` và `nextCursor`.
   */
  async findPublishedRewardVideosByCursor(
    manager: EntityManager,
    input: { offset: number; limit: number },
  ): Promise<RewardVideoRow[]> {
    const fetchLimit = Math.max(1, input.limit) + 1;
    const offset = Math.max(0, input.offset);
    try {
      const rows: RewardVideoRow[] = await manager.query(
        `SELECT rv.id,
                rv.title,
                rv.description,
                rv.video_url,
                rv.thumbnail_url,
                rv.duration_seconds,
                rv.aspect_ratio,
                rv.display_order,
                rv.reward_coin,
                rv.cloudinary_public_id,
                rv.status,
                rv.version,
                rv.created_by_admin_id,
                rv.updated_by_admin_id,
                rv.published_at,
                rv.paused_at,
                rv.unpublished_at,
                rv.deleted_at,
                rv.audit_metadata,
                rv.created_at,
                rv.updated_at
           FROM reward_video rv
          WHERE rv.status = 'PUBLISHED'
            AND rv.deleted_at IS NULL
          ORDER BY rv.display_order ASC, rv.created_at DESC, rv.id DESC
          LIMIT $1 OFFSET $2`,
        [fetchLimit, offset],
      );
      return rows;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      return manager.query(
        `SELECT rv.id,
                rv.title,
                rv.description,
                rv.video_url,
                rv.thumbnail_url,
                rv.duration_seconds,
                rv.aspect_ratio,
                rv.display_order,
                rv.status,
                rv.version,
                rv.created_by_admin_id,
                rv.updated_by_admin_id,
                rv.published_at,
                rv.paused_at,
                rv.unpublished_at,
                rv.audit_metadata,
                rv.created_at,
                rv.updated_at
           FROM reward_video rv
          WHERE rv.status = 'PUBLISHED'
          ORDER BY rv.display_order ASC, rv.created_at DESC, rv.id DESC
          LIMIT $1 OFFSET $2`,
        [fetchLimit, offset],
      );
    }
  }

  /**
   * Đọc bản ghi `reward_video` theo `videoId` (không khóa, bỏ qua dòng đã soft-delete).
   */
  async findRewardVideoById(
    manager: EntityManager,
    videoId: string,
  ): Promise<RewardVideoRow | null> {
    try {
      const rows: RewardVideoRow[] = await manager.query(
        `SELECT id,
                title,
                description,
                video_url,
                thumbnail_url,
                duration_seconds,
                aspect_ratio,
                display_order,
                reward_coin,
                cloudinary_public_id,
                status,
                version,
                created_by_admin_id,
                updated_by_admin_id,
                published_at,
                paused_at,
                unpublished_at,
                deleted_at,
                audit_metadata,
                created_at,
                updated_at
           FROM reward_video
          WHERE id = $1
            AND deleted_at IS NULL`,
        [videoId],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: RewardVideoRow[] = await manager.query(
        `SELECT id,
                title,
                description,
                video_url,
                thumbnail_url,
                duration_seconds,
                aspect_ratio,
                display_order,
                status,
                version,
                created_by_admin_id,
                updated_by_admin_id,
                published_at,
                paused_at,
                unpublished_at,
                audit_metadata,
                created_at,
                updated_at
           FROM reward_video
          WHERE id = $1`,
        [videoId],
      );
      return rows[0] ?? null;
    }
  }

  /**
   * Tạo phiên xem video thưởng (`reward_video_session`) kèm snapshot cấu hình và video bất biến.
   */
  async insertRewardVideoSession(
    manager: EntityManager,
    input: InsertRewardVideoSessionInput,
  ): Promise<RewardVideoSessionRow> {
    const rows: RewardVideoSessionRow[] = await manager.query(
      `INSERT INTO reward_video_session (
         id,
         user_id,
         video_id,
         watch_date,
         settings_version,
         video_version,
         reward_snapshot,
         started_at,
         last_heartbeat_at,
         watched_seconds,
         completed_at,
         status,
         is_rewarded,
         coins_rewarded,
         reward_ledger_id,
         idempotency_key,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7::jsonb, $8, NULL, 0, NULL, 'STARTED', FALSE, 0, NULL, NULL, $8, $8
       )
       RETURNING id,
                 user_id,
                 video_id,
                 to_char(watch_date, 'YYYY-MM-DD') AS watch_date,
                 settings_version,
                 video_version,
                 reward_snapshot,
                 started_at,
                 last_heartbeat_at,
                 watched_seconds,
                 completed_at,
                 status,
                 is_rewarded,
                 coins_rewarded,
                 reward_ledger_id,
                 idempotency_key,
                 created_at,
                 updated_at`,
      [
        input.id,
        input.userId,
        input.videoId,
        input.watchDate,
        input.settingsVersion,
        input.videoVersion,
        JSON.stringify(input.rewardSnapshot),
        input.startedAt,
      ],
    );
    return rows[0];
  }

  /**
   * Đọc và khóa dòng `reward_video_session` (`FOR UPDATE`).
   */
  async findRewardVideoSessionByIdForUpdate(
    manager: EntityManager,
    sessionId: string,
  ): Promise<RewardVideoSessionRow | null> {
    const rows: RewardVideoSessionRow[] = await manager.query(
      `SELECT id,
              user_id,
              video_id,
              to_char(watch_date, 'YYYY-MM-DD') AS watch_date,
              settings_version,
              video_version,
              reward_snapshot,
              started_at,
              last_heartbeat_at,
              watched_seconds,
              completed_at,
              status,
              is_rewarded,
              coins_rewarded,
              reward_ledger_id,
              idempotency_key,
              created_at,
              updated_at
         FROM reward_video_session
        WHERE id = $1
          FOR UPDATE`,
      [sessionId],
    );
    return rows[0] ?? null;
  }

  /**
   * Cập nhật tiến độ xem video (`watched_seconds`, `last_heartbeat_at`, `reward_snapshot`) khi nhận heartbeat.
   */
  async updateRewardVideoSessionHeartbeat(
    manager: EntityManager,
    input: UpdateRewardVideoSessionHeartbeatInput,
  ): Promise<RewardVideoSessionRow | null> {
    const rows = await this.queryReturning<RewardVideoSessionRow>(
      manager,
      `UPDATE reward_video_session
          SET watched_seconds = $2,
              last_heartbeat_at = $3,
              reward_snapshot = $4::jsonb,
              updated_at = $3
        WHERE id = $1
          AND is_rewarded = FALSE
      RETURNING id,
                user_id,
                video_id,
                to_char(watch_date, 'YYYY-MM-DD') AS watch_date,
                settings_version,
                video_version,
                reward_snapshot,
                started_at,
                last_heartbeat_at,
                watched_seconds,
                completed_at,
                status,
                is_rewarded,
                coins_rewarded,
                reward_ledger_id,
                idempotency_key,
                created_at,
                updated_at`,
      [
        input.id,
        input.watchedSeconds,
        input.lastHeartbeatAt,
        JSON.stringify(input.rewardSnapshot),
      ],
    );
    return rows[0] ?? null;
  }

  /**
   * Đánh dấu `reward_video_session` đã hoàn thành và nhận thưởng nguyên tử (`WHERE id = $1 AND is_rewarded = FALSE`).
   */
  async markRewardVideoSessionRewarded(
    manager: EntityManager,
    input: MarkRewardVideoSessionRewardedInput,
  ): Promise<boolean> {
    const rows = await this.queryReturning<{ id: string }>(
      manager,
      `UPDATE reward_video_session
          SET status = 'COMPLETED',
              is_rewarded = TRUE,
              coins_rewarded = $2,
              reward_ledger_id = $3,
              idempotency_key = $4,
              completed_at = $5,
              updated_at = $5
        WHERE id = $1
          AND is_rewarded = FALSE
      RETURNING id`,
      [
        input.id,
        input.coinsRewarded,
        input.rewardLedgerId,
        input.idempotencyKey,
        input.completedAt,
      ],
    );
    return rows.length > 0;
  }

  /**
   * Thống kê tổng số Coin đã nhận từ xem video trong ngày (`watchDate`, múi giờ `Asia/Ho_Chi_Minh`),
   * số phiên đã nhận thưởng hôm nay, và kiểm tra xem `videoId` đã được nhận thưởng trong ngày `watchDate` chưa
   * (1 tài khoản nhận xu tối đa 1 lần / 1 ngày cho mỗi `videoId`, sang ngày mới có thể xem lại và nhận xu).
   */
  async getVideoRewardDailyQuotaStats(
    manager: EntityManager,
    userId: number,
    videoId: string | null,
    watchDate: string,
  ): Promise<{
    earnedToday: number;
    rewardedSessionsToday: number;
    alreadyRewardedForVideo: boolean;
    alreadyRewardedForVideoToday: boolean;
  }> {
    const rows: Array<{
      earned_today: number | string | null;
      rewarded_sessions_today: number | string | null;
      video_rewarded_today_count?: number | string | null;
    }> = await manager.query(
      `SELECT
         COALESCE((
           SELECT SUM(rvs.coins_rewarded)::int
             FROM reward_video_session rvs
            WHERE rvs.user_id = $1
              AND rvs.watch_date = $3
              AND rvs.is_rewarded = TRUE
         ), 0) AS earned_today,
         (
           SELECT COUNT(*)::int
             FROM reward_video_session rvs
            WHERE rvs.user_id = $1
              AND rvs.watch_date = $3
              AND rvs.is_rewarded = TRUE
         ) AS rewarded_sessions_today,
         (
           SELECT COUNT(*)::int
             FROM reward_video_session rvs
            WHERE rvs.user_id = $1
              AND ($2::uuid IS NOT NULL AND rvs.video_id = $2::uuid)
              AND rvs.watch_date = $3
              AND rvs.is_rewarded = TRUE
         ) AS video_rewarded_today_count`,
      [userId, videoId, watchDate],
    );

    const earnedToday = Math.max(0, Number(rows[0]?.earned_today ?? 0));
    const rewardedSessionsToday = Math.max(
      0,
      Number(rows[0]?.rewarded_sessions_today ?? 0),
    );
    const videoRewardedTodayCount = Math.max(
      0,
      Number(rows[0]?.video_rewarded_today_count ?? 0),
    );
    const alreadyRewardedToday = videoRewardedTodayCount > 0;

    return {
      earnedToday,
      rewardedSessionsToday,
      alreadyRewardedForVideo: alreadyRewardedToday,
      alreadyRewardedForVideoToday: alreadyRewardedToday,
    };
  }

  /**
   * Tra cứu tập `videoId` mà `userId` đã nhận thưởng trong ngày `watchDate` (`is_rewarded = TRUE`)
   * để gắn cờ `alreadyRewarded` trên `GET /api/v1/videos/feed` (sang ngày mới tự động mở khóa lại).
   */
  async findRewardedVideoIdsForUser(
    manager: EntityManager,
    userId: number,
    watchDate: string,
    videoIds: string[],
  ): Promise<Set<string>> {
    if (!Number.isInteger(userId) || userId <= 0 || videoIds.length === 0) {
      return new Set<string>();
    }
    const placeholders = videoIds
      .map((_, idx) => `$${idx + 3}::uuid`)
      .join(', ');
    const rows: Array<{ video_id: string }> = await manager.query(
      `SELECT DISTINCT rvs.video_id::text AS video_id
         FROM reward_video_session rvs
        WHERE rvs.user_id = $1
          AND rvs.watch_date = $2
          AND rvs.is_rewarded = TRUE
          AND rvs.video_id IN (${placeholders})`,
      [userId, watchDate, ...videoIds],
    );
    return new Set(rows.map((row) => String(row.video_id)));
  }

  /**
   * Đọc phiên bản cấu hình thưởng giới thiệu đang `ACTIVE`.
   */
  async findActiveReferralRewardConfig(
    manager: EntityManager,
  ): Promise<ReferralRewardConfigRow | null> {
    const rows: ReferralRewardConfigRow[] = await manager.query(
      `SELECT id,
              version,
              status,
              enabled,
              eligible_stage,
              referrer_reward_coin,
              referee_reward_coin,
              effective_at,
              updated_by_admin_id,
              change_reason,
              audit_metadata,
              created_at,
              updated_at
         FROM referral_reward_config
        WHERE status = 'ACTIVE'
        ORDER BY version DESC
        LIMIT 1`,
    );
    return rows[0] ?? null;
  }

  /**
   * Tra cứu mã giới thiệu theo `userId`.
   */
  async findReferralCodeByUserId(
    manager: EntityManager,
    userId: number,
  ): Promise<ReferralCodeMappingRow | null> {
    const rows: ReferralCodeMappingRow[] = await manager.query(
      `SELECT user_id,
              referral_code,
              is_active,
              created_at,
              updated_at
         FROM referral_code_mapping
        WHERE user_id = $1`,
      [userId],
    );
    return rows[0] ?? null;
  }

  /**
   * Tra cứu mã giới thiệu theo `referralCode` (chữ hoa).
   */
  async findReferralCodeByCode(
    manager: EntityManager,
    referralCode: string,
  ): Promise<ReferralCodeMappingRow | null> {
    const rows: ReferralCodeMappingRow[] = await manager.query(
      `SELECT user_id,
              referral_code,
              is_active,
              created_at,
              updated_at
         FROM referral_code_mapping
        WHERE referral_code = $1`,
      [referralCode],
    );
    return rows[0] ?? null;
  }

  /**
   * Khởi tạo hoặc đọc lại mã giới thiệu an toàn cho `userId` (`ON CONFLICT (user_id) DO NOTHING`).
   */
  async upsertReferralCodeMapping(
    manager: EntityManager,
    input: { userId: number; referralCode: string; now: Date },
  ): Promise<ReferralCodeMappingRow> {
    const rows: ReferralCodeMappingRow[] = await manager.query(
      `INSERT INTO referral_code_mapping (
         user_id,
         referral_code,
         is_active,
         created_at,
         updated_at
       )
       VALUES ($1, $2, TRUE, $3, $3)
       ON CONFLICT (user_id) DO UPDATE
         SET updated_at = referral_code_mapping.updated_at
       RETURNING user_id,
                 referral_code,
                 is_active,
                 created_at,
                 updated_at`,
      [input.userId, input.referralCode, input.now],
    );
    return rows[0];
  }

  /**
   * Tìm toàn bộ các bản ghi giới thiệu của `referredUserId` (để kiểm tra đã áp mã và người giới thiệu gốc).
   */
  async findReferralRecordsByReferredUserId(
    manager: EntityManager,
    referredUserId: number,
  ): Promise<ReferralRewardRecordRow[]> {
    const rows: ReferralRewardRecordRow[] = await manager.query(
      `SELECT id,
              referrer_user_id,
              referred_user_id,
              referral_code,
              reward_stage,
              event_id,
              source_service,
              config_version,
              reward_snapshot,
              status,
              referrer_coins_rewarded,
              referee_coins_rewarded,
              referrer_ledger_id,
              referee_ledger_id,
              idempotency_key,
              qualified_at,
              rewarded_at,
              created_at,
              updated_at
         FROM referral_reward_record
        WHERE referred_user_id = $1
        ORDER BY created_at ASC`,
      [referredUserId],
    );
    return rows;
  }

  /**
   * Tìm bản ghi giới thiệu theo `eventId` bất biến.
   */
  async findReferralRecordByEventId(
    manager: EntityManager,
    eventId: string,
  ): Promise<ReferralRewardRecordRow | null> {
    const rows: ReferralRewardRecordRow[] = await manager.query(
      `SELECT id,
              referrer_user_id,
              referred_user_id,
              referral_code,
              reward_stage,
              event_id,
              source_service,
              config_version,
              reward_snapshot,
              status,
              referrer_coins_rewarded,
              referee_coins_rewarded,
              referrer_ledger_id,
              referee_ledger_id,
              idempotency_key,
              qualified_at,
              rewarded_at,
              created_at,
              updated_at
         FROM referral_reward_record
        WHERE event_id = $1`,
      [eventId],
    );
    return rows[0] ?? null;
  }

  /**
   * Tìm và khóa dòng bản ghi giới thiệu theo cặp `(referredUserId, rewardStage)`.
   */
  async findReferralRecordByReferredAndStageForUpdate(
    manager: EntityManager,
    referredUserId: number,
    rewardStage: string,
  ): Promise<ReferralRewardRecordRow | null> {
    const rows: ReferralRewardRecordRow[] = await manager.query(
      `SELECT id,
              referrer_user_id,
              referred_user_id,
              referral_code,
              reward_stage,
              event_id,
              source_service,
              config_version,
              reward_snapshot,
              status,
              referrer_coins_rewarded,
              referee_coins_rewarded,
              referrer_ledger_id,
              referee_ledger_id,
              idempotency_key,
              qualified_at,
              rewarded_at,
              created_at,
              updated_at
         FROM referral_reward_record
        WHERE referred_user_id = $1
          AND reward_stage = $2
          FOR UPDATE`,
      [referredUserId, rewardStage],
    );
    return rows[0] ?? null;
  }

  /**
   * Thêm mới bản ghi `referral_reward_record`.
   */
  async insertReferralRewardRecord(
    manager: EntityManager,
    input: InsertReferralRewardRecordInput,
  ): Promise<ReferralRewardRecordRow> {
    const rows: ReferralRewardRecordRow[] = await manager.query(
      `INSERT INTO referral_reward_record (
         id,
         referrer_user_id,
         referred_user_id,
         referral_code,
         reward_stage,
         event_id,
         source_service,
         config_version,
         reward_snapshot,
         status,
         referrer_coins_rewarded,
         referee_coins_rewarded,
         referrer_ledger_id,
         referee_ledger_id,
         idempotency_key,
         qualified_at,
         rewarded_at,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17, $18, $18
       )
       RETURNING id,
                 referrer_user_id,
                 referred_user_id,
                 referral_code,
                 reward_stage,
                 event_id,
                 source_service,
                 config_version,
                 reward_snapshot,
                 status,
                 referrer_coins_rewarded,
                 referee_coins_rewarded,
                 referrer_ledger_id,
                 referee_ledger_id,
                 idempotency_key,
                 qualified_at,
                 rewarded_at,
                 created_at,
                 updated_at`,
      [
        input.id,
        input.referrerUserId,
        input.referredUserId,
        input.referralCode,
        input.rewardStage,
        input.eventId,
        input.sourceService,
        input.configVersion,
        JSON.stringify(input.rewardSnapshot),
        input.status,
        input.referrerCoinsRewarded,
        input.refereeCoinsRewarded,
        input.referrerLedgerId,
        input.refereeLedgerId,
        input.idempotencyKey,
        input.qualifiedAt,
        input.rewardedAt,
        input.now,
      ],
    );
    return rows[0];
  }

  /**
   * Thống kê tổng quan giới thiệu cho `GET /api/v1/referrals/me`.
   */
  async getReferralSummaryStats(
    manager: EntityManager,
    userId: number,
  ): Promise<{
    totalInvitedCount: number;
    rewardedInvitedCount: number;
    pendingInvitedCount: number;
    totalCoinsEarnedFromReferrals: number;
  }> {
    const rows: Array<{
      total_invited_count: number | string | null;
      rewarded_invited_count: number | string | null;
      pending_invited_count: number | string | null;
      total_coins_earned: number | string | null;
    }> = await manager.query(
      `SELECT
         (
           SELECT COUNT(DISTINCT rrr.referred_user_id)::int
             FROM referral_reward_record rrr
            WHERE rrr.referrer_user_id = $1
         ) AS total_invited_count,
         (
           SELECT COUNT(DISTINCT rrr.referred_user_id)::int
             FROM referral_reward_record rrr
            WHERE rrr.referrer_user_id = $1
              AND rrr.status = 'REWARDED'
         ) AS rewarded_invited_count,
         (
           SELECT COUNT(DISTINCT rrr.referred_user_id)::int
             FROM referral_reward_record rrr
            WHERE rrr.referrer_user_id = $1
              AND rrr.status IN ('PENDING_ELIGIBILITY', 'POLICY_BLOCKED')
              AND NOT EXISTS (
                SELECT 1
                  FROM referral_reward_record r2
                 WHERE r2.referrer_user_id = $1
                   AND r2.referred_user_id = rrr.referred_user_id
                   AND r2.status = 'REWARDED'
              )
         ) AS pending_invited_count,
         COALESCE((
           SELECT SUM(rrr.referrer_coins_rewarded)::int
             FROM referral_reward_record rrr
            WHERE rrr.referrer_user_id = $1
              AND rrr.status = 'REWARDED'
         ), 0) + COALESCE((
           SELECT SUM(rrr.referee_coins_rewarded)::int
             FROM referral_reward_record rrr
            WHERE rrr.referred_user_id = $1
              AND rrr.status = 'REWARDED'
         ), 0) AS total_coins_earned`,
      [userId],
    );

    return {
      totalInvitedCount: Math.max(0, Number(rows[0]?.total_invited_count ?? 0)),
      rewardedInvitedCount: Math.max(
        0,
        Number(rows[0]?.rewarded_invited_count ?? 0),
      ),
      pendingInvitedCount: Math.max(
        0,
        Number(rows[0]?.pending_invited_count ?? 0),
      ),
      totalCoinsEarnedFromReferrals: Math.max(
        0,
        Number(rows[0]?.total_coins_earned ?? 0),
      ),
    };
  }

  /**
   * Danh sách lịch sử giới thiệu có phân trang cho `GET /api/v1/referrals/history`.
   */
  async findReferralHistoryPage(
    manager: EntityManager,
    input: {
      userId: number;
      page: number;
      limit: number;
      status?: string;
    },
  ): Promise<{ rows: ReferralRewardRecordRow[]; total: number }> {
    const offset = (Math.max(1, input.page) - 1) * Math.max(1, input.limit);
    const statusParam = input.status ?? null;

    const countRows: Array<{ total: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS total
         FROM referral_reward_record rrr
        WHERE (rrr.referrer_user_id = $1 OR rrr.referred_user_id = $1)
          AND ($2::varchar IS NULL OR rrr.status = $2::varchar)`,
      [input.userId, statusParam],
    );

    const rows: ReferralRewardRecordRow[] = await manager.query(
      `SELECT rrr.id,
              rrr.referrer_user_id,
              rrr.referred_user_id,
              rrr.referral_code,
              rrr.reward_stage,
              rrr.event_id,
              rrr.source_service,
              rrr.config_version,
              rrr.reward_snapshot,
              rrr.status,
              rrr.referrer_coins_rewarded,
              rrr.referee_coins_rewarded,
              rrr.referrer_ledger_id,
              rrr.referee_ledger_id,
              rrr.idempotency_key,
              rrr.qualified_at,
              rrr.rewarded_at,
              rrr.created_at,
              rrr.updated_at
         FROM referral_reward_record rrr
        WHERE (rrr.referrer_user_id = $1 OR rrr.referred_user_id = $1)
          AND ($2::varchar IS NULL OR rrr.status = $2::varchar)
        ORDER BY rrr.created_at DESC, rrr.id DESC
        LIMIT $3 OFFSET $4`,
      [input.userId, statusParam, input.limit, offset],
    );

    return {
      rows,
      total: Math.max(0, Number(countRows[0]?.total ?? 0)),
    };
  }

  /**
   * Đọc phiên bản quy tắc tỷ giá quy đổi Coin -> VNĐ (`coin_conversion_rule`) đang `ACTIVE`.
   * Nếu bảng chưa được migrate (`42P01`), trả `null` để service fallback an toàn.
   */
  async findActiveCoinConversionRule(
    manager: EntityManager,
  ): Promise<CoinConversionRuleRow | null> {
    try {
      const rows: CoinConversionRuleRow[] = await manager.query(
        `SELECT id,
                version,
                status,
                enabled,
                withdrawable_policy_enabled,
                allowed_withdrawable_sources,
                coin_unit,
                vnd_unit,
                rounding_mode,
                min_coin_amount,
                max_coin_amount,
                fee_type,
                flat_fee_vnd,
                fee_bps,
                min_net_vnd,
                quote_ttl_seconds,
                auto_reject_enabled,
                pending_auto_reject_after_hours,
                effective_at,
                expires_at,
                updated_by_admin_id,
                change_reason,
                audit_metadata,
                created_at,
                updated_at
           FROM coin_conversion_rule
          WHERE status = 'ACTIVE'
          ORDER BY version DESC
          LIMIT 1`,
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
   * Tính tổng số Coin được cộng từ các nguồn `allowedSources` đã được phê duyệt rút tiền.
   */
  async sumWithdrawableCoinCreditsBySources(
    manager: EntityManager,
    userId: number,
    allowedSources: string[],
  ): Promise<number> {
    if (allowedSources.length === 0) {
      return 0;
    }
    const rows: Array<{ eligible_credits: number | string | null }> =
      await manager.query(
        `SELECT COALESCE(SUM(cl.amount), 0)::bigint AS eligible_credits
           FROM coin_ledger cl
          WHERE cl.user_id = $1
            AND cl.amount > 0
            AND cl.reason_code = ANY($2::varchar[])`,
        [userId, allowedSources],
      );
    return Math.max(0, Number(rows[0]?.eligible_credits ?? 0));
  }

  /**
   * Tra cứu báo giá quy đổi theo `quoteId` (`id`).
   */
  async findCoinConversionQuoteById(
    manager: EntityManager,
    quoteId: string,
  ): Promise<CoinConversionQuoteRow | null> {
    const rows: CoinConversionQuoteRow[] = await manager.query(
      `SELECT id,
              user_id,
              rate_version,
              coin_amount,
              coin_unit,
              vnd_unit,
              rounding_mode,
              gross_vnd,
              fee_vnd,
              net_vnd,
              withdrawable_eligible,
              withdrawable_coin_balance,
              rule_effective_at,
              rule_snapshot,
              status,
              idempotency_key,
              request_fingerprint,
              used_at,
              used_by_withdrawal_id,
              expires_at,
              created_at,
              updated_at
         FROM coin_conversion_quote
        WHERE id = $1
        LIMIT 1`,
      [quoteId],
    );
    return rows[0] ?? null;
  }

  /**
   * Tra cứu báo giá quy đổi theo `(user_id, idempotency_key)` để đảm bảo cô lập chủ sở hữu và chống tạo trùng.
   */
  async findCoinConversionQuoteByUserAndIdempotencyKey(
    manager: EntityManager,
    userId: number,
    idempotencyKey: string,
  ): Promise<CoinConversionQuoteRow | null> {
    const rows: CoinConversionQuoteRow[] = await manager.query(
      `SELECT id,
              user_id,
              rate_version,
              coin_amount,
              coin_unit,
              vnd_unit,
              rounding_mode,
              gross_vnd,
              fee_vnd,
              net_vnd,
              withdrawable_eligible,
              withdrawable_coin_balance,
              rule_effective_at,
              rule_snapshot,
              status,
              idempotency_key,
              request_fingerprint,
              used_at,
              used_by_withdrawal_id,
              expires_at,
              created_at,
              updated_at
         FROM coin_conversion_quote
        WHERE user_id = $1
          AND idempotency_key = $2
        LIMIT 1`,
      [userId, idempotencyKey],
    );
    return rows[0] ?? null;
  }

  /**
   * Lưu báo giá quy đổi mới vào `coin_conversion_quote` (KHÔNG khóa Coin trong `user_wallet`).
   */
  async insertCoinConversionQuote(
    manager: EntityManager,
    input: InsertCoinConversionQuoteInput,
  ): Promise<CoinConversionQuoteRow> {
    const rows: CoinConversionQuoteRow[] = await manager.query(
      `INSERT INTO coin_conversion_quote (
         id,
         user_id,
         rate_version,
         coin_amount,
         coin_unit,
         vnd_unit,
         rounding_mode,
         gross_vnd,
         fee_vnd,
         net_vnd,
         withdrawable_eligible,
         withdrawable_coin_balance,
         rule_effective_at,
         rule_snapshot,
         status,
         idempotency_key,
         request_fingerprint,
         used_at,
         used_by_withdrawal_id,
         expires_at,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15, $16, $17, NULL, NULL, $18, $19, $19
       )
       RETURNING id,
                 user_id,
                 rate_version,
                 coin_amount,
                 coin_unit,
                 vnd_unit,
                 rounding_mode,
                 gross_vnd,
                 fee_vnd,
                 net_vnd,
                 withdrawable_eligible,
                 withdrawable_coin_balance,
                 rule_effective_at,
                 rule_snapshot,
                 status,
                 idempotency_key,
                 request_fingerprint,
                 used_at,
                 used_by_withdrawal_id,
                 expires_at,
                 created_at,
                 updated_at`,
      [
        input.id,
        input.userId,
        input.rateVersion,
        input.coinAmount,
        input.coinUnit,
        input.vndUnit,
        input.roundingMode,
        input.grossVnd,
        input.feeVnd,
        input.netVnd,
        input.withdrawableEligible,
        input.withdrawableCoinBalance,
        input.ruleEffectiveAt,
        JSON.stringify(input.ruleSnapshot),
        input.status,
        input.idempotencyKey,
        input.requestFingerprint,
        input.expiresAt,
        input.now,
      ],
    );
    return rows[0];
  }

  /**
   * Danh sách tài khoản ngân hàng của người dùng (`user_bank_account`).
   */
  async findUserBankAccounts(
    manager: EntityManager,
    userId: number,
    includeDisabled = false,
  ): Promise<UserBankAccountRow[]> {
    const rows: UserBankAccountRow[] = await manager.query(
      `SELECT id,
              user_id,
              bank_bin,
              bank_name,
              account_name,
              account_number_encrypted,
              account_number_hash,
              account_last4,
              masked_account,
              is_verified,
              verification_status,
              verified_at,
              status,
              disabled_at,
              disable_reason,
              idempotency_key,
              audit_metadata,
              created_at,
              updated_at
         FROM user_bank_account
        WHERE user_id = $1
          AND ($2::boolean = TRUE OR disabled_at IS NULL)
        ORDER BY created_at DESC, id DESC`,
      [userId, includeDisabled],
    );
    return rows;
  }

  /**
   * Đếm số tài khoản ngân hàng đang `ACTIVE` (`disabled_at IS NULL`) của người dùng.
   */
  async countActiveUserBankAccounts(
    manager: EntityManager,
    userId: number,
  ): Promise<number> {
    const rows: Array<{ total: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS total
         FROM user_bank_account
        WHERE user_id = $1
          AND disabled_at IS NULL`,
      [userId],
    );
    return Math.max(0, Number(rows[0]?.total ?? 0));
  }

  /**
   * Tra cứu tài khoản ngân hàng theo `id` (`UUID`).
   */
  async findUserBankAccountById(
    manager: EntityManager,
    id: string,
  ): Promise<UserBankAccountRow | null> {
    const rows: UserBankAccountRow[] = await manager.query(
      `SELECT id,
              user_id,
              bank_bin,
              bank_name,
              account_name,
              account_number_encrypted,
              account_number_hash,
              account_last4,
              masked_account,
              is_verified,
              verification_status,
              verified_at,
              status,
              disabled_at,
              disable_reason,
              idempotency_key,
              audit_metadata,
              created_at,
              updated_at
         FROM user_bank_account
        WHERE id = $1
        LIMIT 1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /**
   * Đọc và khóa dòng `user_bank_account` (`FOR UPDATE`).
   */
  async findUserBankAccountByIdForUpdate(
    manager: EntityManager,
    id: string,
  ): Promise<UserBankAccountRow | null> {
    const rows: UserBankAccountRow[] = await manager.query(
      `SELECT id,
              user_id,
              bank_bin,
              bank_name,
              account_name,
              account_number_encrypted,
              account_number_hash,
              account_last4,
              masked_account,
              is_verified,
              verification_status,
              verified_at,
              status,
              disabled_at,
              disable_reason,
              idempotency_key,
              audit_metadata,
              created_at,
              updated_at
         FROM user_bank_account
        WHERE id = $1
          FOR UPDATE`,
      [id],
    );
    return rows[0] ?? null;
  }

  /**
   * Kiểm tra trùng tài khoản ngân hàng đang `ACTIVE` theo `(user_id, bank_bin, account_number_hash)`.
   */
  async findActiveUserBankAccountByDedupe(
    manager: EntityManager,
    userId: number,
    bankBin: string,
    accountNumberHash: string,
  ): Promise<UserBankAccountRow | null> {
    const rows: UserBankAccountRow[] = await manager.query(
      `SELECT id,
              user_id,
              bank_bin,
              bank_name,
              account_name,
              account_number_encrypted,
              account_number_hash,
              account_last4,
              masked_account,
              is_verified,
              verification_status,
              verified_at,
              status,
              disabled_at,
              disable_reason,
              idempotency_key,
              audit_metadata,
              created_at,
              updated_at
         FROM user_bank_account
        WHERE user_id = $1
          AND bank_bin = $2
          AND account_number_hash = $3
          AND disabled_at IS NULL
        LIMIT 1`,
      [userId, bankBin, accountNumberHash],
    );
    return rows[0] ?? null;
  }

  /**
   * Tra cứu tài khoản ngân hàng theo `(user_id, idempotency_key)`.
   */
  async findUserBankAccountByUserAndIdempotencyKey(
    manager: EntityManager,
    userId: number,
    idempotencyKey: string,
  ): Promise<UserBankAccountRow | null> {
    const rows: UserBankAccountRow[] = await manager.query(
      `SELECT id,
              user_id,
              bank_bin,
              bank_name,
              account_name,
              account_number_encrypted,
              account_number_hash,
              account_last4,
              masked_account,
              is_verified,
              verification_status,
              verified_at,
              status,
              disabled_at,
              disable_reason,
              idempotency_key,
              audit_metadata,
              created_at,
              updated_at
         FROM user_bank_account
        WHERE user_id = $1
          AND idempotency_key = $2
        LIMIT 1`,
      [userId, idempotencyKey],
    );
    return rows[0] ?? null;
  }

  /**
   * Thêm mới tài khoản ngân hàng đã mã hóa `AES-256-GCM` (`enc:v1:...`) vào `user_bank_account`.
   */
  async insertUserBankAccount(
    manager: EntityManager,
    input: InsertUserBankAccountInput,
  ): Promise<UserBankAccountRow> {
    const rows: UserBankAccountRow[] = await manager.query(
      `INSERT INTO user_bank_account (
         id,
         user_id,
         bank_bin,
         bank_name,
         account_name,
         account_number_encrypted,
         account_number_hash,
         account_last4,
         masked_account,
         is_verified,
         verification_status,
         verified_at,
         status,
         disabled_at,
         disable_reason,
         idempotency_key,
         audit_metadata,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $13, $14, $15, 'ACTIVE', NULL, NULL, $10, $11::jsonb, $12, $12
       )
       RETURNING id,
                 user_id,
                 bank_bin,
                 bank_name,
                 account_name,
                 account_number_encrypted,
                 account_number_hash,
                 account_last4,
                 masked_account,
                 is_verified,
                 verification_status,
                 verified_at,
                 status,
                 disabled_at,
                 disable_reason,
                 idempotency_key,
                 audit_metadata,
                 created_at,
                 updated_at`,
      [
        input.id,
        input.userId,
        input.bankBin,
        input.bankName,
        input.accountName,
        input.accountNumberEncrypted,
        input.accountNumberHash,
        input.accountLast4,
        input.maskedAccount,
        input.idempotencyKey,
        JSON.stringify(input.auditMetadata),
        input.now,
        Boolean(input.isVerified === true),
        input.verificationStatus ?? 'UNVERIFIED',
        input.verifiedAt ?? null,
      ],
    );
    return rows[0];
  }

  /**
   * Vô hiệu hóa mềm (`soft disable`) tài khoản ngân hàng: đặt `status = 'DISABLED'`, `disabled_at = $3`,
   * tuyệt đối KHÔNG xóa dòng vật lý để bảo toàn bằng chứng đối soát cho các lệnh rút tiền lịch sử.
   */
  async softDisableUserBankAccount(
    manager: EntityManager,
    input: {
      id: string;
      userId: number;
      disableReason: string | null;
      now: Date;
    },
  ): Promise<UserBankAccountRow | null> {
    const rows = await this.queryReturning<UserBankAccountRow>(
      manager,
      `UPDATE user_bank_account
          SET status = 'DISABLED',
              disabled_at = COALESCE(disabled_at, $3),
              disable_reason = COALESCE($4, disable_reason),
              updated_at = $3
        WHERE id = $1
          AND user_id = $2
      RETURNING id,
                user_id,
                bank_bin,
                bank_name,
                account_name,
                account_number_encrypted,
                account_number_hash,
                account_last4,
                masked_account,
                is_verified,
                verification_status,
                verified_at,
                status,
                disabled_at,
                disable_reason,
                idempotency_key,
                audit_metadata,
                created_at,
                updated_at`,
      [input.id, input.userId, input.now, input.disableReason],
    );
    return rows[0] ?? null;
  }

  /**
   * Đếm số yêu cầu rút tiền đang trong tiến trình xử lý (`PENDING`, `APPROVED`, `PROCESSING_PAYOUT`)
   * tham chiếu tới tài khoản ngân hàng này để chặn xóa vĩnh viễn khi đang có giao dịch chi hộ dở dang.
   */
  async countActiveWithdrawalsForBankAccount(
    manager: EntityManager,
    input: { bankAccountId: string; userId: number },
  ): Promise<number> {
    const rows = (await manager.query(
      `SELECT COUNT(*)::int AS cnt
         FROM coin_withdrawal_request
        WHERE bank_account_id = $1
          AND user_id = $2
          AND status IN ('PENDING', 'APPROVED', 'PROCESSING_PAYOUT')`,
      [input.bankAccountId, input.userId],
    )) as Array<{ cnt: string | number }>;
    return Number(rows[0]?.cnt ?? 0);
  }

  /**
   * Xóa vĩnh viễn bản ghi tài khoản ngân hàng thuộc chính chủ sở hữu khỏi `user_bank_account`.
   * Lưu ý: mọi snapshot đối soát lịch sử đã được lưu bất biến trong `coin_withdrawal_request.bank_account_snapshot`.
   */
  async hardDeleteUserBankAccount(
    manager: EntityManager,
    input: {
      id: string;
      userId: number;
    },
  ): Promise<UserBankAccountRow | null> {
    const rows = await this.queryReturning<UserBankAccountRow>(
      manager,
      `DELETE FROM user_bank_account
        WHERE id = $1
          AND user_id = $2
      RETURNING id,
                user_id,
                bank_bin,
                bank_name,
                account_name,
                account_number_encrypted,
                account_number_hash,
                account_last4,
                masked_account,
                is_verified,
                verification_status,
                verified_at,
                status,
                disabled_at,
                disable_reason,
                idempotency_key,
                audit_metadata,
                created_at,
                updated_at`,
      [input.id, input.userId],
    );
    return rows[0] ?? null;
  }

  /**
   * Cập nhật kết quả xác minh chủ tài khoản ngân hàng từ nhà cung cấp (`VERIFIED` hoặc `FAILED`)
   * và gộp vết kiểm toán không chứa số tài khoản rõ vào `audit_metadata`.
   */
  async updateUserBankAccountVerification(
    manager: EntityManager,
    input: {
      id: string;
      userId: number;
      isVerified: boolean;
      verificationStatus:
        | 'UNVERIFIED'
        | 'PENDING_PROVIDER'
        | 'VERIFIED'
        | 'FAILED';
      verifiedAt: Date | null;
      auditMetadataPatch: Record<string, unknown>;
      now: Date;
    },
  ): Promise<UserBankAccountRow | null> {
    const rows = await this.queryReturning<UserBankAccountRow>(
      manager,
      `UPDATE user_bank_account
          SET is_verified = $3,
              verification_status = $4,
              verified_at = $5,
              audit_metadata = COALESCE(audit_metadata, '{}'::jsonb) || $6::jsonb,
              updated_at = $7
        WHERE id = $1
          AND user_id = $2
          AND status = 'ACTIVE'
          AND disabled_at IS NULL
      RETURNING id,
                user_id,
                bank_bin,
                bank_name,
                account_name,
                account_number_encrypted,
                account_number_hash,
                account_last4,
                masked_account,
                is_verified,
                verification_status,
                verified_at,
                status,
                disabled_at,
                disable_reason,
                idempotency_key,
                audit_metadata,
                created_at,
                updated_at`,
      [
        input.id,
        input.userId,
        input.isVerified,
        input.verificationStatus,
        input.verifiedAt,
        JSON.stringify(input.auditMetadataPatch),
        input.now,
      ],
    );
    return rows[0] ?? null;
  }

  /**
   * Đọc và khóa dòng `coin_conversion_quote` (`FOR UPDATE`) khi tạo lệnh rút tiền.
   */
  async findCoinConversionQuoteByIdForUpdate(
    manager: EntityManager,
    quoteId: string,
  ): Promise<CoinConversionQuoteRow | null> {
    const rows: CoinConversionQuoteRow[] = await manager.query(
      `SELECT id,
              user_id,
              rate_version,
              coin_amount,
              coin_unit,
              vnd_unit,
              rounding_mode,
              gross_vnd,
              fee_vnd,
              net_vnd,
              withdrawable_eligible,
              withdrawable_coin_balance,
              rule_effective_at,
              rule_snapshot,
              status,
              idempotency_key,
              request_fingerprint,
              used_at,
              used_by_withdrawal_id,
              expires_at,
              created_at,
              updated_at
         FROM coin_conversion_quote
        WHERE id = $1
          FOR UPDATE`,
      [quoteId],
    );
    return rows[0] ?? null;
  }

  /**
   * Đánh dấu báo giá quy đổi đã được sử dụng (`status = 'USED'`) bởi lệnh rút tiền `withdrawalId`.
   */
  async markCoinConversionQuoteUsed(
    manager: EntityManager,
    input: {
      quoteId: string;
      withdrawalId: string;
      now: Date;
    },
  ): Promise<CoinConversionQuoteRow | null> {
    const rows = await this.queryReturning<CoinConversionQuoteRow>(
      manager,
      `UPDATE coin_conversion_quote
          SET status = 'USED',
              used_at = $2,
              used_by_withdrawal_id = $3,
              updated_at = $2
        WHERE id = $1
          AND status = 'ACTIVE'
      RETURNING id,
                user_id,
                rate_version,
                coin_amount,
                coin_unit,
                vnd_unit,
                rounding_mode,
                gross_vnd,
                fee_vnd,
                net_vnd,
                withdrawable_eligible,
                withdrawable_coin_balance,
                rule_effective_at,
                rule_snapshot,
                status,
                idempotency_key,
                request_fingerprint,
                used_at,
                used_by_withdrawal_id,
                expires_at,
                created_at,
                updated_at`,
      [input.quoteId, input.now, input.withdrawalId],
    );
    return rows[0] ?? null;
  }

  /**
   * Khóa số lượng Coin (`available_coin -> locked_coin`) nguyên tử trên `user_wallet` và tạo bản ghi
   * giữ chỗ `coin_reservation` (`status = 'ACTIVE'`, `purpose = 'COIN_WITHDRAWAL'`).
   * Tuyệt đối KHÔNG ghi `coin_ledger` với `amount = 0`.
   */
  async lockWalletCoinsForWithdrawal(
    manager: EntityManager,
    input: {
      reservationId: string;
      userId: number;
      coinAmount: number;
      withdrawalId: string;
      idempotencyKey: string;
      requestFingerprint: string;
      now: Date;
    },
  ): Promise<{
    coinBalance: number;
    lockedCoin: number;
    availableCoin: number;
  } | null> {
    const walletRows = await this.queryReturning<{
      coin_balance: number | string;
      locked_coin: number | string;
      available_coin: number | string;
    }>(
      manager,
      `UPDATE user_wallet
          SET locked_coin = locked_coin + $2,
              version = version + 1,
              updated_at = $3
        WHERE user_id = $1
          AND coin_balance - locked_coin >= $2
      RETURNING coin_balance,
                locked_coin,
                (coin_balance - locked_coin) AS available_coin`,
      [input.userId, input.coinAmount, input.now],
    );
    if (!walletRows[0]) {
      return null;
    }

    await manager.query(
      `INSERT INTO coin_reservation (
         id,
         user_id,
         amount,
         status,
         purpose,
         ref_type,
         ref_id,
         idempotency_key,
         request_fingerprint,
         version,
         created_at,
         updated_at
       )
       VALUES ($1, $2, $3, 'ACTIVE', 'COIN_WITHDRAWAL', 'WITHDRAWAL_REQUEST', $4, $5, $6, 1, $7, $7)`,
      [
        input.reservationId,
        input.userId,
        input.coinAmount,
        input.withdrawalId,
        input.idempotencyKey,
        input.requestFingerprint,
        input.now,
      ],
    );

    const coinBalance = Number(walletRows[0].coin_balance);
    const lockedCoin = Number(walletRows[0].locked_coin);
    return {
      coinBalance,
      lockedCoin,
      availableCoin: Math.max(0, coinBalance - lockedCoin),
    };
  }

  /**
   * Tổng số Coin đã được giữ chỗ hoặc chi trả trong các yêu cầu rút tiền (`PENDING`, `APPROVED`, `PROCESSING_PAYOUT`, `PAID`)
   * của người dùng để trừ khỏi tổng `eligibleCredits` từ nguồn được phép rút.
   */
  async sumCommittedWithdrawalCoins(
    manager: EntityManager,
    userId: number,
  ): Promise<number> {
    try {
      const rows: Array<{ committed_coins: number | string | null }> =
        await manager.query(
          `SELECT COALESCE(SUM(cwr.coin_amount), 0)::bigint AS committed_coins
             FROM coin_withdrawal_request cwr
            WHERE cwr.user_id = $1
              AND cwr.status IN ('PENDING', 'APPROVED', 'PROCESSING_PAYOUT', 'PAID')`,
          [userId],
        );
      return Math.max(0, Number(rows[0]?.committed_coins ?? 0));
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42P01' || code === '42703') {
        return 0;
      }
      throw error;
    }
  }

  /**
   * Thống kê hạn mức rút tiền trong ngày và thời điểm tạo lệnh rút tiền gần nhất của `userId`.
   */
  async getWithdrawalDailyStats(
    manager: EntityManager,
    userId: number,
    dayStartUtc: Date,
  ): Promise<{
    totalCoinToday: number;
    countToday: number;
    lastWithdrawalCreatedAt: Date | null;
  }> {
    const rows: Array<{
      total_coin_today: number | string | null;
      count_today: number | string | null;
      last_created_at: Date | string | null;
    }> = await manager.query(
      `SELECT COALESCE(
                SUM(CASE WHEN cwr.created_at >= $2 AND cwr.status NOT IN ('REJECTED', 'AUTO_REJECTED', 'FAILED', 'CANCELLED') THEN cwr.coin_amount ELSE 0 END),
                0
              )::bigint AS total_coin_today,
              COUNT(CASE WHEN cwr.created_at >= $2 AND cwr.status NOT IN ('REJECTED', 'AUTO_REJECTED', 'FAILED', 'CANCELLED') THEN 1 END)::int AS count_today,
              MAX(cwr.created_at) AS last_created_at
         FROM coin_withdrawal_request cwr
        WHERE cwr.user_id = $1`,
      [userId, dayStartUtc],
    );
    return {
      totalCoinToday: Math.max(0, Number(rows[0]?.total_coin_today ?? 0)),
      countToday: Math.max(0, Number(rows[0]?.count_today ?? 0)),
      lastWithdrawalCreatedAt: rows[0]?.last_created_at
        ? new Date(rows[0].last_created_at)
        : null,
    };
  }

  /**
   * Tìm yêu cầu rút tiền theo `(user_id, idempotency_key)` để phục vụ Idempotent Replay.
   */
  async findCoinWithdrawalByUserAndIdempotencyKey(
    manager: EntityManager,
    userId: number,
    idempotencyKey: string,
  ): Promise<CoinWithdrawalRequestRow | null> {
    const rows: CoinWithdrawalRequestRow[] = await manager.query(
      `SELECT id,
              user_id,
              quote_id,
              bank_account_id,
              reservation_id,
              coin_amount,
              rate_version,
              coin_unit,
              vnd_unit,
              gross_vnd,
              fee_vnd,
              net_vnd,
              status,
              bank_account_snapshot,
              quote_snapshot,
              timeline,
              reject_reason,
              reviewed_by_admin_id,
              reviewed_at,
              completed_at,
              paid_at,
              pending_expire_at,
              bank_transfer_reference,
              payout_evidence,
              capture_ledger_id,
              idempotency_key,
              request_fingerprint,
              version,
              created_at,
              updated_at
         FROM coin_withdrawal_request
        WHERE user_id = $1
          AND idempotency_key = $2
        LIMIT 1`,
      [userId, idempotencyKey],
    );
    return rows[0] ?? null;
  }

  /**
   * Tìm yêu cầu rút tiền theo `quote_id`.
   */
  async findCoinWithdrawalByQuoteId(
    manager: EntityManager,
    quoteId: string,
  ): Promise<CoinWithdrawalRequestRow | null> {
    const rows: CoinWithdrawalRequestRow[] = await manager.query(
      `SELECT id,
              user_id,
              quote_id,
              bank_account_id,
              reservation_id,
              coin_amount,
              rate_version,
              coin_unit,
              vnd_unit,
              gross_vnd,
              fee_vnd,
              net_vnd,
              status,
              bank_account_snapshot,
              quote_snapshot,
              timeline,
              reject_reason,
              reviewed_by_admin_id,
              reviewed_at,
              completed_at,
              paid_at,
              pending_expire_at,
              bank_transfer_reference,
              payout_evidence,
              capture_ledger_id,
              idempotency_key,
              request_fingerprint,
              version,
              created_at,
              updated_at
         FROM coin_withdrawal_request
        WHERE quote_id = $1
        LIMIT 1`,
      [quoteId],
    );
    return rows[0] ?? null;
  }

  /**
   * Tìm yêu cầu rút tiền theo `id` (`UUID`).
   */
  async findCoinWithdrawalById(
    manager: EntityManager,
    id: string,
  ): Promise<CoinWithdrawalRequestRow | null> {
    const rows: CoinWithdrawalRequestRow[] = await manager.query(
      `SELECT id,
              user_id,
              quote_id,
              bank_account_id,
              reservation_id,
              coin_amount,
              rate_version,
              coin_unit,
              vnd_unit,
              gross_vnd,
              fee_vnd,
              net_vnd,
              status,
              bank_account_snapshot,
              quote_snapshot,
              timeline,
              reject_reason,
              reviewed_by_admin_id,
              reviewed_at,
              completed_at,
              paid_at,
              pending_expire_at,
              bank_transfer_reference,
              payout_evidence,
              capture_ledger_id,
              idempotency_key,
              request_fingerprint,
              version,
              created_at,
              updated_at
         FROM coin_withdrawal_request
        WHERE id = $1
        LIMIT 1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /**
   * Đọc và khóa dòng `coin_withdrawal_request` (`FOR UPDATE`) để chuyển trạng thái nguyên tử.
   */
  async findCoinWithdrawalByIdForUpdate(
    manager: EntityManager,
    id: string,
  ): Promise<CoinWithdrawalRequestRow | null> {
    const rows: CoinWithdrawalRequestRow[] = await manager.query(
      `SELECT id,
              user_id,
              quote_id,
              bank_account_id,
              reservation_id,
              coin_amount,
              rate_version,
              coin_unit,
              vnd_unit,
              gross_vnd,
              fee_vnd,
              net_vnd,
              status,
              bank_account_snapshot,
              quote_snapshot,
              timeline,
              reject_reason,
              reviewed_by_admin_id,
              reviewed_at,
              completed_at,
              paid_at,
              pending_expire_at,
              bank_transfer_reference,
              payout_evidence,
              capture_ledger_id,
              idempotency_key,
              request_fingerprint,
              version,
              created_at,
              updated_at
         FROM coin_withdrawal_request
        WHERE id = $1
          FOR UPDATE`,
      [id],
    );
    return rows[0] ?? null;
  }

  /**
   * Tạo bản ghi yêu cầu rút tiền (`coin_withdrawal_request`) ở trạng thái `PENDING`.
   */
  async insertCoinWithdrawalRequest(
    manager: EntityManager,
    input: InsertCoinWithdrawalRequestInput,
  ): Promise<CoinWithdrawalRequestRow> {
    const rows: CoinWithdrawalRequestRow[] = await manager.query(
      `INSERT INTO coin_withdrawal_request (
         id,
         user_id,
         quote_id,
         bank_account_id,
         reservation_id,
         coin_amount,
         rate_version,
         coin_unit,
         vnd_unit,
         gross_vnd,
         fee_vnd,
         net_vnd,
         status,
         bank_account_snapshot,
         quote_snapshot,
         timeline,
         reject_reason,
         reviewed_by_admin_id,
         reviewed_at,
         completed_at,
         paid_at,
         pending_expire_at,
         bank_transfer_reference,
         payout_evidence,
         capture_ledger_id,
         idempotency_key,
         request_fingerprint,
         version,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'PENDING',
         $13::jsonb, $14::jsonb, $15::jsonb, NULL, NULL, NULL, NULL, NULL, $16, NULL, NULL, NULL, $17, $18, 1, $19, $19
       )
       RETURNING id,
                 user_id,
                 quote_id,
                 bank_account_id,
                 reservation_id,
                 coin_amount,
                 rate_version,
                 coin_unit,
                 vnd_unit,
                 gross_vnd,
                 fee_vnd,
                 net_vnd,
                 status,
                 bank_account_snapshot,
                 quote_snapshot,
                 timeline,
                 reject_reason,
                 reviewed_by_admin_id,
                 reviewed_at,
                 completed_at,
                 paid_at,
                 pending_expire_at,
                 bank_transfer_reference,
                 payout_evidence,
                 capture_ledger_id,
                 idempotency_key,
                 request_fingerprint,
                 version,
                 created_at,
                 updated_at`,
      [
        input.id,
        input.userId,
        input.quoteId,
        input.bankAccountId,
        input.reservationId,
        input.coinAmount,
        input.rateVersion,
        input.coinUnit,
        input.vndUnit,
        input.grossVnd,
        input.feeVnd,
        input.netVnd,
        JSON.stringify(input.bankAccountSnapshot),
        JSON.stringify(input.quoteSnapshot),
        JSON.stringify(input.timeline),
        input.pendingExpireAt ?? null,
        input.idempotencyKey,
        input.requestFingerprint,
        input.now,
      ],
    );
    return rows[0];
  }

  /**
   * Danh sách yêu cầu rút tiền của chính chủ (`userId`) có phân trang và lọc `status`.
   */
  async findOwnerCoinWithdrawalsPage(
    manager: EntityManager,
    input: {
      userId: number;
      page: number;
      limit: number;
      status?: string;
    },
  ): Promise<{ rows: CoinWithdrawalRequestRow[]; total: number }> {
    const offset = (input.page - 1) * input.limit;
    const statusParam = input.status ?? null;

    const countRows: Array<{ total: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS total
         FROM coin_withdrawal_request cwr
        WHERE cwr.user_id = $1
          AND ($2::varchar IS NULL OR cwr.status = $2::varchar)`,
      [input.userId, statusParam],
    );

    const rows: CoinWithdrawalRequestRow[] = await manager.query(
      `SELECT cwr.id,
              cwr.user_id,
              cwr.quote_id,
              cwr.bank_account_id,
              cwr.reservation_id,
              cwr.coin_amount,
              cwr.rate_version,
              cwr.coin_unit,
              cwr.vnd_unit,
              cwr.gross_vnd,
              cwr.fee_vnd,
              cwr.net_vnd,
              cwr.status,
              cwr.bank_account_snapshot,
              cwr.quote_snapshot,
              cwr.timeline,
              cwr.reject_reason,
              cwr.reviewed_by_admin_id,
              cwr.reviewed_at,
              cwr.completed_at,
              cwr.paid_at,
              cwr.pending_expire_at,
              cwr.bank_transfer_reference,
              cwr.payout_evidence,
              cwr.capture_ledger_id,
              cwr.idempotency_key,
              cwr.request_fingerprint,
              cwr.version,
              cwr.created_at,
              cwr.updated_at
         FROM coin_withdrawal_request cwr
        WHERE cwr.user_id = $1
          AND ($2::varchar IS NULL OR cwr.status = $2::varchar)
        ORDER BY cwr.created_at DESC, cwr.id DESC
        LIMIT $3 OFFSET $4`,
      [input.userId, statusParam, input.limit, offset],
    );

    return {
      rows,
      total: Math.max(0, Number(countRows[0]?.total ?? 0)),
    };
  }

  /**
   * Danh sách yêu cầu rút tiền cho Admin (`GET /api/v1/admin/withdrawals`) có phân trang và lọc `status`, `userId`, `search`.
   */
  async findAdminCoinWithdrawalsPage(
    manager: EntityManager,
    input: {
      page: number;
      limit: number;
      status?: string;
      userId?: number;
      search?: string;
    },
  ): Promise<{ rows: CoinWithdrawalRequestRow[]; total: number }> {
    const offset = (input.page - 1) * input.limit;
    const statusParam = input.status ?? null;
    const userIdParam = input.userId !== undefined ? input.userId : null;
    const searchParam =
      input.search && input.search.trim().length > 0
        ? input.search.trim()
        : null;

    const countRows: Array<{ total: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS total
         FROM coin_withdrawal_request cwr
        WHERE ($1::varchar IS NULL OR cwr.status = $1::varchar)
          AND ($2::bigint IS NULL OR cwr.user_id = $2::bigint)
          AND (
            $3::varchar IS NULL
            OR cwr.id::text ILIKE '%' || $3::varchar || '%'
            OR cwr.quote_id::text ILIKE '%' || $3::varchar || '%'
            OR COALESCE(cwr.bank_transfer_reference, '') ILIKE '%' || $3::varchar || '%'
            OR COALESCE(cwr.bank_account_snapshot->>'bankName', '') ILIKE '%' || $3::varchar || '%'
            OR COALESCE(cwr.bank_account_snapshot->>'bankBIN', cwr.bank_account_snapshot->>'bankBin', '') ILIKE '%' || $3::varchar || '%'
            OR COALESCE(cwr.bank_account_snapshot->>'accountName', '') ILIKE '%' || $3::varchar || '%'
            OR COALESCE(cwr.bank_account_snapshot->>'maskedAccount', '') ILIKE '%' || $3::varchar || '%'
            OR COALESCE(cwr.bank_account_snapshot->>'last4', cwr.bank_account_snapshot->>'accountLast4', '') ILIKE '%' || $3::varchar || '%'
          )`,
      [statusParam, userIdParam, searchParam],
    );

    const rows: CoinWithdrawalRequestRow[] = await manager.query(
      `SELECT cwr.id,
              cwr.user_id,
              cwr.quote_id,
              cwr.bank_account_id,
              cwr.reservation_id,
              cwr.coin_amount,
              cwr.rate_version,
              cwr.coin_unit,
              cwr.vnd_unit,
              cwr.gross_vnd,
              cwr.fee_vnd,
              cwr.net_vnd,
              cwr.status,
              cwr.bank_account_snapshot,
              cwr.quote_snapshot,
              cwr.timeline,
              cwr.reject_reason,
              cwr.reviewed_by_admin_id,
              cwr.reviewed_at,
              cwr.completed_at,
              cwr.paid_at,
              cwr.pending_expire_at,
              cwr.bank_transfer_reference,
              cwr.payout_evidence,
              cwr.capture_ledger_id,
              cwr.idempotency_key,
              cwr.request_fingerprint,
              cwr.version,
              cwr.created_at,
              cwr.updated_at
         FROM coin_withdrawal_request cwr
        WHERE ($1::varchar IS NULL OR cwr.status = $1::varchar)
          AND ($2::bigint IS NULL OR cwr.user_id = $2::bigint)
          AND (
            $3::varchar IS NULL
            OR cwr.id::text ILIKE '%' || $3::varchar || '%'
            OR cwr.quote_id::text ILIKE '%' || $3::varchar || '%'
            OR COALESCE(cwr.bank_transfer_reference, '') ILIKE '%' || $3::varchar || '%'
            OR COALESCE(cwr.bank_account_snapshot->>'bankName', '') ILIKE '%' || $3::varchar || '%'
            OR COALESCE(cwr.bank_account_snapshot->>'bankBIN', cwr.bank_account_snapshot->>'bankBin', '') ILIKE '%' || $3::varchar || '%'
            OR COALESCE(cwr.bank_account_snapshot->>'accountName', '') ILIKE '%' || $3::varchar || '%'
            OR COALESCE(cwr.bank_account_snapshot->>'maskedAccount', '') ILIKE '%' || $3::varchar || '%'
            OR COALESCE(cwr.bank_account_snapshot->>'last4', cwr.bank_account_snapshot->>'accountLast4', '') ILIKE '%' || $3::varchar || '%'
          )
        ORDER BY cwr.created_at DESC, cwr.id DESC
        LIMIT $4 OFFSET $5`,
      [statusParam, userIdParam, searchParam, input.limit, offset],
    );

    return {
      rows,
      total: Math.max(0, Number(countRows[0]?.total ?? 0)),
    };
  }

  /**
   * Tra cứu yêu cầu rút tiền theo mã tham chiếu chuyển khoản ngân hàng (`bank_transfer_reference`)
   * để đảm bảo tính duy nhất toàn cục chống gắn trùng mã chuyển khoản cho 2 lệnh rút tiền.
   */
  async findCoinWithdrawalByTransferReference(
    manager: EntityManager,
    bankTransferReference: string,
  ): Promise<CoinWithdrawalRequestRow | null> {
    const rows: CoinWithdrawalRequestRow[] = await manager.query(
      `SELECT id,
              user_id,
              quote_id,
              bank_account_id,
              reservation_id,
              coin_amount,
              rate_version,
              coin_unit,
              vnd_unit,
              gross_vnd,
              fee_vnd,
              net_vnd,
              status,
              bank_account_snapshot,
              quote_snapshot,
              timeline,
              reject_reason,
              reviewed_by_admin_id,
              reviewed_at,
              completed_at,
              paid_at,
              pending_expire_at,
              bank_transfer_reference,
              payout_evidence,
              capture_ledger_id,
              idempotency_key,
              request_fingerprint,
              version,
              created_at,
              updated_at
         FROM coin_withdrawal_request
        WHERE bank_transfer_reference = $1
        LIMIT 1`,
      [bankTransferReference],
    );
    return rows[0] ?? null;
  }

  /**
   * Mở khóa (`locked_coin -> available_coin`) đúng 1 lần khi Admin từ chối yêu cầu rút tiền (`PENDING -> REJECTED`).
   * Bảo vệ bằng CAS trạng thái `coin_reservation.status = 'ACTIVE' -> 'RELEASED'`.
   */
  async unlockWalletCoinsForRejectedWithdrawal(
    manager: EntityManager,
    input: {
      userId: number;
      reservationId: string;
      coinAmount: number;
      now: Date;
    },
  ): Promise<{
    coinBalance: number;
    lockedCoin: number;
    availableCoin: number;
  } | null> {
    const reservationRows = await this.queryReturning<{
      id: string;
      status: string;
      amount: number | string;
    }>(
      manager,
      `UPDATE coin_reservation
          SET status = 'RELEASED',
              released_at = $2,
              version = version + 1,
              updated_at = $2
        WHERE id = $1
          AND status = 'ACTIVE'
      RETURNING id, status, amount`,
      [input.reservationId, input.now],
    );
    if (!reservationRows[0]) {
      return null;
    }

    const walletRows = await this.queryReturning<{
      coin_balance: number | string;
      locked_coin: number | string;
      available_coin: number | string;
    }>(
      manager,
      `UPDATE user_wallet
          SET locked_coin = locked_coin - $2,
              version = version + 1,
              updated_at = $3
        WHERE user_id = $1
          AND locked_coin >= $2
      RETURNING coin_balance,
                locked_coin,
                (coin_balance - locked_coin) AS available_coin`,
      [input.userId, input.coinAmount, input.now],
    );
    if (!walletRows[0]) {
      return null;
    }

    const coinBalance = Number(walletRows[0].coin_balance);
    const lockedCoin = Number(walletRows[0].locked_coin);
    return {
      coinBalance,
      lockedCoin,
      availableCoin: Math.max(0, coinBalance - lockedCoin),
    };
  }

  /**
   * Trừ dứt điểm (`capture`) số Coin đã khóa khi Admin xác nhận đã chuyển khoản thành công (`PROCESSING_PAYOUT -> PAID`):
   * - Giảm đồng thời `coin_balance` (tổng) và `locked_coin` đúng 1 lần (KHÔNG hoàn ngược về `available_coin`).
   * - Ghi 1 dòng sổ cái âm (`amount = -coinAmount`, `reason_code = 'COIN_WITHDRAWAL'`).
   * - Đánh dấu `coin_reservation.status = 'CAPTURED'` kèm `capture_ledger_id`.
   */
  async captureWalletCoinsForPaidWithdrawal(
    manager: EntityManager,
    input: {
      userId: number;
      reservationId: string;
      withdrawalId: string;
      coinAmount: number;
      bankTransferReference: string;
      now: Date;
    },
  ): Promise<{
    coinBalance: number;
    lockedCoin: number;
    availableCoin: number;
    captureLedgerId: string;
  } | null> {
    const reservationLockRows: Array<{
      id: string;
      status: string;
    }> = await manager.query(
      `SELECT id, status
         FROM coin_reservation
        WHERE id = $1
          FOR UPDATE`,
      [input.reservationId],
    );
    if (!reservationLockRows[0] || reservationLockRows[0].status !== 'ACTIVE') {
      return null;
    }

    const walletRows = await this.queryReturning<{
      coin_balance: number | string;
      locked_coin: number | string;
      available_coin: number | string;
    }>(
      manager,
      `UPDATE user_wallet
          SET coin_balance = coin_balance - $2,
              locked_coin = locked_coin - $2,
              version = version + 1,
              updated_at = $3
        WHERE user_id = $1
          AND locked_coin >= $2
          AND coin_balance >= $2
      RETURNING coin_balance,
                locked_coin,
                (coin_balance - locked_coin) AS available_coin`,
      [input.userId, input.coinAmount, input.now],
    );
    if (!walletRows[0]) {
      return null;
    }

    const coinBalance = Number(walletRows[0].coin_balance);
    const lockedCoin = Number(walletRows[0].locked_coin);
    const availableCoin = Math.max(0, coinBalance - lockedCoin);

    const ledgerIdempotencyKey = `withdrawal-paid:${input.withdrawalId}`;
    const ledgerRows: Array<{ id: number | string }> = await manager.query(
      `INSERT INTO coin_ledger (
         user_id,
         amount,
         balance_after,
         reason_code,
         ref_type,
         ref_id,
         idempotency_key,
         description,
         metadata,
         created_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
       RETURNING id`,
      [
        input.userId,
        -Math.abs(input.coinAmount),
        coinBalance,
        'COIN_WITHDRAWAL',
        'WITHDRAWAL',
        input.withdrawalId,
        ledgerIdempotencyKey,
        `Chi trả rút tiền hoàn tất (${input.coinAmount} Gift Coin)`,
        JSON.stringify({
          withdrawalId: input.withdrawalId,
          reservationId: input.reservationId,
          bankTransferReference: input.bankTransferReference,
        }),
        input.now,
      ],
    );
    const captureLedgerId = String(ledgerRows[0].id);

    const updatedReservationRows = await this.queryReturning<{ id: string }>(
      manager,
      `UPDATE coin_reservation
          SET status = 'CAPTURED',
              capture_ledger_id = $2,
              captured_at = $3,
              version = version + 1,
              updated_at = $3
        WHERE id = $1
          AND status = 'ACTIVE'
      RETURNING id`,
      [input.reservationId, Number(captureLedgerId), input.now],
    );
    if (!updatedReservationRows[0]) {
      return null;
    }

    return {
      coinBalance,
      lockedCoin,
      availableCoin,
      captureLedgerId,
    };
  }

  /**
   * Cập nhật trạng thái yêu cầu rút tiền bằng CAS (`WHERE id = $1 AND status = $2 AND version = $3`).
   */
  async updateCoinWithdrawalStateCas(
    manager: EntityManager,
    input: UpdateCoinWithdrawalStateCasInput,
  ): Promise<CoinWithdrawalRequestRow | null> {
    const rows = await this.queryReturning<CoinWithdrawalRequestRow>(
      manager,
      `UPDATE coin_withdrawal_request
          SET status = $4,
              timeline = $5::jsonb,
              reject_reason = $6,
              reviewed_by_admin_id = $7,
              reviewed_at = $8,
              completed_at = $9,
              paid_at = $10,
              bank_transfer_reference = $11,
              payout_evidence = $12::jsonb,
              capture_ledger_id = $13,
              version = version + 1,
              updated_at = $14
        WHERE id = $1
          AND status = $2
          AND version = $3
      RETURNING id,
                user_id,
                quote_id,
                bank_account_id,
                reservation_id,
                coin_amount,
                rate_version,
                coin_unit,
                vnd_unit,
                gross_vnd,
                fee_vnd,
                net_vnd,
                status,
                bank_account_snapshot,
                quote_snapshot,
                timeline,
                reject_reason,
                reviewed_by_admin_id,
                reviewed_at,
                completed_at,
                paid_at,
                pending_expire_at,
                bank_transfer_reference,
                payout_evidence,
                capture_ledger_id,
                idempotency_key,
                request_fingerprint,
                version,
                created_at,
                updated_at`,
      [
        input.id,
        input.fromStatus,
        input.expectedVersion,
        input.toStatus,
        JSON.stringify(input.timeline),
        input.rejectReason,
        input.reviewedByAdminId,
        input.reviewedAt,
        input.completedAt,
        input.paidAt,
        input.bankTransferReference,
        input.payoutEvidence ? JSON.stringify(input.payoutEvidence) : null,
        input.captureLedgerId !== null ? Number(input.captureLedgerId) : null,
        input.now,
      ],
    );
    return rows[0] ?? null;
  }

  /**
   * Đọc giao dịch chi trả ngân hàng (`coin_payout_transaction`) mới nhất gắn với `withdrawalId`.
   */
  async findCoinPayoutTransactionByWithdrawalId(
    manager: EntityManager,
    withdrawalId: string,
  ): Promise<CoinPayoutTransactionRow | null> {
    const rows: CoinPayoutTransactionRow[] = await manager.query(
      `SELECT id,
              withdrawal_id,
              user_id,
              provider,
              provider_tx_id,
              amount_vnd,
              status,
              beneficiary_snapshot,
              provider_payload,
              error_code,
              error_message,
              idempotency_key,
              initiated_at,
              completed_at,
              created_at,
              updated_at
         FROM coin_payout_transaction
        WHERE withdrawal_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [withdrawalId],
    );
    return rows[0] ?? null;
  }

  /**
   * Tạo mới hoặc cập nhật giao dịch chi trả ngân hàng (`coin_payout_transaction`) gắn với `withdrawal_id`.
   */
  async upsertCoinPayoutTransaction(
    manager: EntityManager,
    input: UpsertCoinPayoutTransactionInput,
  ): Promise<CoinPayoutTransactionRow> {
    const existing = await this.findCoinPayoutTransactionByWithdrawalId(
      manager,
      input.withdrawalId,
    );
    if (!existing) {
      const rows: CoinPayoutTransactionRow[] = await manager.query(
        `INSERT INTO coin_payout_transaction (
           id,
           withdrawal_id,
           user_id,
           provider,
           provider_tx_id,
           amount_vnd,
           status,
           beneficiary_snapshot,
           provider_payload,
           error_code,
           error_message,
           idempotency_key,
           initiated_at,
           completed_at,
           created_at,
           updated_at
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12, $13, $14, $15, $15
         )
         RETURNING id,
                   withdrawal_id,
                   user_id,
                   provider,
                   provider_tx_id,
                   amount_vnd,
                   status,
                   beneficiary_snapshot,
                   provider_payload,
                   error_code,
                   error_message,
                   idempotency_key,
                   initiated_at,
                   completed_at,
                   created_at,
                   updated_at`,
        [
          input.id,
          input.withdrawalId,
          input.userId,
          input.provider,
          input.providerTxId,
          input.amountVnd,
          input.status,
          JSON.stringify(input.beneficiarySnapshot),
          input.providerPayload ? JSON.stringify(input.providerPayload) : null,
          input.errorCode,
          input.errorMessage,
          input.idempotencyKey,
          input.initiatedAt,
          input.completedAt,
          input.now,
        ],
      );
      return rows[0];
    }

    const rows = await this.queryReturning<CoinPayoutTransactionRow>(
      manager,
      `UPDATE coin_payout_transaction
          SET provider = $2,
              provider_tx_id = $3,
              status = $4,
              beneficiary_snapshot = $5::jsonb,
              provider_payload = $6::jsonb,
              error_code = $7,
              error_message = $8,
              completed_at = $9,
              updated_at = $10,
              idempotency_key = COALESCE($11, idempotency_key),
              initiated_at = COALESCE($12, initiated_at)
        WHERE id = $1
      RETURNING id,
                withdrawal_id,
                user_id,
                provider,
                provider_tx_id,
                amount_vnd,
                status,
                beneficiary_snapshot,
                provider_payload,
                error_code,
                error_message,
                idempotency_key,
                initiated_at,
                completed_at,
                created_at,
                updated_at`,
      [
        existing.id,
        input.provider,
        input.providerTxId,
        input.status,
        JSON.stringify(input.beneficiarySnapshot),
        input.providerPayload ? JSON.stringify(input.providerPayload) : null,
        input.errorCode,
        input.errorMessage,
        input.completedAt,
        input.now,
        input.idempotencyKey,
        input.initiatedAt,
      ],
    );
    return rows[0];
  }

  /**
   * Đọc danh sách ngân hàng đã được Admin cấu hình trong bảng `supported_bank`
   * để đồng bộ whitelist ngân hàng khi khách hàng thêm tài khoản ngân hàng thụ hưởng (`wallet/bank-accounts`).
   */
  async findAllConfiguredSupportedBanks(
    manager: EntityManager,
  ): Promise<WalletSupportedBankRow[]> {
    try {
      const rows: WalletSupportedBankRow[] = await manager.query(
        `SELECT bank_bin,
                bank_code,
                bank_name,
                short_name,
                logo_url,
                provider,
                provider_supported,
                source,
                enabled,
                supports_withdrawal,
                supports_auto_renew,
                deleted_at,
                display_order
           FROM supported_bank
          ORDER BY display_order ASC, bank_bin ASC`,
      );
      return rows.map((row) => ({
        ...row,
        bank_bin: String(row.bank_bin),
      }));
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42P01') {
        return [];
      }
      if (code === '42703') {
        try {
          const fallbackRows: WalletSupportedBankRow[] = await manager.query(
            `SELECT bank_bin,
                    bank_code,
                    bank_name,
                    short_name,
                    logo_url,
                    provider,
                    provider_supported,
                    source,
                    enabled,
                    display_order
               FROM supported_bank
              ORDER BY display_order ASC, bank_bin ASC`,
          );
          return fallbackRows.map((row) => ({
            ...row,
            bank_bin: String(row.bank_bin),
          }));
        } catch (fallbackErr: unknown) {
          const fallbackCode = pgErrorCode(fallbackErr);
          if (fallbackCode === '42P01') {
            return [];
          }
          if (fallbackCode === '42703') {
            const legacyRows: WalletSupportedBankRow[] = await manager.query(
              `SELECT bank_bin,
                      bank_code,
                      bank_name,
                      short_name,
                      logo_url,
                      provider,
                      enabled,
                      display_order
                 FROM supported_bank
                ORDER BY display_order ASC, bank_bin ASC`,
            );
            return legacyRows.map((row) => ({
              ...row,
              bank_bin: String(row.bank_bin),
            }));
          }
          throw fallbackErr;
        }
      }
      throw error;
    }
  }

  /**
   * Tìm các giao dịch chi hộ tự động payOS Payout đang ở trạng thái chờ đối soát (`PROCESSING` / `UNCERTAIN_PENDING_RECONCILE`).
   */
  async findPendingPayosPayoutTransactions(
    manager: EntityManager,
    limit: number,
  ): Promise<CoinPayoutTransactionRow[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    try {
      const rows: CoinPayoutTransactionRow[] = await manager.query(
        `SELECT id,
                withdrawal_id,
                user_id,
                provider,
                provider_tx_id,
                amount_vnd,
                status,
                beneficiary_snapshot,
                provider_payload,
                error_code,
                error_message,
                idempotency_key,
                initiated_at,
                completed_at,
                created_at,
                updated_at
           FROM coin_payout_transaction
          WHERE provider = 'PAYOS'
            AND status IN ('PROCESSING', 'UNCERTAIN_PENDING_RECONCILE')
          ORDER BY created_at ASC, id ASC
          LIMIT $1`,
        [safeLimit],
      );
      return rows
        .filter((row) => {
          const provider = String(row.provider ?? '').toUpperCase();
          const status = String(row.status ?? '').toUpperCase();
          return (
            provider === 'PAYOS' &&
            (status === 'PROCESSING' ||
              status === 'UNCERTAIN_PENDING_RECONCILE')
          );
        })
        .slice(0, safeLimit);
    } catch (error: unknown) {
      if (pgErrorCode(error) === '42P01') {
        return [];
      }
      throw error;
    }
  }

  /**
   * Tra cứu giao dịch chi hộ payOS (`coin_payout_transaction`) phục vụ đối soát Webhook Payout
   * theo `withdrawalId`, `providerTxId` (payoutId), `referenceId` hoặc mã tham chiếu `WD...`.
   */
  async findPayosPayoutTransactionForWebhook(
    manager: EntityManager,
    lookup: {
      withdrawalId?: string | null;
      providerTxId?: string | null;
      referenceId?: string | null;
      payoutReferenceCode?: string | null;
    },
  ): Promise<CoinPayoutTransactionRow | null> {
    if (lookup.withdrawalId) {
      const byWithdrawal = await this.findCoinPayoutTransactionByWithdrawalId(
        manager,
        lookup.withdrawalId,
      );
      if (byWithdrawal) {
        return byWithdrawal;
      }
    }

    try {
      const rows: CoinPayoutTransactionRow[] = await manager.query(
        `SELECT id,
                withdrawal_id,
                user_id,
                provider,
                provider_tx_id,
                amount_vnd,
                status,
                beneficiary_snapshot,
                provider_payload,
                error_code,
                error_message,
                idempotency_key,
                initiated_at,
                completed_at,
                created_at,
                updated_at
           FROM coin_payout_transaction
          WHERE provider = 'PAYOS'
          ORDER BY created_at DESC, id DESC
          LIMIT 200`,
      );

      const normalizedTxId = lookup.providerTxId?.trim() || null;
      const normalizedRefId = lookup.referenceId?.trim() || null;
      const normalizedRefCode =
        lookup.payoutReferenceCode?.trim().toUpperCase() || null;

      for (const row of rows) {
        if (String(row.provider ?? '').toUpperCase() !== 'PAYOS') {
          continue;
        }
        if (normalizedTxId && row.provider_tx_id === normalizedTxId) {
          return row;
        }
        if (normalizedRefId && row.idempotency_key === normalizedRefId) {
          return row;
        }
        const payload =
          row.provider_payload && typeof row.provider_payload === 'object'
            ? row.provider_payload
            : null;
        if (
          normalizedRefId &&
          payload &&
          (payload.referenceId === normalizedRefId ||
            payload.providerRequestId === normalizedRefId)
        ) {
          return row;
        }
        if (
          normalizedTxId &&
          payload &&
          typeof payload.payoutId === 'string' &&
          payload.payoutId === normalizedTxId
        ) {
          return row;
        }
        if (
          normalizedRefCode &&
          payload &&
          typeof payload.payoutReferenceCode === 'string' &&
          payload.payoutReferenceCode.toUpperCase() === normalizedRefCode
        ) {
          return row;
        }
      }
      return null;
    } catch (error: unknown) {
      if (pgErrorCode(error) === '42P01') {
        return null;
      }
      throw error;
    }
  }

  /**
   * Thuê khóa điều phối (`DB lease`) trong `withdrawal_auto_reject_job_lease` để bảo vệ multi-instance:
   * Chỉ cho phép 1 worker chiếm lease khi chưa có lease hoặc `lease_until <= now` (hoặc cùng `worker_id`).
   */
  async acquireWithdrawalAutoRejectJobLease(
    manager: EntityManager,
    input: {
      jobName: string;
      workerId: string;
      now: Date;
      leaseUntil: Date;
    },
  ): Promise<{ acquired: boolean; holderWorkerId: string | null }> {
    const existingRows: Array<{
      job_name: string;
      worker_id: string | null;
      lease_until: Date | string | null;
      version: number | string;
    }> = await manager.query(
      `SELECT job_name, worker_id, lease_until, version
         FROM withdrawal_auto_reject_job_lease
        WHERE job_name = $1
          FOR UPDATE`,
      [input.jobName],
    );

    if (!existingRows[0]) {
      const insertedRows: Array<{ job_name: string; worker_id: string }> =
        await manager.query(
          `INSERT INTO withdrawal_auto_reject_job_lease (
             job_name,
             worker_id,
             lease_until,
             last_run_at,
             last_updated_count,
             last_error_count,
             version,
             updated_at
           )
           VALUES ($1, $2, $3, $4, 0, 0, 1, $4)
           ON CONFLICT (job_name) DO NOTHING
           RETURNING job_name, worker_id`,
          [input.jobName, input.workerId, input.leaseUntil, input.now],
        );
      if (insertedRows[0]) {
        return { acquired: true, holderWorkerId: input.workerId };
      }
      return { acquired: false, holderWorkerId: null };
    }

    const row = existingRows[0];
    const currentLeaseUntil = row.lease_until
      ? new Date(row.lease_until)
      : null;
    const isExpired =
      !currentLeaseUntil || currentLeaseUntil.getTime() <= input.now.getTime();
    if (!isExpired && row.worker_id && row.worker_id !== input.workerId) {
      return { acquired: false, holderWorkerId: row.worker_id };
    }

    const updatedRows = await this.queryReturning<{
      job_name: string;
      worker_id: string;
    }>(
      manager,
      `UPDATE withdrawal_auto_reject_job_lease
            SET worker_id = $2,
                lease_until = $3,
                last_run_at = $4,
                version = version + 1,
                updated_at = $4
          WHERE job_name = $1
            AND version = $5
        RETURNING job_name, worker_id`,
      [
        input.jobName,
        input.workerId,
        input.leaseUntil,
        input.now,
        Number(row.version),
      ],
    );
    if (!updatedRows[0]) {
      return { acquired: false, holderWorkerId: row.worker_id ?? null };
    }
    return { acquired: true, holderWorkerId: input.workerId };
  }

  /**
   * Nhả khóa điều phối (`lease_until = $3`) và ghi nhận số lượng cập nhật/lỗi của lần chạy job.
   */
  async releaseWithdrawalAutoRejectJobLease(
    manager: EntityManager,
    input: {
      jobName: string;
      workerId: string;
      updatedCount: number;
      errorCount: number;
      now: Date;
    },
  ): Promise<void> {
    await manager.query(
      `UPDATE withdrawal_auto_reject_job_lease
          SET lease_until = $3,
              last_run_at = $3,
              last_updated_count = $4,
              last_error_count = $5,
              version = version + 1,
              updated_at = $3
        WHERE job_name = $1
          AND worker_id = $2`,
      [
        input.jobName,
        input.workerId,
        input.now,
        input.updatedCount,
        input.errorCount,
      ],
    );
  }

  /**
   * Truy vấn danh sách yêu cầu rút tiền đang `PENDING` đã quá hạn (`pending_expire_at <= now` hoặc `created_at <= cutoffAt`).
   * Tuyệt đối CHỈ chọn `status = 'PENDING'`, không đụng `APPROVED`, `PROCESSING_PAYOUT`, `PAID`, `REJECTED`, `AUTO_REJECTED`.
   */
  async findExpiredPendingCoinWithdrawals(
    manager: EntityManager,
    input: {
      now: Date;
      cutoffAt: Date | null;
      limit: number;
    },
  ): Promise<CoinWithdrawalRequestRow[]> {
    const rows: CoinWithdrawalRequestRow[] = await manager.query(
      `SELECT cwr.id,
              cwr.user_id,
              cwr.quote_id,
              cwr.bank_account_id,
              cwr.reservation_id,
              cwr.coin_amount,
              cwr.rate_version,
              cwr.coin_unit,
              cwr.vnd_unit,
              cwr.gross_vnd,
              cwr.fee_vnd,
              cwr.net_vnd,
              cwr.status,
              cwr.bank_account_snapshot,
              cwr.quote_snapshot,
              cwr.timeline,
              cwr.reject_reason,
              cwr.reviewed_by_admin_id,
              cwr.reviewed_at,
              cwr.completed_at,
              cwr.paid_at,
              cwr.pending_expire_at,
              cwr.bank_transfer_reference,
              cwr.payout_evidence,
              cwr.capture_ledger_id,
              cwr.idempotency_key,
              cwr.request_fingerprint,
              cwr.version,
              cwr.created_at,
              cwr.updated_at
         FROM coin_withdrawal_request cwr
        WHERE cwr.status = 'PENDING'
          AND (
            (cwr.pending_expire_at IS NOT NULL AND cwr.pending_expire_at <= $1)
            OR (cwr.pending_expire_at IS NULL AND $2::timestamptz IS NOT NULL AND cwr.created_at <= $2::timestamptz)
          )
        ORDER BY cwr.created_at ASC, cwr.id ASC
        LIMIT $3`,
      [input.now, input.cutoffAt, input.limit],
    );
    return rows;
  }

  /**
   * Danh sách chương trình voucher cho Admin (`GET /api/v1/admin/vouchers`) có phân trang và lọc `status`, `sourceType`, `search`.
   */
  async findAdminVouchersPage(
    manager: EntityManager,
    input: {
      page: number;
      limit: number;
      status?: string;
      sourceType?: string;
      search?: string;
    },
  ): Promise<{ rows: VoucherRow[]; total: number }> {
    const offset = (input.page - 1) * input.limit;
    const statusParam = input.status ?? null;
    const sourceTypeParam = input.sourceType ?? null;
    const searchParam =
      input.search && input.search.trim().length > 0
        ? input.search.trim()
        : null;

    const countRows: Array<{ total: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS total
         FROM voucher v
        WHERE ($1::varchar IS NULL OR v.status = $1::varchar)
          AND ($2::varchar IS NULL OR v.source_type = $2::varchar)
          AND (
            $3::varchar IS NULL
            OR v.title ILIKE '%' || $3::varchar || '%'
            OR v.code_prefix ILIKE '%' || $3::varchar || '%'
            OR COALESCE(v.partner_name, '') ILIKE '%' || $3::varchar || '%'
          )`,
      [statusParam, sourceTypeParam, searchParam],
    );

    const rows: VoucherRow[] = await manager.query(
      `SELECT v.id,
              v.code_prefix,
              v.title,
              v.description,
              v.partner_name,
              v.source_type,
              v.partner_license_ref,
              v.cost_coin,
              v.benefit_snapshot,
              v.conditions,
              v.total_quantity,
              v.available_quantity,
              v.issued_count,
              v.redeemed_count,
              v.max_per_user,
              v.valid_from,
              v.valid_until,
              v.status,
              v.created_by_admin_id,
              v.updated_by_admin_id,
              v.idempotency_key,
              v.audit_trail,
              v.version,
              v.created_at,
              v.updated_at
         FROM voucher v
        WHERE ($1::varchar IS NULL OR v.status = $1::varchar)
          AND ($2::varchar IS NULL OR v.source_type = $2::varchar)
          AND (
            $3::varchar IS NULL
            OR v.title ILIKE '%' || $3::varchar || '%'
            OR v.code_prefix ILIKE '%' || $3::varchar || '%'
            OR COALESCE(v.partner_name, '') ILIKE '%' || $3::varchar || '%'
          )
        ORDER BY v.created_at DESC, v.id DESC
        LIMIT $4 OFFSET $5`,
      [statusParam, sourceTypeParam, searchParam, input.limit, offset],
    );

    return {
      rows,
      total: Math.max(0, Number(countRows[0]?.total ?? 0)),
    };
  }

  /**
   * Tra cứu chương trình voucher theo `id`.
   */
  async findVoucherById(
    manager: EntityManager,
    voucherId: string,
  ): Promise<VoucherRow | null> {
    const rows: VoucherRow[] = await manager.query(
      `SELECT id,
              code_prefix,
              title,
              description,
              partner_name,
              source_type,
              partner_license_ref,
              cost_coin,
              benefit_snapshot,
              conditions,
              total_quantity,
              available_quantity,
              issued_count,
              redeemed_count,
              max_per_user,
              valid_from,
              valid_until,
              status,
              created_by_admin_id,
              updated_by_admin_id,
              idempotency_key,
              audit_trail,
              version,
              created_at,
              updated_at
         FROM voucher
        WHERE id = $1
        LIMIT 1`,
      [voucherId],
    );
    return rows[0] ?? null;
  }

  /**
   * Đọc và khóa dòng `voucher` (`FOR UPDATE`) khi cập nhật hoặc import mã / cấp phát voucher.
   */
  async findVoucherByIdForUpdate(
    manager: EntityManager,
    voucherId: string,
  ): Promise<VoucherRow | null> {
    const rows: VoucherRow[] = await manager.query(
      `SELECT id,
              code_prefix,
              title,
              description,
              partner_name,
              source_type,
              partner_license_ref,
              cost_coin,
              benefit_snapshot,
              conditions,
              total_quantity,
              available_quantity,
              issued_count,
              redeemed_count,
              max_per_user,
              valid_from,
              valid_until,
              status,
              created_by_admin_id,
              updated_by_admin_id,
              idempotency_key,
              audit_trail,
              version,
              created_at,
              updated_at
         FROM voucher
        WHERE id = $1
          FOR UPDATE`,
      [voucherId],
    );
    return rows[0] ?? null;
  }

  /**
   * Tra cứu chương trình voucher theo `idempotency_key`.
   */
  async findVoucherByIdempotencyKey(
    manager: EntityManager,
    idempotencyKey: string,
  ): Promise<VoucherRow | null> {
    const rows: VoucherRow[] = await manager.query(
      `SELECT id,
              code_prefix,
              title,
              description,
              partner_name,
              source_type,
              partner_license_ref,
              cost_coin,
              benefit_snapshot,
              conditions,
              total_quantity,
              available_quantity,
              issued_count,
              redeemed_count,
              max_per_user,
              valid_from,
              valid_until,
              status,
              created_by_admin_id,
              updated_by_admin_id,
              idempotency_key,
              audit_trail,
              version,
              created_at,
              updated_at
         FROM voucher
        WHERE idempotency_key = $1
        LIMIT 1`,
      [idempotencyKey],
    );
    return rows[0] ?? null;
  }

  /**
   * Tạo mới chương trình voucher trong bảng `voucher`.
   */
  async insertVoucher(
    manager: EntityManager,
    input: InsertVoucherInput,
  ): Promise<VoucherRow> {
    const rows: VoucherRow[] = await manager.query(
      `INSERT INTO voucher (
         id,
         code_prefix,
         title,
         description,
         partner_name,
         source_type,
         partner_license_ref,
         cost_coin,
         benefit_snapshot,
         conditions,
         total_quantity,
         available_quantity,
         issued_count,
         redeemed_count,
         max_per_user,
         valid_from,
         valid_until,
         status,
         created_by_admin_id,
         updated_by_admin_id,
         idempotency_key,
         audit_trail,
         version,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb,
         $11, $12, 0, 0, $13, $14, $15, $16, $17, $17, $18, $19::jsonb, 1, $20, $20
       )
       RETURNING id,
                 code_prefix,
                 title,
                 description,
                 partner_name,
                 source_type,
                 partner_license_ref,
                 cost_coin,
                 benefit_snapshot,
                 conditions,
                 total_quantity,
                 available_quantity,
                 issued_count,
                 redeemed_count,
                 max_per_user,
                 valid_from,
                 valid_until,
                 status,
                 created_by_admin_id,
                 updated_by_admin_id,
                 idempotency_key,
                 audit_trail,
                 version,
                 created_at,
                 updated_at`,
      [
        input.id,
        input.codePrefix,
        input.title,
        input.description,
        input.partnerName,
        input.sourceType,
        input.partnerLicenseRef,
        input.costCoin,
        JSON.stringify(input.benefitSnapshot),
        JSON.stringify(input.conditions),
        input.totalQuantity,
        input.availableQuantity,
        input.maxPerUser,
        input.validFrom,
        input.validUntil,
        input.status,
        input.adminId,
        input.idempotencyKey,
        JSON.stringify(input.auditTrail),
        input.now,
      ],
    );
    return rows[0];
  }

  /**
   * Cập nhật chương trình voucher có kiểm tra `version` (CAS optimistic locking) và lưu `audit_trail` trước/sau.
   */
  async updateVoucherCas(
    manager: EntityManager,
    input: UpdateVoucherCasInput,
  ): Promise<VoucherRow | null> {
    const rows = await this.queryReturning<VoucherRow>(
      manager,
      `UPDATE voucher
          SET title = $3,
              description = $4,
              partner_name = $5,
              partner_license_ref = $6,
              cost_coin = $7,
              benefit_snapshot = $8::jsonb,
              conditions = $9::jsonb,
              total_quantity = $10,
              available_quantity = $11,
              max_per_user = $12,
              valid_from = $13,
              valid_until = $14,
              status = $15,
              updated_by_admin_id = $16,
              audit_trail = $17::jsonb,
              version = version + 1,
              updated_at = $18
        WHERE id = $1
          AND version = $2
      RETURNING id,
                code_prefix,
                title,
                description,
                partner_name,
                source_type,
                partner_license_ref,
                cost_coin,
                benefit_snapshot,
                conditions,
                total_quantity,
                available_quantity,
                issued_count,
                redeemed_count,
                max_per_user,
                valid_from,
                valid_until,
                status,
                created_by_admin_id,
                updated_by_admin_id,
                idempotency_key,
                audit_trail,
                version,
                created_at,
                updated_at`,
      [
        input.id,
        input.expectedVersion,
        input.title,
        input.description,
        input.partnerName,
        input.partnerLicenseRef,
        input.costCoin,
        JSON.stringify(input.benefitSnapshot),
        JSON.stringify(input.conditions),
        input.totalQuantity,
        input.availableQuantity,
        input.maxPerUser,
        input.validFrom,
        input.validUntil,
        input.status,
        input.adminId,
        JSON.stringify(input.auditTrail),
        input.now,
      ],
    );
    return rows[0] ?? null;
  }

  /**
   * Kiểm tra danh sách `code_fingerprint` đã tồn tại trong bảng `voucher_code` trên toàn hệ thống.
   */
  async findExistingVoucherCodesByFingerprints(
    manager: EntityManager,
    fingerprints: string[],
  ): Promise<VoucherCodeRow[]> {
    if (fingerprints.length === 0) {
      return [];
    }
    const rows: VoucherCodeRow[] = await manager.query(
      `SELECT id,
              voucher_id,
              code_fingerprint,
              code_encrypted,
              masked_code,
              code_last4,
              source_batch_ref,
              status,
              issued_to_user_id,
              issued_at,
              redeemed_at,
              imported_by_admin_id,
              version,
              created_at,
              updated_at
         FROM voucher_code
        WHERE code_fingerprint = ANY($1::varchar[])`,
      [fingerprints],
    );
    return rows;
  }

  /**
   * Thêm một bản ghi mã voucher đã mã hóa `AES-256-GCM` vào bảng `voucher_code`.
   */
  async insertVoucherCode(
    manager: EntityManager,
    input: InsertVoucherCodeInput,
  ): Promise<VoucherCodeRow> {
    const rows: VoucherCodeRow[] = await manager.query(
      `INSERT INTO voucher_code (
         id,
         voucher_id,
         code_fingerprint,
         code_encrypted,
         masked_code,
         code_last4,
         source_batch_ref,
         status,
         issued_to_user_id,
         issued_at,
         redeemed_at,
         imported_by_admin_id,
         version,
         created_at,
         updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'AVAILABLE', NULL, NULL, NULL, $8, 1, $9, $9)
       RETURNING id,
                 voucher_id,
                 code_fingerprint,
                 code_encrypted,
                 masked_code,
                 code_last4,
                 source_batch_ref,
                 status,
                 issued_to_user_id,
                 issued_at,
                 redeemed_at,
                 imported_by_admin_id,
                 version,
                 created_at,
                 updated_at`,
      [
        input.id,
        input.voucherId,
        input.codeFingerprint,
        input.codeEncrypted,
        input.maskedCode,
        input.codeLast4,
        input.sourceBatchRef,
        input.importedByAdminId,
        input.now,
      ],
    );
    return rows[0];
  }

  /**
   * Danh sách lịch sử đổi/sử dụng voucher (`voucher_redemption`) cho Admin có phân trang và lọc `voucherId`, `userId`, `status`, `search`.
   */
  async findAdminVoucherRedemptionsPage(
    manager: EntityManager,
    input: {
      page: number;
      limit: number;
      voucherId?: string;
      userId?: number;
      status?: string;
      search?: string;
    },
  ): Promise<{ rows: VoucherRedemptionRow[]; total: number }> {
    const offset = (input.page - 1) * input.limit;
    const voucherIdParam = input.voucherId ?? null;
    const userIdParam = input.userId !== undefined ? input.userId : null;
    const statusParam = input.status ?? null;
    const searchParam =
      input.search && input.search.trim().length > 0
        ? input.search.trim()
        : null;

    const countRows: Array<{ total: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS total
         FROM voucher_redemption vr
        WHERE ($1::uuid IS NULL OR vr.voucher_id = $1::uuid)
          AND ($2::int IS NULL OR vr.user_id = $2::int)
          AND ($3::varchar IS NULL OR vr.status = $3::varchar)
          AND (
            $4::varchar IS NULL
            OR vr.masked_code ILIKE '%' || $4::varchar || '%'
            OR vr.voucher_title_snapshot ILIKE '%' || $4::varchar || '%'
            OR COALESCE(vr.order_or_usage_ref, '') ILIKE '%' || $4::varchar || '%'
          )`,
      [voucherIdParam, userIdParam, statusParam, searchParam],
    );

    const rows: VoucherRedemptionRow[] = await manager.query(
      `SELECT vr.id,
              vr.user_voucher_id,
              vr.voucher_id,
              vr.voucher_code_id,
              vr.user_id,
              vr.cost_coin,
              vr.debit_ledger_id,
              vr.masked_code,
              vr.voucher_title_snapshot,
              vr.benefit_snapshot,
              vr.conditions_snapshot,
              vr.status,
              vr.channel,
              vr.order_or_usage_ref,
              vr.redeemed_at,
              vr.used_at,
              vr.idempotency_key,
              vr.audit_metadata,
              vr.version,
              vr.created_at,
              vr.updated_at
         FROM voucher_redemption vr
        WHERE ($1::uuid IS NULL OR vr.voucher_id = $1::uuid)
          AND ($2::int IS NULL OR vr.user_id = $2::int)
          AND ($3::varchar IS NULL OR vr.status = $3::varchar)
          AND (
            $4::varchar IS NULL
            OR vr.masked_code ILIKE '%' || $4::varchar || '%'
            OR vr.voucher_title_snapshot ILIKE '%' || $4::varchar || '%'
            OR COALESCE(vr.order_or_usage_ref, '') ILIKE '%' || $4::varchar || '%'
          )
        ORDER BY vr.redeemed_at DESC, vr.id DESC
        LIMIT $5 OFFSET $6`,
      [
        voucherIdParam,
        userIdParam,
        statusParam,
        searchParam,
        input.limit,
        offset,
      ],
    );

    return {
      rows,
      total: Math.max(0, Number(countRows[0]?.total ?? 0)),
    };
  }

  /**
   * M10 (P32): Danh sách voucher đang mở bán (`status = 'ACTIVE'`), trong thời hạn hiệu lực (`valid_from <= now < valid_until`)
   * và còn tồn kho (`available_quantity > 0` trừ khi `includeOutOfStock = true`).
   */
  async findPublicActiveVouchersPage(
    manager: EntityManager,
    input: {
      page: number;
      limit: number;
      sourceType?: string;
      maxCostCoin?: number;
      search?: string;
      includeOutOfStock?: boolean;
      now: Date;
    },
  ): Promise<{ rows: VoucherRow[]; total: number }> {
    const offset = (input.page - 1) * input.limit;
    const sourceTypeParam = input.sourceType ?? null;
    const maxCostCoinParam =
      input.maxCostCoin !== undefined ? input.maxCostCoin : null;
    const searchParam =
      input.search && input.search.trim().length > 0
        ? input.search.trim()
        : null;
    const includeOutOfStockParam = Boolean(input.includeOutOfStock);

    const countRows: Array<{ total: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS total
         FROM voucher v
        WHERE v.status = 'ACTIVE'
          AND v.valid_from <= $1
          AND v.valid_until > $1
          AND ($2::boolean = TRUE OR v.available_quantity > 0)
          AND ($3::varchar IS NULL OR v.source_type = $3::varchar)
          AND ($4::int IS NULL OR v.cost_coin <= $4::int)
          AND (
            $5::varchar IS NULL
            OR v.title ILIKE '%' || $5::varchar || '%'
            OR v.code_prefix ILIKE '%' || $5::varchar || '%'
            OR COALESCE(v.partner_name, '') ILIKE '%' || $5::varchar || '%'
          )`,
      [
        input.now,
        includeOutOfStockParam,
        sourceTypeParam,
        maxCostCoinParam,
        searchParam,
      ],
    );

    const rows: VoucherRow[] = await manager.query(
      `SELECT v.id,
              v.code_prefix,
              v.title,
              v.description,
              v.partner_name,
              v.source_type,
              v.partner_license_ref,
              v.cost_coin,
              v.benefit_snapshot,
              v.conditions,
              v.total_quantity,
              v.available_quantity,
              v.issued_count,
              v.redeemed_count,
              v.max_per_user,
              v.valid_from,
              v.valid_until,
              v.status,
              v.created_by_admin_id,
              v.updated_by_admin_id,
              v.idempotency_key,
              v.audit_trail,
              v.version,
              v.created_at,
              v.updated_at
         FROM voucher v
        WHERE v.status = 'ACTIVE'
          AND v.valid_from <= $1
          AND v.valid_until > $1
          AND ($2::boolean = TRUE OR v.available_quantity > 0)
          AND ($3::varchar IS NULL OR v.source_type = $3::varchar)
          AND ($4::int IS NULL OR v.cost_coin <= $4::int)
          AND (
            $5::varchar IS NULL
            OR v.title ILIKE '%' || $5::varchar || '%'
            OR v.code_prefix ILIKE '%' || $5::varchar || '%'
            OR COALESCE(v.partner_name, '') ILIKE '%' || $5::varchar || '%'
          )
        ORDER BY v.created_at DESC, v.id DESC
        LIMIT $6 OFFSET $7`,
      [
        input.now,
        includeOutOfStockParam,
        sourceTypeParam,
        maxCostCoinParam,
        searchParam,
        input.limit,
        offset,
      ],
    );

    return {
      rows,
      total: Math.max(0, Number(countRows[0]?.total ?? 0)),
    };
  }

  /**
   * M10 (P32): Tra cứu và khóa chương trình voucher theo `code_prefix` hoặc `id` (`FOR UPDATE`)
   * phục vụ tích hợp nguyên tử với Vòng quay may mắn (`rewardType = 'VOUCHER'`).
   */
  async findVoucherByCampaignCodeOrIdForUpdate(
    manager: EntityManager,
    codeOrId: string,
  ): Promise<VoucherRow | null> {
    const rows: VoucherRow[] = await manager.query(
      `SELECT id,
              code_prefix,
              title,
              description,
              partner_name,
              source_type,
              partner_license_ref,
              cost_coin,
              benefit_snapshot,
              conditions,
              total_quantity,
              available_quantity,
              issued_count,
              redeemed_count,
              max_per_user,
              valid_from,
              valid_until,
              status,
              created_by_admin_id,
              updated_by_admin_id,
              idempotency_key,
              audit_trail,
              version,
              created_at,
              updated_at
         FROM voucher
        WHERE UPPER(code_prefix) = UPPER($1)
           OR id::text = $1
        ORDER BY CASE WHEN status = 'ACTIVE' THEN 0 ELSE 1 END ASC,
                 available_quantity DESC,
                 created_at DESC
        LIMIT 1
          FOR UPDATE`,
      [codeOrId],
    );
    return rows[0] ?? null;
  }

  /**
   * Đếm số lượng voucher người dùng `userId` đã ĐỔI BẰNG XU (`channel = 'WALLET_EXCHANGE'`)
   * thuộc chương trình `voucherId` (không tính `REVOKED` và không tính voucher trúng thưởng
   * từ Vòng quay may mắn `LUCKY_SPIN` — người dùng trúng vòng quay vẫn có thể đổi thêm bằng xu).
   */
  async countUserVouchersForCampaign(
    manager: EntityManager,
    userId: number,
    voucherId: string,
  ): Promise<number> {
    const channelExpr = `COALESCE(
      NULLIF(UPPER(BTRIM(vr.channel)), ''),
      CASE
        WHEN uv.cost_coin_paid = 0 AND COALESCE(uv.idempotency_key, '') LIKE 'spin-voucher:%' THEN 'LUCKY_SPIN'
        ELSE 'WALLET_EXCHANGE'
      END
    )`;
    const rows: Array<{ count: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS count
         FROM user_voucher uv
         LEFT JOIN voucher_redemption vr ON vr.user_voucher_id = uv.id
        WHERE uv.user_id = $1
          AND uv.voucher_id = $2
          AND uv.status <> 'REVOKED'
          AND ${channelExpr} = 'WALLET_EXCHANGE'`,
      [userId, voucherId],
    );
    return Math.max(0, Number(rows[0]?.count ?? 0));
  }

  /**
   * Tìm `user_voucher` theo `(user_id, idempotency_key)` phục vụ Idempotent Replay.
   */
  async findUserVoucherByIdempotencyKey(
    manager: EntityManager,
    userId: number,
    idempotencyKey: string,
  ): Promise<UserVoucherRow | null> {
    const rows: UserVoucherRow[] = await manager.query(
      `SELECT id,
              user_id,
              voucher_id,
              voucher_code_id,
              cost_coin_paid,
              debit_ledger_id,
              masked_code,
              committed_title,
              committed_benefit,
              committed_conditions,
              valid_from,
              valid_until,
              status,
              issued_at,
              redeemed_at,
              idempotency_key,
              version,
              created_at,
              updated_at
         FROM user_voucher
        WHERE user_id = $1
          AND idempotency_key = $2
        LIMIT 1`,
      [userId, idempotencyKey],
    );
    return rows[0] ?? null;
  }

  /**
   * Tìm `user_voucher` theo `id`.
   */
  async findUserVoucherById(
    manager: EntityManager,
    id: string,
  ): Promise<UserVoucherRow | null> {
    const rows: UserVoucherRow[] = await manager.query(
      `SELECT id,
              user_id,
              voucher_id,
              voucher_code_id,
              cost_coin_paid,
              debit_ledger_id,
              masked_code,
              committed_title,
              committed_benefit,
              committed_conditions,
              valid_from,
              valid_until,
              status,
              issued_at,
              redeemed_at,
              idempotency_key,
              version,
              created_at,
              updated_at
         FROM user_voucher
        WHERE id = $1
        LIMIT 1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /**
   * Danh sách `user_voucher` của `userId` thuộc chương trình `voucherId`.
   */
  async findUserVouchersByUserAndVoucher(
    manager: EntityManager,
    userId: number,
    voucherId: string,
  ): Promise<UserVoucherRow[]> {
    const rows: UserVoucherRow[] = await manager.query(
      `SELECT id,
              user_id,
              voucher_id,
              voucher_code_id,
              cost_coin_paid,
              debit_ledger_id,
              masked_code,
              committed_title,
              committed_benefit,
              committed_conditions,
              valid_from,
              valid_until,
              status,
              issued_at,
              redeemed_at,
              idempotency_key,
              version,
              created_at,
              updated_at
         FROM user_voucher
        WHERE user_id = $1
          AND voucher_id = $2
        ORDER BY created_at DESC, id DESC`,
      [userId, voucherId],
    );
    return rows;
  }

  /**
   * Danh sách kho voucher của chính chủ (`GET /api/v1/vouchers/me`) gồm tất cả voucher đã đổi bằng xu
   * và voucher trúng thưởng, hỗ trợ phân trang và lọc theo `status`, `voucherId`, `channel`, `search`.
   */
  async findOwnerUserVouchersPage(
    manager: EntityManager,
    input: {
      userId: number;
      page: number;
      limit: number;
      status?: string;
      voucherId?: string;
      channel?: string;
      search?: string;
      now?: Date;
    },
  ): Promise<{ rows: UserVoucherRow[]; total: number }> {
    const offset = (input.page - 1) * input.limit;
    const statusParam = input.status ?? null;
    const voucherIdParam = input.voucherId ?? null;
    const channelParam = input.channel ?? null;
    const searchParam =
      input.search && input.search.trim().length > 0
        ? input.search.trim()
        : null;
    const nowParam = input.now ?? new Date();

    const channelExpr = `COALESCE(
      NULLIF(UPPER(BTRIM(vr.channel)), ''),
      CASE
        WHEN uv.cost_coin_paid = 0 AND COALESCE(uv.idempotency_key, '') LIKE 'spin-voucher:%' THEN 'LUCKY_SPIN'
        ELSE 'WALLET_EXCHANGE'
      END
    )`;

    const countRows: Array<{ total: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS total
         FROM user_voucher uv
         LEFT JOIN voucher_redemption vr ON vr.user_voucher_id = uv.id
         LEFT JOIN voucher v ON v.id = uv.voucher_id
        WHERE uv.user_id = $1
          AND (
            $2::varchar IS NULL
            OR ($2::varchar = 'ISSUED' AND uv.status = 'ISSUED' AND uv.valid_until > $6)
            OR ($2::varchar = 'EXPIRED' AND (uv.status = 'EXPIRED' OR (uv.status = 'ISSUED' AND uv.valid_until <= $6)))
            OR ($2::varchar NOT IN ('ISSUED', 'EXPIRED') AND uv.status = $2::varchar)
          )
          AND ($3::uuid IS NULL OR uv.voucher_id = $3::uuid)
          AND ($4::varchar IS NULL OR ${channelExpr} = $4::varchar)
          AND (
            $5::varchar IS NULL
            OR uv.committed_title ILIKE '%' || $5::varchar || '%'
            OR COALESCE(v.code_prefix, '') ILIKE '%' || $5::varchar || '%'
            OR COALESCE(v.partner_name, '') ILIKE '%' || $5::varchar || '%'
            OR uv.masked_code ILIKE '%' || $5::varchar || '%'
          )`,
      [
        input.userId,
        statusParam,
        voucherIdParam,
        channelParam,
        searchParam,
        nowParam,
      ],
    );

    const rows: UserVoucherRow[] = await manager.query(
      `SELECT uv.id,
              uv.user_id,
              uv.voucher_id,
              uv.voucher_code_id,
              uv.cost_coin_paid,
              uv.debit_ledger_id,
              uv.masked_code,
              uv.committed_title,
              uv.committed_benefit,
              uv.committed_conditions,
              uv.valid_from,
              uv.valid_until,
              uv.status,
              uv.issued_at,
              uv.redeemed_at,
              uv.idempotency_key,
              uv.version,
              uv.created_at,
              uv.updated_at
         FROM user_voucher uv
         LEFT JOIN voucher_redemption vr ON vr.user_voucher_id = uv.id
         LEFT JOIN voucher v ON v.id = uv.voucher_id
        WHERE uv.user_id = $1
          AND (
            $2::varchar IS NULL
            OR ($2::varchar = 'ISSUED' AND uv.status = 'ISSUED' AND uv.valid_until > $6)
            OR ($2::varchar = 'EXPIRED' AND (uv.status = 'EXPIRED' OR (uv.status = 'ISSUED' AND uv.valid_until <= $6)))
            OR ($2::varchar NOT IN ('ISSUED', 'EXPIRED') AND uv.status = $2::varchar)
          )
          AND ($3::uuid IS NULL OR uv.voucher_id = $3::uuid)
          AND ($4::varchar IS NULL OR ${channelExpr} = $4::varchar)
          AND (
            $5::varchar IS NULL
            OR uv.committed_title ILIKE '%' || $5::varchar || '%'
            OR COALESCE(v.code_prefix, '') ILIKE '%' || $5::varchar || '%'
            OR COALESCE(v.partner_name, '') ILIKE '%' || $5::varchar || '%'
            OR uv.masked_code ILIKE '%' || $5::varchar || '%'
          )
        ORDER BY uv.created_at DESC, uv.id DESC
        LIMIT $7 OFFSET $8`,
      [
        input.userId,
        statusParam,
        voucherIdParam,
        channelParam,
        searchParam,
        nowParam,
        input.limit,
        offset,
      ],
    );

    return {
      rows,
      total: Math.max(0, Number(countRows[0]?.total ?? 0)),
    };
  }

  /**
   * Thống kê tổng quan kho voucher của chính chủ (`totalAll`, đã đổi bằng xu, trúng thưởng, sẵn dùng, đã dùng, hết hạn).
   */
  async getOwnerUserVoucherSummary(
    manager: EntityManager,
    userId: number,
    now: Date,
  ): Promise<{
    totalAll: number;
    exchangedCount: number;
    rewardWonCount: number;
    usableCount: number;
    usedCount: number;
    expiredCount: number;
  }> {
    const channelExpr = `COALESCE(
      NULLIF(UPPER(BTRIM(vr.channel)), ''),
      CASE
        WHEN uv.cost_coin_paid = 0 AND COALESCE(uv.idempotency_key, '') LIKE 'spin-voucher:%' THEN 'LUCKY_SPIN'
        ELSE 'WALLET_EXCHANGE'
      END
    )`;

    const rows: Array<{
      total_all: number | string;
      exchanged_count: number | string;
      reward_won_count: number | string;
      usable_count: number | string;
      used_count: number | string;
      expired_count: number | string;
    }> = await manager.query(
      `/* USER_VOUCHER_VAULT_SUMMARY */
       SELECT COUNT(*)::int AS total_all,
              COUNT(*) FILTER (WHERE ${channelExpr} = 'WALLET_EXCHANGE')::int AS exchanged_count,
              COUNT(*) FILTER (WHERE ${channelExpr} <> 'WALLET_EXCHANGE')::int AS reward_won_count,
              COUNT(*) FILTER (WHERE uv.status = 'ISSUED' AND uv.valid_until > $2)::int AS usable_count,
              COUNT(*) FILTER (WHERE uv.status = 'REDEEMED')::int AS used_count,
              COUNT(*) FILTER (WHERE uv.status = 'EXPIRED' OR (uv.status = 'ISSUED' AND uv.valid_until <= $2))::int AS expired_count
         FROM user_voucher uv
         LEFT JOIN voucher_redemption vr ON vr.user_voucher_id = uv.id
        WHERE uv.user_id = $1`,
      [userId, now],
    );

    const row = rows[0];
    return {
      totalAll: Math.max(0, Number(row?.total_all ?? 0)),
      exchangedCount: Math.max(0, Number(row?.exchanged_count ?? 0)),
      rewardWonCount: Math.max(0, Number(row?.reward_won_count ?? 0)),
      usableCount: Math.max(0, Number(row?.usable_count ?? 0)),
      usedCount: Math.max(0, Number(row?.used_count ?? 0)),
      expiredCount: Math.max(0, Number(row?.expired_count ?? 0)),
    };
  }

  /**
   * Khóa 1 mã voucher đang `AVAILABLE` (`FOR UPDATE`) của chương trình `voucherId` để cấp phát nguyên tử chống oversell.
   */
  async lockNextAvailableVoucherCodeForUpdate(
    manager: EntityManager,
    voucherId: string,
  ): Promise<VoucherCodeRow | null> {
    const rows: VoucherCodeRow[] = await manager.query(
      `SELECT id,
              voucher_id,
              code_fingerprint,
              code_encrypted,
              masked_code,
              code_last4,
              source_batch_ref,
              status,
              issued_to_user_id,
              issued_at,
              redeemed_at,
              imported_by_admin_id,
              version,
              created_at,
              updated_at
         FROM voucher_code
        WHERE voucher_id = $1
          AND status = 'AVAILABLE'
        ORDER BY created_at ASC, id ASC
        LIMIT 1
          FOR UPDATE`,
      [voucherId],
    );
    return rows[0] ?? null;
  }

  /**
   * Tìm `voucher_code` theo `id`.
   */
  async findVoucherCodeById(
    manager: EntityManager,
    id: string,
  ): Promise<VoucherCodeRow | null> {
    const rows: VoucherCodeRow[] = await manager.query(
      `SELECT id,
              voucher_id,
              code_fingerprint,
              code_encrypted,
              masked_code,
              code_last4,
              source_batch_ref,
              status,
              issued_to_user_id,
              issued_at,
              redeemed_at,
              imported_by_admin_id,
              version,
              created_at,
              updated_at
         FROM voucher_code
        WHERE id = $1
        LIMIT 1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /**
   * Đánh dấu `voucher_code` từ `AVAILABLE -> ISSUED` kèm CAS `version`.
   */
  async markVoucherCodeIssuedCas(
    manager: EntityManager,
    input: {
      id: string;
      expectedVersion: number;
      userId: number;
      now: Date;
    },
  ): Promise<VoucherCodeRow | null> {
    const rows = await this.queryReturning<VoucherCodeRow>(
      manager,
      `UPDATE voucher_code
          SET status = 'ISSUED',
              issued_to_user_id = $3,
              issued_at = $4,
              version = version + 1,
              updated_at = $4
        WHERE id = $1
          AND status = 'AVAILABLE'
          AND version = $2
      RETURNING id,
                voucher_id,
                code_fingerprint,
                code_encrypted,
                masked_code,
                code_last4,
                source_batch_ref,
                status,
                issued_to_user_id,
                issued_at,
                redeemed_at,
                imported_by_admin_id,
                version,
                created_at,
                updated_at`,
      [input.id, input.expectedVersion, input.userId, input.now],
    );
    return rows[0] ?? null;
  }

  /**
   * Giảm `available_quantity` đi 1 và tăng `issued_count` lên 1 nguyên tử (với điều kiện `available_quantity > 0` và `version = expectedVersion`).
   */
  async decrementVoucherAvailableStockCas(
    manager: EntityManager,
    input: {
      id: string;
      expectedVersion: number;
      now: Date;
    },
  ): Promise<VoucherRow | null> {
    const rows = await this.queryReturning<VoucherRow>(
      manager,
      `UPDATE voucher
          SET available_quantity = available_quantity - 1,
              issued_count = issued_count + 1,
              version = version + 1,
              updated_at = $3
        WHERE id = $1
          AND version = $2
          AND available_quantity > 0
      RETURNING id,
                code_prefix,
                title,
                description,
                partner_name,
                source_type,
                partner_license_ref,
                cost_coin,
                benefit_snapshot,
                conditions,
                total_quantity,
                available_quantity,
                issued_count,
                redeemed_count,
                max_per_user,
                valid_from,
                valid_until,
                status,
                created_by_admin_id,
                updated_by_admin_id,
                idempotency_key,
                audit_trail,
                version,
                created_at,
                updated_at`,
      [input.id, input.expectedVersion, input.now],
    );
    return rows[0] ?? null;
  }

  /**
   * Tạo bản ghi `user_voucher` khi cấp phát mã voucher cho người dùng.
   */
  async insertUserVoucher(
    manager: EntityManager,
    input: InsertUserVoucherInput,
  ): Promise<UserVoucherRow> {
    const rows: UserVoucherRow[] = await manager.query(
      `INSERT INTO user_voucher (
         id,
         user_id,
         voucher_id,
         voucher_code_id,
         cost_coin_paid,
         debit_ledger_id,
         masked_code,
         committed_title,
         committed_benefit,
         committed_conditions,
         valid_from,
         valid_until,
         status,
         issued_at,
         redeemed_at,
         idempotency_key,
         version,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12, $13, $14, NULL, $15, 1, $14, $14
       )
       RETURNING id,
                 user_id,
                 voucher_id,
                 voucher_code_id,
                 cost_coin_paid,
                 debit_ledger_id,
                 masked_code,
                 committed_title,
                 committed_benefit,
                 committed_conditions,
                 valid_from,
                 valid_until,
                 status,
                 issued_at,
                 redeemed_at,
                 idempotency_key,
                 version,
                 created_at,
                 updated_at`,
      [
        input.id,
        input.userId,
        input.voucherId,
        input.voucherCodeId,
        input.costCoinPaid,
        input.debitLedgerId,
        input.maskedCode,
        input.committedTitle,
        JSON.stringify(input.committedBenefit),
        JSON.stringify(input.committedConditions),
        input.validFrom,
        input.validUntil,
        input.status,
        input.now,
        input.idempotencyKey,
      ],
    );
    return rows[0];
  }

  /**
   * Tạo bản ghi `voucher_redemption` ghi nhận lịch sử đổi/nhận voucher.
   */
  async insertVoucherRedemption(
    manager: EntityManager,
    input: InsertVoucherRedemptionInput,
  ): Promise<VoucherRedemptionRow> {
    const rows: VoucherRedemptionRow[] = await manager.query(
      `INSERT INTO voucher_redemption (
         id,
         user_voucher_id,
         voucher_id,
         voucher_code_id,
         user_id,
         cost_coin,
         debit_ledger_id,
         masked_code,
         voucher_title_snapshot,
         benefit_snapshot,
         conditions_snapshot,
         status,
         channel,
         order_or_usage_ref,
         redeemed_at,
         used_at,
         idempotency_key,
         audit_metadata,
         version,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13, $14, $15, NULL, $16, $17::jsonb, 1, $15, $15
       )
       RETURNING id,
                 user_voucher_id,
                 voucher_id,
                 voucher_code_id,
                 user_id,
                 cost_coin,
                 debit_ledger_id,
                 masked_code,
                 voucher_title_snapshot,
                 benefit_snapshot,
                 conditions_snapshot,
                 status,
                 channel,
                 order_or_usage_ref,
                 redeemed_at,
                 used_at,
                 idempotency_key,
                 audit_metadata,
                 version,
                 created_at,
                 updated_at`,
      [
        input.id,
        input.userVoucherId,
        input.voucherId,
        input.voucherCodeId,
        input.userId,
        input.costCoin,
        input.debitLedgerId,
        input.maskedCode,
        input.voucherTitleSnapshot,
        JSON.stringify(input.benefitSnapshot),
        JSON.stringify(input.conditionsSnapshot),
        input.status,
        input.channel,
        input.orderOrUsageRef,
        input.now,
        input.idempotencyKey,
        JSON.stringify(input.auditMetadata ?? {}),
      ],
    );
    return rows[0];
  }

  /**
   * Tra cứu `voucher_redemption` theo `user_voucher_id`.
   */
  async findVoucherRedemptionByUserVoucherId(
    manager: EntityManager,
    userVoucherId: string,
  ): Promise<VoucherRedemptionRow | null> {
    const rows: VoucherRedemptionRow[] = await manager.query(
      `SELECT id,
              user_voucher_id,
              voucher_id,
              voucher_code_id,
              user_id,
              cost_coin,
              debit_ledger_id,
              masked_code,
              voucher_title_snapshot,
              benefit_snapshot,
              conditions_snapshot,
              status,
              channel,
              order_or_usage_ref,
              redeemed_at,
              used_at,
              idempotency_key,
              audit_metadata,
              version,
              created_at,
              updated_at
         FROM voucher_redemption
        WHERE user_voucher_id = $1
        LIMIT 1`,
      [userVoucherId],
    );
    return rows[0] ?? null;
  }

  /**
   * Đọc lịch sử phiên bản `coin_settings` theo `version DESC, id DESC`.
   * Nếu chưa chạy migration M020 (`42P01`/`42703`), trả mảng rỗng để fallback an toàn.
   */
  async findCoinSettingsHistory(
    manager: EntityManager,
    limit = 20,
  ): Promise<CoinSettingsRow[]> {
    try {
      return await manager.query(
        `SELECT id,
                version,
                status,
                checkin_enabled,
                checkin_base_coins,
                checkin_milestone_streak_days,
                checkin_milestone_coins,
                checkin_schedule_days,
                referral_enabled,
                referral_eligible_stage,
                referral_referrer_reward_coin,
                referral_referee_reward_coin,
                lucky_spin_free_enabled,
                lucky_spin_paid_enabled,
                lucky_spin_paid_cost_coin,
                lucky_spin_daily_paid_limit,
                effective_at,
                updated_by_admin_id,
                change_reason,
                audit_metadata,
                created_at,
                updated_at
           FROM coin_settings
          ORDER BY version DESC, id DESC
          LIMIT $1`,
        [limit],
      );
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42P01' || code === '42703') {
        return [];
      }
      throw error;
    }
  }

  /**
   * Đọc và khóa dòng `coin_settings` có `version` cao nhất (`FOR UPDATE`) để tuần tự hóa thao tác ghi của Admin.
   */
  async findLatestCoinSettingsForUpdate(
    manager: EntityManager,
  ): Promise<CoinSettingsRow | null> {
    try {
      const rows: CoinSettingsRow[] = await manager.query(
        `SELECT id,
                version,
                status,
                checkin_enabled,
                checkin_base_coins,
                checkin_milestone_streak_days,
                checkin_milestone_coins,
                checkin_schedule_days,
                referral_enabled,
                referral_eligible_stage,
                referral_referrer_reward_coin,
                referral_referee_reward_coin,
                lucky_spin_free_enabled,
                lucky_spin_paid_enabled,
                lucky_spin_paid_cost_coin,
                lucky_spin_daily_paid_limit,
                effective_at,
                updated_by_admin_id,
                change_reason,
                audit_metadata,
                created_at,
                updated_at
           FROM coin_settings
          ORDER BY version DESC, id DESC
          LIMIT 1
            FOR UPDATE`,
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
   * Đọc phiên bản `coin_settings` đã có hiệu lực tại thời điểm `now` (`effective_at <= now`).
   */
  async findEffectiveCoinSettings(
    manager: EntityManager,
    now: Date,
  ): Promise<CoinSettingsRow | null> {
    try {
      const rows: CoinSettingsRow[] = await manager.query(
        `SELECT id,
                version,
                status,
                checkin_enabled,
                checkin_base_coins,
                checkin_milestone_streak_days,
                checkin_milestone_coins,
                checkin_schedule_days,
                referral_enabled,
                referral_eligible_stage,
                referral_referrer_reward_coin,
                referral_referee_reward_coin,
                lucky_spin_free_enabled,
                lucky_spin_paid_enabled,
                lucky_spin_paid_cost_coin,
                lucky_spin_daily_paid_limit,
                effective_at,
                updated_by_admin_id,
                change_reason,
                audit_metadata,
                created_at,
                updated_at
           FROM coin_settings
          WHERE effective_at <= $1
          ORDER BY effective_at DESC, version DESC, id DESC
          LIMIT 1`,
        [now],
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
   * Chuyển các bản ghi `coin_settings` đang `ACTIVE` (hoặc `SCHEDULED` đã đến hạn) sang `ARCHIVED`
   * khi ban hành phiên bản có hiệu lực ngay.
   */
  async archiveActiveCoinSettings(
    manager: EntityManager,
    now: Date,
  ): Promise<void> {
    await manager.query(
      `UPDATE coin_settings
          SET status = 'ARCHIVED',
              updated_at = $1
        WHERE status = 'ACTIVE'
           OR (status = 'SCHEDULED' AND effective_at <= $1)`,
      [now],
    );
  }

  /**
   * Thêm mới phiên bản `coin_settings` (`UNIQUE(version)` đảm bảo chống đua ghi đồng thời).
   */
  async insertCoinSettingsVersion(
    manager: EntityManager,
    input: InsertCoinSettingsInput,
  ): Promise<CoinSettingsRow> {
    const rows: CoinSettingsRow[] = await manager.query(
      `INSERT INTO coin_settings (
         version,
         status,
         checkin_enabled,
         checkin_base_coins,
         checkin_milestone_streak_days,
         checkin_milestone_coins,
         checkin_schedule_days,
         referral_enabled,
         referral_eligible_stage,
         referral_referrer_reward_coin,
         referral_referee_reward_coin,
         lucky_spin_free_enabled,
         lucky_spin_paid_enabled,
         lucky_spin_paid_cost_coin,
         lucky_spin_daily_paid_limit,
         effective_at,
         updated_by_admin_id,
         change_reason,
         audit_metadata,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19::jsonb, $20, $20
       )
       RETURNING id,
                 version,
                 status,
                 checkin_enabled,
                 checkin_base_coins,
                 checkin_milestone_streak_days,
                 checkin_milestone_coins,
                 checkin_schedule_days,
                 referral_enabled,
                 referral_eligible_stage,
                 referral_referrer_reward_coin,
                 referral_referee_reward_coin,
                 lucky_spin_free_enabled,
                 lucky_spin_paid_enabled,
                 lucky_spin_paid_cost_coin,
                 lucky_spin_daily_paid_limit,
                 effective_at,
                 updated_by_admin_id,
                 change_reason,
                 audit_metadata,
                 created_at,
                 updated_at`,
      [
        input.version,
        input.status,
        input.checkinEnabled,
        input.checkinBaseCoins,
        input.checkinMilestoneStreakDays,
        input.checkinMilestoneCoins,
        input.checkinScheduleDays,
        input.referralEnabled,
        input.referralEligibleStage,
        input.referralReferrerRewardCoin,
        input.referralRefereeRewardCoin,
        input.luckySpinFreeEnabled,
        input.luckySpinPaidEnabled,
        input.luckySpinPaidCostCoin,
        input.luckySpinDailyPaidLimit,
        input.effectiveAt,
        input.updatedByAdminId,
        input.changeReason,
        JSON.stringify(input.auditMetadata),
        input.now,
      ],
    );
    return rows[0];
  }

  /**
   * Đọc lịch sử phiên bản `withdrawal_settings` theo `version DESC, id DESC`.
   */
  async findWithdrawalSettingsHistory(
    manager: EntityManager,
    limit = 20,
  ): Promise<WithdrawalSettingsRow[]> {
    try {
      return await manager.query(
        `SELECT id,
                version,
                status,
                enabled,
                withdrawable_policy_enabled,
                allowed_withdrawable_sources,
                min_coin_amount,
                max_coin_amount,
                daily_max_coin,
                daily_max_count,
                cooldown_seconds,
                auto_reject_enabled,
                pending_auto_reject_after_hours,
                effective_at,
                updated_by_admin_id,
                change_reason,
                audit_metadata,
                created_at,
                updated_at
           FROM withdrawal_settings
          ORDER BY version DESC, id DESC
          LIMIT $1`,
        [limit],
      );
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42P01' || code === '42703') {
        return [];
      }
      throw error;
    }
  }

  /**
   * Đọc và khóa dòng `withdrawal_settings` có `version` cao nhất (`FOR UPDATE`).
   */
  async findLatestWithdrawalSettingsForUpdate(
    manager: EntityManager,
  ): Promise<WithdrawalSettingsRow | null> {
    try {
      const rows: WithdrawalSettingsRow[] = await manager.query(
        `SELECT id,
                version,
                status,
                enabled,
                withdrawable_policy_enabled,
                allowed_withdrawable_sources,
                min_coin_amount,
                max_coin_amount,
                daily_max_coin,
                daily_max_count,
                cooldown_seconds,
                auto_reject_enabled,
                pending_auto_reject_after_hours,
                effective_at,
                updated_by_admin_id,
                change_reason,
                audit_metadata,
                created_at,
                updated_at
           FROM withdrawal_settings
          ORDER BY version DESC, id DESC
          LIMIT 1
            FOR UPDATE`,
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
   * Đọc phiên bản `withdrawal_settings` đã đến thời điểm có hiệu lực (`effective_at <= now`).
   */
  async findEffectiveWithdrawalSettings(
    manager: EntityManager,
    now: Date,
  ): Promise<WithdrawalSettingsRow | null> {
    try {
      const rows: WithdrawalSettingsRow[] = await manager.query(
        `SELECT id,
                version,
                status,
                enabled,
                withdrawable_policy_enabled,
                allowed_withdrawable_sources,
                min_coin_amount,
                max_coin_amount,
                daily_max_coin,
                daily_max_count,
                cooldown_seconds,
                auto_reject_enabled,
                pending_auto_reject_after_hours,
                effective_at,
                updated_by_admin_id,
                change_reason,
                audit_metadata,
                created_at,
                updated_at
           FROM withdrawal_settings
          WHERE effective_at <= $1
          ORDER BY effective_at DESC, version DESC, id DESC
          LIMIT 1`,
        [now],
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
   * Chuyển các bản ghi `withdrawal_settings` đang `ACTIVE` (hoặc `SCHEDULED` đã đến hạn) sang `ARCHIVED`.
   */
  async archiveActiveWithdrawalSettings(
    manager: EntityManager,
    now: Date,
  ): Promise<void> {
    await manager.query(
      `UPDATE withdrawal_settings
          SET status = 'ARCHIVED',
              updated_at = $1
        WHERE status = 'ACTIVE'
           OR (status = 'SCHEDULED' AND effective_at <= $1)`,
      [now],
    );
  }

  /**
   * Thêm mới phiên bản `withdrawal_settings` (`UNIQUE(version)` chống ghi đè đồng thời).
   */
  async insertWithdrawalSettingsVersion(
    manager: EntityManager,
    input: InsertWithdrawalSettingsInput,
  ): Promise<WithdrawalSettingsRow> {
    const rows: WithdrawalSettingsRow[] = await manager.query(
      `INSERT INTO withdrawal_settings (
         version,
         status,
         enabled,
         withdrawable_policy_enabled,
         allowed_withdrawable_sources,
         min_coin_amount,
         max_coin_amount,
         daily_max_coin,
         daily_max_count,
         cooldown_seconds,
         auto_reject_enabled,
         pending_auto_reject_after_hours,
         effective_at,
         updated_by_admin_id,
         change_reason,
         audit_metadata,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17, $17
       )
       RETURNING id,
                 version,
                 status,
                 enabled,
                 withdrawable_policy_enabled,
                 allowed_withdrawable_sources,
                 min_coin_amount,
                 max_coin_amount,
                 daily_max_coin,
                 daily_max_count,
                 cooldown_seconds,
                 auto_reject_enabled,
                 pending_auto_reject_after_hours,
                 effective_at,
                 updated_by_admin_id,
                 change_reason,
                 audit_metadata,
                 created_at,
                 updated_at`,
      [
        input.version,
        input.status,
        input.enabled,
        input.withdrawablePolicyEnabled,
        JSON.stringify(input.allowedWithdrawableSources),
        input.minCoinAmount,
        input.maxCoinAmount,
        input.dailyMaxCoin,
        input.dailyMaxCount,
        input.cooldownSeconds,
        input.autoRejectEnabled,
        input.pendingAutoRejectAfterHours,
        input.effectiveAt,
        input.updatedByAdminId,
        input.changeReason,
        JSON.stringify(input.auditMetadata),
        input.now,
      ],
    );
    return rows[0];
  }

  /**
   * Đọc danh sách lịch sử quy tắc tỷ giá quy đổi (`coin_conversion_rule`) theo `version DESC, id DESC`.
   */
  async findCoinConversionRulesHistory(
    manager: EntityManager,
    limit = 50,
  ): Promise<CoinConversionRuleRow[]> {
    try {
      return await manager.query(
        `SELECT id,
                version,
                status,
                enabled,
                withdrawable_policy_enabled,
                allowed_withdrawable_sources,
                coin_unit,
                vnd_unit,
                rounding_mode,
                min_coin_amount,
                max_coin_amount,
                fee_type,
                flat_fee_vnd,
                fee_bps,
                min_net_vnd,
                quote_ttl_seconds,
                auto_reject_enabled,
                pending_auto_reject_after_hours,
                effective_at,
                expires_at,
                updated_by_admin_id,
                change_reason,
                audit_metadata,
                created_at,
                updated_at
           FROM coin_conversion_rule
          ORDER BY version DESC, id DESC
          LIMIT $1`,
        [limit],
      );
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42P01' || code === '42703') {
        return [];
      }
      throw error;
    }
  }

  /**
   * Khóa toàn bộ các dòng `coin_conversion_rule` (`FOR UPDATE`) trong giao dịch tạo rule mới
   * để kiểm tra chống chồng lấn khoảng hiệu lực `[effective_at, expires_at)` và kiểm tra `expectedVersion`.
   */
  async findAllCoinConversionRulesForUpdate(
    manager: EntityManager,
  ): Promise<CoinConversionRuleRow[]> {
    try {
      return await manager.query(
        `SELECT id,
                version,
                status,
                enabled,
                withdrawable_policy_enabled,
                allowed_withdrawable_sources,
                coin_unit,
                vnd_unit,
                rounding_mode,
                min_coin_amount,
                max_coin_amount,
                fee_type,
                flat_fee_vnd,
                fee_bps,
                min_net_vnd,
                quote_ttl_seconds,
                auto_reject_enabled,
                pending_auto_reject_after_hours,
                effective_at,
                expires_at,
                updated_by_admin_id,
                change_reason,
                audit_metadata,
                created_at,
                updated_at
           FROM coin_conversion_rule
          ORDER BY version DESC, id DESC
            FOR UPDATE`,
      );
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code === '42P01' || code === '42703') {
        return [];
      }
      throw error;
    }
  }

  /**
   * Đọc quy tắc tỷ giá quy đổi đang nằm trong cửa sổ hiệu lực `[effective_at, expires_at)` tại thời điểm `now`.
   */
  async findEffectiveCoinConversionRuleAt(
    manager: EntityManager,
    now: Date,
  ): Promise<CoinConversionRuleRow | null> {
    try {
      const rows: CoinConversionRuleRow[] = await manager.query(
        `SELECT id,
                version,
                status,
                enabled,
                withdrawable_policy_enabled,
                allowed_withdrawable_sources,
                coin_unit,
                vnd_unit,
                rounding_mode,
                min_coin_amount,
                max_coin_amount,
                fee_type,
                flat_fee_vnd,
                fee_bps,
                min_net_vnd,
                quote_ttl_seconds,
                auto_reject_enabled,
                pending_auto_reject_after_hours,
                effective_at,
                expires_at,
                updated_by_admin_id,
                change_reason,
                audit_metadata,
                created_at,
                updated_at
           FROM coin_conversion_rule
          WHERE status IN ('ACTIVE', 'SCHEDULED')
            AND effective_at <= $1
            AND (expires_at IS NULL OR expires_at > $1)
          ORDER BY effective_at DESC, version DESC
          LIMIT 1`,
        [now],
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
   * Đóng biên kết thúc `expires_at` của quy tắc tỷ giá mở (`expires_at IS NULL`) khi Admin ban hành quy tắc kế tiếp
   * với `supersedeOpenEndedActive = true`.
   */
  async closeOpenEndedCoinConversionRule(
    manager: EntityManager,
    input: {
      id: number;
      expiresAt: Date;
      nextStatus: string;
      now: Date;
    },
  ): Promise<void> {
    await manager.query(
      `UPDATE coin_conversion_rule
          SET expires_at = $2,
              status = $3,
              updated_at = $4
        WHERE id = $1
          AND expires_at IS NULL`,
      [input.id, input.expiresAt, input.nextStatus, input.now],
    );
  }

  /**
   * Thêm mới phiên bản quy tắc tỷ giá quy đổi vào `coin_conversion_rule`.
   */
  async insertCoinConversionRuleVersion(
    manager: EntityManager,
    input: InsertCoinConversionRuleInput,
  ): Promise<CoinConversionRuleRow> {
    const rows: CoinConversionRuleRow[] = await manager.query(
      `INSERT INTO coin_conversion_rule (
         version,
         status,
         enabled,
         withdrawable_policy_enabled,
         allowed_withdrawable_sources,
         coin_unit,
         vnd_unit,
         rounding_mode,
         min_coin_amount,
         max_coin_amount,
         fee_type,
         flat_fee_vnd,
         fee_bps,
         min_net_vnd,
         quote_ttl_seconds,
         auto_reject_enabled,
         pending_auto_reject_after_hours,
         effective_at,
         expires_at,
         updated_by_admin_id,
         change_reason,
         audit_metadata,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22::jsonb, $23, $23
       )
       RETURNING id,
                 version,
                 status,
                 enabled,
                 withdrawable_policy_enabled,
                 allowed_withdrawable_sources,
                 coin_unit,
                 vnd_unit,
                 rounding_mode,
                 min_coin_amount,
                 max_coin_amount,
                 fee_type,
                 flat_fee_vnd,
                 fee_bps,
                 min_net_vnd,
                 quote_ttl_seconds,
                 auto_reject_enabled,
                 pending_auto_reject_after_hours,
                 effective_at,
                 expires_at,
                 updated_by_admin_id,
                 change_reason,
                 audit_metadata,
                 created_at,
                 updated_at`,
      [
        input.version,
        input.status,
        input.enabled,
        input.withdrawablePolicyEnabled,
        JSON.stringify(input.allowedWithdrawableSources),
        input.coinUnit,
        input.vndUnit,
        input.roundingMode,
        input.minCoinAmount,
        input.maxCoinAmount,
        input.feeType,
        input.flatFeeVnd,
        input.feeBps,
        input.minNetVnd,
        input.quoteTtlSeconds,
        input.autoRejectEnabled,
        input.pendingAutoRejectAfterHours,
        input.effectiveAt,
        input.expiresAt,
        input.updatedByAdminId,
        input.changeReason,
        JSON.stringify(input.auditMetadata),
        input.now,
      ],
    );
    return rows[0];
  }

  /**
   * Ghi log kiểm toán bất biến (append-only) vào `billing_audit_log` cho thao tác quản trị Coin/Tỷ giá/Rút tiền/Payout/Referral/Video/Voucher/Lucky Spin.
   */
  async insertAdminGovernanceAuditLog(
    manager: EntityManager,
    input: InsertAdminGovernanceAuditLogInput,
  ): Promise<void> {
    const actorType = input.actorType ?? 'ADMIN';
    const actorId =
      input.actorId !== undefined
        ? input.actorId
        : input.adminUserId !== undefined && input.adminUserId !== null
          ? String(input.adminUserId)
          : null;
    const resolvedRequestId =
      sanitizeAuditRequestId(input.requestId) ??
      sanitizeAuditRequestId(input.metadata?.requestId) ??
      getCurrentAuditRequestId();
    const redactedBefore = input.beforeData
      ? redactAdminSensitiveData(input.beforeData)
      : null;
    const redactedAfter = redactAdminSensitiveData(input.afterData);
    const redactedMeta = redactAdminSensitiveData(input.metadata);

    try {
      await manager.query(
        `INSERT INTO billing_audit_log
           (actor_type, actor_id, action, entity_type, entity_id, request_id, before_data, after_data, metadata, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10)`,
        [
          actorType,
          actorId,
          input.action,
          input.entityType,
          input.entityId,
          resolvedRequestId,
          redactedBefore ? JSON.stringify(redactedBefore) : null,
          JSON.stringify(redactedAfter),
          JSON.stringify(redactedMeta),
          input.now,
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
   * Đọc danh sách toàn bộ các phiên bản `lucky_spin_config` theo `version DESC` (tùy chọn `FOR UPDATE`).
   */
  async findAllLuckySpinConfigs(
    manager: EntityManager,
    forUpdate = false,
    includeDeleted = false,
  ): Promise<LuckySpinConfigRow[]> {
    const lockClause = forUpdate ? 'FOR UPDATE' : '';
    const whereClause = includeDeleted ? '' : 'WHERE deleted_at IS NULL';
    try {
      const rows: LuckySpinConfigRow[] = await manager.query(
        `SELECT id,
                version,
                title,
                COALESCE(name, title) AS name,
                status,
                daily_free_spins,
                free_spin_enabled,
                paid_spin_enabled,
                paid_spin_cost_coin,
                daily_paid_spin_limit,
                expose_weights_publicly,
                slots_snapshot,
                effective_at,
                published_at,
                published_by,
                created_by_admin_id,
                updated_by_admin_id,
                published_by_admin_id,
                change_reason,
                audit_trail,
                deleted_at,
                created_at,
                updated_at
           FROM lucky_spin_config
           ${whereClause}
          ORDER BY version DESC, id DESC
          ${lockClause}`,
      );
      return rows;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: LuckySpinConfigRow[] = await manager.query(
        `SELECT id,
                version,
                title,
                COALESCE(name, title) AS name,
                status,
                daily_free_spins,
                free_spin_enabled,
                paid_spin_enabled,
                paid_spin_cost_coin,
                daily_paid_spin_limit,
                expose_weights_publicly,
                slots_snapshot,
                effective_at,
                published_at,
                published_by,
                created_by_admin_id,
                updated_by_admin_id,
                published_by_admin_id,
                change_reason,
                audit_trail,
                created_at,
                updated_at
           FROM lucky_spin_config
          ORDER BY version DESC, id DESC
          ${lockClause}`,
      );
      return rows;
    }
  }

  /**
   * Đọc 1 phiên bản `lucky_spin_config` theo `version` (chỉ bản chưa xóa mềm, tùy chọn `FOR UPDATE`).
   */
  async findLuckySpinConfigByVersion(
    manager: EntityManager,
    version: number,
    forUpdate = false,
  ): Promise<LuckySpinConfigRow | null> {
    const lockClause = forUpdate ? 'FOR UPDATE' : '';
    try {
      const rows: LuckySpinConfigRow[] = await manager.query(
        `SELECT id,
                version,
                title,
                COALESCE(name, title) AS name,
                status,
                daily_free_spins,
                free_spin_enabled,
                paid_spin_enabled,
                paid_spin_cost_coin,
                daily_paid_spin_limit,
                expose_weights_publicly,
                slots_snapshot,
                effective_at,
                published_at,
                published_by,
                created_by_admin_id,
                updated_by_admin_id,
                published_by_admin_id,
                change_reason,
                audit_trail,
                deleted_at,
                created_at,
                updated_at
           FROM lucky_spin_config
          WHERE version = $1
            AND deleted_at IS NULL
          LIMIT 1
          ${lockClause}`,
        [version],
      );
      return rows[0] ?? null;
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      const rows: LuckySpinConfigRow[] = await manager.query(
        `SELECT id,
                version,
                title,
                COALESCE(name, title) AS name,
                status,
                daily_free_spins,
                free_spin_enabled,
                paid_spin_enabled,
                paid_spin_cost_coin,
                daily_paid_spin_limit,
                expose_weights_publicly,
                slots_snapshot,
                effective_at,
                published_at,
                published_by,
                created_by_admin_id,
                updated_by_admin_id,
                published_by_admin_id,
                change_reason,
                audit_trail,
                created_at,
                updated_at
           FROM lucky_spin_config
          WHERE version = $1
          LIMIT 1
          ${lockClause}`,
        [version],
      );
      return rows[0] ?? null;
    }
  }

  /**
   * Đọc bản nháp `DRAFT` hiện tại của `lucky_spin_config` kèm khóa dòng `FOR UPDATE`.
   */
  async findDraftLuckySpinConfigForUpdate(
    manager: EntityManager,
  ): Promise<LuckySpinConfigRow | null> {
    const rows: LuckySpinConfigRow[] = await manager.query(
      `SELECT id,
              version,
              title,
              COALESCE(name, title) AS name,
              status,
              daily_free_spins,
              free_spin_enabled,
              paid_spin_enabled,
              paid_spin_cost_coin,
              daily_paid_spin_limit,
              expose_weights_publicly,
              slots_snapshot,
              effective_at,
              published_at,
              published_by,
              created_by_admin_id,
              updated_by_admin_id,
              published_by_admin_id,
              change_reason,
              audit_trail,
              created_at,
              updated_at
         FROM lucky_spin_config
        WHERE status = 'DRAFT'
        ORDER BY version DESC, id DESC
        LIMIT 1
          FOR UPDATE`,
    );
    return rows[0] ?? null;
  }

  /**
   * Khởi tạo mới 1 bản nháp `DRAFT` trong `lucky_spin_config`.
   */
  async insertDraftLuckySpinConfig(
    manager: EntityManager,
    input: InsertDraftLuckySpinConfigInput,
  ): Promise<LuckySpinConfigRow> {
    const rows: LuckySpinConfigRow[] = await manager.query(
      `INSERT INTO lucky_spin_config (
         version,
         title,
         name,
         status,
         daily_free_spins,
         free_spin_enabled,
         paid_spin_enabled,
         paid_spin_cost_coin,
         daily_paid_spin_limit,
         expose_weights_publicly,
         slots_snapshot,
         effective_at,
         created_by_admin_id,
         updated_by_admin_id,
         change_reason,
         audit_trail,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, $2, 'DRAFT', $3, $4, $5, $6, $7, $8, '[]'::jsonb, $9, $10, $10, $11, $12::jsonb, $13, $13
       )
       RETURNING id,
                 version,
                 title,
                 COALESCE(name, title) AS name,
                 status,
                 daily_free_spins,
                 free_spin_enabled,
                 paid_spin_enabled,
                 paid_spin_cost_coin,
                 daily_paid_spin_limit,
                 expose_weights_publicly,
                 slots_snapshot,
                 effective_at,
                 published_at,
                 published_by,
                 created_by_admin_id,
                 updated_by_admin_id,
                 published_by_admin_id,
                 change_reason,
                 audit_trail,
                 created_at,
                 updated_at`,
      [
        input.version,
        input.name,
        input.dailyFreeSpins,
        input.freeSpinEnabled,
        input.paidSpinEnabled,
        input.paidSpinCostCoin,
        input.dailyPaidSpinLimit,
        input.exposeWeightsPublicly,
        input.effectiveAt,
        input.adminUserId,
        input.changeReason,
        JSON.stringify(input.auditTrail),
        input.now,
      ],
    );
    return rows[0];
  }

  /**
   * Cập nhật các trường cấu hình của bản nháp `DRAFT` (bắt buộc `status = 'DRAFT'`, cấm tuyệt đối sửa bản `PUBLISHED` / `ARCHIVED`).
   */
  async updateDraftLuckySpinConfig(
    manager: EntityManager,
    input: UpdateDraftLuckySpinConfigInput,
  ): Promise<LuckySpinConfigRow | null> {
    const rows = await this.queryReturning<LuckySpinConfigRow>(
      manager,
      `UPDATE lucky_spin_config
          SET title = $2,
              name = $2,
              daily_free_spins = $3,
              free_spin_enabled = $4,
              paid_spin_enabled = $5,
              paid_spin_cost_coin = $6,
              daily_paid_spin_limit = $7,
              expose_weights_publicly = $8,
              effective_at = $9,
              updated_by_admin_id = $10,
              change_reason = $11,
              audit_trail = $12::jsonb,
              updated_at = $13
        WHERE version = $1
          AND status = 'DRAFT'
      RETURNING id,
                version,
                title,
                COALESCE(name, title) AS name,
                status,
                daily_free_spins,
                free_spin_enabled,
                paid_spin_enabled,
                paid_spin_cost_coin,
                daily_paid_spin_limit,
                expose_weights_publicly,
                slots_snapshot,
                effective_at,
                published_at,
                published_by,
                created_by_admin_id,
                updated_by_admin_id,
                published_by_admin_id,
                change_reason,
                audit_trail,
                created_at,
                updated_at`,
      [
        input.version,
        input.name,
        input.dailyFreeSpins,
        input.freeSpinEnabled,
        input.paidSpinEnabled,
        input.paidSpinCostCoin,
        input.dailyPaidSpinLimit,
        input.exposeWeightsPublicly,
        input.effectiveAt,
        input.adminUserId,
        input.changeReason,
        JSON.stringify(input.auditTrail),
        input.now,
      ],
    );
    return rows[0] ?? null;
  }

  /**
   * Lưu trữ phiên bản `PUBLISHED` cũ sang `ARCHIVED` trước khi phát hành phiên bản mới (giữ nguyên toàn bộ `slots_snapshot` và lịch sử).
   */
  async archivePublishedLuckySpinConfigs(
    manager: EntityManager,
    now: Date,
  ): Promise<number | null> {
    const rows = await this.queryReturning<{ version: number | string }>(
      manager,
      `UPDATE lucky_spin_config
          SET status = 'ARCHIVED',
              updated_at = $1
        WHERE status = 'PUBLISHED'
      RETURNING version`,
      [now],
    );
    return rows[0] ? Number(rows[0].version) : null;
  }

  /**
   * Phát hành nguyên tử bản nháp `DRAFT` sang `PUBLISHED` kèm đóng băng `slots_snapshot`.
   */
  async publishDraftLuckySpinConfig(
    manager: EntityManager,
    input: PublishDraftLuckySpinConfigInput,
  ): Promise<LuckySpinConfigRow | null> {
    const rows = await this.queryReturning<LuckySpinConfigRow>(
      manager,
      `UPDATE lucky_spin_config
          SET status = 'PUBLISHED',
              slots_snapshot = $2::jsonb,
              effective_at = $3,
              published_at = $4,
              published_by = $5,
              published_by_admin_id = $6,
              updated_by_admin_id = $6,
              change_reason = $7,
              audit_trail = $8::jsonb,
              updated_at = $4
        WHERE version = $1
          AND status = 'DRAFT'
      RETURNING id,
                version,
                title,
                COALESCE(name, title) AS name,
                status,
                daily_free_spins,
                free_spin_enabled,
                paid_spin_enabled,
                paid_spin_cost_coin,
                daily_paid_spin_limit,
                expose_weights_publicly,
                slots_snapshot,
                effective_at,
                published_at,
                published_by,
                created_by_admin_id,
                updated_by_admin_id,
                published_by_admin_id,
                change_reason,
                audit_trail,
                created_at,
                updated_at`,
      [
        input.version,
        JSON.stringify(input.slotsSnapshot),
        input.effectiveAt,
        input.now,
        `ADMIN:${input.adminUserId}`,
        input.adminUserId,
        input.changeReason,
        JSON.stringify(input.auditTrail),
      ],
    );
    return rows[0] ?? null;
  }

  /**
   * Đọc danh sách ô phần thưởng của một phiên bản `configVersion` (có thể bao gồm cả ô `is_active = FALSE` và khóa `FOR UPDATE`).
   */
  async findLuckySpinRewardsByVersion(
    manager: EntityManager,
    configVersion: number,
    includeInactive = true,
    forUpdate = false,
  ): Promise<LuckySpinRewardRow[]> {
    const lockClause = forUpdate ? 'FOR UPDATE' : '';
    const rows: LuckySpinRewardRow[] = await manager.query(
      `SELECT id,
              config_version,
              label,
              COALESCE(name, label) AS name,
              reward_type,
              coin_amount,
              extra_spins,
              voucher_id,
              voucher_campaign_code,
              probability_weight,
              sort_order,
              is_active,
              slot_metadata,
              created_at,
              updated_at
         FROM lucky_spin_reward
        WHERE config_version = $1
          AND ($2::boolean = TRUE OR is_active = TRUE)
        ORDER BY sort_order ASC, id ASC
        ${lockClause}`,
      [configVersion, includeInactive],
    );
    return rows;
  }

  /**
   * Đọc và khóa dòng `lucky_spin_reward` theo `id` (`FOR UPDATE`).
   */
  async findLuckySpinRewardByIdForUpdate(
    manager: EntityManager,
    id: number,
  ): Promise<LuckySpinRewardRow | null> {
    const rows: LuckySpinRewardRow[] = await manager.query(
      `SELECT id,
              config_version,
              label,
              COALESCE(name, label) AS name,
              reward_type,
              coin_amount,
              extra_spins,
              voucher_id,
              voucher_campaign_code,
              probability_weight,
              sort_order,
              is_active,
              slot_metadata,
              created_at,
              updated_at
         FROM lucky_spin_reward
        WHERE id = $1
          FOR UPDATE`,
      [id],
    );
    return rows[0] ?? null;
  }

  /**
   * Thêm mới 1 ô phần thưởng vào `lucky_spin_reward` cho bản nháp `DRAFT`.
   */
  async insertLuckySpinRewardSlot(
    manager: EntityManager,
    input: InsertLuckySpinRewardSlotInput,
  ): Promise<LuckySpinRewardRow> {
    const rows: LuckySpinRewardRow[] = await manager.query(
      `INSERT INTO lucky_spin_reward (
         config_version,
         label,
         name,
         reward_type,
         coin_amount,
         extra_spins,
         voucher_id,
         voucher_campaign_code,
         probability_weight,
         sort_order,
         is_active,
         slot_metadata,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $12
       )
       RETURNING id,
                 config_version,
                 label,
                 COALESCE(name, label) AS name,
                 reward_type,
                 coin_amount,
                 extra_spins,
                 voucher_id,
                 voucher_campaign_code,
                 probability_weight,
                 sort_order,
                 is_active,
                 slot_metadata,
                 created_at,
                 updated_at`,
      [
        input.configVersion,
        input.name,
        input.rewardType,
        input.coinAmount,
        input.extraSpins,
        input.voucherId,
        input.voucherCampaignCode,
        input.probabilityWeight,
        input.sortOrder,
        input.isActive,
        JSON.stringify(input.slotMetadata),
        input.now,
      ],
    );
    return rows[0];
  }

  /**
   * Cập nhật 1 ô phần thưởng của bản nháp `DRAFT`.
   */
  async updateLuckySpinRewardSlot(
    manager: EntityManager,
    input: UpdateLuckySpinRewardSlotInput,
  ): Promise<LuckySpinRewardRow | null> {
    const rows = await this.queryReturning<LuckySpinRewardRow>(
      manager,
      `UPDATE lucky_spin_reward
          SET label = $3,
              name = $3,
              reward_type = $4,
              coin_amount = $5,
              extra_spins = $6,
              voucher_id = $7,
              voucher_campaign_code = $8,
              probability_weight = $9,
              sort_order = $10,
              is_active = $11,
              slot_metadata = $12::jsonb,
              updated_at = $13
        WHERE id = $1
          AND config_version = $2
      RETURNING id,
                config_version,
                label,
                COALESCE(name, label) AS name,
                reward_type,
                coin_amount,
                extra_spins,
                voucher_id,
                voucher_campaign_code,
                probability_weight,
                sort_order,
                is_active,
                slot_metadata,
                created_at,
                updated_at`,
      [
        input.id,
        input.configVersion,
        input.name,
        input.rewardType,
        input.coinAmount,
        input.extraSpins,
        input.voucherId,
        input.voucherCampaignCode,
        input.probabilityWeight,
        input.sortOrder,
        input.isActive,
        JSON.stringify(input.slotMetadata),
        input.now,
      ],
    );
    return rows[0] ?? null;
  }

  /**
   * Xóa 1 ô phần thưởng thuộc bản nháp `DRAFT` (`WHERE id = $1 AND config_version = $2`).
   */
  async deleteLuckySpinRewardSlot(
    manager: EntityManager,
    id: number,
    configVersion: number,
  ): Promise<boolean> {
    const rows = await this.queryReturning<{ id: number | string }>(
      manager,
      `DELETE FROM lucky_spin_reward
        WHERE id = $1
          AND config_version = $2
      RETURNING id`,
      [id, configVersion],
    );
    return rows.length > 0;
  }

  /**
   * Xóa 1 vòng quay may mắn (cả `DRAFT` lẫn `PUBLISHED` / `ARCHIVED`):
   * - Nếu là `DRAFT`, chưa có lịch sử quay và vẫn còn ít nhất 1 dòng cấu hình khác -> xóa cứng (`HARD_DELETED`).
   * - Nếu là `PUBLISHED` / `ARCHIVED`, đã có lịch sử `lucky_spin_log` hoặc là dòng cấu hình cuối cùng ->
   *   xóa mềm (`status = 'ARCHIVED', deleted_at = now()`) để không vi phạm khóa ngoại `lucky_spin_log.reward_id`
   *   và không làm sống lại vòng quay mẫu mặc định.
   */
  async deleteLuckySpinWheel(
    manager: EntityManager,
    params: {
      configVersion: number;
      status: string;
      adminUserId: number;
      now: Date;
    },
  ): Promise<{ deletedConfig: boolean; deletedSlotsCount: number }> {
    const logCountRows: Array<{ count: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS count
         FROM lucky_spin_log
        WHERE config_version = $1
           OR reward_id IN (SELECT id FROM lucky_spin_reward WHERE config_version = $1)`,
      [params.configVersion],
    );
    const spinLogCount = Number(logCountRows[0]?.count ?? 0);

    const otherConfigRows: Array<{ count: number | string }> =
      await manager.query(
        `SELECT COUNT(*)::int AS count
           FROM lucky_spin_config
          WHERE version <> $1`,
        [params.configVersion],
      );
    const otherConfigCount = Number(otherConfigRows[0]?.count ?? 0);

    if (
      params.status === 'DRAFT' &&
      spinLogCount === 0 &&
      otherConfigCount > 0
    ) {
      const deletedSlots = await this.queryReturning<{ id: number | string }>(
        manager,
        `DELETE FROM lucky_spin_reward
          WHERE config_version = $1
            AND EXISTS (
              SELECT 1
                FROM lucky_spin_config
               WHERE version = $1
                 AND status = 'DRAFT'
            )
        RETURNING id`,
        [params.configVersion],
      );
      const deletedConfigs = await this.queryReturning<{
        version: number | string;
      }>(
        manager,
        `DELETE FROM lucky_spin_config
          WHERE version = $1
            AND status = 'DRAFT'
        RETURNING version`,
        [params.configVersion],
      );
      return {
        deletedConfig: deletedConfigs.length > 0,
        deletedSlotsCount: deletedSlots.length,
      };
    }

    const affectedSlots =
      spinLogCount === 0
        ? await this.queryReturning<{ id: number | string }>(
            manager,
            `DELETE FROM lucky_spin_reward
              WHERE config_version = $1
            RETURNING id`,
            [params.configVersion],
          )
        : await this.queryReturning<{ id: number | string }>(
            manager,
            `UPDATE lucky_spin_reward
                SET is_active = FALSE,
                    updated_at = $2
              WHERE config_version = $1
            RETURNING id`,
            [params.configVersion, params.now],
          );

    try {
      const softDeleted = await this.queryReturning<{
        version: number | string;
      }>(
        manager,
        `UPDATE lucky_spin_config
            SET status = 'ARCHIVED',
                deleted_at = $2,
                updated_by_admin_id = $3,
                updated_at = $2
          WHERE version = $1
            AND deleted_at IS NULL
        RETURNING version`,
        [params.configVersion, params.now, params.adminUserId],
      );
      return {
        deletedConfig: softDeleted.length > 0,
        deletedSlotsCount: affectedSlots.length,
      };
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703' || spinLogCount > 0) {
        throw error;
      }
      const fallbackDeleted = await this.queryReturning<{
        version: number | string;
      }>(
        manager,
        `DELETE FROM lucky_spin_config
          WHERE version = $1
        RETURNING version`,
        [params.configVersion],
      );
      return {
        deletedConfig: fallbackDeleted.length > 0,
        deletedSlotsCount: affectedSlots.length,
      };
    }
  }

  /**
   * Đếm số lượng mã `voucher_code` đang `AVAILABLE` của chương trình `voucherId`.
   */
  async countAvailableVoucherCodes(
    manager: EntityManager,
    voucherId: string,
  ): Promise<number> {
    const rows: Array<{ count: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS count
         FROM voucher_code
        WHERE voucher_id = $1
          AND status = 'AVAILABLE'`,
      [voucherId],
    );
    return Math.max(0, Number(rows[0]?.count ?? 0));
  }

  /**
   * Thống kê chi tiết kho mã `voucher_code` theo từng trạng thái cho `GET /api/v1/admin/vouchers/:id`.
   */
  async getVoucherCodeStockStats(
    manager: EntityManager,
    voucherId: string,
  ): Promise<{
    totalPoolCodes: number;
    availablePoolCodes: number;
    assignedPoolCodes: number;
    redeemedPoolCodes: number;
    voidedOrExpiredPoolCodes: number;
  }> {
    const rows: Array<{ status: string; count: number | string }> =
      await manager.query(
        `SELECT status, COUNT(*)::int AS count
           FROM voucher_code
          WHERE voucher_id = $1
          GROUP BY status`,
        [voucherId],
      );

    let totalPoolCodes = 0;
    let availablePoolCodes = 0;
    let assignedPoolCodes = 0;
    let redeemedPoolCodes = 0;
    let voidedOrExpiredPoolCodes = 0;

    for (const row of rows) {
      const cnt = Math.max(0, Number(row.count ?? 0));
      const status = String(row.status ?? '').toUpperCase();
      totalPoolCodes += cnt;
      if (status === 'AVAILABLE') {
        availablePoolCodes += cnt;
      } else if (status === 'ISSUED') {
        assignedPoolCodes += cnt;
      } else if (status === 'REDEEMED') {
        assignedPoolCodes += cnt;
        redeemedPoolCodes += cnt;
      } else if (status === 'VOIDED' || status === 'EXPIRED') {
        voidedOrExpiredPoolCodes += cnt;
      }
    }

    return {
      totalPoolCodes,
      availablePoolCodes,
      assignedPoolCodes,
      redeemedPoolCodes,
      voidedOrExpiredPoolCodes,
    };
  }

  /**
   * Liệt kê danh sách bản ghi `voucher_code` của một chương trình `voucherId` phục vụ Admin kiểm tra chi tiết kho mã.
   */
  async findVoucherCodesByVoucherId(
    manager: EntityManager,
    voucherId: string,
  ): Promise<VoucherCodeRow[]> {
    const rows: VoucherCodeRow[] = await manager.query(
      `SELECT id,
              voucher_id,
              code_fingerprint,
              code_encrypted,
              masked_code,
              code_last4,
              source_batch_ref,
              status,
              issued_to_user_id,
              issued_at,
              redeemed_at,
              imported_by_admin_id,
              version,
              created_at,
              updated_at
         FROM voucher_code
        WHERE voucher_id = $1
        ORDER BY created_at ASC, id ASC
        LIMIT 1000`,
      [voucherId],
    );
    return rows;
  }

  /**
   * Đếm số bản ghi tham chiếu đến `voucherId` trong `user_voucher`, `voucher_redemption` và `lucky_spin_reward`
   * để quyết định xóa cứng (`HARD_DELETED`) hay vô hiệu hóa mềm (`SOFT_DISABLED`).
   */
  async countVoucherExternalReferences(
    manager: EntityManager,
    voucherId: string,
  ): Promise<{
    userVoucherCount: number;
    redemptionCount: number;
    luckySpinSlotCount: number;
    activeLuckySpinSlotCount: number;
  }> {
    const userVoucherRows: Array<{ count: number | string }> =
      await manager.query(
        `SELECT COUNT(*)::int AS count
           FROM user_voucher
          WHERE voucher_id = $1`,
        [voucherId],
      );
    const redemptionRows: Array<{ count: number | string }> =
      await manager.query(
        `SELECT COUNT(*)::int AS count
           FROM voucher_redemption
          WHERE voucher_id = $1`,
        [voucherId],
      );

    let luckySpinSlotCount = 0;
    let activeLuckySpinSlotCount = 0;
    try {
      const slotRows: Array<{ count: number | string }> = await manager.query(
        `SELECT COUNT(*)::int AS count
           FROM lucky_spin_reward
          WHERE voucher_id = $1`,
        [voucherId],
      );
      luckySpinSlotCount = Math.max(0, Number(slotRows[0]?.count ?? 0));

      const activeSlotRows: Array<{ count: number | string }> =
        await manager.query(
          `SELECT COUNT(*)::int AS count
             FROM lucky_spin_reward r
             LEFT JOIN lucky_spin_config c
               ON c.version = r.config_version
            WHERE r.voucher_id = $1
              AND r.is_active = TRUE
              AND (c.id IS NULL OR (c.deleted_at IS NULL AND c.status IN ('PUBLISHED', 'DRAFT')))`,
          [voucherId],
        );
      activeLuckySpinSlotCount = Math.max(
        0,
        Number(activeSlotRows[0]?.count ?? 0),
      );
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code !== '42P01' && code !== '42703') {
        throw error;
      }
    }

    return {
      userVoucherCount: Math.max(0, Number(userVoucherRows[0]?.count ?? 0)),
      redemptionCount: Math.max(0, Number(redemptionRows[0]?.count ?? 0)),
      luckySpinSlotCount,
      activeLuckySpinSlotCount,
    };
  }

  /**
   * Hủy (`VOIDED`) toàn bộ các mã `AVAILABLE` còn tồn khi chương trình voucher bị vô hiệu hóa mềm.
   */
  async voidAvailableVoucherCodes(
    manager: EntityManager,
    voucherId: string,
    now: Date,
  ): Promise<number> {
    const rows = await this.queryReturning<{ id: string }>(
      manager,
      `UPDATE voucher_code
          SET status = 'VOIDED',
              version = version + 1,
              updated_at = $2
        WHERE voucher_id = $1
          AND status = 'AVAILABLE'
      RETURNING id`,
      [voucherId, now],
    );
    return rows.length;
  }

  /**
   * Xóa cứng kho mã chưa cấp và bản ghi `voucher` khi chương trình chưa từng phát hành cho user nào.
   */
  async hardDeleteUnusedVoucherWithCodes(
    manager: EntityManager,
    voucherId: string,
  ): Promise<{ deletedCodeCount: number; deleted: boolean }> {
    const deletedCodes = await this.queryReturning<{ id: string }>(
      manager,
      `DELETE FROM voucher_code
        WHERE voucher_id = $1
      RETURNING id`,
      [voucherId],
    );
    const deletedVouchers = await this.queryReturning<{ id: string }>(
      manager,
      `DELETE FROM voucher
        WHERE id = $1
      RETURNING id`,
      [voucherId],
    );
    return {
      deletedCodeCount: deletedCodes.length,
      deleted: deletedVouchers.length > 0,
    };
  }

  /**
   * Xóa vĩnh viễn chương trình voucher cùng toàn bộ bản ghi phụ thuộc theo đúng thứ tự khóa ngoại:
   * gỡ `voucher_id` trên các ô `lucky_spin_reward` đã lưu trữ/vô hiệu hóa (giữ `voucher_campaign_code` để bảo toàn `lucky_spin_log`),
   * rồi xóa `voucher_redemption` -> `user_voucher` -> `voucher_code` -> `voucher`.
   */
  async hardDeleteVoucherCascade(
    manager: EntityManager,
    voucherId: string,
    fallbackCampaignCode: string,
    now: Date,
  ): Promise<{
    detachedLuckySpinSlotCount: number;
    deletedRedemptionCount: number;
    deletedUserVoucherCount: number;
    deletedCodeCount: number;
    deleted: boolean;
  }> {
    let detachedLuckySpinSlotCount = 0;
    try {
      const detachedSlots = await this.queryReturning<{ id: number }>(
        manager,
        `UPDATE lucky_spin_reward
            SET voucher_id = NULL,
                voucher_campaign_code = COALESCE(NULLIF(BTRIM(voucher_campaign_code), ''), $2),
                updated_at = $3
          WHERE voucher_id = $1
        RETURNING id`,
        [voucherId, fallbackCampaignCode || 'ARCHIVED_VOUCHER', now],
      );
      detachedLuckySpinSlotCount = detachedSlots.length;
    } catch (error: unknown) {
      const code = pgErrorCode(error);
      if (code !== '42P01' && code !== '42703') {
        throw error;
      }
    }

    const deletedRedemptions = await this.queryReturning<{ id: string }>(
      manager,
      `DELETE FROM voucher_redemption
        WHERE voucher_id = $1
      RETURNING id`,
      [voucherId],
    );
    const deletedUserVouchers = await this.queryReturning<{ id: string }>(
      manager,
      `DELETE FROM user_voucher
        WHERE voucher_id = $1
      RETURNING id`,
      [voucherId],
    );
    const deletedCodes = await this.queryReturning<{ id: string }>(
      manager,
      `DELETE FROM voucher_code
        WHERE voucher_id = $1
      RETURNING id`,
      [voucherId],
    );
    const deletedVouchers = await this.queryReturning<{ id: string }>(
      manager,
      `DELETE FROM voucher
        WHERE id = $1
      RETURNING id`,
      [voucherId],
    );
    return {
      detachedLuckySpinSlotCount,
      deletedRedemptionCount: deletedRedemptions.length,
      deletedUserVoucherCount: deletedUserVouchers.length,
      deletedCodeCount: deletedCodes.length,
      deleted: deletedVouchers.length > 0,
    };
  }

  /**
   * Tổng hợp báo cáo thống kê Vòng quay may mắn cho Admin:
   * tổng lượt quay, người dùng duy nhất, lượt FREE/PAID, phần thưởng theo loại/ô quay,
   * lượng Gift Coin phát hành/thu về và bảng phân rã theo ngày có phân trang.
   */
  async getAdminLuckySpinStatistics(
    manager: EntityManager,
    filters: AdminLuckySpinStatisticsFilters,
  ): Promise<AdminLuckySpinStatisticsDbResult> {
    const conditions: string[] = ['1 = 1'];
    const params: unknown[] = [];

    if (filters.fromDate) {
      params.push(filters.fromDate);
      conditions.push(`lsl.spin_date >= $${params.length}`);
    }
    if (filters.toDate) {
      params.push(filters.toDate);
      conditions.push(`lsl.spin_date <= $${params.length}`);
    }
    if (filters.configVersion !== null) {
      params.push(filters.configVersion);
      conditions.push(`COALESCE(lsl.config_version, 1) = $${params.length}`);
    }
    if (filters.mode) {
      params.push(filters.mode);
      conditions.push(`COALESCE(lsl.spin_mode, 'FREE') = $${params.length}`);
    }
    if (filters.rewardType) {
      if (filters.rewardType === 'NONE') {
        conditions.push(
          `COALESCE(lsl.reward_type, 'EMPTY') IN ('NONE', 'EMPTY')`,
        );
      } else {
        params.push(filters.rewardType);
        conditions.push(
          `COALESCE(lsl.reward_type, 'EMPTY') = $${params.length}`,
        );
      }
    }

    const whereSql = conditions.join(' AND ');

    const summaryRows: AdminLuckySpinSummaryDbRow[] = await manager.query(
      `/* ADMIN_LUCKY_SPIN_STATS_SUMMARY */
       SELECT COUNT(*)::int AS total_spins,
              COUNT(DISTINCT lsl.user_id)::int AS unique_users,
              COUNT(*) FILTER (WHERE COALESCE(lsl.spin_mode, 'FREE') = 'FREE')::int AS free_spins_count,
              COUNT(*) FILTER (WHERE lsl.spin_mode = 'PAID')::int AS paid_spins_count,
              COALESCE(SUM(lsl.coins_won), 0)::bigint AS total_coins_rewarded,
              COALESCE(SUM(lsl.paid_cost_coin), 0)::bigint AS total_paid_spin_coins_collected,
              COALESCE(SUM(lsl.extra_spins_won), 0)::int AS total_extra_spins_granted,
              COUNT(*) FILTER (WHERE lsl.reward_type = 'VOUCHER')::int AS total_vouchers_issued,
              COUNT(*) FILTER (WHERE COALESCE(lsl.reward_type, 'EMPTY') IN ('NONE', 'EMPTY'))::int AS total_none_outcomes
         FROM lucky_spin_log lsl
        WHERE ${whereSql}`,
      params,
    );

    const byTypeRows: AdminLuckySpinTypeBreakdownDbRow[] = await manager.query(
      `/* ADMIN_LUCKY_SPIN_STATS_BY_TYPE */
       SELECT COALESCE(lsl.reward_type, 'EMPTY') AS reward_type,
              COUNT(*)::int AS spin_count,
              COALESCE(SUM(lsl.coins_won), 0)::bigint AS coins_rewarded,
              COALESCE(SUM(lsl.extra_spins_won), 0)::int AS extra_spins_granted
         FROM lucky_spin_log lsl
        WHERE ${whereSql}
        GROUP BY COALESCE(lsl.reward_type, 'EMPTY')
        ORDER BY spin_count DESC, reward_type ASC`,
      params,
    );

    const bySlotRows: AdminLuckySpinSlotBreakdownDbRow[] = await manager.query(
      `/* ADMIN_LUCKY_SPIN_STATS_BY_SLOT */
       SELECT COALESCE(lsl.config_version, 1)::int AS config_version,
              lsl.reward_id,
              MAX(COALESCE(lsl.reward_snapshot->>'name', lsr.name, lsr.label, 'Ô thưởng')) AS reward_name,
              COALESCE(lsl.reward_type, 'EMPTY') AS reward_type,
              COUNT(*)::int AS spin_count,
              COALESCE(SUM(lsl.coins_won), 0)::bigint AS coins_rewarded,
              COALESCE(SUM(lsl.extra_spins_won), 0)::int AS extra_spins_granted
         FROM lucky_spin_log lsl
         LEFT JOIN lucky_spin_reward lsr ON lsr.id = lsl.reward_id
        WHERE ${whereSql}
        GROUP BY COALESCE(lsl.config_version, 1), lsl.reward_id, COALESCE(lsl.reward_type, 'EMPTY')
        ORDER BY config_version DESC, spin_count DESC, lsl.reward_id ASC NULLS LAST`,
      params,
    );

    const dayCountRows: Array<{ total_days: number | string }> =
      await manager.query(
        `/* ADMIN_LUCKY_SPIN_STATS_DAYS_COUNT */
         SELECT COUNT(DISTINCT lsl.spin_date)::int AS total_days
           FROM lucky_spin_log lsl
          WHERE ${whereSql}`,
        params,
      );
    const totalDays = Math.max(0, Number(dayCountRows[0]?.total_days ?? 0));

    const offset = (filters.page - 1) * filters.limit;
    const pageParams = [...params, filters.limit, offset];
    const limitIdx = pageParams.length - 1;
    const offsetIdx = pageParams.length;

    const dailyRows: AdminLuckySpinDailyStatsDbRow[] = await manager.query(
      `/* ADMIN_LUCKY_SPIN_STATS_DAILY_PAGE */
       SELECT to_char(lsl.spin_date, 'YYYY-MM-DD') AS spin_date,
              COUNT(*)::int AS total_spins,
              COUNT(DISTINCT lsl.user_id)::int AS unique_users,
              COUNT(*) FILTER (WHERE COALESCE(lsl.spin_mode, 'FREE') = 'FREE')::int AS free_spins_count,
              COUNT(*) FILTER (WHERE lsl.spin_mode = 'PAID')::int AS paid_spins_count,
              COALESCE(SUM(lsl.coins_won), 0)::bigint AS coins_rewarded,
              COALESCE(SUM(lsl.paid_cost_coin), 0)::bigint AS paid_spin_coins_collected,
              COALESCE(SUM(lsl.extra_spins_won), 0)::int AS extra_spins_granted,
              COUNT(*) FILTER (WHERE lsl.reward_type = 'VOUCHER')::int AS vouchers_issued,
              COUNT(*) FILTER (WHERE COALESCE(lsl.reward_type, 'EMPTY') IN ('NONE', 'EMPTY'))::int AS none_outcomes
         FROM lucky_spin_log lsl
        WHERE ${whereSql}
        GROUP BY lsl.spin_date
        ORDER BY lsl.spin_date DESC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      pageParams,
    );

    return {
      summary: summaryRows[0] ?? {
        total_spins: 0,
        unique_users: 0,
        free_spins_count: 0,
        paid_spins_count: 0,
        total_coins_rewarded: 0,
        total_paid_spin_coins_collected: 0,
        total_extra_spins_granted: 0,
        total_vouchers_issued: 0,
        total_none_outcomes: 0,
      },
      byRewardType: byTypeRows,
      bySlot: bySlotRows,
      dailyItems: dailyRows,
      totalDays,
    };
  }
}

export interface RewardVideoRow {
  id: string;
  title: string;
  description: string | null;
  video_url: string;
  thumbnail_url: string;
  duration_seconds: number | string;
  aspect_ratio: string;
  display_order: number | string;
  reward_coin?: number | string | null;
  cloudinary_public_id?: string | null;
  status: string;
  version: number | string;
  created_by_admin_id: number | string | null;
  updated_by_admin_id: number | string | null;
  published_at: Date | string | null;
  paused_at: Date | string | null;
  unpublished_at: Date | string | null;
  deleted_at?: Date | string | null;
  audit_metadata?: Record<string, unknown> | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertRewardVideoInput {
  id: string;
  title: string;
  description: string | null;
  videoUrl: string;
  thumbnailUrl: string;
  durationSeconds: number;
  aspectRatio: string;
  displayOrder: number;
  rewardCoin: number | null;
  cloudinaryPublicId: string | null;
  status: string;
  adminUserId: number;
  publishedAt: Date | null;
  pausedAt: Date | null;
  unpublishedAt: Date | null;
  auditMetadata: Record<string, unknown>;
  now: Date;
}

export interface UpdateRewardVideoInput {
  id: string;
  expectedVersion: number;
  title: string;
  description: string | null;
  videoUrl: string;
  thumbnailUrl: string;
  durationSeconds: number;
  aspectRatio: string;
  displayOrder: number;
  rewardCoin: number | null;
  cloudinaryPublicId: string | null;
  status: string;
  adminUserId: number;
  publishedAt: Date | null;
  pausedAt: Date | null;
  unpublishedAt: Date | null;
  auditMetadata: Record<string, unknown>;
  now: Date;
}

export interface VideoRewardSettingsRow {
  id: number | string;
  version: number | string;
  status: string;
  enabled: boolean;
  coin_per_view: number | string;
  min_watch_seconds: number | string;
  max_coin_per_day: number | string;
  repeat_reward_allowed: boolean;
  effective_at: Date | string;
  updated_by_admin_id: number | string | null;
  change_reason: string | null;
  audit_metadata?: Record<string, unknown> | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertVideoRewardSettingsInput {
  version: number;
  enabled: boolean;
  coinPerView: number;
  minWatchSeconds: number;
  maxCoinPerDay: number;
  repeatRewardAllowed: boolean;
  effectiveAt: Date;
  updatedByAdminId: number;
  changeReason: string | null;
  auditMetadata: Record<string, unknown>;
  now: Date;
}

export interface RewardVideoSessionRow {
  id: string;
  user_id: number;
  video_id: string;
  watch_date: string;
  settings_version: number | string;
  video_version: number | string;
  reward_snapshot: Record<string, unknown> | null;
  started_at: Date | string;
  last_heartbeat_at: Date | string | null;
  watched_seconds: number | string;
  completed_at: Date | string | null;
  status: string;
  is_rewarded: boolean;
  coins_rewarded: number | string;
  reward_ledger_id: number | string | null;
  idempotency_key: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertRewardVideoSessionInput {
  id: string;
  userId: number;
  videoId: string;
  watchDate: string;
  settingsVersion: number;
  videoVersion: number;
  rewardSnapshot: Record<string, unknown>;
  startedAt: Date;
}

export interface UpdateRewardVideoSessionHeartbeatInput {
  id: string;
  watchedSeconds: number;
  lastHeartbeatAt: Date;
  rewardSnapshot: Record<string, unknown>;
}

export interface MarkRewardVideoSessionRewardedInput {
  id: string;
  coinsRewarded: number;
  rewardLedgerId: string;
  idempotencyKey: string;
  completedAt: Date;
}

export interface ProductViewSessionRow {
  id: string;
  user_id: number;
  product_id: number;
  view_date: string;
  started_at: Date | string;
  completed_at: Date | string | null;
  is_rewarded: boolean;
}

export interface LuckySpinConfigRow {
  id: number;
  version: number | string;
  title?: string;
  name: string;
  status: string;
  daily_free_spins?: number | string;
  free_spin_enabled: boolean;
  paid_spin_enabled: boolean;
  paid_spin_cost_coin: number | string;
  daily_paid_spin_limit: number | string;
  expose_weights_publicly: boolean;
  slots_snapshot: unknown;
  effective_at?: Date | string;
  published_at?: Date | string | null;
  published_by?: string | null;
  created_by_admin_id?: number | string | null;
  updated_by_admin_id?: number | string | null;
  published_by_admin_id?: number | string | null;
  change_reason?: string | null;
  audit_trail?: unknown;
  deleted_at?: Date | string | null;
  created_at?: Date | string;
  updated_at?: Date | string;
}

export interface LuckySpinRewardRow {
  id: number;
  config_version?: number | string;
  label?: string;
  name: string;
  reward_type: string;
  coin_amount: number | string;
  extra_spins?: number | string;
  voucher_id?: string | null;
  voucher_campaign_code?: string | null;
  probability_weight: number | string;
  sort_order?: number | string;
  is_active: boolean;
  slot_metadata?: Record<string, unknown> | null;
  created_at?: Date | string;
  updated_at?: Date | string;
}

export interface InsertDraftLuckySpinConfigInput {
  version: number;
  name: string;
  dailyFreeSpins: number;
  freeSpinEnabled: boolean;
  paidSpinEnabled: boolean;
  paidSpinCostCoin: number;
  dailyPaidSpinLimit: number;
  exposeWeightsPublicly: boolean;
  effectiveAt: Date;
  adminUserId: number;
  changeReason: string | null;
  auditTrail: Array<Record<string, unknown>>;
  now: Date;
}

export interface UpdateDraftLuckySpinConfigInput {
  version: number;
  name: string;
  dailyFreeSpins: number;
  freeSpinEnabled: boolean;
  paidSpinEnabled: boolean;
  paidSpinCostCoin: number;
  dailyPaidSpinLimit: number;
  exposeWeightsPublicly: boolean;
  effectiveAt: Date;
  adminUserId: number;
  changeReason: string | null;
  auditTrail: Array<Record<string, unknown>>;
  now: Date;
}

export interface PublishDraftLuckySpinConfigInput {
  version: number;
  slotsSnapshot: Array<Record<string, unknown>>;
  effectiveAt: Date;
  adminUserId: number;
  changeReason: string | null;
  auditTrail: Array<Record<string, unknown>>;
  now: Date;
}

export interface InsertLuckySpinRewardSlotInput {
  configVersion: number;
  name: string;
  rewardType: string;
  coinAmount: number;
  extraSpins: number;
  voucherId: string | null;
  voucherCampaignCode: string | null;
  probabilityWeight: number;
  sortOrder: number;
  isActive: boolean;
  slotMetadata: Record<string, unknown>;
  now: Date;
}

export interface UpdateLuckySpinRewardSlotInput {
  id: number;
  configVersion: number;
  name: string;
  rewardType: string;
  coinAmount: number;
  extraSpins: number;
  voucherId: string | null;
  voucherCampaignCode: string | null;
  probabilityWeight: number;
  sortOrder: number;
  isActive: boolean;
  slotMetadata: Record<string, unknown>;
  now: Date;
}

export interface AdminLuckySpinStatisticsFilters {
  fromDate: string | null;
  toDate: string | null;
  configVersion: number | null;
  mode: LuckySpinMode | null;
  rewardType: string | null;
  page: number;
  limit: number;
}

export interface AdminLuckySpinSummaryDbRow {
  total_spins: number | string;
  unique_users: number | string;
  free_spins_count: number | string;
  paid_spins_count: number | string;
  total_coins_rewarded: number | string;
  total_paid_spin_coins_collected: number | string;
  total_extra_spins_granted: number | string;
  total_vouchers_issued: number | string;
  total_none_outcomes: number | string;
}

export interface AdminLuckySpinTypeBreakdownDbRow {
  reward_type: string;
  spin_count: number | string;
  coins_rewarded: number | string;
  extra_spins_granted: number | string;
}

export interface AdminLuckySpinSlotBreakdownDbRow {
  config_version: number | string;
  reward_id: number | string | null;
  reward_name: string | null;
  reward_type: string;
  spin_count: number | string;
  coins_rewarded: number | string;
  extra_spins_granted: number | string;
}

export interface AdminLuckySpinDailyStatsDbRow {
  spin_date: string;
  total_spins: number | string;
  unique_users: number | string;
  free_spins_count: number | string;
  paid_spins_count: number | string;
  coins_rewarded: number | string;
  paid_spin_coins_collected: number | string;
  extra_spins_granted: number | string;
  vouchers_issued: number | string;
  none_outcomes: number | string;
}

export interface AdminLuckySpinStatisticsDbResult {
  summary: AdminLuckySpinSummaryDbRow;
  byRewardType: AdminLuckySpinTypeBreakdownDbRow[];
  bySlot: AdminLuckySpinSlotBreakdownDbRow[];
  dailyItems: AdminLuckySpinDailyStatsDbRow[];
  totalDays: number;
}

export interface LuckySpinDailyQuotaStats {
  baseDailyFreeSpins: number;
  extraFreeSpinsWonToday: number;
  usedFreeSpinsToday: number;
  usedPaidSpinsToday: number;
}

export interface LuckySpinLogRow {
  id: number | string;
  user_id: number;
  spin_date: string;
  spin_mode?: string;
  config_version?: number | string;
  reward_id: number | null;
  reward_type?: string;
  paid_cost_coin?: number | string;
  coins_won: number | string;
  extra_spins_won?: number | string;
  idempotency_key?: string | null;
  request_fingerprint?: string | null;
  debit_ledger_id?: string | number | null;
  reward_ledger_id?: string | number | null;
  reward_snapshot?: Record<string, unknown> | null;
  reward_name?: string | null;
  created_at: Date | string;
}

export interface InsertLuckySpinLogInput {
  userId: number;
  spinDate: string;
  spinMode: LuckySpinMode;
  configVersion: number;
  rewardId: number;
  rewardType: LuckySpinRewardType;
  paidCostCoin: number;
  coinsWon: number;
  extraSpinsWon: number;
  idempotencyKey: string | null;
  requestFingerprint: string | null;
  debitLedgerId: string | null;
  rewardLedgerId: string | null;
  rewardSnapshot: Record<string, unknown>;
}

export interface ReferralRewardConfigRow {
  id: number | string;
  version: number | string;
  status: string;
  enabled: boolean;
  eligible_stage: string;
  referrer_reward_coin: number | string;
  referee_reward_coin: number | string;
  effective_at: Date | string;
  updated_by_admin_id: number | string | null;
  change_reason: string | null;
  audit_metadata?: Record<string, unknown> | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface ReferralCodeMappingRow {
  user_id: number | string;
  referral_code: string;
  is_active: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface ReferralRewardRecordRow {
  id: string;
  referrer_user_id: number | string;
  referred_user_id: number | string;
  referral_code: string;
  reward_stage: string;
  event_id: string | null;
  source_service: string;
  config_version: number | string;
  reward_snapshot: Record<string, unknown> | null;
  status: string;
  referrer_coins_rewarded: number | string;
  referee_coins_rewarded: number | string;
  referrer_ledger_id: number | string | null;
  referee_ledger_id: number | string | null;
  idempotency_key: string | null;
  qualified_at: Date | string | null;
  rewarded_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertReferralRewardRecordInput {
  id: string;
  referrerUserId: number;
  referredUserId: number;
  referralCode: string;
  rewardStage: string;
  eventId: string | null;
  sourceService: string;
  configVersion: number;
  rewardSnapshot: Record<string, unknown>;
  status: string;
  referrerCoinsRewarded: number;
  refereeCoinsRewarded: number;
  referrerLedgerId: string | null;
  refereeLedgerId: string | null;
  idempotencyKey: string | null;
  qualifiedAt: Date | null;
  rewardedAt: Date | null;
  now: Date;
}

export interface CoinConversionRuleRow {
  id: number | string;
  version: number | string;
  status: string;
  enabled: boolean;
  withdrawable_policy_enabled: boolean;
  allowed_withdrawable_sources: unknown;
  coin_unit: number | string;
  vnd_unit: number | string;
  rounding_mode: string;
  min_coin_amount: number | string;
  max_coin_amount: number | string;
  fee_type: string;
  flat_fee_vnd: number | string;
  fee_bps: number | string;
  min_net_vnd: number | string;
  quote_ttl_seconds: number | string;
  auto_reject_enabled?: boolean;
  pending_auto_reject_after_hours?: number | string | null;
  effective_at: Date | string;
  expires_at: Date | string | null;
  updated_by_admin_id: number | string | null;
  change_reason: string | null;
  audit_metadata?: Record<string, unknown> | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface CoinConversionQuoteRow {
  id: string;
  user_id: number | string;
  rate_version: number | string;
  coin_amount: number | string;
  coin_unit: number | string;
  vnd_unit: number | string;
  rounding_mode: string;
  gross_vnd: number | string;
  fee_vnd: number | string;
  net_vnd: number | string;
  withdrawable_eligible: boolean;
  withdrawable_coin_balance: number | string;
  rule_effective_at: Date | string;
  rule_snapshot: Record<string, unknown> | null;
  status: string;
  idempotency_key: string | null;
  request_fingerprint: string | null;
  used_at: Date | string | null;
  used_by_withdrawal_id: string | null;
  expires_at: Date | string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertCoinConversionQuoteInput {
  id: string;
  userId: number;
  rateVersion: number;
  coinAmount: number;
  coinUnit: number;
  vndUnit: number;
  roundingMode: string;
  grossVnd: number;
  feeVnd: number;
  netVnd: number;
  withdrawableEligible: boolean;
  withdrawableCoinBalance: number;
  ruleEffectiveAt: Date;
  ruleSnapshot: Record<string, unknown>;
  status: string;
  idempotencyKey: string | null;
  requestFingerprint: string | null;
  expiresAt: Date;
  now: Date;
}

export interface WalletSupportedBankRow {
  bank_bin: string;
  bank_code: string;
  bank_name: string;
  short_name?: string | null;
  logo_url?: string | null;
  provider?: string | null;
  provider_supported?: boolean;
  source?: string | null;
  enabled: boolean;
  supports_withdrawal?: boolean;
  supports_auto_renew?: boolean;
  deleted_at?: Date | string | null;
  display_order?: number | string | null;
}

export interface UserBankAccountRow {
  id: string;
  user_id: number | string;
  bank_bin: string;
  bank_name: string;
  account_name: string;
  account_number_encrypted: string;
  account_number_hash: string;
  account_last4: string;
  masked_account: string;
  is_verified: boolean;
  verification_status: string;
  verified_at: Date | string | null;
  status: string;
  disabled_at: Date | string | null;
  disable_reason: string | null;
  idempotency_key: string | null;
  audit_metadata?: Record<string, unknown> | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertUserBankAccountInput {
  id: string;
  userId: number;
  bankBin: string;
  bankName: string;
  accountName: string;
  accountNumberEncrypted: string;
  accountNumberHash: string;
  accountLast4: string;
  maskedAccount: string;
  isVerified?: boolean;
  verificationStatus?:
    | 'UNVERIFIED'
    | 'PENDING_PROVIDER'
    | 'VERIFIED'
    | 'FAILED';
  verifiedAt?: Date | null;
  idempotencyKey: string | null;
  auditMetadata: Record<string, unknown>;
  now: Date;
}

export interface CoinWithdrawalRequestRow {
  id: string;
  user_id: number | string;
  quote_id: string;
  bank_account_id: string;
  reservation_id: string;
  coin_amount: number | string;
  rate_version: number | string;
  coin_unit: number | string;
  vnd_unit: number | string;
  gross_vnd: number | string;
  fee_vnd: number | string;
  net_vnd: number | string;
  status: string;
  bank_account_snapshot: Record<string, unknown> | null;
  quote_snapshot: Record<string, unknown> | null;
  timeline: unknown;
  reject_reason: string | null;
  reviewed_by_admin_id: number | string | null;
  reviewed_at: Date | string | null;
  completed_at: Date | string | null;
  paid_at?: Date | string | null;
  pending_expire_at?: Date | string | null;
  bank_transfer_reference?: string | null;
  payout_evidence?: Record<string, unknown> | null;
  capture_ledger_id: number | string | null;
  idempotency_key: string | null;
  request_fingerprint: string | null;
  version: number | string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertCoinWithdrawalRequestInput {
  id: string;
  userId: number;
  quoteId: string;
  bankAccountId: string;
  reservationId: string;
  coinAmount: number;
  rateVersion: number;
  coinUnit: number;
  vndUnit: number;
  grossVnd: number;
  feeVnd: number;
  netVnd: number;
  bankAccountSnapshot: Record<string, unknown>;
  quoteSnapshot: Record<string, unknown>;
  timeline: Array<Record<string, unknown>>;
  pendingExpireAt?: Date | null;
  idempotencyKey: string | null;
  requestFingerprint: string | null;
  now: Date;
}

export interface UpdateCoinWithdrawalStateCasInput {
  id: string;
  fromStatus: string;
  expectedVersion: number;
  toStatus: string;
  timeline: Array<Record<string, unknown>>;
  rejectReason: string | null;
  reviewedByAdminId: number | null;
  reviewedAt: Date | null;
  completedAt: Date | null;
  paidAt: Date | null;
  bankTransferReference: string | null;
  payoutEvidence: Record<string, unknown> | null;
  captureLedgerId: string | null;
  now: Date;
}

export interface CoinPayoutTransactionRow {
  id: string;
  withdrawal_id: string;
  user_id: number | string;
  provider: string;
  provider_tx_id: string | null;
  amount_vnd: number | string;
  status: string;
  beneficiary_snapshot: Record<string, unknown> | null;
  provider_payload: Record<string, unknown> | null;
  error_code: string | null;
  error_message: string | null;
  idempotency_key: string | null;
  initiated_at: Date | string | null;
  completed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface UpsertCoinPayoutTransactionInput {
  id: string;
  withdrawalId: string;
  userId: number;
  provider: string;
  providerTxId: string | null;
  amountVnd: number;
  status: string;
  beneficiarySnapshot: Record<string, unknown>;
  providerPayload: Record<string, unknown> | null;
  errorCode: string | null;
  errorMessage: string | null;
  idempotencyKey: string | null;
  initiatedAt: Date | null;
  completedAt: Date | null;
  now: Date;
}

export interface VoucherRow {
  id: string;
  code_prefix: string;
  title: string;
  description: string | null;
  partner_name: string | null;
  source_type: string;
  partner_license_ref: string | null;
  cost_coin: number | string;
  benefit_snapshot: Record<string, unknown> | null;
  conditions: Record<string, unknown> | null;
  total_quantity: number | string;
  available_quantity: number | string;
  issued_count: number | string;
  redeemed_count: number | string;
  max_per_user: number | string;
  valid_from: Date | string;
  valid_until: Date | string;
  status: string;
  created_by_admin_id: number | string | null;
  updated_by_admin_id: number | string | null;
  idempotency_key: string | null;
  audit_trail: unknown;
  version: number | string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertVoucherInput {
  id: string;
  codePrefix: string;
  title: string;
  description: string | null;
  partnerName: string | null;
  sourceType: string;
  partnerLicenseRef: string | null;
  costCoin: number;
  benefitSnapshot: Record<string, unknown>;
  conditions: Record<string, unknown>;
  totalQuantity: number;
  availableQuantity: number;
  maxPerUser: number;
  validFrom: Date;
  validUntil: Date;
  status: string;
  adminId: number;
  idempotencyKey: string | null;
  auditTrail: Array<Record<string, unknown>>;
  now: Date;
}

export interface UpdateVoucherCasInput {
  id: string;
  expectedVersion: number;
  title: string;
  description: string | null;
  partnerName: string | null;
  partnerLicenseRef: string | null;
  costCoin: number;
  benefitSnapshot: Record<string, unknown>;
  conditions: Record<string, unknown>;
  totalQuantity: number;
  availableQuantity: number;
  maxPerUser: number;
  validFrom: Date;
  validUntil: Date;
  status: string;
  adminId: number;
  auditTrail: Array<Record<string, unknown>>;
  now: Date;
}

export interface VoucherCodeRow {
  id: string;
  voucher_id: string;
  code_fingerprint: string;
  code_encrypted: string;
  masked_code: string;
  code_last4: string;
  source_batch_ref: string | null;
  status: string;
  issued_to_user_id: number | string | null;
  issued_at: Date | string | null;
  redeemed_at: Date | string | null;
  imported_by_admin_id: number | string;
  version: number | string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertVoucherCodeInput {
  id: string;
  voucherId: string;
  codeFingerprint: string;
  codeEncrypted: string;
  maskedCode: string;
  codeLast4: string;
  sourceBatchRef: string | null;
  importedByAdminId: number;
  now: Date;
}

export interface UserVoucherRow {
  id: string;
  user_id: number | string;
  voucher_id: string;
  voucher_code_id: string;
  cost_coin_paid: number | string;
  debit_ledger_id: number | string | null;
  masked_code: string;
  committed_title: string;
  committed_benefit: Record<string, unknown> | null;
  committed_conditions: Record<string, unknown> | null;
  valid_from: Date | string;
  valid_until: Date | string;
  status: string;
  issued_at: Date | string;
  redeemed_at: Date | string | null;
  idempotency_key: string | null;
  version: number | string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertUserVoucherInput {
  id: string;
  userId: number;
  voucherId: string;
  voucherCodeId: string;
  costCoinPaid: number;
  debitLedgerId: string | null;
  maskedCode: string;
  committedTitle: string;
  committedBenefit: Record<string, unknown>;
  committedConditions: Record<string, unknown>;
  validFrom: Date;
  validUntil: Date;
  status: string;
  idempotencyKey: string | null;
  now: Date;
}

export interface VoucherRedemptionRow {
  id: string;
  user_voucher_id: string;
  voucher_id: string;
  voucher_code_id: string;
  user_id: number | string;
  cost_coin: number | string;
  debit_ledger_id: number | string | null;
  masked_code: string;
  voucher_title_snapshot: string;
  benefit_snapshot: Record<string, unknown> | null;
  conditions_snapshot: Record<string, unknown> | null;
  status: string;
  channel: string;
  order_or_usage_ref: string | null;
  redeemed_at: Date | string;
  used_at: Date | string | null;
  idempotency_key: string | null;
  audit_metadata: Record<string, unknown> | null;
  version: number | string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertVoucherRedemptionInput {
  id: string;
  userVoucherId: string;
  voucherId: string;
  voucherCodeId: string;
  userId: number;
  costCoin: number;
  debitLedgerId: string | null;
  maskedCode: string;
  voucherTitleSnapshot: string;
  benefitSnapshot: Record<string, unknown>;
  conditionsSnapshot: Record<string, unknown>;
  status: string;
  channel: string;
  orderOrUsageRef: string | null;
  idempotencyKey: string | null;
  auditMetadata?: Record<string, unknown>;
  now: Date;
}

export interface CoinSettingsRow {
  id: number | string;
  version: number | string;
  status: string;
  checkin_enabled: boolean;
  checkin_base_coins: number | string;
  checkin_milestone_streak_days: number | string;
  checkin_milestone_coins: number | string;
  checkin_schedule_days: number | string;
  referral_enabled: boolean;
  referral_eligible_stage: string;
  referral_referrer_reward_coin: number | string;
  referral_referee_reward_coin: number | string;
  lucky_spin_free_enabled: boolean;
  lucky_spin_paid_enabled: boolean;
  lucky_spin_paid_cost_coin: number | string;
  lucky_spin_daily_paid_limit: number | string;
  effective_at: Date | string;
  updated_by_admin_id: number | string | null;
  change_reason: string | null;
  audit_metadata?: Record<string, unknown> | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertCoinSettingsInput {
  version: number;
  status: string;
  checkinEnabled: boolean;
  checkinBaseCoins: number;
  checkinMilestoneStreakDays: number;
  checkinMilestoneCoins: number;
  checkinScheduleDays: number;
  referralEnabled: boolean;
  referralEligibleStage: string;
  referralReferrerRewardCoin: number;
  referralRefereeRewardCoin: number;
  luckySpinFreeEnabled: boolean;
  luckySpinPaidEnabled: boolean;
  luckySpinPaidCostCoin: number;
  luckySpinDailyPaidLimit: number;
  effectiveAt: Date;
  updatedByAdminId: number;
  changeReason: string | null;
  auditMetadata: Record<string, unknown>;
  now: Date;
}

export interface WithdrawalSettingsRow {
  id: number | string;
  version: number | string;
  status: string;
  enabled: boolean;
  withdrawable_policy_enabled: boolean;
  allowed_withdrawable_sources: unknown;
  min_coin_amount: number | string;
  max_coin_amount: number | string;
  daily_max_coin: number | string;
  daily_max_count: number | string;
  cooldown_seconds: number | string;
  auto_reject_enabled: boolean;
  pending_auto_reject_after_hours: number | string | null;
  effective_at: Date | string;
  updated_by_admin_id: number | string | null;
  change_reason: string | null;
  audit_metadata?: Record<string, unknown> | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertWithdrawalSettingsInput {
  version: number;
  status: string;
  enabled: boolean;
  withdrawablePolicyEnabled: boolean;
  allowedWithdrawableSources: string[];
  minCoinAmount: number;
  maxCoinAmount: number;
  dailyMaxCoin: number;
  dailyMaxCount: number;
  cooldownSeconds: number;
  autoRejectEnabled: boolean;
  pendingAutoRejectAfterHours: number | null;
  effectiveAt: Date;
  updatedByAdminId: number;
  changeReason: string | null;
  auditMetadata: Record<string, unknown>;
  now: Date;
}

export interface InsertCoinConversionRuleInput {
  version: number;
  status: string;
  enabled: boolean;
  withdrawablePolicyEnabled: boolean;
  allowedWithdrawableSources: string[];
  coinUnit: number;
  vndUnit: number;
  roundingMode: string;
  minCoinAmount: number;
  maxCoinAmount: number;
  feeType: string;
  flatFeeVnd: number;
  feeBps: number;
  minNetVnd: number;
  quoteTtlSeconds: number;
  autoRejectEnabled: boolean;
  pendingAutoRejectAfterHours: number | null;
  effectiveAt: Date;
  expiresAt: Date | null;
  updatedByAdminId: number;
  changeReason: string | null;
  auditMetadata: Record<string, unknown>;
  now: Date;
}

export interface InsertAdminGovernanceAuditLogInput {
  adminUserId?: number | null;
  actorType?: string;
  actorId?: string | null;
  requestId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown>;
  metadata: Record<string, unknown>;
  now: Date;
}
