import {
  BadRequestException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateMatchingSessionDto } from '../dto/create-matching-session.dto';
import {
  FilterRecommendationsDto,
  RecommendationSortBy,
} from '../dto/filter-recommendations.dto';
import { QueryMatchingSessionsDto } from '../dto/query-matching-sessions.dto';
import { SaveRecommendationDto } from '../dto/save-recommendation.dto';
import { MatchingRecommendationEntity } from '../entities/matching-recommendation.entity';
import { MatchingRuleConfigEntity } from '../entities/matching-rule-config.entity';
import { MatchingSessionEntity } from '../entities/matching-session.entity';
import { RecipientSavedProductEntity } from '../entities/recipient-saved-product.entity';
import {
  enrichRecommendation,
  enrichSession,
} from '../utils/matching-presentation.util';
import { MatchingSagaOrchestrator } from './matching-saga.orchestrator';

@Injectable()
export class MatchingService {
  constructor(
    @InjectRepository(MatchingSessionEntity)
    private readonly sessionRepo: Repository<MatchingSessionEntity>,
    @InjectRepository(MatchingRecommendationEntity)
    private readonly recommendationRepo: Repository<MatchingRecommendationEntity>,
    @InjectRepository(MatchingRuleConfigEntity)
    private readonly ruleConfigRepo: Repository<MatchingRuleConfigEntity>,
    @InjectRepository(RecipientSavedProductEntity)
    private readonly savedProductRepo: Repository<RecipientSavedProductEntity>,
    private readonly sagaOrchestrator: MatchingSagaOrchestrator,
  ) {}

  /**
   * M04: Tạo phiên gợi ý quà 2 tầng (Luồng Saga nhiều bước qua 4 service)
   */
  async createSession(
    dto: CreateMatchingSessionDto,
  ): Promise<MatchingSessionEntity> {
    // 1. Kiểm tra quy tắc nghiệp vụ 4xx (M04.3)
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

    // 2. Khởi tạo phiên ở trạng thái PENDING lưu vào matching_db
    const session = this.sessionRepo.create({
      userId: dto.userId,
      recipientId: dto.recipientId,
      recipientName: dto.recipientName?.trim() || null,
      notes: dto.notes?.trim() || null,
      relationship: dto.relationship,
      occasionSlug: dto.occasionSlug ?? 'sinh-nhat',
      meaningSlugs: dto.meaningSlugs ?? [],
      budgetMin: dto.budgetMin,
      budgetMax: dto.budgetMax,
      status: 'PENDING',
    });
    const savedSession = await this.sessionRepo.save(session);

    // Lấy cấu hình trọng số tính điểm từ matching_db nếu có
    const rules = await this.ruleConfigRepo.find({ where: { isActive: true } });

    // Lấy lịch sử sản phẩm đã lưu/tặng cho người nhận để tránh gợi ý trùng
    let giftedProductIds: number[] = [];
    if (typeof this.savedProductRepo?.find === 'function') {
      try {
        const savedRecords = await this.savedProductRepo.find({
          where: {
            userId: dto.userId,
            ...(dto.recipientId ? { recipientId: dto.recipientId } : {}),
          },
          select: ['productId'],
        });
        giftedProductIds = savedRecords.map((r) => r.productId);
      } catch {
        giftedProductIds = [];
      }
    }

    try {
      // 3. Thực thi Saga phân tán qua MatchingSagaOrchestrator
      const sagaResult = await this.sagaOrchestrator.execute(
        dto,
        savedSession.id,
        rules,
        giftedProductIds,
      );

      // 4. Lưu danh sách món quà gợi ý vào matching_recommendation
      const recommendationEntities = sagaResult.recommendations.map((rec) =>
        this.recommendationRepo.create({
          sessionId: savedSession.id,
          productId: rec.productId,
          productName: rec.productName,
          price: rec.price,
          thumbnailUrl: rec.thumbnailUrl,
          affiliateUrl: rec.affiliateUrl,
          matchScore: rec.matchScore,
          tierMatched: rec.tierMatched,
          scoreBreakdown: rec.scoreBreakdown,
          matchReasons: rec.matchReasons,
          meaningStatement:
            (rec.aiReason?.trim() || rec.meaningStatement?.trim() || '').slice(
              0,
              300,
            ) || null,
          rankOrder: rec.rankOrder,
        }),
      );
      await this.recommendationRepo.save(recommendationEntities);

      // Gắn metadata Tầng 3 & thông tin chất lượng thật lên response (không làm vỡ schema DB)
      const enrichedRecommendations = recommendationEntities.map(
        (entity, index) => {
          const source = sagaResult.recommendations[index];
          return Object.assign(entity, {
            rating: source?.rating,
            reviewCount: source?.reviewCount,
            originalPrice: source?.originalPrice,
            primaryCategory: source?.primaryCategory,
            psychologicalRole: source?.psychologicalRole,
            aiReason: source?.aiReason,
            rerankSource: source?.rerankSource,
          });
        },
      );

      // 5. Cập nhật phiên thành COMPLETED (đồng bộ recipientId/recipientName nếu được tự động tạo/nhận diện)
      if (!savedSession.recipientId && sagaResult.resolvedRecipientId) {
        savedSession.recipientId = sagaResult.resolvedRecipientId;
      }
      if (
        !savedSession.recipientName &&
        sagaResult.recipientResolution?.recipient?.name
      ) {
        savedSession.recipientName =
          sagaResult.recipientResolution.recipient.name;
      }
      savedSession.status = 'COMPLETED';
      savedSession.walletTxRef = sagaResult.walletTxRef ?? null;
      await this.sessionRepo.save(savedSession);

      savedSession.recommendations = enrichedRecommendations;
      return enrichSession(savedSession);
    } catch (error: unknown) {
      const responsePayload =
        error instanceof HttpException ? error.getResponse() : null;
      const reportedStatus =
        typeof responsePayload === 'object' &&
        responsePayload !== null &&
        'sessionStatus' in responsePayload
          ? (responsePayload as { sessionStatus?: unknown }).sessionStatus
          : undefined;

      if (reportedStatus === 'PENDING_COMPENSATION') {
        savedSession.status = 'PENDING_COMPENSATION';
      } else if (reportedStatus === 'PENDING') {
        savedSession.status = 'PENDING';
      } else {
        savedSession.status = 'FAILED_COMPENSATED';
      }

      savedSession.errorReason =
        error instanceof Error ? error.message : 'DOWNSTREAM_FAILURE';
      await this.sessionRepo.save(savedSession);

      throw error;
    }
  }

