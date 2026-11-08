import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { toCalendarDate } from '../../common/utils/date.util';
import {
  CoinChangeResult,
  CoinLedgerService,
  pgErrorCode,
} from './coin-ledger.service';
import {
  RecipientCompletedEventDto,
  WalletDeductDto,
  WalletRefundDto,
} from './dto/wallet.dto';
import { toLedgerIdContract } from './entities/coin-ledger.entity';
import { LegacyLedgerView, WalletRepository } from './wallet.repository';

export interface LegacyDeadLetter {
  idempotencyKey: string;
  payload: unknown;
  reason: string;
  failedAt: string;
}

export interface WalletView {
  userId: number;
  coinBalance: number;
  currentStreak: number;
  lastCheckinDate: string | null;
  ledgers: LegacyLedgerView[];
  deadLetterQueueCount: number;
}

export interface CheckinResult {
  userId: number;
  coinsEarned: number;
  currentStreak: number;
  coinBalance: number;
  ledger: LegacyLedgerView;
}

export interface DeductResult {
  ledgerId: number;
  balanceAfter: number;
  idempotentReplay: boolean;
}

export type RefundResult =
  | { ledgerId: number; balanceAfter: number; idempotentReplay: true }
  | { ledgerId: number; balanceAfter: number; compensated: true };

export type RecipientCompletedResult =
  | { status: 'ROUTED_TO_DLQ'; dlqSize: number }
  | {
      status: 'IGNORED_DUPLICATE_IDEMPOTENT';
      ledgerId: number;
      balanceAfter: number;
    }
  | { status: 'REWARDED_50_COINS'; ledgerId: number; balanceAfter: number };

export const REASON_DAILY_CHECKIN = 'DAILY_CHECKIN';
export const REASON_MATCHING_REFUND = 'MATCHING_REFUND';
export const REASON_RECIPIENT_COMPLETE = 'RECIPIENT_COMPLETE';
export const RECIPIENT_COMPLETE_REWARD = 50;

/** Mã lỗi Postgres có thể retry an toàn toàn bộ transaction. */
const RETRYABLE_PG_CODES = new Set(['40001', '40P01']);
const MAX_TRANSACTION_ATTEMPTS = 3;

function toLegacyLedger(result: CoinChangeResult): LegacyLedgerView {
  return {
    id: toLedgerIdContract(result.ledgerId),
    userId: result.userId,
    amount: result.amount,
    balanceAfter: result.balanceAfter,
    reasonCode: result.reasonCode,
    refId: result.refId,
    idempotencyKey: result.idempotencyKey,
    createdAt: result.createdAt.toISOString(),
  };
}

/**
 * M10 — Ví Gift Coin lưu trong billing_db. Mọi thay đổi số dư đi qua CoinLedgerService (transaction + FOR UPDATE).
 *
 * Quy tắc điểm danh đang GIỮ NGUYÊN bản legacy (streak +1 mỗi lần, ≥7 ngày => 30 Coin, ngược lại 10),
 * chỉ đổi ngày nghiệp vụ sang Asia/Ho_Chi_Minh. Chính sách reset streak/thưởng chưa chốt.
 * DLQ của sự kiện recipient vẫn nằm trong bộ nhớ (persist qua inbox ở prompt tích hợp).
 */
