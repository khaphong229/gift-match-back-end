import type { GigiConversationStep } from '../dto/parse-ai-intent.dto';
import {
  INTEREST_TAG_MAP,
  MEANING_TAG_MAP,
  OCCASION_MAP,
  RELATIONSHIP_MAP,
} from '../services/gigi-ai/gigi-ai.constants';

export interface MatchingOptionItem {
  value: string;
  label: string;
  needsGender?: boolean;
}

export interface MatchingBudgetPreset {
  label: string;
  min: number;
  max: number;
}

export interface MatchingOptionsResponse {
  relationships: MatchingOptionItem[];
  occasions: MatchingOptionItem[];
  interests: MatchingOptionItem[];
  meanings: MatchingOptionItem[];
  genders: MatchingOptionItem[];
  budgetPresets: MatchingBudgetPreset[];
  starterPrompts: string[];
}

export interface GigiQuickReply {
  label: string;
  message: string;
  action?: 'send' | 'recommend';
  budgetMin?: number;
  budgetMax?: number;
  gender?: 'male' | 'female';
}

export const MATCHING_BUDGET_PRESETS: readonly MatchingBudgetPreset[] = [
  { label: '< 300k', min: 50000, max: 300000 },
  { label: '300k–800k', min: 300000, max: 800000 },
  { label: '800k–2tr', min: 800000, max: 2000000 },
  { label: 'Trên 2tr', min: 2000000, max: 5000000 },
];

export const MATCHING_STARTER_PROMPTS: readonly string[] = [
  'Sinh nhật Mẹ',
  'Kỷ niệm Người yêu',
  'Quà tặng Bạn thân',
];

const QUICK_REL_KEYS = ['mother', 'lover', 'friend', 'colleague', 'boss'];
const QUICK_OCC_SLUGS = [
  'sinh-nhat',
  'ky-niem',
  'tang-bat-ngo',
  'tet',
  '20-10',
];
const QUICK_INTEREST_SLUGS = [
  'tra-thao-moc',
  'my-pham',
  'thoi-trang',
  'cong-nghe',
  'nen-thom',
];

function buildSlugLabelMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [key, entry] of Object.entries(OCCASION_MAP)) {
    map[key.toLowerCase()] = entry.name;
    map[entry.slug.toLowerCase()] = entry.name;
  }
  for (const [slug, label] of Object.entries(INTEREST_TAG_MAP)) {
    map[slug.toLowerCase()] = label;
  }
  for (const [slug, label] of Object.entries(MEANING_TAG_MAP)) {
    map[slug.toLowerCase()] = label;
  }
  return map;
}

const SLUG_LABEL_MAP = buildSlugLabelMap();
const SORTED_SLUG_KEYS = Object.keys(SLUG_LABEL_MAP).sort(
  (a, b) => b.length - a.length,
);

