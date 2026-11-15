import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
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
  AdminAuth,
  ServiceAuth,
  SignedWebhook,
  UserAuth,
} from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { BillingRequest } from '../../common/guards/billing-request.type';
import { SWAGGER_TAG_SUBSCRIPTION } from '../../common/swagger-tags';
import {
  CheckoutOrderDetailResponseDto,
  CheckoutSubscriptionDto,
  CheckoutSubscriptionResponseDto,
  GetCheckoutOrderQueryDto,
} from './dto/checkout-subscription.dto';
import { DirectDebitSupportedBanksResponseDto } from './dto/direct-debit-bank.dto';
import {
  AuthorizeDirectDebitMandateDto,
  AuthorizeDirectDebitMandateResponseDto,
  DirectDebitMandateStatusResponseDto,
  GetDirectDebitMandateStatusQueryDto,
  TingeeDirectDebitWebhookDto,
  UnlinkDirectDebitMandateDto,
  UnlinkDirectDebitMandateResponseDto,
} from './dto/direct-debit-mandate.dto';
import {
  SubscriptionMeQueryDto,
  SubscriptionMeResponseDto,
  SubscriptionPlanResponseDto,
} from './dto/subscription.dto';
import {
  TingeeGatewayWebhookDto,
  TingeeGatewayWebhookResponseDto,
} from './dto/tingee-gateway-webhook.dto';
import {
  TriggerSubscriptionRenewalDto,
  TriggerSubscriptionRenewalResponseDto,
} from './dto/subscription-renewal.dto';
import {
  CancelSubscriptionDto,
  CancelSubscriptionResponseDto,
  ChangeSubscriptionPlanDto,
  ChangeSubscriptionPlanResponseDto,
  StartSubscriptionTrialDto,
  SubscriptionTrialResponseDto,
  UpdateSubscriptionAutoRenewDto,
  UpdateSubscriptionAutoRenewResponseDto,
  UpdateSubscriptionPaymentMethodDto,
  UpdateSubscriptionPaymentMethodResponseDto,
} from './dto/subscription-self-service.dto';
import {
  AdminPaymentDetailResponseDto,
  GetPaymentHistoryQueryDto,
  PaymentHistoryResponseDto,
  PaymentReceiptResponseDto,
  PaymentStatusQueryDto,
  PaymentStatusResponseDto,
} from './dto/payment-history-receipt.dto';
import {
  AdminCreateSubscriptionPlanDto,
  AdminListSubscriptionPlansQueryDto,
  AdminSubscriptionPlanItemDto,
  AdminSubscriptionPlanListResponseDto,
  AdminUpdateSubscriptionPlanDto,
} from './dto/admin-subscription-plan.dto';
import {
  AdminBankItemDto,
  AdminBankListResponseDto,
  AdminBulkUpsertBanksDto,
  AdminBulkUpsertBanksResponseDto,
  AdminCreateBankDto,
  AdminCreateDirectDebitBankDto,
  AdminDeleteBankResponseDto,
  AdminDirectDebitBankItemDto,
  AdminDirectDebitBankListResponseDto,
  AdminListBanksQueryDto,
  AdminListDirectDebitBanksQueryDto,
  AdminSyncDirectDebitBanksDto,
  AdminSyncDirectDebitBanksResponseDto,
  AdminUpdateBankDto,
  AdminUpdateDirectDebitBankDto,
} from './dto/admin-direct-debit-bank.dto';
import {
  CheckoutResult,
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

  @Get('direct-debit/banks')
  @ApiOperation({
    summary:
      'M09: Danh sách ngân hàng hỗ trợ Direct Debit đã được Tingee chứng nhận cho merchant & admin bật (giữ số 0 đầu của BIN, không suy từ /v1/get-banks)',
  })
  @ApiOkResponse({ type: DirectDebitSupportedBanksResponseDto })
  getDirectDebitSupportedBanks(): Promise<DirectDebitSupportedBanksResponseDto> {
    return this.subscriptionService.getDirectDebitSupportedBanks();
  }

  @Post('direct-debit/authorize')
  @HttpCode(HttpStatus.CREATED)
  @UserAuth({ allowAdmin: false })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Khoá chống tạo trùng yêu cầu khởi tạo uỷ quyền Direct Debit',
  })
  @ApiOperation({
    summary:
      'M09: Khởi tạo uỷ quyền thu hộ tự động Direct Debit (kiểm tra ngân hàng đã chứng nhận, mã hoá số điện thoại AES-256-GCM, lưu trạng thái PENDING, trả authorizationUrl; không lộ tokenRef)',
  })
  @ApiCreatedResponse({ type: AuthorizeDirectDebitMandateResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'UNSUPPORTED_DIRECT_DEBIT_BANK, INVALID_BANK_BIN, INVALID_PHONE_NUMBER hoặc INVALID_RETURN_URL',
  })
  @ApiResponse({
    status: 409,
    description: 'MANDATE_ALREADY_ACTIVE hoặc IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
  })
  authorizeDirectDebitMandate(
    @Body() dto: AuthorizeDirectDebitMandateDto,
    @EffectiveUserId() userId: number,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
    @Headers('x-idempotency-key') xIdempotencyKeyHeader?: string,
  ): Promise<AuthorizeDirectDebitMandateResponseDto> {
    return this.subscriptionService.authorizeDirectDebitMandate(
      userId,
      dto,
      idempotencyKeyHeader ?? xIdempotencyKeyHeader,
    );
  }

  @Get('direct-debit/status')
  @UserAuth({ allowAdmin: false })
  @ApiOperation({
    summary:
      'M09: Kiểm tra trạng thái uỷ quyền Direct Debit của chủ tài khoản (bỏ qua query redirect trình duyệt, chỉ trả dữ liệu đã che và phản ánh trạng thái xác nhận trừ tiền từng kỳ)',
  })
  @ApiOkResponse({ type: DirectDebitMandateStatusResponseDto })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_MANDATE_OWNER (không phải chủ sở hữu mandate)',
  })
  @ApiResponse({
    status: 404,
    description: 'MANDATE_NOT_FOUND',
  })
  getDirectDebitMandateStatus(
    @Query() query: GetDirectDebitMandateStatusQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<DirectDebitMandateStatusResponseDto> {
    return this.subscriptionService.getDirectDebitMandateStatus(userId, query);
  }

  @Post('direct-debit/unlink')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ allowAdmin: false })
  @ApiOperation({
    summary:
      'M09: Huỷ liên kết uỷ quyền Direct Debit của chủ tài khoản (gọi delete-subscription, xử lý UNLINK_UNKNOWN khi timeout, tắt auto_renew nhưng bảo toàn nguyên vẹn thời hạn gói đã trả tiền)',
  })
  @ApiOkResponse({ type: UnlinkDirectDebitMandateResponseDto })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_MANDATE_OWNER (không phải chủ sở hữu mandate)',
  })
  @ApiResponse({
    status: 404,
    description: 'MANDATE_NOT_FOUND',
  })
  unlinkDirectDebitMandate(
    @Body() dto: UnlinkDirectDebitMandateDto,
    @EffectiveUserId() userId: number,
  ): Promise<UnlinkDirectDebitMandateResponseDto> {
    return this.subscriptionService.unlinkDirectDebitMandate(userId, dto);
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

  @Post('trial')
  @HttpCode(HttpStatus.CREATED)
  @UserAuth({ allowAdmin: false })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Khoá chống gọi trùng kích hoạt gói dùng thử',
  })
  @ApiOperation({
    summary:
      'M09: Kích hoạt gói dùng thử miễn phí theo cấu hình chính sách (mỗi tài khoản tối đa 1 lần, không tự động thu phí khi hết hạn nếu thiếu consent + mandate ACTIVE, đồng bộ SVC-1)',
  })
  @ApiCreatedResponse({ type: SubscriptionTrialResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_SUBSCRIPTION_PLAN hoặc TRIAL_AUTO_RENEW_REQUIRES_CONSENT_AND_MANDATE',
  })
  @ApiResponse({
    status: 403,
    description:
      'TRIAL_POLICY_NOT_ENABLED, TRIAL_NOT_ELIGIBLE hoặc FORBIDDEN_MANDATE_OWNER',
  })
  startTrial(
    @Body() dto: StartSubscriptionTrialDto,
    @EffectiveUserId() userId: number,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
    @Headers('x-idempotency-key') xIdempotencyKeyHeader?: string,
  ): Promise<SubscriptionTrialResponseDto> {
    return this.subscriptionService.startTrial(
      userId,
      dto,
      idempotencyKeyHeader ?? xIdempotencyKeyHeader,
    );
  }

  @Post('change-plan')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ allowAdmin: false })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Khoá chống gửi trùng yêu cầu đổi gói dịch vụ',
  })
  @ApiOperation({
    summary:
      'M09: Báo giá (QUOTE) hoặc lên lịch/áp dụng đổi gói dịch vụ (kiểm tra gói đích trong DB, fail-closed 422 CHANGE_PLAN_POLICY_NOT_CONFIGURED nếu chưa cấu hình proration nâng cấp tức thời)',
  })
  @ApiOkResponse({ type: ChangeSubscriptionPlanResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_SUBSCRIPTION_PLAN',
  })
  @ApiResponse({
    status: 404,
    description: 'ACTIVE_SUBSCRIPTION_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description: 'PLAN_ALREADY_ACTIVE',
  })
  @ApiResponse({
    status: 422,
    description:
      'CHANGE_PLAN_POLICY_NOT_CONFIGURED (chưa cấu hình chính sách proration khi nâng cấp IMMEDIATE)',
  })
  changePlan(
    @Body() dto: ChangeSubscriptionPlanDto,
    @EffectiveUserId() userId: number,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
    @Headers('x-idempotency-key') xIdempotencyKeyHeader?: string,
  ): Promise<ChangeSubscriptionPlanResponseDto> {
    return this.subscriptionService.changePlan(
      userId,
      dto,
      idempotencyKeyHeader ?? xIdempotencyKeyHeader,
    );
  }

  @Post('cancel')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ allowAdmin: false })
  @ApiOperation({
    summary:
      'M09: Huỷ gia hạn gói dịch vụ cuối kỳ (cancelAtPeriodEnd=true bảo toàn nguyên vẹn quyền lợi đã thanh toán đến hết expires_at, tắt auto_renew và không tự ý unlink mandate)',
  })
  @ApiOkResponse({ type: CancelSubscriptionResponseDto })
  @ApiResponse({
    status: 404,
    description: 'ACTIVE_SUBSCRIPTION_NOT_FOUND',
  })
  @ApiResponse({
    status: 422,
    description: 'IMMEDIATE_CANCEL_REFUND_POLICY_NOT_CONFIGURED',
  })
  cancelSubscription(
    @Body() dto: CancelSubscriptionDto,
    @EffectiveUserId() userId: number,
  ): Promise<CancelSubscriptionResponseDto> {
    return this.subscriptionService.cancelSubscription(userId, dto);
  }

  @Patch('auto-renew')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ allowAdmin: false })
  @ApiOperation({
    summary:
      'M09: Bật/tắt tự động gia hạn gói dịch vụ (chỉ cho bật khi có mandate DIRECT_DEBIT đang ACTIVE và consent tường minh; gói BANK_TRANSFER không bao giờ bật được auto-renew)',
  })
  @ApiOkResponse({ type: UpdateSubscriptionAutoRenewResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'ACTIVE_DIRECT_DEBIT_MANDATE_REQUIRED, BANK_TRANSFER_CANNOT_AUTO_RENEW hoặc AUTO_RENEW_CONSENT_REQUIRED',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_MANDATE_OWNER',
  })
  @ApiResponse({
    status: 404,
    description: 'ACTIVE_SUBSCRIPTION_NOT_FOUND',
  })
  updateAutoRenew(
    @Body() dto: UpdateSubscriptionAutoRenewDto,
    @EffectiveUserId() userId: number,
  ): Promise<UpdateSubscriptionAutoRenewResponseDto> {
    return this.subscriptionService.updateAutoRenew(userId, dto);
  }

  @Patch('payment-method')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ allowAdmin: false })
  @ApiOperation({
    summary:
      'M09: Cập nhật phương thức thanh toán cho kỳ gia hạn tiếp theo (chỉ chấp nhận BANK_TRANSFER hoặc DIRECT_DEBIT; BANK_TRANSFER buộc auto_renew=false, DIRECT_DEBIT yêu cầu mandate ACTIVE)',
  })
  @ApiOkResponse({ type: UpdateSubscriptionPaymentMethodResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'UNSUPPORTED_PAYMENT_METHOD, ACTIVE_DIRECT_DEBIT_MANDATE_REQUIRED, BANK_TRANSFER_CANNOT_AUTO_RENEW hoặc AUTO_RENEW_CONSENT_REQUIRED',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_MANDATE_OWNER',
  })
  @ApiResponse({
    status: 404,
    description: 'ACTIVE_SUBSCRIPTION_NOT_FOUND',
  })
  updatePaymentMethod(
    @Body() dto: UpdateSubscriptionPaymentMethodDto,
    @EffectiveUserId() userId: number,
  ): Promise<UpdateSubscriptionPaymentMethodResponseDto> {
    return this.subscriptionService.updatePaymentMethod(userId, dto);
  }
}

