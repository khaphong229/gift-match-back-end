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
  TingeePayoutWebhookDto,
  TingeePayoutWebhookResponseDto,
} from './dto/withdrawal.dto';
import { WalletService } from './wallet.service';

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'payments', version: '1' })
export class TingeePayoutWebhookController {
  constructor(private readonly walletService: WalletService) {}

  @Post('tingee/payout-webhook')
  @HttpCode(HttpStatus.OK)
  @SignedWebhook('TINGEE')
  @ApiOperation({
    summary:
      'M10: Webhook Tingee Direct Link đã ký (HMAC-SHA512 trên raw body + timestamp UTC+7, không dùng JWT) đối soát kết quả chi hộ rút tiền tự động',
  })
  @ApiOkResponse({ type: TingeePayoutWebhookResponseDto })
  @ApiResponse({
    status: 400,
    description: 'PAYOUT_WEBHOOK_AMOUNT_MISMATCH hoặc dữ liệu không hợp lệ',
  })
  @ApiResponse({
    status: 401,
    description:
      'INVALID_WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP_EXPIRED hoặc WEBHOOK_JWT_FORBIDDEN',
  })
  handleTingeePayoutWebhook(
    @Body() body: TingeePayoutWebhookDto,
    @Req() req: BillingRequest,
  ): Promise<
    | TingeePayoutWebhookResponseDto
    | { plainToken: string; encryptedToken: string }
  > {
    if (req?.billingWebhookUrlValidation) {
      return Promise.resolve(req.billingWebhookUrlValidation);
    }
    return this.walletService.handleTingeePayoutWebhook(
      body,
      req.billingWebhook,
    );
  }
}
