import { createHash, randomInt, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { getServiceUrl, ResilientHttpService } from '@app/common';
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
  ExecuteLuckySpinDto,
  ExecuteLuckySpinResponseDto,
  GetLuckySpinHistoryQueryDto,
  LUCKY_SPIN_REWARD_TYPES,
  LuckySpinConfigResponseDto,
  LuckySpinHistoryResponseDto,
  LuckySpinMode,
  LuckySpinPublicSlotDto,
  LuckySpinRewardType,
} from './dto/lucky-spin.dto';
import {
  CompleteProductViewSessionDto,
  CompleteProductViewSessionResponseDto,
  StartProductViewSessionDto,
  StartProductViewSessionResponseDto,
} from './dto/product-view.dto';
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
import {
  LegacyLedgerView,
  LuckySpinLogRow,
  LuckySpinRewardRow,
  WalletRepository,
} from './wallet.repository';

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
export const REASON_LUCKY_SPIN_PAID_COST = 'LUCKY_SPIN_PAID_COST';
export const REASON_LUCKY_SPIN_REWARD = 'LUCKY_SPIN_REWARD';
export const REASON_PRODUCT_VIEW_REWARD = 'PRODUCT_VIEW_REWARD';
export const RECIPIENT_COMPLETE_REWARD = 50;

const UUID_V4_OR_GENERIC_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FORBIDDEN_PRODUCT_VIEW_CLIENT_FIELDS = [
  'rewardCoin',
  'coinsEarned',
  'elapsedSeconds',
  'durationSeconds',
  'startedAt',
  'completedAt',
  'viewDate',
  'forceReward',
  'reward_coin',
  'coins_earned',
  'elapsed_seconds',
  'duration_seconds',
  'started_at',
  'completed_at',
  'view_date',
] as const;

interface ResolvedProductViewConfig {
  minDurationSeconds: number;
  rewardCoin: number;
  dailyRewardCap: number;
  sessionTtlSeconds: number;
  verifyCatalogProduct: boolean;
  isProvisionalPolicy: boolean;
}

const FORBIDDEN_CLIENT_OUTCOME_FIELDS = [
  'rewardId',
  'slotId',
  'coinsWon',
  'rewardType',
  'coinAmount',
  'outcome',
  'forceWin',
  'reward_id',
  'slot_id',
  'coins_won',
  'reward_type',
  'coin_amount',
] as const;

interface ResolvedLuckySpinSlot {
  slotId: number;
  name: string;
  rewardType: LuckySpinRewardType;
  coinAmount: number;
  extraSpins: number;
  voucherCampaignCode: string | null;
  probabilityWeight: number;
  scaledBasisPoints: number;
}

interface ResolvedLuckySpinConfig {
  configVersion: number;
  name: string;
  status: string;
  freeSpinEnabled: boolean;
  paidSpinEnabled: boolean;
  paidSpinCostCoin: number;
  dailyPaidSpinLimit: number;
  weightsExposed: boolean;
  slots: ResolvedLuckySpinSlot[];
}