@ApiTags(SWAGGER_TAG_SUBSCRIPTION)
@Controller({ path: 'payments', version: '1' })
export class PaymentWebhookController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Get('history')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiOperation({
    summary:
      'M09: Lịch sử giao dịch thanh toán của chủ tài khoản (phân trang, lọc status/date/paymentMethod, sort whitelist, gồm BANK_TRANSFER & DIRECT_DEBIT, giữ snapshot bất biến, không lộ secret)',
  })
  @ApiOkResponse({ type: PaymentHistoryResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_DATE_FILTER hoặc INVALID_DATE_RANGE',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_CROSS_USER_ACCESS',
  })
  getPaymentHistory(
    @Query() query: GetPaymentHistoryQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<PaymentHistoryResponseDto> {
    return this.subscriptionService.getPaymentHistory(userId, query);
  }

  @Get(':paymentId/receipt')
  @UserAuth({ allowAdmin: false })
  @ApiParam({
    name: 'paymentId',
    description: 'UUID giao dịch hoặc mã đơn orderCode (GM...)',
  })
  @ApiOperation({
    summary:
      'M09: Biên nhận xác nhận thanh toán nội bộ GiftMatch cho giao dịch đã xác minh (owner-only, giữ nguyên snapshot gói/giá bất biến, không tự nhận là hóa đơn điện tử hợp pháp)',
  })
  @ApiOkResponse({ type: PaymentReceiptResponseDto })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_PAYMENT_OWNER (không phải chủ giao dịch)',
  })
  @ApiResponse({
    status: 404,
    description: 'PAYMENT_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description:
      'PAYMENT_NOT_PAID_FOR_RECEIPT (giao dịch chưa xác nhận thanh toán)',
  })
  getPaymentReceipt(
    @Param('paymentId') paymentId: string,
    @EffectiveUserId() userId: number,
  ): Promise<PaymentReceiptResponseDto> {
    return this.subscriptionService.getPaymentReceipt(userId, paymentId);
  }

  @Get(':paymentId/status')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiParam({
    name: 'paymentId',
    description: 'UUID giao dịch hoặc mã đơn orderCode (GM...)',
  })
  @ApiOperation({
    summary:
      'M09: Trạng thái giao dịch thanh toán của chủ tài khoản (chỉ từ DB đã xác minh + đối soát provider an toàn; returnUrl trình duyệt không bao giờ cấp quyền PAID)',
  })
  @ApiOkResponse({ type: PaymentStatusResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_RETURN_URL hoặc INVALID_ORDER_ID',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_CROSS_USER_ACCESS',
  })
  @ApiResponse({
    status: 404,
    description: 'CHECKOUT_ORDER_NOT_FOUND',
  })
  getPaymentStatus(
    @Param('paymentId') paymentId: string,
    @Query() query: PaymentStatusQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<PaymentStatusResponseDto> {
    return this.subscriptionService.getPaymentStatus(userId, paymentId, query);
  }

  @Post('tingee/gateway-webhook')
  @HttpCode(HttpStatus.OK)
  @SignedWebhook('TINGEE')
  @ApiOperation({
    summary:
      'M09: Webhook Tingee Payment Gateway đã ký (HMAC-SHA512 trên raw body + timestamp UTC+7, không dùng JWT) -> lưu Inbox, khoá DB, kích hoạt gói 1 lần, ghi Outbox & đồng bộ SVC-1',
  })
  @ApiOkResponse({ type: TingeeGatewayWebhookResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'ORDER_CODE_NOT_FOUND, WEBHOOK_AMOUNT_MISMATCH, WEBHOOK_MERCHANT_MISMATCH, WEBHOOK_CURRENCY_MISMATCH hoặc dữ liệu không hợp lệ',
  })
  @ApiResponse({
    status: 401,
    description:
      'INVALID_WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP_EXPIRED hoặc WEBHOOK_JWT_FORBIDDEN',
  })
  @ApiResponse({
    status: 409,
    description: 'DUPLICATE_PROVIDER_TX_ID (providerTxId đã gắn với đơn khác)',
  })
  handleTingeeGatewayWebhook(
    @Body() body: TingeeGatewayWebhookDto,
    @Req() req: BillingRequest,
  ): Promise<
    | TingeeGatewayWebhookResponseDto
    | { plainToken: string; encryptedToken: string }
  > {
    if (req?.billingWebhookUrlValidation) {
      return Promise.resolve(req.billingWebhookUrlValidation);
    }
    return this.subscriptionService.handleTingeeGatewayWebhook(
      body,
      req.billingWebhook,
    );
  }

  @Post('tingee/direct-debit-webhook')
  @HttpCode(HttpStatus.OK)
  @SignedWebhook('TINGEE')
  @ApiOperation({
    summary:
      'M09: Webhook Tingee Direct Debit đã ký (HMAC-SHA512 trên raw body + timestamp UTC+7, phân luồng sự kiện register/transaction qua router đơn nhất, mã hoá tokenRef AES-256-GCM at-rest)',
  })
  @ApiOkResponse({ type: TingeeGatewayWebhookResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'MANDATE_IDENTIFIER_REQUIRED, MANDATE_REQUEST_NOT_FOUND, MANDATE_TOKEN_REF_REQUIRED, MANDATE_PROVIDER_STATUS_NOT_ACTIVE hoặc WEBHOOK_MERCHANT_MISMATCH',
  })
  @ApiResponse({
    status: 401,
    description:
      'INVALID_WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP_EXPIRED hoặc WEBHOOK_JWT_FORBIDDEN',
  })
  handleTingeeDirectDebitWebhook(
    @Body() body: TingeeDirectDebitWebhookDto,
    @Req() req: BillingRequest,
  ): Promise<
    | TingeeGatewayWebhookResponseDto
    | { plainToken: string; encryptedToken: string }
  > {
    if (req?.billingWebhookUrlValidation) {
      return Promise.resolve(req.billingWebhookUrlValidation);
    }
    return this.subscriptionService.handleTingeeDirectDebitWebhook(
      body,
      req.billingWebhook,
    );
  }

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @SignedWebhook('AUTO')
  @ApiOperation({
    summary:
      'M09: Webhook thanh toán Tingee / VietQR tự động (hỗ trợ xác thực URL HMAC-SHA256 plainToken/encryptedToken và chữ ký giao dịch HMAC-SHA512 trên raw body + timestamp UTC+7)',
  })
  @ApiOkResponse({ type: TingeeGatewayWebhookResponseDto })
  @ApiResponse({ status: 400, description: 'ORDER_CODE_NOT_FOUND' })
  handlePaymentWebhook(
    @Body() body: TingeeGatewayWebhookDto,
    @Req() req: BillingRequest,
  ): Promise<
    | TingeeGatewayWebhookResponseDto
    | { plainToken: string; encryptedToken: string }
  > {
    if (req?.billingWebhookUrlValidation) {
      return Promise.resolve(req.billingWebhookUrlValidation);
    }
    return this.subscriptionService.handleTingeeGatewayWebhook(
      body,
      req.billingWebhook,
    );
  }
}

