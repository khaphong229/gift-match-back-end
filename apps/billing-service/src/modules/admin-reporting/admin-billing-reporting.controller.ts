import { Controller, Get, Headers, Query } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AdminAuth } from '../../common/decorators/auth.decorators';
import {
  SWAGGER_TAG_SUBSCRIPTION,
  SWAGGER_TAG_WALLET,
} from '../../common/swagger-tags';
import { AdminBillingReportingService } from './admin-billing-reporting.service';
import {
  AdminBillingAuditLogListResponseDto,
  AdminBillingDashboardQueryDto,
  AdminBillingDashboardResponseDto,
  AdminListBillingAuditLogsQueryDto,
  AdminListPaymentsQueryDto,
  AdminListReferralsQueryDto,
  AdminListSubscriptionsQueryDto,
  AdminListWalletLedgerQueryDto,
  AdminListWalletsQueryDto,
  AdminPaymentListResponseDto,
  AdminReferralListResponseDto,
  AdminSubscriptionListResponseDto,
  AdminWalletLedgerListResponseDto,
  AdminWalletListResponseDto,
} from './dto/admin-billing-reporting.dto';

@ApiTags(SWAGGER_TAG_SUBSCRIPTION)
@Controller({ path: 'admin/billing', version: '1' })
@AdminAuth()
export class AdminBillingDashboardController {
  constructor(
    private readonly reportingService: AdminBillingReportingService,
  ) {}

  @Get('dashboard')
  @ApiOperation({
    summary:
      'M09/M10: Bảng điều khiển tổng hợp doanh thu, gói đăng ký, phát hành/tiêu dùng Coin, rút tiền, đổi voucher và giới thiệu cho Admin (chỉ tổng hợp từ billing_db, hỗ trợ lọc thời gian)',
  })
  @ApiOkResponse({ type: AdminBillingDashboardResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_DATE_FILTER hoặc INVALID_DATE_RANGE',
  })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  getDashboard(
    @Query() query: AdminBillingDashboardQueryDto,
  ): Promise<AdminBillingDashboardResponseDto> {
    return this.reportingService.getDashboard(query);
  }

  @Get('audit-logs')
  @ApiOperation({
    summary:
      'M09/M10: Tra cứu lịch sử kiểm toán bất biến (Audit Logs) cho mọi thay đổi gói dịch vụ, cấu hình, tỷ giá, rút tiền, payout, voucher và referral của Admin',
  })
  @ApiOkResponse({ type: AdminBillingAuditLogListResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_SORT_OPTION, INVALID_AUDIT_CATEGORY, INVALID_DATE_FILTER hoặc INVALID_DATE_RANGE',
  })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  listAuditLogs(
    @Query() query: AdminListBillingAuditLogsQueryDto,
  ): Promise<AdminBillingAuditLogListResponseDto> {
    return this.reportingService.listAdminBillingAuditLogs(query);
  }
}

@ApiTags(SWAGGER_TAG_SUBSCRIPTION)
@Controller({ path: 'admin/payments', version: '1' })
@AdminAuth()
export class AdminPaymentsReportController {
  constructor(
    private readonly reportingService: AdminBillingReportingService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'M09: Danh sách giao dịch thanh toán có phân trang, bộ lọc và sắp xếp whitelist dành cho Admin (ẩn tuyệt đối tokenRef, số tài khoản đầy đủ, số điện thoại thô và secret)',
  })
  @ApiOkResponse({ type: AdminPaymentListResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_SORT_OPTION, INVALID_DATE_FILTER hoặc INVALID_DATE_RANGE',
  })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  listPayments(
    @Query() query: AdminListPaymentsQueryDto,
    @Headers('authorization') authorizationHeader?: string,
  ): Promise<AdminPaymentListResponseDto> {
    return this.reportingService.listAdminPayments(query, authorizationHeader);
  }
}

@ApiTags(SWAGGER_TAG_SUBSCRIPTION)
@Controller({ path: 'admin/subscriptions', version: '1' })
@AdminAuth()
export class AdminSubscriptionsReportController {
  constructor(
    private readonly reportingService: AdminBillingReportingService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'M09: Danh sách gói thuê bao của người dùng có phân trang, lọc trạng thái/gói/auto-renew và sắp xếp whitelist cho Admin (chỉ trả mandate đã che maskedAccount/maskedPhone)',
  })
  @ApiOkResponse({ type: AdminSubscriptionListResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_SORT_OPTION, INVALID_DATE_FILTER hoặc INVALID_DATE_RANGE',
  })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  listSubscriptions(
    @Query() query: AdminListSubscriptionsQueryDto,
    @Headers('authorization') authorizationHeader?: string,
  ): Promise<AdminSubscriptionListResponseDto> {
    return this.reportingService.listAdminSubscriptions(
      query,
      authorizationHeader,
    );
  }
}

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'admin/referrals', version: '1' })
@AdminAuth()
export class AdminReferralsReportController {
  constructor(
    private readonly reportingService: AdminBillingReportingService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'M10: Danh sách bản ghi giới thiệu & thưởng Referral có phân trang, bộ lọc, tổng hợp số liệu và làm giàu email/họ tên qua HTTP SVC-1 dành cho Admin',
  })
  @ApiOkResponse({ type: AdminReferralListResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_SORT_OPTION, INVALID_DATE_FILTER hoặc INVALID_DATE_RANGE',
  })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  listReferrals(
    @Query() query: AdminListReferralsQueryDto,
    @Headers('authorization') authorizationHeader?: string,
  ): Promise<AdminReferralListResponseDto> {
    return this.reportingService.listAdminReferrals(query, authorizationHeader);
  }
}

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'admin/wallets', version: '1' })
@AdminAuth()
export class AdminWalletsReportController {
  constructor(
    private readonly reportingService: AdminBillingReportingService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'M10: Danh sách ví Gift Coin của người dùng kèm tổng xu hiện có, xu khả dụng, xu đang khóa, tổng xu đã kiếm và tổng xu đã tiêu dùng dành cho Admin (chỉ đọc Read-Only từ billing_db)',
  })
  @ApiOkResponse({ type: AdminWalletListResponseDto })
  @ApiResponse({ status: 400, description: 'INVALID_SORT_OPTION' })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  listWallets(
    @Query() query: AdminListWalletsQueryDto,
    @Headers('authorization') authorizationHeader?: string,
  ): Promise<AdminWalletListResponseDto> {
    return this.reportingService.listAdminWallets(query, authorizationHeader);
  }
}

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'admin/wallet/ledger', version: '1' })
@AdminAuth()
export class AdminWalletLedgerReportController {
  constructor(
    private readonly reportingService: AdminBillingReportingService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'M10: Sổ cái biến động Gift Coin toàn hệ thống dành cho Admin (chỉ đọc Read-Only, bất biến append-only, hỗ trợ phân trang, lọc và sắp xếp whitelist)',
  })
  @ApiOkResponse({ type: AdminWalletLedgerListResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_SORT_OPTION, INVALID_LEDGER_TYPE, INVALID_DATE_FILTER hoặc INVALID_DATE_RANGE',
  })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  listWalletLedger(
    @Query() query: AdminListWalletLedgerQueryDto,
    @Headers('authorization') authorizationHeader?: string,
  ): Promise<AdminWalletLedgerListResponseDto> {
    return this.reportingService.listAdminWalletLedger(
      query,
      authorizationHeader,
    );
  }
}
