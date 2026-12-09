import { createReadStream } from 'node:fs';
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
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AdminAuth } from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { SWAGGER_TAG_WALLET } from '../../common/swagger-tags';
import type { UploadedMultipartVideoFile } from './cloudinary/cloudinary-video.service';
import {
  AdminApproveWithdrawalDto,
  AdminConfirmManualTransferDto,
  AdminListWithdrawalsQueryDto,
  AdminManualTransferInfoResponseDto,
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
    @Headers('authorization') authorizationHeader?: string,
  ): Promise<AdminWithdrawalListResponseDto> {
    return this.walletService.listAdminWithdrawals(query, authorizationHeader);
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

  @Get('bills/:assetName')
  @ApiParam({
    name: 'assetName',
    description: 'Tên tệp ảnh hóa đơn chuyển khoản local fallback (wd_bill_*)',
  })
  @ApiOperation({
    summary:
      'M10: [ADMIN] Xem ảnh hóa đơn chuyển khoản rút tiền lưu cục bộ (chỉ dành cho Admin)',
    description:
      'Chỉ dành cho ADMIN (bắt buộc JWT ADMIN). Tách biệt hoàn toàn khỏi endpoint công khai /api/v1/videos/media/:assetName để tránh lộ chứng từ chuyển khoản.',
  })
  @ApiResponse({ status: 200, description: 'Luồng dữ liệu ảnh hóa đơn' })
  @ApiResponse({ status: 400, description: 'INVALID_MEDIA_ASSET_NAME' })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({ status: 404, description: 'MEDIA_ASSET_NOT_FOUND' })
  async streamLocalWithdrawalBill(
    @Param('assetName') assetName: string,
    @Res() res: Response,
  ): Promise<void> {
    const asset =
      await this.walletService.resolveLocalWithdrawalBill(assetName);
    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('Content-Length', String(asset.sizeBytes));
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(HttpStatus.OK);

    const fileStream = createReadStream(asset.filePath);
    fileStream.on('error', () => {
      if (!res.headersSent) {
        res.status(HttpStatus.NOT_FOUND).json({
          errorCode: 'MEDIA_ASSET_NOT_FOUND',
          message: 'Không thể đọc tệp ảnh hóa đơn yêu cầu.',
        });
      } else {
        res.end();
      }
    });
    fileStream.pipe(res);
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
    @Headers('authorization') authorizationHeader?: string,
  ): Promise<AdminWithdrawalItemDto> {
    return this.walletService.getAdminWithdrawalDetail(
      withdrawalId,
      authorizationHeader,
    );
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

  @Get(':id/manual-transfer-info')
  @ApiOperation({
    summary:
      'M10: [ADMIN] Lấy thông tin tài khoản thụ hưởng và sinh mã VietQR đúng số tiền để Admin chuyển tiền thủ công',
    description:
      'Chỉ dành cho ADMIN. Giải mã tài khoản thụ hưởng từ snapshot đã xác minh và tạo URL VietQR chuẩn NAPAS 247 theo đúng số tiền thực nhận (netVnd) kèm nội dung chuyển khoản; ghi audit log đầy đủ.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID của yêu cầu rút tiền',
    example: '99999999-9999-4999-8999-999999999991',
  })
  @ApiResponse({ status: 200, type: AdminManualTransferInfoResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({ status: 404, description: 'WITHDRAWAL_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description:
      'WITHDRAWAL_ALREADY_PAID / INVALID_WITHDRAWAL_STATE_TRANSITION',
  })
  getManualTransferInfo(
    @EffectiveUserId() adminUserId: number,
    @Param('id') withdrawalId: string,
    @Headers('authorization') authorizationHeader?: string,
  ): Promise<AdminManualTransferInfoResponseDto> {
    return this.walletService.getAdminManualTransferInfo(
      Number(adminUserId),
      withdrawalId,
      authorizationHeader,
    );
  }

  @Post(':id/manual-transfer/confirm')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 11 * 1024 * 1024,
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
          description:
            'Hình ảnh bill/chứng từ đã chuyển khoản thủ công (BẮT BUỘC — JPG, PNG hoặc WebP tối đa 10 MB; chỉ lưu ở Admin)',
        },
        bankTransferReference: {
          type: 'string',
          description:
            'Mã giao dịch ngân hàng (tùy chọn; tự sinh mã duy nhất nếu bỏ trống)',
        },
        paidAt: {
          type: 'string',
          format: 'date-time',
          description: 'Thời điểm chuyển khoản thành công (ISO 8601, tùy chọn)',
        },
        note: {
          type: 'string',
          description: 'Ghi chú nội bộ của Admin (tùy chọn)',
        },
        expectedVersion: {
          type: 'integer',
          description: 'Version kỳ vọng của đơn rút (tùy chọn)',
        },
      },
    },
  })
  @ApiOperation({
    summary:
      'M10: [ADMIN] Xác nhận đã chuyển khoản thủ công kèm tải lên bắt buộc hình ảnh bill chuyển khoản',
    description:
      'Chỉ dành cho ADMIN. Bắt buộc đính kèm ảnh bill (file) hợp lệ mới cho phép chuyển trạng thái sang PAID, trừ dứt điểm xu đang khóa và ghi phương thức chuyển khoản Thủ công (MANUAL). Ảnh bill chỉ lưu trữ và hiển thị ở phía Admin.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID của yêu cầu rút tiền',
    example: '99999999-9999-4999-8999-999999999991',
  })
  @ApiResponse({ status: 200, type: AdminWithdrawalItemDto })
  @ApiResponse({
    status: 400,
    description:
      'MANUAL_TRANSFER_BILL_IMAGE_REQUIRED / INVALID_BILL_IMAGE_MIME_TYPE / BILL_IMAGE_FILE_TOO_LARGE',
  })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({ status: 404, description: 'WITHDRAWAL_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description:
      'WITHDRAWAL_ALREADY_PAID / DUPLICATE_BANK_TRANSFER_REFERENCE / INVALID_WITHDRAWAL_STATE_TRANSITION',
  })
  confirmManualTransfer(
    @EffectiveUserId() adminUserId: number,
    @Param('id') withdrawalId: string,
    @Body() dto: AdminConfirmManualTransferDto,
    @UploadedFile() file?: UploadedMultipartVideoFile,
    @Headers('authorization') authorizationHeader?: string,
  ): Promise<AdminWithdrawalItemDto> {
    return this.walletService.confirmAdminManualTransfer(
      Number(adminUserId),
      withdrawalId,
      dto,
      file,
      authorizationHeader,
    );
  }
}