const DEFAULT_FALLBACK_REWARD_ROWS: LuckySpinRewardRow[] = [
  {
    id: 1,
    config_version: 1,
    name: '+10 Gift Coin',
    reward_type: 'COIN',
    coin_amount: 10,
    extra_spins: 0,
    voucher_campaign_code: null,
    probability_weight: 45,
    is_active: true,
  },
  {
    id: 2,
    config_version: 1,
    name: '+20 Gift Coin',
    reward_type: 'COIN',
    coin_amount: 20,
    extra_spins: 0,
    voucher_campaign_code: null,
    probability_weight: 25,
    is_active: true,
  },
  {
    id: 3,
    config_version: 1,
    name: '+50 Gift Coin',
    reward_type: 'COIN',
    coin_amount: 50,
    extra_spins: 0,
    voucher_campaign_code: null,
    probability_weight: 10,
    is_active: true,
  },
  {
    id: 4,
    config_version: 1,
    name: 'Chúc bạn may mắn lần sau',
    reward_type: 'EMPTY',
    coin_amount: 0,
    extra_spins: 0,
    voucher_campaign_code: null,
    probability_weight: 20,
    is_active: true,
  },
];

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
    @Optional()
    private readonly http?: ResilientHttpService,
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

  /**
   * M10 — Lấy cấu hình công khai Vòng quay may mắn đang phát hành (`PUBLISHED`).
   * Tuyệt đối không lộ `probabilityWeight` ra ngoài trừ khi chính sách công khai trọng số được bật.
   */
  async getLuckySpinConfig(): Promise<LuckySpinConfigResponseDto> {
    const resolved = await this.resolvePublishedLuckySpinConfig(
      this.dataSource.manager,
    );
    return {
      configVersion: resolved.configVersion,
      name: resolved.name,
      status: resolved.status,
      freeSpinEnabled: resolved.freeSpinEnabled,
      paidSpinEnabled: resolved.paidSpinEnabled,
      paidSpinCostCoin: resolved.paidSpinCostCoin,
      dailyPaidSpinLimit: resolved.dailyPaidSpinLimit,
      weightsExposed: resolved.weightsExposed,
      slots: resolved.slots.map((slot) =>
        this.toPublicSlotDto(slot, resolved.weightsExposed),
      ),
    };
  }

  /**
   * M10 — Bí danh tương thích ngược trả cấu hình và danh sách phần thưởng Vòng quay may mắn.
   */
  async getLuckySpinRewards(): Promise<LuckySpinConfigResponseDto> {
    return this.getLuckySpinConfig();
  }

  /**
   * M10 — Thực hiện quay Vòng quay may mắn (`FREE` hoặc `PAID`).
   * - Cấm tuyệt đối client tự quyết định kết quả hoặc gửi `rewardId`/`coinsWon` (400 CLIENT_OUTCOME_OVERRIDE_FORBIDDEN).
   * - Chế độ `FREE`: kiểm tra hạn mức lượt miễn phí trong ngày theo gói Subscription + `extra_spins_won`.
   * - Chế độ `PAID`: mặc định fail-closed khi chưa bật chính sách; khi bật thì trừ `paidSpinCostCoin` và cộng thưởng
   *   nguyên tử trong cùng 1 DB transaction (có khoá dòng `user_wallet FOR UPDATE`).
   * - Nếu trúng `EMPTY`/`NONE` hoặc `EXTRA_SPIN` (`coinsWon = 0`), tuyệt đối không tạo bút toán 0 Coin trong `coin_ledger`.
   * - Nếu trúng `VOUCHER` khi phân hệ Voucher chưa bật, fail-closed (`422 VOUCHER_REWARD_MODULE_NOT_READY`).
   */
  async executeLuckySpin(
    dto: ExecuteLuckySpinDto,
    idempotencyKeyHeader?: string,
    rawBody?: Record<string, unknown>,
  ): Promise<ExecuteLuckySpinResponseDto> {
    this.assertNoClientOutcomeOverride(dto, rawBody);

    const mode: LuckySpinMode = dto.mode ?? 'FREE';
    const normalizedIdempotencyKey =
      idempotencyKeyHeader?.trim() || dto.idempotencyKey?.trim() || '' || null;
    const requestFingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          userId: Number(dto.userId),
          mode,
        }),
      )
      .digest('hex');

    return this.inTransaction(async (manager) => {
      await this.coinLedger.lockWallet(manager, dto.userId);
      const today = toCalendarDate(new Date(), BILLING_CALENDAR_TIME_ZONE);

      if (normalizedIdempotencyKey) {
        const existingLog =
          await this.walletRepository.findSpinLogByIdempotencyKey(
            manager,
            dto.userId,
            normalizedIdempotencyKey,
          );
        if (existingLog) {
          if (
            existingLog.request_fingerprint &&
            existingLog.request_fingerprint !== requestFingerprint
          ) {
            throw new ConflictException({
              errorCode: 'IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
              message:
                'Idempotency-Key đã được sử dụng với tham số lượt quay khác.',
            });
          }
          return this.buildReplaySpinResponse(
            manager,
            dto.userId,
            today,
            existingLog,
          );
        }
      }

      const resolved = await this.resolvePublishedLuckySpinConfig(manager);
      const quota = await this.walletRepository.getLuckySpinDailyQuotaStats(
        manager,
        dto.userId,
        today,
      );
      const totalFreeSpinsToday =
        quota.baseDailyFreeSpins + quota.extraFreeSpinsWonToday;

      if (mode === 'FREE') {
        if (!resolved.freeSpinEnabled) {
          throw new ForbiddenException({
            errorCode: 'FREE_SPIN_DISABLED',
            message: 'Chế độ quay miễn phí hiện đang tạm khóa.',
          });
        }
        if (quota.usedFreeSpinsToday >= totalFreeSpinsToday) {
          throw new ForbiddenException({
            errorCode: 'DAILY_FREE_SPIN_QUOTA_EXCEEDED',
            message:
              'Bạn đã sử dụng hết lượt quay Vòng quay may mắn miễn phí trong ngày hôm nay.',
            dailyFreeSpinsTotal: totalFreeSpinsToday,
            usedFreeSpinsToday: quota.usedFreeSpinsToday,
            remainingFreeSpinsToday: 0,
          });
        }
      } else {
        if (!resolved.paidSpinEnabled) {
          throw new ForbiddenException({
            errorCode: 'PAID_SPIN_POLICY_NOT_ENABLED',
            message:
              'Chính sách quay Vòng quay may mắn trả phí bằng Gift Coin hiện chưa được bật.',
          });
        }
        if (
          resolved.dailyPaidSpinLimit > 0 &&
          quota.usedPaidSpinsToday >= resolved.dailyPaidSpinLimit
        ) {
          throw new ForbiddenException({
            errorCode: 'DAILY_PAID_SPIN_LIMIT_EXCEEDED',
            message:
              'Bạn đã đạt giới hạn số lượt quay trả phí tối đa trong ngày hôm nay.',
            dailyPaidSpinLimit: resolved.dailyPaidSpinLimit,
            usedPaidSpinsToday: quota.usedPaidSpinsToday,
          });
        }
      }

      const winningSlot = this.pickWeightedSlot(resolved.slots);
      if (
        winningSlot.rewardType === 'VOUCHER' &&
        process.env.BILLING_VOUCHER_REWARD_ENABLED !== 'true'
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'VOUCHER_REWARD_MODULE_NOT_READY',
          message:
            'Ô thưởng Voucher chưa khả dụng khi phân hệ Voucher chưa kích hoạt; lượt quay chưa bị trừ lượt hay trừ Coin.',
        });
      }

      const spinOperationKey =
        normalizedIdempotencyKey ??
        `spin:${dto.userId}:${today}:${mode}:${randomUUID()}`;

      let paidCostCoin = 0;
      let debitLedgerId: string | null = null;
      if (mode === 'PAID') {
        paidCostCoin = resolved.paidSpinCostCoin;
        const debitLedger = await this.coinLedger.applyCoinChange(manager, {
          userId: dto.userId,
          amount: -paidCostCoin,
          reasonCode: REASON_LUCKY_SPIN_PAID_COST,
          refType: 'LUCKY_SPIN',
          refId: `cfg-v${resolved.configVersion}`,
          idempotencyKey: `${spinOperationKey}:debit`,
          description: `Trừ phí lượt quay Vòng quay may mắn (PAID v${resolved.configVersion})`,
        });
        debitLedgerId = String(debitLedger.ledgerId);
      }

      let coinsWon = 0;
      let extraSpinsWon = 0;
      let rewardLedgerId: string | null = null;

      if (winningSlot.rewardType === 'COIN') {
        coinsWon = Math.max(1, winningSlot.coinAmount);
        const rewardLedger = await this.coinLedger.applyCoinChange(manager, {
          userId: dto.userId,
          amount: coinsWon,
          reasonCode: REASON_LUCKY_SPIN_REWARD,
          refType: 'LUCKY_SPIN',
          refId: String(winningSlot.slotId),
          idempotencyKey: `${spinOperationKey}:reward`,
          description: `Thưởng Vòng quay may mắn: ${winningSlot.name}`,
        });
        rewardLedgerId = String(rewardLedger.ledgerId);
      } else if (winningSlot.rewardType === 'EXTRA_SPIN') {
        extraSpinsWon = Math.max(1, winningSlot.extraSpins || 1);
      }

      const insertedLog = await this.walletRepository.insertLuckySpinLog(
        manager,
        {
          userId: dto.userId,
          spinDate: today,
          spinMode: mode,
          configVersion: resolved.configVersion,
          rewardId: winningSlot.slotId,
          rewardType: winningSlot.rewardType,
          paidCostCoin,
          coinsWon,
          extraSpinsWon,
          idempotencyKey: normalizedIdempotencyKey,
          requestFingerprint,
          debitLedgerId,
          rewardLedgerId,
          rewardSnapshot: {
            slotId: winningSlot.slotId,
            name: winningSlot.name,
            rewardType: winningSlot.rewardType,
            coinAmount: winningSlot.coinAmount,
            extraSpins: extraSpinsWon,
            voucherCampaignCode: winningSlot.voucherCampaignCode,
          },
        },
      );

      const wallet = (await this.walletRepository.findWallet(
        manager,
        dto.userId,
      )) ?? {
        userId: dto.userId,
        coinBalance: 0,
        availableCoin: 0,
        lockedCoin: 0,
        totalCoin: 0,
        currentStreak: 0,
        lastCheckinDate: null,
      };

      const updatedTotalFreeSpins = totalFreeSpinsToday + extraSpinsWon;
      const updatedUsedFreeSpins =
        mode === 'FREE'
          ? quota.usedFreeSpinsToday + 1
          : quota.usedFreeSpinsToday;
      const updatedRemainingFreeSpins = Math.max(
        0,
        updatedTotalFreeSpins - updatedUsedFreeSpins,
      );

      return {
        spinLogId: insertedLog.id,
        userId: dto.userId,
        mode,
        configVersion: resolved.configVersion,
        spinDate: today,
        rewardId: winningSlot.slotId,
        rewardName: winningSlot.name,
        rewardType: winningSlot.rewardType,
        paidCostCoin,
        coinsWon,
        netCoinDelta: coinsWon - paidCostCoin,
        extraSpinsWon,
        coinBalance: wallet.coinBalance,
        lockedCoin: wallet.lockedCoin,
        availableCoin: wallet.availableCoin,
        dailyFreeSpinsTotal: updatedTotalFreeSpins,
        usedFreeSpinsToday: updatedUsedFreeSpins,
        remainingFreeSpinsToday: updatedRemainingFreeSpins,
        debitLedgerId,
        rewardLedgerId,
        idempotentReplay: false,
      };
    });
  }

  /**
   * M10 — Lấy lịch sử quay Vòng quay may mắn có phân trang của chính chủ (`userId`).
   */
  async getLuckySpinHistory(
    query: GetLuckySpinHistoryQueryDto,
  ): Promise<LuckySpinHistoryResponseDto> {
    if (query.fromDate && query.toDate && query.fromDate > query.toDate) {
      throw new BadRequestException({
        errorCode: 'INVALID_SPIN_HISTORY_DATE_RANGE',
        message: 'fromDate không được lớn hơn toDate.',
      });
    }

    const manager = this.dataSource.manager;
    const today = toCalendarDate(new Date(), BILLING_CALENDAR_TIME_ZONE);
    const [quota, pageData] = await Promise.all([
      this.walletRepository.getLuckySpinDailyQuotaStats(
        manager,
        query.userId,
        today,
      ),
      this.walletRepository.findOwnerSpinHistoryPage(
        manager,
        query.userId,
        query,
      ),
    ]);

    const totalDailyFreeSpins =
      quota.baseDailyFreeSpins + quota.extraFreeSpinsWonToday;
    const remainingFreeSpinsToday = Math.max(
      0,
      totalDailyFreeSpins - quota.usedFreeSpinsToday,
    );

    return {
      userId: query.userId,
      todayQuota: {
        todayDate: today,
        baseDailyFreeSpins: quota.baseDailyFreeSpins,
        extraFreeSpinsWonToday: quota.extraFreeSpinsWonToday,
        totalDailyFreeSpins,
        usedFreeSpinsToday: quota.usedFreeSpinsToday,
        remainingFreeSpinsToday,
        usedPaidSpinsToday: quota.usedPaidSpinsToday,
      },
      items: pageData.items,
      page: pageData.page,
      limit: pageData.limit,
      total: pageData.total,
      totalPages:
        pageData.total === 0 ? 0 : Math.ceil(pageData.total / pageData.limit),
    };
  }

  private assertNoClientOutcomeOverride(
    dto: ExecuteLuckySpinDto,
    rawBody?: Record<string, unknown>,
  ): void {
    const dtoRecord = dto as unknown as Record<string, unknown>;
    for (const key of FORBIDDEN_CLIENT_OUTCOME_FIELDS) {
      if (
        (dtoRecord && dtoRecord[key] !== undefined) ||
        (rawBody && rawBody[key] !== undefined)
      ) {
        throw new BadRequestException({
          errorCode: 'CLIENT_OUTCOME_OVERRIDE_FORBIDDEN',
          message:
            'Kết quả Vòng quay may mắn do server tự quyết định; nghiêm cấm client gửi trước ô thưởng hoặc số Coin trúng.',
          forbiddenField: key,
        });
      }
    }
  }

  private async resolvePublishedLuckySpinConfig(
    manager: EntityManager,
  ): Promise<ResolvedLuckySpinConfig> {
    const configRow =
      await this.walletRepository.findPublishedLuckySpinConfig(manager);
    const configVersion = Number(configRow?.version ?? 1);
    const rewardRows = await this.walletRepository.findActiveLuckySpinRewards(
      manager,
      configVersion,
    );
    const sourceRows =
      rewardRows.length > 0 ? rewardRows : DEFAULT_FALLBACK_REWARD_ROWS;

    const slots: ResolvedLuckySpinSlot[] = [];
    for (const row of sourceRows) {
      const weight = Number(row.probability_weight);
      const scaledBasisPoints = Math.round(weight * 10000);
      const rawRewardType = String(row.reward_type ?? 'COIN')
        .trim()
        .toUpperCase() as LuckySpinRewardType;
      const coinAmount = Number(row.coin_amount ?? 0);
      const extraSpins = Number(row.extra_spins ?? 0);

      if (
        !Number.isFinite(weight) ||
        weight <= 0 ||
        scaledBasisPoints <= 0 ||
        !(LUCKY_SPIN_REWARD_TYPES as readonly string[]).includes(rawRewardType)
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'LUCKY_SPIN_CONFIG_INVALID_WEIGHTS',
          message:
            'Cấu hình trọng số hoặc loại phần thưởng của Vòng quay may mắn không hợp lệ.',
        });
      }
      if (rawRewardType === 'COIN' && coinAmount <= 0) {
        throw new UnprocessableEntityException({
          errorCode: 'LUCKY_SPIN_CONFIG_INVALID_WEIGHTS',
          message: 'Ô thưởng loại COIN bắt buộc có coin_amount > 0.',
        });
      }

      slots.push({
        slotId: Number(row.id),
        name: String(row.name),
        rewardType: rawRewardType,
        coinAmount: Math.max(0, coinAmount),
        extraSpins: Math.max(0, extraSpins),
        voucherCampaignCode: row.voucher_campaign_code ?? null,
        probabilityWeight: weight,
        scaledBasisPoints,
      });
    }

    if (slots.length === 0) {
      throw new UnprocessableEntityException({
        errorCode: 'LUCKY_SPIN_CONFIG_INVALID_WEIGHTS',
        message:
          'Không có ô phần thưởng nào đang kích hoạt trên Vòng quay may mắn.',
      });
    }

    const freeSpinEnabled = configRow?.free_spin_enabled ?? true;
    const paidSpinEnabled =
      Boolean(configRow?.paid_spin_enabled ?? false) ||
      process.env.BILLING_PAID_LUCKY_SPIN_ENABLED === 'true';
    const paidSpinCostCoin = Math.max(
      1,
      Number(
        configRow?.paid_spin_cost_coin ??
          process.env.BILLING_PAID_LUCKY_SPIN_COST_COIN ??
          20,
      ),
    );
    const dailyPaidSpinLimit = Math.max(
      0,
      Number(
        configRow?.daily_paid_spin_limit ??
          process.env.BILLING_DAILY_PAID_SPIN_LIMIT ??
          10,
      ),
    );
    const weightsExposed =
      Boolean(configRow?.expose_weights_publicly ?? false) ||
      process.env.BILLING_LUCKY_SPIN_EXPOSE_WEIGHTS === 'true';

    return {
      configVersion,
      name: configRow?.name ?? 'Vòng quay may mắn GiftMatch v1',
      status: configRow?.status ?? 'PUBLISHED',
      freeSpinEnabled,
      paidSpinEnabled,
      paidSpinCostCoin,
      dailyPaidSpinLimit,
      weightsExposed,
      slots,
    };
  }

  private toPublicSlotDto(
    slot: ResolvedLuckySpinSlot,
    weightsExposed: boolean,
  ): LuckySpinPublicSlotDto {
    const dto: LuckySpinPublicSlotDto = {
      slotId: slot.slotId,
      name: slot.name,
      rewardType: slot.rewardType,
      coinAmount: slot.coinAmount,
      extraSpins: slot.extraSpins,
      voucherCampaignCode: slot.voucherCampaignCode,
    };
    if (weightsExposed) {
      dto.probabilityWeight = slot.probabilityWeight;
    }
    return dto;
  }

  private pickWeightedSlot(
    slots: ResolvedLuckySpinSlot[],
  ): ResolvedLuckySpinSlot {
    const totalBasisPoints = slots.reduce(
      (sum, slot) => sum + slot.scaledBasisPoints,
      0,
    );
    if (totalBasisPoints <= 0) {
      throw new UnprocessableEntityException({
        errorCode: 'LUCKY_SPIN_CONFIG_INVALID_WEIGHTS',
        message: 'Tổng trọng số xác suất của Vòng quay may mắn phải > 0.',
      });
    }
    const roll = randomInt(0, totalBasisPoints);
    let cursor = 0;
    for (const slot of slots) {
      cursor += slot.scaledBasisPoints;
      if (roll < cursor) {
        return slot;
      }
    }
    return slots[slots.length - 1];
  }

  private async buildReplaySpinResponse(
    manager: EntityManager,
    userId: number,
    today: string,
    log: LuckySpinLogRow,
  ): Promise<ExecuteLuckySpinResponseDto> {
    const [wallet, quota] = await Promise.all([
      this.walletRepository.findWallet(manager, userId),
      this.walletRepository.getLuckySpinDailyQuotaStats(manager, userId, today),
    ]);
    const totalFreeSpinsToday =
      quota.baseDailyFreeSpins + quota.extraFreeSpinsWonToday;
    const remainingFreeSpinsToday = Math.max(
      0,
      totalFreeSpinsToday - quota.usedFreeSpinsToday,
    );
    const snapshotName =
      log.reward_snapshot && typeof log.reward_snapshot.name === 'string'
        ? log.reward_snapshot.name
        : null;
    const paidCostCoin = Number(log.paid_cost_coin ?? 0);
    const coinsWon = Number(log.coins_won ?? 0);

    return {
      spinLogId: Number(log.id),
      userId,
      mode: (log.spin_mode ?? 'FREE') as LuckySpinMode,
      configVersion: Number(log.config_version ?? 1),
      spinDate: log.spin_date,
      rewardId: Number(log.reward_id ?? 0),
      rewardName:
        snapshotName ??
        log.reward_name ??
        (coinsWon > 0 ? `+${coinsWon} Gift Coin` : 'Chúc bạn may mắn lần sau'),
      rewardType: (log.reward_type ??
        (coinsWon > 0 ? 'COIN' : 'EMPTY')) as LuckySpinRewardType,
      paidCostCoin,
      coinsWon,
      netCoinDelta: coinsWon - paidCostCoin,
      extraSpinsWon: Number(log.extra_spins_won ?? 0),
      coinBalance: wallet?.coinBalance ?? 0,
      lockedCoin: wallet?.lockedCoin ?? 0,
      availableCoin: wallet?.availableCoin ?? 0,
      dailyFreeSpinsTotal: totalFreeSpinsToday,
      usedFreeSpinsToday: quota.usedFreeSpinsToday,
      remainingFreeSpinsToday,
      debitLedgerId:
        log.debit_ledger_id !== null && log.debit_ledger_id !== undefined
          ? String(log.debit_ledger_id)
          : null,
      rewardLedgerId:
        log.reward_ledger_id !== null && log.reward_ledger_id !== undefined
          ? String(log.reward_ledger_id)
          : null,
      idempotentReplay: true,
    };
  }

  /**
   * M10 — Khởi tạo phiên xem sản phẩm nhận thưởng (`POST /api/v1/wallet/product-views/start`).
   * - Tạo session UUID, lưu `started_at` theo thời gian server và `view_date` theo `Asia/Ho_Chi_Minh`.
   * - Nếu bật chính sách kiểm tra Catalog (`BILLING_PRODUCT_VIEW_VERIFY_CATALOG=true`), gọi
   *   `GET /api/v1/products/:id` qua `ResilientHttpService` và `CATALOG_SERVICE_URL` (không đọc trực tiếp `catalog_db`).
   * - Không cho phép client gửi trước `rewardCoin` hoặc `elapsedSeconds` (`400 CLIENT_PRODUCT_VIEW_OVERRIDE_FORBIDDEN`).
   */
  async startProductViewSession(
    userId: number,
    dto: StartProductViewSessionDto,
    rawBody?: Record<string, unknown>,
  ): Promise<StartProductViewSessionResponseDto> {
    this.assertNoClientProductViewOverride(dto, rawBody);

    const cfg = this.resolveProductViewConfig();
    await this.verifyCatalogProductIfRequired(dto.productId, cfg);

    const now = new Date();
    const viewDate = toCalendarDate(now, BILLING_CALENDAR_TIME_ZONE);
    const sessionId = randomUUID();

    return this.inTransaction(async (manager) => {
      await this.coinLedger.lockWallet(manager, userId);

      const quota = await this.walletRepository.getProductViewDailyQuotaStats(
        manager,
        userId,
        dto.productId,
        viewDate,
      );

      await this.walletRepository.insertProductViewSession(manager, {
        id: sessionId,
        userId,
        productId: dto.productId,
        viewDate,
        startedAt: now,
      });

      const expiresAt = new Date(
        now.getTime() + cfg.sessionTtlSeconds * 1000,
      ).toISOString();

      return {
        sessionId,
        userId,
        productId: dto.productId,
        viewDate,
        startedAt: now.toISOString(),
        expiresAt,
        minDurationSeconds: cfg.minDurationSeconds,
        rewardCoin: cfg.rewardCoin,
        dailyRewardCap: cfg.dailyRewardCap,
        rewardedTodayCount: quota.rewardedTodayCount,
        remainingDailyRewards: Math.max(
          0,
          cfg.dailyRewardCap - quota.rewardedTodayCount,
        ),
        alreadyRewardedForProductToday: quota.alreadyRewardedForProductToday,
        isProvisionalPolicy: cfg.isProvisionalPolicy,
      };
    });
  }

  /**
   * M10 — Hoàn thành phiên xem sản phẩm nhận thưởng (`POST /api/v1/wallet/product-views/:sessionId/complete`).
   * - Khóa dòng ví (`user_wallet FOR UPDATE`) + khóa dòng phiên xem (`product_view_session FOR UPDATE`).
   * - Kiểm tra chính chủ (`403 FORBIDDEN_PRODUCT_VIEW_SESSION_OWNER`).
   * - Tính `elapsedSeconds` hoàn toàn bằng đồng hồ server (`now - started_at`); từ chối nếu client gửi
   *   `elapsedSeconds`/`rewardCoin` (`400 CLIENT_PRODUCT_VIEW_OVERRIDE_FORBIDDEN`).
   * - Nếu phiên đã nhận thưởng (`is_rewarded = true`) cho đúng `sessionId` này -> trả kết quả Replay
   *   (`idempotentReplay: true`) từ bút toán `product-view-session:${sessionId}`, tuyệt đối không thưởng 2 lần.
   * - Nếu chưa đủ thời gian xem tối thiểu -> `422 VIEW_DURATION_TOO_SHORT`.
   * - Nếu phiên đã quá hạn TTL -> `409 VIEW_SESSION_EXPIRED`.
   * - Nếu sản phẩm đã được nhận thưởng trong cùng `view_date` qua phiên khác -> `409 VIEW_ALREADY_REWARDED`.
   * - Nếu đã đạt trần nhận thưởng trong ngày (`dailyRewardCap`) -> `403 DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED`.
   */
  async completeProductViewSession(
    userId: number,
    sessionId: string,
    dto: CompleteProductViewSessionDto,
    idempotencyKeyHeader?: string,
    rawBody?: Record<string, unknown>,
  ): Promise<CompleteProductViewSessionResponseDto> {
    const trimmedSessionId = sessionId?.trim() ?? '';
    if (!UUID_V4_OR_GENERIC_PATTERN.test(trimmedSessionId)) {
      throw new BadRequestException({
        errorCode: 'INVALID_PRODUCT_VIEW_SESSION_ID',
        message: 'sessionId phải đúng định dạng UUID.',
      });
    }

    this.assertNoClientProductViewOverride(dto, rawBody);

    const cfg = this.resolveProductViewConfig();
    const customIdempotencyKey =
      idempotencyKeyHeader?.trim() || dto.idempotencyKey?.trim() || '' || null;
    const canonicalLedgerKey = `product-view-session:${trimmedSessionId}`;

    if (
      customIdempotencyKey &&
      customIdempotencyKey !== canonicalLedgerKey &&
      customIdempotencyKey.includes('product-view-session:') &&
      !customIdempotencyKey.endsWith(trimmedSessionId)
    ) {
      throw new ConflictException({
        errorCode: 'IDEMPOTENCY_KEY_REUSED',
        message:
          'Idempotency-Key không khớp với sessionId của phiên xem sản phẩm.',
      });
    }

    return this.inTransaction(async (manager) => {
      await this.coinLedger.lockWallet(manager, userId);

      const session =
        await this.walletRepository.findProductViewSessionByIdForUpdate(
          manager,
          trimmedSessionId,
        );
      if (!session) {
        throw new NotFoundException({
          errorCode: 'PRODUCT_VIEW_SESSION_NOT_FOUND',
          message: `Không tìm thấy phiên xem sản phẩm #${trimmedSessionId}.`,
        });
      }

      if (Number(session.user_id) !== userId) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_PRODUCT_VIEW_SESSION_OWNER',
          message:
            'Bạn không có quyền hoàn thành phiên xem sản phẩm của người dùng khác.',
        });
      }

      const startedAt =
        session.started_at instanceof Date
          ? session.started_at
          : new Date(session.started_at);
      const productId = Number(session.product_id);
      const viewDate = session.view_date;

      const ledgerCommand = {
        userId,
        amount: cfg.rewardCoin,
        reasonCode: REASON_PRODUCT_VIEW_REWARD,
        refType: 'PRODUCT_VIEW_SESSION',
        refId: session.id,
        idempotencyKey: canonicalLedgerKey,
        description: `Thưởng xem sản phẩm #${productId}`,
      };

      if (session.is_rewarded) {
        const replayLedger = await this.coinLedger.findReplay(
          manager,
          ledgerCommand,
        );
        const quota = await this.walletRepository.getProductViewDailyQuotaStats(
          manager,
          userId,
          productId,
          viewDate,
        );
        const wallet = await this.walletRepository.findWallet(manager, userId);
        const completedAt = session.completed_at
          ? session.completed_at instanceof Date
            ? session.completed_at
            : new Date(session.completed_at)
          : new Date();
        const elapsedSeconds = Math.max(
          0,
          Math.floor((completedAt.getTime() - startedAt.getTime()) / 1000),
        );

        return {
          sessionId: session.id,
          userId,
          productId,
          viewDate,
          startedAt: startedAt.toISOString(),
          completedAt: completedAt.toISOString(),
          elapsedSeconds,
          rewardCoin: replayLedger?.amount ?? cfg.rewardCoin,
          ledgerId: replayLedger
            ? toLedgerIdContract(replayLedger.ledgerId)
            : 0,
          balanceAfter: replayLedger?.balanceAfter ?? wallet?.coinBalance ?? 0,
          rewardedTodayCount: quota.rewardedTodayCount,
          remainingDailyRewards: Math.max(
            0,
            cfg.dailyRewardCap - quota.rewardedTodayCount,
          ),
          idempotentReplay: true,
        };
      }

      const now = new Date();
      const elapsedSeconds = Math.floor(
        (now.getTime() - startedAt.getTime()) / 1000,
      );

      if (elapsedSeconds < cfg.minDurationSeconds) {
        throw new UnprocessableEntityException({
          errorCode: 'VIEW_DURATION_TOO_SHORT',
          message: `Thời gian xem sản phẩm (${Math.max(0, elapsedSeconds)}s) chưa đạt tối thiểu ${cfg.minDurationSeconds}s.`,
          elapsedSeconds: Math.max(0, elapsedSeconds),
          minDurationSeconds: cfg.minDurationSeconds,
        });
      }

      if (elapsedSeconds > cfg.sessionTtlSeconds) {
        throw new ConflictException({
          errorCode: 'VIEW_SESSION_EXPIRED',
          message: 'Phiên xem sản phẩm đã hết hạn.',
          elapsedSeconds,
          maxSessionTtlSeconds: cfg.sessionTtlSeconds,
        });
      }

      const quota = await this.walletRepository.getProductViewDailyQuotaStats(
        manager,
        userId,
        productId,
        viewDate,
      );

      if (quota.alreadyRewardedForProductToday) {
        throw new ConflictException({
          errorCode: 'VIEW_ALREADY_REWARDED',
          message:
            'Sản phẩm này đã được nhận thưởng xem trong ngày hôm nay (tối đa 1 lần/sản phẩm/ngày).',
          productId,
          viewDate,
        });
      }

      if (quota.rewardedTodayCount >= cfg.dailyRewardCap) {
        throw new ForbiddenException({
          errorCode: 'DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED',
          message: `Bạn đã đạt giới hạn nhận thưởng xem sản phẩm tối đa trong ngày (${cfg.dailyRewardCap} lần/ngày).`,
          dailyRewardCap: cfg.dailyRewardCap,
          rewardedTodayCount: quota.rewardedTodayCount,
          remainingDailyRewards: 0,
        });
      }

      await this.verifyCatalogProductIfRequired(productId, cfg);

      try {
        const marked =
          await this.walletRepository.markProductViewSessionRewarded(
            manager,
            session.id,
            now,
          );
        if (!marked) {
          throw new ConflictException({
            errorCode: 'VIEW_ALREADY_REWARDED',
            message: 'Phiên xem sản phẩm này đã được nhận thưởng.',
          });
        }
      } catch (error: unknown) {
        if (pgErrorCode(error) === '23505') {
          throw new ConflictException({
            errorCode: 'VIEW_ALREADY_REWARDED',
            message:
              'Sản phẩm này đã được nhận thưởng xem trong ngày hôm nay (tối đa 1 lần/sản phẩm/ngày).',
            productId,
            viewDate,
          });
        }
        throw error;
      }

      const ledgerResult = await this.coinLedger.applyCoinChange(
        manager,
        ledgerCommand,
      );
      const updatedRewardedCount =
        quota.rewardedTodayCount + (ledgerResult.replayed ? 0 : 1);

      return {
        sessionId: session.id,
        userId,
        productId,
        viewDate,
        startedAt: startedAt.toISOString(),
        completedAt: now.toISOString(),
        elapsedSeconds,
        rewardCoin: cfg.rewardCoin,
        ledgerId: toLedgerIdContract(ledgerResult.ledgerId),
        balanceAfter: ledgerResult.balanceAfter,
        rewardedTodayCount: updatedRewardedCount,
        remainingDailyRewards: Math.max(
          0,
          cfg.dailyRewardCap - updatedRewardedCount,
        ),
        idempotentReplay: ledgerResult.replayed,
      };
    });
  }

  private assertNoClientProductViewOverride(
    dto: StartProductViewSessionDto | CompleteProductViewSessionDto,
    rawBody?: Record<string, unknown>,
  ): void {
    const dtoRecord = dto as unknown as Record<string, unknown>;
    for (const key of FORBIDDEN_PRODUCT_VIEW_CLIENT_FIELDS) {
      if (
        (dtoRecord && dtoRecord[key] !== undefined) ||
        (rawBody && rawBody[key] !== undefined)
      ) {
        throw new BadRequestException({
          errorCode: 'CLIENT_PRODUCT_VIEW_OVERRIDE_FORBIDDEN',
          message:
            'Thời gian xem và số Gift Coin thưởng do server tự tính toán; nghiêm cấm client gửi trước thời lượng hoặc số Coin.',
          forbiddenField: key,
        });
      }
    }
  }

  private resolveProductViewConfig(): ResolvedProductViewConfig {
    const isProduction =
      this.configService?.get('app', { infer: true })?.isProduction ??
      process.env.NODE_ENV === 'production';

    if (
      isProduction &&
      process.env.BILLING_PRODUCT_VIEW_REWARD_ENABLED !== 'true'
    ) {
      throw new ForbiddenException({
        errorCode: 'PRODUCT_VIEW_REWARD_POLICY_NOT_ENABLED',
        message:
          'Chính sách nhận thưởng xem sản phẩm trên Production chưa được kích hoạt.',
      });
    }

    const minDurationSeconds = Math.max(
      1,
      Number(process.env.BILLING_PRODUCT_VIEW_MIN_SECONDS ?? 30),
    );
    const rewardCoin = Math.max(
      1,
      Number(process.env.BILLING_PRODUCT_VIEW_REWARD_COIN ?? 5),
    );
    const dailyRewardCap = Math.max(
      1,
      Number(process.env.BILLING_PRODUCT_VIEW_DAILY_CAP ?? 3),
    );
    const sessionTtlSeconds = Math.max(
      minDurationSeconds + 10,
      Number(process.env.BILLING_PRODUCT_VIEW_SESSION_TTL_SECONDS ?? 1800),
    );
    const verifyCatalogProduct =
      process.env.BILLING_PRODUCT_VIEW_VERIFY_CATALOG === 'true';
    const isProvisionalPolicy =
      process.env.BILLING_PRODUCT_VIEW_POLICY_LOCKED !== 'true';

    return {
      minDurationSeconds,
      rewardCoin,
      dailyRewardCap,
      sessionTtlSeconds,
      verifyCatalogProduct,
      isProvisionalPolicy,
    };
  }

  private async verifyCatalogProductIfRequired(
    productId: number,
    cfg: ResolvedProductViewConfig,
  ): Promise<void> {
    if (!cfg.verifyCatalogProduct) {
      return;
    }
    if (!this.http) {
      throw new ServiceUnavailableException({
        errorCode: 'CATALOG_VERIFICATION_UNAVAILABLE',
        message:
          'ResilientHttpService chưa sẵn sàng để xác minh sản phẩm với Catalog Service.',
      });
    }

    const isProduction =
      this.configService?.get('app', { infer: true })?.isProduction ??
      process.env.NODE_ENV === 'production';
    if (isProduction && !process.env.CATALOG_SERVICE_URL?.trim()) {
      throw new ServiceUnavailableException({
        errorCode: 'CATALOG_SERVICE_URL_NOT_CONFIGURED',
        message:
          'CATALOG_SERVICE_URL bắt buộc được khai báo trên môi trường Production.',
      });
    }

    const baseUrl = getServiceUrl('catalog-service').replace(/\/+$/, '');
    try {
      const response = await this.http.request<{
        id?: number;
        status?: string;
      }>({
        serviceName: 'catalog-service',
        url: `${baseUrl}/api/v1/products/${productId}`,
        method: 'GET',
        timeoutMs: 2000,
        maxRetries: 1,
      });
      const productStatus = response.data?.status;
      if (
        typeof productStatus === 'string' &&
        productStatus.trim().toUpperCase() !== 'ACTIVE'
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'PRODUCT_NOT_ACTIVE',
          message: `Sản phẩm #${productId} hiện không ở trạng thái ACTIVE để nhận thưởng xem.`,
        });
      }
    } catch (error: unknown) {
      if (error instanceof UnprocessableEntityException) {
        throw error;
      }
      if (error instanceof HttpException) {
        const status = error.getStatus();
        if (status === 404) {
          throw new NotFoundException({
            errorCode: 'PRODUCT_NOT_FOUND',
            message: `Không tìm thấy sản phẩm #${productId} trên Catalog Service.`,
          });
        }
        if (status >= 400 && status < 500) {
          throw new UnprocessableEntityException({
            errorCode: 'CATALOG_PRODUCT_INVALID',
            message: `Sản phẩm #${productId} không hợp lệ để nhận thưởng xem.`,
          });
        }
      }
      throw new ServiceUnavailableException({
        errorCode: 'CATALOG_VERIFICATION_UNAVAILABLE',
        message:
          'Không thể xác minh trạng thái sản phẩm với Catalog Service; tạm dừng cấp thưởng để bảo toàn số dư.',
      });
    }
  }
}
