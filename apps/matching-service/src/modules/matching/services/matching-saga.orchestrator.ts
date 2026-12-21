import {
  GatewayTimeoutException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ResilientHttpService } from '@app/common';
import { MatchingConfig } from '../../../config/matching-config.type';
import { CreateMatchingSessionDto } from '../dto/create-matching-session.dto';
import { ChatRecipientResolution } from '../dto/parse-ai-intent.dto';
import { MatchingRuleConfigEntity } from '../entities/matching-rule-config.entity';
import { ChatRecipientResolverService } from './chat-recipient-resolver.service';
import { GigiRerankerService } from './gigi-reranker.service';
import {
  CandidateProduct,
  MatchingEngineService,
  RecipientProfileData,
  ScoredRecommendation,
} from './matching-engine.service';
import { expandAvoidKeywords } from '../utils/matching-taxonomy.util';

export interface SagaExecutionResult {
  recommendations: ScoredRecommendation[];
  walletTxRef?: string;
  resolvedRecipientId?: number | null;
  recipientResolution?: ChatRecipientResolution;
  telemetry?: Record<string, unknown>;
}

@Injectable()
export class MatchingSagaOrchestrator {
  private readonly logger = new Logger(MatchingSagaOrchestrator.name);

  constructor(
    private readonly resilientHttp: ResilientHttpService,
    private readonly matchingEngine: MatchingEngineService,
    private readonly configService: ConfigService<MatchingConfig, true>,
    @Optional()
    private readonly chatRecipientResolver?: ChatRecipientResolverService,
    @Optional()
    private readonly gigiReranker?: GigiRerankerService,
  ) {}

