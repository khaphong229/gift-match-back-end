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
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  SignedWebhook,
  UserAuth,
} from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { SWAGGER_TAG_SUBSCRIPTION } from '../../common/swagger-tags';
import { CheckoutSubscriptionDto } from './dto/checkout-subscription.dto';
import { LegacyPaymentWebhookDto } from './dto/legacy-payment-webhook.dto';
import {
  SubscriptionMeQueryDto,
  SubscriptionMeResponseDto,
  SubscriptionPlanResponseDto,
} from './dto/subscription.dto';
import {
  LegacyCheckoutTransaction,
  LegacyWebhookResult,
  SubscriptionPlanView,
  SubscriptionService,
} from './subscription.service';

@ApiTags(SWAGGER_TAG_SUBSCRIPTION)
@Controller({ path: 'subscriptions', version: '1' })
export class SubscriptionController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Get('plans')
  @ApiOperation({
    summary:
      'M09: Danh sách các gói dịch vụ Subscription đang active từ DB (Free, Plus, VIP Pro; features chuẩn hoá camelCase)',
  })
  @ApiOkResponse({ type: [SubscriptionPlanResponseDto] })
  getPlans(): Promise<SubscriptionPlanView[]> {
    return this.subscriptionService.getPlans();
  }

  @Get('me')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiOperation({
    summary:
      'M09: Xem gói Subscription hiện tại, snapshot quyền lợi (entitlement), chu kỳ, phương thức thanh toán/uỷ nhiệm đã che (chỉ chủ tài khoản từ JWT)',
  })
  @ApiOkResponse({ type: SubscriptionMeResponseDto })
  getMySubscription(
    @Query() _query: SubscriptionMeQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<SubscriptionMeResponseDto> {
    return this.subscriptionService.getMySubscription(userId);
  }

  @Post('checkout')
  @HttpCode(HttpStatus.CREATED)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }] })
  @ApiOperation({
    summary:
      'M09: Tạo lệnh thanh toán gói VIP qua VietQR (yêu cầu JWT; userId lấy từ JWT; chống đăng ký trùng gói đang kích hoạt)',
  })
  @ApiResponse({
    status: 400,
    description: 'INVALID_SUBSCRIPTION_PLAN hoặc dữ liệu không hợp lệ',
  })
  @ApiResponse({ status: 409, description: 'PLAN_ALREADY_ACTIVE' })
  checkoutSubscription(
    @Body() dto: CheckoutSubscriptionDto,
    @EffectiveUserId() userId: number,
  ): Promise<LegacyCheckoutTransaction> {
    return this.subscriptionService.checkout(userId, dto);
  }
}

@ApiTags(SWAGGER_TAG_SUBSCRIPTION)
@Controller({ path: 'payments', version: '1' })
export class PaymentWebhookController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @SignedWebhook('AUTO')
  @ApiOperation({
    summary:
      'M09: Webhook SePay/PayOS (chỉ chấp nhận callback có chữ ký/khoá provider hợp lệ, không dùng JWT) -> kích hoạt gói & đồng bộ sang SVC-1',
  })
  @ApiResponse({ status: 400, description: 'ORDER_CODE_NOT_FOUND' })
  handlePaymentWebhook(
    @Body() body: LegacyPaymentWebhookDto,
  ): Promise<LegacyWebhookResult> {
    return this.subscriptionService.handleLegacyWebhook(body);
  }
}
