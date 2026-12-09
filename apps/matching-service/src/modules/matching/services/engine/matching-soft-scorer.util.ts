import {
  computeVietnameseSemanticSimilarity,
  resolvePrimaryCategorySlug,
} from '../../utils/matching-taxonomy.util';
import {
  CandidateProduct,
  EngineScoringContext,
  InternalScoredCandidate,
} from './matching-engine.types';

/**
 * Tầng 2: Chấm điểm đa tiêu chí (sở thích, dịp, ngân sách, độ tuổi, thân thiết, vector hybrid).
 */
export function scoreCandidateProduct(
  product: CandidateProduct,
  ctx: EngineScoringContext,
): InternalScoredCandidate {
  const {
    interestDelta,
    interestCap,
    meaningDelta,
    budgetDelta,
    ratingDelta,
    duplicatePenalty,
    proximityDelta,
    interestSet,
    resolvedAgeGroup,
    effectiveCloseness,
    effectiveGiftStyle,
    primaryOccasionSlug,
    secondaryOccasionSlugs,
    semanticQueryText,
    desiredMeanings,
    giftedSet,
    isProfileSparse,
    relLower,
    isTeacher,
    isRetirement,
    isFormalAdult,
    isNewDating,
    recipient,
    criteria,
  } = ctx;

  let score = 5.0;
  const reasons: string[] = [];
  const breakdown: Record<string, number> = { base: 5.0 };

  const pTags = (product.tagSlugs ?? []).map((t) => t.toLowerCase());
  const pMeanings = (product.meaningSlugs ?? []).map((m) => m.toLowerCase());
  const pNameLower = product.name.toLowerCase();

  // Tone-based scoring adjustment
  const toneSlug = (
    criteria.tone ??
    criteria.emotionalTone ??
    ''
  ).toLowerCase();
  if (['formal', 'trang-trong', 'trang trọng'].includes(toneSlug)) {
    // formal: boost do-cong-so, thu-cong, tra-thao-moc + nhóm trang trọng mở rộng; block do-an-vat
    if (
      pTags.some((t) =>
        [
          'do-cong-so',
          'thu-cong',
          'tra-thao-moc',
          'sach-van-phong-pham',
          'gio-qua-trai-cay',
          'dac-san-vung-mien',
          'dong-ho',
        ].includes(t),
      )
    ) {
      score += 0.5;
      breakdown.toneBoost = (breakdown.toneBoost ?? 0) + 0.5;
      reasons.push('Phù hợp phong cách trang trọng');
    }
  } else if (['romantic', 'lang-man', 'lãng mạn'].includes(toneSlug)) {
    // romantic: boost nen-thom, trang-suc, my-pham, nuoc-hoa, socola-banh-ngot
    if (
      pTags.some((t) =>
        [
          'nen-thom',
          'trang-suc',
          'my-pham',
          'nuoc-hoa',
          'socola-banh-ngot',
        ].includes(t),
      )
    ) {
      score += 1.0;
      breakdown.toneBoost = (breakdown.toneBoost ?? 0) + 1.0;
      reasons.push('Lãng mạn, ngọt ngào — rất phù hợp cho người yêu');
    }
  } else if (['healing', 'chua-lanh', 'chữa lành'].includes(toneSlug)) {
    // healing: boost nen-thom, tra-thao-moc, cham-soc-suc-khoe, cay-canh-decor
    if (
      pTags.some((t) =>
        [
          'nen-thom',
          'tra-thao-moc',
          'cham-soc-suc-khoe',
          'cay-canh-decor',
        ].includes(t),
      )
    ) {
      score += 0.8;
      breakdown.toneBoost = (breakdown.toneBoost ?? 0) + 0.8;
      reasons.push('Nhẹ nhàng, chữa lành — món quà an ủi đúng lúc');
    }
  } else if (['celebratory', 'chuc-mung', 'chúc mừng'].includes(toneSlug)) {
    // celebratory: boost thu-cong, do-gia-dung, do-cong-so + nhóm chúc mừng mở rộng
    if (
      pTags.some((t) =>
        [
          'thu-cong',
          'do-gia-dung',
          'do-cong-so',
          'gio-qua-trai-cay',
          'cay-canh-decor',
          'cong-nghe',
          'socola-banh-ngot',
        ].includes(t),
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
      'sach-van-phong-pham',
      'cay-canh-decor',
      'socola-banh-ngot',
      'do-choi-boardgame',
    ];
    if (
      pTags.some((t) => safeTags.includes(t)) ||
      /nến thơm|trà|ly sứ|bình giữ nhiệt|kẹp tóc|hoa sáp|hoa/iu.test(pNameLower)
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
    (isRetirement && (pTags.includes('ky-niem') || pTags.includes('20-11')));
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
    pTags.some((t) =>
      ['cham-soc-suc-khoe', 'tra-thao-moc', 'gio-qua-trai-cay'].includes(t),
    )
  ) {
    score += 0.9;
    breakdown.occasionCare = 0.9;
  }

  // Ưu tiên đặc biệt cho quà tặng Thầy cô / Kỷ niệm tri ân
  if (isTeacher || isRetirement) {
    if (
      pTags.includes('20-11') ||
      pTags.includes('thay-co') ||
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
    child: ['me-va-be', 'tre-em', 'do-choi-boardgame', 'do-an-vat'],
  };
  const expectedRelTags =
    relSlugMap[relLower] ??
    (isTeacher ? ['thay-co', '20-11', 'sep', 'doi-tac', 'me', 'bo'] : []);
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
    reasons.push(`Truyền tải đúng thông điệp: ${matchedMeanings.join(', ')}`);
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
        pTags.some((t) =>
          [
            'me-va-be',
            'do-an-vat',
            'phu-kien',
            'do-choi-boardgame',
            'sach-van-phong-pham',
            'socola-banh-ngot',
          ].includes(t),
        )
      ) {
        ageDelta += 0.9;
      } else if (
        pTags.some((t) => ['tra-thao-moc', 'do-cong-so', 'but-ky'].includes(t))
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
            'cong-nghe',
            'nuoc-hoa',
            'do-choi-boardgame',
            'socola-banh-ngot',
            'cay-canh-decor',
            'sach-van-phong-pham',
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
            'cong-nghe',
            'dong-ho',
            'nuoc-hoa',
            'cay-canh-decor',
            'the-thao-du-lich',
            'sach-van-phong-pham',
          ].includes(t),
        )
      ) {
        ageDelta += 0.7;
      }
    } else if (resolvedAgeGroup === '41_60' || resolvedAgeGroup === 'over_60') {
      if (
        pTags.some((t) =>
          [
            'cham-soc-suc-khoe',
            'tra-thao-moc',
            'khan-lua',
            'thu-cong',
            'do-gia-dung',
            'gio-qua-trai-cay',
            'dac-san-vung-mien',
          ].includes(t),
        )
      ) {
        ageDelta += 0.9;
      } else if (pTags.includes('do-an-vat') && !interestSet.has('do-an-vat')) {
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
          'gio-qua-trai-cay',
          'dac-san-vung-mien',
          'sach-van-phong-pham',
          'dong-ho',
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
      [
        'do-gia-dung',
        'do-cong-so',
        'do-da',
        'phu-kien',
        'cong-nghe',
        'dong-ho',
        'the-thao-du-lich',
        'sach-van-phong-pham',
      ].includes(t),
    )
  ) {
    styleClosenessScore += 0.6;
  } else if (
    effectiveGiftStyle === 'sentimental' &&
    (pTags.some((t) =>
      [
        'thu-cong',
        'trang-suc',
        'nen-thom',
        'cay-canh-decor',
        'socola-banh-ngot',
      ].includes(t),
    ) ||
      Boolean(product.customMeaningText))
  ) {
    styleClosenessScore += 0.6;
  } else if (
    effectiveGiftStyle === 'self_care' &&
    pTags.some((t) =>
      [
        'cham-soc-suc-khoe',
        'nen-thom',
        'tra-thao-moc',
        'my-pham',
        'nuoc-hoa',
        'gio-qua-trai-cay',
      ].includes(t),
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
    const popBonus = product.clickCount && product.clickCount > 100 ? 0.7 : 0.3;
    score += popBonus;
    breakdown.popularityBonus = popBonus;
    if (reasons.length === 0 || isProfileSparse) {
      reasons.unshift(
        `Sản phẩm phổ biến được nhiều người chọn cho dịp ${criteria.occasionSlug ?? 'đặc biệt'}`,
      );
    }
  }

  const finalScore = Number(Math.min(10.0, Math.max(1.0, score)).toFixed(1));

  const primaryCategory = resolvePrimaryCategorySlug(pTags);

  return {
    productId: product.id,
    productName: product.name,
    price: product.price,
    originalPrice: product.originalPrice ?? null,
    rating: product.rating ?? 4.8,
    reviewCount: product.reviewCount ?? 0,
    primaryCategory,
    thumbnailUrl: product.thumbnailUrl ?? null,
    images:
      Array.isArray(product.images) && product.images.length > 0
        ? product.images
        : product.thumbnailUrl
          ? [product.thumbnailUrl]
          : [],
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
}
