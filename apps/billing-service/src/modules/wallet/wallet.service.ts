import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  BILLING_CALENDAR_TIME_ZONE,
  toCalendarDate,
} from '../../common/utils/date.util';
import { BillingConfig } from '../../config/billing-config.type';
import {
  buildCheckinRewardSchedule,
  computeCheckinReward,
  computeEffectiveCheckinStreak,
  computeNextCheckinStreak,
  DEFAULT_CHECKIN_REWARD_POLICY,
  listMonthCalendarDates,
} from './checkin-reward-policy';
import {
  CoinChangeResult,
  CoinLedgerService,
  pgErrorCode,
} from './coin-ledger.service';
import {
  CheckinStatusQueryDto,
  CheckinStatusResponseDto,
  RecipientCompletedEventDto,
  WalletDeductDto,
  WalletLedgerPageResponseDto,
  WalletLedgerQueryDto,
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
  availableCoin: number;
  lockedCoin: number;
  totalCoin: number;
  currentStreak: number;
  lastCheckinDate: string | null;
  todayCheckedIn: boolean;
  todaySpinsLeft: number;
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
 * Quy tắc điểm danh:
 * - Ngày nghiệp vụ tính theo Asia/Ho_Chi_Minh; unique(user_id, checkin_date).
 * - Nếu bỏ lỡ >= 1 ngày (lastCheckinDate < yesterday), chuỗi Streak tự động reset về 1.
 * - Thưởng điểm danh lấy từ cấu hình versioned trên server (legacy-v1: ngày 1..6 = 10 Coin, >=7 = 30 Coin),
 *   tuyệt đối không nhận số Coin từ Frontend.
 */
@Injectable()
export class WalletService {
  private readonly logger = new Logger(WalletService.name);
  private readonly deadLetterQueue: LegacyDeadLetter[] = [];

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly coinLedger: CoinLedgerService,
    private readonly walletRepository: WalletRepository,
    @Optional()
    private readonly configService?: ConfigService<BillingConfig, true>,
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

  async getWallet(userId: number, now: Date = new Date()): Promise<WalletView> {
    const manager = this.dataSource.manager;
    const today = toCalendarDate(now);
    const wallet = await this.walletRepository.findWallet(manager, userId);
    const ledgers = wallet
      ? await this.walletRepository.recentLedgers(manager, userId)
      : [];
    const todayCheckedIn = wallet
      ? wallet.lastCheckinDate === today ||
        (await this.walletRepository.hasCheckin(manager, userId, today))
      : false;
    const todaySpinsLeft = await this.walletRepository.getTodaySpinsLeft(
      manager,
      userId,
      today,
    );

    // GET không tạo ví: ví chưa có được hiển thị như ví mới 0 Coin (đúng DDL).
    const totalCoin = wallet?.totalCoin ?? 0;
    const lockedCoin = wallet?.lockedCoin ?? 0;
    const availableCoin = wallet?.availableCoin ?? 0;

    return {
      userId,
      coinBalance: totalCoin,
      availableCoin,
      lockedCoin,
      totalCoin,
      currentStreak: wallet?.currentStreak ?? 0,
      lastCheckinDate: wallet?.lastCheckinDate ?? null,
      todayCheckedIn,
      todaySpinsLeft,
      ledgers,
      deadLetterQueueCount: this.deadLetterQueue.length,
    };
  }

  async getWalletLedger(
    userId: number,
    query: WalletLedgerQueryDto,
  ): Promise<WalletLedgerPageResponseDto> {
    const manager = this.dataSource.manager;
    const { items, total, page, pageSize } =
      await this.walletRepository.findOwnerLedgerPage(manager, userId, query);
    const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
    const hasNextPage = page * pageSize < total;
    const meta = {
      page,
      pageSize,
      total,
      totalPages,
      hasNextPage,
    };
    return {
      userId,
      items,
      data: items,
      page,
      pageSize,
      total,
      totalPages,
      hasNextPage,
      meta,
    };
  }

  /**
   * Xem trạng thái điểm danh hôm nay, chuỗi Streak hiệu lực (có xét đứt chuỗi khi bỏ lỡ ngày),
   * cấu hình thưởng versioned hiện hành và lịch điểm danh theo tháng (Asia/Ho_Chi_Minh).
   * Thuần đọc (SELECT), không tự tạo ví hay biến đổi trạng thái.
   */
  async getCheckinStatus(
    userId: number,
    query: CheckinStatusQueryDto = {},
    now: Date = new Date(),
  ): Promise<CheckinStatusResponseDto> {
    const manager = this.dataSource.manager;
    const today = toCalendarDate(now);
    const month = query.month ?? today.slice(0, 7);
    const { startDate, endDate, dates } = listMonthCalendarDates(month);

    const wallet = await this.walletRepository.findWallet(manager, userId);
    const monthEntries = wallet
      ? await this.walletRepository.findMonthCheckins(
          manager,
          userId,
          startDate,
          endDate,
        )
      : [];
    const byDate = new Map(monthEntries.map((e) => [e.checkinDate, e]));
    const todayEntry = byDate.get(today);
    const todayCheckedIn = wallet
      ? wallet.lastCheckinDate === today ||
        todayEntry !== undefined ||
        (await this.walletRepository.hasCheckin(manager, userId, today))
      : false;

    const storedStreak = wallet?.currentStreak ?? 0;
    const lastCheckinDate = wallet?.lastCheckinDate ?? null;
    const { currentStreak, nextStreakDay, streakBroken } =
      computeEffectiveCheckinStreak(
        lastCheckinDate,
        storedStreak,
        today,
        todayCheckedIn,
      );

    const policy = DEFAULT_CHECKIN_REWARD_POLICY;
    const todayRewardCoins = todayCheckedIn
      ? (todayEntry?.coinsEarned ?? computeCheckinReward(currentStreak, policy))
      : computeCheckinReward(nextStreakDay, policy);

    const checkedInDates = monthEntries.map((e) => e.checkinDate);
    const calendar = dates.map((date) => {
      const entry = byDate.get(date);
      return {
        date,
        checkedIn: entry !== undefined,
        streakDay: entry?.streakDay ?? null,
        coinsEarned: entry?.coinsEarned ?? null,
      };
    });

    return {
      userId,
      today,
      timezone: BILLING_CALENDAR_TIME_ZONE,
      todayCheckedIn,
      lastCheckinDate,
      storedStreak,
      currentStreak,
      nextStreakDay,
      streakBroken,
      todayRewardCoins,
      rewardPolicy: {
        version: policy.version,
        baseCoins: policy.baseCoins,
        milestoneStreakDays: policy.milestoneStreakDays,
        milestoneCoins: policy.milestoneCoins,
        schedule: buildCheckinRewardSchedule(policy),
      },
      month,
      checkedInDates,
      calendar,
    };
  }

  async dailyCheckin(
    userId: number,
    now: Date = new Date(),
  ): Promise<CheckinResult> {
    return this.inTransaction(async (manager) => {
      const wallet = await this.coinLedger.lockWallet(manager, userId);
      const today = toCalendarDate(now);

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

      const { nextStreak: currentStreak } = computeNextCheckinStreak(
        wallet.lastCheckinDate,
        wallet.currentStreak,
        today,
      );
      const earned = computeCheckinReward(
        currentStreak,
        DEFAULT_CHECKIN_REWARD_POLICY,
      );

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
        'UPDATE user_wallet SET current_streak = $2, last_checkin_date = $3, updated_at = now() WHERE user_id = $1',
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
    const command = {
      userId: dto.userId,
      amount: -dto.amount,
      reasonCode: dto.reasonCode,
      refId: dto.refId,
      idempotencyKey: dto.idempotencyKey,
      description: 'Trừ Coin sử dụng tính năng gợi ý quà tặng',
    };
    const result = await this.inTransaction(async (manager) => {
      const wallet = await this.coinLedger.lockWallet(manager, dto.userId);
      const replay = await this.coinLedger.findReplay(manager, command);
      if (replay) {
        return replay;
      }
      // Nếu đủ số dư mà refId này đã bị trừ trước đó bởi một idempotencyKey khác => chặn trừ trùng phiên
      if (wallet.coinBalance >= dto.amount) {
        const totals = await this.walletRepository.debitAndRefundTotals(
          manager,
          dto.userId,
          dto.refId,
          REASON_MATCHING_REFUND,
        );
        if (totals.debited > 0) {
          throw new ConflictException({
            errorCode: 'DUPLICATE_DEDUCTION_REF',
            message: `Phiên tham chiếu '${dto.refId}' đã được trừ Coin trước đó.`,
            refId: dto.refId,
            debited: totals.debited,
          });
        }
      }
      return this.coinLedger.applyCoinChange(manager, command);
    });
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
      description: 'Hoàn Coin khi huỷ phiên gợi ý quà tặng',
    };
    const result = await this.inTransaction(async (manager) => {
      await this.coinLedger.lockWallet(manager, dto.userId);
      const replay = await this.coinLedger.findReplay(manager, command);
      if (replay) {
        return replay;
      }
      // Kiểm tra giao dịch trừ Coin gốc (deduction gốc) và mức hoàn tối đa (maxRefundable)
      const totals = await this.walletRepository.debitAndRefundTotals(
        manager,
        dto.userId,
        dto.refId,
        REASON_MATCHING_REFUND,
      );
      const maxRefundable = Math.max(0, totals.debited - totals.refunded);
      if (totals.debited === 0) {
        throw new ConflictException({
          errorCode: 'ORIGINAL_DEDUCTION_NOT_FOUND',
          message: `Không tìm thấy giao dịch trừ Coin gốc cho refId '${dto.refId}'.`,
          refId: dto.refId,
          debited: 0,
          refunded: 0,
          maxRefundable: 0,
        });
      }
      if (dto.amount > maxRefundable) {
        throw new ConflictException({
          errorCode: 'REFUND_EXCEEDS_DEBIT',
          message: 'Số Coin hoàn vượt quá số Coin đã trừ cho giao dịch này.',
          refId: dto.refId,
          debited: totals.debited,
          refunded: totals.refunded,
          maxRefundable,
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
      const isProduction =
        this.configService?.get('app', { infer: true })?.isProduction ??
        process.env.NODE_ENV === 'production';
      if (isProduction) {
        throw new BadRequestException({
          errorCode: 'POISON_SIMULATION_DISABLED_IN_PRODUCTION',
          message:
            'Cờ simulatePoisonMessage chỉ dùng trong môi trường local/test, không được phép trên Production.',
        });
      }
      this.deadLetterQueue.push({
        idempotencyKey: dto.idempotencyKey,
        payload: dto,
        reason: 'POISON_MESSAGE_ROUTED_TO_DLQ',
        failedAt: new Date().toISOString(),
      });
      return { status: 'ROUTED_TO_DLQ', dlqSize: this.deadLetterQueue.length };
    }

    const recipientRefId = String(dto.recipientId);
    const command = {
      userId: dto.userId,
      amount: RECIPIENT_COMPLETE_REWARD,
      reasonCode: REASON_RECIPIENT_COMPLETE,
      refType: 'RECIPIENT',
      refId: recipientRefId,
      idempotencyKey: dto.idempotencyKey,
      description: 'Thưởng hoàn thiện hồ sơ người nhận',
    };

    return this.inTransaction(async (manager) => {
      await this.coinLedger.lockWallet(manager, dto.userId);
      const replay = await this.coinLedger.findReplay(manager, command);
      if (replay) {
        return {
          status: 'IGNORED_DUPLICATE_IDEMPOTENT',
          ledgerId: toLedgerIdContract(replay.ledgerId),
          balanceAfter: replay.balanceAfter,
        };
      }

      // Chống thưởng lần 2 cho cùng cặp (userId, recipientId) dù gửi bằng idempotencyKey khác (HTTP + RabbitMQ)
      const existingForPair =
        await this.walletRepository.findRecipientCompletionLedger(
          manager,
          dto.userId,
          REASON_RECIPIENT_COMPLETE,
          recipientRefId,
        );
      if (existingForPair) {
        return {
          status: 'IGNORED_DUPLICATE_IDEMPOTENT',
          ledgerId: existingForPair.ledgerId,
          balanceAfter: existingForPair.balanceAfter,
        };
      }

      const result = await this.coinLedger.applyCoinChange(manager, command);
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
    });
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
