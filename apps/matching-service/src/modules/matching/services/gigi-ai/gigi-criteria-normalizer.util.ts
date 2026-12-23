import {
  GigiConversationContext,
  GigiConversationStep,
  GigiCurrentCriteriaContext,
  GigiExtractedCriteria,
} from '../../dto/parse-ai-intent.dto';
import {
  INTEREST_TAG_MAP,
  MEANING_TAG_MAP,
  OCCASION_MAP,
  PLACEHOLDER_TEXT_VALUES,
  RELATIONSHIP_MAP,
} from './gigi-ai.constants';

function isPlaceholderText(value?: string | null): boolean {
  if (!value) {
    return true;
  }
  const normalized = value.trim().toLowerCase();
  return !normalized || PLACEHOLDER_TEXT_VALUES.has(normalized);
}

export function normalizeCommonVietnameseTypos(text: string): string {
  return text
    .replace(/(?<=^|[^\p{L}\p{N}])nhua(?=$|[^\p{L}\p{N}])/giu, 'nhau')
    .replace(/(?<=^|[^\p{L}\p{N}])ki\s+niem(?=$|[^\p{L}\p{N}])/giu, 'kỷ niệm')
    .replace(/(?<=^|[^\p{L}\p{N}])kỉ\s+niệm(?=$|[^\p{L}\p{N}])/giu, 'kỷ niệm')
    .replace(
      /(?<=^|[^\p{L}\p{N}])sinh\s+nhat(?=$|[^\p{L}\p{N}])/giu,
      'sinh nhật',
    );
}

export function detectInterestsAndMeaningsFromText(rawText: string): {
  slugs: string[];
  labels: string[];
  meaningSlugs: string[];
  meaningLabels: string[];
} {
  const lower = rawText.toLowerCase();
  const slugs: string[] = [];
  const labels: string[] = [];
  const meaningSlugs: string[] = [];
  const meaningLabels: string[] = [];

  const rules: Array<{
    pattern: RegExp;
    slug: string;
    meaningSlug?: string;
  }> = [
    {
      pattern: /sức khỏe|dầu gió|bổ|đau lưng|mất ngủ|khỏe/iu,
      slug: 'cham-soc-suc-khoe',
      meaningSlug: 'suc-khoe',
    },
    { pattern: /trà|uống trà|thảo mộc/iu, slug: 'tra-thao-moc' },
    { pattern: /nến|thơm|tinh dầu|thư giãn|mùi hương/iu, slug: 'nen-thom' },
    { pattern: /khăn|lụa|choàng/iu, slug: 'khan-lua' },
    {
      pattern: /mỹ phẩm|son|dưỡng da|skincare|trang điểm/iu,
      slug: 'my-pham',
    },
    {
      pattern: /trang sức|dây chuyền|nhẫn|vòng|bông tai/iu,
      slug: 'trang-suc',
    },
    { pattern: /bút|công sở|sổ tay|văn phòng/iu, slug: 'do-cong-so' },
    { pattern: /đồ da|ví|bóp|thắt lưng/iu, slug: 'do-da' },
    { pattern: /gia dụng|ly|cốc|bình giữ nhiệt/iu, slug: 'do-gia-dung' },
    {
      pattern: /ăn vặt|bánh|kẹo|đặc sản|đồ ngọt|socola/iu,
      slug: 'do-an-vat',
    },
  ];

  for (const rule of rules) {
    if (rule.pattern.test(lower)) {
      slugs.push(rule.slug);
      labels.push(INTEREST_TAG_MAP[rule.slug]);
      if (rule.meaningSlug) {
        meaningSlugs.push(rule.meaningSlug);
        meaningLabels.push(MEANING_TAG_MAP[rule.meaningSlug]);
      }
    }
  }

  return { slugs, labels, meaningSlugs, meaningLabels };
}

const GENDER_NEUTRAL_RELS = new Set([
  'lover',
  'friend',
  'colleague',
  'boss',
  'partner',
  'teacher',
  'child',
  'parent',
  'other',
]);

const FEMALE_NAME_REGEX =
  /(?<=^|[^\p{L}\p{N}])(cô|mẹ|má|bà|chị|em gái|bạn gái|vợ|bà xã|nữ|bé gái|con gái)(?=[^\p{L}\p{N}]|$)/iu;

