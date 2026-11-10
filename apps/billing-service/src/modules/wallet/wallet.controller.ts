import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { ServiceAuth, UserAuth } from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { SWAGGER_TAG_WALLET } from '../../common/swagger-tags';
import {
  ExecuteLuckySpinDto,
  ExecuteLuckySpinResponseDto,
  GetLuckySpinHistoryQueryDto,
  LuckySpinConfigResponseDto,
  LuckySpinHistoryResponseDto,
} from './dto/lucky-spin.dto';
import {
  CompleteProductViewSessionDto,
  CompleteProductViewSessionResponseDto,
  StartProductViewSessionDto,
  StartProductViewSessionResponseDto,
} from './dto/product-view.dto';
import {
  GetVideoRewardStatusQueryDto,
  VideoRewardStatusResponseDto,
} from './dto/reward-video.dto';
import {
  CheckinResponseDto,
  CheckinStatusQueryDto,
  CheckinStatusResponseDto,
  RecipientCompletedEventDto,
  RecipientCompletedResponseDto,
  WalletCheckinDto,
  WalletDeductDto,
  WalletDeductResponseDto,
  WalletLedgerPageResponseDto,
  WalletLedgerQueryDto,
  WalletRefundDto,
  WalletRefundResponseDto,
  WalletResponseDto,
} from './dto/wallet.dto';
import {
  CheckinResult,
  DeductResult,
  RecipientCompletedResult,
  RefundResult,
  WalletService,
  WalletView,
} from './wallet.service';

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'wallet', version: '1' })
export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  @Get()
  @UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: true })
  @ApiQuery({
    name: 'userId',
    required: false,
    description:
      'Tương thích ngược: bỏ trống = ví của chính mình (từ JWT); user khác chỉ ADMIN được xem.',
  })
  @ApiOperation({
    summary:
      'M10: Xem số dư Gift Coin (availableCoin/lockedCoin/totalCoin), chuỗi Streak, trạng thái điểm danh & lượt quay hôm nay (thuần đọc, không tự tạo ví)',
  })
  @ApiOkResponse({ type: WalletResponseDto })
  getWallet(@EffectiveUserId() userId: number): Promise<WalletView> {
    return this.walletService.getWallet(userId);
  }

  @Get('ledger')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiOperation({
    summary:
      'M10: Xem lịch sử biến động sổ cái Gift Coin có phân trang & lọc theo type/source/month/sort (chỉ chủ ví, chống IDOR, bất biến)',
  })
  @ApiOkResponse({ type: WalletLedgerPageResponseDto })
  getWalletLedger(
    @Query() query: WalletLedgerQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<WalletLedgerPageResponseDto> {
    return this.walletService.getWalletLedger(userId, query);
  }

  @Get('checkin/status')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiOperation({
    summary:
      'M10: Xem trạng thái điểm danh hôm nay, chuỗi Streak hiệu lực, lịch theo tháng và mức thưởng hiện hành (Asia/Ho_Chi_Minh, chỉ chủ ví)',
  })
  @ApiOkResponse({ type: CheckinStatusResponseDto })
  getCheckinStatus(
    @Query() query: CheckinStatusQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<CheckinStatusResponseDto> {
    return this.walletService.getCheckinStatus(userId, query);
  }

  @Post('checkin')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }] })
  @ApiOperation({
    summary:
      'M10: Điểm danh hằng ngày nhận Coin (Asia/Ho_Chi_Minh; tự reset Streak nếu bỏ lỡ ngày; chống điểm danh 2 lần trong cùng 1 ngày 409)',
  })
  @ApiOkResponse({ type: CheckinResponseDto })
  @ApiResponse({ status: 409, description: 'ALREADY_CHECKED_IN_TODAY' })
  dailyCheckin(
    @Body() _dto: WalletCheckinDto,
    @EffectiveUserId() userId: number,
  ): Promise<CheckinResult> {
    return this.walletService.dailyCheckin(userId);
  }

  @Get('lucky-spin/config')
  @ApiOperation({
    summary:
      'M10: Xem cấu hình công khai Vòng quay may mắn đang phát hành (PUBLISHED, ẩn trọng số xác suất mặc định)',
  })
  @ApiOkResponse({ type: LuckySpinConfigResponseDto })
  getLuckySpinConfig(): Promise<LuckySpinConfigResponseDto> {
    return this.walletService.getLuckySpinConfig();
  }

  @Get('lucky-spin/rewards')
  @ApiOperation({
    summary:
      'M10: Xem danh sách phần thưởng Vòng quay may mắn công khai (bí danh tương thích ngược của /lucky-spin/config)',
  })
  @ApiOkResponse({ type: LuckySpinConfigResponseDto })
  getLuckySpinRewards(): Promise<LuckySpinConfigResponseDto> {
    return this.walletService.getLuckySpinRewards();
  }

  @Post('lucky-spin')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Khóa chống trùng lặp lượt quay (trả lại đúng kết quả đã quay nếu gửi trùng key)',
  })
  @ApiOperation({
    summary:
      'M10: Thực hiện quay Vòng quay may mắn FREE hoặc PAID (RNG phía server, chống ghi đè kết quả từ client, hỗ trợ Idempotency-Key)',
  })
  @ApiOkResponse({ type: ExecuteLuckySpinResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'CLIENT_OUTCOME_OVERRIDE_FORBIDDEN, INSUFFICIENT_COIN_BALANCE hoặc tham số không hợp lệ',
  })
  @ApiResponse({
    status: 403,
    description:
      'DAILY_FREE_SPIN_QUOTA_EXCEEDED, PAID_SPIN_POLICY_NOT_ENABLED, DAILY_PAID_SPIN_LIMIT_EXCEEDED hoặc IDOR',
  })
  @ApiResponse({
    status: 409,
    description: 'IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description:
      'VOUCHER_REWARD_MODULE_NOT_READY hoặc LUCKY_SPIN_CONFIG_INVALID_WEIGHTS',
  })
  executeLuckySpin(
    @Body() dto: ExecuteLuckySpinDto,
    @EffectiveUserId() userId: number,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
    @Req() req?: Request,
  ): Promise<ExecuteLuckySpinResponseDto> {
    const rawBody =
      req?.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : undefined;
    return this.walletService.executeLuckySpin(
      { ...dto, userId },
      idempotencyKeyHeader,
      rawBody,
    );
  }

  @Get('lucky-spin/history')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiOperation({
    summary:
      'M10: Xem lịch sử quay Vòng quay may mắn có phân trang và tổng hợp hạn mức lượt quay hôm nay (chỉ chủ ví)',
  })
  @ApiOkResponse({ type: LuckySpinHistoryResponseDto })
  getLuckySpinHistory(
    @Query() query: GetLuckySpinHistoryQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<LuckySpinHistoryResponseDto> {
    return this.walletService.getLuckySpinHistory({
      ...query,
      userId,
    });
  }

  @Post('product-views/start')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })
  @ApiOperation({
    summary:
      'M10: Bắt đầu phiên xem sản phẩm nhận thưởng (cấp session UUID, ghi started_at từ đồng hồ server theo ngày Asia/Ho_Chi_Minh)',
  })
  @ApiOkResponse({ type: StartProductViewSessionResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'CLIENT_PRODUCT_VIEW_OVERRIDE_FORBIDDEN hoặc productId không hợp lệ',
  })
  @ApiResponse({
    status: 403,
    description: 'PRODUCT_VIEW_REWARD_POLICY_NOT_ENABLED hoặc IDOR',
  })
  @ApiResponse({
    status: 404,
    description:
      'PRODUCT_NOT_FOUND (khi bật chính sách xác minh sản phẩm với Catalog Service)',
  })
  startProductViewSession(
    @Body() dto: StartProductViewSessionDto,
    @EffectiveUserId() userId: number,
    @Req() req?: Request,
  ): Promise<StartProductViewSessionResponseDto> {
    const rawBody =
      req?.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : undefined;
    return this.walletService.startProductViewSession(userId, dto, rawBody);
  }

  @Post('product-views/:sessionId/complete')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })
  @ApiParam({
    name: 'sessionId',
    description: 'UUID của phiên xem sản phẩm do /product-views/start cấp',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Khóa chống trùng lặp tùy chọn (mặc định neo theo sessionId)',
  })
  @ApiOperation({
    summary:
      'M10: Hoàn thành phiên xem sản phẩm nhận thưởng Gift Coin (khóa dòng session, tính thời gian xem trên server, tối đa 1 lần/sản phẩm/ngày, chống thưởng trùng)',
  })
  @ApiOkResponse({ type: CompleteProductViewSessionResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'CLIENT_PRODUCT_VIEW_OVERRIDE_FORBIDDEN hoặc INVALID_PRODUCT_VIEW_SESSION_ID',
  })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_PRODUCT_VIEW_SESSION_OWNER hoặc DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED',
  })
  @ApiResponse({
    status: 404,
    description: 'PRODUCT_VIEW_SESSION_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description:
      'VIEW_SESSION_EXPIRED, VIEW_ALREADY_REWARDED hoặc IDEMPOTENCY_KEY_REUSED',
  })
  @ApiResponse({
    status: 422,
    description: 'VIEW_DURATION_TOO_SHORT',
  })
  completeProductViewSession(
    @Param('sessionId') sessionId: string,
    @Body() dto: CompleteProductViewSessionDto,
    @EffectiveUserId() userId: number,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
    @Req() req?: Request,
  ): Promise<CompleteProductViewSessionResponseDto> {
    const rawBody =
      req?.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : undefined;
    return this.walletService.completeProductViewSession(
      userId,
      sessionId,
      dto,
      idempotencyKeyHeader,
      rawBody,
    );
  }

  @Get('video-rewards/status')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiOperation({
    summary:
      'M10: Truy vấn hạn mức thưởng xem video trong ngày (earnedToday, dailyLimit, remaining, balance theo Asia/Ho_Chi_Minh)',
  })
  @ApiOkResponse({ type: VideoRewardStatusResponseDto })
  getVideoRewardStatus(
    @Query() _query: GetVideoRewardStatusQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<VideoRewardStatusResponseDto> {
    return this.walletService.getVideoRewardStatus(userId);
  }

  @Post('deduct')
  @HttpCode(HttpStatus.OK)
  @ServiceAuth(['matching-service'], { allowLegacyLocal: true })
  @ApiOperation({
    summary:
      'M10 [SERVICE]: Trừ Coin có kiểm tra số dư >= amount (400) & chống trừ trùng bằng Idempotency-Key (Saga SVC-3, chỉ service nội bộ)',
  })
  @ApiOkResponse({ type: WalletDeductResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INSUFFICIENT_COIN_BALANCE, INSUFFICIENT_AVAILABLE_COIN hoặc dữ liệu không hợp lệ',
  })
  @ApiResponse({
    status: 409,
    description:
      'IDEMPOTENCY_KEY_REUSED hoặc DUPLICATE_DEDUCTION_REF (trừ trùng cùng refId bằng key khác)',
  })
  deductCoins(@Body() dto: WalletDeductDto): Promise<DeductResult> {
    return this.walletService.deductCoins(dto);
  }

  @Post('refund')
  @HttpCode(HttpStatus.OK)
  @ServiceAuth(['matching-service'], { allowLegacyLocal: true })
  @ApiOperation({
    summary:
      'M10 [SERVICE]: Hoàn trả Coin (Compensating Transaction khi Saga tại SVC-3 lỗi ở bước sau, chỉ service nội bộ)',
  })
  @ApiOkResponse({ type: WalletRefundResponseDto })
  @ApiResponse({
    status: 409,
    description:
      'IDEMPOTENCY_KEY_REUSED, ORIGINAL_DEDUCTION_NOT_FOUND hoặc REFUND_EXCEEDS_DEBIT (hoàn vượt số đã trừ)',
  })
  refundCoins(@Body() dto: WalletRefundDto): Promise<RefundResult> {
    return this.walletService.refundCoins(dto);
  }

  @Post('events/recipient-completed')
  @HttpCode(HttpStatus.OK)
  @ServiceAuth(['user-service'], { allowLegacyLocal: true })
  @ApiOperation({
    summary:
      'M10 [SERVICE]: Consumer Idempotent nhận sự kiện hoàn thiện hồ sơ người nhận từ SVC-1 (+50 Coin tối đa 1 lần cho mỗi cặp userId+recipientId, hỗ trợ DLQ non-prod, chỉ service nội bộ)',
  })
  @ApiOkResponse({ type: RecipientCompletedResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'POISON_SIMULATION_DISABLED_IN_PRODUCTION hoặc dữ liệu đầu vào không hợp lệ',
  })
  @ApiResponse({
    status: 409,
    description: 'IDEMPOTENCY_KEY_REUSED (tái sử dụng key với payload khác)',
  })
  handleRecipientCompletedEvent(
    @Body() dto: RecipientCompletedEventDto,
  ): Promise<RecipientCompletedResult> {
    return this.walletService.handleRecipientCompleted(dto);
  }
}
