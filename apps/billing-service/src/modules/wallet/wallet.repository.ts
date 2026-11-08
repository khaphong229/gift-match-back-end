import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { toLedgerIdContract } from './entities/coin-ledger.entity';
import { normalizeDbNumeric } from '../../common/utils/numeric.transformer';

export interface WalletReadModel {
  userId: number;
  coinBalance: number;
  currentStreak: number;
  lastCheckinDate: string | null;
}

/** Bản ghi ledger theo định dạng hợp đồng cũ (`id` number, `createdAt` ISO UTC). */
export interface LegacyLedgerView {
  id: number;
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
  current_streak: number;
  last_checkin_date: string | null;
}

interface LedgerRow {
  id: string | number;
  user_id: number;
  amount: number;
  balance_after: number;
  reason_code: string;
  ref_id: string | null;
  idempotency_key: string;
  created_at: Date;
}

/** Số ledger gần nhất trả về trong GET /wallet (tránh trả toàn bộ lịch sử). */
export const WALLET_LEDGER_PAGE_SIZE = 100;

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
    const rows: WalletRow[] = await manager.query(
      `SELECT user_id, coin_balance, current_streak,
              to_char(last_checkin_date, 'YYYY-MM-DD') AS last_checkin_date
         FROM user_wallet WHERE user_id = $1`,
      [userId],
    );
    if (rows.length === 0) {
      return null;
    }
    return {
      userId: rows[0].user_id,
      coinBalance: rows[0].coin_balance,
      currentStreak: rows[0].current_streak,
      lastCheckinDate: rows[0].last_checkin_date,
    };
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
      id: toLedgerIdContract(normalizeDbNumeric(row.id)),
      userId: row.user_id,
      amount: row.amount,
      balanceAfter: row.balance_after,
      reasonCode: row.reason_code,
      refId: row.ref_id,
      idempotencyKey: row.idempotency_key,
      createdAt: row.created_at.toISOString(),
    }));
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
}