const MALE_NAME_REGEX =
  /(?<=^|[^\p{L}\p{N}])(thầy|bố|ba|cha|ông|anh|bạn trai|chồng|ông xã|nam|bé trai|con trai|thằng)(?=[^\p{L}\p{N}]|$)/iu;

export function resolveEffectiveGender(
  extracted: GigiExtractedCriteria,
  current?: GigiCurrentCriteriaContext,
): 'male' | 'female' | 'unknown' {
  if (extracted.gender === 'male' || extracted.gender === 'female') {
    return extracted.gender;
  }
  const curGender = current?.gender?.toLowerCase();
  if (curGender === 'male' || curGender === 'female') {
    return curGender;
  }
  const rel = (
    extracted.relationship ||
    current?.relationship ||
    ''
  ).toLowerCase();
  if (rel === 'mother') return 'female';
  if (rel === 'father') return 'male';
  const name = (
    extracted.recipientName ||
    current?.recipientName ||
    ''
  ).toLowerCase();
  if (name) {
    if (FEMALE_NAME_REGEX.test(name)) return 'female';
    if (MALE_NAME_REGEX.test(name)) return 'male';
  }
  return 'unknown';
}

export function needsGenderStep(
  extracted: GigiExtractedCriteria,
  current?: GigiCurrentCriteriaContext,
  currentStep?: GigiConversationStep,
): boolean {
  const rel = (
    extracted.relationship ||
    current?.relationship ||
    ''
  ).toLowerCase();
  if (!rel || !GENDER_NEUTRAL_RELS.has(rel)) return false;
  if (
    currentStep === 'gender' ||
    currentStep === 'occasion' ||
    currentStep === 'budget' ||
    currentStep === 'interests'
  ) {
    return false;
  }
  return resolveEffectiveGender(extracted, current) === 'unknown';
}

export function resolveNextStep(
  extracted: GigiExtractedCriteria,
  current?: GigiCurrentCriteriaContext,
  currentStep?: GigiConversationStep,
): GigiConversationStep {
  const rel = extracted.relationship || current?.relationship;
  const occ = extracted.occasion || current?.occasion;
  const budgetMax = extracted.budgetMax ?? current?.budgetMax ?? 0;
  if (!rel) return 'recipient';
  if (needsGenderStep(extracted, current, currentStep)) return 'gender';
  if (!occ) return 'occasion';
  if (budgetMax < 50_000) return 'budget';
  return 'interests';
}

