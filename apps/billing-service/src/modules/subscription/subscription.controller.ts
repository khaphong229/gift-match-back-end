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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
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
import type { UploadedMultipartVideoFile } from '../wallet/cloudinary/cloudinary-video.service';
import {
  AdminBankItemDto,
  AdminBankListResponseDto,
  AdminBulkUpsertBanksDto,
  AdminBulkUpsertBanksResponseDto,
  AdminCreateBankDto,
  AdminDeleteBankResponseDto,
  AdminListBanksQueryDto,
  AdminUpdateBankDto,
  UploadAdminBankLogoResponseDto,
} from './dto/admin-bank.dto';
import {
  AdminCreateSubscriptionPlanDto,
  AdminListSubscriptionPlansQueryDto,
  AdminSubscriptionPlanItemDto,
  AdminSubscriptionPlanListResponseDto,
  AdminUpdateSubscriptionPlanDto,
} from './dto/admin-subscription-plan.dto';
import {
  CheckoutOrderDetailResponseDto,
  CheckoutSubscriptionDto,
  CheckoutSubscriptionResponseDto,
  GetCheckoutOrderQueryDto,
  PreviewCheckoutVoucherDto,
  PreviewCheckoutVoucherResponseDto,
} from './dto/checkout-subscription.dto';
import {
  AdminPaymentDetailResponseDto,
  GetPaymentHistoryQueryDto,
  PaymentHistoryResponseDto,
  PaymentReceiptResponseDto,
  PaymentStatusQueryDto,
  PaymentStatusResponseDto,
} from './dto/payment-history-receipt.dto';
import {
  PayosPaymentWebhookDto,
  PayosPaymentWebhookResponseDto,
} from './dto/payos-webhook.dto';
import {
  SubscriptionExpiryDowngradeCycleResponseDto,
  SubscriptionLifecycleCycleResponseDto,
  SubscriptionRenewalReminderCycleResponseDto,
  TriggerSubscriptionLifecycleDto,
} from './dto/subscription-lifecycle.dto';
import {
  CancelSubscriptionDto,
  CancelSubscriptionResponseDto,
  ChangeSubscriptionPlanDto,
  ChangeSubscriptionPlanResponseDto,
  StartSubscriptionTrialDto,
  SubscriptionTrialResponseDto,
} from './dto/subscription-self-service.dto';
import {
  SubscriptionMeQueryDto,
  SubscriptionMeResponseDto,
  SubscriptionPlanResponseDto,
} from './dto/subscription.dto';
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
      'M09: Danh sách các gói dịch vụ Subscription đang active từ DB (Free, Pro Tháng/Năm; features chuẩn hoá camelCase)',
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
      'M09: Xem gói Subscription hiện tại, quyền lợi (entitlement), ngày hết hạn & trạng thái nhắc gia hạn email trước 3 ngày (chỉ chủ tài khoản từ JWT)',
  })
  @ApiOkResponse({ type: SubscriptionMeResponseDto })
  getMySubscription(
    @Query() _query: SubscriptionMeQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<SubscriptionMeResponseDto> {
    return this.subscriptionService.getMySubscription(userId);
  }

  @Post('checkout/voucher-preview')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }] })
  @ApiOperation({
    summary:
      'M09: Kiểm tra tính hợp lệ và tính trước mức giảm giá của mã voucher thuộc Kho voucher người dùng cho gói Subscription',
  })
  @ApiOkResponse({ type: PreviewCheckoutVoucherResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_SUBSCRIPTION_PLAN, VOUCHER_CODE_REQUIRED, INVALID_VOUCHER_CODE_FORMAT, VOUCHER_NOT_ACTIVE, VOUCHER_NOT_OWNED, VOUCHER_NOT_YET_VALID, VOUCHER_EXPIRED, VOUCHER_REVOKED, VOUCHER_MIN_ORDER_NOT_MET hoặc VOUCHER_NOT_APPLICABLE_FOR_SUBSCRIPTION',
  })
  @ApiResponse({ status: 404, description: 'VOUCHER_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'VOUCHER_ALREADY_USED' })
  previewCheckoutVoucher(
    @Body() dto: PreviewCheckoutVoucherDto,
    @EffectiveUserId() userId: number,
  ): Promise<PreviewCheckoutVoucherResponseDto> {
    return this.subscriptionService.previewCheckoutVoucher(userId, dto);
  }

  @Post('checkout')
  @HttpCode(HttpStatus.CREATED)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }] })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Khoá chống tạo trùng lệnh checkout QR (kết hợp SHA-256 request fingerprint)',
  })
  @ApiOperation({
    summary:
      'M09: Tạo lệnh thanh toán gói VIP hoặc gia hạn chủ động bằng mã QR payOS (BANK_TRANSFER, lấy giá từ DB, hỗ trợ voucher & Idempotency-Key)',
  })
  @ApiCreatedResponse({ type: CheckoutSubscriptionResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_SUBSCRIPTION_PLAN, UNSUPPORTED_PAYMENT_METHOD, UNSUPPORTED_PAYMENT_PROVIDER, INVALID_RETURN_URL hoặc dữ liệu không hợp lệ',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_CROSS_USER_ACCESS',
  })
  @ApiResponse({
    status: 409,
    description: 'IDEMPOTENCY_KEY_REUSED',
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
      'M09: Xem trạng thái xác minh & snapshot lệnh thanh toán QR theo orderId (chỉ chủ đơn hàng; đối soát an toàn với payOS)',
  })
  @ApiOkResponse({ type: CheckoutOrderDetailResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_RETURN_URL hoặc INVALID_ORDER_ID',
  })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_CROSS_USER_ACCESS' })
  @ApiResponse({ status: 404, description: 'CHECKOUT_ORDER_NOT_FOUND' })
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
      'M09: Kích hoạt gói dùng thử miễn phí theo cấu hình chính sách (mỗi tài khoản tối đa 1 lần, không tự động thu phí, hết hạn tự chuyển về gói FREE)',
  })
  @ApiCreatedResponse({ type: SubscriptionTrialResponseDto })
  @ApiResponse({ status: 400, description: 'INVALID_SUBSCRIPTION_PLAN' })
  @ApiResponse({
    status: 403,
    description: 'TRIAL_POLICY_NOT_ENABLED hoặc TRIAL_NOT_ELIGIBLE',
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
      'M09: Xem trước báo giá (QUOTE) hoặc lên lịch đổi gói dịch vụ cuối kỳ (kiểm tra gói đích trong DB)',
  })
  @ApiOkResponse({ type: ChangeSubscriptionPlanResponseDto })
  @ApiResponse({ status: 400, description: 'INVALID_SUBSCRIPTION_PLAN' })
  @ApiResponse({ status: 404, description: 'ACTIVE_SUBSCRIPTION_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'PLAN_ALREADY_ACTIVE' })
  @ApiResponse({
    status: 422,
    description: 'CHANGE_PLAN_POLICY_NOT_CONFIGURED',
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
      'M09: Ghi nhận kết thúc gói dịch vụ cuối kỳ (bảo toàn nguyên vẹn quyền lợi đã thanh toán đến hết expires_at, sau đó tự động chuyển về FREE)',
  })
  @ApiOkResponse({ type: CancelSubscriptionResponseDto })
  @ApiResponse({ status: 404, description: 'ACTIVE_SUBSCRIPTION_NOT_FOUND' })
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
      'M09: Lịch sử giao dịch thanh toán của chủ tài khoản (phân trang, lọc status/date/paymentMethod, bảo toàn đầy đủ lịch sử giao dịch cũ và mới)',
  })
  @ApiOkResponse({ type: PaymentHistoryResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_DATE_FILTER hoặc INVALID_DATE_RANGE',
  })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_CROSS_USER_ACCESS' })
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
      'M09: Biên nhận xác nhận thanh toán nội bộ GiftMatch cho giao dịch đã xác minh (owner-only, giữ nguyên snapshot gói/giá bất biến)',
  })
  @ApiOkResponse({ type: PaymentReceiptResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_PAYMENT_OWNER' })
  @ApiResponse({ status: 404, description: 'PAYMENT_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'PAYMENT_NOT_PAID_FOR_RECEIPT' })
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
      'M09: Trạng thái giao dịch thanh toán của chủ tài khoản (từ DB đã xác minh + đối soát payOS an toàn)',
  })
  @ApiOkResponse({ type: PaymentStatusResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_RETURN_URL hoặc INVALID_ORDER_ID',
  })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_CROSS_USER_ACCESS' })
  @ApiResponse({ status: 404, description: 'CHECKOUT_ORDER_NOT_FOUND' })
  getPaymentStatus(
    @Param('paymentId') paymentId: string,
    @Query() query: PaymentStatusQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<PaymentStatusResponseDto> {
    return this.subscriptionService.getPaymentStatus(userId, paymentId, query);
  }

  @Post('payos/webhook')
  @HttpCode(HttpStatus.OK)
  @SignedWebhook('PAYOS')
  @ApiOperation({
    summary:
      'M09: Webhook thanh toán payOS v2 đã ký HMAC-SHA256 (xác minh bằng PAYOS_CHECKSUM_KEY, lưu Inbox chống trùng, khoá DB, kích hoạt/gia hạn gói 1 lần & đồng bộ SVC-1)',
  })
  @ApiOkResponse({ type: PayosPaymentWebhookResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'ORDER_CODE_NOT_FOUND, WEBHOOK_AMOUNT_MISMATCH, WEBHOOK_CURRENCY_MISMATCH hoặc dữ liệu không hợp lệ',
  })
  @ApiResponse({
    status: 401,
    description:
      'WEBHOOK_SIGNATURE_MISSING, WEBHOOK_SIGNATURE_INVALID hoặc WEBHOOK_JWT_FORBIDDEN',
  })
  @ApiResponse({ status: 409, description: 'DUPLICATE_PROVIDER_TX_ID' })
  handlePayosPaymentWebhook(
    @Body() body: PayosPaymentWebhookDto,
    @Req() req: BillingRequest,
  ): Promise<PayosPaymentWebhookResponseDto> {
    return this.subscriptionService.handlePayosPaymentWebhook(
      body,
      req.billingWebhook,
    );
  }

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @SignedWebhook('AUTO')
  @ApiOperation({
    summary:
      'M09: Endpoint webhook thanh toán payOS tự động (alias của /payments/payos/webhook, xác minh chữ ký HMAC-SHA256)',
  })
  @ApiOkResponse({ type: PayosPaymentWebhookResponseDto })
  @ApiResponse({ status: 400, description: 'ORDER_CODE_NOT_FOUND' })
  handlePaymentWebhook(
    @Body() body: PayosPaymentWebhookDto,
    @Req() req: BillingRequest,
  ): Promise<PayosPaymentWebhookResponseDto> {
    return this.subscriptionService.handlePayosPaymentWebhook(
      body,
      req.billingWebhook,
    );
  }
}

@ApiTags(SWAGGER_TAG_SUBSCRIPTION)
@Controller({ path: 'internal/subscriptions', version: '1' })
export class InternalSubscriptionController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Post('renewal-reminders')
  @HttpCode(HttpStatus.OK)
  @ServiceAuth(['billing-service', 'user-service', 'reminder-service'])
  @ApiOperation({
    summary:
      'M09: Quét và gửi email nhắc gia hạn trước 3 ngày hết hạn cho các gói trả phí đang hoạt động (idempotent, mỗi chu kỳ chỉ gửi 1 lần)',
  })
  @ApiOkResponse({ type: SubscriptionRenewalReminderCycleResponseDto })
  runRenewalReminders(
    @Body() dto: TriggerSubscriptionLifecycleDto,
  ): Promise<SubscriptionRenewalReminderCycleResponseDto> {
    return this.subscriptionService.runSubscriptionRenewalReminderCycle(dto);
  }

  @Post('expire-downgrade')
  @HttpCode(HttpStatus.OK)
  @ServiceAuth(['billing-service', 'user-service', 'reminder-service'])
  @ApiOperation({
    summary:
      'M09: Quét các gói đã quá hạn expires_at <= now và tự động hạ tài khoản về gói FREE (đồng bộ sang SVC-1 qua outbox)',
  })
  @ApiOkResponse({ type: SubscriptionExpiryDowngradeCycleResponseDto })
  runExpiryDowngrade(
    @Body() dto: TriggerSubscriptionLifecycleDto,
  ): Promise<SubscriptionExpiryDowngradeCycleResponseDto> {
    return this.subscriptionService.runSubscriptionExpiryDowngradeCycle(dto);
  }

  @Post('process-lifecycle')
  @HttpCode(HttpStatus.OK)
  @ServiceAuth(['billing-service', 'user-service', 'reminder-service'])
  @ApiOperation({
    summary:
      'M09: Chạy đồng bộ vòng đời Subscription (gửi email nhắc gia hạn trước 3 ngày + hạ gói hết hạn về FREE)',
  })
  @ApiOkResponse({ type: SubscriptionLifecycleCycleResponseDto })
  runLifecycle(
    @Body() dto: TriggerSubscriptionLifecycleDto,
  ): Promise<SubscriptionLifecycleCycleResponseDto> {
    return this.subscriptionService.runSubscriptionLifecycleCycle(dto);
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
      'M09: Chi tiết vận hành & đối soát giao dịch thanh toán dành cho Admin (RBAC ADMIN, bảo toàn xem lịch sử cũ và mới, che dữ liệu nhạy cảm)',
  })
  @ApiOkResponse({ type: AdminPaymentDetailResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({ status: 404, description: 'PAYMENT_NOT_FOUND' })
  getAdminPaymentDetail(
    @Param('paymentId') paymentId: string,
    @Headers('authorization') authorizationHeader?: string,
  ): Promise<AdminPaymentDetailResponseDto> {
    return this.subscriptionService.getAdminPaymentDetail(
      paymentId,
      authorizationHeader,
    );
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
      'M09: Danh sách toàn bộ gói Subscription dành cho Admin (RBAC ADMIN, gồm cả gói tắt/bật, version, effectiveAt, trialDays, auditTrail)',
  })
  @ApiOkResponse({ type: AdminSubscriptionPlanListResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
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
    summary: 'M09: Tạo gói Subscription mới bởi Admin (RBAC ADMIN)',
  })
  @ApiCreatedResponse({ type: AdminSubscriptionPlanItemDto })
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
      'M09: Cập nhật cấu hình/giá/quyền lợi/effectiveAt hoặc rollback gói Subscription bởi Admin (optimistic locking expectedVersion)',
  })
  @ApiOkResponse({ type: AdminSubscriptionPlanItemDto })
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
@Controller({ path: 'admin/banks', version: '1' })
export class AdminBankController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Get()
  @AdminAuth()
  @ApiOperation({
    summary:
      'M09/M10: Danh sách quản trị ngân hàng hỗ trợ rút tiền dành cho Admin (RBAC ADMIN, giữ nguyên bankBin chuỗi số 0 đầu)',
  })
  @ApiOkResponse({ type: AdminBankListResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  listBanks(
    @Query() query: AdminListBanksQueryDto,
  ): Promise<AdminBankListResponseDto> {
    return this.subscriptionService.listAdminBanks(query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @AdminAuth()
  @ApiOperation({
    summary: 'M09/M10: Thêm mới ngân hàng hỗ trợ rút tiền bởi Admin',
  })
  @ApiCreatedResponse({ type: AdminBankItemDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_BANK_BIN hoặc INVALID_BANK_LOGO_URL',
  })
  @ApiResponse({ status: 409, description: 'DUPLICATE_SUPPORTED_BANK_BIN' })
  createBank(
    @Body() dto: AdminCreateBankDto,
    @EffectiveUserId() adminId: number,
  ): Promise<AdminBankItemDto> {
    return this.subscriptionService.createAdminBank(adminId, dto);
  }

  @Post('upload-logo')
  @HttpCode(HttpStatus.CREATED)
  @AdminAuth()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 6 * 1024 * 1024,
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'Tệp ảnh logo ngân hàng (JPG, PNG, WebP tối đa 5 MB)',
        },
      },
    },
  })
  @ApiOperation({
    summary:
      'M09/M10: Tải tệp ảnh logo ngân hàng hỗ trợ lên Cloudinary / Local fallback dành cho Admin',
  })
  @ApiCreatedResponse({ type: UploadAdminBankLogoResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'BANK_LOGO_FILE_REQUIRED, INVALID_BANK_LOGO_MIME_TYPE hoặc BANK_LOGO_FILE_TOO_LARGE',
  })
  @ApiResponse({
    status: 503,
    description: 'CLOUDINARY_NOT_CONFIGURED',
  })
  uploadBankLogo(
    @EffectiveUserId() adminId: number,
    @UploadedFile() file?: UploadedMultipartVideoFile,
  ): Promise<UploadAdminBankLogoResponseDto> {
    return this.subscriptionService.uploadAdminBankLogo(adminId, file);
  }

  @Post('bulk')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiOperation({
    summary:
      'M09/M10: Thêm mới hoặc cập nhật hàng loạt danh sách ngân hàng hỗ trợ rút tiền theo bankBin',
  })
  @ApiOkResponse({ type: AdminBulkUpsertBanksResponseDto })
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
      'M09/M10: Cập nhật thông tin ngân hàng & bật/tắt hỗ trợ rút tiền bởi Admin',
  })
  @ApiOkResponse({ type: AdminBankItemDto })
  @ApiResponse({ status: 404, description: 'SUPPORTED_BANK_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'SUPPORTED_BANK_VERSION_CONFLICT' })
  updateBank(
    @Param('id') id: string,
    @Body() dto: AdminUpdateBankDto,
    @EffectiveUserId() adminId: number,
  ): Promise<AdminBankItemDto> {
    return this.subscriptionService.updateAdminBank(adminId, Number(id), dto);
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
      'M09/M10: Xoá ngân hàng hỗ trợ bởi Admin (soft-delete nếu đã có tài khoản/lệnh rút tiền liên kết; hard-delete nếu chưa phát sinh dữ liệu liên kết)',
  })
  @ApiOkResponse({ type: AdminDeleteBankResponseDto })
  @ApiResponse({ status: 404, description: 'SUPPORTED_BANK_NOT_FOUND' })
  deleteBank(
    @Param('id') id: string,
    @EffectiveUserId() adminId: number,
  ): Promise<AdminDeleteBankResponseDto> {
    return this.subscriptionService.deleteAdminBank(adminId, Number(id));
  }
}
