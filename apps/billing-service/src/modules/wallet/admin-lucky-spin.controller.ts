import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AdminAuth } from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { SWAGGER_TAG_WALLET } from '../../common/swagger-tags';
import {
  AdminLuckySpinConfigOverviewResponseDto,
  AdminLuckySpinConfigVersionDto,
  AdminLuckySpinRewardListResponseDto,
  AdminLuckySpinRewardMutationResponseDto,
  AdminLuckySpinStatisticsResponseDto,
  CreateAdminLuckySpinRewardDto,
  CreateAdminLuckySpinWheelDto,
  DeleteAdminLuckySpinRewardQueryDto,
  DeleteAdminLuckySpinRewardResponseDto,
  DeleteAdminLuckySpinWheelResponseDto,
  GetAdminLuckySpinConfigQueryDto,
  GetAdminLuckySpinRewardsQueryDto,
  GetAdminLuckySpinStatisticsQueryDto,
  PublishAdminLuckySpinDto,
  PublishAdminLuckySpinResponseDto,
  PutAdminLuckySpinConfigDto,
  UpdateAdminLuckySpinRewardDto,
} from './dto/admin-lucky-spin.dto';
import { WalletService } from './wallet.service';

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'admin/lucky-spin', version: '1' })
@AdminAuth()
export class AdminLuckySpinController {
  constructor(private readonly walletService: WalletService) {}

