import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
} from 'node:crypto';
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
import {
  getServiceUrl,
  markPassthroughHttpException,
  ResilientHttpService,
} from '@app/common';
import {
  redactAdminSensitiveData,
  redactAdminText,
} from '../../common/utils/admin-redaction.util';
import { resolveAdminUsersViaHttp } from '../../common/utils/user-profile-enrichment.util';
import type { VerifiedWebhookContext } from '../../common/guards/billing-request.type';
import {
  BILLING_CALENDAR_TIME_ZONE,
  toCalendarDate,
} from '../../common/utils/date.util';
import {
  decryptMandateSecret,
  encryptMandateSecret,
  isEncryptedMandateSecret,
} from '../../common/utils/mandate-crypto.util';
import {
  buildPayoutTransferContent,
  buildVietQrQuickLinkUrl,
  extractPayoutReferenceFromContent,
  generatePayoutReferenceCode,
} from '../../common/utils/transfer-content.util';
import { BillingConfig } from '../../config/billing-config.type';
import { DurableInboxService } from '../integration/durable-inbox.service';
import { PayosPayoutAdapter } from '../payments/adapters/payos-payout.adapter';
import { PayosError } from '../payos/payos.errors';
import { isValidBankLogoUrl } from '../subscription/dto/admin-bank.dto';
import {
  BankAccountVerificationService,
  normalizeBankHolderNameForComparison,
  resolveVietQrLookupCredentials,
} from './bank-account-verification.service';
import {
  formatViInteger,
  formatWithdrawalTimelineNoteVi,
  getWithdrawalActionLabelVi,
  getWithdrawalPayoutMethodLabelVi,
  getWithdrawalStatusLabelVi,
} from './withdrawal-timeline-vi.util';
import {
  CheckinRewardPolicy,
  CheckinRewardScheduleItem,
  computeCheckinReward,
  computeCheckinScheduleWindow,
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
  LuckySpinVoucherRewardDto,
} from './dto/lucky-spin.dto';
import {
  ADMIN_LUCKY_SPIN_REWARD_TYPES,
  ADMIN_LUCKY_SPIN_STATUSES,
  AdminLuckySpinConfigOverviewResponseDto,
  AdminLuckySpinConfigStatus,
  AdminLuckySpinConfigVersionDto,
  AdminLuckySpinDailyStatsItemDto,
  AdminLuckySpinRewardListResponseDto,
  AdminLuckySpinRewardMutationResponseDto,
  AdminLuckySpinRewardSlotDto,
  AdminLuckySpinRewardType,
  AdminLuckySpinRewardTypeBreakdownDto,
  AdminLuckySpinSlotBreakdownDto,
  AdminLuckySpinStatisticsResponseDto,
  CreateAdminLuckySpinRewardDto,
  CreateAdminLuckySpinWheelDto,
  DeleteAdminLuckySpinRewardQueryDto,
  DeleteAdminLuckySpinRewardResponseDto,
  DeleteAdminLuckySpinWheelResponseDto,
  GetAdminLuckySpinConfigQueryDto,
  GetAdminLuckySpinRewardsQueryDto,
  GetAdminLuckySpinStatisticsQueryDto,
  MAX_LUCKY_SPIN_DRAFT_WHEELS,
  MAX_LUCKY_SPIN_TOTAL_PROBABILITY_PCT,
  MAX_LUCKY_SPIN_WHEEL_SLOTS,
  PublishAdminLuckySpinDto,
  PublishAdminLuckySpinResponseDto,
  PutAdminLuckySpinConfigDto,
  UpdateAdminLuckySpinRewardDto,
} from './dto/admin-lucky-spin.dto';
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
  CONVERSION_FEE_TYPES,
  CONVERSION_ROUNDING_MODES,
  ConversionFeeType,
  ConversionQuoteResponseDto,
  ConversionQuoteStatus,
  ConversionRateResponseDto,
  ConversionRoundingMode,
  ConversionRuleSnapshotDto,
  CreateConversionQuoteDto,
  NON_CASHOUT_PROMO_SOURCES,
} from './dto/coin-conversion.dto';
import {
  ADMIN_REFERRAL_ELIGIBLE_STAGES,
  AdminCoinConversionRuleItemDto,
  AdminCoinConversionRuleListResponseDto,
  AdminCoinSettingsResponseDto,
  AdminCoinSettingsVersionDto,
  AdminReferralEligibleStage,
  AdminSettingsVersionStatus,
  AdminWithdrawalSettingsResponseDto,
  AdminWithdrawalSettingsVersionDto,
  APPROVED_ELIGIBLE_WITHDRAWABLE_SOURCES,
  CreateAdminCoinConversionRuleDto,
  FORBIDDEN_PROMO_WITHDRAWABLE_SOURCES,
  PutAdminCoinSettingsDto,
  PutAdminWithdrawalSettingsDto,
} from './dto/admin-coin-governance.dto';
import {
  BankAccountStatus,
  BankAccountVerificationReasonCode,
  BankAccountVerificationStatus,
  CreateUserBankAccountDto,
  DeleteUserBankAccountBodyDto,
  DeleteUserBankAccountResponseDto,
  ListUserBankAccountsQueryDto,
  LookupUserBankAccountDto,
  LookupUserBankAccountResponseDto,
  UserBankAccountItemDto,
  UserBankAccountListResponseDto,
  VerifyUserBankAccountBodyDto,
  VerifyUserBankAccountResponseDto,
  WalletSupportedBankItemDto,
  WalletSupportedBankListResponseDto,
  WithdrawalBankRecipientSnapshot,
} from './dto/bank-account.dto';
import {
  AdminApproveWithdrawalDto,
  AdminConfirmManualTransferDto,
  AdminListWithdrawalsQueryDto,
  AdminManualTransferInfoResponseDto,
  AdminMarkPaidWithdrawalDto,
  AdminPayoutTransactionSnapshotDto,
  AdminRejectWithdrawalDto,
  AdminStartPayoutWithdrawalDto,
  AdminWithdrawalAuditEntryDto,
  AdminWithdrawalItemDto,
  AdminWithdrawalListResponseDto,
  CreateWithdrawalRequestDto,
  ListWithdrawalsQueryDto,
  PayoutReconciliationRunResult,
  RunWithdrawalAutoRejectJobDto,
  PayosPayoutWebhookDto,
  PayosPayoutWebhookResponseDto,
  WITHDRAWAL_STATUSES,
  WithdrawalAutoRejectAlertDto,
  WithdrawalAutoRejectJobResponseDto,
  WithdrawalBankSnapshotPublicDto,
  WithdrawalItemDto,
  WithdrawalListResponseDto,
  WithdrawalPayoutMethod,
  WithdrawalStatus,
  WithdrawalTimelineEntryDto,
} from './dto/withdrawal.dto';
import {
  AdminCreateVoucherDto,
  AdminDeleteVoucherDto,
  AdminDeleteVoucherResponseDto,
  AdminImportVoucherCodesDto,
  AdminListVoucherRedemptionsQueryDto,
  AdminListVouchersQueryDto,
  AdminUpdateVoucherDto,
  AdminVoucherAuditEntryDto,
  AdminVoucherCodeImportResponseDto,
  AdminVoucherDetailDto,
  AdminVoucherItemDto,
  AdminVoucherListResponseDto,
  AdminVoucherPoolCodeItemDto,
  AdminVoucherRedemptionItemDto,
  AdminVoucherRedemptionListResponseDto,
  PublicVoucherItemDto,
  PublicVoucherListResponseDto,
  USER_VOUCHER_CHANNELS,
  USER_VOUCHER_STATUSES,
  UserGetVoucherDetailQueryDto,
  UserListMyVouchersQueryDto,
  UserListVouchersQueryDto,
  UserMyVoucherListResponseDto,
  UserOwnedVoucherItemDto,
  UserRedeemVoucherDto,
  UserRedeemVoucherResponseDto,
  UserVoucherChannel,
  UserVoucherStatus,
  VOUCHER_CODE_MODES,
  VOUCHER_POOL_CODE_STATUSES,
  VOUCHER_REDEMPTION_STATUSES,
  VOUCHER_SOURCE_TYPES,
  VOUCHER_STATUSES,
  VoucherCodeMode,
  VoucherPoolCodeStatus,
  VoucherRedemptionStatus,
  VoucherSourceType,
  VoucherStatus,
} from './dto/voucher.dto';
import {
  AdminListRewardVideosQueryDto,
  AdminRewardVideoListResponseDto,
  ClaimVideoViewSessionDto,
  ClaimVideoViewSessionResponseDto,
  CreateRewardVideoDto,
  DeleteRewardVideoResponseDto,
  GetVideoFeedQueryDto,
  PutVideoRewardSettingsDto,
  REWARD_VIDEO_STATUSES,
  RewardVideoItemDto,
  RewardVideoStatus,
  StartVideoViewSessionDto,
  StartVideoViewSessionResponseDto,
  UpdateRewardVideoDto,
  UploadRewardThumbnailResponseDto,
  UploadRewardVideoResponseDto,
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
  CloudinaryVideoService,
  LocalMediaAssetDescriptor,
  UploadedMultipartVideoFile,
} from './cloudinary/cloudinary-video.service';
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
  CoinConversionQuoteRow,
  CoinConversionRuleRow,
  CoinPayoutTransactionRow,
  CoinSettingsRow,
  CoinWithdrawalRequestRow,
  LegacyLedgerView,
  LuckySpinConfigRow,
  LuckySpinLogRow,
  LuckySpinRewardRow,
  ReferralCodeMappingRow,
  ReferralRewardRecordRow,
  RewardVideoRow,
  RewardVideoSessionRow,
  UserBankAccountRow,
  UserVoucherRow,
  VideoRewardSettingsRow,
  VoucherCodeRow,
  VoucherRedemptionRow,
  VoucherRow,
  WalletRepository,
  WalletSupportedBankRow,
  WithdrawalSettingsRow,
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
  nextStreakDay: number;
  nextRewardCoins: number;
  wasReset: boolean;
  windowStartDay: number;
  windowEndDay: number;
  schedule: CheckinRewardScheduleItem[];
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
export const REASON_VOUCHER_REDEEM = 'VOUCHER_REDEEM';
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

/** Số lượt nhận xu miễn phí mỗi ngày mặc định khi Admin chưa cấu hình `maxViewsPerDay`. */
const DEFAULT_VIDEO_REWARD_MAX_VIEWS_PER_DAY = 5;

interface EffectiveVideoRewardPolicy {
  version: number;
  enabled: boolean;
  coinPerView: number;
  minWatchSeconds: number;
  maxCoinPerDay: number;
  maxViewsPerDay: number;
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

/** Cấu hình mặc định 5 lượt lướt quà nhận xu lũy tiến mỗi ngày (+10 xu & +10 giây mỗi lượt). */
const DEFAULT_PRODUCT_VIEW_DAILY_CAP = 5;
const DEFAULT_PRODUCT_VIEW_BASE_COIN = 10;
const DEFAULT_PRODUCT_VIEW_COIN_STEP = 10;
const DEFAULT_PRODUCT_VIEW_BASE_SECONDS = 30;
const DEFAULT_PRODUCT_VIEW_SECONDS_STEP = 10;

interface ResolvedProductViewConfig {
  explicitMinDurationSeconds: number | null;
  explicitRewardCoin: number | null;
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
  voucherId: string | null;
  voucherCampaignCode: string | null;
  probabilityWeight: number;
  normalizedProbabilityPct: number;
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
    @Optional()
    private readonly durableInbox?: DurableInboxService,
    @Optional()
    private readonly payosPayoutAdapter?: PayosPayoutAdapter,
    @Optional()
    private readonly cloudinaryVideoService?: CloudinaryVideoService,
    @Optional()
    private readonly bankAccountVerificationService?: BankAccountVerificationService,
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
    let manager = this.dataSource.manager;
    const today = toCalendarDate(now);
    let wallet = await this.walletRepository.findWallet(manager, userId);
    if (!wallet) {
      const freeBonusCoins =
        await this.walletRepository.findFreePlanBonusCoins(manager);
      if (freeBonusCoins > 0) {
        await this.inTransaction(async (txManager) => {
          await this.coinLedger.lockWallet(txManager, userId);
        });
        manager = this.dataSource.manager;
        wallet = await this.walletRepository.findWallet(manager, userId);
      }
    }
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
   * [SERVICE] Trong danh sách userId, những ai đã điểm danh hôm nay (Asia/Ho_Chi_Minh).
   * Dùng cho SVC-4 chỉ nhắc điểm danh người dùng chưa điểm danh. Thuần đọc.
   */
  async getCheckedInUserIdsToday(
    userIds: number[],
    now: Date = new Date(),
  ): Promise<{ date: string; checkedInUserIds: number[] }> {
    const date = toCalendarDate(now);
    const uniqueIds = [...new Set(userIds)];
    const checkedInUserIds = await this.walletRepository.findCheckedInUserIds(
      this.dataSource.manager,
      uniqueIds,
      date,
    );
    return { date, checkedInUserIds };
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

    const checkinGovernance = await this.resolveEffectiveCheckinPolicy(
      manager,
      now,
    );
    const policy = checkinGovernance.policy;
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

    const scheduleWindow = computeCheckinScheduleWindow(policy, {
      currentStreak,
      nextStreakDay,
      todayCheckedIn,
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
        tierDays: policy.tierDays,
        tierStepCoins: policy.tierStepCoins,
        milestoneStreakDays: policy.milestoneStreakDays,
        milestoneCoins: policy.milestoneCoins,
        windowStartDay: scheduleWindow.windowStartDay,
        windowEndDay: scheduleWindow.windowEndDay,
        schedule: scheduleWindow.schedule,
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

      const checkinGovernance = await this.resolveEffectiveCheckinPolicy(
        manager,
        now,
      );
      if (!checkinGovernance.enabled) {
        throw new ForbiddenException({
          errorCode: 'CHECKIN_TEMP_DISABLED',
          message:
            'Tính năng điểm danh nhận thưởng hàng ngày hiện đang tạm dừng theo cấu hình quản trị.',
        });
      }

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

      const { nextStreak: currentStreak, wasReset } = computeNextCheckinStreak(
        wallet.lastCheckinDate,
        wallet.currentStreak,
        today,
      );
      const earned = computeCheckinReward(
        currentStreak,
        checkinGovernance.policy,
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

      const nextStreakDay = currentStreak + 1;
      const nextRewardCoins = computeCheckinReward(
        nextStreakDay,
        checkinGovernance.policy,
      );
      const scheduleWindow = computeCheckinScheduleWindow(
        checkinGovernance.policy,
        {
          currentStreak,
          nextStreakDay,
          todayCheckedIn: true,
        },
      );

      return {
        userId,
        coinsEarned: earned,
        currentStreak,
        nextStreakDay,
        nextRewardCoins,
        wasReset,
        windowStartDay: scheduleWindow.windowStartDay,
        windowEndDay: scheduleWindow.windowEndDay,
        schedule: scheduleWindow.schedule,
        coinBalance: result.balanceAfter,
        ledger: toLegacyLedger(result),
      };
    });
  }

  async deductCoins(dto: WalletDeductDto): Promise<DeductResult> {
    if (
      typeof dto.reasonCode === 'string' &&
      dto.reasonCode.trim().toUpperCase().includes('VIDEO')
    ) {
      throw new ForbiddenException({
        errorCode: 'PAID_VIDEO_WATCH_FORBIDDEN',
        message:
          'Xem video hoàn toàn miễn phí — người dùng không được phép dùng Gift Coin để xem video hoặc mua thêm lượt nhận xu video.',
      });
    }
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
      await this.durableInbox?.recordQuarantinedInboundEvent({
        queueChannel: 'EVENT_CONSUMER',
        source: 'USER_SERVICE_RECIPIENT',
        messageId: dto.idempotencyKey,
        messageType: 'RECIPIENT_PROFILE_COMPLETED',
        payload: {
          userId: dto.userId,
          recipientId: dto.recipientId,
          idempotencyKey: dto.idempotencyKey,
          simulatePoisonMessage: true,
        },
        errorCode: 'POISON_MESSAGE_ROUTED_TO_DLQ',
        errorMessage:
          'Poison message quarantined into persistent billing_failed_event_queue',
        failureCategory: 'POISON_MESSAGE',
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
        await this.durableInbox?.recordProcessedInTransaction(manager, {
          source: 'USER_SERVICE_RECIPIENT',
          messageId: dto.idempotencyKey,
          messageType: 'RECIPIENT_PROFILE_COMPLETED',
          payload: {
            userId: dto.userId,
            recipientId: dto.recipientId,
            idempotencyKey: dto.idempotencyKey,
          },
          replayed: true,
        });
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
        await this.durableInbox?.recordProcessedInTransaction(manager, {
          source: 'USER_SERVICE_RECIPIENT',
          messageId: dto.idempotencyKey,
          messageType: 'RECIPIENT_PROFILE_COMPLETED',
          payload: {
            userId: dto.userId,
            recipientId: dto.recipientId,
            idempotencyKey: dto.idempotencyKey,
          },
          replayed: true,
        });
        return {
          status: 'IGNORED_DUPLICATE_IDEMPOTENT',
          ledgerId: existingForPair.ledgerId,
          balanceAfter: existingForPair.balanceAfter,
        };
      }

      const result = await this.coinLedger.applyCoinChange(manager, command);
      await this.durableInbox?.recordProcessedInTransaction(manager, {
        source: 'USER_SERVICE_RECIPIENT',
        messageId: dto.idempotencyKey,
        messageType: 'RECIPIENT_PROFILE_COMPLETED',
        payload: {
          userId: dto.userId,
          recipientId: dto.recipientId,
          idempotencyKey: dto.idempotencyKey,
        },
        replayed: result.replayed,
      });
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

      if (mode !== 'FREE') {
        throw new ForbiddenException({
          errorCode: 'PAID_SPIN_POLICY_NOT_ENABLED',
          message:
            'Vòng quay may mắn chỉ cho phép quay bằng lượt miễn phí theo gói đăng ký; không cho phép dùng xu để quay.',
        });
      }

      const resolved = await this.resolvePublishedLuckySpinConfig(manager);
      const quota = await this.walletRepository.getLuckySpinDailyQuotaStats(
        manager,
        dto.userId,
        today,
      );
      const totalFreeSpinsToday =
        quota.baseDailyFreeSpins + quota.extraFreeSpinsWonToday;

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

      const winningSlot = this.pickWeightedSlot(resolved.slots);
      let matchedVoucherCampaign: VoucherRow | null = null;
      if (winningSlot.rewardType === 'VOUCHER') {
        const campaignOrId = (
          winningSlot.voucherId ??
          winningSlot.voucherCampaignCode ??
          ''
        ).trim();
        if (campaignOrId.length > 0) {
          matchedVoucherCampaign =
            await this.walletRepository.findVoucherByCampaignCodeOrIdForUpdate(
              manager,
              campaignOrId,
            );
        }
        if (
          !matchedVoucherCampaign &&
          process.env.BILLING_VOUCHER_REWARD_ENABLED !== 'true'
        ) {
          throw new UnprocessableEntityException({
            errorCode: 'VOUCHER_REWARD_MODULE_NOT_READY',
            message:
              'Ô thưởng Voucher chưa khả dụng khi phân hệ Voucher chưa kích hoạt; lượt quay chưa bị trừ lượt hay trừ Coin.',
          });
        }
      }

      const spinOperationKey =
        normalizedIdempotencyKey ??
        `spin:${dto.userId}:${today}:${mode}:${randomUUID()}`;

      const paidCostCoin = 0;
      const debitLedgerId: string | null = null;

      let coinsWon = 0;
      let extraSpinsWon = 0;
      let rewardLedgerId: string | null = null;
      let voucherReward: LuckySpinVoucherRewardDto | null = null;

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
      } else if (winningSlot.rewardType === 'VOUCHER') {
        voucherReward = await this.issueLuckySpinVoucherRewardAtomically(
          manager,
          {
            userId: dto.userId,
            slot: winningSlot,
            spinOperationKey,
            lockedVoucher: matchedVoucherCampaign,
          },
        );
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
            ...(voucherReward ? { voucherReward } : {}),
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
      const updatedUsedFreeSpins = quota.usedFreeSpinsToday + 1;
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
        ...(voucherReward ? { voucherReward } : {}),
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
    const now = new Date();
    const configRow = await this.walletRepository.findPublishedLuckySpinConfig(
      manager,
      now,
    );
    if (!configRow) {
      const allConfigsIncludingDeleted =
        await this.walletRepository.findAllLuckySpinConfigs(
          manager,
          false,
          true,
        );
      if (allConfigsIncludingDeleted.length > 0) {
        throw new UnprocessableEntityException({
          errorCode: 'LUCKY_SPIN_CONFIG_INVALID_WEIGHTS',
          message: 'Hiện chưa có vòng quay may mắn nào đang xuất bản.',
        });
      }
    }
    const configVersion = Number(configRow?.version ?? 1);
    const rewardRows = await this.walletRepository.findActiveLuckySpinRewards(
      manager,
      configVersion,
    );
    const snapshotRows: LuckySpinRewardRow[] =
      rewardRows.length === 0 &&
      configRow &&
      Array.isArray(configRow.slots_snapshot) &&
      configRow.slots_snapshot.length > 0
        ? (configRow.slots_snapshot as Array<Record<string, unknown>>).map(
            (item, idx) => ({
              id: Number(item.slotId ?? item.id ?? idx + 1),
              config_version: configVersion,
              name: String(item.name ?? item.label ?? 'Ô thưởng'),
              reward_type: String(
                item.rewardType ?? item.reward_type ?? 'COIN',
              ),
              coin_amount: Number(item.coinAmount ?? item.coin_amount ?? 0),
              extra_spins: Number(item.extraSpins ?? item.extra_spins ?? 0),
              voucher_id:
                item.voucherId !== undefined && item.voucherId !== null
                  ? String(item.voucherId)
                  : null,
              voucher_campaign_code:
                item.voucherCampaignCode !== undefined &&
                item.voucherCampaignCode !== null
                  ? String(item.voucherCampaignCode)
                  : null,
              probability_weight: Number(
                item.probabilityWeight ?? item.probability_weight ?? 1,
              ),
              is_active: true,
            }),
          )
        : [];
    const sourceRows =
      rewardRows.length > 0
        ? rewardRows
        : snapshotRows.length > 0
          ? snapshotRows
          : configVersion === 1
            ? DEFAULT_FALLBACK_REWARD_ROWS
            : [];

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
        voucherId: row.voucher_id ?? null,
        voucherCampaignCode: row.voucher_campaign_code ?? null,
        probabilityWeight: weight,
        normalizedProbabilityPct: 0,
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

    const publicBasisPoints = this.computeNormalizedBasisPoints(
      slots.map((s) => s.probabilityWeight),
    );
    for (let idx = 0; idx < slots.length; idx += 1) {
      slots[idx].normalizedProbabilityPct = publicBasisPoints[idx] / 100;
    }

    const coinSettingsOverride =
      await this.resolveEffectiveAdminCoinSettingsOverride(manager, now);
    const isAdminPublishedSpinConfig =
      Boolean(configRow) &&
      (configVersion > 1 ||
        (configRow?.published_by_admin_id !== null &&
          configRow?.published_by_admin_id !== undefined));
    const spinConfigPublishedMs = configRow?.published_at
      ? new Date(configRow.published_at).getTime()
      : configRow?.effective_at
        ? new Date(configRow.effective_at).getTime()
        : 0;
    const coinOverrideEffectiveMs = coinSettingsOverride?.effective_at
      ? new Date(coinSettingsOverride.effective_at).getTime()
      : 0;
    const useCoinSettingsOverride =
      Boolean(coinSettingsOverride) &&
      (!isAdminPublishedSpinConfig ||
        coinOverrideEffectiveMs > spinConfigPublishedMs);

    const freeSpinEnabled =
      useCoinSettingsOverride && coinSettingsOverride
        ? Boolean(coinSettingsOverride.lucky_spin_free_enabled)
        : (configRow?.free_spin_enabled ?? true);
    // Nghiêm cấm quay bằng xu: chỉ cho phép quay bằng lượt miễn phí theo Gói đăng ký
    const paidSpinEnabled = false;
    const paidSpinCostCoin = 20;
    const dailyPaidSpinLimit = 0;
    const weightsExposed =
      Boolean(configRow?.expose_weights_publicly ?? false) ||
      process.env.BILLING_LUCKY_SPIN_EXPOSE_WEIGHTS === 'true';

    return {
      configVersion,
      name: configRow?.name ?? 'Vòng quay may mắn GiftMatch v1',
      status: 'PUBLISHED',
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
      dto.normalizedProbabilityPct = slot.normalizedProbabilityPct;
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
    const snapshotVoucherReward =
      log.reward_snapshot &&
      typeof log.reward_snapshot.voucherReward === 'object' &&
      log.reward_snapshot.voucherReward !== null
        ? (log.reward_snapshot.voucherReward as LuckySpinVoucherRewardDto)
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
      ...(snapshotVoucherReward
        ? { voucherReward: snapshotVoucherReward }
        : {}),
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

      const tier = this.resolveProductViewTier(cfg, quota.rewardedTodayCount);
      const expiresAt = new Date(
        now.getTime() + tier.sessionTtlSeconds * 1000,
      ).toISOString();

      return {
        sessionId,
        userId,
        productId: dto.productId,
        viewDate,
        startedAt: now.toISOString(),
        expiresAt,
        minDurationSeconds: tier.minDurationSeconds,
        rewardCoin: tier.rewardCoin,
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

      if (session.is_rewarded) {
        const replayLedger = await this.coinLedger.findByIdempotencyKey(
          manager,
          canonicalLedgerKey,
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
          rewardCoin: replayLedger?.amount ?? DEFAULT_PRODUCT_VIEW_BASE_COIN,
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

      const quota = await this.walletRepository.getProductViewDailyQuotaStats(
        manager,
        userId,
        productId,
        viewDate,
      );
      const tier = this.resolveProductViewTier(cfg, quota.rewardedTodayCount);

      const now = new Date();
      const elapsedSeconds = Math.floor(
        (now.getTime() - startedAt.getTime()) / 1000,
      );

      if (elapsedSeconds < tier.minDurationSeconds) {
        throw new UnprocessableEntityException({
          errorCode: 'VIEW_DURATION_TOO_SHORT',
          message: `Thời gian lướt quà (${Math.max(0, elapsedSeconds)}s) chưa đạt tối thiểu ${tier.minDurationSeconds}s.`,
          elapsedSeconds: Math.max(0, elapsedSeconds),
          minDurationSeconds: tier.minDurationSeconds,
        });
      }

      if (elapsedSeconds > tier.sessionTtlSeconds) {
        throw new ConflictException({
          errorCode: 'VIEW_SESSION_EXPIRED',
          message: 'Phiên lướt quà đã hết hạn.',
          elapsedSeconds,
          maxSessionTtlSeconds: tier.sessionTtlSeconds,
        });
      }

      if (quota.rewardedTodayCount >= cfg.dailyRewardCap) {
        throw new ForbiddenException({
          errorCode: 'DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED',
          message: `Bạn đã đạt giới hạn lướt quà nhận xu tối đa trong ngày (${cfg.dailyRewardCap} lần/ngày).`,
          dailyRewardCap: cfg.dailyRewardCap,
          rewardedTodayCount: quota.rewardedTodayCount,
          remainingDailyRewards: 0,
        });
      }

      await this.verifyCatalogProductIfRequired(productId, cfg);

      const marked = await this.walletRepository.markProductViewSessionRewarded(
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

      const ledgerCommand = {
        userId,
        amount: tier.rewardCoin,
        reasonCode: REASON_PRODUCT_VIEW_REWARD,
        refType: 'PRODUCT_VIEW_SESSION',
        refId: session.id,
        idempotencyKey: canonicalLedgerKey,
        description: `Thưởng lướt quà lượt ${quota.rewardedTodayCount + 1}/${cfg.dailyRewardCap}`,
      };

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
        rewardCoin: tier.rewardCoin,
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
    const rawEnabled = (process.env.BILLING_PRODUCT_VIEW_REWARD_ENABLED ?? '')
      .trim()
      .toLowerCase();

    if (rawEnabled === 'false' || rawEnabled === '0') {
      throw new ForbiddenException({
        errorCode: 'PRODUCT_VIEW_REWARD_POLICY_NOT_ENABLED',
        message: 'Tính năng lướt quà nhận xu hiện đang tạm dừng.',
      });
    }

    const rawMinSeconds = process.env.BILLING_PRODUCT_VIEW_MIN_SECONDS?.trim();
    const explicitMinDurationSeconds =
      rawMinSeconds && rawMinSeconds.length > 0
        ? Math.max(1, Number(rawMinSeconds))
        : null;

    const rawRewardCoin = process.env.BILLING_PRODUCT_VIEW_REWARD_COIN?.trim();
    const explicitRewardCoin =
      rawRewardCoin && rawRewardCoin.length > 0
        ? Math.max(1, Number(rawRewardCoin))
        : null;

    const dailyRewardCap = Math.max(
      1,
      Number(
        process.env.BILLING_PRODUCT_VIEW_DAILY_CAP ??
          DEFAULT_PRODUCT_VIEW_DAILY_CAP,
      ),
    );
    const sessionTtlSeconds = Math.max(
      90,
      Number(process.env.BILLING_PRODUCT_VIEW_SESSION_TTL_SECONDS ?? 1800),
    );
    const verifyCatalogProduct =
      process.env.BILLING_PRODUCT_VIEW_VERIFY_CATALOG === 'true';
    const isProvisionalPolicy =
      process.env.BILLING_PRODUCT_VIEW_POLICY_LOCKED !== 'true';

    return {
      explicitMinDurationSeconds,
      explicitRewardCoin,
      dailyRewardCap,
      sessionTtlSeconds,
      verifyCatalogProduct,
      isProvisionalPolicy,
    };
  }

  /**
   * Tính mức xu thưởng và thời lượng tương tác tối thiểu cho lượt lướt quà thứ `rewardedTodayCount + 1` trong ngày:
   * - Mặc định 5 lượt/ngày, lượt 1: 30s / +10 xu, mỗi lượt tiếp theo +10s và +10 xu (10 -> 20 -> 30 -> 40 -> 50 xu; 30s -> 40s -> 50s -> 60s -> 70s).
   */
  private resolveProductViewTier(
    cfg: ResolvedProductViewConfig,
    rewardedTodayCount: number,
  ): {
    minDurationSeconds: number;
    rewardCoin: number;
    sessionTtlSeconds: number;
  } {
    const turnIndex = Math.min(
      Math.max(0, rewardedTodayCount),
      Math.max(0, cfg.dailyRewardCap - 1),
    );
    const minDurationSeconds =
      cfg.explicitMinDurationSeconds ??
      DEFAULT_PRODUCT_VIEW_BASE_SECONDS +
        turnIndex * DEFAULT_PRODUCT_VIEW_SECONDS_STEP;
    const rewardCoin =
      cfg.explicitRewardCoin ??
      DEFAULT_PRODUCT_VIEW_BASE_COIN +
        turnIndex * DEFAULT_PRODUCT_VIEW_COIN_STEP;
    const sessionTtlSeconds = Math.max(
      minDurationSeconds + 10,
      cfg.sessionTtlSeconds,
    );

    return {
      minDurationSeconds,
      rewardCoin,
      sessionTtlSeconds,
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
   * M10 (Admin): Tải tệp video nhận thưởng lên Cloudinary, kiểm tra định dạng/dung lượng và trả về metadata sẵn sàng gắn vào `POST /api/v1/admin/reward-videos`.
   */
  async uploadAdminRewardVideo(
    adminUserId: number,
    file?: UploadedMultipartVideoFile,
  ): Promise<UploadRewardVideoResponseDto> {
    this.validateAdminActorId(adminUserId);
    if (!this.cloudinaryVideoService) {
      throw new ServiceUnavailableException({
        errorCode: 'CLOUDINARY_NOT_CONFIGURED',
        message: 'Dịch vụ Cloudinary upload chưa được cấu hình.',
      });
    }
    return this.cloudinaryVideoService.uploadRewardVideo(file);
  }

  /**
   * M10 (Admin): Tải tệp ảnh bìa (thumbnail) cho video nhận thưởng lên Cloudinary hoặc Local fallback.
   */
  async uploadAdminRewardThumbnail(
    adminUserId: number,
    file?: UploadedMultipartVideoFile,
  ): Promise<UploadRewardThumbnailResponseDto> {
    this.validateAdminActorId(adminUserId);
    if (!this.cloudinaryVideoService) {
      throw new ServiceUnavailableException({
        errorCode: 'CLOUDINARY_NOT_CONFIGURED',
        message: 'Dịch vụ Cloudinary upload chưa được cấu hình.',
      });
    }
    return this.cloudinaryVideoService.uploadRewardThumbnail(file);
  }

  /**
   * M10 (Public): Phân giải tệp video / ảnh bìa local fallback trên ổ đĩa để phát trực tuyến.
   */
  async resolveLocalRewardMedia(
    assetName: string,
  ): Promise<LocalMediaAssetDescriptor> {
    if (!this.cloudinaryVideoService) {
      throw new NotFoundException({
        errorCode: 'MEDIA_ASSET_NOT_FOUND',
        message: 'Không tìm thấy tệp media yêu cầu.',
      });
    }
    return this.cloudinaryVideoService.resolveLocalMediaAsset(assetName);
  }

  async resolveLocalWithdrawalBill(
    assetName: string,
  ): Promise<LocalMediaAssetDescriptor> {
    if (!this.cloudinaryVideoService) {
      throw new NotFoundException({
        errorCode: 'MEDIA_ASSET_NOT_FOUND',
        message: 'Không tìm thấy tệp ảnh hóa đơn yêu cầu.',
      });
    }
    return this.cloudinaryVideoService.resolveLocalWithdrawalBillAsset(
      assetName,
    );
  }

  private async ensureLocalRewardMediaConstraintsIfNeeded(
    urls: Array<string | undefined>,
  ): Promise<void> {
    const usesLocalMedia = urls.some(
      (u) => typeof u === 'string' && u.includes('/api/v1/videos/media/rv_'),
    );
    if (!usesLocalMedia) {
      return;
    }
    try {
      await this.dataSource.manager.query(
        'ALTER TABLE reward_video DROP CONSTRAINT IF EXISTS chk_reward_video_url_https',
      );
      await this.dataSource.manager.query(`
        ALTER TABLE reward_video
          ADD CONSTRAINT chk_reward_video_url_https
            CHECK (
              video_url ~ '^https://'
              OR video_url ~ '^https?://(localhost|127\\.0\\.0\\.1)(:[0-9]+)?/api/v1/videos/media/rv_(vid|thumb)_[A-Za-z0-9_-]+\\.(mp4|webm|mov|jpg|jpeg|png|webp|svg)$'
              OR video_url ~ '^/api/v1/videos/media/rv_(vid|thumb)_[A-Za-z0-9_-]+\\.(mp4|webm|mov|jpg|jpeg|png|webp|svg)$'
            )
      `);
      await this.dataSource.manager.query(
        'ALTER TABLE reward_video DROP CONSTRAINT IF EXISTS chk_reward_video_thumbnail_https',
      );
      await this.dataSource.manager.query(`
        ALTER TABLE reward_video
          ADD CONSTRAINT chk_reward_video_thumbnail_https
            CHECK (
              thumbnail_url IS NULL
              OR thumbnail_url ~ '^https://'
              OR thumbnail_url ~ '^https?://(localhost|127\\.0\\.0\\.1)(:[0-9]+)?/api/v1/videos/media/rv_(vid|thumb)_[A-Za-z0-9_-]+\\.(mp4|webm|mov|jpg|jpeg|png|webp|svg)$'
              OR thumbnail_url ~ '^/api/v1/videos/media/rv_(vid|thumb)_[A-Za-z0-9_-]+\\.(mp4|webm|mov|jpg|jpeg|png|webp|svg)$'
            )
      `);
    } catch {
      // Bỏ qua an toàn trên môi trường in-memory mock DataSource không chạy DDL ALTER TABLE.
    }
  }

  /**
   * M10 (Admin): Tạo mới metadata video thưởng (`9:16`, `durationSeconds > 0`, URL HTTPS trong allowlist, `rewardCoin` riêng tùy chọn).
   */
  async createAdminRewardVideo(
    adminUserId: number,
    dto: CreateRewardVideoDto,
  ): Promise<RewardVideoItemDto> {
    const aspectRatio = this.normalizeRewardVideoAspectRatio(
      dto.aspectRatio ?? '9:16',
    );

    const durationSeconds = Number(dto.durationSeconds);
    if (!Number.isInteger(durationSeconds) || durationSeconds <= 0) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_VIDEO_DURATION',
        message: 'Thời lượng video thưởng phải là số nguyên lớn hơn 0 giây.',
      });
    }

    let rewardCoin: number | null = null;
    if (dto.rewardCoin !== undefined && dto.rewardCoin !== null) {
      const parsedCoin = Number(dto.rewardCoin);
      if (
        !Number.isInteger(parsedCoin) ||
        parsedCoin < 1 ||
        parsedCoin > 100000
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_VIDEO_REWARD_COIN',
          message:
            'Số xu thưởng của video (rewardCoin) phải là số nguyên dương từ 1 đến 100000.',
        });
      }
      rewardCoin = parsedCoin;
    }

    const cloudinaryPublicId =
      typeof dto.cloudinaryPublicId === 'string' &&
      dto.cloudinaryPublicId.trim().length > 0
        ? dto.cloudinaryPublicId.trim().slice(0, 255)
        : null;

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
    await this.ensureLocalRewardMediaConstraintsIfNeeded([
      safeVideoUrl,
      safeThumbnailUrl,
    ]);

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
        aspectRatio,
        displayOrder,
        rewardCoin,
        cloudinaryPublicId,
        status,
        adminUserId,
        publishedAt,
        pausedAt,
        unpublishedAt,
        auditMetadata: {
          createdByAdminId: adminUserId,
          createdAt: now.toISOString(),
          rewardCoin,
          cloudinaryPublicId,
          history: [
            {
              action: 'CREATED',
              version: 1,
              status,
              rewardCoin,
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
   * M10 (Admin): Cập nhật metadata/trạng thái/số xu video thưởng (`PUBLISHED` / `PAUSED` / `UNPUBLISHED` / `ARCHIVED`),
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

    const nextAspectRatio =
      dto.aspectRatio !== undefined
        ? this.normalizeRewardVideoAspectRatio(dto.aspectRatio)
        : null;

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

    if (dto.rewardCoin !== undefined && dto.rewardCoin !== null) {
      const parsedCoin = Number(dto.rewardCoin);
      if (
        !Number.isInteger(parsedCoin) ||
        parsedCoin < 1 ||
        parsedCoin > 100000
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_VIDEO_REWARD_COIN',
          message:
            'Số xu thưởng của video (rewardCoin) phải là số nguyên dương từ 1 đến 100000 (hoặc null để dùng mặc định).',
        });
      }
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

    await this.ensureLocalRewardMediaConstraintsIfNeeded([
      nextSafeVideoUrl,
      nextSafeThumbnailUrl,
    ]);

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

      const existingRewardCoin =
        existing.reward_coin !== null && existing.reward_coin !== undefined
          ? Number(existing.reward_coin)
          : null;
      const nextRewardCoin =
        dto.rewardCoin !== undefined
          ? dto.rewardCoin === null
            ? null
            : Number(dto.rewardCoin)
          : existingRewardCoin;

      const nextCloudinaryPublicId =
        dto.cloudinaryPublicId !== undefined
          ? typeof dto.cloudinaryPublicId === 'string' &&
            dto.cloudinaryPublicId.trim().length > 0
            ? dto.cloudinaryPublicId.trim().slice(0, 255)
            : null
          : (existing.cloudinary_public_id ?? null);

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
        aspectRatio: nextAspectRatio ?? existing.aspect_ratio ?? '9:16',
        displayOrder:
          dto.displayOrder !== undefined
            ? Math.max(0, Number(dto.displayOrder))
            : Number(existing.display_order ?? 0),
        rewardCoin: nextRewardCoin,
        cloudinaryPublicId: nextCloudinaryPublicId,
        status: nextStatus,
        adminUserId,
        publishedAt: nextPublishedAt,
        pausedAt: nextPausedAt,
        unpublishedAt: nextUnpublishedAt,
        auditMetadata: {
          ...prevAudit,
          lastUpdatedByAdminId: adminUserId,
          lastUpdatedAt: now.toISOString(),
          rewardCoin: nextRewardCoin,
          cloudinaryPublicId: nextCloudinaryPublicId,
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
              rewardCoin: nextRewardCoin,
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
   * M10 (Admin): Xóa video thưởng (`DELETE /api/v1/admin/reward-videos/:videoId`):
   * - Nếu đã có phiên xem (`sessionCount > 0`): soft-delete `deleted_at` + chuyển `UNPUBLISHED` để bảo toàn đối soát lịch sử.
   * - Nếu chưa có phiên xem nào (`sessionCount === 0`): xóa cứng bản ghi và dọn tài nguyên trên Cloudinary (nếu có `cloudinary_public_id`).
   */
  async deleteAdminRewardVideo(
    adminUserId: number,
    videoId: string,
  ): Promise<DeleteRewardVideoResponseDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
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

    const txOutcome = await this.dataSource.transaction(async (manager) => {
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

      const sessionCount =
        await this.walletRepository.countRewardVideoSessionsForVideo(
          manager,
          normalizedId,
        );
      const now = new Date();
      const cloudinaryPublicId =
        typeof existing.cloudinary_public_id === 'string' &&
        existing.cloudinary_public_id.trim().length > 0
          ? existing.cloudinary_public_id.trim()
          : null;

      if (sessionCount > 0) {
        const prevAudit =
          existing.audit_metadata && typeof existing.audit_metadata === 'object'
            ? existing.audit_metadata
            : {};
        const prevHistory = Array.isArray(prevAudit.history)
          ? prevAudit.history
          : [];

        await this.walletRepository.softDeleteRewardVideo(manager, {
          id: normalizedId,
          adminUserId: normalizedAdminId,
          auditMetadata: {
            ...prevAudit,
            deletedByAdminId: normalizedAdminId,
            deletedAt: now.toISOString(),
            history: [
              ...prevHistory.slice(-19),
              {
                action: 'SOFT_DELETED',
                previousStatus: existing.status,
                status: 'UNPUBLISHED',
                sessionCount,
                byAdminId: normalizedAdminId,
                at: now.toISOString(),
              },
            ],
          },
          now,
        });

        await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
          adminUserId: normalizedAdminId,
          action: 'SOFT_DELETE_REWARD_VIDEO',
          entityType: 'REWARD_VIDEO',
          entityId: normalizedId,
          beforeData: {
            title: existing.title,
            status: existing.status,
            rewardCoin: existing.reward_coin ?? null,
          },
          afterData: {
            deletionMode: 'SOFT_DELETED',
            status: 'UNPUBLISHED',
            deletedAt: now.toISOString(),
          },
          metadata: {
            sessionCount,
          },
          now,
        });

        return {
          deletionMode: 'SOFT_DELETED' as const,
          sessionCount,
          cloudinaryPublicId: null,
          deletedAt: now.toISOString(),
        };
      }

      const deleted = await this.walletRepository.hardDeleteRewardVideo(
        manager,
        normalizedId,
      );
      if (!deleted) {
        throw new ConflictException({
          errorCode: 'REWARD_VIDEO_VERSION_CONFLICT',
          message:
            'Video vừa phát sinh phiên xem đồng thời; vui lòng thử xóa lại.',
        });
      }

      await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
        adminUserId: normalizedAdminId,
        action: 'DELETE_REWARD_VIDEO',
        entityType: 'REWARD_VIDEO',
        entityId: normalizedId,
        beforeData: {
          title: existing.title,
          status: existing.status,
          rewardCoin: existing.reward_coin ?? null,
          cloudinaryPublicId,
        },
        afterData: {
          deletionMode: 'HARD_DELETED',
          deletedAt: now.toISOString(),
        },
        metadata: {
          sessionCount: 0,
        },
        now,
      });

      return {
        deletionMode: 'HARD_DELETED' as const,
        sessionCount: 0,
        cloudinaryPublicId,
        deletedAt: now.toISOString(),
      };
    });

    let cloudinaryDestroyed = false;
    if (
      txOutcome.deletionMode === 'HARD_DELETED' &&
      txOutcome.cloudinaryPublicId &&
      this.cloudinaryVideoService
    ) {
      cloudinaryDestroyed = await this.cloudinaryVideoService.destroyVideo(
        txOutcome.cloudinaryPublicId,
      );
    }

    return {
      videoId: normalizedId,
      deletionMode: txOutcome.deletionMode,
      sessionCount: txOutcome.sessionCount,
      cloudinaryDestroyed,
      deletedAt: txOutcome.deletedAt,
    };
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
          maxViewsPerDay: DEFAULT_VIDEO_REWARD_MAX_VIEWS_PER_DAY,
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
    const normalizedAdminId = this.validateAdminActorId(adminUserId);

    const rawExpectedVersion: unknown = dto.expectedVersion;
    let expectedVersion: number | undefined;
    if (rawExpectedVersion === undefined || rawExpectedVersion === null) {
      if (
        process.env.BILLING_STRICT_VIDEO_SETTINGS_EXPECTED_VERSION === 'true'
      ) {
        throw new BadRequestException({
          errorCode: 'EXPECTED_VERSION_REQUIRED',
          message:
            'expectedVersion là bắt buộc để chống ghi đè cấu hình video reward.',
        });
      }
    } else if (
      typeof rawExpectedVersion !== 'number' ||
      !Number.isSafeInteger(rawExpectedVersion) ||
      rawExpectedVersion < 1
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_EXPECTED_VERSION',
        message: 'expectedVersion phải là số nguyên dương (>= 1).',
      });
    } else {
      expectedVersion = rawExpectedVersion;
    }

    // Các trường cũ (coinPerView / minWatchSeconds / maxCoinPerDay) không còn được Admin cấu hình:
    // - Số xu mỗi lượt lấy theo `rewardCoin` riêng của từng video.
    // - Thời lượng bắt buộc xem lấy theo độ dài video gốc (`durationSeconds`).
    // - Không còn trần xu/ngày; hạn mức ngày chỉ tính theo số lượt nhận xu miễn phí (`maxViewsPerDay`).
    // Nếu client cũ vẫn gửi thì chỉ kiểm tra kiểu dữ liệu và lưu lại để tương thích ngược.
    const legacyFieldInvalid = (
      raw: unknown,
      min: number,
      max: number,
    ): boolean =>
      raw !== undefined &&
      raw !== null &&
      (typeof raw !== 'number' ||
        !Number.isSafeInteger(raw) ||
        raw < min ||
        raw > max);
    if (
      legacyFieldInvalid(dto.coinPerView, 1, 10000) ||
      legacyFieldInvalid(dto.minWatchSeconds, 1, 3600) ||
      legacyFieldInvalid(dto.maxCoinPerDay, 1, 100000)
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_VIDEO_REWARD_SETTINGS',
        message:
          'coinPerView (1..10000), minWatchSeconds (1..3600) và maxCoinPerDay (1..100000) nếu gửi lên phải là số nguyên dương nằm trong biên cho phép.',
      });
    }
    const legacyCoinPerView =
      typeof dto.coinPerView === 'number' ? dto.coinPerView : undefined;
    const legacyMinWatchSeconds =
      typeof dto.minWatchSeconds === 'number' ? dto.minWatchSeconds : undefined;
    const legacyMaxCoinPerDay =
      typeof dto.maxCoinPerDay === 'number' ? dto.maxCoinPerDay : undefined;

    const rawMaxViewsPerDay: unknown = dto.maxViewsPerDay;
    let explicitMaxViewsPerDay: number | null | undefined;
    if (rawMaxViewsPerDay === null) {
      explicitMaxViewsPerDay = null;
    } else if (rawMaxViewsPerDay !== undefined) {
      if (
        typeof rawMaxViewsPerDay !== 'number' ||
        !Number.isSafeInteger(rawMaxViewsPerDay) ||
        rawMaxViewsPerDay < 1 ||
        rawMaxViewsPerDay > 1000
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_VIDEO_REWARD_SETTINGS',
          message:
            'maxViewsPerDay (số lượt nhận xu miễn phí tối đa mỗi ngày) phải là số nguyên dương từ 1 đến 1000 hoặc null.',
        });
      }
      explicitMaxViewsPerDay = rawMaxViewsPerDay;
    }

    const now = new Date();
    let effectiveAt = now;
    const rawEffectiveAt: unknown = dto.effectiveAt;
    if (rawEffectiveAt !== undefined && rawEffectiveAt !== null) {
      if (
        typeof rawEffectiveAt !== 'string' ||
        rawEffectiveAt.trim().length === 0
      ) {
        throw new BadRequestException({
          errorCode: 'INVALID_EFFECTIVE_AT',
          message: 'effectiveAt phải là chuỗi thời gian ISO-8601 hợp lệ.',
        });
      }
      const parsed = new Date(rawEffectiveAt.trim());
      if (Number.isNaN(parsed.getTime())) {
        throw new BadRequestException({
          errorCode: 'INVALID_EFFECTIVE_AT',
          message: 'effectiveAt phải là chuỗi thời gian ISO-8601 hợp lệ.',
        });
      }
      effectiveAt = parsed;
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        const currentActive =
          await this.walletRepository.findActiveVideoRewardSettings(
            manager,
            true,
          );
        const historyBefore =
          await this.walletRepository.findVideoRewardSettingsHistory(
            manager,
            20,
          );
        const currentVersion = currentActive
          ? Number(currentActive.version)
          : 0;
        const maxHistoryVersion = historyBefore.reduce(
          (maxVer, row) => Math.max(maxVer, Number(row.version ?? 0)),
          currentVersion,
        );

        if (
          expectedVersion !== undefined &&
          ((currentActive && expectedVersion !== currentVersion) ||
            (maxHistoryVersion > 0 && expectedVersion !== maxHistoryVersion))
        ) {
          throw new ConflictException({
            errorCode: 'VIDEO_REWARD_SETTINGS_VERSION_CONFLICT',
            message: `Phiên bản cấu hình video reward không khớp (hiện tại: v${Math.max(currentVersion, maxHistoryVersion)}, yêu cầu: v${expectedVersion}).`,
          });
        }

        const nextVersion = Math.max(1, maxHistoryVersion + 1);
        const archived =
          await this.walletRepository.archiveActiveVideoRewardSettings(
            manager,
            now,
            currentActive ? expectedVersion : undefined,
          );
        if (currentActive && expectedVersion !== undefined && !archived) {
          throw new ConflictException({
            errorCode: 'VIDEO_REWARD_SETTINGS_VERSION_CONFLICT',
            message:
              'Xung đột phiên bản cấu hình video reward khi cập nhật đồng thời.',
          });
        }

        const normalizedReason =
          typeof dto.changeReason === 'string' &&
          dto.changeReason.trim().length > 0
            ? dto.changeReason.trim()
            : null;
        const nextMaxViewsPerDay =
          explicitMaxViewsPerDay !== undefined &&
          explicitMaxViewsPerDay !== null
            ? explicitMaxViewsPerDay
            : (this.extractMaxViewsPerDayFromRow(currentActive) ??
              DEFAULT_VIDEO_REWARD_MAX_VIEWS_PER_DAY);
        const coinPerView =
          legacyCoinPerView ??
          Math.max(1, Number(currentActive?.coin_per_view ?? 10));
        const minWatchSeconds =
          legacyMinWatchSeconds ??
          Math.max(1, Number(currentActive?.min_watch_seconds ?? 15));
        const maxCoinPerDay = Math.max(
          coinPerView,
          legacyMaxCoinPerDay ??
            Math.max(1, Number(currentActive?.max_coin_per_day ?? 50)),
        );
        const auditMetadata = {
          previousVersion: currentVersion > 0 ? currentVersion : null,
          updatedByAdminId: normalizedAdminId,
          updatedAt: now.toISOString(),
          effectiveAt: effectiveAt.toISOString(),
          changeReason: normalizedReason,
          maxViewsPerDay: nextMaxViewsPerDay,
        };

        const newActiveRow =
          await this.walletRepository.insertVideoRewardSettingsVersion(
            manager,
            {
              version: nextVersion,
              enabled: Boolean(dto.enabled),
              coinPerView,
              minWatchSeconds,
              maxCoinPerDay,
              repeatRewardAllowed: Boolean(dto.repeatRewardAllowed),
              effectiveAt,
              updatedByAdminId: normalizedAdminId,
              changeReason: normalizedReason,
              auditMetadata,
              now,
            },
          );

        const mappedNew = this.mapVideoRewardSettingsRow(newActiveRow);
        await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
          adminUserId: normalizedAdminId,
          action: 'UPDATE_VIDEO_REWARD_SETTINGS',
          entityType: 'VIDEO_REWARD_SETTINGS',
          entityId: String(newActiveRow.id),
          beforeData: currentActive
            ? (this.mapVideoRewardSettingsRow(
                currentActive,
              ) as unknown as Record<string, unknown>)
            : null,
          afterData: mappedNew as unknown as Record<string, unknown>,
          metadata: auditMetadata,
          now,
        });

        const historyAfter =
          await this.walletRepository.findVideoRewardSettingsHistory(
            manager,
            20,
          );

        return {
          activeSettings: mappedNew,
          history: historyAfter.map((row) =>
            this.mapVideoRewardSettingsRow(row),
          ),
        };
      });
    } catch (error: unknown) {
      if (pgErrorCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'VIDEO_REWARD_SETTINGS_VERSION_CONFLICT',
          message:
            'Xung đột phiên bản cấu hình video reward do cập nhật đồng thời; vui lòng tải lại phiên bản mới nhất.',
        });
      }
      throw error;
    }
  }

  /**
   * Chuẩn hoá tỉ lệ khung hình video (tự nhận diện từ tệp video gốc).
   * Chỉ chấp nhận video dọc hoặc vuông (W <= H) vì feed hiển thị dạng dọc.
   */
  private normalizeRewardVideoAspectRatio(raw: unknown): string {
    const value = typeof raw === 'string' ? raw.trim() : '';
    const match = /^(\d{1,4}):(\d{1,4})$/.exec(value);
    const width = match ? Number(match[1]) : 0;
    const height = match ? Number(match[2]) : 0;
    if (!match || width <= 0 || height <= 0 || width > height) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_VIDEO_ASPECT_RATIO',
        message:
          'Tỉ lệ khung hình video phải có dạng W:H và là video dọc hoặc vuông (W <= H).',
      });
    }
    return `${width}:${height}`;
  }

  private mapRewardVideoRow(row: RewardVideoRow): RewardVideoItemDto {
    const toIsoOrNull = (
      val: Date | string | null | undefined,
    ): string | null => (val ? new Date(val).toISOString() : null);
    const createdAtIso =
      toIsoOrNull(row.created_at) ?? new Date().toISOString();
    const updatedAtIso = toIsoOrNull(row.updated_at) ?? createdAtIso;
    const rewardCoin =
      row.reward_coin !== null &&
      row.reward_coin !== undefined &&
      Number(row.reward_coin) > 0
        ? Number(row.reward_coin)
        : null;

    return {
      videoId: row.id,
      title: row.title,
      description: row.description ?? null,
      videoUrl: row.video_url,
      thumbnailUrl: row.thumbnail_url,
      durationSeconds: Number(row.duration_seconds),
      rewardCoin,
      cloudinaryPublicId: row.cloudinary_public_id ?? null,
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
      deletedAt: toIsoOrNull(row.deleted_at),
      createdAt: createdAtIso,
      updatedAt: updatedAtIso,
    };
  }

  private extractMaxViewsPerDayFromRow(
    row: VideoRewardSettingsRow | null | undefined,
  ): number | null {
    if (!row || !row.audit_metadata || typeof row.audit_metadata !== 'object') {
      return null;
    }
    const candidate = (row.audit_metadata as Record<string, unknown>)
      .maxViewsPerDay;
    if (
      typeof candidate === 'number' &&
      Number.isSafeInteger(candidate) &&
      candidate >= 1 &&
      candidate <= 1000
    ) {
      return candidate;
    }
    return null;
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
      maxViewsPerDay:
        this.extractMaxViewsPerDayFromRow(row) ??
        DEFAULT_VIDEO_REWARD_MAX_VIEWS_PER_DAY,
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
   * M10 (User): Lấy feed video đang ở trạng thái PUBLISHED theo cursor/limit, kèm cờ `alreadyRewarded` trọn đời theo user.
   * Luôn trả về danh sách video PUBLISHED để người dùng xem miễn phí (0 xu) ngay cả khi đã hết lượt nhận xu hoặc chương trình thưởng đang tắt.
   */
  async getVideoFeed(
    query: GetVideoFeedQueryDto,
    viewerUserId?: number | null,
  ): Promise<VideoFeedResponseDto> {
    const limit = Math.min(30, Math.max(1, Number(query.limit ?? 10)));
    const offset = this.parseVideoFeedCursor(query.cursor);
    const policy = await this.resolveEffectiveVideoRewardPolicy(
      this.dataSource.manager,
    );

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

    const normalizedViewerId =
      viewerUserId !== null &&
      viewerUserId !== undefined &&
      Number.isInteger(Number(viewerUserId)) &&
      Number(viewerUserId) > 0
        ? Number(viewerUserId)
        : null;
    const todayWatchDate = toCalendarDate(
      new Date(),
      BILLING_CALENDAR_TIME_ZONE,
    );
    const rewardedVideoIds =
      normalizedViewerId !== null && pageRows.length > 0
        ? await this.walletRepository.findRewardedVideoIdsForUser(
            this.dataSource.manager,
            normalizedViewerId,
            todayWatchDate,
            pageRows.map((row) => row.id),
          )
        : new Set<string>();

    return {
      enabled: policy.enabled,
      items: pageRows.map((row) =>
        this.mapVideoFeedItem(row, policy, rewardedVideoIds.has(row.id)),
      ),
      nextCursor,
      hasMore,
      settings: {
        version: policy.version,
        enabled: policy.enabled,
        coinPerView: policy.coinPerView,
        minWatchSeconds: policy.minWatchSeconds,
        maxCoinPerDay: policy.maxCoinPerDay,
        maxViewsPerDay: policy.maxViewsPerDay,
        repeatRewardAllowed: false,
      },
    };
  }

  /**
   * M10 (User): Khởi tạo phiên xem video thưởng (`reward_video_session`) và chụp snapshot cấu hình tại thời điểm bắt đầu.
   * Yêu cầu xem hết 100% thời lượng video (`minWatchSeconds = durationSeconds`) và mỗi video chỉ nhận thưởng tối đa 1 lần trọn đời.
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
      const durationSeconds = Math.max(1, Number(video.duration_seconds));
      const minWatchSeconds = durationSeconds;
      const coinReward =
        video.reward_coin !== null &&
        video.reward_coin !== undefined &&
        Number(video.reward_coin) > 0
          ? Number(video.reward_coin)
          : policy.coinPerView;
      const maxCoinPerDay = Math.max(coinReward, policy.maxCoinPerDay);
      const expiresAt = new Date(now.getTime() + 60 * 60 * 1000).toISOString();

      const rewardSnapshot: VideoSessionRewardSnapshotDto = {
        videoId: normalizedVideoId,
        videoVersion,
        durationSeconds,
        aspectRatio: video.aspect_ratio || '9:16',
        settingsVersion: policy.version,
        coinReward,
        minWatchSeconds,
        maxCoinPerDay,
        maxViewsPerDay: policy.maxViewsPerDay,
        repeatRewardAllowed: false,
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

      const requiredWatchSeconds =
        snapshot.durationSeconds > 0
          ? snapshot.durationSeconds
          : snapshot.minWatchSeconds;

      return {
        sessionId: session.id,
        userId,
        videoId: session.video_id,
        status: session.status,
        watchedSeconds: nextWatched,
        minWatchSeconds: requiredWatchSeconds,
        serverElapsedSeconds,
        playing: Boolean(dto.playing),
        visible: Boolean(dto.visible),
        progressAccepted: nextWatched > currentWatched,
        eligibleToClaim:
          nextWatched >= requiredWatchSeconds &&
          serverElapsedSeconds >= requiredWatchSeconds,
        lastHeartbeatAt: now.toISOString(),
      };
    });
  }

  /**
   * M10 (User): Yêu cầu nhận thưởng Gift Coin (`VIDEO_REWARD`) cho phiên xem video hợp lệ:
   * - Bắt buộc xem hết 100% thời lượng video (`watchedSeconds >= durationSeconds` + kiểm tra thời gian thực server).
   * - Mỗi người dùng chỉ nhận thưởng tối đa 1 lần duy nhất trọn đời cho mỗi `videoId`.
   * - Kiểm tra hạn mức ngày theo `Asia/Ho_Chi_Minh`.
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
      const requiredWatchSeconds =
        snapshot.durationSeconds > 0
          ? snapshot.durationSeconds
          : snapshot.minWatchSeconds;

      if (
        watchedSeconds < requiredWatchSeconds ||
        serverElapsedSeconds < requiredWatchSeconds
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'VIDEO_WATCH_DURATION_TOO_SHORT',
          message: `Bắt buộc xem hết 100% thời lượng video (${requiredWatchSeconds}s) để nhận thưởng (watched=${watchedSeconds}s, elapsed=${serverElapsedSeconds}s).`,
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

      if (quotaStats.alreadyRewardedForVideoToday) {
        throw new ConflictException({
          errorCode: 'VIDEO_REPEAT_REWARD_NOT_ALLOWED',
          message:
            'Mỗi tài khoản chỉ được nhận thưởng tối đa 1 lần / ngày cho mỗi video. Sang ngày mới bạn có thể xem lại và nhận xu.',
        });
      }

      const dailyLimit =
        snapshot.maxViewsPerDay !== null &&
        snapshot.maxViewsPerDay !== undefined
          ? snapshot.maxViewsPerDay
          : DEFAULT_VIDEO_REWARD_MAX_VIEWS_PER_DAY;
      if (quotaStats.rewardedSessionsToday >= dailyLimit) {
        throw new ForbiddenException({
          errorCode: 'DAILY_VIDEO_REWARD_QUOTA_EXCEEDED',
          message: `Đã hết lượt xem video nhận xu miễn phí trong ngày (${quotaStats.rewardedSessionsToday}/${dailyLimit} lượt). Bạn vẫn có thể xem video miễn phí nhưng không được cộng thêm xu hôm nay.`,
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

      let updatedSession = false;
      try {
        updatedSession =
          await this.walletRepository.markRewardVideoSessionRewarded(manager, {
            id: session.id,
            coinsRewarded: snapshot.coinReward,
            rewardLedgerId: String(ledgerResult.ledgerId),
            idempotencyKey,
            completedAt: now,
          });
      } catch (error: unknown) {
        if (pgErrorCode(error) === '23505') {
          throw new ConflictException({
            errorCode: 'VIDEO_REPEAT_REWARD_NOT_ALLOWED',
            message:
              'Mỗi tài khoản chỉ được nhận thưởng tối đa 1 lần / ngày cho mỗi video. Sang ngày mới bạn có thể xem lại và nhận xu.',
          });
        }
        throw error;
      }
      if (!updatedSession && !ledgerResult.replayed) {
        throw new ConflictException({
          errorCode: 'VIDEO_SESSION_ALREADY_REWARDED',
          message: 'Mỗi phiên xem video chỉ được nhận thưởng tối đa 1 lần.',
        });
      }

      const earnedToday =
        quotaStats.earnedToday +
        (ledgerResult.replayed ? 0 : snapshot.coinReward);
      const rewardedSessionsAfter =
        quotaStats.rewardedSessionsToday + (ledgerResult.replayed ? 0 : 1);
      const remaining = Math.max(0, dailyLimit - rewardedSessionsAfter);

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
    const balance = walletRow ? Number(walletRow.coinBalance ?? 0) : 0;
    // Hạn mức ngày chỉ tính theo số lượt nhận xu miễn phí (không còn trần xu/ngày).
    const maxViewsPerDay = policy.maxViewsPerDay;
    const dailyLimit = maxViewsPerDay;
    const remainingFreeViewsToday = policy.enabled
      ? Math.max(0, maxViewsPerDay - quotaStats.rewardedSessionsToday)
      : 0;
    const remaining = remainingFreeViewsToday;
    const dailyCapReached = !policy.enabled || remainingFreeViewsToday <= 0;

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
      maxViewsPerDay,
      remainingFreeViewsToday,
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
    const now = new Date();
    const effectiveRow =
      await this.walletRepository.findEffectiveVideoRewardSettingsAt(
        manager,
        now,
      );
    const activeRow =
      effectiveRow ??
      (await this.walletRepository.findActiveVideoRewardSettings(manager));
    const isProduction =
      this.configService?.get('app', { infer: true })?.isProduction ??
      process.env.NODE_ENV === 'production';

    if (
      activeRow &&
      activeRow.updated_by_admin_id !== null &&
      activeRow.updated_by_admin_id !== undefined &&
      new Date(activeRow.effective_at).getTime() <= now.getTime()
    ) {
      return {
        version: Number(activeRow.version ?? 1),
        enabled: Boolean(activeRow.enabled),
        coinPerView: Math.max(1, Number(activeRow.coin_per_view ?? 10)),
        minWatchSeconds: Math.max(1, Number(activeRow.min_watch_seconds ?? 15)),
        maxCoinPerDay: Math.max(1, Number(activeRow.max_coin_per_day ?? 50)),
        maxViewsPerDay:
          this.extractMaxViewsPerDayFromRow(activeRow) ??
          DEFAULT_VIDEO_REWARD_MAX_VIEWS_PER_DAY,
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
    const rawEnvMaxViews = process.env.BILLING_VIDEO_REWARD_MAX_VIEWS_PER_DAY;
    const parsedEnvMaxViews = rawEnvMaxViews ? Number(rawEnvMaxViews) : NaN;
    const maxViewsPerDay =
      Number.isSafeInteger(parsedEnvMaxViews) && parsedEnvMaxViews >= 1
        ? parsedEnvMaxViews
        : (this.extractMaxViewsPerDayFromRow(activeRow) ??
          DEFAULT_VIDEO_REWARD_MAX_VIEWS_PER_DAY);

    const enabled = isProduction
      ? process.env.BILLING_VIDEO_REWARD_ENABLED === 'true'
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
      maxViewsPerDay,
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
    const rawMaxViews = raw.maxViewsPerDay;
    const maxViewsPerDay =
      typeof rawMaxViews === 'number' &&
      Number.isSafeInteger(rawMaxViews) &&
      rawMaxViews >= 1
        ? rawMaxViews
        : null;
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
      maxViewsPerDay,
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
    alreadyRewarded = false,
  ): VideoFeedItemDto {
    const publishedAtIso = row.published_at
      ? new Date(row.published_at).toISOString()
      : row.created_at
        ? new Date(row.created_at).toISOString()
        : new Date().toISOString();
    const durationSeconds = Math.max(1, Number(row.duration_seconds));
    const coinReward =
      row.reward_coin !== null &&
      row.reward_coin !== undefined &&
      Number(row.reward_coin) > 0
        ? Number(row.reward_coin)
        : policy.coinPerView;

    return {
      videoId: row.id,
      title: row.title,
      description: row.description ?? null,
      videoUrl: row.video_url,
      thumbnailUrl: row.thumbnail_url,
      durationSeconds,
      aspectRatio: row.aspect_ratio,
      displayOrder: Number(row.display_order ?? 0),
      version: Number(row.version ?? 1),
      coinReward,
      minWatchSeconds: durationSeconds,
      alreadyRewarded: Boolean(alreadyRewarded),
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

      const policy = await this.resolveEffectiveReferralPolicy(manager);
      const canAutoSettleRegistered =
        policy.enabled &&
        !policy.policyBlocked &&
        (policy.eligibleStage === 'REGISTERED' ||
          policy.eligibleStage === 'BOTH');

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
          const hasSettledOrClosedRecord = existingForReferred.some(
            (record) => record.status !== 'PENDING_ELIGIBILITY',
          );
          if (hasSettledOrClosedRecord || !canAutoSettleRegistered) {
            throw new ConflictException({
              errorCode: 'REFERRAL_ALREADY_APPLIED',
              message: 'Bạn đã áp dụng mã giới thiệu này trước đó.',
            });
          }
          const pendingRecord = existingForReferred[0];
          return {
            recordId: pendingRecord.id,
            referredUserId: normalizedUserId,
            referrerUserId,
            referralCode: pendingRecord.referral_code,
            rewardStage: 'APPLIED' as const,
            status: 'PENDING_ELIGIBILITY' as const,
            coinsGrantedNow: 0,
            message:
              'Đã ghi nhận mã giới thiệu; phần thưởng sẽ được xét duyệt khi nhận sự kiện đủ điều kiện xác thực từ User Service (SVC-1).',
            createdAt: new Date(pendingRecord.created_at).toISOString(),
            _canAutoSettleRegistered: true,
            _wasAlreadyAppliedPending: true,
          };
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
        rewardStage: 'APPLIED' as const,
        status: 'PENDING_ELIGIBILITY' as const,
        coinsGrantedNow: 0,
        message:
          'Đã ghi nhận mã giới thiệu; phần thưởng sẽ được xét duyệt khi nhận sự kiện đủ điều kiện xác thực từ User Service (SVC-1).',
        createdAt: new Date(inserted.created_at).toISOString(),
        _canAutoSettleRegistered: canAutoSettleRegistered,
        _wasAlreadyAppliedPending: false,
      };
    }).then(async (appliedResult): Promise<ApplyReferralCodeResponseDto> => {
      const {
        _canAutoSettleRegistered,
        _wasAlreadyAppliedPending,
        ...publicResult
      } = appliedResult;
      if (!_canAutoSettleRegistered) {
        return publicResult;
      }

      const isVerifiedUser =
        await this.isReferralUserActiveInUserService(normalizedUserId);
      if (!isVerifiedUser) {
        if (_wasAlreadyAppliedPending) {
          throw new ConflictException({
            errorCode: 'REFERRAL_ALREADY_APPLIED',
            message: 'Bạn đã áp dụng mã giới thiệu này trước đó.',
          });
        }
        return publicResult;
      }

      try {
        const settled = await this.handleReferralEligibleEvent({
          eventId: `referral-apply-registered:${normalizedUserId}`,
          referrerUserId: publicResult.referrerUserId,
          referredUserId: normalizedUserId,
          referralCode: publicResult.referralCode,
          stage: 'REGISTERED',
          occurredAt: new Date().toISOString(),
        });

        if (settled.status === 'REWARDED') {
          return {
            ...publicResult,
            recordId: settled.recordId,
            rewardStage: 'REGISTERED' as const,
            status: 'REWARDED' as const,
            coinsGrantedNow: settled.refereeCoinsGranted,
            message:
              'Áp mã giới thiệu thành công! Phần thưởng Gift Coin đã được cộng cho cả hai tài khoản.',
          };
        }
      } catch (error: unknown) {
        this.logger.warn(
          `Không thể tự chốt thưởng mốc REGISTERED sau khi áp mã cho userId=${normalizedUserId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }

      if (_wasAlreadyAppliedPending) {
        throw new ConflictException({
          errorCode: 'REFERRAL_ALREADY_APPLIED',
          message: 'Bạn đã áp dụng mã giới thiệu này trước đó.',
        });
      }

      return publicResult;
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
        await this.durableInbox?.recordProcessedInTransaction(manager, {
          source: 'USER_SERVICE_REFERRAL',
          messageId: eventId,
          messageType: `REFERRAL_ELIGIBLE_${dto.stage}`,
          payload: {
            eventId,
            referredUserId,
            stage: dto.stage,
          },
          replayed: true,
        });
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
        let attributionRecordId = existingRecords[0]?.id ?? randomUUID();
        if (existingRecords.length === 0) {
          const attributionNow = new Date();
          const insertedAttribution =
            await this.walletRepository.insertReferralRewardRecord(manager, {
              id: attributionRecordId,
              referrerUserId,
              referredUserId,
              referralCode,
              rewardStage: 'APPLIED',
              eventId: null,
              sourceService: 'user-service',
              configVersion: policy.configVersion,
              rewardSnapshot: {
                stage: 'APPLIED',
                originEventId: eventId,
                originStage: dto.stage,
                configVersion: policy.configVersion,
                eligibleStage: policy.eligibleStage,
                referrerRewardCoin: policy.referrerRewardCoin,
                refereeRewardCoin: policy.refereeRewardCoin,
                policyBlocked: policy.policyBlocked,
                appliedAt: attributionNow.toISOString(),
              },
              status: 'PENDING_ELIGIBILITY',
              referrerCoinsRewarded: 0,
              refereeCoinsRewarded: 0,
              referrerLedgerId: null,
              refereeLedgerId: null,
              idempotencyKey: `referral-apply:${referredUserId}`,
              qualifiedAt: null,
              rewardedAt: null,
              now: attributionNow,
            });
          attributionRecordId = insertedAttribution.id;
        }
        return {
          recordId: attributionRecordId,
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

        await this.durableInbox?.recordProcessedInTransaction(manager, {
          source: 'USER_SERVICE_REFERRAL',
          messageId: eventId,
          messageType: `REFERRAL_ELIGIBLE_${dto.stage}`,
          payload: {
            eventId,
            referrerUserId,
            referredUserId,
            referralCode,
            stage: dto.stage,
            status: 'POLICY_BLOCKED',
          },
          replayed: false,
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

      await this.durableInbox?.recordProcessedInTransaction(manager, {
        source: 'USER_SERVICE_REFERRAL',
        messageId: eventId,
        messageType: `REFERRAL_ELIGIBLE_${dto.stage}`,
        payload: {
          eventId,
          referrerUserId,
          referredUserId,
          referralCode,
          stage: dto.stage,
          status: 'REWARDED',
        },
        replayed: false,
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
    const coinSettingsOverride =
      await this.resolveEffectiveAdminCoinSettingsOverride(manager, new Date());
    if (coinSettingsOverride) {
      const rawOverrideStage = String(
        coinSettingsOverride.referral_eligible_stage ??
          'FIRST_QUALIFIED_ACTION',
      ).toUpperCase();
      const overrideStage: 'REGISTERED' | 'FIRST_QUALIFIED_ACTION' | 'BOTH' =
        rawOverrideStage === 'REGISTERED' || rawOverrideStage === 'BOTH'
          ? rawOverrideStage
          : 'FIRST_QUALIFIED_ACTION';
      const overrideEnabled =
        process.env.BILLING_REFERRAL_POLICY_BLOCKED === 'true'
          ? false
          : Boolean(coinSettingsOverride.referral_enabled);

      return {
        configVersion: Math.max(1, Number(coinSettingsOverride.version ?? 1)),
        enabled: overrideEnabled,
        policyBlocked: !overrideEnabled,
        eligibleStage: overrideStage,
        referrerRewardCoin: Math.max(
          0,
          Number(coinSettingsOverride.referral_referrer_reward_coin ?? 50),
        ),
        refereeRewardCoin: Math.max(
          0,
          Number(coinSettingsOverride.referral_referee_reward_coin ?? 20),
        ),
      };
    }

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
      enabled = process.env.BILLING_REFERRAL_REWARD_ENABLED === 'true';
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

  private async isReferralUserActiveInUserService(
    userId: number,
  ): Promise<boolean> {
    if (!this.http) {
      return false;
    }

    const baseUrl = getServiceUrl('user-service').replace(/\/+$/, '');
    try {
      const response = await this.http.request<{
        exists?: boolean;
        isActive?: boolean;
        data?: { exists?: boolean; isActive?: boolean };
      }>({
        serviceName: 'user-service',
        url: `${baseUrl}/api/v1/internal/users/${userId}/referral-status`,
        method: 'GET',
        timeoutMs: 2000,
        maxRetries: 0,
      });
      const payload = response.data?.data ?? response.data;
      return payload?.exists === true;
    } catch {
      return false;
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

  /**
   * M10 (P26): `GET /api/v1/wallet/conversion-rate`
   * Trả quy tắc tỷ giá quy đổi hiện hành (`version`, `rateVersion`, `effectiveAt`, `coinUnit`, `vndUnit`, `roundingMode`,
   * `minCoinAmount`, `maxCoinAmount`, `feeType`, `flatFeeVnd`, `feeBps`, `minNetVnd`, `quoteTtlSeconds`),
   * kèm thông tin ví và trạng thái đủ điều kiện rút tiền mặt (mặc định fail-closed khi `withdrawablePolicyEnabled = false`
   * hoặc Coin chỉ đến từ nguồn khuyến mãi `VIDEO_REWARD`/`LUCKY_SPIN`).
   */
  async getConversionRate(userId: number): Promise<ConversionRateResponseDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    const [rule, walletRow] = await Promise.all([
      this.resolveEffectiveCoinConversionRule(this.dataSource.manager),
      this.walletRepository.findWallet(
        this.dataSource.manager,
        normalizedUserId,
      ),
    ]);

    const totalCoin = walletRow
      ? Math.max(0, Number(walletRow.coinBalance ?? 0))
      : 0;
    const lockedCoin = walletRow
      ? Math.max(0, Number(walletRow.lockedCoin ?? 0))
      : 0;
    const availableCoin = walletRow
      ? Math.max(0, Number(walletRow.availableCoin ?? totalCoin - lockedCoin))
      : 0;

    const withdrawableStats = await this.computeWithdrawableEligibility(
      this.dataSource.manager,
      normalizedUserId,
      availableCoin,
      rule,
      rule.minCoinAmount,
    );

    return {
      userId: normalizedUserId,
      version: rule.version,
      rateVersion: rule.rateVersion,
      effectiveAt: rule.effectiveAt,
      expiresAt: rule.expiresAt,
      enabled: rule.enabled,
      coinUnit: rule.coinUnit,
      vndUnit: rule.vndUnit,
      roundingMode: rule.roundingMode,
      minCoinAmount: rule.minCoinAmount,
      maxCoinAmount: rule.maxCoinAmount,
      feeType: rule.feeType,
      flatFeeVnd: rule.flatFeeVnd,
      feeBps: rule.feeBps,
      minNetVnd: rule.minNetVnd,
      quoteTtlSeconds: rule.quoteTtlSeconds,
      withdrawablePolicyEnabled: rule.withdrawablePolicyEnabled,
      allowPromoCashout: rule.allowPromoCashout,
      allowedWithdrawableSources: rule.allowedWithdrawableSources,
      nonCashoutPromoSources: [...rule.nonCashoutPromoSources],
      availableCoin,
      lockedCoin,
      totalCoin,
      withdrawableCoinBalance: withdrawableStats.withdrawableCoinBalance,
      withdrawalEligible: withdrawableStats.withdrawalEligible,
      withdrawalBlockedReason: withdrawableStats.withdrawalBlockedReason,
      rule,
    };
  }

  /**
   * M10 (P26): `POST /api/v1/wallet/conversion/quote`
   * Tạo báo giá quy đổi Coin -> VNĐ bằng số học số nguyên `BigInt` (`floor(coinAmount * vndUnit / coinUnit) - fee`),
   * chụp snapshot bất biến của quy tắc (`ruleSnapshot`, `rateVersion`, `ruleEffectiveAt`, `expiresAt`),
   * cô lập theo chủ sở hữu (`ownerUserId = userId`) và tuyệt đối KHÔNG khóa Coin trong ví (`coinLocked = false`).
   */
  async createConversionQuote(
    userId: number,
    dto: CreateConversionQuoteDto,
    idempotencyKeyHeader?: string,
    rawBody?: Record<string, unknown>,
  ): Promise<ConversionQuoteResponseDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    this.assertNoClientConversionOverride(dto, rawBody);

    const rawCoinAmount =
      rawBody && rawBody.coinAmount !== undefined
        ? rawBody.coinAmount
        : dto.coinAmount;
    const coinAmountBig = parseExactConversionIntegerBigInt(
      rawCoinAmount,
      'coinAmount',
      'INVALID_COIN_PRECISION',
    );
    if (coinAmountBig <= 0n) {
      throw new BadRequestException({
        errorCode: 'INVALID_COIN_AMOUNT',
        message: 'Số lượng Coin quy đổi phải là số nguyên dương.',
      });
    }

    // Nếu client gửi kèm quoteId để xác minh/đối chiếu lại báo giá đã tạo:
    // kiểm tra cô lập chủ sở hữu (quote owner isolation) và thời hạn hiệu lực (outdated quote).
    const requestedQuoteId =
      typeof dto.quoteId === 'string' && dto.quoteId.trim().length > 0
        ? dto.quoteId.trim()
        : null;
    if (requestedQuoteId) {
      return this.verifyQuoteForOwner(
        normalizedUserId,
        requestedQuoteId,
        Number(coinAmountBig),
      );
    }

    const idempotencyKey = this.resolveConversionQuoteIdempotencyKey(
      dto.idempotencyKey,
      idempotencyKeyHeader,
    );
    const requestFingerprint = idempotencyKey
      ? createHash('sha256')
          .update(`${normalizedUserId}:${coinAmountBig.toString()}`)
          .digest('hex')
      : null;

    return this.dataSource.transaction(async (manager) => {
      const now = new Date();

      if (idempotencyKey) {
        const existingByKey =
          await this.walletRepository.findCoinConversionQuoteByUserAndIdempotencyKey(
            manager,
            normalizedUserId,
            idempotencyKey,
          );
        if (existingByKey) {
          if (
            existingByKey.request_fingerprint &&
            requestFingerprint &&
            existingByKey.request_fingerprint !== requestFingerprint
          ) {
            throw new ConflictException({
              errorCode: 'IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
              message:
                'Idempotency-Key đã được sử dụng với số lượng Coin quy đổi khác.',
            });
          }
          const expiresAtDate = new Date(existingByKey.expires_at);
          if (
            existingByKey.status === 'EXPIRED' ||
            now.getTime() >= expiresAtDate.getTime()
          ) {
            throw new ConflictException({
              errorCode: 'CONVERSION_QUOTE_OUTDATED',
              message:
                'Báo giá quy đổi ứng với Idempotency-Key này đã hết hạn (outdated quote); vui lòng tạo báo giá mới.',
            });
          }
          return this.mapConversionQuoteResponse(existingByKey, true);
        }
      }

      const rule = await this.resolveEffectiveCoinConversionRule(manager);
      if (!rule.enabled || rule.status !== 'ACTIVE') {
        throw new ForbiddenException({
          errorCode: 'CONVERSION_RULE_DISABLED',
          message:
            'Tính năng quy đổi Coin sang VNĐ hiện đang tạm khóa theo cấu hình quản trị.',
        });
      }

      const effectiveAtDate = new Date(rule.effectiveAt);
      if (now.getTime() < effectiveAtDate.getTime()) {
        throw new UnprocessableEntityException({
          errorCode: 'CONVERSION_RULE_NOT_YET_EFFECTIVE',
          message:
            'Phiên bản quy tắc tỷ giá quy đổi chưa tới thời điểm có hiệu lực.',
        });
      }

      if (rule.expiresAt) {
        const ruleExpiresAtDate = new Date(rule.expiresAt);
        if (now.getTime() >= ruleExpiresAtDate.getTime()) {
          throw new UnprocessableEntityException({
            errorCode: 'CONVERSION_RULE_EXPIRED',
            message:
              'Phiên bản quy tắc tỷ giá quy đổi đã hết hạn hiệu lực; không thể cấp báo giá mới.',
          });
        }
      }

      const arithmetic = computeExactCoinToVndConversion({
        coinAmount: coinAmountBig,
        coinUnit: rule.coinUnit,
        vndUnit: rule.vndUnit,
        roundingMode: rule.roundingMode,
        feeType: rule.feeType,
        flatFeeVnd: rule.flatFeeVnd,
        feeBps: rule.feeBps,
      });

      if (arithmetic.coinAmount < rule.minCoinAmount) {
        throw new BadRequestException({
          errorCode: 'CONVERSION_AMOUNT_BELOW_MIN',
          message: `Số lượng Coin quy đổi (${arithmetic.coinAmount}) nhỏ hơn mức tối thiểu cho phép (${rule.minCoinAmount} Coin).`,
          minCoinAmount: rule.minCoinAmount,
        });
      }

      if (arithmetic.coinAmount > rule.maxCoinAmount) {
        throw new BadRequestException({
          errorCode: 'CONVERSION_AMOUNT_ABOVE_MAX',
          message: `Số lượng Coin quy đổi (${arithmetic.coinAmount}) vượt mức tối đa mỗi lần (${rule.maxCoinAmount} Coin).`,
          maxCoinAmount: rule.maxCoinAmount,
        });
      }

      if (arithmetic.netVnd <= 0 || arithmetic.netVnd < rule.minNetVnd) {
        throw new UnprocessableEntityException({
          errorCode: 'CONVERSION_NET_AMOUNT_BELOW_MIN',
          message: `Số tiền VNĐ thực nhận sau phí (${arithmetic.netVnd} VNĐ) thấp hơn mức tối thiểu cho phép (${rule.minNetVnd} VNĐ).`,
          netVnd: arithmetic.netVnd,
          minNetVnd: rule.minNetVnd,
        });
      }

      const walletRow = await this.walletRepository.findWallet(
        manager,
        normalizedUserId,
      );
      const totalCoin = walletRow
        ? Math.max(0, Number(walletRow.coinBalance ?? 0))
        : 0;
      const lockedCoin = walletRow
        ? Math.max(0, Number(walletRow.lockedCoin ?? 0))
        : 0;
      const availableCoin = walletRow
        ? Math.max(0, Number(walletRow.availableCoin ?? totalCoin - lockedCoin))
        : 0;

      const withdrawableStats = await this.computeWithdrawableEligibility(
        manager,
        normalizedUserId,
        availableCoin,
        rule,
        arithmetic.coinAmount,
      );

      const quoteId = randomUUID();
      const expiresAt = new Date(now.getTime() + rule.quoteTtlSeconds * 1000);
      const ruleSnapshot: ConversionRuleSnapshotDto = {
        ...rule,
        allowedWithdrawableSources: [...rule.allowedWithdrawableSources],
        nonCashoutPromoSources: [...rule.nonCashoutPromoSources],
      };

      const inserted = await this.walletRepository.insertCoinConversionQuote(
        manager,
        {
          id: quoteId,
          userId: normalizedUserId,
          rateVersion: rule.version,
          coinAmount: arithmetic.coinAmount,
          coinUnit: arithmetic.coinUnit,
          vndUnit: arithmetic.vndUnit,
          roundingMode: rule.roundingMode,
          grossVnd: arithmetic.grossVnd,
          feeVnd: arithmetic.feeVnd,
          netVnd: arithmetic.netVnd,
          withdrawableEligible: withdrawableStats.withdrawalEligible,
          withdrawableCoinBalance: withdrawableStats.withdrawableCoinBalance,
          ruleEffectiveAt: effectiveAtDate,
          ruleSnapshot: ruleSnapshot as unknown as Record<string, unknown>,
          status: 'ACTIVE',
          idempotencyKey,
          requestFingerprint,
          expiresAt,
          now,
        },
      );

      return this.mapConversionQuoteResponse(inserted, false);
    });
  }

  /**
   * Kiểm tra một `quoteId` đã cấp cho đúng chủ sở hữu (`userId`), đảm bảo:
   * - User khác không thể đọc/sử dụng lại báo giá của người khác (`403 FORBIDDEN_CONVERSION_QUOTE_OWNER`).
   * - Báo giá đã hết hạn (`expiresAt <= now` hoặc `status = 'EXPIRED'`) bị từ chối (`409 CONVERSION_QUOTE_OUTDATED`).
   * - Báo giá giữ nguyên snapshot quy tắc tỷ giá tại thời điểm tạo dù rule hiện hành đã thay đổi.
   */
  async verifyQuoteForOwner(
    userId: number,
    quoteId: string,
    expectedCoinAmount?: number,
    now: Date = new Date(),
  ): Promise<ConversionQuoteResponseDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    const row = await this.walletRepository.findCoinConversionQuoteById(
      this.dataSource.manager,
      quoteId,
    );
    if (!row) {
      throw new NotFoundException({
        errorCode: 'CONVERSION_QUOTE_NOT_FOUND',
        message: `Không tìm thấy báo giá quy đổi #${quoteId}.`,
      });
    }

    if (Number(row.user_id) !== normalizedUserId) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_CONVERSION_QUOTE_OWNER',
        message:
          'Báo giá quy đổi thuộc về người dùng khác; nghiêm cấm truy cập hoặc sử dụng lại chéo tài khoản.',
      });
    }

    const expiresAtDate = new Date(row.expires_at);
    if (row.status === 'EXPIRED' || now.getTime() >= expiresAtDate.getTime()) {
      throw new ConflictException({
        errorCode: 'CONVERSION_QUOTE_OUTDATED',
        message:
          'Báo giá quy đổi đã hết hạn hiệu lực (outdated quote); vui lòng tạo báo giá mới.',
      });
    }

    if (row.status !== 'ACTIVE') {
      throw new ConflictException({
        errorCode: 'CONVERSION_QUOTE_INVALID_STATE',
        message: `Báo giá quy đổi đang ở trạng thái ${row.status}, không thể sử dụng lại.`,
      });
    }

    if (
      expectedCoinAmount !== undefined &&
      Number(row.coin_amount) !== expectedCoinAmount
    ) {
      throw new ConflictException({
        errorCode: 'CONVERSION_QUOTE_AMOUNT_MISMATCH',
        message: `Số lượng Coin yêu cầu (${expectedCoinAmount}) không khớp với số lượng trong báo giá (${row.coin_amount}).`,
      });
    }

    return this.mapConversionQuoteResponse(row, true);
  }

  private assertNoClientConversionOverride(
    dto: CreateConversionQuoteDto,
    rawBody?: Record<string, unknown>,
  ): void {
    const forbiddenFields = [
      'grossVnd',
      'feeVnd',
      'netVnd',
      'coinUnit',
      'vndUnit',
      'rateVersion',
      'version',
      'roundingMode',
      'ruleSnapshot',
      'withdrawableEligible',
      'withdrawalEligible',
      'withdrawableCoinBalance',
      'expiresAt',
      'ownerUserId',
    ];
    const dtoRecord = dto as unknown as Record<string, unknown>;
    for (const key of forbiddenFields) {
      if (
        (dtoRecord && dtoRecord[key] !== undefined) ||
        (rawBody && rawBody[key] !== undefined)
      ) {
        throw new BadRequestException({
          errorCode: 'CLIENT_CONVERSION_OVERRIDE_FORBIDDEN',
          message:
            'Tỷ giá, phí, số tiền VNĐ và điều kiện rút tiền do server tự tính từ cấu hình quản trị; nghiêm cấm client gửi ghi đè.',
          forbiddenField: key,
        });
      }
    }
  }

  private resolveConversionQuoteIdempotencyKey(
    bodyKey?: string,
    headerKey?: string,
  ): string | null {
    const raw = (headerKey ?? bodyKey ?? '').trim();
    if (!raw) {
      return null;
    }
    if (raw.length > 120) {
      throw new BadRequestException({
        errorCode: 'INVALID_IDEMPOTENCY_KEY',
        message: 'Idempotency-Key không được vượt quá 120 ký tự.',
      });
    }
    return raw;
  }

  private async resolveEffectiveCoinConversionRule(
    manager: EntityManager,
  ): Promise<ConversionRuleSnapshotDto> {
    const now = new Date();
    const windowedRow =
      await this.walletRepository.findEffectiveCoinConversionRuleAt(
        manager,
        now,
      );
    const activeRow =
      windowedRow ??
      (await this.walletRepository.findActiveCoinConversionRule(manager));
    const withdrawalOverride =
      await this.resolveEffectiveAdminWithdrawalSettingsOverride(manager, now);

    const version = activeRow ? Math.max(1, Number(activeRow.version ?? 1)) : 1;
    const rawStatus = activeRow?.status ?? 'ACTIVE';
    const status =
      windowedRow && rawStatus === 'SCHEDULED' ? 'ACTIVE' : rawStatus;
    const enabled =
      process.env.BILLING_COIN_CONVERSION_ENABLED === 'false'
        ? false
        : activeRow
          ? Boolean(activeRow.enabled)
          : true;

    const coinUnitBig = parseExactConversionIntegerBigInt(
      activeRow?.coin_unit ?? process.env.BILLING_CONVERSION_COIN_UNIT ?? 1,
      'coinUnit',
      'INVALID_CONVERSION_PRECISION',
    );
    const vndUnitBig = parseExactConversionIntegerBigInt(
      activeRow?.vnd_unit ?? process.env.BILLING_CONVERSION_VND_UNIT ?? 1000,
      'vndUnit',
      'INVALID_CONVERSION_PRECISION',
    );
    if (coinUnitBig <= 0n) {
      throw new UnprocessableEntityException({
        errorCode: 'CONVERSION_RULE_ZERO_DENOMINATOR',
        message: 'Mẫu số tỷ giá (coinUnit) trong cấu hình phải lớn hơn 0.',
      });
    }
    if (vndUnitBig <= 0n) {
      throw new UnprocessableEntityException({
        errorCode: 'CONVERSION_RULE_INVALID_NUMERATOR',
        message: 'Tử số tỷ giá (vndUnit) trong cấu hình phải lớn hơn 0.',
      });
    }

    const rawRoundingMode = String(
      activeRow?.rounding_mode ?? 'FLOOR',
    ).toUpperCase();
    const roundingMode: ConversionRoundingMode = (
      CONVERSION_ROUNDING_MODES as readonly string[]
    ).includes(rawRoundingMode)
      ? (rawRoundingMode as ConversionRoundingMode)
      : 'FLOOR';

    const useWithdrawalOverrideForPolicy = Boolean(
      withdrawalOverride &&
      (!activeRow?.updated_by_admin_id ||
        new Date(withdrawalOverride.updated_at).getTime() >=
          new Date(activeRow.updated_at).getTime()),
    );
    const useWithdrawalOverrideForLimits = Boolean(
      useWithdrawalOverrideForPolicy &&
      withdrawalOverride &&
      withdrawalOverride.withdrawable_policy_enabled,
    );

    const minCoinAmount = Math.max(
      1,
      Number(
        (useWithdrawalOverrideForLimits && withdrawalOverride
          ? withdrawalOverride.min_coin_amount
          : activeRow?.min_coin_amount) ??
          process.env.BILLING_CONVERSION_MIN_COIN ??
          50,
      ),
    );
    const maxCoinAmount = Math.max(
      minCoinAmount,
      Number(
        (useWithdrawalOverrideForLimits && withdrawalOverride
          ? withdrawalOverride.max_coin_amount
          : activeRow?.max_coin_amount) ??
          process.env.BILLING_CONVERSION_MAX_COIN ??
          10000,
      ),
    );

    const rawFeeType = String(
      activeRow?.fee_type ?? process.env.BILLING_CONVERSION_FEE_TYPE ?? 'FLAT',
    ).toUpperCase();
    const feeType: ConversionFeeType = (
      CONVERSION_FEE_TYPES as readonly string[]
    ).includes(rawFeeType)
      ? (rawFeeType as ConversionFeeType)
      : 'FLAT';

    const flatFeeVnd = Math.max(
      0,
      Number(
        activeRow?.flat_fee_vnd ??
          process.env.BILLING_CONVERSION_FLAT_FEE_VND ??
          0,
      ),
    );
    const feeBps = Math.max(
      0,
      Math.min(
        10000,
        Number(
          activeRow?.fee_bps ?? process.env.BILLING_CONVERSION_FEE_BPS ?? 0,
        ),
      ),
    );
    const minNetVnd = Math.max(
      0,
      Number(
        activeRow?.min_net_vnd ??
          process.env.BILLING_CONVERSION_MIN_NET_VND ??
          10000,
      ),
    );
    const quoteTtlSeconds = Math.max(
      30,
      Math.min(
        86400,
        Number(
          activeRow?.quote_ttl_seconds ??
            process.env.BILLING_CONVERSION_QUOTE_TTL_SECONDS ??
            300,
        ),
      ),
    );

    // Policy Coin withdrawable cần bật explicitly, không mặc định cho phép rút tiền từ VIDEO_REWARD/LUCKY_SPIN.
    const withdrawablePolicyEnabled =
      process.env.BILLING_WITHDRAWABLE_POLICY_ENABLED === 'true'
        ? true
        : useWithdrawalOverrideForPolicy && withdrawalOverride
          ? Boolean(withdrawalOverride.withdrawable_policy_enabled)
          : activeRow
            ? Boolean(activeRow.withdrawable_policy_enabled)
            : false;

    const rawSources =
      useWithdrawalOverrideForPolicy && withdrawalOverride
        ? withdrawalOverride.allowed_withdrawable_sources
        : activeRow?.allowed_withdrawable_sources;
    const parsedSources = this.parseStoredSourceList(rawSources);

    const envAllowedSources = (
      process.env.BILLING_ALLOWED_WITHDRAWABLE_SOURCES ?? ''
    )
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => s.length > 0);

    const baseAllowedSources =
      parsedSources.length > 0
        ? parsedSources
        : envAllowedSources.length > 0
          ? envAllowedSources
          : withdrawablePolicyEnabled && !useWithdrawalOverrideForPolicy
            ? [...APPROVED_ELIGIBLE_WITHDRAWABLE_SOURCES]
            : [];

    // Mặc định loại trừ các nguồn khuyến mãi/gamification (VIDEO_REWARD, LUCKY_SPIN, DAILY_CHECKIN, PRODUCT_VIEW)
    // trừ khi Admin bật cờ cho phép rõ ràng trong audit_metadata.allowPromoCashout = true.
    const metadataSource =
      useWithdrawalOverrideForPolicy && withdrawalOverride
        ? withdrawalOverride.audit_metadata
        : activeRow?.audit_metadata;
    const allowPromoCashout = Boolean(
      metadataSource &&
      typeof metadataSource === 'object' &&
      (metadataSource as Record<string, unknown>).allowPromoCashout === true,
    );
    const allowedWithdrawableSources = baseAllowedSources.filter(
      (src) =>
        allowPromoCashout ||
        !(NON_CASHOUT_PROMO_SOURCES as readonly string[]).includes(src),
    );

    const effectiveAt = activeRow?.effective_at
      ? new Date(activeRow.effective_at).toISOString()
      : new Date('2026-04-20T00:00:00.000Z').toISOString();
    const expiresAt = activeRow?.expires_at
      ? new Date(activeRow.expires_at).toISOString()
      : null;

    return {
      version,
      rateVersion: version,
      status,
      enabled,
      withdrawablePolicyEnabled,
      allowPromoCashout,
      allowedWithdrawableSources,
      nonCashoutPromoSources: allowPromoCashout
        ? []
        : [...NON_CASHOUT_PROMO_SOURCES],
      coinUnit: Number(coinUnitBig),
      vndUnit: Number(vndUnitBig),
      roundingMode,
      minCoinAmount,
      maxCoinAmount,
      feeType,
      flatFeeVnd,
      feeBps,
      minNetVnd,
      quoteTtlSeconds,
      effectiveAt,
      expiresAt,
    };
  }

  private async computeWithdrawableEligibility(
    manager: EntityManager,
    userId: number,
    availableCoin: number,
    rule: ConversionRuleSnapshotDto,
    requestedCoinAmount: number,
  ): Promise<{
    withdrawableCoinBalance: number;
    withdrawalEligible: boolean;
    withdrawalBlockedReason: string | null;
  }> {
    if (!rule.withdrawablePolicyEnabled) {
      return {
        withdrawableCoinBalance: 0,
        withdrawalEligible: false,
        withdrawalBlockedReason: 'WITHDRAWABLE_POLICY_NOT_ENABLED',
      };
    }

    if (rule.allowedWithdrawableSources.length === 0) {
      return {
        withdrawableCoinBalance: 0,
        withdrawalEligible: false,
        withdrawalBlockedReason: 'NO_WITHDRAWABLE_COIN_SOURCES_APPROVED',
      };
    }

    const [eligibleCredits, committedWithdrawalCoins] = await Promise.all([
      this.walletRepository.sumWithdrawableCoinCreditsBySources(
        manager,
        userId,
        rule.allowedWithdrawableSources,
      ),
      this.walletRepository.sumCommittedWithdrawalCoins(manager, userId),
    ]);
    const remainingEligibleCredits = Math.max(
      0,
      eligibleCredits - committedWithdrawalCoins,
    );
    const withdrawableCoinBalance = Math.max(
      0,
      Math.min(availableCoin, remainingEligibleCredits),
    );

    if (availableCoin < requestedCoinAmount) {
      return {
        withdrawableCoinBalance,
        withdrawalEligible: false,
        withdrawalBlockedReason: 'INSUFFICIENT_AVAILABLE_COIN',
      };
    }

    if (withdrawableCoinBalance < requestedCoinAmount) {
      return {
        withdrawableCoinBalance,
        withdrawalEligible: false,
        withdrawalBlockedReason:
          'INSUFFICIENT_WITHDRAWABLE_COIN_FROM_ALLOWED_SOURCES',
      };
    }

    return {
      withdrawableCoinBalance,
      withdrawalEligible: true,
      withdrawalBlockedReason: null,
    };
  }

  private mapConversionQuoteResponse(
    row: CoinConversionQuoteRow,
    idempotentReplay: boolean,
  ): ConversionQuoteResponseDto {
    const rawSnapshot =
      row.rule_snapshot && typeof row.rule_snapshot === 'object'
        ? row.rule_snapshot
        : {};
    const rateVersion = Number(row.rate_version ?? 1);
    const coinUnit = Number(row.coin_unit ?? 1);
    const vndUnit = Number(row.vnd_unit ?? 1000);
    const rawQuoteRounding = String(
      row.rounding_mode ?? rawSnapshot.roundingMode ?? 'FLOOR',
    ).toUpperCase();
    const roundingMode: ConversionRoundingMode = (
      CONVERSION_ROUNDING_MODES as readonly string[]
    ).includes(rawQuoteRounding)
      ? (rawQuoteRounding as ConversionRoundingMode)
      : 'FLOOR';
    const ruleEffectiveAt = row.rule_effective_at
      ? new Date(row.rule_effective_at).toISOString()
      : new Date().toISOString();

    const withdrawablePolicyEnabled = Boolean(
      rawSnapshot.withdrawablePolicyEnabled ?? false,
    );
    const withdrawableEligible = Boolean(row.withdrawable_eligible);
    const withdrawableCoinBalance = Math.max(
      0,
      Number(row.withdrawable_coin_balance ?? 0),
    );
    const coinAmount = Number(row.coin_amount);

    let withdrawalBlockedReason: string | null = null;
    if (!withdrawableEligible) {
      if (!withdrawablePolicyEnabled) {
        withdrawalBlockedReason = 'WITHDRAWABLE_POLICY_NOT_ENABLED';
      } else if (withdrawableCoinBalance < coinAmount) {
        withdrawalBlockedReason =
          'INSUFFICIENT_WITHDRAWABLE_COIN_FROM_ALLOWED_SOURCES';
      } else {
        withdrawalBlockedReason = 'WITHDRAWAL_ELIGIBILITY_BLOCKED';
      }
    }

    const ruleSnapshot: ConversionRuleSnapshotDto = {
      version: Number(rawSnapshot.version ?? rateVersion),
      rateVersion: Number(rawSnapshot.rateVersion ?? rateVersion),
      status: String(rawSnapshot.status ?? 'ACTIVE'),
      enabled:
        rawSnapshot.enabled !== undefined ? Boolean(rawSnapshot.enabled) : true,
      withdrawablePolicyEnabled,
      allowPromoCashout: Boolean(rawSnapshot.allowPromoCashout ?? false),
      allowedWithdrawableSources: Array.isArray(
        rawSnapshot.allowedWithdrawableSources,
      )
        ? rawSnapshot.allowedWithdrawableSources.map((s) => String(s))
        : [],
      nonCashoutPromoSources: Array.isArray(rawSnapshot.nonCashoutPromoSources)
        ? rawSnapshot.nonCashoutPromoSources.map((s) => String(s))
        : rawSnapshot.allowPromoCashout === true
          ? []
          : [...NON_CASHOUT_PROMO_SOURCES],
      coinUnit: Number(rawSnapshot.coinUnit ?? coinUnit),
      vndUnit: Number(rawSnapshot.vndUnit ?? vndUnit),
      roundingMode,
      minCoinAmount: Number(rawSnapshot.minCoinAmount ?? 50),
      maxCoinAmount: Number(rawSnapshot.maxCoinAmount ?? 10000),
      feeType: (CONVERSION_FEE_TYPES as readonly string[]).includes(
        String(rawSnapshot.feeType ?? 'FLAT'),
      )
        ? (String(rawSnapshot.feeType) as ConversionFeeType)
        : 'FLAT',
      flatFeeVnd: Number(rawSnapshot.flatFeeVnd ?? 0),
      feeBps: Number(rawSnapshot.feeBps ?? 0),
      minNetVnd: Number(rawSnapshot.minNetVnd ?? 10000),
      quoteTtlSeconds: Number(rawSnapshot.quoteTtlSeconds ?? 300),
      effectiveAt: String(rawSnapshot.effectiveAt ?? ruleEffectiveAt),
      expiresAt:
        rawSnapshot.expiresAt !== null && rawSnapshot.expiresAt !== undefined
          ? String(rawSnapshot.expiresAt)
          : null,
    };

    const status: ConversionQuoteStatus =
      row.status === 'USED' ||
      row.status === 'EXPIRED' ||
      row.status === 'CANCELLED'
        ? row.status
        : 'ACTIVE';

    return {
      quoteId: row.id,
      ownerUserId: Number(row.user_id),
      userId: Number(row.user_id),
      coinAmount,
      grossVnd: Number(row.gross_vnd),
      feeVnd: Number(row.fee_vnd),
      netVnd: Number(row.net_vnd),
      coinUnit,
      vndUnit,
      roundingMode,
      rateVersion,
      version: rateVersion,
      ruleEffectiveAt,
      expiresAt: new Date(row.expires_at).toISOString(),
      status,
      coinLocked: false,
      lockedCoinDelta: 0,
      withdrawablePolicyEnabled,
      withdrawableCoinBalance,
      withdrawalEligible: withdrawableEligible,
      withdrawalBlockedReason,
      ruleSnapshot,
      idempotentReplay,
      createdAt: row.created_at
        ? new Date(row.created_at).toISOString()
        : new Date().toISOString(),
    };
  }

  /**
   * M10: `GET /api/v1/wallet/bank-accounts/supported-banks`
   * Trả danh sách các ngân hàng đang được Admin cấu hình cho phép (`supported_bank.enabled = true`,
   * loại bỏ nguồn `TEST_ONLY` trên Production) để khách hàng lựa chọn khi thêm tài khoản thụ hưởng.
   */
  async listSupportedBanksForUserBankAccount(): Promise<WalletSupportedBankListResponseDto> {
    const [configuredBanks, vietQrBanks] = await Promise.all([
      this.walletRepository.findAllConfiguredSupportedBanks(
        this.dataSource.manager,
      ),
      this.bankAccountVerificationService
        ? this.bankAccountVerificationService.listVietQrBanks()
        : Promise.resolve(null),
    ]);
    const isProduction =
      this.configService?.get('app', { infer: true })?.isProduction ??
      process.env.NODE_ENV === 'production';
    const enforced =
      configuredBanks.length > 0 ||
      process.env.BILLING_ENFORCE_SUPPORTED_BANK_FOR_WALLET === 'true';

    const vietQrByBin = new Map(
      (vietQrBanks ?? []).map((bank) => [bank.bankBin, bank]),
    );

    if (configuredBanks.length > 0 || enforced) {
      const items: WalletSupportedBankItemDto[] = configuredBanks
        .filter(
          (row) =>
            Boolean(row.enabled) &&
            row.supports_withdrawal !== false &&
            (row.deleted_at === null || row.deleted_at === undefined) &&
            !(
              isProduction &&
              String(row.source ?? '').toUpperCase() === 'TEST_ONLY'
            ),
        )
        .map((row) => {
          const bankBin = String(row.bank_bin);
          const vietQrMeta = vietQrByBin.get(bankBin);
          return {
            bankBIN: bankBin,
            bankBin,
            bankCode: String(row.bank_code ?? vietQrMeta?.bankCode ?? bankBin),
            bankName: String(
              row.bank_name ?? vietQrMeta?.bankName ?? row.bank_code ?? bankBin,
            ),
            shortName:
              typeof row.short_name === 'string' &&
              row.short_name.trim().length > 0
                ? row.short_name.trim()
                : (vietQrMeta?.shortName ?? null),
            logoUrl:
              typeof row.logo_url === 'string' &&
              row.logo_url.trim().length > 0 &&
              isValidBankLogoUrl(row.logo_url)
                ? row.logo_url.trim()
                : (vietQrMeta?.logoUrl ?? null),
            provider: String(row.provider ?? 'VIETQR'),
            displayOrder: Number(row.display_order ?? 100),
          };
        });

      return {
        enforced,
        total: items.length,
        items,
      };
    }

    const vietQrItems: WalletSupportedBankItemDto[] = (vietQrBanks ?? []).map(
      (bank, index) => ({
        bankBIN: bank.bankBin,
        bankBin: bank.bankBin,
        bankCode: bank.bankCode,
        bankName: bank.bankName,
        shortName: bank.shortName,
        logoUrl: bank.logoUrl,
        provider: 'VIETQR',
        displayOrder: index + 1,
      }),
    );

    return {
      enforced: false,
      total: vietQrItems.length,
      items: vietQrItems,
    };
  }

  private async resolveSandboxBankHolderNameHint(
    userId: number,
  ): Promise<string | null> {
    const { clientId, apiKey } = resolveVietQrLookupCredentials();
    const hasVietQrKeys = clientId.length > 0 && apiKey.length > 0;
    const sandboxLookupEnabled =
      (process.env.VIETQR_SANDBOX_LOOKUP_ENABLED ?? '').trim().toLowerCase() ===
      'true';
    if (hasVietQrKeys || !sandboxLookupEnabled) {
      return null;
    }

    try {
      const existingAccounts = await this.walletRepository.findUserBankAccounts(
        this.dataSource.manager,
        userId,
        false,
      );
      const existingName = existingAccounts
        .map((acc) =>
          typeof acc.account_name === 'string' ? acc.account_name.trim() : '',
        )
        .find((name) => name.length > 0);
      if (existingName) {
        return existingName;
      }
    } catch {
      // Bỏ qua lỗi đọc DB cục bộ, thử đọc hồ sơ từ user-service
    }

    if (!this.http) {
      return null;
    }

    try {
      const baseUrl = getServiceUrl('user-service').replace(/\/+$/, '');
      const userRes = await this.http.request<{
        fullName?: string | null;
        firstName?: string | null;
        lastName?: string | null;
        name?: string | null;
      }>({
        serviceName: 'user-service',
        url: `${baseUrl}/api/v1/users/${userId}`,
        method: 'GET',
        timeoutMs: 2000,
        maxRetries: 0,
      });
      const data = userRes.data;
      const fullName =
        (typeof data?.fullName === 'string' && data.fullName.trim()) ||
        (typeof data?.name === 'string' && data.name.trim()) ||
        [data?.firstName, data?.lastName]
          .filter(
            (part): part is string =>
              typeof part === 'string' && part.trim().length > 0,
          )
          .join(' ')
          .trim();
      return fullName.length > 0 ? fullName : null;
    } catch {
      return null;
    }
  }

  /**
   * M10: `POST /api/v1/wallet/bank-accounts/lookup`
   * Tra cứu tên chủ tài khoản ngân hàng trực tiếp qua VietQR (`/v2/lookup`) trước khi người dùng lưu tài khoản nhận tiền.
   * Không bao giờ lưu hay ghi log số tài khoản thô.
   */
  async lookupUserBankAccount(
    userId: number,
    dto: LookupUserBankAccountDto,
    rawBody?: Record<string, unknown>,
  ): Promise<LookupUserBankAccountResponseDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    const rawBankBin =
      rawBody?.bankBIN !== undefined
        ? rawBody.bankBIN
        : rawBody?.bankBin !== undefined
          ? rawBody.bankBin
          : (dto.bankBIN ?? dto.bankBin);
    if (typeof rawBankBin !== 'string') {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_BIN',
        message:
          'bankBIN bắt buộc là chuỗi số (6-12 chữ số, bảo toàn chữ số 0 ở đầu).',
      });
    }
    const bankBin = rawBankBin.trim();
    if (!/^[0-9]{6,12}$/.test(bankBin)) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_BIN',
        message: 'bankBIN phải gồm từ 6 đến 12 chữ số.',
      });
    }

    const accountNumber =
      typeof dto.accountNumber === 'string'
        ? dto.accountNumber.replace(/[\s-]+/g, '').trim()
        : '';
    if (!/^[0-9]{6,20}$/.test(accountNumber)) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_ACCOUNT_NUMBER',
        message: 'Số tài khoản ngân hàng phải gồm từ 6 đến 20 chữ số.',
      });
    }

    const expectedAccountName =
      typeof dto.accountName === 'string'
        ? normalizeBankHolderNameForComparison(dto.accountName)
        : '';
    if (
      expectedAccountName.length < 2 ||
      expectedAccountName.length > 120 ||
      !/^[A-Z0-9 .,'-]+$/.test(expectedAccountName)
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_ACCOUNT_NAME',
        message:
          'Vui lòng nhập đầy đủ tên chủ tài khoản (in hoa không dấu, từ 2 đến 120 ký tự) trước khi tra cứu.',
      });
    }

    const supported = await this.listSupportedBanksForUserBankAccount();
    const matchedBank =
      supported.items.find((item) => item.bankBin === bankBin) ?? null;
    if (supported.enforced && !matchedBank) {
      throw new BadRequestException({
        errorCode: 'UNSUPPORTED_USER_BANK_BIN',
        message: `Ngân hàng với mã BIN ${bankBin} chưa được kích hoạt hỗ trợ rút tiền.`,
      });
    }

    if (!this.bankAccountVerificationService) {
      throw markPassthroughHttpException(
        new ServiceUnavailableException({
          errorCode: 'BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED',
          message: 'Dịch vụ tra cứu tài khoản ngân hàng VietQR chưa sẵn sàng.',
        }),
      );
    }

    const fallbackAccountNameHint =
      await this.resolveSandboxBankHolderNameHint(normalizedUserId);
    const inquiry =
      await this.bankAccountVerificationService.inquireAccountHolder({
        bankBin,
        accountNumber,
        fallbackAccountNameHint,
      });

    const checkedAt = new Date().toISOString();
    if (inquiry.status === 'FOUND') {
      const normalizedProviderName = normalizeBankHolderNameForComparison(
        inquiry.accountName,
      );
      if (normalizedProviderName !== expectedAccountName) {
        return {
          found: false,
          matched: false,
          bankBIN: bankBin,
          bankBin,
          bankName: matchedBank?.shortName ?? matchedBank?.bankName ?? null,
          accountName: null,
          provider: 'VIETQR_NAPAS',
          reasonCode: 'ACCOUNT_NAME_MISMATCH',
          message:
            'Tên chủ tài khoản không khớp với số tài khoản tại ngân hàng đã chọn. Vui lòng kiểm tra lại.',
          checkedAt,
        };
      }

      return {
        found: true,
        matched: true,
        bankBIN: bankBin,
        bankBin,
        bankName: matchedBank?.shortName ?? matchedBank?.bankName ?? null,
        accountName: normalizedProviderName,
        provider: 'VIETQR_NAPAS',
        reasonCode: 'FOUND',
        message: 'Thông tin tài khoản ngân hàng hợp lệ và trùng khớp.',
        checkedAt,
      };
    }

    return {
      found: false,
      matched: false,
      bankBIN: bankBin,
      bankBin,
      bankName: matchedBank?.shortName ?? matchedBank?.bankName ?? null,
      accountName: null,
      provider: 'VIETQR_NAPAS',
      reasonCode: 'BANK_ACCOUNT_NOT_FOUND',
      message:
        'Không tìm thấy số tài khoản hợp lệ tại ngân hàng đã chọn. Vui lòng kiểm tra lại.',
      checkedAt,
    };
  }

  /**
   * M10 (P27): `GET /api/v1/wallet/bank-accounts`
   * Trả danh sách tài khoản ngân hàng của người dùng (`userId` từ JWT).
   * - Kiểm tra khóa mã hóa từ biến môi trường (`resolveBankAccountEncryptionKey`); nếu thiếu trên Production
   *   hoặc bị vô hiệu hóa thì từ chối truy cập dữ liệu nhạy cảm (`503 BANK_ENCRYPTION_KEY_NOT_CONFIGURED`).
   * - Tuyệt đối chỉ trả `maskedAccount` (`****1234`), `last4`, `accountLast4`; không bao giờ trả số tài khoản gốc
   *   hoặc bản mã hóa `account_number_encrypted`.
   */
  async listUserBankAccounts(
    userId: number,
    query: ListUserBankAccountsQueryDto = {},
  ): Promise<UserBankAccountListResponseDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    // Fail-closed nếu thiếu hoặc sai khóa mã hóa tài khoản ngân hàng
    const encryptionKey = this.resolveBankAccountEncryptionKey();

    const includeDisabled = Boolean(query.includeDisabled === true);
    const maxAllowedActiveAccounts = Math.max(
      1,
      Number(process.env.BILLING_MAX_BANK_ACCOUNTS_PER_USER ?? 5),
    );

    const [rows, activeCount, configuredBanks] = await Promise.all([
      this.walletRepository.findUserBankAccounts(
        this.dataSource.manager,
        normalizedUserId,
        includeDisabled,
      ),
      this.walletRepository.countActiveUserBankAccounts(
        this.dataSource.manager,
        normalizedUserId,
      ),
      this.walletRepository.findAllConfiguredSupportedBanks(
        this.dataSource.manager,
      ),
    ]);
    const supportedByBin = new Map(
      configuredBanks.map((bank) => [String(bank.bank_bin), bank]),
    );

    return {
      userId: normalizedUserId,
      activeCount,
      maxAllowedActiveAccounts,
      items: rows.map((row) =>
        this.mapUserBankAccountItem(row, {
          encryptionKey,
          supportedBank: supportedByBin.get(String(row.bank_bin)) ?? null,
        }),
      ),
    };
  }

  /**
   * M10 (P27): `POST /api/v1/wallet/bank-accounts`
   * Thêm mới tài khoản ngân hàng thụ hưởng cho người dùng (`userId` từ JWT):
   * - Kiểm tra khóa mã hóa `BILLING_BANK_ACCOUNT_ENCRYPTION_KEY` (fail-closed `503` nếu thiếu/yếu).
   * - Kiểm tra `bankBIN` dạng chuỗi số 6-12 chữ số (bảo toàn chữ số `0` ở đầu).
   * - Mã hóa `accountNumber` ở trạng thái lưu trữ (`AES-256-GCM`, định dạng `enc:v1:...`), tính `account_number_hash`
   *   (`HMAC-SHA256`) để chống trùng lặp mà không lưu plaintext.
   * - Giới hạn số lượng tài khoản ngân hàng đang `ACTIVE` trên mỗi user (`403 BANK_ACCOUNT_LIMIT_EXCEEDED`).
   * - Mặc định `isVerified = false`, `verificationStatus = 'UNVERIFIED'`; chặn client tự gán `isVerified = true`.
   * - Không bao giờ ghi log số tài khoản và chỉ trả về dữ liệu đã che (`maskedAccount`, `last4`).
   */
  async createUserBankAccount(
    userId: number,
    dto: CreateUserBankAccountDto,
    idempotencyKeyHeader?: string,
    rawBody?: Record<string, unknown>,
  ): Promise<UserBankAccountItemDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    this.assertNoClientBankAccountOverride(dto, rawBody);
    const encryptionKey = this.resolveBankAccountEncryptionKey();

    // Kiểm tra bankBIN / bankBin phải là chuỗi số 6-12 chữ số (không chấp nhận kiểu number làm mất số 0 đầu)
    const rawBankBin =
      rawBody?.bankBIN !== undefined
        ? rawBody.bankBIN
        : rawBody?.bankBin !== undefined
          ? rawBody.bankBin
          : (dto.bankBIN ?? dto.bankBin);
    if (typeof rawBankBin !== 'string') {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_BIN',
        message:
          'Mã BIN ngân hàng (bankBIN) bắt buộc là chuỗi số 6-12 chữ số để bảo toàn chữ số 0 ở đầu.',
      });
    }
    const bankBin = rawBankBin.trim();
    if (!/^[0-9]{6,12}$/.test(bankBin)) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_BIN',
        message: 'Mã BIN ngân hàng (bankBIN) phải gồm từ 6 đến 12 chữ số.',
      });
    }
    if (
      dto.bankBIN !== undefined &&
      dto.bankBin !== undefined &&
      dto.bankBIN.trim() !== dto.bankBin.trim()
    ) {
      throw new BadRequestException({
        errorCode: 'CONFLICTING_BANK_BIN',
        message: 'bankBIN và bankBin không khớp nhau.',
      });
    }

    const bankName =
      typeof dto.bankName === 'string' ? dto.bankName.trim() : '';
    if (bankName.length < 2 || bankName.length > 120) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_NAME',
        message: 'Tên ngân hàng (bankName) phải từ 2 đến 120 ký tự.',
      });
    }

    const accountName =
      typeof dto.accountName === 'string'
        ? dto.accountName.trim().replace(/\s+/g, ' ').toUpperCase()
        : '';
    if (
      accountName.length < 2 ||
      accountName.length > 120 ||
      !/^[A-Z0-9 .,'-]+$/.test(accountName)
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_ACCOUNT_NAME',
        message:
          'Tên chủ tài khoản (accountName) phải viết hoa không dấu, từ 2 đến 120 ký tự.',
      });
    }

    const rawAccountNumber =
      rawBody?.accountNumber !== undefined
        ? rawBody.accountNumber
        : dto.accountNumber;
    if (typeof rawAccountNumber !== 'string') {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_ACCOUNT_NUMBER',
        message: 'Số tài khoản ngân hàng (accountNumber) phải là chuỗi chữ số.',
      });
    }
    const normalizedAccountNumber = rawAccountNumber
      .trim()
      .replace(/[\s-]+/g, '');
    if (!/^[0-9]{6,20}$/.test(normalizedAccountNumber)) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_ACCOUNT_NUMBER',
        message:
          'Số tài khoản ngân hàng phải gồm từ 6 đến 20 chữ số (không chấp nhận chuỗi đã che hoặc ký tự đặc biệt).',
      });
    }

    const accountLast4 = normalizedAccountNumber.slice(-4);
    const maskedAccount = `****${accountLast4}`;
    const accountNumberEncrypted = encryptMandateSecret(
      normalizedAccountNumber,
      encryptionKey,
    );
    const accountNumberHash = createHmac('sha256', encryptionKey)
      .update(`${bankBin}:${normalizedAccountNumber}`, 'utf8')
      .digest('hex');

    const idempotencyKey = this.resolveConversionQuoteIdempotencyKey(
      dto.idempotencyKey,
      idempotencyKeyHeader,
    );
    const maxAllowedActiveAccounts = Math.max(
      1,
      Number(process.env.BILLING_MAX_BANK_ACCOUNTS_PER_USER ?? 5),
    );
    const isProduction =
      this.configService?.get('app', { infer: true })?.isProduction ??
      process.env.NODE_ENV === 'production';

    // Tiền kiểm nhanh (ngoài write-transaction) để tránh gọi VietQR thừa khi replay/trùng/vượt hạn mức
    if (idempotencyKey) {
      const existingByKey =
        await this.walletRepository.findUserBankAccountByUserAndIdempotencyKey(
          this.dataSource.manager,
          normalizedUserId,
          idempotencyKey,
        );
      if (existingByKey) {
        if (
          existingByKey.bank_bin !== bankBin ||
          existingByKey.account_number_hash !== accountNumberHash
        ) {
          throw new ConflictException({
            errorCode: 'IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
            message:
              'Idempotency-Key đã được sử dụng cho một thông tin tài khoản ngân hàng khác.',
          });
        }
        const replayConfiguredBanks =
          await this.walletRepository.findAllConfiguredSupportedBanks(
            this.dataSource.manager,
          );
        const replaySupportedBank =
          replayConfiguredBanks.find(
            (bank) => String(bank.bank_bin) === String(existingByKey.bank_bin),
          ) ?? null;
        return this.mapUserBankAccountItem(existingByKey, {
          encryptionKey,
          supportedBank: replaySupportedBank,
        });
      }
    }

    const preCheckBanks =
      await this.walletRepository.findAllConfiguredSupportedBanks(
        this.dataSource.manager,
      );
    const preCheckEnforceSupportedBank =
      preCheckBanks.length > 0 ||
      process.env.BILLING_ENFORCE_SUPPORTED_BANK_FOR_WALLET === 'true';
    const preCheckMatchedBank =
      preCheckBanks.find((bank) => String(bank.bank_bin) === bankBin) ?? null;
    if (preCheckEnforceSupportedBank) {
      const isAllowedBank =
        preCheckMatchedBank !== null &&
        Boolean(preCheckMatchedBank.enabled) &&
        preCheckMatchedBank.supports_withdrawal !== false &&
        (preCheckMatchedBank.deleted_at === null ||
          preCheckMatchedBank.deleted_at === undefined) &&
        !(
          isProduction &&
          String(preCheckMatchedBank.source ?? '').toUpperCase() === 'TEST_ONLY'
        );
      if (!isAllowedBank) {
        throw new UnprocessableEntityException({
          errorCode: 'UNSUPPORTED_USER_BANK_BIN',
          message:
            'Ngân hàng này hiện chưa được Admin cấu hình cho phép liên kết tài khoản thụ hưởng.',
          bankBIN: bankBin,
        });
      }
    }

    const preCheckDuplicate =
      await this.walletRepository.findActiveUserBankAccountByDedupe(
        this.dataSource.manager,
        normalizedUserId,
        bankBin,
        accountNumberHash,
      );
    if (preCheckDuplicate) {
      throw new ConflictException({
        errorCode: 'DUPLICATE_BANK_ACCOUNT',
        message:
          'Tài khoản ngân hàng này đã tồn tại trong danh sách hoạt động của bạn.',
      });
    }

    const preCheckActiveCount =
      await this.walletRepository.countActiveUserBankAccounts(
        this.dataSource.manager,
        normalizedUserId,
      );
    if (preCheckActiveCount >= maxAllowedActiveAccounts) {
      throw new ForbiddenException({
        errorCode: 'BANK_ACCOUNT_LIMIT_EXCEEDED',
        message: `Mỗi người dùng chỉ được lưu tối đa ${maxAllowedActiveAccounts} tài khoản ngân hàng đang hoạt động.`,
        maxAllowedActiveAccounts,
      });
    }

    // Xác thực trực tiếp số tài khoản + đối chiếu tên chủ tài khoản qua VietQR trước khi lưu (ngoài DB transaction)
    const requireVerificationOnCreate =
      isProduction ||
      (process.env.BILLING_REQUIRE_BANK_LOOKUP_ON_CREATE ?? '')
        .trim()
        .toLowerCase() === 'true' ||
      Boolean(
        this.bankAccountVerificationService?.isLookupProviderConfigured(),
      );

    let verifiedByProvider: {
      provider: string;
      verifiedAt: Date;
    } | null = null;

    if (requireVerificationOnCreate) {
      if (!this.bankAccountVerificationService) {
        throw markPassthroughHttpException(
          new ServiceUnavailableException({
            errorCode: 'BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED',
            message:
              'Dịch vụ tra cứu tài khoản ngân hàng VietQR chưa sẵn sàng.',
          }),
        );
      }

      const fallbackAccountNameHint =
        await this.resolveSandboxBankHolderNameHint(normalizedUserId);
      const inquiry =
        await this.bankAccountVerificationService.inquireAccountHolder({
          bankBin,
          accountNumber: normalizedAccountNumber,
          fallbackAccountNameHint,
        });

      if (inquiry.status === 'NOT_FOUND') {
        throw new UnprocessableEntityException({
          errorCode: 'BANK_ACCOUNT_NOT_FOUND',
          message:
            'Không tìm thấy số tài khoản hợp lệ tại ngân hàng đã chọn. Vui lòng kiểm tra lại.',
        });
      }

      const expectedHolder = normalizeBankHolderNameForComparison(accountName);
      const providerHolder = normalizeBankHolderNameForComparison(
        inquiry.accountName,
      );
      if (expectedHolder !== providerHolder) {
        throw new UnprocessableEntityException({
          errorCode: 'ACCOUNT_NAME_MISMATCH',
          message:
            'Tên chủ tài khoản không khớp với số tài khoản tại ngân hàng đã chọn. Vui lòng kiểm tra lại.',
        });
      }

      verifiedByProvider = {
        provider: inquiry.provider,
        verifiedAt: new Date(),
      };
    }

    return this.dataSource.transaction(async (manager) => {
      if (idempotencyKey) {
        const existingByKey =
          await this.walletRepository.findUserBankAccountByUserAndIdempotencyKey(
            manager,
            normalizedUserId,
            idempotencyKey,
          );
        if (existingByKey) {
          if (
            existingByKey.bank_bin !== bankBin ||
            existingByKey.account_number_hash !== accountNumberHash
          ) {
            throw new ConflictException({
              errorCode: 'IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
              message:
                'Idempotency-Key đã được sử dụng cho một thông tin tài khoản ngân hàng khác.',
            });
          }
          const replayConfiguredBanks =
            await this.walletRepository.findAllConfiguredSupportedBanks(
              manager,
            );
          const replaySupportedBank =
            replayConfiguredBanks.find(
              (bank) =>
                String(bank.bank_bin) === String(existingByKey.bank_bin),
            ) ?? null;
          return this.mapUserBankAccountItem(existingByKey, {
            encryptionKey,
            supportedBank: replaySupportedBank,
          });
        }
      }

      const configuredBanks =
        await this.walletRepository.findAllConfiguredSupportedBanks(manager);
      const enforceSupportedBank =
        configuredBanks.length > 0 ||
        process.env.BILLING_ENFORCE_SUPPORTED_BANK_FOR_WALLET === 'true';
      const matchedSupportedBank =
        configuredBanks.find((bank) => String(bank.bank_bin) === bankBin) ??
        null;

      if (enforceSupportedBank) {
        const isAllowedBank =
          matchedSupportedBank !== null &&
          Boolean(matchedSupportedBank.enabled) &&
          matchedSupportedBank.supports_withdrawal !== false &&
          (matchedSupportedBank.deleted_at === null ||
            matchedSupportedBank.deleted_at === undefined) &&
          !(
            isProduction &&
            String(matchedSupportedBank.source ?? '').toUpperCase() ===
              'TEST_ONLY'
          );
        if (!isAllowedBank) {
          throw new UnprocessableEntityException({
            errorCode: 'UNSUPPORTED_USER_BANK_BIN',
            message:
              'Ngân hàng này hiện chưa được Admin cấu hình cho phép liên kết tài khoản thụ hưởng.',
            bankBIN: bankBin,
          });
        }
      }

      const duplicateActive =
        await this.walletRepository.findActiveUserBankAccountByDedupe(
          manager,
          normalizedUserId,
          bankBin,
          accountNumberHash,
        );
      if (duplicateActive) {
        throw new ConflictException({
          errorCode: 'DUPLICATE_BANK_ACCOUNT',
          message:
            'Tài khoản ngân hàng này đã tồn tại trong danh sách hoạt động của bạn.',
        });
      }

      const activeCount =
        await this.walletRepository.countActiveUserBankAccounts(
          manager,
          normalizedUserId,
        );
      if (activeCount >= maxAllowedActiveAccounts) {
        throw new ForbiddenException({
          errorCode: 'BANK_ACCOUNT_LIMIT_EXCEEDED',
          message: `Mỗi người dùng chỉ được lưu tối đa ${maxAllowedActiveAccounts} tài khoản ngân hàng đang hoạt động.`,
          maxAllowedActiveAccounts,
        });
      }

      const now = new Date();
      const inserted = await this.walletRepository.insertUserBankAccount(
        manager,
        {
          id: randomUUID(),
          userId: normalizedUserId,
          bankBin,
          bankName,
          accountName,
          accountNumberEncrypted,
          accountNumberHash,
          accountLast4,
          maskedAccount,
          isVerified: Boolean(verifiedByProvider),
          verificationStatus: verifiedByProvider ? 'VERIFIED' : 'UNVERIFIED',
          verifiedAt: verifiedByProvider ? verifiedByProvider.verifiedAt : null,
          idempotencyKey,
          auditMetadata: {
            encryptionScheme: 'AES-256-GCM:enc:v1',
            verificationSource: verifiedByProvider
              ? verifiedByProvider.provider
              : 'NONE_PROVIDER_NOT_VERIFIED',
            supportedBankChecked: enforceSupportedBank,
            supportedBankCode: matchedSupportedBank?.bank_code ?? null,
            createdAtIso: now.toISOString(),
          },
          now,
        },
      );

      return this.mapUserBankAccountItem(inserted, {
        encryptionKey,
        supportedBank: matchedSupportedBank,
      });
    });
  }

  /**
   * M10 (P27): `DELETE /api/v1/wallet/bank-accounts/:id`
   * Vô hiệu hóa mềm (`soft disable`, mặc định) hoặc xóa vĩnh viễn (`permanent = true`) tài khoản ngân hàng
   * của chính chủ sở hữu (`userId` từ JWT):
   * - Kiểm tra chính chủ (`403 FORBIDDEN_BANK_ACCOUNT_OWNER`).
   * - Mặc định (`permanent != true`): chỉ cập nhật `status = 'DISABLED'`, `disabled_at = NOW()`.
   * - Khi `permanent === true`: chặn với `409 BANK_ACCOUNT_HAS_ACTIVE_WITHDRAWAL` nếu đang có đơn rút tiền
   *   chờ xử lý (`PENDING`/`APPROVED`/`PROCESSING_PAYOUT`); nếu không có thì xóa hẳn bản ghi khỏi `user_bank_account`
   *   (mọi snapshot rút tiền lịch sử trong `coin_withdrawal_request.bank_account_snapshot` vẫn được bảo toàn).
   */
  async deleteUserBankAccount(
    userId: number,
    bankAccountId: string,
    body: DeleteUserBankAccountBodyDto = {},
    query?: { permanent?: boolean },
  ): Promise<DeleteUserBankAccountResponseDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    const trimmedId =
      typeof bankAccountId === 'string' ? bankAccountId.trim() : '';
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        trimmedId,
      )
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_ACCOUNT_ID',
        message: 'ID tài khoản ngân hàng phải là UUID hợp lệ.',
      });
    }

    this.resolveBankAccountEncryptionKey();

    const isPermanentDelete =
      body.permanent === true || query?.permanent === true;

    return this.dataSource.transaction(async (manager) => {
      const existing =
        await this.walletRepository.findUserBankAccountByIdForUpdate(
          manager,
          trimmedId,
        );
      if (!existing) {
        throw new NotFoundException({
          errorCode: 'BANK_ACCOUNT_NOT_FOUND',
          message: `Không tìm thấy tài khoản ngân hàng #${trimmedId}.`,
        });
      }

      if (Number(existing.user_id) !== normalizedUserId) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_BANK_ACCOUNT_OWNER',
          message:
            'Tài khoản ngân hàng thuộc về người dùng khác; nghiêm cấm truy cập hoặc vô hiệu hóa chéo tài khoản.',
        });
      }

      const now = new Date();

      if (isPermanentDelete) {
        const activeWithdrawalsCount =
          await this.walletRepository.countActiveWithdrawalsForBankAccount(
            manager,
            {
              bankAccountId: existing.id,
              userId: normalizedUserId,
            },
          );
        if (activeWithdrawalsCount > 0) {
          throw new ConflictException({
            errorCode: 'BANK_ACCOUNT_HAS_ACTIVE_WITHDRAWAL',
            message:
              'Tài khoản ngân hàng đang có yêu cầu rút tiền chờ xử lý nên chưa thể xóa vĩnh viễn.',
          });
        }

        const deletedRow =
          await this.walletRepository.hardDeleteUserBankAccount(manager, {
            id: existing.id,
            userId: normalizedUserId,
          });
        const target = deletedRow ?? existing;

        return {
          id: target.id,
          userId: normalizedUserId,
          bankBIN: String(target.bank_bin),
          bankBin: String(target.bank_bin),
          bankName: target.bank_name,
          accountName: target.account_name,
          maskedAccount: target.masked_account,
          last4: target.account_last4,
          accountLast4: target.account_last4,
          status: 'DISABLED',
          disabledAt: target.disabled_at
            ? new Date(target.disabled_at).toISOString()
            : now.toISOString(),
          deletionMode: 'HARD_DELETED',
          deleted: true,
          historicalSnapshotsPreserved: true,
          idempotentReplay: false,
        };
      }

      if (existing.status === 'DISABLED' && existing.disabled_at) {
        return {
          id: existing.id,
          userId: normalizedUserId,
          bankBIN: String(existing.bank_bin),
          bankBin: String(existing.bank_bin),
          bankName: existing.bank_name,
          accountName: existing.account_name,
          maskedAccount: existing.masked_account,
          last4: existing.account_last4,
          accountLast4: existing.account_last4,
          status: 'DISABLED',
          disabledAt: new Date(existing.disabled_at).toISOString(),
          deletionMode: 'SOFT_DISABLED',
          deleted: false,
          historicalSnapshotsPreserved: true,
          idempotentReplay: true,
        };
      }

      const disableReason =
        typeof body.reason === 'string' && body.reason.trim().length > 0
          ? body.reason.trim()
          : 'USER_SOFT_DISABLED';
      const updated = await this.walletRepository.softDisableUserBankAccount(
        manager,
        {
          id: existing.id,
          userId: normalizedUserId,
          disableReason,
          now,
        },
      );
      const target = updated ?? existing;

      return {
        id: target.id,
        userId: normalizedUserId,
        bankBIN: String(target.bank_bin),
        bankBin: String(target.bank_bin),
        bankName: target.bank_name,
        accountName: target.account_name,
        maskedAccount: target.masked_account,
        last4: target.account_last4,
        accountLast4: target.account_last4,
        status: 'DISABLED',
        disabledAt: target.disabled_at
          ? new Date(target.disabled_at).toISOString()
          : now.toISOString(),
        deletionMode: 'SOFT_DISABLED',
        deleted: false,
        historicalSnapshotsPreserved: true,
        idempotentReplay: false,
      };
    });
  }

  /**
   * M10: `POST /api/v1/wallet/bank-accounts/:id/verify`
   * Xác minh trực tiếp chủ tài khoản ngân hàng qua VietQR Account Lookup:
   * - Kiểm tra chính chủ (`403 FORBIDDEN_BANK_ACCOUNT_OWNER`) và trạng thái `ACTIVE` (`422 BANK_ACCOUNT_DISABLED`).
   * - Giải mã `account_number_encrypted` trong bộ nhớ (không ghi log, không trả ra API), gọi cổng tra cứu theo
   *   `bankBIN` + `accountNumber` ngoài transaction DB để không giữ khóa hàng khi gọi mạng.
   * - So khớp tên chủ tài khoản đã chuẩn hóa in hoa không dấu:
   *   - Khớp → cập nhật `is_verified = TRUE`, `verification_status = 'VERIFIED'`, `verified_at = NOW()`.
   *   - Không khớp hoặc số tài khoản không tồn tại → cập nhật `is_verified = FALSE`, `verification_status = 'FAILED'`, `verified_at = NULL`.
   *   - Provider chưa cấu hình hoặc tạm dừng tính năng → fail-closed `503` (giữ nguyên trạng thái, tuyệt đối không giả lập `VERIFIED`).
   */
  async verifyUserBankAccount(
    userId: number,
    bankAccountId: string,
    body: VerifyUserBankAccountBodyDto = {},
  ): Promise<VerifyUserBankAccountResponseDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    const trimmedId =
      typeof bankAccountId === 'string' ? bankAccountId.trim() : '';
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        trimmedId,
      )
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_ACCOUNT_ID',
        message: 'ID tài khoản ngân hàng phải là UUID hợp lệ.',
      });
    }

    const encryptionKey = this.resolveBankAccountEncryptionKey();

    const existing = await this.walletRepository.findUserBankAccountById(
      this.dataSource.manager,
      trimmedId,
    );
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'BANK_ACCOUNT_NOT_FOUND',
        message: `Không tìm thấy tài khoản ngân hàng #${trimmedId}.`,
      });
    }

    if (Number(existing.user_id) !== normalizedUserId) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_BANK_ACCOUNT_OWNER',
        message:
          'Tài khoản ngân hàng thuộc về người dùng khác; nghiêm cấm xác minh chéo tài khoản.',
      });
    }

    if (existing.status !== 'ACTIVE' || existing.disabled_at !== null) {
      throw new UnprocessableEntityException({
        errorCode: 'BANK_ACCOUNT_DISABLED',
        message:
          'Tài khoản ngân hàng đã bị vô hiệu hóa mềm; không thể thực hiện xác minh.',
      });
    }

    if (
      existing.is_verified === true &&
      existing.verification_status === 'VERIFIED' &&
      body.forceRecheck !== true
    ) {
      const existingProvider =
        existing.audit_metadata &&
        typeof existing.audit_metadata.verificationSource === 'string'
          ? existing.audit_metadata.verificationSource
          : null;
      const existingSupportedBanks =
        await this.walletRepository.findAllConfiguredSupportedBanks(
          this.dataSource.manager,
        );
      const existingSupportedBank =
        existingSupportedBanks.find(
          (bank) => String(bank.bank_bin) === String(existing.bank_bin),
        ) ?? null;
      return {
        ...this.mapUserBankAccountItem(existing, {
          encryptionKey,
          supportedBank: existingSupportedBank,
        }),
        verified: true,
        verificationProvider: existingProvider,
        verificationReasonCode: 'ALREADY_VERIFIED',
        verificationMessage:
          'Tài khoản ngân hàng này đã được xác minh trước đó.',
        checkedAt: new Date().toISOString(),
      };
    }

    if (!isEncryptedMandateSecret(existing.account_number_encrypted)) {
      throw markPassthroughHttpException(
        new ServiceUnavailableException({
          errorCode: 'BANK_ACCOUNT_CIPHERTEXT_CORRUPTED',
          message:
            'Dữ liệu mã hóa tài khoản ngân hàng không hợp lệ; từ chối xác minh để bảo vệ an toàn.',
        }),
      );
    }

    let decryptedAccountNumber: string;
    try {
      decryptedAccountNumber = decryptMandateSecret(
        existing.account_number_encrypted,
        encryptionKey,
      );
    } catch {
      throw markPassthroughHttpException(
        new ServiceUnavailableException({
          errorCode: 'BANK_ACCOUNT_CIPHERTEXT_CORRUPTED',
          message:
            'Không thể giải mã tài khoản ngân hàng bằng khóa hiện tại; từ chối xác minh (fail-closed).',
        }),
      );
    }

    if (!this.bankAccountVerificationService) {
      throw markPassthroughHttpException(
        new ServiceUnavailableException({
          errorCode: 'BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED',
          message:
            'Dịch vụ xác minh tài khoản ngân hàng chưa được khởi tạo trong hệ thống.',
        }),
      );
    }

    const inquiry =
      await this.bankAccountVerificationService.inquireAccountHolder({
        bankBin: String(existing.bank_bin),
        accountNumber: decryptedAccountNumber,
      });

    let nextIsVerified = false;
    let nextStatus: BankAccountVerificationStatus = 'FAILED';
    let verificationReasonCode: BankAccountVerificationReasonCode =
      'BANK_ACCOUNT_NOT_FOUND';
    let verificationMessage =
      'Không tìm thấy số tài khoản hợp lệ tại ngân hàng đã chọn. Vui lòng kiểm tra lại mã BIN và số tài khoản.';

    if (inquiry.status === 'FOUND') {
      const expectedHolder = normalizeBankHolderNameForComparison(
        existing.account_name,
      );
      const providerHolder = normalizeBankHolderNameForComparison(
        inquiry.accountName,
      );
      const matched =
        expectedHolder.length > 0 &&
        providerHolder.length > 0 &&
        expectedHolder === providerHolder;

      if (matched) {
        nextIsVerified = true;
        nextStatus = 'VERIFIED';
        verificationReasonCode = 'MATCHED';
        verificationMessage =
          'Xác minh thành công! Tên chủ tài khoản khớp với dữ liệu từ ngân hàng.';
      } else {
        nextIsVerified = false;
        nextStatus = 'FAILED';
        verificationReasonCode = 'ACCOUNT_NAME_MISMATCH';
        verificationMessage =
          'Tên chủ tài khoản không khớp với dữ liệu tra cứu từ ngân hàng. Vui lòng kiểm tra lại số tài khoản và họ tên không dấu.';
      }
    }

    const now = new Date();
    const updatedRow = await this.dataSource.transaction(async (manager) => {
      const locked =
        await this.walletRepository.findUserBankAccountByIdForUpdate(
          manager,
          trimmedId,
        );
      if (!locked) {
        throw new NotFoundException({
          errorCode: 'BANK_ACCOUNT_NOT_FOUND',
          message: `Không tìm thấy tài khoản ngân hàng #${trimmedId}.`,
        });
      }
      if (Number(locked.user_id) !== normalizedUserId) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_BANK_ACCOUNT_OWNER',
          message:
            'Tài khoản ngân hàng thuộc về người dùng khác; nghiêm cấm xác minh chéo tài khoản.',
        });
      }
      if (locked.status !== 'ACTIVE' || locked.disabled_at !== null) {
        throw new UnprocessableEntityException({
          errorCode: 'BANK_ACCOUNT_DISABLED',
          message:
            'Tài khoản ngân hàng đã bị vô hiệu hóa mềm; không thể cập nhật trạng thái xác minh.',
        });
      }

      const persisted =
        await this.walletRepository.updateUserBankAccountVerification(manager, {
          id: locked.id,
          userId: normalizedUserId,
          isVerified: nextIsVerified,
          verificationStatus: nextStatus,
          verifiedAt: nextIsVerified ? now : null,
          auditMetadataPatch: {
            verificationSource: inquiry.provider,
            lastVerificationReasonCode: verificationReasonCode,
            lastVerificationProviderCode: inquiry.providerCode,
            lastVerificationCheckedAtIso: now.toISOString(),
            accountNameMatched: nextIsVerified,
          },
          now,
        });

      return persisted ?? locked;
    });

    const updatedSupportedBanks =
      await this.walletRepository.findAllConfiguredSupportedBanks(
        this.dataSource.manager,
      );
    const updatedSupportedBank =
      updatedSupportedBanks.find(
        (bank) => String(bank.bank_bin) === String(updatedRow.bank_bin),
      ) ?? null;

    return {
      ...this.mapUserBankAccountItem(updatedRow, {
        encryptionKey,
        supportedBank: updatedSupportedBank,
      }),
      verified: nextIsVerified,
      verificationProvider: inquiry.provider,
      verificationReasonCode,
      verificationMessage,
      checkedAt: now.toISOString(),
    };
  }

  /**
   * Tạo snapshot bất biến của tài khoản ngân hàng thụ hưởng cho lệnh rút tiền (`withdrawal_request`).
   * - Kiểm tra khóa mã hóa và quyền sở hữu (`403 FORBIDDEN_BANK_ACCOUNT_OWNER`).
   * - Từ chối tạo snapshot mới nếu tài khoản đã bị vô hiệu hóa mềm (`422 BANK_ACCOUNT_DISABLED`).
   * - Snapshot đã tạo chứa `accountNumberEncrypted` (`enc:v1:...`), `accountLast4`, `ownerUserId` và hoàn toàn
   *   độc lập/bất biến ngay cả khi user xóa mềm tài khoản ngân hàng sau đó.
   */
  async createWithdrawalBankRecipientSnapshot(
    userId: number,
    bankAccountId: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<WithdrawalBankRecipientSnapshot> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    this.resolveBankAccountEncryptionKey();

    const row = await this.walletRepository.findUserBankAccountById(
      manager,
      bankAccountId,
    );
    if (!row) {
      throw new NotFoundException({
        errorCode: 'BANK_ACCOUNT_NOT_FOUND',
        message: `Không tìm thấy tài khoản ngân hàng #${bankAccountId}.`,
      });
    }

    if (Number(row.user_id) !== normalizedUserId) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_BANK_ACCOUNT_OWNER',
        message:
          'Tài khoản ngân hàng thuộc về người dùng khác; không thể dùng để rút tiền.',
      });
    }

    if (row.status !== 'ACTIVE' || row.disabled_at !== null) {
      throw new UnprocessableEntityException({
        errorCode: 'BANK_ACCOUNT_DISABLED',
        message:
          'Tài khoản ngân hàng đã bị vô hiệu hóa mềm; không thể dùng cho lệnh rút tiền mới.',
      });
    }

    if (!isEncryptedMandateSecret(row.account_number_encrypted)) {
      throw new ServiceUnavailableException({
        errorCode: 'BANK_ACCOUNT_CIPHERTEXT_CORRUPTED',
        message:
          'Dữ liệu mã hóa tài khoản ngân hàng không hợp lệ; từ chối tạo lệnh rút tiền để bảo vệ an toàn.',
      });
    }

    const verificationStatus: BankAccountVerificationStatus =
      row.verification_status === 'PENDING_PROVIDER' ||
      row.verification_status === 'VERIFIED' ||
      row.verification_status === 'FAILED'
        ? row.verification_status
        : 'UNVERIFIED';

    return {
      bankAccountId: row.id,
      ownerUserId: normalizedUserId,
      bankBIN: String(row.bank_bin),
      bankBin: String(row.bank_bin),
      bankName: row.bank_name,
      accountName: row.account_name,
      accountNumberEncrypted: row.account_number_encrypted,
      accountLast4: row.account_last4,
      last4: row.account_last4,
      maskedAccount: row.masked_account,
      isVerified: Boolean(row.is_verified),
      verificationStatus,
      snapshotAt: new Date().toISOString(),
    };
  }

  private resolveBankAccountEncryptionKey(): string {
    if (process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY_DISABLED === 'true') {
      throw new ServiceUnavailableException({
        errorCode: 'BANK_ENCRYPTION_KEY_NOT_CONFIGURED',
        message:
          'Khóa mã hóa tài khoản ngân hàng (BILLING_BANK_ACCOUNT_ENCRYPTION_KEY) đang bị thiếu hoặc tắt; tạm ngưng đọc/ghi dữ liệu nhạy cảm (fail-closed, không lưu plaintext).',
      });
    }

    const rawKey = (
      process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY ??
      process.env.BILLING_MANDATE_ENCRYPTION_KEY ??
      ''
    ).trim();
    const isProduction =
      this.configService?.get('app', { infer: true })?.isProduction ??
      process.env.NODE_ENV === 'production';

    const weakPlaceholders = new Set([
      'secret',
      'changeme',
      'change_me',
      'placeholder',
      'default',
      'secret_jwt_giftmatch_mvp',
    ]);

    if (rawKey.length > 0) {
      if (rawKey.length < 32 || weakPlaceholders.has(rawKey.toLowerCase())) {
        throw new ServiceUnavailableException({
          errorCode: 'BANK_ENCRYPTION_KEY_WEAK_OR_INVALID',
          message:
            'Khóa mã hóa BILLING_BANK_ACCOUNT_ENCRYPTION_KEY không đạt chuẩn bảo mật (tối thiểu 32 ký tự, không dùng placeholder).',
        });
      }
      return rawKey;
    }

    if (
      isProduction ||
      process.env.BILLING_REQUIRE_BANK_ENCRYPTION_KEY === 'true'
    ) {
      throw new ServiceUnavailableException({
        errorCode: 'BANK_ENCRYPTION_KEY_NOT_CONFIGURED',
        message:
          'Thiếu biến môi trường BILLING_BANK_ACCOUNT_ENCRYPTION_KEY trên Production; từ chối đọc/ghi tài khoản ngân hàng (fail-closed, tuyệt đối không lưu plaintext).',
      });
    }

    return 'local-dev-only-bank-account-aes256gcm-key-do-not-use-in-prod-32b';
  }

  private assertNoClientBankAccountOverride(
    dto: CreateUserBankAccountDto,
    rawBody?: Record<string, unknown>,
  ): void {
    const forbiddenFields = [
      'isVerified',
      'verificationStatus',
      'verifiedAt',
      'accountNumberEncrypted',
      'accountNumberHash',
      'maskedAccount',
      'last4',
      'accountLast4',
      'disabledAt',
      'status',
    ];
    const dtoRecord = dto as unknown as Record<string, unknown>;
    for (const key of forbiddenFields) {
      if (
        (dtoRecord && dtoRecord[key] !== undefined) ||
        (rawBody && rawBody[key] !== undefined)
      ) {
        throw new BadRequestException({
          errorCode: 'CLIENT_BANK_ACCOUNT_OVERRIDE_FORBIDDEN',
          message:
            'Trạng thái xác minh (isVerified) và dữ liệu mã hóa tài khoản ngân hàng do server/provider quản lý; nghiêm cấm client tự gán.',
          forbiddenField: key,
        });
      }
    }
  }

  private resolveUserBankDisplayMeta(
    configuredBank: WalletSupportedBankRow | null | undefined,
  ): { shortName: string | null; logoUrl: string | null } {
    if (!configuredBank) {
      return { shortName: null, logoUrl: null };
    }
    const trimmedShortName =
      typeof configuredBank.short_name === 'string'
        ? configuredBank.short_name.trim()
        : '';
    const trimmedBankCode =
      typeof configuredBank.bank_code === 'string'
        ? configuredBank.bank_code.trim()
        : '';
    const shortName =
      trimmedShortName.length > 0
        ? trimmedShortName
        : trimmedBankCode.length > 0
          ? trimmedBankCode
          : null;
    const logoUrl =
      typeof configuredBank.logo_url === 'string' &&
      configuredBank.logo_url.trim().length > 0 &&
      isValidBankLogoUrl(configuredBank.logo_url)
        ? configuredBank.logo_url.trim()
        : null;
    return { shortName, logoUrl };
  }

  private tryDecryptUserBankAccountNumber(
    encrypted: string | null | undefined,
    encryptionKey: string | undefined,
  ): string | undefined {
    if (!encryptionKey || !isEncryptedMandateSecret(encrypted)) {
      return undefined;
    }
    try {
      return decryptMandateSecret(encrypted, encryptionKey);
    } catch {
      return undefined;
    }
  }

  private mapUserBankAccountItem(
    row: UserBankAccountRow,
    options?: {
      encryptionKey?: string;
      supportedBank?: WalletSupportedBankRow | null;
    },
  ): UserBankAccountItemDto {
    const verificationStatus: BankAccountVerificationStatus =
      row.verification_status === 'PENDING_PROVIDER' ||
      row.verification_status === 'VERIFIED' ||
      row.verification_status === 'FAILED'
        ? row.verification_status
        : 'UNVERIFIED';
    const status: BankAccountStatus =
      row.status === 'DISABLED' || row.disabled_at !== null
        ? 'DISABLED'
        : 'ACTIVE';
    const last4 = String(row.account_last4 ?? '').slice(-4);
    const maskedAccount =
      typeof row.masked_account === 'string' &&
      /^\*{4,16}[0-9]{4}$/.test(row.masked_account)
        ? row.masked_account
        : `****${last4}`;
    const { shortName, logoUrl } = this.resolveUserBankDisplayMeta(
      options?.supportedBank,
    );
    const accountNumber = this.tryDecryptUserBankAccountNumber(
      row.account_number_encrypted,
      options?.encryptionKey,
    );

    return {
      id: row.id,
      userId: Number(row.user_id),
      bankBIN: String(row.bank_bin),
      bankBin: String(row.bank_bin),
      bankName: row.bank_name,
      shortName,
      logoUrl,
      accountName: row.account_name,
      ...(accountNumber ? { accountNumber } : {}),
      maskedAccount,
      last4,
      accountLast4: last4,
      isVerified: Boolean(row.is_verified),
      verificationStatus,
      verifiedAt: row.verified_at
        ? new Date(row.verified_at).toISOString()
        : null,
      status,
      disabledAt: row.disabled_at
        ? new Date(row.disabled_at).toISOString()
        : null,
      createdAt: row.created_at
        ? new Date(row.created_at).toISOString()
        : new Date().toISOString(),
      updatedAt: row.updated_at
        ? new Date(row.updated_at).toISOString()
        : new Date().toISOString(),
    };
  }

  /**
   * M10 (P28): `POST /api/v1/wallet/withdrawals`
   * Tạo yêu cầu rút Gift Coin thành tiền và khóa Coin nguyên tử (`available_coin -> locked_coin`):
   * - Kiểm tra chính chủ báo giá (`403 FORBIDDEN_CONVERSION_QUOTE_OWNER`), thời hạn báo giá (`409 CONVERSION_QUOTE_OUTDATED`),
   *   chính chủ và trạng thái tài khoản ngân hàng (`403 FORBIDDEN_BANK_ACCOUNT_OWNER`, `422 BANK_ACCOUNT_DISABLED`).
   * - Nếu policy rút tiền thật chưa được phê duyệt/mở (`withdrawablePolicyEnabled = false`), từ chối fail-closed
   *   với `403 WITHDRAWAL_NOT_ALLOWED` TRƯỚC khi khóa bất kỳ Coin nào.
   * - Kiểm tra hạn mức tối thiểu/tối đa, hạn mức ngày (`DAILY_WITHDRAWAL_QUOTA_EXCEEDED`), thời gian giãn cách (`WITHDRAWAL_COOLDOWN_ACTIVE`)
   *   và số dư Coin thuộc nguồn được phép rút (`400 INSUFFICIENT_WITHDRAWABLE_COIN`; Coin từ xem video/vòng quay không được rút).
   * - Khóa dòng ví (`user_wallet FOR UPDATE`), tăng `locked_coin`, tạo `coin_reservation` (`status = 'ACTIVE'`),
   *   đánh dấu `coin_conversion_quote` là `USED`, và tạo `coin_withdrawal_request` (`status = 'PENDING'`) trong 1 DB transaction.
   * - Không bao giờ tự động chuyển tiền ngân hàng thật ở bước tạo yêu cầu (`payoutExecuted: false`).
   */
  async createWithdrawal(
    userId: number,
    dto: CreateWithdrawalRequestDto,
    idempotencyKeyHeader?: string,
    rawBody?: Record<string, unknown>,
  ): Promise<WithdrawalItemDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    this.assertNoClientWithdrawalOverride(dto, rawBody);

    const trimmedQuoteId =
      typeof dto.quoteId === 'string' ? dto.quoteId.trim() : '';
    if (!UUID_V4_OR_GENERIC_PATTERN.test(trimmedQuoteId)) {
      throw new BadRequestException({
        errorCode: 'INVALID_CONVERSION_QUOTE_ID',
        message: 'quoteId phải là UUID hợp lệ.',
      });
    }

    const trimmedBankAccountId =
      typeof dto.bankAccountId === 'string' ? dto.bankAccountId.trim() : '';
    if (!UUID_V4_OR_GENERIC_PATTERN.test(trimmedBankAccountId)) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_ACCOUNT_ID',
        message: 'bankAccountId phải là UUID hợp lệ.',
      });
    }

    const customIdempotencyKey = this.resolveConversionQuoteIdempotencyKey(
      dto.idempotencyKey,
      idempotencyKeyHeader,
    );

    // Fail-closed nếu thiếu hoặc sai khóa mã hóa tài khoản ngân hàng
    this.resolveBankAccountEncryptionKey();

    const requestFingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          userId: normalizedUserId,
          quoteId: trimmedQuoteId,
          bankAccountId: trimmedBankAccountId,
        }),
      )
      .digest('hex');

    return this.dataSource.transaction(async (manager) => {
      await this.coinLedger.lockWallet(manager, normalizedUserId);
      const walletBefore = await this.walletRepository.findWallet(
        manager,
        normalizedUserId,
      );

      if (customIdempotencyKey) {
        const existingByIdem =
          await this.walletRepository.findCoinWithdrawalByUserAndIdempotencyKey(
            manager,
            normalizedUserId,
            customIdempotencyKey,
          );
        if (existingByIdem) {
          if (
            (existingByIdem.request_fingerprint &&
              existingByIdem.request_fingerprint !== requestFingerprint) ||
            existingByIdem.quote_id !== trimmedQuoteId ||
            existingByIdem.bank_account_id !== trimmedBankAccountId
          ) {
            throw new ConflictException({
              errorCode: 'IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
              message:
                'Idempotency-Key đã được sử dụng cho yêu cầu rút tiền với quoteId hoặc bankAccountId khác.',
            });
          }
          return this.mapWithdrawalItemDto(existingByIdem, walletBefore, true);
        }
      }

      const quote =
        await this.walletRepository.findCoinConversionQuoteByIdForUpdate(
          manager,
          trimmedQuoteId,
        );
      if (!quote) {
        throw new NotFoundException({
          errorCode: 'CONVERSION_QUOTE_NOT_FOUND',
          message: `Không tìm thấy báo giá quy đổi #${trimmedQuoteId}.`,
        });
      }

      if (Number(quote.user_id) !== normalizedUserId) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_CONVERSION_QUOTE_OWNER',
          message:
            'Báo giá quy đổi thuộc về người dùng khác; nghiêm cấm sử dụng chéo tài khoản (IDOR).',
        });
      }

      if (quote.status === 'USED') {
        throw new ConflictException({
          errorCode: 'CONVERSION_QUOTE_ALREADY_USED',
          message:
            'Báo giá quy đổi này đã được sử dụng cho một lệnh rút tiền trước đó; vui lòng tạo báo giá mới.',
        });
      }

      const now = new Date();
      const expiresAtDate = new Date(quote.expires_at);
      if (
        quote.status === 'EXPIRED' ||
        now.getTime() >= expiresAtDate.getTime()
      ) {
        throw new ConflictException({
          errorCode: 'CONVERSION_QUOTE_OUTDATED',
          message:
            'Báo giá quy đổi đã hết hạn hiệu lực (outdated quote); không thể tạo lệnh rút tiền.',
        });
      }

      if (quote.status !== 'ACTIVE') {
        throw new ConflictException({
          errorCode: 'CONVERSION_QUOTE_INVALID_STATE',
          message: `Báo giá quy đổi đang ở trạng thái ${quote.status}, không hợp lệ để rút tiền.`,
        });
      }

      const coinAmount = Number(quote.coin_amount);
      const rateVersion = Math.max(1, Number(quote.rate_version ?? 1));
      const coinUnit = Number(quote.coin_unit);
      const vndUnit = Number(quote.vnd_unit);
      const grossVnd = Number(quote.gross_vnd);
      const feeVnd = Number(quote.fee_vnd);
      const netVnd = Number(quote.net_vnd);

      if (
        !Number.isSafeInteger(coinAmount) ||
        coinAmount <= 0 ||
        !Number.isSafeInteger(netVnd) ||
        netVnd <= 0 ||
        grossVnd - feeVnd !== netVnd
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'CONVERSION_QUOTE_SNAPSHOT_INVALID',
          message:
            'Dữ liệu snapshot tỷ giá/phí trong báo giá quy đổi không hợp lệ.',
        });
      }

      // Kiểm tra tài khoản ngân hàng chính chủ, đang ACTIVE và tạo snapshot bất biến (có accountNumberEncrypted)
      const bankSnapshot = await this.createWithdrawalBankRecipientSnapshot(
        normalizedUserId,
        trimmedBankAccountId,
        manager,
      );

      const currentRule =
        await this.resolveEffectiveCoinConversionRule(manager);
      if (!currentRule.enabled) {
        throw new ForbiddenException({
          errorCode: 'CONVERSION_RULE_DISABLED',
          message: 'Tính năng quy đổi và rút Gift Coin hiện đang tạm dừng.',
        });
      }

      const withdrawalOverride =
        await this.resolveEffectiveAdminWithdrawalSettingsOverride(
          manager,
          now,
        );
      if (withdrawalOverride && !withdrawalOverride.enabled) {
        throw new ForbiddenException({
          errorCode: 'WITHDRAWAL_TEMP_DISABLED',
          message:
            'Tính năng tiếp nhận yêu cầu rút Gift Coin hiện đang tạm dừng theo cấu hình quản trị.',
        });
      }

      const rawQuoteRuleSnapshot =
        quote.rule_snapshot && typeof quote.rule_snapshot === 'object'
          ? quote.rule_snapshot
          : {};

      const policyEnabled = withdrawalOverride
        ? currentRule.withdrawablePolicyEnabled
        : currentRule.withdrawablePolicyEnabled ||
          Boolean(rawQuoteRuleSnapshot.withdrawablePolicyEnabled);
      if (!policyEnabled) {
        throw new ForbiddenException({
          errorCode: 'WITHDRAWAL_NOT_ALLOWED',
          message:
            'Chính sách rút Gift Coin thành tiền thật hiện chưa được phê duyệt/mở (fail-closed).',
        });
      }

      const minCoinAmount = Math.max(
        1,
        Number(
          currentRule.minCoinAmount ??
            rawQuoteRuleSnapshot.minCoinAmount ??
            withdrawalOverride?.min_coin_amount ??
            50,
        ),
      );
      const maxCoinAmount = Math.max(
        minCoinAmount,
        Number(
          currentRule.maxCoinAmount ??
            rawQuoteRuleSnapshot.maxCoinAmount ??
            withdrawalOverride?.max_coin_amount ??
            10000,
        ),
      );
      const minNetVnd = Math.max(
        0,
        Number(rawQuoteRuleSnapshot.minNetVnd ?? currentRule.minNetVnd ?? 0),
      );

      if (coinAmount < minCoinAmount) {
        throw new BadRequestException({
          errorCode: 'CONVERSION_AMOUNT_BELOW_MIN',
          message: `Số lượng Coin rút (${coinAmount}) thấp hơn mức tối thiểu cho phép (${minCoinAmount} Coin).`,
        });
      }
      if (coinAmount > maxCoinAmount) {
        throw new BadRequestException({
          errorCode: 'CONVERSION_AMOUNT_ABOVE_MAX',
          message: `Số lượng Coin rút (${coinAmount}) vượt mức tối đa cho mỗi lần rút (${maxCoinAmount} Coin).`,
        });
      }
      if (netVnd < minNetVnd) {
        throw new UnprocessableEntityException({
          errorCode: 'CONVERSION_NET_AMOUNT_BELOW_MIN',
          message: `Số tiền thực nhận sau phí (${netVnd} VNĐ) thấp hơn mức rút tối thiểu (${minNetVnd} VNĐ).`,
        });
      }

      const calendarDate = toCalendarDate(now, BILLING_CALENDAR_TIME_ZONE);
      const dayStartUtc = new Date(`${calendarDate}T00:00:00+07:00`);
      const dailyStats = await this.walletRepository.getWithdrawalDailyStats(
        manager,
        normalizedUserId,
        dayStartUtc,
      );

      const cooldownSeconds = withdrawalOverride
        ? Math.max(0, Number(withdrawalOverride.cooldown_seconds ?? 0))
        : Math.max(
            0,
            Number(process.env.BILLING_WITHDRAWAL_COOLDOWN_SECONDS ?? 0),
          );
      if (cooldownSeconds > 0 && dailyStats.lastWithdrawalCreatedAt) {
        const elapsedSeconds = Math.floor(
          (now.getTime() - dailyStats.lastWithdrawalCreatedAt.getTime()) / 1000,
        );
        if (elapsedSeconds < cooldownSeconds) {
          throw new ConflictException({
            errorCode: 'WITHDRAWAL_COOLDOWN_ACTIVE',
            message: `Vui lòng chờ thêm ${cooldownSeconds - Math.max(0, elapsedSeconds)} giây trước khi tạo yêu cầu rút tiền tiếp theo.`,
            retryAfterSeconds: cooldownSeconds - Math.max(0, elapsedSeconds),
          });
        }
      }

      const dailyMaxCoin = withdrawalOverride
        ? Math.max(
            maxCoinAmount,
            Number(withdrawalOverride.daily_max_coin ?? 50000),
          )
        : Math.max(
            maxCoinAmount,
            Number(process.env.BILLING_WITHDRAWAL_DAILY_MAX_COIN ?? 50000),
          );
      const dailyMaxCount = withdrawalOverride
        ? Math.max(1, Number(withdrawalOverride.daily_max_count ?? 10))
        : Math.max(
            1,
            Number(process.env.BILLING_WITHDRAWAL_DAILY_MAX_COUNT ?? 10),
          );
      if (
        dailyStats.countToday >= dailyMaxCount ||
        dailyStats.totalCoinToday + coinAmount > dailyMaxCoin
      ) {
        throw new ForbiddenException({
          errorCode: 'DAILY_WITHDRAWAL_QUOTA_EXCEEDED',
          message: `Bạn đã vượt hạn mức rút Gift Coin trong ngày (tối đa ${dailyMaxCount} lần hoặc ${dailyMaxCoin} Coin/ngày).`,
          dailyMaxCoin,
          dailyMaxCount,
          usedCoinToday: dailyStats.totalCoinToday,
          usedCountToday: dailyStats.countToday,
        });
      }

      const availableCoin = Math.max(
        0,
        Number(walletBefore?.availableCoin ?? 0),
      );
      const snapshotAllowedSources = Array.isArray(
        rawQuoteRuleSnapshot.allowedWithdrawableSources,
      )
        ? rawQuoteRuleSnapshot.allowedWithdrawableSources
            .map((s) => String(s).trim().toUpperCase())
            .filter(
              (s) =>
                s.length > 0 &&
                (currentRule.allowPromoCashout ||
                  !(NON_CASHOUT_PROMO_SOURCES as readonly string[]).includes(
                    s,
                  )),
            )
        : [];
      const overrideAllowedSources = withdrawalOverride
        ? this.parseStoredSourceList(
            withdrawalOverride.allowed_withdrawable_sources,
          )
        : [];
      const effectiveAllowedSources =
        currentRule.allowedWithdrawableSources.length > 0
          ? currentRule.allowedWithdrawableSources
          : overrideAllowedSources.length > 0
            ? overrideAllowedSources
            : snapshotAllowedSources.length > 0
              ? snapshotAllowedSources
              : [...APPROVED_ELIGIBLE_WITHDRAWABLE_SOURCES];

      const eligibility = await this.computeWithdrawableEligibility(
        manager,
        normalizedUserId,
        availableCoin,
        {
          ...currentRule,
          withdrawablePolicyEnabled: true,
          allowedWithdrawableSources: effectiveAllowedSources,
        },
        coinAmount,
      );

      if (!eligibility.withdrawalEligible) {
        throw new BadRequestException({
          errorCode: 'INSUFFICIENT_WITHDRAWABLE_COIN',
          message: currentRule.allowPromoCashout
            ? 'Số dư Gift Coin đủ điều kiện rút không đủ để thực hiện lệnh rút tiền.'
            : 'Số dư Gift Coin khả dụng thuộc nhóm được phép rút không đủ để thực hiện lệnh rút tiền (Coin khuyến mãi từ xem video/vòng quay/điểm danh không được rút thành tiền).',
          availableCoin,
          withdrawableCoinBalance: eligibility.withdrawableCoinBalance,
          requestedCoinAmount: coinAmount,
          reason: eligibility.withdrawalBlockedReason,
        });
      }

      const withdrawalId = randomUUID();
      const reservationId = randomUUID();
      const reservationIdempotencyKey = customIdempotencyKey
        ? `withdrawal-res:${normalizedUserId}:${customIdempotencyKey}`.slice(
            0,
            128,
          )
        : `withdrawal-res:${withdrawalId}`;

      const lockedWallet =
        await this.walletRepository.lockWalletCoinsForWithdrawal(manager, {
          reservationId,
          userId: normalizedUserId,
          coinAmount,
          withdrawalId,
          idempotencyKey: reservationIdempotencyKey,
          requestFingerprint,
          now,
        });

      if (!lockedWallet) {
        throw new BadRequestException({
          errorCode: 'INSUFFICIENT_WITHDRAWABLE_COIN',
          message:
            'Số dư Gift Coin khả dụng không đủ để khóa cho yêu cầu rút tiền.',
        });
      }

      const markedQuote =
        await this.walletRepository.markCoinConversionQuoteUsed(manager, {
          quoteId: trimmedQuoteId,
          withdrawalId,
          now,
        });
      if (!markedQuote) {
        throw new ConflictException({
          errorCode: 'CONVERSION_QUOTE_ALREADY_USED',
          message:
            'Báo giá quy đổi này đã được sử dụng cho một lệnh rút tiền khác.',
        });
      }

      const timeline: WithdrawalTimelineEntryDto[] = [
        {
          status: 'PENDING',
          action: 'WITHDRAWAL_CREATED_AND_COIN_LOCKED',
          note: `Đã khóa ${coinAmount} Gift Coin sang locked_coin (reservation ${reservationId}); chờ Admin xét duyệt.`,
          at: now.toISOString(),
        },
      ];

      const quoteSnapshot: Record<string, unknown> = {
        quoteId: trimmedQuoteId,
        rateVersion,
        coinUnit,
        vndUnit,
        roundingMode: quote.rounding_mode ?? 'FLOOR',
        coinAmount,
        grossVnd,
        feeVnd,
        netVnd,
        ruleEffectiveAt: quote.rule_effective_at
          ? new Date(quote.rule_effective_at).toISOString()
          : now.toISOString(),
        expiresAt: expiresAtDate.toISOString(),
        ruleSnapshot: rawQuoteRuleSnapshot,
      };

      const autoRejectPolicy =
        await this.resolvePendingWithdrawalAutoRejectPolicy(manager);
      const pendingExpireAt =
        autoRejectPolicy.enabled &&
        autoRejectPolicy.pendingAutoRejectAfterHours !== null
          ? new Date(
              now.getTime() +
                autoRejectPolicy.pendingAutoRejectAfterHours * 3600 * 1000,
            )
          : null;

      const inserted = await this.walletRepository.insertCoinWithdrawalRequest(
        manager,
        {
          id: withdrawalId,
          userId: normalizedUserId,
          quoteId: trimmedQuoteId,
          bankAccountId: trimmedBankAccountId,
          reservationId,
          coinAmount,
          rateVersion,
          coinUnit,
          vndUnit,
          grossVnd,
          feeVnd,
          netVnd,
          bankAccountSnapshot: bankSnapshot as unknown as Record<
            string,
            unknown
          >,
          quoteSnapshot,
          timeline: timeline as unknown as Array<Record<string, unknown>>,
          pendingExpireAt,
          idempotencyKey: customIdempotencyKey,
          requestFingerprint,
          now,
        },
      );

      return this.mapWithdrawalItemDto(inserted, lockedWallet, false);
    });
  }

  /**
   * M10 (P28): `GET /api/v1/wallet/withdrawals`
   * Danh sách yêu cầu rút tiền của chính chủ ví (`userId` từ JWT), có phân trang và lọc `status`.
   * Tuyệt đối chỉ trả thông tin ngân hàng đã che (`maskedAccount`, `last4`), không trả số tài khoản đầy đủ hay `accountNumberEncrypted`.
   */
  async listWithdrawals(
    userId: number,
    query: ListWithdrawalsQueryDto = {},
  ): Promise<WithdrawalListResponseDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(50, Math.max(1, Number(query.limit ?? 20)));
    const statusFilter =
      typeof query.status === 'string' &&
      (WITHDRAWAL_STATUSES as readonly string[]).includes(
        query.status.trim().toUpperCase(),
      )
        ? (query.status.trim().toUpperCase() as WithdrawalStatus)
        : undefined;

    const [{ rows, total }, wallet] = await Promise.all([
      this.walletRepository.findOwnerCoinWithdrawalsPage(
        this.dataSource.manager,
        {
          userId: normalizedUserId,
          page,
          limit,
          status: statusFilter,
        },
      ),
      this.walletRepository.findWallet(
        this.dataSource.manager,
        normalizedUserId,
      ),
    ]);

    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      userId: normalizedUserId,
      items: rows.map((row) => this.mapWithdrawalItemDto(row, wallet, false)),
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
   * M10 (P28): `GET /api/v1/wallet/withdrawals/:id`
   * Chi tiết một yêu cầu rút tiền của chính chủ ví (`userId` từ JWT).
   * - Kiểm tra chính chủ (`403 FORBIDDEN_WITHDRAWAL_OWNER` chống IDOR).
   * - Chỉ trả thông tin ngân hàng đã che (`maskedAccount`, `last4`), timeline và `rejectReason`.
   */
  async getWithdrawalDetail(
    userId: number,
    withdrawalId: string,
  ): Promise<WithdrawalItemDto> {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId phải là số nguyên dương.',
      });
    }

    const trimmedId =
      typeof withdrawalId === 'string' ? withdrawalId.trim() : '';
    if (!UUID_V4_OR_GENERIC_PATTERN.test(trimmedId)) {
      throw new BadRequestException({
        errorCode: 'INVALID_WITHDRAWAL_ID',
        message: 'ID yêu cầu rút tiền phải là UUID hợp lệ.',
      });
    }

    const [row, wallet, payoutTx] = await Promise.all([
      this.walletRepository.findCoinWithdrawalById(
        this.dataSource.manager,
        trimmedId,
      ),
      this.walletRepository.findWallet(
        this.dataSource.manager,
        normalizedUserId,
      ),
      this.walletRepository.findCoinPayoutTransactionByWithdrawalId(
        this.dataSource.manager,
        trimmedId,
      ),
    ]);

    if (!row) {
      throw new NotFoundException({
        errorCode: 'WITHDRAWAL_NOT_FOUND',
        message: `Không tìm thấy yêu cầu rút tiền #${trimmedId}.`,
      });
    }

    if (Number(row.user_id) !== normalizedUserId) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_WITHDRAWAL_OWNER',
        message:
          'Yêu cầu rút tiền thuộc về người dùng khác; nghiêm cấm truy cập chéo tài khoản (IDOR).',
      });
    }

    return this.mapWithdrawalItemDto(row, wallet, false, payoutTx);
  }

  private assertNoClientWithdrawalOverride(
    dto: CreateWithdrawalRequestDto,
    rawBody?: Record<string, unknown>,
  ): void {
    const forbiddenFields = [
      'coinAmount',
      'grossVnd',
      'feeVnd',
      'netVnd',
      'coinUnit',
      'vndUnit',
      'rateVersion',
      'status',
      'reservationId',
      'coinLocked',
      'lockedCoin',
      'availableCoin',
      'withdrawableCoinBalance',
      'bankAccountSnapshot',
      'quoteSnapshot',
      'payoutExecuted',
      'rejectReason',
      'reviewedByAdminId',
    ];
    const dtoRecord = dto as unknown as Record<string, unknown>;
    for (const key of forbiddenFields) {
      if (
        (dtoRecord && dtoRecord[key] !== undefined) ||
        (rawBody && rawBody[key] !== undefined)
      ) {
        throw new BadRequestException({
          errorCode: 'CLIENT_WITHDRAWAL_OVERRIDE_FORBIDDEN',
          message:
            'Số lượng Coin, số tiền VNĐ, trạng thái rút tiền và snapshot ngân hàng do server lấy từ báo giá và tài khoản hợp lệ; nghiêm cấm client tự gán.',
          forbiddenField: key,
        });
      }
    }
  }

  private mapWithdrawalItemDto(
    row: CoinWithdrawalRequestRow,
    wallet: {
      coinBalance: number;
      lockedCoin: number;
      availableCoin: number;
    } | null,
    idempotentReplay: boolean,
    payoutTx: CoinPayoutTransactionRow | null = null,
  ): WithdrawalItemDto {
    const rawBank =
      row.bank_account_snapshot && typeof row.bank_account_snapshot === 'object'
        ? row.bank_account_snapshot
        : {};
    const last4 = String(rawBank.last4 ?? rawBank.accountLast4 ?? '0000').slice(
      -4,
    );
    const rawMasked = String(rawBank.maskedAccount ?? `****${last4}`);
    const maskedAccount = /^\*{4,16}[0-9]{4}$/.test(rawMasked)
      ? rawMasked
      : `****${last4}`;
    const bankBIN = String(rawBank.bankBIN ?? rawBank.bankBin ?? '');

    // Tuyệt đối chỉ trích xuất các trường đã che (maskedAccount, last4), KHÔNG BAO GIỜ đưa accountNumberEncrypted hay số tài khoản đầy đủ ra response
    const bankAccountSnapshot: WithdrawalBankSnapshotPublicDto = {
      bankAccountId: String(rawBank.bankAccountId ?? row.bank_account_id),
      bankBIN,
      bankBin: bankBIN,
      bankName: String(rawBank.bankName ?? ''),
      accountName: String(rawBank.accountName ?? ''),
      maskedAccount,
      last4,
      accountLast4: last4,
      isVerified: Boolean(rawBank.isVerified ?? false),
      verificationStatus: String(rawBank.verificationStatus ?? 'UNVERIFIED'),
      snapshotAt: String(
        rawBank.snapshotAt ??
          (row.created_at
            ? new Date(row.created_at).toISOString()
            : new Date().toISOString()),
      ),
    };

    const rawTimeline = Array.isArray(row.timeline) ? row.timeline : [];
    const timeline: WithdrawalTimelineEntryDto[] = rawTimeline
      .filter(
        (entry): entry is Record<string, unknown> =>
          Boolean(entry) && typeof entry === 'object',
      )
      .map((entry) => {
        const entryStatusRaw = String(entry.status ?? row.status).toUpperCase();
        const entryStatus: WithdrawalStatus = (
          WITHDRAWAL_STATUSES as readonly string[]
        ).includes(entryStatusRaw)
          ? (entryStatusRaw as WithdrawalStatus)
          : 'PENDING';
        const rawActionCode = String(entry.action ?? 'STATUS_UPDATED');
        const actionLabel = getWithdrawalActionLabelVi(rawActionCode);
        const rawNote =
          entry.note !== null && entry.note !== undefined
            ? String(entry.note)
            : null;
        return {
          status: entryStatus,
          statusLabel: getWithdrawalStatusLabelVi(entryStatus),
          action: actionLabel,
          actionCode: rawActionCode,
          actionLabel,
          note: formatWithdrawalTimelineNoteVi(rawNote),
          at: String(
            entry.at ??
              (row.created_at
                ? new Date(row.created_at).toISOString()
                : new Date().toISOString()),
          ),
        };
      });

    const normalizedStatusRaw = String(row.status ?? 'PENDING').toUpperCase();
    const status: WithdrawalStatus = (
      WITHDRAWAL_STATUSES as readonly string[]
    ).includes(normalizedStatusRaw)
      ? (normalizedStatusRaw as WithdrawalStatus)
      : 'PENDING';

    const coinAmount = Number(row.coin_amount);
    const totalCoin = Number(wallet?.coinBalance ?? 0);
    const lockedCoin = Number(wallet?.lockedCoin ?? 0);
    const availableCoin = Math.max(0, totalCoin - lockedCoin);
    const isActiveLock =
      status === 'PENDING' ||
      status === 'APPROVED' ||
      status === 'PROCESSING_PAYOUT';

    const payoutMethod = this.resolveWithdrawalPayoutMethod(row, payoutTx);

    return {
      id: row.id,
      withdrawalId: row.id,
      userId: Number(row.user_id),
      quoteId: row.quote_id,
      bankAccountId: row.bank_account_id,
      reservationId: row.reservation_id,
      coinAmount,
      rateVersion: Number(row.rate_version ?? 1),
      coinUnit: Number(row.coin_unit ?? 1),
      vndUnit: Number(row.vnd_unit ?? 1000),
      grossVnd: Number(row.gross_vnd),
      feeVnd: Number(row.fee_vnd ?? 0),
      netVnd: Number(row.net_vnd),
      status,
      statusLabel: getWithdrawalStatusLabelVi(status),
      payoutMethod,
      payoutMethodLabel: getWithdrawalPayoutMethodLabelVi(payoutMethod),
      coinLocked: isActiveLock,
      lockedCoinDelta: isActiveLock ? coinAmount : 0,
      walletBalance: {
        availableCoin,
        lockedCoin,
        totalCoin,
      },
      bankAccountSnapshot,
      timeline,
      rejectReason: formatWithdrawalTimelineNoteVi(row.reject_reason),
      reviewedAt: row.reviewed_at
        ? new Date(row.reviewed_at).toISOString()
        : null,
      completedAt: row.completed_at
        ? new Date(row.completed_at).toISOString()
        : null,
      paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
      pendingExpireAt: row.pending_expire_at
        ? new Date(row.pending_expire_at).toISOString()
        : null,
      payoutExecuted: status === 'PAID',
      idempotentReplay,
      createdAt: row.created_at
        ? new Date(row.created_at).toISOString()
        : new Date().toISOString(),
      updatedAt: row.updated_at
        ? new Date(row.updated_at).toISOString()
        : new Date().toISOString(),
    };
  }

  private resolveWithdrawalPayoutMethod(
    row: CoinWithdrawalRequestRow,
    payoutTx: CoinPayoutTransactionRow | null = null,
  ): WithdrawalPayoutMethod | null {
    const providerRaw = String(payoutTx?.provider ?? '')
      .trim()
      .toUpperCase();
    if (providerRaw === 'MANUAL_BANK_TRANSFER') {
      return 'MANUAL';
    }
    if (providerRaw === 'PAYOS') {
      return 'AUTO';
    }

    const evidence =
      row.payout_evidence && typeof row.payout_evidence === 'object'
        ? row.payout_evidence
        : null;
    if (evidence) {
      const explicitMethod = String(evidence.payoutMethod ?? '')
        .trim()
        .toUpperCase();
      if (explicitMethod === 'MANUAL' || explicitMethod === 'AUTO') {
        return explicitMethod;
      }
      if (evidence.confirmedManualBankTransfer === true) {
        return 'MANUAL';
      }
      const evidenceProvider = String(evidence.provider ?? evidence.mode ?? '')
        .trim()
        .toUpperCase();
      if (
        evidenceProvider === 'PAYOS' ||
        evidenceProvider === 'PAYOS_AUTO_PAYOUT'
      ) {
        return 'AUTO';
      }
      if (
        evidenceProvider === 'MANUAL_BANK_TRANSFER' ||
        evidenceProvider === 'MANUAL_ADMIN_BANK_TRANSFER'
      ) {
        return 'MANUAL';
      }
    }

    const rawTimeline = Array.isArray(row.timeline) ? row.timeline : [];
    for (let idx = rawTimeline.length - 1; idx >= 0; idx -= 1) {
      const entry = rawTimeline[idx];
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const actionRaw = String((entry as Record<string, unknown>).action ?? '')
        .trim()
        .toUpperCase();
      if (
        actionRaw === 'ADMIN_MANUAL_TRANSFER_PAID' ||
        actionRaw === 'ADMIN_MARKED_WITHDRAWAL_PAID' ||
        actionRaw === 'ADMIN_STARTED_PAYOUT' ||
        actionRaw === 'ADMIN_PAYOUT_OUTCOME_UNCERTAIN_HOLD_FOR_RECONCILIATION'
      ) {
        return 'MANUAL';
      }
      if (actionRaw.startsWith('PAYOS_AUTO_PAYOUT_')) {
        return 'AUTO';
      }
    }

    return null;
  }

  /**
   * M10 (P29): `GET /api/v1/admin/withdrawals`
   * Danh sách yêu cầu rút tiền cho Admin có phân trang và lọc theo `status`, `userId`, `search`.
   * Vẫn bảo vệ nghiêm ngặt thông tin nhạy cảm: chỉ trả `maskedAccount` và `last4`, tuyệt đối không trả số tài khoản đầy đủ hay `accountNumberEncrypted`.
   */
  async listAdminWithdrawals(
    query: AdminListWithdrawalsQueryDto = {},
    authorizationHeader?: string,
  ): Promise<AdminWithdrawalListResponseDto> {
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 20)));
    const statusFilter =
      typeof query.status === 'string' &&
      (WITHDRAWAL_STATUSES as readonly string[]).includes(
        query.status.trim().toUpperCase(),
      )
        ? (query.status.trim().toUpperCase() as WithdrawalStatus)
        : undefined;
    const userIdFilter =
      query.userId !== undefined && Number(query.userId) > 0
        ? Number(query.userId)
        : undefined;
    const searchFilter =
      typeof query.search === 'string' && query.search.trim().length > 0
        ? query.search.trim()
        : undefined;

    const { rows, total } =
      await this.walletRepository.findAdminCoinWithdrawalsPage(
        this.dataSource.manager,
        {
          page,
          limit,
          status: statusFilter,
          userId: userIdFilter,
          search: searchFilter,
        },
      );

    const [items, userMap] = await Promise.all([
      Promise.all(
        rows.map(async (row) => {
          const [wallet, payoutTx] = await Promise.all([
            this.walletRepository.findWallet(
              this.dataSource.manager,
              Number(row.user_id),
            ),
            this.walletRepository.findCoinPayoutTransactionByWithdrawalId(
              this.dataSource.manager,
              row.id,
            ),
          ]);
          return this.mapAdminWithdrawalItemDto(row, wallet, payoutTx, false);
        }),
      ),
      resolveAdminUsersViaHttp(
        this.http,
        rows.map((row) => Number(row.user_id)),
        authorizationHeader,
        this.logger,
        'AdminWithdrawals',
      ),
    ]);

    const enrichedItems: AdminWithdrawalItemDto[] = items.map((item) => {
      const user = userMap.get(item.userId) ?? null;
      return {
        ...item,
        user,
        userFullName: user?.fullName ?? null,
        userEmail: user?.email ?? null,
      };
    });

    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      items: enrichedItems,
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
   * M10 (P29): `GET /api/v1/admin/withdrawals/:id`
   * Chi tiết một yêu cầu rút tiền kèm snapshot giao dịch chi trả và nhật ký audit cho Admin.
   */
  async getAdminWithdrawalDetail(
    withdrawalId: string,
    authorizationHeader?: string,
  ): Promise<AdminWithdrawalItemDto> {
    const trimmedId =
      typeof withdrawalId === 'string' ? withdrawalId.trim() : '';
    if (!UUID_V4_OR_GENERIC_PATTERN.test(trimmedId)) {
      throw new BadRequestException({
        errorCode: 'INVALID_WITHDRAWAL_ID',
        message: 'ID yêu cầu rút tiền phải là UUID hợp lệ.',
      });
    }

    const row = await this.walletRepository.findCoinWithdrawalById(
      this.dataSource.manager,
      trimmedId,
    );
    if (!row) {
      throw new NotFoundException({
        errorCode: 'WITHDRAWAL_NOT_FOUND',
        message: `Không tìm thấy yêu cầu rút tiền #${trimmedId}.`,
      });
    }

    const [wallet, payoutTx, userMap] = await Promise.all([
      this.walletRepository.findWallet(
        this.dataSource.manager,
        Number(row.user_id),
      ),
      this.walletRepository.findCoinPayoutTransactionByWithdrawalId(
        this.dataSource.manager,
        row.id,
      ),
      resolveAdminUsersViaHttp(
        this.http,
        [Number(row.user_id)],
        authorizationHeader,
        this.logger,
        'AdminWithdrawalDetail',
      ),
    ]);

    const mapped = this.mapAdminWithdrawalItemDto(row, wallet, payoutTx, false);
    const user = userMap.get(mapped.userId) ?? null;
    return {
      ...mapped,
      user,
      userFullName: user?.fullName ?? null,
      userEmail: user?.email ?? null,
    };
  }

  /**
   * M10 (P29): `POST /api/v1/admin/withdrawals/:id/approve`
   * Chuyển trạng thái `PENDING -> APPROVED` nguyên tử bằng row lock + optimistic CAS.
   * Lệnh đã được `APPROVED` sẽ không bao giờ bị auto-reject (`autoRejectEligible = false`).
   */
  async approveAdminWithdrawal(
    adminUserId: number,
    withdrawalId: string,
    dto: AdminApproveWithdrawalDto = {},
  ): Promise<AdminWithdrawalItemDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const trimmedId = this.validateWithdrawalUuid(withdrawalId);
    const reasonNote =
      (typeof dto.reason === 'string' && dto.reason.trim()) ||
      (typeof dto.note === 'string' && dto.note.trim()) ||
      'Admin đã phê duyệt yêu cầu rút tiền.';

    const approvedResult = await this.inTransaction(async (manager) => {
      const row = await this.walletRepository.findCoinWithdrawalByIdForUpdate(
        manager,
        trimmedId,
      );
      if (!row) {
        throw new NotFoundException({
          errorCode: 'WITHDRAWAL_NOT_FOUND',
          message: `Không tìm thấy yêu cầu rút tiền #${trimmedId}.`,
        });
      }

      const currentStatus = String(
        row.status,
      ).toUpperCase() as WithdrawalStatus;
      const currentVersion = Number(row.version ?? 1);

      this.assertExpectedWithdrawalStateAndVersion(
        currentStatus,
        currentVersion,
        dto.expectedStatus,
        dto.expectedVersion,
      );

      if (currentStatus !== 'PENDING') {
        throw new ConflictException({
          errorCode: 'INVALID_WITHDRAWAL_STATE_TRANSITION',
          message: `Chỉ có thể duyệt (approve) yêu cầu rút tiền đang ở trạng thái PENDING (trạng thái hiện tại: ${currentStatus}).`,
          currentStatus,
          targetStatus: 'APPROVED',
        });
      }

      if (
        dto.skipAutoPayout !== true &&
        (!this.payosPayoutAdapter?.isConfigured ||
          !this.payosPayoutAdapter.autoDispatchOnApprove)
      ) {
        throw new ServiceUnavailableException({
          errorCode: 'PAYOS_PAYOUT_NOT_CONFIGURED',
          message:
            'Cổng chi hộ payOS Payout chưa được cấu hình đầy đủ hoặc đang tắt tự động chi hộ (PAYOS_PAYOUT_*). Vui lòng cấu hình payOS Payout trước khi duyệt chi tự động hoặc truyền skipAutoPayout=true nếu xử lý đối soát thủ công.',
        });
      }

      const now = new Date();
      const updatedTimeline = this.appendWithdrawalAuditEntry(row.timeline, {
        status: 'APPROVED',
        fromStatus: 'PENDING',
        toStatus: 'APPROVED',
        action: 'ADMIN_APPROVED_WITHDRAWAL',
        actorAdminId: normalizedAdminId,
        reason: reasonNote,
        note: reasonNote,
        at: now.toISOString(),
      });

      const persistedPayoutEvidence: Record<string, unknown> | null =
        dto.skipAutoPayout === true
          ? {
              ...(row.payout_evidence && typeof row.payout_evidence === 'object'
                ? row.payout_evidence
                : {}),
              payoutMode: 'MANUAL',
              skipAutoPayout: true,
              manualApprovedAt: now.toISOString(),
              manualApprovedByAdminId: normalizedAdminId,
            }
          : (row.payout_evidence ?? null);

      const updated = await this.walletRepository.updateCoinWithdrawalStateCas(
        manager,
        {
          id: row.id,
          fromStatus: 'PENDING',
          expectedVersion: currentVersion,
          toStatus: 'APPROVED',
          timeline: updatedTimeline,
          rejectReason: null,
          reviewedByAdminId: normalizedAdminId,
          reviewedAt: now,
          completedAt: null,
          paidAt: null,
          bankTransferReference: row.bank_transfer_reference ?? null,
          payoutEvidence: persistedPayoutEvidence,
          captureLedgerId:
            row.capture_ledger_id !== null &&
            row.capture_ledger_id !== undefined
              ? String(row.capture_ledger_id)
              : null,
          now,
        },
      );
      if (!updated) {
        throw new ConflictException({
          errorCode: 'WITHDRAWAL_CONCURRENT_STATE_CONFLICT',
          message:
            'Trạng thái hoặc phiên bản của yêu cầu rút tiền vừa bị thay đổi bởi một tác vụ đồng thời khác.',
        });
      }

      const wallet = await this.walletRepository.findWallet(
        manager,
        Number(updated.user_id),
      );
      const mappedResult = this.mapAdminWithdrawalItemDto(
        updated,
        wallet,
        null,
        false,
      );

      await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
        adminUserId: normalizedAdminId,
        action: 'APPROVE_WITHDRAWAL',
        entityType: 'COIN_WITHDRAWAL_REQUEST',
        entityId: row.id,
        beforeData: {
          status: currentStatus,
          version: currentVersion,
          userId: Number(row.user_id),
          coinAmount: Number(row.coin_amount),
          netVnd: Number(row.net_vnd),
        },
        afterData: {
          status: 'APPROVED',
          version: Number(updated.version),
          reviewedByAdminId: normalizedAdminId,
          reviewedAt: now.toISOString(),
        },
        metadata: {
          userId: Number(row.user_id),
          coinAmount: Number(row.coin_amount),
          netVnd: Number(row.net_vnd),
          reason: reasonNote,
        },
        now,
      });

      return mappedResult;
    });

    if (
      dto.skipAutoPayout !== true &&
      this.payosPayoutAdapter?.isConfigured &&
      this.payosPayoutAdapter.autoDispatchOnApprove
    ) {
      return this.executeAutomaticPayosPayout(trimmedId, {
        actorAdminId: normalizedAdminId,
        actorType: 'ADMIN',
        actorId: `ADMIN:${normalizedAdminId}`,
        reason: reasonNote,
      });
    }

    return approvedResult;
  }

  /**
   * M10 (P29): `POST /api/v1/admin/withdrawals/:id/reject`
   * Chuyển trạng thái `PENDING -> REJECTED` (nghiêm cấm từ `APPROVED`, `PROCESSING_PAYOUT`, `PAID`)
   * và mở khóa (`unlock`) số Coin đã giữ chỗ về lại `available_coin` đúng 1 lần duy nhất.
   */
  async rejectAdminWithdrawal(
    adminUserId: number,
    withdrawalId: string,
    dto: AdminRejectWithdrawalDto,
  ): Promise<AdminWithdrawalItemDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const trimmedId = this.validateWithdrawalUuid(withdrawalId);
    const rejectReason =
      typeof dto?.reason === 'string' ? dto.reason.trim() : '';
    if (!rejectReason) {
      throw new BadRequestException({
        errorCode: 'INVALID_REJECT_REASON',
        message: 'Lý do từ chối (reason) là bắt buộc và không được để trống.',
      });
    }
    const extraNote =
      typeof dto.note === 'string' && dto.note.trim().length > 0
        ? dto.note.trim()
        : rejectReason;

    return this.inTransaction(async (manager) => {
      const row = await this.walletRepository.findCoinWithdrawalByIdForUpdate(
        manager,
        trimmedId,
      );
      if (!row) {
        throw new NotFoundException({
          errorCode: 'WITHDRAWAL_NOT_FOUND',
          message: `Không tìm thấy yêu cầu rút tiền #${trimmedId}.`,
        });
      }

      const currentStatus = String(
        row.status,
      ).toUpperCase() as WithdrawalStatus;
      const currentVersion = Number(row.version ?? 1);

      this.assertExpectedWithdrawalStateAndVersion(
        currentStatus,
        currentVersion,
        dto.expectedStatus,
        dto.expectedVersion,
      );

      if (currentStatus === 'PROCESSING_PAYOUT') {
        throw new ConflictException({
          errorCode: 'CANNOT_REJECT_OR_UNLOCK_PROCESSING_PAYOUT',
          message:
            'Không được phép từ chối hoặc mở khóa Coin khi lệnh rút tiền đang ở trạng thái PROCESSING_PAYOUT (cần đối soát ngân hàng).',
          currentStatus,
          targetStatus: 'REJECTED',
        });
      }

      if (currentStatus !== 'PENDING') {
        throw new ConflictException({
          errorCode: 'INVALID_WITHDRAWAL_STATE_TRANSITION',
          message: `Chỉ được phép từ chối (REJECTED) từ trạng thái PENDING (không cho phép từ ${currentStatus}).`,
          currentStatus,
          targetStatus: 'REJECTED',
        });
      }

      const ownerUserId = Number(row.user_id);
      const coinAmount = Number(row.coin_amount);
      const now = new Date();

      await this.coinLedger.lockWallet(manager, ownerUserId);

      const unlockedWallet =
        await this.walletRepository.unlockWalletCoinsForRejectedWithdrawal(
          manager,
          {
            userId: ownerUserId,
            reservationId: row.reservation_id,
            coinAmount,
            now,
          },
        );
      if (!unlockedWallet) {
        throw new ConflictException({
          errorCode: 'WITHDRAWAL_RESERVATION_ALREADY_SETTLED',
          message:
            'Bản ghi giữ chỗ Coin của yêu cầu rút tiền này đã được xử lý trước đó; nghiêm cấm mở khóa trùng lặp.',
        });
      }

      const updatedTimeline = this.appendWithdrawalAuditEntry(row.timeline, {
        status: 'REJECTED',
        fromStatus: 'PENDING',
        toStatus: 'REJECTED',
        action: 'ADMIN_REJECTED_WITHDRAWAL_AND_COIN_UNLOCKED',
        actorAdminId: normalizedAdminId,
        reason: rejectReason,
        note: extraNote,
        at: now.toISOString(),
      });

      const updated = await this.walletRepository.updateCoinWithdrawalStateCas(
        manager,
        {
          id: row.id,
          fromStatus: 'PENDING',
          expectedVersion: currentVersion,
          toStatus: 'REJECTED',
          timeline: updatedTimeline,
          rejectReason,
          reviewedByAdminId: normalizedAdminId,
          reviewedAt: now,
          completedAt: now,
          paidAt: null,
          bankTransferReference: null,
          payoutEvidence: null,
          captureLedgerId: null,
          now,
        },
      );
      if (!updated) {
        throw new ConflictException({
          errorCode: 'WITHDRAWAL_CONCURRENT_STATE_CONFLICT',
          message:
            'Trạng thái hoặc phiên bản của yêu cầu rút tiền vừa bị thay đổi bởi một tác vụ đồng thời khác.',
        });
      }

      await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
        adminUserId: normalizedAdminId,
        action: 'REJECT_WITHDRAWAL',
        entityType: 'COIN_WITHDRAWAL_REQUEST',
        entityId: row.id,
        beforeData: {
          status: currentStatus,
          version: currentVersion,
          userId: ownerUserId,
          coinAmount,
          netVnd: Number(row.net_vnd),
        },
        afterData: {
          status: 'REJECTED',
          version: Number(updated.version),
          rejectReason,
          reviewedByAdminId: normalizedAdminId,
          coinUnlocked: true,
        },
        metadata: {
          userId: ownerUserId,
          coinAmount,
          rejectReason,
          note: extraNote,
        },
        now,
      });

      return this.mapAdminWithdrawalItemDto(
        updated,
        unlockedWallet,
        null,
        false,
      );
    });
  }

  /**
   * M10 (P29): `POST /api/v1/admin/withdrawals/:id/start-payout`
   * Chuyển trạng thái `APPROVED -> PROCESSING_PAYOUT` và khởi tạo bản ghi `coin_payout_transaction`
   * chứa snapshot thụ hưởng đã che, đánh dấu bắt đầu phiên chuyển khoản thủ công (chưa chi thật).
   */
  async startPayoutAdminWithdrawal(
    adminUserId: number,
    withdrawalId: string,
    dto: AdminStartPayoutWithdrawalDto = {},
  ): Promise<AdminWithdrawalItemDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const trimmedId = this.validateWithdrawalUuid(withdrawalId);
    const requestedChannel =
      typeof dto.payoutChannel === 'string' &&
      dto.payoutChannel.trim().length > 0
        ? dto.payoutChannel.trim().toUpperCase()
        : null;

    if (
      dto.manualFallback !== true &&
      this.payosPayoutAdapter?.isConfigured &&
      (requestedChannel === null || requestedChannel === 'PAYOS')
    ) {
      const autoReasonNote =
        (typeof dto.reason === 'string' && dto.reason.trim()) ||
        (typeof dto.note === 'string' && dto.note.trim()) ||
        'Admin kích hoạt chi hộ tự động qua payOS Payout.';
      return this.executeAutomaticPayosPayout(trimmedId, {
        actorAdminId: normalizedAdminId,
        actorType: 'ADMIN',
        actorId: `ADMIN:${normalizedAdminId}`,
        reason: autoReasonNote,
        expectedStatus: dto.expectedStatus,
        expectedVersion: dto.expectedVersion,
      });
    }

    if (
      requestedChannel === 'PAYOS' &&
      dto.manualFallback !== true &&
      !this.payosPayoutAdapter?.isConfigured
    ) {
      throw new ServiceUnavailableException({
        errorCode: 'PAYOS_PAYOUT_NOT_CONFIGURED',
        message:
          'Kênh chi hộ tự động payOS Payout chưa được cấu hình hoặc đang tạm tắt.',
      });
    }

    const reasonNote =
      (typeof dto.reason === 'string' && dto.reason.trim()) ||
      (typeof dto.note === 'string' && dto.note.trim()) ||
      'Admin bắt đầu phiên chi trả ngân hàng thủ công (PROCESSING_PAYOUT).';
    const providerChannel = requestedChannel ?? 'MANUAL_BANK_TRANSFER';

    return this.inTransaction(async (manager) => {
      const row = await this.walletRepository.findCoinWithdrawalByIdForUpdate(
        manager,
        trimmedId,
      );
      if (!row) {
        throw new NotFoundException({
          errorCode: 'WITHDRAWAL_NOT_FOUND',
          message: `Không tìm thấy yêu cầu rút tiền #${trimmedId}.`,
        });
      }

      const currentStatus = String(
        row.status,
      ).toUpperCase() as WithdrawalStatus;
      const currentVersion = Number(row.version ?? 1);

      this.assertExpectedWithdrawalStateAndVersion(
        currentStatus,
        currentVersion,
        dto.expectedStatus,
        dto.expectedVersion,
      );

      if (currentStatus !== 'APPROVED') {
        throw new ConflictException({
          errorCode: 'INVALID_WITHDRAWAL_STATE_TRANSITION',
          message: `Chỉ có thể bắt đầu chi trả (start-payout) khi yêu cầu rút tiền đang ở trạng thái APPROVED (trạng thái hiện tại: ${currentStatus}).`,
          currentStatus,
          targetStatus: 'PROCESSING_PAYOUT',
        });
      }

      const now = new Date();
      const maskedBeneficiarySnapshot = this.extractMaskedBankSnapshot(row);

      const payoutTx = await this.walletRepository.upsertCoinPayoutTransaction(
        manager,
        {
          id: randomUUID(),
          withdrawalId: row.id,
          userId: Number(row.user_id),
          provider: providerChannel,
          providerTxId: null,
          amountVnd: Number(row.net_vnd),
          status: 'PROCESSING',
          beneficiarySnapshot: {
            ...maskedBeneficiarySnapshot,
            startedByAdminId: normalizedAdminId,
            startedAt: now.toISOString(),
          },
          providerPayload: {
            mode: 'MANUAL_ADMIN_BANK_TRANSFER',
            payoutExecuted: false,
            startedByAdminId: normalizedAdminId,
            reason: reasonNote,
          },
          errorCode: null,
          errorMessage: null,
          idempotencyKey: `payout-start:${row.id}`,
          initiatedAt: now,
          completedAt: null,
          now,
        },
      );

      const updatedTimeline = this.appendWithdrawalAuditEntry(row.timeline, {
        status: 'PROCESSING_PAYOUT',
        fromStatus: 'APPROVED',
        toStatus: 'PROCESSING_PAYOUT',
        action: 'ADMIN_STARTED_PAYOUT',
        actorAdminId: normalizedAdminId,
        reason: reasonNote,
        note: reasonNote,
        at: now.toISOString(),
      });

      const updated = await this.walletRepository.updateCoinWithdrawalStateCas(
        manager,
        {
          id: row.id,
          fromStatus: 'APPROVED',
          expectedVersion: currentVersion,
          toStatus: 'PROCESSING_PAYOUT',
          timeline: updatedTimeline,
          rejectReason: row.reject_reason ?? null,
          reviewedByAdminId:
            row.reviewed_by_admin_id !== null &&
            row.reviewed_by_admin_id !== undefined
              ? Number(row.reviewed_by_admin_id)
              : normalizedAdminId,
          reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : now,
          completedAt: null,
          paidAt: null,
          bankTransferReference: null,
          payoutEvidence: null,
          captureLedgerId: null,
          now,
        },
      );
      if (!updated) {
        throw new ConflictException({
          errorCode: 'WITHDRAWAL_CONCURRENT_STATE_CONFLICT',
          message:
            'Trạng thái hoặc phiên bản của yêu cầu rút tiền vừa bị thay đổi bởi một tác vụ đồng thời khác.',
        });
      }

      const wallet = await this.walletRepository.findWallet(
        manager,
        Number(updated.user_id),
      );

      await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
        adminUserId: normalizedAdminId,
        action: 'START_WITHDRAWAL_PAYOUT',
        entityType: 'COIN_PAYOUT_TRANSACTION',
        entityId: payoutTx.id,
        beforeData: {
          withdrawalId: row.id,
          withdrawalStatus: currentStatus,
          version: currentVersion,
        },
        afterData: {
          withdrawalId: row.id,
          withdrawalStatus: 'PROCESSING_PAYOUT',
          payoutTransactionId: payoutTx.id,
          payoutStatus: payoutTx.status,
          provider: providerChannel,
          amountVnd: Number(row.net_vnd),
          beneficiarySnapshot: maskedBeneficiarySnapshot,
        },
        metadata: {
          withdrawalId: row.id,
          userId: Number(row.user_id),
          coinAmount: Number(row.coin_amount),
          amountVnd: Number(row.net_vnd),
          providerChannel,
          reason: reasonNote,
        },
        now,
      });

      return this.mapAdminWithdrawalItemDto(updated, wallet, payoutTx, false);
    });
  }

  /**
   * M10 (P29): `POST /api/v1/admin/withdrawals/:id/mark-paid`
   * Xác nhận Admin đã chuyển khoản thủ công ngoài hệ thống từ ngân hàng của Admin sang ngân hàng của User:
   * - Bắt buộc có `bankTransferReference` duy nhất, `paidAt` và `evidence` đã chuyển khoản ngoài hệ thống.
   * - Nếu có lỗi mơ hồ sau bước chuyển tiền (`transferOutcome === 'UNCERTAIN'` hoặc `ambiguousAfterTransfer === true`):
   *   giữ nguyên `PROCESSING_PAYOUT` để đối soát, tuyệt đối KHÔNG giả lập `PAID` và KHÔNG mở khóa (`unlock`) Coin.
   * - Khi thành công (`PROCESSING_PAYOUT -> PAID`): giảm đồng thời `locked_coin` và `coin_balance` (total) đúng 1 lần,
   *   ghi 1 dòng sổ cái âm `COIN_WITHDRAWAL` và đánh dấu `coin_reservation = CAPTURED`.
   */
  async markPaidAdminWithdrawal(
    adminUserId: number,
    withdrawalId: string,
    dto: AdminMarkPaidWithdrawalDto,
  ): Promise<AdminWithdrawalItemDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const trimmedId = this.validateWithdrawalUuid(withdrawalId);

    const bankTransferReference =
      typeof dto?.bankTransferReference === 'string'
        ? dto.bankTransferReference.trim()
        : '';
    if (!bankTransferReference || bankTransferReference.length > 120) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_TRANSFER_REFERENCE',
        message:
          'Mã tham chiếu giao dịch ngân hàng (bankTransferReference) là bắt buộc và tối đa 120 ký tự.',
      });
    }

    const parsedPaidAt =
      typeof dto?.paidAt === 'string' ? new Date(dto.paidAt) : new Date(NaN);
    if (Number.isNaN(parsedPaidAt.getTime())) {
      throw new BadRequestException({
        errorCode: 'INVALID_PAID_AT_TIMESTAMP',
        message:
          'Thời điểm chuyển khoản (paidAt) phải là chuỗi ngày giờ ISO 8601 hợp lệ.',
      });
    }

    const normalizedEvidence = this.validateAndNormalizePayoutEvidence(
      dto?.evidence,
      dto?.confirmedManualBankTransfer,
      normalizedAdminId,
      bankTransferReference,
      parsedPaidAt,
    );

    const reasonNote =
      (typeof dto.reason === 'string' && dto.reason.trim()) ||
      (typeof dto.note === 'string' && dto.note.trim()) ||
      `Admin xác nhận đã chuyển khoản ngân hàng thủ công (mã giao dịch: ${bankTransferReference}).`;

    const isUncertainOutcome =
      dto.transferOutcome === 'UNCERTAIN' ||
      dto.ambiguousAfterTransfer === true;

    try {
      return await this.inTransaction(async (manager) => {
        const row = await this.walletRepository.findCoinWithdrawalByIdForUpdate(
          manager,
          trimmedId,
        );
        if (!row) {
          throw new NotFoundException({
            errorCode: 'WITHDRAWAL_NOT_FOUND',
            message: `Không tìm thấy yêu cầu rút tiền #${trimmedId}.`,
          });
        }

        const currentStatus = String(
          row.status,
        ).toUpperCase() as WithdrawalStatus;
        const currentVersion = Number(row.version ?? 1);

        if (currentStatus === 'PAID') {
          throw new ConflictException({
            errorCode: 'WITHDRAWAL_ALREADY_PAID',
            message:
              'Yêu cầu rút tiền này đã được xác nhận chi trả (PAID) trước đó; nghiêm cấm xác nhận PAID trùng lặp.',
            currentStatus,
          });
        }

        this.assertExpectedWithdrawalStateAndVersion(
          currentStatus,
          currentVersion,
          dto.expectedStatus,
          dto.expectedVersion,
        );

        if (currentStatus !== 'PROCESSING_PAYOUT') {
          throw new ConflictException({
            errorCode: 'INVALID_WITHDRAWAL_STATE_TRANSITION',
            message: `Chỉ được phép đánh dấu PAID khi yêu cầu rút tiền đang ở trạng thái PROCESSING_PAYOUT (trạng thái hiện tại: ${currentStatus}).`,
            currentStatus,
            targetStatus: 'PAID',
          });
        }

        const existingByRef =
          await this.walletRepository.findCoinWithdrawalByTransferReference(
            manager,
            bankTransferReference,
          );
        if (existingByRef && existingByRef.id !== row.id) {
          throw new ConflictException({
            errorCode: 'DUPLICATE_BANK_TRANSFER_REFERENCE',
            message: `Mã tham chiếu giao dịch chuyển khoản ${bankTransferReference} đã được sử dụng cho một yêu cầu rút tiền khác.`,
            bankTransferReference,
          });
        }

        const now = new Date();
        const ownerUserId = Number(row.user_id);
        const coinAmount = Number(row.coin_amount);
        const maskedBeneficiarySnapshot = this.extractMaskedBankSnapshot(row);

        // Nếu xảy ra lỗi mơ hồ sau bước chuyển tiền: giữ nguyên PROCESSING_PAYOUT chờ đối soát, KHÔNG giả lập PAID và KHÔNG unlock
        if (isUncertainOutcome) {
          const uncertainPayoutTx =
            await this.walletRepository.upsertCoinPayoutTransaction(manager, {
              id: randomUUID(),
              withdrawalId: row.id,
              userId: ownerUserId,
              provider: 'MANUAL_BANK_TRANSFER',
              providerTxId: null,
              amountVnd: Number(row.net_vnd),
              status: 'UNCERTAIN_PENDING_RECONCILE',
              beneficiarySnapshot: { ...maskedBeneficiarySnapshot },
              providerPayload: {
                ...normalizedEvidence,
                candidateBankTransferReference: bankTransferReference,
                transferOutcome: 'UNCERTAIN',
              },
              errorCode: 'AMBIGUOUS_POST_TRANSFER_OUTCOME',
              errorMessage:
                'Trạng thái sau chuyển khoản ngân hàng đang mơ hồ/chưa xác nhận; giữ nguyên PROCESSING_PAYOUT chờ đối soát, không giả lập PAID và không mở khóa Coin.',
              idempotencyKey: `payout-uncertain:${row.id}`,
              initiatedAt: now,
              completedAt: null,
              now,
            });

          const uncertainTimeline = this.appendWithdrawalAuditEntry(
            row.timeline,
            {
              status: 'PROCESSING_PAYOUT',
              fromStatus: 'PROCESSING_PAYOUT',
              toStatus: 'PROCESSING_PAYOUT',
              action: 'ADMIN_PAYOUT_OUTCOME_UNCERTAIN_HOLD_FOR_RECONCILIATION',
              actorAdminId: normalizedAdminId,
              reason: reasonNote,
              note: 'Lỗi mơ hồ sau bước chuyển tiền; giữ nguyên PROCESSING_PAYOUT để đối soát ngân hàng, không giả lập PAID và không mở khóa Coin.',
              at: now.toISOString(),
            },
          );

          const heldRow =
            await this.walletRepository.updateCoinWithdrawalStateCas(manager, {
              id: row.id,
              fromStatus: 'PROCESSING_PAYOUT',
              expectedVersion: currentVersion,
              toStatus: 'PROCESSING_PAYOUT',
              timeline: uncertainTimeline,
              rejectReason: row.reject_reason ?? null,
              reviewedByAdminId:
                row.reviewed_by_admin_id !== null &&
                row.reviewed_by_admin_id !== undefined
                  ? Number(row.reviewed_by_admin_id)
                  : normalizedAdminId,
              reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : now,
              completedAt: null,
              paidAt: null,
              bankTransferReference: null,
              payoutEvidence: {
                ...normalizedEvidence,
                reconciliationStatus: 'UNCERTAIN_PENDING_RECONCILE',
              },
              captureLedgerId: null,
              now,
            });
          if (!heldRow) {
            throw new ConflictException({
              errorCode: 'WITHDRAWAL_CONCURRENT_STATE_CONFLICT',
              message:
                'Trạng thái hoặc phiên bản của yêu cầu rút tiền vừa bị thay đổi bởi một tác vụ đồng thời khác.',
            });
          }

          const wallet = await this.walletRepository.findWallet(
            manager,
            ownerUserId,
          );

          await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
            adminUserId: normalizedAdminId,
            action: 'HOLD_UNCERTAIN_WITHDRAWAL_PAYOUT',
            entityType: 'COIN_PAYOUT_TRANSACTION',
            entityId: uncertainPayoutTx.id,
            beforeData: {
              withdrawalId: row.id,
              withdrawalStatus: currentStatus,
              version: currentVersion,
            },
            afterData: {
              withdrawalId: row.id,
              withdrawalStatus: 'PROCESSING_PAYOUT',
              payoutTransactionId: uncertainPayoutTx.id,
              payoutStatus: uncertainPayoutTx.status,
              reconciliationStatus: 'UNCERTAIN_PENDING_RECONCILE',
            },
            metadata: {
              withdrawalId: row.id,
              userId: ownerUserId,
              coinAmount,
              amountVnd: Number(row.net_vnd),
              candidateBankTransferReference: bankTransferReference,
              reason: reasonNote,
            },
            now,
          });

          return this.mapAdminWithdrawalItemDto(
            heldRow,
            wallet,
            uncertainPayoutTx,
            false,
          );
        }

        await this.coinLedger.lockWallet(manager, ownerUserId);

        const captured =
          await this.walletRepository.captureWalletCoinsForPaidWithdrawal(
            manager,
            {
              userId: ownerUserId,
              reservationId: row.reservation_id,
              withdrawalId: row.id,
              coinAmount,
              bankTransferReference,
              now,
            },
          );
        if (!captured) {
          throw new ConflictException({
            errorCode: 'WITHDRAWAL_RESERVATION_ALREADY_SETTLED',
            message:
              'Bản ghi giữ chỗ Coin của yêu cầu rút tiền này không còn ở trạng thái ACTIVE; nghiêm cấm trừ trùng lặp.',
          });
        }

        const payoutTx =
          await this.walletRepository.upsertCoinPayoutTransaction(manager, {
            id: randomUUID(),
            withdrawalId: row.id,
            userId: ownerUserId,
            provider: 'MANUAL_BANK_TRANSFER',
            providerTxId: bankTransferReference,
            amountVnd: Number(row.net_vnd),
            status: 'SUCCEEDED',
            beneficiarySnapshot: { ...maskedBeneficiarySnapshot },
            providerPayload: normalizedEvidence,
            errorCode: null,
            errorMessage: null,
            idempotencyKey: `payout-paid:${row.id}`,
            initiatedAt: now,
            completedAt: parsedPaidAt,
            now,
          });

        const updatedTimeline = this.appendWithdrawalAuditEntry(row.timeline, {
          status: 'PAID',
          fromStatus: 'PROCESSING_PAYOUT',
          toStatus: 'PAID',
          action: 'ADMIN_MARKED_WITHDRAWAL_PAID',
          actorAdminId: normalizedAdminId,
          reason: reasonNote,
          note: `Đã xác nhận chuyển khoản ${Number(row.net_vnd)} VNĐ (mã tham chiếu: ${bankTransferReference}) và trừ dứt điểm ${coinAmount} Gift Coin khỏi locked_coin + total_coin.`,
          at: now.toISOString(),
        });

        const updated =
          await this.walletRepository.updateCoinWithdrawalStateCas(manager, {
            id: row.id,
            fromStatus: 'PROCESSING_PAYOUT',
            expectedVersion: currentVersion,
            toStatus: 'PAID',
            timeline: updatedTimeline,
            rejectReason: null,
            reviewedByAdminId:
              row.reviewed_by_admin_id !== null &&
              row.reviewed_by_admin_id !== undefined
                ? Number(row.reviewed_by_admin_id)
                : normalizedAdminId,
            reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : now,
            completedAt: now,
            paidAt: parsedPaidAt,
            bankTransferReference,
            payoutEvidence: normalizedEvidence,
            captureLedgerId: captured.captureLedgerId,
            now,
          });
        if (!updated) {
          throw new ConflictException({
            errorCode: 'WITHDRAWAL_CONCURRENT_STATE_CONFLICT',
            message:
              'Trạng thái hoặc phiên bản của yêu cầu rút tiền vừa bị thay đổi bởi một tác vụ đồng thời khác.',
          });
        }

        await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
          adminUserId: normalizedAdminId,
          action: 'MARK_WITHDRAWAL_PAID',
          entityType: 'COIN_PAYOUT_TRANSACTION',
          entityId: payoutTx.id,
          beforeData: {
            withdrawalId: row.id,
            withdrawalStatus: currentStatus,
            version: currentVersion,
            coinAmount,
            netVnd: Number(row.net_vnd),
          },
          afterData: {
            withdrawalId: row.id,
            withdrawalStatus: 'PAID',
            payoutTransactionId: payoutTx.id,
            payoutStatus: payoutTx.status,
            bankTransferReference,
            paidAt: parsedPaidAt.toISOString(),
            captureLedgerId: captured.captureLedgerId,
            beneficiarySnapshot: maskedBeneficiarySnapshot,
          },
          metadata: {
            withdrawalId: row.id,
            userId: ownerUserId,
            coinAmount,
            amountVnd: Number(row.net_vnd),
            bankTransferReference,
            captureLedgerId: captured.captureLedgerId,
            reason: reasonNote,
          },
          now,
        });

        return this.mapAdminWithdrawalItemDto(
          updated,
          {
            coinBalance: captured.coinBalance,
            lockedCoin: captured.lockedCoin,
            availableCoin: captured.availableCoin,
          },
          payoutTx,
          false,
        );
      });
    } catch (error: unknown) {
      if (pgErrorCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'DUPLICATE_BANK_TRANSFER_REFERENCE',
          message: `Mã tham chiếu giao dịch chuyển khoản ${bankTransferReference} đã được sử dụng cho một yêu cầu rút tiền khác.`,
          bankTransferReference,
        });
      }
      throw error;
    }
  }

  /**
   * M10: `GET /api/v1/admin/withdrawals/:id/manual-transfer-info`
   * Lấy thông tin tài khoản thụ hưởng thực tế của người rút tiền (chỉ dành cho ADMIN)
   * và sinh mã VietQR chuẩn NAPAS 247 theo đúng số tiền thực nhận (`netVnd`).
   */
  async getAdminManualTransferInfo(
    adminUserId: number,
    withdrawalId: string,
    authorizationHeader?: string,
  ): Promise<AdminManualTransferInfoResponseDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const trimmedId = this.validateWithdrawalUuid(withdrawalId);
    const encryptionKey = this.resolveBankAccountEncryptionKey();

    const row = await this.walletRepository.findCoinWithdrawalById(
      this.dataSource.manager,
      trimmedId,
    );
    if (!row) {
      throw new NotFoundException({
        errorCode: 'WITHDRAWAL_NOT_FOUND',
        message: `Không tìm thấy yêu cầu rút tiền #${trimmedId}.`,
      });
    }

    const currentStatus = String(row.status).toUpperCase() as WithdrawalStatus;
    if (currentStatus === 'PAID') {
      throw new ConflictException({
        errorCode: 'WITHDRAWAL_ALREADY_PAID',
        message: 'Yêu cầu rút tiền này đã được thanh toán trước đó.',
        currentStatus,
      });
    }
    if (
      currentStatus !== 'PENDING' &&
      currentStatus !== 'APPROVED' &&
      currentStatus !== 'PROCESSING_PAYOUT'
    ) {
      throw new ConflictException({
        errorCode: 'INVALID_WITHDRAWAL_STATE_TRANSITION',
        message: `Chỉ có thể tạo mã VietQR chuyển khoản thủ công cho đơn rút đang ở trạng thái Chờ duyệt, Đã duyệt hoặc Đang chi trả (trạng thái hiện tại: ${currentStatus}).`,
        currentStatus,
      });
    }

    const rawBank =
      row.bank_account_snapshot && typeof row.bank_account_snapshot === 'object'
        ? row.bank_account_snapshot
        : {};
    const encryptedAccountNumber =
      typeof rawBank.accountNumberEncrypted === 'string'
        ? rawBank.accountNumberEncrypted
        : '';
    if (!isEncryptedMandateSecret(encryptedAccountNumber)) {
      throw new ServiceUnavailableException({
        errorCode: 'BANK_ACCOUNT_CIPHERTEXT_CORRUPTED',
        message:
          'Snapshot số tài khoản thụ hưởng không hợp lệ; không thể tạo mã VietQR chuyển khoản thủ công.',
      });
    }

    const accountNumber = decryptMandateSecret(
      encryptedAccountNumber,
      encryptionKey,
    ).trim();
    const bankBIN = String(rawBank.bankBIN ?? rawBank.bankBin ?? '').trim();
    const bankCode =
      typeof rawBank.bankCode === 'string' && rawBank.bankCode.trim().length > 0
        ? rawBank.bankCode.trim().toUpperCase()
        : null;
    const bankName = String(rawBank.bankName ?? '').trim();
    const accountName = String(rawBank.accountName ?? '').trim();
    if (!bankBIN || !accountNumber || !accountName) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_PAYOUT_BENEFICIARY_SNAPSHOT',
        message:
          'Thiếu mã BIN, số tài khoản hoặc tên chủ tài khoản thụ hưởng trong đơn rút tiền.',
      });
    }

    const maskedSnapshot = this.extractMaskedBankSnapshot(row);
    const compactShort = row.id.replace(/-/g, '').slice(0, 10).toUpperCase();
    const referenceCode = `WD${compactShort}`;
    const payosCfg = this.configService?.get('payos', { infer: true });
    const contentPrefix = payosCfg?.transferContentPrefix ?? 'GM';
    const transferContent = buildPayoutTransferContent({
      prefix: contentPrefix,
      referenceCode,
    });
    const suggestedBankTransferReference = `MANUAL-${compactShort}`;
    const netVnd = Math.round(Number(row.net_vnd));

    const vietQrImageUrl = buildVietQrQuickLinkUrl({
      bankCodeOrBin: bankBIN,
      accountNumber,
      amount: netVnd,
      transferContent,
      accountName,
    });

    const userId = Number(row.user_id);
    const now = new Date();
    const [userMap] = await Promise.all([
      resolveAdminUsersViaHttp(
        this.http,
        [userId],
        authorizationHeader,
        this.logger,
        'AdminManualTransferInfo',
      ),
      this.walletRepository.insertAdminGovernanceAuditLog(
        this.dataSource.manager,
        {
          adminUserId: normalizedAdminId,
          action: 'VIEW_MANUAL_WITHDRAWAL_VIETQR',
          entityType: 'COIN_WITHDRAWAL_REQUEST',
          entityId: row.id,
          beforeData: {
            withdrawalId: row.id,
            status: currentStatus,
            version: Number(row.version ?? 1),
          },
          afterData: {
            withdrawalId: row.id,
            payoutMethod: 'MANUAL',
            netVnd,
            transferContent,
            beneficiarySnapshot: maskedSnapshot,
          },
          metadata: {
            withdrawalId: row.id,
            userId,
            netVnd,
            bankBIN,
            maskedAccount: maskedSnapshot.maskedAccount,
          },
          now,
        },
      ),
    ]);

    const user = userMap.get(userId) ?? null;

    return {
      withdrawalId: row.id,
      userId,
      user,
      userFullName: user?.fullName ?? null,
      userEmail: user?.email ?? null,
      status: currentStatus,
      statusLabel: getWithdrawalStatusLabelVi(currentStatus),
      version: Number(row.version ?? 1),
      coinAmount: Number(row.coin_amount),
      grossVnd: Math.round(Number(row.gross_vnd)),
      feeVnd: Math.round(Number(row.fee_vnd ?? 0)),
      netVnd,
      bankBIN,
      bankCode,
      bankName,
      accountNumber,
      maskedAccount: maskedSnapshot.maskedAccount,
      accountName,
      transferContent,
      suggestedBankTransferReference,
      vietQrImageUrl,
      payoutMethod: 'MANUAL',
      payoutMethodLabel:
        getWithdrawalPayoutMethodLabelVi('MANUAL') ?? 'Thủ công',
    };
  }

  /**
   * M10: `POST /api/v1/admin/withdrawals/:id/manual-transfer/confirm`
   * Xác nhận Admin đã chuyển khoản thủ công theo mã VietQR:
   * - BẮT BUỘC tải lên hình ảnh bill đã chuyển khoản (`file`: JPG/PNG/WebP tối đa 10 MB).
   * - Hình ảnh bill CHỈ lưu trữ và hiển thị ở Admin (`billImageUrl` / `payoutEvidence`), tuyệt đối không trả về API người dùng.
   * - Cho phép xác nhận trực tiếp từ `PENDING`, `APPROVED` hoặc `PROCESSING_PAYOUT` -> `PAID` trong cùng 1 transaction nguyên tử,
   *   capture xu đang khóa đúng 1 lần và ghi rõ phương thức chuyển khoản `MANUAL` (`Thủ công`).
   */
  async confirmAdminManualTransfer(
    adminUserId: number,
    withdrawalId: string,
    dto: AdminConfirmManualTransferDto = {},
    file?: UploadedMultipartVideoFile,
    authorizationHeader?: string,
  ): Promise<AdminWithdrawalItemDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const trimmedId = this.validateWithdrawalUuid(withdrawalId);

    if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
      throw new BadRequestException({
        errorCode: 'MANUAL_TRANSFER_BILL_IMAGE_REQUIRED',
        message:
          'Bắt buộc tải lên hình ảnh bill đã chuyển khoản trước khi xác nhận đã thanh toán.',
      });
    }
    if (!this.cloudinaryVideoService) {
      throw new ServiceUnavailableException({
        errorCode: 'CLOUDINARY_NOT_CONFIGURED',
        message:
          'Dịch vụ lưu trữ hình ảnh bill chuyển khoản chưa được cấu hình.',
      });
    }

    const parsedPaidAt =
      typeof dto?.paidAt === 'string' && dto.paidAt.trim().length > 0
        ? new Date(dto.paidAt.trim())
        : new Date();
    if (Number.isNaN(parsedPaidAt.getTime())) {
      throw new BadRequestException({
        errorCode: 'INVALID_PAID_AT_TIMESTAMP',
        message:
          'Thời điểm chuyển khoản (paidAt) phải là chuỗi ngày giờ ISO 8601 hợp lệ.',
      });
    }

    const existingPreview = await this.walletRepository.findCoinWithdrawalById(
      this.dataSource.manager,
      trimmedId,
    );
    if (!existingPreview) {
      throw new NotFoundException({
        errorCode: 'WITHDRAWAL_NOT_FOUND',
        message: `Không tìm thấy yêu cầu rút tiền #${trimmedId}.`,
      });
    }

    const previewStatus = String(
      existingPreview.status,
    ).toUpperCase() as WithdrawalStatus;
    const previewVersion = Number(existingPreview.version ?? 1);
    if (previewStatus === 'PAID') {
      throw new ConflictException({
        errorCode: 'WITHDRAWAL_ALREADY_PAID',
        message:
          'Yêu cầu rút tiền này đã được xác nhận chi trả (PAID) trước đó; nghiêm cấm xác nhận trùng lặp.',
        currentStatus: previewStatus,
      });
    }
    this.assertExpectedWithdrawalStateAndVersion(
      previewStatus,
      previewVersion,
      undefined,
      dto?.expectedVersion,
    );
    if (
      previewStatus !== 'PENDING' &&
      previewStatus !== 'APPROVED' &&
      previewStatus !== 'PROCESSING_PAYOUT'
    ) {
      throw new ConflictException({
        errorCode: 'INVALID_WITHDRAWAL_STATE_TRANSITION',
        message: `Chỉ có thể xác nhận chuyển khoản thủ công cho đơn rút đang ở trạng thái Chờ duyệt, Đã duyệt hoặc Đang chi trả (trạng thái hiện tại: ${previewStatus}).`,
        currentStatus: previewStatus,
        targetStatus: 'PAID',
      });
    }

    const previewPayoutTx =
      await this.walletRepository.findCoinPayoutTransactionByWithdrawalId(
        this.dataSource.manager,
        existingPreview.id,
      );
    if (this.isActiveOrSucceededPayosPayoutTx(previewPayoutTx)) {
      throw new ConflictException({
        errorCode: 'PAYOS_PAYOUT_ALREADY_IN_PROGRESS_OR_SUCCEEDED',
        message:
          'Đơn rút tiền này đã có lệnh chi hộ tự động payOS đang xử lý hoặc đã hoàn tất; nghiêm cấm xác nhận chuyển khoản thủ công để tránh chi trả trùng lặp.',
        payoutTransactionStatus: previewPayoutTx?.status ?? null,
      });
    }

    const compactShort = existingPreview.id
      .replace(/-/g, '')
      .slice(0, 10)
      .toUpperCase();
    const rawRef =
      typeof dto?.bankTransferReference === 'string'
        ? dto.bankTransferReference.trim()
        : '';
    if (rawRef.length > 120) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_TRANSFER_REFERENCE',
        message:
          'Mã tham chiếu giao dịch ngân hàng (bankTransferReference) tối đa 120 ký tự.',
      });
    }
    const bankTransferReference =
      rawRef.length > 0
        ? rawRef
        : `MANUAL-${compactShort}-${Date.now().toString(36).toUpperCase()}`;

    const duplicatePreview =
      await this.walletRepository.findCoinWithdrawalByTransferReference(
        this.dataSource.manager,
        bankTransferReference,
      );
    if (duplicatePreview && duplicatePreview.id !== existingPreview.id) {
      throw new ConflictException({
        errorCode: 'DUPLICATE_BANK_TRANSFER_REFERENCE',
        message: `Mã tham chiếu giao dịch chuyển khoản ${bankTransferReference} đã được sử dụng cho một yêu cầu rút tiền khác.`,
        bankTransferReference,
      });
    }

    const uploadedBill =
      await this.cloudinaryVideoService.uploadWithdrawalBillImage(file);

    const reasonNote =
      (typeof dto?.note === 'string' && dto.note.trim()) ||
      (typeof dto?.reason === 'string' && dto.reason.trim()) ||
      `Quản trị viên xác nhận đã chuyển khoản thủ công qua VietQR (mã tham chiếu: ${bankTransferReference}).`;

    const manualEvidence: Record<string, unknown> = {
      payoutMethod: 'MANUAL',
      summary: reasonNote,
      confirmedManualBankTransfer: true,
      confirmedByAdminId: normalizedAdminId,
      bankTransferReference,
      paidAt: parsedPaidAt.toISOString(),
      billImageUrl: uploadedBill.billImageUrl,
      billPublicId: uploadedBill.cloudinaryPublicId,
      billStorageDriver: uploadedBill.storageDriver,
      billFormat: uploadedBill.format,
      billBytes: uploadedBill.bytes,
    };

    try {
      const settled = await this.inTransaction(async (manager) => {
        const row = await this.walletRepository.findCoinWithdrawalByIdForUpdate(
          manager,
          trimmedId,
        );
        if (!row) {
          throw new NotFoundException({
            errorCode: 'WITHDRAWAL_NOT_FOUND',
            message: `Không tìm thấy yêu cầu rút tiền #${trimmedId}.`,
          });
        }

        const currentStatus = String(
          row.status,
        ).toUpperCase() as WithdrawalStatus;
        const currentVersion = Number(row.version ?? 1);
        if (currentStatus === 'PAID') {
          throw new ConflictException({
            errorCode: 'WITHDRAWAL_ALREADY_PAID',
            message:
              'Yêu cầu rút tiền này đã được xác nhận chi trả (PAID) trước đó; nghiêm cấm xác nhận trùng lặp.',
            currentStatus,
          });
        }

        this.assertExpectedWithdrawalStateAndVersion(
          currentStatus,
          currentVersion,
          undefined,
          dto?.expectedVersion,
        );

        if (
          currentStatus !== 'PENDING' &&
          currentStatus !== 'APPROVED' &&
          currentStatus !== 'PROCESSING_PAYOUT'
        ) {
          throw new ConflictException({
            errorCode: 'INVALID_WITHDRAWAL_STATE_TRANSITION',
            message: `Chỉ có thể xác nhận chuyển khoản thủ công cho đơn rút đang ở trạng thái Chờ duyệt, Đã duyệt hoặc Đang chi trả (trạng thái hiện tại: ${currentStatus}).`,
            currentStatus,
            targetStatus: 'PAID',
          });
        }

        const existingPayoutTxInTx =
          await this.walletRepository.findCoinPayoutTransactionByWithdrawalId(
            manager,
            row.id,
          );
        if (this.isActiveOrSucceededPayosPayoutTx(existingPayoutTxInTx)) {
          throw new ConflictException({
            errorCode: 'PAYOS_PAYOUT_ALREADY_IN_PROGRESS_OR_SUCCEEDED',
            message:
              'Đơn rút tiền này đã có lệnh chi hộ tự động payOS đang xử lý hoặc đã hoàn tất; nghiêm cấm xác nhận chuyển khoản thủ công để tránh chi trả trùng lặp.',
            payoutTransactionStatus: existingPayoutTxInTx?.status ?? null,
          });
        }

        const existingByRef =
          await this.walletRepository.findCoinWithdrawalByTransferReference(
            manager,
            bankTransferReference,
          );
        if (existingByRef && existingByRef.id !== row.id) {
          throw new ConflictException({
            errorCode: 'DUPLICATE_BANK_TRANSFER_REFERENCE',
            message: `Mã tham chiếu giao dịch chuyển khoản ${bankTransferReference} đã được sử dụng cho một yêu cầu rút tiền khác.`,
            bankTransferReference,
          });
        }

        const now = new Date();
        const ownerUserId = Number(row.user_id);
        const coinAmount = Number(row.coin_amount);
        const maskedBeneficiarySnapshot = this.extractMaskedBankSnapshot(row);

        await this.coinLedger.lockWallet(manager, ownerUserId);

        const captured =
          await this.walletRepository.captureWalletCoinsForPaidWithdrawal(
            manager,
            {
              userId: ownerUserId,
              reservationId: row.reservation_id,
              withdrawalId: row.id,
              coinAmount,
              bankTransferReference,
              now,
            },
          );
        if (!captured) {
          throw new ConflictException({
            errorCode: 'WITHDRAWAL_RESERVATION_ALREADY_SETTLED',
            message:
              'Bản ghi giữ chỗ xu của yêu cầu rút tiền này không còn ở trạng thái đang giữ; nghiêm cấm trừ trùng lặp.',
          });
        }

        const payoutTx =
          await this.walletRepository.upsertCoinPayoutTransaction(manager, {
            id: randomUUID(),
            withdrawalId: row.id,
            userId: ownerUserId,
            provider: 'MANUAL_BANK_TRANSFER',
            providerTxId: bankTransferReference,
            amountVnd: Number(row.net_vnd),
            status: 'SUCCEEDED',
            beneficiarySnapshot: { ...maskedBeneficiarySnapshot },
            providerPayload: manualEvidence,
            errorCode: null,
            errorMessage: null,
            idempotencyKey: `payout-manual-paid:${row.id}`,
            initiatedAt: now,
            completedAt: parsedPaidAt,
            now,
          });

        const updatedTimeline = this.appendWithdrawalAuditEntry(row.timeline, {
          status: 'PAID',
          fromStatus: currentStatus,
          toStatus: 'PAID',
          action: 'ADMIN_MANUAL_TRANSFER_PAID',
          actorAdminId: normalizedAdminId,
          actorType: 'ADMIN',
          actorId: `ADMIN:${normalizedAdminId}`,
          reason: reasonNote,
          note: `Quản trị viên đã hoàn tất chuyển khoản thủ công ${formatViInteger(Number(row.net_vnd))}đ (mã tham chiếu: ${bankTransferReference}) và trừ ${formatViInteger(coinAmount)} xu.`,
          at: now.toISOString(),
        });

        const updated =
          await this.walletRepository.updateCoinWithdrawalStateCas(manager, {
            id: row.id,
            fromStatus: currentStatus,
            expectedVersion: currentVersion,
            toStatus: 'PAID',
            timeline: updatedTimeline,
            rejectReason: null,
            reviewedByAdminId:
              row.reviewed_by_admin_id !== null &&
              row.reviewed_by_admin_id !== undefined
                ? Number(row.reviewed_by_admin_id)
                : normalizedAdminId,
            reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : now,
            completedAt: now,
            paidAt: parsedPaidAt,
            bankTransferReference,
            payoutEvidence: manualEvidence,
            captureLedgerId: captured.captureLedgerId,
            now,
          });
        if (!updated) {
          throw new ConflictException({
            errorCode: 'WITHDRAWAL_CONCURRENT_STATE_CONFLICT',
            message:
              'Trạng thái hoặc phiên bản của yêu cầu rút tiền vừa bị thay đổi bởi một tác vụ đồng thời khác.',
          });
        }

        await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
          adminUserId: normalizedAdminId,
          action: 'MANUAL_TRANSFER_WITHDRAWAL_PAID',
          entityType: 'COIN_PAYOUT_TRANSACTION',
          entityId: payoutTx.id,
          beforeData: {
            withdrawalId: row.id,
            withdrawalStatus: currentStatus,
            version: currentVersion,
            coinAmount,
            netVnd: Number(row.net_vnd),
          },
          afterData: {
            withdrawalId: row.id,
            withdrawalStatus: 'PAID',
            payoutMethod: 'MANUAL',
            payoutTransactionId: payoutTx.id,
            payoutStatus: payoutTx.status,
            bankTransferReference,
            billImageUrl: uploadedBill.billImageUrl,
            paidAt: parsedPaidAt.toISOString(),
            captureLedgerId: captured.captureLedgerId,
            beneficiarySnapshot: maskedBeneficiarySnapshot,
          },
          metadata: {
            withdrawalId: row.id,
            userId: ownerUserId,
            coinAmount,
            amountVnd: Number(row.net_vnd),
            payoutMethod: 'MANUAL',
            bankTransferReference,
            billImageUrl: uploadedBill.billImageUrl,
            billStorageDriver: uploadedBill.storageDriver,
            captureLedgerId: captured.captureLedgerId,
            reason: reasonNote,
          },
          now,
        });

        return this.mapAdminWithdrawalItemDto(
          updated,
          {
            coinBalance: captured.coinBalance,
            lockedCoin: captured.lockedCoin,
            availableCoin: captured.availableCoin,
          },
          payoutTx,
          false,
        );
      });

      const userMap = await resolveAdminUsersViaHttp(
        this.http,
        [settled.userId],
        authorizationHeader,
        this.logger,
        'AdminManualTransferConfirm',
      );
      const user = userMap.get(settled.userId) ?? null;
      return {
        ...settled,
        user,
        userFullName: user?.fullName ?? null,
        userEmail: user?.email ?? null,
      };
    } catch (error: unknown) {
      if (pgErrorCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'DUPLICATE_BANK_TRANSFER_REFERENCE',
          message: `Mã tham chiếu giao dịch chuyển khoản ${bankTransferReference} đã được sử dụng cho một yêu cầu rút tiền khác.`,
          bankTransferReference,
        });
      }
      throw error;
    }
  }

  /**
   * M10: Thực thi chi hộ tự động qua payOS Payout (`POST /v1/payouts`, `safeToRetry = false`).
   * - Bước 1 (DB tx): Khoá lệnh rút tiền `FOR UPDATE`, giải mã số tài khoản thụ hưởng từ snapshot,
   *   lưu bản ghi `coin_payout_transaction` (`provider = 'PAYOS'`, `status = 'PROCESSING'`) và chuyển `APPROVED -> PROCESSING_PAYOUT`.
   * - Bước 2 (Ngoài DB tx): Gọi `PayosPayoutAdapter.createPayout` với `x-idempotency-key` và `x-signature`.
   * - Bước 3:
   *   - `SUCCEEDED` -> `PAID` + capture locked coins đúng 1 lần.
   *   - Xác nhận `FAILED` / `CANCELLED` hoặc bị từ chối xác định trước trích nợ -> chuyển `FAILED` và **hoàn Coin đã khóa (`locked_coin -> available_coin`) đúng 1 lần**.
   *   - `PROCESSING` / lỗi mạng / timeout / 5xx -> giữ `PROCESSING_PAYOUT` (KHÔNG mở khóa Coin sớm) chờ đối soát nền hoặc Webhook.
   */
  async executeAutomaticPayosPayout(
    withdrawalId: string,
    actor: {
      actorAdminId: number | null;
      actorType?: string;
      actorId?: string;
      reason?: string;
      expectedStatus?: WithdrawalStatus;
      expectedVersion?: number;
    },
  ): Promise<AdminWithdrawalItemDto> {
    if (!this.payosPayoutAdapter?.isConfigured) {
      throw new ServiceUnavailableException({
        errorCode: 'PAYOS_PAYOUT_NOT_CONFIGURED',
        message:
          'Kênh chi hộ tự động payOS Payout chưa được cấu hình hoặc đang tạm tắt.',
      });
    }

    const trimmedId = this.validateWithdrawalUuid(withdrawalId);
    const encryptionKey = this.resolveBankAccountEncryptionKey();
    const actorType =
      actor.actorType ?? (actor.actorAdminId !== null ? 'ADMIN' : 'SYSTEM_JOB');
    const actorId =
      actor.actorId ??
      (actor.actorAdminId !== null
        ? `ADMIN:${actor.actorAdminId}`
        : 'SYSTEM:PAYOS_AUTO_PAYOUT_WORKER');
    const reasonNote =
      actor.reason?.trim() || 'Thực thi chi hộ tự động qua payOS Payout.';

    const payosCfg = this.configService?.get('payos', { infer: true });
    const contentPrefix = payosCfg?.transferContentPrefix ?? 'GM';

    type ClaimedPayoutAction =
      | { kind: 'REPLAY_TERMINAL'; item: AdminWithdrawalItemDto }
      | { kind: 'INQUIRE_EXISTING' }
      | {
          kind: 'DISPATCH';
          withdrawalId: string;
          userId: number;
          amountVnd: number;
          beneficiaryBankBin: string;
          beneficiaryAccountNumber: string;
          beneficiaryAccountName: string;
          referenceId: string;
          payoutReferenceCode: string;
          transferContent: string;
          attemptNo: number;
        };

    const claimed: ClaimedPayoutAction = await this.inTransaction(
      async (manager) => {
        const row = await this.walletRepository.findCoinWithdrawalByIdForUpdate(
          manager,
          trimmedId,
        );
        if (!row) {
          throw new NotFoundException({
            errorCode: 'WITHDRAWAL_NOT_FOUND',
            message: `Không tìm thấy yêu cầu rút tiền #${trimmedId}.`,
          });
        }

        const currentStatus = String(
          row.status,
        ).toUpperCase() as WithdrawalStatus;
        const currentVersion = Number(row.version ?? 1);
        const existingPayoutTx =
          await this.walletRepository.findCoinPayoutTransactionByWithdrawalId(
            manager,
            row.id,
          );

        if (currentStatus === 'PAID' || currentStatus === 'FAILED') {
          const wallet = await this.walletRepository.findWallet(
            manager,
            Number(row.user_id),
          );
          return {
            kind: 'REPLAY_TERMINAL',
            item: this.mapAdminWithdrawalItemDto(
              row,
              wallet,
              existingPayoutTx,
              true,
            ),
          };
        }

        if (
          currentStatus === 'PROCESSING_PAYOUT' &&
          existingPayoutTx &&
          String(existingPayoutTx.provider ?? '').toUpperCase() === 'PAYOS'
        ) {
          return { kind: 'INQUIRE_EXISTING' };
        }

        this.assertExpectedWithdrawalStateAndVersion(
          currentStatus,
          currentVersion,
          actor.expectedStatus,
          actor.expectedVersion,
        );

        if (currentStatus !== 'APPROVED') {
          throw new ConflictException({
            errorCode: 'INVALID_WITHDRAWAL_STATE_TRANSITION',
            message: `Chỉ có thể thực thi chi hộ tự động từ trạng thái APPROVED (trạng thái hiện tại: ${currentStatus}).`,
            currentStatus,
            targetStatus: 'PROCESSING_PAYOUT',
          });
        }

        if (
          actorType === 'SYSTEM_JOB' &&
          this.isManualSkipAutoPayoutOrder(row.payout_evidence)
        ) {
          throw new ConflictException({
            errorCode: 'WITHDRAWAL_MANUAL_MODE_SKIP_AUTO_PAYOUT',
            message:
              'Đơn rút tiền này đã được Admin phê duyệt ở chế độ chuyển khoản thủ công (skipAutoPayout=true); worker tự động không được phát lệnh chi hộ payOS.',
          });
        }

        const rawBank =
          row.bank_account_snapshot &&
          typeof row.bank_account_snapshot === 'object'
            ? row.bank_account_snapshot
            : {};
        const encryptedAccountNumber =
          typeof rawBank.accountNumberEncrypted === 'string'
            ? rawBank.accountNumberEncrypted
            : '';
        if (!isEncryptedMandateSecret(encryptedAccountNumber)) {
          throw new ServiceUnavailableException({
            errorCode: 'BANK_ACCOUNT_CIPHERTEXT_CORRUPTED',
            message:
              'Snapshot số tài khoản thụ hưởng không hợp lệ; tạm dừng chi hộ tự động để bảo vệ an toàn.',
          });
        }
        const beneficiaryAccountNumber = decryptMandateSecret(
          encryptedAccountNumber,
          encryptionKey,
        );
        const beneficiaryBankBin = String(
          rawBank.bankBIN ?? rawBank.bankBin ?? '',
        ).trim();
        const beneficiaryAccountName = String(rawBank.accountName ?? '').trim();
        if (!beneficiaryBankBin || !beneficiaryAccountName) {
          throw new UnprocessableEntityException({
            errorCode: 'INVALID_PAYOUT_BENEFICIARY_SNAPSHOT',
            message:
              'Thiếu mã BIN hoặc tên chủ tài khoản thụ hưởng trong snapshot rút tiền.',
          });
        }

        const existingPayload =
          existingPayoutTx?.provider_payload &&
          typeof existingPayoutTx.provider_payload === 'object'
            ? existingPayoutTx.provider_payload
            : null;
        const previousAttemptNo = Number(existingPayload?.attemptNo ?? 0);
        const attemptNo =
          existingPayoutTx &&
          String(existingPayoutTx.status ?? '').toUpperCase() === 'FAILED'
            ? Math.max(1, previousAttemptNo) + 1
            : 1;
        const compactId = row.id.replace(/-/g, '');
        const referenceId =
          attemptNo === 1
            ? `wd_payout_${compactId}`
            : `wd_payout_${compactId}_r${attemptNo}`;
        const payoutReferenceCode =
          attemptNo === 1 &&
          typeof existingPayload?.payoutReferenceCode === 'string' &&
          existingPayload.payoutReferenceCode.trim().length > 0
            ? existingPayload.payoutReferenceCode.trim().toUpperCase()
            : generatePayoutReferenceCode();
        // payOS description tối đa 25 ký tự
        const rawTransferContent = buildPayoutTransferContent({
          prefix: contentPrefix,
          referenceCode: payoutReferenceCode,
        });
        const transferContent =
          rawTransferContent.length <= 25
            ? rawTransferContent
            : `RUTCOIN ${payoutReferenceCode}`.slice(0, 25);

        const now = new Date();
        const maskedBeneficiarySnapshot = this.extractMaskedBankSnapshot(row);

        const payoutTx =
          await this.walletRepository.upsertCoinPayoutTransaction(manager, {
            id: existingPayoutTx?.id ?? randomUUID(),
            withdrawalId: row.id,
            userId: Number(row.user_id),
            provider: 'PAYOS',
            providerTxId: null,
            amountVnd: Number(row.net_vnd),
            status: 'PROCESSING',
            beneficiarySnapshot: {
              ...maskedBeneficiarySnapshot,
              dispatchedAt: now.toISOString(),
            },
            providerPayload: {
              mode: 'PAYOS_AUTO_PAYOUT',
              referenceId,
              providerRequestId: referenceId,
              payoutReferenceCode,
              transferContent,
              attemptNo,
              actorType,
              actorId,
            },
            errorCode: null,
            errorMessage: null,
            idempotencyKey: referenceId,
            initiatedAt: now,
            completedAt: null,
            now,
          });

        const updatedTimeline = this.appendWithdrawalAuditEntry(row.timeline, {
          status: 'PROCESSING_PAYOUT',
          fromStatus: 'APPROVED',
          toStatus: 'PROCESSING_PAYOUT',
          action: 'PAYOS_AUTO_PAYOUT_DISPATCHED',
          actorAdminId: actor.actorAdminId,
          actorType,
          actorId,
          reason: reasonNote,
          note: `Đã gửi lệnh chi hộ tự động payOS (${Number(row.net_vnd)} VNĐ, mã đối soát ${payoutReferenceCode}).`,
          at: now.toISOString(),
        });

        const updated =
          await this.walletRepository.updateCoinWithdrawalStateCas(manager, {
            id: row.id,
            fromStatus: 'APPROVED',
            expectedVersion: currentVersion,
            toStatus: 'PROCESSING_PAYOUT',
            timeline: updatedTimeline,
            rejectReason: row.reject_reason ?? null,
            reviewedByAdminId:
              row.reviewed_by_admin_id !== null &&
              row.reviewed_by_admin_id !== undefined
                ? Number(row.reviewed_by_admin_id)
                : actor.actorAdminId,
            reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : now,
            completedAt: null,
            paidAt: null,
            bankTransferReference: null,
            payoutEvidence: {
              provider: 'PAYOS',
              mode: 'PAYOS_AUTO_PAYOUT',
              referenceId,
              payoutReferenceCode,
              transferContent,
              reconciliationStatus: 'PROCESSING',
            },
            captureLedgerId: null,
            now,
          });
        if (!updated) {
          throw new ConflictException({
            errorCode: 'WITHDRAWAL_CONCURRENT_STATE_CONFLICT',
            message:
              'Trạng thái hoặc phiên bản của yêu cầu rút tiền vừa bị thay đổi bởi một tác vụ đồng thời khác.',
          });
        }

        await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
          adminUserId: actor.actorAdminId,
          actorType,
          actorId,
          action: 'DISPATCH_PAYOS_AUTO_PAYOUT',
          entityType: 'COIN_PAYOUT_TRANSACTION',
          entityId: payoutTx.id,
          beforeData: {
            withdrawalId: row.id,
            withdrawalStatus: currentStatus,
            version: currentVersion,
          },
          afterData: {
            withdrawalId: row.id,
            withdrawalStatus: 'PROCESSING_PAYOUT',
            payoutTransactionId: payoutTx.id,
            provider: 'PAYOS',
            referenceId,
            payoutReferenceCode,
            amountVnd: Number(row.net_vnd),
          },
          metadata: {
            withdrawalId: row.id,
            userId: Number(row.user_id),
            amountVnd: Number(row.net_vnd),
            payoutReferenceCode,
            transferContent,
          },
          now,
        });

        return {
          kind: 'DISPATCH',
          withdrawalId: row.id,
          userId: Number(row.user_id),
          amountVnd: Number(row.net_vnd),
          beneficiaryBankBin,
          beneficiaryAccountNumber,
          beneficiaryAccountName,
          referenceId,
          payoutReferenceCode,
          transferContent,
          attemptNo,
        };
      },
    );

    if (claimed.kind === 'REPLAY_TERMINAL') {
      return claimed.item;
    }
    if (claimed.kind === 'INQUIRE_EXISTING') {
      return this.inquireAndSettleSinglePayosPayout(trimmedId, {
        actorAdminId: actor.actorAdminId,
        actorType,
        actorId,
      });
    }

    try {
      const payoutRes = await this.payosPayoutAdapter.createPayout({
        referenceId: claimed.referenceId,
        idempotencyKey: claimed.referenceId,
        amountVnd: claimed.amountVnd,
        bankBin: claimed.beneficiaryBankBin,
        accountNumber: claimed.beneficiaryAccountNumber,
        description: claimed.transferContent,
      });

      if (payoutRes.status === 'SUCCEEDED') {
        const providerRef =
          payoutRes.providerTxId ||
          payoutRes.payoutId ||
          claimed.payoutReferenceCode;
        return await this.settlePayosPayoutSucceededInTx({
          withdrawalId: claimed.withdrawalId,
          providerTxId: providerRef,
          payoutId: payoutRes.payoutId,
          referenceId: claimed.referenceId,
          payoutReferenceCode: claimed.payoutReferenceCode,
          transferContent: claimed.transferContent,
          paidAt: payoutRes.completedAt ?? new Date(),
          actorAdminId: actor.actorAdminId,
          actorType,
          actorId,
          providerPayloadExtra: {
            outcome: 'SUCCEEDED_IMMEDIATELY',
            payoutId: payoutRes.payoutId,
          },
        });
      }

      if (payoutRes.status === 'FAILED') {
        return await this.failPayosPayoutAndRefundCoinsInTx({
          withdrawalId: claimed.withdrawalId,
          payoutId: payoutRes.payoutId,
          referenceId: claimed.referenceId,
          payoutReferenceCode: claimed.payoutReferenceCode,
          transferContent: claimed.transferContent,
          attemptNo: claimed.attemptNo,
          errorCode: payoutRes.errorCode || 'PAYOS_PAYOUT_FAILED',
          errorMessage: redactAdminText(
            payoutRes.errorMessage ||
              'payOS Payout xác nhận giao dịch chi hộ thất bại.',
          ),
          actorAdminId: actor.actorAdminId,
          actorType,
          actorId,
        });
      }

      return await this.holdPayosPayoutForReconciliationInTx({
        withdrawalId: claimed.withdrawalId,
        providerTxId: payoutRes.providerTxId ?? payoutRes.payoutId ?? null,
        payoutId: payoutRes.payoutId,
        referenceId: claimed.referenceId,
        payoutReferenceCode: claimed.payoutReferenceCode,
        transferContent: claimed.transferContent,
        attemptNo: claimed.attemptNo,
        payoutStatus: 'PROCESSING',
        actorAdminId: actor.actorAdminId,
        actorType,
        actorId,
        note: 'Giao dịch chi hộ payOS đang được ngân hàng xử lý (PROCESSING); chờ đối soát nền hoặc webhook.',
      });
    } catch (error: unknown) {
      const isDeterministicPreDebitRejection =
        (error instanceof PayosError && !error.outcomeUnknown) ||
        (error instanceof HttpException &&
          error.getStatus() >= 400 &&
          error.getStatus() < 500);

      if (isDeterministicPreDebitRejection) {
        const errCode =
          error instanceof PayosError
            ? (error.providerCode ?? `PAYOS_${error.kind}`)
            : 'PAYOS_PAYOUT_REJECTED';
        const errMsg =
          error instanceof PayosError
            ? (error.providerMessage ?? error.message)
            : error instanceof Error
              ? error.message
              : 'payOS từ chối yêu cầu chi hộ trước bước chuyển tiền.';
        return this.failPayosPayoutAndRefundCoinsInTx({
          withdrawalId: claimed.withdrawalId,
          payoutId: null,
          referenceId: claimed.referenceId,
          payoutReferenceCode: claimed.payoutReferenceCode,
          transferContent: claimed.transferContent,
          attemptNo: claimed.attemptNo,
          errorCode: errCode,
          errorMessage: redactAdminText(errMsg),
          actorAdminId: actor.actorAdminId,
          actorType,
          actorId,
        });
      }

      return this.holdPayosPayoutForReconciliationInTx({
        withdrawalId: claimed.withdrawalId,
        providerTxId: null,
        payoutId: null,
        referenceId: claimed.referenceId,
        payoutReferenceCode: claimed.payoutReferenceCode,
        transferContent: claimed.transferContent,
        attemptNo: claimed.attemptNo,
        payoutStatus: 'UNCERTAIN_PENDING_RECONCILE',
        actorAdminId: actor.actorAdminId,
        actorType,
        actorId,
        note: 'Gặp lỗi mạng/timeout/5xx mơ hồ khi gọi payOS Payout; giữ nguyên PROCESSING_PAYOUT và giữ khóa Coin chờ đối soát GET /v1/payouts.',
      });
    }
  }

  /**
   * Đối soát một giao dịch chi hộ payOS đang ở trạng thái `PROCESSING` / `UNCERTAIN_PENDING_RECONCILE`
   * thông qua `GET /v1/payouts/{id}` hoặc `GET /v1/payouts?referenceId=...`.
   */
  async inquireAndSettleSinglePayosPayout(
    withdrawalId: string,
    actor: {
      actorAdminId: number | null;
      actorType?: string;
      actorId?: string;
    } = { actorAdminId: null },
  ): Promise<AdminWithdrawalItemDto> {
    if (!this.payosPayoutAdapter?.isConfigured) {
      throw new ServiceUnavailableException({
        errorCode: 'PAYOS_PAYOUT_NOT_CONFIGURED',
        message:
          'Kênh chi hộ tự động payOS Payout chưa được cấu hình hoặc đang tạm tắt.',
      });
    }

    const trimmedId = this.validateWithdrawalUuid(withdrawalId);
    const actorType =
      actor.actorType ?? (actor.actorAdminId !== null ? 'ADMIN' : 'SYSTEM_JOB');
    const actorId =
      actor.actorId ??
      (actor.actorAdminId !== null
        ? `ADMIN:${actor.actorAdminId}`
        : 'SYSTEM:PAYOUT_RECONCILIATION_JOB');

    const [row, payoutTx] = await Promise.all([
      this.walletRepository.findCoinWithdrawalById(
        this.dataSource.manager,
        trimmedId,
      ),
      this.walletRepository.findCoinPayoutTransactionByWithdrawalId(
        this.dataSource.manager,
        trimmedId,
      ),
    ]);
    if (!row) {
      throw new NotFoundException({
        errorCode: 'WITHDRAWAL_NOT_FOUND',
        message: `Không tìm thấy yêu cầu rút tiền #${trimmedId}.`,
      });
    }
    const existingStatus = String(row.status).toUpperCase();
    if (existingStatus === 'PAID' || existingStatus === 'FAILED') {
      const wallet = await this.walletRepository.findWallet(
        this.dataSource.manager,
        Number(row.user_id),
      );
      return this.mapAdminWithdrawalItemDto(row, wallet, payoutTx, true);
    }

    const payload =
      payoutTx?.provider_payload &&
      typeof payoutTx.provider_payload === 'object'
        ? payoutTx.provider_payload
        : null;
    const referenceId =
      (typeof payload?.referenceId === 'string' &&
        payload.referenceId.trim()) ||
      (typeof payload?.providerRequestId === 'string' &&
        payload.providerRequestId.trim()) ||
      payoutTx?.idempotency_key ||
      `wd_payout_${row.id.replace(/-/g, '')}`;
    const payoutId =
      (typeof payload?.payoutId === 'string' && payload.payoutId.trim()) ||
      payoutTx?.provider_tx_id ||
      null;
    const payoutReferenceCode =
      (typeof payload?.payoutReferenceCode === 'string' &&
        payload.payoutReferenceCode.trim().toUpperCase()) ||
      generatePayoutReferenceCode();
    const transferContent =
      (typeof payload?.transferContent === 'string' &&
        payload.transferContent.trim()) ||
      `RUTCOIN ${payoutReferenceCode}`.slice(0, 25);
    const attemptNo = Math.max(1, Number(payload?.attemptNo ?? 1));

    const inquiry = await this.payosPayoutAdapter.inquirePayout({
      payoutId,
      referenceId,
    });

    if (inquiry.status === 'SUCCEEDED') {
      if (
        inquiry.amount !== null &&
        Math.abs(inquiry.amount - Number(row.net_vnd)) > 0.001
      ) {
        throw new BadRequestException({
          errorCode: 'PAYOUT_INQUIRY_AMOUNT_MISMATCH',
          message:
            'Số tiền đối soát chi hộ từ payOS không khớp với netVnd của lệnh rút tiền.',
        });
      }
      const providerRef =
        inquiry.providerTxId || inquiry.payoutId || payoutReferenceCode;
      return this.settlePayosPayoutSucceededInTx({
        withdrawalId: row.id,
        providerTxId: providerRef,
        payoutId: inquiry.payoutId ?? payoutId,
        referenceId,
        payoutReferenceCode,
        transferContent,
        paidAt: inquiry.completedAt ?? new Date(),
        actorAdminId: actor.actorAdminId,
        actorType,
        actorId,
        providerPayloadExtra: {
          outcome: 'RECONCILED_BY_INQUIRY',
          payoutId: inquiry.payoutId ?? payoutId,
        },
      });
    }

    if (inquiry.status === 'FAILED') {
      return this.failPayosPayoutAndRefundCoinsInTx({
        withdrawalId: row.id,
        payoutId: inquiry.payoutId ?? payoutId,
        referenceId,
        payoutReferenceCode,
        transferContent,
        attemptNo,
        errorCode: inquiry.errorCode || 'PAYOS_PAYOUT_FAILED_ON_INQUIRY',
        errorMessage: redactAdminText(
          inquiry.errorMessage ||
            'Giao dịch chi hộ payOS xác nhận thất bại khi đối soát.',
        ),
        actorAdminId: actor.actorAdminId,
        actorType,
        actorId,
      });
    }

    return this.holdPayosPayoutForReconciliationInTx({
      withdrawalId: row.id,
      providerTxId:
        inquiry.providerTxId ??
        inquiry.payoutId ??
        payoutTx?.provider_tx_id ??
        null,
      payoutId: inquiry.payoutId ?? payoutId,
      referenceId,
      payoutReferenceCode,
      transferContent,
      attemptNo,
      payoutStatus:
        inquiry.status === 'UNKNOWN'
          ? 'UNCERTAIN_PENDING_RECONCILE'
          : 'PROCESSING',
      actorAdminId: actor.actorAdminId,
      actorType,
      actorId,
      note: 'Giao dịch chi hộ payOS vẫn đang xử lý khi truy vấn đối soát.',
    });
  }

  /**
   * M10: Worker đối soát định kỳ giao dịch chi hộ tự động payOS Payout (`PAYOUT_RECONCILIATION`):
   * 1. Truy vấn trạng thái cho các bản ghi `PROCESSING` / `UNCERTAIN_PENDING_RECONCILE`.
   *    - Nếu `SUCCEEDED` -> quyết toán `PAID`.
   *    - Nếu `FAILED` / `CANCELLED` -> chuyển `FAILED` và hoàn Coin đã khóa về `available_coin`.
   * 2. Nếu bật `autoDispatchOnApprove`, tự động gửi chi hộ cho các lệnh `APPROVED` chưa có `coin_payout_transaction`.
   */
  async reconcilePendingPayosPayouts(options?: {
    batchSize?: number;
    workerId?: string;
    leaseDurationSeconds?: number;
  }): Promise<PayoutReconciliationRunResult> {
    const now = new Date();
    if (!this.payosPayoutAdapter?.isConfigured) {
      return {
        evaluatedAt: now.toISOString(),
        configured: false,
        inquiredCount: 0,
        settledPaidCount: 0,
        failedRefundedCount: 0,
        stillProcessingCount: 0,
        dispatchedApprovedCount: 0,
        errorCount: 0,
      };
    }

    const batchSize = Math.max(1, Math.min(100, options?.batchSize ?? 25));
    const workerId =
      options?.workerId?.trim() || `payout-reconcile-${process.pid}`;
    const leaseSeconds = Math.max(
      5,
      Math.min(300, options?.leaseDurationSeconds ?? 45),
    );
    const leaseUntil = new Date(now.getTime() + leaseSeconds * 1000);

    try {
      const lease = await this.inTransaction((manager) =>
        this.walletRepository.acquireWithdrawalAutoRejectJobLease(manager, {
          jobName: 'PAYOS_PAYOUT_RECONCILIATION',
          workerId,
          now,
          leaseUntil,
        }),
      );
      if (!lease.acquired) {
        return {
          evaluatedAt: now.toISOString(),
          configured: true,
          inquiredCount: 0,
          settledPaidCount: 0,
          failedRefundedCount: 0,
          stillProcessingCount: 0,
          dispatchedApprovedCount: 0,
          errorCount: 0,
        };
      }
    } catch (error: unknown) {
      if (pgErrorCode(error) !== '42P01') {
        throw error;
      }
    }

    let inquiredCount = 0;
    let settledPaidCount = 0;
    let failedRefundedCount = 0;
    let stillProcessingCount = 0;
    let dispatchedApprovedCount = 0;
    let errorCount = 0;

    const pendingPayouts =
      await this.walletRepository.findPendingPayosPayoutTransactions(
        this.dataSource.manager,
        batchSize,
      );

    for (const payoutRow of pendingPayouts) {
      inquiredCount += 1;
      try {
        const result = await this.inquireAndSettleSinglePayosPayout(
          payoutRow.withdrawal_id,
          {
            actorAdminId: null,
            actorType: 'SYSTEM_JOB',
            actorId: `SYSTEM:${workerId}`,
          },
        );
        if (result.status === 'PAID') {
          settledPaidCount += 1;
        } else if (result.status === 'FAILED') {
          failedRefundedCount += 1;
        } else {
          stillProcessingCount += 1;
        }
      } catch (error: unknown) {
        errorCount += 1;
        this.logger.warn(
          `Đối soát chi hộ payOS thất bại cho withdrawal=${payoutRow.withdrawal_id}: ${redactAdminText(error instanceof Error ? error.message : 'UNKNOWN_ERROR')}`,
        );
      }
    }

    if (this.payosPayoutAdapter.autoDispatchOnApprove) {
      const approvedPage =
        await this.walletRepository.findAdminCoinWithdrawalsPage(
          this.dataSource.manager,
          {
            page: 1,
            limit: batchSize,
            status: 'APPROVED',
          },
        );
      for (const approvedRow of approvedPage.rows) {
        try {
          if (this.isManualSkipAutoPayoutOrder(approvedRow.payout_evidence)) {
            continue;
          }
          const existingTx =
            await this.walletRepository.findCoinPayoutTransactionByWithdrawalId(
              this.dataSource.manager,
              approvedRow.id,
            );
          if (existingTx) {
            continue;
          }
          const dispatched = await this.executeAutomaticPayosPayout(
            approvedRow.id,
            {
              actorAdminId: null,
              actorType: 'SYSTEM_JOB',
              actorId: `SYSTEM:${workerId}`,
              reason:
                'Worker đối soát tự động phát lệnh chi hộ payOS cho yêu cầu rút tiền đã APPROVED.',
            },
          );
          dispatchedApprovedCount += 1;
          if (dispatched.status === 'PAID') {
            settledPaidCount += 1;
          } else if (dispatched.status === 'FAILED') {
            failedRefundedCount += 1;
          }
        } catch (error: unknown) {
          errorCount += 1;
          this.logger.warn(
            `Tự động phát lệnh chi hộ payOS thất bại cho withdrawal=${approvedRow.id}: ${redactAdminText(error instanceof Error ? error.message : 'UNKNOWN_ERROR')}`,
          );
        }
      }
    }

    return {
      evaluatedAt: now.toISOString(),
      configured: true,
      inquiredCount,
      settledPaidCount,
      failedRefundedCount,
      stillProcessingCount,
      dispatchedApprovedCount,
      errorCount,
    };
  }

  /**
   * M10: Xử lý Webhook đối soát chi hộ tự động từ payOS (`POST /api/v1/payments/payos/payout-webhook`).
   * Đã được bảo vệ bởi `@SignedWebhook('PAYOS_PAYOUT')` (HMAC-SHA256).
   * - Khi payOS xác nhận `SUCCEEDED` / `COMPLETED`: chuyển `PAID` + trừ dứt điểm Coin đã khóa đúng 1 lần.
   * - Khi payOS xác nhận `FAILED` / `CANCELLED`: chuyển `FAILED` + **hoàn Coin đã khóa về `available_coin` đúng 1 lần**.
   */
  async handlePayosPayoutWebhook(
    body: PayosPayoutWebhookDto,
    webhookCtx?: VerifiedWebhookContext,
  ): Promise<PayosPayoutWebhookResponseDto> {
    const nested =
      body.data && typeof body.data === 'object' ? body.data : null;
    const firstTx =
      nested &&
      Array.isArray(nested.transactions) &&
      nested.transactions.length > 0 &&
      typeof nested.transactions[0] === 'object' &&
      nested.transactions[0] !== null
        ? (nested.transactions[0] as Record<string, unknown>)
        : null;

    const pickStr = (...candidates: unknown[]): string | null => {
      for (const c of candidates) {
        if (typeof c === 'string' && c.trim().length > 0) {
          return c.trim();
        }
      }
      return null;
    };

    const payoutId = pickStr(body.id, nested?.id, firstTx?.id);
    const referenceId = pickStr(
      body.referenceId,
      nested?.referenceId,
      firstTx?.referenceId,
    );
    const explicitWithdrawalId = pickStr(
      body.withdrawalId,
      nested?.withdrawalId,
    );
    const bankReference = pickStr(
      body.reference,
      nested?.reference,
      firstTx?.reference,
    );
    const rawState = pickStr(
      firstTx?.state,
      nested?.approvalState,
      nested?.state,
      nested?.status,
      body.state,
      body.status,
    );
    const rawCode = pickStr(firstTx?.errorCode, nested?.code, body.code);
    const rawMessage = pickStr(firstTx?.errorMessage, nested?.desc, body.desc);
    const rawDescription = pickStr(
      firstTx?.description,
      nested?.description,
      body.description,
    );
    const rawTxDate = pickStr(
      firstTx?.transactionDatetime,
      nested?.transactionDatetime,
      body.transactionDatetime,
    );

    const amountCandidates = [body.amount, nested?.amount, firstTx?.amount];
    let rawAmount: number | null = null;
    for (const candidate of amountCandidates) {
      if (typeof candidate === 'number' && Number.isFinite(candidate)) {
        rawAmount = candidate;
        break;
      }
      if (
        typeof candidate === 'string' &&
        candidate.trim().length > 0 &&
        Number.isFinite(Number(candidate))
      ) {
        rawAmount = Number(candidate);
        break;
      }
    }

    const payoutReferenceCode =
      extractPayoutReferenceFromContent(rawDescription);
    const parsedUuidFromRef = this.extractUuidFromPayoutRequestId(referenceId);
    const candidateWithdrawalId = explicitWithdrawalId ?? parsedUuidFromRef;

    const matchedPayoutTx =
      await this.walletRepository.findPayosPayoutTransactionForWebhook(
        this.dataSource.manager,
        {
          withdrawalId:
            candidateWithdrawalId &&
            UUID_V4_OR_GENERIC_PATTERN.test(candidateWithdrawalId)
              ? candidateWithdrawalId
              : null,
          providerTxId: bankReference ?? payoutId,
          referenceId,
          payoutReferenceCode,
        },
      );

    const targetWithdrawalId =
      matchedPayoutTx?.withdrawal_id ??
      (candidateWithdrawalId &&
      UUID_V4_OR_GENERIC_PATTERN.test(candidateWithdrawalId)
        ? candidateWithdrawalId
        : null);

    if (!targetWithdrawalId) {
      return {
        code: '00',
        message:
          'Không tìm thấy giao dịch chi hộ payOS tương ứng; bỏ qua an toàn.',
        status: 'IGNORED',
        withdrawalId: null,
        withdrawalStatus: null,
        providerTxId: bankReference ?? payoutId ?? null,
        idempotentReplay: false,
        reconciliationRequired: false,
        coinRefunded: false,
      };
    }

    const withdrawalRow = await this.walletRepository.findCoinWithdrawalById(
      this.dataSource.manager,
      targetWithdrawalId,
    );
    if (!withdrawalRow) {
      return {
        code: '00',
        message: 'Không tìm thấy lệnh rút tiền tương ứng; bỏ qua an toàn.',
        status: 'IGNORED',
        withdrawalId: null,
        withdrawalStatus: null,
        providerTxId: bankReference ?? payoutId ?? null,
        idempotentReplay: false,
        reconciliationRequired: false,
        coinRefunded: false,
      };
    }

    if (
      rawAmount !== null &&
      Math.abs(rawAmount - Number(withdrawalRow.net_vnd)) > 0.001
    ) {
      throw new BadRequestException({
        errorCode: 'PAYOUT_WEBHOOK_AMOUNT_MISMATCH',
        message:
          'Số tiền trong webhook chi hộ payOS không khớp với netVnd của lệnh rút tiền.',
      });
    }

    const normalizedOutcome = this.classifyPayosPayoutWebhookOutcome(
      rawState,
      rawCode,
      body.success,
    );
    const payloadObj =
      matchedPayoutTx?.provider_payload &&
      typeof matchedPayoutTx.provider_payload === 'object'
        ? matchedPayoutTx.provider_payload
        : null;
    const effectiveReferenceId =
      referenceId ??
      (typeof payloadObj?.referenceId === 'string'
        ? payloadObj.referenceId
        : `wd_payout_${withdrawalRow.id.replace(/-/g, '')}`);
    const effectiveRefCode =
      payoutReferenceCode ??
      (typeof payloadObj?.payoutReferenceCode === 'string'
        ? payloadObj.payoutReferenceCode
        : generatePayoutReferenceCode());
    const effectiveTransferContent =
      rawDescription ??
      (typeof payloadObj?.transferContent === 'string'
        ? payloadObj.transferContent
        : `RUTCOIN ${effectiveRefCode}`.slice(0, 25));
    const attemptNo = Math.max(1, Number(payloadObj?.attemptNo ?? 1));

    const payoutInboxMessageId = `${webhookCtx?.eventId ?? bankReference ?? payoutId ?? effectiveReferenceId ?? withdrawalRow.id}:${normalizedOutcome}`;
    const payoutInboxPayload: Record<string, unknown> = {
      withdrawalId: withdrawalRow.id,
      outcome: normalizedOutcome,
      payoutId,
      referenceId: effectiveReferenceId,
      bankReference,
      amount: rawAmount,
    };

    const currentStatusUpper = String(withdrawalRow.status).toUpperCase();
    if (currentStatusUpper === 'PAID') {
      await this.durableInbox?.recordProcessedInTransaction(
        this.dataSource.manager,
        {
          source: 'PAYOS_PAYOUT_WEBHOOK',
          messageId: payoutInboxMessageId,
          messageType: `PAYOS_PAYOUT_${normalizedOutcome}`,
          payload: payoutInboxPayload,
          signatureVerified: Boolean(webhookCtx),
          replayed: true,
        },
      );
      return {
        code: '00',
        message: 'Lệnh rút tiền đã ở trạng thái PAID (idempotent replay).',
        status: 'PROCESSED',
        withdrawalId: withdrawalRow.id,
        withdrawalStatus: 'PAID',
        providerTxId:
          withdrawalRow.bank_transfer_reference ??
          matchedPayoutTx?.provider_tx_id ??
          bankReference ??
          payoutId ??
          null,
        idempotentReplay: true,
        reconciliationRequired: false,
        coinRefunded: false,
      };
    }

    if (currentStatusUpper === 'FAILED') {
      await this.durableInbox?.recordProcessedInTransaction(
        this.dataSource.manager,
        {
          source: 'PAYOS_PAYOUT_WEBHOOK',
          messageId: payoutInboxMessageId,
          messageType: `PAYOS_PAYOUT_${normalizedOutcome}`,
          payload: payoutInboxPayload,
          signatureVerified: Boolean(webhookCtx),
          replayed: true,
        },
      );
      return {
        code: '00',
        message:
          'Lệnh rút tiền đã được ghi nhận FAILED và hoàn Coin trước đó (idempotent replay).',
        status: 'FAILED_COIN_REFUNDED',
        withdrawalId: withdrawalRow.id,
        withdrawalStatus: 'FAILED',
        providerTxId:
          matchedPayoutTx?.provider_tx_id ?? bankReference ?? payoutId ?? null,
        idempotentReplay: true,
        reconciliationRequired: false,
        coinRefunded: true,
      };
    }

    if (normalizedOutcome === 'SUCCEEDED') {
      const providerRef = bankReference || payoutId || effectiveRefCode;
      const parsedPaidAt =
        rawTxDate && !Number.isNaN(new Date(rawTxDate).getTime())
          ? new Date(rawTxDate)
          : new Date();
      const settled = await this.settlePayosPayoutSucceededInTx({
        withdrawalId: withdrawalRow.id,
        providerTxId: providerRef,
        payoutId,
        referenceId: effectiveReferenceId,
        payoutReferenceCode: effectiveRefCode,
        transferContent: effectiveTransferContent,
        paidAt: parsedPaidAt,
        actorAdminId: null,
        actorType: 'WEBHOOK',
        actorId: `WEBHOOK:${webhookCtx?.provider ?? 'PAYOS_PAYOUT'}`,
        providerPayloadExtra: {
          outcome: 'SETTLED_BY_PAYOS_PAYOUT_WEBHOOK',
          providerCode: rawCode ?? '00',
          providerMessage: redactAdminText(rawMessage ?? 'Thành công'),
          bankReference,
          payoutId,
        },
      });
      await this.durableInbox?.recordProcessedInTransaction(
        this.dataSource.manager,
        {
          source: 'PAYOS_PAYOUT_WEBHOOK',
          messageId: payoutInboxMessageId,
          messageType: 'PAYOS_PAYOUT_SUCCEEDED',
          payload: payoutInboxPayload,
          signatureVerified: Boolean(webhookCtx),
          replayed: settled.idempotentReplay,
        },
      );
      return {
        code: '00',
        message: 'Đã đối soát hoàn tất giao dịch chi hộ payOS.',
        status: 'PROCESSED',
        withdrawalId: settled.id,
        withdrawalStatus: settled.status,
        providerTxId: settled.bankTransferReference,
        idempotentReplay: settled.idempotentReplay,
        reconciliationRequired: false,
        coinRefunded: false,
      };
    }

    if (normalizedOutcome === 'FAILED') {
      const failed = await this.failPayosPayoutAndRefundCoinsInTx({
        withdrawalId: withdrawalRow.id,
        payoutId,
        referenceId: effectiveReferenceId,
        payoutReferenceCode: effectiveRefCode,
        transferContent: effectiveTransferContent,
        attemptNo,
        errorCode: rawCode ?? 'PAYOS_PAYOUT_WEBHOOK_FAILED',
        errorMessage: redactAdminText(
          rawMessage ?? 'Webhook payOS xác nhận giao dịch chi hộ thất bại.',
        ),
        actorAdminId: null,
        actorType: 'WEBHOOK',
        actorId: `WEBHOOK:${webhookCtx?.provider ?? 'PAYOS_PAYOUT'}`,
      });
      await this.durableInbox?.recordProcessedInTransaction(
        this.dataSource.manager,
        {
          source: 'PAYOS_PAYOUT_WEBHOOK',
          messageId: payoutInboxMessageId,
          messageType: 'PAYOS_PAYOUT_FAILED',
          payload: payoutInboxPayload,
          signatureVerified: Boolean(webhookCtx),
          replayed: failed.idempotentReplay,
        },
      );
      return {
        code: '00',
        message:
          'Đã ghi nhận giao dịch chi hộ payOS thất bại và hoàn Coin đã khóa về số dư khả dụng của người dùng.',
        status: 'FAILED_COIN_REFUNDED',
        withdrawalId: failed.id,
        withdrawalStatus: failed.status,
        providerTxId: bankReference ?? payoutId ?? null,
        idempotentReplay: failed.idempotentReplay,
        reconciliationRequired: false,
        coinRefunded: true,
      };
    }

    const held = await this.holdPayosPayoutForReconciliationInTx({
      withdrawalId: withdrawalRow.id,
      providerTxId: bankReference ?? payoutId ?? null,
      payoutId,
      referenceId: effectiveReferenceId,
      payoutReferenceCode: effectiveRefCode,
      transferContent: effectiveTransferContent,
      attemptNo,
      payoutStatus: 'PROCESSING',
      actorAdminId: null,
      actorType: 'WEBHOOK',
      actorId: `WEBHOOK:${webhookCtx?.provider ?? 'PAYOS_PAYOUT'}`,
      note: 'Nhận webhook chi hộ payOS ở trạng thái đang xử lý; giữ PROCESSING_PAYOUT chờ xác nhận cuối.',
    });
    await this.durableInbox?.recordProcessedInTransaction(
      this.dataSource.manager,
      {
        source: 'PAYOS_PAYOUT_WEBHOOK',
        messageId: payoutInboxMessageId,
        messageType: 'PAYOS_PAYOUT_PROCESSING',
        payload: payoutInboxPayload,
        signatureVerified: Boolean(webhookCtx),
        replayed: false,
      },
    );
    return {
      code: '00',
      message: 'Giao dịch chi hộ payOS vẫn đang xử lý; chờ đối soát hoàn tất.',
      status: 'HELD_FOR_RECONCILIATION',
      withdrawalId: held.id,
      withdrawalStatus: held.status,
      providerTxId: bankReference ?? payoutId ?? null,
      idempotentReplay: false,
      reconciliationRequired: true,
      coinRefunded: false,
    };
  }

  private extractUuidFromPayoutRequestId(
    rawRequestId: string | null | undefined,
  ): string | null {
    if (typeof rawRequestId !== 'string') {
      return null;
    }
    const match = /^wd_payout_([0-9a-f]{32})(?:_r\d+)?$/i.exec(
      rawRequestId.trim(),
    );
    if (!match) {
      return null;
    }
    const hex = match[1].toLowerCase();
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  }

  private classifyPayosPayoutWebhookOutcome(
    rawState: string | null,
    rawCode: string | null,
    explicitSuccess?: boolean,
  ): 'SUCCEEDED' | 'FAILED' | 'PROCESSING' {
    const upper = rawState?.trim().toUpperCase() ?? '';
    if (
      upper === 'SUCCEEDED' ||
      upper === 'SUCCESS' ||
      upper === 'COMPLETED' ||
      upper === 'PAID' ||
      upper === 'DONE'
    ) {
      return 'SUCCEEDED';
    }
    if (
      upper === 'FAILED' ||
      upper === 'FAIL' ||
      upper === 'ERROR' ||
      upper === 'REJECTED' ||
      upper === 'CANCELLED' ||
      upper === 'CANCELED'
    ) {
      return 'FAILED';
    }
    if (
      upper === 'PROCESSING' ||
      upper === 'PENDING' ||
      upper === 'IN_PROGRESS' ||
      upper === 'QUEUED' ||
      upper === 'DRAFTING' ||
      upper === 'SUBMITTED'
    ) {
      return 'PROCESSING';
    }
    if (explicitSuccess === false && rawCode && rawCode !== '00') {
      return 'FAILED';
    }
    if ((rawCode === '00' || explicitSuccess === true) && upper === '') {
      return 'SUCCEEDED';
    }
    return 'PROCESSING';
  }

  private async settlePayosPayoutSucceededInTx(input: {
    withdrawalId: string;
    providerTxId: string;
    payoutId: string | null;
    referenceId: string;
    payoutReferenceCode: string;
    transferContent: string;
    paidAt: Date;
    actorAdminId: number | null;
    actorType: string;
    actorId: string;
    providerPayloadExtra?: Record<string, unknown>;
  }): Promise<AdminWithdrawalItemDto> {
    return this.inTransaction(async (manager) => {
      const row = await this.walletRepository.findCoinWithdrawalByIdForUpdate(
        manager,
        input.withdrawalId,
      );
      if (!row) {
        throw new NotFoundException({
          errorCode: 'WITHDRAWAL_NOT_FOUND',
          message: `Không tìm thấy yêu cầu rút tiền #${input.withdrawalId}.`,
        });
      }

      const currentStatus = String(
        row.status,
      ).toUpperCase() as WithdrawalStatus;
      const currentVersion = Number(row.version ?? 1);
      const ownerUserId = Number(row.user_id);
      const existingPayoutTx =
        await this.walletRepository.findCoinPayoutTransactionByWithdrawalId(
          manager,
          row.id,
        );

      if (currentStatus === 'PAID') {
        const wallet = await this.walletRepository.findWallet(
          manager,
          ownerUserId,
        );
        return this.mapAdminWithdrawalItemDto(
          row,
          wallet,
          existingPayoutTx,
          true,
        );
      }

      if (
        currentStatus !== 'PROCESSING_PAYOUT' &&
        currentStatus !== 'APPROVED'
      ) {
        throw new ConflictException({
          errorCode: 'INVALID_WITHDRAWAL_STATE_TRANSITION',
          message: `Không thể quyết toán PAID cho lệnh rút tiền ở trạng thái ${currentStatus}.`,
          currentStatus,
          targetStatus: 'PAID',
        });
      }

      const existingByRef =
        await this.walletRepository.findCoinWithdrawalByTransferReference(
          manager,
          input.providerTxId,
        );
      const uniqueBankTransferRef =
        existingByRef && existingByRef.id !== row.id
          ? `${input.providerTxId}-${input.payoutReferenceCode}`
          : input.providerTxId;

      const now = new Date();
      const coinAmount = Number(row.coin_amount);
      const maskedBeneficiarySnapshot = this.extractMaskedBankSnapshot(row);

      await this.coinLedger.lockWallet(manager, ownerUserId);

      const captured =
        await this.walletRepository.captureWalletCoinsForPaidWithdrawal(
          manager,
          {
            userId: ownerUserId,
            reservationId: row.reservation_id,
            withdrawalId: row.id,
            coinAmount,
            bankTransferReference: uniqueBankTransferRef,
            now,
          },
        );
      if (!captured) {
        throw new ConflictException({
          errorCode: 'WITHDRAWAL_RESERVATION_ALREADY_SETTLED',
          message:
            'Bản ghi giữ chỗ Coin của yêu cầu rút tiền này không còn ở trạng thái ACTIVE; nghiêm cấm trừ trùng lặp.',
        });
      }

      const evidencePayload: Record<string, unknown> = {
        provider: 'PAYOS',
        mode: 'PAYOS_AUTO_PAYOUT',
        payoutId: input.payoutId,
        referenceId: input.referenceId,
        providerTxId: input.providerTxId,
        payoutReferenceCode: input.payoutReferenceCode,
        transferContent: input.transferContent,
        settledAt: input.paidAt.toISOString(),
        ...(input.providerPayloadExtra ?? {}),
      };

      const payoutTx = await this.walletRepository.upsertCoinPayoutTransaction(
        manager,
        {
          id: existingPayoutTx?.id ?? randomUUID(),
          withdrawalId: row.id,
          userId: ownerUserId,
          provider: 'PAYOS',
          providerTxId: uniqueBankTransferRef,
          amountVnd: Number(row.net_vnd),
          status: 'SUCCEEDED',
          beneficiarySnapshot: { ...maskedBeneficiarySnapshot },
          providerPayload: redactAdminSensitiveData(evidencePayload),
          errorCode: null,
          errorMessage: null,
          idempotencyKey: input.referenceId,
          initiatedAt: existingPayoutTx?.initiated_at
            ? new Date(existingPayoutTx.initiated_at)
            : now,
          completedAt: input.paidAt,
          now,
        },
      );

      const updatedTimeline = this.appendWithdrawalAuditEntry(row.timeline, {
        status: 'PAID',
        fromStatus: currentStatus,
        toStatus: 'PAID',
        action: 'PAYOS_AUTO_PAYOUT_SETTLED_PAID',
        actorAdminId: input.actorAdminId,
        actorType: input.actorType,
        actorId: input.actorId,
        reason: 'Chi hộ tự động payOS Payout hoàn tất thành công.',
        note: `Đã chi hộ tự động ${Number(row.net_vnd)} VNĐ qua payOS (mã GD: ${uniqueBankTransferRef}, nội dung: ${input.transferContent}) và trừ dứt điểm ${coinAmount} Gift Coin.`,
        at: now.toISOString(),
      });

      const updated = await this.walletRepository.updateCoinWithdrawalStateCas(
        manager,
        {
          id: row.id,
          fromStatus: currentStatus,
          expectedVersion: currentVersion,
          toStatus: 'PAID',
          timeline: updatedTimeline,
          rejectReason: null,
          reviewedByAdminId:
            row.reviewed_by_admin_id !== null &&
            row.reviewed_by_admin_id !== undefined
              ? Number(row.reviewed_by_admin_id)
              : input.actorAdminId,
          reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : now,
          completedAt: now,
          paidAt: input.paidAt,
          bankTransferReference: uniqueBankTransferRef,
          payoutEvidence: redactAdminSensitiveData(evidencePayload),
          captureLedgerId: captured.captureLedgerId,
          now,
        },
      );
      if (!updated) {
        throw new ConflictException({
          errorCode: 'WITHDRAWAL_CONCURRENT_STATE_CONFLICT',
          message:
            'Trạng thái hoặc phiên bản của yêu cầu rút tiền vừa bị thay đổi bởi một tác vụ đồng thời khác.',
        });
      }

      await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
        adminUserId: input.actorAdminId,
        actorType: input.actorType,
        actorId: input.actorId,
        action: 'SETTLE_PAYOS_AUTO_PAYOUT_PAID',
        entityType: 'COIN_PAYOUT_TRANSACTION',
        entityId: payoutTx.id,
        beforeData: {
          withdrawalId: row.id,
          withdrawalStatus: currentStatus,
          version: currentVersion,
        },
        afterData: {
          withdrawalId: row.id,
          withdrawalStatus: 'PAID',
          payoutTransactionId: payoutTx.id,
          provider: 'PAYOS',
          bankTransferReference: uniqueBankTransferRef,
          captureLedgerId: captured.captureLedgerId,
        },
        metadata: {
          withdrawalId: row.id,
          userId: ownerUserId,
          coinAmount,
          amountVnd: Number(row.net_vnd),
          payoutReferenceCode: input.payoutReferenceCode,
        },
        now,
      });

      return this.mapAdminWithdrawalItemDto(
        updated,
        {
          coinBalance: captured.coinBalance,
          lockedCoin: captured.lockedCoin,
          availableCoin: captured.availableCoin,
        },
        payoutTx,
        false,
      );
    });
  }

  private async holdPayosPayoutForReconciliationInTx(input: {
    withdrawalId: string;
    providerTxId: string | null;
    payoutId: string | null;
    referenceId: string;
    payoutReferenceCode: string;
    transferContent: string;
    attemptNo: number;
    payoutStatus: 'PROCESSING' | 'UNCERTAIN_PENDING_RECONCILE';
    actorAdminId: number | null;
    actorType: string;
    actorId: string;
    note: string;
  }): Promise<AdminWithdrawalItemDto> {
    return this.inTransaction(async (manager) => {
      const row = await this.walletRepository.findCoinWithdrawalByIdForUpdate(
        manager,
        input.withdrawalId,
      );
      if (!row) {
        throw new NotFoundException({
          errorCode: 'WITHDRAWAL_NOT_FOUND',
          message: `Không tìm thấy yêu cầu rút tiền #${input.withdrawalId}.`,
        });
      }

      const currentStatus = String(
        row.status,
      ).toUpperCase() as WithdrawalStatus;
      const currentVersion = Number(row.version ?? 1);
      const ownerUserId = Number(row.user_id);
      const existingPayoutTx =
        await this.walletRepository.findCoinPayoutTransactionByWithdrawalId(
          manager,
          row.id,
        );

      if (currentStatus === 'PAID' || currentStatus === 'FAILED') {
        const wallet = await this.walletRepository.findWallet(
          manager,
          ownerUserId,
        );
        return this.mapAdminWithdrawalItemDto(
          row,
          wallet,
          existingPayoutTx,
          true,
        );
      }

      const now = new Date();
      const maskedBeneficiarySnapshot = this.extractMaskedBankSnapshot(row);
      const payoutTx = await this.walletRepository.upsertCoinPayoutTransaction(
        manager,
        {
          id: existingPayoutTx?.id ?? randomUUID(),
          withdrawalId: row.id,
          userId: ownerUserId,
          provider: 'PAYOS',
          providerTxId:
            input.providerTxId ?? existingPayoutTx?.provider_tx_id ?? null,
          amountVnd: Number(row.net_vnd),
          status: input.payoutStatus,
          beneficiarySnapshot: { ...maskedBeneficiarySnapshot },
          providerPayload: {
            mode: 'PAYOS_AUTO_PAYOUT',
            payoutId: input.payoutId,
            referenceId: input.referenceId,
            providerRequestId: input.referenceId,
            payoutReferenceCode: input.payoutReferenceCode,
            transferContent: input.transferContent,
            attemptNo: input.attemptNo,
            reconciliationStatus: input.payoutStatus,
          },
          errorCode:
            input.payoutStatus === 'UNCERTAIN_PENDING_RECONCILE'
              ? 'PAYOS_PAYOUT_PENDING_RECONCILIATION'
              : null,
          errorMessage:
            input.payoutStatus === 'UNCERTAIN_PENDING_RECONCILE'
              ? redactAdminText(input.note)
              : null,
          idempotencyKey: input.referenceId,
          initiatedAt: existingPayoutTx?.initiated_at
            ? new Date(existingPayoutTx.initiated_at)
            : now,
          completedAt: null,
          now,
        },
      );

      const updatedTimeline = this.appendWithdrawalAuditEntry(row.timeline, {
        status: 'PROCESSING_PAYOUT',
        fromStatus: currentStatus,
        toStatus: 'PROCESSING_PAYOUT',
        action: 'PAYOS_AUTO_PAYOUT_HELD_FOR_RECONCILIATION',
        actorAdminId: input.actorAdminId,
        actorType: input.actorType,
        actorId: input.actorId,
        reason: input.note,
        note: input.note,
        at: now.toISOString(),
      });

      const updated = await this.walletRepository.updateCoinWithdrawalStateCas(
        manager,
        {
          id: row.id,
          fromStatus: currentStatus,
          expectedVersion: currentVersion,
          toStatus: 'PROCESSING_PAYOUT',
          timeline: updatedTimeline,
          rejectReason: row.reject_reason ?? null,
          reviewedByAdminId:
            row.reviewed_by_admin_id !== null &&
            row.reviewed_by_admin_id !== undefined
              ? Number(row.reviewed_by_admin_id)
              : input.actorAdminId,
          reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : now,
          completedAt: null,
          paidAt: null,
          bankTransferReference: null,
          payoutEvidence: {
            provider: 'PAYOS',
            mode: 'PAYOS_AUTO_PAYOUT',
            payoutId: input.payoutId,
            referenceId: input.referenceId,
            payoutReferenceCode: input.payoutReferenceCode,
            transferContent: input.transferContent,
            reconciliationStatus: input.payoutStatus,
          },
          captureLedgerId: null,
          now,
        },
      );

      const wallet = await this.walletRepository.findWallet(
        manager,
        ownerUserId,
      );
      return this.mapAdminWithdrawalItemDto(
        updated ?? row,
        wallet,
        payoutTx,
        false,
      );
    });
  }

  /**
   * Khi payOS xác nhận chi hộ THẤT BẠI (hoặc từ chối xác định trước khi chuyển tiền):
   * - Đánh dấu `coin_payout_transaction.status = 'FAILED'` và `coin_withdrawal_request.status = 'FAILED'`.
   * - Mở khóa nguyên tử (`unlock`) đúng 1 lần số Coin đã giữ chỗ (`locked_coin -> available_coin`, `coin_reservation.status = 'RELEASED'`).
   * - Bảo vệ idempotent tuyệt đối: không bao giờ hoàn Coin 2 lần hoặc ghi đè trạng thái `PAID`.
   */
  private async failPayosPayoutAndRefundCoinsInTx(input: {
    withdrawalId: string;
    payoutId: string | null;
    referenceId: string;
    payoutReferenceCode: string;
    transferContent: string;
    attemptNo: number;
    errorCode: string;
    errorMessage: string;
    actorAdminId: number | null;
    actorType: string;
    actorId: string;
  }): Promise<AdminWithdrawalItemDto> {
    return this.inTransaction(async (manager) => {
      const row = await this.walletRepository.findCoinWithdrawalByIdForUpdate(
        manager,
        input.withdrawalId,
      );
      if (!row) {
        throw new NotFoundException({
          errorCode: 'WITHDRAWAL_NOT_FOUND',
          message: `Không tìm thấy yêu cầu rút tiền #${input.withdrawalId}.`,
        });
      }

      const currentStatus = String(
        row.status,
      ).toUpperCase() as WithdrawalStatus;
      const currentVersion = Number(row.version ?? 1);
      const ownerUserId = Number(row.user_id);
      const existingPayoutTx =
        await this.walletRepository.findCoinPayoutTransactionByWithdrawalId(
          manager,
          row.id,
        );

      if (
        currentStatus === 'PAID' ||
        currentStatus === 'FAILED' ||
        currentStatus === 'REJECTED' ||
        currentStatus === 'AUTO_REJECTED'
      ) {
        const wallet = await this.walletRepository.findWallet(
          manager,
          ownerUserId,
        );
        return this.mapAdminWithdrawalItemDto(
          row,
          wallet,
          existingPayoutTx,
          true,
        );
      }

      const now = new Date();
      const coinAmount = Number(row.coin_amount);
      const maskedBeneficiarySnapshot = this.extractMaskedBankSnapshot(row);

      await this.coinLedger.lockWallet(manager, ownerUserId);

      const unlockedWallet =
        await this.walletRepository.unlockWalletCoinsForRejectedWithdrawal(
          manager,
          {
            userId: ownerUserId,
            reservationId: row.reservation_id,
            coinAmount,
            now,
          },
        );
      if (!unlockedWallet) {
        throw new ConflictException({
          errorCode: 'WITHDRAWAL_RESERVATION_ALREADY_SETTLED',
          message:
            'Bản ghi giữ chỗ Coin của yêu cầu rút tiền này đã được xử lý trước đó; nghiêm cấm hoàn Coin trùng lặp.',
        });
      }

      const payoutTx = await this.walletRepository.upsertCoinPayoutTransaction(
        manager,
        {
          id: existingPayoutTx?.id ?? randomUUID(),
          withdrawalId: row.id,
          userId: ownerUserId,
          provider: 'PAYOS',
          providerTxId:
            input.payoutId ?? existingPayoutTx?.provider_tx_id ?? null,
          amountVnd: Number(row.net_vnd),
          status: 'FAILED',
          beneficiarySnapshot: { ...maskedBeneficiarySnapshot },
          providerPayload: {
            mode: 'PAYOS_AUTO_PAYOUT',
            payoutId: input.payoutId,
            referenceId: input.referenceId,
            providerRequestId: input.referenceId,
            payoutReferenceCode: input.payoutReferenceCode,
            transferContent: input.transferContent,
            attemptNo: input.attemptNo,
            failedAt: now.toISOString(),
            coinRefunded: true,
          },
          errorCode: input.errorCode,
          errorMessage: redactAdminText(input.errorMessage),
          idempotencyKey: input.referenceId,
          initiatedAt: existingPayoutTx?.initiated_at
            ? new Date(existingPayoutTx.initiated_at)
            : now,
          completedAt: now,
          now,
        },
      );

      const updatedTimeline = this.appendWithdrawalAuditEntry(row.timeline, {
        status: 'FAILED',
        fromStatus: currentStatus,
        toStatus: 'FAILED',
        action: 'PAYOS_AUTO_PAYOUT_FAILED_AND_COIN_REFUNDED',
        actorAdminId: input.actorAdminId,
        actorType: input.actorType,
        actorId: input.actorId,
        reason: input.errorMessage,
        note: `Chi hộ tự động payOS xác nhận thất bại (${input.errorCode}); đã hoàn lại ${coinAmount} Gift Coin về số dư khả dụng của người dùng.`,
        at: now.toISOString(),
      });

      const updated = await this.walletRepository.updateCoinWithdrawalStateCas(
        manager,
        {
          id: row.id,
          fromStatus: currentStatus,
          expectedVersion: currentVersion,
          toStatus: 'FAILED',
          timeline: updatedTimeline,
          rejectReason: redactAdminText(input.errorMessage),
          reviewedByAdminId:
            row.reviewed_by_admin_id !== null &&
            row.reviewed_by_admin_id !== undefined
              ? Number(row.reviewed_by_admin_id)
              : input.actorAdminId,
          reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : now,
          completedAt: now,
          paidAt: null,
          bankTransferReference: null,
          payoutEvidence: {
            provider: 'PAYOS',
            mode: 'PAYOS_AUTO_PAYOUT',
            payoutId: input.payoutId,
            referenceId: input.referenceId,
            payoutReferenceCode: input.payoutReferenceCode,
            lastFailureCode: input.errorCode,
            coinRefunded: true,
            coinRefundedAt: now.toISOString(),
          },
          captureLedgerId: null,
          now,
        },
      );
      if (!updated) {
        throw new ConflictException({
          errorCode: 'WITHDRAWAL_CONCURRENT_STATE_CONFLICT',
          message:
            'Trạng thái hoặc phiên bản của yêu cầu rút tiền vừa bị thay đổi bởi một tác vụ đồng thời khác.',
        });
      }

      await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
        adminUserId: input.actorAdminId,
        actorType: input.actorType,
        actorId: input.actorId,
        action: 'FAIL_PAYOS_AUTO_PAYOUT_AND_REFUND_COINS',
        entityType: 'COIN_PAYOUT_TRANSACTION',
        entityId: payoutTx.id,
        beforeData: {
          withdrawalId: row.id,
          withdrawalStatus: currentStatus,
          version: currentVersion,
        },
        afterData: {
          withdrawalId: row.id,
          withdrawalStatus: 'FAILED',
          payoutTransactionId: payoutTx.id,
          provider: 'PAYOS',
          errorCode: input.errorCode,
          coinRefunded: true,
          availableCoin: unlockedWallet.availableCoin,
          lockedCoin: unlockedWallet.lockedCoin,
        },
        metadata: {
          withdrawalId: row.id,
          userId: ownerUserId,
          coinAmount,
          amountVnd: Number(row.net_vnd),
          payoutReferenceCode: input.payoutReferenceCode,
        },
        now,
      });

      return this.mapAdminWithdrawalItemDto(
        updated,
        unlockedWallet,
        payoutTx,
        false,
      );
    });
  }

  private validateAdminActorId(adminUserId: number): number {
    const normalized = Number(adminUserId);
    if (!Number.isInteger(normalized) || normalized <= 0) {
      throw new ForbiddenException({
        errorCode: 'INVALID_ADMIN_ACTOR',
        message: 'Không xác định được định danh Admin thực hiện thao tác.',
      });
    }
    return normalized;
  }

  private validateWithdrawalUuid(withdrawalId: string): string {
    const trimmed = typeof withdrawalId === 'string' ? withdrawalId.trim() : '';
    if (!UUID_V4_OR_GENERIC_PATTERN.test(trimmed)) {
      throw new BadRequestException({
        errorCode: 'INVALID_WITHDRAWAL_ID',
        message: 'ID yêu cầu rút tiền phải là UUID hợp lệ.',
      });
    }
    return trimmed;
  }

  private assertExpectedWithdrawalStateAndVersion(
    currentStatus: WithdrawalStatus,
    currentVersion: number,
    expectedStatus?: WithdrawalStatus,
    expectedVersion?: number,
  ): void {
    if (
      expectedStatus !== undefined &&
      expectedStatus !== null &&
      String(expectedStatus).trim().toUpperCase() !== currentStatus
    ) {
      throw new ConflictException({
        errorCode: 'WITHDRAWAL_EXPECTED_STATUS_MISMATCH',
        message: `Trạng thái hiện tại của lệnh rút tiền là ${currentStatus}, không khớp với expectedStatus=${expectedStatus}.`,
        currentStatus,
        expectedStatus,
      });
    }

    if (
      expectedVersion !== undefined &&
      expectedVersion !== null &&
      Number(expectedVersion) !== currentVersion
    ) {
      throw new ConflictException({
        errorCode: 'WITHDRAWAL_VERSION_CONFLICT',
        message: `Phiên bản bản ghi hiện tại (${currentVersion}) không khớp với expectedVersion (${expectedVersion}).`,
        currentVersion,
        expectedVersion: Number(expectedVersion),
      });
    }
  }

  private validateAndNormalizePayoutEvidence(
    evidence: unknown,
    confirmedManualBankTransfer: boolean | undefined,
    adminUserId: number,
    bankTransferReference: string,
    paidAt: Date,
  ): Record<string, unknown> {
    if (confirmedManualBankTransfer === false) {
      throw new UnprocessableEntityException({
        errorCode: 'MANUAL_BANK_TRANSFER_NOT_CONFIRMED',
        message:
          'Bắt buộc xác nhận đã chuyển khoản thủ công ngoài hệ thống từ ngân hàng của Admin sang ngân hàng của User.',
      });
    }

    if (typeof evidence === 'string') {
      const trimmed = evidence.trim();
      if (!trimmed) {
        throw new BadRequestException({
          errorCode: 'INVALID_PAYOUT_EVIDENCE',
          message:
            'Bằng chứng chuyển khoản (evidence) là bắt buộc và không được để trống.',
        });
      }
      return {
        payoutMethod: 'MANUAL',
        summary: trimmed,
        confirmedManualBankTransfer: true,
        confirmedByAdminId: adminUserId,
        bankTransferReference,
        paidAt: paidAt.toISOString(),
      };
    }

    if (
      evidence &&
      typeof evidence === 'object' &&
      !Array.isArray(evidence) &&
      Object.keys(evidence).length > 0
    ) {
      const evidenceObj = evidence as Record<string, unknown>;
      if (evidenceObj.confirmedManualBankTransfer === false) {
        throw new UnprocessableEntityException({
          errorCode: 'MANUAL_BANK_TRANSFER_NOT_CONFIRMED',
          message:
            'Bắt buộc xác nhận đã chuyển khoản thủ công ngoài hệ thống từ ngân hàng của Admin sang ngân hàng của User.',
        });
      }
      return {
        ...evidenceObj,
        payoutMethod: 'MANUAL',
        confirmedManualBankTransfer: true,
        confirmedByAdminId: adminUserId,
        bankTransferReference,
        paidAt: paidAt.toISOString(),
      };
    }

    throw new BadRequestException({
      errorCode: 'INVALID_PAYOUT_EVIDENCE',
      message:
        'Bằng chứng đã chuyển khoản ngoài hệ thống (evidence) là bắt buộc khi đánh dấu PAID.',
    });
  }

  /**
   * M10 (P30): Tiến trình tự động từ chối yêu cầu rút tiền `PENDING` quá hạn (`POST /api/v1/admin/withdrawals/auto-reject-expired`).
   * - Đọc cấu hình `auto_reject_enabled` và `pending_auto_reject_after_hours` từ phiên bản `coin_conversion_rule` đang `ACTIVE` của Admin;
   *   không tự hardcode số giờ nếu chưa được phê duyệt và trên Production không tự bật (`SKIPPED_POLICY_NOT_CONFIGURED`).
   * - Bảo vệ multi-instance bằng DB lease (`withdrawal_auto_reject_job_lease`).
   * - Chỉ chọn các lệnh đang ở trạng thái `PENDING` đã quá hạn (`pending_expire_at <= asOf` hoặc `created_at <= cutoffAt`);
   *   tuyệt đối KHÔNG đụng `APPROVED`, `PROCESSING_PAYOUT`, `PAID`.
   * - Trong mỗi giao dịch nguyên tử: khóa dòng `coin_withdrawal_request FOR UPDATE`, kiểm tra lại `status === 'PENDING'` và điều kiện quá hạn
   *   (nếu Admin đã kịp `approve` hoặc `reject` trong lúc race thì chỉ 1 bên thắng, tiến trình tự bỏ qua an toàn),
   *   mở khóa (`unlock`) Coin từ `locked_coin` về `available_coin` đúng 1 lần duy nhất, ghi nhật ký audit với system actor
   *   (`SYSTEM:WITHDRAWAL_AUTO_REJECT_JOB`), và cập nhật sang `AUTO_REJECTED` bằng CAS (`WHERE id = $1 AND status = 'PENDING' AND version = $2`).
   * - Retry job idempotent tuyệt đối (kể cả sau khi restart/crash giữa chừng); ghi log cảnh báo `[ALERT]` khi có lỗi bất thường và trả về `updatedCount`.
   */
  async runPendingWithdrawalAutoRejectJob(
    dto: RunWithdrawalAutoRejectJobDto = {},
  ): Promise<WithdrawalAutoRejectJobResponseDto> {
    const jobName = 'WITHDRAWAL_PENDING_AUTO_REJECT';
    const workerId =
      typeof dto.workerId === 'string' && dto.workerId.trim().length > 0
        ? dto.workerId.trim().slice(0, 120)
        : `billing-worker:${process.pid}:${randomUUID().slice(0, 8)}`;

    const parsedAsOf =
      typeof dto.asOf === 'string' && dto.asOf.trim().length > 0
        ? new Date(dto.asOf)
        : new Date();
    const now = Number.isNaN(parsedAsOf.getTime()) ? new Date() : parsedAsOf;

    const batchSize = Math.min(200, Math.max(1, Number(dto.batchSize ?? 50)));
    const leaseDurationSeconds = Math.min(
      600,
      Math.max(5, Number(dto.leaseDurationSeconds ?? 60)),
    );

    const policy = await this.resolvePendingWithdrawalAutoRejectPolicy(
      this.dataSource.manager,
    );
    if (!policy.enabled || policy.pendingAutoRejectAfterHours === null) {
      return {
        status: 'SKIPPED_POLICY_NOT_CONFIGURED',
        jobName,
        workerId,
        leaseAcquired: false,
        policyConfigured: false,
        configVersion: policy.configVersion,
        pendingAutoRejectAfterHours: null,
        evaluatedAt: now.toISOString(),
        cutoffAt: null,
        candidateCount: 0,
        updatedCount: 0,
        autoRejectedIds: [],
        skippedRaceOrAlreadyProcessedCount: 0,
        errorCount: 0,
        alerts: [],
      };
    }

    const cutoffAt = new Date(
      now.getTime() - policy.pendingAutoRejectAfterHours * 3600 * 1000,
    );
    const leaseUntil = new Date(now.getTime() + leaseDurationSeconds * 1000);

    const leaseResult = await this.inTransaction((manager) =>
      this.walletRepository.acquireWithdrawalAutoRejectJobLease(manager, {
        jobName,
        workerId,
        now,
        leaseUntil,
      }),
    );

    if (!leaseResult.acquired) {
      return {
        status: 'SKIPPED_LEASE_HELD_BY_ANOTHER_WORKER',
        jobName,
        workerId,
        leaseAcquired: false,
        policyConfigured: true,
        configVersion: policy.configVersion,
        pendingAutoRejectAfterHours: policy.pendingAutoRejectAfterHours,
        evaluatedAt: now.toISOString(),
        cutoffAt: cutoffAt.toISOString(),
        candidateCount: 0,
        updatedCount: 0,
        autoRejectedIds: [],
        skippedRaceOrAlreadyProcessedCount: 0,
        errorCount: 0,
        alerts: [],
      };
    }

    const autoRejectedIds: string[] = [];
    const alerts: WithdrawalAutoRejectAlertDto[] = [];
    let skippedRaceOrAlreadyProcessedCount = 0;
    let candidateCount = 0;

    try {
      const candidates =
        await this.walletRepository.findExpiredPendingCoinWithdrawals(
          this.dataSource.manager,
          {
            now,
            cutoffAt,
            limit: batchSize,
          },
        );
      candidateCount = candidates.length;

      for (const candidate of candidates) {
        try {
          const itemOutcome = await this.inTransaction(async (manager) => {
            const lockedRow =
              await this.walletRepository.findCoinWithdrawalByIdForUpdate(
                manager,
                candidate.id,
              );
            if (!lockedRow) {
              return { outcome: 'SKIPPED_RACE' as const };
            }

            const currentStatus = String(
              lockedRow.status,
            ).toUpperCase() as WithdrawalStatus;
            const currentVersion = Number(lockedRow.version ?? 1);

            // Tuyệt đối chỉ tự động từ chối khi trạng thái hiện tại vẫn là PENDING
            if (currentStatus !== 'PENDING') {
              return { outcome: 'SKIPPED_RACE' as const };
            }

            const rowPendingExpireAt = lockedRow.pending_expire_at
              ? new Date(lockedRow.pending_expire_at)
              : null;
            const rowCreatedAt = new Date(lockedRow.created_at);
            const isExpired = rowPendingExpireAt
              ? rowPendingExpireAt.getTime() <= now.getTime()
              : rowCreatedAt.getTime() <= cutoffAt.getTime();
            if (!isExpired) {
              return { outcome: 'SKIPPED_RACE' as const };
            }

            const ownerUserId = Number(lockedRow.user_id);
            const coinAmount = Number(lockedRow.coin_amount);

            await this.coinLedger.lockWallet(manager, ownerUserId);

            const unlockedWallet =
              await this.walletRepository.unlockWalletCoinsForRejectedWithdrawal(
                manager,
                {
                  userId: ownerUserId,
                  reservationId: lockedRow.reservation_id,
                  coinAmount,
                  now,
                },
              );
            if (!unlockedWallet) {
              throw new ConflictException({
                errorCode: 'AUTO_REJECT_UNLOCK_FAILED',
                message: `Không thể mở khóa Coin (reservation ${lockedRow.reservation_id}) cho lệnh rút tiền PENDING quá hạn #${lockedRow.id}; cần kiểm tra đối soát.`,
              });
            }

            const rejectReason = `Tự động từ chối yêu cầu rút tiền PENDING quá hạn sau ${policy.pendingAutoRejectAfterHours} giờ (version=${policy.configVersion}); đã mở khóa ${coinAmount} Gift Coin về available_coin.`;
            const updatedTimeline = this.appendWithdrawalAuditEntry(
              lockedRow.timeline,
              {
                status: 'AUTO_REJECTED',
                fromStatus: 'PENDING',
                toStatus: 'AUTO_REJECTED',
                action: 'SYSTEM_AUTO_REJECTED_EXPIRED_PENDING_WITHDRAWAL',
                actorAdminId: null,
                actorType: 'SYSTEM_JOB',
                actorId: 'SYSTEM:WITHDRAWAL_AUTO_REJECT_JOB',
                reason: rejectReason,
                note: rejectReason,
                at: now.toISOString(),
              },
            );

            const updated =
              await this.walletRepository.updateCoinWithdrawalStateCas(
                manager,
                {
                  id: lockedRow.id,
                  fromStatus: 'PENDING',
                  expectedVersion: currentVersion,
                  toStatus: 'AUTO_REJECTED',
                  timeline: updatedTimeline,
                  rejectReason,
                  reviewedByAdminId: null,
                  reviewedAt: now,
                  completedAt: now,
                  paidAt: null,
                  bankTransferReference: null,
                  payoutEvidence: null,
                  captureLedgerId: null,
                  now,
                },
              );
            if (!updated) {
              // Ném lỗi nội bộ để rollback việc unlockWalletCoinsForRejectedWithdrawal nếu CAS thua race
              throw new ConflictException({
                errorCode: 'AUTO_REJECT_CAS_RACE_LOST',
                message:
                  'Trạng thái hoặc phiên bản của yêu cầu rút tiền vừa bị thay đổi bởi tác vụ đồng thời.',
              });
            }

            this.logger.log(
              `[SYSTEM:WITHDRAWAL_AUTO_REJECT_JOB] Auto-rejected expired PENDING withdrawal id=${updated.id} userId=${ownerUserId} unlockedCoin=${coinAmount} configVersion=${policy.configVersion}`,
            );

            await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
              actorType: 'SYSTEM_JOB',
              actorId: 'SYSTEM:WITHDRAWAL_AUTO_REJECT_JOB',
              action: 'AUTO_REJECT_EXPIRED_WITHDRAWAL',
              entityType: 'COIN_WITHDRAWAL_REQUEST',
              entityId: updated.id,
              beforeData: {
                status: 'PENDING',
                version: currentVersion,
                userId: ownerUserId,
                coinAmount,
              },
              afterData: {
                status: 'AUTO_REJECTED',
                version: Number(updated.version),
                rejectReason,
                coinUnlocked: true,
              },
              metadata: {
                jobName,
                workerId,
                userId: ownerUserId,
                coinAmount,
                configVersion: policy.configVersion,
                pendingAutoRejectAfterHours: policy.pendingAutoRejectAfterHours,
              },
              now,
            });

            return {
              outcome: 'AUTO_REJECTED' as const,
              withdrawalId: updated.id,
            };
          });

          if (itemOutcome.outcome === 'AUTO_REJECTED') {
            autoRejectedIds.push(itemOutcome.withdrawalId);
          } else {
            skippedRaceOrAlreadyProcessedCount += 1;
          }
        } catch (itemError: unknown) {
          const responsePayload =
            itemError instanceof HttpException
              ? itemError.getResponse()
              : undefined;
          const errorCode =
            responsePayload &&
            typeof responsePayload === 'object' &&
            typeof (responsePayload as Record<string, unknown>).errorCode ===
              'string'
              ? String((responsePayload as Record<string, unknown>).errorCode)
              : 'AUTO_REJECT_ITEM_ERROR';

          if (errorCode === 'AUTO_REJECT_CAS_RACE_LOST') {
            skippedRaceOrAlreadyProcessedCount += 1;
            continue;
          }

          const errorMessage =
            itemError instanceof Error
              ? itemError.message
              : 'Lỗi không xác định khi tự động từ chối yêu cầu rút tiền quá hạn.';
          this.logger.error(
            `[ALERT][SYSTEM:WITHDRAWAL_AUTO_REJECT_JOB] code=${errorCode} withdrawalId=${candidate.id} message=${errorMessage}`,
          );
          alerts.push({
            severity: 'CRITICAL',
            code: errorCode,
            withdrawalId: candidate.id,
            message: errorMessage,
            occurredAt: now.toISOString(),
          });
        }
      }
    } finally {
      await this.inTransaction((manager) =>
        this.walletRepository.releaseWithdrawalAutoRejectJobLease(manager, {
          jobName,
          workerId,
          updatedCount: autoRejectedIds.length,
          errorCount: alerts.length,
          now,
        }),
      );
    }

    return {
      status: alerts.length > 0 ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED',
      jobName,
      workerId,
      leaseAcquired: true,
      policyConfigured: true,
      configVersion: policy.configVersion,
      pendingAutoRejectAfterHours: policy.pendingAutoRejectAfterHours,
      evaluatedAt: now.toISOString(),
      cutoffAt: cutoffAt.toISOString(),
      candidateCount,
      updatedCount: autoRejectedIds.length,
      autoRejectedIds,
      skippedRaceOrAlreadyProcessedCount,
      errorCount: alerts.length,
      alerts,
    };
  }

  private async resolvePendingWithdrawalAutoRejectPolicy(
    manager: EntityManager,
  ): Promise<{
    enabled: boolean;
    pendingAutoRejectAfterHours: number | null;
    configVersion: number;
  }> {
    const withdrawalOverride =
      await this.resolveEffectiveAdminWithdrawalSettingsOverride(
        manager,
        new Date(),
      );
    if (withdrawalOverride) {
      const overrideVersion = Math.max(
        1,
        Number(withdrawalOverride.version ?? 1),
      );
      if (process.env.BILLING_WITHDRAWAL_AUTO_REJECT_ENABLED === 'false') {
        return {
          enabled: false,
          pendingAutoRejectAfterHours: null,
          configVersion: overrideVersion,
        };
      }
      const overrideEnabled = Boolean(withdrawalOverride.auto_reject_enabled);
      const overrideHours =
        withdrawalOverride.pending_auto_reject_after_hours !== null &&
        withdrawalOverride.pending_auto_reject_after_hours !== undefined
          ? Number(withdrawalOverride.pending_auto_reject_after_hours)
          : NaN;
      if (
        overrideEnabled &&
        Number.isInteger(overrideHours) &&
        overrideHours >= 1 &&
        overrideHours <= 720
      ) {
        return {
          enabled: true,
          pendingAutoRejectAfterHours: overrideHours,
          configVersion: overrideVersion,
        };
      }
      return {
        enabled: false,
        pendingAutoRejectAfterHours: null,
        configVersion: overrideVersion,
      };
    }

    const activeRow =
      await this.walletRepository.findActiveCoinConversionRule(manager);
    const configVersion = activeRow
      ? Math.max(1, Number(activeRow.version ?? 1))
      : 1;

    if (process.env.BILLING_WITHDRAWAL_AUTO_REJECT_ENABLED === 'false') {
      return {
        enabled: false,
        pendingAutoRejectAfterHours: null,
        configVersion,
      };
    }

    const ruleAutoRejectEnabled = Boolean(activeRow?.auto_reject_enabled);
    const rawRuleHours =
      activeRow?.pending_auto_reject_after_hours !== null &&
      activeRow?.pending_auto_reject_after_hours !== undefined
        ? Number(activeRow.pending_auto_reject_after_hours)
        : NaN;

    if (
      ruleAutoRejectEnabled &&
      Number.isInteger(rawRuleHours) &&
      rawRuleHours >= 1 &&
      rawRuleHours <= 720
    ) {
      return {
        enabled: true,
        pendingAutoRejectAfterHours: rawRuleHours,
        configVersion,
      };
    }

    const isProduction =
      this.configService?.get('app', { infer: true })?.isProduction ??
      process.env.NODE_ENV === 'production';
    const envHours = Number(
      process.env.BILLING_WITHDRAWAL_PENDING_AUTO_REJECT_HOURS ?? NaN,
    );
    const envEnabled =
      process.env.BILLING_WITHDRAWAL_AUTO_REJECT_ENABLED === 'true';

    if (
      Number.isInteger(envHours) &&
      envHours >= 1 &&
      envHours <= 720 &&
      (!isProduction || envEnabled)
    ) {
      return {
        enabled: true,
        pendingAutoRejectAfterHours: envHours,
        configVersion,
      };
    }

    return {
      enabled: false,
      pendingAutoRejectAfterHours: null,
      configVersion,
    };
  }

  private appendWithdrawalAuditEntry(
    existingTimeline: unknown,
    entry: {
      status: WithdrawalStatus;
      fromStatus: WithdrawalStatus;
      toStatus: WithdrawalStatus;
      action: string;
      actorAdminId: number | null;
      actorType?: string;
      actorId?: string;
      reason: string;
      note: string;
      at: string;
    },
  ): Array<Record<string, unknown>> {
    const baseList = Array.isArray(existingTimeline)
      ? existingTimeline.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === 'object',
        )
      : [];
    return [
      ...baseList,
      {
        status: entry.status,
        fromStatus: entry.fromStatus,
        toStatus: entry.toStatus,
        action: entry.action,
        actorAdminId: entry.actorAdminId,
        actorType:
          entry.actorType ??
          (entry.actorAdminId !== null ? 'ADMIN' : 'SYSTEM_JOB'),
        actorId:
          entry.actorId ??
          (entry.actorAdminId !== null
            ? `ADMIN:${entry.actorAdminId}`
            : 'SYSTEM:WITHDRAWAL_AUTO_REJECT_JOB'),
        reason: entry.reason,
        note: entry.note,
        at: entry.at,
      },
    ];
  }

  private isManualSkipAutoPayoutOrder(
    payoutEvidence: Record<string, unknown> | null | undefined,
  ): boolean {
    if (!payoutEvidence || typeof payoutEvidence !== 'object') {
      return false;
    }
    if (payoutEvidence.skipAutoPayout === true) {
      return true;
    }
    const mode =
      typeof payoutEvidence.payoutMode === 'string'
        ? payoutEvidence.payoutMode.trim().toUpperCase()
        : '';
    return mode === 'MANUAL';
  }

  private isActiveOrSucceededPayosPayoutTx(
    tx: CoinPayoutTransactionRow | null | undefined,
  ): boolean {
    if (!tx) {
      return false;
    }
    const provider = String(tx.provider ?? '')
      .trim()
      .toUpperCase();
    if (provider !== 'PAYOS') {
      return false;
    }
    const status = String(tx.status ?? '')
      .trim()
      .toUpperCase();
    return (
      status === 'INITIATED' ||
      status === 'PENDING' ||
      status === 'PROCESSING' ||
      status === 'IN_PROGRESS' ||
      status === 'SUCCEEDED' ||
      status === 'COMPLETED'
    );
  }

  private extractMaskedBankSnapshot(
    row: CoinWithdrawalRequestRow,
  ): WithdrawalBankSnapshotPublicDto {
    const rawBank =
      row.bank_account_snapshot && typeof row.bank_account_snapshot === 'object'
        ? row.bank_account_snapshot
        : {};
    const last4 = String(rawBank.last4 ?? rawBank.accountLast4 ?? '0000').slice(
      -4,
    );
    const rawMasked = String(rawBank.maskedAccount ?? `****${last4}`);
    const maskedAccount = /^\*{4,16}[0-9]{4}$/.test(rawMasked)
      ? rawMasked
      : `****${last4}`;
    const bankBIN = String(rawBank.bankBIN ?? rawBank.bankBin ?? '');

    return {
      bankAccountId: String(rawBank.bankAccountId ?? row.bank_account_id),
      bankBIN,
      bankBin: bankBIN,
      bankName: String(rawBank.bankName ?? ''),
      accountName: String(rawBank.accountName ?? ''),
      maskedAccount,
      last4,
      accountLast4: last4,
      isVerified: Boolean(rawBank.isVerified ?? false),
      verificationStatus: String(rawBank.verificationStatus ?? 'UNVERIFIED'),
      snapshotAt: String(
        rawBank.snapshotAt ??
          (row.created_at
            ? new Date(row.created_at).toISOString()
            : new Date().toISOString()),
      ),
    };
  }

  private mapAdminWithdrawalItemDto(
    row: CoinWithdrawalRequestRow,
    wallet: {
      coinBalance: number;
      lockedCoin: number;
      availableCoin: number;
    } | null,
    payoutTx: CoinPayoutTransactionRow | null,
    idempotentReplay: boolean,
  ): AdminWithdrawalItemDto {
    const baseItem = this.mapWithdrawalItemDto(
      row,
      wallet,
      idempotentReplay,
      payoutTx,
    );
    const rawTimeline = Array.isArray(row.timeline) ? row.timeline : [];

    const auditTrail: AdminWithdrawalAuditEntryDto[] = rawTimeline
      .filter(
        (entry): entry is Record<string, unknown> =>
          Boolean(entry) && typeof entry === 'object',
      )
      .map((entry) => {
        const toStatusRaw = String(
          entry.toStatus ?? entry.status ?? row.status,
        ).toUpperCase();
        const toStatus: WithdrawalStatus = (
          WITHDRAWAL_STATUSES as readonly string[]
        ).includes(toStatusRaw)
          ? (toStatusRaw as WithdrawalStatus)
          : baseItem.status;

        const fromStatusRaw =
          entry.fromStatus !== undefined && entry.fromStatus !== null
            ? String(entry.fromStatus).toUpperCase()
            : null;
        const fromStatus: WithdrawalStatus | null =
          fromStatusRaw &&
          (WITHDRAWAL_STATUSES as readonly string[]).includes(fromStatusRaw)
            ? (fromStatusRaw as WithdrawalStatus)
            : null;

        const rawActionCode = String(entry.action ?? 'STATUS_UPDATED');
        const rawNote =
          entry.note !== null && entry.note !== undefined
            ? String(entry.note)
            : null;
        return {
          status: toStatus,
          statusLabel: getWithdrawalStatusLabelVi(toStatus),
          fromStatus,
          toStatus,
          action: rawActionCode,
          actionLabel: getWithdrawalActionLabelVi(rawActionCode),
          actorAdminId:
            entry.actorAdminId !== undefined && entry.actorAdminId !== null
              ? Number(entry.actorAdminId)
              : null,
          actorType:
            entry.actorType !== undefined && entry.actorType !== null
              ? String(entry.actorType)
              : null,
          actorId:
            entry.actorId !== undefined && entry.actorId !== null
              ? String(entry.actorId)
              : null,
          reason:
            entry.reason !== undefined && entry.reason !== null
              ? formatWithdrawalTimelineNoteVi(String(entry.reason))
              : formatWithdrawalTimelineNoteVi(rawNote),
          note: formatWithdrawalTimelineNoteVi(rawNote),
          at: String(entry.at ?? baseItem.createdAt),
        };
      });

    const payoutTransaction: AdminPayoutTransactionSnapshotDto | null = payoutTx
      ? {
          id: payoutTx.id,
          withdrawalId: payoutTx.withdrawal_id,
          provider: payoutTx.provider,
          providerTxId: payoutTx.provider_tx_id ?? null,
          bankTransferReference:
            payoutTx.provider_tx_id ?? row.bank_transfer_reference ?? null,
          amountVnd: Number(payoutTx.amount_vnd),
          status: payoutTx.status,
          beneficiarySnapshot: baseItem.bankAccountSnapshot,
          errorCode: payoutTx.error_code ?? null,
          errorMessage: payoutTx.error_message ?? null,
          initiatedAt: payoutTx.initiated_at
            ? new Date(payoutTx.initiated_at).toISOString()
            : null,
          completedAt: payoutTx.completed_at
            ? new Date(payoutTx.completed_at).toISOString()
            : null,
        }
      : null;

    const redactedEvidence =
      row.payout_evidence && typeof row.payout_evidence === 'object'
        ? redactAdminSensitiveData(row.payout_evidence)
        : null;
    const rawBillUrl =
      redactedEvidence && typeof redactedEvidence === 'object'
        ? (redactedEvidence.billImageUrl ??
          redactedEvidence.receiptImageUrl ??
          null)
        : null;
    const billImageUrl =
      typeof rawBillUrl === 'string' && rawBillUrl.trim().length > 0
        ? rawBillUrl.trim()
        : null;

    return {
      ...baseItem,
      timeline: baseItem.timeline.map((entry) => ({
        ...entry,
        note: entry.note ? redactAdminText(entry.note) : null,
      })),
      rejectReason: baseItem.rejectReason
        ? redactAdminText(baseItem.rejectReason)
        : null,
      version: Number(row.version ?? 1),
      reviewedByAdminId:
        row.reviewed_by_admin_id !== null &&
        row.reviewed_by_admin_id !== undefined
          ? Number(row.reviewed_by_admin_id)
          : null,
      paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
      bankTransferReference: row.bank_transfer_reference ?? null,
      payoutEvidence: redactedEvidence,
      billImageUrl,
      captureLedgerId:
        row.capture_ledger_id !== null && row.capture_ledger_id !== undefined
          ? String(row.capture_ledger_id)
          : null,
      autoRejectEligible: baseItem.status === 'PENDING',
      payoutTransaction: payoutTransaction
        ? {
            ...payoutTransaction,
            errorMessage: payoutTransaction.errorMessage
              ? redactAdminText(payoutTransaction.errorMessage)
              : null,
          }
        : null,
      auditTrail: auditTrail.map((entry) => ({
        ...entry,
        reason: entry.reason ? redactAdminText(entry.reason) : null,
        note: entry.note ? redactAdminText(entry.note) : null,
      })),
      sourceOfTruth: 'billing_db.coin_withdrawal_request',
    };
  }

  /**
   * M10 (P31): `GET /api/v1/admin/vouchers`
   * Danh sách chương trình voucher cho Admin có phân trang và lọc theo `status`, `sourceType`, `search`.
   */
  async listAdminVouchers(
    query: AdminListVouchersQueryDto = {},
  ): Promise<AdminVoucherListResponseDto> {
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 20)));
    const statusFilter =
      typeof query.status === 'string' &&
      (VOUCHER_STATUSES as readonly string[]).includes(
        query.status.trim().toUpperCase(),
      )
        ? (query.status.trim().toUpperCase() as VoucherStatus)
        : undefined;
    const sourceTypeFilter =
      typeof query.sourceType === 'string' &&
      (VOUCHER_SOURCE_TYPES as readonly string[]).includes(
        query.sourceType.trim().toUpperCase(),
      )
        ? (query.sourceType.trim().toUpperCase() as VoucherSourceType)
        : undefined;
    const searchFilter =
      typeof query.search === 'string' && query.search.trim().length > 0
        ? query.search.trim()
        : undefined;

    const { rows, total } = await this.walletRepository.findAdminVouchersPage(
      this.dataSource.manager,
      {
        page,
        limit,
        status: statusFilter,
        sourceType: sourceTypeFilter,
        search: searchFilter,
      },
    );

    const items = rows.map((row) =>
      this.mapAdminVoucherItemDto(row, false, { includeSingleCode: true }),
    );
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      items,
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
   * M10: `GET /api/v1/admin/vouchers/:id`
   * Xem chi tiết chương trình voucher và thống kê tồn kho mã (`voucher_code`) theo từng trạng thái.
   */
  async getAdminVoucherDetail(
    voucherId: string,
  ): Promise<AdminVoucherDetailDto> {
    const trimmedVoucherId = this.validateWithdrawalUuid(voucherId);
    const existing = await this.walletRepository.findVoucherById(
      this.dataSource.manager,
      trimmedVoucherId,
    );
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'VOUCHER_NOT_FOUND',
        message: `Không tìm thấy chương trình voucher #${trimmedVoucherId}.`,
      });
    }

    const baseItem = this.mapAdminVoucherItemDto(existing, false);
    if (baseItem.codeMode === 'SINGLE_CODE') {
      const voidedOrExpired =
        baseItem.status === 'DISABLED'
          ? Math.max(0, baseItem.totalQuantity - baseItem.issuedCount)
          : 0;
      return {
        ...baseItem,
        codeStockStats: {
          totalPoolCodes: baseItem.totalQuantity,
          availablePoolCodes: baseItem.availableQuantity,
          assignedPoolCodes: baseItem.issuedCount,
          redeemedPoolCodes: baseItem.redeemedCount,
          voidedOrExpiredPoolCodes: voidedOrExpired,
          remainingQuota: baseItem.availableQuantity,
        },
        poolCodes: [],
        singleCode: this.decryptAdminSingleCode(existing.conditions),
      };
    }

    const [stockStats, rawCodeRows, redemptionsPage] = await Promise.all([
      this.walletRepository.getVoucherCodeStockStats(
        this.dataSource.manager,
        trimmedVoucherId,
      ),
      this.walletRepository.findVoucherCodesByVoucherId(
        this.dataSource.manager,
        trimmedVoucherId,
      ),
      this.walletRepository.findAdminVoucherRedemptionsPage(
        this.dataSource.manager,
        {
          page: 1,
          limit: 1000,
          voucherId: trimmedVoucherId,
        },
      ),
    ]);

    const redemptionByCodeId = new Map<string, VoucherRedemptionRow>();
    for (const red of redemptionsPage.rows) {
      redemptionByCodeId.set(red.voucher_code_id.toLowerCase(), red);
    }

    const encryptionKey = this.resolveVoucherCodeEncryptionKey();
    const sortedRows = rawCodeRows
      .slice()
      .sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime() ||
          a.id.localeCompare(b.id),
      );

    const poolCodes: AdminVoucherPoolCodeItemDto[] = sortedRows.map((codeRow) =>
      this.mapAdminVoucherPoolCodeItemDto(
        codeRow,
        redemptionByCodeId.get(codeRow.id.toLowerCase()) ?? null,
        encryptionKey,
      ),
    );

    return {
      ...baseItem,
      codeStockStats: {
        ...stockStats,
        remainingQuota: baseItem.availableQuantity,
      },
      poolCodes,
      singleCode: null,
    };
  }

  /**
   * Giải mã mã ưu đãi dùng chung (SINGLE_CODE) để hiển thị cho admin; trả `null` nếu không có hoặc lỗi giải mã.
   */
  private decryptAdminSingleCode(rawConditions: unknown): string | null {
    const { policy } = this.extractVoucherCodePolicy(rawConditions);
    if (
      !policy.singleCodeEncrypted ||
      !isEncryptedMandateSecret(policy.singleCodeEncrypted)
    ) {
      return null;
    }
    try {
      return decryptMandateSecret(
        policy.singleCodeEncrypted,
        this.resolveVoucherCodeEncryptionKey(),
      )
        .trim()
        .toUpperCase();
    } catch {
      return null;
    }
  }

  /**
   * M10: `DELETE /api/v1/admin/vouchers/:id`
   * Xóa cứng chương trình voucher nếu chưa từng phát hành/đổi cho người dùng và không gắn ô vòng quay;
   * hoặc vô hiệu hóa an toàn (`status = 'DISABLED'`, thu hồi mã `AVAILABLE -> VOIDED`) nếu đã có lượt cấp phát/đổi.
   */
  async deleteAdminVoucher(
    adminUserId: number,
    voucherId: string,
    dto: AdminDeleteVoucherDto = {},
  ): Promise<AdminDeleteVoucherResponseDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const trimmedVoucherId = this.validateWithdrawalUuid(voucherId);

    return this.inTransaction(async (manager) => {
      const existing = await this.walletRepository.findVoucherByIdForUpdate(
        manager,
        trimmedVoucherId,
      );
      if (!existing) {
        throw new NotFoundException({
          errorCode: 'VOUCHER_NOT_FOUND',
          message: `Không tìm thấy chương trình voucher #${trimmedVoucherId}.`,
        });
      }

      const issuedCount = Number(existing.issued_count ?? 0);
      const redeemedCount = Number(existing.redeemed_count ?? 0);
      const refs = await this.walletRepository.countVoucherExternalReferences(
        manager,
        trimmedVoucherId,
      );
      const now = new Date();
      const reason =
        typeof dto.reason === 'string' && dto.reason.trim().length > 0
          ? dto.reason.trim()
          : 'Admin xóa / ngưng phát hành chương trình voucher.';

      const permanent = Boolean(dto?.permanent);

      if (permanent) {
        if (refs.activeLuckySpinSlotCount > 0) {
          throw new ConflictException({
            errorCode: 'VOUCHER_LINKED_TO_LUCKY_SPIN',
            message:
              'Voucher đang được gắn vào ô thưởng của Vòng quay may mắn đang hoạt động hoặc bản nháp. Vui lòng gỡ liên kết voucher khỏi vòng quay trước khi xóa vĩnh viễn.',
            luckySpinSlotCount: refs.activeLuckySpinSlotCount,
          });
        }

        const {
          detachedLuckySpinSlotCount,
          deletedRedemptionCount,
          deletedUserVoucherCount,
          deletedCodeCount,
        } = await this.walletRepository.hardDeleteVoucherCascade(
          manager,
          trimmedVoucherId,
          existing.code_prefix,
          now,
        );

        await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
          adminUserId: normalizedAdminId,
          action: 'DELETE_VOUCHER_HARD',
          entityType: 'VOUCHER',
          entityId: trimmedVoucherId,
          beforeData: {
            codePrefix: existing.code_prefix,
            title: existing.title,
            status: existing.status,
            issuedCount,
            redeemedCount,
            availableQuantity: Number(existing.available_quantity ?? 0),
          },
          afterData: {
            deletionMode: 'HARD_DELETED',
            permanentRequested: true,
            detachedLuckySpinSlotCount,
            deletedCodeCount,
            deletedUserVoucherCount,
            deletedRedemptionCount,
          },
          metadata: { reason, permanent: true },
          now,
        });

        return {
          voucherId: trimmedVoucherId,
          deletionMode: 'HARD_DELETED',
          status: 'DELETED',
          issuedCount,
          redeemedCount,
          archivedUnusedCodeCount: deletedCodeCount,
          processedAt: now.toISOString(),
        };
      }

      const canHardDelete =
        issuedCount === 0 &&
        redeemedCount === 0 &&
        refs.userVoucherCount === 0 &&
        refs.redemptionCount === 0 &&
        refs.luckySpinSlotCount === 0;

      if (canHardDelete) {
        const { deletedCodeCount } =
          await this.walletRepository.hardDeleteUnusedVoucherWithCodes(
            manager,
            trimmedVoucherId,
          );

        await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
          adminUserId: normalizedAdminId,
          action: 'DELETE_VOUCHER_HARD',
          entityType: 'VOUCHER',
          entityId: trimmedVoucherId,
          beforeData: {
            codePrefix: existing.code_prefix,
            title: existing.title,
            status: existing.status,
            availableQuantity: Number(existing.available_quantity ?? 0),
          },
          afterData: {
            deletionMode: 'HARD_DELETED',
            deletedCodeCount,
          },
          metadata: { reason },
          now,
        });

        return {
          voucherId: trimmedVoucherId,
          deletionMode: 'HARD_DELETED',
          status: 'DELETED',
          issuedCount: 0,
          redeemedCount: 0,
          archivedUnusedCodeCount: deletedCodeCount,
          processedAt: now.toISOString(),
        };
      }

      const voidedCodeCount =
        await this.walletRepository.voidAvailableVoucherCodes(
          manager,
          trimmedVoucherId,
          now,
        );

      const currentVersion = Number(existing.version ?? 1);
      const currentBenefit =
        existing.benefit_snapshot &&
        typeof existing.benefit_snapshot === 'object'
          ? existing.benefit_snapshot
          : {};
      const currentConditions =
        existing.conditions && typeof existing.conditions === 'object'
          ? existing.conditions
          : {};
      const existingAuditTrail = Array.isArray(existing.audit_trail)
        ? existing.audit_trail.filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === 'object',
          )
        : [];
      const auditEntry: AdminVoucherAuditEntryDto = {
        action: 'ADMIN_SOFT_DISABLED_VOUCHER',
        actorAdminId: normalizedAdminId,
        actorType: 'ADMIN',
        changedFields: ['status', 'availableQuantity'],
        before: {
          status: existing.status,
          availableQuantity: Number(existing.available_quantity ?? 0),
        },
        after: {
          status: 'DISABLED',
          availableQuantity: 0,
          voidedCodeCount,
        },
        reason,
        at: now.toISOString(),
      };

      const updated = await this.walletRepository.updateVoucherCas(manager, {
        id: existing.id,
        expectedVersion: currentVersion,
        title: existing.title,
        description: existing.description,
        partnerName: existing.partner_name,
        partnerLicenseRef: existing.partner_license_ref,
        costCoin: Number(existing.cost_coin),
        benefitSnapshot: currentBenefit,
        conditions: currentConditions,
        totalQuantity: Number(existing.total_quantity ?? 0),
        availableQuantity: 0,
        maxPerUser: Number(existing.max_per_user ?? 1),
        validFrom: new Date(existing.valid_from),
        validUntil: new Date(existing.valid_until),
        status: 'DISABLED',
        adminId: normalizedAdminId,
        auditTrail: [
          ...existingAuditTrail,
          auditEntry as unknown as Record<string, unknown>,
        ],
        now,
      });

      if (!updated) {
        throw new ConflictException({
          errorCode: 'VOUCHER_VERSION_CONFLICT',
          message:
            'Chương trình voucher vừa được cập nhật bởi một thao tác đồng thời khác.',
        });
      }

      await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
        adminUserId: normalizedAdminId,
        action: 'DELETE_VOUCHER_SOFT_DISABLE',
        entityType: 'VOUCHER',
        entityId: trimmedVoucherId,
        beforeData: {
          status: existing.status,
          availableQuantity: Number(existing.available_quantity ?? 0),
          issuedCount,
          redeemedCount,
        },
        afterData: {
          deletionMode: 'SOFT_DISABLED',
          status: 'DISABLED',
          availableQuantity: 0,
          voidedCodeCount,
        },
        metadata: { reason, ...refs },
        now,
      });

      return {
        voucherId: trimmedVoucherId,
        deletionMode: 'SOFT_DISABLED',
        status: 'DISABLED',
        issuedCount,
        redeemedCount,
        archivedUnusedCodeCount: voidedCodeCount,
        processedAt: now.toISOString(),
      };
    });
  }

  /**
   * M10 (P31): `POST /api/v1/admin/vouchers`
   * Tạo mới chương trình voucher:
   * - Kiểm tra `costCoin > 0`, `validUntil > validFrom`, `maxPerUser` hợp lệ.
   * - Nếu `sourceType === 'THIRD_PARTY'`: bắt buộc có `partnerName` và `partnerLicenseRef` thực tế; tuyệt đối không tự bịa code production.
   * - Từ chối `autoGenerateCodes === true` (`422 VOUCHER_AUTO_GENERATE_CODES_FORBIDDEN`).
   * - Nếu tạo với `status === 'ACTIVE'` cho `THIRD_PARTY` khi chưa có kho mã thực tế (`availableQuantity === 0`), từ chối (`422 THIRD_PARTY_VOUCHER_CODES_REQUIRED_BEFORE_ACTIVE`).
   * - Ghi nhận nhật ký `audit_trail` trước/sau (`before: null`, `after: {...}`).
   */
  async createAdminVoucher(
    adminUserId: number,
    dto: AdminCreateVoucherDto,
    rawIdempotencyKey?: string,
  ): Promise<AdminVoucherItemDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);

    if (dto.autoGenerateCodes === true) {
      throw new UnprocessableEntityException({
        errorCode: 'VOUCHER_AUTO_GENERATE_CODES_FORBIDDEN',
        message:
          'Nghiêm cấm tự phát sinh mã voucher thương mại giả; bắt buộc import danh sách mã hợp lệ qua endpoint import.',
      });
    }

    const title = typeof dto.title === 'string' ? dto.title.trim() : '';
    if (title.length < 3 || title.length > 180) {
      throw new BadRequestException({
        errorCode: 'INVALID_VOUCHER_TITLE',
        message: 'Tiêu đề voucher phải có độ dài từ 3 đến 180 ký tự.',
      });
    }

    const codePrefixRaw =
      typeof dto.codePrefix === 'string' && dto.codePrefix.trim().length > 0
        ? dto.codePrefix.trim().toUpperCase()
        : 'GMV';
    if (!/^[A-Z0-9_-]{2,40}$/.test(codePrefixRaw)) {
      throw new BadRequestException({
        errorCode: 'INVALID_VOUCHER_CODE_PREFIX',
        message:
          'codePrefix chỉ được chứa chữ cái in hoa, chữ số, dấu gạch ngang/dưới (2..40 ký tự).',
      });
    }

    const sourceType: VoucherSourceType =
      dto.sourceType === 'THIRD_PARTY' ? 'THIRD_PARTY' : 'INTERNAL';
    const codeModeRaw =
      typeof dto.codeMode === 'string'
        ? dto.codeMode.trim().toUpperCase()
        : 'MULTI_CODE';
    if (!(VOUCHER_CODE_MODES as readonly string[]).includes(codeModeRaw)) {
      throw new BadRequestException({
        errorCode: 'INVALID_VOUCHER_CODE_MODE',
        message: 'codeMode phải là MULTI_CODE hoặc SINGLE_CODE.',
      });
    }
    const codeMode = codeModeRaw as VoucherCodeMode;
    const partnerName =
      typeof dto.partnerName === 'string' && dto.partnerName.trim().length > 0
        ? dto.partnerName.trim()
        : null;
    const partnerLicenseRef =
      typeof dto.partnerLicenseRef === 'string' &&
      dto.partnerLicenseRef.trim().length > 0
        ? dto.partnerLicenseRef.trim()
        : null;

    if (sourceType === 'THIRD_PARTY') {
      if (
        !partnerName ||
        partnerName.length < 2 ||
        !partnerLicenseRef ||
        partnerLicenseRef.length < 4
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'THIRD_PARTY_VOUCHER_LICENSE_REQUIRED',
          message:
            'Voucher đối tác bên thứ ba (THIRD_PARTY) bắt buộc phải có tên đối tác (partnerName) và mã cấp phép/hợp đồng thực tế (partnerLicenseRef).',
        });
      }
    }

    const costCoin = Number(dto.costCoin);
    if (!Number.isInteger(costCoin) || costCoin <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_VOUCHER_COST_COIN',
        message: 'Giá đổi voucher (costCoin) phải là số nguyên dương.',
      });
    }

    const totalQuantity =
      dto.quantity !== undefined
        ? Number(dto.quantity)
        : codeMode === 'SINGLE_CODE'
          ? 100
          : 0;
    if (
      !Number.isInteger(totalQuantity) ||
      totalQuantity < (codeMode === 'SINGLE_CODE' ? 1 : 0)
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_VOUCHER_QUANTITY',
        message:
          codeMode === 'SINGLE_CODE'
            ? 'Chương trình ưu đãi dùng 1 mã duy nhất bắt buộc có tổng hạn ngạch phát hành (quantity) >= 1.'
            : 'Số lượng voucher (quantity) phải là số nguyên >= 0.',
      });
    }

    const encryptionKey = this.resolveVoucherCodeEncryptionKey();
    const preparedSingleCode =
      codeMode === 'SINGLE_CODE'
        ? this.validateAndPrepareSingleVoucherCode(
            dto.singleCode,
            encryptionKey,
          )
        : null;

    const maxPerUser =
      dto.maxPerUser !== undefined ? Number(dto.maxPerUser) : 1;
    if (!Number.isInteger(maxPerUser) || maxPerUser < 1 || maxPerUser > 100) {
      throw new BadRequestException({
        errorCode: 'INVALID_VOUCHER_MAX_PER_USER',
        message: 'Giới hạn mỗi người dùng (maxPerUser) phải từ 1 đến 100.',
      });
    }

    const validFrom = new Date(dto.validFrom);
    const validUntil = new Date(dto.validUntil);
    if (
      Number.isNaN(validFrom.getTime()) ||
      Number.isNaN(validUntil.getTime()) ||
      validUntil.getTime() <= validFrom.getTime()
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_VOUCHER_VALIDITY_WINDOW',
        message:
          'Khoảng thời gian hiệu lực không hợp lệ: validUntil phải lớn hơn validFrom.',
      });
    }

    const status: VoucherStatus =
      dto.status && (VOUCHER_STATUSES as readonly string[]).includes(dto.status)
        ? dto.status
        : 'DRAFT';

    if (
      sourceType === 'THIRD_PARTY' &&
      codeMode === 'MULTI_CODE' &&
      status === 'ACTIVE'
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'THIRD_PARTY_VOUCHER_CODES_REQUIRED_BEFORE_ACTIVE',
        message:
          'Voucher đối tác bên thứ ba (THIRD_PARTY) chưa có mã thực tế được import không thể đặt trạng thái ACTIVE ngay khi tạo.',
      });
    }

    const description =
      typeof dto.description === 'string' && dto.description.trim().length > 0
        ? dto.description.trim()
        : null;
    const benefitSnapshot: Record<string, unknown> =
      dto.benefit &&
      typeof dto.benefit === 'object' &&
      !Array.isArray(dto.benefit)
        ? { ...dto.benefit }
        : {};
    const { cleanConditions } = this.extractVoucherCodePolicy(dto.conditions);
    const initialAvailableQuantity =
      codeMode === 'SINGLE_CODE' ? totalQuantity : 0;
    const storedConditions = this.embedVoucherCodePolicy(
      cleanConditions,
      preparedSingleCode
        ? {
            codeMode: 'SINGLE_CODE',
            singleCodeEncrypted: preparedSingleCode.codeEncrypted,
            singleCodeMasked: preparedSingleCode.maskedCode,
            singleCodeLast4: preparedSingleCode.codeLast4,
            singleCodeFingerprint: preparedSingleCode.codeFingerprint,
          }
        : {
            codeMode: 'MULTI_CODE',
            singleCodeEncrypted: null,
            singleCodeMasked: null,
            singleCodeLast4: null,
            singleCodeFingerprint: null,
          },
    );

    const idempotencyKey =
      typeof rawIdempotencyKey === 'string' &&
      rawIdempotencyKey.trim().length > 0
        ? rawIdempotencyKey.trim().slice(0, 160)
        : null;

    const reason =
      typeof dto.reason === 'string' && dto.reason.trim().length > 0
        ? dto.reason.trim()
        : 'Admin tạo mới chương trình voucher.';

    return this.inTransaction(async (manager) => {
      if (idempotencyKey) {
        const existing =
          await this.walletRepository.findVoucherByIdempotencyKey(
            manager,
            idempotencyKey,
          );
        if (existing) {
          return this.mapAdminVoucherItemDto(existing, true);
        }
      }

      if (preparedSingleCode) {
        const existingPoolConflict =
          await this.walletRepository.findExistingVoucherCodesByFingerprints(
            manager,
            [preparedSingleCode.codeFingerprint],
          );
        if (existingPoolConflict.length > 0) {
          throw new ConflictException({
            errorCode: 'VOUCHER_CODE_ALREADY_EXISTS',
            message:
              'Mã ưu đãi dùng chung đã tồn tại trong kho mã riêng biệt của hệ thống.',
            duplicateMaskedCodes: existingPoolConflict.map(
              (r) => r.masked_code,
            ),
          });
        }
      }

      const now = new Date();
      const afterSnapshot: Record<string, unknown> = {
        codePrefix: codePrefixRaw,
        title,
        description,
        sourceType,
        codeMode,
        ...(preparedSingleCode
          ? { singleCodeMasked: preparedSingleCode.maskedCode }
          : {}),
        partnerName,
        partnerLicenseRef,
        costCoin,
        totalQuantity,
        availableQuantity: initialAvailableQuantity,
        issuedCount: 0,
        redeemedCount: 0,
        maxPerUser,
        validFrom: validFrom.toISOString(),
        validUntil: validUntil.toISOString(),
        benefit: benefitSnapshot,
        conditions: cleanConditions,
        status,
      };

      const initialAuditEntry: AdminVoucherAuditEntryDto = {
        action: 'ADMIN_CREATED_VOUCHER',
        actorAdminId: normalizedAdminId,
        actorType: 'ADMIN',
        changedFields: Object.keys(afterSnapshot),
        before: null,
        after: afterSnapshot,
        reason,
        at: now.toISOString(),
      };

      const inserted = await this.walletRepository.insertVoucher(manager, {
        id: randomUUID(),
        codePrefix: codePrefixRaw,
        title,
        description,
        partnerName,
        sourceType,
        partnerLicenseRef,
        costCoin,
        benefitSnapshot,
        conditions: storedConditions,
        totalQuantity,
        availableQuantity: initialAvailableQuantity,
        maxPerUser,
        validFrom,
        validUntil,
        status,
        adminId: normalizedAdminId,
        idempotencyKey,
        auditTrail: [initialAuditEntry as unknown as Record<string, unknown>],
        now,
      });

      return this.mapAdminVoucherItemDto(inserted, false);
    });
  }

  /**
   * M10 (P31): `PATCH /api/v1/admin/vouchers/:id`
   * Cập nhật chương trình voucher:
   * - Kiểm tra `expectedVersion` (nếu truyền) chống ghi đè đồng thời.
   * - Nếu voucher đã được cấp phát (`issued_count > 0` hoặc `redeemed_count > 0`):
   *   NGHIÊM CẤM sửa đổi điều kiện/quyền lợi đã cam kết (`costCoin`, `benefit`, `conditions`, `validFrom`, rút ngắn `validUntil`, giảm `maxPerUser`) -> trả `409 VOUCHER_COMMITTED_TERMS_IMMUTABLE`.
   * - Ghi nhận nhật ký `audit_trail` đầy đủ trạng thái trước (`before`) và sau (`after`).
   */
  async updateAdminVoucher(
    adminUserId: number,
    voucherId: string,
    dto: AdminUpdateVoucherDto,
  ): Promise<AdminVoucherItemDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const trimmedVoucherId = this.validateWithdrawalUuid(voucherId);

    return this.inTransaction(async (manager) => {
      const existing = await this.walletRepository.findVoucherByIdForUpdate(
        manager,
        trimmedVoucherId,
      );
      if (!existing) {
        throw new NotFoundException({
          errorCode: 'VOUCHER_NOT_FOUND',
          message: `Không tìm thấy chương trình voucher #${trimmedVoucherId}.`,
        });
      }

      const currentVersion = Number(existing.version ?? 1);
      if (
        dto.expectedVersion !== undefined &&
        dto.expectedVersion !== null &&
        Number(dto.expectedVersion) !== currentVersion
      ) {
        throw new ConflictException({
          errorCode: 'VOUCHER_VERSION_CONFLICT',
          message: `Phiên bản voucher hiện tại (${currentVersion}) không khớp với expectedVersion (${dto.expectedVersion}).`,
          currentVersion,
          expectedVersion: Number(dto.expectedVersion),
        });
      }

      const issuedCount = Number(existing.issued_count ?? 0);
      const redeemedCount = Number(existing.redeemed_count ?? 0);
      const availableQuantity = Number(existing.available_quantity ?? 0);
      const currentTotalQuantity = Number(existing.total_quantity ?? 0);
      const currentCostCoin = Number(existing.cost_coin);
      const currentMaxPerUser = Number(existing.max_per_user ?? 1);
      const currentValidFrom = new Date(existing.valid_from);
      const currentValidUntil = new Date(existing.valid_until);
      const currentBenefit =
        existing.benefit_snapshot &&
        typeof existing.benefit_snapshot === 'object'
          ? existing.benefit_snapshot
          : {};
      const { policy: currentPolicy, cleanConditions: currentConditions } =
        this.extractVoucherCodePolicy(existing.conditions);
      const incomingConditions =
        dto.conditions !== undefined
          ? this.extractVoucherCodePolicy(dto.conditions).cleanConditions
          : undefined;
      const encryptionKey = this.resolveVoucherCodeEncryptionKey();

      const isCommittedTermsLocked = issuedCount > 0 || redeemedCount > 0;

      // Kiểm tra bảo toàn điều kiện/quyền lợi đã cam kết khi voucher đã cấp cho người dùng
      if (isCommittedTermsLocked) {
        const mutatedCommittedFields: string[] = [];

        if (
          dto.costCoin !== undefined &&
          dto.costCoin !== null &&
          Number(dto.costCoin) !== currentCostCoin
        ) {
          mutatedCommittedFields.push('costCoin');
        }
        if (
          dto.benefit !== undefined &&
          dto.benefit !== null &&
          JSON.stringify(dto.benefit) !== JSON.stringify(currentBenefit)
        ) {
          mutatedCommittedFields.push('benefit');
        }
        if (
          incomingConditions !== undefined &&
          JSON.stringify(incomingConditions) !==
            JSON.stringify(currentConditions)
        ) {
          mutatedCommittedFields.push('conditions');
        }
        if (
          typeof dto.codeMode === 'string' &&
          dto.codeMode.trim().toUpperCase() !== currentPolicy.codeMode
        ) {
          mutatedCommittedFields.push('codeMode');
        }
        if (
          typeof dto.singleCode === 'string' &&
          dto.singleCode.trim().length > 0
        ) {
          const candidateFp = this.computeVoucherCodeFingerprint(
            dto.singleCode.trim().toUpperCase(),
            encryptionKey,
          );
          if (
            currentPolicy.codeMode !== 'SINGLE_CODE' ||
            candidateFp !== currentPolicy.singleCodeFingerprint
          ) {
            mutatedCommittedFields.push('singleCode');
          }
        }
        if (
          dto.validFrom !== undefined &&
          dto.validFrom !== null &&
          new Date(dto.validFrom).getTime() !== currentValidFrom.getTime()
        ) {
          mutatedCommittedFields.push('validFrom');
        }
        if (
          dto.validUntil !== undefined &&
          dto.validUntil !== null &&
          new Date(dto.validUntil).getTime() < currentValidUntil.getTime()
        ) {
          mutatedCommittedFields.push('validUntil');
        }
        if (
          dto.maxPerUser !== undefined &&
          dto.maxPerUser !== null &&
          Number(dto.maxPerUser) < currentMaxPerUser
        ) {
          mutatedCommittedFields.push('maxPerUser');
        }

        if (mutatedCommittedFields.length > 0) {
          throw new ConflictException({
            errorCode: 'VOUCHER_COMMITTED_TERMS_IMMUTABLE',
            message: `Không được phép sửa đổi quyền lợi/điều kiện đã cam kết (${mutatedCommittedFields.join(', ')}) của voucher đã cấp phát cho người dùng.`,
            lockedFields: mutatedCommittedFields,
            issuedCount,
            redeemedCount,
          });
        }
      }

      const nextCodeModeRaw =
        typeof dto.codeMode === 'string'
          ? dto.codeMode.trim().toUpperCase()
          : currentPolicy.codeMode;
      if (
        !(VOUCHER_CODE_MODES as readonly string[]).includes(nextCodeModeRaw)
      ) {
        throw new BadRequestException({
          errorCode: 'INVALID_VOUCHER_CODE_MODE',
          message: 'codeMode phải là MULTI_CODE hoặc SINGLE_CODE.',
        });
      }
      const nextCodeMode = nextCodeModeRaw as VoucherCodeMode;

      if (
        nextCodeMode === 'SINGLE_CODE' &&
        currentPolicy.codeMode === 'MULTI_CODE'
      ) {
        const poolStats = await this.walletRepository.getVoucherCodeStockStats(
          manager,
          existing.id,
        );
        if (poolStats.totalPoolCodes > 0) {
          throw new UnprocessableEntityException({
            errorCode: 'VOUCHER_HAS_POOL_CODES_CANNOT_SWITCH_SINGLE',
            message:
              'Chương trình đã có mã nhập kho riêng biệt, không thể chuyển sang chế độ 1 mã duy nhất.',
          });
        }
      }

      let nextPolicy = currentPolicy;
      if (nextCodeMode === 'SINGLE_CODE') {
        if (
          typeof dto.singleCode === 'string' &&
          dto.singleCode.trim().length > 0
        ) {
          const preparedSingle = this.validateAndPrepareSingleVoucherCode(
            dto.singleCode,
            encryptionKey,
          );
          const existingPoolConflict =
            await this.walletRepository.findExistingVoucherCodesByFingerprints(
              manager,
              [preparedSingle.codeFingerprint],
            );
          if (existingPoolConflict.length > 0) {
            throw new ConflictException({
              errorCode: 'VOUCHER_CODE_ALREADY_EXISTS',
              message:
                'Mã ưu đãi dùng chung đã tồn tại trong kho mã riêng biệt của hệ thống.',
              duplicateMaskedCodes: existingPoolConflict.map(
                (r) => r.masked_code,
              ),
            });
          }
          nextPolicy = {
            codeMode: 'SINGLE_CODE',
            singleCodeEncrypted: preparedSingle.codeEncrypted,
            singleCodeMasked: preparedSingle.maskedCode,
            singleCodeLast4: preparedSingle.codeLast4,
            singleCodeFingerprint: preparedSingle.codeFingerprint,
          };
        } else if (
          currentPolicy.codeMode !== 'SINGLE_CODE' ||
          !currentPolicy.singleCodeEncrypted
        ) {
          throw new BadRequestException({
            errorCode: 'VOUCHER_SINGLE_CODE_REQUIRED',
            message:
              'Bắt buộc cung cấp mã ưu đãi dùng chung (singleCode) khi chọn chế độ 1 mã duy nhất.',
          });
        }
      } else {
        nextPolicy = {
          codeMode: 'MULTI_CODE',
          singleCodeEncrypted: null,
          singleCodeMasked: null,
          singleCodeLast4: null,
          singleCodeFingerprint: null,
        };
      }

      const nextTitle =
        dto.title !== undefined
          ? typeof dto.title === 'string'
            ? dto.title.trim()
            : ''
          : existing.title;
      if (nextTitle.length < 3 || nextTitle.length > 180) {
        throw new BadRequestException({
          errorCode: 'INVALID_VOUCHER_TITLE',
          message: 'Tiêu đề voucher phải có độ dài từ 3 đến 180 ký tự.',
        });
      }

      const nextDescription =
        dto.description !== undefined
          ? typeof dto.description === 'string'
            ? dto.description.trim() || null
            : null
          : existing.description;
      const nextPartnerName =
        dto.partnerName !== undefined
          ? typeof dto.partnerName === 'string'
            ? dto.partnerName.trim() || null
            : null
          : existing.partner_name;
      const nextPartnerLicenseRef =
        dto.partnerLicenseRef !== undefined
          ? typeof dto.partnerLicenseRef === 'string'
            ? dto.partnerLicenseRef.trim() || null
            : null
          : existing.partner_license_ref;

      if (existing.source_type === 'THIRD_PARTY') {
        if (
          !nextPartnerName ||
          nextPartnerName.length < 2 ||
          !nextPartnerLicenseRef ||
          nextPartnerLicenseRef.length < 4
        ) {
          throw new UnprocessableEntityException({
            errorCode: 'THIRD_PARTY_VOUCHER_LICENSE_REQUIRED',
            message:
              'Voucher đối tác bên thứ ba (THIRD_PARTY) bắt buộc phải duy trì tên đối tác (partnerName) và mã cấp phép (partnerLicenseRef) hợp lệ.',
          });
        }
      }

      const nextCostCoin =
        dto.costCoin !== undefined && dto.costCoin !== null
          ? Number(dto.costCoin)
          : currentCostCoin;
      if (!Number.isInteger(nextCostCoin) || nextCostCoin <= 0) {
        throw new BadRequestException({
          errorCode: 'INVALID_VOUCHER_COST_COIN',
          message: 'Giá đổi voucher (costCoin) phải là số nguyên dương.',
        });
      }

      const nextStatus: VoucherStatus =
        dto.status &&
        (VOUCHER_STATUSES as readonly string[]).includes(dto.status)
          ? dto.status
          : (String(existing.status) as VoucherStatus);

      const nextTotalQuantity =
        dto.quantity !== undefined && dto.quantity !== null
          ? Number(dto.quantity)
          : currentTotalQuantity;

      let nextAvailableQuantity = availableQuantity;
      if (nextCodeMode === 'SINGLE_CODE') {
        const minRequiredForSingle = Math.max(1, issuedCount);
        if (
          !Number.isInteger(nextTotalQuantity) ||
          nextTotalQuantity < minRequiredForSingle
        ) {
          throw new UnprocessableEntityException({
            errorCode: 'VOUCHER_QUANTITY_BELOW_COMMITTED_STOCK',
            message: `Tổng hạn mức số lượng (${nextTotalQuantity}) không được nhỏ hơn số lượt đã cấp (${minRequiredForSingle}).`,
            availableQuantity,
            issuedCount,
            requestedQuantity: nextTotalQuantity,
          });
        }
        nextAvailableQuantity =
          nextStatus === 'DISABLED'
            ? 0
            : Math.max(0, nextTotalQuantity - issuedCount);
      } else {
        const baseAvailableForMulti =
          currentPolicy.codeMode === 'SINGLE_CODE' ? 0 : availableQuantity;
        if (
          !Number.isInteger(nextTotalQuantity) ||
          nextTotalQuantity < 0 ||
          nextTotalQuantity < baseAvailableForMulti + issuedCount
        ) {
          throw new UnprocessableEntityException({
            errorCode: 'VOUCHER_QUANTITY_BELOW_COMMITTED_STOCK',
            message: `Tổng hạn mức số lượng (${nextTotalQuantity}) không được nhỏ hơn tổng số mã đang khả dụng và đã cấp (${baseAvailableForMulti + issuedCount}).`,
            availableQuantity: baseAvailableForMulti,
            issuedCount,
            requestedQuantity: nextTotalQuantity,
          });
        }
        nextAvailableQuantity = baseAvailableForMulti;
      }

      const nextMaxPerUser =
        dto.maxPerUser !== undefined && dto.maxPerUser !== null
          ? Number(dto.maxPerUser)
          : currentMaxPerUser;
      if (
        !Number.isInteger(nextMaxPerUser) ||
        nextMaxPerUser < 1 ||
        nextMaxPerUser > 100
      ) {
        throw new BadRequestException({
          errorCode: 'INVALID_VOUCHER_MAX_PER_USER',
          message: 'Giới hạn mỗi người dùng (maxPerUser) phải từ 1 đến 100.',
        });
      }

      const nextValidFrom =
        dto.validFrom !== undefined && dto.validFrom !== null
          ? new Date(dto.validFrom)
          : currentValidFrom;
      const nextValidUntil =
        dto.validUntil !== undefined && dto.validUntil !== null
          ? new Date(dto.validUntil)
          : currentValidUntil;
      if (
        Number.isNaN(nextValidFrom.getTime()) ||
        Number.isNaN(nextValidUntil.getTime()) ||
        nextValidUntil.getTime() <= nextValidFrom.getTime()
      ) {
        throw new BadRequestException({
          errorCode: 'INVALID_VOUCHER_VALIDITY_WINDOW',
          message:
            'Khoảng thời gian hiệu lực không hợp lệ: validUntil phải lớn hơn validFrom.',
        });
      }

      const nextBenefit: Record<string, unknown> =
        dto.benefit !== undefined && dto.benefit !== null
          ? { ...dto.benefit }
          : { ...currentBenefit };
      const nextCleanConditions: Record<string, unknown> =
        incomingConditions !== undefined
          ? { ...incomingConditions }
          : { ...currentConditions };
      const storedNextConditions = this.embedVoucherCodePolicy(
        nextCleanConditions,
        nextPolicy,
      );

      if (
        existing.source_type === 'THIRD_PARTY' &&
        nextCodeMode === 'MULTI_CODE' &&
        nextStatus === 'ACTIVE' &&
        nextAvailableQuantity + issuedCount === 0
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'THIRD_PARTY_VOUCHER_CODES_REQUIRED_BEFORE_ACTIVE',
          message:
            'Voucher đối tác bên thứ ba (THIRD_PARTY) bắt buộc phải import mã thực tế trước khi chuyển sang ACTIVE.',
        });
      }

      const beforeSnapshot: Record<string, unknown> = {
        title: existing.title,
        description: existing.description,
        partnerName: existing.partner_name,
        partnerLicenseRef: existing.partner_license_ref,
        codeMode: currentPolicy.codeMode,
        ...(currentPolicy.singleCodeMasked
          ? { singleCodeMasked: currentPolicy.singleCodeMasked }
          : {}),
        costCoin: currentCostCoin,
        totalQuantity: currentTotalQuantity,
        availableQuantity,
        issuedCount,
        redeemedCount,
        maxPerUser: currentMaxPerUser,
        validFrom: currentValidFrom.toISOString(),
        validUntil: currentValidUntil.toISOString(),
        benefit: currentBenefit,
        conditions: currentConditions,
        status: existing.status,
      };

      const afterSnapshot: Record<string, unknown> = {
        title: nextTitle,
        description: nextDescription,
        partnerName: nextPartnerName,
        partnerLicenseRef: nextPartnerLicenseRef,
        codeMode: nextPolicy.codeMode,
        ...(nextPolicy.singleCodeMasked
          ? { singleCodeMasked: nextPolicy.singleCodeMasked }
          : {}),
        costCoin: nextCostCoin,
        totalQuantity: nextTotalQuantity,
        availableQuantity: nextAvailableQuantity,
        issuedCount,
        redeemedCount,
        maxPerUser: nextMaxPerUser,
        validFrom: nextValidFrom.toISOString(),
        validUntil: nextValidUntil.toISOString(),
        benefit: nextBenefit,
        conditions: nextCleanConditions,
        status: nextStatus,
      };

      const changedFields = Object.keys(afterSnapshot).filter(
        (key) =>
          JSON.stringify(beforeSnapshot[key]) !==
          JSON.stringify(afterSnapshot[key]),
      );

      const now = new Date();
      const reason =
        typeof dto.reason === 'string' && dto.reason.trim().length > 0
          ? dto.reason.trim()
          : 'Admin cập nhật cấu hình chương trình voucher.';

      const existingAuditTrail = Array.isArray(existing.audit_trail)
        ? existing.audit_trail.filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === 'object',
          )
        : [];

      const newAuditEntry: AdminVoucherAuditEntryDto = {
        action: 'ADMIN_UPDATED_VOUCHER',
        actorAdminId: normalizedAdminId,
        actorType: 'ADMIN',
        changedFields,
        before: beforeSnapshot,
        after: afterSnapshot,
        reason,
        at: now.toISOString(),
      };

      const updated = await this.walletRepository.updateVoucherCas(manager, {
        id: existing.id,
        expectedVersion: currentVersion,
        title: nextTitle,
        description: nextDescription,
        partnerName: nextPartnerName,
        partnerLicenseRef: nextPartnerLicenseRef,
        costCoin: nextCostCoin,
        benefitSnapshot: nextBenefit,
        conditions: storedNextConditions,
        totalQuantity: nextTotalQuantity,
        availableQuantity: nextAvailableQuantity,
        maxPerUser: nextMaxPerUser,
        validFrom: nextValidFrom,
        validUntil: nextValidUntil,
        status: nextStatus,
        adminId: normalizedAdminId,
        auditTrail: [
          ...existingAuditTrail,
          newAuditEntry as unknown as Record<string, unknown>,
        ],
        now,
      });

      if (!updated) {
        throw new ConflictException({
          errorCode: 'VOUCHER_VERSION_CONFLICT',
          message:
            'Chương trình voucher vừa được cập nhật bởi một thao tác đồng thời khác.',
        });
      }

      return this.mapAdminVoucherItemDto(updated, false);
    });
  }

  /**
   * M10 (P31): `POST /api/v1/admin/vouchers/:id/codes/import`
   * Import danh sách mã voucher thực tế vào kho `voucher_code`:
   * - Validate payload/file (`codes` mảng hoặc `csvContent`), từ chối rỗng (`400 VOUCHER_IMPORT_EMPTY_PAYLOAD`) hoặc vượt ngưỡng lô (`400 VOUCHER_IMPORT_BATCH_LIMIT_EXCEEDED`).
   * - Kiểm tra định dạng từng mã (`6..64` ký tự chữ/số/gạch ngang, không chứa ký tự đặc biệt hay mã placeholder giả như `FAKE`, `DUMMY`, `TEST`, `000000`) -> `400 INVALID_VOUCHER_CODE_FORMAT`.
   * - Chống trùng trong cùng lô import (`409 DUPLICATE_VOUCHER_CODE_IN_PAYLOAD`) và chống trùng toàn hệ thống bằng `code_fingerprint` (`HMAC-SHA256`) (`409 VOUCHER_CODE_ALREADY_EXISTS`).
   * - Mã hóa mã gốc bằng `AES-256-GCM` (`enc:v1:...`), chỉ lưu và trả `masked_code` (`********1B2C`), tuyệt đối không lộ mã đầy đủ.
   * - Tăng `available_quantity` và `total_quantity` nguyên tử trong giao dịch, tăng `version` và ghi nhật ký `audit_trail` trước/sau.
   */
  async importAdminVoucherCodes(
    adminUserId: number,
    voucherId: string,
    dto: AdminImportVoucherCodesDto,
  ): Promise<AdminVoucherCodeImportResponseDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const trimmedVoucherId = this.validateWithdrawalUuid(voucherId);
    const encryptionKey = this.resolveVoucherCodeEncryptionKey();

    const autoGenerateCount =
      dto.autoGenerateCount !== undefined && dto.autoGenerateCount !== null
        ? Number(dto.autoGenerateCount)
        : 0;
    if (
      dto.autoGenerateCount !== undefined &&
      dto.autoGenerateCount !== null &&
      (!Number.isInteger(autoGenerateCount) ||
        autoGenerateCount < 1 ||
        autoGenerateCount > 500)
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_VOUCHER_AUTO_GENERATE_COUNT',
        message:
          'Số lượng mã cần tự động sinh (autoGenerateCount) phải là số nguyên từ 1 đến 500.',
      });
    }

    const arrayCandidates: string[] = [];
    if (Array.isArray(dto.codes)) {
      for (const item of dto.codes) {
        if (typeof item === 'string' && item.trim().length > 0) {
          arrayCandidates.push(item.trim());
        }
      }
    }

    const csvCandidates: string[] = [];
    if (
      typeof dto.csvContent === 'string' &&
      dto.csvContent.trim().length > 0
    ) {
      const lines = dto.csvContent
        .split(/\r?\n|,|;/)
        .map((part) => part.trim())
        .filter((part) => part.length > 0 && !/^code$/i.test(part));
      csvCandidates.push(...lines);
    }

    // Kiểm tra trùng lặp nội bộ trong từng nguồn (codes[] và csvContent),
    // đồng thời hợp nhất không nhân đôi khi Frontend gửi đồng thời cả codes[] lẫn csvContent của cùng 1 ô textarea
    const seenInArrayUpper = new Set<string>();
    const dupValuesInArray = new Set<string>();
    let dupCountInArray = 0;
    const rawCandidates: string[] = [];

    for (const item of arrayCandidates) {
      const upper = item.toUpperCase();
      if (seenInArrayUpper.has(upper)) {
        dupCountInArray += 1;
        dupValuesInArray.add(upper);
      } else {
        seenInArrayUpper.add(upper);
      }
      rawCandidates.push(item);
    }

    const seenInCsvUpper = new Set<string>();
    let dupCountInCsv = 0;
    for (const item of csvCandidates) {
      const upper = item.toUpperCase();
      if (seenInCsvUpper.has(upper)) {
        // Không tính đúp nếu cùng 1 mã trùng trong textarea vừa bị đếm ở codes[] vừa lặp lại ở csvContent
        if (!dupValuesInArray.has(upper)) {
          dupCountInCsv += 1;
        }
      } else {
        seenInCsvUpper.add(upper);
        if (!seenInArrayUpper.has(upper)) {
          rawCandidates.push(item);
        }
      }
    }

    const effectiveAutoGenerateCount =
      rawCandidates.length > 0 ? 0 : autoGenerateCount;

    const precheckVoucher = await this.walletRepository.findVoucherById(
      this.dataSource.manager,
      trimmedVoucherId,
    );
    if (!precheckVoucher) {
      throw new NotFoundException({
        errorCode: 'VOUCHER_NOT_FOUND',
        message: `Không tìm thấy chương trình voucher #${trimmedVoucherId}.`,
      });
    }
    const { policy: precheckPolicy } = this.extractVoucherCodePolicy(
      precheckVoucher.conditions,
    );
    if (precheckPolicy.codeMode === 'SINGLE_CODE') {
      throw new UnprocessableEntityException({
        errorCode: 'VOUCHER_SINGLE_CODE_IMPORT_NOT_ALLOWED',
        message:
          'Chương trình ưu đãi dùng 1 mã duy nhất không cần và không cho phép nhập kho mã rời.',
      });
    }
    if (
      effectiveAutoGenerateCount > 0 &&
      precheckVoucher.source_type === 'THIRD_PARTY'
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'THIRD_PARTY_VOUCHER_AUTO_GENERATE_FORBIDDEN',
        message:
          'Voucher đối tác bên thứ ba bắt buộc nhập mã thực tế từ đối tác, không tự sinh mã.',
      });
    }

    if (rawCandidates.length === 0 && effectiveAutoGenerateCount === 0) {
      throw new BadRequestException({
        errorCode: 'VOUCHER_IMPORT_EMPTY_PAYLOAD',
        message:
          'Danh sách mã voucher cần import (codes, csvContent hoặc autoGenerateCount) không được để trống.',
      });
    }

    const uniqueCandidateEstimate =
      seenInArrayUpper.size +
      Array.from(seenInCsvUpper).filter((u) => !seenInArrayUpper.has(u)).length;
    if (uniqueCandidateEstimate + effectiveAutoGenerateCount > 500) {
      throw new BadRequestException({
        errorCode: 'VOUCHER_IMPORT_BATCH_LIMIT_EXCEEDED',
        message: 'Mỗi lượt import chỉ cho phép tối đa 500 mã voucher.',
        maxBatchSize: 500,
      });
    }

    const forbiddenFakePatterns =
      /^(TEST|FAKE|DUMMY|SAMPLE|PLACEHOLDER|MOCK|0{4,}|1{4,}|A{4,})([-_]?[0-9A-Z]*)?$/i;
    const validCodePattern = /^[A-Z0-9][A-Z0-9_-]{4,62}[A-Z0-9]$/;

    const normalizedCodes: string[] = [];
    const invalidIndexes: number[] = [];

    rawCandidates.forEach((rawCode, idx) => {
      const cleaned = rawCode.trim().toUpperCase();
      if (
        !validCodePattern.test(cleaned) ||
        forbiddenFakePatterns.test(cleaned)
      ) {
        invalidIndexes.push(idx);
      } else {
        normalizedCodes.push(cleaned);
      }
    });

    if (invalidIndexes.length > 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_VOUCHER_CODE_FORMAT',
        message:
          'Phát hiện mã voucher sai định dạng hoặc là mã giả/placeholder không hợp lệ (yêu cầu 6..64 ký tự chữ/số/gạch ngang thực tế).',
        invalidIndexes,
      });
    }

    const duplicateInPayloadCount = dupCountInArray + dupCountInCsv;
    if (duplicateInPayloadCount > 0) {
      throw new ConflictException({
        errorCode: 'DUPLICATE_VOUCHER_CODE_IN_PAYLOAD',
        message: `Phát hiện ${duplicateInPayloadCount} mã voucher bị trùng lặp ngay trong cùng danh sách import.`,
        duplicateCount: duplicateInPayloadCount,
      });
    }

    // Mã hóa & tạo fingerprint cho các mã hợp lệ duy nhất
    const seenFingerprints = new Set<string>();
    const preparedCodes: Array<{
      codeFingerprint: string;
      codeEncrypted: string;
      maskedCode: string;
      codeLast4: string;
    }> = [];

    for (const code of normalizedCodes) {
      const codeFingerprint = this.computeVoucherCodeFingerprint(
        code,
        encryptionKey,
      );
      if (seenFingerprints.has(codeFingerprint)) {
        continue;
      }
      seenFingerprints.add(codeFingerprint);
      const codeEncrypted = encryptMandateSecret(code, encryptionKey);
      const { maskedCode, codeLast4 } = this.maskVoucherCode(code);
      preparedCodes.push({
        codeFingerprint,
        codeEncrypted,
        maskedCode,
        codeLast4,
      });
    }

    const sourceBatchRef =
      typeof dto.sourceBatchRef === 'string' &&
      dto.sourceBatchRef.trim().length > 0
        ? dto.sourceBatchRef.trim()
        : null;

    try {
      return await this.inTransaction(async (manager) => {
        const voucher = await this.walletRepository.findVoucherByIdForUpdate(
          manager,
          trimmedVoucherId,
        );
        if (!voucher) {
          throw new NotFoundException({
            errorCode: 'VOUCHER_NOT_FOUND',
            message: `Không tìm thấy chương trình voucher #${trimmedVoucherId}.`,
          });
        }

        const { policy: lockedPolicy } = this.extractVoucherCodePolicy(
          voucher.conditions,
        );
        if (lockedPolicy.codeMode === 'SINGLE_CODE') {
          throw new UnprocessableEntityException({
            errorCode: 'VOUCHER_SINGLE_CODE_IMPORT_NOT_ALLOWED',
            message:
              'Chương trình ưu đãi dùng 1 mã duy nhất không cần và không cho phép nhập kho mã rời.',
          });
        }

        const effectiveLicenseRef =
          (typeof dto.partnerLicenseRef === 'string' &&
          dto.partnerLicenseRef.trim().length > 0
            ? dto.partnerLicenseRef.trim()
            : voucher.partner_license_ref) ?? null;

        if (
          voucher.source_type === 'THIRD_PARTY' &&
          (!effectiveLicenseRef || effectiveLicenseRef.length < 4)
        ) {
          throw new UnprocessableEntityException({
            errorCode: 'THIRD_PARTY_VOUCHER_LICENSE_REQUIRED',
            message:
              'Voucher đối tác bên thứ ba (THIRD_PARTY) bắt buộc phải có mã cấp phép/hợp đồng thực tế trước khi import mã.',
          });
        }

        const allPreparedCodes = [...preparedCodes];
        if (effectiveAutoGenerateCount > 0) {
          if (voucher.source_type === 'THIRD_PARTY') {
            throw new UnprocessableEntityException({
              errorCode: 'THIRD_PARTY_VOUCHER_AUTO_GENERATE_FORBIDDEN',
              message:
                'Voucher đối tác bên thứ ba bắt buộc nhập mã thực tế từ đối tác, không tự sinh mã.',
            });
          }
          const generatedItems = await this.generateUniquePoolVoucherCodes(
            manager,
            voucher.code_prefix,
            effectiveAutoGenerateCount,
            encryptionKey,
            seenFingerprints,
          );
          allPreparedCodes.push(...generatedItems);
        }

        const existingCodeRows =
          await this.walletRepository.findExistingVoucherCodesByFingerprints(
            manager,
            allPreparedCodes.map((c) => c.codeFingerprint),
          );
        if (existingCodeRows.length > 0) {
          throw new ConflictException({
            errorCode: 'VOUCHER_CODE_ALREADY_EXISTS',
            message: `Phát hiện ${existingCodeRows.length} mã voucher đã tồn tại trong kho hệ thống; từ chối import trùng lặp.`,
            duplicateMaskedCodes: existingCodeRows.map((r) => r.masked_code),
          });
        }

        const now = new Date();
        for (const item of allPreparedCodes) {
          await this.walletRepository.insertVoucherCode(manager, {
            id: randomUUID(),
            voucherId: voucher.id,
            codeFingerprint: item.codeFingerprint,
            codeEncrypted: item.codeEncrypted,
            maskedCode: item.maskedCode,
            codeLast4: item.codeLast4,
            sourceBatchRef,
            importedByAdminId: normalizedAdminId,
            now,
          });
        }

        const prevAvailable = Number(voucher.available_quantity ?? 0);
        const prevTotal = Number(voucher.total_quantity ?? 0);
        const issuedCount = Number(voucher.issued_count ?? 0);
        const currentVersion = Number(voucher.version ?? 1);

        const nextAvailable = prevAvailable + allPreparedCodes.length;
        const nextTotal = Math.max(prevTotal, nextAvailable + issuedCount);

        const beforeInventorySnapshot: Record<string, unknown> = {
          totalQuantity: prevTotal,
          availableQuantity: prevAvailable,
          issuedCount,
        };
        const afterInventorySnapshot: Record<string, unknown> = {
          totalQuantity: nextTotal,
          availableQuantity: nextAvailable,
          issuedCount,
          importedCount: allPreparedCodes.length,
          sourceBatchRef,
        };

        const auditEntry: AdminVoucherAuditEntryDto = {
          action: 'ADMIN_IMPORTED_VOUCHER_CODES',
          actorAdminId: normalizedAdminId,
          actorType: 'ADMIN',
          changedFields: ['availableQuantity', 'totalQuantity'],
          before: beforeInventorySnapshot,
          after: afterInventorySnapshot,
          reason:
            typeof dto.reason === 'string' && dto.reason.trim().length > 0
              ? dto.reason.trim()
              : `Admin import ${allPreparedCodes.length} mã voucher vào kho.`,
          at: now.toISOString(),
        };

        const existingAuditTrail = Array.isArray(voucher.audit_trail)
          ? voucher.audit_trail.filter(
              (item): item is Record<string, unknown> =>
                Boolean(item) && typeof item === 'object',
            )
          : [];

        const updatedVoucher = await this.walletRepository.updateVoucherCas(
          manager,
          {
            id: voucher.id,
            expectedVersion: currentVersion,
            title: voucher.title,
            description: voucher.description,
            partnerName: voucher.partner_name,
            partnerLicenseRef: effectiveLicenseRef,
            costCoin: Number(voucher.cost_coin),
            benefitSnapshot:
              voucher.benefit_snapshot &&
              typeof voucher.benefit_snapshot === 'object'
                ? voucher.benefit_snapshot
                : {},
            conditions:
              voucher.conditions && typeof voucher.conditions === 'object'
                ? voucher.conditions
                : {},
            totalQuantity: nextTotal,
            availableQuantity: nextAvailable,
            maxPerUser: Number(voucher.max_per_user ?? 1),
            validFrom: new Date(voucher.valid_from),
            validUntil: new Date(voucher.valid_until),
            status: String(voucher.status),
            adminId: normalizedAdminId,
            auditTrail: [
              ...existingAuditTrail,
              auditEntry as unknown as Record<string, unknown>,
            ],
            now,
          },
        );

        if (!updatedVoucher) {
          throw new ConflictException({
            errorCode: 'VOUCHER_VERSION_CONFLICT',
            message:
              'Tồn kho voucher vừa bị thay đổi đồng thời; vui lòng thử lại.',
          });
        }

        return {
          voucherId: updatedVoucher.id,
          importedCount: allPreparedCodes.length,
          availableQuantity: Number(updatedVoucher.available_quantity),
          totalQuantity: Number(updatedVoucher.total_quantity),
          issuedCount: Number(updatedVoucher.issued_count),
          version: Number(updatedVoucher.version),
          maskedPreviewCodes: allPreparedCodes
            .slice(0, 10)
            .map((c) => c.maskedCode),
          sourceBatchRef,
          auditEntry,
        };
      });
    } catch (error: unknown) {
      if (pgErrorCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'VOUCHER_CODE_ALREADY_EXISTS',
          message:
            'Mã voucher đã tồn tại trong hệ thống (vi phạm ràng buộc UNIQUE code_fingerprint).',
        });
      }
      throw error;
    }
  }

  /**
   * M10 (P31): `GET /api/v1/admin/voucher-redemptions`
   * Danh sách lịch sử đổi/sử dụng voucher có phân trang và lọc theo `voucherId`, `userId`, `status`, `search`.
   * Chỉ trả về `maskedCode`, tuyệt đối không bao giờ trả mã voucher đầy đủ.
   */
  async listAdminVoucherRedemptions(
    query: AdminListVoucherRedemptionsQueryDto = {},
    authorizationHeader?: string,
  ): Promise<AdminVoucherRedemptionListResponseDto> {
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 20)));
    const voucherIdFilter =
      typeof query.voucherId === 'string' && query.voucherId.trim().length > 0
        ? this.validateWithdrawalUuid(query.voucherId)
        : undefined;
    const userIdFilter =
      query.userId !== undefined && Number(query.userId) > 0
        ? Number(query.userId)
        : undefined;
    const statusFilter =
      typeof query.status === 'string' &&
      (VOUCHER_REDEMPTION_STATUSES as readonly string[]).includes(
        query.status.trim().toUpperCase(),
      )
        ? (query.status.trim().toUpperCase() as VoucherRedemptionStatus)
        : undefined;
    const searchFilter =
      typeof query.search === 'string' && query.search.trim().length > 0
        ? query.search.trim()
        : undefined;

    const { rows, total } =
      await this.walletRepository.findAdminVoucherRedemptionsPage(
        this.dataSource.manager,
        {
          page,
          limit,
          voucherId: voucherIdFilter,
          userId: userIdFilter,
          status: statusFilter,
          search: searchFilter,
        },
      );

    const userMap = await resolveAdminUsersViaHttp(
      this.http,
      rows.map((row) => Number(row.user_id)),
      authorizationHeader,
      this.logger,
      'AdminVoucherRedemptions',
    );

    const items = rows.map((row) => {
      const mapped = this.mapAdminVoucherRedemptionItemDto(row);
      const user = userMap.get(mapped.userId) ?? null;
      return {
        ...mapped,
        user,
        userFullName: user?.fullName ?? null,
        userEmail: user?.email ?? null,
      };
    });
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      items,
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

  private resolveVoucherCodeEncryptionKey(): string {
    const rawKey = (
      process.env.BILLING_VOUCHER_ENCRYPTION_KEY ??
      process.env.BILLING_BANK_ACCOUNT_ENCRYPTION_KEY ??
      process.env.BILLING_MANDATE_ENCRYPTION_KEY ??
      ''
    ).trim();

    if (rawKey.length >= 32) {
      return rawKey;
    }

    return this.resolveBankAccountEncryptionKey();
  }

  private computeVoucherCodeFingerprint(
    normalizedCode: string,
    encryptionKey: string,
  ): string {
    return createHmac('sha256', `billing-voucher-code-hmac:v1:${encryptionKey}`)
      .update(normalizedCode, 'utf8')
      .digest('hex');
  }

  private maskVoucherCode(normalizedCode: string): {
    maskedCode: string;
    codeLast4: string;
  } {
    const clean = normalizedCode.replace(/[^A-Z0-9]/g, '');
    const codeLast4 = (clean.length >= 4 ? clean : normalizedCode).slice(-4);
    return {
      maskedCode: `********${codeLast4}`,
      codeLast4,
    };
  }

  private mapAdminVoucherPoolCodeItemDto(
    row: VoucherCodeRow,
    redemption: VoucherRedemptionRow | null,
    encryptionKey: string,
  ): AdminVoucherPoolCodeItemDto {
    const rawMasked = String(row.masked_code ?? '********0000');
    const maskedCode = /^\*{4,24}[A-Z0-9]{2,6}$/.test(rawMasked)
      ? rawMasked
      : `********${rawMasked.slice(-4)}`;

    let plainCode = maskedCode;
    if (
      typeof row.code_encrypted === 'string' &&
      isEncryptedMandateSecret(row.code_encrypted)
    ) {
      try {
        plainCode = decryptMandateSecret(row.code_encrypted, encryptionKey);
      } catch {
        plainCode = maskedCode;
      }
    }

    const statusRaw = String(row.status ?? 'AVAILABLE').toUpperCase();
    let status: VoucherPoolCodeStatus = (
      VOUCHER_POOL_CODE_STATUSES as readonly string[]
    ).includes(statusRaw)
      ? (statusRaw as VoucherPoolCodeStatus)
      : 'AVAILABLE';
    if (status === 'ISSUED' && redemption?.status === 'USED') {
      status = 'REDEEMED';
    }

    const redeemedDate = row.redeemed_at ?? redemption?.used_at ?? null;
    const issuedToUserId =
      row.issued_to_user_id !== null && row.issued_to_user_id !== undefined
        ? Number(row.issued_to_user_id)
        : redemption?.user_id !== undefined && redemption?.user_id !== null
          ? Number(redemption.user_id)
          : null;

    return {
      id: row.id,
      code: plainCode,
      maskedCode,
      status,
      isUsed: status === 'ISSUED' || status === 'REDEEMED',
      sourceBatchRef: row.source_batch_ref ?? null,
      issuedToUserId,
      issuedAt: row.issued_at ? new Date(row.issued_at).toISOString() : null,
      redeemedAt: redeemedDate ? new Date(redeemedDate).toISOString() : null,
      channel: redemption?.channel ?? null,
      orderOrUsageRef: redemption?.order_or_usage_ref ?? null,
      createdAt: row.created_at
        ? new Date(row.created_at).toISOString()
        : new Date().toISOString(),
    };
  }

  private extractVoucherCodePolicy(rawConditions: unknown): {
    policy: {
      codeMode: VoucherCodeMode;
      singleCodeEncrypted: string | null;
      singleCodeMasked: string | null;
      singleCodeLast4: string | null;
      singleCodeFingerprint: string | null;
    };
    cleanConditions: Record<string, unknown>;
  } {
    const cleanConditions: Record<string, unknown> =
      rawConditions &&
      typeof rawConditions === 'object' &&
      !Array.isArray(rawConditions)
        ? { ...(rawConditions as Record<string, unknown>) }
        : {};

    const rawPolicy = cleanConditions.__voucherCodePolicy;
    delete cleanConditions.__voucherCodePolicy;

    if (
      rawPolicy &&
      typeof rawPolicy === 'object' &&
      !Array.isArray(rawPolicy)
    ) {
      const rec = rawPolicy as Record<string, unknown>;
      const modeRaw = String(rec.codeMode ?? 'MULTI_CODE').toUpperCase();
      const singleCodeEncrypted =
        typeof rec.singleCodeEncrypted === 'string' &&
        rec.singleCodeEncrypted.trim().length > 0
          ? rec.singleCodeEncrypted.trim()
          : null;
      if (modeRaw === 'SINGLE_CODE' && singleCodeEncrypted) {
        return {
          policy: {
            codeMode: 'SINGLE_CODE',
            singleCodeEncrypted,
            singleCodeMasked:
              typeof rec.singleCodeMasked === 'string'
                ? rec.singleCodeMasked
                : null,
            singleCodeLast4:
              typeof rec.singleCodeLast4 === 'string'
                ? rec.singleCodeLast4
                : null,
            singleCodeFingerprint:
              typeof rec.singleCodeFingerprint === 'string'
                ? rec.singleCodeFingerprint
                : null,
          },
          cleanConditions,
        };
      }
    }

    return {
      policy: {
        codeMode: 'MULTI_CODE',
        singleCodeEncrypted: null,
        singleCodeMasked: null,
        singleCodeLast4: null,
        singleCodeFingerprint: null,
      },
      cleanConditions,
    };
  }

  private embedVoucherCodePolicy(
    cleanConditions: Record<string, unknown>,
    policy: {
      codeMode: VoucherCodeMode;
      singleCodeEncrypted: string | null;
      singleCodeMasked: string | null;
      singleCodeLast4: string | null;
      singleCodeFingerprint: string | null;
    },
  ): Record<string, unknown> {
    const sanitized = { ...cleanConditions };
    delete sanitized.__voucherCodePolicy;

    if (policy.codeMode !== 'SINGLE_CODE' || !policy.singleCodeEncrypted) {
      return sanitized;
    }

    return {
      ...sanitized,
      __voucherCodePolicy: {
        codeMode: 'SINGLE_CODE',
        singleCodeEncrypted: policy.singleCodeEncrypted,
        singleCodeMasked: policy.singleCodeMasked,
        singleCodeLast4: policy.singleCodeLast4,
        singleCodeFingerprint: policy.singleCodeFingerprint,
      },
    };
  }

  private validateAndPrepareSingleVoucherCode(
    rawSingleCode: string | undefined,
    encryptionKey: string,
  ): {
    normalizedCode: string;
    codeFingerprint: string;
    codeEncrypted: string;
    maskedCode: string;
    codeLast4: string;
  } {
    const cleaned =
      typeof rawSingleCode === 'string'
        ? rawSingleCode.trim().toUpperCase()
        : '';
    if (cleaned.length === 0) {
      throw new BadRequestException({
        errorCode: 'VOUCHER_SINGLE_CODE_REQUIRED',
        message:
          'Bắt buộc cung cấp mã ưu đãi dùng chung (singleCode) khi chọn chế độ 1 mã duy nhất.',
      });
    }

    const forbiddenFakePatterns =
      /^(TEST|FAKE|DUMMY|SAMPLE|PLACEHOLDER|MOCK|0+|1+|A+)([-_]?[0-9A-Z]*)?$/i;
    const validCodePattern = /^[A-Z0-9][A-Z0-9_-]{4,62}[A-Z0-9]$/;
    if (
      !validCodePattern.test(cleaned) ||
      forbiddenFakePatterns.test(cleaned)
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_VOUCHER_CODE_FORMAT',
        message:
          'Mã ưu đãi dùng chung không đúng định dạng hoặc là mã giả/placeholder không hợp lệ (6..64 ký tự chữ/số/gạch ngang).',
      });
    }

    const codeFingerprint = this.computeVoucherCodeFingerprint(
      cleaned,
      encryptionKey,
    );
    const codeEncrypted = encryptMandateSecret(cleaned, encryptionKey);
    const { maskedCode, codeLast4 } = this.maskVoucherCode(cleaned);

    return {
      normalizedCode: cleaned,
      codeFingerprint,
      codeEncrypted,
      maskedCode,
      codeLast4,
    };
  }

  private sanitizePrefixForAutoGeneration(rawPrefix: string): string {
    const upper = rawPrefix
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .replace(/^[-_]+|[-_]+$/g, '')
      .slice(0, 24);
    return upper.length >= 2 ? upper : 'GMV';
  }

  private generateOneFormattedVoucherCode(safePrefix: string): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = randomBytes(8);
    let part1 = '';
    let part2 = '';
    for (let i = 0; i < 4; i += 1) {
      part1 += alphabet[bytes[i] & 31];
      part2 += alphabet[bytes[i + 4] & 31];
    }
    return `${safePrefix}-${part1}-${part2}`;
  }

  private async generateUniquePoolVoucherCodes(
    manager: EntityManager,
    codePrefix: string,
    count: number,
    encryptionKey: string,
    seenFingerprints: Set<string>,
  ): Promise<
    Array<{
      codeFingerprint: string;
      codeEncrypted: string;
      maskedCode: string;
      codeLast4: string;
    }>
  > {
    const safePrefix = this.sanitizePrefixForAutoGeneration(codePrefix);
    const generated: Array<{
      codeFingerprint: string;
      codeEncrypted: string;
      maskedCode: string;
      codeLast4: string;
    }> = [];

    let safetyAttempts = 0;
    const maxAttempts = count * 20 + 50;

    while (generated.length < count && safetyAttempts < maxAttempts) {
      safetyAttempts += 1;
      const batchNeeded = count - generated.length;
      const candidateBatch: Array<{
        code: string;
        codeFingerprint: string;
      }> = [];

      for (let i = 0; i < batchNeeded; i += 1) {
        const candidateCode = this.generateOneFormattedVoucherCode(safePrefix);
        const fp = this.computeVoucherCodeFingerprint(
          candidateCode,
          encryptionKey,
        );
        if (!seenFingerprints.has(fp)) {
          seenFingerprints.add(fp);
          candidateBatch.push({ code: candidateCode, codeFingerprint: fp });
        }
      }

      if (candidateBatch.length === 0) {
        continue;
      }

      const existingRows =
        await this.walletRepository.findExistingVoucherCodesByFingerprints(
          manager,
          candidateBatch.map((c) => c.codeFingerprint),
        );
      const existingFpSet = new Set(
        existingRows.map((r) => r.code_fingerprint),
      );

      for (const item of candidateBatch) {
        if (!existingFpSet.has(item.codeFingerprint)) {
          const { maskedCode, codeLast4 } = this.maskVoucherCode(item.code);
          generated.push({
            codeFingerprint: item.codeFingerprint,
            codeEncrypted: encryptMandateSecret(item.code, encryptionKey),
            maskedCode,
            codeLast4,
          });
        }
      }
    }

    if (generated.length < count) {
      throw new ConflictException({
        errorCode: 'VOUCHER_AUTO_GENERATE_COLLISION_EXHAUSTED',
        message:
          'Không thể sinh đủ số lượng mã voucher duy nhất; vui lòng thử lại.',
      });
    }

    return generated;
  }

  private async issueSingleCodeRowForRecipient(
    manager: EntityManager,
    voucher: VoucherRow,
    encryptedSingleCode: string,
    userId: number,
    now: Date,
  ): Promise<VoucherCodeRow> {
    const encryptionKey = this.resolveVoucherCodeEncryptionKey();
    const plainSingleCode = decryptMandateSecret(
      encryptedSingleCode,
      encryptionKey,
    )
      .trim()
      .toUpperCase();
    const perIssueFingerprint = this.computeVoucherCodeFingerprint(
      `${plainSingleCode}#SINGLE:${voucher.id}:${randomUUID()}`,
      encryptionKey,
    );
    const { maskedCode, codeLast4 } = this.maskVoucherCode(plainSingleCode);
    const importedByAdminId = Math.max(
      1,
      Number(voucher.created_by_admin_id ?? voucher.updated_by_admin_id ?? 1),
    );

    const createdCode = await this.walletRepository.insertVoucherCode(manager, {
      id: randomUUID(),
      voucherId: voucher.id,
      codeFingerprint: perIssueFingerprint,
      codeEncrypted: encryptMandateSecret(plainSingleCode, encryptionKey),
      maskedCode,
      codeLast4,
      sourceBatchRef: 'SINGLE_CODE',
      importedByAdminId,
      now,
    });

    const issuedCode = await this.walletRepository.markVoucherCodeIssuedCas(
      manager,
      {
        id: createdCode.id,
        expectedVersion: Number(createdCode.version ?? 1),
        userId,
        now,
      },
    );

    if (!issuedCode) {
      throw new ConflictException({
        errorCode: 'VOUCHER_CODE_ISSUE_CONFLICT',
        message:
          'Xung đột cấp phát mã ưu đãi dùng chung; giao dịch đã được hoàn tác nguyên tử.',
      });
    }

    return issuedCode;
  }

  private mapAdminVoucherItemDto(
    row: VoucherRow,
    idempotentReplay: boolean,
    options?: { includeSingleCode?: boolean },
  ): AdminVoucherItemDto {
    const totalQuantity = Number(row.total_quantity ?? 0);
    const availableQuantity = Number(row.available_quantity ?? 0);
    const issuedCount = Number(row.issued_count ?? 0);
    const redeemedCount = Number(row.redeemed_count ?? 0);
    const { policy, cleanConditions } = this.extractVoucherCodePolicy(
      row.conditions,
    );

    const rawAuditTrail = Array.isArray(row.audit_trail) ? row.audit_trail : [];
    const auditTrail: AdminVoucherAuditEntryDto[] = rawAuditTrail
      .filter(
        (entry): entry is Record<string, unknown> =>
          Boolean(entry) && typeof entry === 'object',
      )
      .map((entry) => ({
        action: String(entry.action ?? 'ADMIN_UPDATED_VOUCHER'),
        actorAdminId:
          entry.actorAdminId !== undefined && entry.actorAdminId !== null
            ? Number(entry.actorAdminId)
            : null,
        actorType: String(entry.actorType ?? 'ADMIN'),
        changedFields: Array.isArray(entry.changedFields)
          ? entry.changedFields.map((f) => String(f))
          : [],
        before:
          entry.before &&
          typeof entry.before === 'object' &&
          !Array.isArray(entry.before)
            ? (entry.before as Record<string, unknown>)
            : null,
        after:
          entry.after &&
          typeof entry.after === 'object' &&
          !Array.isArray(entry.after)
            ? (entry.after as Record<string, unknown>)
            : {},
        reason:
          entry.reason !== undefined && entry.reason !== null
            ? String(entry.reason)
            : null,
        at: String(
          entry.at ??
            (row.updated_at
              ? new Date(row.updated_at).toISOString()
              : new Date().toISOString()),
        ),
      }));

    const sourceTypeRaw = String(row.source_type ?? 'INTERNAL').toUpperCase();
    const sourceType: VoucherSourceType = (
      VOUCHER_SOURCE_TYPES as readonly string[]
    ).includes(sourceTypeRaw)
      ? (sourceTypeRaw as VoucherSourceType)
      : 'INTERNAL';

    const statusRaw = String(row.status ?? 'DRAFT').toUpperCase();
    const status: VoucherStatus = (
      VOUCHER_STATUSES as readonly string[]
    ).includes(statusRaw)
      ? (statusRaw as VoucherStatus)
      : 'DRAFT';

    return {
      id: row.id,
      voucherId: row.id,
      codePrefix: row.code_prefix,
      title: row.title,
      description: row.description ?? null,
      sourceType,
      codeMode: policy.codeMode,
      singleCodeMasked: policy.singleCodeMasked,
      ...(options?.includeSingleCode
        ? {
            singleCode:
              policy.codeMode === 'SINGLE_CODE'
                ? this.decryptAdminSingleCode(row.conditions)
                : null,
          }
        : {}),
      partnerName: row.partner_name ?? null,
      partnerLicenseRef: row.partner_license_ref ?? null,
      costCoin: Number(row.cost_coin),
      quantity: totalQuantity,
      totalQuantity,
      availableQuantity,
      issuedCount,
      redeemedCount,
      maxPerUser: Number(row.max_per_user ?? 1),
      validFrom: new Date(row.valid_from).toISOString(),
      validUntil: new Date(row.valid_until).toISOString(),
      benefit:
        row.benefit_snapshot && typeof row.benefit_snapshot === 'object'
          ? { ...row.benefit_snapshot }
          : {},
      conditions: cleanConditions,
      status,
      committedTermsLocked: issuedCount > 0 || redeemedCount > 0,
      version: Number(row.version ?? 1),
      auditTrail,
      idempotentReplay,
      createdAt: row.created_at
        ? new Date(row.created_at).toISOString()
        : new Date().toISOString(),
      updatedAt: row.updated_at
        ? new Date(row.updated_at).toISOString()
        : new Date().toISOString(),
    };
  }

  private mapAdminVoucherRedemptionItemDto(
    row: VoucherRedemptionRow,
  ): AdminVoucherRedemptionItemDto {
    const rawMasked = String(row.masked_code ?? '********0000');
    const maskedCode = /^\*{4,24}[A-Z0-9]{2,6}$/.test(rawMasked)
      ? rawMasked
      : `********${rawMasked.slice(-4)}`;

    const statusRaw = String(row.status ?? 'ISSUED').toUpperCase();
    const status: VoucherRedemptionStatus = (
      VOUCHER_REDEMPTION_STATUSES as readonly string[]
    ).includes(statusRaw)
      ? (statusRaw as VoucherRedemptionStatus)
      : 'ISSUED';

    return {
      id: row.id,
      redemptionId: row.id,
      userVoucherId: row.user_voucher_id,
      voucherId: row.voucher_id,
      voucherCodeId: row.voucher_code_id,
      userId: Number(row.user_id),
      costCoin: Number(row.cost_coin),
      maskedCode,
      voucherTitleSnapshot: row.voucher_title_snapshot,
      benefitSnapshot:
        row.benefit_snapshot && typeof row.benefit_snapshot === 'object'
          ? { ...row.benefit_snapshot }
          : {},
      conditionsSnapshot:
        row.conditions_snapshot && typeof row.conditions_snapshot === 'object'
          ? { ...row.conditions_snapshot }
          : {},
      status,
      channel: row.channel ?? 'WALLET_EXCHANGE',
      orderOrUsageRef: row.order_or_usage_ref ?? null,
      redeemedAt: row.redeemed_at
        ? new Date(row.redeemed_at).toISOString()
        : new Date().toISOString(),
      usedAt: row.used_at ? new Date(row.used_at).toISOString() : null,
      createdAt: row.created_at
        ? new Date(row.created_at).toISOString()
        : new Date().toISOString(),
    };
  }

  /**
   * M10 (P32): Danh sách chương trình voucher đang mở bán (`ACTIVE`), trong thời hạn hiệu lực và còn hàng (`available_quantity > 0`).
   * Tuyệt đối KHÔNG trả về mã voucher đầy đủ hoặc danh sách mã trong kho ở API danh sách công khai.
   */
  async listPublicVouchers(
    query: UserListVouchersQueryDto,
    userId?: number | null,
  ): Promise<PublicVoucherListResponseDto> {
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 20)));
    const sourceTypeFilter =
      typeof query.sourceType === 'string' &&
      (VOUCHER_SOURCE_TYPES as readonly string[]).includes(
        query.sourceType.trim().toUpperCase(),
      )
        ? (query.sourceType.trim().toUpperCase() as VoucherSourceType)
        : undefined;
    const maxCostCoinFilter =
      query.maxCostCoin !== undefined && Number(query.maxCostCoin) > 0
        ? Number(query.maxCostCoin)
        : undefined;
    const searchFilter =
      typeof query.search === 'string' && query.search.trim().length > 0
        ? query.search.trim()
        : undefined;
    const now = new Date();

    const { rows, total } =
      await this.walletRepository.findPublicActiveVouchersPage(
        this.dataSource.manager,
        {
          page,
          limit,
          sourceType: sourceTypeFilter,
          maxCostCoin: maxCostCoinFilter,
          search: searchFilter,
          includeOutOfStock: Boolean(query.includeOutOfStock),
          now,
        },
      );

    const items: PublicVoucherItemDto[] = [];
    for (const row of rows) {
      let myRedeemedCount: number | undefined;
      if (userId && Number.isInteger(userId) && userId > 0) {
        myRedeemedCount =
          await this.walletRepository.countUserVouchersForCampaign(
            this.dataSource.manager,
            userId,
            row.id,
          );
      }
      items.push(this.mapPublicVoucherItemDto(row, now, myRedeemedCount));
    }

    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      items,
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
   * M10 (P32): Xem chi tiết chương trình voucher hoặc voucher đã đổi (`GET /api/v1/vouchers/:id`).
   * - Khi `:id` là ID của `user_voucher` hoặc truyền `userVoucherId` / `revealCode=true`, bắt buộc kiểm tra quyền sở hữu (`user_id === userId`).
   * - Nếu người dùng khác cố tình truy cập hoặc giải mã mã voucher không thuộc sở hữu của mình -> từ chối `403 FORBIDDEN_VOUCHER_CODE_ACCESS`.
   * - Ở chế độ xem chương trình công khai, tuyệt đối KHÔNG trả mã voucher đầy đủ.
   */
  async getVoucherDetail(
    userId: number | null,
    idOrUserVoucherId: string,
    query?: UserGetVoucherDetailQueryDto,
  ): Promise<PublicVoucherItemDto | UserOwnedVoucherItemDto> {
    const normalizedId = String(idOrUserVoucherId ?? '').trim();
    if (!UUID_V4_OR_GENERIC_PATTERN.test(normalizedId)) {
      throw new BadRequestException({
        errorCode: 'INVALID_VOUCHER_ID',
        message: 'voucherId không đúng định dạng UUID.',
      });
    }

    const manager = this.dataSource.manager;
    const now = new Date();
    const explicitUserVoucherId =
      typeof query?.userVoucherId === 'string' &&
      query.userVoucherId.trim().length > 0
        ? query.userVoucherId.trim()
        : null;

    if (
      explicitUserVoucherId &&
      !UUID_V4_OR_GENERIC_PATTERN.test(explicitUserVoucherId)
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_VOUCHER_ID',
        message: 'userVoucherId không đúng định dạng UUID.',
      });
    }

    // 1. Nếu truyền explicitUserVoucherId hoặc :id khớp với một bản ghi user_voucher
    const directUserVoucher = await this.walletRepository.findUserVoucherById(
      manager,
      explicitUserVoucherId ?? normalizedId,
    );

    if (directUserVoucher) {
      if (!userId || Number(directUserVoucher.user_id) !== Number(userId)) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_VOUCHER_CODE_ACCESS',
          message:
            'Không được phép xem hoặc giải mã mã voucher thuộc quyền sở hữu của người dùng khác.',
        });
      }
      return this.mapUserOwnedVoucherItemDto(
        manager,
        directUserVoucher,
        Boolean(query?.revealCode),
        false,
      );
    }

    if (explicitUserVoucherId) {
      throw new NotFoundException({
        errorCode: 'USER_VOUCHER_NOT_FOUND',
        message: 'Không tìm thấy voucher đã đổi của người dùng.',
      });
    }

    // 2. Tra cứu chương trình voucher theo :id
    const voucher = await this.walletRepository.findVoucherById(
      manager,
      normalizedId,
    );
    if (!voucher) {
      throw new NotFoundException({
        errorCode: 'VOUCHER_NOT_FOUND',
        message: 'Không tìm thấy chương trình voucher.',
      });
    }

    if (query?.revealCode === true) {
      if (!userId) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_VOUCHER_CODE_ACCESS',
          message:
            'Cần xác thực chính chủ sở hữu để giải mã mã voucher đã đổi.',
        });
      }
      const ownedRows =
        await this.walletRepository.findUserVouchersByUserAndVoucher(
          manager,
          userId,
          voucher.id,
        );
      if (ownedRows.length === 0) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_VOUCHER_CODE_ACCESS',
          message:
            'Bạn chưa sở hữu mã voucher nào thuộc chương trình này nên không được phép xem mã đầy đủ.',
        });
      }
      const [myVoucherDto, myRedeemedCount] = await Promise.all([
        this.mapUserOwnedVoucherItemDto(manager, ownedRows[0], true, false),
        this.walletRepository.countUserVouchersForCampaign(
          manager,
          userId,
          voucher.id,
        ),
      ]);
      return this.mapPublicVoucherItemDto(
        voucher,
        now,
        myRedeemedCount,
        myVoucherDto,
      );
    }

    let myRedeemedCount: number | undefined;
    if (userId && Number.isInteger(userId) && userId > 0) {
      myRedeemedCount =
        await this.walletRepository.countUserVouchersForCampaign(
          manager,
          userId,
          voucher.id,
        );
    }

    return this.mapPublicVoucherItemDto(voucher, now, myRedeemedCount);
  }

  /**
   * M10 (P32): Đổi voucher bằng Gift Coin nguyên tử (`POST /api/v1/vouchers/:id/redeem`).
   * - Nhận `Idempotency-Key` (header hoặc body) chống trừ Coin đúp khi mạng lỗi/retry.
   * - Khóa `user_wallet` (`FOR UPDATE`), `voucher` (`FOR UPDATE`) và 1 `voucher_code` đang `AVAILABLE` (`FOR UPDATE`).
   * - Kiểm tra `ACTIVE`, thời hạn hiệu lực (`valid_from <= now < valid_until`), tồn kho (`available_quantity > 0`),
   *   hạn mức `max_per_user` (chỉ tính lượt đổi bằng xu `WALLET_EXCHANGE`, không tính voucher trúng thưởng Vòng quay may mắn `LUCKY_SPIN`), và số dư Coin khả dụng (`availableCoin >= costCoin`).
   * - Thực hiện trong 1 DB transaction duy nhất: trừ Coin (`VOUCHER_REDEEM`) + đánh dấu `voucher_code = 'ISSUED'`
   *   + giảm `voucher.available_quantity` + tạo `user_voucher` và `voucher_redemption`.
   * - Nếu bất kỳ bước nào lỗi -> rollback toàn bộ (không mất Coin, không hỏng tồn kho, không oversell).
   */
  async redeemVoucher(
    userId: number,
    voucherId: string,
    dto?: UserRedeemVoucherDto,
    headerIdempotencyKey?: string,
  ): Promise<UserRedeemVoucherResponseDto> {
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId không hợp lệ.',
      });
    }

    if (
      dto?.userId !== undefined &&
      dto.userId !== null &&
      Number(dto.userId) !== Number(userId)
    ) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_CROSS_USER_ACCESS',
        message: 'Không được phép đổi voucher thay cho người dùng khác.',
      });
    }

    const normalizedVoucherId = String(voucherId ?? '')
      .trim()
      .toLowerCase();
    if (!UUID_V4_OR_GENERIC_PATTERN.test(normalizedVoucherId)) {
      throw new BadRequestException({
        errorCode: 'INVALID_VOUCHER_ID',
        message: 'voucherId không đúng định dạng UUID.',
      });
    }

    const rawIdempotencyKey = (
      headerIdempotencyKey ??
      dto?.idempotencyKey ??
      ''
    ).trim();
    if (rawIdempotencyKey.length > 160) {
      throw new BadRequestException({
        errorCode: 'INVALID_IDEMPOTENCY_KEY',
        message: 'Idempotency-Key không được vượt quá 160 ký tự.',
      });
    }

    const scopedIdempotencyKey =
      rawIdempotencyKey.length > 0
        ? `voucher-redeem:u${userId}:${rawIdempotencyKey}`
        : null;

    return this.inTransaction(async (manager) => {
      // 1. Khóa ví user trước để tuần tự hóa các giao dịch của cùng 1 user
      await this.coinLedger.lockWallet(manager, userId);

      // 2. Kiểm tra Idempotent Replay nếu có Idempotency-Key
      if (scopedIdempotencyKey) {
        const existingUserVoucher =
          await this.walletRepository.findUserVoucherByIdempotencyKey(
            manager,
            userId,
            scopedIdempotencyKey,
          );
        if (existingUserVoucher) {
          if (
            existingUserVoucher.voucher_id.toLowerCase() !== normalizedVoucherId
          ) {
            throw new ConflictException({
              errorCode: 'IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
              message:
                'Idempotency-Key đã được sử dụng cho một chương trình voucher khác.',
            });
          }
          return this.buildRedeemVoucherResponse(
            manager,
            userId,
            existingUserVoucher,
            true,
          );
        }
      }

      // 3. Khóa chương trình voucher (FOR UPDATE) chống oversell khi nhiều user cùng đổi mã cuối cùng
      const voucher = await this.walletRepository.findVoucherByIdForUpdate(
        manager,
        normalizedVoucherId,
      );
      if (!voucher) {
        throw new NotFoundException({
          errorCode: 'VOUCHER_NOT_FOUND',
          message: 'Không tìm thấy chương trình voucher.',
        });
      }

      const now = new Date();
      const statusUpper = String(voucher.status ?? '').toUpperCase();
      if (statusUpper !== 'ACTIVE') {
        throw new BadRequestException({
          errorCode: 'VOUCHER_NOT_ACTIVE',
          message:
            'Chương trình voucher hiện không ở trạng thái mở bán (ACTIVE).',
          status: statusUpper,
        });
      }

      const validFrom = new Date(voucher.valid_from);
      const validUntil = new Date(voucher.valid_until);
      if (now.getTime() < validFrom.getTime()) {
        throw new BadRequestException({
          errorCode: 'VOUCHER_NOT_YET_VALID',
          message: 'Chương trình voucher chưa đến thời gian bắt đầu hiệu lực.',
          validFrom: validFrom.toISOString(),
        });
      }
      if (now.getTime() >= validUntil.getTime()) {
        throw new BadRequestException({
          errorCode: 'VOUCHER_EXPIRED',
          message: 'Chương trình voucher đã hết hạn hiệu lực.',
          validUntil: validUntil.toISOString(),
        });
      }

      const availableQuantity = Number(voucher.available_quantity ?? 0);
      if (availableQuantity <= 0) {
        throw new ConflictException({
          errorCode: 'VOUCHER_OUT_OF_STOCK',
          message: 'Chương trình voucher đã hết số lượng mã khả dụng.',
          availableQuantity: 0,
        });
      }

      // 4. Kiểm tra hạn mức max_per_user (chỉ tính lượt đổi bằng xu WALLET_EXCHANGE; voucher trúng vòng quay LUCKY_SPIN không trừ hạn mức đổi xu)
      const maxPerUser = Math.max(1, Number(voucher.max_per_user ?? 1));
      const userRedeemedCount =
        await this.walletRepository.countUserVouchersForCampaign(
          manager,
          userId,
          voucher.id,
        );
      if (userRedeemedCount >= maxPerUser) {
        throw new ConflictException({
          errorCode: 'VOUCHER_USER_QUOTA_EXCEEDED',
          message:
            'Bạn đã đạt giới hạn số lượng đổi tối đa cho chương trình voucher này.',
          maxPerUser,
          userRedeemedCount,
        });
      }

      const { policy: voucherPolicy, cleanConditions: committedConditions } =
        this.extractVoucherCodePolicy(voucher.conditions);
      const isSingleCodeMode =
        voucherPolicy.codeMode === 'SINGLE_CODE' &&
        Boolean(voucherPolicy.singleCodeEncrypted);

      // 5. Khóa 1 mã voucher đang AVAILABLE (FOR UPDATE) khi chương trình thuộc chế độ MULTI_CODE
      const lockedCode = isSingleCodeMode
        ? null
        : await this.walletRepository.lockNextAvailableVoucherCodeForUpdate(
            manager,
            voucher.id,
          );
      if (!isSingleCodeMode && !lockedCode) {
        throw new ConflictException({
          errorCode: 'VOUCHER_OUT_OF_STOCK',
          message: 'Kho mã voucher khả dụng của chương trình đã hết.',
          availableQuantity: 0,
        });
      }

      // 6. Trừ Gift Coin qua CoinLedgerService (kiểm tra availableCoin >= costCoin, cấm âm ví)
      const costCoin = Math.max(1, Number(voucher.cost_coin));
      const operationKey =
        scopedIdempotencyKey ??
        `voucher-redeem:u${userId}:${voucher.id}:${randomUUID()}`;

      const debitLedger = await this.coinLedger.applyCoinChange(manager, {
        userId,
        amount: -costCoin,
        reasonCode: REASON_VOUCHER_REDEEM,
        refType: 'VOUCHER_REDEEM',
        refId: voucher.id,
        idempotencyKey: `${operationKey}:debit`,
        description: `Đổi voucher: ${voucher.title} (${voucher.code_prefix})`,
      });
      const debitLedgerId = String(debitLedger.ledgerId);

      // Cờ kiểm thử mô phỏng lỗi phát hành sau bước trừ Coin (bị vô hiệu hóa tuyệt đối trên Production)
      const isProductionEnv =
        this.configService?.get('app', { infer: true })?.isProduction ??
        process.env.NODE_ENV === 'production';
      if (!isProductionEnv && dto?.simulateIssueFailure === true) {
        throw new ConflictException({
          errorCode: 'VOUCHER_ISSUE_ATOMIC_FAILURE',
          message:
            'Lỗi phát hành mã voucher sau bước trừ Coin; toàn bộ giao dịch đã được rollback nguyên tử.',
        });
      }

      // 7. Cấp phát bản ghi voucher_code -> ISSUED kèm CAS version
      const issuedCode =
        isSingleCodeMode && voucherPolicy.singleCodeEncrypted
          ? await this.issueSingleCodeRowForRecipient(
              manager,
              voucher,
              voucherPolicy.singleCodeEncrypted,
              userId,
              now,
            )
          : lockedCode
            ? await this.walletRepository.markVoucherCodeIssuedCas(manager, {
                id: lockedCode.id,
                expectedVersion: Number(lockedCode.version ?? 1),
                userId,
                now,
              })
            : null;
      if (!issuedCode) {
        throw new ConflictException({
          errorCode: 'VOUCHER_CODE_ISSUE_CONFLICT',
          message:
            'Xung đột cấp phát mã voucher; giao dịch đã được hoàn tác nguyên tử.',
        });
      }

      // 8. Giảm available_quantity và tăng issued_count kèm CAS version & available_quantity > 0
      const updatedVoucher =
        await this.walletRepository.decrementVoucherAvailableStockCas(manager, {
          id: voucher.id,
          expectedVersion: Number(voucher.version ?? 1),
          now,
        });
      if (!updatedVoucher) {
        throw new ConflictException({
          errorCode: 'VOUCHER_OUT_OF_STOCK',
          message:
            'Không thể trừ tồn kho voucher do đã hết hàng; giao dịch đã được hoàn tác nguyên tử.',
        });
      }

      // 9. Tạo bản ghi user_voucher và voucher_redemption trong cùng transaction
      const committedBenefit =
        voucher.benefit_snapshot && typeof voucher.benefit_snapshot === 'object'
          ? { ...voucher.benefit_snapshot }
          : {};

      const insertedUserVoucher = await this.walletRepository.insertUserVoucher(
        manager,
        {
          id: randomUUID(),
          userId,
          voucherId: voucher.id,
          voucherCodeId: issuedCode.id,
          costCoinPaid: costCoin,
          debitLedgerId,
          maskedCode: issuedCode.masked_code,
          committedTitle: voucher.title,
          committedBenefit,
          committedConditions,
          validFrom,
          validUntil,
          status: 'ISSUED',
          idempotencyKey: scopedIdempotencyKey,
          now,
        },
      );

      await this.walletRepository.insertVoucherRedemption(manager, {
        id: randomUUID(),
        userVoucherId: insertedUserVoucher.id,
        voucherId: voucher.id,
        voucherCodeId: issuedCode.id,
        userId,
        costCoin,
        debitLedgerId,
        maskedCode: issuedCode.masked_code,
        voucherTitleSnapshot: voucher.title,
        benefitSnapshot: committedBenefit,
        conditionsSnapshot: committedConditions,
        status: 'ISSUED',
        channel: 'WALLET_EXCHANGE',
        orderOrUsageRef: null,
        idempotencyKey: scopedIdempotencyKey
          ? `${scopedIdempotencyKey}:redemption`
          : null,
        auditMetadata: {
          codePrefix: voucher.code_prefix,
          sourceType: voucher.source_type,
        },
        now,
      });

      return this.buildRedeemVoucherResponse(
        manager,
        userId,
        insertedUserVoucher,
        false,
      );
    });
  }

  /**
   * M10 (P32): Danh sách voucher của tôi (`GET /api/v1/vouchers/me`) chỉ trả dữ liệu của chính chủ (`userId`).
   * Mặc định chỉ trả `maskedCode` (`********1B2C`); chỉ khi chính chủ truyền `revealCode=true` mới giải mã mã gốc.
   */
  async listMyVouchers(
    userId: number,
    query: UserListMyVouchersQueryDto,
  ): Promise<UserMyVoucherListResponseDto> {
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_USER_ID',
        message: 'userId không hợp lệ.',
      });
    }

    if (
      query.userId !== undefined &&
      query.userId !== null &&
      Number(query.userId) !== Number(userId)
    ) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_CROSS_USER_ACCESS',
        message:
          'Không được phép truy vấn danh sách voucher của người dùng khác.',
      });
    }

    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 20)));
    const statusFilter =
      typeof query.status === 'string' &&
      (USER_VOUCHER_STATUSES as readonly string[]).includes(
        query.status.trim().toUpperCase(),
      )
        ? (query.status.trim().toUpperCase() as UserVoucherStatus)
        : undefined;
    const channelFilter =
      typeof query.channel === 'string' &&
      (USER_VOUCHER_CHANNELS as readonly string[]).includes(
        query.channel.trim().toUpperCase(),
      )
        ? (query.channel.trim().toUpperCase() as UserVoucherChannel)
        : undefined;
    const searchFilter =
      typeof query.search === 'string' && query.search.trim().length > 0
        ? query.search.trim()
        : undefined;

    let voucherIdFilter: string | undefined;
    if (
      typeof query.voucherId === 'string' &&
      query.voucherId.trim().length > 0
    ) {
      voucherIdFilter = query.voucherId.trim();
      if (!UUID_V4_OR_GENERIC_PATTERN.test(voucherIdFilter)) {
        throw new BadRequestException({
          errorCode: 'INVALID_VOUCHER_ID',
          message: 'voucherId lọc không đúng định dạng UUID.',
        });
      }
    }

    const manager = this.dataSource.manager;
    const now = new Date();
    const [{ rows, total }, summary] = await Promise.all([
      this.walletRepository.findOwnerUserVouchersPage(manager, {
        userId,
        page,
        limit,
        status: statusFilter,
        voucherId: voucherIdFilter,
        channel: channelFilter,
        search: searchFilter,
        now,
      }),
      this.walletRepository.getOwnerUserVoucherSummary(manager, userId, now),
    ]);

    const revealCode = Boolean(query.revealCode);
    const items: UserOwnedVoucherItemDto[] = [];
    for (const row of rows) {
      items.push(
        await this.mapUserOwnedVoucherItemDto(manager, row, revealCode, false),
      );
    }

    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      userId,
      items,
      meta: {
        page,
        limit,
        total,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1 && totalPages > 0,
      },
      summary,
    };
  }

  /**
   * M10 (P21 + P32): Cấp phát phần thưởng `rewardType = 'VOUCHER'` từ Vòng quay may mắn nguyên tử
   * trong cùng DB transaction với lượt quay (không trừ thêm Coin vì là phần thưởng vòng quay, `costCoinPaid = 0`, `channel = 'LUCKY_SPIN'`).
   */
  private async issueLuckySpinVoucherRewardAtomically(
    manager: EntityManager,
    input: {
      userId: number;
      slot: ResolvedLuckySpinSlot;
      spinOperationKey: string;
      lockedVoucher: VoucherRow | null;
    },
  ): Promise<LuckySpinVoucherRewardDto> {
    const campaignCode = (
      input.slot.voucherId ??
      input.slot.voucherCampaignCode ??
      ''
    ).trim();
    const voucher =
      input.lockedVoucher ??
      (campaignCode.length > 0
        ? await this.walletRepository.findVoucherByCampaignCodeOrIdForUpdate(
            manager,
            campaignCode,
          )
        : null);

    if (!voucher) {
      throw new UnprocessableEntityException({
        errorCode: 'VOUCHER_REWARD_MODULE_NOT_READY',
        message:
          'Không tìm thấy chương trình voucher tương ứng cho ô thưởng Vòng quay may mắn; lượt quay chưa bị trừ lượt hay trừ Coin.',
      });
    }

    const now = new Date();
    const statusUpper = String(voucher.status ?? '').toUpperCase();
    const validFrom = new Date(voucher.valid_from);
    const validUntil = new Date(voucher.valid_until);
    if (
      statusUpper !== 'ACTIVE' ||
      now.getTime() < validFrom.getTime() ||
      now.getTime() >= validUntil.getTime()
    ) {
      throw new ConflictException({
        errorCode: 'VOUCHER_NOT_ACTIVE',
        message:
          'Chương trình voucher của ô thưởng hiện không còn trong thời hạn mở phát hành; giao dịch lượt quay đã được hoàn tác.',
      });
    }

    if (Number(voucher.available_quantity ?? 0) <= 0) {
      throw new ConflictException({
        errorCode: 'VOUCHER_OUT_OF_STOCK',
        message:
          'Chương trình voucher của ô thưởng đã hết mã khả dụng; giao dịch lượt quay đã được hoàn tác.',
      });
    }

    const { policy: spinVoucherPolicy, cleanConditions: committedConditions } =
      this.extractVoucherCodePolicy(voucher.conditions);
    const isSingleCodeSpin =
      spinVoucherPolicy.codeMode === 'SINGLE_CODE' &&
      Boolean(spinVoucherPolicy.singleCodeEncrypted);

    let issuedCode: VoucherCodeRow | null = null;
    if (isSingleCodeSpin && spinVoucherPolicy.singleCodeEncrypted) {
      issuedCode = await this.issueSingleCodeRowForRecipient(
        manager,
        voucher,
        spinVoucherPolicy.singleCodeEncrypted,
        input.userId,
        now,
      );
    } else {
      const lockedCode =
        await this.walletRepository.lockNextAvailableVoucherCodeForUpdate(
          manager,
          voucher.id,
        );
      if (!lockedCode) {
        throw new ConflictException({
          errorCode: 'VOUCHER_OUT_OF_STOCK',
          message:
            'Kho mã voucher của ô thưởng đã hết; giao dịch lượt quay đã được hoàn tác.',
        });
      }

      issuedCode = await this.walletRepository.markVoucherCodeIssuedCas(
        manager,
        {
          id: lockedCode.id,
          expectedVersion: Number(lockedCode.version ?? 1),
          userId: input.userId,
          now,
        },
      );
    }
    if (!issuedCode) {
      throw new ConflictException({
        errorCode: 'VOUCHER_CODE_ISSUE_CONFLICT',
        message: 'Xung đột cấp phát mã voucher từ Vòng quay may mắn.',
      });
    }

    const updatedVoucher =
      await this.walletRepository.decrementVoucherAvailableStockCas(manager, {
        id: voucher.id,
        expectedVersion: Number(voucher.version ?? 1),
        now,
      });
    if (!updatedVoucher) {
      throw new ConflictException({
        errorCode: 'VOUCHER_OUT_OF_STOCK',
        message: 'Không thể trừ tồn kho voucher từ Vòng quay may mắn.',
      });
    }

    const committedBenefit =
      voucher.benefit_snapshot && typeof voucher.benefit_snapshot === 'object'
        ? { ...voucher.benefit_snapshot }
        : {};

    const spinVoucherIdempotencyKey = `spin-voucher:${input.spinOperationKey}`;
    const insertedUserVoucher = await this.walletRepository.insertUserVoucher(
      manager,
      {
        id: randomUUID(),
        userId: input.userId,
        voucherId: voucher.id,
        voucherCodeId: issuedCode.id,
        costCoinPaid: 0,
        debitLedgerId: null,
        maskedCode: issuedCode.masked_code,
        committedTitle: voucher.title,
        committedBenefit,
        committedConditions,
        validFrom,
        validUntil,
        status: 'ISSUED',
        idempotencyKey: spinVoucherIdempotencyKey,
        now,
      },
    );

    const insertedRedemption =
      await this.walletRepository.insertVoucherRedemption(manager, {
        id: randomUUID(),
        userVoucherId: insertedUserVoucher.id,
        voucherId: voucher.id,
        voucherCodeId: issuedCode.id,
        userId: input.userId,
        costCoin: 0,
        debitLedgerId: null,
        maskedCode: issuedCode.masked_code,
        voucherTitleSnapshot: voucher.title,
        benefitSnapshot: committedBenefit,
        conditionsSnapshot: committedConditions,
        status: 'ISSUED',
        channel: 'LUCKY_SPIN',
        orderOrUsageRef: `spin-slot:${input.slot.slotId}`,
        idempotencyKey: `${spinVoucherIdempotencyKey}:redemption`,
        auditMetadata: {
          slotId: input.slot.slotId,
          slotName: input.slot.name,
          codePrefix: voucher.code_prefix,
        },
        now,
      });

    return {
      userVoucherId: insertedUserVoucher.id,
      redemptionId: insertedRedemption.id,
      voucherId: voucher.id,
      codePrefix: voucher.code_prefix,
      title: voucher.title,
      maskedCode: issuedCode.masked_code,
      validUntil: validUntil.toISOString(),
    };
  }

  private async buildRedeemVoucherResponse(
    manager: EntityManager,
    userId: number,
    userVoucher: UserVoucherRow,
    idempotentReplay: boolean,
  ): Promise<UserRedeemVoucherResponseDto> {
    const [ownedItem, wallet, voucher, userRedeemedCount] = await Promise.all([
      this.mapUserOwnedVoucherItemDto(
        manager,
        userVoucher,
        false,
        idempotentReplay,
      ),
      this.walletRepository.findWallet(manager, userId),
      this.walletRepository.findVoucherById(manager, userVoucher.voucher_id),
      this.walletRepository.countUserVouchersForCampaign(
        manager,
        userId,
        userVoucher.voucher_id,
      ),
    ]);

    const maxPerUser = Math.max(1, Number(voucher?.max_per_user ?? 1));
    const remainingUserQuota = Math.max(0, maxPerUser - userRedeemedCount);

    return {
      ...ownedItem,
      walletBalance: {
        availableCoin: wallet?.availableCoin ?? 0,
        lockedCoin: wallet?.lockedCoin ?? 0,
        totalCoin: wallet?.totalCoin ?? 0,
      },
      remainingAvailableQuantity: Math.max(
        0,
        Number(voucher?.available_quantity ?? 0),
      ),
      userRedeemedCountForVoucher: userRedeemedCount,
      remainingUserQuota,
    };
  }

  private mapPublicVoucherItemDto(
    row: VoucherRow,
    now: Date,
    myRedeemedCount?: number,
    myVoucher?: UserOwnedVoucherItemDto | null,
  ): PublicVoucherItemDto {
    const availableQuantity = Math.max(0, Number(row.available_quantity ?? 0));
    const totalQuantity = Math.max(0, Number(row.total_quantity ?? 0));
    const maxPerUser = Math.max(1, Number(row.max_per_user ?? 1));
    const validFrom = new Date(row.valid_from);
    const validUntil = new Date(row.valid_until);
    const statusRaw = String(row.status ?? 'DRAFT').toUpperCase();
    const status: VoucherStatus = (
      VOUCHER_STATUSES as readonly string[]
    ).includes(statusRaw)
      ? (statusRaw as VoucherStatus)
      : 'DRAFT';

    const sourceTypeRaw = String(row.source_type ?? 'INTERNAL').toUpperCase();
    const sourceType: VoucherSourceType = (
      VOUCHER_SOURCE_TYPES as readonly string[]
    ).includes(sourceTypeRaw)
      ? (sourceTypeRaw as VoucherSourceType)
      : 'INTERNAL';

    const inWindow =
      now.getTime() >= validFrom.getTime() &&
      now.getTime() < validUntil.getTime();
    const inStock = availableQuantity > 0;
    const withinUserQuota =
      myRedeemedCount === undefined || myRedeemedCount < maxPerUser;
    const isRedeemable =
      status === 'ACTIVE' && inWindow && inStock && withinUserQuota;

    const dto: PublicVoucherItemDto = {
      id: row.id,
      voucherId: row.id,
      codePrefix: row.code_prefix,
      title: row.title,
      description: row.description ?? null,
      sourceType,
      partnerName: row.partner_name ?? null,
      costCoin: Number(row.cost_coin),
      availableQuantity,
      totalQuantity,
      maxPerUser,
      validFrom: validFrom.toISOString(),
      validUntil: validUntil.toISOString(),
      benefit:
        row.benefit_snapshot && typeof row.benefit_snapshot === 'object'
          ? { ...row.benefit_snapshot }
          : {},
      conditions: this.extractVoucherCodePolicy(row.conditions).cleanConditions,
      status,
      inStock,
      isRedeemable,
    };

    if (myRedeemedCount !== undefined) {
      dto.myRedeemedCount = myRedeemedCount;
      dto.remainingQuotaForMe = Math.max(0, maxPerUser - myRedeemedCount);
    }
    if (myVoucher !== undefined) {
      dto.myVoucher = myVoucher;
    }

    return dto;
  }

  private async mapUserOwnedVoucherItemDto(
    manager: EntityManager,
    row: UserVoucherRow,
    revealCode: boolean,
    idempotentReplay: boolean,
  ): Promise<UserOwnedVoucherItemDto> {
    const [voucher, redemption] = await Promise.all([
      this.walletRepository.findVoucherById(manager, row.voucher_id),
      this.walletRepository.findVoucherRedemptionByUserVoucherId(
        manager,
        row.id,
      ),
    ]);

    const rawMasked = String(row.masked_code ?? '********0000');
    const maskedCode = /^\*{4,24}[A-Z0-9]{2,6}$/.test(rawMasked)
      ? rawMasked
      : `********${rawMasked.slice(-4)}`;

    const validFrom = new Date(row.valid_from);
    const validUntil = new Date(row.valid_until);
    const now = new Date();

    const statusRaw = String(row.status ?? 'ISSUED').toUpperCase();
    let status: UserVoucherStatus = (
      USER_VOUCHER_STATUSES as readonly string[]
    ).includes(statusRaw)
      ? (statusRaw as UserVoucherStatus)
      : 'ISSUED';
    if (status === 'ISSUED' && now.getTime() >= validUntil.getTime()) {
      status = 'EXPIRED';
    }

    let plainCode: string | null = null;
    let codeRevealed = false;

    if (revealCode && (status === 'ISSUED' || status === 'REDEEMED')) {
      const codeRow = await this.walletRepository.findVoucherCodeById(
        manager,
        row.voucher_code_id,
      );
      if (
        codeRow &&
        Number(codeRow.issued_to_user_id ?? row.user_id) === Number(row.user_id)
      ) {
        const encryptionKey = this.resolveVoucherCodeEncryptionKey();
        plainCode = decryptMandateSecret(codeRow.code_encrypted, encryptionKey);
        codeRevealed = true;
      }
    }

    const sourceTypeRaw = String(
      voucher?.source_type ?? 'INTERNAL',
    ).toUpperCase();
    const sourceType: VoucherSourceType = (
      VOUCHER_SOURCE_TYPES as readonly string[]
    ).includes(sourceTypeRaw)
      ? (sourceTypeRaw as VoucherSourceType)
      : 'INTERNAL';

    const resolvedChannel =
      redemption?.channel && redemption.channel.trim().length > 0
        ? redemption.channel.trim().toUpperCase()
        : Number(row.cost_coin_paid) === 0 &&
            String(row.idempotency_key ?? '').startsWith('spin-voucher:')
          ? 'LUCKY_SPIN'
          : 'WALLET_EXCHANGE';

    return {
      id: row.id,
      userVoucherId: row.id,
      redemptionId: redemption?.id ?? null,
      voucherId: row.voucher_id,
      voucherCodeId: row.voucher_code_id,
      userId: Number(row.user_id),
      codePrefix: voucher?.code_prefix ?? 'GMV',
      title: row.committed_title,
      description: voucher?.description ?? null,
      sourceType,
      partnerName: voucher?.partner_name ?? null,
      costCoinPaid: Number(row.cost_coin_paid),
      debitLedgerId:
        row.debit_ledger_id !== null && row.debit_ledger_id !== undefined
          ? String(row.debit_ledger_id)
          : null,
      maskedCode,
      code: plainCode,
      codeRevealed,
      benefit:
        row.committed_benefit && typeof row.committed_benefit === 'object'
          ? { ...row.committed_benefit }
          : {},
      conditions:
        row.committed_conditions && typeof row.committed_conditions === 'object'
          ? { ...row.committed_conditions }
          : {},
      validFrom: validFrom.toISOString(),
      validUntil: validUntil.toISOString(),
      status,
      channel: resolvedChannel,
      orderOrUsageRef: redemption?.order_or_usage_ref ?? null,
      issuedAt: row.issued_at
        ? new Date(row.issued_at).toISOString()
        : new Date().toISOString(),
      redeemedAt: row.redeemed_at
        ? new Date(row.redeemed_at).toISOString()
        : null,
      idempotentReplay,
    };
  }

  /**
   * M10 (P35): `GET /api/v1/admin/coin-settings`
   * Đọc cấu hình kiếm Gift Coin hợp nhất (Check-in/Streak, Referral, Lucky Spin), phiên bản hiệu lực và lịch sử phiên bản.
   */
  async getAdminCoinSettings(): Promise<AdminCoinSettingsResponseDto> {
    const now = new Date();
    const [effectiveRow, historyRows] = await Promise.all([
      this.walletRepository.findEffectiveCoinSettings(
        this.dataSource.manager,
        now,
      ),
      this.walletRepository.findCoinSettingsHistory(
        this.dataSource.manager,
        25,
      ),
    ]);

    return this.buildAdminCoinSettingsResponse(effectiveRow, historyRows, now);
  }

  /**
   * M10 (P35): `PUT /api/v1/admin/coin-settings`
   * Tạo phiên bản cấu hình kiếm Gift Coin mới (`version + 1`) với khóa lạc quan `expectedVersion`,
   * hỗ trợ đặt lịch `effectiveAt`, kiểm toán bất biến `billing_audit_log`, tuyệt đối không sửa dữ liệu lịch sử.
   */
  async putAdminCoinSettings(
    adminUserId: number,
    dto: PutAdminCoinSettingsDto,
  ): Promise<AdminCoinSettingsResponseDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const expectedVersion = this.requireExpectedVersion(dto.expectedVersion);
    const now = new Date();
    const effectiveAt = this.parseOptionalEffectiveAt(dto.effectiveAt, now);

    if (
      (dto.checkin !== undefined &&
        (typeof dto.checkin !== 'object' ||
          dto.checkin === null ||
          Array.isArray(dto.checkin))) ||
      (dto.referral !== undefined &&
        (typeof dto.referral !== 'object' ||
          dto.referral === null ||
          Array.isArray(dto.referral))) ||
      (dto.luckySpin !== undefined &&
        (typeof dto.luckySpin !== 'object' ||
          dto.luckySpin === null ||
          Array.isArray(dto.luckySpin)))
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_COIN_SETTINGS_BOUNDS',
        message:
          'Các phân vùng checkin, referral và luckySpin nếu truyền vào phải là đối tượng cấu hình hợp lệ.',
      });
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        const latestRow =
          await this.walletRepository.findLatestCoinSettingsForUpdate(manager);
        const currentEffective =
          await this.walletRepository.findEffectiveCoinSettings(manager, now);
        const latestVersion = latestRow ? Number(latestRow.version) : 1;

        if (expectedVersion !== latestVersion) {
          throw new ConflictException({
            errorCode: 'COIN_SETTINGS_VERSION_CONFLICT',
            message: `Phiên bản coin-settings không khớp (hiện tại: v${latestVersion}, yêu cầu: v${expectedVersion}).`,
            currentVersion: latestVersion,
            expectedVersion,
          });
        }

        const base = currentEffective ?? latestRow;
        const pickField = (
          nested: Partial<Record<string, unknown>> | undefined,
          nestedKey: string,
          flatVal: unknown,
          fallbackVal: unknown,
        ): unknown => {
          if (nested && nested[nestedKey] !== undefined) {
            return nested[nestedKey];
          }
          if (flatVal !== undefined) {
            return flatVal;
          }
          return fallbackVal;
        };

        const isBaseAdminEdited =
          base !== null &&
          base.updated_by_admin_id !== null &&
          base.updated_by_admin_id !== undefined;

        const rawCheckinEnabled = pickField(
          dto.checkin,
          'enabled',
          dto.checkinEnabled,
          isBaseAdminEdited && base ? Boolean(base.checkin_enabled) : true,
        );
        const rawCheckinBaseCoins = pickField(
          dto.checkin,
          'baseCoins',
          dto.checkinBaseCoins,
          isBaseAdminEdited && base
            ? Number(base.checkin_base_coins)
            : DEFAULT_CHECKIN_REWARD_POLICY.baseCoins,
        );
        const explicitTierDays = pickField(
          dto.checkin,
          'tierDays',
          dto.checkinTierDays,
          undefined,
        );
        const explicitTierStepCoins = pickField(
          dto.checkin,
          'tierStepCoins',
          dto.checkinTierStepCoins,
          undefined,
        );
        const explicitMilestoneDays = pickField(
          dto.checkin,
          'milestoneStreakDays',
          dto.checkinMilestoneStreakDays,
          undefined,
        );
        const explicitMilestoneCoins = pickField(
          dto.checkin,
          'milestoneCoins',
          dto.checkinMilestoneCoins,
          undefined,
        );
        const rawCheckinMilestoneDays =
          explicitTierDays ??
          explicitMilestoneDays ??
          (isBaseAdminEdited && base
            ? Number(base.checkin_milestone_streak_days)
            : DEFAULT_CHECKIN_REWARD_POLICY.tierDays);
        const rawCheckinScheduleDays = pickField(
          dto.checkin,
          'scheduleDays',
          dto.checkinScheduleDays,
          isBaseAdminEdited && base
            ? Number(base.checkin_schedule_days)
            : DEFAULT_CHECKIN_REWARD_POLICY.scheduleDays,
        );

        const rawReferralEnabled = pickField(
          dto.referral,
          'enabled',
          dto.referralEnabled,
          base ? Boolean(base.referral_enabled) : false,
        );
        const rawReferralStage = pickField(
          dto.referral,
          'eligibleStage',
          dto.referralEligibleStage,
          isBaseAdminEdited && base
            ? String(base.referral_eligible_stage)
            : 'REGISTERED',
        );
        const rawReferrerCoin = pickField(
          dto.referral,
          'referrerRewardCoin',
          dto.referrerRewardCoin,
          base ? Number(base.referral_referrer_reward_coin) : 50,
        );
        const rawRefereeCoin = pickField(
          dto.referral,
          'refereeRewardCoin',
          dto.refereeRewardCoin,
          base ? Number(base.referral_referee_reward_coin) : 20,
        );

        const rawSpinFreeEnabled = pickField(
          dto.luckySpin,
          'freeSpinEnabled',
          dto.luckySpinFreeEnabled,
          base ? Boolean(base.lucky_spin_free_enabled) : true,
        );
        const rawSpinPaidEnabled = pickField(
          dto.luckySpin,
          'paidSpinEnabled',
          dto.luckySpinPaidEnabled,
          base ? Boolean(base.lucky_spin_paid_enabled) : false,
        );
        const rawSpinPaidCost = pickField(
          dto.luckySpin,
          'paidSpinCostCoin',
          dto.luckySpinPaidCostCoin,
          base ? Number(base.lucky_spin_paid_cost_coin) : 20,
        );
        const rawSpinDailyPaidLimit = pickField(
          dto.luckySpin,
          'dailyPaidSpinLimit',
          dto.luckySpinDailyPaidLimit,
          base ? Number(base.lucky_spin_daily_paid_limit) : 10,
        );

        const checkinEnabled = this.requireExactBoolean(
          rawCheckinEnabled,
          'checkin.enabled',
          'INVALID_COIN_SETTINGS_BOUNDS',
        );
        const checkinBaseCoins = this.requireBoundedSafeInteger(
          rawCheckinBaseCoins,
          'checkin.baseCoins',
          1,
          10000,
          'INVALID_COIN_SETTINGS_BOUNDS',
        );
        const checkinMilestoneStreakDays = this.requireBoundedSafeInteger(
          rawCheckinMilestoneDays,
          'checkin.milestoneStreakDays',
          2,
          365,
          'INVALID_COIN_SETTINGS_BOUNDS',
        );
        let checkinMilestoneCoins: number;
        if (explicitTierStepCoins !== undefined) {
          const validatedStepCoins = this.requireBoundedSafeInteger(
            explicitTierStepCoins,
            'checkin.tierStepCoins',
            0,
            50000 - checkinBaseCoins,
            'INVALID_COIN_SETTINGS_BOUNDS',
          );
          checkinMilestoneCoins = checkinBaseCoins + validatedStepCoins;
        } else if (explicitMilestoneCoins !== undefined) {
          checkinMilestoneCoins = this.requireBoundedSafeInteger(
            explicitMilestoneCoins,
            'checkin.milestoneCoins',
            checkinBaseCoins,
            50000,
            'INVALID_COIN_SETTINGS_BOUNDS',
          );
        } else {
          const fallbackStep =
            isBaseAdminEdited && base
              ? Math.max(
                  0,
                  Number(base.checkin_milestone_coins) -
                    Number(base.checkin_base_coins),
                )
              : DEFAULT_CHECKIN_REWARD_POLICY.tierStepCoins;
          checkinMilestoneCoins = Math.min(
            50000,
            checkinBaseCoins + fallbackStep,
          );
        }
        const checkinScheduleDays = this.requireBoundedSafeInteger(
          rawCheckinScheduleDays,
          'checkin.scheduleDays',
          1,
          31,
          'INVALID_COIN_SETTINGS_BOUNDS',
        );

        const referralEnabled = this.requireExactBoolean(
          rawReferralEnabled,
          'referral.enabled',
          'INVALID_COIN_SETTINGS_BOUNDS',
        );
        if (
          typeof rawReferralStage !== 'string' ||
          !(ADMIN_REFERRAL_ELIGIBLE_STAGES as readonly string[]).includes(
            rawReferralStage.trim().toUpperCase(),
          )
        ) {
          throw new UnprocessableEntityException({
            errorCode: 'INVALID_COIN_SETTINGS_BOUNDS',
            message:
              'referral.eligibleStage chỉ chấp nhận REGISTERED, FIRST_QUALIFIED_ACTION hoặc BOTH.',
          });
        }
        const referralEligibleStage = rawReferralStage
          .trim()
          .toUpperCase() as AdminReferralEligibleStage;
        const referralReferrerRewardCoin = this.requireBoundedSafeInteger(
          rawReferrerCoin,
          'referral.referrerRewardCoin',
          0,
          50000,
          'INVALID_COIN_SETTINGS_BOUNDS',
        );
        const referralRefereeRewardCoin = this.requireBoundedSafeInteger(
          rawRefereeCoin,
          'referral.refereeRewardCoin',
          0,
          50000,
          'INVALID_COIN_SETTINGS_BOUNDS',
        );

        const luckySpinFreeEnabled = this.requireExactBoolean(
          rawSpinFreeEnabled,
          'luckySpin.freeSpinEnabled',
          'INVALID_COIN_SETTINGS_BOUNDS',
        );
        const luckySpinPaidEnabled = this.requireExactBoolean(
          rawSpinPaidEnabled,
          'luckySpin.paidSpinEnabled',
          'INVALID_COIN_SETTINGS_BOUNDS',
        );
        const luckySpinPaidCostCoin = this.requireBoundedSafeInteger(
          rawSpinPaidCost,
          'luckySpin.paidSpinCostCoin',
          1,
          50000,
          'INVALID_COIN_SETTINGS_BOUNDS',
        );
        const luckySpinDailyPaidLimit = this.requireBoundedSafeInteger(
          rawSpinDailyPaidLimit,
          'luckySpin.dailyPaidSpinLimit',
          0,
          1000,
          'INVALID_COIN_SETTINGS_BOUNDS',
        );

        const isImmediate = effectiveAt.getTime() <= now.getTime();
        const nextStatus: AdminSettingsVersionStatus = isImmediate
          ? 'ACTIVE'
          : 'SCHEDULED';
        if (isImmediate) {
          await this.walletRepository.archiveActiveCoinSettings(manager, now);
        }

        const nextVersion = latestVersion + 1;
        const normalizedReason =
          typeof dto.changeReason === 'string' &&
          dto.changeReason.trim().length > 0
            ? dto.changeReason.trim()
            : null;
        const auditMetadata: Record<string, unknown> = {
          previousVersion: latestVersion,
          updatedByAdminId: normalizedAdminId,
          updatedAt: now.toISOString(),
          effectiveAt: effectiveAt.toISOString(),
          scheduled: !isImmediate,
          changeReason: normalizedReason,
        };

        const insertedRow =
          await this.walletRepository.insertCoinSettingsVersion(manager, {
            version: nextVersion,
            status: nextStatus,
            checkinEnabled,
            checkinBaseCoins,
            checkinMilestoneStreakDays,
            checkinMilestoneCoins,
            checkinScheduleDays,
            referralEnabled,
            referralEligibleStage,
            referralReferrerRewardCoin,
            referralRefereeRewardCoin,
            luckySpinFreeEnabled,
            luckySpinPaidEnabled,
            luckySpinPaidCostCoin,
            luckySpinDailyPaidLimit,
            effectiveAt,
            updatedByAdminId: normalizedAdminId,
            changeReason: normalizedReason,
            auditMetadata,
            now,
          });

        const beforeMapped = base
          ? (this.mapCoinSettingsVersionDto(
              base,
              now,
              base.id,
            ) as unknown as Record<string, unknown>)
          : null;
        const afterMapped = this.mapCoinSettingsVersionDto(
          insertedRow,
          now,
          isImmediate ? insertedRow.id : base?.id,
        );

        await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
          adminUserId: normalizedAdminId,
          action: 'UPDATE_COIN_SETTINGS',
          entityType: 'COIN_SETTINGS',
          entityId: String(insertedRow.id),
          beforeData: beforeMapped,
          afterData: afterMapped as unknown as Record<string, unknown>,
          metadata: auditMetadata,
          now,
        });

        const referralChanged =
          !base ||
          Boolean(base.referral_enabled) !== referralEnabled ||
          String(base.referral_eligible_stage) !== referralEligibleStage ||
          Number(base.referral_referrer_reward_coin) !==
            referralReferrerRewardCoin ||
          Number(base.referral_referee_reward_coin) !==
            referralRefereeRewardCoin;

        if (referralChanged) {
          await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
            adminUserId: normalizedAdminId,
            action: 'UPDATE_REFERRAL_REWARD_CONFIG',
            entityType: 'REFERRAL_REWARD_CONFIG',
            entityId: `v${nextVersion}`,
            beforeData: base
              ? {
                  enabled: Boolean(base.referral_enabled),
                  eligibleStage: String(base.referral_eligible_stage),
                  referrerRewardCoin: Number(
                    base.referral_referrer_reward_coin,
                  ),
                  refereeRewardCoin: Number(base.referral_referee_reward_coin),
                }
              : null,
            afterData: {
              version: nextVersion,
              enabled: referralEnabled,
              eligibleStage: referralEligibleStage,
              referrerRewardCoin: referralReferrerRewardCoin,
              refereeRewardCoin: referralRefereeRewardCoin,
              effectiveAt: effectiveAt.toISOString(),
            },
            metadata: auditMetadata,
            now,
          });
        }

        const [effectiveAfter, historyAfter] = await Promise.all([
          this.walletRepository.findEffectiveCoinSettings(manager, now),
          this.walletRepository.findCoinSettingsHistory(manager, 25),
        ]);

        return this.buildAdminCoinSettingsResponse(
          effectiveAfter,
          historyAfter,
          now,
        );
      });
    } catch (error: unknown) {
      if (pgErrorCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'COIN_SETTINGS_VERSION_CONFLICT',
          message:
            'Xung đột phiên bản coin-settings do cập nhật đồng thời; vui lòng đọc lại phiên bản mới nhất.',
        });
      }
      throw error;
    }
  }

  /**
   * M10 (P35): `GET /api/v1/admin/coin-conversion-rules`
   * Xem danh sách quy tắc tỷ giá quy đổi Coin sang VNĐ đang hiệu lực, lên lịch và lịch sử phiên bản.
   */
  async listAdminCoinConversionRules(): Promise<AdminCoinConversionRuleListResponseDto> {
    const now = new Date();
    const [windowedRow, fallbackRow, historyRows] = await Promise.all([
      this.walletRepository.findEffectiveCoinConversionRuleAt(
        this.dataSource.manager,
        now,
      ),
      this.walletRepository.findActiveCoinConversionRule(
        this.dataSource.manager,
      ),
      this.walletRepository.findCoinConversionRulesHistory(
        this.dataSource.manager,
        50,
      ),
    ]);

    return this.buildAdminCoinConversionRulesResponse(
      windowedRow ?? fallbackRow,
      historyRows,
      now,
    );
  }

  /**
   * M10 (P35): `POST /api/v1/admin/coin-conversion-rules`
   * Tạo phiên bản quy tắc tỷ giá quy đổi Coin sang VNĐ mới:
   * - Tử số/mẫu số nguyên dương (`vndUnit` / `coinUnit`), nghiêm cấm số thực.
   * - Chế độ làm tròn số nguyên tường minh (`FLOOR` | `HALF_UP` | `CEIL`).
   * - Kiểm tra chống tràn số `BigInt` / `MAX_SAFE_INTEGER` tại `maxCoinAmount`.
   * - Chặn chồng lấn khoảng hiệu lực `[effectiveAt, expiresAt)` (`409 CONVERSION_RULE_EFFECTIVE_INTERVAL_OVERLAP`).
   * - Tuyệt đối không sửa báo giá (`coin_conversion_quote`) hoặc lệnh rút tiền lịch sử.
   */
  async createAdminCoinConversionRule(
    adminUserId: number,
    dto: CreateAdminCoinConversionRuleDto,
  ): Promise<AdminCoinConversionRuleListResponseDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const expectedVersion = this.requireExpectedVersion(dto.expectedVersion);

    const enabled =
      dto.enabled === undefined
        ? true
        : this.requireExactBoolean(
            dto.enabled,
            'enabled',
            'INVALID_CONVERSION_BOUNDS',
          );

    const coinUnitBig = parseExactConversionIntegerBigInt(
      dto.coinUnit,
      'coinUnit',
      'INVALID_CONVERSION_PRECISION',
    );
    const vndUnitBig = parseExactConversionIntegerBigInt(
      dto.vndUnit,
      'vndUnit',
      'INVALID_CONVERSION_PRECISION',
    );
    if (coinUnitBig <= 0n) {
      throw new UnprocessableEntityException({
        errorCode: 'CONVERSION_RULE_ZERO_DENOMINATOR',
        message: 'Mẫu số tỷ giá (coinUnit) phải là số nguyên dương (> 0).',
      });
    }
    if (vndUnitBig <= 0n) {
      throw new UnprocessableEntityException({
        errorCode: 'CONVERSION_RULE_INVALID_NUMERATOR',
        message: 'Tử số tỷ giá (vndUnit) phải là số nguyên dương (> 0).',
      });
    }

    let roundingMode: ConversionRoundingMode = 'FLOOR';
    if (dto.roundingMode !== undefined && dto.roundingMode !== null) {
      if (
        typeof dto.roundingMode !== 'string' ||
        !(CONVERSION_ROUNDING_MODES as readonly string[]).includes(
          dto.roundingMode.trim().toUpperCase(),
        )
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_CONVERSION_ROUNDING_MODE',
          message:
            'roundingMode chỉ chấp nhận một trong các giá trị FLOOR, HALF_UP hoặc CEIL.',
        });
      }
      roundingMode = dto.roundingMode
        .trim()
        .toUpperCase() as ConversionRoundingMode;
    }

    const minCoinBig = parseExactConversionIntegerBigInt(
      dto.minCoinAmount,
      'minCoinAmount',
      'INVALID_CONVERSION_PRECISION',
    );
    const maxCoinBig = parseExactConversionIntegerBigInt(
      dto.maxCoinAmount,
      'maxCoinAmount',
      'INVALID_CONVERSION_PRECISION',
    );
    if (minCoinBig <= 0n || maxCoinBig < minCoinBig) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_CONVERSION_BOUNDS',
        message:
          'minCoinAmount phải > 0 và maxCoinAmount phải lớn hơn hoặc bằng minCoinAmount.',
      });
    }

    const maxProductBig = maxCoinBig * vndUnitBig;
    if (maxProductBig > PG_MAX_BIGINT) {
      throw new UnprocessableEntityException({
        errorCode: 'CONVERSION_RULE_OVERFLOW_RISK',
        message:
          'Tích số maxCoinAmount * vndUnit vượt ngưỡng BIGINT tối đa (overflow risk).',
      });
    }
    const maxGrossBig = applyIntegerBigIntRounding(
      maxProductBig,
      coinUnitBig,
      roundingMode,
    );
    if (maxGrossBig > JS_MAX_SAFE_BIGINT) {
      throw new UnprocessableEntityException({
        errorCode: 'CONVERSION_RULE_OVERFLOW_RISK',
        message:
          'Giá trị VNĐ gộp tại maxCoinAmount vượt ngưỡng số nguyên an toàn MAX_SAFE_INTEGER (overflow risk).',
      });
    }
    if (maxCoinBig > 1_000_000_000n) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_CONVERSION_BOUNDS',
        message: 'maxCoinAmount không được vượt quá 1.000.000.000 Coin.',
      });
    }

    let feeType: ConversionFeeType = 'FLAT';
    if (dto.feeType !== undefined && dto.feeType !== null) {
      if (
        typeof dto.feeType !== 'string' ||
        !(CONVERSION_FEE_TYPES as readonly string[]).includes(
          dto.feeType.trim().toUpperCase(),
        )
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_CONVERSION_FEE_CONFIG',
          message: 'feeType chỉ chấp nhận FLAT, BPS hoặc FLAT_PLUS_BPS.',
        });
      }
      feeType = dto.feeType.trim().toUpperCase() as ConversionFeeType;
    }

    const flatFeeBig =
      dto.flatFeeVnd === undefined
        ? 0n
        : parseExactConversionIntegerBigInt(
            dto.flatFeeVnd,
            'flatFeeVnd',
            'INVALID_CONVERSION_PRECISION',
          );
    const feeBpsBig =
      dto.feeBps === undefined
        ? 0n
        : parseExactConversionIntegerBigInt(
            dto.feeBps,
            'feeBps',
            'INVALID_CONVERSION_PRECISION',
          );
    const minNetBig =
      dto.minNetVnd === undefined
        ? 10000n
        : parseExactConversionIntegerBigInt(
            dto.minNetVnd,
            'minNetVnd',
            'INVALID_CONVERSION_PRECISION',
          );

    if (flatFeeBig < 0n || feeBpsBig < 0n || feeBpsBig > 10000n) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_CONVERSION_FEE_CONFIG',
        message: 'flatFeeVnd >= 0 và feeBps phải nằm trong khoảng 0..10000.',
      });
    }
    if (minNetBig < 0n) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_CONVERSION_BOUNDS',
        message: 'minNetVnd phải lớn hơn hoặc bằng 0.',
      });
    }

    const maxBpsFeeBig = (maxGrossBig * feeBpsBig) / 10000n;
    const maxFeeBig =
      feeType === 'BPS'
        ? maxBpsFeeBig
        : feeType === 'FLAT_PLUS_BPS'
          ? flatFeeBig + maxBpsFeeBig
          : flatFeeBig;
    if (maxFeeBig > JS_MAX_SAFE_BIGINT) {
      throw new UnprocessableEntityException({
        errorCode: 'CONVERSION_RULE_OVERFLOW_RISK',
        message: 'Phí quy đổi tại maxCoinAmount vượt ngưỡng số nguyên an toàn.',
      });
    }
    if (maxGrossBig - maxFeeBig <= 0n || maxGrossBig - maxFeeBig < minNetBig) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_CONVERSION_BOUNDS',
        message:
          'Quy tắc tỷ giá không khả thi: số tiền thực nhận tối đa tại maxCoinAmount nhỏ hơn minNetVnd.',
      });
    }

    const quoteTtlSeconds =
      dto.quoteTtlSeconds === undefined
        ? 300
        : this.requireBoundedSafeInteger(
            dto.quoteTtlSeconds,
            'quoteTtlSeconds',
            30,
            86400,
            'INVALID_CONVERSION_BOUNDS',
          );

    const withdrawablePolicy = this.validateAdminWithdrawablePolicyInput(
      dto.withdrawablePolicyEnabled,
      dto.allowedWithdrawableSources,
      'INVALID_CONVERSION_BOUNDS',
      dto.allowPromoCashout,
    );

    const supersedeOpenEndedActive =
      dto.supersedeOpenEndedActive === undefined
        ? true
        : this.requireExactBoolean(
            dto.supersedeOpenEndedActive,
            'supersedeOpenEndedActive',
            'INVALID_CONVERSION_BOUNDS',
          );

    const now = new Date();
    const explicitEffectiveAtProvided =
      dto.effectiveAt !== undefined && dto.effectiveAt !== null;
    let effectiveAt = this.parseOptionalEffectiveAt(dto.effectiveAt, now);

    let expiresAt: Date | null = null;
    if (dto.expiresAt !== undefined && dto.expiresAt !== null) {
      if (
        typeof dto.expiresAt !== 'string' ||
        dto.expiresAt.trim().length === 0
      ) {
        throw new BadRequestException({
          errorCode: 'INVALID_EXPIRES_AT',
          message:
            'expiresAt phải là chuỗi thời gian ISO-8601 hợp lệ hoặc null.',
        });
      }
      const parsedExpires = new Date(dto.expiresAt.trim());
      if (Number.isNaN(parsedExpires.getTime())) {
        throw new BadRequestException({
          errorCode: 'INVALID_EXPIRES_AT',
          message: 'expiresAt phải là chuỗi thời gian ISO-8601 hợp lệ.',
        });
      }
      expiresAt = parsedExpires;
    }

    if (expiresAt && expiresAt.getTime() <= effectiveAt.getTime()) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_CONVERSION_EFFECTIVE_WINDOW',
        message: 'expiresAt bắt buộc lớn hơn effectiveAt.',
      });
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        const existingRules =
          await this.walletRepository.findAllCoinConversionRulesForUpdate(
            manager,
          );
        const latestVersion = existingRules.reduce(
          (maxVer, row) => Math.max(maxVer, Number(row.version ?? 0)),
          0,
        );
        const expectedLatest = Math.max(1, latestVersion);
        if (expectedVersion !== expectedLatest) {
          throw new ConflictException({
            errorCode: 'CONVERSION_RULE_VERSION_CONFLICT',
            message: `Phiên bản quy tắc tỷ giá không khớp (hiện tại: v${expectedLatest}, yêu cầu: v${expectedVersion}).`,
            currentVersion: expectedLatest,
            expectedVersion,
          });
        }

        const openEndedRulesToClose: Array<{
          id: number;
          nextStatus: string;
        }> = [];

        if (enabled) {
          const activeOrScheduled = existingRules.filter(
            (r) =>
              Boolean(r.enabled) &&
              (r.status === 'ACTIVE' || r.status === 'SCHEDULED'),
          );

          if (!explicitEffectiveAtProvided && supersedeOpenEndedActive) {
            for (const existing of activeOrScheduled) {
              const exStartMs = new Date(existing.effective_at).getTime();
              if (
                existing.expires_at === null &&
                exStartMs === effectiveAt.getTime()
              ) {
                effectiveAt = new Date(exStartMs + 1);
              }
            }
            if (expiresAt && expiresAt.getTime() <= effectiveAt.getTime()) {
              throw new UnprocessableEntityException({
                errorCode: 'INVALID_CONVERSION_EFFECTIVE_WINDOW',
                message: 'expiresAt bắt buộc lớn hơn effectiveAt.',
              });
            }
          }

          const newStartMs = effectiveAt.getTime();
          const newEndMs = expiresAt
            ? expiresAt.getTime()
            : Number.POSITIVE_INFINITY;

          for (const existing of activeOrScheduled) {
            const exStartMs = new Date(existing.effective_at).getTime();
            const exEndMs = existing.expires_at
              ? new Date(existing.expires_at).getTime()
              : Number.POSITIVE_INFINITY;

            const intersects = newStartMs < exEndMs && exStartMs < newEndMs;
            if (!intersects) {
              continue;
            }

            if (
              existing.expires_at === null &&
              supersedeOpenEndedActive &&
              newStartMs > exStartMs
            ) {
              const closedStatus =
                newStartMs <= now.getTime() ? 'ARCHIVED' : existing.status;
              openEndedRulesToClose.push({
                id: Number(existing.id),
                nextStatus: closedStatus,
              });
              continue;
            }

            throw new ConflictException({
              errorCode: 'CONVERSION_RULE_EFFECTIVE_INTERVAL_OVERLAP',
              message: `Khoảng hiệu lực quy tắc tỷ giá mới chồng lấn với quy tắc đang kích hoạt v${existing.version}.`,
              conflictingRuleVersion: Number(existing.version),
              conflictingEffectiveAt: new Date(
                existing.effective_at,
              ).toISOString(),
              conflictingExpiresAt: existing.expires_at
                ? new Date(existing.expires_at).toISOString()
                : null,
            });
          }
        }

        for (const toClose of openEndedRulesToClose) {
          await this.walletRepository.closeOpenEndedCoinConversionRule(
            manager,
            {
              id: toClose.id,
              expiresAt: effectiveAt,
              nextStatus: toClose.nextStatus,
              now,
            },
          );
        }

        const nextVersion = expectedLatest + 1;
        const nextStatus = !enabled
          ? 'DISABLED'
          : effectiveAt.getTime() <= now.getTime()
            ? 'ACTIVE'
            : 'SCHEDULED';
        const latestRow = existingRules[0] ?? null;
        const resolvedAllowedWithdrawableSources =
          withdrawablePolicy.explicitSourcesProvided ||
          !withdrawablePolicy.withdrawablePolicyEnabled
            ? withdrawablePolicy.allowedWithdrawableSources
            : this.resolveDefaultApprovedWithdrawableSources(
                latestRow?.allowed_withdrawable_sources,
                withdrawablePolicy.allowPromoCashout,
              );
        const normalizedReason =
          typeof dto.changeReason === 'string' &&
          dto.changeReason.trim().length > 0
            ? dto.changeReason.trim()
            : null;
        const auditMetadata: Record<string, unknown> = {
          previousVersion: latestVersion > 0 ? latestVersion : null,
          updatedByAdminId: normalizedAdminId,
          updatedAt: now.toISOString(),
          effectiveAt: effectiveAt.toISOString(),
          expiresAt: expiresAt ? expiresAt.toISOString() : null,
          supersededRuleIds: openEndedRulesToClose.map((item) => item.id),
          allowPromoCashout: withdrawablePolicy.allowPromoCashout,
          changeReason: normalizedReason,
        };

        const insertedRule =
          await this.walletRepository.insertCoinConversionRuleVersion(manager, {
            version: nextVersion,
            status: nextStatus,
            enabled,
            withdrawablePolicyEnabled:
              withdrawablePolicy.withdrawablePolicyEnabled,
            allowedWithdrawableSources: resolvedAllowedWithdrawableSources,
            coinUnit: Number(coinUnitBig),
            vndUnit: Number(vndUnitBig),
            roundingMode,
            minCoinAmount: Number(minCoinBig),
            maxCoinAmount: Number(maxCoinBig),
            feeType,
            flatFeeVnd: Number(flatFeeBig),
            feeBps: Number(feeBpsBig),
            minNetVnd: Number(minNetBig),
            quoteTtlSeconds,
            autoRejectEnabled: Boolean(latestRow?.auto_reject_enabled ?? false),
            pendingAutoRejectAfterHours:
              latestRow?.pending_auto_reject_after_hours !== null &&
              latestRow?.pending_auto_reject_after_hours !== undefined
                ? Number(latestRow.pending_auto_reject_after_hours)
                : null,
            effectiveAt,
            expiresAt,
            updatedByAdminId: normalizedAdminId,
            changeReason: normalizedReason,
            auditMetadata,
            now,
          });

        const mappedInserted = this.mapAdminCoinConversionRuleItemDto(
          insertedRule,
          now,
        );
        await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
          adminUserId: normalizedAdminId,
          action: 'CREATE_COIN_CONVERSION_RULE',
          entityType: 'COIN_CONVERSION_RULE',
          entityId: String(insertedRule.id),
          beforeData: latestRow
            ? (this.mapAdminCoinConversionRuleItemDto(
                latestRow,
                now,
              ) as unknown as Record<string, unknown>)
            : null,
          afterData: mappedInserted as unknown as Record<string, unknown>,
          metadata: auditMetadata,
          now,
        });

        const [windowedAfter, fallbackAfter, historyAfter] = await Promise.all([
          this.walletRepository.findEffectiveCoinConversionRuleAt(manager, now),
          this.walletRepository.findActiveCoinConversionRule(manager),
          this.walletRepository.findCoinConversionRulesHistory(manager, 50),
        ]);

        return this.buildAdminCoinConversionRulesResponse(
          windowedAfter ?? fallbackAfter,
          historyAfter,
          now,
        );
      });
    } catch (error: unknown) {
      if (pgErrorCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'CONVERSION_RULE_VERSION_CONFLICT',
          message:
            'Xung đột phiên bản quy tắc tỷ giá quy đổi do cập nhật đồng thời; vui lòng tải lại danh sách quy tắc mới nhất.',
        });
      }
      throw error;
    }
  }

  /**
   * M10 (P35): `GET /api/v1/admin/withdrawal-settings`
   * Xem cấu hình rút tiền Gift Coin hiện hành và lịch sử phiên bản.
   */
  async getAdminWithdrawalSettings(): Promise<AdminWithdrawalSettingsResponseDto> {
    const now = new Date();
    const [effectiveRow, historyRows] = await Promise.all([
      this.walletRepository.findEffectiveWithdrawalSettings(
        this.dataSource.manager,
        now,
      ),
      this.walletRepository.findWithdrawalSettingsHistory(
        this.dataSource.manager,
        25,
      ),
    ]);

    return this.buildAdminWithdrawalSettingsResponse(
      effectiveRow,
      historyRows,
      now,
    );
  }

  /**
   * M10 (P35): `PUT /api/v1/admin/withdrawal-settings`
   * Cập nhật cấu hình rút tiền Gift Coin có phiên bản (`expectedVersion`, `effectiveAt`,
   * chính sách nguồn Coin rút tiền fail-closed, kiểm toán bất biến, không sửa lệnh rút tiền lịch sử).
   */
  async putAdminWithdrawalSettings(
    adminUserId: number,
    dto: PutAdminWithdrawalSettingsDto,
  ): Promise<AdminWithdrawalSettingsResponseDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const expectedVersion = this.requireExpectedVersion(dto.expectedVersion);

    const enabled =
      dto.enabled === undefined
        ? true
        : this.requireExactBoolean(
            dto.enabled,
            'enabled',
            'INVALID_WITHDRAWAL_SETTINGS_BOUNDS',
          );

    const minCoinAmount = this.requireBoundedSafeInteger(
      dto.minCoinAmount,
      'minCoinAmount',
      1,
      1_000_000_000,
      'INVALID_WITHDRAWAL_SETTINGS_BOUNDS',
    );
    const maxCoinAmount = this.requireBoundedSafeInteger(
      dto.maxCoinAmount,
      'maxCoinAmount',
      minCoinAmount,
      1_000_000_000,
      'INVALID_WITHDRAWAL_SETTINGS_BOUNDS',
    );
    const dailyMaxCoin =
      dto.dailyMaxCoin === undefined
        ? Math.max(maxCoinAmount, 50000)
        : this.requireBoundedSafeInteger(
            dto.dailyMaxCoin,
            'dailyMaxCoin',
            maxCoinAmount,
            10_000_000_000,
            'INVALID_WITHDRAWAL_SETTINGS_BOUNDS',
          );
    const dailyMaxCount =
      dto.dailyMaxCount === undefined
        ? 10
        : this.requireBoundedSafeInteger(
            dto.dailyMaxCount,
            'dailyMaxCount',
            1,
            1000,
            'INVALID_WITHDRAWAL_SETTINGS_BOUNDS',
          );
    const cooldownSeconds = this.requireBoundedSafeInteger(
      dto.cooldownSeconds,
      'cooldownSeconds',
      0,
      604800,
      'INVALID_WITHDRAWAL_SETTINGS_BOUNDS',
    );
    const autoRejectEnabled = this.requireExactBoolean(
      dto.autoRejectEnabled,
      'autoRejectEnabled',
      'INVALID_WITHDRAWAL_SETTINGS_BOUNDS',
    );

    let pendingAutoRejectAfterHours: number | null = null;
    if (autoRejectEnabled) {
      if (
        dto.pendingAutoRejectAfterHours === undefined ||
        dto.pendingAutoRejectAfterHours === null
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_WITHDRAWAL_SETTINGS_BOUNDS',
          message:
            'Khi bật autoRejectEnabled=true bắt buộc cung cấp pendingAutoRejectAfterHours (1..720 giờ).',
        });
      }
      pendingAutoRejectAfterHours = this.requireBoundedSafeInteger(
        dto.pendingAutoRejectAfterHours,
        'pendingAutoRejectAfterHours',
        1,
        720,
        'INVALID_WITHDRAWAL_SETTINGS_BOUNDS',
      );
    } else if (
      dto.pendingAutoRejectAfterHours !== undefined &&
      dto.pendingAutoRejectAfterHours !== null
    ) {
      pendingAutoRejectAfterHours = this.requireBoundedSafeInteger(
        dto.pendingAutoRejectAfterHours,
        'pendingAutoRejectAfterHours',
        1,
        720,
        'INVALID_WITHDRAWAL_SETTINGS_BOUNDS',
      );
    }

    const withdrawablePolicy = this.validateAdminWithdrawablePolicyInput(
      dto.withdrawablePolicyEnabled,
      dto.allowedWithdrawableSources,
      'INVALID_WITHDRAWAL_SETTINGS_BOUNDS',
      dto.allowPromoCashout,
    );

    const now = new Date();
    const effectiveAt = this.parseOptionalEffectiveAt(dto.effectiveAt, now);

    try {
      return await this.dataSource.transaction(async (manager) => {
        const latestRow =
          await this.walletRepository.findLatestWithdrawalSettingsForUpdate(
            manager,
          );
        const currentEffective =
          await this.walletRepository.findEffectiveWithdrawalSettings(
            manager,
            now,
          );
        const latestVersion = latestRow ? Number(latestRow.version) : 1;

        if (expectedVersion !== latestVersion) {
          throw new ConflictException({
            errorCode: 'WITHDRAWAL_SETTINGS_VERSION_CONFLICT',
            message: `Phiên bản withdrawal-settings không khớp (hiện tại: v${latestVersion}, yêu cầu: v${expectedVersion}).`,
            currentVersion: latestVersion,
            expectedVersion,
          });
        }

        const isImmediate = effectiveAt.getTime() <= now.getTime();
        const nextStatus: AdminSettingsVersionStatus = isImmediate
          ? 'ACTIVE'
          : 'SCHEDULED';
        if (isImmediate) {
          await this.walletRepository.archiveActiveWithdrawalSettings(
            manager,
            now,
          );
        }

        const nextVersion = latestVersion + 1;
        const base = currentEffective ?? latestRow;
        const resolvedAllowedWithdrawableSources =
          withdrawablePolicy.explicitSourcesProvided ||
          !withdrawablePolicy.withdrawablePolicyEnabled
            ? withdrawablePolicy.allowedWithdrawableSources
            : this.resolveDefaultApprovedWithdrawableSources(
                base?.allowed_withdrawable_sources,
                withdrawablePolicy.allowPromoCashout,
              );
        const normalizedReason =
          typeof dto.changeReason === 'string' &&
          dto.changeReason.trim().length > 0
            ? dto.changeReason.trim()
            : null;
        const auditMetadata: Record<string, unknown> = {
          previousVersion: latestVersion,
          updatedByAdminId: normalizedAdminId,
          updatedAt: now.toISOString(),
          effectiveAt: effectiveAt.toISOString(),
          scheduled: !isImmediate,
          allowPromoCashout: withdrawablePolicy.allowPromoCashout,
          changeReason: normalizedReason,
        };

        const insertedRow =
          await this.walletRepository.insertWithdrawalSettingsVersion(manager, {
            version: nextVersion,
            status: nextStatus,
            enabled,
            withdrawablePolicyEnabled:
              withdrawablePolicy.withdrawablePolicyEnabled,
            allowedWithdrawableSources: resolvedAllowedWithdrawableSources,
            minCoinAmount,
            maxCoinAmount,
            dailyMaxCoin,
            dailyMaxCount,
            cooldownSeconds,
            autoRejectEnabled,
            pendingAutoRejectAfterHours,
            effectiveAt,
            updatedByAdminId: normalizedAdminId,
            changeReason: normalizedReason,
            auditMetadata,
            now,
          });

        const beforeMapped = base
          ? (this.mapWithdrawalSettingsVersionDto(
              base,
              now,
              base.id,
            ) as unknown as Record<string, unknown>)
          : null;
        const afterMapped = this.mapWithdrawalSettingsVersionDto(
          insertedRow,
          now,
          isImmediate ? insertedRow.id : base?.id,
        );

        await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
          adminUserId: normalizedAdminId,
          action: 'UPDATE_WITHDRAWAL_SETTINGS',
          entityType: 'WITHDRAWAL_SETTINGS',
          entityId: String(insertedRow.id),
          beforeData: beforeMapped,
          afterData: afterMapped as unknown as Record<string, unknown>,
          metadata: auditMetadata,
          now,
        });

        const [effectiveAfter, historyAfter] = await Promise.all([
          this.walletRepository.findEffectiveWithdrawalSettings(manager, now),
          this.walletRepository.findWithdrawalSettingsHistory(manager, 25),
        ]);

        return this.buildAdminWithdrawalSettingsResponse(
          effectiveAfter,
          historyAfter,
          now,
        );
      });
    } catch (error: unknown) {
      if (pgErrorCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'WITHDRAWAL_SETTINGS_VERSION_CONFLICT',
          message:
            'Xung đột phiên bản withdrawal-settings do cập nhật đồng thời; vui lòng tải lại phiên bản mới nhất.',
        });
      }
      throw error;
    }
  }

  private isProductionRuntime(): boolean {
    return (
      this.configService?.get('app', { infer: true })?.isProduction ??
      process.env.NODE_ENV === 'production'
    );
  }

  private requireExpectedVersion(rawExpectedVersion: unknown): number {
    if (rawExpectedVersion === undefined || rawExpectedVersion === null) {
      throw new BadRequestException({
        errorCode: 'EXPECTED_VERSION_REQUIRED',
        message:
          'expectedVersion là bắt buộc để chống ghi đè đồng thời (optimistic lock).',
      });
    }
    if (
      typeof rawExpectedVersion !== 'number' ||
      !Number.isSafeInteger(rawExpectedVersion) ||
      rawExpectedVersion < 1
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_EXPECTED_VERSION',
        message: 'expectedVersion phải là số nguyên dương (>= 1).',
      });
    }
    return rawExpectedVersion;
  }

  private requireExactBoolean(
    value: unknown,
    fieldName: string,
    errorCode: string,
  ): boolean {
    if (typeof value !== 'boolean') {
      throw new UnprocessableEntityException({
        errorCode,
        message: `Trường ${fieldName} phải có kiểu boolean hợp lệ.`,
        fieldName,
      });
    }
    return value;
  }

  private requireBoundedSafeInteger(
    value: unknown,
    fieldName: string,
    min: number,
    max: number,
    errorCode: string,
  ): number {
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      !Number.isSafeInteger(value) ||
      value < min ||
      value > max
    ) {
      throw new UnprocessableEntityException({
        errorCode,
        message: `Trường ${fieldName} phải là số nguyên trong khoảng [${min}..${max}].`,
        fieldName,
        min,
        max,
      });
    }
    return value;
  }

  private parseOptionalEffectiveAt(
    rawEffectiveAt: unknown,
    fallbackNow: Date,
  ): Date {
    if (rawEffectiveAt === undefined || rawEffectiveAt === null) {
      return fallbackNow;
    }
    if (
      typeof rawEffectiveAt !== 'string' ||
      rawEffectiveAt.trim().length === 0
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_EFFECTIVE_AT',
        message: 'effectiveAt phải là chuỗi thời gian ISO-8601 hợp lệ.',
      });
    }
    const parsed = new Date(rawEffectiveAt.trim());
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException({
        errorCode: 'INVALID_EFFECTIVE_AT',
        message: 'effectiveAt phải là chuỗi thời gian ISO-8601 hợp lệ.',
      });
    }
    return parsed;
  }

  private parseStoredSourceList(rawSources: unknown): string[] {
    const rawItems: unknown[] = Array.isArray(rawSources)
      ? rawSources
      : typeof rawSources === 'string'
        ? (() => {
            try {
              const parsed = JSON.parse(rawSources) as unknown;
              return Array.isArray(parsed) ? parsed : [];
            } catch {
              return [];
            }
          })()
        : [];
    const deduped = new Set<string>();
    for (const item of rawItems) {
      const normalized = String(item).trim().toUpperCase();
      if (normalized.length > 0) {
        deduped.add(normalized);
      }
    }
    return [...deduped];
  }

  private resolveDefaultApprovedWithdrawableSources(
    inheritedRawSources: unknown,
    allowPromoCashout: boolean,
  ): string[] {
    const promoSources = [
      ...new Set<string>([
        ...FORBIDDEN_PROMO_WITHDRAWABLE_SOURCES,
        ...NON_CASHOUT_PROMO_SOURCES,
      ]),
    ];
    const promoSet = new Set<string>(promoSources);
    const isApprovedNonPromoSource = (code: string): boolean =>
      (APPROVED_ELIGIBLE_WITHDRAWABLE_SOURCES as readonly string[]).includes(
        code,
      );

    const inheritedNonPromo = this.parseStoredSourceList(
      inheritedRawSources,
    ).filter(isApprovedNonPromoSource);
    const envNonPromo = (process.env.BILLING_ALLOWED_WITHDRAWABLE_SOURCES ?? '')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => s.length > 0 && isApprovedNonPromoSource(s));

    const baseNonPromo =
      inheritedNonPromo.length > 0
        ? inheritedNonPromo
        : envNonPromo.length > 0
          ? [...new Set(envNonPromo)]
          : [...APPROVED_ELIGIBLE_WITHDRAWABLE_SOURCES];

    if (!allowPromoCashout) {
      return baseNonPromo.filter((code) => !promoSet.has(code));
    }

    return [...new Set([...baseNonPromo, ...promoSources])];
  }

  private validateAdminWithdrawablePolicyInput(
    rawPolicyEnabled: unknown,
    rawSources: unknown,
    boundsErrorCode: string,
    rawAllowPromoCashout?: unknown,
  ): {
    withdrawablePolicyEnabled: boolean;
    allowedWithdrawableSources: string[];
    explicitSourcesProvided: boolean;
    allowPromoCashout: boolean;
  } {
    const withdrawablePolicyEnabled =
      rawPolicyEnabled === undefined
        ? false
        : this.requireExactBoolean(
            rawPolicyEnabled,
            'withdrawablePolicyEnabled',
            boundsErrorCode,
          );

    const explicitSourcesProvided =
      rawSources !== undefined && rawSources !== null;
    const normalizedSources: string[] = [];
    if (explicitSourcesProvided) {
      if (!Array.isArray(rawSources)) {
        throw new UnprocessableEntityException({
          errorCode: boundsErrorCode,
          message:
            'allowedWithdrawableSources phải là mảng các mã nguồn Coin dạng chuỗi.',
        });
      }
      const seen = new Set<string>();
      for (const item of rawSources) {
        if (typeof item !== 'string' || item.trim().length === 0) {
          throw new UnprocessableEntityException({
            errorCode: boundsErrorCode,
            message:
              'Mỗi phần tử trong allowedWithdrawableSources phải là chuỗi mã nguồn Coin không rỗng.',
          });
        }
        const code = item.trim().toUpperCase();
        if (!seen.has(code)) {
          seen.add(code);
          normalizedSources.push(code);
        }
      }
    }

    const wildcardTokens = new Set(['ALL', '*', 'ANY', 'UNRESTRICTED']);
    for (const source of normalizedSources) {
      if (wildcardTokens.has(source)) {
        throw new UnprocessableEntityException({
          errorCode: 'UNRESTRICTED_WITHDRAWABLE_SOURCE_FORBIDDEN',
          message:
            'Nghiêm cấm mở toàn bộ nguồn Coin (ALL / * / ANY) cho rút tiền mặt; phải phê duyệt tường minh từng nguồn hợp lệ.',
          forbiddenSource: source,
        });
      }
    }

    const allowPromoCashout =
      rawAllowPromoCashout !== undefined
        ? this.requireExactBoolean(
            rawAllowPromoCashout,
            'allowPromoCashout',
            boundsErrorCode,
          )
        : process.env.BILLING_PROMO_CASHOUT_POLICY_APPROVED === 'true';
    const promoSet = new Set<string>([
      ...FORBIDDEN_PROMO_WITHDRAWABLE_SOURCES,
      ...NON_CASHOUT_PROMO_SOURCES,
    ]);
    for (const source of normalizedSources) {
      if (!allowPromoCashout && promoSet.has(source)) {
        throw new UnprocessableEntityException({
          errorCode: 'PROMO_COIN_SOURCE_NOT_WITHDRAWABLE',
          message: `Nguồn Coin khuyến mãi/gamification (${source}) bị khóa mặc định không được rút thành tiền mặt (fail-closed).`,
          forbiddenSource: source,
        });
      }
      if (
        !(APPROVED_ELIGIBLE_WITHDRAWABLE_SOURCES as readonly string[]).includes(
          source,
        ) &&
        !(allowPromoCashout && promoSet.has(source))
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'UNKNOWN_WITHDRAWABLE_COIN_SOURCE',
          message: `Mã nguồn Coin rút tiền không hợp lệ hoặc chưa được hỗ trợ: ${source}.`,
          invalidSource: source,
        });
      }
    }

    if (withdrawablePolicyEnabled) {
      if (explicitSourcesProvided && normalizedSources.length === 0) {
        throw new UnprocessableEntityException({
          errorCode: 'WITHDRAWABLE_SOURCES_REQUIRED',
          message:
            'Khi bật withdrawablePolicyEnabled=true bắt buộc chỉ định ít nhất 1 nguồn Coin hợp lệ trong allowedWithdrawableSources (fail-closed).',
        });
      }
    }

    return {
      withdrawablePolicyEnabled,
      allowedWithdrawableSources: normalizedSources,
      explicitSourcesProvided,
      allowPromoCashout,
    };
  }

  private async resolveEffectiveAdminCoinSettingsOverride(
    manager: EntityManager,
    now: Date,
  ): Promise<CoinSettingsRow | null> {
    const row = await this.walletRepository.findEffectiveCoinSettings(
      manager,
      now,
    );
    if (
      !row ||
      row.updated_by_admin_id === null ||
      row.updated_by_admin_id === undefined
    ) {
      return null;
    }
    return row;
  }

  private async resolveEffectiveCheckinPolicy(
    manager: EntityManager,
    now: Date,
  ): Promise<{ enabled: boolean; policy: CheckinRewardPolicy }> {
    const override = await this.resolveEffectiveAdminCoinSettingsOverride(
      manager,
      now,
    );
    if (!override) {
      return {
        enabled: true,
        policy: DEFAULT_CHECKIN_REWARD_POLICY,
      };
    }
    const baseCoins = Math.max(1, Number(override.checkin_base_coins ?? 10));
    const tierDays = Math.max(
      2,
      Number(
        override.checkin_milestone_streak_days ??
          DEFAULT_CHECKIN_REWARD_POLICY.tierDays,
      ),
    );
    const milestoneCoins = Math.max(
      baseCoins,
      Number(override.checkin_milestone_coins ?? baseCoins + 10),
    );
    const tierStepCoins = Math.max(0, milestoneCoins - baseCoins);
    return {
      enabled: Boolean(override.checkin_enabled),
      policy: {
        version: `v${Math.max(1, Number(override.version ?? 1))}`,
        baseCoins,
        tierDays,
        tierStepCoins,
        milestoneStreakDays: tierDays,
        milestoneCoins,
        scheduleDays: Math.max(1, Number(override.checkin_schedule_days ?? 7)),
      },
    };
  }

  private async resolveEffectiveAdminWithdrawalSettingsOverride(
    manager: EntityManager,
    now: Date,
  ): Promise<WithdrawalSettingsRow | null> {
    const row = await this.walletRepository.findEffectiveWithdrawalSettings(
      manager,
      now,
    );
    if (
      !row ||
      row.updated_by_admin_id === null ||
      row.updated_by_admin_id === undefined
    ) {
      return null;
    }
    return row;
  }

  private buildAdminCoinSettingsResponse(
    effectiveRow: CoinSettingsRow | null,
    historyRows: CoinSettingsRow[],
    now: Date,
  ): AdminCoinSettingsResponseDto {
    const defaultIso = '2026-04-20T00:00:00.000Z';
    const fallbackActive: AdminCoinSettingsVersionDto = {
      id: 1,
      version: 1,
      status: 'ACTIVE',
      checkin: {
        enabled: true,
        baseCoins: 10,
        tierDays: 7,
        tierStepCoins: 10,
        milestoneStreakDays: 7,
        milestoneCoins: 20,
        scheduleDays: 7,
      },
      referral: {
        enabled: false,
        eligibleStage: 'FIRST_QUALIFIED_ACTION',
        referrerRewardCoin: 50,
        refereeRewardCoin: 20,
      },
      luckySpin: {
        freeSpinEnabled: true,
        paidSpinEnabled: false,
        paidSpinCostCoin: 20,
        dailyPaidSpinLimit: 10,
      },
      effectiveAt: defaultIso,
      updatedByAdminId: null,
      changeReason:
        'Default v1 coin settings (tiered 7-day check-in +10 coins/tier, referral & paid spin fail-closed)',
      auditMetadata: { source: 'migration_seed', provisionalPolicy: false },
      createdAt: defaultIso,
      updatedAt: defaultIso,
    };

    const activeId = effectiveRow?.id;
    const activeSettings = effectiveRow
      ? this.mapCoinSettingsVersionDto(effectiveRow, now, activeId)
      : fallbackActive;
    const history =
      historyRows.length > 0
        ? historyRows.map((row) =>
            this.mapCoinSettingsVersionDto(row, now, activeId),
          )
        : [activeSettings];
    const latestVersion = history.reduce(
      (maxVer, item) => Math.max(maxVer, item.version),
      activeSettings.version,
    );
    const scheduledSettings = history.filter(
      (item) => item.status === 'SCHEDULED',
    );

    return {
      activeSettings,
      latestVersion,
      scheduledSettings,
      history,
    };
  }

  private mapCoinSettingsVersionDto(
    row: CoinSettingsRow,
    now: Date,
    activeId?: number | string,
  ): AdminCoinSettingsVersionDto {
    const effectiveDate = new Date(row.effective_at);
    let status: AdminSettingsVersionStatus;
    if (effectiveDate.getTime() > now.getTime()) {
      status = 'SCHEDULED';
    } else if (activeId !== undefined && String(row.id) === String(activeId)) {
      status = 'ACTIVE';
    } else if (row.status === 'ACTIVE' && activeId === undefined) {
      status = 'ACTIVE';
    } else {
      status = 'ARCHIVED';
    }

    const rawStage = String(
      row.referral_eligible_stage ?? 'FIRST_QUALIFIED_ACTION',
    ).toUpperCase();
    const eligibleStage: AdminReferralEligibleStage =
      rawStage === 'REGISTERED' || rawStage === 'BOTH'
        ? rawStage
        : 'FIRST_QUALIFIED_ACTION';

    const baseCoins = Number(row.checkin_base_coins);
    const tierDays = Number(row.checkin_milestone_streak_days);
    const milestoneCoins = Number(row.checkin_milestone_coins);
    const tierStepCoins = Math.max(0, milestoneCoins - baseCoins);

    return {
      id: Number(row.id),
      version: Number(row.version),
      status,
      checkin: {
        enabled: Boolean(row.checkin_enabled),
        baseCoins,
        tierDays,
        tierStepCoins,
        milestoneStreakDays: tierDays,
        milestoneCoins,
        scheduleDays: Number(row.checkin_schedule_days),
      },
      referral: {
        enabled: Boolean(row.referral_enabled),
        eligibleStage,
        referrerRewardCoin: Number(row.referral_referrer_reward_coin),
        refereeRewardCoin: Number(row.referral_referee_reward_coin),
      },
      luckySpin: {
        freeSpinEnabled: Boolean(row.lucky_spin_free_enabled),
        paidSpinEnabled: Boolean(row.lucky_spin_paid_enabled),
        paidSpinCostCoin: Number(row.lucky_spin_paid_cost_coin),
        dailyPaidSpinLimit: Number(row.lucky_spin_daily_paid_limit),
      },
      effectiveAt: effectiveDate.toISOString(),
      updatedByAdminId:
        row.updated_by_admin_id !== null &&
        row.updated_by_admin_id !== undefined
          ? Number(row.updated_by_admin_id)
          : null,
      changeReason: row.change_reason ?? null,
      auditMetadata:
        row.audit_metadata && typeof row.audit_metadata === 'object'
          ? { ...row.audit_metadata }
          : {},
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  private buildAdminCoinConversionRulesResponse(
    activeRow: CoinConversionRuleRow | null,
    historyRows: CoinConversionRuleRow[],
    now: Date,
  ): AdminCoinConversionRuleListResponseDto {
    const activeRule = activeRow
      ? this.mapAdminCoinConversionRuleItemDto(activeRow, now)
      : null;
    const history =
      historyRows.length > 0
        ? historyRows.map((row) =>
            this.mapAdminCoinConversionRuleItemDto(row, now),
          )
        : activeRule
          ? [activeRule]
          : [];
    const latestVersion = history.reduce(
      (maxVer, item) => Math.max(maxVer, item.version),
      activeRule?.version ?? 1,
    );

    return {
      activeRule,
      latestVersion,
      items: history,
      history,
    };
  }

  private mapAdminCoinConversionRuleItemDto(
    row: CoinConversionRuleRow,
    now: Date,
  ): AdminCoinConversionRuleItemDto {
    const effectiveDate = new Date(row.effective_at);
    const expiresDate = row.expires_at ? new Date(row.expires_at) : null;
    let status = String(row.status ?? 'ACTIVE').toUpperCase();
    if (!row.enabled || status === 'DISABLED') {
      status = 'DISABLED';
    } else if (expiresDate && expiresDate.getTime() <= now.getTime()) {
      status = 'ARCHIVED';
    } else if (effectiveDate.getTime() > now.getTime()) {
      status = 'SCHEDULED';
    } else if (status === 'SCHEDULED') {
      status = 'ACTIVE';
    }

    const rawRounding = String(row.rounding_mode ?? 'FLOOR').toUpperCase();
    const roundingMode: ConversionRoundingMode = (
      CONVERSION_ROUNDING_MODES as readonly string[]
    ).includes(rawRounding)
      ? (rawRounding as ConversionRoundingMode)
      : 'FLOOR';

    const rawFeeType = String(row.fee_type ?? 'FLAT').toUpperCase();
    const feeType: ConversionFeeType = (
      CONVERSION_FEE_TYPES as readonly string[]
    ).includes(rawFeeType)
      ? (rawFeeType as ConversionFeeType)
      : 'FLAT';

    const version = Number(row.version ?? 1);
    const allowPromoCashout = Boolean(
      row.audit_metadata &&
      typeof row.audit_metadata === 'object' &&
      (row.audit_metadata as Record<string, unknown>).allowPromoCashout ===
        true,
    );
    return {
      id: Number(row.id),
      version,
      rateVersion: version,
      status,
      enabled: Boolean(row.enabled),
      coinUnit: Number(row.coin_unit),
      vndUnit: Number(row.vnd_unit),
      roundingMode,
      minCoinAmount: Number(row.min_coin_amount),
      maxCoinAmount: Number(row.max_coin_amount),
      feeType,
      flatFeeVnd: Number(row.flat_fee_vnd ?? 0),
      feeBps: Number(row.fee_bps ?? 0),
      minNetVnd: Number(row.min_net_vnd ?? 0),
      quoteTtlSeconds: Number(row.quote_ttl_seconds ?? 300),
      withdrawablePolicyEnabled: Boolean(row.withdrawable_policy_enabled),
      allowPromoCashout,
      allowedWithdrawableSources: this.parseStoredSourceList(
        row.allowed_withdrawable_sources,
      ),
      effectiveAt: effectiveDate.toISOString(),
      expiresAt: expiresDate ? expiresDate.toISOString() : null,
      updatedByAdminId:
        row.updated_by_admin_id !== null &&
        row.updated_by_admin_id !== undefined
          ? Number(row.updated_by_admin_id)
          : null,
      changeReason: row.change_reason ?? null,
      auditMetadata:
        row.audit_metadata && typeof row.audit_metadata === 'object'
          ? { ...row.audit_metadata }
          : {},
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  private buildAdminWithdrawalSettingsResponse(
    effectiveRow: WithdrawalSettingsRow | null,
    historyRows: WithdrawalSettingsRow[],
    now: Date,
  ): AdminWithdrawalSettingsResponseDto {
    const defaultIso = '2026-04-20T00:00:00.000Z';
    const fallbackActive: AdminWithdrawalSettingsVersionDto = {
      id: 1,
      version: 1,
      status: 'ACTIVE',
      enabled: true,
      withdrawablePolicyEnabled: false,
      allowPromoCashout: false,
      allowedWithdrawableSources: [],
      nonCashoutPromoSources: [...FORBIDDEN_PROMO_WITHDRAWABLE_SOURCES],
      minCoinAmount: 50,
      maxCoinAmount: 10000,
      dailyMaxCoin: 50000,
      dailyMaxCount: 10,
      cooldownSeconds: 0,
      autoRejectEnabled: false,
      pendingAutoRejectAfterHours: null,
      effectiveAt: defaultIso,
      updatedByAdminId: null,
      changeReason:
        'Default v1 fail-closed withdrawal settings (withdrawable_policy_enabled=false until approved)',
      auditMetadata: { source: 'migration_seed', provisionalPolicy: true },
      createdAt: defaultIso,
      updatedAt: defaultIso,
    };

    const activeId = effectiveRow?.id;
    const activeSettings = effectiveRow
      ? this.mapWithdrawalSettingsVersionDto(effectiveRow, now, activeId)
      : fallbackActive;
    const history =
      historyRows.length > 0
        ? historyRows.map((row) =>
            this.mapWithdrawalSettingsVersionDto(row, now, activeId),
          )
        : [activeSettings];
    const latestVersion = history.reduce(
      (maxVer, item) => Math.max(maxVer, item.version),
      activeSettings.version,
    );
    const scheduledSettings = history.filter(
      (item) => item.status === 'SCHEDULED',
    );

    return {
      activeSettings,
      latestVersion,
      scheduledSettings,
      history,
    };
  }

  private mapWithdrawalSettingsVersionDto(
    row: WithdrawalSettingsRow,
    now: Date,
    activeId?: number | string,
  ): AdminWithdrawalSettingsVersionDto {
    const effectiveDate = new Date(row.effective_at);
    let status: AdminSettingsVersionStatus;
    if (effectiveDate.getTime() > now.getTime()) {
      status = 'SCHEDULED';
    } else if (activeId !== undefined && String(row.id) === String(activeId)) {
      status = 'ACTIVE';
    } else if (row.status === 'ACTIVE' && activeId === undefined) {
      status = 'ACTIVE';
    } else {
      status = 'ARCHIVED';
    }

    const allowPromoCashout = Boolean(
      row.audit_metadata &&
      typeof row.audit_metadata === 'object' &&
      (row.audit_metadata as Record<string, unknown>).allowPromoCashout ===
        true,
    );

    return {
      id: Number(row.id),
      version: Number(row.version),
      status,
      enabled: Boolean(row.enabled),
      withdrawablePolicyEnabled: Boolean(row.withdrawable_policy_enabled),
      allowPromoCashout,
      allowedWithdrawableSources: this.parseStoredSourceList(
        row.allowed_withdrawable_sources,
      ),
      nonCashoutPromoSources: allowPromoCashout
        ? []
        : [...FORBIDDEN_PROMO_WITHDRAWABLE_SOURCES],
      minCoinAmount: Number(row.min_coin_amount),
      maxCoinAmount: Number(row.max_coin_amount),
      dailyMaxCoin: Number(row.daily_max_coin),
      dailyMaxCount: Number(row.daily_max_count),
      cooldownSeconds: Number(row.cooldown_seconds),
      autoRejectEnabled: Boolean(row.auto_reject_enabled),
      pendingAutoRejectAfterHours:
        row.pending_auto_reject_after_hours !== null &&
        row.pending_auto_reject_after_hours !== undefined
          ? Number(row.pending_auto_reject_after_hours)
          : null,
      effectiveAt: effectiveDate.toISOString(),
      updatedByAdminId:
        row.updated_by_admin_id !== null &&
        row.updated_by_admin_id !== undefined
          ? Number(row.updated_by_admin_id)
          : null,
      changeReason: row.change_reason ?? null,
      auditMetadata:
        row.audit_metadata && typeof row.audit_metadata === 'object'
          ? { ...row.audit_metadata }
          : {},
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  /**
   * M10 (P36): `GET /api/v1/admin/lucky-spin/config`
   * Trả về cấu hình đang `PUBLISHED`, bản nháp `DRAFT` hiện tại (nếu có), phiên bản được chọn (`selectedConfig`)
   * và toàn bộ lịch sử phiên bản bất biến (`history` sắp xếp `configVersion DESC`).
   */
  async getAdminLuckySpinConfig(
    query: GetAdminLuckySpinConfigQueryDto = {},
  ): Promise<AdminLuckySpinConfigOverviewResponseDto> {
    const manager = this.dataSource.manager;
    const allConfigsIncludingDeleted =
      await this.walletRepository.findAllLuckySpinConfigs(manager, false, true);
    const allConfigs = allConfigsIncludingDeleted.filter((c) => !c.deleted_at);

    const history: AdminLuckySpinConfigVersionDto[] = [];
    if (allConfigs.length === 0 && allConfigsIncludingDeleted.length === 0) {
      const fallbackRewards =
        await this.walletRepository.findActiveLuckySpinRewards(manager, 1);
      const sourceRewards =
        fallbackRewards.length > 0
          ? fallbackRewards
          : DEFAULT_FALLBACK_REWARD_ROWS;
      const defaultIso = '2026-04-20T00:00:00.000Z';
      history.push(
        this.buildAdminLuckySpinConfigVersionDto(
          {
            id: 1,
            version: 1,
            name: 'Vòng quay may mắn GiftMatch v1',
            status: 'PUBLISHED',
            daily_free_spins: 1,
            free_spin_enabled: true,
            paid_spin_enabled: false,
            paid_spin_cost_coin: 20,
            daily_paid_spin_limit: 10,
            expose_weights_publicly: false,
            slots_snapshot: [],
            effective_at: defaultIso,
            published_at: defaultIso,
            created_at: defaultIso,
            updated_at: defaultIso,
          },
          sourceRewards,
        ),
      );
    } else {
      for (const cfg of allConfigs) {
        const ver = Number(cfg.version ?? 1);
        const slotRows =
          await this.walletRepository.findLuckySpinRewardsByVersion(
            manager,
            ver,
            true,
          );
        history.push(this.buildAdminLuckySpinConfigVersionDto(cfg, slotRows));
      }
    }

    const publishedConfig =
      history.find((item) => item.status === 'PUBLISHED') ?? null;
    const draftConfigs = history.filter((item) => item.status === 'DRAFT');
    const draftConfig = draftConfigs[0] ?? null;

    let selectedConfig: AdminLuckySpinConfigVersionDto | null;
    if (query.configVersion !== undefined) {
      const matched = history.find(
        (item) => item.configVersion === Number(query.configVersion),
      );
      if (!matched) {
        throw new NotFoundException({
          errorCode: 'LUCKY_SPIN_CONFIG_NOT_FOUND',
          message: `Không tìm thấy phiên bản cấu hình Vòng quay may mắn v${query.configVersion}.`,
          configVersion: query.configVersion,
        });
      }
      selectedConfig = matched;
    } else {
      selectedConfig = draftConfig ?? publishedConfig ?? history[0] ?? null;
    }

    return {
      publishedConfig,
      draftConfig,
      selectedConfig,
      history,
      draftConfigs,
      maxDraftWheels: MAX_LUCKY_SPIN_DRAFT_WHEELS,
      maxTotalProbabilityPct: MAX_LUCKY_SPIN_TOTAL_PROBABILITY_PCT,
    };
  }

  /**
   * M10 (P36): `PUT /api/v1/admin/lucky-spin/config`
   * Khởi tạo bản nháp `DRAFT` mới (`maxVersion + 1`) hoặc cập nhật bản nháp `DRAFT` hiện tại.
   * Mọi nỗ lực gửi `configVersion` của phiên bản `PUBLISHED` hoặc `ARCHIVED` đều bị từ chối cứng
   * bằng `409 LUCKY_SPIN_PUBLISHED_IMMUTABLE`.
   */
  async putAdminLuckySpinConfig(
    adminUserId: number,
    dto: PutAdminLuckySpinConfigDto,
  ): Promise<AdminLuckySpinConfigVersionDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const now = new Date();

    try {
      return await this.dataSource.transaction(async (manager) => {
        const allConfigsIncludingDeleted =
          await this.walletRepository.findAllLuckySpinConfigs(
            manager,
            true,
            true,
          );
        const allConfigs = allConfigsIncludingDeleted.filter(
          (c) => !c.deleted_at,
        );
        const draftRows = allConfigs.filter(
          (c) => String(c.status).toUpperCase() === 'DRAFT',
        );
        let draftRow: LuckySpinConfigRow | null = draftRows[0] ?? null;
        const publishedRow =
          allConfigs.find(
            (c) => String(c.status).toUpperCase() === 'PUBLISHED',
          ) ?? null;
        const maxVersion = allConfigsIncludingDeleted.reduce(
          (max, c) => Math.max(max, Number(c.version ?? 1)),
          1,
        );

        if (dto.configVersion !== undefined && dto.configVersion !== null) {
          const targetVersion = this.requireBoundedSafeInteger(
            dto.configVersion,
            'configVersion',
            1,
            1_000_000,
            'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
          );
          const existingTarget = allConfigs.find(
            (c) => Number(c.version) === targetVersion,
          );
          if (
            existingTarget &&
            String(existingTarget.status).toUpperCase() !== 'DRAFT'
          ) {
            throw new ConflictException({
              errorCode: 'LUCKY_SPIN_PUBLISHED_IMMUTABLE',
              message: `Phiên bản cấu hình v${targetVersion} (${existingTarget.status}) là bất biến; chỉ được tạo hoặc chỉnh sửa trên bản nháp DRAFT mới.`,
              configVersion: targetVersion,
              status: existingTarget.status,
            });
          }
          if (existingTarget) {
            draftRow = existingTarget;
          } else if (targetVersion !== maxVersion + 1) {
            throw new ConflictException({
              errorCode: 'LUCKY_SPIN_VERSION_CONFLICT',
              message: `Phiên bản bản nháp DRAFT kế tiếp phải là v${maxVersion + 1} (nhận v${targetVersion}).`,
              expectedNextDraftVersion: maxVersion + 1,
              requestedConfigVersion: targetVersion,
            });
          } else {
            draftRow = null;
          }
        }

        if (!draftRow) {
          this.assertLuckySpinDraftWheelCapacity(draftRows.length);
        }

        if (dto.expectedVersion !== undefined && dto.expectedVersion !== null) {
          const expectedVer = this.requireBoundedSafeInteger(
            dto.expectedVersion,
            'expectedVersion',
            1,
            1_000_000,
            'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
          );
          const baselineVersion = draftRow
            ? Number(draftRow.version)
            : publishedRow
              ? Number(publishedRow.version)
              : 1;
          if (expectedVer !== baselineVersion) {
            throw new ConflictException({
              errorCode: 'LUCKY_SPIN_VERSION_CONFLICT',
              message: `expectedVersion (v${expectedVer}) không khớp phiên bản hiện tại (v${baselineVersion}).`,
              expectedVersion: expectedVer,
              currentVersion: baselineVersion,
            });
          }
        }

        const base = draftRow ?? publishedRow;
        const nextVersion = draftRow
          ? Number(draftRow.version)
          : maxVersion + 1;

        const rawName = dto.name !== undefined ? dto.name : dto.title;
        let name: string;
        if (rawName !== undefined) {
          if (
            typeof rawName !== 'string' ||
            rawName.trim().length === 0 ||
            rawName.trim().length > 150
          ) {
            throw new UnprocessableEntityException({
              errorCode: 'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
              message:
                'Tên cấu hình vòng quay (name) phải là chuỗi không rỗng và tối đa 150 ký tự.',
              fieldName: 'name',
            });
          }
          name = rawName.trim();
        } else {
          name =
            draftRow?.name ?? `Vòng quay may mắn GiftMatch v${nextVersion}`;
        }

        const freeSpinEnabled =
          dto.freeSpinEnabled !== undefined
            ? this.requireExactBoolean(
                dto.freeSpinEnabled,
                'freeSpinEnabled',
                'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
              )
            : Boolean(base?.free_spin_enabled ?? true);

        if (dto.paidSpinEnabled !== undefined) {
          const requestedPaidSpin = this.requireExactBoolean(
            dto.paidSpinEnabled,
            'paidSpinEnabled',
            'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
          );
          if (requestedPaidSpin) {
            throw new ForbiddenException({
              errorCode: 'PAID_SPIN_POLICY_NOT_ENABLED',
              message:
                'Hệ thống không cho phép quay bằng xu; người dùng chỉ được quay bằng lượt miễn phí theo gói đăng ký.',
            });
          }
        }

        // Lượt quay miễn phí lấy theo Gói đăng ký (subscription_plan) và cấm quay bằng xu
        const dailyFreeSpins = 1;
        const paidSpinEnabled = false;
        const paidSpinCostCoin = 20;
        const dailyPaidSpinLimit = 0;

        const rawExposeWeights =
          dto.exposeWeightsPublicly !== undefined
            ? dto.exposeWeightsPublicly
            : dto.weightsExposed;
        const exposeWeightsPublicly =
          rawExposeWeights !== undefined
            ? this.requireExactBoolean(
                rawExposeWeights,
                'exposeWeightsPublicly',
                'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
              )
            : Boolean(base?.expose_weights_publicly ?? false);

        const fallbackEffectiveAt = draftRow?.effective_at
          ? new Date(draftRow.effective_at)
          : now;
        const effectiveAt = this.parseOptionalEffectiveAt(
          dto.effectiveAt,
          fallbackEffectiveAt,
        );

        const changeReason =
          typeof dto.changeReason === 'string' &&
          dto.changeReason.trim().length > 0
            ? dto.changeReason.trim()
            : (draftRow?.change_reason ?? null);

        const clonePublishedSlots =
          dto.clonePublishedSlots !== undefined
            ? this.requireExactBoolean(
                dto.clonePublishedSlots,
                'clonePublishedSlots',
                'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
              )
            : true;

        let savedConfig: LuckySpinConfigRow;
        if (draftRow) {
          const auditTrail = this.appendLuckySpinAuditEntry(
            draftRow.audit_trail,
            {
              action: 'UPDATE_DRAFT_CONFIG',
              adminUserId: normalizedAdminId,
              configVersion: nextVersion,
              changeReason,
              at: now.toISOString(),
            },
          );
          const updated =
            await this.walletRepository.updateDraftLuckySpinConfig(manager, {
              version: nextVersion,
              name,
              dailyFreeSpins,
              freeSpinEnabled,
              paidSpinEnabled,
              paidSpinCostCoin,
              dailyPaidSpinLimit,
              exposeWeightsPublicly,
              effectiveAt,
              adminUserId: normalizedAdminId,
              changeReason,
              auditTrail,
              now,
            });
          if (!updated) {
            throw new ConflictException({
              errorCode: 'LUCKY_SPIN_VERSION_CONFLICT',
              message:
                'Bản nháp DRAFT đã bị thay đổi trạng thái đồng thời; vui lòng tải lại cấu hình.',
            });
          }
          savedConfig = updated;

          const currentSlots =
            await this.walletRepository.findLuckySpinRewardsByVersion(
              manager,
              nextVersion,
              true,
            );
          const mappedAfter = this.buildAdminLuckySpinConfigVersionDto(
            savedConfig,
            currentSlots,
          );
          await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
            adminUserId: normalizedAdminId,
            action: 'UPDATE_LUCKY_SPIN_DRAFT_CONFIG',
            entityType: 'LUCKY_SPIN_CONFIG',
            entityId: `v${nextVersion}`,
            beforeData: {
              configVersion: Number(draftRow.version),
              name: draftRow.name,
              dailyFreeSpins: Number(draftRow.daily_free_spins ?? 1),
              freeSpinEnabled: Boolean(draftRow.free_spin_enabled),
              paidSpinEnabled: Boolean(draftRow.paid_spin_enabled),
              paidSpinCostCoin: Number(draftRow.paid_spin_cost_coin),
              dailyPaidSpinLimit: Number(draftRow.daily_paid_spin_limit),
              exposeWeightsPublicly: Boolean(draftRow.expose_weights_publicly),
            },
            afterData: mappedAfter as unknown as Record<string, unknown>,
            metadata: {
              configVersion: nextVersion,
              changeReason,
            },
            now,
          });
          return mappedAfter;
        }

        const auditTrail = this.appendLuckySpinAuditEntry([], {
          action: 'CREATE_DRAFT_CONFIG',
          adminUserId: normalizedAdminId,
          configVersion: nextVersion,
          clonedFromPublishedVersion:
            clonePublishedSlots && publishedRow
              ? Number(publishedRow.version)
              : null,
          changeReason,
          at: now.toISOString(),
        });

        savedConfig = await this.walletRepository.insertDraftLuckySpinConfig(
          manager,
          {
            version: nextVersion,
            name,
            dailyFreeSpins,
            freeSpinEnabled,
            paidSpinEnabled,
            paidSpinCostCoin,
            dailyPaidSpinLimit,
            exposeWeightsPublicly,
            effectiveAt,
            adminUserId: normalizedAdminId,
            changeReason,
            auditTrail,
            now,
          },
        );

        const insertedSlots: LuckySpinRewardRow[] = [];
        if (clonePublishedSlots && publishedRow) {
          const sourceSlots =
            await this.walletRepository.findLuckySpinRewardsByVersion(
              manager,
              Number(publishedRow.version),
              false,
            );
          for (let idx = 0; idx < sourceSlots.length; idx += 1) {
            const src = sourceSlots[idx];
            const srcTypeUpper = String(src.reward_type ?? 'COIN')
              .trim()
              .toUpperCase();
            const normalizedClonedType =
              srcTypeUpper === 'EMPTY' ? 'NONE' : srcTypeUpper;
            const clonedSlot =
              await this.walletRepository.insertLuckySpinRewardSlot(manager, {
                configVersion: nextVersion,
                name: String(src.name),
                rewardType: normalizedClonedType,
                coinAmount: Math.max(0, Number(src.coin_amount ?? 0)),
                extraSpins: Math.max(0, Number(src.extra_spins ?? 0)),
                voucherId: src.voucher_id ?? null,
                voucherCampaignCode: src.voucher_campaign_code ?? null,
                probabilityWeight: Number(src.probability_weight),
                sortOrder:
                  src.sort_order !== undefined ? Number(src.sort_order) : idx,
                isActive: true,
                slotMetadata: {
                  ...(src.slot_metadata ?? {}),
                  clonedFromSlotId: Number(src.id),
                  clonedFromVersion: Number(publishedRow.version),
                },
                now,
              });
            insertedSlots.push(clonedSlot);
          }
        }

        const mappedCreated = this.buildAdminLuckySpinConfigVersionDto(
          savedConfig,
          insertedSlots,
        );
        await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
          adminUserId: normalizedAdminId,
          action: 'CREATE_LUCKY_SPIN_DRAFT_CONFIG',
          entityType: 'LUCKY_SPIN_CONFIG',
          entityId: `v${nextVersion}`,
          beforeData: publishedRow
            ? {
                publishedConfigVersion: Number(publishedRow.version),
                status: publishedRow.status,
              }
            : null,
          afterData: mappedCreated as unknown as Record<string, unknown>,
          metadata: {
            configVersion: nextVersion,
            clonePublishedSlots,
            clonedSlotsCount: insertedSlots.length,
            changeReason,
          },
          now,
        });

        return mappedCreated;
      });
    } catch (error: unknown) {
      if (pgErrorCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'LUCKY_SPIN_VERSION_CONFLICT',
          message:
            'Xung đột phiên bản nháp Vòng quay may mắn do thao tác đồng thời; vui lòng tải lại.',
        });
      }
      throw error;
    }
  }

  /**
   * M10: `POST /api/v1/admin/lucky-spin/wheels`
   * Thêm trọn vẹn 1 vòng quay mới ở trạng thái `DRAFT` (phiên bản `maxVersion + 1`) kèm toàn bộ ô thưởng
   * trong cùng 1 transaction. Tối đa `MAX_LUCKY_SPIN_DRAFT_WHEELS` vòng quay nháp song song và tổng
   * tỉ lệ rơi (%) của các ô đang bật không được vượt quá 100%.
   */
  async createAdminLuckySpinWheel(
    adminUserId: number,
    dto: CreateAdminLuckySpinWheelDto,
  ): Promise<AdminLuckySpinConfigVersionDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const now = new Date();

    if (
      typeof dto.name !== 'string' ||
      dto.name.trim().length === 0 ||
      dto.name.trim().length > 150
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
        message:
          'Tên vòng quay (name) là bắt buộc, phải là chuỗi không rỗng và tối đa 150 ký tự.',
        fieldName: 'name',
      });
    }
    const name = dto.name.trim();

    if (
      !Array.isArray(dto.slots) ||
      dto.slots.length === 0 ||
      dto.slots.length > MAX_LUCKY_SPIN_WHEEL_SLOTS
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_LUCKY_SPIN_WHEEL_SLOTS',
        message: `Vòng quay mới phải khai báo đầy đủ danh sách ô thưởng (slots) gồm từ 1 đến ${MAX_LUCKY_SPIN_WHEEL_SLOTS} ô.`,
        maxSlots: MAX_LUCKY_SPIN_WHEEL_SLOTS,
      });
    }
    const rawSlots: unknown[] = dto.slots;

    const freeSpinEnabled =
      dto.freeSpinEnabled !== undefined
        ? this.requireExactBoolean(
            dto.freeSpinEnabled,
            'freeSpinEnabled',
            'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
          )
        : true;
    if (dto.paidSpinEnabled !== undefined) {
      const requestedPaidSpin = this.requireExactBoolean(
        dto.paidSpinEnabled,
        'paidSpinEnabled',
        'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
      );
      if (requestedPaidSpin) {
        throw new ForbiddenException({
          errorCode: 'PAID_SPIN_POLICY_NOT_ENABLED',
          message:
            'Hệ thống không cho phép quay bằng xu; người dùng chỉ được quay bằng lượt miễn phí theo gói đăng ký.',
        });
      }
    }
    // Lượt quay miễn phí lấy theo Gói đăng ký (subscription_plan) và cấm quay bằng xu
    const dailyFreeSpins = 1;
    const paidSpinEnabled = false;
    const paidSpinCostCoin = 20;
    const dailyPaidSpinLimit = 0;
    const exposeWeightsPublicly =
      dto.exposeWeightsPublicly !== undefined
        ? this.requireExactBoolean(
            dto.exposeWeightsPublicly,
            'exposeWeightsPublicly',
            'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
          )
        : false;
    const effectiveAt = this.parseOptionalEffectiveAt(dto.effectiveAt, now);
    const changeReason =
      typeof dto.changeReason === 'string' && dto.changeReason.trim().length > 0
        ? dto.changeReason.trim()
        : null;

    try {
      return await this.dataSource.transaction(async (manager) => {
        const allConfigsIncludingDeleted =
          await this.walletRepository.findAllLuckySpinConfigs(
            manager,
            true,
            true,
          );
        const allConfigs = allConfigsIncludingDeleted.filter(
          (c) => !c.deleted_at,
        );
        const draftCount = allConfigs.filter(
          (c) => String(c.status).toUpperCase() === 'DRAFT',
        ).length;
        this.assertLuckySpinDraftWheelCapacity(draftCount);

        const maxVersion = allConfigsIncludingDeleted.reduce(
          (max, c) => Math.max(max, Number(c.version ?? 1)),
          1,
        );
        const nextVersion = maxVersion + 1;
        const effectiveCheckTime = new Date(
          Math.max(now.getTime(), effectiveAt.getTime()),
        );

        const normalizedSlots: Array<{
          name: string;
          rewardType: AdminLuckySpinRewardType;
          probabilityWeight: number;
          coinAmount: number;
          extraSpins: number;
          voucherId: string | null;
          voucherCampaignCode: string | null;
          sortOrder: number;
          isActive: boolean;
        }> = [];
        let totalActivePctBp = 0;
        for (let idx = 0; idx < rawSlots.length; idx += 1) {
          const rawSlot = rawSlots[idx];
          if (
            rawSlot === null ||
            typeof rawSlot !== 'object' ||
            Array.isArray(rawSlot)
          ) {
            throw new UnprocessableEntityException({
              errorCode: 'INVALID_LUCKY_SPIN_WHEEL_SLOTS',
              message: `Ô thưởng thứ ${idx + 1} không hợp lệ (phải là object).`,
              slotIndex: idx,
            });
          }
          const slot = rawSlot as Record<string, unknown>;
          const rawPct =
            slot.probabilityPct !== undefined
              ? slot.probabilityPct
              : slot.targetProbabilityPct;
          const pctBp = this.parseOptionalTargetProbabilityPctBp(rawPct);
          if (pctBp === null) {
            throw new UnprocessableEntityException({
              errorCode: 'INVALID_LUCKY_SPIN_WEIGHT',
              message: `Ô thưởng thứ ${idx + 1} bắt buộc khai báo tỉ lệ rơi probabilityPct (> 0 đến <= 100).`,
              slotIndex: idx,
            });
          }
          const rawExtraSpins =
            slot.extraSpins !== undefined
              ? slot.extraSpins
              : slot.extraSpinCount;
          const normalized =
            await this.validateAndNormalizeAdminLuckySpinSlotInput(
              manager,
              {
                name: slot.name !== undefined ? slot.name : slot.label,
                rewardType: slot.rewardType,
                probabilityWeight: pctBp / 100,
                coinAmount: slot.coinAmount,
                extraSpins: rawExtraSpins,
                voucherId: slot.voucherId,
                voucherCampaignCode: slot.voucherCampaignCode,
                sortOrder:
                  slot.sortOrder !== undefined && slot.sortOrder !== null
                    ? slot.sortOrder
                    : idx,
                isActive: slot.isActive,
              },
              effectiveCheckTime,
            );
          if (normalized.isActive) {
            totalActivePctBp += pctBp;
          }
          normalizedSlots.push(normalized);
        }

        if (totalActivePctBp > MAX_LUCKY_SPIN_TOTAL_PROBABILITY_PCT * 100) {
          throw this.buildLuckySpinTotalProbabilityExceededError(
            totalActivePctBp,
            nextVersion,
          );
        }

        const auditTrail = this.appendLuckySpinAuditEntry([], {
          action: 'CREATE_WHEEL',
          adminUserId: normalizedAdminId,
          configVersion: nextVersion,
          slotsCount: normalizedSlots.length,
          totalActiveProbabilityPct: totalActivePctBp / 100,
          changeReason,
          at: now.toISOString(),
        });

        const savedConfig =
          await this.walletRepository.insertDraftLuckySpinConfig(manager, {
            version: nextVersion,
            name,
            dailyFreeSpins,
            freeSpinEnabled,
            paidSpinEnabled,
            paidSpinCostCoin,
            dailyPaidSpinLimit,
            exposeWeightsPublicly,
            effectiveAt,
            adminUserId: normalizedAdminId,
            changeReason,
            auditTrail,
            now,
          });

        const insertedSlots: LuckySpinRewardRow[] = [];
        for (const slot of normalizedSlots) {
          const inserted =
            await this.walletRepository.insertLuckySpinRewardSlot(manager, {
              configVersion: nextVersion,
              name: slot.name,
              rewardType: slot.rewardType,
              coinAmount: slot.coinAmount,
              extraSpins: slot.extraSpins,
              voucherId: slot.voucherId,
              voucherCampaignCode: slot.voucherCampaignCode,
              probabilityWeight: slot.probabilityWeight,
              sortOrder: slot.sortOrder,
              isActive: slot.isActive,
              slotMetadata: {
                createdByAdminId: normalizedAdminId,
                createdAt: now.toISOString(),
                createdWithWheel: true,
              },
              now,
            });
          insertedSlots.push(inserted);
        }

        const mappedCreated = this.buildAdminLuckySpinConfigVersionDto(
          savedConfig,
          insertedSlots,
        );
        await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
          adminUserId: normalizedAdminId,
          action: 'CREATE_LUCKY_SPIN_WHEEL',
          entityType: 'LUCKY_SPIN_CONFIG',
          entityId: `v${nextVersion}`,
          beforeData: null,
          afterData: mappedCreated as unknown as Record<string, unknown>,
          metadata: {
            configVersion: nextVersion,
            slotsCount: insertedSlots.length,
            totalActiveProbabilityPct: totalActivePctBp / 100,
            draftWheelsCount: draftCount + 1,
            changeReason,
          },
          now,
        });

        return mappedCreated;
      });
    } catch (error: unknown) {
      if (pgErrorCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'LUCKY_SPIN_VERSION_CONFLICT',
          message:
            'Xung đột phiên bản khi thêm vòng quay mới do thao tác đồng thời; vui lòng tải lại.',
        });
      }
      throw error;
    }
  }

  /**
   * M10: `DELETE /api/v1/admin/lucky-spin/wheels/:configVersion`
   * Xóa 1 vòng quay may mắn (hỗ trợ cả bản nháp `DRAFT` lẫn vòng quay `PUBLISHED` / `ARCHIVED`).
   * Khi vòng quay đã xuất bản hoặc đã có lịch sử `lucky_spin_log`, hệ thống tự động xóa mềm (`deleted_at`)
   * để bảo toàn khóa ngoại `lucky_spin_log.reward_id` và lịch sử kiểm toán.
   */
  async deleteAdminLuckySpinWheel(
    adminUserId: number,
    configVersionParam: string,
  ): Promise<DeleteAdminLuckySpinWheelResponseDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const trimmed =
      typeof configVersionParam === 'string' ? configVersionParam.trim() : '';
    const configVersion = this.requireBoundedSafeInteger(
      /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN,
      'configVersion',
      1,
      1_000_000,
      'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
    );
    const now = new Date();

    return this.dataSource.transaction(async (manager) => {
      const target = await this.walletRepository.findLuckySpinConfigByVersion(
        manager,
        configVersion,
        true,
      );
      if (!target) {
        throw new NotFoundException({
          errorCode: 'LUCKY_SPIN_CONFIG_NOT_FOUND',
          message: `Không tìm thấy vòng quay v${configVersion}.`,
          configVersion,
        });
      }
      const targetStatus = String(target.status).toUpperCase();

      const slotRows =
        await this.walletRepository.findLuckySpinRewardsByVersion(
          manager,
          configVersion,
          true,
          true,
        );
      const beforeDto = this.buildAdminLuckySpinConfigVersionDto(
        target,
        slotRows,
      );

      const result = await this.walletRepository.deleteLuckySpinWheel(manager, {
        configVersion,
        status: targetStatus,
        adminUserId: normalizedAdminId,
        now,
      });
      if (!result.deletedConfig) {
        throw new ConflictException({
          errorCode: 'LUCKY_SPIN_VERSION_CONFLICT',
          message: `Vòng quay v${configVersion} vừa thay đổi trạng thái đồng thời; vui lòng tải lại.`,
          configVersion,
        });
      }

      await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
        adminUserId: normalizedAdminId,
        action: 'DELETE_LUCKY_SPIN_WHEEL',
        entityType: 'LUCKY_SPIN_CONFIG',
        entityId: `v${configVersion}`,
        beforeData: beforeDto as unknown as Record<string, unknown>,
        afterData: {
          deleted: true,
          configVersion,
          previousStatus: targetStatus,
          deletedSlotsCount: result.deletedSlotsCount,
        },
        metadata: { configVersion, previousStatus: targetStatus },
        now,
      });

      return {
        deleted: true,
        configVersion,
        deletedSlotsCount: result.deletedSlotsCount,
      };
    });
  }

  /**
   * M10 (P36): `GET /api/v1/admin/lucky-spin/rewards`
   * Trả danh sách các ô phần thưởng kèm trọng số và xác suất chuẩn hóa (%) của phiên bản mục tiêu
   * (mặc định ưu tiên `DRAFT` đang mở, nếu không có thì lấy `PUBLISHED`).
   */
  async listAdminLuckySpinRewards(
    query: GetAdminLuckySpinRewardsQueryDto = {},
  ): Promise<AdminLuckySpinRewardListResponseDto> {
    const manager = this.dataSource.manager;
    const includeInactive = query.includeInactive ?? true;
    const allConfigsIncludingDeleted =
      await this.walletRepository.findAllLuckySpinConfigs(manager, false, true);
    const allConfigs = allConfigsIncludingDeleted.filter((c) => !c.deleted_at);

    let targetConfig: LuckySpinConfigRow | null = null;
    if (query.configVersion !== undefined) {
      targetConfig =
        allConfigs.find(
          (c) => Number(c.version) === Number(query.configVersion),
        ) ?? null;
      if (!targetConfig) {
        throw new NotFoundException({
          errorCode: 'LUCKY_SPIN_CONFIG_NOT_FOUND',
          message: `Không tìm thấy phiên bản cấu hình Vòng quay may mắn v${query.configVersion}.`,
          configVersion: query.configVersion,
        });
      }
    } else {
      targetConfig =
        allConfigs.find((c) => String(c.status).toUpperCase() === 'DRAFT') ??
        allConfigs.find(
          (c) => String(c.status).toUpperCase() === 'PUBLISHED',
        ) ??
        allConfigs[0] ??
        null;
      if (!targetConfig && allConfigsIncludingDeleted.length > 0) {
        return {
          configVersion: 1,
          configStatus: 'ARCHIVED',
          totalActiveWeight: 0,
          totalNormalizedPct: 0,
          items: [],
          slots: [],
        };
      }
    }

    const configVersion = Number(targetConfig?.version ?? 1);
    const rawStatus = String(targetConfig?.status ?? 'PUBLISHED').toUpperCase();
    const configStatus: AdminLuckySpinConfigStatus = (
      ADMIN_LUCKY_SPIN_STATUSES as readonly string[]
    ).includes(rawStatus)
      ? (rawStatus as AdminLuckySpinConfigStatus)
      : 'PUBLISHED';

    const rows = await this.walletRepository.findLuckySpinRewardsByVersion(
      manager,
      configVersion,
      includeInactive,
    );
    const { slots, totalActiveWeight, totalNormalizedPct } =
      this.mapAdminLuckySpinRewardSlots(rows, configVersion);

    return {
      configVersion,
      configStatus,
      totalActiveWeight,
      totalNormalizedPct,
      items: slots,
      slots,
    };
  }

  /**
   * M10 (P36): `POST /api/v1/admin/lucky-spin/rewards`
   * Thêm ô phần thưởng mới vào bản nháp `DRAFT` (hỗ trợ `autoCreateDraft=true` và `targetProbabilityPct`),
   * tự động tính lại toàn bộ % tỉ lệ rơi cho tất cả các ô đang bật.
   */
  async createAdminLuckySpinReward(
    adminUserId: number,
    dto: CreateAdminLuckySpinRewardDto,
  ): Promise<AdminLuckySpinRewardMutationResponseDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const shouldAutoCreateDraft = this.parseAutoCreateDraftFlag(
      dto.autoCreateDraft,
    );
    const targetPctBp = this.parseOptionalTargetProbabilityPctBp(
      dto.targetProbabilityPct !== undefined
        ? dto.targetProbabilityPct
        : dto.probabilityPct,
    );
    const now = new Date();

    return this.dataSource.transaction(async (manager) => {
      const allConfigs = await this.walletRepository.findAllLuckySpinConfigs(
        manager,
        true,
      );
      let draftRow =
        allConfigs.find((c) => String(c.status).toUpperCase() === 'DRAFT') ??
        null;
      const publishedRow =
        allConfigs.find(
          (c) => String(c.status).toUpperCase() === 'PUBLISHED',
        ) ?? null;
      let autoCreatedDraft = false;

      if (dto.configVersion !== undefined && dto.configVersion !== null) {
        const targetVer = this.requireBoundedSafeInteger(
          dto.configVersion,
          'configVersion',
          1,
          1_000_000,
          'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
        );
        const existingTarget = allConfigs.find(
          (c) => Number(c.version) === targetVer,
        );
        const isCurrentPublishedAndAutoDraft =
          shouldAutoCreateDraft &&
          existingTarget &&
          String(existingTarget.status).toUpperCase() === 'PUBLISHED';

        if (
          existingTarget &&
          String(existingTarget.status).toUpperCase() !== 'DRAFT' &&
          !isCurrentPublishedAndAutoDraft
        ) {
          throw new ConflictException({
            errorCode: 'LUCKY_SPIN_PUBLISHED_IMMUTABLE',
            message: `Phiên bản v${targetVer} (${existingTarget.status}) là bất biến; không được thêm ô phần thưởng vào phiên bản đã phát hành.`,
            configVersion: targetVer,
            status: existingTarget.status,
          });
        }
        if (
          existingTarget &&
          String(existingTarget.status).toUpperCase() === 'DRAFT'
        ) {
          draftRow = existingTarget;
        } else if (!existingTarget && draftRow) {
          throw new ConflictException({
            errorCode: 'LUCKY_SPIN_VERSION_CONFLICT',
            message: `Không tìm thấy vòng quay bản nháp DRAFT v${targetVer} để thêm ô phần thưởng.`,
            currentDraftVersion: Number(draftRow.version),
            requestedConfigVersion: targetVer,
          });
        }
      }

      if (!draftRow) {
        if (!shouldAutoCreateDraft) {
          throw new ConflictException({
            errorCode: 'LUCKY_SPIN_PUBLISHED_IMMUTABLE',
            message:
              'Hiện không có bản nháp DRAFT nào đang mở; phiên bản PUBLISHED hiện tại là bất biến. Vui lòng tạo bản nháp DRAFT qua PUT /api/v1/admin/lucky-spin/config (hoặc gửi autoCreateDraft=true) trước khi thêm ô thưởng.',
          });
        }
        const ensured = await this.ensureDraftLuckySpinConfigInTx(manager, {
          adminUserId: normalizedAdminId,
          allConfigs,
          publishedRow,
          now,
          changeReason: 'Tự động tạo bản nháp khi thêm ô phần thưởng mới',
        });
        draftRow = ensured.draftRow;
        autoCreatedDraft = ensured.autoCreatedDraft;
      }

      const draftVersion = Number(draftRow.version);
      const effectiveCheckTime = draftRow.effective_at
        ? new Date(
            Math.max(now.getTime(), new Date(draftRow.effective_at).getTime()),
          )
        : now;

      const rawInputWeight =
        dto.probabilityWeight !== undefined
          ? dto.probabilityWeight
          : dto.weight !== undefined
            ? dto.weight
            : targetPctBp !== null
              ? targetPctBp / 100
              : undefined;

      const normalizedSlot =
        await this.validateAndNormalizeAdminLuckySpinSlotInput(
          manager,
          {
            name: dto.name !== undefined ? dto.name : dto.label,
            rewardType: dto.rewardType,
            probabilityWeight: rawInputWeight,
            coinAmount: dto.coinAmount,
            extraSpins:
              dto.extraSpins !== undefined
                ? dto.extraSpins
                : dto.extraSpinCount,
            voucherId: dto.voucherId,
            voucherCampaignCode: dto.voucherCampaignCode,
            sortOrder: dto.sortOrder,
            isActive: dto.isActive,
          },
          effectiveCheckTime,
        );

      const inserted = await this.walletRepository.insertLuckySpinRewardSlot(
        manager,
        {
          configVersion: draftVersion,
          name: normalizedSlot.name,
          rewardType: normalizedSlot.rewardType,
          coinAmount: normalizedSlot.coinAmount,
          extraSpins: normalizedSlot.extraSpins,
          voucherId: normalizedSlot.voucherId,
          voucherCampaignCode: normalizedSlot.voucherCampaignCode,
          probabilityWeight: normalizedSlot.probabilityWeight,
          sortOrder: normalizedSlot.sortOrder,
          isActive: normalizedSlot.isActive,
          slotMetadata: {
            createdByAdminId: normalizedAdminId,
            createdAt: now.toISOString(),
          },
          now,
        },
      );

      if (targetPctBp !== null && normalizedSlot.isActive) {
        await this.rebalanceActiveDraftSlotWeightsByTargetPctInTx(manager, {
          draftVersion,
          targetSlotId: Number(inserted.id),
          targetPctBp,
          adminUserId: normalizedAdminId,
          now,
        });
      }

      const allDraftSlots =
        await this.walletRepository.findLuckySpinRewardsByVersion(
          manager,
          draftVersion,
          true,
        );
      this.assertLuckySpinTotalProbabilityWithinLimit(
        allDraftSlots,
        draftVersion,
      );
      const { slots, totalActiveWeight, totalNormalizedPct } =
        this.mapAdminLuckySpinRewardSlots(allDraftSlots, draftVersion);
      const mappedSlot =
        slots.find((s) => s.id === Number(inserted.id)) ??
        this.mapAdminLuckySpinRewardSlots([inserted], draftVersion).slots[0];

      await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
        adminUserId: normalizedAdminId,
        action: 'CREATE_LUCKY_SPIN_DRAFT_REWARD_SLOT',
        entityType: 'LUCKY_SPIN_REWARD',
        entityId: String(inserted.id),
        beforeData: null,
        afterData: mappedSlot as unknown as Record<string, unknown>,
        metadata: {
          configVersion: draftVersion,
          autoCreatedDraft,
          totalActiveWeight,
          totalNormalizedPct,
        },
        now,
      });

      return {
        ...mappedSlot,
        totalActiveWeight,
        totalNormalizedPct,
        autoCreatedDraft,
        slots,
      };
    });
  }

  /**
   * M10 (P36): `PATCH /api/v1/admin/lucky-spin/rewards/:id`
   * Chỉnh sửa bất kỳ ô phần thưởng nào trên bản nháp `DRAFT` (hỗ trợ `autoCreateDraft=true` và `targetProbabilityPct`),
   * tự động tính lại toàn bộ % tỉ lệ rơi cho tất cả các ô đang bật.
   */
  async updateAdminLuckySpinReward(
    adminUserId: number,
    idParam: string,
    dto: UpdateAdminLuckySpinRewardDto,
  ): Promise<AdminLuckySpinRewardMutationResponseDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const requestedRewardId = this.parsePositiveRewardSlotId(idParam);
    const shouldAutoCreateDraft = this.parseAutoCreateDraftFlag(
      dto.autoCreateDraft,
    );
    const targetPctBp = this.parseOptionalTargetProbabilityPctBp(
      dto.targetProbabilityPct !== undefined
        ? dto.targetProbabilityPct
        : dto.probabilityPct,
    );
    const now = new Date();

    return this.dataSource.transaction(async (manager) => {
      let existingSlot =
        await this.walletRepository.findLuckySpinRewardByIdForUpdate(
          manager,
          requestedRewardId,
        );
      if (!existingSlot) {
        throw new NotFoundException({
          errorCode: 'LUCKY_SPIN_REWARD_NOT_FOUND',
          message: `Không tìm thấy ô phần thưởng Vòng quay may mắn #${requestedRewardId}.`,
          rewardId: requestedRewardId,
        });
      }

      let rewardId = requestedRewardId;
      let slotVersion = Number(existingSlot.config_version ?? 1);
      let slotConfig = await this.walletRepository.findLuckySpinConfigByVersion(
        manager,
        slotVersion,
        true,
      );
      let autoCreatedDraft = false;

      if (!slotConfig || String(slotConfig.status).toUpperCase() !== 'DRAFT') {
        const currentStatusUpper = String(
          slotConfig?.status ?? 'PUBLISHED',
        ).toUpperCase();
        if (shouldAutoCreateDraft && currentStatusUpper === 'PUBLISHED') {
          const allConfigs =
            await this.walletRepository.findAllLuckySpinConfigs(manager, true);
          const publishedRow =
            allConfigs.find(
              (c) => String(c.status).toUpperCase() === 'PUBLISHED',
            ) ?? slotConfig;
          const ensured = await this.ensureDraftLuckySpinConfigInTx(manager, {
            adminUserId: normalizedAdminId,
            allConfigs,
            publishedRow: publishedRow ?? null,
            now,
            changeReason: `Tự động tạo bản nháp khi chỉnh sửa ô phần thưởng #${requestedRewardId}`,
            sourceSlotId: requestedRewardId,
          });
          autoCreatedDraft = ensured.autoCreatedDraft;
          const mappedDraftSlot =
            ensured.clonedSlotMap.get(requestedRewardId) ?? null;
          if (!mappedDraftSlot) {
            throw new NotFoundException({
              errorCode: 'LUCKY_SPIN_REWARD_NOT_FOUND',
              message: `Ô phần thưởng #${requestedRewardId} đã bị xóa khỏi bản nháp v${Number(ensured.draftRow.version)}.`,
              rewardId: requestedRewardId,
            });
          }
          existingSlot = mappedDraftSlot;
          rewardId = Number(mappedDraftSlot.id);
          slotVersion = Number(ensured.draftRow.version);
          slotConfig = ensured.draftRow;
        } else {
          throw new ConflictException({
            errorCode: 'LUCKY_SPIN_PUBLISHED_IMMUTABLE',
            message: `Ô phần thưởng #${rewardId} thuộc phiên bản v${slotVersion} (${slotConfig?.status ?? 'PUBLISHED'}) là bất biến; không được chỉnh sửa sau khi đã phát hành.`,
            rewardId,
            configVersion: slotVersion,
            status: slotConfig?.status ?? 'PUBLISHED',
          });
        }
      }

      if (
        dto.configVersion !== undefined &&
        dto.configVersion !== null &&
        !shouldAutoCreateDraft
      ) {
        const requestedVer = this.requireBoundedSafeInteger(
          dto.configVersion,
          'configVersion',
          1,
          1_000_000,
          'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
        );
        if (requestedVer !== slotVersion) {
          const targetCfg =
            await this.walletRepository.findLuckySpinConfigByVersion(
              manager,
              requestedVer,
            );
          if (targetCfg && String(targetCfg.status).toUpperCase() !== 'DRAFT') {
            throw new ConflictException({
              errorCode: 'LUCKY_SPIN_PUBLISHED_IMMUTABLE',
              message: `Phiên bản v${requestedVer} (${targetCfg.status}) là bất biến.`,
              configVersion: requestedVer,
              status: targetCfg.status,
            });
          }
          throw new ConflictException({
            errorCode: 'LUCKY_SPIN_VERSION_CONFLICT',
            message: `Ô phần thưởng #${rewardId} thuộc bản nháp v${slotVersion}, không khớp configVersion=v${requestedVer}.`,
            rewardId,
            slotConfigVersion: slotVersion,
            requestedConfigVersion: requestedVer,
          });
        }
      }

      const existingRewardTypeUpper = String(existingSlot.reward_type ?? 'COIN')
        .trim()
        .toUpperCase();
      const fallbackRewardType =
        existingRewardTypeUpper === 'EMPTY' ? 'NONE' : existingRewardTypeUpper;
      const mergedRewardType =
        dto.rewardType !== undefined ? dto.rewardType : fallbackRewardType;
      const nextTypeUpper =
        typeof mergedRewardType === 'string'
          ? mergedRewardType.trim().toUpperCase()
          : '';

      const mergedCoinAmount =
        dto.coinAmount !== undefined
          ? dto.coinAmount
          : nextTypeUpper === 'COIN'
            ? Number(existingSlot.coin_amount ?? 0)
            : 0;

      const rawDtoExtraSpins =
        dto.extraSpins !== undefined ? dto.extraSpins : dto.extraSpinCount;
      const mergedExtraSpins =
        rawDtoExtraSpins !== undefined
          ? rawDtoExtraSpins
          : nextTypeUpper === 'EXTRA_SPIN'
            ? Number(existingSlot.extra_spins ?? 0)
            : 0;

      const mergedVoucherId =
        dto.voucherId !== undefined
          ? dto.voucherId
          : nextTypeUpper === 'VOUCHER' && dto.voucherCampaignCode === undefined
            ? (existingSlot.voucher_id ?? null)
            : null;
      const mergedVoucherCampaignCode =
        dto.voucherCampaignCode !== undefined
          ? dto.voucherCampaignCode
          : nextTypeUpper === 'VOUCHER' && dto.voucherId === undefined
            ? (existingSlot.voucher_campaign_code ?? null)
            : null;

      const effectiveCheckTime = slotConfig.effective_at
        ? new Date(
            Math.max(
              now.getTime(),
              new Date(slotConfig.effective_at).getTime(),
            ),
          )
        : now;

      const mergedWeightInput =
        dto.probabilityWeight !== undefined
          ? dto.probabilityWeight
          : dto.weight !== undefined
            ? dto.weight
            : targetPctBp !== null
              ? targetPctBp / 100
              : Number(existingSlot.probability_weight);

      const normalizedSlot =
        await this.validateAndNormalizeAdminLuckySpinSlotInput(
          manager,
          {
            name:
              dto.name !== undefined
                ? dto.name
                : dto.label !== undefined
                  ? dto.label
                  : existingSlot.name,
            rewardType: mergedRewardType,
            probabilityWeight: mergedWeightInput,
            coinAmount: mergedCoinAmount,
            extraSpins: mergedExtraSpins,
            voucherId: mergedVoucherId,
            voucherCampaignCode: mergedVoucherCampaignCode,
            sortOrder:
              dto.sortOrder !== undefined
                ? dto.sortOrder
                : Number(existingSlot.sort_order ?? 0),
            isActive:
              dto.isActive !== undefined
                ? dto.isActive
                : Boolean(existingSlot.is_active),
          },
          effectiveCheckTime,
        );

      const updated = await this.walletRepository.updateLuckySpinRewardSlot(
        manager,
        {
          id: rewardId,
          configVersion: slotVersion,
          name: normalizedSlot.name,
          rewardType: normalizedSlot.rewardType,
          coinAmount: normalizedSlot.coinAmount,
          extraSpins: normalizedSlot.extraSpins,
          voucherId: normalizedSlot.voucherId,
          voucherCampaignCode: normalizedSlot.voucherCampaignCode,
          probabilityWeight: normalizedSlot.probabilityWeight,
          sortOrder: normalizedSlot.sortOrder,
          isActive: normalizedSlot.isActive,
          slotMetadata: {
            ...(existingSlot.slot_metadata ?? {}),
            updatedByAdminId: normalizedAdminId,
            updatedAt: now.toISOString(),
          },
          now,
        },
      );
      if (!updated) {
        throw new NotFoundException({
          errorCode: 'LUCKY_SPIN_REWARD_NOT_FOUND',
          message: `Không thể cập nhật ô phần thưởng #${rewardId}.`,
        });
      }

      if (targetPctBp !== null && normalizedSlot.isActive) {
        await this.rebalanceActiveDraftSlotWeightsByTargetPctInTx(manager, {
          draftVersion: slotVersion,
          targetSlotId: rewardId,
          targetPctBp,
          adminUserId: normalizedAdminId,
          now,
        });
      }

      const allDraftSlots =
        await this.walletRepository.findLuckySpinRewardsByVersion(
          manager,
          slotVersion,
          true,
        );
      this.assertLuckySpinTotalProbabilityWithinLimit(
        allDraftSlots,
        slotVersion,
      );
      const { slots, totalActiveWeight, totalNormalizedPct } =
        this.mapAdminLuckySpinRewardSlots(allDraftSlots, slotVersion);
      const mappedUpdated =
        slots.find((s) => s.id === rewardId) ??
        this.mapAdminLuckySpinRewardSlots([updated], slotVersion).slots[0];

      await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
        adminUserId: normalizedAdminId,
        action: 'UPDATE_LUCKY_SPIN_DRAFT_REWARD_SLOT',
        entityType: 'LUCKY_SPIN_REWARD',
        entityId: String(rewardId),
        beforeData: {
          id: Number(existingSlot.id),
          configVersion: slotVersion,
          name: existingSlot.name,
          rewardType: existingSlot.reward_type,
          coinAmount: Number(existingSlot.coin_amount),
          extraSpins: Number(existingSlot.extra_spins ?? 0),
          voucherId: existingSlot.voucher_id ?? null,
          voucherCampaignCode: existingSlot.voucher_campaign_code ?? null,
          probabilityWeight: Number(existingSlot.probability_weight),
          sortOrder: Number(existingSlot.sort_order ?? 0),
          isActive: Boolean(existingSlot.is_active),
        },
        afterData: mappedUpdated as unknown as Record<string, unknown>,
        metadata: {
          configVersion: slotVersion,
          autoCreatedDraft,
          totalActiveWeight,
          totalNormalizedPct,
        },
        now,
      });

      return {
        ...mappedUpdated,
        totalActiveWeight,
        totalNormalizedPct,
        autoCreatedDraft,
        slots,
      };
    });
  }

  /**
   * M10 (P36): `DELETE /api/v1/admin/lucky-spin/rewards/:id`
   * Xóa bất kỳ ô phần thưởng nào khỏi bản nháp `DRAFT` (hỗ trợ `?autoCreateDraft=true`),
   * tự động tính lại toàn bộ % tỉ lệ rơi cho tất cả các ô còn lại.
   */
  async deleteAdminLuckySpinReward(
    adminUserId: number,
    idParam: string,
    query: DeleteAdminLuckySpinRewardQueryDto = {},
  ): Promise<DeleteAdminLuckySpinRewardResponseDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const requestedRewardId = this.parsePositiveRewardSlotId(idParam);
    const shouldAutoCreateDraft = Boolean(query?.autoCreateDraft);
    const now = new Date();

    return this.dataSource.transaction(async (manager) => {
      let existingSlot =
        await this.walletRepository.findLuckySpinRewardByIdForUpdate(
          manager,
          requestedRewardId,
        );
      if (!existingSlot) {
        throw new NotFoundException({
          errorCode: 'LUCKY_SPIN_REWARD_NOT_FOUND',
          message: `Không tìm thấy ô phần thưởng Vòng quay may mắn #${requestedRewardId}.`,
          rewardId: requestedRewardId,
        });
      }

      let rewardId = requestedRewardId;
      let slotVersion = Number(existingSlot.config_version ?? 1);
      const slotConfig =
        await this.walletRepository.findLuckySpinConfigByVersion(
          manager,
          slotVersion,
          true,
        );
      let autoCreatedDraft = false;

      if (!slotConfig || String(slotConfig.status).toUpperCase() !== 'DRAFT') {
        const currentStatusUpper = String(
          slotConfig?.status ?? 'PUBLISHED',
        ).toUpperCase();
        if (shouldAutoCreateDraft && currentStatusUpper === 'PUBLISHED') {
          const allConfigs =
            await this.walletRepository.findAllLuckySpinConfigs(manager, true);
          const publishedRow =
            allConfigs.find(
              (c) => String(c.status).toUpperCase() === 'PUBLISHED',
            ) ?? slotConfig;
          const ensured = await this.ensureDraftLuckySpinConfigInTx(manager, {
            adminUserId: normalizedAdminId,
            allConfigs,
            publishedRow: publishedRow ?? null,
            now,
            changeReason: `Tự động tạo bản nháp khi xóa ô phần thưởng #${requestedRewardId}`,
            sourceSlotId: requestedRewardId,
          });
          autoCreatedDraft = ensured.autoCreatedDraft;
          const mappedDraftSlot =
            ensured.clonedSlotMap.get(requestedRewardId) ?? null;
          if (!mappedDraftSlot) {
            throw new NotFoundException({
              errorCode: 'LUCKY_SPIN_REWARD_NOT_FOUND',
              message: `Ô phần thưởng #${requestedRewardId} đã bị xóa khỏi bản nháp v${Number(ensured.draftRow.version)}.`,
              rewardId: requestedRewardId,
            });
          }
          existingSlot = mappedDraftSlot;
          rewardId = Number(mappedDraftSlot.id);
          slotVersion = Number(ensured.draftRow.version);
        } else {
          throw new ConflictException({
            errorCode: 'LUCKY_SPIN_PUBLISHED_IMMUTABLE',
            message: `Ô phần thưởng #${rewardId} thuộc phiên bản v${slotVersion} (${slotConfig?.status ?? 'PUBLISHED'}) là bất biến; không được xóa khỏi phiên bản đã phát hành.`,
            rewardId,
            configVersion: slotVersion,
            status: slotConfig?.status ?? 'PUBLISHED',
          });
        }
      }

      const deleted = await this.walletRepository.deleteLuckySpinRewardSlot(
        manager,
        rewardId,
        slotVersion,
      );
      if (!deleted) {
        throw new NotFoundException({
          errorCode: 'LUCKY_SPIN_REWARD_NOT_FOUND',
          message: `Không tìm thấy ô phần thưởng #${rewardId} trên bản nháp v${slotVersion}.`,
        });
      }

      const remainingRows =
        await this.walletRepository.findLuckySpinRewardsByVersion(
          manager,
          slotVersion,
          true,
        );
      const { slots, totalActiveWeight, totalNormalizedPct } =
        this.mapAdminLuckySpinRewardSlots(remainingRows, slotVersion);

      await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
        adminUserId: normalizedAdminId,
        action: 'DELETE_LUCKY_SPIN_DRAFT_REWARD_SLOT',
        entityType: 'LUCKY_SPIN_REWARD',
        entityId: String(rewardId),
        beforeData: {
          id: Number(existingSlot.id),
          configVersion: slotVersion,
          name: existingSlot.name,
          rewardType: existingSlot.reward_type,
          probabilityWeight: Number(existingSlot.probability_weight),
        },
        afterData: {
          deleted: true,
          deletedRewardId: rewardId,
          configVersion: slotVersion,
          remainingActiveWeight: totalActiveWeight,
          totalNormalizedPct,
        },
        metadata: {
          configVersion: slotVersion,
          autoCreatedDraft,
        },
        now,
      });

      return {
        deleted: true,
        deletedRewardId: rewardId,
        configVersion: slotVersion,
        remainingActiveWeight: totalActiveWeight,
        totalActiveWeight,
        totalNormalizedPct,
        autoCreatedDraft,
        slots,
      };
    });
  }

  /**
   * M10 (P36): `POST /api/v1/admin/lucky-spin/publish`
   * Phát hành nguyên tử bản nháp `DRAFT` sang `PUBLISHED`:
   * - Khóa toàn bộ các phiên bản `lucky_spin_config` + các ô thưởng của `DRAFT` (`FOR UPDATE`).
   * - Kiểm tra lại từng ô thưởng đang bật (bao gồm kiểm tra lại kho `voucher` & `voucher_code AVAILABLE` với khóa dòng).
   * - Đóng băng `slots_snapshot` bất biến, lưu trữ bản `PUBLISHED` cũ sang `ARCHIVED`, nâng `DRAFT` -> `PUBLISHED`
   *   và ghi nhật ký kiểm toán `billing_audit_log` trong cùng 1 transaction.
   */
  async publishAdminLuckySpin(
    adminUserId: number,
    dto: PublishAdminLuckySpinDto = {},
  ): Promise<PublishAdminLuckySpinResponseDto> {
    const normalizedAdminId = this.validateAdminActorId(adminUserId);
    const now = new Date();

    try {
      return await this.dataSource.transaction(async (manager) => {
        const allConfigs = await this.walletRepository.findAllLuckySpinConfigs(
          manager,
          true,
        );
        const draftRows = allConfigs.filter(
          (c) => String(c.status).toUpperCase() === 'DRAFT',
        );

        if (draftRows.length === 0) {
          throw new ConflictException({
            errorCode: 'LUCKY_SPIN_NO_DRAFT_TO_PUBLISH',
            message:
              'Hiện không có bản nháp DRAFT nào đang chờ phát hành. Vui lòng tạo bản nháp mới trước khi publish.',
          });
        }

        const rawExpectedVer =
          dto.configVersion !== undefined
            ? dto.configVersion
            : dto.expectedDraftVersion;
        let draftRow: LuckySpinConfigRow;
        if (rawExpectedVer !== undefined && rawExpectedVer !== null) {
          const expectedVer = this.requireBoundedSafeInteger(
            rawExpectedVer,
            'configVersion',
            1,
            1_000_000,
            'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
          );
          const matchedDraft = draftRows.find(
            (c) => Number(c.version) === expectedVer,
          );
          if (!matchedDraft) {
            throw new ConflictException({
              errorCode: 'LUCKY_SPIN_VERSION_CONFLICT',
              message: `Phiên bản v${expectedVer} không phải là vòng quay bản nháp DRAFT đang chờ phát hành.`,
              draftVersions: draftRows.map((c) => Number(c.version)),
              expectedDraftVersion: expectedVer,
            });
          }
          draftRow = matchedDraft;
        } else if (draftRows.length === 1) {
          draftRow = draftRows[0];
        } else {
          throw new ConflictException({
            errorCode: 'LUCKY_SPIN_DRAFT_VERSION_REQUIRED',
            message:
              'Đang có nhiều vòng quay bản nháp DRAFT; vui lòng chỉ định configVersion của vòng quay cần xuất bản.',
            draftVersions: draftRows.map((c) => Number(c.version)),
          });
        }
        const draftVersion = Number(draftRow.version);

        const fallbackEffectiveAt = draftRow.effective_at
          ? new Date(draftRow.effective_at)
          : now;
        const effectiveAt = this.parseOptionalEffectiveAt(
          dto.effectiveAt,
          fallbackEffectiveAt,
        );
        const effectiveCheckTime = new Date(
          Math.max(now.getTime(), effectiveAt.getTime()),
        );

        const allDraftSlots =
          await this.walletRepository.findLuckySpinRewardsByVersion(
            manager,
            draftVersion,
            true,
            true,
          );
        const activeSlots = allDraftSlots.filter((s) => Boolean(s.is_active));
        if (activeSlots.length === 0) {
          throw new UnprocessableEntityException({
            errorCode: 'LUCKY_SPIN_EMPTY_ACTIVE_SLOTS',
            message:
              'Bản nháp DRAFT phải có ít nhất 1 ô phần thưởng đang kích hoạt (isActive=true) với trọng số > 0 trước khi phát hành.',
            configVersion: draftVersion,
          });
        }

        for (const slot of activeSlots) {
          const slotTypeUpper = String(slot.reward_type ?? '')
            .trim()
            .toUpperCase();
          await this.validateAndNormalizeAdminLuckySpinSlotInput(
            manager,
            {
              name: slot.name,
              rewardType: slotTypeUpper === 'EMPTY' ? 'NONE' : slotTypeUpper,
              probabilityWeight: Number(slot.probability_weight),
              coinAmount: Number(slot.coin_amount ?? 0),
              extraSpins: Number(slot.extra_spins ?? 0),
              voucherId: slot.voucher_id ?? null,
              voucherCampaignCode: slot.voucher_campaign_code ?? null,
              sortOrder: Number(slot.sort_order ?? 0),
              isActive: true,
            },
            effectiveCheckTime,
          );
        }

        const { slots: mappedActiveSlots, totalActiveWeight } =
          this.mapAdminLuckySpinRewardSlots(activeSlots, draftVersion);
        if (totalActiveWeight <= 0) {
          throw new UnprocessableEntityException({
            errorCode: 'INVALID_LUCKY_SPIN_WEIGHT',
            message:
              'Tổng trọng số xác suất của các ô thưởng đang kích hoạt phải > 0.',
          });
        }
        const totalActivePctBp = this.sumActiveLuckySpinWeightBp(activeSlots);
        if (totalActivePctBp !== MAX_LUCKY_SPIN_TOTAL_PROBABILITY_PCT * 100) {
          throw new UnprocessableEntityException({
            errorCode: 'LUCKY_SPIN_TOTAL_PROBABILITY_NOT_100',
            message: `Tổng tỉ lệ rơi của các ô thưởng đang bật trong vòng quay v${draftVersion} đang là ${totalActivePctBp / 100}%; bắt buộc đúng ${MAX_LUCKY_SPIN_TOTAL_PROBABILITY_PCT}% trước khi xuất bản.`,
            configVersion: draftVersion,
            totalProbabilityPct: totalActivePctBp / 100,
            requiredTotalProbabilityPct: MAX_LUCKY_SPIN_TOTAL_PROBABILITY_PCT,
          });
        }

        const slotsSnapshot: Array<Record<string, unknown>> =
          mappedActiveSlots.map((slot) => ({
            id: slot.id,
            slotId: slot.slotId,
            configVersion: slot.configVersion,
            name: slot.name,
            label: slot.label,
            rewardType: slot.rewardType,
            coinAmount: slot.coinAmount,
            extraSpins: slot.extraSpins,
            voucherId: slot.voucherId,
            voucherCampaignCode: slot.voucherCampaignCode,
            probabilityWeight: slot.probabilityWeight,
            normalizedProbabilityPct: slot.normalizedProbabilityPct,
            sortOrder: slot.sortOrder,
            isActive: true,
          }));

        const changeReason =
          typeof dto.changeReason === 'string' &&
          dto.changeReason.trim().length > 0
            ? dto.changeReason.trim()
            : (draftRow.change_reason ?? null);

        const archivedConfigVersion =
          await this.walletRepository.archivePublishedLuckySpinConfigs(
            manager,
            now,
          );

        const auditTrail = this.appendLuckySpinAuditEntry(
          draftRow.audit_trail,
          {
            action: 'PUBLISH_CONFIG',
            adminUserId: normalizedAdminId,
            configVersion: draftVersion,
            archivedConfigVersion,
            totalActiveWeight,
            activeSlotsCount: mappedActiveSlots.length,
            effectiveAt: effectiveAt.toISOString(),
            changeReason,
            at: now.toISOString(),
          },
        );

        const publishedRow =
          await this.walletRepository.publishDraftLuckySpinConfig(manager, {
            version: draftVersion,
            slotsSnapshot,
            effectiveAt,
            adminUserId: normalizedAdminId,
            changeReason,
            auditTrail,
            now,
          });
        if (!publishedRow) {
          throw new ConflictException({
            errorCode: 'LUCKY_SPIN_VERSION_CONFLICT',
            message:
              'Không thể phát hành bản nháp DRAFT do xung đột cập nhật đồng thời.',
          });
        }

        const publishedConfigDto = this.buildAdminLuckySpinConfigVersionDto(
          publishedRow,
          allDraftSlots,
        );

        await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
          adminUserId: normalizedAdminId,
          action: 'PUBLISH_LUCKY_SPIN_CONFIG',
          entityType: 'LUCKY_SPIN_CONFIG',
          entityId: `v${draftVersion}`,
          beforeData: {
            draftConfigVersion: draftVersion,
            previousPublishedVersion: archivedConfigVersion,
          },
          afterData: publishedConfigDto as unknown as Record<string, unknown>,
          metadata: {
            configVersion: draftVersion,
            archivedConfigVersion,
            activeSlotsCount: mappedActiveSlots.length,
            totalActiveWeight,
            effectiveAt: effectiveAt.toISOString(),
            changeReason,
          },
          now,
        });

        return {
          publishedConfig: publishedConfigDto,
          archivedConfigVersion,
        };
      });
    } catch (error: unknown) {
      if (pgErrorCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'LUCKY_SPIN_VERSION_CONFLICT',
          message:
            'Xung đột phiên bản phát hành Vòng quay may mắn do thao tác publish đồng thời.',
        });
      }
      throw error;
    }
  }

  /**
   * M10 (P36): `GET /api/v1/admin/lucky-spin/statistics`
   * Báo cáo thống kê lượt quay, người dùng, phân rã phần thưởng theo loại/ô quay,
   * lượng Gift Coin phát hành/thu về và bảng phân trang theo ngày.
   */
  async getAdminLuckySpinStatistics(
    query: GetAdminLuckySpinStatisticsQueryDto = {},
  ): Promise<AdminLuckySpinStatisticsResponseDto> {
    const fromDate =
      query.fromDate !== undefined && query.fromDate.trim().length > 0
        ? this.validateStatisticsCalendarDate(query.fromDate, 'fromDate')
        : null;
    const toDate =
      query.toDate !== undefined && query.toDate.trim().length > 0
        ? this.validateStatisticsCalendarDate(query.toDate, 'toDate')
        : null;

    if (fromDate && toDate && fromDate > toDate) {
      throw new BadRequestException({
        errorCode: 'INVALID_SPIN_STATISTICS_DATE_RANGE',
        message: 'fromDate không được lớn hơn toDate.',
        fromDate,
        toDate,
      });
    }

    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 20)));
    const configVersion =
      query.configVersion !== undefined ? Number(query.configVersion) : null;
    const mode = query.mode ?? null;
    const rewardType = query.rewardType ?? null;

    const dbStats = await this.walletRepository.getAdminLuckySpinStatistics(
      this.dataSource.manager,
      {
        fromDate,
        toDate,
        configVersion,
        mode,
        rewardType,
        page,
        limit,
      },
    );

    const totalSpins = Math.max(0, Number(dbStats.summary.total_spins ?? 0));
    const uniqueUsers = Math.max(0, Number(dbStats.summary.unique_users ?? 0));
    const freeSpinsCount = Math.max(
      0,
      Number(dbStats.summary.free_spins_count ?? 0),
    );
    const paidSpinsCount = Math.max(
      0,
      Number(dbStats.summary.paid_spins_count ?? 0),
    );
    const totalCoinsRewarded = Math.max(
      0,
      Number(dbStats.summary.total_coins_rewarded ?? 0),
    );
    const totalPaidSpinCoinsCollected = Math.max(
      0,
      Number(dbStats.summary.total_paid_spin_coins_collected ?? 0),
    );
    const totalExtraSpinsGranted = Math.max(
      0,
      Number(dbStats.summary.total_extra_spins_granted ?? 0),
    );
    const totalVouchersIssued = Math.max(
      0,
      Number(dbStats.summary.total_vouchers_issued ?? 0),
    );
    const totalNoneOutcomes = Math.max(
      0,
      Number(dbStats.summary.total_none_outcomes ?? 0),
    );

    const byRewardType: AdminLuckySpinRewardTypeBreakdownDto[] =
      dbStats.byRewardType.map((row) => {
        const spinCount = Math.max(0, Number(row.spin_count ?? 0));
        const sharePct =
          totalSpins > 0
            ? Math.round((spinCount / totalSpins) * 10000) / 100
            : 0;
        return {
          rewardType: String(row.reward_type),
          spinCount,
          sharePct,
          coinsRewarded: Math.max(0, Number(row.coins_rewarded ?? 0)),
          extraSpinsGranted: Math.max(0, Number(row.extra_spins_granted ?? 0)),
        };
      });

    const bySlot: AdminLuckySpinSlotBreakdownDto[] = dbStats.bySlot.map(
      (row) => {
        const spinCount = Math.max(0, Number(row.spin_count ?? 0));
        const empiricalSharePct =
          totalSpins > 0
            ? Math.round((spinCount / totalSpins) * 10000) / 100
            : 0;
        return {
          configVersion: Number(row.config_version ?? 1),
          rewardId:
            row.reward_id !== null && row.reward_id !== undefined
              ? Number(row.reward_id)
              : null,
          rewardName: String(row.reward_name ?? 'Ô thưởng'),
          rewardType: String(row.reward_type),
          spinCount,
          empiricalSharePct,
          coinsRewarded: Math.max(0, Number(row.coins_rewarded ?? 0)),
          extraSpinsGranted: Math.max(0, Number(row.extra_spins_granted ?? 0)),
        };
      },
    );

    const items: AdminLuckySpinDailyStatsItemDto[] = dbStats.dailyItems.map(
      (row) => {
        const coinsRewarded = Math.max(0, Number(row.coins_rewarded ?? 0));
        const paidSpinCoinsCollected = Math.max(
          0,
          Number(row.paid_spin_coins_collected ?? 0),
        );
        return {
          spinDate: String(row.spin_date),
          totalSpins: Math.max(0, Number(row.total_spins ?? 0)),
          uniqueUsers: Math.max(0, Number(row.unique_users ?? 0)),
          freeSpinsCount: Math.max(0, Number(row.free_spins_count ?? 0)),
          paidSpinsCount: Math.max(0, Number(row.paid_spins_count ?? 0)),
          coinsRewarded,
          paidSpinCoinsCollected,
          netCoinEmission: coinsRewarded - paidSpinCoinsCollected,
          extraSpinsGranted: Math.max(0, Number(row.extra_spins_granted ?? 0)),
          vouchersIssued: Math.max(0, Number(row.vouchers_issued ?? 0)),
          noneOutcomes: Math.max(0, Number(row.none_outcomes ?? 0)),
        };
      },
    );

    const total = dbStats.totalDays;
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      filters: {
        fromDate,
        toDate,
        configVersion,
        mode,
        rewardType,
      },
      summary: {
        totalSpins,
        uniqueUsers,
        freeSpinsCount,
        paidSpinsCount,
        totalCoinsRewarded,
        totalPaidSpinCoinsCollected,
        netCoinEmission: totalCoinsRewarded - totalPaidSpinCoinsCollected,
        totalExtraSpinsGranted,
        totalVouchersIssued,
        totalNoneOutcomes,
      },
      byRewardType,
      bySlot,
      items,
      meta: {
        page,
        limit,
        total,
        totalPages,
        hasNext: totalPages > 0 && page < totalPages,
        hasPrev: page > 1,
      },
    };
  }

  private buildAdminLuckySpinConfigVersionDto(
    row: LuckySpinConfigRow,
    slotRows: LuckySpinRewardRow[],
  ): AdminLuckySpinConfigVersionDto {
    const configVersion = Number(row.version ?? 1);
    const rawStatus = String(row.status ?? 'PUBLISHED').toUpperCase();
    const status: AdminLuckySpinConfigStatus = (
      ADMIN_LUCKY_SPIN_STATUSES as readonly string[]
    ).includes(rawStatus)
      ? (rawStatus as AdminLuckySpinConfigStatus)
      : 'PUBLISHED';

    const hydratedRows: LuckySpinRewardRow[] =
      slotRows.length > 0
        ? slotRows
        : status !== 'DRAFT' &&
            Array.isArray(row.slots_snapshot) &&
            row.slots_snapshot.length > 0
          ? (row.slots_snapshot as Array<Record<string, unknown>>).map(
              (item, idx) => ({
                id: Number(item.id ?? item.slotId ?? idx + 1),
                config_version: configVersion,
                name: String(item.name ?? item.label ?? 'Ô thưởng'),
                reward_type: String(item.rewardType ?? 'COIN'),
                coin_amount: Number(item.coinAmount ?? 0),
                extra_spins: Number(item.extraSpins ?? 0),
                voucher_id:
                  item.voucherId !== undefined && item.voucherId !== null
                    ? String(item.voucherId)
                    : null,
                voucher_campaign_code:
                  item.voucherCampaignCode !== undefined &&
                  item.voucherCampaignCode !== null
                    ? String(item.voucherCampaignCode)
                    : null,
                probability_weight: Number(item.probabilityWeight ?? 1),
                sort_order: Number(item.sortOrder ?? idx),
                is_active: Boolean(item.isActive ?? true),
              }),
            )
          : [];

    const { slots, totalActiveWeight, totalNormalizedPct } =
      this.mapAdminLuckySpinRewardSlots(hydratedRows, configVersion);

    const defaultIso = '2026-04-20T00:00:00.000Z';
    const createdAtIso = row.created_at
      ? new Date(row.created_at).toISOString()
      : defaultIso;
    const updatedAtIso = row.updated_at
      ? new Date(row.updated_at).toISOString()
      : createdAtIso;
    const effectiveAtIso = row.effective_at
      ? new Date(row.effective_at).toISOString()
      : createdAtIso;
    const publishedAtIso = row.published_at
      ? new Date(row.published_at).toISOString()
      : status !== 'DRAFT'
        ? effectiveAtIso
        : null;

    return {
      id: Number(row.id ?? configVersion),
      configVersion,
      name: String(
        row.name ?? row.title ?? `Vòng quay may mắn v${configVersion}`,
      ),
      status,
      dailyFreeSpins: Math.max(0, Number(row.daily_free_spins ?? 1)),
      freeSpinEnabled: Boolean(row.free_spin_enabled ?? true),
      paidSpinEnabled: false,
      paidSpinCostCoin: Math.max(1, Number(row.paid_spin_cost_coin ?? 20)),
      dailyPaidSpinLimit: 0,
      exposeWeightsPublicly: Boolean(row.expose_weights_publicly ?? false),
      effectiveAt: effectiveAtIso,
      publishedAt: publishedAtIso,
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
      publishedByAdminId:
        row.published_by_admin_id !== null &&
        row.published_by_admin_id !== undefined
          ? Number(row.published_by_admin_id)
          : null,
      changeReason: row.change_reason ?? null,
      totalActiveWeight,
      totalNormalizedPct,
      slots,
      createdAt: createdAtIso,
      updatedAt: updatedAtIso,
    };
  }

  private computeNormalizedBasisPoints(
    weights: number[],
    targetTotalBp = 10_000,
  ): number[] {
    const totalWeight = weights.reduce(
      (sum, w) => sum + (Number.isFinite(w) && w > 0 ? w : 0),
      0,
    );
    if (totalWeight <= 0 || weights.length === 0 || targetTotalBp <= 0) {
      return weights.map(() => 0);
    }
    const rawShares = weights.map((w) =>
      Number.isFinite(w) && w > 0 ? (w / totalWeight) * targetTotalBp : 0,
    );
    const floored = rawShares.map((s) => Math.floor(s + 1e-9));
    const remainder =
      targetTotalBp - floored.reduce((sum, val) => sum + val, 0);
    if (remainder > 0) {
      const candidates = rawShares
        .map((s, idx) => ({
          idx,
          frac: s - floored[idx],
          weight: weights[idx],
        }))
        .filter((item) => item.weight > 0)
        .sort((a, b) => b.frac - a.frac || a.idx - b.idx);
      for (let i = 0; i < remainder && i < candidates.length; i += 1) {
        floored[candidates[i].idx] += 1;
      }
    }
    return floored;
  }

  private mapAdminLuckySpinRewardSlots(
    rows: LuckySpinRewardRow[],
    fallbackConfigVersion: number,
  ): {
    slots: AdminLuckySpinRewardSlotDto[];
    totalActiveWeight: number;
    totalNormalizedPct: number;
  } {
    const activeWeights = rows.map((r) =>
      Boolean(r.is_active)
        ? Math.max(0, Math.round(Number(r.probability_weight ?? 0) * 100) / 100)
        : 0,
    );
    const totalActiveWeightRaw = activeWeights.reduce((sum, w) => sum + w, 0);
    const totalActiveWeight = Math.round(totalActiveWeightRaw * 100) / 100;
    const basisPoints = this.computeNormalizedBasisPoints(activeWeights);
    const totalNormalizedPct = totalActiveWeight > 0 ? 100 : 0;

    const slots: AdminLuckySpinRewardSlotDto[] = rows.map((row, idx) => {
      const weight =
        Math.round(Number(row.probability_weight ?? 0) * 100) / 100;
      const isActive = Boolean(row.is_active);
      const normalizedProbabilityPct =
        isActive && totalActiveWeight > 0 ? basisPoints[idx] / 100 : 0;
      const name = String(row.name ?? row.label ?? 'Ô thưởng');
      const rawRewardType = String(row.reward_type ?? 'COIN')
        .trim()
        .toUpperCase();
      const rewardType = rawRewardType === 'EMPTY' ? 'NONE' : rawRewardType;
      return {
        id: Number(row.id),
        slotId: Number(row.id),
        configVersion: Number(row.config_version ?? fallbackConfigVersion),
        name,
        label: name,
        rewardType,
        coinAmount: Math.max(0, Number(row.coin_amount ?? 0)),
        extraSpins: Math.max(0, Number(row.extra_spins ?? 0)),
        voucherId: row.voucher_id ?? null,
        voucherCampaignCode: row.voucher_campaign_code ?? null,
        probabilityWeight: weight,
        normalizedProbabilityPct,
        sortOrder: Number(row.sort_order ?? 0),
        isActive,
      };
    });

    return { slots, totalActiveWeight, totalNormalizedPct };
  }

  /**
   * Chặn khởi tạo thêm vòng quay bản nháp khi đã đạt giới hạn `MAX_LUCKY_SPIN_DRAFT_WHEELS`.
   */
  private assertLuckySpinDraftWheelCapacity(currentDraftCount: number): void {
    if (currentDraftCount >= MAX_LUCKY_SPIN_DRAFT_WHEELS) {
      throw new ConflictException({
        errorCode: 'LUCKY_SPIN_DRAFT_WHEEL_LIMIT_REACHED',
        message: `Đã có ${currentDraftCount}/${MAX_LUCKY_SPIN_DRAFT_WHEELS} vòng quay bản nháp; vui lòng xuất bản hoặc xóa bớt vòng quay nháp trước khi thêm vòng quay mới.`,
        currentDraftWheels: currentDraftCount,
        maxDraftWheels: MAX_LUCKY_SPIN_DRAFT_WHEELS,
      });
    }
  }

  /**
   * Tổng tỉ lệ rơi (đơn vị basis point, 100% = 10.000) của các ô thưởng đang bật.
   */
  private sumActiveLuckySpinWeightBp(rows: LuckySpinRewardRow[]): number {
    return rows.reduce(
      (sum, row) =>
        Boolean(row.is_active)
          ? sum +
            Math.max(0, Math.round(Number(row.probability_weight ?? 0) * 100))
          : sum,
      0,
    );
  }

  private buildLuckySpinTotalProbabilityExceededError(
    totalActivePctBp: number,
    configVersion: number,
  ): UnprocessableEntityException {
    return new UnprocessableEntityException({
      errorCode: 'LUCKY_SPIN_TOTAL_PROBABILITY_EXCEEDED',
      message: `Tổng tỉ lệ rơi của các ô thưởng đang bật trong vòng quay v${configVersion} là ${totalActivePctBp / 100}%, vượt quá giới hạn ${MAX_LUCKY_SPIN_TOTAL_PROBABILITY_PCT}%.`,
      configVersion,
      totalProbabilityPct: totalActivePctBp / 100,
      maxTotalProbabilityPct: MAX_LUCKY_SPIN_TOTAL_PROBABILITY_PCT,
    });
  }

  /**
   * Bảo đảm 1 vòng quay không có tổng tỉ lệ rơi của các ô đang bật vượt quá 100%.
   */
  private assertLuckySpinTotalProbabilityWithinLimit(
    rows: LuckySpinRewardRow[],
    configVersion: number,
  ): void {
    const totalActivePctBp = this.sumActiveLuckySpinWeightBp(rows);
    if (totalActivePctBp > MAX_LUCKY_SPIN_TOTAL_PROBABILITY_PCT * 100) {
      throw this.buildLuckySpinTotalProbabilityExceededError(
        totalActivePctBp,
        configVersion,
      );
    }
  }

  private parseAutoCreateDraftFlag(raw: unknown): boolean {
    if (raw === undefined || raw === null) {
      return false;
    }
    if (raw === true || raw === 'true' || raw === '1') {
      return true;
    }
    if (raw === false || raw === 'false' || raw === '0') {
      return false;
    }
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
      message: 'autoCreateDraft phải là kiểu boolean (true/false).',
      fieldName: 'autoCreateDraft',
    });
  }

  private parseOptionalTargetProbabilityPctBp(raw: unknown): number | null {
    if (raw === undefined || raw === null) {
      return null;
    }
    if (
      typeof raw !== 'number' ||
      !Number.isFinite(raw) ||
      raw <= 0 ||
      raw > 100 ||
      Math.round(raw * 100) <= 0 ||
      Math.abs(raw * 100 - Math.round(raw * 100)) > 1e-6
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_LUCKY_SPIN_WEIGHT',
        message:
          'Tỉ lệ rơi mục tiêu (targetProbabilityPct / probabilityPct) bắt buộc là số dương > 0 đến <= 100 (tối đa 2 chữ số thập phân).',
      });
    }
    return Math.round(raw * 100);
  }

  private async ensureDraftLuckySpinConfigInTx(
    manager: EntityManager,
    params: {
      adminUserId: number;
      allConfigs: LuckySpinConfigRow[];
      publishedRow: LuckySpinConfigRow | null;
      now: Date;
      changeReason: string;
      sourceSlotId?: number;
    },
  ): Promise<{
    draftRow: LuckySpinConfigRow;
    autoCreatedDraft: boolean;
    clonedSlotMap: Map<number, LuckySpinRewardRow>;
  }> {
    const existingDrafts = params.allConfigs.filter(
      (c) => String(c.status).toUpperCase() === 'DRAFT',
    );
    const publishedVersion = params.publishedRow
      ? Number(params.publishedRow.version)
      : null;

    let fallbackDraft: {
      draftRow: LuckySpinConfigRow;
      clonedSlotMap: Map<number, LuckySpinRewardRow>;
    } | null = null;
    for (const existingDraft of existingDrafts) {
      const draftVersion = Number(existingDraft.version);
      const draftSlots =
        await this.walletRepository.findLuckySpinRewardsByVersion(
          manager,
          draftVersion,
          true,
          true,
        );
      const clonedSlotMap = new Map<number, LuckySpinRewardRow>();
      let clonedFromPublished = false;
      for (const ds of draftSlots) {
        const meta = ds.slot_metadata ?? {};
        const clonedFrom = Number(meta.clonedFromSlotId);
        if (Number.isInteger(clonedFrom) && clonedFrom > 0) {
          clonedSlotMap.set(clonedFrom, ds);
        }
        if (
          publishedVersion !== null &&
          Number(meta.clonedFromVersion) === publishedVersion
        ) {
          clonedFromPublished = true;
        }
      }

      // Không chỉ định ô nguồn (thêm ô mới): dùng vòng quay nháp mới nhất như hành vi cũ.
      if (params.sourceSlotId === undefined) {
        return {
          draftRow: existingDraft,
          autoCreatedDraft: false,
          clonedSlotMap,
        };
      }
      // Ưu tiên vòng quay nháp đã sao chép đúng ô nguồn của bản PUBLISHED.
      if (clonedSlotMap.has(params.sourceSlotId)) {
        return {
          draftRow: existingDraft,
          autoCreatedDraft: false,
          clonedSlotMap,
        };
      }
      if (clonedFromPublished && !fallbackDraft) {
        fallbackDraft = { draftRow: existingDraft, clonedSlotMap };
      }
    }

    if (fallbackDraft) {
      return { ...fallbackDraft, autoCreatedDraft: false };
    }

    this.assertLuckySpinDraftWheelCapacity(existingDrafts.length);

    const allConfigsIncludingDeleted =
      await this.walletRepository.findAllLuckySpinConfigs(manager, true, true);
    const maxVersion = allConfigsIncludingDeleted.reduce(
      (max, c) => Math.max(max, Number(c.version ?? 1)),
      1,
    );
    const nextVersion = maxVersion + 1;
    const base = params.publishedRow;

    const auditTrail = this.appendLuckySpinAuditEntry([], {
      action: 'CREATE_DRAFT_CONFIG',
      adminUserId: params.adminUserId,
      configVersion: nextVersion,
      clonedFromPublishedVersion: base ? Number(base.version) : null,
      changeReason: params.changeReason,
      at: params.now.toISOString(),
    });

    const createdDraft = await this.walletRepository.insertDraftLuckySpinConfig(
      manager,
      {
        version: nextVersion,
        name: base?.name
          ? String(base.name)
          : `Vòng quay may mắn GiftMatch v${nextVersion}`,
        dailyFreeSpins: 1,
        freeSpinEnabled: Boolean(base?.free_spin_enabled ?? true),
        paidSpinEnabled: false,
        paidSpinCostCoin: 20,
        dailyPaidSpinLimit: 0,
        exposeWeightsPublicly: Boolean(base?.expose_weights_publicly ?? false),
        effectiveAt: params.now,
        adminUserId: params.adminUserId,
        changeReason: params.changeReason,
        auditTrail,
        now: params.now,
      },
    );

    const clonedSlotMap = new Map<number, LuckySpinRewardRow>();
    const insertedSlots: LuckySpinRewardRow[] = [];

    if (base) {
      const sourceSlots =
        await this.walletRepository.findLuckySpinRewardsByVersion(
          manager,
          Number(base.version),
          false,
        );
      for (let idx = 0; idx < sourceSlots.length; idx += 1) {
        const src = sourceSlots[idx];
        const srcTypeUpper = String(src.reward_type ?? 'COIN')
          .trim()
          .toUpperCase();
        const normalizedClonedType =
          srcTypeUpper === 'EMPTY' ? 'NONE' : srcTypeUpper;
        const clonedSlot =
          await this.walletRepository.insertLuckySpinRewardSlot(manager, {
            configVersion: nextVersion,
            name: String(src.name),
            rewardType: normalizedClonedType,
            coinAmount: Math.max(0, Number(src.coin_amount ?? 0)),
            extraSpins: Math.max(0, Number(src.extra_spins ?? 0)),
            voucherId: src.voucher_id ?? null,
            voucherCampaignCode: src.voucher_campaign_code ?? null,
            probabilityWeight: Number(src.probability_weight),
            sortOrder:
              src.sort_order !== undefined ? Number(src.sort_order) : idx,
            isActive: true,
            slotMetadata: {
              ...(src.slot_metadata ?? {}),
              clonedFromSlotId: Number(src.id),
              clonedFromVersion: Number(base.version),
            },
            now: params.now,
          });
        insertedSlots.push(clonedSlot);
        clonedSlotMap.set(Number(src.id), clonedSlot);
      }
    }

    const mappedCreated = this.buildAdminLuckySpinConfigVersionDto(
      createdDraft,
      insertedSlots,
    );
    await this.walletRepository.insertAdminGovernanceAuditLog(manager, {
      adminUserId: params.adminUserId,
      action: 'CREATE_LUCKY_SPIN_DRAFT_CONFIG',
      entityType: 'LUCKY_SPIN_CONFIG',
      entityId: `v${nextVersion}`,
      beforeData: base
        ? {
            publishedConfigVersion: Number(base.version),
            status: base.status,
          }
        : null,
      afterData: mappedCreated as unknown as Record<string, unknown>,
      metadata: {
        configVersion: nextVersion,
        clonePublishedSlots: true,
        clonedSlotsCount: insertedSlots.length,
        changeReason: params.changeReason,
        autoCreatedDraft: true,
      },
      now: params.now,
    });

    return {
      draftRow: createdDraft,
      autoCreatedDraft: true,
      clonedSlotMap,
    };
  }

  private async rebalanceActiveDraftSlotWeightsByTargetPctInTx(
    manager: EntityManager,
    params: {
      draftVersion: number;
      targetSlotId: number;
      targetPctBp: number;
      adminUserId: number;
      now: Date;
    },
  ): Promise<void> {
    const allSlots = await this.walletRepository.findLuckySpinRewardsByVersion(
      manager,
      params.draftVersion,
      true,
      true,
    );
    const activeSlots = allSlots.filter((s) => Boolean(s.is_active));
    const targetSlot = activeSlots.find(
      (s) => Number(s.id) === params.targetSlotId,
    );
    if (!targetSlot) {
      return;
    }

    const otherActive = activeSlots.filter(
      (s) => Number(s.id) !== params.targetSlotId,
    );
    if (otherActive.length === 0) {
      await this.walletRepository.updateLuckySpinRewardSlot(manager, {
        id: Number(targetSlot.id),
        configVersion: params.draftVersion,
        name: String(targetSlot.name),
        rewardType: String(targetSlot.reward_type),
        coinAmount: Math.max(0, Number(targetSlot.coin_amount ?? 0)),
        extraSpins: Math.max(0, Number(targetSlot.extra_spins ?? 0)),
        voucherId: targetSlot.voucher_id ?? null,
        voucherCampaignCode: targetSlot.voucher_campaign_code ?? null,
        probabilityWeight: 100,
        sortOrder: Number(targetSlot.sort_order ?? 0),
        isActive: true,
        slotMetadata: {
          ...(targetSlot.slot_metadata ?? {}),
          updatedByAdminId: params.adminUserId,
          updatedAt: params.now.toISOString(),
        },
        now: params.now,
      });
      return;
    }

    const remainingBp = 10_000 - params.targetPctBp;
    if (remainingBp < otherActive.length) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_LUCKY_SPIN_WEIGHT',
        message: `Tỉ lệ rơi mục tiêu (${params.targetPctBp / 100}%) không đủ phần trăm tối thiểu (0.01%/ô) cho ${otherActive.length} ô quà đang bật còn lại; vui lòng nhập nhỏ hơn ${(10_000 - otherActive.length) / 100}% hoặc tắt/xóa bớt ô khác.`,
      });
    }

    const otherWeights = otherActive.map((s) =>
      Math.max(0.01, Number(s.probability_weight ?? 1)),
    );
    const allocatedBp = this.computeNormalizedBasisPoints(
      otherWeights,
      remainingBp,
    );

    // Đảm bảo mọi ô đang bật đều có ít nhất 1 bp (0.01%) để thỏa CHECK (probability_weight > 0)
    for (let idx = 0; idx < allocatedBp.length; idx += 1) {
      if (allocatedBp[idx] < 1) {
        const donorIdx = allocatedBp.findIndex((bp) => bp > 1);
        if (donorIdx >= 0) {
          allocatedBp[donorIdx] -= 1;
          allocatedBp[idx] = 1;
        }
      }
    }

    await this.walletRepository.updateLuckySpinRewardSlot(manager, {
      id: Number(targetSlot.id),
      configVersion: params.draftVersion,
      name: String(targetSlot.name),
      rewardType: String(targetSlot.reward_type),
      coinAmount: Math.max(0, Number(targetSlot.coin_amount ?? 0)),
      extraSpins: Math.max(0, Number(targetSlot.extra_spins ?? 0)),
      voucherId: targetSlot.voucher_id ?? null,
      voucherCampaignCode: targetSlot.voucher_campaign_code ?? null,
      probabilityWeight: params.targetPctBp / 100,
      sortOrder: Number(targetSlot.sort_order ?? 0),
      isActive: true,
      slotMetadata: {
        ...(targetSlot.slot_metadata ?? {}),
        updatedByAdminId: params.adminUserId,
        updatedAt: params.now.toISOString(),
      },
      now: params.now,
    });

    for (let idx = 0; idx < otherActive.length; idx += 1) {
      const other = otherActive[idx];
      await this.walletRepository.updateLuckySpinRewardSlot(manager, {
        id: Number(other.id),
        configVersion: params.draftVersion,
        name: String(other.name),
        rewardType: String(other.reward_type),
        coinAmount: Math.max(0, Number(other.coin_amount ?? 0)),
        extraSpins: Math.max(0, Number(other.extra_spins ?? 0)),
        voucherId: other.voucher_id ?? null,
        voucherCampaignCode: other.voucher_campaign_code ?? null,
        probabilityWeight: allocatedBp[idx] / 100,
        sortOrder: Number(other.sort_order ?? 0),
        isActive: true,
        slotMetadata: {
          ...(other.slot_metadata ?? {}),
          rebalancedByAdminId: params.adminUserId,
          rebalancedAt: params.now.toISOString(),
        },
        now: params.now,
      });
    }
  }

  private async validateAndNormalizeAdminLuckySpinSlotInput(
    manager: EntityManager,
    input: {
      name: unknown;
      rewardType: unknown;
      probabilityWeight: unknown;
      coinAmount: unknown;
      extraSpins: unknown;
      voucherId: unknown;
      voucherCampaignCode: unknown;
      sortOrder: unknown;
      isActive: unknown;
    },
    checkTime: Date,
  ): Promise<{
    name: string;
    rewardType: AdminLuckySpinRewardType;
    probabilityWeight: number;
    coinAmount: number;
    extraSpins: number;
    voucherId: string | null;
    voucherCampaignCode: string | null;
    sortOrder: number;
    isActive: boolean;
  }> {
    if (
      typeof input.name !== 'string' ||
      input.name.trim().length === 0 ||
      input.name.trim().length > 100
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_LUCKY_SPIN_SLOT_NAME',
        message:
          'Tên ô phần thưởng (name) phải là chuỗi không rỗng và tối đa 100 ký tự.',
      });
    }
    const name = input.name.trim();

    if (typeof input.rewardType !== 'string') {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_LUCKY_SPIN_REWARD_TYPE',
        message:
          'rewardType phải thuộc một trong các loại: COIN, VOUCHER, EXTRA_SPIN, NONE.',
      });
    }
    const normalizedType = input.rewardType.trim().toUpperCase();
    if (
      !(ADMIN_LUCKY_SPIN_REWARD_TYPES as readonly string[]).includes(
        normalizedType,
      )
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_LUCKY_SPIN_REWARD_TYPE',
        message: `Loại phần thưởng '${input.rewardType}' không hợp lệ; chỉ chấp nhận COIN, VOUCHER, EXTRA_SPIN hoặc NONE.`,
        rewardType: input.rewardType,
      });
    }
    const rewardType = normalizedType as AdminLuckySpinRewardType;

    if (
      typeof input.probabilityWeight !== 'number' ||
      !Number.isFinite(input.probabilityWeight) ||
      input.probabilityWeight <= 0 ||
      input.probabilityWeight > 999.99 ||
      Math.round(input.probabilityWeight * 100) <= 0 ||
      Math.abs(
        input.probabilityWeight * 100 -
          Math.round(input.probabilityWeight * 100),
      ) > 1e-6
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_LUCKY_SPIN_WEIGHT',
        message:
          'Trọng số xác suất (probabilityWeight / weight) bắt buộc là số dương > 0 (tối đa 999.99, tối đa 2 chữ số thập phân).',
      });
    }
    const probabilityWeight = Math.round(input.probabilityWeight * 100) / 100;

    const sortOrder =
      input.sortOrder !== undefined && input.sortOrder !== null
        ? this.requireBoundedSafeInteger(
            input.sortOrder,
            'sortOrder',
            0,
            1000,
            'INVALID_LUCKY_SPIN_SLOT_SORT_ORDER',
          )
        : 0;

    const isActive =
      input.isActive !== undefined && input.isActive !== null
        ? this.requireExactBoolean(
            input.isActive,
            'isActive',
            'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
          )
        : true;

    const hasNonEmptyVoucherRef = (val: unknown): boolean =>
      val !== undefined &&
      val !== null &&
      (typeof val !== 'string' || val.trim().length > 0);

    if (rewardType === 'COIN') {
      const coinAmount = this.requireBoundedSafeInteger(
        input.coinAmount,
        'coinAmount',
        1,
        1_000_000,
        'INVALID_LUCKY_SPIN_COIN_REWARD',
      );
      if (
        input.extraSpins !== undefined &&
        input.extraSpins !== null &&
        input.extraSpins !== 0
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_LUCKY_SPIN_COIN_REWARD',
          message: 'Ô phần thưởng loại COIN bắt buộc có extraSpins = 0.',
        });
      }
      if (
        hasNonEmptyVoucherRef(input.voucherId) ||
        hasNonEmptyVoucherRef(input.voucherCampaignCode)
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_LUCKY_SPIN_COIN_REWARD',
          message:
            'Ô phần thưởng loại COIN không được gắn voucherId hoặc voucherCampaignCode.',
        });
      }
      return {
        name,
        rewardType,
        probabilityWeight,
        coinAmount,
        extraSpins: 0,
        voucherId: null,
        voucherCampaignCode: null,
        sortOrder,
        isActive,
      };
    }

    if (rewardType === 'EXTRA_SPIN') {
      const extraSpins = this.requireBoundedSafeInteger(
        input.extraSpins,
        'extraSpins',
        1,
        50,
        'INVALID_LUCKY_SPIN_EXTRA_SPIN_COUNT',
      );
      if (
        input.coinAmount !== undefined &&
        input.coinAmount !== null &&
        input.coinAmount !== 0
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_LUCKY_SPIN_EXTRA_SPIN_COUNT',
          message: 'Ô phần thưởng loại EXTRA_SPIN bắt buộc có coinAmount = 0.',
        });
      }
      if (
        hasNonEmptyVoucherRef(input.voucherId) ||
        hasNonEmptyVoucherRef(input.voucherCampaignCode)
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_LUCKY_SPIN_EXTRA_SPIN_COUNT',
          message:
            'Ô phần thưởng loại EXTRA_SPIN không được gắn voucherId hoặc voucherCampaignCode.',
        });
      }
      return {
        name,
        rewardType,
        probabilityWeight,
        coinAmount: 0,
        extraSpins,
        voucherId: null,
        voucherCampaignCode: null,
        sortOrder,
        isActive,
      };
    }

    if (rewardType === 'NONE') {
      if (
        input.coinAmount !== undefined &&
        input.coinAmount !== null &&
        input.coinAmount !== 0
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_LUCKY_SPIN_NONE_REWARD',
          message: 'Ô phần thưởng loại NONE bắt buộc có coinAmount = 0.',
        });
      }
      if (
        input.extraSpins !== undefined &&
        input.extraSpins !== null &&
        input.extraSpins !== 0
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_LUCKY_SPIN_NONE_REWARD',
          message: 'Ô phần thưởng loại NONE bắt buộc có extraSpins = 0.',
        });
      }
      if (
        hasNonEmptyVoucherRef(input.voucherId) ||
        hasNonEmptyVoucherRef(input.voucherCampaignCode)
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_LUCKY_SPIN_NONE_REWARD',
          message:
            'Ô phần thưởng loại NONE không được gắn voucherId hoặc voucherCampaignCode.',
        });
      }
      return {
        name,
        rewardType,
        probabilityWeight,
        coinAmount: 0,
        extraSpins: 0,
        voucherId: null,
        voucherCampaignCode: null,
        sortOrder,
        isActive,
      };
    }

    // rewardType === 'VOUCHER'
    if (
      input.coinAmount !== undefined &&
      input.coinAmount !== null &&
      input.coinAmount !== 0
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_LUCKY_SPIN_VOUCHER_REWARD',
        message: 'Ô phần thưởng loại VOUCHER bắt buộc có coinAmount = 0.',
      });
    }
    if (
      input.extraSpins !== undefined &&
      input.extraSpins !== null &&
      input.extraSpins !== 0
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_LUCKY_SPIN_VOUCHER_REWARD',
        message: 'Ô phần thưởng loại VOUCHER bắt buộc có extraSpins = 0.',
      });
    }

    const rawVoucherId =
      input.voucherId !== undefined && input.voucherId !== null
        ? typeof input.voucherId === 'string'
          ? input.voucherId.trim()
          : '__INVALID__'
        : '';
    const rawCampaignCode =
      input.voucherCampaignCode !== undefined &&
      input.voucherCampaignCode !== null
        ? typeof input.voucherCampaignCode === 'string'
          ? input.voucherCampaignCode.trim()
          : '__INVALID__'
        : '';

    if (rawVoucherId === '__INVALID__' || rawCampaignCode === '__INVALID__') {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_LUCKY_SPIN_VOUCHER_REWARD',
        message: 'voucherId hoặc voucherCampaignCode phải là chuỗi hợp lệ.',
      });
    }
    if (
      rawVoucherId.length > 0 &&
      !UUID_V4_OR_GENERIC_PATTERN.test(rawVoucherId)
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_LUCKY_SPIN_VOUCHER_REWARD',
        message: 'voucherId phải đúng định dạng UUID.',
      });
    }

    const lookupRef = rawVoucherId || rawCampaignCode;
    if (!lookupRef) {
      throw new UnprocessableEntityException({
        errorCode: 'LUCKY_SPIN_VOUCHER_NOT_FOUND',
        message:
          'Ô phần thưởng loại VOUCHER bắt buộc chỉ định voucherId hoặc voucherCampaignCode của chương trình voucher đang hoạt động.',
      });
    }

    const voucher =
      await this.walletRepository.findVoucherByCampaignCodeOrIdForUpdate(
        manager,
        lookupRef,
      );
    if (!voucher) {
      throw new UnprocessableEntityException({
        errorCode: 'LUCKY_SPIN_VOUCHER_NOT_FOUND',
        message: `Không tìm thấy chương trình voucher '${lookupRef}' trong hệ thống.`,
        voucherRef: lookupRef,
      });
    }

    if (
      rawVoucherId.length > 0 &&
      rawCampaignCode.length > 0 &&
      (voucher.id.toLowerCase() !== rawVoucherId.toLowerCase() ||
        voucher.code_prefix.toUpperCase() !== rawCampaignCode.toUpperCase())
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_LUCKY_SPIN_VOUCHER_REWARD',
        message:
          'voucherId và voucherCampaignCode không trỏ tới cùng một chương trình voucher.',
      });
    }

    const voucherStatus = String(voucher.status ?? '').toUpperCase();
    const validUntil = new Date(voucher.valid_until);
    if (
      voucherStatus !== 'ACTIVE' ||
      Number.isNaN(validUntil.getTime()) ||
      validUntil.getTime() <= checkTime.getTime()
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'LUCKY_SPIN_VOUCHER_NOT_ACTIVE',
        message: `Chương trình voucher '${voucher.code_prefix}' hiện không ở trạng thái ACTIVE hoặc đã hết hạn hiệu lực.`,
        voucherId: voucher.id,
        codePrefix: voucher.code_prefix,
        voucherStatus,
        validUntil: validUntil.toISOString(),
      });
    }

    const availableQuantity = Math.max(
      0,
      Number(voucher.available_quantity ?? 0),
    );
    const isSingleCodeVoucher =
      this.extractVoucherCodePolicy(voucher.conditions).policy.codeMode ===
      'SINGLE_CODE';
    const availableCodesCount = isSingleCodeVoucher
      ? availableQuantity
      : await this.walletRepository.countAvailableVoucherCodes(
          manager,
          voucher.id,
        );
    if (availableQuantity <= 0 || availableCodesCount <= 0) {
      throw new UnprocessableEntityException({
        errorCode: 'LUCKY_SPIN_VOUCHER_OUT_OF_STOCK',
        message: `Chương trình voucher '${voucher.code_prefix}' không còn mã khả dụng trong kho (availableQuantity=${availableQuantity}, availableCodes=${availableCodesCount}).`,
        voucherId: voucher.id,
        codePrefix: voucher.code_prefix,
        availableQuantity,
        availableCodesCount,
      });
    }

    return {
      name,
      rewardType,
      probabilityWeight,
      coinAmount: 0,
      extraSpins: 0,
      voucherId: voucher.id,
      voucherCampaignCode: voucher.code_prefix,
      sortOrder,
      isActive,
    };
  }

  private parsePositiveRewardSlotId(idParam: string): number {
    const trimmed = String(idParam ?? '').trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new BadRequestException({
        errorCode: 'INVALID_LUCKY_SPIN_REWARD_ID',
        message: 'Tham số id của ô phần thưởng phải là số nguyên dương.',
      });
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      throw new BadRequestException({
        errorCode: 'INVALID_LUCKY_SPIN_REWARD_ID',
        message: 'Tham số id của ô phần thưởng phải là số nguyên dương.',
      });
    }
    return parsed;
  }

  private appendLuckySpinAuditEntry(
    existingTrail: unknown,
    entry: Record<string, unknown>,
  ): Array<Record<string, unknown>> {
    const base: Array<Record<string, unknown>> = Array.isArray(existingTrail)
      ? existingTrail.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === 'object',
        )
      : [];
    return [...base, entry];
  }

  private validateStatisticsCalendarDate(
    rawDate: string,
    fieldName: string,
  ): string {
    const trimmed = rawDate.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      throw new BadRequestException({
        errorCode: 'INVALID_SPIN_STATISTICS_DATE_RANGE',
        message: `${fieldName} phải đúng định dạng YYYY-MM-DD.`,
        fieldName,
      });
    }
    const [yearStr, monthStr, dayStr] = trimmed.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    const day = Number(dayStr);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() + 1 !== month ||
      check.getUTCDate() !== day
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_SPIN_STATISTICS_DATE_RANGE',
        message: `${fieldName} không phải là ngày lịch hợp lệ.`,
        fieldName,
      });
    }
    return trimmed;
  }
}

const PG_MAX_BIGINT = 9_223_372_036_854_775_807n;
const JS_MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export function parseExactConversionIntegerBigInt(
  value: unknown,
  fieldName: string,
  precisionErrorCode = 'INVALID_COIN_PRECISION',
): bigint {
  if (typeof value === 'bigint') {
    if (value > JS_MAX_SAFE_BIGINT || value < -JS_MAX_SAFE_BIGINT) {
      throw new BadRequestException({
        errorCode: 'CONVERSION_AMOUNT_OVERFLOW',
        message: `Trường ${fieldName} vượt ngưỡng số nguyên an toàn (overflow).`,
      });
    }
    return value;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      throw new BadRequestException({
        errorCode: precisionErrorCode,
        message: `Trường ${fieldName} phải là số nguyên chính xác (không chấp nhận số thập phân/floating point).`,
      });
    }
    if (!Number.isSafeInteger(value)) {
      throw new BadRequestException({
        errorCode: 'CONVERSION_AMOUNT_OVERFLOW',
        message: `Trường ${fieldName} vượt ngưỡng MAX_SAFE_INTEGER (overflow).`,
      });
    }
    return BigInt(value);
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      throw new BadRequestException({
        errorCode: precisionErrorCode,
        message: `Trường ${fieldName} không được để trống.`,
      });
    }
    if (/[.,eE]/.test(trimmed) || !/^-?\d+$/.test(trimmed)) {
      throw new BadRequestException({
        errorCode: precisionErrorCode,
        message: `Trường ${fieldName} phải là chuỗi số nguyên chính xác (không chấp nhận dấu chấm thập phân hoặc ký hiệu khoa học).`,
      });
    }
    const parsed = BigInt(trimmed);
    if (parsed > JS_MAX_SAFE_BIGINT || parsed < -JS_MAX_SAFE_BIGINT) {
      throw new BadRequestException({
        errorCode: 'CONVERSION_AMOUNT_OVERFLOW',
        message: `Trường ${fieldName} vượt ngưỡng số nguyên an toàn (overflow).`,
      });
    }
    return parsed;
  }

  throw new BadRequestException({
    errorCode: precisionErrorCode,
    message: `Trường ${fieldName} có kiểu dữ liệu không hợp lệ.`,
  });
}

export function applyIntegerBigIntRounding(
  productBig: bigint,
  denominatorBig: bigint,
  roundingMode: ConversionRoundingMode,
): bigint {
  const quotient = productBig / denominatorBig;
  const remainder = productBig % denominatorBig;
  if (roundingMode === 'CEIL') {
    return remainder > 0n ? quotient + 1n : quotient;
  }
  if (roundingMode === 'HALF_UP') {
    return remainder * 2n >= denominatorBig ? quotient + 1n : quotient;
  }
  return quotient;
}

export interface ExactCoinToVndConversionInput {
  coinAmount: number | string | bigint;
  coinUnit: number | string | bigint;
  vndUnit: number | string | bigint;
  roundingMode?: ConversionRoundingMode;
  feeType?: ConversionFeeType;
  flatFeeVnd?: number | string | bigint;
  feeBps?: number | string | bigint;
}

export interface ExactCoinToVndConversionResult {
  coinAmount: number;
  coinUnit: number;
  vndUnit: number;
  grossVnd: number;
  feeVnd: number;
  netVnd: number;
}

/**
 * Tính toán quy đổi Coin -> VNĐ bằng số học `BigInt` chính xác tuyệt đối:
 * `grossVnd = round_int(coinAmount * vndUnit / coinUnit, roundingMode)` (`FLOOR` | `HALF_UP` | `CEIL`)
 * `netVnd = grossVnd - feeVnd`
 * Không dùng phép chia số thực (floating point). Kiểm tra chặt chẽ:
 * - Zero/negative denominator (`422 CONVERSION_RULE_ZERO_DENOMINATOR`)
 * - Invalid precision (`400 INVALID_COIN_PRECISION` / `400 INVALID_CONVERSION_PRECISION`)
 * - Integer overflow (`400 CONVERSION_AMOUNT_OVERFLOW`)
 */
export function computeExactCoinToVndConversion(
  input: ExactCoinToVndConversionInput,
): ExactCoinToVndConversionResult {
  const coinAmountBig = parseExactConversionIntegerBigInt(
    input.coinAmount,
    'coinAmount',
    'INVALID_COIN_PRECISION',
  );
  const coinUnitBig = parseExactConversionIntegerBigInt(
    input.coinUnit,
    'coinUnit',
    'INVALID_CONVERSION_PRECISION',
  );
  const vndUnitBig = parseExactConversionIntegerBigInt(
    input.vndUnit,
    'vndUnit',
    'INVALID_CONVERSION_PRECISION',
  );

  if (coinUnitBig <= 0n) {
    throw new UnprocessableEntityException({
      errorCode: 'CONVERSION_RULE_ZERO_DENOMINATOR',
      message: 'Mẫu số tỷ giá (coinUnit) phải lớn hơn 0.',
    });
  }

  if (vndUnitBig <= 0n) {
    throw new UnprocessableEntityException({
      errorCode: 'CONVERSION_RULE_INVALID_NUMERATOR',
      message: 'Tử số tỷ giá (vndUnit) phải lớn hơn 0.',
    });
  }

  if (coinAmountBig <= 0n) {
    throw new BadRequestException({
      errorCode: 'INVALID_COIN_AMOUNT',
      message: 'Số lượng Coin quy đổi phải lớn hơn 0.',
    });
  }

  const rawRoundingMode = String(input.roundingMode ?? 'FLOOR').toUpperCase();
  if (
    !(CONVERSION_ROUNDING_MODES as readonly string[]).includes(rawRoundingMode)
  ) {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_CONVERSION_ROUNDING_MODE',
      message:
        'Chế độ làm tròn (roundingMode) chỉ chấp nhận FLOOR, HALF_UP hoặc CEIL.',
    });
  }
  const roundingMode = rawRoundingMode as ConversionRoundingMode;

  const productBig = coinAmountBig * vndUnitBig;
  if (productBig > PG_MAX_BIGINT) {
    throw new BadRequestException({
      errorCode: 'CONVERSION_AMOUNT_OVERFLOW',
      message:
        'Tích số quy đổi (coinAmount * vndUnit) vượt ngưỡng BIGINT cho phép.',
    });
  }

  const grossVndBig = applyIntegerBigIntRounding(
    productBig,
    coinUnitBig,
    roundingMode,
  );
  if (grossVndBig > JS_MAX_SAFE_BIGINT) {
    throw new BadRequestException({
      errorCode: 'CONVERSION_AMOUNT_OVERFLOW',
      message: 'Giá trị VNĐ gộp (grossVnd) vượt ngưỡng số nguyên an toàn.',
    });
  }

  const feeType: ConversionFeeType = input.feeType ?? 'FLAT';
  const flatFeeBig = parseExactConversionIntegerBigInt(
    input.flatFeeVnd ?? 0,
    'flatFeeVnd',
    'INVALID_CONVERSION_PRECISION',
  );
  const feeBpsBig = parseExactConversionIntegerBigInt(
    input.feeBps ?? 0,
    'feeBps',
    'INVALID_CONVERSION_PRECISION',
  );

  if (flatFeeBig < 0n || feeBpsBig < 0n || feeBpsBig > 10000n) {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_CONVERSION_FEE_CONFIG',
      message: 'Cấu hình phí quy đổi (flatFeeVnd / feeBps) không hợp lệ.',
    });
  }

  const bpsFeeBig = (grossVndBig * feeBpsBig) / 10000n;
  let feeVndBig: bigint;
  if (feeType === 'BPS') {
    feeVndBig = bpsFeeBig;
  } else if (feeType === 'FLAT_PLUS_BPS') {
    feeVndBig = flatFeeBig + bpsFeeBig;
  } else {
    feeVndBig = flatFeeBig;
  }

  if (feeVndBig > JS_MAX_SAFE_BIGINT) {
    throw new BadRequestException({
      errorCode: 'CONVERSION_AMOUNT_OVERFLOW',
      message: 'Phí quy đổi (feeVnd) vượt ngưỡng số nguyên an toàn.',
    });
  }

  const netVndBig = grossVndBig - feeVndBig;

  return {
    coinAmount: Number(coinAmountBig),
    coinUnit: Number(coinUnitBig),
    vndUnit: Number(vndUnitBig),
    grossVnd: Number(grossVndBig),
    feeVnd: Number(feeVndBig),
    netVnd: Number(netVndBig),
  };
}
