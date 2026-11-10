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
  ApplyReferralCodeDto,
  ApplyReferralCodeResponseDto,
  GetReferralHistoryQueryDto,
  ReferralEligibleEventDto,
  ReferralEligibleEventResponseDto,
  ReferralEligibleStage,
  ReferralHistoryItemDto,
  ReferralHistoryResponseDto,
  ReferralMeResponseDto,
  ReferralPolicySnapshotDto,
} from './dto/referral.dto';
import {
  AdminListRewardVideosQueryDto,
  AdminRewardVideoListResponseDto,
  ClaimVideoViewSessionDto,
  ClaimVideoViewSessionResponseDto,
  CreateRewardVideoDto,
  GetVideoFeedQueryDto,
  PutVideoRewardSettingsDto,
  REWARD_VIDEO_STATUSES,
  RewardVideoItemDto,
  RewardVideoStatus,
  StartVideoViewSessionDto,
  StartVideoViewSessionResponseDto,
  UpdateRewardVideoDto,
  validateSafeMediaUrl,
  VideoFeedItemDto,
  VideoFeedResponseDto,
  VideoRewardSettingsResponseDto,
  VideoRewardSettingsVersionDto,
  VideoRewardStatusResponseDto,
  VideoSessionRewardSnapshotDto,
  VideoViewHeartbeatDto,
  VideoViewHeartbeatResponseDto,
} from './dto/reward-video.dto';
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
  ReferralCodeMappingRow,
  ReferralRewardRecordRow,
  RewardVideoRow,
  RewardVideoSessionRow,
  VideoRewardSettingsRow,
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
export const REASON_VIDEO_REWARD = 'VIDEO_REWARD';
export const REASON_REFERRAL_REWARD_REFERRER = 'REFERRAL_REWARD_REFERRER';
export const REASON_REFERRAL_REWARD_REFEREE = 'REFERRAL_REWARD_REFEREE';
export const RECIPIENT_COMPLETE_REWARD = 50;

const REFERRAL_CODE_FORMAT_PATTERN = /^[A-Z0-9_-]{6,32}$/;

const FORBIDDEN_REFERRAL_CLIENT_FIELDS = [
  'eligible',
  'isEligible',
  'eventId',
  'rewardStage',
  'stage',
  'coinsEarned',
  'referrerRewardCoin',
  'refereeRewardCoin',
  'grantNow',
  'forceGrant',
  'forceReward',
  'verifiedByUserService',
  'registeredAt',
  'is_eligible',
  'event_id',
  'reward_stage',
  'coins_earned',
  'referrer_reward_coin',
  'referee_reward_coin',
  'grant_now',
  'force_grant',
  'force_reward',
] as const;

const UUID_V4_OR_GENERIC_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FORBIDDEN_VIDEO_REWARD_CLIENT_FIELDS = [
  'rewardCoin',
  'coinReward',
  'coinsRewarded',
  'coinsEarned',
  'coinPerView',
  'minWatchSeconds',
  'maxCoinPerDay',
  'repeatRewardAllowed',
  'watchedSeconds',
  'startedAt',
  'completedAt',
  'rewardedAt',
  'viewDate',
  'watchDate',
  'isRewarded',
  'rewardSnapshot',
  'forceReward',
  'forceComplete',
  'serverTimestamp',
  'lastHeartbeatAt',
  'balanceAfter',
  'settingsVersion',
  'videoVersion',
  'reward_coin',
  'coin_reward',
  'coins_rewarded',
  'coins_earned',
  'coin_per_view',
  'min_watch_seconds',
  'max_coin_per_day',
  'repeat_reward_allowed',
  'watched_seconds',
  'started_at',
  'completed_at',
  'rewarded_at',
  'view_date',
  'watch_date',
  'is_rewarded',
  'reward_snapshot',
  'settings_version',
  'video_version',
] as const;

