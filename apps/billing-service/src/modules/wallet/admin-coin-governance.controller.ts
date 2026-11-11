import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AdminAuth } from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { SWAGGER_TAG_WALLET } from '../../common/swagger-tags';
import {
  AdminCoinConversionRuleListResponseDto,
  AdminCoinSettingsResponseDto,
  AdminWithdrawalSettingsResponseDto,
  CreateAdminCoinConversionRuleDto,
  PutAdminCoinSettingsDto,
  PutAdminWithdrawalSettingsDto,
} from './dto/admin-coin-governance.dto';
import { WalletService } from './wallet.service';

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'admin', version: '1' })
@AdminAuth()
export class AdminCoinGovernanceController {
  constructor(private readonly walletService: WalletService) {}

  @Get('coin-settings')
  @ApiOperation({
    summary:
      'M10: [ADMIN] Xem cấu hình kiếm Gift Coin hợp nhất (Check-in/Streak, Referral, Lucky Spin), phiên bản hiệu lực và lịch sử thay đổi',
  })
  @ApiOkResponse({ type: AdminCoinSettingsResponseDto })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE (chỉ ADMIN mới được phép truy cập)',
  })
  getCoinSettings(): Promise<AdminCoinSettingsResponseDto> {
    return this.walletService.getAdminCoinSettings();
  }

  @Put('coin-settings')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Cập nhật cấu hình kiếm Gift Coin có phiên bản (expectedVersion, effectiveAt, kiểm toán bất biến, không sửa snapshot lịch sử)',
  })
  @ApiOkResponse({ type: AdminCoinSettingsResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'EXPECTED_VERSION_REQUIRED, INVALID_EXPECTED_VERSION hoặc INVALID_EFFECTIVE_AT',
  })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_ROLE, REFERRAL_PRODUCTION_POLICY_NOT_APPROVED hoặc PAID_SPIN_PRODUCTION_POLICY_NOT_APPROVED',
  })
  @ApiResponse({
    status: 409,
    description: 'COIN_SETTINGS_VERSION_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description: 'INVALID_COIN_SETTINGS_BOUNDS',
  })
  putCoinSettings(
    @EffectiveUserId() adminUserId: number,
    @Body() dto: PutAdminCoinSettingsDto,
  ): Promise<AdminCoinSettingsResponseDto> {
    return this.walletService.putAdminCoinSettings(Number(adminUserId), dto);
  }

  @Get('coin-conversion-rules')
  @ApiOperation({
    summary:
      'M10: [ADMIN] Xem danh sách quy tắc tỷ giá quy đổi Coin sang VNĐ đang hiệu lực, lên lịch và lịch sử phiên bản',
  })
  @ApiOkResponse({ type: AdminCoinConversionRuleListResponseDto })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE (chỉ ADMIN mới được phép truy cập)',
  })
  listCoinConversionRules(): Promise<AdminCoinConversionRuleListResponseDto> {
    return this.walletService.listAdminCoinConversionRules();
  }

  @Post('coin-conversion-rules')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Tạo phiên bản quy tắc tỷ giá quy đổi Coin sang VNĐ mới (số nguyên tử/mẫu, roundingMode, chống chồng lấn khoảng hiệu lực và chống tràn số)',
  })
  @ApiCreatedResponse({ type: AdminCoinConversionRuleListResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'EXPECTED_VERSION_REQUIRED, INVALID_CONVERSION_PRECISION, CONVERSION_AMOUNT_OVERFLOW hoặc INVALID_EFFECTIVE_AT',
  })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_ROLE hoặc WITHDRAWAL_PRODUCTION_POLICY_NOT_APPROVED',
  })
  @ApiResponse({
    status: 409,
    description:
      'CONVERSION_RULE_VERSION_CONFLICT hoặc CONVERSION_RULE_EFFECTIVE_INTERVAL_OVERLAP',
  })
  @ApiResponse({
    status: 422,
    description:
      'CONVERSION_RULE_ZERO_DENOMINATOR, CONVERSION_RULE_INVALID_NUMERATOR, INVALID_CONVERSION_ROUNDING_MODE, INVALID_CONVERSION_BOUNDS, CONVERSION_RULE_OVERFLOW_RISK hoặc PROMO_COIN_SOURCE_NOT_WITHDRAWABLE',
  })
  createCoinConversionRule(
    @EffectiveUserId() adminUserId: number,
    @Body() dto: CreateAdminCoinConversionRuleDto,
  ): Promise<AdminCoinConversionRuleListResponseDto> {
    return this.walletService.createAdminCoinConversionRule(
      Number(adminUserId),
      dto,
    );
  }

  @Get('withdrawal-settings')
  @ApiOperation({
    summary:
      'M10: [ADMIN] Xem cấu hình rút tiền Gift Coin hiện hành (min/max/cooldown/auto-reject/nguồn Coin rút tiền fail-closed) và lịch sử phiên bản',
  })
  @ApiOkResponse({ type: AdminWithdrawalSettingsResponseDto })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE (chỉ ADMIN mới được phép truy cập)',
  })
  getWithdrawalSettings(): Promise<AdminWithdrawalSettingsResponseDto> {
    return this.walletService.getAdminWithdrawalSettings();
  }

  @Put('withdrawal-settings')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Cập nhật cấu hình rút tiền Gift Coin có phiên bản (expectedVersion, effectiveAt, fail-closed nguồn Coin rút tiền, không sửa lệnh rút tiền lịch sử)',
  })
  @ApiOkResponse({ type: AdminWithdrawalSettingsResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'EXPECTED_VERSION_REQUIRED, INVALID_EXPECTED_VERSION hoặc INVALID_EFFECTIVE_AT',
  })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_ROLE hoặc WITHDRAWAL_PRODUCTION_POLICY_NOT_APPROVED',
  })
  @ApiResponse({
    status: 409,
    description: 'WITHDRAWAL_SETTINGS_VERSION_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description:
      'INVALID_WITHDRAWAL_SETTINGS_BOUNDS, UNRESTRICTED_WITHDRAWABLE_SOURCE_FORBIDDEN, PROMO_COIN_SOURCE_NOT_WITHDRAWABLE hoặc WITHDRAWABLE_SOURCES_REQUIRED',
  })
  putWithdrawalSettings(
    @EffectiveUserId() adminUserId: number,
    @Body() dto: PutAdminWithdrawalSettingsDto,
  ): Promise<AdminWithdrawalSettingsResponseDto> {
    return this.walletService.putAdminWithdrawalSettings(
      Number(adminUserId),
      dto,
    );
  }
}
