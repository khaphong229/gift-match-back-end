export type NormalizedAgeGroup =
  | 'under_18'
  | '18_25'
  | '26_40'
  | '41_60'
  | 'over_60';

/**
 * Chuẩn hóa chuỗi tiếng Việt để so khớp từ khóa và ngữ nghĩa không dấu.
 */
export function normalizeVietnameseText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const RECIPIENT_TO_CATALOG_INTEREST_MAP: Record<string, string[]> = {
  tra: ['tra-thao-moc'],
  'tra-thao-moc': ['tra-thao-moc'],
  'gom-su': ['thu-cong', 'do-gia-dung'],
  'lam-dep': ['my-pham'],
  'my-pham': ['my-pham'],
  sach: ['do-cong-so', 'thu-cong'],
  'nau-an': ['do-gia-dung', 'do-an-vat'],
  'ca-phe': ['tra-thao-moc', 'do-an-vat'],
  'cay-canh': ['cham-soc-suc-khoe', 'thu-cong'],
  'cong-nghe': ['do-cong-so', 'phu-kien'],
  'the-thao': ['cham-soc-suc-khoe', 'thoi-trang'],
  'du-lich': ['phu-kien', 'do-da'],
  'am-nhac': ['nen-thom', 'phu-kien'],
  'thoi-trang': ['thoi-trang', 'phu-kien'],
  'nen-thom': ['nen-thom'],
  'trang-suc': ['trang-suc'],
  'phu-kien': ['phu-kien'],
  'do-da': ['do-da'],
  'do-cong-so': ['do-cong-so'],
  'do-gia-dung': ['do-gia-dung'],
  'do-an-vat': ['do-an-vat'],
  'cham-soc-suc-khoe': ['cham-soc-suc-khoe'],
  'me-va-be': ['me-va-be'],
  'thu-cong': ['thu-cong'],
  'khan-lua': ['khan-lua', 'phu-kien'],
  'but-ky': ['but-ky', 'do-cong-so'],
};

/**
 * Chuyển toàn bộ slug sở thích từ Hồ sơ người nhận / Chat sang hệ thống tag chuẩn của Catalog.
 */
export function normalizeInterestSlugs(slugs?: string[]): string[] {
  if (!slugs || slugs.length === 0) {
    return [];
  }
  const normalized = new Set<string>();
  for (const raw of slugs) {
    const clean = raw.trim().toLowerCase();
    if (!clean) continue;
    const mapped = RECIPIENT_TO_CATALOG_INTEREST_MAP[clean];
    if (mapped) {
      for (const m of mapped) {
        normalized.add(m);
      }
    } else {
      normalized.add(clean);
    }
  }
  return Array.from(normalized);
}

const AVOID_SLUG_KEYWORDS: Record<string, string[]> = {
  ruou: ['ruou', 'vang', 'whisky', 'bia', 'con'],
  'do-ngot': [
    'keo',
    'socola',
    'chocolate',
    'banh ngot',
    'mut',
    'duong',
    'mat ong',
  ],
  'nuoc-hoa': ['nuoc hoa', 'perfume', 'eau de', 'xit thom', 'tinh dau thom'],
  'nuoc-hoa-nong': ['nuoc hoa', 'perfume', 'eau de', 'mui nong', 'xa huong'],
  'do-dien-tu': [
    'dien tu',
    'tai nghe',
    'sac du phong',
    'loa bluetooth',
    'dong ho thong minh',
    'pin sac',
  ],
  'hoa-tuoi': ['hoa tuoi', 'bo hoa', 'hoa hong tuoi', 'hoa sap'],
};

const TEXT_TO_AVOID_SLUG_RULES: Array<{ slug: string; pattern: RegExp }> = [
  { slug: 'ruou', pattern: /\b(ruou|vang|bia|whisky|con)\b/i },
  {
    slug: 'do-ngot',
    pattern: /\b(do ngot|keo|socola|chocolate|banh ngot|duong|mut)\b/i,
  },
  {
    slug: 'nuoc-hoa',
    pattern: /\b(nuoc hoa|perfume|mui nong|huong nong)\b/i,
  },
  {
    slug: 'do-dien-tu',
    pattern: /\b(do dien tu|tai nghe|sac du phong|loa bluetooth)\b/i,
  },
  { slug: 'hoa-tuoi', pattern: /\b(hoa tuoi|phan hoa|bo hoa)\b/i },
];

/**
 * Mở rộng avoidSlugs + avoidNotes + ghi chú phủ định trong notes thành danh sách slug & từ khóa kiêng kỵ.
 */
