import { Injectable } from '@nestjs/common';
import { MatchingRuleConfigEntity } from '../entities/matching-rule-config.entity';
import {
  computeVietnameseSemanticSimilarity,
  expandAvoidKeywords,
  expandOccasionSlugs,
  normalizeInterestSlugs,
  normalizeVietnameseText,
  resolveAgeGroup,
} from '../utils/matching-taxonomy.util';

export interface CandidateProduct {
  id: number;
  name: string;
  description?: string | null;
  price: number;
  originalPrice?: number | null;
  thumbnailUrl?: string;
  affiliateUrl?: string;
  customMeaningText?: string;
  tagSlugs: string[];
  meaningSlugs: string[];
  clickCount?: number;
  rating?: number;
  reviewCount?: number;
  vectorSimilarity?: number;
  targetGender?: 'MALE' | 'FEMALE' | 'UNISEX';
}

export interface RecipientProfileData {
  id: number;
  name: string;
  relationship?: string;
  interestSlugs?: string[];
  avoidSlugs?: string[];
  avoidNotes?: string;
  notes?: string;
  giftedProductIds?: number[];
  ageGroup?: string;
  estimatedAge?: number;
  gender?: string;
  relationshipStage?: string;
}

export interface MatchingCriteriaData {
  occasionSlug?: string;
  relationship: string;
  meaningSlugs?: string[];
  budgetMin: number;
  budgetMax: number;
  tone?: string;
  emotionalTone?: string;
  avoidSlugs?: string[];
  avoidNotes?: string;
  notes?: string;
  ageGroup?: string;
  estimatedAge?: number;
  closeness?: string;
  giftStyle?: string;
  conversationSummary?: string;
  daysUntilEvent?: number;
  gender?: string;
  relationshipStage?: string;
}

