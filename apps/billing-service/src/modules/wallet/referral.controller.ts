import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { ServiceAuth, UserAuth } from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { SWAGGER_TAG_WALLET } from '../../common/swagger-tags';
import {
  ApplyReferralCodeDto,
  ApplyReferralCodeResponseDto,
  GetReferralHistoryQueryDto,
  GetReferralMeQueryDto,
  ReferralEligibleEventDto,
  ReferralEligibleEventResponseDto,
  ReferralHistoryResponseDto,
  ReferralMeResponseDto,
} from './dto/referral.dto';
import { WalletService } from './wallet.service';

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ version: '1' })
export class ReferralController {
  constructor(private readonly walletService: WalletService) {}

  @Get('referrals/me')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiOperation({
    summary:
      'M10: Lấy mã giới thiệu cá nhân, trạng thái đã áp mã và thống kê tổng quan giới thiệu (chỉ chủ ví)',
  })
  @ApiOkResponse({ type: ReferralMeResponseDto })
  getReferralMe(
    @Query() _query: GetReferralMeQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<ReferralMeResponseDto> {
    return this.walletService.getReferralMe(userId);
  }

  @Post('referrals/apply')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })
  @ApiOperation({
    summary:
      'M10: Áp mã giới thiệu (chỉ ghi nhận liên kết PENDING_ELIGIBILITY chờ SVC-1 xác thực, chặn tự mời/vòng lặp/nhiều người mời, cấm FE tự khai điều kiện)',
  })
  @ApiOkResponse({ type: ApplyReferralCodeResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'FE_FORGED_REFERRAL_ELIGIBILITY_FORBIDDEN hoặc INVALID_REFERRAL_CODE',
  })
  @ApiResponse({
    status: 403,
    description: 'REFERRAL_APPLY_OWNERSHIP_PENDING_SVC1 hoặc IDOR',
  })
  @ApiResponse({
    status: 404,
    description: 'REFERRAL_CODE_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description: 'REFERRAL_ALREADY_APPLIED hoặc DUPLICATE_REFERRER_FORBIDDEN',
  })
  @ApiResponse({
    status: 422,
    description: 'SELF_REFERRAL_FORBIDDEN hoặc REFERRAL_LOOP_DETECTED',
  })
  applyReferralCode(
    @Body() dto: ApplyReferralCodeDto,
    @EffectiveUserId() userId: number,
    @Req() req?: Request,
  ): Promise<ApplyReferralCodeResponseDto> {
    const rawBody =
      req?.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : undefined;
    return this.walletService.applyReferralCode(userId, dto, rawBody);
  }

  @Get('referrals/history')
  @UserAuth({
    ownership: [{ in: 'query', field: 'userId' }],
    allowAdmin: false,
  })
  @ApiOperation({
    summary:
      'M10: Xem lịch sử giới thiệu và trạng thái nhận thưởng có phân trang (chỉ chủ ví)',
  })
  @ApiOkResponse({ type: ReferralHistoryResponseDto })
  getReferralHistory(
    @Query() query: GetReferralHistoryQueryDto,
    @EffectiveUserId() userId: number,
  ): Promise<ReferralHistoryResponseDto> {
    return this.walletService.getReferralHistory(userId, query);
  }

  @Post('internal/referrals/eligible-event')
  @HttpCode(HttpStatus.OK)
  @ServiceAuth(['user-service'], { allowLegacyLocal: false })
  @ApiOperation({
    summary:
      'M10 [SERVICE]: Nhận sự kiện đủ điều kiện giới thiệu đã xác thực từ SVC-1 (eventId bất biến, unique referredUserId+stage, chống cộng thưởng trùng, hỗ trợ POLICY_BLOCKED)',
  })
  @ApiOkResponse({ type: ReferralEligibleEventResponseDto })
  @ApiResponse({
    status: 401,
    description:
      'Thiếu hoặc sai thông tin xác thực service nội bộ (user-service)',
  })
  @ApiResponse({
    status: 403,
    description:
      'Từ chối gọi từ USER/ADMIN JWT hoặc service không thuộc danh sách cho phép (user-service)',
  })
  @ApiResponse({
    status: 404,
    description: 'REFERRAL_ATTRIBUTION_NOT_FOUND hoặc REFERRAL_CODE_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description: 'REFERRAL_EVENT_ID_CONFLICT hoặc DUPLICATE_REFERRER_FORBIDDEN',
  })
  @ApiResponse({
    status: 422,
    description: 'SELF_REFERRAL_FORBIDDEN hoặc REFERRAL_LOOP_DETECTED',
  })
  handleReferralEligibleEvent(
    @Body() dto: ReferralEligibleEventDto,
  ): Promise<ReferralEligibleEventResponseDto> {
    return this.walletService.handleReferralEligibleEvent(dto);
  }
}
