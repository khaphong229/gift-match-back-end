import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Optional,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CreateMatchingSessionDto } from './modules/matching/dto/create-matching-session.dto';
import { FilterRecommendationsDto } from './modules/matching/dto/filter-recommendations.dto';
import { QueryMatchingSessionsDto } from './modules/matching/dto/query-matching-sessions.dto';
import { SaveRecommendationDto } from './modules/matching/dto/save-recommendation.dto';
import {
  GigiAiParsedResult,
  ParseAiIntentDto,
} from './modules/matching/dto/parse-ai-intent.dto';
import { ChatRecipientResolverService } from './modules/matching/services/chat-recipient-resolver.service';
import { MatchingService } from './modules/matching/services/matching.service';
import { GigiAiService } from './modules/matching/services/gigi-ai.service';
import {
  getMatchingOptions,
  MatchingOptionsResponse,
} from './modules/matching/utils/matching-presentation.util';

export { CreateMatchingSessionDto, ParseAiIntentDto };
export { MatchingHealthController } from './modules/health/matching-health.controller';

@ApiTags('Gift Matching & Saga (M04)')
@Controller({ path: 'matching', version: '1' })
export class MatchingController {
  constructor(
    @Optional()
    @Inject(MatchingService)
    private readonly matchingService?: MatchingService,
    @Optional()
    @Inject(GigiAiService)
    private readonly gigiAiService?: GigiAiService,
    @Optional()
    @Inject(ChatRecipientResolverService)
    private readonly chatRecipientResolver?: ChatRecipientResolverService,
  ) {}

  private requireMatchingService(): MatchingService {
    if (!this.matchingService) {
      throw new ServiceUnavailableException({
        errorCode: 'MATCHING_SERVICE_UNAVAILABLE',
        message: 'Dịch vụ gợi ý quà tạm thời chưa sẵn sàng.',
      });
    }
    return this.matchingService;
  }

  @Post('ai/parse-intent')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'GiGi AI: Bóc tách tiêu chí tìm quà từ ngôn ngữ tự nhiên, nhận diện & tự động tạo hồ sơ người nhận nếu mới',
  })
  async parseAiIntent(
    @Body() dto: ParseAiIntentDto,
    @Headers('x-user-id') xUserId?: string,
  ): Promise<GigiAiParsedResult> {
    const parser =
      this.gigiAiService ??
      new GigiAiService({
        get: () => undefined,
      } as never);
    const parsed = await parser.parseUserIntent(dto.message, {
      history: dto.history,
      currentCriteria: dto.currentCriteria,
      currentStep: dto.currentStep,
    });

    const result: GigiAiParsedResult = {
      ...parsed,
      extractedCriteria: { ...parsed.extractedCriteria },
    };

    const headerUid = xUserId ? Number(xUserId) : NaN;
    const effectiveUserId =
      Number.isInteger(headerUid) && headerUid > 0
        ? headerUid
        : dto.userId && Number.isInteger(dto.userId) && dto.userId > 0
          ? dto.userId
          : undefined;

    const existingRecipientId = dto.currentCriteria?.recipientId;
    const existingRel = dto.currentCriteria?.relationship?.toLowerCase();
    const extractedRel = result.extractedCriteria.relationship?.toLowerCase();
    const shouldPreserveExistingRecipient =
      Boolean(existingRecipientId) &&
      (!extractedRel || extractedRel === existingRel);

    if (shouldPreserveExistingRecipient) {
      result.extractedCriteria.recipientId = existingRecipientId;
    } else if (
      result.isGiftRelated &&
      effectiveUserId &&
      this.chatRecipientResolver
    ) {
      const resolution = await this.chatRecipientResolver.resolveFromCriteria({
        userId: effectiveUserId,
        criteria: result.extractedCriteria,
        autoCreate: dto.autoCreateRecipient ?? true,
        rawMessage: dto.message,
      });
      result.recipientResolution = resolution;
      if (resolution.recipientId) {
        result.extractedCriteria.recipientId = resolution.recipientId;
        if (resolution.recipient?.name) {
          result.extractedCriteria.recipientName = resolution.recipient.name;
        }
      }
    }

    return result;
  }

  @Post('sessions')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M04: Tạo phiên gợi ý quà 2 tầng (Luồng nhiều bước Saga: SVC-3 -> SVC-5 -> SVC-1 -> SVC-2, có hoàn tác khi lỗi)',
  })
  createMatchingSession(@Body() dto: CreateMatchingSessionDto) {
    return this.requireMatchingService().createSession(dto);
  }

  @Get('sessions')
  @ApiOperation({
    summary: 'M04: Xem lịch sử các phiên gợi ý quà của người dùng',
  })
  listSessions(
    @Query('userId') userIdParam?: string,
    @Query() queryDto?: QueryMatchingSessionsDto,
  ) {
    const q: QueryMatchingSessionsDto = queryDto ? { ...queryDto } : {};
    if (userIdParam && !q.userId) {
      q.userId = Number(userIdParam);
    }
    return this.requireMatchingService().listSessions(q);
  }

  @Get('options')
  @ApiOperation({
    summary:
      'M04: Lấy danh sách tùy chọn matching (quan hệ, dịp, sở thích, thông điệp, giới tính, ngân sách nhanh)',
  })
  getOptions(): MatchingOptionsResponse {
    return getMatchingOptions();
  }

  @Get('sessions/:id')
  @ApiOperation({ summary: 'M04: Xem chi tiết kết quả 1 phiên gợi ý quà' })
  getSession(@Param('id') id: string) {
    return this.requireMatchingService().getSession(id);
  }

  @Get('sessions/:id/recommendations')
  @ApiOperation({
    summary: 'M04: Lọc và sắp xếp lại kết quả gợi ý theo giá và mức độ phù hợp',
  })
  filterRecommendations(
    @Param('id') id: string,
    @Query() filterDto: FilterRecommendationsDto,
  ) {
    return this.requireMatchingService().filterRecommendations(id, filterDto);
  }

  @Post('saved-products')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'M04/M02: Lưu món quà được gợi ý vào hồ sơ người nhận',
  })
  saveRecommendation(@Body() body: SaveRecommendationDto) {
    return this.requireMatchingService().saveRecommendation(body);
  }

  @Delete('sessions/:id')
  @ApiOperation({ summary: 'M04: Xóa phiên gợi ý quà' })
  deleteSession(@Param('id') id: string) {
    return this.requireMatchingService().deleteSession(id);
  }
}
