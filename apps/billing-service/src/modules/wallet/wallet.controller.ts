import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ServiceAuth, UserAuth } from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { SWAGGER_TAG_WALLET } from '../../common/swagger-tags';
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
