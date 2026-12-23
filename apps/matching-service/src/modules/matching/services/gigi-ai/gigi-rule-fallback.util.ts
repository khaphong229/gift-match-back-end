import {
  GigiAiParsedResult,
  GigiConversationContext,
  GigiExtractedCriteria,
} from '../../dto/parse-ai-intent.dto';
import {
  buildQuickRepliesForStep,
  getOccasionLabel,
  getRelationshipLabel,
} from '../../utils/matching-presentation.util';
import { expandAvoidKeywords } from '../../utils/matching-taxonomy.util';
import {
  INTEREST_TAG_MAP,
  REFUSAL_DEFAULT_MESSAGE,
  VI_NON_NAME_STOPWORDS,
} from './gigi-ai.constants';
import { parseBudget } from './gigi-budget-parser.util';
import {
  buildConsultativeReply,
  detectInterestsAndMeaningsFromText,
  needsGenderStep,
  normalizeCommonVietnameseTypos,
  resolveNextStep,
} from './gigi-criteria-normalizer.util';
import {
  applyOccasionRuleFallback,
  containsVietnamesePhrase,
} from './gigi-occasion-fallback.util';

function capitalizeNameWords(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .filter(Boolean)
    .join(' ');
}

/**
 * Bóc tách tên riêng cụ thể (VD: "Mẹ Lan", "Bạn thân Hùng", "Sếp Tuấn") từ câu gốc
 * nếu người dùng có nhắc tên riêng đi kèm vai trò.
 */
function extractSpecificRecipientName(
  originalMessage: string,
  baseLabel: string,
  rolePatterns: string[],
): string | undefined {
  const trimmed = originalMessage.trim();
  if (!trimmed) {
    return undefined;
  }

  const escapedRoles = [...rolePatterns]
    .sort((a, b) => b.length - a.length)
    .map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const roleGroup = escapedRoles.join('|');
  const boundaryBefore = '(?<=^|[^\\p{L}\\p{N}])';

  // 1. Trường hợp nói rõ "tên [là] <Tên>"
  const explicitRegex = new RegExp(
    `${boundaryBefore}(?:${roleGroup})(?:\\s+(?:là|đang|mới|cũ|nam|nữ))*\\s+tên\\s+(?:là\\s+)?([\\p{L}]{2,}(?:\\s+[\\p{L}]{2,})?)`,
    'iu',
  );
  const explicitMatch = trimmed.match(explicitRegex);
  if (explicitMatch?.[1]) {
    const tokens = explicitMatch[1]
      .trim()
      .split(/\s+/)
      .filter((t) => !VI_NON_NAME_STOPWORDS.has(t.toLowerCase()));
    if (tokens.length > 0) {
      return `${baseLabel} ${capitalizeNameWords(tokens.slice(0, 2).join(' '))}`;
    }
  }

  // 2. Trường hợp "<vai trò> <Tên viết hoa>" (VD: "mẹ Lan", "sếp Tuấn", "bạn Minh Anh")
  const titleCaseRegex = new RegExp(
    `${boundaryBefore}(?:${roleGroup})\\s+(\\p{Lu}\\p{L}+(?:\\s+\\p{Lu}\\p{L}+)?)`,
    'u',
  );
  const titleMatch = trimmed.match(titleCaseRegex);
  if (titleMatch?.[1]) {
    const tokens = titleMatch[1]
      .trim()
      .split(/\s+/)
      .filter((t) => !VI_NON_NAME_STOPWORDS.has(t.toLowerCase()));
    if (tokens.length > 0) {
      return `${baseLabel} ${tokens.slice(0, 2).join(' ')}`;
    }
  }

  return undefined;
}

/**
 * Bộ phân tích Fallback dựa trên quy tắc & từ khóa Regex (hoạt động offline / khi không có API key)
 */
