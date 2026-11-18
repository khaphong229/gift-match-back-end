import { Injectable } from '@nestjs/common';
import { MatchingRuleConfigEntity } from '../entities/matching-rule-config.entity';

export interface CandidateProduct {
  id: number;
  name: string;
  price: number;
  thumbnailUrl?: string;
  affiliateUrl?: string;
  customMeaningText?: string;
  tagSlugs: string[];
  meaningSlugs: string[];
  clickCount?: number;
  rating?: number;
  reviewCount?: number;
}

export interface RecipientProfileData {
  id: number;
  name: string;
  relationship?: string;
  interestSlugs?: string[];
  avoidSlugs?: string[];
  giftedProductIds?: number[];
  ageGroup?: string;
  gender?: string;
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
}

export interface ScoredRecommendation {
  productId: number;
  productName: string;
  price: number;
  thumbnailUrl: string | null;
  affiliateUrl: string | null;
  matchScore: number;
  tierMatched: number;
  scoreBreakdown: Record<string, number>;
  matchReasons: string[];
  meaningStatement: string;
  rankOrder: number;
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

    const interestSet = new Set(
      (recipient.interestSlugs ?? []).map((s) => s.toLowerCase()),
    );
    const avoidSet = new Set(
      (recipient.avoidSlugs ?? []).map((s) => s.toLowerCase()),
    );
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

    const isExplicitFemale =
      recipient.gender === 'FEMALE' ||
      /(?<=^|[^\p{L}\p{N}])(cô|mẹ|má|bà|chị|em gái|bạn gái|vợ|bà xã)(?=[^\p{L}\p{N}]|$)/iu.test(
        recipientNameLower,
      );
    const isExplicitMale =
      recipient.gender === 'MALE' ||
      /(?<=^|[^\p{L}\p{N}])(thầy|bố|ba|cha|ông|anh|bạn trai|chồng|ông xã)(?=[^\p{L}\p{N}]|$)/iu.test(
        recipientNameLower,
      );
    const menProductRegex =
      /(?:cho|dành cho|thời trang|đồ|nhẫn|ví|áo|quần|giày|thắt lưng)\s+nam(?=[^\p{L}\p{N}]|$)|(?<!việt\s|hà\s|quảng\s|phương\s|miền\s)nam giới/iu;
    const womenProductRegex =
      /(?:cho|dành cho|thời trang|đồ|nhẫn|lắc tay|váy|đầm|son|nội y)\s+nữ(?=[^\p{L}\p{N}]|$)/iu;

    // Tầng 1: Lọc cứng (Hard Filter) loại bỏ điều cần tránh & các sản phẩm xung đột ngữ cảnh
    const eligible = candidates.filter((product) => {
      const pTags = (product.tagSlugs ?? []).map((t) => t.toLowerCase());
      const pNameLower = product.name.toLowerCase();

      // 1. Loại bỏ theo avoidSlugs (recipient)
      if (pTags.some((t) => avoidSet.has(t))) {
        return false;
      }

      // 1b. Loại bỏ theo avoidSlugs từ criteria (AI-extracted)
      const criteriaAvoidSet = new Set(
        (criteria.avoidSlugs ?? []).map((s) => s.toLowerCase()),
      );
      if (
        criteriaAvoidSet.size > 0 &&
        pTags.some((t) => criteriaAvoidSet.has(t))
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

      // 4. Giới tính: Người nhận là nữ thì không gợi ý sản phẩm chỉ dành riêng cho nam (ví nam, nhẫn nam...)
      if (
        isExplicitFemale &&
        menProductRegex.test(pNameLower) &&
        !/nữ/iu.test(pNameLower)
      ) {
        return false;
      }

      // 5. Giới tính: Người nhận là nam thì không gợi ý sản phẩm chỉ dành riêng cho nữ (váy đầm, lắc tay nữ, son môi...)
      if (
        isExplicitMale &&
        womenProductRegex.test(pNameLower) &&
        !/nam/iu.test(pNameLower)
      ) {
        return false;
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

      // Tầng 2: Khớp dịp tặng
      const occSlug = (criteria.occasionSlug ?? '').toLowerCase();
      const isOccasionMatched =
        Boolean(occSlug && pTags.includes(occSlug)) ||
        (isTeacher && pTags.includes('20-11')) ||
        (isRetirement &&
          (pTags.includes('ky-niem') || pTags.includes('20-11')));

      if (isOccasionMatched) {
        score += 1.8;
        breakdown.occasion = 1.8;
        reasons.push(
          isTeacher || isRetirement
            ? 'Đặc biệt phù hợp cho dịp tri ân / kỷ niệm công tác'
            : `Rất phù hợp cho dịp ${criteria.occasionSlug}`,
        );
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
          bScore += 1.0;
          breakdown.budgetProximity = 1.0;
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
      }

      // Tầng 2: Điểm đánh giá cao (nếu có)
      if (product.rating && product.rating >= 4.8) {
        score += ratingDelta;
        breakdown.rating = ratingDelta;
        reasons.push(
          `Sản phẩm được đánh giá xuất sắc ${product.rating.toFixed(1)} sao`,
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

      return {
        productId: product.id,
        productName: product.name,
        price: product.price,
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
      };
    });

    // Sắp xếp: Điểm thô cao nhất trước; nếu bằng điểm thì ưu tiên độ phổ biến clickCount
    scored.sort((a, b) => {
      const rawDiff = b.rawScore - a.rawScore;
      if (Math.abs(rawDiff) > 0.01) return rawDiff;
      return (b.clickCount ?? 0) - (a.clickCount ?? 0);
    });

    // Đánh số thứ hạng rankOrder
    return scored.map((item, idx) => ({
      productId: item.productId,
      productName: item.productName,
      price: item.price,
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
}
