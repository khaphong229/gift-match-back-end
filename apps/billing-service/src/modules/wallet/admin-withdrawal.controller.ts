import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AdminAuth } from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { SWAGGER_TAG_WALLET } from '../../common/swagger-tags';
import {
  AdminApproveWithdrawalDto,
  AdminListWithdrawalsQueryDto,
  AdminMarkPaidWithdrawalDto,
  AdminRejectWithdrawalDto,
  AdminStartPayoutWithdrawalDto,
  AdminWithdrawalItemDto,
  AdminWithdrawalListResponseDto,
  RunWithdrawalAutoRejectJobDto,
  WithdrawalAutoRejectJobResponseDto,
} from './dto/withdrawal.dto';
import { WalletService } from './wallet.service';

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'admin/withdrawals', version: '1' })
@AdminAuth()
export class AdminWithdrawalController {
  constructor(private readonly walletService: WalletService) {}

  @Get()
  @ApiOperation({
    summary:
      'M10: [ADMIN] Danh sách yêu cầu rút tiền có phân trang và lọc trạng thái',
    description:
      'Chỉ dành cho ADMIN. Hỗ trợ lọc theo status, userId, search và chỉ trả thông tin tài khoản ngân hàng đã che (maskedAccount, last4).',
  })
  @ApiResponse({ status: 200, type: AdminWithdrawalListResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  listWithdrawals(
    @Query() query: AdminListWithdrawalsQueryDto,
  ): Promise<AdminWithdrawalListResponseDto> {
    return this.walletService.listAdminWithdrawals(query);
  }

  @Post('auto-reject-expired')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M10: [ADMIN/SYSTEM] Chạy tiến trình tự động từ chối yêu cầu rút tiền PENDING quá hạn',
    description:
      'Chỉ chọn các lệnh rút tiền đang ở trạng thái PENDING đã quá hạn (theo pendingAutoRejectAfterHours của version Admin), khóa row + CAS chuyển sang AUTO_REJECTED và mở khóa Coin về available_coin đúng 1 lần, bảo vệ multi-instance bằng DB lease.',
  })
  @ApiResponse({ status: 200, type: WithdrawalAutoRejectJobResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  runAutoRejectExpiredJob(
    @Body() dto: RunWithdrawalAutoRejectJobDto,
  ): Promise<WithdrawalAutoRejectJobResponseDto> {
    return this.walletService.runPendingWithdrawalAutoRejectJob(dto);
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'M10: [ADMIN] Xem chi tiết một yêu cầu rút tiền kèm nhật ký audit và giao dịch chi trả',
    description:
      'Chỉ dành cho ADMIN. Trả về chi tiết yêu cầu rút tiền, snapshot giao dịch chi trả và lịch sử chuyển trạng thái.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID của yêu cầu rút tiền',
    example: '99999999-9999-4999-8999-999999999991',
  })
  @ApiResponse({ status: 200, type: AdminWithdrawalItemDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({ status: 404, description: 'WITHDRAWAL_NOT_FOUND' })
  getWithdrawalDetail(
    @Param('id') withdrawalId: string,
  ): Promise<AdminWithdrawalItemDto> {
    return this.walletService.getAdminWithdrawalDetail(withdrawalId);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Phê duyệt yêu cầu rút tiền (PENDING -> APPROVED) và tự động chi hộ qua payOS Payout khi bật cấu hình',
    description:
      'Chỉ dành cho ADMIN. Chuyển trạng thái nguyên tử từ PENDING sang APPROVED kèm kiểm tra expectedStatus/expectedVersion; nếu bật payOS auto-payout sẽ tự động thực thi chuyển khoản chi hộ, quyết toán PAID khi thành công hoặc chuyển FAILED và hoàn Coin về ví nếu payOS xác nhận thất bại.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID của yêu cầu rút tiền',
    example: '99999999-9999-4999-8999-999999999991',
  })
  @ApiResponse({ status: 200, type: AdminWithdrawalItemDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({
    status: 409,
    description:
      'INVALID_WITHDRAWAL_STATE_TRANSITION / WITHDRAWAL_EXPECTED_STATUS_MISMATCH / WITHDRAWAL_VERSION_CONFLICT',
  })
  approveWithdrawal(
    @EffectiveUserId() adminUserId: number,
    @Param('id') withdrawalId: string,
    @Body() dto: AdminApproveWithdrawalDto,
  ): Promise<AdminWithdrawalItemDto> {
    return this.walletService.approveAdminWithdrawal(
      Number(adminUserId),
      withdrawalId,
      dto,
    );
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Từ chối yêu cầu rút tiền (PENDING -> REJECTED) và mở khóa Coin đúng 1 lần',
    description:
      'Chỉ dành cho ADMIN. Chỉ được phép từ chối từ trạng thái PENDING (nghiêm cấm từ APPROVED/PROCESSING_PAYOUT/PAID) và hoàn khóa locked_coin về available_coin đúng 1 lần.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID của yêu cầu rút tiền',
    example: '99999999-9999-4999-8999-999999999991',
  })
  @ApiResponse({ status: 200, type: AdminWithdrawalItemDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({
    status: 409,
    description:
      'INVALID_WITHDRAWAL_STATE_TRANSITION / CANNOT_REJECT_OR_UNLOCK_PROCESSING_PAYOUT',
  })
  rejectWithdrawal(
    @EffectiveUserId() adminUserId: number,
    @Param('id') withdrawalId: string,
    @Body() dto: AdminRejectWithdrawalDto,
  ): Promise<AdminWithdrawalItemDto> {
    return this.walletService.rejectAdminWithdrawal(
      Number(adminUserId),
      withdrawalId,
      dto,
    );
  }

  @Post(':id/start-payout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Khởi chạy chi hộ tự động payOS Payout hoặc phiên chi trả ngoại lệ có kiểm toán (APPROVED -> PROCESSING_PAYOUT / PAID / FAILED)',
    description:
      'Chỉ dành cho ADMIN. Tự động chi hộ qua payOS Payout khi đã cấu hình, hoặc mở phiên chi trả thủ công có kiểm toán khi dùng manualFallback.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID của yêu cầu rút tiền',
    example: '99999999-9999-4999-8999-999999999991',
  })
  @ApiResponse({ status: 200, type: AdminWithdrawalItemDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({
    status: 409,
    description:
      'INVALID_WITHDRAWAL_STATE_TRANSITION / WITHDRAWAL_EXPECTED_STATUS_MISMATCH',
  })
  startPayout(
    @EffectiveUserId() adminUserId: number,
    @Param('id') withdrawalId: string,
    @Body() dto: AdminStartPayoutWithdrawalDto,
  ): Promise<AdminWithdrawalItemDto> {
    return this.walletService.startPayoutAdminWithdrawal(
      Number(adminUserId),
      withdrawalId,
      dto,
    );
  }

  @Post(':id/mark-paid')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Xác nhận đã chuyển khoản ngân hàng thủ công (PROCESSING_PAYOUT -> PAID)',
    description:
      'Chỉ dành cho ADMIN. Yêu cầu bankTransferReference duy nhất, paidAt và evidence đã chuyển khoản ngoài hệ thống. Giảm locked_coin và total_coin đúng 1 lần kèm ghi sổ cái âm.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID của yêu cầu rút tiền',
    example: '99999999-9999-4999-8999-999999999991',
  })
  @ApiResponse({ status: 200, type: AdminWithdrawalItemDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({
    status: 409,
    description:
      'WITHDRAWAL_ALREADY_PAID / DUPLICATE_BANK_TRANSFER_REFERENCE / INVALID_WITHDRAWAL_STATE_TRANSITION',
  })
  markPaid(
    @EffectiveUserId() adminUserId: number,
    @Param('id') withdrawalId: string,
    @Body() dto: AdminMarkPaidWithdrawalDto,
  ): Promise<AdminWithdrawalItemDto> {
    return this.walletService.markPaidAdminWithdrawal(
      Number(adminUserId),
      withdrawalId,
      dto,
    );
  }
}
