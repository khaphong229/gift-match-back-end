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
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  SignedWebhook,
  UserAuth,
} from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { SWAGGER_TAG_SUBSCRIPTION } from '../../common/swagger-tags';
import {
  CheckoutOrderDetailResponseDto,
  CheckoutSubscriptionDto,
  CheckoutSubscriptionResponseDto,
  GetCheckoutOrderQueryDto,
} from './dto/checkout-subscription.dto';
import { LegacyPaymentWebhookDto } from './dto/legacy-payment-webhook.dto';
import {
  SubscriptionMeQueryDto,
  SubscriptionMeResponseDto,
  SubscriptionPlanResponseDto,
} from './dto/subscription.dto';
import {
  CheckoutResult,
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
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Khoá chống tạo trùng lệnh checkout (kết hợp SHA-256 request fingerprint)',
  })
  @ApiOperation({
    summary:
      'M09: Tạo lệnh thanh toán gói VIP (2 phương thức duy nhất: BANK_TRANSFER tạo payment-link/VietQR, DIRECT_DEBIT trên mandate ACTIVE; lấy giá từ DB, snapshot & Idempotency-Key)',
  })
  @ApiCreatedResponse({ type: CheckoutSubscriptionResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_SUBSCRIPTION_PLAN, UNSUPPORTED_PAYMENT_METHOD, INACTIVE_MANDATE, INVALID_RETURN_URL hoặc dữ liệu không hợp lệ',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_CROSS_USER_ACCESS hoặc FORBIDDEN_MANDATE_OWNER',
  })
  @ApiResponse({
    status: 409,
    description: 'PLAN_ALREADY_ACTIVE hoặc IDEMPOTENCY_KEY_REUSED',
  })
  checkoutSubscription(
    @Body() dto: CheckoutSubscriptionDto,
    @EffectiveUserId() userId: number,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
    @Headers('x-idempotency-key') xIdempotencyKeyHeader?: string,
  ): Promise<CheckoutResult> {
    return this.subscriptionService.checkout(
      userId,
      dto,
      idempotencyKeyHeader ?? xIdempotencyKeyHeader,
    );
  }

  @Get('checkout/:orderId')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiParam({
    name: 'orderId',
    description: 'Mã đơn thanh toán (orderCode GM... hoặc UUID giao dịch)',
  })
  @ApiOperation({
    summary:
      'M09: Xem trạng thái xác minh & snapshot lệnh thanh toán theo orderId (chỉ chủ đơn hàng; đối soát an toàn với provider, kiểm tra returnUrl allowlist)',
  })
  @ApiOkResponse({ type: CheckoutOrderDetailResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_RETURN_URL hoặc INVALID_ORDER_ID',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_CROSS_USER_ACCESS (không phải chủ đơn hàng)',
  })
  @ApiResponse({
    status: 404,
    description: 'CHECKOUT_ORDER_NOT_FOUND',
  })
  getCheckoutOrder(
    @Param('orderId') orderId: string,
    @Query() query: GetCheckoutOrderQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<CheckoutOrderDetailResponseDto> {
    return this.subscriptionService.getCheckoutOrder(userId, orderId, query);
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
