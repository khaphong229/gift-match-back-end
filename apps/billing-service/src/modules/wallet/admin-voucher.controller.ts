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
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AdminAuth } from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { SWAGGER_TAG_WALLET } from '../../common/swagger-tags';
import {
  AdminCreateVoucherDto,
  AdminDeleteVoucherDto,
  AdminDeleteVoucherResponseDto,
  AdminImportVoucherCodesDto,
  AdminListVoucherRedemptionsQueryDto,
  AdminListVouchersQueryDto,
  AdminUpdateVoucherDto,
  AdminVoucherCodeImportResponseDto,
  AdminVoucherDetailDto,
  AdminVoucherItemDto,
  AdminVoucherListResponseDto,
  AdminVoucherRedemptionListResponseDto,
} from './dto/voucher.dto';
import { WalletService } from './wallet.service';

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'admin', version: '1' })
@AdminAuth()
export class AdminVoucherController {
  constructor(private readonly walletService: WalletService) {}

  @Get('vouchers')
  @ApiOperation({
    summary:
      'M10: [ADMIN] Danh sách chương trình voucher kèm tồn kho và nhật ký audit',
    description:
      'Chỉ dành cho ADMIN. Hỗ trợ phân trang, lọc theo status/sourceType/search. Trả về tồn kho (totalQuantity, availableQuantity, issuedCount, redeemedCount) và auditTrail trước/sau.',
  })
  @ApiResponse({ status: 200, type: AdminVoucherListResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  listAdminVouchers(
    @Query() query: AdminListVouchersQueryDto,
  ): Promise<AdminVoucherListResponseDto> {
    return this.walletService.listAdminVouchers(query);
  }

  @Get('vouchers/:id')
  @ApiOperation({
    summary:
      'M10: [ADMIN] Xem chi tiết chương trình voucher kèm thống kê tồn kho mã',
    description:
      'Chỉ dành cho ADMIN. Trả về cấu hình chương trình voucher, thống kê tồn kho mã chi tiết theo trạng thái (AVAILABLE, ISSUED, REDEEMED, EXPIRED/VOIDED) và nhật ký auditTrail.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID của chương trình voucher',
    example: '99999999-9999-4999-8999-999999999991',
  })
  @ApiResponse({ status: 200, type: AdminVoucherDetailDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({ status: 404, description: 'VOUCHER_NOT_FOUND' })
  getAdminVoucherDetail(
    @Param('id') voucherId: string,
  ): Promise<AdminVoucherDetailDto> {
    return this.walletService.getAdminVoucherDetail(voucherId);
  }

  @Delete('vouchers/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Xóa chương trình voucher chưa phát hành hoặc vô hiệu hóa/thu hồi mã tồn kho an toàn nếu đã có lượt đổi',
    description:
      'Chỉ dành cho ADMIN. Nếu chương trình voucher chưa phát hành mã nào cho user và không gắn ô vòng quay, thực hiện xóa cứng kho mã chưa cấp + bản ghi voucher; nếu đã có lượt cấp phát/đổi thì chuyển trạng thái DISABLED và hủy (VOIDED) các mã chưa cấp để bảo toàn lịch sử cam kết.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID của chương trình voucher',
    example: '99999999-9999-4999-8999-999999999991',
  })
  @ApiResponse({ status: 200, type: AdminDeleteVoucherResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({ status: 404, description: 'VOUCHER_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'VOUCHER_LINKED_TO_LUCKY_SPIN' })
  deleteAdminVoucher(
    @EffectiveUserId() adminUserId: number,
    @Param('id') voucherId: string,
    @Query('permanent') permanentQuery?: string,
    @Body() dto?: AdminDeleteVoucherDto,
  ): Promise<AdminDeleteVoucherResponseDto> {
    const permanentFromQuery =
      typeof permanentQuery === 'string' &&
      (permanentQuery.trim().toLowerCase() === 'true' ||
        permanentQuery.trim() === '1');
    return this.walletService.deleteAdminVoucher(
      Number(adminUserId),
      voucherId,
      {
        ...dto,
        permanent: Boolean(dto?.permanent) || permanentFromQuery,
      },
    );
  }

  @Post('vouchers')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Tạo mới chương trình voucher (kiểm tra nguồn cấp phép đối tác và ghi audit)',
    description:
      'Chỉ dành cho ADMIN. Kiểm tra chặt chẽ giá Coin > 0, thời hạn hiệu lực, bắt buộc partnerLicenseRef thực tế với voucher THIRD_PARTY, nghiêm cấm tự sinh mã thương mại giả, và ghi nhận nhật ký audit trước/sau.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Khóa chống tạo trùng chương trình voucher khi gọi lại',
  })
  @ApiResponse({ status: 200, type: AdminVoucherItemDto })
  @ApiResponse({ status: 400, description: 'INVALID_VOUCHER_VALIDITY_WINDOW' })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({
    status: 422,
    description:
      'THIRD_PARTY_VOUCHER_LICENSE_REQUIRED / VOUCHER_AUTO_GENERATE_CODES_FORBIDDEN',
  })
  createAdminVoucher(
    @EffectiveUserId() adminUserId: number,
    @Body() dto: AdminCreateVoucherDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<AdminVoucherItemDto> {
    return this.walletService.createAdminVoucher(
      Number(adminUserId),
      dto,
      idempotencyKey,
    );
  }

  @Patch('vouchers/:id')
  @ApiOperation({
    summary:
      'M10: [ADMIN] Cập nhật chương trình voucher (khóa điều kiện cam kết khi đã cấp và ghi audit trước/sau)',
    description:
      'Chỉ dành cho ADMIN. Không cho phép sửa đổi điều kiện/quyền lợi/giá Coin/rút ngắn thời hạn của voucher đã cấp phát cho người dùng (VOUCHER_COMMITTED_TERMS_IMMUTABLE). Ghi nhận snapshot trước và sau vào auditTrail.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID của chương trình voucher',
    example: '99999999-9999-4999-8999-999999999991',
  })
  @ApiResponse({ status: 200, type: AdminVoucherItemDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({ status: 404, description: 'VOUCHER_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description: 'VOUCHER_COMMITTED_TERMS_IMMUTABLE / VOUCHER_VERSION_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description:
      'VOUCHER_QUANTITY_BELOW_COMMITTED_STOCK / THIRD_PARTY_VOUCHER_CODES_REQUIRED_BEFORE_ACTIVE',
  })
  updateAdminVoucher(
    @EffectiveUserId() adminUserId: number,
    @Param('id') voucherId: string,
    @Body() dto: AdminUpdateVoucherDto,
  ): Promise<AdminVoucherItemDto> {
    return this.walletService.updateAdminVoucher(
      Number(adminUserId),
      voucherId,
      dto,
    );
  }

  @Post('vouchers/:id/codes/import')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Import danh sách mã voucher duy nhất (mã hóa AES-256-GCM, chống trùng HMAC-SHA256 và tăng tồn kho)',
    description:
      'Chỉ dành cho ADMIN. Validate định dạng từng mã, từ chối mã giả/placeholder hoặc mã trùng lặp trong cùng lô/trên toàn hệ thống bằng code_fingerprint, mã hóa AES-256-GCM (enc:v1:...), lưu masked_code và cập nhật tồn kho nguyên tử.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID của chương trình voucher',
    example: '99999999-9999-4999-8999-999999999991',
  })
  @ApiResponse({ status: 200, type: AdminVoucherCodeImportResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'VOUCHER_IMPORT_EMPTY_PAYLOAD / INVALID_VOUCHER_CODE_FORMAT / VOUCHER_IMPORT_BATCH_LIMIT_EXCEEDED',
  })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({ status: 404, description: 'VOUCHER_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description:
      'DUPLICATE_VOUCHER_CODE_IN_PAYLOAD / VOUCHER_CODE_ALREADY_EXISTS',
  })
  importAdminVoucherCodes(
    @EffectiveUserId() adminUserId: number,
    @Param('id') voucherId: string,
    @Body() dto: AdminImportVoucherCodesDto,
  ): Promise<AdminVoucherCodeImportResponseDto> {
    return this.walletService.importAdminVoucherCodes(
      Number(adminUserId),
      voucherId,
      dto,
    );
  }

  @Get('voucher-redemptions')
  @ApiOperation({
    summary:
      'M10: [ADMIN] Danh sách lịch sử đổi/sử dụng voucher có phân trang và lọc (chỉ hiển thị mã đã che)',
    description:
      'Chỉ dành cho ADMIN. Hỗ trợ lọc theo voucherId, userId, status, search. Chỉ hiển thị maskedCode (ví dụ ********1B2C) và snapshot quyền lợi đã cam kết, tuyệt đối không lộ mã voucher gốc.',
  })
  @ApiResponse({ status: 200, type: AdminVoucherRedemptionListResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  listAdminVoucherRedemptions(
    @Query() query: AdminListVoucherRedemptionsQueryDto,
    @Headers('authorization') authorizationHeader?: string,
  ): Promise<AdminVoucherRedemptionListResponseDto> {
    return this.walletService.listAdminVoucherRedemptions(
      query,
      authorizationHeader,
    );
  }
}
