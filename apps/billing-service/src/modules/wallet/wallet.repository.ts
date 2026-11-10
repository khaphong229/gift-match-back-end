import { BadRequestException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import type { DbNumericValue } from '../../common/utils/numeric.transformer';
import { normalizeDbNumeric } from '../../common/utils/numeric.transformer';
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

  /**
   * Đọc cấu hình vòng quay đang phát hành (`status = 'PUBLISHED'`).
   * Nếu chưa chạy migration M009 (bảng `lucky_spin_config` chưa tồn tại), trả về `null`
   * để caller fallback sang cấu hình mặc định v1 từ bảng `lucky_spin_reward`.
   */
  async findPublishedLuckySpinConfig(
    manager: EntityManager,
  ): Promise<LuckySpinConfigRow | null> {
    try {
      const rows: LuckySpinConfigRow[] = await manager.query(
        `SELECT id,
                version,
                name,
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
    } catch (error: unknown) {
      if (pgErrorCode(error) === '42P01') {
        return null;
      }
      throw error;
    }
  }

  /**
   * Đọc danh sách các ô phần thưởng đang active từ `lucky_spin_reward`.
   * Tương thích ngược nếu chưa chạy migration M009.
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
                  name,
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
        if (rows.length > 0) {
          return rows;
        }
      }
      return await manager.query(
        `SELECT id,
                config_version,
                name,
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
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42703') {
        throw error;
      }
      return await manager.query(
        `SELECT id,
                name,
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
      if (pgErrorCode(error) !== '42703') {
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
    const rows: Array<{ id: string }> = await manager.query(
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
  name: string;
  status: string;
  free_spin_enabled: boolean;
  paid_spin_enabled: boolean;
  paid_spin_cost_coin: number | string;
  daily_paid_spin_limit: number | string;
  expose_weights_publicly: boolean;
  slots_snapshot: unknown;
}

export interface LuckySpinRewardRow {
  id: number;
  config_version?: number | string;
  name: string;
  reward_type: string;
  coin_amount: number | string;
  extra_spins?: number | string;
  voucher_campaign_code?: string | null;
  probability_weight: number | string;
  is_active: boolean;
  slot_metadata?: Record<string, unknown> | null;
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