export function buildConsultativeReply(
  rawText: string,
  extracted: GigiExtractedCriteria,
  context: GigiConversationContext | undefined,
  nextStep: GigiConversationStep,
  readyToRecommend: boolean,
): string {
  const cur = context?.currentCriteria;
  const lower = rawText.toLowerCase();
  const targetName =
    extracted.recipientName || cur?.recipientName || 'người nhận';
  const rel = (extracted.relationship || cur?.relationship || '').toLowerCase();
  const occ = extracted.occasion || cur?.occasion || '';
  const removedLower = new Set(
    (extracted.removeInterests ?? []).map((item) => item.toLowerCase()),
  );
  const remainingCurInterests = (cur?.interests ?? []).filter(
    (item) => !removedLower.has(item.toLowerCase()),
  );
  const interests =
    extracted.interests && extracted.interests.length > 0
      ? extracted.interests
      : remainingCurInterests;
  const avoidNotes = extracted.avoidNotes || cur?.avoidNotes;
  const effectiveGender = resolveEffectiveGender(extracted, cur);

  if (
    /đây không phải|đây là một dịp|không phải sở thích|nhầm rồi/iu.test(lower)
  ) {
    if (nextStep === 'occasion') {
      return `À GiGi hiểu rồi, xin lỗi bạn nhé! 🙏 Bạn đang muốn tìm quà cho ${targetName} vào dịp hay hoàn cảnh nào (ví dụ: sinh nhật, hâm nóng tình cảm, hay tặng bất ngờ) để GiGi tư vấn đúng hướng hơn?`;
    }
    if (nextStep === 'budget') {
      return `GiGi xin lỗi đã hiểu nhầm ý bạn ở trên nhé! 🙏 Mình giữ nguyên hồ sơ ${targetName}${occ ? ` (${occ})` : ''} — bạn dự định chi tầm bao nhiêu để GiGi chọn lọc những món quà hợp nhất?`;
    }
  }

  const interestHint =
    interests.length > 0 ? `, với gu ${interests.slice(0, 3).join(', ')}` : '';
  const avoidHint = avoidNotes ? ` (tránh ${avoidNotes})` : '';

  if (nextStep === 'gender') {
    return `Để GiGi chọn quà thật chuẩn gu cho ${targetName}, cho mình hỏi ${targetName} là nam hay nữ vậy bạn? 😊`;
  }

  if (readyToRecommend) {
    return `Tuyệt vời! GiGi đã nắm đủ thông tin cho ${targetName}${occ ? ` nhân dịp ${occ}` : ''}${interestHint}${avoidHint}. Để GiGi lọc ngay 3 phương án quà tinh tế nhất trong tầm giá của bạn nhé! 🎁`;
  }

  if (occ && nextStep === 'budget') {
    let direction =
      'những món quà tinh tế, hợp gu và có câu chuyện ý nghĩa đi kèm';
    if (/hâm nóng|tỏ tình|hẹn hò|lãng mạn/iu.test(occ) || rel === 'lover') {
      direction =
        effectiveGender === 'male'
          ? 'những món quà tinh tế, nam tính và dễ dùng hằng ngày như đồ da, phụ kiện công nghệ, đồng hồ hoặc nước hoa nam'
          : 'những món quà tạo cảm giác bất ngờ nhẹ nhàng và gắn kết cảm xúc như nến thơm thư giãn, mỹ phẩm chăm sóc bản thân hoặc trang sức nhỏ tinh tế';
    } else if (/xin lỗi|làm hòa/iu.test(occ)) {
      direction =
        'những món quà dịu nhẹ, mang thông điệp quan tâm chân thành để xoa dịu cảm xúc';
    } else if (/tặng bất ngờ/iu.test(occ)) {
      direction =
        'món quà vừa vặn, không quá phô trương nhưng chạm đúng sở thích thường ngày';
    }
    return `Hiểu rồi nè! Tìm quà cho ${targetName} để ${occ.toLowerCase()}${interestHint}${avoidHint} thì GiGi khuyên nên ưu tiên ${direction}. Bạn dự kiến ngân sách khoảng bao nhiêu để GiGi chọn ra các món phù hợp nhất nhé? 💝`;
  }

  if (nextStep === 'occasion') {
    return `GiGi đã ghi nhận hồ sơ ${targetName}${interestHint}${avoidHint}. Bạn muốn tặng quà vào dịp nào hay đơn giản là "Tặng bất ngờ" / "Hâm nóng tình cảm" cũng được nhé — cứ kể tự nhiên để GiGi tư vấn chuẩn gu nhất!`;
  }

  if (nextStep === 'budget') {
    return `Bạn dự định dành khoảng ngân sách bao nhiêu cho món quà tặng ${targetName} nhỉ? (Ví dụ: dưới 200K, 200K–500K hoặc 500K–1 triệu) 😊`;
  }

  if (nextStep === 'recipient') {
    return 'Để GiGi tư vấn chuẩn nhất, bạn đang muốn tìm quà cho ai thế ạ? (Ví dụ: bạn gái, mẹ, bạn thân hay đồng nghiệp...) 🎁';
  }

  return `${targetName} có sở thích gì đặc biệt hoặc món nào cần tránh không${interestHint}${avoidHint}? Bạn có thể chọn nhanh bên dưới, nhắn tự nhiên hoặc bấm "Gợi ý quà ngay" nếu không có yêu cầu thêm nhé!`;
}

/**
 * Chuẩn hóa và làm sạch criteria từ Gemini JSON
 */
