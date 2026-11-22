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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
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
import type { UploadedMultipartVideoFile } from './cloudinary/cloudinary-video.service';
import {
  AdminListRewardVideosQueryDto,
  AdminRewardVideoListResponseDto,
  CreateRewardVideoDto,
  DeleteRewardVideoResponseDto,
  PutVideoRewardSettingsDto,
  RewardVideoItemDto,
  UpdateRewardVideoDto,
  UploadRewardThumbnailResponseDto,
  UploadRewardVideoResponseDto,
  VideoRewardSettingsResponseDto,
} from './dto/reward-video.dto';
import { WalletService } from './wallet.service';

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'admin', version: '1' })
export class AdminRewardVideoController {
  constructor(private readonly walletService: WalletService) {}

  @Post('reward-videos/upload')
  @HttpCode(HttpStatus.CREATED)
  @AdminAuth()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 105 * 1024 * 1024,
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
          description: 'Tệp video ngắn 9:16 (MP4, WebM, MOV)',
        },
      },
    },
  })
  @ApiOperation({
    summary:
      'M10: Tải tệp video nhận thưởng lên Cloudinary dành cho Admin (RBAC ADMIN, kiểm tra MIME video & dung lượng tối đa, trả về videoUrl, thumbnailUrl, cloudinaryPublicId, durationSeconds)',
  })
  @ApiCreatedResponse({ type: UploadRewardVideoResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'REWARD_VIDEO_FILE_REQUIRED, INVALID_REWARD_VIDEO_MIME_TYPE hoặc REWARD_VIDEO_FILE_TOO_LARGE',
  })
  @ApiResponse({
    status: 503,
    description: 'CLOUDINARY_NOT_CONFIGURED',
  })
  uploadRewardVideo(
    @EffectiveUserId() adminUserId: number,
    @UploadedFile() file?: UploadedMultipartVideoFile,
  ): Promise<UploadRewardVideoResponseDto> {
    return this.walletService.uploadAdminRewardVideo(adminUserId, file);
  }

  @Post('reward-videos/upload-thumbnail')
  @HttpCode(HttpStatus.CREATED)
  @AdminAuth()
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
          description: 'Tệp ảnh bìa thumbnail (JPG, PNG, WebP tối đa 10 MB)',
        },
      },
    },
  })
  @ApiOperation({
    summary:
      'M10: Tải tệp ảnh bìa (thumbnail) cho video nhận thưởng lên Cloudinary / Local fallback dành cho Admin',
  })
  @ApiCreatedResponse({ type: UploadRewardThumbnailResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'REWARD_THUMBNAIL_FILE_REQUIRED, INVALID_REWARD_THUMBNAIL_MIME_TYPE hoặc REWARD_THUMBNAIL_FILE_TOO_LARGE',
  })
  @ApiResponse({
    status: 503,
    description: 'CLOUDINARY_NOT_CONFIGURED',
  })
  uploadRewardThumbnail(
    @EffectiveUserId() adminUserId: number,
    @UploadedFile() file?: UploadedMultipartVideoFile,
  ): Promise<UploadRewardThumbnailResponseDto> {
    return this.walletService.uploadAdminRewardThumbnail(adminUserId, file);
  }

  @Get('reward-videos')
  @AdminAuth()
  @ApiOperation({
    summary:
      'M10: Danh sách video nhận thưởng dành cho Admin (RBAC ADMIN, lọc trạng thái, tìm kiếm tiêu đề và phân trang)',
  })
  @ApiOkResponse({ type: AdminRewardVideoListResponseDto })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE (chỉ ADMIN mới được phép truy cập)',
  })
  listRewardVideos(
    @Query() query: AdminListRewardVideosQueryDto,
  ): Promise<AdminRewardVideoListResponseDto> {
    return this.walletService.listAdminRewardVideos(query);
  }

  @Post('reward-videos')
  @HttpCode(HttpStatus.CREATED)
  @AdminAuth()
  @ApiOperation({
    summary:
      'M10: Tạo mới video nhận thưởng dành cho Admin (RBAC ADMIN, kiểm tra URL HTTPS allowlist chống SSRF, tỷ lệ dọc 9:16 và thời lượng > 0)',
  })
  @ApiCreatedResponse({ type: RewardVideoItemDto })
  @ApiResponse({
    status: 400,
    description: 'UNSAFE_MEDIA_URL hoặc INVALID_VIDEO_TITLE',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE (chỉ ADMIN mới được phép tạo video thưởng)',
  })
  @ApiResponse({
    status: 422,
    description: 'INVALID_VIDEO_ASPECT_RATIO hoặc INVALID_VIDEO_DURATION',
  })
  createRewardVideo(
    @EffectiveUserId() adminUserId: number,
    @Body() dto: CreateRewardVideoDto,
  ): Promise<RewardVideoItemDto> {
    return this.walletService.createAdminRewardVideo(adminUserId, dto);
  }

  @Patch('reward-videos/:videoId')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiParam({
    name: 'videoId',
    description: 'UUID của bản ghi reward_video cần cập nhật',
  })
  @ApiOperation({
    summary:
      'M10: Cập nhật metadata hoặc trạng thái video nhận thưởng dành cho Admin (RBAC ADMIN, optimistic locking version, pause/unpublish giữ nguyên reward snapshot phiên xem hợp lệ)',
  })
  @ApiOkResponse({ type: RewardVideoItemDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_REWARD_VIDEO_ID hoặc UNSAFE_MEDIA_URL',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE (chỉ ADMIN mới được phép cập nhật)',
  })
  @ApiResponse({
    status: 404,
    description: 'REWARD_VIDEO_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description: 'REWARD_VIDEO_VERSION_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description: 'INVALID_VIDEO_ASPECT_RATIO hoặc INVALID_VIDEO_DURATION',
  })
  updateRewardVideo(
    @EffectiveUserId() adminUserId: number,
    @Param('videoId') videoId: string,
    @Body() dto: UpdateRewardVideoDto,
  ): Promise<RewardVideoItemDto> {
    return this.walletService.updateAdminRewardVideo(adminUserId, videoId, dto);
  }

  @Delete('reward-videos/:videoId')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiParam({
    name: 'videoId',
    description: 'UUID của bản ghi reward_video cần xóa',
  })
  @ApiOperation({
    summary:
      'M10: Xóa video nhận thưởng dành cho Admin (RBAC ADMIN, soft-delete deleted_at nếu đã phát sinh phiên xem; xóa cứng kèm Cloudinary nếu chưa có phiên nào)',
  })
  @ApiOkResponse({ type: DeleteRewardVideoResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_REWARD_VIDEO_ID',
  })
  @ApiResponse({
    status: 404,
    description: 'REWARD_VIDEO_NOT_FOUND',
  })
  deleteRewardVideo(
    @EffectiveUserId() adminUserId: number,
    @Param('videoId') videoId: string,
  ): Promise<DeleteRewardVideoResponseDto> {
    return this.walletService.deleteAdminRewardVideo(adminUserId, videoId);
  }

  @Get('video-reward-settings')
  @AdminAuth()
  @ApiOperation({
    summary:
      'M10: Xem cấu hình thưởng xem video đang ACTIVE và lịch sử phiên bản dành cho Admin (RBAC ADMIN, production mặc định fail-closed)',
  })
  @ApiOkResponse({ type: VideoRewardSettingsResponseDto })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE (chỉ ADMIN mới được phép truy cập)',
  })
  getVideoRewardSettings(): Promise<VideoRewardSettingsResponseDto> {
    return this.walletService.getAdminVideoRewardSettings();
  }

  @Put('video-reward-settings')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiOperation({
    summary:
      'M10: Tạo phiên bản mới cấu hình thưởng xem video dành cho Admin (RBAC ADMIN, versioned settings coinPerView/minWatchSeconds/maxCoinPerDay/repeatRewardAllowed, chặn bật trên production khi chưa phê duyệt)',
  })
  @ApiOkResponse({ type: VideoRewardSettingsResponseDto })
  @ApiResponse({
    status: 400,
    description: 'INVALID_EFFECTIVE_AT',
  })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_ROLE hoặc VIDEO_REWARD_PRODUCTION_POLICY_NOT_APPROVED',
  })
  @ApiResponse({
    status: 409,
    description: 'VIDEO_REWARD_SETTINGS_VERSION_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description: 'INVALID_VIDEO_REWARD_SETTINGS',
  })
  putVideoRewardSettings(
    @EffectiveUserId() adminUserId: number,
    @Body() dto: PutVideoRewardSettingsDto,
  ): Promise<VideoRewardSettingsResponseDto> {
    return this.walletService.putAdminVideoRewardSettings(adminUserId, dto);
  }
}