@ApiTags(SWAGGER_TAG_SUBSCRIPTION)
@Controller({ path: 'internal/subscriptions', version: '1' })
export class InternalSubscriptionController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Post('renew')
  @HttpCode(HttpStatus.OK)
  @ServiceAuth(['billing-service', 'user-service', 'reminder-service'])
  @ApiOperation({
    summary:
      'M09: Thực thi chu kỳ gia hạn tự động Subscription (nội bộ, multi-instance DB lock/lease, đối soát UNCERTAIN_PENDING_RECONCILE trước khi retry, tối đa 3 lần thử, outbox & đồng bộ SVC-1)',
  })
  @ApiOkResponse({ type: TriggerSubscriptionRenewalResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_RENEWAL_TIMESTAMP hoặc INVALID_TEST_RENEWAL_HOURS',
  })
  @ApiResponse({
    status: 403,
    description:
      'PRODUCTION_TEST_RENEWAL_HOURS_FORBIDDEN, UAT_SHORT_RENEWAL_NOT_ENABLED hoặc thiếu xác thực internal service',
  })
  renewSubscriptions(
    @Body() dto: TriggerSubscriptionRenewalDto,
  ): Promise<TriggerSubscriptionRenewalResponseDto> {
    return this.subscriptionService.runAutoRenewCycle(dto);
  }
}

