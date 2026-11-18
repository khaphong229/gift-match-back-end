import {
  CandidateProduct,
  MatchingEngineService,
  RecipientProfileData,
} from '../services/matching-engine.service';

describe('MatchingEngineService (2-Tier Scoring & Fallback)', () => {
  let service: MatchingEngineService;

  beforeEach(() => {
    service = new MatchingEngineService();
  });

  const mockRecipient: RecipientProfileData = {
    id: 1,
    name: 'Mẹ',
    interestSlugs: ['tra-thao-moc', 'cham-soc-suc-khoe'],
    avoidSlugs: ['nuoc-hoa-nong'],
    giftedProductIds: [102],
  };

  const mockCandidates: CandidateProduct[] = [
    {
      id: 101,
      name: 'Bộ quà Trà Thảo Mộc Thượng Hạng',
      price: 650000,
      customMeaningText: 'Gửi gắm lời chúc sức khỏe bền lâu.',
      tagSlugs: ['tra-thao-moc', 'cham-soc-suc-khoe'],
      meaningSlugs: ['suc-khoe', 'biet-on'],
      clickCount: 150,
      rating: 4.9,
    },
    {
      id: 102,
      name: 'Khăn Lụa Tơ Tằm Bảo Lộc',
      price: 890000,
      customMeaningText: 'Biểu tượng của sự trân quý.',
      tagSlugs: ['khan-lua', 'thoi-trang'],
      meaningSlugs: ['biet-on'],
      clickCount: 80,
      rating: 4.8,
    },
    {
      id: 103,
      name: 'Nước Hoa Nồng Nàn',
      price: 750000,
      customMeaningText: 'Hương thơm quyến rũ.',
      tagSlugs: ['nuoc-hoa-nong', 'my-pham'],
      meaningSlugs: ['yeu-thuong'],
      clickCount: 200,
      rating: 4.5,
    },
  ];

  it('should filter out products containing avoidSlugs during Tier 1 hard filter', () => {
    const results = service.scoreAndRank(mockCandidates, mockRecipient, {
      occasionSlug: 'sinh-nhat',
      relationship: 'MOTHER',
      meaningSlugs: ['suc-khoe'],
      budgetMin: 300000,
      budgetMax: 1000000,
    });

    const productIds = results.map((r) => r.productId);
    expect(productIds).toContain(101);
    expect(productIds).toContain(102);
    expect(productIds).not.toContain(103);
  });

  it('should reward products matching recipient interest slugs with Tier 1 score bonus', () => {
    const results = service.scoreAndRank(mockCandidates, mockRecipient, {
      occasionSlug: 'sinh-nhat',
      relationship: 'MOTHER',
      meaningSlugs: ['suc-khoe'],
      budgetMin: 300000,
      budgetMax: 1000000,
    });

    const item101 = results.find((r) => r.productId === 101);
    expect(item101).toBeDefined();
    expect(item101?.tierMatched).toBe(1);
    expect(item101?.matchScore).toBeGreaterThanOrEqual(8.0);
    expect(
      item101?.matchReasons.some((reason) =>
        reason.includes('Khớp sở thích của Mẹ'),
      ),
    ).toBe(true);
  });

  it('should penalize products that have already been gifted in recipient history', () => {
    const results = service.scoreAndRank(mockCandidates, mockRecipient, {
      occasionSlug: 'sinh-nhat',
      relationship: 'MOTHER',
      meaningSlugs: ['biet-on'],
      budgetMin: 300000,
      budgetMax: 1000000,
    });

    const item102 = results.find((r) => r.productId === 102);
    expect(item102).toBeDefined();
    expect(item102?.scoreBreakdown.duplicatePenalty).toBe(-2.5);
    expect(
      item102?.matchReasons.some((reason) =>
        reason.includes('Món quà này đã từng được tặng'),
      ),
    ).toBe(true);
  });

  it('should activate fallback logic and recommend trending products when profile has sparse data', () => {
    const sparseRecipient: RecipientProfileData = {
      id: 2,
      name: 'Đồng nghiệp mới',
      interestSlugs: [],
      avoidSlugs: [],
      giftedProductIds: [],
    };

    const results = service.scoreAndRank(mockCandidates, sparseRecipient, {
      occasionSlug: 'tet',
      relationship: 'COLLEAGUE',
      meaningSlugs: ['biet-on'],
      budgetMin: 200000,
      budgetMax: 1500000,
    });

    expect(results.length).toBeGreaterThan(0);
    expect(results[0].tierMatched).toBe(2);
    expect(
      results[0].matchReasons.some((reason) =>
        reason.includes('Sản phẩm phổ biến'),
      ),
    ).toBe(true);
  });

  it('should correctly sort recommendations by matchScore descending and rankOrder', () => {
    const results = service.scoreAndRank(mockCandidates, mockRecipient, {
      occasionSlug: 'sinh-nhat',
      relationship: 'MOTHER',
      meaningSlugs: ['suc-khoe'],
      budgetMin: 300000,
      budgetMax: 1000000,
    });

    expect(results[0].rankOrder).toBe(1);
    expect(results[1].rankOrder).toBe(2);
    expect(results[0].matchScore).toBeGreaterThanOrEqual(results[1].matchScore);
  });

  it('should filter out pregnancy/breastfeeding and baby products for formal adults like teachers or retiring recipients', () => {
    const teacherRecipient: RecipientProfileData = {
      id: 3,
      name: 'Cô chủ nhiệm cấp 3',
      relationship: 'other',
      interestSlugs: ['cham-soc-suc-khoe', 'tra-thao-moc'],
      avoidSlugs: [],
    };

    const mixedCandidates: CandidateProduct[] = [
      {
        id: 79,
        name: '(Hà Nam)Vitamin Bú / Bầu của Pregnacare Anh',
        price: 535000,
        tagSlugs: ['cham-soc-suc-khoe', 'me-va-be'],
        meaningSlugs: ['suc-khoe'],
      },
      {
        id: 250,
        name: 'Set Quà Tặng Thầy Cô Quà 20/11 Tri Ân Nhà Giáo Việt Nam',
        price: 200000,
        tagSlugs: ['tra-thao-moc', 'ky-niem', '20-11'],
        meaningSlugs: ['biet-on'],
      },
    ];

    const results = service.scoreAndRank(mixedCandidates, teacherRecipient, {
      occasionSlug: 'ky-niem',
      relationship: 'other',
      meaningSlugs: ['biet-on', 'suc-khoe'],
      budgetMin: 100000,
      budgetMax: 1000000,
    });

    const productIds = results.map((r) => r.productId);
    expect(productIds).toContain(250);
    expect(productIds).not.toContain(79);
  });
});
