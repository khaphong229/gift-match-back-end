import { Injectable } from '@nestjs/common';
import { MatchingRuleConfigEntity } from '../entities/matching-rule-config.entity';
import {
  expandAvoidKeywords,
  expandOccasionSlugs,
  normalizeInterestSlugs,
  resolveAgeGroup,
} from '../utils/matching-taxonomy.util';
import {
  CandidateProduct,
  EngineScoringContext,
  MatchingCriteriaData,
  RecipientProfileData,
  ScoredRecommendation,
} from './engine/matching-engine.types';
import { filterEligibleCandidates } from './engine/matching-hard-filter.util';
import { applyMmrReranking } from './engine/matching-mmr.util';
import { scoreCandidateProduct } from './engine/matching-soft-scorer.util';

export type {
  CandidateProduct,
  MatchingCriteriaData,
  RecipientProfileData,
  ScoredRecommendation,
} from './engine/matching-engine.types';

@Injectable()
export class MatchingEngineService {
  /**
   * Chấm điểm và xếp hạng danh sách sản phẩm ứng viên (2 tầng + Fallback)
   */
  scoreAndRank(
    candidates: CandidateProduct[],
    recipient: RecipientProfileData,
    criteria: MatchingCriteriaData,
    ruleConfigs?: MatchingRuleConfigEntity[],
  ): ScoredRecommendation[] {
    const ctx = this.buildScoringContext(recipient, criteria, ruleConfigs);

    // Tầng 1: Lọc cứng (Hard Filter) loại bỏ điều cần tránh & các sản phẩm xung đột ngữ cảnh
    const eligible = filterEligibleCandidates(candidates, ctx);

    // Tầng 2: Chấm điểm đa tiêu chí
    const scored = eligible.map((product) =>
      scoreCandidateProduct(product, ctx),
    );

    // Đa dạng hóa danh mục gợi ý MMR (Maximal Marginal Relevance)
    // MMR Score = lambda * NormalizedScore - (1 - lambda) * CategorySimilarity
    const reranked = applyMmrReranking(scored, ctx.mmrLambda).slice(0, 15);

    // Đánh số thứ hạng rankOrder
    return reranked.map((item, idx) => ({
      productId: item.productId,
      productName: item.productName,
      price: item.price,
      originalPrice: item.originalPrice,
      rating: item.rating,
      reviewCount: item.reviewCount,
      primaryCategory: item.primaryCategory,
      thumbnailUrl: item.thumbnailUrl,
      images: item.images,
      affiliateUrl: item.affiliateUrl,
      matchScore: item.matchScore,
      tierMatched: item.tierMatched,
      scoreBreakdown: item.scoreBreakdown,
      matchReasons: item.matchReasons,
      meaningStatement: item.meaningStatement,
      rankOrder: idx + 1,
    }));
  }

