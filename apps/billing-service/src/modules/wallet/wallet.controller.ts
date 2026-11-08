import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ServiceAuth, UserAuth } from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { SWAGGER_TAG_WALLET } from '../../common/swagger-tags';
import {
  RecipientCompletedEventDto,
  WalletCheckinDto,
  WalletDeductDto,
  WalletRefundDto,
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
      'M10: Xem số dư Gift Coin, chuỗi điểm danh Streak & lịch sử biến động (yêu cầu JWT, chỉ ví của chính mình)',
  })
  getWallet(@EffectiveUserId() userId: number): Promise<WalletView> {
    return this.walletService.getWallet(userId);
  }

  @Post('checkin')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }] })
  @ApiOperation({
    summary:
      'M10: Điểm danh hằng ngày nhận Coin (yêu cầu JWT; chống điểm danh 2 lần trong cùng 1 ngày 409)',
  })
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
  @ApiResponse({
    status: 400,
    description:
      'INSUFFICIENT_COIN_BALANCE, INSUFFICIENT_AVAILABLE_COIN hoặc dữ liệu không hợp lệ',
  })
  @ApiResponse({
    status: 409,
    description: 'IDEMPOTENCY_KEY_REUSED (cùng key nhưng khác payload)',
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
  @ApiResponse({
    status: 409,
    description:
      'IDEMPOTENCY_KEY_REUSED hoặc REFUND_EXCEEDS_DEBIT (hoàn vượt số đã trừ)',
  })
  refundCoins(@Body() dto: WalletRefundDto): Promise<RefundResult> {
    return this.walletService.refundCoins(dto);
  }

  @Post('events/recipient-completed')
  @HttpCode(HttpStatus.OK)
  @ServiceAuth(['user-service'], { allowLegacyLocal: true })
  @ApiOperation({
    summary:
      'M10 [SERVICE]: Consumer Idempotent nhận sự kiện hoàn thiện hồ sơ người nhận từ SVC-1 (+50 Coin, hỗ trợ DLQ, chỉ service nội bộ)',
  })
  handleRecipientCompletedEvent(
    @Body() dto: RecipientCompletedEventDto,
  ): Promise<RecipientCompletedResult> {
    return this.walletService.handleRecipientCompleted(dto);
  }
}