@ApiTags(SWAGGER_TAG_SUBSCRIPTION)
@Controller({ path: 'admin/payments', version: '1' })
export class AdminPaymentController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Get(':paymentId')
  @AdminAuth()
  @ApiParam({
    name: 'paymentId',
    description: 'UUID giao dịch hoặc mã đơn orderCode (GM...)',
  })
  @ApiOperation({
    summary:
      'M09: Chi tiết vận hành & đối soát giao dịch thanh toán dành cho Admin (RBAC ADMIN, xem signed callbacks, lịch sử retry, đồng bộ SVC-1, so sánh snapshot bất biến và che toàn bộ dữ liệu nhạy cảm)',
  })
  @ApiOkResponse({ type: AdminPaymentDetailResponseDto })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE (chỉ ADMIN mới được phép truy cập)',
  })
  @ApiResponse({
    status: 404,
    description: 'PAYMENT_NOT_FOUND',
  })
  getAdminPaymentDetail(
    @Param('paymentId') paymentId: string,
  ): Promise<AdminPaymentDetailResponseDto> {
    return this.subscriptionService.getAdminPaymentDetail(paymentId);
  }
}

@ApiTags(SWAGGER_TAG_SUBSCRIPTION)
@Controller({ path: 'admin/subscription-plans', version: '1' })
export class AdminSubscriptionPlanController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Get()
  @AdminAuth()
  @ApiOperation({
    summary:
      'M09: Danh sách toàn bộ gói Subscription dành cho Admin (RBAC ADMIN, gồm cả gói tắt/bật, version, effectiveAt, trialDays, auditTrail và ánh xạ SVC-1)',
  })
  @ApiOkResponse({ type: AdminSubscriptionPlanListResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_ROLE hoặc SPOOFED_IDENTITY_HEADER (chỉ ADMIN mới được phép truy cập)',
  })
  listPlans(
    @Query() query: AdminListSubscriptionPlansQueryDto,
  ): Promise<AdminSubscriptionPlanListResponseDto> {
    return this.subscriptionService.listAdminSubscriptionPlans(query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @AdminAuth()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Khoá chống tạo trùng gói Subscription bởi Admin',
  })
  @ApiOperation({
    summary:
      'M09: Tạo gói Subscription mới bởi Admin (RBAC ADMIN, kiểm tra code/tier/period/priceVnd số nguyên/benefits/trialDays/effectiveAt, chống trùng danh tính gói active và ghi auditTrail)',
  })
  @ApiCreatedResponse({ type: AdminSubscriptionPlanItemDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_SUBSCRIPTION_PLAN_CODE, INVALID_PLAN_TIER_MAPPING, INVALID_PLAN_PRICE_VND, INVALID_PLAN_PERIOD, INVALID_TRIAL_DAYS, INVALID_PLAN_BENEFITS hoặc INVALID_EFFECTIVE_AT',
  })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_ROLE hoặc SPOOFED_IDENTITY_HEADER (chỉ ADMIN mới được phép truy cập)',
  })
  @ApiResponse({
    status: 409,
    description:
      'DUPLICATE_SUBSCRIPTION_PLAN_CODE hoặc DUPLICATE_ACTIVE_PLAN_IDENTITY',
  })
  createPlan(
    @Body() dto: AdminCreateSubscriptionPlanDto,
    @EffectiveUserId() adminId: number,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
    @Headers('x-idempotency-key') xIdempotencyKeyHeader?: string,
  ): Promise<AdminSubscriptionPlanItemDto> {
    return this.subscriptionService.createAdminSubscriptionPlan(
      adminId,
      dto,
      idempotencyKeyHeader ?? xIdempotencyKeyHeader,
    );
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiParam({
    name: 'id',
    description: 'ID số nguyên của gói Subscription trong billing_db',
  })
  @ApiOperation({
    summary:
      'M09: Cập nhật cấu hình/giá/quyền lợi/effectiveAt hoặc rollback gói Subscription bởi Admin (optimistic locking expectedVersion, bảo toàn snapshot lịch sử đơn/thuê bao cũ và chặn auto-renew thu giá mới khi chưa có consent)',
  })
  @ApiOkResponse({ type: AdminSubscriptionPlanItemDto })
  @ApiResponse({
    status: 400,
    description:
      'EXPECTED_VERSION_REQUIRED, INVALID_PLAN_PRICE_VND, INVALID_PLAN_TIER_MAPPING, CANNOT_DEACTIVATE_DEFAULT_FREE_PLAN hoặc INVALID_ROLLBACK_VERSION',
  })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_ROLE hoặc SPOOFED_IDENTITY_HEADER (chỉ ADMIN mới được phép truy cập)',
  })
  @ApiResponse({
    status: 404,
    description: 'SUBSCRIPTION_PLAN_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description:
      'SUBSCRIPTION_PLAN_VERSION_CONFLICT (stale version / concurrent update) hoặc DUPLICATE_ACTIVE_PLAN_IDENTITY',
  })
  updatePlan(
    @Param('id') id: string,
    @Body() dto: AdminUpdateSubscriptionPlanDto,
    @EffectiveUserId() adminId: number,
  ): Promise<AdminSubscriptionPlanItemDto> {
    return this.subscriptionService.updateAdminSubscriptionPlan(
      adminId,
      id,
      dto,
    );
  }
}