@Injectable()
export class WalletService {
  private readonly logger = new Logger(WalletService.name);
  private readonly deadLetterQueue: LegacyDeadLetter[] = [];

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly coinLedger: CoinLedgerService,
    private readonly walletRepository: WalletRepository,
  ) {}

  private async inTransaction<T>(
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.dataSource.transaction('READ COMMITTED', work);
      } catch (error: unknown) {
        const code = pgErrorCode(error);
        if (
          code !== undefined &&
          RETRYABLE_PG_CODES.has(code) &&
          attempt < MAX_TRANSACTION_ATTEMPTS
        ) {
          this.logger.warn(
            `Retry transaction ví (lần ${attempt}) do lỗi Postgres ${code}`,
          );
          continue;
        }
        throw error;
      }
    }
  }

  async getWallet(userId: number): Promise<WalletView> {
    const manager = this.dataSource.manager;
    const wallet = await this.walletRepository.findWallet(manager, userId);
    const ledgers = wallet
      ? await this.walletRepository.recentLedgers(manager, userId)
      : [];
    // GET không tạo ví: ví chưa có được hiển thị như ví mới 0 Coin (đúng DDL).
    return {
      userId,
      coinBalance: wallet?.coinBalance ?? 0,
      currentStreak: wallet?.currentStreak ?? 0,
      lastCheckinDate: wallet?.lastCheckinDate ?? null,
      ledgers,
      deadLetterQueueCount: this.deadLetterQueue.length,
    };
  }

  async dailyCheckin(userId: number): Promise<CheckinResult> {
    return this.inTransaction(async (manager) => {
      const wallet = await this.coinLedger.lockWallet(manager, userId);
      const today = toCalendarDate();

      if (
        wallet.lastCheckinDate === today ||
        (await this.walletRepository.hasCheckin(manager, userId, today))
      ) {
        throw this.alreadyCheckedIn(
          today,
          wallet.currentStreak,
          wallet.coinBalance,
        );
      }

      const currentStreak = wallet.currentStreak + 1;
      const earned = currentStreak >= 7 ? 30 : 10;

      const inserted: Array<{ id: number }> = await manager.query(
        `INSERT INTO daily_checkin (user_id, checkin_date, streak_day, coins_earned)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT ON CONSTRAINT uq_daily_checkin_user_date DO NOTHING
         RETURNING id`,
        [userId, today, Math.min(currentStreak, 32767), earned],
      );
      if (inserted.length === 0) {
        throw this.alreadyCheckedIn(
          today,
          wallet.currentStreak,
          wallet.coinBalance,
        );
      }

      const result = await this.coinLedger.applyCoinChange(manager, {
        userId,
        amount: earned,
        reasonCode: REASON_DAILY_CHECKIN,
        refType: 'DAILY_CHECKIN',
        refId: today,
        idempotencyKey: `checkin-${userId}-${today}`,
        description: `Điểm danh ngày ${today} (chuỗi ${currentStreak})`,
      });
      if (result.replayed) {
        throw this.alreadyCheckedIn(
          today,
          wallet.currentStreak,
          result.balanceAfter,
        );
      }

      await manager.query(
        'UPDATE user_wallet SET current_streak = $2, last_checkin_date = $3 WHERE user_id = $1',
        [userId, currentStreak, today],
      );

      return {
        userId,
        coinsEarned: earned,
        currentStreak,
        coinBalance: result.balanceAfter,
        ledger: toLegacyLedger(result),
      };
    });
  }

  async deductCoins(dto: WalletDeductDto): Promise<DeductResult> {
    const result = await this.inTransaction((manager) =>
      this.coinLedger.applyCoinChange(manager, {
        userId: dto.userId,
        amount: -dto.amount,
        reasonCode: dto.reasonCode,
        refId: dto.refId,
        idempotencyKey: dto.idempotencyKey,
        description: 'Trừ Coin theo yêu cầu service nội bộ',
      }),
    );
    return {
      ledgerId: toLedgerIdContract(result.ledgerId),
      balanceAfter: result.balanceAfter,
      idempotentReplay: result.replayed,
    };
  }

  async refundCoins(dto: WalletRefundDto): Promise<RefundResult> {
    const command = {
      userId: dto.userId,
      amount: dto.amount,
      reasonCode: REASON_MATCHING_REFUND,
      refId: dto.refId,
      idempotencyKey: dto.idempotencyKey,
      description: 'Hoàn Coin (Saga compensation)',
    };
    const result = await this.inTransaction(async (manager) => {
      await this.coinLedger.lockWallet(manager, dto.userId);
      const replay = await this.coinLedger.findReplay(manager, command);
      if (replay) {
        return replay;
      }
      // Bất biến an toàn: không hoàn vượt số Coin đã trừ cho cùng refId (chống "in" Coin).
      const totals = await this.walletRepository.debitAndRefundTotals(
        manager,
        dto.userId,
        dto.refId,
        REASON_MATCHING_REFUND,
      );
      if (totals.refunded + dto.amount > totals.debited) {
        throw new ConflictException({
          errorCode: 'REFUND_EXCEEDS_DEBIT',
          message: 'Số Coin hoàn vượt quá số Coin đã trừ cho giao dịch này.',
          debited: totals.debited,
          refunded: totals.refunded,
        });
      }
      return this.coinLedger.applyCoinChange(manager, command);
    });

    const ledgerId = toLedgerIdContract(result.ledgerId);
    return result.replayed
      ? { ledgerId, balanceAfter: result.balanceAfter, idempotentReplay: true }
      : { ledgerId, balanceAfter: result.balanceAfter, compensated: true };
  }

  async handleRecipientCompleted(
    dto: RecipientCompletedEventDto,
  ): Promise<RecipientCompletedResult> {
    if (dto.simulatePoisonMessage) {
      this.deadLetterQueue.push({
        idempotencyKey: dto.idempotencyKey,
        payload: dto,
        reason: 'POISON_MESSAGE_ROUTED_TO_DLQ',
        failedAt: new Date().toISOString(),
      });
      return { status: 'ROUTED_TO_DLQ', dlqSize: this.deadLetterQueue.length };
    }

    const result = await this.inTransaction((manager) =>
      this.coinLedger.applyCoinChange(manager, {
        userId: dto.userId,
        amount: RECIPIENT_COMPLETE_REWARD,
        reasonCode: REASON_RECIPIENT_COMPLETE,
        refType: 'RECIPIENT',
        refId: String(dto.recipientId),
        idempotencyKey: dto.idempotencyKey,
        description: 'Thưởng hoàn thiện hồ sơ người nhận (SVC-1)',
      }),
    );
    const ledgerId = toLedgerIdContract(result.ledgerId);
    return result.replayed
      ? {
          status: 'IGNORED_DUPLICATE_IDEMPOTENT',
          ledgerId,
          balanceAfter: result.balanceAfter,
        }
      : {
          status: 'REWARDED_50_COINS',
          ledgerId,
          balanceAfter: result.balanceAfter,
        };
  }

  private alreadyCheckedIn(
    today: string,
    currentStreak: number,
    coinBalance: number,
  ): ConflictException {
    return new ConflictException({
      errorCode: 'ALREADY_CHECKED_IN_TODAY',
      message: `Bạn đã điểm danh ngày hôm nay (${today}) rồi. Hãy quay lại vào ngày mai để duy trì chuỗi Streak!`,
      currentStreak,
      coinBalance,
    });
  }
}