export function expandAvoidKeywords(
  avoidSlugs?: string[],
  avoidNotes?: string,
  notes?: string,
): { avoidSlugs: string[]; avoidKeywords: string[] } {
  const slugSet = new Set<string>();
  const keywordSet = new Set<string>();

  for (const raw of avoidSlugs ?? []) {
    const clean = raw.trim().toLowerCase();
    if (!clean) continue;
    slugSet.add(clean);
    const kws = AVOID_SLUG_KEYWORDS[clean];
    if (kws) {
      for (const kw of kws) keywordSet.add(kw);
    } else {
      keywordSet.add(clean.replace(/-/g, ' '));
    }
  }

  const processFreeText = (text?: string, onlyNegation = false) => {
    if (!text?.trim()) return;
    const segments = text
      .split(/[,.;\n/]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const segment of segments) {
      const norm = normalizeVietnameseText(segment);
      if (!norm) continue;

      if (onlyNegation) {
        const negMatch = norm.match(
          /(?:di ung|khong thich|khong dung|tranh|kieng|ghet|ko thich)\s+(.+)$/,
        );
        if (!negMatch) continue;
        const target = negMatch[1].trim();
        if (target.length >= 2) {
          keywordSet.add(target);
        }
        for (const rule of TEXT_TO_AVOID_SLUG_RULES) {
          if (rule.pattern.test(target)) {
            slugSet.add(rule.slug);
            for (const kw of AVOID_SLUG_KEYWORDS[rule.slug] ?? []) {
              keywordSet.add(kw);
            }
          }
        }
        continue;
      }

      const cleaned = norm
        .replace(
          /^(?:di ung|khong thich|khong dung|tranh|kieng|ghet|ko thich)\s+/,
          '',
        )
        .trim();
      if (cleaned.length >= 2) {
        keywordSet.add(cleaned);
      }
      for (const rule of TEXT_TO_AVOID_SLUG_RULES) {
        if (rule.pattern.test(norm)) {
          slugSet.add(rule.slug);
          for (const kw of AVOID_SLUG_KEYWORDS[rule.slug] ?? []) {
            keywordSet.add(kw);
          }
        }
      }
    }
  };

  processFreeText(avoidNotes, false);
  processFreeText(notes, true);

  return {
    avoidSlugs: Array.from(slugSet),
    avoidKeywords: Array.from(keywordSet),
  };
}

const OCCASION_ALIAS_MAP: Record<string, string[]> = {
  '20-11': ['20-11', '20-10', '8-3', 'sinh-nhat'],
  valentine: ['valentine', 'ky-niem', '20-10', '8-3'],
  'tang-bat-ngo': ['ky-niem', 'sinh-nhat', '20-10'],
  'xin-loi': ['ky-niem', 'sinh-nhat', '20-10'],
  'ham-nong-tinh-cam': ['ky-niem', 'sinh-nhat', '20-10'],
  'tot-nghiep': ['ky-hop-dong', 'sinh-nhat'],
  'thang-chuc': ['ky-hop-dong', 'sinh-nhat'],
  'trung-thu': ['tet', 'sinh-nhat'],
  'dam-cuoi': ['ky-niem', 'tan-gia'],
  'tham-om': ['sinh-nhat'],
  'nghi-huu': ['ky-niem', '20-11', 'sinh-nhat'],
};

/**
 * Mở rộng occasionSlug thành danh sách [slug chính, ...slug thay thế tương đồng trong catalog].
 */
export function expandOccasionSlugs(occasionSlug?: string): string[] {
  const clean = occasionSlug?.trim().toLowerCase();
  if (!clean) return [];
  const aliases = OCCASION_ALIAS_MAP[clean];
  if (!aliases) return [clean];
  return Array.from(new Set([clean, ...aliases]));
}

/**
 * Quy đổi ageGroup hoặc estimatedAge sang 5 nhóm tuổi chuẩn.
 */
export function resolveAgeGroup(
  ageGroup?: string,
  estimatedAge?: number,
): NormalizedAgeGroup | undefined {
  const norm = ageGroup?.trim().toLowerCase();
  if (
    norm === 'under_18' ||
    norm === '18_25' ||
    norm === '26_40' ||
    norm === '41_60' ||
    norm === 'over_60'
  ) {
    return norm;
  }
  if (norm === '50-65' || norm === '40-60') {
    return '41_60';
  }
  if (norm === '18-25') {
    return '18_25';
  }
  if (norm === '26-40') {
    return '26_40';
  }
  if (
    estimatedAge !== undefined &&
    Number.isFinite(estimatedAge) &&
    estimatedAge > 0
  ) {
    if (estimatedAge < 18) return 'under_18';
    if (estimatedAge <= 25) return '18_25';
    if (estimatedAge <= 40) return '26_40';
    if (estimatedAge <= 60) return '41_60';
    return 'over_60';
  }
  return undefined;
}

const VIETNAMESE_STOP_WORDS = new Set([
  'tang',
  'qua',
  'cho',
  'muon',
  'tim',
  'cua',
  'va',
  'la',
  'mot',
  'nhung',
  'cai',
  'voi',
  'tam',
  'khoang',
  'nguoi',
  'thich',
  'dip',
  'nhe',
  'nhat',
  'duoc',
  'co',
  'khong',
  'rat',
  'hay',
  'set',
  'hop',
]);

function extractNgrams(text: string): Set<string> {
  const norm = normalizeVietnameseText(text);
  if (!norm) return new Set();
  const tokens = norm
    .split(' ')
    .filter((t) => t.length >= 2 && !VIETNAMESE_STOP_WORDS.has(t));
  const grams = new Set<string>(tokens);
  for (let i = 0; i < tokens.length - 1; i++) {
    grams.add(`${tokens[i]} ${tokens[i + 1]}`);
  }
  return grams;
}

/**
 * Tính điểm tương đồng ngữ nghĩa tiếng Việt (unigram + bigram overlap) trong khoảng [0, 1].
 */
export function computeVietnameseSemanticSimilarity(
  queryText: string,
  productText: string,
): number {
  const queryGrams = extractNgrams(queryText);
  const productGrams = extractNgrams(productText);
  if (queryGrams.size === 0 || productGrams.size === 0) {
    return 0;
  }
  let overlap = 0;
  for (const gram of queryGrams) {
    if (productGrams.has(gram)) {
      overlap += gram.includes(' ') ? 1.5 : 1.0;
    }
  }
  if (overlap === 0) return 0;
  const norm = overlap / Math.sqrt(queryGrams.size * productGrams.size);
  return Math.min(1, Number(norm.toFixed(3)));
}
