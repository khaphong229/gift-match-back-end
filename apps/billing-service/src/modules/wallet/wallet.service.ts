import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import {
  RecipientCompletedEventDto,
  WalletDeductDto,
  WalletRefundDto,
} from './dto/wallet.dto';

export interface LegacyWalletState {
  coinBalance: number;
  currentStreak: number;
  lastCheckinDate: string | null;
}

export interface LegacyLedgerEntry {
  id: number;
  userId: number;
  amount: number;
  balanceAfter: number;
  reasonCode: string;
  refId: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface LegacyDeadLetter {
  idempotencyKey: string;
  payload: unknown;
  reason: string;
  failedAt: string;
}

export type WalletView = { userId: number } & LegacyWalletState & {
    ledgers: LegacyLedgerEntry[];
    deadLetterQueueCount: number;
  };

export interface CheckinResult {
  userId: number;
  coinsEarned: number;
  currentStreak: number;
  coinBalance: number;
  ledger: LegacyLedgerEntry;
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

/**
 * M10 — Ví Gift Coin. Logic giữ NGUYÊN hành vi của billing.controller.ts cũ (lưu trong bộ nhớ),
 * kể cả seed mock (user 2 = 300) và ví mới 100 Coin — chuyển sang billing_db (ví mới 0, user 2 = 500)
 * cùng transaction/lock thuộc prompt ví kế tiếp.
 */
@Injectable()
export class WalletService {
  private readonly wallets = new Map<number, LegacyWalletState>([
    [1, { coinBalance: 120, currentStreak: 2, lastCheckinDate: null }],
    [2, { coinBalance: 300, currentStreak: 5, lastCheckinDate: null }],
  ]);

  private readonly coinLedgers: LegacyLedgerEntry[] = [];
  private readonly deadLetterQueue: LegacyDeadLetter[] = [];

  getWallet(userId: number): WalletView {
    const wallet = this.getOrCreateWallet(userId);
    const ledgers = this.coinLedgers.filter((l) => l.userId === userId);
    return {
      userId,
      ...wallet,
      ledgers,
      deadLetterQueueCount: this.deadLetterQueue.length,
    };
  }

  dailyCheckin(userId: number): CheckinResult {
    const wallet = this.getOrCreateWallet(userId);
    const today = new Date().toISOString().slice(0, 10);

    // Quy tắc nghiệp vụ trả lỗi 4xx có ý nghĩa (Yêu cầu #3)
    if (wallet.lastCheckinDate === today) {
      throw new ConflictException({
        errorCode: 'ALREADY_CHECKED_IN_TODAY',
        message: `Bạn đã điểm danh ngày hôm nay (${today}) rồi. Hãy quay lại vào ngày mai để duy trì chuỗi Streak!`,
        currentStreak: wallet.currentStreak,
        coinBalance: wallet.coinBalance,
      });
    }

    wallet.currentStreak += 1;
    wallet.lastCheckinDate = today;
    const earned = wallet.currentStreak >= 7 ? 30 : 10;
    wallet.coinBalance += earned;

    const ledger: LegacyLedgerEntry = {
      id: this.coinLedgers.length + 1,
      userId,
      amount: earned,
      balanceAfter: wallet.coinBalance,
      reasonCode: 'DAILY_CHECKIN',
      refId: today,
      idempotencyKey: `checkin-${userId}-${today}`,
      createdAt: new Date().toISOString(),
    };
    this.coinLedgers.push(ledger);
    return {
      userId,
      coinsEarned: earned,
      currentStreak: wallet.currentStreak,
      coinBalance: wallet.coinBalance,
      ledger,
    };
  }