  private buildScoringContext(
    recipient: RecipientProfileData,
    criteria: MatchingCriteriaData,
    ruleConfigs?: MatchingRuleConfigEntity[],
  ): EngineScoringContext {
    const rulesMap = new Map<
      string,
      { delta: number; maxCap?: number | null }
    >();
    if (ruleConfigs) {
      for (const r of ruleConfigs) {
        if (r.isActive) {
          rulesMap.set(r.ruleCode, { delta: r.scoreDelta, maxCap: r.maxCap });
        }
      }
    }

    const interestDelta = rulesMap.get('INTEREST_MATCH')?.delta ?? 1.5;
    const interestCap = rulesMap.get('INTEREST_MATCH')?.maxCap ?? 3.0;
    const meaningDelta = rulesMap.get('MEANING_MATCH')?.delta ?? 1.2;
    const budgetDelta = rulesMap.get('BUDGET_FIT')?.delta ?? 0.8;
    const ratingDelta = rulesMap.get('RATING_BONUS')?.delta ?? 0.5;
    const duplicatePenalty =
      rulesMap.get('DUPLICATE_GIFT_PENALTY')?.delta ?? -2.5;
    const proximityDelta = rulesMap.get('BUDGET_PROXIMITY')?.delta ?? 1.0;
    const mmrRule = rulesMap.get('MMR_DIVERSITY');
    const isMmrActive = mmrRule !== undefined;
    const mmrLambda = isMmrActive
      ? Math.min(1.0, Math.max(0.1, mmrRule.delta))
      : 0.7;

    const normalizedInterests = normalizeInterestSlugs(recipient.interestSlugs);
    const interestSet = new Set(normalizedInterests);
    const combinedAvoid = expandAvoidKeywords(
      [...(recipient.avoidSlugs ?? []), ...(criteria.avoidSlugs ?? [])],
      [recipient.avoidNotes, criteria.avoidNotes].filter(Boolean).join(', '),
      [recipient.notes, criteria.notes].filter(Boolean).join('. '),
    );
    const avoidSet = new Set(combinedAvoid.avoidSlugs);
    const avoidKeywords = combinedAvoid.avoidKeywords;
    const resolvedAgeGroup = resolveAgeGroup(
      criteria.ageGroup ?? recipient.ageGroup,
      criteria.estimatedAge ?? recipient.estimatedAge,
    );
    const effectiveCloseness = (criteria.closeness ?? '').toLowerCase();
    const effectiveGiftStyle = (criteria.giftStyle ?? '').toLowerCase();
    const expandedOccasions = expandOccasionSlugs(criteria.occasionSlug);
    const primaryOccasionSlug = expandedOccasions[0] ?? '';
    const secondaryOccasionSlugs = expandedOccasions.slice(1);
    const semanticQueryText = [
      criteria.conversationSummary,
      criteria.notes,
      recipient.notes,
    ]
      .filter(Boolean)
      .join(' ');
    const desiredMeanings = new Set(
      (criteria.meaningSlugs ?? []).map((s) => s.toLowerCase()),
    );
    const giftedSet = new Set(recipient.giftedProductIds ?? []);
    const isProfileSparse = interestSet.size === 0;

    const recipientNameLower = (recipient.name ?? '').toLowerCase();
    const relLower = (
      criteria.relationship ??
      recipient.relationship ??
      ''
    ).toLowerCase();
    const isChild =
      relLower === 'child' ||
      recipientNameLower.includes('bé') ||
      recipientNameLower.includes('trẻ em') ||
      recipientNameLower.includes('con');
    const wantsBabyExplicitly = interestSet.has('me-va-be');
    const isTeacher =
      relLower === 'teacher' ||
      recipientNameLower.includes('cô') ||
      recipientNameLower.includes('thầy') ||
      recipientNameLower.includes('giáo viên');
    const isRetirement =
      (criteria.occasionSlug ?? '').includes('nghi-huu') ||
      ((criteria.occasionSlug ?? '').includes('ky-niem') &&
        (isTeacher || ['boss', 'partner', 'colleague'].includes(relLower))) ||
      recipientNameLower.includes('nghỉ hưu') ||
      /nghỉ hưu|về hưu|hết công tác/iu.test(criteria.conversationSummary ?? '');
    const isFormalAdult =
      isTeacher ||
      isRetirement ||
      relLower === 'boss' ||
      relLower === 'partner' ||
      relLower === 'colleague' ||
      relLower === 'father' ||
      relLower === 'mother' ||
      relLower === 'parent';

    const genderNorm = (
      criteria.gender ??
      recipient.gender ??
      ''
    ).toUpperCase();
    const isExplicitFemale =
      genderNorm === 'FEMALE' ||
      /(?<=^|[^\p{L}\p{N}])(cô|mẹ|má|bà|chị|em gái|bạn gái|vợ|bà xã|nữ)(?=[^\p{L}\p{N}]|$)/iu.test(
        recipientNameLower,
      );
    const isExplicitMale =
      genderNorm === 'MALE' ||
      /(?<=^|[^\p{L}\p{N}])(thầy|bố|ba|cha|ông|anh|bạn trai|chồng|ông xã|nam)(?=[^\p{L}\p{N}]|$)/iu.test(
        recipientNameLower,
      );

    const stageNorm = (
      criteria.relationshipStage ??
      recipient.relationshipStage ??
      ''
    ).toUpperCase();
    const isNewDating =
      stageNorm === 'NEW_DATING' ||
      /mới quen|mới yêu|mới hẹn hò|mới tìm hiểu|vừa quen|vừa yêu|crush/iu.test(
        recipientNameLower,
      ) ||
      /mới quen|mới yêu|mới hẹn hò|mới tìm hiểu|vừa quen|vừa yêu|crush/iu.test(
        criteria.occasionSlug ?? '',
      );

    const menProductRegex =
      /(?:cho|dành cho|thời trang|đồ|nhẫn|ví|áo|quần|giày|thắt lưng|nước hoa|mỹ phẩm|sữa rửa mặt|sữa tắm|lăn khử mùi|dao cạo râu|quần lót|quần sịp|cà vạt)\s+nam(?=[^\p{L}\p{N}]|$)|(?<!việt\s|hà\s|quảng\s|phương\s|miền\s)nam giới|for men|pour homme|bật lửa zippo/iu;
    const womenProductRegex =
      /(?:cho|dành cho|thời trang|đồ|nhẫn|lắc tay|lắc chân|vòng cổ|váy|đầm|son|nội y|quần lót|áo lót|áo ngực|túi xách|túi tote|kẹp tóc|băng đô|nước hoa)\s+nữ(?=[^\p{L}\p{N}]|$)|(?:đầm bầu|váy bầu|quần bầu|lợi sữa|hút sữa|tã bỉm|sau sinh|băng vệ sinh)/iu;

    return {
      interestDelta,
      interestCap,
      meaningDelta,
      budgetDelta,
      ratingDelta,
      duplicatePenalty,
      proximityDelta,
      mmrLambda,
      interestSet,
      avoidSet,
      avoidKeywords,
      resolvedAgeGroup,
      effectiveCloseness,
      effectiveGiftStyle,
      primaryOccasionSlug,
      secondaryOccasionSlugs,
      semanticQueryText,
      desiredMeanings,
      giftedSet,
      isProfileSparse,
      recipientNameLower,
      relLower,
      isChild,
      wantsBabyExplicitly,
      isTeacher,
      isRetirement,
      isFormalAdult,
      isExplicitFemale,
      isExplicitMale,
      isNewDating,
      menProductRegex,
      womenProductRegex,
      recipient,
      criteria,
    };
  }
}