interface EffectiveVideoRewardPolicy {
  version: number;
  enabled: boolean;
  coinPerView: number;
  minWatchSeconds: number;
  maxCoinPerDay: number;
  repeatRewardAllowed: boolean;
}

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
  private readonly videoSessionStartTimestamps = new Map<number, number[]>();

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

  /**
   * M10 (Admin): Danh sách video thưởng có lọc trạng thái, tìm kiếm tiêu đề và phân trang.
   */
  async listAdminRewardVideos(
    query: AdminListRewardVideosQueryDto,
  ): Promise<AdminRewardVideoListResponseDto> {
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(50, Math.max(1, Number(query.limit ?? 20)));
    const { rows, total } =
      await this.walletRepository.findAdminRewardVideosPage(
        this.dataSource.manager,
        {
          page,
          limit,
          status: query.status,
          search: query.search,
        },
      );
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      items: rows.map((row) => this.mapRewardVideoRow(row)),
      meta: {
        page,
        limit,
        total,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1 && totalPages > 0,
      },
    };
  }

  /**
   * M10 (Admin): Tạo mới metadata video thưởng (`9:16`, `durationSeconds > 0`, URL HTTPS trong allowlist).
   */
  async createAdminRewardVideo(
    adminUserId: number,
    dto: CreateRewardVideoDto,
  ): Promise<RewardVideoItemDto> {
    const aspectRatio = (dto.aspectRatio ?? '9:16').trim();
    if (aspectRatio !== '9:16') {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_VIDEO_ASPECT_RATIO',
        message: 'Video thưởng bắt buộc có tỷ lệ khung hình dọc 9:16.',
      });
    }

    const durationSeconds = Number(dto.durationSeconds);
    if (!Number.isInteger(durationSeconds) || durationSeconds <= 0) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_VIDEO_DURATION',
        message: 'Thời lượng video thưởng phải là số nguyên lớn hơn 0 giây.',
      });
    }

    const allowedHostsCsv = process.env.BILLING_REWARD_VIDEO_ALLOWED_HOSTS;
    const safeVideoUrl = validateSafeMediaUrl(
      dto.videoUrl,
      'videoUrl',
      allowedHostsCsv,
    );
    const safeThumbnailUrl = validateSafeMediaUrl(
      dto.thumbnailUrl,
      'thumbnailUrl',
      allowedHostsCsv,
    );

    const title = dto.title.trim();
    if (!title) {
      throw new BadRequestException({
        errorCode: 'INVALID_VIDEO_TITLE',
        message: 'Tiêu đề video không được để trống.',
      });
    }

    const status: RewardVideoStatus = dto.status ?? 'DRAFT';
    const displayOrder = Math.max(0, Number(dto.displayOrder ?? 0));
    const now = new Date();
    const publishedAt = status === 'PUBLISHED' ? now : null;
    const pausedAt = status === 'PAUSED' ? now : null;
    const unpublishedAt = status === 'UNPUBLISHED' ? now : null;
    const id = randomUUID();

    const row = await this.dataSource.transaction((manager) => {
      return this.walletRepository.insertRewardVideo(manager, {
        id,
        title,
        description:
          typeof dto.description === 'string' &&
          dto.description.trim().length > 0
            ? dto.description.trim()
            : null,
        videoUrl: safeVideoUrl,
        thumbnailUrl: safeThumbnailUrl,
        durationSeconds,
        aspectRatio: '9:16',
        displayOrder,
        status,
        adminUserId,
        publishedAt,
        pausedAt,
        unpublishedAt,
        auditMetadata: {
          createdByAdminId: adminUserId,
          createdAt: now.toISOString(),
          history: [
            {
              action: 'CREATED',
              version: 1,
              status,
              byAdminId: adminUserId,
              at: now.toISOString(),
            },
          ],
        },
        now,
      });
    });

    return this.mapRewardVideoRow(row);
  }

  /**
   * M10 (Admin): Cập nhật metadata/trạng thái video thưởng (`PUBLISHED` / `PAUSED` / `UNPUBLISHED` / `ARCHIVED`),
   * kiểm tra optimistic locking (`expectedVersion`) và bảo toàn `reward_snapshot` của các phiên xem đã khởi tạo.
   */
  async updateAdminRewardVideo(
    adminUserId: number,
    videoId: string,
    dto: UpdateRewardVideoDto,
  ): Promise<RewardVideoItemDto> {
    const normalizedId = typeof videoId === 'string' ? videoId.trim() : '';
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        normalizedId,
      )
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_REWARD_VIDEO_ID',
        message: 'videoId phải là UUID hợp lệ.',
      });
    }

    if (dto.aspectRatio !== undefined && dto.aspectRatio.trim() !== '9:16') {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_VIDEO_ASPECT_RATIO',
        message: 'Video thưởng bắt buộc có tỷ lệ khung hình dọc 9:16.',
      });
    }

    if (
      dto.durationSeconds !== undefined &&
      (!Number.isInteger(Number(dto.durationSeconds)) ||
        Number(dto.durationSeconds) <= 0)
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_VIDEO_DURATION',
        message: 'Thời lượng video thưởng phải là số nguyên lớn hơn 0 giây.',
      });
    }

    const allowedHostsCsv = process.env.BILLING_REWARD_VIDEO_ALLOWED_HOSTS;
    const nextSafeVideoUrl =
      dto.videoUrl !== undefined
        ? validateSafeMediaUrl(dto.videoUrl, 'videoUrl', allowedHostsCsv)
        : undefined;
    const nextSafeThumbnailUrl =
      dto.thumbnailUrl !== undefined
        ? validateSafeMediaUrl(
            dto.thumbnailUrl,
            'thumbnailUrl',
            allowedHostsCsv,
          )
        : undefined;

    return this.dataSource.transaction(async (manager) => {
      const existing = await this.walletRepository.findRewardVideoByIdForUpdate(
        manager,
        normalizedId,
      );
      if (!existing) {
        throw new NotFoundException({
          errorCode: 'REWARD_VIDEO_NOT_FOUND',
          message: `Không tìm thấy video thưởng ${normalizedId}.`,
        });
      }

      const currentVersion = Number(existing.version ?? 1);
      if (
        dto.expectedVersion !== undefined &&
        Number(dto.expectedVersion) !== currentVersion
      ) {
        throw new ConflictException({
          errorCode: 'REWARD_VIDEO_VERSION_CONFLICT',
          message: `Phiên bản video không khớp (hiện tại: v${currentVersion}, yêu cầu: v${dto.expectedVersion}).`,
        });
      }

      const nextTitle =
        dto.title !== undefined ? dto.title.trim() : existing.title;
      if (!nextTitle) {
        throw new BadRequestException({
          errorCode: 'INVALID_VIDEO_TITLE',
          message: 'Tiêu đề video không được để trống.',
        });
      }

      const nextDescription =
        dto.description !== undefined
          ? typeof dto.description === 'string' &&
            dto.description.trim().length > 0
            ? dto.description.trim()
            : null
          : existing.description;

      const nextStatus: RewardVideoStatus =
        dto.status !== undefined && REWARD_VIDEO_STATUSES.includes(dto.status)
          ? dto.status
          : (existing.status as RewardVideoStatus);

      const now = new Date();
      const existingPublishedAt = existing.published_at
        ? new Date(existing.published_at)
        : null;
      const existingPausedAt = existing.paused_at
        ? new Date(existing.paused_at)
        : null;
      const existingUnpublishedAt = existing.unpublished_at
        ? new Date(existing.unpublished_at)
        : null;

      const nextPublishedAt =
        nextStatus === 'PUBLISHED' && existing.status !== 'PUBLISHED'
          ? now
          : existingPublishedAt;
      const nextPausedAt =
        nextStatus === 'PAUSED' && existing.status !== 'PAUSED'
          ? now
          : existingPausedAt;
      const nextUnpublishedAt =
        nextStatus === 'UNPUBLISHED' && existing.status !== 'UNPUBLISHED'
          ? now
          : existingUnpublishedAt;

      const prevAudit =
        existing.audit_metadata && typeof existing.audit_metadata === 'object'
          ? existing.audit_metadata
          : {};
      const prevHistory = Array.isArray(prevAudit.history)
        ? prevAudit.history
        : [];

      const updated = await this.walletRepository.updateRewardVideo(manager, {
        id: normalizedId,
        expectedVersion: currentVersion,
        title: nextTitle,
        description: nextDescription,
        videoUrl: nextSafeVideoUrl ?? existing.video_url,
        thumbnailUrl: nextSafeThumbnailUrl ?? existing.thumbnail_url,
        durationSeconds:
          dto.durationSeconds !== undefined
            ? Number(dto.durationSeconds)
            : Number(existing.duration_seconds),
        aspectRatio: '9:16',
        displayOrder:
          dto.displayOrder !== undefined
            ? Math.max(0, Number(dto.displayOrder))
            : Number(existing.display_order ?? 0),
        status: nextStatus,
        adminUserId,
        publishedAt: nextPublishedAt,
        pausedAt: nextPausedAt,
        unpublishedAt: nextUnpublishedAt,
        auditMetadata: {
          ...prevAudit,
          lastUpdatedByAdminId: adminUserId,
          lastUpdatedAt: now.toISOString(),
          history: [
            ...prevHistory.slice(-19),
            {
              action:
                nextStatus !== existing.status
                  ? `STATUS_${existing.status}_TO_${nextStatus}`
                  : 'UPDATED',
              version: currentVersion + 1,
              previousStatus: existing.status,
              status: nextStatus,
              changeReason: dto.changeReason ?? null,
              byAdminId: adminUserId,
              at: now.toISOString(),
            },
          ],
        },
        now,
      });

      if (!updated) {
        throw new ConflictException({
          errorCode: 'REWARD_VIDEO_VERSION_CONFLICT',
          message: `Bản ghi video thưởng ${normalizedId} đã được cập nhật bởi yêu cầu khác.`,
        });
      }

      const preservedSessionCount =
        await this.walletRepository.countRewardVideoSessionsForVideo(
          manager,
          normalizedId,
        );

      return {
        ...this.mapRewardVideoRow(updated),
        activeSessionsPreserved: true,
        preservedSessionCount,
      };
    });
  }

  /**
   * M10 (Admin): Xem cấu hình thưởng xem video đang ACTIVE và lịch sử các phiên bản (`version`).
   */
  async getAdminVideoRewardSettings(): Promise<VideoRewardSettingsResponseDto> {
    const [activeRow, historyRows] = await Promise.all([
      this.walletRepository.findActiveVideoRewardSettings(
        this.dataSource.manager,
      ),
      this.walletRepository.findVideoRewardSettingsHistory(
        this.dataSource.manager,
        20,
      ),
    ]);

    const fallbackNow = new Date().toISOString();
    const activeSettings: VideoRewardSettingsVersionDto = activeRow
      ? this.mapVideoRewardSettingsRow(activeRow)
      : {
          id: 1,
          version: 1,
          status: 'ACTIVE',
          enabled: false,
          coinPerView: 10,
          minWatchSeconds: 15,
          maxCoinPerDay: 50,
          repeatRewardAllowed: false,
          effectiveAt: fallbackNow,
          updatedByAdminId: null,
          changeReason:
            'Default v1 fail-closed video reward settings (production disabled by default)',
          createdAt: fallbackNow,
          updatedAt: fallbackNow,
        };

    const history =
      historyRows.length > 0
        ? historyRows.map((row) => this.mapVideoRewardSettingsRow(row))
        : [activeSettings];

    return {
      activeSettings,
      history,
    };
  }

  /**
   * M10 (Admin): Tạo phiên bản mới (`version + 1`) cho cấu hình thưởng xem video.
   * Phiên bản cũ được chuyển sang `ARCHIVED` để các `reward_video_session` đã tạo vẫn giữ nguyên `settings_version`.
   */
  async putAdminVideoRewardSettings(
    adminUserId: number,
    dto: PutVideoRewardSettingsDto,
  ): Promise<VideoRewardSettingsResponseDto> {
    const coinPerView = Number(dto.coinPerView);
    const minWatchSeconds = Number(dto.minWatchSeconds);
    const maxCoinPerDay = Number(dto.maxCoinPerDay);

    if (
      !Number.isInteger(coinPerView) ||
      coinPerView <= 0 ||
      !Number.isInteger(minWatchSeconds) ||
      minWatchSeconds <= 0 ||
      !Number.isInteger(maxCoinPerDay) ||
      maxCoinPerDay < coinPerView
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_VIDEO_REWARD_SETTINGS',
        message:
          'coinPerView > 0, minWatchSeconds > 0 và maxCoinPerDay phải lớn hơn hoặc bằng coinPerView.',
      });
    }

    const isProduction =
      this.configService?.get('app', { infer: true })?.isProduction ??
      process.env.NODE_ENV === 'production';
    if (
      isProduction &&
      dto.enabled === true &&
      process.env.BILLING_VIDEO_REWARD_POLICY_APPROVED !== 'true'
    ) {
      throw new ForbiddenException({
        errorCode: 'VIDEO_REWARD_PRODUCTION_POLICY_NOT_APPROVED',
        message:
          'Production mặc định tắt video reward cho tới khi policy được phê duyệt (BILLING_VIDEO_REWARD_POLICY_APPROVED=true).',
      });
    }

    const now = new Date();
    let effectiveAt = now;
    if (dto.effectiveAt !== undefined && dto.effectiveAt.trim().length > 0) {
      const parsed = new Date(dto.effectiveAt);
      if (Number.isNaN(parsed.getTime())) {
        throw new BadRequestException({
          errorCode: 'INVALID_EFFECTIVE_AT',
          message: 'effectiveAt phải là chuỗi thời gian ISO-8601 hợp lệ.',
        });
      }
      effectiveAt = parsed;
    }

    return this.dataSource.transaction(async (manager) => {
      const currentActive =
        await this.walletRepository.findActiveVideoRewardSettings(
          manager,
          true,
        );
      const historyBefore =
        await this.walletRepository.findVideoRewardSettingsHistory(manager, 20);
      const currentVersion = currentActive ? Number(currentActive.version) : 0;

      if (
        dto.expectedVersion !== undefined &&
        currentActive &&
        Number(dto.expectedVersion) !== currentVersion
      ) {
        throw new ConflictException({
          errorCode: 'VIDEO_REWARD_SETTINGS_VERSION_CONFLICT',
          message: `Phiên bản cấu hình video reward không khớp (hiện tại: v${currentVersion}, yêu cầu: v${dto.expectedVersion}).`,
        });
      }

      const maxHistoryVersion = historyBefore.reduce(
        (maxVer, row) => Math.max(maxVer, Number(row.version ?? 0)),
        currentVersion,
      );
      const nextVersion = Math.max(1, maxHistoryVersion + 1);

      await this.walletRepository.archiveActiveVideoRewardSettings(
        manager,
        now,
      );

      const newActiveRow =
        await this.walletRepository.insertVideoRewardSettingsVersion(manager, {
          version: nextVersion,
          enabled: Boolean(dto.enabled),
          coinPerView,
          minWatchSeconds,
          maxCoinPerDay,
          repeatRewardAllowed: Boolean(dto.repeatRewardAllowed),
          effectiveAt,
          updatedByAdminId: adminUserId,
          changeReason:
            typeof dto.changeReason === 'string' &&
            dto.changeReason.trim().length > 0
              ? dto.changeReason.trim()
              : null,
          auditMetadata: {
            previousVersion: currentVersion > 0 ? currentVersion : null,
            updatedByAdminId: adminUserId,
            updatedAt: now.toISOString(),
          },
          now,
        });

      const historyAfter =
        await this.walletRepository.findVideoRewardSettingsHistory(manager, 20);

      return {
        activeSettings: this.mapVideoRewardSettingsRow(newActiveRow),
        history: historyAfter.map((row) => this.mapVideoRewardSettingsRow(row)),
      };
    });
  }

  private mapRewardVideoRow(row: RewardVideoRow): RewardVideoItemDto {
    const toIsoOrNull = (
      val: Date | string | null | undefined,
    ): string | null => (val ? new Date(val).toISOString() : null);
    const createdAtIso =
      toIsoOrNull(row.created_at) ?? new Date().toISOString();
    const updatedAtIso = toIsoOrNull(row.updated_at) ?? createdAtIso;

    return {
      videoId: row.id,
      title: row.title,
      description: row.description ?? null,
      videoUrl: row.video_url,
      thumbnailUrl: row.thumbnail_url,
      durationSeconds: Number(row.duration_seconds),
      aspectRatio: row.aspect_ratio,
      displayOrder: Number(row.display_order ?? 0),
      status: (REWARD_VIDEO_STATUSES.includes(row.status as RewardVideoStatus)
        ? row.status
        : 'DRAFT') as RewardVideoStatus,
      version: Number(row.version ?? 1),
      createdByAdminId:
        row.created_by_admin_id !== null &&
        row.created_by_admin_id !== undefined
          ? Number(row.created_by_admin_id)
          : null,
      updatedByAdminId:
        row.updated_by_admin_id !== null &&
        row.updated_by_admin_id !== undefined
          ? Number(row.updated_by_admin_id)
          : null,
      publishedAt: toIsoOrNull(row.published_at),
      pausedAt: toIsoOrNull(row.paused_at),
      unpublishedAt: toIsoOrNull(row.unpublished_at),
      createdAt: createdAtIso,
      updatedAt: updatedAtIso,
    };
  }

  private mapVideoRewardSettingsRow(
    row: VideoRewardSettingsRow,
  ): VideoRewardSettingsVersionDto {
    const toIso = (val: Date | string | null | undefined): string =>
      val ? new Date(val).toISOString() : new Date().toISOString();

    return {
      id: Number(row.id),
      version: Number(row.version),
      status: row.status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
      enabled: Boolean(row.enabled),
      coinPerView: Number(row.coin_per_view),
      minWatchSeconds: Number(row.min_watch_seconds),
      maxCoinPerDay: Number(row.max_coin_per_day),
      repeatRewardAllowed: Boolean(row.repeat_reward_allowed),
      effectiveAt: toIso(row.effective_at),
      updatedByAdminId:
        row.updated_by_admin_id !== null &&
        row.updated_by_admin_id !== undefined
          ? Number(row.updated_by_admin_id)
          : null,
      changeReason: row.change_reason ?? null,
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    };
  }

  /**
   * M10 (User): Lấy feed video thưởng đang ở trạng thái PUBLISHED theo cursor/limit.
   */
  async getVideoFeed(
    query: GetVideoFeedQueryDto,
  ): Promise<VideoFeedResponseDto> {
    const limit = Math.min(30, Math.max(1, Number(query.limit ?? 10)));
    const offset = this.parseVideoFeedCursor(query.cursor);
    const policy = await this.resolveEffectiveVideoRewardPolicy(
      this.dataSource.manager,
    );

    if (!policy.enabled) {
      return {
        enabled: false,
        items: [],
        nextCursor: null,
        hasMore: false,
        settings: {
          version: policy.version,
          enabled: false,
          coinPerView: policy.coinPerView,
          minWatchSeconds: policy.minWatchSeconds,
          maxCoinPerDay: policy.maxCoinPerDay,
          repeatRewardAllowed: policy.repeatRewardAllowed,
        },
      };
    }

    const rows = await this.walletRepository.findPublishedRewardVideosByCursor(
      this.dataSource.manager,
      {
        offset,
        limit,
      },
    );

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore
      ? this.encodeVideoFeedCursor(offset + limit)
      : null;

    return {
      enabled: true,
      items: pageRows.map((row) => this.mapVideoFeedItem(row, policy)),
      nextCursor,
      hasMore,
      settings: {
        version: policy.version,
        enabled: policy.enabled,
        coinPerView: policy.coinPerView,
        minWatchSeconds: policy.minWatchSeconds,
        maxCoinPerDay: policy.maxCoinPerDay,
        repeatRewardAllowed: policy.repeatRewardAllowed,
      },
    };
  }

  /**
   * M10 (User): Khởi tạo phiên xem video thưởng (`reward_video_session`) và chụp snapshot cấu hình tại thời điểm bắt đầu.
   */
  async startVideoViewSession(
    videoId: string,
    dto: StartVideoViewSessionDto,
    rawBody?: Record<string, unknown>,
  ): Promise<StartVideoViewSessionResponseDto> {
    this.assertNoClientVideoRewardOverride(dto, rawBody);

    const normalizedVideoId = typeof videoId === 'string' ? videoId.trim() : '';
    if (!UUID_V4_OR_GENERIC_PATTERN.test(normalizedVideoId)) {
      throw new BadRequestException({
        errorCode: 'INVALID_REWARD_VIDEO_ID',
        message: 'videoId phải là UUID hợp lệ.',
      });
    }

    const userId = Number(dto.userId);
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    this.assertVideoSessionStartRateLimit(userId);

    return this.inTransaction(async (manager) => {
      const policy = await this.resolveEffectiveVideoRewardPolicy(manager);
      if (!policy.enabled) {
        throw new ForbiddenException({
          errorCode: 'VIDEO_REWARD_PROGRAM_DISABLED',
          message: 'Chương trình nhận thưởng xem video hiện đang tạm dừng.',
        });
      }

      const video = await this.walletRepository.findRewardVideoById(
        manager,
        normalizedVideoId,
      );
      if (!video) {
        throw new NotFoundException({
          errorCode: 'REWARD_VIDEO_NOT_FOUND',
          message: `Không tìm thấy video thưởng ${normalizedVideoId}.`,
        });
      }

      if (video.status !== 'PUBLISHED') {
        throw new UnprocessableEntityException({
          errorCode: 'VIDEO_NOT_AVAILABLE_FOR_REWARD',
          message: `Video ${normalizedVideoId} hiện ở trạng thái ${video.status} và không khả dụng để nhận thưởng.`,
        });
      }

      const now = new Date();
      const watchDate = toCalendarDate(now, BILLING_CALENDAR_TIME_ZONE);
      const sessionId = randomUUID();
      const videoVersion = Number(video.version ?? 1);
      const durationSeconds = Number(video.duration_seconds);
      const minWatchSeconds = policy.minWatchSeconds;
      const expiresAt = new Date(now.getTime() + 60 * 60 * 1000).toISOString();

      const rewardSnapshot: VideoSessionRewardSnapshotDto = {
        videoId: normalizedVideoId,
        videoVersion,
        durationSeconds,
        aspectRatio: video.aspect_ratio || '9:16',
        settingsVersion: policy.version,
        coinReward: policy.coinPerView,
        minWatchSeconds,
        maxCoinPerDay: policy.maxCoinPerDay,
        repeatRewardAllowed: policy.repeatRewardAllowed,
      };

      const inserted = await this.walletRepository.insertRewardVideoSession(
        manager,
        {
          id: sessionId,
          userId,
          videoId: normalizedVideoId,
          watchDate,
          videoVersion,
          settingsVersion: policy.version,
          startedAt: now,
          rewardSnapshot: {
            ...rewardSnapshot,
            heartbeatCount: 0,
            lastHeartbeatWatchedSecond: 0,
          },
        },
      );

      return {
        sessionId: inserted.id,
        userId,
        videoId: normalizedVideoId,
        watchDate,
        status: 'STARTED',
        startedAt: now.toISOString(),
        expiresAt,
        watchedSeconds: 0,
        rewardSnapshot,
      };
    });
  }

  /**
   * M10 (User): Ghi nhận nhịp xem video (`heartbeat`) có kiểm tra tiến độ đơn điệu, trạng thái đang phát/hiển thị và chống nhảy cóc thời gian.
   */
  async heartbeatVideoViewSession(
    sessionId: string,
    dto: VideoViewHeartbeatDto,
    rawBody?: Record<string, unknown>,
  ): Promise<VideoViewHeartbeatResponseDto> {
    this.assertNoClientVideoRewardOverride(dto, rawBody);

    const normalizedSessionId =
      typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!UUID_V4_OR_GENERIC_PATTERN.test(normalizedSessionId)) {
      throw new BadRequestException({
        errorCode: 'INVALID_VIDEO_SESSION_ID',
        message: 'sessionId phải là UUID hợp lệ.',
      });
    }

    const userId = Number(dto.userId);
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    const nextWatched = Number(dto.watchedSecond);
    if (!Number.isInteger(nextWatched) || nextWatched < 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_WATCHED_SECOND',
        message: 'watchedSecond phải là số nguyên không âm.',
      });
    }

    return this.inTransaction(async (manager) => {
      const session =
        await this.walletRepository.findRewardVideoSessionByIdForUpdate(
          manager,
          normalizedSessionId,
        );
      if (!session) {
        throw new NotFoundException({
          errorCode: 'VIDEO_VIEW_SESSION_NOT_FOUND',
          message: `Không tìm thấy phiên xem video ${normalizedSessionId}.`,
        });
      }

      if (Number(session.user_id) !== userId) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_VIDEO_SESSION_OWNER',
          message:
            'Bạn không có quyền cập nhật phiên xem video của người dùng khác.',
        });
      }

      if (
        session.is_rewarded ||
        session.status === 'COMPLETED' ||
        session.status === 'REWARDED'
      ) {
        throw new ConflictException({
          errorCode: 'VIDEO_SESSION_ALREADY_REWARDED',
          message:
            'Phiên xem video này đã nhận thưởng và không thể gửi thêm heartbeat.',
        });
      }

      if (session.status !== 'STARTED') {
        throw new ConflictException({
          errorCode: 'VIDEO_SESSION_INVALID_STATE',
          message: `Phiên xem video ở trạng thái ${session.status} không hợp lệ để gửi heartbeat.`,
        });
      }

      const snapshot = this.extractVideoSessionSnapshot(session);
      const currentWatched = Number(session.watched_seconds ?? 0);

      if (nextWatched < currentWatched) {
        throw new UnprocessableEntityException({
          errorCode: 'VIDEO_HEARTBEAT_NON_MONOTONIC',
          message: `Tiến độ xem video (watchedSecond=${nextWatched}) không được nhỏ hơn tiến độ đã ghi nhận (${currentWatched}s).`,
        });
      }

      if ((!dto.playing || !dto.visible) && nextWatched > currentWatched) {
        throw new UnprocessableEntityException({
          errorCode: 'VIDEO_HEARTBEAT_NOT_PLAYING_OR_HIDDEN',
          message:
            'Không thể cộng thêm thời gian xem khi video đang tạm dừng (playing=false) hoặc màn hình bị ẩn (visible=false).',
        });
      }

      const now = new Date();
      const startedAt = new Date(session.started_at);
      const serverElapsedSeconds = Math.max(
        0,
        Math.floor((now.getTime() - startedAt.getTime()) / 1000),
      );
      const deltaWatched = nextWatched - currentWatched;
      const maxHeartbeatStepSeconds = Math.max(
        1,
        Number(process.env.BILLING_VIDEO_MAX_HEARTBEAT_STEP_SECONDS ?? 6),
      );

      if (
        deltaWatched > maxHeartbeatStepSeconds ||
        nextWatched > serverElapsedSeconds + 2 ||
        (snapshot.durationSeconds > 0 &&
          nextWatched > snapshot.durationSeconds + 2)
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'SYNTHETIC_WATCH_PROGRESS_LEAP',
          message: `Phát hiện bước nhảy thời gian xem bất thường (watchedSecond=${nextWatched}s, delta=${deltaWatched}s, serverElapsed=${serverElapsedSeconds}s).`,
        });
      }

      const prevRawSnapshot =
        session.reward_snapshot && typeof session.reward_snapshot === 'object'
          ? session.reward_snapshot
          : {};
      const prevHeartbeatCount = Number(prevRawSnapshot.heartbeatCount ?? 0);

      await this.walletRepository.updateRewardVideoSessionHeartbeat(manager, {
        id: session.id,
        watchedSeconds: nextWatched,
        lastHeartbeatAt: now,
        rewardSnapshot: {
          ...prevRawSnapshot,
          ...snapshot,
          heartbeatCount: prevHeartbeatCount + 1,
          lastHeartbeatWatchedSecond: nextWatched,
          lastHeartbeatPlaying: Boolean(dto.playing),
          lastHeartbeatVisible: Boolean(dto.visible),
          lastHeartbeatAt: now.toISOString(),
        },
      });

      return {
        sessionId: session.id,
        userId,
        videoId: session.video_id,
        status: session.status,
        watchedSeconds: nextWatched,
        minWatchSeconds: snapshot.minWatchSeconds,
        serverElapsedSeconds,
        playing: Boolean(dto.playing),
        visible: Boolean(dto.visible),
        progressAccepted: nextWatched > currentWatched,
        eligibleToClaim:
          nextWatched >= snapshot.minWatchSeconds &&
          serverElapsedSeconds >= snapshot.minWatchSeconds,
        lastHeartbeatAt: now.toISOString(),
      };
    });
  }

  /**
   * M10 (User): Yêu cầu nhận thưởng Gift Coin (`VIDEO_REWARD`) cho phiên xem video hợp lệ, kiểm tra hạn mức ngày theo `Asia/Ho_Chi_Minh`.
   */
  async claimVideoViewSession(
    sessionId: string,
    dto: ClaimVideoViewSessionDto,
    rawBody?: Record<string, unknown>,
  ): Promise<ClaimVideoViewSessionResponseDto> {
    this.assertNoClientVideoRewardOverride(dto, rawBody);

    const normalizedSessionId =
      typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!UUID_V4_OR_GENERIC_PATTERN.test(normalizedSessionId)) {
      throw new BadRequestException({
        errorCode: 'INVALID_VIDEO_SESSION_ID',
        message: 'sessionId phải là UUID hợp lệ.',
      });
    }

    const userId = Number(dto.userId);
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    return this.inTransaction(async (manager) => {
      // Khóa ví user trước tiên để tuần tự hóa toàn bộ các yêu cầu claim song song của cùng userId
      await this.coinLedger.lockWallet(manager, userId);

      const session =
        await this.walletRepository.findRewardVideoSessionByIdForUpdate(
          manager,
          normalizedSessionId,
        );
      if (!session) {
        throw new NotFoundException({
          errorCode: 'VIDEO_VIEW_SESSION_NOT_FOUND',
          message: `Không tìm thấy phiên xem video ${normalizedSessionId}.`,
        });
      }

      if (Number(session.user_id) !== userId) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_VIDEO_SESSION_OWNER',
          message:
            'Bạn không có quyền nhận thưởng cho phiên xem video của người dùng khác.',
        });
      }

      if (
        session.is_rewarded ||
        session.status === 'COMPLETED' ||
        session.status === 'REWARDED'
      ) {
        throw new ConflictException({
          errorCode: 'VIDEO_SESSION_ALREADY_REWARDED',
          message: 'Mỗi phiên xem video chỉ được nhận thưởng tối đa 1 lần.',
        });
      }

      if (session.status !== 'STARTED') {
        throw new ConflictException({
          errorCode: 'VIDEO_SESSION_INVALID_STATE',
          message: `Phiên xem video ở trạng thái ${session.status} không hợp lệ để nhận thưởng.`,
        });
      }

      const snapshot = this.extractVideoSessionSnapshot(session);
      const now = new Date();
      const startedAt = new Date(session.started_at);
      const serverElapsedSeconds = Math.max(
        0,
        Math.floor((now.getTime() - startedAt.getTime()) / 1000),
      );
      const watchedSeconds = Number(session.watched_seconds ?? 0);

      if (
        watchedSeconds < snapshot.minWatchSeconds ||
        serverElapsedSeconds < snapshot.minWatchSeconds
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'VIDEO_WATCH_DURATION_TOO_SHORT',
          message: `Chưa đạt thời lượng xem tối thiểu ${snapshot.minWatchSeconds}s (watched=${watchedSeconds}s, elapsed=${serverElapsedSeconds}s).`,
        });
      }

      const todayWatchDate = toCalendarDate(now, BILLING_CALENDAR_TIME_ZONE);
      const quotaStats =
        await this.walletRepository.getVideoRewardDailyQuotaStats(
          manager,
          userId,
          session.video_id,
          todayWatchDate,
        );

      if (
        !snapshot.repeatRewardAllowed &&
        quotaStats.alreadyRewardedForVideoToday
      ) {
        throw new ConflictException({
          errorCode: 'VIDEO_REPEAT_REWARD_NOT_ALLOWED',
          message:
            'Cấu hình hiện tại không cho phép nhận thưởng lặp lại cho cùng một video.',
        });
      }

      const dailyLimit = snapshot.maxCoinPerDay;
      if (quotaStats.earnedToday + snapshot.coinReward > dailyLimit) {
        throw new ForbiddenException({
          errorCode: 'DAILY_VIDEO_REWARD_QUOTA_EXCEEDED',
          message: `Đã đạt trần nhận thưởng xem video trong ngày (${quotaStats.earnedToday}/${dailyLimit} Gift Coin).`,
        });
      }

      const idempotencyKey = `video-reward-session:${session.id}`;
      const ledgerResult = await this.coinLedger.applyCoinChange(manager, {
        userId,
        amount: snapshot.coinReward,
        reasonCode: REASON_VIDEO_REWARD,
        idempotencyKey,
        refType: 'REWARD_VIDEO_SESSION',
        refId: session.id,
        description: `Thưởng xem video #${session.video_id} (${watchedSeconds}s)`,
      });

      const updatedSession =
        await this.walletRepository.markRewardVideoSessionRewarded(manager, {
          id: session.id,
          coinsRewarded: snapshot.coinReward,
          rewardLedgerId: String(ledgerResult.ledgerId),
          idempotencyKey,
          completedAt: now,
        });
      if (!updatedSession && !ledgerResult.replayed) {
        throw new ConflictException({
          errorCode: 'VIDEO_SESSION_ALREADY_REWARDED',
          message: 'Mỗi phiên xem video chỉ được nhận thưởng tối đa 1 lần.',
        });
      }

      const earnedToday =
        quotaStats.earnedToday +
        (ledgerResult.replayed ? 0 : snapshot.coinReward);
      const remaining = Math.max(0, dailyLimit - earnedToday);

      return {
        sessionId: session.id,
        userId,
        videoId: session.video_id,
        watchDate: todayWatchDate,
        status: 'COMPLETED',
        isRewarded: true,
        coinsEarned: snapshot.coinReward,
        earnedToday,
        dailyLimit,
        remaining,
        balance: ledgerResult.balanceAfter,
        coinBalance: ledgerResult.balanceAfter,
        ledgerId: toLedgerIdContract(ledgerResult.ledgerId),
        settingsVersion: snapshot.settingsVersion,
        videoVersion: snapshot.videoVersion,
        completedAt: now.toISOString(),
      };
    });
  }

  /**
   * M10 (User): Truy vấn hạn mức thưởng xem video trong ngày (`earnedToday`, `dailyLimit`, `remaining`, `balance`) theo `Asia/Ho_Chi_Minh`.
   */
  async getVideoRewardStatus(
    userId: number,
  ): Promise<VideoRewardStatusResponseDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    const now = new Date();
    const watchDate = toCalendarDate(now, BILLING_CALENDAR_TIME_ZONE);
    const [policy, quotaStats, walletRow] = await Promise.all([
      this.resolveEffectiveVideoRewardPolicy(this.dataSource.manager),
      this.walletRepository.getVideoRewardDailyQuotaStats(
        this.dataSource.manager,
        normalizedUserId,
        null,
        watchDate,
      ),
      this.walletRepository.findWallet(
        this.dataSource.manager,
        normalizedUserId,
      ),
    ]);

    const earnedToday = quotaStats.earnedToday;
    const dailyLimit = policy.maxCoinPerDay;
    const remaining = policy.enabled
      ? Math.max(0, dailyLimit - earnedToday)
      : 0;
    const balance = walletRow ? Number(walletRow.coinBalance ?? 0) : 0;
    const dailyCapReached =
      !policy.enabled ||
      remaining < policy.coinPerView ||
      earnedToday >= dailyLimit;

    return {
      userId: normalizedUserId,
      watchDate,
      timeZone: BILLING_CALENDAR_TIME_ZONE,
      enabled: policy.enabled,
      settingsVersion: policy.version,
      coinPerView: policy.coinPerView,
      minWatchSeconds: policy.minWatchSeconds,
      dailyLimit,
      earnedToday,
      remaining,
      rewardedSessionsToday: quotaStats.rewardedSessionsToday,
      repeatRewardAllowed: policy.repeatRewardAllowed,
      dailyCapReached,
      balance,
    };
  }

  private assertNoClientVideoRewardOverride(
    dto:
      | StartVideoViewSessionDto
      | VideoViewHeartbeatDto
      | ClaimVideoViewSessionDto,
    rawBody?: Record<string, unknown>,
  ): void {
    const dtoRecord = dto as unknown as Record<string, unknown>;
    for (const key of FORBIDDEN_VIDEO_REWARD_CLIENT_FIELDS) {
      if (
        (dtoRecord && dtoRecord[key] !== undefined) ||
        (rawBody && rawBody[key] !== undefined)
      ) {
        throw new BadRequestException({
          errorCode: 'CLIENT_VIDEO_REWARD_OVERRIDE_FORBIDDEN',
          message:
            'Cấu hình thưởng xem video và thời gian bắt đầu/kết thúc do server tự quyết định; nghiêm cấm client gửi ghi đè.',
          forbiddenField: key,
        });
      }
    }
  }

  private assertVideoSessionStartRateLimit(userId: number): void {
    const maxPerMinute = Math.max(
      1,
      Number(process.env.BILLING_VIDEO_START_RATE_LIMIT_PER_MIN ?? 30),
    );
    const nowMs = Date.now();
    const windowStartMs = nowMs - 60_000;
    const recent = (this.videoSessionStartTimestamps.get(userId) ?? []).filter(
      (ts) => ts >= windowStartMs,
    );
    if (recent.length >= maxPerMinute) {
      throw new ForbiddenException({
        errorCode: 'VIDEO_SESSION_START_RATE_LIMITED',
        message: `Bạn đã khởi tạo quá số phiên xem video cho phép trong 1 phút (tối đa ${maxPerMinute} phiên/phút).`,
      });
    }
    recent.push(nowMs);
    this.videoSessionStartTimestamps.set(userId, recent);
  }

  private async resolveEffectiveVideoRewardPolicy(
    manager: EntityManager,
  ): Promise<EffectiveVideoRewardPolicy> {
    const activeRow =
      await this.walletRepository.findActiveVideoRewardSettings(manager);
    const isProduction =
      this.configService?.get('app', { infer: true })?.isProduction ??
      process.env.NODE_ENV === 'production';

    if (
      activeRow &&
      activeRow.updated_by_admin_id !== null &&
      activeRow.updated_by_admin_id !== undefined
    ) {
      return {
        version: Number(activeRow.version ?? 1),
        enabled: Boolean(activeRow.enabled),
        coinPerView: Math.max(1, Number(activeRow.coin_per_view ?? 10)),
        minWatchSeconds: Math.max(1, Number(activeRow.min_watch_seconds ?? 15)),
        maxCoinPerDay: Math.max(1, Number(activeRow.max_coin_per_day ?? 50)),
        repeatRewardAllowed: Boolean(activeRow.repeat_reward_allowed),
      };
    }

    const coinPerView = Math.max(
      1,
      Number(
        process.env.BILLING_VIDEO_REWARD_COIN_PER_VIEW ??
          activeRow?.coin_per_view ??
          10,
      ),
    );
    const minWatchSeconds = Math.max(
      1,
      Number(
        process.env.BILLING_VIDEO_REWARD_MIN_WATCH_SECONDS ??
          activeRow?.min_watch_seconds ??
          15,
      ),
    );
    const maxCoinPerDay = Math.max(
      coinPerView,
      Number(
        process.env.BILLING_VIDEO_REWARD_MAX_COIN_PER_DAY ??
          activeRow?.max_coin_per_day ??
          50,
      ),
    );

    const enabled = isProduction
      ? process.env.BILLING_VIDEO_REWARD_ENABLED === 'true' &&
        process.env.BILLING_VIDEO_REWARD_POLICY_APPROVED === 'true'
      : process.env.BILLING_VIDEO_REWARD_ENABLED !== 'false';

    const repeatRewardAllowed =
      process.env.BILLING_VIDEO_REWARD_REPEAT_ALLOWED !== undefined
        ? process.env.BILLING_VIDEO_REWARD_REPEAT_ALLOWED === 'true'
        : !isProduction;

    return {
      version: activeRow ? Number(activeRow.version ?? 1) : 1,
      enabled,
      coinPerView,
      minWatchSeconds,
      maxCoinPerDay,
      repeatRewardAllowed,
    };
  }

  private extractVideoSessionSnapshot(
    session: RewardVideoSessionRow,
  ): VideoSessionRewardSnapshotDto {
    const raw =
      session.reward_snapshot && typeof session.reward_snapshot === 'object'
        ? session.reward_snapshot
        : {};
    const coinReward = Math.max(1, Number(raw.coinReward ?? 10));
    const minWatchSeconds = Math.max(1, Number(raw.minWatchSeconds ?? 15));
    const maxCoinPerDay = Math.max(coinReward, Number(raw.maxCoinPerDay ?? 50));
    const repeatRewardAllowed =
      raw.repeatRewardAllowed !== undefined
        ? Boolean(raw.repeatRewardAllowed)
        : true;
    const durationSeconds = Math.max(0, Number(raw.durationSeconds ?? 30));

    return {
      videoId:
        typeof raw.videoId === 'string' && raw.videoId.length > 0
          ? raw.videoId
          : session.video_id,
      videoVersion: Number(raw.videoVersion ?? session.video_version ?? 1),
      durationSeconds,
      aspectRatio:
        typeof raw.aspectRatio === 'string' && raw.aspectRatio.length > 0
          ? raw.aspectRatio
          : '9:16',
      settingsVersion: Number(
        raw.settingsVersion ?? session.settings_version ?? 1,
      ),
      coinReward,
      minWatchSeconds,
      maxCoinPerDay,
      repeatRewardAllowed,
    };
  }

  private encodeVideoFeedCursor(offset: number): string {
    return Buffer.from(
      JSON.stringify({ offset: Math.max(0, offset) }),
      'utf8',
    ).toString('base64url');
  }

  private parseVideoFeedCursor(cursor?: string): number {
    if (!cursor || cursor.trim().length === 0) {
      return 0;
    }
    const trimmed = cursor.trim();
    if (/^\d+$/.test(trimmed)) {
      return Number(trimmed);
    }

    try {
      const decodedText = Buffer.from(trimmed, 'base64url').toString('utf8');
      if (/^\d+$/.test(decodedText)) {
        return Number(decodedText);
      }
      const decoded = JSON.parse(decodedText) as { offset?: unknown };
      const offset = Number(decoded.offset);
      if (Number.isInteger(offset) && offset >= 0) {
        return offset;
      }
    } catch {
      // fall through to BadRequestException
    }

    throw new BadRequestException({
      errorCode: 'INVALID_VIDEO_FEED_CURSOR',
      message: 'Cursor phân trang feed video không hợp lệ.',
    });
  }

  private mapVideoFeedItem(
    row: RewardVideoRow,
    policy: EffectiveVideoRewardPolicy,
  ): VideoFeedItemDto {
    const publishedAtIso = row.published_at
      ? new Date(row.published_at).toISOString()
      : row.created_at
        ? new Date(row.created_at).toISOString()
        : new Date().toISOString();

    return {
      videoId: row.id,
      title: row.title,
      description: row.description ?? null,
      videoUrl: row.video_url,
      thumbnailUrl: row.thumbnail_url,
      durationSeconds: Number(row.duration_seconds),
      aspectRatio: row.aspect_ratio,
      displayOrder: Number(row.display_order ?? 0),
      version: Number(row.version ?? 1),
      coinReward: policy.coinPerView,
      minWatchSeconds: policy.minWatchSeconds,
      publishedAt: publishedAtIso,
    };
  }

  /**
   * M10 (User): Lấy mã giới thiệu cá nhân, trạng thái đã áp mã và thống kê tổng quan giới thiệu.
   */
  async getReferralMe(userId: number): Promise<ReferralMeResponseDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    return this.inTransaction(async (manager) => {
      const [mapping, referredRecords, stats, policy] = await Promise.all([
        this.ensureUserReferralCode(manager, normalizedUserId),
        this.walletRepository.findReferralRecordsByReferredUserId(
          manager,
          normalizedUserId,
        ),
        this.walletRepository.getReferralSummaryStats(
          manager,
          normalizedUserId,
        ),
        this.resolveEffectiveReferralPolicy(manager),
      ]);

      const firstReferredRecord = referredRecords[0] ?? null;

      return {
        userId: normalizedUserId,
        referralCode: mapping.referral_code,
        isActive: Boolean(mapping.is_active),
        appliedReferralCode: firstReferredRecord
          ? firstReferredRecord.referral_code
          : null,
        appliedByReferrerUserId: firstReferredRecord
          ? Number(firstReferredRecord.referrer_user_id)
          : null,
        totalInvitedCount: stats.totalInvitedCount,
        rewardedInvitedCount: stats.rewardedInvitedCount,
        pendingInvitedCount: stats.pendingInvitedCount,
        totalCoinsEarnedFromReferrals: stats.totalCoinsEarnedFromReferrals,
        policy,
      };
    });
  }

  /**
   * M10 (User): Áp mã giới thiệu (`POST /api/v1/referrals/apply`).
   * Tuyệt đối KHÔNG tự cộng Coin từ request của Frontend; chỉ ghi nhận liên kết `APPLIED` (`PENDING_ELIGIBILITY`),
   * chặn tự giới thiệu (`SELF_REFERRAL_FORBIDDEN`), vòng lặp (`REFERRAL_LOOP_DETECTED`) và nhiều người mời (`DUPLICATE_REFERRER_FORBIDDEN`).
   */
  async applyReferralCode(
    userId: number,
    dto: ApplyReferralCodeDto,
    rawBody?: Record<string, unknown>,
  ): Promise<ApplyReferralCodeResponseDto> {
    this.assertNoForgedReferralEligibility(dto, rawBody);

    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    const isProduction =
      this.configService?.get('app', { infer: true })?.isProduction ??
      process.env.NODE_ENV === 'production';
    if (isProduction && process.env.BILLING_REFERRAL_APPLY_ENABLED !== 'true') {
      throw new ForbiddenException({
        errorCode: 'REFERRAL_APPLY_OWNERSHIP_PENDING_SVC1',
        message:
          'Trên Production, việc áp mã giới thiệu thuộc quyền xác thực đăng ký của User Service (SVC-1); tạm khóa cho tới khi bật BILLING_REFERRAL_APPLY_ENABLED=true.',
      });
    }

    const rawCode =
      typeof dto.referralCode === 'string'
        ? dto.referralCode.trim().toUpperCase()
        : '';
    if (!REFERRAL_CODE_FORMAT_PATTERN.test(rawCode)) {
      throw new BadRequestException({
        errorCode: 'INVALID_REFERRAL_CODE',
        message: 'Mã giới thiệu phải gồm 6..32 ký tự chữ hoa hoặc chữ số.',
      });
    }

    await this.verifyReferralUserWithUserServiceIfRequired(normalizedUserId);

    return this.inTransaction(async (manager) => {
      await this.coinLedger.lockWallet(manager, normalizedUserId);

      const mapping = await this.walletRepository.findReferralCodeByCode(
        manager,
        rawCode,
      );
      if (!mapping || !mapping.is_active) {
        throw new NotFoundException({
          errorCode: 'REFERRAL_CODE_NOT_FOUND',
          message: `Không tìm thấy mã giới thiệu ${rawCode} hoặc mã đã ngừng hoạt động.`,
        });
      }

      const referrerUserId = Number(mapping.user_id);
      if (referrerUserId === normalizedUserId) {
        throw new UnprocessableEntityException({
          errorCode: 'SELF_REFERRAL_FORBIDDEN',
          message: 'Không thể tự nhập mã giới thiệu của chính mình.',
        });
      }

      const existingForReferred =
        await this.walletRepository.findReferralRecordsByReferredUserId(
          manager,
          normalizedUserId,
        );
      if (existingForReferred.length > 0) {
        const existingReferrerId = Number(
          existingForReferred[0].referrer_user_id,
        );
        if (existingReferrerId === referrerUserId) {
          throw new ConflictException({
            errorCode: 'REFERRAL_ALREADY_APPLIED',
            message: 'Bạn đã áp dụng mã giới thiệu này trước đó.',
          });
        }
        throw new ConflictException({
          errorCode: 'DUPLICATE_REFERRER_FORBIDDEN',
          message:
            'Mỗi tài khoản chỉ được áp dụng tối đa 1 người giới thiệu duy nhất.',
        });
      }

      await this.assertNoReferralCycle(
        manager,
        referrerUserId,
        normalizedUserId,
      );

      const policy = await this.resolveEffectiveReferralPolicy(manager);
      const now = new Date();
      const recordId = randomUUID();

      const inserted = await this.walletRepository.insertReferralRewardRecord(
        manager,
        {
          id: recordId,
          referrerUserId,
          referredUserId: normalizedUserId,
          referralCode: mapping.referral_code,
          rewardStage: 'APPLIED',
          eventId: null,
          sourceService: 'billing-service-apply',
          configVersion: policy.configVersion,
          rewardSnapshot: {
            stage: 'APPLIED',
            configVersion: policy.configVersion,
            eligibleStage: policy.eligibleStage,
            referrerRewardCoin: policy.referrerRewardCoin,
            refereeRewardCoin: policy.refereeRewardCoin,
            policyBlocked: policy.policyBlocked,
            appliedAt: now.toISOString(),
          },
          status: 'PENDING_ELIGIBILITY',
          referrerCoinsRewarded: 0,
          refereeCoinsRewarded: 0,
          referrerLedgerId: null,
          refereeLedgerId: null,
          idempotencyKey: `referral-apply:${normalizedUserId}`,
          qualifiedAt: null,
          rewardedAt: null,
          now,
        },
      );

      return {
        recordId: inserted.id,
        referredUserId: normalizedUserId,
        referrerUserId,
        referralCode: mapping.referral_code,
        rewardStage: 'APPLIED',
        status: 'PENDING_ELIGIBILITY',
        coinsGrantedNow: 0,
        message:
          'Đã ghi nhận mã giới thiệu; phần thưởng sẽ được xét duyệt khi nhận sự kiện đủ điều kiện xác thực từ User Service (SVC-1).',
        createdAt: new Date(inserted.created_at).toISOString(),
      };
    });
  }

  /**
   * M10 (User): Xem lịch sử giới thiệu có phân trang (`GET /api/v1/referrals/history`).
   */
  async getReferralHistory(
    userId: number,
    query: GetReferralHistoryQueryDto,
  ): Promise<ReferralHistoryResponseDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(50, Math.max(1, Number(query.limit ?? 20)));
    const { rows, total } = await this.walletRepository.findReferralHistoryPage(
      this.dataSource.manager,
      {
        userId: normalizedUserId,
        page,
        limit,
        status: query.status,
      },
    );
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      items: rows.map((row) =>
        this.mapReferralHistoryItem(row, normalizedUserId),
      ),
      meta: {
        page,
        limit,
        total,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1 && totalPages > 0,
      },
    };
  }

  /**
   * M10 [SERVICE]: Nhận sự kiện đủ điều kiện giới thiệu đã xác thực từ SVC-1 (`POST /api/v1/internal/referrals/eligible-event`).
   * Chỉ cấp thưởng tối đa 1 lần cho mỗi cặp `(referredUserId, stage)` và `eventId` bất biến; nếu chính sách đang khóa (`POLICY_BLOCKED`)
   * thì ghi nhận `status = 'POLICY_BLOCKED'` mà không cộng Coin thật.
   */
  async handleReferralEligibleEvent(
    dto: ReferralEligibleEventDto,
  ): Promise<ReferralEligibleEventResponseDto> {
    const eventId = typeof dto.eventId === 'string' ? dto.eventId.trim() : '';
    if (!eventId || eventId.length > 128) {
      throw new BadRequestException({
        errorCode: 'INVALID_REFERRAL_EVENT_ID',
        message: 'eventId bắt buộc không rỗng và tối đa 128 ký tự.',
      });
    }

    const referredUserId = Number(dto.referredUserId);
    if (!Number.isInteger(referredUserId) || referredUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_REFERRED_USER_ID',
        message: 'referredUserId phải là số nguyên dương.',
      });
    }

    if (
      dto.referrerUserId !== undefined &&
      Number(dto.referrerUserId) === referredUserId
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'SELF_REFERRAL_FORBIDDEN',
        message: 'Không thể tự giới thiệu chính mình.',
      });
    }

    return this.inTransaction(async (manager) => {
      const existingByEvent =
        await this.walletRepository.findReferralRecordByEventId(
          manager,
          eventId,
        );
      if (existingByEvent) {
        if (
          Number(existingByEvent.referred_user_id) !== referredUserId ||
          existingByEvent.reward_stage !== dto.stage
        ) {
          throw new ConflictException({
            errorCode: 'REFERRAL_EVENT_ID_CONFLICT',
            message: `eventId ${eventId} đã được sử dụng cho một sự kiện giới thiệu khác.`,
          });
        }
        return this.mapEligibleEventReplayResponse(existingByEvent, eventId);
      }

      const existingRecords =
        await this.walletRepository.findReferralRecordsByReferredUserId(
          manager,
          referredUserId,
        );

      let referrerUserId: number;
      let referralCode: string;

      if (existingRecords.length > 0) {
        const boundReferrerId = Number(existingRecords[0].referrer_user_id);
        if (
          dto.referrerUserId !== undefined &&
          Number(dto.referrerUserId) !== boundReferrerId
        ) {
          throw new ConflictException({
            errorCode: 'DUPLICATE_REFERRER_FORBIDDEN',
            message:
              'Tài khoản được giới thiệu đã gắn với một người giới thiệu khác.',
          });
        }
        referrerUserId = boundReferrerId;
        referralCode = existingRecords[0].referral_code;
      } else if (dto.referralCode && dto.referralCode.trim().length > 0) {
        const normalizedCode = dto.referralCode.trim().toUpperCase();
        const mapping = await this.walletRepository.findReferralCodeByCode(
          manager,
          normalizedCode,
        );
        if (!mapping || !mapping.is_active) {
          throw new NotFoundException({
            errorCode: 'REFERRAL_CODE_NOT_FOUND',
            message: `Không tìm thấy mã giới thiệu ${normalizedCode}.`,
          });
        }
        referrerUserId = Number(mapping.user_id);
        if (
          dto.referrerUserId !== undefined &&
          Number(dto.referrerUserId) !== referrerUserId
        ) {
          throw new ConflictException({
            errorCode: 'REFERRER_CODE_MISMATCH',
            message: 'referrerUserId không khớp với chủ sở hữu referralCode.',
          });
        }
        referralCode = mapping.referral_code;
      } else if (dto.referrerUserId !== undefined) {
        referrerUserId = Number(dto.referrerUserId);
        const mapping = await this.ensureUserReferralCode(
          manager,
          referrerUserId,
        );
        referralCode = mapping.referral_code;
      } else {
        throw new NotFoundException({
          errorCode: 'REFERRAL_ATTRIBUTION_NOT_FOUND',
          message: `Chưa có bản ghi áp mã giới thiệu cho referredUserId=${referredUserId}.`,
        });
      }

      if (referrerUserId === referredUserId) {
        throw new UnprocessableEntityException({
          errorCode: 'SELF_REFERRAL_FORBIDDEN',
          message: 'Không thể tự giới thiệu chính mình.',
        });
      }

      await this.assertNoReferralCycle(manager, referrerUserId, referredUserId);

      // Khóa ví theo thứ tự userId tăng dần để tuần tự hóa các sự kiện đồng thời và chống deadlock
      const firstLockId = Math.min(referrerUserId, referredUserId);
      const secondLockId = Math.max(referrerUserId, referredUserId);
      await this.coinLedger.lockWallet(manager, firstLockId);
      await this.coinLedger.lockWallet(manager, secondLockId);

      // Kiểm tra lại sau khi đã giữ khóa ví để chống double grant khi đua đồng thời
      const recheckByEvent =
        await this.walletRepository.findReferralRecordByEventId(
          manager,
          eventId,
        );
      if (recheckByEvent) {
        if (
          Number(recheckByEvent.referred_user_id) !== referredUserId ||
          recheckByEvent.reward_stage !== dto.stage
        ) {
          throw new ConflictException({
            errorCode: 'REFERRAL_EVENT_ID_CONFLICT',
            message: `eventId ${eventId} đã được sử dụng cho một sự kiện giới thiệu khác.`,
          });
        }
        return this.mapEligibleEventReplayResponse(recheckByEvent, eventId);
      }

      const existingStageRecord =
        await this.walletRepository.findReferralRecordByReferredAndStageForUpdate(
          manager,
          referredUserId,
          dto.stage,
        );
      if (existingStageRecord) {
        return this.mapEligibleEventReplayResponse(
          existingStageRecord,
          existingStageRecord.event_id ?? eventId,
        );
      }

      const policy = await this.resolveEffectiveReferralPolicy(manager);

      const alreadyRewardedAnyStage = existingRecords.find(
        (r) => r.status === 'REWARDED',
      );
      if (alreadyRewardedAnyStage && policy.eligibleStage !== 'BOTH') {
        return this.mapEligibleEventReplayResponse(
          alreadyRewardedAnyStage,
          alreadyRewardedAnyStage.event_id ?? eventId,
        );
      }

      if (
        policy.eligibleStage !== 'BOTH' &&
        policy.eligibleStage !== dto.stage
      ) {
        return {
          recordId: existingRecords[0]?.id ?? randomUUID(),
          eventId,
          referrerUserId,
          referredUserId,
          referralCode,
          stage: dto.stage,
          status: 'STAGE_NOT_ELIGIBLE_FOR_REWARD',
          policyBlocked: policy.policyBlocked,
          idempotentReplay: false,
          configVersion: policy.configVersion,
          referrerCoinsGranted: 0,
          refereeCoinsGranted: 0,
          referrerLedgerId: null,
          refereeLedgerId: null,
          rewardedAt: null,
        };
      }

      const now = new Date();
      const qualifiedAt =
        dto.occurredAt && !Number.isNaN(new Date(dto.occurredAt).getTime())
          ? new Date(dto.occurredAt)
          : now;
      const recordId = randomUUID();

      if (policy.policyBlocked || !policy.enabled) {
        const blockedRecord =
          await this.walletRepository.insertReferralRewardRecord(manager, {
            id: recordId,
            referrerUserId,
            referredUserId,
            referralCode,
            rewardStage: dto.stage,
            eventId,
            sourceService: 'user-service',
            configVersion: policy.configVersion,
            rewardSnapshot: {
              stage: dto.stage,
              eventId,
              configVersion: policy.configVersion,
              eligibleStage: policy.eligibleStage,
              referrerRewardCoin: policy.referrerRewardCoin,
              refereeRewardCoin: policy.refereeRewardCoin,
              policyBlocked: true,
              reason:
                'Chính sách mức Coin và mốc thưởng giới thiệu đang ở chế độ POLICY_BLOCKED (chưa phát thưởng thật).',
            },
            status: 'POLICY_BLOCKED',
            referrerCoinsRewarded: 0,
            refereeCoinsRewarded: 0,
            referrerLedgerId: null,
            refereeLedgerId: null,
            idempotencyKey: `referral-eligible:${referredUserId}:${dto.stage}`,
            qualifiedAt,
            rewardedAt: null,
            now,
          });

        return {
          recordId: blockedRecord.id,
          eventId,
          referrerUserId,
          referredUserId,
          referralCode,
          stage: dto.stage,
          status: 'POLICY_BLOCKED',
          policyBlocked: true,
          idempotentReplay: false,
          configVersion: policy.configVersion,
          referrerCoinsGranted: 0,
          refereeCoinsGranted: 0,
          referrerLedgerId: null,
          refereeLedgerId: null,
          rewardedAt: null,
        };
      }

      let referrerLedgerId: string | null = null;
      let refereeLedgerId: string | null = null;

      if (policy.referrerRewardCoin > 0) {
        const referrerLedger = await this.coinLedger.applyCoinChange(manager, {
          userId: referrerUserId,
          amount: policy.referrerRewardCoin,
          reasonCode: REASON_REFERRAL_REWARD_REFERRER,
          idempotencyKey: `referral-reward:referrer:${referredUserId}:${dto.stage}`,
          refType: 'REFERRAL_REWARD',
          refId: recordId,
          description: `Thưởng giới thiệu người dùng mới #${referredUserId} (${dto.stage})`,
        });
        referrerLedgerId = String(referrerLedger.ledgerId);
      }

      if (policy.refereeRewardCoin > 0) {
        const refereeLedger = await this.coinLedger.applyCoinChange(manager, {
          userId: referredUserId,
          amount: policy.refereeRewardCoin,
          reasonCode: REASON_REFERRAL_REWARD_REFEREE,
          idempotencyKey: `referral-reward:referee:${referredUserId}:${dto.stage}`,
          refType: 'REFERRAL_REWARD',
          refId: recordId,
          description: `Thưởng chào mừng từ mã giới thiệu ${referralCode} (${dto.stage})`,
        });
        refereeLedgerId = String(refereeLedger.ledgerId);
      }

      const rewardedRecord =
        await this.walletRepository.insertReferralRewardRecord(manager, {
          id: recordId,
          referrerUserId,
          referredUserId,
          referralCode,
          rewardStage: dto.stage,
          eventId,
          sourceService: 'user-service',
          configVersion: policy.configVersion,
          rewardSnapshot: {
            stage: dto.stage,
            eventId,
            configVersion: policy.configVersion,
            eligibleStage: policy.eligibleStage,
            referrerRewardCoin: policy.referrerRewardCoin,
            refereeRewardCoin: policy.refereeRewardCoin,
            policyBlocked: false,
            rewardedAt: now.toISOString(),
          },
          status: 'REWARDED',
          referrerCoinsRewarded: policy.referrerRewardCoin,
          refereeCoinsRewarded: policy.refereeRewardCoin,
          referrerLedgerId,
          refereeLedgerId,
          idempotencyKey: `referral-eligible:${referredUserId}:${dto.stage}`,
          qualifiedAt,
          rewardedAt: now,
          now,
        });

      return {
        recordId: rewardedRecord.id,
        eventId,
        referrerUserId,
        referredUserId,
        referralCode,
        stage: dto.stage,
        status: 'REWARDED',
        policyBlocked: false,
        idempotentReplay: false,
        configVersion: policy.configVersion,
        referrerCoinsGranted: policy.referrerRewardCoin,
        refereeCoinsGranted: policy.refereeRewardCoin,
        referrerLedgerId: referrerLedgerId
          ? toLedgerIdContract(referrerLedgerId)
          : null,
        refereeLedgerId: refereeLedgerId
          ? toLedgerIdContract(refereeLedgerId)
          : null,
        rewardedAt: now.toISOString(),
      };
    });
  }

  private assertNoForgedReferralEligibility(
    dto: ApplyReferralCodeDto,
    rawBody?: Record<string, unknown>,
  ): void {
    const dtoRecord = dto as unknown as Record<string, unknown>;
    for (const key of FORBIDDEN_REFERRAL_CLIENT_FIELDS) {
      if (
        (dtoRecord && dtoRecord[key] !== undefined) ||
        (rawBody && rawBody[key] !== undefined)
      ) {
        throw new BadRequestException({
          errorCode: 'FE_FORGED_REFERRAL_ELIGIBILITY_FORBIDDEN',
          message:
            'Điều kiện hợp lệ và số Coin thưởng giới thiệu chỉ được quyết định bởi sự kiện xác thực từ SVC-1; nghiêm cấm Frontend tự gửi điều kiện nhận thưởng.',
          forbiddenField: key,
        });
      }
    }
  }

  private async ensureUserReferralCode(
    manager: EntityManager,
    userId: number,
  ): Promise<ReferralCodeMappingRow> {
    const existing = await this.walletRepository.findReferralCodeByUserId(
      manager,
      userId,
    );
    if (existing) {
      return existing;
    }

    const digest = createHash('sha256')
      .update(`giftmatch-referral-code:${userId}`)
      .digest('hex')
      .slice(0, 6)
      .toUpperCase();
    const paddedUser = String(userId).padStart(6, '0');
    const referralCode = `GM${paddedUser}${digest}`.slice(0, 24);

    return this.walletRepository.upsertReferralCodeMapping(manager, {
      userId,
      referralCode,
      now: new Date(),
    });
  }

  private async assertNoReferralCycle(
    manager: EntityManager,
    candidateReferrerUserId: number,
    referredUserId: number,
  ): Promise<void> {
    const visited = new Set<number>([referredUserId]);
    let currentUserId = candidateReferrerUserId;

    for (let depth = 0; depth < 6; depth += 1) {
      if (visited.has(currentUserId)) {
        throw new UnprocessableEntityException({
          errorCode: 'REFERRAL_LOOP_DETECTED',
          message:
            'Phát hiện vòng lặp giới thiệu chéo giữa các tài khoản (không thể mời ngược người đã mời mình).',
        });
      }
      visited.add(currentUserId);

      const records =
        await this.walletRepository.findReferralRecordsByReferredUserId(
          manager,
          currentUserId,
        );
      if (records.length === 0) {
        return;
      }
      currentUserId = Number(records[0].referrer_user_id);
    }
  }

  private async resolveEffectiveReferralPolicy(
    manager: EntityManager,
  ): Promise<ReferralPolicySnapshotDto> {
    const activeRow =
      await this.walletRepository.findActiveReferralRewardConfig(manager);
    const isProduction =
      this.configService?.get('app', { infer: true })?.isProduction ??
      process.env.NODE_ENV === 'production';

    const stageEnv = process.env.BILLING_REFERRAL_ELIGIBLE_STAGE?.trim();
    const rawStage =
      stageEnv || activeRow?.eligible_stage || 'FIRST_QUALIFIED_ACTION';
    const eligibleStage: 'REGISTERED' | 'FIRST_QUALIFIED_ACTION' | 'BOTH' =
      rawStage === 'REGISTERED' || rawStage === 'BOTH'
        ? rawStage
        : 'FIRST_QUALIFIED_ACTION';

    const referrerRewardCoin = Math.max(
      0,
      Number(
        process.env.BILLING_REFERRAL_REFERRER_COIN ??
          activeRow?.referrer_reward_coin ??
          50,
      ),
    );
    const refereeRewardCoin = Math.max(
      0,
      Number(
        process.env.BILLING_REFERRAL_REFEREE_COIN ??
          activeRow?.referee_reward_coin ??
          20,
      ),
    );

    let enabled: boolean;
    if (process.env.BILLING_REFERRAL_POLICY_BLOCKED === 'true') {
      enabled = false;
    } else if (
      activeRow &&
      activeRow.updated_by_admin_id !== null &&
      activeRow.updated_by_admin_id !== undefined
    ) {
      enabled = Boolean(activeRow.enabled);
    } else if (isProduction) {
      enabled =
        process.env.BILLING_REFERRAL_REWARD_ENABLED === 'true' &&
        process.env.BILLING_REFERRAL_REWARD_POLICY_APPROVED === 'true';
    } else {
      enabled = process.env.BILLING_REFERRAL_REWARD_ENABLED !== 'false';
    }

    return {
      configVersion: activeRow ? Number(activeRow.version ?? 1) : 1,
      enabled,
      policyBlocked: !enabled,
      eligibleStage,
      referrerRewardCoin,
      refereeRewardCoin,
    };
  }

  private async verifyReferralUserWithUserServiceIfRequired(
    userId: number,
  ): Promise<void> {
    if (process.env.BILLING_REFERRAL_VERIFY_USER_SERVICE !== 'true') {
      return;
    }
    if (!this.http) {
      throw new ServiceUnavailableException({
        errorCode: 'USER_SERVICE_VERIFICATION_UNAVAILABLE',
        message:
          'ResilientHttpService chưa sẵn sàng để xác minh tài khoản với User Service (SVC-1).',
      });
    }

    const baseUrl = getServiceUrl('user-service').replace(/\/+$/, '');
    try {
      await this.http.request<{ id?: number }>({
        serviceName: 'user-service',
        url: `${baseUrl}/api/v1/users/${userId}`,
        method: 'GET',
        timeoutMs: 2000,
        maxRetries: 1,
      });
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        const status = error.getStatus();
        if (status === 404) {
          throw new NotFoundException({
            errorCode: 'REFERRED_USER_NOT_FOUND',
            message: `Không tìm thấy người dùng #${userId} trên User Service (SVC-1).`,
          });
        }
        if (status >= 400 && status < 500) {
          throw new UnprocessableEntityException({
            errorCode: 'REFERRED_USER_NOT_ELIGIBLE',
            message: `Người dùng #${userId} không đủ điều kiện áp mã giới thiệu.`,
          });
        }
      }
      throw new ServiceUnavailableException({
        errorCode: 'USER_SERVICE_VERIFICATION_UNAVAILABLE',
        message:
          'Không thể xác minh trạng thái đăng ký với User Service (SVC-1); tạm dừng áp mã để đảm bảo an toàn.',
      });
    }
  }

  private mapEligibleEventReplayResponse(
    row: ReferralRewardRecordRow,
    eventId: string,
  ): ReferralEligibleEventResponseDto {
    const stage: ReferralEligibleStage =
      row.reward_stage === 'REGISTERED'
        ? 'REGISTERED'
        : 'FIRST_QUALIFIED_ACTION';
    const status =
      row.status === 'POLICY_BLOCKED' ? 'POLICY_BLOCKED' : 'REWARDED';

    return {
      recordId: row.id,
      eventId: row.event_id ?? eventId,
      referrerUserId: Number(row.referrer_user_id),
      referredUserId: Number(row.referred_user_id),
      referralCode: row.referral_code,
      stage,
      status,
      policyBlocked: status === 'POLICY_BLOCKED',
      idempotentReplay: true,
      configVersion: Number(row.config_version ?? 1),
      referrerCoinsGranted: Number(row.referrer_coins_rewarded ?? 0),
      refereeCoinsGranted: Number(row.referee_coins_rewarded ?? 0),
      referrerLedgerId:
        row.referrer_ledger_id !== null && row.referrer_ledger_id !== undefined
          ? toLedgerIdContract(row.referrer_ledger_id)
          : null,
      refereeLedgerId:
        row.referee_ledger_id !== null && row.referee_ledger_id !== undefined
          ? toLedgerIdContract(row.referee_ledger_id)
          : null,
      rewardedAt: row.rewarded_at
        ? new Date(row.rewarded_at).toISOString()
        : null,
    };
  }

  private mapReferralHistoryItem(
    row: ReferralRewardRecordRow,
    viewerUserId: number,
  ): ReferralHistoryItemDto {
    const referrerUserId = Number(row.referrer_user_id);
    const referredUserId = Number(row.referred_user_id);
    const role: 'REFERRER' | 'REFEREE' =
      referrerUserId === viewerUserId ? 'REFERRER' : 'REFEREE';
    const referrerCoinsRewarded = Number(row.referrer_coins_rewarded ?? 0);
    const refereeCoinsRewarded = Number(row.referee_coins_rewarded ?? 0);
    const coinsEarned =
      role === 'REFERRER' ? referrerCoinsRewarded : refereeCoinsRewarded;

    return {
      recordId: row.id,
      role,
      referrerUserId,
      referredUserId,
      referralCode: row.referral_code,
      rewardStage: row.reward_stage,
      status: row.status,
      coinsEarned,
      referrerCoinsRewarded,
      refereeCoinsRewarded,
      configVersion: Number(row.config_version ?? 1),
      rewardSnapshot:
        row.reward_snapshot && typeof row.reward_snapshot === 'object'
          ? row.reward_snapshot
          : {},
      qualifiedAt: row.qualified_at
        ? new Date(row.qualified_at).toISOString()
        : null,
      rewardedAt: row.rewarded_at
        ? new Date(row.rewarded_at).toISOString()
        : null,
      createdAt: row.created_at
        ? new Date(row.created_at).toISOString()
        : new Date().toISOString(),
    };
  }
}