  deductCoins(dto: WalletDeductDto): DeductResult {
    const existing = this.coinLedgers.find(
      (l) => l.idempotencyKey === dto.idempotencyKey,
    );
    if (existing) {
      return {
        ledgerId: existing.id,
        balanceAfter: existing.balanceAfter,
        idempotentReplay: true,
      };
    }

    const wallet = this.getOrCreateWallet(dto.userId);
    if (wallet.coinBalance < dto.amount) {
      throw new BadRequestException({
        errorCode: 'INSUFFICIENT_COIN_BALANCE',
        message: `Số dư Gift Coin không đủ (Hiện có: ${wallet.coinBalance}, Cần: ${dto.amount}).`,
        coinBalance: wallet.coinBalance,
        requiredAmount: dto.amount,
      });
    }

    wallet.coinBalance -= dto.amount;
    const ledger: LegacyLedgerEntry = {
      id: this.coinLedgers.length + 1,
      userId: dto.userId,
      amount: -dto.amount,
      balanceAfter: wallet.coinBalance,
      reasonCode: dto.reasonCode,
      refId: dto.refId,
      idempotencyKey: dto.idempotencyKey,
      createdAt: new Date().toISOString(),
    };
    this.coinLedgers.push(ledger);

    return {
      ledgerId: ledger.id,
      balanceAfter: wallet.coinBalance,
      idempotentReplay: false,
    };
  }

  refundCoins(dto: WalletRefundDto): RefundResult {
    const existing = this.coinLedgers.find(
      (l) => l.idempotencyKey === dto.idempotencyKey,
    );
    if (existing) {
      return {
        ledgerId: existing.id,
        balanceAfter: existing.balanceAfter,
        idempotentReplay: true,
      };
    }

    const wallet = this.getOrCreateWallet(dto.userId);
    wallet.coinBalance += dto.amount;

    const ledger: LegacyLedgerEntry = {
      id: this.coinLedgers.length + 1,
      userId: dto.userId,
      amount: dto.amount,
      balanceAfter: wallet.coinBalance,
      reasonCode: 'MATCHING_REFUND',
      refId: dto.refId,
      idempotencyKey: dto.idempotencyKey,
      createdAt: new Date().toISOString(),
    };
    this.coinLedgers.push(ledger);

    return {
      ledgerId: ledger.id,
      balanceAfter: wallet.coinBalance,
      compensated: true,
    };
  }

  handleRecipientCompleted(
    dto: RecipientCompletedEventDto,
  ): RecipientCompletedResult {
    if (dto.simulatePoisonMessage) {
      this.deadLetterQueue.push({
        idempotencyKey: dto.idempotencyKey,
        payload: dto,
        reason: 'POISON_MESSAGE_ROUTED_TO_DLQ',
        failedAt: new Date().toISOString(),
      });
      return {
        status: 'ROUTED_TO_DLQ',
        dlqSize: this.deadLetterQueue.length,
      };
    }

    const existing = this.coinLedgers.find(
      (l) => l.idempotencyKey === dto.idempotencyKey,
    );
    if (existing) {
      return {
        status: 'IGNORED_DUPLICATE_IDEMPOTENT',
        ledgerId: existing.id,
        balanceAfter: existing.balanceAfter,
      };
    }

    const wallet = this.getOrCreateWallet(dto.userId);
    wallet.coinBalance += 50;

    const ledger: LegacyLedgerEntry = {
      id: this.coinLedgers.length + 1,
      userId: dto.userId,
      amount: 50,
      balanceAfter: wallet.coinBalance,
      reasonCode: 'RECIPIENT_COMPLETE',
      refId: String(dto.recipientId),
      idempotencyKey: dto.idempotencyKey,
      createdAt: new Date().toISOString(),
    };
    this.coinLedgers.push(ledger);

    return {
      status: 'REWARDED_50_COINS',
      ledgerId: ledger.id,
      balanceAfter: wallet.coinBalance,
    };
  }

  private getOrCreateWallet(userId: number): LegacyWalletState {
    let wallet = this.wallets.get(userId);
    if (!wallet) {
      wallet = { coinBalance: 100, currentStreak: 0, lastCheckinDate: null };
      this.wallets.set(userId, wallet);
    }
    return wallet;
  }
}
