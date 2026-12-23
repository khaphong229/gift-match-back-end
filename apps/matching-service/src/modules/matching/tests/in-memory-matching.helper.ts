import { ConfigService } from '@nestjs/config';
import { ResilientHttpService } from '@app/common';
import { Repository } from 'typeorm';
import { MatchingConfig } from '../../../config/matching-config.type';
import { MatchingRecommendationEntity } from '../entities/matching-recommendation.entity';
import { MatchingRuleConfigEntity } from '../entities/matching-rule-config.entity';
import { MatchingSessionEntity } from '../entities/matching-session.entity';
import { RecipientSavedProductEntity } from '../entities/recipient-saved-product.entity';
import { MatchingEngineService } from '../services/matching-engine.service';
import { MatchingSagaOrchestrator } from '../services/matching-saga.orchestrator';
import { MatchingService } from '../services/matching.service';

type SortOrder = 'ASC' | 'DESC';

export function createInMemoryMatchingService(
  resilientHttp: ResilientHttpService,
): MatchingService {
  const sessions: MatchingSessionEntity[] = [];
  const recommendations: MatchingRecommendationEntity[] = [];
  const savedProducts: RecipientSavedProductEntity[] = [];
  let sessionSeq = 1;
  let recSeq = 1;
  let savedSeq = 1;

  const sessionRepo = {
    create: (data: Partial<MatchingSessionEntity>): MatchingSessionEntity => {
      const entity = new MatchingSessionEntity();
      Object.assign(entity, data);
      entity.id = data.id ?? `sess-${sessionSeq++}`;
      entity.recipientId = data.recipientId ?? null;
      entity.recipientName = data.recipientName ?? null;
      entity.notes = data.notes ?? null;
      entity.occasionSlug = data.occasionSlug ?? null;
      entity.meaningSlugs = data.meaningSlugs ?? [];
      entity.walletTxRef = data.walletTxRef ?? null;
      entity.errorReason = data.errorReason ?? null;
      entity.recommendations = [];
      entity.createdAt = data.createdAt ?? new Date();
      entity.updatedAt = data.updatedAt ?? new Date();
      return entity;
    },
    save: (entity: MatchingSessionEntity): Promise<MatchingSessionEntity> => {
      entity.updatedAt = new Date();
      const idx = sessions.findIndex((s) => s.id === entity.id);
      if (idx >= 0) {
        sessions[idx] = entity;
      } else {
        sessions.push(entity);
      }
      return Promise.resolve(entity);
    },
    findOne: (opts: {
      where?: { id?: string };
    }): Promise<MatchingSessionEntity | null> => {
      const found = sessions.find((s) => s.id === opts.where?.id);
      if (!found) {
        return Promise.resolve(null);
      }
      const sessionRecs = recommendations
        .filter((r) => r.sessionId === found.id)
        .sort((a, b) => a.rankOrder - b.rankOrder);
      return Promise.resolve(
        Object.assign(found, { recommendations: sessionRecs }),
      );
    },
    remove: (entity: MatchingSessionEntity): Promise<MatchingSessionEntity> => {
      const idx = sessions.findIndex((s) => s.id === entity.id);
      if (idx >= 0) {
        sessions.splice(idx, 1);
      }
      return Promise.resolve(entity);
    },
    createQueryBuilder: () => {
      let filterUserId: number | undefined;
      let filterStatus: string | undefined;
      let skipCount = 0;
      let takeCount = 20;

      const qb = {
        leftJoinAndSelect: () => qb,
        orderBy: () => qb,
        addOrderBy: () => qb,
        skip: (n: number) => {
          skipCount = n;
          return qb;
        },
        take: (n: number) => {
          takeCount = n;
          return qb;
        },
        andWhere: (clause: string, params?: Record<string, unknown>) => {
          if (clause.includes('session.userId') && params?.userId) {
            filterUserId = Number(params.userId);
          }
          if (clause.includes('session.status') && params?.status) {
            filterStatus = String(params.status);
          }
          return qb;
        },
        getManyAndCount: (): Promise<[MatchingSessionEntity[], number]> => {
          const filtered = sessions
            .filter((s) =>
              filterUserId !== undefined ? s.userId === filterUserId : true,
            )
            .filter((s) =>
              filterStatus !== undefined ? s.status === filterStatus : true,
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .map((s) =>
              Object.assign(s, {
                recommendations: recommendations
                  .filter((r) => r.sessionId === s.id)
                  .sort((a, b) => a.rankOrder - b.rankOrder),
              }),
            );
          const pageItems = filtered.slice(skipCount, skipCount + takeCount);
          return Promise.resolve([pageItems, filtered.length]);
        },
      };
      return qb;
    },
  } as unknown as Repository<MatchingSessionEntity>;

  const recommendationRepo = {
    create: (
      data: Partial<MatchingRecommendationEntity>,
    ): MatchingRecommendationEntity => {
      const entity = new MatchingRecommendationEntity();
      Object.assign(entity, data);
      entity.id = data.id ?? recSeq++;
      entity.thumbnailUrl = data.thumbnailUrl ?? null;
      entity.affiliateUrl = data.affiliateUrl ?? null;
      entity.meaningStatement = data.meaningStatement ?? null;
      entity.isSavedToProfile = data.isSavedToProfile ?? false;
      entity.scoreBreakdown = data.scoreBreakdown ?? {};
      entity.matchReasons = data.matchReasons ?? [];
      entity.createdAt = data.createdAt ?? new Date();
      return entity;
    },
    save: (
      items: MatchingRecommendationEntity | MatchingRecommendationEntity[],
    ) => {
      const list = Array.isArray(items) ? items : [items];
      for (const item of list) {
        const idx = recommendations.findIndex((r) => r.id === item.id);
        if (idx >= 0) {
          recommendations[idx] = item;
        } else {
          recommendations.push(item);
        }
      }
      return Promise.resolve(items);
    },
    update: (
      where: { id?: number; sessionId?: string; productId?: number },
      patch: Partial<MatchingRecommendationEntity>,
    ) => {
      for (const rec of recommendations) {
        const matchId = where.id !== undefined && rec.id === where.id;
        const matchPair =
          where.sessionId !== undefined &&
          where.productId !== undefined &&
          rec.sessionId === where.sessionId &&
          rec.productId === where.productId;
        if (matchId || matchPair) {
          Object.assign(rec, patch);
        }
      }
      return Promise.resolve({ affected: 1 });
    },
    createQueryBuilder: () => {
      let filterSessionId: string | undefined;
      let minPrice: number | undefined;
      let maxPrice: number | undefined;
      let tier: number | undefined;
      let sortField: 'price' | 'matchScore' = 'matchScore';
      let sortDir: SortOrder = 'DESC';

      const qb = {
        where: (clause: string, params?: Record<string, unknown>) => {
          if (clause.includes('rec.sessionId') && params?.sessionId) {
            filterSessionId = String(params.sessionId);
          }
          return qb;
        },
        andWhere: (clause: string, params?: Record<string, unknown>) => {
          if (clause.includes('minPrice') && params?.minPrice !== undefined) {
            minPrice = Number(params.minPrice);
          }
          if (clause.includes('maxPrice') && params?.maxPrice !== undefined) {
            maxPrice = Number(params.maxPrice);
          }
          if (clause.includes('tier') && params?.tier !== undefined) {
            tier = Number(params.tier);
          }
          return qb;
        },
        orderBy: (field: string, dir: SortOrder = 'ASC') => {
          sortField = field.includes('price') ? 'price' : 'matchScore';
          sortDir = dir;
          return qb;
        },
        addOrderBy: () => qb,
        getMany: (): Promise<MatchingRecommendationEntity[]> => {
          const filtered = recommendations
            .filter((r) =>
              filterSessionId !== undefined
                ? r.sessionId === filterSessionId
                : true,
            )
            .filter((r) =>
              minPrice !== undefined ? r.price >= minPrice : true,
            )
            .filter((r) =>
              maxPrice !== undefined ? r.price <= maxPrice : true,
            )
            .filter((r) => (tier !== undefined ? r.tierMatched === tier : true))
            .sort((a, b) => {
              const av = sortField === 'price' ? a.price : a.matchScore;
              const bv = sortField === 'price' ? b.price : b.matchScore;
              return sortDir === 'ASC' ? av - bv : bv - av;
            });
          return Promise.resolve(filtered);
        },
      };
      return qb;
    },
  } as unknown as Repository<MatchingRecommendationEntity>;

  const ruleConfigRepo = {
    find: () => Promise.resolve([]),
  } as unknown as Repository<MatchingRuleConfigEntity>;

  const savedProductRepo = {
    find: () => Promise.resolve([]),
    create: (data: Partial<RecipientSavedProductEntity>) => {
      const entity = new RecipientSavedProductEntity();
      Object.assign(entity, data);
      entity.id = data.id ?? savedSeq++;
      entity.createdAt = new Date();
      return entity;
    },
    save: (entity: RecipientSavedProductEntity) => {
      savedProducts.push(entity);
      return Promise.resolve(entity);
    },
  } as unknown as Repository<RecipientSavedProductEntity>;

  const configService = {
    get: () => ({
      userServiceUrl: 'http://localhost:3001',
      catalogServiceUrl: 'http://localhost:3002',
      billingServiceUrl: 'http://localhost:3005',
      billingInternalServiceToken: 'test-internal-token',
      httpTimeoutMs: 2000,
    }),
  } as unknown as ConfigService<MatchingConfig, true>;

  const sagaOrchestrator = new MatchingSagaOrchestrator(
    resilientHttp,
    new MatchingEngineService(),
    configService,
  );

  return new MatchingService(
    sessionRepo,
    recommendationRepo,
    ruleConfigRepo,
    savedProductRepo,
    sagaOrchestrator,
  );
}