function escapeRegExp(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function getMatchingOptions(): MatchingOptionsResponse {
  const relationships: MatchingOptionItem[] = Object.entries(RELATIONSHIP_MAP)
    .filter(([key]) => key !== 'other')
    .map(([key, entry]) => ({
      value: key.toUpperCase(),
      label: entry.label,
      needsGender: key !== 'mother' && key !== 'father',
    }));

  const seenOcc = new Set<string>();
  const occasions: MatchingOptionItem[] = [];
  for (const entry of Object.values(OCCASION_MAP)) {
    if (seenOcc.has(entry.slug)) {
      continue;
    }
    seenOcc.add(entry.slug);
    occasions.push({ value: entry.slug, label: entry.name });
  }

  const interests: MatchingOptionItem[] = Object.entries(INTEREST_TAG_MAP).map(
    ([slug, label]) => ({ value: slug, label }),
  );

  const meanings: MatchingOptionItem[] = Object.entries(MEANING_TAG_MAP).map(
    ([slug, label]) => ({ value: slug, label }),
  );

  return {
    relationships,
    occasions,
    interests,
    meanings,
    genders: [
      { value: 'male', label: 'Nam' },
      { value: 'female', label: 'Nữ' },
    ],
    budgetPresets: [...MATCHING_BUDGET_PRESETS],
    starterPrompts: [...MATCHING_STARTER_PROMPTS],
  };
}

export function getRelationshipLabel(raw?: string | null): string {
  const clean = raw?.trim();
  if (!clean) {
    return 'Người nhận';
  }
  return RELATIONSHIP_MAP[clean.toLowerCase()]?.label ?? clean;
}

export function getOccasionLabel(slug?: string | null): string {
  const clean = slug?.trim();
  if (!clean) {
    return '';
  }
  return SLUG_LABEL_MAP[clean.toLowerCase()] ?? clean;
}

export function humanizeSlugText(raw: string): string {
  if (!raw) {
    return '';
  }
  let text = raw.trim();
  for (const slug of SORTED_SLUG_KEYS) {
    const label = SLUG_LABEL_MAP[slug];
    const re = new RegExp(
      `(^|[^a-zA-Z0-9-])${escapeRegExp(slug)}([^a-zA-Z0-9-]|$)`,
      'gi',
    );
    text = text.replace(re, `$1${label}$2`);
  }
  return text;
}

export function enrichRecommendation<
  T extends {
    aiReason?: string | null;
    meaningStatement?: string | null;
    matchReasons?: string[];
  },
>(rec: T): T & { matchReasons: string[]; reasonSummary: string | null } {
  const cleanReasons = Array.isArray(rec.matchReasons)
    ? rec.matchReasons.map(humanizeSlugText)
    : [];
  const reasonSummary =
    rec.aiReason?.trim() ||
    rec.meaningStatement?.trim() ||
    cleanReasons[0] ||
    null;
  return {
    ...rec,
    matchReasons: cleanReasons,
    reasonSummary,
  };
}

export function enrichSession<
  T extends {
    relationship?: string | null;
    occasionSlug?: string | null;
    recommendations?: Array<{
      aiReason?: string | null;
      meaningStatement?: string | null;
      matchReasons?: string[];
    }>;
  },
>(
  session: T,
): T & {
  relationshipLabel: string;
  occasionLabel: string | null;
} {
  const relationshipLabel = getRelationshipLabel(session.relationship);
  const occasionLabel = getOccasionLabel(session.occasionSlug) || null;
  const recommendations = Array.isArray(session.recommendations)
    ? session.recommendations.map((rec) => enrichRecommendation(rec))
    : [];
  return {
    ...session,
    relationshipLabel,
    occasionLabel,
    recommendations,
  };
}

export function buildQuickRepliesForStep(
  nextStep?: GigiConversationStep,
  readyToRecommend?: boolean,
): {
  guideHint: string;
  placeholder: string;
  quickReplies: GigiQuickReply[];
} {
  if (readyToRecommend || nextStep === 'results') {
    return {
      guideHint: '',
      placeholder: 'Nhắn thêm yêu cầu hoặc bấm Gợi ý quà ngay',
      quickReplies: [],
    };
  }

  if (nextStep === 'recipient') {
    return {
      guideHint: 'Bạn muốn tặng quà cho ai?',
      placeholder: 'Nhắn người bạn muốn tặng (Mẹ, Người yêu...)',
      quickReplies: QUICK_REL_KEYS.map((key) => {
        const label = RELATIONSHIP_MAP[key]?.label ?? key;
        return { label, message: `Tìm quà cho ${label}` };
      }),
    };
  }

  if (nextStep === 'gender') {
    return {
      guideHint: 'Người nhận là nam hay nữ?',
      placeholder: 'Chọn Nam / Nữ hoặc nhắn thêm...',
      quickReplies: [
        { label: 'Nam', message: 'Nam', gender: 'male' },
        { label: 'Nữ', message: 'Nữ', gender: 'female' },
      ],
    };
  }

  if (nextStep === 'occasion') {
    return {
      guideHint: 'Bạn định tặng nhân dịp nào?',
      placeholder: 'Nhắn dịp tặng quà (sinh nhật, kỷ niệm...)',
      quickReplies: QUICK_OCC_SLUGS.map((slug) => {
        const label = getOccasionLabel(slug);
        return { label, message: `Nhân dịp ${label}` };
      }),
    };
  }

  if (nextStep === 'budget') {
    return {
      guideHint: 'Chọn nhanh hoặc nhắn mức ngân sách:',
      placeholder: 'Nhắn mức ngân sách (vd: khoảng 500k...)',
      quickReplies: MATCHING_BUDGET_PRESETS.map((preset) => ({
        label: preset.label,
        message: `Ngân sách khoảng ${preset.label}`,
        budgetMin: preset.min,
        budgetMax: preset.max,
      })),
    };
  }

  if (nextStep === 'interests') {
    return {
      guideHint: 'Người nhận thích gì? (hoặc bỏ qua để gợi ý ngay)',
      placeholder: 'Nhắn sở thích hoặc điều cần tránh...',
      quickReplies: [
        ...QUICK_INTEREST_SLUGS.map((slug) => {
          const label = INTEREST_TAG_MAP[slug] ?? slug;
          return { label, message: `Người nhận thích ${label}` };
        }),
        { label: 'Bỏ qua, gợi ý luôn', message: '', action: 'recommend' },
      ],
    };
  }

  return {
    guideHint: '',
    placeholder: 'Nhắn GiGi (người nhận, dịp, ngân sách...)',
    quickReplies: [],
  };
}
