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
  'lam-dep': ['my-pham', 'nuoc-hoa'],
  'my-pham': ['my-pham'],
  'nuoc-hoa': ['nuoc-hoa', 'my-pham'],
  sach: ['sach-van-phong-pham', 'do-cong-so', 'thu-cong'],
  'sach-van-phong-pham': ['sach-van-phong-pham', 'do-cong-so'],
  'nau-an': ['do-gia-dung', 'do-an-vat'],
  'ca-phe': ['dac-san-vung-mien', 'tra-thao-moc', 'do-an-vat'],
  'cay-canh': ['cay-canh-decor', 'cham-soc-suc-khoe', 'thu-cong'],
  'cay-canh-decor': ['cay-canh-decor', 'thu-cong'],
  'cong-nghe': ['cong-nghe', 'do-cong-so', 'phu-kien'],
  'the-thao': ['the-thao-du-lich', 'cham-soc-suc-khoe', 'thoi-trang'],
  'du-lich': ['the-thao-du-lich', 'phu-kien', 'do-da'],
  'the-thao-du-lich': ['the-thao-du-lich', 'phu-kien'],
  'am-nhac': ['nen-thom', 'phu-kien', 'cong-nghe'],
  'thoi-trang': ['thoi-trang', 'phu-kien'],
  'nen-thom': ['nen-thom'],
  'trang-suc': ['trang-suc'],
  'dong-ho': ['dong-ho', 'phu-kien'],
  'phu-kien': ['phu-kien'],
  'do-da': ['do-da'],
  'do-cong-so': ['do-cong-so'],
  'do-gia-dung': ['do-gia-dung'],
  'do-an-vat': ['do-an-vat', 'socola-banh-ngot'],
  'socola-banh-ngot': ['socola-banh-ngot', 'do-an-vat'],
  'gio-qua-trai-cay': ['gio-qua-trai-cay', 'cham-soc-suc-khoe'],
  'dac-san-vung-mien': ['dac-san-vung-mien', 'do-an-vat'],
  'do-choi-boardgame': ['do-choi-boardgame'],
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
  'khai-truong': ['ky-hop-dong', 'tan-gia', 'sinh-nhat'],
  'trung-thu': ['tet', 'sinh-nhat'],
  'dam-cuoi': ['ky-niem', 'tan-gia'],
  'tham-om': ['sinh-nhat'],
  'nghi-huu': ['ky-niem', '20-11', 'sinh-nhat'],
};

const SEMANTIC_OCCASION_SLUG_RULES: Array<{
  pattern: RegExp;
  slug: string;
}> = [
  {
    pattern: /\b(20\s*10|20\s*thang\s*10|phu nu viet nam|phu nu vn)\b/,
    slug: '20-10',
  },
  {
    pattern: /\b(8\s*3|8\s*thang\s*3|quoc te phu nu)\b/,
    slug: '8-3',
  },
  {
    pattern: /\b(20\s*11|20\s*thang\s*11|nha giao|thay co)\b/,
    slug: '20-11',
  },
  {
    pattern: /\b(valentine|14\s*2|14\s*thang\s*2|le tinh nhan)\b/,
    slug: 'valentine',
  },
  {
    pattern: /\b(nghi huu|ve huu|het cong tac)\b/,
    slug: 'nghi-huu',
  },
  {
    pattern: /\b(xin loi|lam hoa|lam lanh|do danh|gian doi)\b/,
    slug: 'xin-loi',
  },
  {
    pattern:
      /\b(tot nghiep|ra truong|nhan bang|bao ve khoa luan|bao ve do an|dau dai hoc|thi do|hoc bong)\b/,
    slug: 'tot-nghiep',
  },
  {
    pattern: /\b(thang chuc|len chuc|bo nhiem)\b/,
    slug: 'thang-chuc',
  },
  {
    pattern:
      /\b(khai truong|mo tiem|mo cua hang|chot deal|ky hop dong|hop dong)\b/,
    slug: 'ky-hop-dong',
  },
  {
    pattern: /\b(dam cuoi|tan hon|ket hon)\b/,
    slug: 'dam-cuoi',
  },
  {
    pattern: /\b(trung thu|ram thang 8)\b/,
    slug: 'trung-thu',
  },
  {
    pattern: /\b(tham om|xuat vien|mau khoe)\b/,
    slug: 'tham-om',
  },
  {
    pattern: /\b(tan gia|nha moi)\b/,
    slug: 'tan-gia',
  },
  {
    pattern: /\b(giang sinh|noel|xmas)\b/,
    slug: 'giang-sinh',
  },
  {
    pattern: /\b(tet nguyen dan|tet am|nam moi|tet)\b/,
    slug: 'tet',
  },
  {
    pattern:
      /\b(quen nhau|yeu nhau|hen ho|first date|buoi hen dau|lan dau gap|100 ngay|ky niem|ngay cuoi|ham nong|giu lua|to tinh|cau hon|cam on|tri an)\b/,
    slug: 'ky-niem',
  },
  {
    pattern: /\b(day thang|thoi noi|sinh nhat|birthday)\b/,
    slug: 'sinh-nhat',
  },
  {
    pattern: /\b(tang bat ngo|ngay thuong|khong nhan dip|khong co dip)\b/,
    slug: 'tang-bat-ngo',
  },
];

