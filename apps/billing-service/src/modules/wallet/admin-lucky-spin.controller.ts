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
  AdminLuckySpinRewardSlotDto,
  AdminLuckySpinStatisticsResponseDto,
  CreateAdminLuckySpinRewardDto,
  DeleteAdminLuckySpinRewardResponseDto,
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
      'M10: [ADMIN] Thêm ô phần thưởng mới vào bản nháp DRAFT (kiểm tra weight > 0, COIN > 0, EXTRA_SPIN > 0, VOUCHER đang ACTIVE & còn kho khả dụng, NONE = 0)',
  })
  @ApiCreatedResponse({ type: AdminLuckySpinRewardSlotDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({
    status: 409,
    description:
      'LUCKY_SPIN_PUBLISHED_IMMUTABLE (cấm thêm ô vào bản PUBLISHED/ARCHIVED)',
  })
  @ApiResponse({
    status: 422,
    description:
      'INVALID_LUCKY_SPIN_WEIGHT, INVALID_LUCKY_SPIN_REWARD_TYPE, INVALID_LUCKY_SPIN_COIN_REWARD, INVALID_LUCKY_SPIN_EXTRA_SPIN_COUNT, INVALID_LUCKY_SPIN_NONE_REWARD, LUCKY_SPIN_VOUCHER_NOT_FOUND, LUCKY_SPIN_VOUCHER_NOT_ACTIVE hoặc LUCKY_SPIN_VOUCHER_OUT_OF_STOCK',
  })
  createAdminLuckySpinReward(
    @EffectiveUserId() adminUserId: number,
    @Body() dto: CreateAdminLuckySpinRewardDto,
  ): Promise<AdminLuckySpinRewardSlotDto> {
    return this.walletService.createAdminLuckySpinReward(adminUserId, dto);
  }

  @Patch('rewards/:id')
  @HttpCode(HttpStatus.OK)
  @ApiParam({
    name: 'id',
    description: 'ID số nguyên dương của ô thưởng trên bản nháp DRAFT',
  })
  @ApiOperation({
    summary:
      'M10: [ADMIN] Chỉnh sửa ô phần thưởng thuộc bản nháp DRAFT (bản PUBLISHED/ARCHIVED bất biến 409)',
  })
  @ApiOkResponse({ type: AdminLuckySpinRewardSlotDto })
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
  ): Promise<AdminLuckySpinRewardSlotDto> {
    return this.walletService.updateAdminLuckySpinReward(adminUserId, id, dto);
  }

  @Delete('rewards/:id')
  @HttpCode(HttpStatus.OK)
  @ApiParam({
    name: 'id',
    description: 'ID số nguyên dương của ô thưởng thuộc bản nháp DRAFT cần xóa',
  })
  @ApiOperation({
    summary:
      'M10: [ADMIN] Xóa ô phần thưởng khỏi bản nháp DRAFT (bảo toàn bất biến tuyệt đối cho mọi phiên bản PUBLISHED/ARCHIVED)',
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
  ): Promise<DeleteAdminLuckySpinRewardResponseDto> {
    return this.walletService.deleteAdminLuckySpinReward(adminUserId, id);
  }

  @Post('publish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M10: [ADMIN] Phát hành nguyên tử bản nháp DRAFT thành phiên bản PUBLISHED mới (lưu trữ bản PUBLISHED cũ sang ARCHIVED, đóng băng slots_snapshot và ghi billing_audit_log)',
  })
  @ApiOkResponse({ type: PublishAdminLuckySpinResponseDto })
  @ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE' })
  @ApiResponse({
    status: 409,
    description:
      'LUCKY_SPIN_NO_DRAFT_TO_PUBLISH hoặc LUCKY_SPIN_VERSION_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description:
      'LUCKY_SPIN_EMPTY_ACTIVE_SLOTS, INVALID_LUCKY_SPIN_WEIGHT hoặc LUCKY_SPIN_VOUCHER_OUT_OF_STOCK',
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
