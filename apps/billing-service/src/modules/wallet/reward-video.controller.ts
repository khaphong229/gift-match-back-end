import { createReadStream } from 'node:fs';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { UserAuth } from '../../common/decorators/auth.decorators';
import { EffectiveUserId } from '../../common/decorators/principal.decorator';
import { authError, readHeader } from '../../common/guards/guard.util';
import { toUserPrincipal } from '../../common/guards/jwt-auth.guard';
import { SWAGGER_TAG_WALLET } from '../../common/swagger-tags';
import { BillingConfig } from '../../config/billing-config.type';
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

const BEARER_PATTERN =
  /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;

@ApiTags(SWAGGER_TAG_WALLET)
@Controller({ path: 'videos', version: '1' })
export class RewardVideoController {
  constructor(
    private readonly walletService: WalletService,
    @Optional() private readonly jwtService?: JwtService,
    @Optional()
    private readonly configService?: ConfigService<BillingConfig, true>,
  ) {}

  @Get('feed')
  @ApiOperation({
    summary:
      'M10: Lấy danh sách video thưởng đang PUBLISHED theo cursor/limit kèm cấu hình thưởng hiện hành và cờ alreadyRewarded trọn đời',
  })
  @ApiOkResponse({ type: VideoFeedResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'INVALID_VIDEO_FEED_CURSOR hoặc tham số phân trang không hợp lệ',
  })
  getVideoFeed(
    @Query() query: GetVideoFeedQueryDto,
    @Req() req?: Request,
  ): Promise<VideoFeedResponseDto> {
    const optionalUserId = this.resolveOptionalAuthenticatedUserId(req);
    return this.walletService.getVideoFeed(query, optionalUserId);
  }

  @Get('media/:assetName')
  @ApiParam({
    name: 'assetName',
    description:
      'Tên tệp video hoặc ảnh bìa local fallback (rv_vid_* hoặc rv_thumb_*)',
  })
  @ApiOperation({
    summary:
      'M10: Phát trực tuyến tệp video / ảnh bìa local fallback (hỗ trợ HTTP Range 206 Partial Content)',
  })
  @ApiResponse({ status: 200, description: 'Luồng dữ liệu media đầy đủ' })
  @ApiResponse({ status: 206, description: 'Luồng dữ liệu media theo Range' })
  @ApiResponse({ status: 400, description: 'INVALID_MEDIA_ASSET_NAME' })
  @ApiResponse({ status: 404, description: 'MEDIA_ASSET_NOT_FOUND' })
  async streamLocalMediaAsset(
    @Param('assetName') assetName: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const asset = await this.walletService.resolveLocalRewardMedia(assetName);
    const total = asset.sizeBytes;
    const rangeHeader =
      typeof req.headers.range === 'string' ? req.headers.range.trim() : '';

    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

    if (rangeHeader.startsWith('bytes=') && total > 0) {
      const [rawStart, rawEnd] = rangeHeader.slice('bytes='.length).split('-');
      const parsedStart = rawStart ? Number.parseInt(rawStart, 10) : 0;
      const parsedEnd = rawEnd ? Number.parseInt(rawEnd, 10) : total - 1;
      const start =
        Number.isFinite(parsedStart) && parsedStart >= 0 ? parsedStart : 0;
      const end =
        Number.isFinite(parsedEnd) && parsedEnd >= start
          ? Math.min(parsedEnd, total - 1)
          : total - 1;

      if (start < total) {
        const chunkSize = end - start + 1;
        res.status(HttpStatus.PARTIAL_CONTENT);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(chunkSize));
        const rangeStream = createReadStream(asset.filePath, { start, end });
        rangeStream.on('error', () => {
          if (!res.headersSent) {
            res.status(HttpStatus.NOT_FOUND).json({
              errorCode: 'MEDIA_ASSET_NOT_FOUND',
              message: 'Không thể đọc tệp media yêu cầu.',
            });
          } else {
            res.end();
          }
        });
        rangeStream.pipe(res);
        return;
      }
    }

    res.status(HttpStatus.OK);
    res.setHeader('Content-Length', String(total));
    const fullStream = createReadStream(asset.filePath);
    fullStream.on('error', () => {
      if (!res.headersSent) {
        res.status(HttpStatus.NOT_FOUND).json({
          errorCode: 'MEDIA_ASSET_NOT_FOUND',
          message: 'Không thể đọc tệp media yêu cầu.',
        });
      } else {
        res.end();
      }
    });
    fullStream.pipe(res);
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

  private resolveOptionalAuthenticatedUserId(req?: Request): number | null {
    if (!req || !req.headers || !this.jwtService || !this.configService) {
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
