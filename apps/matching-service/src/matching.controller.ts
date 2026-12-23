import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Optional,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResilientHttpService } from '@app/common';
import { CreateMatchingSessionDto } from './modules/matching/dto/create-matching-session.dto';
import {
  FilterRecommendationsDto,
  RecommendationSortBy,
} from './modules/matching/dto/filter-recommendations.dto';
import { QueryMatchingSessionsDto } from './modules/matching/dto/query-matching-sessions.dto';
import { SaveRecommendationDto } from './modules/matching/dto/save-recommendation.dto';
import {
  GigiAiParsedResult,
  ParseAiIntentDto,
} from './modules/matching/dto/parse-ai-intent.dto';
import {
  CandidateProduct,
  MatchingEngineService,
  RecipientProfileData,
  ScoredRecommendation,
} from './modules/matching/services/matching-engine.service';
import { ChatRecipientResolverService } from './modules/matching/services/chat-recipient-resolver.service';
import { MatchingService } from './modules/matching/services/matching.service';
import { GigiAiService } from './modules/matching/services/gigi-ai.service';
import {
  enrichRecommendation,
  enrichSession,
  getMatchingOptions,
  MatchingOptionsResponse,
} from './modules/matching/utils/matching-presentation.util';

export { CreateMatchingSessionDto, ParseAiIntentDto };
export { MatchingHealthController } from './modules/health/matching-health.controller';

export interface MatchingRecommendationItem {
  productId: number;
  productName: string;
  price: number;
  thumbnailUrl?: string | null;
  affiliateUrl?: string | null;
  matchScore: number;
  tierMatched: number;
  matchReasons: string[];
  meaningStatement: string;
}

export interface MatchingSessionRecord {
  id: string;
  userId: number;
  recipientId?: number | null;
  relationship: string;
  occasionSlug: string;
  budgetMin: number;
  budgetMax: number;
  status:
    | 'PENDING'
    | 'COMPLETED'
    | 'FAILED_COMPENSATED'
    | 'PENDING_COMPENSATION';
  walletTxRef?: string;
  errorReason?: string;
  recommendations: MatchingRecommendationItem[];
  telemetry?: Record<string, unknown>;
  createdAt: string;
}

@ApiTags('Gift Matching & Saga (M04)')
@Controller({ path: 'matching', version: '1' })
export class MatchingController {
  private readonly matchingService?: MatchingService;
  private readonly resilientHttp?: ResilientHttpService;
  private readonly gigiAiService?: GigiAiService;
  private readonly chatRecipientResolver?: ChatRecipientResolverService;
  private readonly engine: MatchingEngineService = new MatchingEngineService();
  private readonly standaloneSessions: MatchingSessionRecord[] = [];
  private readonly standaloneSaved: Array<{
    id: number;
    userId: number;
    recipientId: number;
    sessionId?: string;
    productId: number;
    productName: string;
    price: number;
    matchScore: number;
    createdAt: string;
  }> = [];