/**
 * Suy luận occasionSlug chuẩn từ mô tả dịp tự nhiên hoặc có lỗi chính tả nhẹ (không dấu, "nhua" -> "nhau").
 */
export function inferOccasionSlugFromText(text?: string): string | undefined {
  if (!text?.trim()) return undefined;
  const norm = normalizeVietnameseText(text)
    .replace(/\bnhua\b/g, 'nhau')
    .replace(/\bki niem\b/g, 'ky niem');
  if (!norm) return undefined;
  for (const rule of SEMANTIC_OCCASION_SLUG_RULES) {
    if (rule.pattern.test(norm)) {
      return rule.slug;
    }
  }
  return undefined;
}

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
  if (norm === '18-25') {
    return '18_25';
  }
  if (norm === '26-40' || norm === '26_35' || norm === '36_45') {
    return '26_40';
  }
  if (norm === '50-65' || norm === '40-60' || norm === '46_60') {
    return '41_60';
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

export const CORE_CATALOG_INTEREST_SLUGS = new Set<string>([
  'cham-soc-suc-khoe',
  'do-an-vat',
  'do-cong-so',
  'do-da',
  'do-gia-dung',
  'me-va-be',
  'my-pham',
  'nen-thom',
  'phu-kien',
  'thoi-trang',
  'thu-cong',
  'tra-thao-moc',
  'trang-suc',
  'khan-lua',
  'but-ky',
]);

export const EXTENDED_CATALOG_INTEREST_SLUGS = new Set<string>([
  'sach-van-phong-pham',
  'cong-nghe',
  'nuoc-hoa',
  'socola-banh-ngot',
  'gio-qua-trai-cay',
  'dac-san-vung-mien',
  'do-choi-boardgame',
  'dong-ho',
  'the-thao-du-lich',
  'cay-canh-decor',
]);

export const ALL_CATALOG_INTEREST_SLUGS = new Set<string>([
  ...CORE_CATALOG_INTEREST_SLUGS,
  ...EXTENDED_CATALOG_INTEREST_SLUGS,
]);

export const NON_CATEGORY_METADATA_TAG_SLUGS = new Set<string>([
  // Occasions (legacy + extended)
  'tet',
  'sinh-nhat',
  '20-10',
  '8-3',
  '20-11',
  'giang-sinh',
  'tan-gia',
  'ky-niem',
  'ky-hop-dong',
  'valentine',
  'tot-nghiep',
  'dam-cuoi',
  'trung-thu',
  'tham-om',
  'thang-chuc',
  // Relationships (VN + EN aliases)
  'me',
  'bo',
  'nguoi-yeu',
  'ban-be',
  'dong-nghiep',
  'sep',
  'doi-tac',
  'tre-em',
  'thay-co',
  'mother',
  'father',
  'partner',
  'friend',
  'boss',
  'colleague',
  'teacher',
  // Age groups
  'under_18',
  '18_25',
  '26_35',
  '26_40',
  '36_45',
  '41_60',
  '46_60',
  'over_60',
  // Locations (12 khu vực Việt Nam)
  'ha-noi',
  'tp-hcm',
  'da-nang',
  'da-lat',
  'hue',
  'hoi-an',
  'hai-phong',
  'can-tho',
  'nha-trang',
  'tay-bac',
  'tay-nguyen',
  'phu-quoc',
]);

/**
 * Xác định danh mục quà tặng chính (primaryCategory) từ danh sách tagSlugs,
 * luôn ưu tiên INTEREST slug chuẩn và loại bỏ toàn bộ tag LOCATION / AGE_GROUP / RELATIONSHIP / OCCASION.
 */
export function resolvePrimaryCategorySlug(tagSlugs: string[]): string {
  const normalized = tagSlugs
    .map((slug) => slug.trim().toLowerCase())
    .filter(Boolean);
  const directInterest = normalized.find((slug) =>
    ALL_CATALOG_INTEREST_SLUGS.has(slug),
  );
  if (directInterest) {
    return directInterest;
  }
  const nonMetadata = normalized.find(
    (slug) => !NON_CATEGORY_METADATA_TAG_SLUGS.has(slug),
  );
  return nonMetadata ?? 'general';
}