  /**
   * M04: Xem lịch sử phiên gợi ý của người dùng
   */
  async listSessions(query: QueryMatchingSessionsDto): Promise<{
    items: MatchingSessionEntity[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const qb = this.sessionRepo
      .createQueryBuilder('session')
      .leftJoinAndSelect('session.recommendations', 'recommendations')
      .orderBy('session.createdAt', 'DESC')
      .addOrderBy('recommendations.rankOrder', 'ASC')
      .skip(skip)
      .take(limit);

    if (query.userId) {
      qb.andWhere('session.userId = :userId', { userId: query.userId });
    }
    if (query.status) {
      qb.andWhere('session.status = :status', { status: query.status });
    }

    const [items, total] = await qb.getManyAndCount();
    return {
      items: items.map((s) => enrichSession(s)),
      total,
      page,
      limit,
    };
  }

  /**
   * M04: Xem chi tiết 1 phiên gợi ý
   */
  async getSession(id: string): Promise<MatchingSessionEntity> {
    const session = await this.sessionRepo.findOne({
      where: { id },
      relations: { recommendations: true },
      order: {
        recommendations: {
          rankOrder: 'ASC',
        },
      },
    });

    if (!session) {
      throw new NotFoundException({
        errorCode: 'MATCHING_SESSION_NOT_FOUND',
        message: `Không tìm thấy phiên gợi ý '${id}'`,
      });
    }

    return enrichSession(session);
  }

  /**
   * M04: Lọc và sắp xếp lại kết quả gợi ý (theo giá, mức độ phù hợp)
   */
  async filterRecommendations(
    sessionId: string,
    filterDto: FilterRecommendationsDto,
  ): Promise<{
    items: Array<
      MatchingRecommendationEntity & {
        matchReasons: string[];
        reasonSummary: string | null;
      }
    >;
    total: number;
  }> {
    // Đảm bảo phiên tồn tại
    await this.getSession(sessionId);

    const qb = this.recommendationRepo
      .createQueryBuilder('rec')
      .where('rec.sessionId = :sessionId', { sessionId });

    if (filterDto.minPrice !== undefined) {
      qb.andWhere('rec.price >= :minPrice', { minPrice: filterDto.minPrice });
    }
    if (filterDto.maxPrice !== undefined) {
      qb.andWhere('rec.price <= :maxPrice', { maxPrice: filterDto.maxPrice });
    }
    if (filterDto.tier !== undefined) {
      qb.andWhere('rec.tierMatched = :tier', { tier: filterDto.tier });
    }

    switch (filterDto.sortBy) {
      case RecommendationSortBy.PRICE_ASC:
        qb.orderBy('rec.price', 'ASC');
        break;
      case RecommendationSortBy.PRICE_DESC:
        qb.orderBy('rec.price', 'DESC');
        break;
      case RecommendationSortBy.SCORE_DESC:
      default:
        qb.orderBy('rec.matchScore', 'DESC').addOrderBy('rec.rankOrder', 'ASC');
        break;
    }

    const recs = await qb.getMany();
    const items = recs.map((r) => enrichRecommendation(r));
    return { items, total: items.length };
  }

  /**
   * M04: Lưu món quà được gợi ý vào hồ sơ người nhận
   */
  async saveRecommendation(
    dto: SaveRecommendationDto,
  ): Promise<RecipientSavedProductEntity> {
    const saved = this.savedProductRepo.create({
      userId: dto.userId,
      recipientId: dto.recipientId,
      sessionId: dto.sessionId ?? null,
      productId: dto.productId,
      productName: dto.productName,
      price: dto.price,
      matchScore: dto.matchScore ?? null,
    });
    const result = await this.savedProductRepo.save(saved);

    // Cập nhật cờ isSavedToProfile = true trên recommendation nếu có
    if (dto.recommendationId) {
      await this.recommendationRepo.update(
        { id: dto.recommendationId },
        { isSavedToProfile: true },
      );
    } else if (dto.sessionId && dto.productId) {
      await this.recommendationRepo.update(
        { sessionId: dto.sessionId, productId: dto.productId },
        { isSavedToProfile: true },
      );
    }

    return result;
  }

  /**
   * M04: Xóa phiên gợi ý quà
   */
  async deleteSession(id: string): Promise<{ deleted: boolean; id: string }> {
    const session = await this.sessionRepo.findOne({ where: { id } });
    if (!session) {
      throw new NotFoundException({
        errorCode: 'MATCHING_SESSION_NOT_FOUND',
        message: `Không tìm thấy phiên gợi ý '${id}'`,
      });
    }

    await this.sessionRepo.remove(session);
    return { deleted: true, id };
  }
}