@ApiTags(SWAGGER_TAG_SUBSCRIPTION)
@Controller({ path: 'admin/direct-debit/banks', version: '1' })
export class AdminDirectDebitBankController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Get()
  @AdminAuth()
  @ApiOperation({
    summary:
      'M09: Danh sách quản trị ngân hàng Direct Debit dành cho Admin (RBAC ADMIN, xem providerSupported, verifiedAt, source, enabled, displayOrder, note, existingMandatePolicy, activeMandateCount, version và auditTrail; giữ nguyên bankBin chuỗi số 0 đầu)',
  })
  @ApiOkResponse({ type: AdminDirectDebitBankListResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_ROLE hoặc SPOOFED_IDENTITY_HEADER (chỉ ADMIN mới được phép truy cập)',
  })
  listBanks(
    @Query() query: AdminListDirectDebitBanksQueryDto,
  ): Promise<AdminDirectDebitBankListResponseDto> {
    return this.subscriptionService.listAdminDirectDebitBanks(query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @AdminAuth()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Khoá chống tạo trùng bản ghi ngân hàng Direct Debit bởi Admin',
  })
  @ApiOperation({
    summary:
      'M09: Thêm ngân hàng Direct Debit có chứng nhận bởi Admin (RBAC ADMIN, bắt buộc bằng chứng providerSupported=true + verifiedAt + source chứng nhận, cấm suy diễn từ GET /v1/get-banks Banking/VA, bảo toàn bankBin dạng chuỗi)',
  })
  @ApiCreatedResponse({ type: AdminDirectDebitBankItemDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_BANK_BIN, INVALID_BANK_LOGO_URL hoặc INVALID_VERIFIED_AT',
  })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_ROLE hoặc SPOOFED_IDENTITY_HEADER (chỉ ADMIN mới được phép truy cập)',
  })
  @ApiResponse({
    status: 409,
    description:
      'DUPLICATE_SUPPORTED_BANK_BIN hoặc IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description:
      'BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT, UNSUPPORTED_BANK_CANNOT_BE_ENABLED hoặc DIRECT_DEBIT_SUPPORT_PROOF_REQUIRED',
  })
  createBank(
    @Body() dto: AdminCreateDirectDebitBankDto,
    @EffectiveUserId() adminId: number,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
    @Headers('x-idempotency-key') xIdempotencyKeyHeader?: string,
  ): Promise<AdminDirectDebitBankItemDto> {
    return this.subscriptionService.createAdminDirectDebitBank(
      adminId,
      dto,
      idempotencyKeyHeader ?? xIdempotencyKeyHeader,
    );
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Khoá chống thực thi trùng đợt đồng bộ whitelist Direct Debit',
  })
  @ApiOperation({
    summary:
      'M09: Đồng bộ có kiểm soát danh sách ngân hàng Direct Debit từ whitelist kiểm chứng hoặc nguồn Direct Debit riêng của Tingee (RBAC ADMIN, tuyệt đối cấm dùng GET /v1/get-banks Banking/VA, không tự động bật toàn bộ ngân hàng và lưu đầy đủ auditTrail)',
  })
  @ApiOkResponse({ type: AdminSyncDirectDebitBanksResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'SYNC_AUTO_ENABLE_ALL_FORBIDDEN, SYNC_AUTO_ENABLE_FORBIDDEN, INVALID_BANK_BIN, EMPTY_SYNC_WHITELIST hoặc INVALID_DIRECT_DEBIT_SYNC_MODE',
  })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_ROLE hoặc SPOOFED_IDENTITY_HEADER (chỉ ADMIN mới được phép truy cập)',
  })
  @ApiResponse({
    status: 422,
    description:
      'BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT hoặc DIRECT_DEBIT_SUPPORT_PROOF_REQUIRED',
  })
  @ApiResponse({
    status: 503,
    description: 'TINGEE_DIRECT_DEBIT_SYNC_SOURCE_UNAVAILABLE',
  })
  syncBanks(
    @Body() dto: AdminSyncDirectDebitBanksDto,
    @EffectiveUserId() adminId: number,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
    @Headers('x-idempotency-key') xIdempotencyKeyHeader?: string,
  ): Promise<AdminSyncDirectDebitBanksResponseDto> {
    return this.subscriptionService.syncAdminDirectDebitBanks(
      adminId,
      dto,
      idempotencyKeyHeader ?? xIdempotencyKeyHeader,
    );
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiParam({
    name: 'id',
    description: 'ID số nguyên của bản ghi supported_bank trong billing_db',
  })
  @ApiOperation({
    summary:
      'M09: Cập nhật cấu hình/thứ tự hiển thị/ghi chú/bật-tắt ngân hàng Direct Debit bởi Admin (khoá lạc quan expectedVersion, chặn bật ngân hàng chưa hỗ trợ, chặn liên kết mới khi tắt mà không xoá/revoke lịch sử và áp dụng existingMandatePolicy)',
  })
  @ApiOkResponse({ type: AdminDirectDebitBankItemDto })
  @ApiResponse({
    status: 400,
    description:
      'EXPECTED_VERSION_REQUIRED, NO_UPDATE_FIELDS_PROVIDED hoặc BANK_BIN_IMMUTABLE',
  })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_ROLE hoặc SPOOFED_IDENTITY_HEADER (chỉ ADMIN mới được phép truy cập)',
  })
  @ApiResponse({
    status: 404,
    description: 'SUPPORTED_BANK_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description:
      'SUPPORTED_BANK_VERSION_CONFLICT (stale version / concurrent update)',
  })
  @ApiResponse({
    status: 422,
    description:
      'UNSUPPORTED_BANK_CANNOT_BE_ENABLED, BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT hoặc EXISTING_MANDATE_GRANDFATHER_REQUIRES_PROVIDER_SUPPORT',
  })
  updateBank(
    @Param('id') id: string,
    @Body() dto: AdminUpdateDirectDebitBankDto,
    @EffectiveUserId() adminId: number,
  ): Promise<AdminDirectDebitBankItemDto> {
    return this.subscriptionService.updateAdminDirectDebitBank(
      adminId,
      id,
      dto,
    );
  }
}