export interface ScoredRecommendation {
  productId: number;
  productName: string;
  price: number;
  originalPrice?: number | null;
  rating?: number;
  reviewCount?: number;
  primaryCategory?: string;
  thumbnailUrl: string | null;
  affiliateUrl: string | null;
  matchScore: number;
  tierMatched: number;
  scoreBreakdown: Record<string, number>;
  matchReasons: string[];
  meaningStatement: string;
  rankOrder: number;
  psychologicalRole?: 'safe' | 'unique' | 'premium';
  aiReason?: string;
  rerankSource?: 'gemini' | 'groq' | 'deterministic_stratified';
}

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
      (criteria.occasionSlug ?? '').includes('ky-niem') ||
      recipientNameLower.includes('nghỉ hưu');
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

    // Tầng 1: Lọc cứng (Hard Filter) loại bỏ điều cần tránh & các sản phẩm xung đột ngữ cảnh
    const eligible = candidates.filter((product) => {
      const pTags = (product.tagSlugs ?? []).map((t) => t.toLowerCase());
      const pNameLower = product.name.toLowerCase();
      const searchableNormalized = normalizeVietnameseText(
        `${product.name} ${product.description ?? ''}`,
      );

      // 1. Loại bỏ theo avoidSlugs (recipient + criteria) và avoidKeywords (trên tên + mô tả)
      if (pTags.some((t) => avoidSet.has(t))) {
        return false;
      }
      if (
        avoidKeywords.length > 0 &&
        avoidKeywords.some((kw) => searchableNormalized.includes(kw))
      ) {
        return false;
      }

      // 1c. Tone hard-filter: chặn tag không phù hợp với tone
      const toneHard = (
        criteria.tone ??
        criteria.emotionalTone ??
        ''
      ).toLowerCase();
      if (['formal', 'trang-trong', 'trang trọng'].includes(toneHard)) {
        if (pTags.includes('do-an-vat')) return false;
      }
      if (['romantic', 'lang-man', 'lãng mạn'].includes(toneHard)) {
        if (pTags.includes('do-cong-so') || pTags.includes('do-da'))
          return false;
      }

      // 2. Chặn sản phẩm mẹ & bé, vitamin bầu, cho con bú, lợi sữa, tã bỉm nếu người nhận không phải trẻ nhỏ / mẹ bầu
      if (!isChild && !wantsBabyExplicitly) {
        if (
          pTags.includes('me-va-be') ||
          /bầu|bú|lợi sữa|sơ sinh|tã|núm ti|hút sữa|trẻ nhỏ|sau sinh|trẻ sơ sinh|pregnacare/iu.test(
            pNameLower,
          )
        ) {
          return false;
        }
      }

      // 3. Chặn đồ chơi trẻ con, blind bag, kẹo mù cho đối tượng người lớn trang trọng (thầy cô, nghỉ hưu, sếp, đối tác)
      if (isFormalAdult) {
        if (
          /blind bag|túi mù|kẹo mù|đồ chơi trẻ em|xe đồ chơi|búp bê|bột ăn dặm/iu.test(
            pNameLower,
          ) ||
          (pTags.includes('me-va-be') && !wantsBabyExplicitly)
        ) {
          return false;
        }

        // Chặn đồ lãng mạn tình nhân / cặp đôi cho thầy cô, đối tác, phụ huynh
        if (/trái tim|cặp đôi|couple|tình nhân/iu.test(pNameLower)) {
          return false;
        }
      }

      // 4. Giới tính NỮ: Chặn 100% sản phẩm nam (bằng targetGender Enterprise + Regex phòng thủ kép)
      if (isExplicitFemale) {
        if (product.targetGender === 'MALE') {
          return false;
        }
        if (
          menProductRegex.test(pNameLower) &&
          !/(?:nam\s*nữ|cặp đôi|couple|unisex)/iu.test(pNameLower)
        ) {
          return false;
        }
      }

      // 5. Giới tính NAM: Chặn 100% sản phẩm nữ (bằng targetGender Enterprise + Regex phòng thủ kép)
      if (isExplicitMale) {
        if (product.targetGender === 'FEMALE') {
          return false;
        }
        const isFemaleCodedBeautyOrAccessory =
          (pTags.includes('my-pham') ||
            pTags.includes('khan-lua') ||
            pTags.includes('trang-suc')) &&
          /(?:son môi|son dưỡng|phấn má|má hồng|bông tai|khuyên tai|dây chuyền nữ|khăn lụa nữ|mặt nạ dưỡng da|kem chống nắng nữ|kẹp tóc)/iu.test(
            pNameLower,
          ) &&
          !/(?:nam|unisex)/iu.test(pNameLower);
        if (
          isFemaleCodedBeautyOrAccessory ||
          (womenProductRegex.test(pNameLower) &&
            !/(?:nam\s*nữ|cặp đôi|couple|unisex)/iu.test(pNameLower))
        ) {
          return false;
        }
      }

      // 6. Ngữ cảnh "Mới quen" (New Dating): Chặn đồ quá nhạy cảm / riêng tư (nội y, đồ ngủ sexy...)
      if (isNewDating) {
        if (
          /nội y|quần lót|đồ lót|váy ngủ|gợi cảm|sexy|áo ngực/iu.test(
            pNameLower,
          ) ||
          pTags.includes('noi-y')
        ) {
          return false;
        }
      }

      return true;
    });

    const scored = eligible.map((product) => {
      let score = 5.0;
      const reasons: string[] = [];
      const breakdown: Record<string, number> = { base: 5.0 };

      const pTags = (product.tagSlugs ?? []).map((t) => t.toLowerCase());
      const pMeanings = (product.meaningSlugs ?? []).map((m) =>
        m.toLowerCase(),
      );
      const pNameLower = product.name.toLowerCase();

      // Tone-based scoring adjustment
      const toneSlug = (
        criteria.tone ??
        criteria.emotionalTone ??
        ''
      ).toLowerCase();
      if (['formal', 'trang-trong', 'trang trọng'].includes(toneSlug)) {
        // formal: boost do-cong-so, thu-cong, tra-thao-moc; block do-an-vat
        if (
          pTags.some((t) =>
            ['do-cong-so', 'thu-cong', 'tra-thao-moc'].includes(t),
          )
        ) {
          score += 0.5;
          breakdown.toneBoost = (breakdown.toneBoost ?? 0) + 0.5;
          reasons.push('Phù hợp phong cách trang trọng');
        }
      } else if (['romantic', 'lang-man', 'lãng mạn'].includes(toneSlug)) {
        // romantic: boost nen-thom, trang-suc, my-pham
        if (
          pTags.some((t) => ['nen-thom', 'trang-suc', 'my-pham'].includes(t))
        ) {
          score += 1.0;
          breakdown.toneBoost = (breakdown.toneBoost ?? 0) + 1.0;
          reasons.push('Lãng mạn, ngọt ngào — rất phù hợp cho người yêu');
        }
      } else if (['healing', 'chua-lanh', 'chữa lành'].includes(toneSlug)) {
        // healing: boost nen-thom, tra-thao-moc, cham-soc-suc-khoe
        if (
          pTags.some((t) =>
            ['nen-thom', 'tra-thao-moc', 'cham-soc-suc-khoe'].includes(t),
          )
        ) {
          score += 0.8;
          breakdown.toneBoost = (breakdown.toneBoost ?? 0) + 0.8;
          reasons.push('Nhẹ nhàng, chữa lành — món quà an ủi đúng lúc');
        }
      } else if (['celebratory', 'chuc-mung', 'chúc mừng'].includes(toneSlug)) {
        // celebratory: boost thu-cong, do-gia-dung, do-cong-so
        if (
          pTags.some((t) =>
            ['thu-cong', 'do-gia-dung', 'do-cong-so'].includes(t),
          )
        ) {
          score += 0.5;
          breakdown.toneBoost = (breakdown.toneBoost ?? 0) + 0.5;
          reasons.push('Phù hợp dịp vui mừng, chúc mừng');
        }
      }

      // Xử lý ngữ cảnh "Mới quen" (New Dating) ở Tầng 2:
      if (isNewDating) {
        const safeTags = [
          'nen-thom',
          'tra-thao-moc',
          'phu-kien',
          'thu-cong',
          'do-gia-dung',
          'do-an-vat',
        ];
        if (
          pTags.some((t) => safeTags.includes(t)) ||
          /nến thơm|trà|ly sứ|bình giữ nhiệt|kẹp tóc|hoa sáp|hoa/iu.test(
            pNameLower,
          )
        ) {
          score += 1.5;
          breakdown.newDatingBoost = 1.5;
          reasons.push(
            'Quà tặng nhẹ nhàng, tinh tế và an toàn, rất phù hợp cho giai đoạn mới quen',
          );
        }
      }

      // Tầng 1: Khớp sở thích người nhận
      const matchedInterests = pTags.filter((t) => interestSet.has(t));
      if (matchedInterests.length > 0) {
        const added = Math.min(
          interestCap,
          matchedInterests.length * interestDelta,
        );
        score += added;
        breakdown.interest = added;
        reasons.push(
          `Khớp sở thích của ${recipient.name}: ${matchedInterests.join(', ')}`,
        );
      }

      // Tầng 2: Khớp dịp tặng (hỗ trợ dịp mở rộng như 20/11, Valentine, Tặng bất ngờ...)
      const isPrimaryOccasionMatched =
        Boolean(primaryOccasionSlug && pTags.includes(primaryOccasionSlug)) ||
        (isTeacher && pTags.includes('20-11')) ||
        (isRetirement &&
          (pTags.includes('ky-niem') || pTags.includes('20-11')));
      const isSecondaryOccasionMatched =
        !isPrimaryOccasionMatched &&
        secondaryOccasionSlugs.some((s) => pTags.includes(s));

      if (isPrimaryOccasionMatched) {
        score += 1.8;
        breakdown.occasion = 1.8;
        reasons.push(
          isTeacher || isRetirement
            ? 'Đặc biệt phù hợp cho dịp tri ân / kỷ niệm công tác'
            : `Rất phù hợp cho dịp ${criteria.occasionSlug}`,
        );
      } else if (isSecondaryOccasionMatched) {
        score += 1.1;
        breakdown.occasion = 1.1;
        reasons.push(`Phù hợp không khí dịp ${criteria.occasionSlug}`);
      }
      if (
        primaryOccasionSlug === 'tham-om' &&
        pTags.some((t) => ['cham-soc-suc-khoe', 'tra-thao-moc'].includes(t))
      ) {
        score += 0.9;
        breakdown.occasionCare = 0.9;
      }

      // Ưu tiên đặc biệt cho quà tặng Thầy cô / Kỷ niệm tri ân
      if (isTeacher || isRetirement) {
        if (
          pTags.includes('20-11') ||
          /thầy cô|tri ân|nhà giáo|lưu niệm/iu.test(pNameLower)
        ) {
          score += 3.0;
          breakdown.teacherBonus = 3.0;
          reasons.push('Thiết kế trang trọng tri ân thầy cô / kỷ niệm');
        }
      }

      // Tầng 2: Khớp vai trò / đối tượng
      const relSlugMap: Record<string, string[]> = {
        mother: ['me'],
        father: ['bo'],
        parent: ['me', 'bo'],
        lover: ['nguoi-yeu'],
        friend: ['ban-be'],
        colleague: ['dong-nghiep', 'do-cong-so'],
        boss: ['sep', 'do-cong-so'],
        partner: ['doi-tac', 'do-cong-so', 'thu-cong'],
        child: ['me-va-be', 'do-an-vat'],
      };
      const expectedRelTags =
        relSlugMap[relLower] ??
        (isTeacher ? ['20-11', 'sep', 'doi-tac', 'me', 'bo'] : []);
      const matchedRelTag = expectedRelTags.some((rt) => pTags.includes(rt));
      if (matchedRelTag) {
        score += 1.2;
        breakdown.relationship = 1.2;
        reasons.push(`Phù hợp với vị thế và phong cách của ${recipient.name}`);
      }

      // Tầng 2: Khớp ý nghĩa món quà
      const matchedMeanings = pMeanings.filter((m) => desiredMeanings.has(m));
      if (matchedMeanings.length > 0) {
        score += meaningDelta;
        breakdown.meaning = meaningDelta;
        reasons.push(
          `Truyền tải đúng thông điệp: ${matchedMeanings.join(', ')}`,
        );
      }

      // Tầng 2: Khớp ngân sách & Ưu tiên tiệm cận trần ngân sách (Sweet Spot: 65% - 98% budgetMax)
      const effectiveMin =
        criteria.budgetMin === criteria.budgetMax
          ? Math.max(50_000, Math.round(criteria.budgetMax * 0.7))
          : criteria.budgetMin;
      const effectiveMax =
        criteria.budgetMin === criteria.budgetMax
          ? Math.round(criteria.budgetMax * 1.15)
          : criteria.budgetMax;

      if (product.price >= effectiveMin && product.price <= effectiveMax) {
        let bScore = budgetDelta;
        const ratio = effectiveMax > 0 ? product.price / effectiveMax : 0.5;

        // Ưu tiên món quà có giá trị xứng tầm với trần ngân sách (65% - 98% của budgetMax)
        // Khi người dùng cho phép tới 1 triệu, ưu tiên các món 650k - 980k thay vì đồ quá rẻ
        if (ratio >= 0.65 && ratio <= 0.98) {
          bScore += proximityDelta;
          breakdown.budgetProximity = proximityDelta;
          reasons.push(
            `Tối ưu ngân sách: Mức giá ${product.price.toLocaleString('vi-VN')}đ xứng tầm và tận dụng tốt ngân sách của bạn`,
          );
        } else if (ratio >= 0.35 && ratio < 0.65) {
          bScore += 0.4;
          breakdown.budgetProximity = 0.4;
          reasons.push(
            `Nằm trong khoảng ngân sách vừa vặn (${product.price.toLocaleString('vi-VN')}đ)`,
          );
        } else {
          reasons.push(
            `Phương án tiết kiệm trong ngân sách (${product.price.toLocaleString('vi-VN')}đ)`,
          );
        }

        score += bScore;
        breakdown.budget = bScore;
      } else if (effectiveMin > 0 && product.price < effectiveMin) {
        const minPenalty =
          product.price < effectiveMin * 0.55
            ? -1.8
            : product.price < effectiveMin * 0.8
              ? -0.8
              : -0.3;
        score += minPenalty;
        breakdown.budgetMinPenalty = minPenalty;
      }

      // Tầng 2: Điểm phù hợp Nhóm tuổi (Age Affinity)
      if (resolvedAgeGroup) {
        let ageDelta = 0;
        if (resolvedAgeGroup === 'under_18') {
          if (
            pTags.some((t) => ['me-va-be', 'do-an-vat', 'phu-kien'].includes(t))
          ) {
            ageDelta += 0.9;
          } else if (
            pTags.some((t) =>
              ['tra-thao-moc', 'do-cong-so', 'but-ky'].includes(t),
            )
          ) {
            ageDelta -= 0.9;
          }
        } else if (resolvedAgeGroup === '18_25') {
          if (
            pTags.some((t) =>
              [
                'nen-thom',
                'my-pham',
                'thoi-trang',
                'phu-kien',
                'trang-suc',
                'do-an-vat',
              ].includes(t),
            )
          ) {
            ageDelta += 0.8;
          } else if (
            pTags.includes('cham-soc-suc-khoe') &&
            !interestSet.has('cham-soc-suc-khoe') &&
            /dầu gió|ngâm chân|đông y/iu.test(pNameLower)
          ) {
            ageDelta -= 0.8;
          }
        } else if (resolvedAgeGroup === '26_40') {
          if (
            pTags.some((t) =>
              [
                'nen-thom',
                'do-cong-so',
                'do-da',
                'my-pham',
                'trang-suc',
                'do-gia-dung',
                'tra-thao-moc',
              ].includes(t),
            )
          ) {
            ageDelta += 0.7;
          }
        } else if (
          resolvedAgeGroup === '41_60' ||
          resolvedAgeGroup === 'over_60'
        ) {
          if (
            pTags.some((t) =>
              [
                'cham-soc-suc-khoe',
                'tra-thao-moc',
                'khan-lua',
                'thu-cong',
                'do-gia-dung',
              ].includes(t),
            )
          ) {
            ageDelta += 0.9;
          } else if (
            pTags.includes('do-an-vat') &&
            !interestSet.has('do-an-vat')
          ) {
            ageDelta -= 0.7;
          }
        }
        if (ageDelta !== 0) {
          score += ageDelta;
          breakdown.ageAffinity = ageDelta;
          if (ageDelta > 0) {
            reasons.push('Phù hợp với độ tuổi và gu thẩm mỹ của người nhận');
          }
        }
      }

      // Tầng 2: Độ thân thiết (closeness) & Phong cách quà (giftStyle)
      let styleClosenessScore = 0;
      const isGiftPackReady =
        /hộp quà|set quà|combo quà|túi quà|có thiệp|cao cấp/iu.test(
          `${product.name} ${product.description ?? ''}`,
        );
      if (effectiveCloseness === 'formal' || isFormalAdult) {
        if (
          pTags.some((t) =>
            [
              'tra-thao-moc',
              'do-cong-so',
              'but-ky',
              'thu-cong',
              'do-da',
            ].includes(t),
          )
        ) {
          styleClosenessScore += 0.4;
        }
        if (isGiftPackReady) {
          styleClosenessScore += 0.3;
        }
      }
      if (
        effectiveGiftStyle === 'practical' &&
        pTags.some((t) =>
          ['do-gia-dung', 'do-cong-so', 'do-da', 'phu-kien'].includes(t),
        )
      ) {
        styleClosenessScore += 0.6;
      } else if (
        effectiveGiftStyle === 'sentimental' &&
        (pTags.some((t) => ['thu-cong', 'trang-suc', 'nen-thom'].includes(t)) ||
          Boolean(product.customMeaningText))
      ) {
        styleClosenessScore += 0.6;
      } else if (
        effectiveGiftStyle === 'self_care' &&
        pTags.some((t) =>
          ['cham-soc-suc-khoe', 'nen-thom', 'tra-thao-moc', 'my-pham'].includes(
            t,
          ),
        )
      ) {
        styleClosenessScore += 0.6;
      } else if (
        effectiveGiftStyle === 'luxury' &&
        (isGiftPackReady ||
          (effectiveMax > 0 && product.price >= effectiveMax * 0.7))
      ) {
        styleClosenessScore += 0.6;
      }
      if (styleClosenessScore > 0) {
        score += styleClosenessScore;
        breakdown.styleCloseness = Number(styleClosenessScore.toFixed(2));
      }

      // Tầng 2: Mức độ sẵn sàng tặng & gấp thời gian
      if (isGiftPackReady) {
        const readinessDelta =
          criteria.daysUntilEvent !== undefined && criteria.daysUntilEvent <= 2
            ? 0.55
            : 0.25;
        score += readinessDelta;
        breakdown.giftReadiness = readinessDelta;
      }

      // Tầng Hybrid Search: Khớp ngữ nghĩa vector hoặc tương đồng văn bản tiếng Việt
      const computedSemantic =
        product.vectorSimilarity !== undefined && product.vectorSimilarity > 0
          ? product.vectorSimilarity
          : computeVietnameseSemanticSimilarity(
              semanticQueryText,
              `${product.name} ${product.description ?? ''} ${product.customMeaningText ?? ''}`,
            );
      if (computedSemantic > 0) {
        const vScore = Number((computedSemantic * 1.5).toFixed(2));
        score += vScore;
        breakdown.vectorSimilarity = vScore;
        if (computedSemantic >= 0.15) {
          reasons.push('Khớp ngữ cảnh tìm kiếm mở rộng (Semantic Search)');
        }
      }

      // Tầng 2: Điểm đánh giá cao & độ tin cậy từ lượt đánh giá thật
      if (product.rating && product.rating >= 4.7) {
        const reviewConfidence =
          (product.reviewCount ?? 0) >= 20
            ? ratingDelta
            : Number((ratingDelta * 0.6).toFixed(2));
        score += reviewConfidence;
        breakdown.rating = reviewConfidence;
        reasons.push(
          `Sản phẩm được đánh giá ${product.rating.toFixed(1)}★ (${product.reviewCount ?? 0} đánh giá)`,
        );
      }

      // Trừ điểm nếu đã từng tặng trước đây
      if (giftedSet.has(product.id)) {
        score += duplicatePenalty; // duplicatePenalty là số âm
        breakdown.duplicatePenalty = duplicatePenalty;
        reasons.push('Lưu ý: Món quà này đã từng được tặng trong lịch sử');
      }

      // Fallback khi hồ sơ ít dữ liệu: gợi ý theo độ phổ biến & dịp tặng
      const isFallback = matchedInterests.length === 0;
      if (isFallback) {
        const popBonus =
          product.clickCount && product.clickCount > 100 ? 0.7 : 0.3;
        score += popBonus;
        breakdown.popularityBonus = popBonus;
        if (reasons.length === 0 || isProfileSparse) {
          reasons.unshift(
            `Sản phẩm phổ biến được nhiều người chọn cho dịp ${criteria.occasionSlug ?? 'đặc biệt'}`,
          );
        }
      }

      const finalScore = Number(
        Math.min(10.0, Math.max(1.0, score)).toFixed(1),
      );

      const primaryCategory =
        pTags.find(
          (t) =>
            ![
              'tet',
              'sinh-nhat',
              '20-10',
              '8-3',
              '20-11',
              'giang-sinh',
              'tan-gia',
              'ky-niem',
              'ky-hop-dong',
              'me',
              'bo',
              'nguoi-yeu',
              'ban-be',
              'dong-nghiep',
              'sep',
              'doi-tac',
              'tre-em',
            ].includes(t),
        ) ??
        pTags[0] ??
        'general';

      return {
        productId: product.id,
        productName: product.name,
        price: product.price,
        originalPrice: product.originalPrice ?? null,
        rating: product.rating ?? 4.8,
        reviewCount: product.reviewCount ?? 0,
        primaryCategory,
        thumbnailUrl: product.thumbnailUrl ?? null,
        affiliateUrl: product.affiliateUrl ?? null,
        rawScore: score,
        matchScore: finalScore,
        tierMatched: matchedInterests.length > 0 ? 1 : 2,
        scoreBreakdown: breakdown,
        matchReasons: reasons.slice(0, 4),
        meaningStatement:
          product.customMeaningText ??
          `Món quà ý nghĩa thể hiện sự thấu hiểu và chân thành dành cho ${recipient.name}.`,
        rankOrder: 1,
        clickCount: product.clickCount ?? 0,
        tags: pTags,
      };
    });

    // Đa dạng hóa danh mục gợi ý MMR (Maximal Marginal Relevance)
    // MMR Score = lambda * NormalizedScore - (1 - lambda) * CategorySimilarity
    const reranked = this.applyMmrReranking(scored, mmrLambda).slice(0, 15);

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
      affiliateUrl: item.affiliateUrl,
      matchScore: item.matchScore,
      tierMatched: item.tierMatched,
      scoreBreakdown: item.scoreBreakdown,
      matchReasons: item.matchReasons,
      meaningStatement: item.meaningStatement,
      rankOrder: idx + 1,
    }));
  }

  /**
   * Thuật toán MMR (Maximal Marginal Relevance) đa dạng hóa kết quả gợi ý quà
   * MMR Score = lambda * (rawScore / maxScore) - (1 - lambda) * max_sim(candidate, already_selected)
   */
  private applyMmrReranking<
    T extends { rawScore: number; tags: string[]; clickCount?: number },
  >(items: T[], lambda: number): T[] {
    if (items.length <= 1 || lambda >= 1.0) {
      items.sort((a, b) => {
        const rawDiff = b.rawScore - a.rawScore;
        if (Math.abs(rawDiff) > 0.01) return rawDiff;
        return (b.clickCount ?? 0) - (a.clickCount ?? 0);
      });
      return items;
    }

    const maxRaw = Math.max(...items.map((it) => it.rawScore), 1);
    const pool = [...items];
    const selected: T[] = [];

    // 1. Chọn ứng viên có rawScore cao nhất làm Top 1
    pool.sort((a, b) => {
      const rawDiff = b.rawScore - a.rawScore;
      if (Math.abs(rawDiff) > 0.01) return rawDiff;
      return (b.clickCount ?? 0) - (a.clickCount ?? 0);
    });
    const top1 = pool.shift();
    if (top1) {
      selected.push(top1);
    }

    // 2. Chọn các vị trí tiếp theo cân bằng giữa điểm phù hợp và độ khác biệt danh mục
    while (pool.length > 0) {
      let bestMmrScore = -Infinity;
      let bestIndex = 0;

      for (let i = 0; i < pool.length; i++) {
        const candidate = pool[i];
        const normScore = candidate.rawScore / maxRaw;

        // Tính độ tương đồng danh mục/tag lớn nhất với các món đã được chọn trước đó
        let maxSim = 0;
        for (const sel of selected) {
          const sim = this.calculateTagJaccard(candidate.tags, sel.tags);
          if (sim > maxSim) {
            maxSim = sim;
          }
        }

        const mmrScore = lambda * normScore - (1 - lambda) * maxSim;
        if (mmrScore > bestMmrScore) {
          bestMmrScore = mmrScore;
          bestIndex = i;
        }
      }

      selected.push(pool.splice(bestIndex, 1)[0]);
    }

    return selected;
  }

  private calculateTagJaccard(tagsA: string[], tagsB: string[]): number {
    if (!tagsA?.length || !tagsB?.length) return 0;
    const setA = new Set(tagsA);
    let intersection = 0;
    for (const t of tagsB) {
      if (setA.has(t)) intersection++;
    }
    const union = setA.size + tagsB.length - intersection;
    return union > 0 ? intersection / union : 0;
  }
}
