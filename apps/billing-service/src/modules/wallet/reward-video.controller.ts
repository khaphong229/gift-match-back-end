import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { UserAuth } from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { SWAGGER_TAG_WALLET } from '../../common/swagger-tags';
import {
  ClaimVideoViewSessionDto,
  ClaimVideoViewSessionResponseDto,
  GetVideoFeedQueryDto,
  StartVideoViewSessionDto,
  StartVideoViewSessionResponseDto,
  VideoFeedResponseDto,
  VideoViewHeartbeatDto,
  VideoViewHeartbeatResponseDto,
} from './dto/reward-video.dto';
import { WalletService } from './wallet.service';

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'videos', version: '1' })
export class RewardVideoController {
  constructor(private readonly walletService: WalletService) {}

  @Get('feed')
  @ApiOperation({
    summary:
      'M10: Lấy danh sách video thưởng đang PUBLISHED theo cursor/limit kèm cấu hình thưởng hiện hành',
  })
  @ApiOkResponse({ type: VideoFeedResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_VIDEO_FEED_CURSOR hoặc tham số phân trang không hợp lệ',
  })
  getVideoFeed(
    @Query() query: GetVideoFeedQueryDto,
  ): Promise<VideoFeedResponseDto> {
    return this.walletService.getVideoFeed(query);
  }

  @Post(':videoId/view-sessions')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })
  @ApiParam({
    name: 'videoId',
    description: 'UUID của video thưởng đang ở trạng thái PUBLISHED',
  })
  @ApiOperation({
    summary:
      'M10: Bắt đầu phiên xem video thưởng (cấp session UUID, ghi started_at từ đồng hồ server và chụp reward_snapshot)',
  })
  @ApiOkResponse({ type: StartVideoViewSessionResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'CLIENT_VIDEO_REWARD_OVERRIDE_FORBIDDEN hoặc INVALID_REWARD_VIDEO_ID',
  })
  @ApiResponse({
    status: 403,
    description:
      'VIDEO_REWARD_PROGRAM_DISABLED, VIDEO_SESSION_START_RATE_LIMITED hoặc IDOR',
  })
  @ApiResponse({
    status: 404,
    description: 'REWARD_VIDEO_NOT_FOUND',
  })
  @ApiResponse({
    status: 422,
    description:
      'VIDEO_NOT_AVAILABLE_FOR_REWARD (video không ở trạng thái PUBLISHED)',
  })
  startVideoViewSession(
    @Param('videoId') videoId: string,
    @Body() dto: StartVideoViewSessionDto,
    @EffectiveUserId() userId: number,
    @Req() req?: Request,
  ): Promise<StartVideoViewSessionResponseDto> {
    const rawBody =
      req?.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : undefined;
    return this.walletService.startVideoViewSession(
      videoId,
      {
        ...dto,
        userId,
      },
      rawBody,
    );
  }

  @Post('view-sessions/:sessionId/heartbeat')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })
  @ApiParam({
    name: 'sessionId',
    description:
      'UUID của phiên xem video do POST /videos/:videoId/view-sessions cấp',
  })
  @ApiOperation({
    summary:
      'M10: Ghi nhận nhịp xem video (heartbeat) có kiểm tra tiến độ đơn điệu, trạng thái playing/visible và chống nhảy cóc thời gian',
  })
  @ApiOkResponse({ type: VideoViewHeartbeatResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'CLIENT_VIDEO_REWARD_OVERRIDE_FORBIDDEN hoặc INVALID_VIDEO_SESSION_ID',
  })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_VIDEO_SESSION_OWNER',
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_VIEW_SESSION_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description:
      'VIDEO_SESSION_ALREADY_REWARDED hoặc VIDEO_SESSION_INVALID_STATE',
  })
  @ApiResponse({
    status: 422,
    description:
      'VIDEO_HEARTBEAT_NON_MONOTONIC, VIDEO_HEARTBEAT_NOT_PLAYING_OR_HIDDEN hoặc SYNTHETIC_WATCH_PROGRESS_LEAP',
  })
  heartbeatVideoViewSession(
    @Param('sessionId') sessionId: string,
    @Body() dto: VideoViewHeartbeatDto,
    @EffectiveUserId() userId: number,
    @Req() req?: Request,
  ): Promise<VideoViewHeartbeatResponseDto> {
    const rawBody =
      req?.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : undefined;
    return this.walletService.heartbeatVideoViewSession(
      sessionId,
      {
        ...dto,
        userId,
      },
      rawBody,
    );
  }

  @Post('view-sessions/:sessionId/claim')
  @HttpCode(HttpStatus.OK)
  @UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })
  @ApiParam({
    name: 'sessionId',
    description:
      'UUID của phiên xem video do POST /videos/:videoId/view-sessions cấp',
  })
  @ApiOperation({
    summary:
      'M10: Nhận thưởng Gift Coin (VIDEO_REWARD) cho phiên xem video hợp lệ (1 lần/session, kiểm tra minWatchSeconds và trần Coin/ngày theo Asia/Ho_Chi_Minh)',
  })
  @ApiOkResponse({ type: ClaimVideoViewSessionResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'CLIENT_VIDEO_REWARD_OVERRIDE_FORBIDDEN hoặc INVALID_VIDEO_SESSION_ID',
  })
  @ApiResponse({
    status: 403,
    description:
      'FORBIDDEN_VIDEO_SESSION_OWNER hoặc DAILY_VIDEO_REWARD_QUOTA_EXCEEDED',
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_VIEW_SESSION_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description:
      'VIDEO_SESSION_ALREADY_REWARDED hoặc VIDEO_REPEAT_REWARD_NOT_ALLOWED',
  })
  @ApiResponse({
    status: 422,
    description: 'VIDEO_WATCH_DURATION_TOO_SHORT',
  })
  claimVideoViewSession(
    @Param('sessionId') sessionId: string,
    @Body() dto: ClaimVideoViewSessionDto,
    @EffectiveUserId() userId: number,
    @Req() req?: Request,
  ): Promise<ClaimVideoViewSessionResponseDto> {
    const rawBody =
      req?.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : undefined;
    return this.walletService.claimVideoViewSession(
      sessionId,
      {
        ...dto,
        userId,
      },
      rawBody,
    );
  }
}