@ApiTags(SWAGGER_TAG_SUBSCRIPTION)
@Controller({ path: 'admin/banks', version: '1' })
export class AdminBankController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Get()
  @AdminAuth()
  @ApiOperation({
    summary:
      'M09: Danh sách quản trị ngân hàng hỗ trợ hợp nhất cho Admin (RBAC ADMIN, lọc theo supportsWithdrawal, supportsAutoRenew, enabled, search; giữ nguyên bankBin chuỗi số 0 đầu)',
  })
  @ApiOkResponse({ type: AdminBankListResponseDto })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_ROLE hoặc SPOOFED_IDENTITY_HEADER (chỉ ADMIN mới được phép truy cập)',
  })
  listBanks(
    @Query() query: AdminListBanksQueryDto,
  ): Promise<AdminBankListResponseDto> {
    return this.subscriptionService.listAdminBanks(query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @AdminAuth()
  @ApiOperation({
    summary:
      'M09: Thêm mới ngân hàng hỗ trợ rút tiền / tự động gia hạn bởi Admin (cho phép bật ngay ngân hàng chỉ rút tiền supportsWithdrawal=true mà không cần chứng nhận Direct Debit)',
  })
  @ApiCreatedResponse({ type: AdminBankItemDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_BANK_BIN, INVALID_BANK_LOGO_URL hoặc INVALID_VERIFIED_AT',
  })
  @ApiResponse({
    status: 409,
    description: 'DUPLICATE_SUPPORTED_BANK_BIN',
  })
  @ApiResponse({
    status: 422,
    description:
      'UNSUPPORTED_BANK_CANNOT_BE_ENABLED hoặc BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT (khi bật supportsAutoRenew=true)',
  })
  createBank(
    @Body() dto: AdminCreateBankDto,
    @EffectiveUserId() adminId: number,
  ): Promise<AdminBankItemDto> {
    return this.subscriptionService.createAdminBank(adminId, dto);
  }

  @Post('bulk')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiOperation({
    summary:
      'M09: Thêm mới hoặc cập nhật hàng loạt danh sách ngân hàng hỗ trợ theo bankBin (cấu hình trực tiếp enabled, supportsWithdrawal, supportsAutoRenew trong 1 giao dịch nguyên tử)',
  })
  @ApiOkResponse({ type: AdminBulkUpsertBanksResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'EMPTY_BULK_BANKS_PAYLOAD, INVALID_BANK_BIN hoặc DUPLICATE_BANK_BIN_IN_BULK_PAYLOAD',
  })
  bulkUpsertBanks(
    @Body() dto: AdminBulkUpsertBanksDto,
    @EffectiveUserId() adminId: number,
  ): Promise<AdminBulkUpsertBanksResponseDto> {
    return this.subscriptionService.bulkUpsertAdminBanks(adminId, dto);
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiParam({
    name: 'id',
    description: 'ID số nguyên của bản ghi supported_bank trong billing_db',
  })
  @ApiOperation({
    summary:
      'M09: Cập nhật thông tin ngân hàng & bật/tắt độc lập từng cờ enabled, supportsWithdrawal, supportsAutoRenew bởi Admin',
  })
  @ApiOkResponse({ type: AdminBankItemDto })
  @ApiResponse({
    status: 404,
    description: 'SUPPORTED_BANK_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description: 'SUPPORTED_BANK_VERSION_CONFLICT',
  })
  updateBank(
    @Param('id') id: string,
    @Body() dto: AdminUpdateBankDto,
    @EffectiveUserId() adminId: number,
  ): Promise<AdminBankItemDto> {
    return this.subscriptionService.updateAdminBank(adminId, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiParam({
    name: 'id',
    description: 'ID số nguyên của bản ghi supported_bank trong billing_db',
  })
  @ApiOperation({
    summary:
      'M09: Xoá ngân hàng hỗ trợ bởi Admin (soft-delete deleted_at + tắt enabled nếu có mandate/tài khoản/lệnh rút tiền liên kết; hard-delete nếu chưa phát sinh dữ liệu liên kết)',
  })
  @ApiOkResponse({ type: AdminDeleteBankResponseDto })
  @ApiResponse({
    status: 404,
    description: 'SUPPORTED_BANK_NOT_FOUND',
  })
  deleteBank(
    @Param('id') id: string,
    @EffectiveUserId() adminId: number,
  ): Promise<AdminDeleteBankResponseDto> {
    return this.subscriptionService.deleteAdminBank(adminId, id);
  }
}