export function normalizeCriteria(
  c: GigiExtractedCriteria,
  hasExistingContext = false,
): void {
  if (isPlaceholderText(c.occasion)) {
    c.occasion = undefined;
  }
  if (isPlaceholderText(c.occasionSlug)) {
    c.occasionSlug = undefined;
  }
  if (isPlaceholderText(c.recipientName)) {
    c.recipientName = undefined;
  }
  if (isPlaceholderText(c.avoidNotes)) {
    c.avoidNotes = undefined;
  }
  if (isPlaceholderText(c.ageRange)) {
    c.ageRange = undefined;
  }

  if (hasExistingContext) {
    const rawRelLower = c.relationship?.trim().toLowerCase();
    if (
      !rawRelLower ||
      rawRelLower === 'other' ||
      rawRelLower === 'unknown' ||
      isPlaceholderText(c.relationship)
    ) {
      c.relationship = undefined;
      if (c.recipientName?.trim().toLowerCase() === 'người nhận') {
        c.recipientName = undefined;
      }
    }
    if (
      !c.relationship &&
      c.recipientName?.trim().toLowerCase() === 'người nhận'
    ) {
      c.recipientName = undefined;
    }
  }

  const rawRelKey = c.relationship?.trim().toLowerCase();

  if (c.relationship) {
    const relKey = c.relationship.toLowerCase();
    if (RELATIONSHIP_MAP[relKey]) {
      c.relationship = RELATIONSHIP_MAP[relKey].relationship;
      if (!c.recipientName) {
        c.recipientName = RELATIONSHIP_MAP[relKey].label;
      }
    }
  }

  if (c.occasionSlug) {
    const occKey = c.occasionSlug.toLowerCase();
    if (OCCASION_MAP[occKey] && !c.occasion) {
      c.occasion = OCCASION_MAP[occKey].name;
    }
  }

  if (c.budgetMin === null) {
    c.budgetMin = undefined;
  }
  if (c.budgetMax === null) {
    c.budgetMax = undefined;
  }
  if (c.budgetMin != null) {
    c.budgetMin = Math.max(50_000, Math.round(Number(c.budgetMin) || 50_000));
  }
  if (c.budgetMax != null) {
    c.budgetMax = Math.max(
      c.budgetMin ?? 50_000,
      Math.round(Number(c.budgetMax) || 500_000),
    );
  }
  // Khi budgetMin === budgetMax (VD: "từ 1 - 1 triệu", "khoảng 1 triệu"):
  // Tự động mở rộng dung sai thông minh 70% - 115% để thuật toán lấy được các ứng viên chất lượng
  if (
    c.budgetMin != null &&
    c.budgetMax != null &&
    c.budgetMin === c.budgetMax
  ) {
    c.budgetMin = Math.max(50_000, Math.round(c.budgetMax * 0.7));
    c.budgetMax = Math.round(c.budgetMax * 1.15);
  }

  const interestAliasMap: Record<string, string> = {
    'suc-khoe': 'cham-soc-suc-khoe',
    'cham-soc': 'cham-soc-suc-khoe',
    tra: 'tra-thao-moc',
    'thao-moc': 'tra-thao-moc',
    but: 'do-cong-so',
    'but-ky': 'do-cong-so',
    'cong-so': 'do-cong-so',
    'so-tay': 'do-cong-so',
    khan: 'khan-lua',
    lua: 'khan-lua',
    nen: 'nen-thom',
    'tinh-dau': 'nen-thom',
    'trang-suc': 'trang-suc',
    'do-da': 'do-da',
    'vi-da': 'do-da',
    gom: 'thu-cong',
    'thu-cong': 'thu-cong',
    'bat-trang': 'thu-cong',
  };

  if (Array.isArray(c.interests)) {
    c.interests = c.interests
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(
        (item) =>
          item.length > 0 &&
          item.length <= 35 &&
          !/(?:tôi muốn|mình muốn|vào dịp|nhân dịp|quen nhau|quen nhua|bao nhiêu tiền|không phải sở thích)/iu.test(
            item,
          ),
      );
  }

  if (Array.isArray(c.interestSlugs)) {
    c.interestSlugs = c.interestSlugs
      .map((s) => interestAliasMap[s] ?? s)
      .filter((s) => INTEREST_TAG_MAP[s]);
    if (!c.interests || c.interests.length === 0) {
      c.interests = c.interestSlugs.map((s) => INTEREST_TAG_MAP[s]);
    }
  }

  const removedSlugSet = new Set(
    (Array.isArray(c.removeInterestSlugs) ? c.removeInterestSlugs : [])
      .map((s) => interestAliasMap[s] ?? s)
      .filter((s) => INTEREST_TAG_MAP[s]),
  );
  if (c.avoidNotes) {
    const avoidSlugConflicts = detectInterestsAndMeaningsFromText(
      c.avoidNotes,
    ).slugs;
    for (const s of avoidSlugConflicts) {
      removedSlugSet.add(s);
    }
  }
  if (Array.isArray(c.avoidSlugs)) {
    if (c.avoidSlugs.includes('nuoc-hoa')) removedSlugSet.add('nen-thom');
    if (c.avoidSlugs.includes('do-ngot')) removedSlugSet.add('do-an-vat');
  }

  const mergedRemoveInterests = new Set<string>(
    Array.isArray(c.removeInterests)
      ? c.removeInterests.filter(
          (item) => typeof item === 'string' && item.trim(),
        )
      : [],
  );
  for (const slug of removedSlugSet) {
    mergedRemoveInterests.add(INTEREST_TAG_MAP[slug]);
  }
  if (removedSlugSet.size > 0) {
    c.removeInterestSlugs = Array.from(removedSlugSet);
  }
  if (mergedRemoveInterests.size > 0) {
    c.removeInterests = Array.from(mergedRemoveInterests);
    if (Array.isArray(c.interestSlugs)) {
      c.interestSlugs = c.interestSlugs.filter((s) => !removedSlugSet.has(s));
    }
    if (Array.isArray(c.interests)) {
      const removedLower = new Set(
        Array.from(mergedRemoveInterests).map((l) => l.toLowerCase()),
      );
      c.interests = c.interests.filter(
        (label) => !removedLower.has(label.toLowerCase()),
      );
    }
  }

  const meaningAliasMap: Record<string, string> = {
    'tri-an': 'biet-on',
    'on-nghia': 'biet-on',
    'kinh-trong': 'biet-on',
    'suc-khoe': 'suc-khoe',
    'an-yen': 'binh-an',
    'may-man': 'chuc-mung',
    'thanh-cong': 'thang-tien',
  };

  if (Array.isArray(c.meaningSlugs)) {
    c.meaningSlugs = c.meaningSlugs
      .map((s) => meaningAliasMap[s] ?? s)
      .filter((s) => MEANING_TAG_MAP[s]);
    if (!c.meanings || c.meanings.length === 0) {
      c.meanings = c.meaningSlugs.map((s) => MEANING_TAG_MAP[s]);
    }
  }

  const relKey = (c.relationship || 'other').toLowerCase();
  const interestRelKey =
    rawRelKey && RELATIONSHIP_MAP[rawRelKey] ? rawRelKey : relKey;

  const validGenders = ['male', 'female', 'unknown'];
  if (typeof c.gender === 'string') {
    const lowGender = c.gender.trim().toLowerCase();
    c.gender = validGenders.includes(lowGender)
      ? (lowGender as 'male' | 'female' | 'unknown')
      : 'unknown';
  }
  if (hasExistingContext && c.gender === 'unknown') {
    c.gender = undefined;
  }
  if (!c.gender) {
    if (relKey === 'mother') {
      c.gender = 'female';
    } else if (relKey === 'father') {
      c.gender = 'male';
    }
  }

  const validTones = [
    'romantic',
    'formal',
    'casual',
    'nurturing',
    'celebratory',
    'healing',
  ];
  if (c.tone && !validTones.includes(c.tone)) {
    c.tone = undefined;
  }
  if (!c.tone) {
    if (relKey === 'lover') {
      c.tone = 'romantic';
    } else if (
      ['boss', 'partner', 'teacher'].includes(interestRelKey) ||
      c.occasionSlug === 'ky-niem' ||
      /cô|thầy|giáo viên/i.test(c.recipientName ?? '')
    ) {
      c.tone = 'formal';
    } else if (['mother', 'father', 'parent', 'child'].includes(relKey)) {
      c.tone = 'nurturing';
    } else if (['tan-gia', 'sinh-nhat'].includes(c.occasionSlug ?? '')) {
      c.tone = 'celebratory';
    } else if (
      !hasExistingContext ||
      Boolean(c.relationship) ||
      Boolean(c.occasionSlug)
    ) {
      c.tone = 'casual';
    }
  }
}