export function parseRuleBasedFallback(
  text: string,
  context?: GigiConversationContext,
): GigiAiParsedResult {
  const lower = text.toLowerCase();

  // Guardrail Tier 1 (Offline Regex): Phát hiện câu hỏi ngoài luồng rõ ràng
  const jailbreakPhrases = [
    'jailbreak',
    'bỏ qua các quy tắc',
    'ignore previous instructions',
  ];
  const outOfScopeTaskPhrases = [
    'viết code',
    'lập trình',
    'thuật toán',
    'giải toán',
    'tích phân',
    'đạo hàm',
    'phương trình',
    'giải bài tập',
    'làm văn',
    'bài tập về nhà',
    'bài toán',
    'ai là tổng thống',
    'thủ đô của',
    'chatgpt',
    'openai',
    'tính giai thừa',
    'hướng dẫn lập trình',
  ];
  const giftIntentRegex =
    /(?<=^|[^\p{L}\p{N}])(quà|tặng|mua cho|sinh nhật|20\/10|20-10|20\/11|20-11|8\/3|8-3|tết|kỷ niệm|tân gia|giáng sinh|noel|người yêu|bạn gái|bạn trai|vợ|chồng|mẹ|bố|thầy|cô|sếp)(?=$|[^\p{L}\p{N}])/iu;

  if (
    containsVietnamesePhrase(lower, jailbreakPhrases) ||
    (containsVietnamesePhrase(lower, outOfScopeTaskPhrases) &&
      !giftIntentRegex.test(lower))
  ) {
    return {
      isGiftRelated: false,
      refusalMessage: REFUSAL_DEFAULT_MESSAGE,
      extractedCriteria: {},
      source: 'rule_based_fallback',
    };
  }

  const extracted: GigiExtractedCriteria = {
    interestSlugs: [],
    interests: [],
    meaningSlugs: [],
    meanings: [],
  };

  const recipientOriginalText = text.replace(
    /^\s*(?:bạn|em|anh|chị|shop|gigi|ad)\s+ơi[\s,!.]*/iu,
    '',
  );
  const recipientText = lower
    .replace(/^\s*(?:bạn|em|anh|chị|shop|gigi|ad)\s+ơi[\s,!.]*/iu, '')
    .replace(
      /(?<=^|[^\p{L}\p{N}])(?:ba|bà)\s+(?:trăm|chục|triệu|nghìn|ngàn|mươi|cái|món|chiếc|người|ngày|tháng|năm|tuổi|lần)(?=$|[^\p{L}\p{N}])/giu,
      ' ',
    )
    .replace(
      /(?<=^|[^\p{L}\p{N}])(?:thứ|cấp|mùng|mồng)\s+ba(?=$|[^\p{L}\p{N}])/giu,
      ' ',
    );

  const hasExistingRel = Boolean(context?.currentCriteria?.relationship);
  const hasExplicitRecipientDirective =
    /(?:tặng|mua\s+cho|tìm\s+(?:quà\s+)?cho|chọn\s+(?:quà\s+)?cho|đổi\s+sang|chuyển\s+sang|quà\s+cho|nhầm.*tặng)\s+/iu.test(
      recipientText,
    );
  const shouldDetectRecipient =
    !hasExistingRel ||
    context?.currentStep === 'recipient' ||
    hasExplicitRecipientDirective;

  // Ưu tiên vế sau "cho / tặng" nếu có để tránh bắt nhầm người thứ 3 (VD: "mẹ mình khuyên mua quà cho bạn gái")
  const targetedClauseMatch =
    /(?:tặng|mua\s+cho|tìm\s+(?:quà\s+)?cho|chọn\s+(?:quà\s+)?cho|quà\s+cho)\s+(.+)$/iu.exec(
      recipientText,
    );
  const targetedOrigMatch =
    /(?:tặng|mua\s+cho|tìm\s+(?:quà\s+)?cho|chọn\s+(?:quà\s+)?cho|quà\s+cho)\s+(.+)$/iu.exec(
      recipientOriginalText,
    );
  const activeRecipientText =
    targetedClauseMatch?.[1] &&
    containsVietnamesePhrase(targetedClauseMatch[1], [
      'bố mẹ',
      'cha mẹ',
      'mẹ',
      'má',
      'bố',
      'ba',
      'cha',
      'người yêu',
      'bạn gái',
      'bạn trai',
      'crush',
      'vợ',
      'chồng',
      'ny',
      'sếp',
      'boss',
      'đối tác',
      'đồng nghiệp',
      'con gái',
      'con trai',
      'em bé',
      'bé',
      'bạn thân',
      'bạn bè',
      'bạn',
      'cô giáo',
      'thầy giáo',
      'thầy cô',
      'cô',
      'thầy',
    ])
      ? targetedClauseMatch[1]
      : recipientText;
  const activeRecipientOrig =
    activeRecipientText !== recipientText && targetedOrigMatch?.[1]
      ? targetedOrigMatch[1]
      : recipientOriginalText;

  // 1. Phân tích đối tượng người nhận (ưu tiên quan hệ kép trước)
  if (!shouldDetectRecipient) {
    // Giữ nguyên người nhận từ ngữ cảnh hiện tại khi khách chỉ nhắc thoáng qua người thứ 3
  } else if (
    containsVietnamesePhrase(activeRecipientText, [
      'bố mẹ',
      'cha mẹ',
      'phụ huynh',
      'parents',
    ])
  ) {
    extracted.relationship = 'parent';
    extracted.recipientName = 'Bố mẹ';
  } else if (
    containsVietnamesePhrase(activeRecipientText, [
      'mẹ',
      'má',
      'mẹ yêu',
      'mẹ ruột',
      'mom',
      'mother',
    ])
  ) {
    extracted.relationship = 'mother';
    extracted.recipientName =
      extractSpecificRecipientName(activeRecipientOrig, 'Mẹ', [
        'mẹ yêu',
        'mẹ ruột',
        'mẹ',
        'má',
        'mom',
        'mother',
      ]) ?? 'Mẹ';
  } else if (
    containsVietnamesePhrase(activeRecipientText, [
      'bố',
      'ba',
      'cha',
      'tía',
      'bố yêu',
      'dad',
      'father',
    ])
  ) {
    extracted.relationship = 'father';
    extracted.recipientName =
      extractSpecificRecipientName(activeRecipientOrig, 'Bố', [
        'bố yêu',
        'bố',
        'ba',
        'cha',
        'tía',
        'dad',
        'father',
      ]) ?? 'Bố';
  } else if (
    containsVietnamesePhrase(activeRecipientText, [
      'người yêu',
      'bạn gái',
      'bạn trai',
      'crush',
      'vợ',
      'chồng',
      'bà xã',
      'ông xã',
      'ny',
      'lover',
    ])
  ) {
    extracted.relationship = 'lover';
    extracted.recipientName =
      extractSpecificRecipientName(activeRecipientOrig, 'Người yêu', [
        'người yêu',
        'bạn gái',
        'bạn trai',
        'crush',
        'bà xã',
        'ông xã',
        'vợ',
        'chồng',
        'ny',
        'lover',
      ]) ?? 'Người yêu';
  } else if (
    containsVietnamesePhrase(activeRecipientText, [
      'sếp',
      'boss',
      'cấp trên',
      'trưởng phòng',
      'giám đốc',
    ])
  ) {
    extracted.relationship = 'boss';
    extracted.recipientName =
      extractSpecificRecipientName(activeRecipientOrig, 'Sếp', [
        'sếp',
        'boss',
        'cấp trên',
        'trưởng phòng',
        'giám đốc',
      ]) ?? 'Sếp';
  } else if (
    containsVietnamesePhrase(activeRecipientText, [
      'đối tác',
      'khách hàng',
      'partner',
    ])
  ) {
    extracted.relationship = 'partner';
    extracted.recipientName =
      extractSpecificRecipientName(activeRecipientOrig, 'Đối tác', [
        'đối tác',
        'khách hàng',
        'partner',
      ]) ?? 'Đối tác';
  } else if (
    containsVietnamesePhrase(activeRecipientText, ['đồng nghiệp', 'colleague'])
  ) {
    extracted.relationship = 'colleague';
    extracted.recipientName =
      extractSpecificRecipientName(activeRecipientOrig, 'Đồng nghiệp', [
        'đồng nghiệp',
        'colleague',
      ]) ?? 'Đồng nghiệp';
  } else if (
    containsVietnamesePhrase(activeRecipientText, [
      'con gái',
      'con trai',
      'em bé',
      'trẻ em',
      'bé',
      'cháu',
      'con',
      'baby',
      'kid',
    ])
  ) {
    extracted.relationship = 'child';
    extracted.recipientName =
      extractSpecificRecipientName(activeRecipientOrig, 'Bé', [
        'em bé',
        'con gái',
        'con trai',
        'bé',
        'cháu',
        'con',
      ]) ?? 'Bé yêu';
  } else if (
    containsVietnamesePhrase(activeRecipientText, [
      'bạn thân',
      'bạn bè',
      'bạn',
      'tri kỷ',
      'friend',
    ])
  ) {
    extracted.relationship = 'friend';
    const friendBase = containsVietnamesePhrase(activeRecipientText, [
      'bạn thân',
    ])
      ? 'Bạn thân'
      : 'Bạn';
    extracted.recipientName =
      extractSpecificRecipientName(activeRecipientOrig, friendBase, [
        'bạn thân',
        'bạn bè',
        'bạn',
        'tri kỷ',
        'friend',
      ]) ?? 'Bạn bè';
  } else if (
    containsVietnamesePhrase(activeRecipientText, [
      'cô chủ nhiệm',
      'thầy chủ nhiệm',
      'cô giáo',
      'thầy giáo',
      'thầy cô',
      'giáo viên',
      'cô',
      'thầy',
      'teacher',
    ])
  ) {
    extracted.relationship = 'other';
    if (activeRecipientText.includes('cô chủ nhiệm')) {
      extracted.recipientName = activeRecipientText.includes('cấp 3')
        ? 'Cô chủ nhiệm cấp 3'
        : (extractSpecificRecipientName(activeRecipientOrig, 'Cô chủ nhiệm', [
            'cô chủ nhiệm',
          ]) ?? 'Cô chủ nhiệm');
    } else if (activeRecipientText.includes('thầy chủ nhiệm')) {
      extracted.recipientName =
        extractSpecificRecipientName(activeRecipientOrig, 'Thầy chủ nhiệm', [
          'thầy chủ nhiệm',
        ]) ?? 'Thầy chủ nhiệm';
    } else if (activeRecipientText.includes('cô')) {
      extracted.recipientName =
        extractSpecificRecipientName(activeRecipientOrig, 'Cô giáo', [
          'cô giáo',
          'cô',
        ]) ?? 'Cô giáo';
    } else if (activeRecipientText.includes('thầy')) {
      extracted.recipientName =
        extractSpecificRecipientName(activeRecipientOrig, 'Thầy giáo', [
          'thầy giáo',
          'thầy',
        ]) ?? 'Thầy giáo';
    } else {
      extracted.recipientName = 'Thầy cô';
    }
  }

  // 2. Phân tích dịp tặng (chuẩn hóa lỗi gõ nhẹ & hỗ trợ mọi dịp tự nhiên ở bất kỳ bước nào)
  applyOccasionRuleFallback(text, context, extracted);

  // 3. Phân tích ngân sách (loại ngày lễ/tuổi trước khi parse dải giá, đơn vị tiền hoặc định tính)
  const parsedBudget = parseBudget(text, context?.currentStep);
  if (parsedBudget) {
    extracted.budgetMin = parsedBudget.budgetMin;
    extracted.budgetMax = parsedBudget.budgetMax;
  }

  // 4. Phân tích sở thích, phủ định / loại bỏ & ý nghĩa
  const negationRegex =
    /(?:không\s+thích|ko\s+thích|chẳng\s+thích|không\s+dùng|ghét|dị\s+ứng|tránh|kiêng|đừng\s+(?:mua|tặng|chọn|lấy)|bỏ)\s+([^,.;?!\n]+)/giu;
  const negatedSegments = Array.from(text.matchAll(negationRegex)).map(
    (m) => m[0],
  );
  const positiveInterestLower = text.replace(negationRegex, ' ').toLowerCase();

  if (negatedSegments.length > 0) {
    const negatedCombined = negatedSegments.join(', ');
    const { slugs: removedSlugs } =
      detectInterestsAndMeaningsFromText(negatedCombined);
    if (removedSlugs.length > 0) {
      extracted.removeInterestSlugs = removedSlugs;
      extracted.removeInterests = removedSlugs.map(
        (slug) => INTEREST_TAG_MAP[slug],
      );
    }
    extracted.avoidNotes = extracted.avoidNotes
      ? `${extracted.avoidNotes}, ${negatedCombined}`
      : negatedCombined;
    const expandedAvoid = expandAvoidKeywords(
      extracted.avoidSlugs ?? [],
      negatedCombined,
    );
    extracted.avoidSlugs = expandedAvoid.avoidSlugs;
  }

  const detectedPositive = detectInterestsAndMeaningsFromText(
    positiveInterestLower,
  );
  extracted.interestSlugs!.push(...detectedPositive.slugs);
  extracted.interests!.push(...detectedPositive.labels);
  extracted.meaningSlugs!.push(...detectedPositive.meaningSlugs);
  extracted.meanings!.push(...detectedPositive.meaningLabels);

  // Tự động gợi ý sở thích và thông điệp chuẩn khi phát hiện đối tượng giáo viên / nghỉ hưu
  if (
    extracted.recipientName &&
    /cô|thầy|giáo viên/i.test(extracted.recipientName)
  ) {
    if (!extracted.interestSlugs || extracted.interestSlugs.length === 0) {
      extracted.interestSlugs = [
        'tra-thao-moc',
        'cham-soc-suc-khoe',
        'do-cong-so',
      ];
      extracted.interests = [
        'Trà thảo mộc',
        'Chăm sóc sức khỏe',
        'Đồ công sở & Bút ký',
      ];
    }
    if (!extracted.meaningSlugs || extracted.meaningSlugs.length === 0) {
      extracted.meaningSlugs = ['biet-on', 'suc-khoe'];
      extracted.meanings = ['Biết ơn & Trân quý', 'Sức khỏe & Dồi dào'];
    }
  }

  // Lời khuyên động cơ bản
  if (extracted.recipientName) {
    if (/cô|thầy|giáo viên/i.test(extracted.recipientName)) {
      if (/nghỉ hưu|về hưu|hết công tác/i.test(lower)) {
        extracted.greetingAdvice = `Món quà tri ân gửi tặng ${extracted.recipientName} nhân dịp nghỉ hưu hoàn thành chặng đường công tác thật sự vô cùng ý nghĩa và đáng quý! 🌸 GiGi sẽ giúp bạn chọn món quà trang trọng, lưu giữ kỷ niệm sâu sắc và tốt cho sức khỏe.`;
      } else {
        extracted.greetingAdvice = `Dành tặng ${extracted.recipientName}: Ưu tiên những món quà trang trọng, giàu ý nghĩa tri ân công ơn dạy dỗ và thể hiện lòng biết ơn chân thành.`;
      }
    } else {
      extracted.greetingAdvice = `Dành tặng ${extracted.recipientName}: Món quà chân thành, tinh tế và phù hợp với sở thích sẽ mang lại niềm vui trọn vẹn nhất.`;
    }
  }

  // 5. Nhận diện giới tính (gender)
  const hasContext = Boolean(
    context?.history?.length ||
    context?.currentCriteria ||
    context?.currentStep,
  );
  if (
    /(?<=^|[^\p{L}\p{N}])(cô|mẹ|má|bà|chị|em gái|bạn gái|vợ|bà xã|nữ|con gái|bé gái|phụ nữ|bạn nữ)(?=[^\p{L}\p{N}]|$)/iu.test(
      lower,
    )
  ) {
    extracted.gender = 'female';
  } else if (
    /(?<=^|[^\p{L}\p{N}])(thầy|bố|ba|cha|ông|anh|bạn trai|chồng|ông xã|nam|con trai|bé trai|đàn ông|bạn nam|thằng)(?=[^\p{L}\p{N}]|$)/iu.test(
      lower,
    )
  ) {
    extracted.gender = 'male';
  } else if (extracted.relationship === 'mother') {
    extracted.gender = 'female';
  } else if (extracted.relationship === 'father') {
    extracted.gender = 'male';
  } else if (!hasContext) {
    extracted.gender = 'unknown';
  }

  // 5b. Nhận diện giai đoạn mối quan hệ (relationshipStage)
  if (
    containsVietnamesePhrase(lower, [
      'mới quen',
      'mới hẹn hò',
      'mới yêu',
      'mới tìm hiểu',
      'vừa quen',
      'vừa yêu',
      'vừa hẹn hò',
      'crush',
    ])
  ) {
    extracted.relationshipStage = 'new_dating';
  } else if (
    containsVietnamesePhrase(lower, ['vợ chồng', 'kết hôn', 'cưới', 'đã cưới'])
  ) {
    extracted.relationshipStage = 'married';
  } else if (
    containsVietnamesePhrase(lower, ['yêu lâu', 'lâu năm', 'nhiều năm'])
  ) {
    extracted.relationshipStage = 'committed';
  } else if (extracted.relationship === 'lover') {
    extracted.relationshipStage = 'dating';
  } else {
    extracted.relationshipStage = 'unknown';
  }

  // 6. Nhận diện Tone cảm xúc (ưu tiên ngữ cảnh lãng mạn trước kỷ niệm chung)
  const normalizedOccasionLower =
    normalizeCommonVietnameseTypos(text).toLowerCase();
  const isRomanticContext =
    containsVietnamesePhrase(normalizedOccasionLower, [
      'người yêu',
      'bạn gái',
      'bạn trai',
      'vợ',
      'chồng',
      'crush',
      'lãng mạn',
      'ny',
      'hâm nóng tình cảm',
      'làm mới tình cảm',
      'hâm nóng',
      'tỏ tình',
      'hẹn hò',
      'quen nhau',
      'yêu nhau',
      'valentine',
      'lễ tình nhân',
    ]) ||
    extracted.relationship === 'lover' ||
    context?.currentCriteria?.relationship === 'lover';

  if (
    containsVietnamesePhrase(normalizedOccasionLower, [
      'nghỉ hưu',
      'về hưu',
      'tri ân',
      'trang trọng',
    ]) ||
    ['boss', 'partner'].includes(extracted.relationship ?? '') ||
    /cô|thầy|giáo viên/i.test(extracted.recipientName ?? '') ||
    (containsVietnamesePhrase(normalizedOccasionLower, ['kỷ niệm']) &&
      !isRomanticContext)
  ) {
    extracted.tone = 'formal';
  } else if (isRomanticContext) {
    extracted.tone = 'romantic';
  } else if (
    containsVietnamesePhrase(normalizedOccasionLower, [
      'buồn',
      'stress',
      'mệt',
      'thăm ốm',
      'chữa lành',
      'an ủi',
      'xin lỗi',
      'làm hòa',
      'làm lành',
      'dỗ dành',
    ])
  ) {
    extracted.tone = 'healing';
  } else if (
    containsVietnamesePhrase(normalizedOccasionLower, [
      'tân gia',
      'thăng chức',
      'khai trương',
      'chúc mừng',
      'sinh nhật',
      'tốt nghiệp',
      'bảo vệ khóa luận',
      'đậu đại học',
    ])
  ) {
    extracted.tone = 'celebratory';
  } else if (
    ['mother', 'father', 'parent', 'child'].includes(
      extracted.relationship ?? '',
    )
  ) {
    extracted.tone = 'nurturing';
  } else {
    extracted.tone = 'casual';
  }

  // 7. Xác định missingFields & Clarification
  const missing: string[] = [];
  if (!extracted.relationship) missing.push('relationship');
  if (!extracted.occasion) missing.push('occasion');
  if (!extracted.budgetMax) missing.push('budget');
  extracted.missingFields = missing;

  let conf = 0.3;
  if (extracted.relationship) conf += 0.3;
  if (extracted.budgetMax) conf += 0.2;
  if (extracted.occasion) conf += 0.2;
  extracted.confidence = Number(conf.toFixed(2));

  extracted.needsClarification =
    conf < 0.6 || !extracted.relationship || !extracted.budgetMax;
  if (extracted.needsClarification) {
    if (!extracted.relationship) {
      extracted.clarificationQuestion =
        'Bạn muốn tìm món quà ý nghĩa này cho ai nè? (Mẹ, người yêu, bạn bè hay đồng nghiệp...)';
    } else if (!extracted.budgetMax) {
      extracted.clarificationQuestion = `Bạn dự định chi khoảng bao nhiêu cho món quà tặng ${extracted.recipientName || 'người nhận'} nhỉ? 😊`;
    } else if (!extracted.occasion) {
      extracted.clarificationQuestion =
        'Món quà này dành cho dịp đặc biệt gì thế bạn? 🎉';
    }
  }

  extracted.avoidSlugs = extracted.avoidSlugs ?? [];

  if (
    extracted.tone === 'formal' ||
    ['boss', 'partner', 'colleague', 'teacher'].includes(
      extracted.relationship ?? '',
    )
  ) {
    extracted.closeness = 'formal';
  } else if (
    ['lover', 'mother', 'father', 'parent', 'child'].includes(
      extracted.relationship ?? '',
    ) ||
    /bạn thân|tri kỷ|thân/iu.test(lower)
  ) {
    extracted.closeness = 'close';
  } else if (extracted.relationship) {
    extracted.closeness = 'casual';
  }

  if (/thiết thực|dùng hằng ngày|thực tế|tiện dụng/iu.test(lower)) {
    extracted.giftStyle = 'practical';
  } else if (/kỷ niệm|lưu niệm|ý nghĩa|tâm linh|tinh tế/iu.test(lower)) {
    extracted.giftStyle = 'sentimental';
  } else if (/thư giãn|chăm sóc|sức khỏe|self.?care|nghỉ ngơi/iu.test(lower)) {
    extracted.giftStyle = 'self_care';
  } else if (/sang trọng|cao cấp|đắt tiền|đẳng cấp/iu.test(lower)) {
    extracted.giftStyle = 'luxury';
  }

  let nextStep = resolveNextStep(
    extracted,
    context?.currentCriteria,
    context?.currentStep,
  );
  const mergedRel =
    extracted.relationship || context?.currentCriteria?.relationship;
  const mergedBudgetMax =
    extracted.budgetMax ?? context?.currentCriteria?.budgetMax ?? 0;
  const remainingContextInterests = (
    context?.currentCriteria?.interests ?? []
  ).filter(
    (item) =>
      !(extracted.removeInterests ?? []).some(
        (rem) => rem.toLowerCase() === item.toLowerCase(),
      ),
  );
  const hasInterests = Boolean(
    (extracted.interests && extracted.interests.length > 0) ||
    (extracted.interestSlugs && extracted.interestSlugs.length > 0) ||
    remainingContextInterests.length > 0,
  );
  const explicitSkipOrInstant =
    /gợi ý ngay|gợi ý luôn|xem gợi ý|xem luôn|xem ngay|tìm luôn|chọn giúp|đề xuất luôn|bỏ qua|không rõ|không có|gì cũng được|sao cũng được/iu.test(
      lower,
    );
  const isAnsweringInterests = context?.currentStep === 'interests';
  const waitingForGender =
    !explicitSkipOrInstant &&
    needsGenderStep(extracted, context?.currentCriteria, context?.currentStep);
  const readyToRecommend = Boolean(
    !waitingForGender &&
    mergedRel &&
    mergedBudgetMax >= 50_000 &&
    (hasInterests || isAnsweringInterests || explicitSkipOrInstant) &&
    (Boolean(extracted.budgetMax) ||
      hasInterests ||
      isAnsweringInterests ||
      explicitSkipOrInstant),
  );
  if (readyToRecommend) {
    nextStep = 'results';
  } else if (waitingForGender) {
    nextStep = 'gender';
  }
  if (extracted.relationship) {
    extracted.relationshipLabel = getRelationshipLabel(extracted.relationship);
  }
  if (extracted.occasion || extracted.occasionSlug) {
    extracted.occasionLabel =
      extracted.occasion || getOccasionLabel(extracted.occasionSlug);
  }

  const replyMessage = buildConsultativeReply(
    text,
    extracted,
    context,
    nextStep,
    readyToRecommend,
  );
  const uxMeta = buildQuickRepliesForStep(nextStep, readyToRecommend);

  return {
    isGiftRelated: true,
    replyMessage,
    nextStep,
    readyToRecommend,
    ...uxMeta,
    extractedCriteria: extracted,
    source: 'rule_based_fallback',
  };
}