  @Get('config')
  @ApiOperation({
    summary:
      'M10: [ADMIN] Xem cấu hình Vòng quay may mắn đang PUBLISHED, bản nháp DRAFT và lịch sử phiên bản bất biến',
  })
  @ApiOkResponse({ type: AdminLuckySpinConfigOverviewResponseDto })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE (chỉ ADMIN mới được phép truy cập)',
  })
  getAdminLuckySpinConfig(
    @Query() query: GetAdminLuckySpinConfigQueryDto,
  ): Promise<AdminLuckySpinConfigOverviewResponseDto> {
    return this.walletService.getAdminLuckySpinConfig(query);
  }

  @Put('config')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Khởi tạo hoặc cập nhật bản nháp DRAFT cấu hình Vòng quay may mắn (dailyFreeSpins, paidSpinCostCoin, effectiveAt; cấm sửa bản PUBLISHED)',
  })
  @ApiOkResponse({ type: AdminLuckySpinConfigVersionDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_EFFECTIVE_AT hoặc tham số cấu hình không hợp lệ',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE hoặc PAID_SPIN_PRODUCTION_POLICY_NOT_APPROVED',
  })
  @ApiResponse({
    status: 409,
    description:
      'LUCKY_SPIN_PUBLISHED_IMMUTABLE hoặc LUCKY_SPIN_VERSION_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description: 'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
  })
  putAdminLuckySpinConfig(
    @EffectiveUserId() adminUserId: number,
    @Body() dto: PutAdminLuckySpinConfigDto,
  ): Promise<AdminLuckySpinConfigVersionDto> {
    return this.walletService.putAdminLuckySpinConfig(adminUserId, dto);
  }

  @Post('wheels')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Thêm trọn vẹn 1 vòng quay mới (bản nháp DRAFT) kèm toàn bộ ô thưởng trong 1 transaction (tối đa 4 vòng quay nháp song song, tổng tỉ lệ rơi <= 100%)',
  })
  @ApiCreatedResponse({ type: AdminLuckySpinConfigVersionDto })
  @ApiResponse({ status: 400, description: 'INVALID_EFFECTIVE_AT' })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE hoặc PAID_SPIN_PRODUCTION_POLICY_NOT_APPROVED',
  })
  @ApiResponse({
    status: 409,
    description:
      'LUCKY_SPIN_DRAFT_WHEEL_LIMIT_REACHED hoặc LUCKY_SPIN_VERSION_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description:
      'INVALID_LUCKY_SPIN_CONFIG_BOUNDS, INVALID_LUCKY_SPIN_WHEEL_SLOTS, LUCKY_SPIN_TOTAL_PROBABILITY_EXCEEDED hoặc lỗi cấu hình từng ô thưởng',
  })
  createAdminLuckySpinWheel(
    @EffectiveUserId() adminUserId: number,
    @Body() dto: CreateAdminLuckySpinWheelDto,
  ): Promise<AdminLuckySpinConfigVersionDto> {
    return this.walletService.createAdminLuckySpinWheel(adminUserId, dto);
  }

  @Delete('wheels/:configVersion')
  @HttpCode(HttpStatus.OK)
  @ApiParam({
    name: 'configVersion',
    description: 'Phiên bản (configVersion) của vòng quay cần xóa',
  })
  @ApiOperation({
    summary:
      'M10: [ADMIN] Xóa 1 vòng quay may mắn (hỗ trợ cả bản nháp DRAFT lẫn vòng quay PUBLISHED/ARCHIVED, tự động xóa mềm khi đã có lịch sử quay để bảo toàn khóa ngoại)',
  })
  @ApiOkResponse({ type: DeleteAdminLuckySpinWheelResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({ status: 404, description: 'LUCKY_SPIN_CONFIG_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description: 'LUCKY_SPIN_VERSION_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description: 'INVALID_LUCKY_SPIN_CONFIG_BOUNDS',
  })
  deleteAdminLuckySpinWheel(
    @EffectiveUserId() adminUserId: number,
    @Param('configVersion') configVersion: string,
  ): Promise<DeleteAdminLuckySpinWheelResponseDto> {
    return this.walletService.deleteAdminLuckySpinWheel(
      adminUserId,
      configVersion,
    );
  }

  @Get('rewards')
  @ApiOperation({
    summary:
      'M10: [ADMIN] Danh sách các ô phần thưởng Vòng quay may mắn kèm trọng số xác suất và tỷ lệ phần trăm chuẩn hóa theo phiên bản',
  })
  @ApiOkResponse({ type: AdminLuckySpinRewardListResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({
    status: 404,
    description: 'LUCKY_SPIN_CONFIG_NOT_FOUND',
  })
  listAdminLuckySpinRewards(
    @Query() query: GetAdminLuckySpinRewardsQueryDto,
  ): Promise<AdminLuckySpinRewardListResponseDto> {
    return this.walletService.listAdminLuckySpinRewards(query);
  }

  @Post('rewards')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Thêm ô phần thưởng mới vào bản nháp DRAFT và tính lại toàn bộ % tỉ lệ rơi (hỗ trợ autoCreateDraft=true và targetProbabilityPct)',
  })
  @ApiCreatedResponse({ type: AdminLuckySpinRewardMutationResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({
    status: 409,
    description:
      'LUCKY_SPIN_PUBLISHED_IMMUTABLE (cấm thêm ô vào bản PUBLISHED/ARCHIVED khi không bật autoCreateDraft)',
  })
  @ApiResponse({
    status: 422,
    description:
      'INVALID_LUCKY_SPIN_WEIGHT, INVALID_LUCKY_SPIN_REWARD_TYPE, INVALID_LUCKY_SPIN_COIN_REWARD, INVALID_LUCKY_SPIN_EXTRA_SPIN_COUNT, INVALID_LUCKY_SPIN_NONE_REWARD, LUCKY_SPIN_VOUCHER_NOT_FOUND, LUCKY_SPIN_VOUCHER_NOT_ACTIVE hoặc LUCKY_SPIN_VOUCHER_OUT_OF_STOCK',
  })
  createAdminLuckySpinReward(
    @EffectiveUserId() adminUserId: number,
    @Body() dto: CreateAdminLuckySpinRewardDto,
  ): Promise<AdminLuckySpinRewardMutationResponseDto> {
    return this.walletService.createAdminLuckySpinReward(adminUserId, dto);
  }

  @Patch('rewards/:id')
  @HttpCode(HttpStatus.OK)
  @ApiParam({
    name: 'id',
    description: 'ID số nguyên dương của ô thưởng cần chỉnh sửa',
  })
  @ApiOperation({
    summary:
      'M10: [ADMIN] Chỉnh sửa bất kỳ ô phần thưởng nào trên bản nháp DRAFT và tính lại toàn bộ % tỉ lệ rơi (hỗ trợ autoCreateDraft=true và targetProbabilityPct)',
  })
  @ApiOkResponse({ type: AdminLuckySpinRewardMutationResponseDto })
  @ApiResponse({ status: 400, description: 'INVALID_LUCKY_SPIN_REWARD_ID' })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({ status: 404, description: 'LUCKY_SPIN_REWARD_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description: 'LUCKY_SPIN_PUBLISHED_IMMUTABLE',
  })
  @ApiResponse({
    status: 422,
    description:
      'INVALID_LUCKY_SPIN_WEIGHT hoặc cấu hình giá trị ô thưởng không hợp lệ',
  })
  updateAdminLuckySpinReward(
    @EffectiveUserId() adminUserId: number,
    @Param('id') id: string,
    @Body() dto: UpdateAdminLuckySpinRewardDto,
  ): Promise<AdminLuckySpinRewardMutationResponseDto> {
    return this.walletService.updateAdminLuckySpinReward(adminUserId, id, dto);
  }

  @Delete('rewards/:id')
  @HttpCode(HttpStatus.OK)
  @ApiParam({
    name: 'id',
    description: 'ID số nguyên dương của ô thưởng cần xóa',
  })
  @ApiOperation({
    summary:
      'M10: [ADMIN] Xóa bất kỳ ô phần thưởng nào khỏi bản nháp DRAFT và tính lại toàn bộ % tỉ lệ rơi (hỗ trợ ?autoCreateDraft=true)',
  })
  @ApiOkResponse({ type: DeleteAdminLuckySpinRewardResponseDto })
  @ApiResponse({ status: 400, description: 'INVALID_LUCKY_SPIN_REWARD_ID' })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({ status: 404, description: 'LUCKY_SPIN_REWARD_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description: 'LUCKY_SPIN_PUBLISHED_IMMUTABLE',
  })
  deleteAdminLuckySpinReward(
    @EffectiveUserId() adminUserId: number,
    @Param('id') id: string,
    @Query() query: DeleteAdminLuckySpinRewardQueryDto,
  ): Promise<DeleteAdminLuckySpinRewardResponseDto> {
    return this.walletService.deleteAdminLuckySpinReward(
      adminUserId,
      id,
      query,
    );
  }

  @Post('publish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Phát hành nguyên tử 1 vòng quay bản nháp DRAFT (chỉ định configVersion khi có nhiều vòng quay nháp) thành vòng quay PUBLISHED duy nhất (lưu trữ bản PUBLISHED cũ sang ARCHIVED, bắt buộc tổng tỉ lệ rơi = 100%, đóng băng slots_snapshot và ghi billing_audit_log)',
  })
  @ApiOkResponse({ type: PublishAdminLuckySpinResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({
    status: 409,
    description:
      'LUCKY_SPIN_NO_DRAFT_TO_PUBLISH, LUCKY_SPIN_DRAFT_VERSION_REQUIRED hoặc LUCKY_SPIN_VERSION_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description:
      'LUCKY_SPIN_EMPTY_ACTIVE_SLOTS, INVALID_LUCKY_SPIN_WEIGHT, LUCKY_SPIN_TOTAL_PROBABILITY_NOT_100 hoặc LUCKY_SPIN_VOUCHER_OUT_OF_STOCK',
  })
  publishAdminLuckySpin(
    @EffectiveUserId() adminUserId: number,
    @Body() dto: PublishAdminLuckySpinDto,
  ): Promise<PublishAdminLuckySpinResponseDto> {
    return this.walletService.publishAdminLuckySpin(adminUserId, dto);
  }

  @Get('statistics')
  @ApiOperation({
    summary:
      'M10: [ADMIN] Thống kê tổng hợp lượt quay, phân rã phần thưởng, lượng Gift Coin phát hành/thu về theo khoảng thời gian và phân trang',
  })
  @ApiOkResponse({ type: AdminLuckySpinStatisticsResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_SPIN_STATISTICS_DATE_RANGE',
  })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  getAdminLuckySpinStatistics(
    @Query() query: GetAdminLuckySpinStatisticsQueryDto,
  ): Promise<AdminLuckySpinStatisticsResponseDto> {
    return this.walletService.getAdminLuckySpinStatistics(query);
  }
}
