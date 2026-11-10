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

  /**
   * Danh sách video thưởng cho Admin có lọc theo status/search và phân trang.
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

    const countRows: Array<{ total: number | string }> = await manager.query(
      `SELECT COUNT(*)::int AS total
         FROM reward_video rv
        WHERE ($1::varchar IS NULL OR rv.status = $1)
          AND ($2::varchar IS NULL OR LOWER(rv.title) LIKE $2)`,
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
          AND ($2::varchar IS NULL OR LOWER(rv.title) LIKE $2)
        ORDER BY rv.display_order ASC, rv.created_at DESC, rv.id DESC
        LIMIT $3 OFFSET $4`,
      [statusParam, searchParam, filters.limit, offset],
    );

    return {
      rows,
      total: Number(countRows[0]?.total ?? 0),
    };
  }

  /**
   * Tạo mới bản ghi `reward_video`.
   */
  async insertRewardVideo(
    manager: EntityManager,
    input: InsertRewardVideoInput,
  ): Promise<RewardVideoRow> {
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
    return rows[0];
  }

  /**
   * Đọc và khóa dòng `reward_video` (`FOR UPDATE`).
   */
  async findRewardVideoByIdForUpdate(
    manager: EntityManager,
    videoId: string,
  ): Promise<RewardVideoRow | null> {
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

  /**
   * Cập nhật `reward_video` với kiểm tra `version` để chống ghi đè đồng thời.
   */
  async updateRewardVideo(
    manager: EntityManager,
    input: UpdateRewardVideoInput,
  ): Promise<RewardVideoRow | null> {
    const rows: RewardVideoRow[] = await manager.query(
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
    return rows[0] ?? null;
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
   */
  async archiveActiveVideoRewardSettings(
    manager: EntityManager,
    now: Date,
  ): Promise<void> {
    await manager.query(
      `UPDATE video_reward_settings
          SET status = 'ARCHIVED',
              updated_at = $1
        WHERE status = 'ACTIVE'`,
      [now],
    );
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
   * Lấy danh sách video thưởng đang `PUBLISHED` cho User Feed theo `LIMIT / OFFSET` cursor.
   * Luôn lấy `limit + 1` dòng để xác định `hasMore` và `nextCursor`.
   */
  async findPublishedRewardVideosByCursor(
    manager: EntityManager,
    input: { offset: number; limit: number },
  ): Promise<RewardVideoRow[]> {
    const fetchLimit = Math.max(1, input.limit) + 1;
    const offset = Math.max(0, input.offset);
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
        WHERE rv.status = 'PUBLISHED'
        ORDER BY rv.display_order ASC, rv.created_at DESC, rv.id DESC
        LIMIT $1 OFFSET $2`,
      [fetchLimit, offset],
    );
    return rows;
  }

  /**
   * Đọc bản ghi `reward_video` theo `videoId` (không khóa).
   */
  async findRewardVideoById(
    manager: EntityManager,
    videoId: string,
  ): Promise<RewardVideoRow | null> {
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
    const rows: RewardVideoSessionRow[] = await manager.query(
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
    const rows: Array<{ id: string }> = await manager.query(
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
   * số phiên đã nhận thưởng hôm nay, và kiểm tra xem `videoId` đã từng được nhận thưởng hôm nay chưa.
   */
  async getVideoRewardDailyQuotaStats(
    manager: EntityManager,
    userId: number,
    videoId: string | null,
    watchDate: string,
  ): Promise<{
    earnedToday: number;
    rewardedSessionsToday: number;
    alreadyRewardedForVideoToday: boolean;
  }> {
    const rows: Array<{
      earned_today: number | string | null;
      rewarded_sessions_today: number | string | null;
      video_rewarded_today_count: number | string | null;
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

    return {
      earnedToday,
      rewardedSessionsToday,
      alreadyRewardedForVideoToday: videoRewardedTodayCount > 0,
    };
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
  status: string;
  version: number | string;
  created_by_admin_id: number | string | null;
  updated_by_admin_id: number | string | null;
  published_at: Date | string | null;
  paused_at: Date | string | null;
  unpublished_at: Date | string | null;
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
