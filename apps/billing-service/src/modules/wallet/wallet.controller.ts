import {
  Body,
  Controller,
  Delete,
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
  ConversionQuoteResponseDto,
  ConversionRateResponseDto,
  CreateConversionQuoteDto,
  GetConversionRateQueryDto,
} from './dto/coin-conversion.dto';
import {
  CreateUserBankAccountDto,
  DeleteUserBankAccountBodyDto,
  DeleteUserBankAccountQueryDto,
  DeleteUserBankAccountResponseDto,
  ListUserBankAccountsQueryDto,
  LookupUserBankAccountDto,
  LookupUserBankAccountResponseDto,
  UserBankAccountItemDto,
  UserBankAccountListResponseDto,
  VerifyUserBankAccountBodyDto,
  VerifyUserBankAccountResponseDto,
  WalletSupportedBankListResponseDto,
} from './dto/bank-account.dto';
import {
  CreateWithdrawalRequestDto,
  GetWithdrawalDetailQueryDto,
  ListWithdrawalsQueryDto,
  WithdrawalItemDto,
  WithdrawalListResponseDto,
} from './dto/withdrawal.dto';
import {
  CheckinResponseDto,
  CheckinStatusQueryDto,
  CheckinStatusResponseDto,
  CheckinTodayStatusBatchDto,
  CheckinTodayStatusBatchResponseDto,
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

  @Post('checkin/today-status')
  @HttpCode(HttpStatus.OK)
  @ServiceAuth(['reminder-service'], { allowLegacyLocal: true })
  @ApiOperation({
    summary:
      'M10 [SERVICE]: Kiểm tra theo lô những userId đã điểm danh hôm nay (Asia/Ho_Chi_Minh) để SVC-4 chỉ nhắc người chưa điểm danh (chỉ service nội bộ)',
  })
  @ApiOkResponse({ type: CheckinTodayStatusBatchResponseDto })
  getCheckinTodayStatusBatch(
    @Body() dto: CheckinTodayStatusBatchDto,
  ): Promise<CheckinTodayStatusBatchResponseDto> {
    return this.walletService.getCheckedInUserIdsToday(dto.userIds);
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

  @Get('conversion-rate')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: true,
  })
  @ApiOperation({
    summary:
      'M10: Xem quy tắc tỷ giá quy đổi Coin sang VNĐ hiện hành (version, effectiveAt, vndUnit/coinUnit, biểu phí, hạn mức min/max và trạng thái chính sách rút tiền fail-closed)',
  })
  @ApiOkResponse({ type: ConversionRateResponseDto })
  getConversionRate(
    @Query() _query: GetConversionRateQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<ConversionRateResponseDto> {
    return this.walletService.getConversionRate(userId);
  }

  @Post('conversion/quote')
  @HttpCode(HttpStatus.OK)
  @UserAuth({
    ownership: [{ in: 'body', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Khóa chống tạo trùng báo giá quy đổi theo từng chủ sở hữu (userId)',
  })
  @ApiOperation({
    summary:
      'M10: Tạo báo giá quy đổi Coin sang VNĐ bằng số học số nguyên BigInt (floor(coinAmount*vndUnit/coinUnit)-fee), lưu snapshot quy tắc bất biến, cô lập chủ sở hữu và không tự khóa Coin',
  })
  @ApiOkResponse({ type: ConversionQuoteResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_COIN_PRECISION, INVALID_COIN_AMOUNT, CONVERSION_AMOUNT_OVERFLOW, CONVERSION_AMOUNT_BELOW_MIN, CONVERSION_AMOUNT_ABOVE_MAX hoặc CLIENT_CONVERSION_OVERRIDE_FORBIDDEN',
  })
  @ApiResponse({
    status: 403,
    description:
      'CONVERSION_RULE_DISABLED, FORBIDDEN_CONVERSION_QUOTE_OWNER hoặc IDOR',
  })
  @ApiResponse({
    status: 409,
    description:
      'CONVERSION_QUOTE_OUTDATED, CONVERSION_QUOTE_INVALID_STATE hoặc IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description:
      'CONVERSION_RULE_ZERO_DENOMINATOR, CONVERSION_RULE_EXPIRED, CONVERSION_RULE_NOT_YET_EFFECTIVE hoặc CONVERSION_NET_AMOUNT_BELOW_MIN',
  })
  createConversionQuote(
    @Body() dto: CreateConversionQuoteDto,
    @EffectiveUserId() userId: number,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
    @Req() req?: Request,
  ): Promise<ConversionQuoteResponseDto> {
    const rawBody =
      req?.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : undefined;
    return this.walletService.createConversionQuote(
      userId,
      dto,
      idempotencyKeyHeader,
      rawBody,
    );
  }

  @Get('bank-accounts/supported-banks')
  @UserAuth({ allowAdmin: true })
  @ApiOperation({
    summary:
      'M10: Xem danh sách ngân hàng hỗ trợ rút tiền (tích hợp danh bạ VietQR /v2/banks và cấu hình ngân hàng của Admin)',
  })
  @ApiOkResponse({ type: WalletSupportedBankListResponseDto })
  listSupportedBanksForUserBankAccount(): Promise<WalletSupportedBankListResponseDto> {
    return this.walletService.listSupportedBanksForUserBankAccount();
  }

  @Post('bank-accounts/lookup')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ allowAdmin: true })
  @ApiOperation({
    summary:
      'M10: Tra cứu và đối chiếu số tài khoản + tên chủ tài khoản ngân hàng qua VietQR (/v2/lookup) trước khi thêm tài khoản nhận tiền',
  })
  @ApiOkResponse({ type: LookupUserBankAccountResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'UNSUPPORTED_USER_BANK_BIN, INVALID_BANK_BIN, INVALID_BANK_ACCOUNT_NUMBER hoặc INVALID_BANK_ACCOUNT_NAME',
  })
  @ApiResponse({
    status: 503,
    description:
      'BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED hoặc BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
  })
  lookupUserBankAccount(
    @Body() dto: LookupUserBankAccountDto,
    @EffectiveUserId() userId: number,
    @Req() req?: Request,
  ): Promise<LookupUserBankAccountResponseDto> {
    const rawBody =
      req?.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : undefined;
    return this.walletService.lookupUserBankAccount(userId, dto, rawBody);
  }

  @Get('bank-accounts')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiOperation({
    summary:
      'M10: Xem danh sách tài khoản ngân hàng thụ hưởng của chính chủ ví (chỉ trả số tài khoản đã che ****1234 và last4, kiểm tra khóa mã hóa fail-closed)',
  })
  @ApiOkResponse({ type: UserBankAccountListResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'IDOR — không được xem tài khoản ngân hàng của người dùng khác',
  })
  @ApiResponse({
    status: 503,
    description:
      'BANK_ENCRYPTION_KEY_NOT_CONFIGURED hoặc BANK_ENCRYPTION_KEY_WEAK_OR_INVALID (fail-closed khi thiếu khóa mã hóa)',
  })
  listUserBankAccounts(
    @Query() query: ListUserBankAccountsQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<UserBankAccountListResponseDto> {
    return this.walletService.listUserBankAccounts(userId, query);
  }

  @Post('bank-accounts')
  @HttpCode(HttpStatus.OK)
  @UserAuth({
    ownership: [{ in: 'body', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Khóa chống tạo trùng tài khoản ngân hàng theo từng chủ sở hữu (userId)',
  })
  @ApiOperation({
    summary:
      'M10: Thêm tài khoản ngân hàng thụ hưởng (đối chiếu ngân hàng Admin cấu hình supported_bank, mã hóa AES-256-GCM at-rest, kiểm tra chuỗi bankBIN, giới hạn số lượng/user, chỉ trả maskedAccount)',
  })
  @ApiOkResponse({ type: UserBankAccountItemDto })
  @ApiResponse({
    status: 400,
    description:
      'UNSUPPORTED_USER_BANK_BIN, INVALID_BANK_BIN, INVALID_BANK_NAME, INVALID_BANK_ACCOUNT_NAME, INVALID_BANK_ACCOUNT_NUMBER hoặc CLIENT_BANK_ACCOUNT_OVERRIDE_FORBIDDEN',
  })
  @ApiResponse({
    status: 403,
    description: 'BANK_ACCOUNT_LIMIT_EXCEEDED hoặc IDOR',
  })
  @ApiResponse({
    status: 409,
    description: 'DUPLICATE_BANK_ACCOUNT hoặc IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description:
      'UNSUPPORTED_USER_BANK_BIN, BANK_ACCOUNT_NOT_FOUND hoặc ACCOUNT_NAME_MISMATCH (khi đối chiếu tài khoản với VietQR không tồn tại hoặc lệch tên chủ tài khoản)',
  })
  @ApiResponse({
    status: 503,
    description:
      'BANK_ENCRYPTION_KEY_NOT_CONFIGURED hoặc BANK_ENCRYPTION_KEY_WEAK_OR_INVALID (fail-closed, không lưu plaintext)',
  })
  createUserBankAccount(
    @Body() dto: CreateUserBankAccountDto,
    @EffectiveUserId() userId: number,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
    @Req() req?: Request,
  ): Promise<UserBankAccountItemDto> {
    const rawBody =
      req?.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : undefined;
    return this.walletService.createUserBankAccount(
      userId,
      dto,
      idempotencyKeyHeader,
      rawBody,
    );
  }

  @Delete('bank-accounts/:id')
  @HttpCode(HttpStatus.OK)
  @UserAuth({
    ownership: [{ in: 'body', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiParam({
    name: 'id',
    description:
      'UUID của tài khoản ngân hàng cần ngừng dùng hoặc xóa vĩnh viễn',
  })
  @ApiOperation({
    summary:
      'M10: Ngừng dùng (mặc định) hoặc xóa vĩnh viễn (permanent=true) tài khoản ngân hàng của chính chủ ví, bảo toàn nguyên vẹn snapshot rút tiền lịch sử',
  })
  @ApiOkResponse({ type: DeleteUserBankAccountResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_BANK_ACCOUNT_ID',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_BANK_ACCOUNT_OWNER hoặc IDOR',
  })
  @ApiResponse({
    status: 404,
    description: 'BANK_ACCOUNT_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description: 'BANK_ACCOUNT_HAS_ACTIVE_WITHDRAWAL',
  })
  @ApiResponse({
    status: 503,
    description: 'BANK_ENCRYPTION_KEY_NOT_CONFIGURED',
  })
  deleteUserBankAccount(
    @Param('id') id: string,
    @Query() query: DeleteUserBankAccountQueryDto,
    @Body() body: DeleteUserBankAccountBodyDto,
    @EffectiveUserId() userId: number,
  ): Promise<DeleteUserBankAccountResponseDto> {
    return this.walletService.deleteUserBankAccount(userId, id, body, query);
  }

  @Post('bank-accounts/:id/verify')
  @HttpCode(HttpStatus.OK)
  @UserAuth({
    ownership: [{ in: 'body', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiParam({
    name: 'id',
    description:
      'UUID của tài khoản ngân hàng cần xác minh qua cổng thanh toán',
  })
  @ApiOperation({
    summary:
      'M10: Xác minh trực tiếp chủ tài khoản ngân hàng qua VietQR/NAPAS Account Lookup: so khớp tên chủ tài khoản; khớp -> VERIFIED, không khớp/không tồn tại -> FAILED (fail-closed 503 nếu chưa cấu hình khóa VietQR)',
  })
  @ApiOkResponse({ type: VerifyUserBankAccountResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_BANK_ACCOUNT_ID',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_BANK_ACCOUNT_OWNER hoặc IDOR',
  })
  @ApiResponse({
    status: 404,
    description: 'BANK_ACCOUNT_NOT_FOUND',
  })
  @ApiResponse({
    status: 422,
    description: 'BANK_ACCOUNT_DISABLED',
  })
  @ApiResponse({
    status: 503,
    description:
      'BANK_ENCRYPTION_KEY_NOT_CONFIGURED, BANK_VERIFICATION_PROVIDER_NOT_CONFIGURED hoặc BANK_VERIFICATION_PROVIDER_UNAVAILABLE',
  })
  verifyUserBankAccount(
    @Param('id') id: string,
    @Body() body: VerifyUserBankAccountBodyDto,
    @EffectiveUserId() userId: number,
  ): Promise<VerifyUserBankAccountResponseDto> {
    return this.walletService.verifyUserBankAccount(userId, id, body);
  }

  @Post('withdrawals')
  @HttpCode(HttpStatus.OK)
  @UserAuth({
    ownership: [{ in: 'body', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Khóa chống tạo trùng yêu cầu rút tiền và chống khóa Coin 2 lần khi bấm đúp',
  })
  @ApiOperation({
    summary:
      'M10: Tạo yêu cầu rút Gift Coin thành tiền và khóa Coin nguyên tử (available_coin -> locked_coin, tạo coin_reservation ACTIVE, snapshot tỷ giá/ngân hàng bất biến, fail-closed WITHDRAWAL_NOT_ALLOWED khi policy chưa mở)',
  })
  @ApiOkResponse({ type: WithdrawalItemDto })
  @ApiResponse({
    status: 400,
    description:
      'INSUFFICIENT_WITHDRAWABLE_COIN, INVALID_CONVERSION_QUOTE_ID, INVALID_BANK_ACCOUNT_ID hoặc CLIENT_WITHDRAWAL_OVERRIDE_FORBIDDEN',
  })
  @ApiResponse({
    status: 403,
    description:
      'WITHDRAWAL_NOT_ALLOWED, FORBIDDEN_CONVERSION_QUOTE_OWNER, FORBIDDEN_BANK_ACCOUNT_OWNER, DAILY_WITHDRAWAL_QUOTA_EXCEEDED hoặc IDOR',
  })
  @ApiResponse({
    status: 404,
    description: 'CONVERSION_QUOTE_NOT_FOUND hoặc BANK_ACCOUNT_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description:
      'CONVERSION_QUOTE_OUTDATED, CONVERSION_QUOTE_ALREADY_USED, WITHDRAWAL_COOLDOWN_ACTIVE hoặc IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description: 'BANK_ACCOUNT_DISABLED hoặc CONVERSION_NET_AMOUNT_BELOW_MIN',
  })
  createWithdrawal(
    @Body() dto: CreateWithdrawalRequestDto,
    @EffectiveUserId() userId: number,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
    @Req() req?: Request,
  ): Promise<WithdrawalItemDto> {
    const rawBody =
      req?.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : undefined;
    return this.walletService.createWithdrawal(
      userId,
      dto,
      idempotencyKeyHeader,
      rawBody,
    );
  }

  @Get('withdrawals')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiOperation({
    summary:
      'M10: Xem danh sách yêu cầu rút Gift Coin của chính chủ ví (phân trang, lọc theo status, chỉ trả số tài khoản ngân hàng đã che ****1234)',
  })
  @ApiOkResponse({ type: WithdrawalListResponseDto })
  @ApiResponse({
    status: 403,
    description: 'IDOR — không được xem lịch sử rút tiền của người dùng khác',
  })
  listWithdrawals(
    @Query() query: ListWithdrawalsQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<WithdrawalListResponseDto> {
    return this.walletService.listWithdrawals(userId, query);
  }

  @Get('withdrawals/:id')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiParam({
    name: 'id',
    description: 'UUID của yêu cầu rút tiền cần xem chi tiết',
  })
  @ApiOperation({
    summary:
      'M10: Xem chi tiết yêu cầu rút Gift Coin của chính chủ ví (timeline trạng thái, lý do từ chối nếu có, snapshot ngân hàng đã che ****1234)',
  })
  @ApiOkResponse({ type: WithdrawalItemDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_WITHDRAWAL_ID',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_WITHDRAWAL_OWNER hoặc IDOR',
  })
  @ApiResponse({
    status: 404,
    description: 'WITHDRAWAL_NOT_FOUND',
  })
  getWithdrawalDetail(
    @Param('id') id: string,
    @Query() _query: GetWithdrawalDetailQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<WithdrawalItemDto> {
    return this.walletService.getWithdrawalDetail(userId, id);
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