  constructor(resilientHttp?: ResilientHttpService);
  constructor(
    matchingService?: MatchingService,
    resilientHttp?: ResilientHttpService,
    gigiAiService?: GigiAiService,
    chatRecipientResolver?: ChatRecipientResolverService,
  );
  constructor(
    @Optional()
    @Inject(MatchingService)
    serviceOrHttp?: MatchingService | ResilientHttpService,
    @Optional()
    @Inject(ResilientHttpService)
    httpService?: ResilientHttpService,
    @Optional()
    @Inject(GigiAiService)
    gigiAiService?: GigiAiService,
    @Optional()
    @Inject(ChatRecipientResolverService)
    chatRecipientResolver?: ChatRecipientResolverService,
  ) {
    if (
      serviceOrHttp &&
      'request' in (serviceOrHttp as unknown as Record<string, unknown>)
    ) {
      this.resilientHttp = serviceOrHttp as unknown as ResilientHttpService;
    } else if (serviceOrHttp) {
      this.matchingService = serviceOrHttp as unknown as MatchingService;
    }
    if (httpService) {
      this.resilientHttp = httpService;
    }
    if (gigiAiService) {
      this.gigiAiService = gigiAiService;
    }
    if (chatRecipientResolver) {
      this.chatRecipientResolver = chatRecipientResolver;
    }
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
      } as any);
    const parsed = await parser.parseUserIntent(dto.message, {
      history: dto.history,
      currentCriteria: dto.currentCriteria,
      currentStep: dto.currentStep,
    });

    // Clone shallow để tuyệt đối không làm biến đổi object nằm trong intentCache của GigiAiService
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
  async createMatchingSession(@Body() dto: CreateMatchingSessionDto) {
    // 1. Kiểm tra quy tắc nghiệp vụ 4xx (Rule #3)
    if (
      dto.budgetMax < 50000 ||
      dto.budgetMin < 0 ||
      dto.budgetMin > dto.budgetMax
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_BUDGET_RANGE',
        message:
          'Ngân sách tìm quà tối đa phải từ 50.000đ trở lên và ngân sách tối thiểu không được lớn hơn ngân sách tối đa.',
        budgetMin: dto.budgetMin,
        budgetMax: dto.budgetMax,
      });
    }

    // Nếu có MatchingService (môi trường runtime kết nối matching_db)
    if (this.matchingService) {
      return this.matchingService.createSession(dto);
    }

    // Standalone fallback: Dùng khi chạy unit test mà không khởi tạo DB
    const resilient = this.resilientHttp ?? new ResilientHttpService();
    const sessionId = `ms-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const session: MatchingSessionRecord = {
      id: sessionId,
      userId: dto.userId,
      recipientId: dto.recipientId,
      relationship: dto.relationship,
      occasionSlug: dto.occasionSlug ?? 'sinh-nhat',
      budgetMin: dto.budgetMin,
      budgetMax: dto.budgetMax,
      status: 'PENDING',
      recommendations: [],
      createdAt: new Date().toISOString(),
    };
    this.standaloneSessions.push(session);

    const userServiceUrl =
      process.env.USER_SERVICE_URL ?? 'http://localhost:3001';
    const catalogServiceUrl =
      process.env.CATALOG_SERVICE_URL ?? 'http://localhost:3002';
    const billingServiceUrl =
      process.env.BILLING_SERVICE_URL ?? 'http://localhost:3005';

    let walletDeducted = false;
    const idempotencyKey = `saga-match-${sessionId}`;
    const billingInternalToken =
      process.env.BILLING_INTERNAL_SERVICE_TOKEN?.trim() ||
      process.env.INTERNAL_SERVICE_TOKEN?.trim();
    const internalHeaders: Record<string, string> = {
      'x-internal-service-name': 'matching-service',
      ...(billingInternalToken
        ? { 'x-internal-service-token': billingInternalToken }
        : {}),
    };

    if (dto.useCoinBoost) {
      const deductRes = await resilient.request<{
        ledgerId: number;
        balanceAfter: number;
      }>({
        serviceName: 'billing-service',
        url: `${billingServiceUrl}/api/v1/wallet/deduct`,
        method: 'POST',
        headers: internalHeaders,
        body: {
          userId: dto.userId,
          amount: 10,
          reasonCode: 'MATCHING_DEDUCT',
          refId: sessionId,
          idempotencyKey,
        },
        timeoutMs: 2000,
        maxRetries: 1,
      });
      walletDeducted = true;
      session.walletTxRef = String(deductRes.data.ledgerId);
    }

    try {
      // Bước 2: Lấy thông tin người nhận
      let recipient: RecipientProfileData;
      let userServiceTelemetry: Record<string, unknown> | undefined;

      const RELATIONSHIP_NAME_MAP: Record<string, string> = {
        LOVER: 'Người yêu',
        MOTHER: 'Mẹ',
        FATHER: 'Bố',
        PARENT: 'Bố mẹ',
        FRIEND: 'Bạn bè',
        COLLEAGUE: 'Đồng nghiệp',
        BOSS: 'Sếp',
        PARTNER: 'Đối tác',
        CHILD: 'Bé yêu',
        OTHER: 'Người nhận',
      };

      const DEFAULT_REL_INTERESTS: Record<string, string[]> = {
        LOVER: ['my-pham', 'nen-thom', 'trang-suc', 'thoi-trang'],
        MOTHER: ['cham-soc-suc-khoe', 'tra-thao-moc', 'khan-lua'],
        FATHER: ['tra-thao-moc', 'cham-soc-suc-khoe', 'do-da'],
        BOSS: ['do-cong-so', 'do-da', 'but-ky', 'tra-thao-moc'],
        PARTNER: ['do-cong-so', 'tra-thao-moc', 'thu-cong'],
        FRIEND: ['do-an-vat', 'do-gia-dung', 'thoi-trang'],
        CHILD: ['me-va-be', 'do-an-vat'],
      };

      if (!dto.recipientId) {
        recipient = {
          id: 0,
          name:
            dto.recipientName ??
            RELATIONSHIP_NAME_MAP[dto.relationship.toUpperCase()] ??
            'Người nhận',
          relationship: dto.relationship,
          interestSlugs:
            dto.interestSlugs && dto.interestSlugs.length > 0
              ? dto.interestSlugs
              : (DEFAULT_REL_INTERESTS[dto.relationship.toUpperCase()] ?? []),
          avoidSlugs: [],
        };
        userServiceTelemetry = { status: 'AD_HOC_PROFILE' };
      } else {
        try {
          const recipientRes = await resilient.request<RecipientProfileData>({
            serviceName: 'user-service',
            url: `${userServiceUrl}/api/v1/recipients/${dto.recipientId}`,
            method: 'GET',
            timeoutMs: 2000,
            maxRetries: 2,
          });
          recipient = recipientRes.data;
          userServiceTelemetry = recipientRes.telemetry;

          const isSameRel =
            recipient.relationship?.toUpperCase() ===
            dto.relationship?.toUpperCase();

          if (!isSameRel || dto.recipientName) {
            recipient.name =
              dto.recipientName ??
              (isSameRel
                ? recipient.name
                : (RELATIONSHIP_NAME_MAP[dto.relationship.toUpperCase()] ??
                  dto.relationship));
            recipient.relationship = dto.relationship;
            recipient.interestSlugs =
              dto.interestSlugs && dto.interestSlugs.length > 0
                ? dto.interestSlugs
                : (DEFAULT_REL_INTERESTS[dto.relationship.toUpperCase()] ?? []);
          } else if (dto.interestSlugs && dto.interestSlugs.length > 0) {
            recipient.interestSlugs = Array.from(
              new Set([
                ...(recipient.interestSlugs ?? []),
                ...dto.interestSlugs,
              ]),
            );
          }
        } catch (err: unknown) {
          recipient = {
            id: dto.recipientId,
            name:
              dto.recipientName ??
              RELATIONSHIP_NAME_MAP[dto.relationship.toUpperCase()] ??
              'Người nhận',
            relationship: dto.relationship,
            interestSlugs:
              dto.interestSlugs && dto.interestSlugs.length > 0
                ? dto.interestSlugs
                : (DEFAULT_REL_INTERESTS[dto.relationship.toUpperCase()] ?? []),
            avoidSlugs: [],
          };
          userServiceTelemetry = {
            status: 'FALLBACK_SPARSE_PROFILE',
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }

      // Bước 3: Lấy danh sách sản phẩm ứng viên từ catalog
      const candidatesRes = await resilient.request<{
        items: CandidateProduct[];
      }>({
        serviceName: 'catalog-service',
        url: `${catalogServiceUrl}/api/v1/internal/products/candidates`,
        method: 'POST',
        body: {
          budgetMin: dto.budgetMin,
          budgetMax: dto.budgetMax,
          avoidSlugs: recipient.avoidSlugs,
          simulateDelayMs: dto.simulateCatalogDelayMs,
          simulateFail: dto.simulateCatalogFailure,
        },
        timeoutMs: Number(process.env.HTTP_TIMEOUT_MS ?? 2000),
        maxRetries: 1,
      });

      const candidateItems: CandidateProduct[] =
        (candidatesRes.data as any)?.items ??
        (candidatesRes.data as any)?.data?.items ??
        [];

      // Bước 4: Chấm điểm bằng MatchingEngineService
      const scored: ScoredRecommendation[] = this.engine.scoreAndRank(
        candidateItems,
        recipient,
        {
          occasionSlug: dto.occasionSlug,
          relationship: dto.relationship,
          meaningSlugs: dto.meaningSlugs,
          budgetMin: dto.budgetMin,
          budgetMax: dto.budgetMax,
        },
      );

      session.status = 'COMPLETED';
      session.recommendations = scored.map((s) => ({
        productId: s.productId,
        productName: s.productName,
        price: s.price,
        thumbnailUrl: s.thumbnailUrl,
        affiliateUrl: s.affiliateUrl,
        matchScore: s.matchScore,
        tierMatched: s.tierMatched,
        matchReasons: s.matchReasons,
        meaningStatement: s.meaningStatement,
      }));
      session.telemetry = {
        userServiceTelemetry,
        catalogServiceTelemetry: candidatesRes.telemetry,
      };

      return session;
    } catch (error: unknown) {
      let compensationStatus = 'NOT_REQUIRED';
      if (walletDeducted) {
        try {
          await resilient.request({
            serviceName: 'billing-service',
            url: `${billingServiceUrl}/api/v1/wallet/refund`,
            method: 'POST',
            headers: internalHeaders,
            body: {
              userId: dto.userId,
              amount: 10,
              refId: sessionId,
              idempotencyKey: `refund-${idempotencyKey}`,
            },
            timeoutMs: 2000,
            maxRetries: 2,
          });
          compensationStatus = 'COMPENSATED_REFUNDED_10_COINS';
        } catch {
          compensationStatus = 'PENDING_COMPENSATION_RETRY';
        }
      }

      const isPendingCompensation =
        compensationStatus === 'PENDING_COMPENSATION_RETRY';
      session.status = isPendingCompensation
        ? 'PENDING_COMPENSATION'
        : 'FAILED_COMPENSATED';
      session.errorReason =
        error instanceof Error ? error.message : 'DOWNSTREAM_FAILURE';

      throw new ServiceUnavailableException({
        errorCode: isPendingCompensation
          ? 'MATCHING_SAGA_PENDING_COMPENSATION'
          : 'MATCHING_SAGA_FAILED_AND_COMPENSATED',
        message: isPendingCompensation
          ? 'Không thể hoàn tất phiên gợi ý và lệnh hoàn Coin đang chờ thử lại (PENDING_COMPENSATION).'
          : 'Không thể hoàn tất phiên gợi ý do service phụ thuộc gặp sự cố. Hệ thống đã tự động hoàn tác (Saga Compensation).',
        sessionId: session.id,
        sessionStatus: session.status,
        compensationStatus,
        downstreamError:
          error instanceof ServiceUnavailableException
            ? error.getResponse()
            : session.errorReason,
      });
    }
  }

  listSessions(userIdParam: string): MatchingSessionRecord[];
  listSessions(
    userIdParam?: string,
    queryDto?: QueryMatchingSessionsDto,
  ): Promise<unknown> | MatchingSessionRecord[];
  @Get('sessions')
  @ApiOperation({
    summary: 'M04: Xem lịch sử các phiên gợi ý quà của người dùng',
  })
  listSessions(
    @Query('userId') userIdParam?: string,
    @Query() queryDto?: QueryMatchingSessionsDto,
  ): Promise<unknown> | MatchingSessionRecord[] {
    if (this.matchingService) {
      const q: QueryMatchingSessionsDto = queryDto ? { ...queryDto } : {};
      if (userIdParam && !q.userId) {
        q.userId = Number(userIdParam);
      }
      return this.matchingService.listSessions(q);
    }

    const uid =
      userIdParam ??
      (queryDto && typeof queryDto === 'object' && queryDto.userId
        ? String(queryDto.userId)
        : typeof queryDto === 'string'
          ? queryDto
          : undefined);

    if (!uid) return this.standaloneSessions;
    return this.standaloneSessions.filter((s) => s.userId === Number(uid));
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
    if (this.matchingService) {
      return this.matchingService.getSession(id);
    }
    const found = this.standaloneSessions.find((s) => s.id === id);
    if (!found) {
      throw new NotFoundException({
        errorCode: 'MATCHING_SESSION_NOT_FOUND',
        message: `Không tìm thấy phiên gợi ý '${id}'`,
      });
    }
    return enrichSession(found);
  }

  @Get('sessions/:id/recommendations')
  @ApiOperation({
    summary: 'M04: Lọc và sắp xếp lại kết quả gợi ý theo giá và mức độ phù hợp',
  })
  filterRecommendations(
    @Param('id') id: string,
    @Query() filterDto: FilterRecommendationsDto,
  ) {
    if (this.matchingService) {
      return this.matchingService.filterRecommendations(id, filterDto);
    }

    const session = this.standaloneSessions.find((s) => s.id === id);
    if (!session) {
      throw new NotFoundException({
        errorCode: 'MATCHING_SESSION_NOT_FOUND',
        message: `Không tìm thấy phiên gợi ý '${id}'`,
      });
    }

    let recs = [...session.recommendations];
    if (filterDto?.minPrice !== undefined) {
      recs = recs.filter((r) => r.price >= filterDto.minPrice!);
    }
    if (filterDto?.maxPrice !== undefined) {
      recs = recs.filter((r) => r.price <= filterDto.maxPrice!);
    }
    if (filterDto?.tier !== undefined) {
      recs = recs.filter((r) => r.tierMatched === filterDto.tier);
    }

    if (filterDto?.sortBy === RecommendationSortBy.PRICE_ASC) {
      recs.sort((a, b) => a.price - b.price);
    } else if (filterDto?.sortBy === RecommendationSortBy.PRICE_DESC) {
      recs.sort((a, b) => b.price - a.price);
    } else {
      recs.sort((a, b) => b.matchScore - a.matchScore);
    }
    return recs.map((r) => enrichRecommendation(r));
  }

  @Post('saved-products')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'M04/M02: Lưu món quà được gợi ý vào hồ sơ người nhận',
  })
  saveRecommendation(@Body() body: SaveRecommendationDto) {
    if (this.matchingService) {
      return this.matchingService.saveRecommendation(body);
    }

    const record = {
      id: this.standaloneSaved.length + 1,
      userId: body.userId,
      recipientId: body.recipientId,
      sessionId: body.sessionId,
      productId: body.productId,
      productName: body.productName,
      price: body.price,
      matchScore: body.matchScore ?? 0,
      createdAt: new Date().toISOString(),
    };
    this.standaloneSaved.push(record);
    return record;
  }

  @Delete('sessions/:id')
  @ApiOperation({ summary: 'M04: Xóa phiên gợi ý quà' })
  deleteSession(@Param('id') id: string) {
    if (this.matchingService) {
      return this.matchingService.deleteSession(id);
    }

    const idx = this.standaloneSessions.findIndex((s) => s.id === id);
    if (idx === -1) {
      throw new NotFoundException({
        errorCode: 'MATCHING_SESSION_NOT_FOUND',
        message: `Không tìm thấy phiên gợi ý '${id}'`,
      });
    }
    const [removed] = this.standaloneSessions.splice(idx, 1);
    return { deleted: true, id: removed.id };
  }
}
