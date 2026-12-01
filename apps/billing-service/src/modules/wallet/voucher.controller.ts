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
  Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { UserAuth } from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { authError, readHeader } from '../../common/guards/guard.util';
import { toUserPrincipal } from '../../common/guards/jwt-auth.guard';
import { SWAGGER_TAG_WALLET } from '../../common/swagger-tags';
import { BillingConfig } from '../../config/billing-config.type';
import {
  PublicVoucherItemDto,
  PublicVoucherListResponseDto,
  UserGetVoucherDetailQueryDto,
  UserListMyVouchersQueryDto,
  UserListVouchersQueryDto,
  UserMyVoucherListResponseDto,
  UserOwnedVoucherItemDto,
  UserRedeemVoucherDto,
  UserRedeemVoucherResponseDto,
} from './dto/voucher.dto';
import { WalletService } from './wallet.service';

const BEARER_PATTERN =
  /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'vouchers', version: '1' })
export class VoucherController {
  constructor(
    private readonly walletService: WalletService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<BillingConfig, true>,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'M10: Lấy danh sách chương trình voucher đang mở bán (ACTIVE, trong hạn hiệu lực và còn hàng; tuyệt đối không lộ mã voucher)',
  })
  @ApiOkResponse({ type: PublicVoucherListResponseDto })
  listPublicVouchers(
    @Query() query: UserListVouchersQueryDto,
    @Req() req?: Request,
  ): Promise<PublicVoucherListResponseDto> {
    const optionalUserId = this.resolveOptionalAuthenticatedUserId(req);
    return this.walletService.listPublicVouchers(query, optionalUserId);
  }

  @Get('me')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiOperation({
    summary:
      'M10: Lấy kho voucher của chính chủ gồm tất cả voucher đã đổi bằng xu (WALLET_EXCHANGE) và voucher trúng thưởng (LUCKY_SPIN), hỗ trợ lọc channel/status/search và thống kê tổng hợp (mặc định chỉ hiển thị maskedCode)',
  })
  @ApiOkResponse({ type: UserMyVoucherListResponseDto })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_CROSS_USER_ACCESS (chống IDOR)',
  })
  listMyVouchers(
    @EffectiveUserId() userId: number,
    @Query() query: UserListMyVouchersQueryDto,
  ): Promise<UserMyVoucherListResponseDto> {
    return this.walletService.listMyVouchers(userId, query);
  }

  @Get(':id')
  @ApiParam({
    name: 'id',
    description:
      'UUID của chương trình voucher (hoặc UUID của user_voucher khi chính chủ kiểm tra/mở mã đã đổi)',
  })
  @ApiOperation({
    summary:
      'M10: Xem chi tiết chương trình voucher hoặc giải mã mã voucher đã sở hữu của chính chủ (chặn 403 FORBIDDEN_VOUCHER_CODE_ACCESS nếu user khác truy cập)',
  })
  @ApiOkResponse({ type: PublicVoucherItemDto })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_VOUCHER_CODE_ACCESS (người dùng khác cố tình xem hoặc giải mã mã voucher không thuộc sở hữu)',
  })
  @ApiResponse({
    status: 404,
    description: 'VOUCHER_NOT_FOUND hoặc USER_VOUCHER_NOT_FOUND',
  })
  getVoucherDetail(
    @Param('id') id: string,
    @Query() query: UserGetVoucherDetailQueryDto,
    @Req() req?: Request,
  ): Promise<PublicVoucherItemDto | UserOwnedVoucherItemDto> {
    const optionalUserId = this.resolveOptionalAuthenticatedUserId(req);
    return this.walletService.getVoucherDetail(optionalUserId, id, query);
  }

  @Post(':id/redeem')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })
  @ApiParam({
    name: 'id',
    description: 'UUID của chương trình voucher cần đổi bằng Gift Coin',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Khóa chống trùng lặp yêu cầu đổi voucher (nếu gửi lại cùng key sẽ replay kết quả cũ, không trừ Coin lần hai)',
  })
  @ApiOperation({
    summary:
      'M10: Đổi voucher bằng Gift Coin nguyên tử (khóa ví + voucher + mã khả dụng FOR UPDATE, chống oversell và hỗ trợ Idempotent Replay)',
  })
  @ApiOkResponse({ type: UserRedeemVoucherResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INSUFFICIENT_COIN_BALANCE, VOUCHER_NOT_ACTIVE, VOUCHER_NOT_YET_VALID hoặc VOUCHER_EXPIRED',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_CROSS_USER_ACCESS',
  })
  @ApiResponse({
    status: 404,
    description: 'VOUCHER_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description:
      'VOUCHER_OUT_OF_STOCK, VOUCHER_USER_QUOTA_EXCEEDED hoặc IDEMPOTENCY_KEY_PAYLOAD_CONFLICT',
  })
  redeemVoucher(
    @Param('id') id: string,
    @EffectiveUserId() userId: number,
    @Body() dto?: UserRedeemVoucherDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<UserRedeemVoucherResponseDto> {
    return this.walletService.redeemVoucher(userId, id, dto, idempotencyKey);
  }

  private resolveOptionalAuthenticatedUserId(req?: Request): number | null {
    if (!req || !req.headers) {
      return null;
    }
    const header = readHeader(
      req.headers as Record<string, string | string[] | undefined>,
      'authorization',
    );
    if (!header || header.trim().length === 0) {
      return null;
    }
    const match = BEARER_PATTERN.exec(header.trim());
    if (!match) {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'INVALID_JWT',
        'Định dạng Bearer JWT không hợp lệ.',
      );
    }
    const secret = this.configService.get('security', {
      infer: true,
    }).jwtSecret;
    if (!secret) {
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'JWT_NOT_CONFIGURED',
        'Billing chưa cấu hình xác minh JWT.',
      );
    }
    try {
      const payload = this.jwtService.verify<Record<string, unknown>>(
        match[1],
        {
          secret,
          algorithms: ['HS256'],
          clockTolerance: 5,
        },
      );
      const principal = toUserPrincipal(payload);
      if (!principal) {
        throw authError(
          HttpStatus.UNAUTHORIZED,
          'INVALID_JWT_CLAIMS',
          'Token không chứa claim người dùng hợp lệ.',
        );
      }
      return principal.userId;
    } catch (err) {
      if (err && typeof err === 'object' && 'getStatus' in err) {
        throw err;
      }
      throw authError(
        HttpStatus.UNAUTHORIZED,
        'INVALID_JWT',
        'Chữ ký hoặc cấu trúc JWT không hợp lệ.',
      );
    }
  }
}