  async execute(
    dto: CreateMatchingSessionDto,
    sessionId: string,
    ruleConfigs?: MatchingRuleConfigEntity[],
    giftedProductIds?: number[],
  ): Promise<SagaExecutionResult> {
    const appConfig = this.configService.get('app', { infer: true });
    const billingUrl = appConfig.billingServiceUrl;
    const userUrl = appConfig.userServiceUrl;
    const catalogUrl = appConfig.catalogServiceUrl;

    let walletDeducted = false;
    let walletTxRef: string | undefined;
    const idempotencyKey = `saga-match-${sessionId}`;
    const billingInternalHeaders: Record<string, string> = {
      'x-internal-service-name': 'matching-service',
      ...(appConfig.billingInternalServiceToken
        ? { 'x-internal-service-token': appConfig.billingInternalServiceToken }
        : {}),
    };

    // Bước 1 của Saga: Trừ 10 Coin tại SVC-5 nếu bật useCoinBoost
    if (dto.useCoinBoost) {
      this.logger.log(
        `[Saga Step 1] Deducting 10 coins for user ${dto.userId}`,
      );
      try {
        const deductRes = await this.resilientHttp.request<{
          ledgerId: number;
          balanceAfter: number;
        }>({
          serviceName: 'billing-service',
          url: `${billingUrl}/api/v1/wallet/deduct`,
          method: 'POST',
          headers: billingInternalHeaders,
          body: {
            userId: dto.userId,
            amount: 10,
            reasonCode: 'MATCHING_DEDUCT',
            refId: sessionId,
            idempotencyKey,
          },
          timeoutMs: appConfig.httpTimeoutMs,
          maxRetries: 1,
        });

        walletDeducted = true;
        walletTxRef = String(deductRes.data.ledgerId);
      } catch (deductError: unknown) {
        if (deductError instanceof GatewayTimeoutException) {
          throw new ServiceUnavailableException({
            errorCode: 'MATCHING_SAGA_DEDUCT_TIMEOUT_PENDING',
            message:
              'Yêu cầu trừ Coin hết thời gian chờ nên chưa xác định kết quả. Phiên được giữ ở trạng thái PENDING để đối soát an toàn.',
            sessionId,
            sessionStatus: 'PENDING',
            compensationStatus: 'PENDING_RECONCILIATION',
            downstreamError: deductError.getResponse(),
          });
        }
        throw deductError;
      }
    }

    try {
      // Bước 2 của Saga: Lấy hồ sơ người nhận từ SVC-1 (User Service)
      this.logger.log(
        `[Saga Step 2] Fetching recipient profile #${dto.recipientId ?? 'ad-hoc'} from SVC-1`,
      );
      let recipient: RecipientProfileData;
      let resolvedRecipientId: number | null | undefined = dto.recipientId;
      let recipientResolution: ChatRecipientResolution | undefined;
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
        let resolvedProfile: RecipientProfileData | undefined;
        if (dto.autoCreateRecipient && this.chatRecipientResolver) {
          const normalizedGender = dto.gender?.toLowerCase();
          recipientResolution =
            await this.chatRecipientResolver.resolveFromCriteria({
              userId: dto.userId,
              autoCreate: true,
              criteria: {
                relationship: dto.relationship.toLowerCase(),
                recipientName: dto.recipientName,
                gender:
                  normalizedGender === 'male' || normalizedGender === 'female'
                    ? normalizedGender
                    : 'unknown',
                interestSlugs: dto.interestSlugs,
                budgetMin: dto.budgetMin,
                budgetMax: dto.budgetMax,
                occasion: dto.occasionSlug,
              },
            });

          if (
            recipientResolution.recipientId &&
            recipientResolution.recipient
          ) {
            const crmRec = recipientResolution.recipient;
            resolvedRecipientId = recipientResolution.recipientId;
            resolvedProfile = {
              id: crmRec.id,
              name: crmRec.name,
              relationship: crmRec.relationship,
              gender: crmRec.gender,
              interestSlugs: Array.from(
                new Set([
                  ...(crmRec.interestSlugs ?? []),
                  ...(dto.interestSlugs ?? []),
                ]),
              ),
              avoidSlugs: crmRec.avoidSlugs ?? [],
            };
            userServiceTelemetry = {
              status: recipientResolution.status,
              autoCreated: recipientResolution.autoCreated,
              recipientId: recipientResolution.recipientId,
            };
          }
        }

        if (resolvedProfile) {
          recipient = resolvedProfile;
        } else {
          // Tìm quà tự do (Ad-hoc) không qua hồ sơ CRM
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
            avoidSlugs: dto.avoidSlugs ?? [],
            avoidNotes: dto.avoidNotes,
            notes: dto.notes,
            ageGroup: dto.ageGroup,
            estimatedAge: dto.estimatedAge,
            gender: dto.gender ? dto.gender.toUpperCase() : undefined,
            relationshipStage: dto.relationshipStage
              ? dto.relationshipStage.toUpperCase()
              : undefined,
          };
          userServiceTelemetry = recipientResolution
            ? {
                status: 'AD_HOC_PROFILE',
                recipientResolutionStatus: recipientResolution.status,
              }
            : { status: 'AD_HOC_PROFILE' };
        }
      } else {
        try {
          const recipientRes =
            await this.resilientHttp.request<RecipientProfileData>({
              serviceName: 'user-service',
              url: `${userUrl}/api/v1/recipients/${dto.recipientId}`,
              method: 'GET',
              timeoutMs: appConfig.httpTimeoutMs,
              maxRetries: appConfig.httpMaxRetries,
            });
          recipient = (recipientRes.data as any)?.data ?? recipientRes.data;
          userServiceTelemetry = recipientRes.telemetry;

          const isSameRel =
            recipient.relationship?.toUpperCase() ===
            dto.relationship?.toUpperCase();

          if (!isSameRel && dto.relationship?.toUpperCase() !== 'OTHER') {
            recipient.name =
              dto.recipientName ??
              RELATIONSHIP_NAME_MAP[dto.relationship.toUpperCase()] ??
              dto.relationship;
            recipient.relationship = dto.relationship;
            recipient.interestSlugs = Array.from(
              new Set([
                ...(recipient.interestSlugs ?? []),
                ...(dto.interestSlugs && dto.interestSlugs.length > 0
                  ? dto.interestSlugs
                  : (DEFAULT_REL_INTERESTS[dto.relationship.toUpperCase()] ??
                    [])),
              ]),
            );
          } else {
            if (dto.recipientName) {
              recipient.name = dto.recipientName;
            }
            if (dto.interestSlugs && dto.interestSlugs.length > 0) {
              recipient.interestSlugs = Array.from(
                new Set([
                  ...(recipient.interestSlugs ?? []),
                  ...dto.interestSlugs,
                ]),
              );
            }
          }
          if (dto.avoidSlugs && dto.avoidSlugs.length > 0) {
            recipient.avoidSlugs = Array.from(
              new Set([...(recipient.avoidSlugs ?? []), ...dto.avoidSlugs]),
            );
          }
          if (dto.avoidNotes) {
            recipient.avoidNotes = [recipient.avoidNotes, dto.avoidNotes]
              .filter(Boolean)
              .join(', ');
          }
          if (dto.notes) {
            recipient.notes = [recipient.notes, dto.notes]
              .filter(Boolean)
              .join('. ');
          }
          if (dto.ageGroup) {
            recipient.ageGroup = dto.ageGroup;
          }
          if (dto.estimatedAge) {
            recipient.estimatedAge = dto.estimatedAge;
          }
          if (dto.gender) {
            recipient.gender = dto.gender.toUpperCase();
          }
          if (dto.relationshipStage) {
            recipient.relationshipStage = dto.relationshipStage.toUpperCase();
          }
        } catch (userErr) {
          this.logger.warn(
            `[Saga Step 2 Fallback] Recipient #${dto.recipientId} not found or SVC-1 unavailable: ${
              userErr instanceof Error ? userErr.message : String(userErr)
            }. Applying sparse profile fallback.`,
          );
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
            avoidSlugs: dto.avoidSlugs ?? [],
            avoidNotes: dto.avoidNotes,
            notes: dto.notes,
            ageGroup: dto.ageGroup,
            estimatedAge: dto.estimatedAge,
            gender: dto.gender ? dto.gender.toUpperCase() : undefined,
            relationshipStage: dto.relationshipStage
              ? dto.relationshipStage.toUpperCase()
              : undefined,
          };
          userServiceTelemetry = { status: 'FALLBACK_SPARSE_PROFILE' };
        }
      }

      if (
        (!recipient.interestSlugs || recipient.interestSlugs.length === 0) &&
        DEFAULT_REL_INTERESTS[dto.relationship.toUpperCase()]
      ) {
        recipient.interestSlugs =
          DEFAULT_REL_INTERESTS[dto.relationship.toUpperCase()];
      }

      if (giftedProductIds && giftedProductIds.length > 0) {
        recipient.giftedProductIds = Array.from(
          new Set([...(recipient.giftedProductIds ?? []), ...giftedProductIds]),
        );
      }

      const combinedAvoid = expandAvoidKeywords(
        [...(recipient.avoidSlugs ?? []), ...(dto.avoidSlugs ?? [])],
        [recipient.avoidNotes, dto.avoidNotes].filter(Boolean).join(', '),
        [recipient.notes, dto.notes].filter(Boolean).join('. '),
      );

      // Bước 3 của Saga: Lấy danh sách sản phẩm ứng viên từ SVC-2 (Catalog Service)
      this.logger.log(`[Saga Step 3] Fetching product candidates from SVC-2`);
      const candidatesRes = await this.resilientHttp.request<{
        items: CandidateProduct[];
      }>({
        serviceName: 'catalog-service',
        url: `${catalogUrl}/api/v1/internal/products/candidates`,
        method: 'POST',
        body: {
          budgetMin: dto.budgetMin,
          budgetMax: dto.budgetMax,
          avoidSlugs: combinedAvoid.avoidSlugs,
          avoidKeywords: combinedAvoid.avoidKeywords,
          gender: dto.gender ?? recipient.gender,
          targetGender: dto.gender ?? recipient.gender,
          simulateDelayMs: dto.simulateCatalogDelayMs,
          simulateFail: dto.simulateCatalogFailure,
        },
        timeoutMs: appConfig.httpTimeoutMs,
        maxRetries: Math.min(appConfig.httpMaxRetries, 1),
      });

      // Bước 4: Chấm điểm 2 tầng + Fallback bằng MatchingEngineService
      const candidateItems: CandidateProduct[] =
        (candidatesRes.data as any)?.items ??
        (candidatesRes.data as any)?.data?.items ??
        [];

      this.logger.log(
        `[Saga Step 4] Scoring ${candidateItems.length} candidate products`,
      );
      const scoredShortlist = this.matchingEngine.scoreAndRank(
        candidateItems,
        recipient,
        {
          occasionSlug: dto.occasionSlug,
          relationship: dto.relationship,
          meaningSlugs: dto.meaningSlugs,
          budgetMin: dto.budgetMin,
          budgetMax: dto.budgetMax,
          tone: dto.tone,
          avoidSlugs: combinedAvoid.avoidSlugs,
          avoidNotes: dto.avoidNotes,
          notes: dto.notes,
          ageGroup: dto.ageGroup ?? recipient.ageGroup,
          estimatedAge: dto.estimatedAge ?? recipient.estimatedAge,
          closeness: dto.closeness,
          giftStyle: dto.giftStyle,
          conversationSummary: dto.conversationSummary,
          daysUntilEvent: dto.daysUntilEvent,
          gender: dto.gender ?? recipient.gender,
          relationshipStage:
            dto.relationshipStage ?? recipient.relationshipStage,
        },
        ruleConfigs,
      );

      // Bước 5 (Tầng 3 Hybrid AI): Chỉ gọi LLM phân tích sâu & mở rộng tối đa 10 gợi ý khi dùng 10 xu (useCoinBoost)
      const isCoinBoost = Boolean(dto.useCoinBoost);
      const maxResults = isCoinBoost ? 10 : 5;
      const matchingMode = isCoinBoost
        ? 'COIN_BOOST_DEEP_AI'
        : 'FREE_RULE_BASED';
      const recommendations = this.gigiReranker
        ? await this.gigiReranker.rerankAndExplain(
            scoredShortlist,
            {
              recipientName: recipient.name,
              relationship: dto.relationship,
              occasionSlug: dto.occasionSlug,
              budgetMin: dto.budgetMin,
              budgetMax: dto.budgetMax,
              ageGroup: dto.ageGroup ?? recipient.ageGroup,
              gender: dto.gender ?? recipient.gender,
              interests: recipient.interestSlugs,
              avoidNotes: dto.avoidNotes ?? recipient.avoidNotes,
              notes: dto.notes ?? recipient.notes,
              conversationSummary: dto.conversationSummary,
              closeness: dto.closeness,
              giftStyle: dto.giftStyle,
            },
            {
              enableLlm: isCoinBoost,
              maxResults,
            },
          )
        : scoredShortlist.slice(0, maxResults);

      return {
        recommendations,
        walletTxRef,
        resolvedRecipientId,
        recipientResolution,
        telemetry: {
          matchingMode,
          userServiceTelemetry,
          catalogServiceTelemetry: candidatesRes.telemetry,
        },
      };
    } catch (error: unknown) {
      this.logger.error(
        `[Saga Mid-Failure] Downstream error occurred for session ${sessionId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      // KÍCH HOẠT BỒI HOÀN SAGA (COMPENSATION):
      // Nếu đã trừ coin, gọi SVC-5 để hoàn trả lại 10 Coin
      let compensationStatus = 'NOT_REQUIRED';
      if (walletDeducted) {
        try {
          await this.resilientHttp.request({
            serviceName: 'billing-service',
            url: `${billingUrl}/api/v1/wallet/refund`,
            method: 'POST',
            headers: billingInternalHeaders,
            body: {
              userId: dto.userId,
              amount: 10,
              refId: sessionId,
              idempotencyKey: `refund-${idempotencyKey}`,
            },
            timeoutMs: appConfig.httpTimeoutMs,
            maxRetries: 2,
          });
          compensationStatus = 'COMPENSATED_REFUNDED_10_COINS';
          this.logger.log(
            `[Saga Compensated] Successfully refunded 10 coins for session ${sessionId}`,
          );
        } catch (refundError) {
          compensationStatus = 'PENDING_COMPENSATION_RETRY';
          this.logger.error(
            `[Saga Compensation Failed] Could not refund coins for session ${sessionId}: ${
              refundError instanceof Error
                ? refundError.message
                : String(refundError)
            }`,
          );
        }
      }

      const errorReason =
        error instanceof Error ? error.message : 'DOWNSTREAM_FAILURE';
      const isPendingCompensation =
        compensationStatus === 'PENDING_COMPENSATION_RETRY';

      throw new ServiceUnavailableException({
        errorCode: isPendingCompensation
          ? 'MATCHING_SAGA_PENDING_COMPENSATION'
          : 'MATCHING_SAGA_FAILED_AND_COMPENSATED',
        message: isPendingCompensation
          ? 'Không thể hoàn tất phiên gợi ý và lệnh hoàn Coin đang chờ thử lại (PENDING_COMPENSATION).'
          : 'Không thể hoàn tất phiên gợi ý do service phụ thuộc gặp sự cố. Hệ thống đã tự động hoàn tác (Saga Compensation).',
        sessionId,
        sessionStatus: isPendingCompensation
          ? 'PENDING_COMPENSATION'
          : 'FAILED_COMPENSATED',
        compensationStatus,
        downstreamError:
          error instanceof ServiceUnavailableException
            ? error.getResponse()
            : errorReason,
      });
    }
  }
}
