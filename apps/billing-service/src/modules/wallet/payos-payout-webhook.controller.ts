import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SignedWebhook } from '../../common/decorators/auth.decorators';
import type { BillingRequest } from '../../common/guards/billing-request.type';
import { SWAGGER_TAG_WALLET } from '../../common/swagger-tags';
import {
  PayosPayoutWebhookDto,
  PayosPayoutWebhookResponseDto,
} from './dto/withdrawal.dto';
import { WalletService } from './wallet.service';

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'payments', version: '1' })
export class PayosPayoutWebhookController {
  constructor(private readonly walletService: WalletService) {}

  @Post('payos/payout-webhook')
  @HttpCode(HttpStatus.OK)
  @SignedWebhook('PAYOS_PAYOUT')
  @ApiOperation({
    summary:
      'M10: Webhook payOS Payout đã ký (HMAC-SHA256, không dùng JWT) đối soát kết quả chi hộ rút tiền tự động và hoàn Coin nếu chi hộ thất bại',
  })
  @ApiOkResponse({ type: PayosPayoutWebhookResponseDto })
  @ApiResponse({
    status: 400,
    description: 'PAYOUT_WEBHOOK_AMOUNT_MISMATCH hoặc dữ liệu không hợp lệ',
  })
  @ApiResponse({
    status: 401,
    description: 'INVALID_WEBHOOK_SIGNATURE hoặc WEBHOOK_JWT_FORBIDDEN',
  })
  handlePayosPayoutWebhook(
    @Body() body: PayosPayoutWebhookDto,
    @Req() req: BillingRequest,
  ): Promise<PayosPayoutWebhookResponseDto> {
    return this.walletService.handlePayosPayoutWebhook(
      body,
      req.billingWebhook,
    );
  }
}
